import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import { DomainError } from '../src/domain/errors.ts';
import { type DomainEventType } from '../src/domain/eventBus.ts';
import { createBookingReference, createId } from '../src/domain/ids.ts';
import { assertWholeCents, multiplyMoney } from '../src/domain/money.ts';
import { signTicketToken, verifyTicketToken } from '../src/domain/qrSigning.ts';
import { calculateRefundQuote } from '../src/domain/refundPolicy.ts';
import { assertBookingTransition, shouldReleaseSeats, type BookingStatus } from '../src/domain/stateMachine.ts';
import type { AuthUser, UserRole } from './auth.ts';
import type { PublicEventDTO } from './db.ts';

/**
 * Supabase / PostgreSQL adapter (node-postgres).
 * Mirrors every domain operation in server/db.ts using parameterized queries,
 * atomic conditional UPDATEs for overselling prevention, and explicit transactions.
 *
 * Requires DATABASE_URL (Supabase pooled Postgres connection string).
 * Pool connects lazily on first query (never runs a startup probe).
 */

const HOLD_DURATION_MS = 10 * 60 * 1000;
const WAITLIST_OFFER_MS = 10 * 60 * 1000;

const QR_SIGNING_SECRET =
  process.env.QR_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

let poolInstance: Pool | null = null;

export function isPostgresConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getPgPool(): Pool {
  if (!poolInstance) {
    const connectionString = process.env.DATABASE_URL?.trim();
    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured for Supabase PostgreSQL.');
    }
    const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/i.test(connectionString);
    poolInstance = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: isLocal ? false : { rejectUnauthorized: false },
    });
  }
  return poolInstance;
}

export async function closePgPool(): Promise<void> {
  if (poolInstance) {
    const toClose = poolInstance;
    poolInstance = null;
    await toClose.end();
  }
}

async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPgPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure if connection dropped
    }
    throw err;
  } finally {
    client.release();
  }
}

async function insertDomainEvent(
  client: PoolClient | Pool,
  type: DomainEventType,
  aggregateId: string,
  actor: string,
  summary: string,
  payload: Record<string, unknown> = {},
  timestampIso = new Date().toISOString(),
): Promise<void> {
  await client.query(
    `INSERT INTO public.domain_events (id, type, aggregate_id, actor, summary, payload_json, timestamp)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::timestamptz)`,
    [createId('dom'), type, aggregateId, actor, summary, JSON.stringify(payload), timestampIso],
  );
}

async function promoteNextWaitlistEntry(
  client: PoolClient,
  tierId: string,
  nowMs = Date.now(),
): Promise<void> {
  const tierRes = await client.query(
    'SELECT id, event_id, available_qty FROM public.ticket_tiers WHERE id = $1 FOR UPDATE',
    [tierId],
  );
  const tier = tierRes.rows[0] as { id: string; event_id: string; available_qty: number } | undefined;
  if (!tier || Number(tier.available_qty) < 1) return;

  const activeOfferRes = await client.query(
    "SELECT id FROM public.waitlist_entries WHERE tier_id = $1 AND status = 'OFFERED' LIMIT 1",
    [tierId],
  );
  if (activeOfferRes.rowCount && activeOfferRes.rowCount > 0) return;

  const nextRes = await client.query(
    `SELECT id, attendee_name, quantity
     FROM public.waitlist_entries
     WHERE tier_id = $1 AND status = 'WAITING' AND quantity <= $2
     ORDER BY joined_at_ms ASC, id ASC
     LIMIT 1
     FOR UPDATE`,
    [tierId, Number(tier.available_qty)],
  );
  const next = nextRes.rows[0] as
    | { id: string; attendee_name: string; quantity: number }
    | undefined;
  if (!next) return;

  const expiresMs = nowMs + WAITLIST_OFFER_MS;
  await client.query(
    `UPDATE public.waitlist_entries
     SET status = 'OFFERED', offer_expires_at_ms = $1
     WHERE id = $2 AND status = 'WAITING'`,
    [expiresMs, next.id],
  );

  await insertDomainEvent(
    client,
    'WaitlistOfferIssued',
    next.id,
    'waitlist-worker',
    `Offered ${next.quantity} seat(s) to ${next.attendee_name} (10 min window)`,
    { tierId, eventId: tier.event_id, entryId: next.id, offerExpiresAtMs: expiresMs },
    new Date(nowMs).toISOString(),
  );
}

export async function pgSweepExpirations(
  nowMs = Date.now(),
): Promise<{ expiredHolds: number; expiredOffers: number }> {
  const nowIso = new Date(nowMs).toISOString();
  let expiredHolds = 0;
  let expiredOffers = 0;

  await withTransaction(async (client) => {
    const releasedTiers = new Set<string>();

    const overdueBookings = await client.query(
      `SELECT id, tier_id, quantity
       FROM public.bookings
       WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= $1::timestamptz
       FOR UPDATE SKIP LOCKED`,
      [nowIso],
    );

    for (const b of overdueBookings.rows) {
      const updated = await client.query(
        "UPDATE public.bookings SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING_PAYMENT'",
        [b.id],
      );
      if (updated.rowCount === 1) {
        await client.query(
          'UPDATE public.ticket_tiers SET available_qty = available_qty + $1 WHERE id = $2',
          [Number(b.quantity), String(b.tier_id)],
        );
        releasedTiers.add(String(b.tier_id));
        expiredHolds += 1;
      }
    }

    const overdueOffers = await client.query(
      `SELECT id, tier_id
       FROM public.waitlist_entries
       WHERE status = 'OFFERED' AND offer_expires_at_ms IS NOT NULL AND offer_expires_at_ms <= $1
       FOR UPDATE SKIP LOCKED`,
      [nowMs],
    );

    for (const entry of overdueOffers.rows) {
      const updated = await client.query(
        "UPDATE public.waitlist_entries SET status = 'EXPIRED' WHERE id = $1 AND status = 'OFFERED'",
        [entry.id],
      );
      if (updated.rowCount === 1) {
        releasedTiers.add(String(entry.tier_id));
        expiredOffers += 1;
      }
    }

    for (const tierId of releasedTiers) {
      await promoteNextWaitlistEntry(client, tierId, nowMs);
    }
  });

  return { expiredHolds, expiredOffers };
}

export async function pgCreateUser(input: {
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
}): Promise<AuthUser> {
  const normalizedEmail = input.email.trim().toLowerCase();
  const pool = getPgPool();

  const existing = await pool.query('SELECT id FROM public.users WHERE email = $1', [normalizedEmail]);
  if (existing.rowCount && existing.rowCount > 0) {
    throw new DomainError('CONFLICT', 'An account with this email already exists.', 409);
  }

  const id = createId('usr');
  await pool.query(
    `INSERT INTO public.users (id, name, email, password_hash, role, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz)`,
    [id, input.name.trim(), normalizedEmail, input.passwordHash, input.role, new Date().toISOString()],
  );

  if (input.role === 'staff') {
    await pool.query(
      `INSERT INTO public.staff_assignments (event_id, staff_user_id)
       SELECT id, $1 FROM public.events WHERE status = 'PUBLISHED'
       ON CONFLICT DO NOTHING`,
      [id],
    );
  }

  return { id, name: input.name.trim(), email: normalizedEmail, role: input.role };
}

export async function pgFindUserByEmail(email: string) {
  const res = await getPgPool().query(
    'SELECT id, name, email, password_hash, role FROM public.users WHERE email = $1',
    [email.trim().toLowerCase()],
  );
  const row = res.rows[0];
  if (!row) return undefined;
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    password_hash: String(row.password_hash),
    role: String(row.role) as UserRole,
  };
}

export async function pgListEvents(
  options: { includeDraftsForOrganizerId?: string } = {},
): Promise<PublicEventDTO[]> {
  const pool = getPgPool();
  const eventsRes = options.includeDraftsForOrganizerId
    ? await pool.query(
        'SELECT * FROM public.events WHERE organizer_id = $1 ORDER BY start_at ASC',
        [options.includeDraftsForOrganizerId],
      )
    : await pool.query(
        "SELECT * FROM public.events WHERE status = 'PUBLISHED' ORDER BY start_at ASC",
      );

  const eventIds = eventsRes.rows.map((r) => String(r.id));
  if (eventIds.length === 0) return [];

  const tiersRes = await pool.query(
    `SELECT t.*,
            COALESCE((
              SELECT COUNT(*)::int
              FROM public.waitlist_entries w
              WHERE w.tier_id = t.id AND w.status IN ('WAITING', 'OFFERED')
            ), 0) AS waitlist_count
     FROM public.ticket_tiers t
     WHERE t.event_id = ANY($1::text[])
     ORDER BY t.price_cents ASC`,
    [eventIds],
  );

  const tiersByEvent = new Map<string, PublicEventDTO['tiers']>();
  for (const t of tiersRes.rows) {
    const evId = String(t.event_id);
    const list = tiersByEvent.get(evId) ?? [];
    list.push({
      id: String(t.id),
      name: String(t.name),
      currency: String(t.currency),
      priceCents: Number(t.price_cents),
      capacity: Number(t.capacity),
      availableQty: Number(t.available_qty),
      waitlistCount: Number(t.waitlist_count),
    });
    tiersByEvent.set(evId, list);
  }

  return eventsRes.rows.map((row) => {
    const tiers = tiersByEvent.get(String(row.id)) ?? [];
    return {
      id: String(row.id),
      organizerId: String(row.organizer_id),
      title: String(row.title),
      city: String(row.city),
      venue: String(row.venue),
      category: String(row.category),
      languages: String(row.languages),
      description: String(row.description),
      imageUrl: String(row.image_url),
      startAt: new Date(row.start_at).toISOString(),
      status: String(row.status) as 'DRAFT' | 'PUBLISHED',
      minPriceCents: tiers.length > 0 ? Math.min(...tiers.map((t) => t.priceCents)) : 0,
      totalCapacity: tiers.reduce((sum, t) => sum + t.capacity, 0),
      totalAvailable: tiers.reduce((sum, t) => sum + t.availableQty, 0),
      tiers,
    };
  });
}

async function pgGetBookingById(client: PoolClient | Pool, bookingId: string) {
  const res = await client.query(
    `SELECT b.*, e.title AS event_title, e.city AS event_city, e.venue AS event_venue,
            e.start_at AS event_start_at, e.image_url AS event_image_url, t.name AS tier_name
     FROM public.bookings b
     JOIN public.events e ON e.id = b.event_id
     JOIN public.ticket_tiers t ON t.id = b.tier_id
     WHERE b.id = $1`,
    [bookingId],
  );
  const row = res.rows[0];
  if (!row) return null;

  const startIso = new Date(row.event_start_at).toISOString();
  const paidCents = row.status === 'CONFIRMED' ? Number(row.total_cents) : 0;
  const refundQuote = calculateRefundQuote(paidCents, startIso, Date.now());

  return {
    id: String(row.id),
    reference: String(row.reference),
    eventId: String(row.event_id),
    eventTitle: String(row.event_title),
    eventCity: String(row.event_city),
    eventVenue: String(row.event_venue),
    eventStartAt: startIso,
    eventImageUrl: String(row.event_image_url),
    tierId: String(row.tier_id),
    tierName: String(row.tier_name),
    attendeeName: String(row.attendee_name),
    quantity: Number(row.quantity),
    currency: String(row.currency),
    totalCents: Number(row.total_cents),
    refundCents: Number(row.refund_cents),
    status: String(row.status) as BookingStatus,
    qrToken: row.qr_token ? String(row.qr_token) : null,
    createdAt: new Date(row.created_at).toISOString(),
    holdExpiresAt: new Date(row.hold_expires_at).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
    checkedInAt: row.checked_in_at ? new Date(row.checked_in_at).toISOString() : null,
    refundQuote,
  };
}

export async function pgCreateBookingHold(
  user: AuthUser,
  input: { eventId: string; tierId: string; quantity: number; attendeeName?: string },
) {
  await pgSweepExpirations(Date.now());
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 10) {
    throw new DomainError('INVALID_QUANTITY', 'Choose between 1 and 10 tickets per booking.', 400);
  }

  return withTransaction(async (client) => {
    const evRes = await client.query('SELECT id, title, status FROM public.events WHERE id = $1', [
      input.eventId,
    ]);
    const ev = evRes.rows[0];
    if (!ev) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
    if (ev.status !== 'PUBLISHED') {
      throw new DomainError('EVENT_NOT_PUBLISHED', 'This event is not yet open for bookings.', 409);
    }

    const tierRes = await client.query(
      'SELECT id, name, currency, price_cents, available_qty FROM public.ticket_tiers WHERE id = $1 AND event_id = $2',
      [input.tierId, input.eventId],
    );
    const tier = tierRes.rows[0];
    if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found.', 404);

    // Atomic conditional decrement prevents overselling under concurrent requests.
    const dec = await client.query(
      `UPDATE public.ticket_tiers
       SET available_qty = available_qty - $1
       WHERE id = $2 AND available_qty >= $1
       RETURNING available_qty`,
      [input.quantity, input.tierId],
    );

    if (dec.rowCount !== 1) {
      const avail = Number(tier.available_qty);
      throw new DomainError(
        avail === 0 ? 'SOLD_OUT' : 'INSUFFICIENT_SEATS',
        avail === 0
          ? 'This tier is sold out. You can join the waitlist below.'
          : `Only ${avail} seat(s) left in ${String(tier.name)}.`,
        409,
        { availableQty: avail },
      );
    }

    const bookingId = createId('bkg');
    const reference = createBookingReference();
    const totalCents = multiplyMoney(Number(tier.price_cents), input.quantity);
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const holdExpiresAt = new Date(now + HOLD_DURATION_MS).toISOString();
    const attendeeName = (input.attendeeName || user.name).trim() || user.name;

    await client.query(
      `INSERT INTO public.bookings
         (id, reference, event_id, tier_id, user_id, attendee_name, quantity, currency, total_cents, status, created_at, hold_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING_PAYMENT', $10::timestamptz, $11::timestamptz)`,
      [
        bookingId,
        reference,
        input.eventId,
        input.tierId,
        user.id,
        attendeeName,
        input.quantity,
        String(tier.currency),
        totalCents,
        createdAt,
        holdExpiresAt,
      ],
    );

    await insertDomainEvent(
      client,
      'BookingHoldCreated',
      bookingId,
      user.email,
      `Held ${input.quantity}× ${String(tier.name)} for ${String(ev.title)} (${reference})`,
      { eventId: input.eventId, tierId: input.tierId, quantity: input.quantity, totalCents },
      createdAt,
    );

    return pgGetBookingById(client, bookingId);
  });
}

export async function pgCompleteMockPayment(user: AuthUser, bookingId: string) {
  await pgSweepExpirations(Date.now());
  return withTransaction(async (client) => {
    const res = await client.query('SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE', [bookingId]);
    const row = res.rows[0];
    if (!row) throw new DomainError('NOT_FOUND', 'Booking not found.', 404);
    if (String(row.user_id) !== user.id) {
      throw new DomainError('FORBIDDEN', 'You can only pay for your own bookings.', 403);
    }
    const status = String(row.status) as BookingStatus;
    if (status === 'EXPIRED') {
      throw new DomainError('HOLD_EXPIRED', 'This checkout hold expired and seats were released.', 409);
    }
    assertBookingTransition(status, 'CONFIRMED');

    const qrToken = signTicketToken(
      { bookingId: String(row.id), reference: String(row.reference), eventId: String(row.event_id) },
      QR_SIGNING_SECRET,
    );
    const paidAt = new Date().toISOString();

    const updated = await client.query(
      `UPDATE public.bookings
       SET status = 'CONFIRMED', qr_token = $1, paid_at = $2::timestamptz
       WHERE id = $3 AND status = 'PENDING_PAYMENT'`,
      [qrToken, paidAt, bookingId],
    );
    if (updated.rowCount !== 1) {
      throw new DomainError('CONFLICT', 'Booking could not be confirmed.', 409);
    }

    await insertDomainEvent(
      client,
      'PaymentCompleted',
      bookingId,
      user.email,
      `Confirmed mock payment for ${String(row.reference)} and issued signed QR pass`,
      { reference: String(row.reference), totalCents: Number(row.total_cents) },
      paidAt,
    );

    return pgGetBookingById(client, bookingId);
  });
}

export async function pgCancelAndRefundBooking(
  user: AuthUser,
  bookingId: string,
  nowMs = Date.now(),
) {
  return withTransaction(async (client) => {
    const res = await client.query(
      `SELECT b.*, e.start_at AS event_start_at
       FROM public.bookings b
       JOIN public.events e ON e.id = b.event_id
       WHERE b.id = $1
       FOR UPDATE OF b`,
      [bookingId],
    );
    const row = res.rows[0];
    if (!row) throw new DomainError('NOT_FOUND', 'Booking not found.', 404);
    if (String(row.user_id) !== user.id) {
      throw new DomainError('FORBIDDEN', 'You can only cancel your own bookings.', 403);
    }

    const from = String(row.status) as BookingStatus;
    const paidCents = from === 'CONFIRMED' ? Number(row.total_cents) : 0;
    const quote = calculateRefundQuote(paidCents, new Date(row.event_start_at).toISOString(), nowMs);
    assertBookingTransition(from, quote.targetStatus);

    const updated = await client.query(
      `UPDATE public.bookings
       SET status = $1, refund_cents = $2, qr_token = NULL
       WHERE id = $3 AND status IN ('PENDING_PAYMENT', 'CONFIRMED')`,
      [quote.targetStatus, quote.refundAmountCents, bookingId],
    );
    if (updated.rowCount !== 1) {
      throw new DomainError('INVALID_TRANSITION', 'Booking was already cancelled or checked in.', 409);
    }

    if (shouldReleaseSeats(from, quote.targetStatus)) {
      await client.query(
        'UPDATE public.ticket_tiers SET available_qty = available_qty + $1 WHERE id = $2',
        [Number(row.quantity), String(row.tier_id)],
      );
      await insertDomainEvent(
        client,
        'SeatReleased',
        String(row.tier_id),
        'system',
        `Released ${Number(row.quantity)} seat(s) back to inventory`,
        { tierId: String(row.tier_id), quantity: Number(row.quantity), eventId: String(row.event_id) },
      );
      await promoteNextWaitlistEntry(client, String(row.tier_id), nowMs);
    }

    await insertDomainEvent(
      client,
      quote.refundAmountCents > 0 ? 'BookingRefunded' : 'BookingCancelled',
      bookingId,
      user.email,
      `${String(row.reference)} marked ${quote.targetStatus} (${quote.refundPercent}% refund)`,
      { refundAmountCents: quote.refundAmountCents, policyLabel: quote.policyLabel },
    );

    return pgGetBookingById(client, bookingId);
  });
}

export async function pgJoinWaitlist(
  user: AuthUser,
  input: { eventId: string; tierId: string; quantity: number },
) {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 4) {
    throw new DomainError('INVALID_QUANTITY', 'Waitlist requests support 1 to 4 seats.', 400);
  }
  const pool = getPgPool();
  const existing = await pool.query(
    `SELECT id FROM public.waitlist_entries
     WHERE tier_id = $1 AND user_id = $2 AND status IN ('WAITING', 'OFFERED')`,
    [input.tierId, user.id],
  );
  if (existing.rowCount && existing.rowCount > 0) {
    throw new DomainError('ALREADY_ON_WAITLIST', 'You are already in the waitlist for this tier.', 409);
  }

  const tierRes = await pool.query(
    'SELECT id, name FROM public.ticket_tiers WHERE id = $1 AND event_id = $2',
    [input.tierId, input.eventId],
  );
  const tier = tierRes.rows[0];
  if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found.', 404);

  const id = createId('wl');
  const joinedAtMs = Date.now();
  await pool.query(
    `INSERT INTO public.waitlist_entries
       (id, event_id, tier_id, user_id, attendee_name, quantity, status, joined_at_ms)
     VALUES ($1, $2, $3, $4, $5, $6, 'WAITING', $7)`,
    [id, input.eventId, input.tierId, user.id, user.name, input.quantity, joinedAtMs],
  );

  await insertDomainEvent(
    pool,
    'WaitlistJoined',
    id,
    user.email,
    `${user.name} joined FIFO waitlist for ${String(tier.name)}`,
    { tierId: input.tierId, eventId: input.eventId, quantity: input.quantity },
  );

  const posRes = await pool.query(
    `SELECT COUNT(*)::int AS cnt
     FROM public.waitlist_entries
     WHERE tier_id = $1 AND status IN ('WAITING', 'OFFERED') AND joined_at_ms <= $2`,
    [input.tierId, joinedAtMs],
  );

  return { id, status: 'WAITING', position: Number(posRes.rows[0].cnt), joinedAtMs };
}

export async function pgListUserBookings(userId: string) {
  await pgSweepExpirations(Date.now());
  const pool = getPgPool();
  const res = await pool.query(
    'SELECT id FROM public.bookings WHERE user_id = $1 ORDER BY created_at DESC',
    [userId],
  );
  const results = await Promise.all(res.rows.map((r) => pgGetBookingById(pool, String(r.id))));
  return results.filter(Boolean);
}

export async function pgListUserWaitlist(userId: string) {
  await pgSweepExpirations(Date.now());
  const res = await getPgPool().query(
    `SELECT w.*, e.title AS event_title, e.city AS event_city,
            t.name AS tier_name, t.price_cents, t.currency,
            (SELECT COUNT(*)::int
             FROM public.waitlist_entries w2
             WHERE w2.tier_id = w.tier_id
               AND w2.status IN ('WAITING', 'OFFERED')
               AND w2.joined_at_ms <= w.joined_at_ms) AS position
     FROM public.waitlist_entries w
     JOIN public.events e ON e.id = w.event_id
     JOIN public.ticket_tiers t ON t.id = w.tier_id
     WHERE w.user_id = $1
     ORDER BY w.joined_at_ms DESC`,
    [userId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    eventId: String(r.event_id),
    eventTitle: String(r.event_title),
    eventCity: String(r.event_city),
    tierId: String(r.tier_id),
    tierName: String(r.tier_name),
    priceCents: Number(r.price_cents),
    currency: String(r.currency),
    quantity: Number(r.quantity),
    status: String(r.status),
    joinedAtMs: Number(r.joined_at_ms),
    offerExpiresAtMs: r.offer_expires_at_ms ? Number(r.offer_expires_at_ms) : null,
    position: r.status === 'WAITING' || r.status === 'OFFERED' ? Number(r.position) : null,
  }));
}

export async function pgClaimWaitlistOffer(user: AuthUser, entryId: string) {
  await pgSweepExpirations(Date.now());
  return withTransaction(async (client) => {
    const res = await client.query(
      'SELECT * FROM public.waitlist_entries WHERE id = $1 FOR UPDATE',
      [entryId],
    );
    const entry = res.rows[0];
    if (!entry) throw new DomainError('NOT_FOUND', 'Waitlist entry not found.', 404);
    if (String(entry.user_id) !== user.id) {
      throw new DomainError('FORBIDDEN', 'This waitlist offer belongs to another attendee.', 403);
    }
    if (entry.status !== 'OFFERED' || Number(entry.offer_expires_at_ms) <= Date.now()) {
      throw new DomainError('OFFER_EXPIRED', 'This waitlist offer is no longer active.', 409);
    }

    const tierId = String(entry.tier_id);
    const eventId = String(entry.event_id);
    const qty = Number(entry.quantity);

    const dec = await client.query(
      'UPDATE public.ticket_tiers SET available_qty = available_qty - $1 WHERE id = $2 AND available_qty >= $1',
      [qty, tierId],
    );
    if (dec.rowCount !== 1) {
      throw new DomainError('SOLD_OUT', 'Seat was no longer available.', 409);
    }

    const tierRes = await client.query('SELECT price_cents, currency FROM public.ticket_tiers WHERE id = $1', [
      tierId,
    ]);
    const tier = tierRes.rows[0];

    const bookingId = createId('bkg');
    const reference = createBookingReference();
    const now = Date.now();
    const totalCents = multiplyMoney(Number(tier.price_cents), qty);

    await client.query(
      `INSERT INTO public.bookings
         (id, reference, event_id, tier_id, user_id, attendee_name, quantity, currency, total_cents, status, created_at, hold_expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'PENDING_PAYMENT', $10::timestamptz, $11::timestamptz)`,
      [
        bookingId,
        reference,
        eventId,
        tierId,
        user.id,
        user.name,
        qty,
        String(tier.currency),
        totalCents,
        new Date(now).toISOString(),
        new Date(now + HOLD_DURATION_MS).toISOString(),
      ],
    );

    await client.query("UPDATE public.waitlist_entries SET status = 'CONVERTED' WHERE id = $1", [entryId]);
    await insertDomainEvent(
      client,
      'BookingHoldCreated',
      bookingId,
      user.email,
      `Waitlist offer converted to hold ${reference}`,
      { waitlistEntryId: entryId, eventId, tierId },
    );

    return pgGetBookingById(client, bookingId);
  });
}

export async function pgVerifyAndCheckInTicket(staff: AuthUser, token: string) {
  const pool = getPgPool();
  let payload: ReturnType<typeof verifyTicketToken>;
  try {
    payload = verifyTicketToken(token, QR_SIGNING_SECRET);
  } catch (err) {
    await insertDomainEvent(
      pool,
      'CheckInRejected',
      'invalid-qr',
      staff.email,
      'Rejected forged or tampered QR ticket signature',
      { reason: 'INVALID_SIGNATURE' },
    );
    throw err;
  }

  const assignment = await pool.query(
    'SELECT 1 FROM public.staff_assignments WHERE event_id = $1 AND staff_user_id = $2',
    [payload.eventId, staff.id],
  );
  if (!assignment.rowCount) {
    await insertDomainEvent(
      pool,
      'CheckInRejected',
      payload.bookingId,
      staff.email,
      `Staff not assigned to event ${payload.eventId}`,
      { reason: 'FORBIDDEN' },
    );
    throw new DomainError('FORBIDDEN', 'You are not assigned to scan tickets for this event.', 403);
  }

  return withTransaction(async (client) => {
    const res = await client.query(
      `SELECT b.*, e.title AS event_title, t.name AS tier_name
       FROM public.bookings b
       JOIN public.events e ON e.id = b.event_id
       JOIN public.ticket_tiers t ON t.id = b.tier_id
       WHERE b.id = $1 AND b.reference = $2
       FOR UPDATE OF b`,
      [payload.bookingId, payload.reference],
    );
    const row = res.rows[0];
    if (!row) throw new DomainError('NOT_FOUND', 'Ticket record not found in ledger.', 404);

    if (row.status === 'CHECKED_IN') {
      await insertDomainEvent(
        client,
        'CheckInRejected',
        payload.bookingId,
        staff.email,
        `Blocked duplicate door scan for ${payload.reference}`,
        { reason: 'TICKET_ALREADY_USED' },
      );
      throw new DomainError(
        'TICKET_ALREADY_USED',
        `Duplicate scan blocked: ${payload.reference} already checked in.`,
        409,
      );
    }
    if (row.status !== 'CONFIRMED') {
      throw new DomainError(
        'INVALID_TRANSITION',
        `Ticket is ${String(row.status)} and cannot be admitted.`,
        409,
      );
    }

    const nowIso = new Date().toISOString();
    const updated = await client.query(
      `UPDATE public.bookings
       SET status = 'CHECKED_IN', checked_in_at = $1::timestamptz, checked_in_by = $2
       WHERE id = $3 AND status = 'CONFIRMED'`,
      [nowIso, staff.email, payload.bookingId],
    );
    if (updated.rowCount !== 1) {
      throw new DomainError('TICKET_ALREADY_USED', 'Ticket was already scanned.', 409);
    }

    await insertDomainEvent(
      client,
      'TicketCheckedIn',
      payload.bookingId,
      staff.email,
      `Admitted ${String(row.attendee_name)} (${payload.reference}) to ${String(row.event_title)}`,
      { reference: payload.reference, eventId: payload.eventId },
      nowIso,
    );

    return {
      reference: String(row.reference),
      attendeeName: String(row.attendee_name),
      eventTitle: String(row.event_title),
      tierName: String(row.tier_name),
      quantity: Number(row.quantity),
      checkedInAt: nowIso,
    };
  });
}

export async function pgCreateOrganizerEvent(
  organizer: AuthUser,
  input: {
    title: string;
    city: string;
    venue: string;
    category: string;
    languages: string;
    description: string;
    startAt: string;
    status: 'DRAFT' | 'PUBLISHED';
    tierName: string;
    priceCents: number;
    capacity: number;
  },
) {
  assertWholeCents(input.priceCents, 'priceCents');
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 5000) {
    throw new DomainError('INVALID_QUANTITY', 'Capacity must be between 1 and 5000.', 400);
  }
  const id = createId('evt');
  const tierId = createId('tier');
  const now = new Date().toISOString();
  const imageChoices = [
    '/src/assets/images/event_lagos_tech_summit_1798546171677.jpg',
    '/src/assets/images/event_tokyo_design_forum_1798546171910.jpg',
    '/src/assets/images/event_lisbon_travel_exchange_1798546174014.jpg',
    '/src/assets/images/event_madrid_culinary_night_1798546173558.jpg',
  ];
  const imageUrl = imageChoices[Math.floor(Math.random() * imageChoices.length)];

  await withTransaction(async (client) => {
    await client.query(
      `INSERT INTO public.events
         (id, organizer_id, title, city, venue, category, languages, description, image_url, start_at, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11, $12::timestamptz)`,
      [
        id,
        organizer.id,
        input.title.trim(),
        input.city.trim(),
        input.venue.trim(),
        input.category.trim(),
        input.languages.trim() || 'English · Spanish',
        input.description.trim(),
        imageUrl,
        input.startAt,
        input.status,
        now,
      ],
    );

    await client.query(
      `INSERT INTO public.ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
       VALUES ($1, $2, $3, 'USD', $4, $5, $5)`,
      [tierId, id, input.tierName.trim() || 'General Admission', input.priceCents, input.capacity],
    );

    if (input.status === 'PUBLISHED') {
      await client.query(
        `INSERT INTO public.staff_assignments (event_id, staff_user_id)
         SELECT $1, id FROM public.users WHERE role = 'staff'
         ON CONFLICT DO NOTHING`,
        [id],
      );
      await insertDomainEvent(
        client,
        'EventPublished',
        id,
        organizer.email,
        `Published "${input.title.trim()}" (${input.capacity} seats)`,
        { tierId, priceCents: input.priceCents },
        now,
      );
    }
  });

  const events = await pgListEvents({ includeDraftsForOrganizerId: organizer.id });
  return events.find((e) => e.id === id);
}

export async function pgUpdateOrganizerEvent(
  organizer: AuthUser,
  eventId: string,
  input: {
    title?: string;
    city?: string;
    venue?: string;
    category?: string;
    languages?: string;
    description?: string;
    startAt?: string;
    status?: 'DRAFT' | 'PUBLISHED';
  },
) {
  const pool = getPgPool();
  const res = await pool.query('SELECT * FROM public.events WHERE id = $1', [eventId]);
  const row = res.rows[0];
  if (!row) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
  if (String(row.organizer_id) !== organizer.id) {
    throw new DomainError('FORBIDDEN', 'You can only edit your own events.', 403);
  }

  const nextTitle = input.title?.trim() || String(row.title);
  const nextCity = input.city?.trim() || String(row.city);
  const nextVenue = input.venue?.trim() || String(row.venue);
  const nextCategory = input.category?.trim() || String(row.category);
  const nextLanguages = input.languages?.trim() || String(row.languages);
  const nextDescription =
    input.description !== undefined ? input.description.trim() : String(row.description);
  const nextStartAt = input.startAt ?? new Date(row.start_at).toISOString();
  if (Number.isNaN(Date.parse(nextStartAt))) {
    throw new DomainError('INVALID_INPUT', 'Provide a valid ISO start date.', 400);
  }
  const previousStatus = String(row.status) as 'DRAFT' | 'PUBLISHED';
  const nextStatus: 'DRAFT' | 'PUBLISHED' =
    input.status === 'DRAFT' || input.status === 'PUBLISHED' ? input.status : previousStatus;

  await pool.query(
    `UPDATE public.events
     SET title = $1, city = $2, venue = $3, category = $4, languages = $5,
         description = $6, start_at = $7::timestamptz, status = $8
     WHERE id = $9 AND organizer_id = $10`,
    [
      nextTitle,
      nextCity,
      nextVenue,
      nextCategory,
      nextLanguages,
      nextDescription,
      nextStartAt,
      nextStatus,
      eventId,
      organizer.id,
    ],
  );

  if (previousStatus === 'DRAFT' && nextStatus === 'PUBLISHED') {
    await pool.query(
      `INSERT INTO public.staff_assignments (event_id, staff_user_id)
       SELECT $1, id FROM public.users WHERE role = 'staff'
       ON CONFLICT DO NOTHING`,
      [eventId],
    );
    await insertDomainEvent(pool, 'EventPublished', eventId, organizer.email, `Published "${nextTitle}"`);
  }

  const events = await pgListEvents({ includeDraftsForOrganizerId: organizer.id });
  return events.find((e) => e.id === eventId);
}

export async function pgAddOrganizerTier(
  organizer: AuthUser,
  eventId: string,
  input: { name: string; priceCents: number; capacity: number; currency?: string },
) {
  const pool = getPgPool();
  const res = await pool.query('SELECT id, organizer_id FROM public.events WHERE id = $1', [eventId]);
  const row = res.rows[0];
  if (!row) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
  if (String(row.organizer_id) !== organizer.id) {
    throw new DomainError('FORBIDDEN', 'You can only manage tiers for your own events.', 403);
  }
  const name = input.name.trim();
  if (!name) throw new DomainError('INVALID_INPUT', 'Tier name is required.', 400);
  assertWholeCents(input.priceCents, 'priceCents');
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 5000) {
    throw new DomainError('INVALID_QUANTITY', 'Tier capacity must be between 1 and 5000.', 400);
  }
  const currency = (input.currency || 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
  await pool.query(
    `INSERT INTO public.ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
     VALUES ($1, $2, $3, $4, $5, $6, $6)`,
    [createId('tier'), eventId, name, currency, input.priceCents, input.capacity],
  );
  const events = await pgListEvents({ includeDraftsForOrganizerId: organizer.id });
  return events.find((e) => e.id === eventId);
}

export async function pgPublishOrganizerEvent(organizer: AuthUser, eventId: string) {
  const pool = getPgPool();
  const res = await pool.query('SELECT id, organizer_id, title FROM public.events WHERE id = $1', [
    eventId,
  ]);
  const row = res.rows[0];
  if (!row) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
  if (String(row.organizer_id) !== organizer.id) {
    throw new DomainError('FORBIDDEN', 'You can only publish your own events.', 403);
  }
  await pool.query("UPDATE public.events SET status = 'PUBLISHED' WHERE id = $1", [eventId]);
  await pool.query(
    `INSERT INTO public.staff_assignments (event_id, staff_user_id)
     SELECT $1, id FROM public.users WHERE role = 'staff'
     ON CONFLICT DO NOTHING`,
    [eventId],
  );
  await insertDomainEvent(
    pool,
    'EventPublished',
    eventId,
    organizer.email,
    `Published "${String(row.title)}"`,
  );
  return { ok: true };
}

export async function pgListOrganizerBookings(organizerId: string) {
  const res = await getPgPool().query(
    `SELECT b.id, b.reference, b.attendee_name, b.quantity, b.total_cents, b.refund_cents,
            b.currency, b.status, b.created_at, e.title AS event_title, t.name AS tier_name
     FROM public.bookings b
     JOIN public.events e ON e.id = b.event_id
     JOIN public.ticket_tiers t ON t.id = b.tier_id
     WHERE e.organizer_id = $1
     ORDER BY b.created_at DESC`,
    [organizerId],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    reference: String(r.reference),
    attendeeName: String(r.attendee_name),
    eventTitle: String(r.event_title),
    tierName: String(r.tier_name),
    quantity: Number(r.quantity),
    totalCents: Number(r.total_cents),
    refundCents: Number(r.refund_cents),
    currency: String(r.currency),
    status: String(r.status),
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function pgListRecentDomainEvents(limit = 30) {
  const res = await getPgPool().query(
    `SELECT id, type, aggregate_id, actor, summary, payload_json, timestamp
     FROM public.domain_events
     ORDER BY timestamp DESC
     LIMIT $1`,
    [limit],
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    type: String(r.type),
    aggregateId: String(r.aggregate_id),
    actor: String(r.actor),
    summary: String(r.summary),
    payload: (r.payload_json ?? {}) as Record<string, unknown>,
    timestamp: new Date(r.timestamp).toISOString(),
  }));
}

export async function pgListSavedPhrases() {
  const res = await getPgPool().query(
    `SELECT id, source_lang AS "sourceLang", target_lang AS "targetLang",
            source_text AS "sourceText", translated_text AS "translatedText",
            created_at AS "createdAt"
     FROM public.saved_phrases
     ORDER BY created_at DESC
     LIMIT 50`,
  );
  return res.rows.map((r) => ({
    ...r,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
}

export async function pgSavePhrase(input: {
  sourceLang: string;
  targetLang: string;
  sourceText: string;
  translatedText: string;
}) {
  const id = createId('phr');
  const createdAt = new Date().toISOString();
  await getPgPool().query(
    `INSERT INTO public.saved_phrases (id, source_lang, target_lang, source_text, translated_text, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::timestamptz)`,
    [id, input.sourceLang, input.targetLang, input.sourceText.trim(), input.translatedText.trim(), createdAt],
  );
  return { id, ...input, createdAt };
}

export async function pgDeletePhrase(id: string): Promise<void> {
  await getPgPool().query('DELETE FROM public.saved_phrases WHERE id = $1', [id]);
}
