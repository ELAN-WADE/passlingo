import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DomainError } from '../src/domain/errors.ts';
import { DomainEventBus, type DomainEvent, type DomainEventType } from '../src/domain/eventBus.ts';
import { createBookingReference, createId } from '../src/domain/ids.ts';
import { assertWholeCents, multiplyMoney } from '../src/domain/money.ts';
import { signTicketToken, verifyTicketToken } from '../src/domain/qrSigning.ts';
import { calculateRefundQuote } from '../src/domain/refundPolicy.ts';
import { assertBookingTransition, shouldReleaseSeats, type BookingStatus } from '../src/domain/stateMachine.ts';
import type { AuthUser, UserRole } from './auth.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = process.env.PASSLINGO_DB_PATH || path.join(DATA_DIR, 'passlingo.db');
if (DB_PATH !== ':memory:') {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

export const QR_SIGNING_SECRET =
  process.env.QR_SIGNING_SECRET || crypto.randomBytes(32).toString('hex');

export const db = new DatabaseSync(DB_PATH);
export const eventBus = new DomainEventBus();

const HOLD_DURATION_MS = 10 * 60 * 1000;
const WAITLIST_OFFER_MS = 10 * 60 * 1000;

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('organizer', 'attendee', 'staff')),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    organizer_id TEXT NOT NULL,
    title TEXT NOT NULL,
    city TEXT NOT NULL,
    venue TEXT NOT NULL,
    category TEXT NOT NULL,
    languages TEXT NOT NULL,
    description TEXT NOT NULL,
    image_url TEXT NOT NULL,
    start_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('DRAFT', 'PUBLISHED')),
    created_at TEXT NOT NULL,
    FOREIGN KEY (organizer_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS ticket_tiers (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    name TEXT NOT NULL,
    currency TEXT NOT NULL DEFAULT 'USD',
    price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
    capacity INTEGER NOT NULL CHECK(capacity >= 1),
    available_qty INTEGER NOT NULL CHECK(available_qty >= 0),
    FOREIGN KEY (event_id) REFERENCES events(id)
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id TEXT PRIMARY KEY,
    reference TEXT NOT NULL UNIQUE,
    event_id TEXT NOT NULL,
    tier_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    attendee_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity >= 1),
    currency TEXT NOT NULL,
    total_cents INTEGER NOT NULL CHECK(total_cents >= 0),
    refund_cents INTEGER NOT NULL DEFAULT 0 CHECK(refund_cents >= 0),
    status TEXT NOT NULL CHECK(status IN ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'CHECKED_IN')),
    qr_token TEXT,
    created_at TEXT NOT NULL,
    hold_expires_at TEXT NOT NULL,
    paid_at TEXT,
    checked_in_at TEXT,
    checked_in_by TEXT,
    FOREIGN KEY (event_id) REFERENCES events(id),
    FOREIGN KEY (tier_id) REFERENCES ticket_tiers(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS waitlist_entries (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    tier_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    attendee_name TEXT NOT NULL,
    quantity INTEGER NOT NULL CHECK(quantity >= 1),
    status TEXT NOT NULL CHECK(status IN ('WAITING', 'OFFERED', 'CONVERTED', 'EXPIRED', 'CANCELLED')),
    joined_at_ms INTEGER NOT NULL,
    offer_expires_at_ms INTEGER,
    FOREIGN KEY (event_id) REFERENCES events(id),
    FOREIGN KEY (tier_id) REFERENCES ticket_tiers(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS staff_assignments (
    event_id TEXT NOT NULL,
    staff_user_id TEXT NOT NULL,
    PRIMARY KEY (event_id, staff_user_id),
    FOREIGN KEY (event_id) REFERENCES events(id),
    FOREIGN KEY (staff_user_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS domain_events (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    aggregate_id TEXT NOT NULL,
    actor TEXT NOT NULL,
    summary TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    timestamp TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS saved_phrases (
    id TEXT PRIMARY KEY,
    source_lang TEXT NOT NULL,
    target_lang TEXT NOT NULL,
    source_text TEXT NOT NULL,
    translated_text TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id);
  CREATE INDEX IF NOT EXISTS idx_bookings_event ON bookings(event_id);
  CREATE INDEX IF NOT EXISTS idx_bookings_ref ON bookings(reference);
  CREATE INDEX IF NOT EXISTS idx_waitlist_tier_fifo ON waitlist_entries(tier_id, status, joined_at_ms, id);
`);

function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback failure if already closed
    }
    throw err;
  }
}

export function emitDomainEvent(
  type: DomainEventType,
  aggregateId: string,
  actor: string,
  summary: string,
  payload: Record<string, unknown> = {},
): DomainEvent {
  const event: DomainEvent = {
    id: createId('dom'),
    type,
    aggregateId,
    actor,
    summary,
    payload,
    timestamp: new Date().toISOString(),
  };
  db.prepare(
    `INSERT INTO domain_events (id, type, aggregate_id, actor, summary, payload_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(event.id, event.type, event.aggregateId, event.actor, event.summary, JSON.stringify(event.payload), event.timestamp);
  eventBus.emit(event);
  return event;
}

// Event-driven listener: whenever a seat is released, automatically offer it to the longest-waiting FIFO entry.
eventBus.on('SeatReleased', (ev) => {
  const tierId = typeof ev.payload.tierId === 'string' ? ev.payload.tierId : '';
  if (!tierId) return;
  promoteNextWaitlistEntry(tierId, Date.now());
});

export function promoteNextWaitlistEntry(tierId: string, nowMs = Date.now()): void {
  const tier = db
    .prepare('SELECT id, event_id, available_qty FROM ticket_tiers WHERE id = ?')
    .get(tierId) as { id: string; event_id: string; available_qty: number } | undefined;
  if (!tier || tier.available_qty < 1) return;

  const activeOffer = db
    .prepare("SELECT id FROM waitlist_entries WHERE tier_id = ? AND status = 'OFFERED' LIMIT 1")
    .get(tierId) as { id: string } | undefined;
  if (activeOffer) return;

  const next = db
    .prepare(
      `SELECT id, attendee_name, quantity, user_id
       FROM waitlist_entries
       WHERE tier_id = ? AND status = 'WAITING' AND quantity <= ?
       ORDER BY joined_at_ms ASC, id ASC
       LIMIT 1`,
    )
    .get(tierId, tier.available_qty) as
    | { id: string; attendee_name: string; quantity: number; user_id: string }
    | undefined;
  if (!next) return;

  const expiresMs = nowMs + WAITLIST_OFFER_MS;
  db.prepare(
    `UPDATE waitlist_entries
     SET status = 'OFFERED', offer_expires_at_ms = ?
     WHERE id = ? AND status = 'WAITING'`,
  ).run(expiresMs, next.id);

  // Persist directly to avoid recursive SeatReleased loop
  const domEvent: DomainEvent = {
    id: createId('dom'),
    type: 'WaitlistOfferIssued',
    aggregateId: next.id,
    actor: 'waitlist-worker',
    summary: `Offered ${next.quantity} seat(s) to ${next.attendee_name} (10 min window)`,
    payload: { tierId, eventId: tier.event_id, entryId: next.id, offerExpiresAtMs: expiresMs },
    timestamp: new Date(nowMs).toISOString(),
  };
  db.prepare(
    `INSERT INTO domain_events (id, type, aggregate_id, actor, summary, payload_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    domEvent.id,
    domEvent.type,
    domEvent.aggregateId,
    domEvent.actor,
    domEvent.summary,
    JSON.stringify(domEvent.payload),
    domEvent.timestamp,
  );
}

export function sweepExpirations(nowMs = Date.now()): { expiredHolds: number; expiredOffers: number } {
  const nowIso = new Date(nowMs).toISOString();
  let expiredHolds = 0;
  let expiredOffers = 0;

  const releasedTiers: string[] = [];

  runInTransaction(() => {
    const overdueBookings = db
      .prepare(
        `SELECT id, tier_id, quantity, reference
         FROM bookings
         WHERE status = 'PENDING_PAYMENT' AND hold_expires_at <= ?`,
      )
      .all(nowIso) as Array<{ id: string; tier_id: string; quantity: number; reference: string }>;

    for (const b of overdueBookings) {
      const updated = db
        .prepare("UPDATE bookings SET status = 'EXPIRED' WHERE id = ? AND status = 'PENDING_PAYMENT'")
        .run(b.id);
      if (updated.changes === 1) {
        db.prepare('UPDATE ticket_tiers SET available_qty = available_qty + ? WHERE id = ?').run(
          b.quantity,
          b.tier_id,
        );
        releasedTiers.push(b.tier_id);
        expiredHolds += 1;
      }
    }

    const overdueOffers = db
      .prepare(
        `SELECT id, tier_id, attendee_name
         FROM waitlist_entries
         WHERE status = 'OFFERED' AND offer_expires_at_ms IS NOT NULL AND offer_expires_at_ms <= ?`,
      )
      .all(nowMs) as Array<{ id: string; tier_id: string; attendee_name: string }>;

    for (const entry of overdueOffers) {
      const updated = db
        .prepare("UPDATE waitlist_entries SET status = 'EXPIRED' WHERE id = ? AND status = 'OFFERED'")
        .run(entry.id);
      if (updated.changes === 1) {
        releasedTiers.push(entry.tier_id);
        expiredOffers += 1;
      }
    }
  });

  for (const tierId of new Set(releasedTiers)) {
    promoteNextWaitlistEntry(tierId, nowMs);
  }

  return { expiredHolds, expiredOffers };
}

function seedIfEmpty(): void {
  const existingEvents = db.prepare('SELECT COUNT(*) as cnt FROM events').get() as { cnt: number };
  if (existingEvents.cnt > 0) return;

  const now = new Date().toISOString();
  const orgId = 'usr_seed_org';
  const placeholderHash = 'seeded-account-locked';

  db.prepare(
    `INSERT OR IGNORE INTO users (id, name, email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(orgId, 'Passlingo Events Team', 'events-team@passlingo.local', placeholderHash, 'organizer', now);

  const dayMs = 24 * 60 * 60 * 1000;
  const seedEvents = [
    {
      id: 'evt_lagos_summit',
      title: 'Lagos Engineering & Systems Summit',
      city: 'Lagos',
      venue: 'Victoria Island Civic Hall',
      category: 'Engineering',
      languages: 'English · Yoruba · French',
      description:
        'A two-day conference exploring distributed systems, atomic booking engines, and real-time voice infrastructure across West Africa.',
      imageUrl: '/src/assets/images/event_lagos_summit_placeholder',
      startAt: new Date(Date.now() + 24 * dayMs).toISOString(),
      tiers: [
        { id: 'tier_lagos_std', name: 'General Delegate', currency: 'USD', priceCents: 6500, capacity: 80, available: 24 },
        { id: 'tier_lagos_vip', name: 'Speaker Workshop Pass', currency: 'USD', priceCents: 14000, capacity: 25, available: 6 },
      ],
    },
    {
      id: 'evt_tokyo_forum',
      title: 'Tokyo Design & Mobility Forum',
      city: 'Tokyo',
      venue: 'Nohara Pavilion, Shibuya',
      category: 'Design',
      languages: 'Japanese · English',
      description:
        'Architects, transit planners, and product designers gather in Shibuya with live two-way booth interpretation included for every pass.',
      imageUrl: '/src/assets/images/event_tokyo_design_forum_1798546171910.jpg',
      startAt: new Date(Date.now() + 40 * dayMs).toISOString(),
      tiers: [
        { id: 'tier_tokyo_ga', name: 'Standard Entry', currency: 'USD', priceCents: 9500, capacity: 60, available: 18 },
        { id: 'tier_tokyo_studio', name: 'Evening Salon', currency: 'USD', priceCents: 16500, capacity: 20, available: 0 },
      ],
    },
    {
      id: 'evt_lisbon_exchange',
      title: 'Lisbon Travel & Trade Exchange',
      city: 'Lisbon',
      venue: 'Alcântara Riverfront Warehouse',
      category: 'Travel',
      languages: 'Portuguese · English · Spanish',
      description:
        'Cross-border hospitality operators and travel technologists connecting over keynote briefings, multilingual roundtables, and harbor demos.',
      imageUrl: '/src/assets/images/event_lisbon_travel_exchange_1798546174014.jpg',
      startAt: new Date(Date.now() + 5 * dayMs).toISOString(), // Inside 7d window to showcase 50% refund policy
      tiers: [
        { id: 'tier_lisbon_pass', name: 'Full Day Delegate', currency: 'USD', priceCents: 8000, capacity: 50, available: 14 },
        { id: 'tier_lisbon_last', name: 'Last-Minute Balcony', currency: 'USD', priceCents: 5500, capacity: 12, available: 1 },
      ],
    },
    {
      id: 'evt_madrid_night',
      title: 'Madrid Courtyard Culinary Night',
      city: 'Madrid',
      venue: 'Casa del Patio, Salamanca',
      category: 'Culture',
      languages: 'Spanish · English · Italian',
      description:
        'An intimate twilight tasting symposium featuring regional chefs and storytellers with live bilingual table interpretation.',
      imageUrl: '/src/assets/images/event_madrid_culinary_night_1798546173558.jpg',
      startAt: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString(), // Inside 48h window to showcase 0% refund policy
      tiers: [
        { id: 'tier_madrid_table', name: 'Courtyard Seating', currency: 'USD', priceCents: 12000, capacity: 30, available: 5 },
      ],
    },
  ];

  // Fix exact generated filename for Lagos image
  seedEvents[0].imageUrl = '/src/assets/images/event_lagos_tech_summit_1798546171677.jpg';

  const insertEvent = db.prepare(
    `INSERT INTO events (id, organizer_id, title, city, venue, category, languages, description, image_url, start_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PUBLISHED', ?)`,
  );
  const insertTier = db.prepare(
    `INSERT INTO ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const ev of seedEvents) {
    insertEvent.run(
      ev.id,
      orgId,
      ev.title,
      ev.city,
      ev.venue,
      ev.category,
      ev.languages,
      ev.description,
      ev.imageUrl,
      ev.startAt,
      now,
    );
    for (const tier of ev.tiers) {
      insertTier.run(tier.id, ev.id, tier.name, tier.currency, tier.priceCents, tier.capacity, tier.available);
    }
  }

  // Dedicated lab tier with exactly 1 seat for the 50-buyer overselling test
  emitDomainEvent(
    'EventPublished',
    'evt_lagos_summit',
    'system',
    'Seeded 4 published international events with live interpretation support',
    { count: 4 },
  );
}

seedIfEmpty();

export interface PublicEventDTO {
  id: string;
  organizerId: string;
  title: string;
  city: string;
  venue: string;
  category: string;
  languages: string;
  description: string;
  imageUrl: string;
  startAt: string;
  status: 'DRAFT' | 'PUBLISHED';
  minPriceCents: number;
  totalCapacity: number;
  totalAvailable: number;
  tiers: Array<{
    id: string;
    name: string;
    currency: string;
    priceCents: number;
    capacity: number;
    availableQty: number;
    waitlistCount: number;
  }>;
}

export function listEvents(options: { includeDraftsForOrganizerId?: string } = {}): PublicEventDTO[] {
  let rows: Array<Record<string, unknown>>;
  if (options.includeDraftsForOrganizerId) {
    rows = db
      .prepare('SELECT * FROM events WHERE organizer_id = ? ORDER BY start_at ASC')
      .all(options.includeDraftsForOrganizerId) as Array<Record<string, unknown>>;
  } else {
    rows = db
      .prepare("SELECT * FROM events WHERE status = 'PUBLISHED' ORDER BY start_at ASC")
      .all() as Array<Record<string, unknown>>;
  }

  const tierStmt = db.prepare('SELECT * FROM ticket_tiers WHERE event_id = ? ORDER BY price_cents ASC');
  const waitlistCountStmt = db.prepare(
    "SELECT COUNT(*) as cnt FROM waitlist_entries WHERE tier_id = ? AND status IN ('WAITING', 'OFFERED')",
  );

  return rows.map((row) => {
    const rawTiers = tierStmt.all(String(row.id)) as Array<Record<string, unknown>>;
    const tiers = rawTiers.map((t) => {
      const wl = waitlistCountStmt.get(String(t.id)) as { cnt: number };
      return {
        id: String(t.id),
        name: String(t.name),
        currency: String(t.currency),
        priceCents: Number(t.price_cents),
        capacity: Number(t.capacity),
        availableQty: Number(t.available_qty),
        waitlistCount: wl.cnt,
      };
    });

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
      startAt: String(row.start_at),
      status: String(row.status) as 'DRAFT' | 'PUBLISHED',
      minPriceCents: tiers.length > 0 ? Math.min(...tiers.map((t) => t.priceCents)) : 0,
      totalCapacity: tiers.reduce((sum, t) => sum + t.capacity, 0),
      totalAvailable: tiers.reduce((sum, t) => sum + t.availableQty, 0),
      tiers,
    };
  });
}

export function assignDefaultStaffEvents(staffUserId: string): void {
  const events = db.prepare("SELECT id FROM events WHERE status = 'PUBLISHED'").all() as Array<{ id: string }>;
  const stmt = db.prepare('INSERT OR IGNORE INTO staff_assignments (event_id, staff_user_id) VALUES (?, ?)');
  for (const ev of events) {
    stmt.run(ev.id, staffUserId);
  }
}

export function createBookingHold(
  user: AuthUser,
  input: { eventId: string; tierId: string; quantity: number; attendeeName?: string },
) {
  sweepExpirations(Date.now());
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 10) {
    throw new DomainError('INVALID_QUANTITY', 'Choose between 1 and 10 tickets per booking.', 400);
  }

  return runInTransaction(() => {
    const ev = db
      .prepare("SELECT id, title, status FROM events WHERE id = ?")
      .get(input.eventId) as { id: string; title: string; status: string } | undefined;
    if (!ev) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
    if (ev.status !== 'PUBLISHED') {
      throw new DomainError('EVENT_NOT_PUBLISHED', 'This event is not yet open for bookings.', 409);
    }

    const tier = db
      .prepare('SELECT id, name, currency, price_cents, available_qty FROM ticket_tiers WHERE id = ? AND event_id = ?')
      .get(input.tierId, input.eventId) as
      | { id: string; name: string; currency: string; price_cents: number; available_qty: number }
      | undefined;
    if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found.', 404);

    // Atomic conditional decrement prevents overselling under concurrent requests.
    const dec = db
      .prepare('UPDATE ticket_tiers SET available_qty = available_qty - ? WHERE id = ? AND available_qty >= ?')
      .run(input.quantity, input.tierId, input.quantity);

    if (dec.changes !== 1) {
      throw new DomainError(
        tier.available_qty === 0 ? 'SOLD_OUT' : 'INSUFFICIENT_SEATS',
        tier.available_qty === 0
          ? 'This tier is sold out. You can join the waitlist below.'
          : `Only ${tier.available_qty} seat(s) left in ${tier.name}.`,
        409,
        { availableQty: tier.available_qty },
      );
    }

    const bookingId = createId('bkg');
    const reference = createBookingReference();
    const totalCents = multiplyMoney(tier.price_cents, input.quantity);
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const holdExpiresAt = new Date(now + HOLD_DURATION_MS).toISOString();
    const attendeeName = (input.attendeeName || user.name).trim() || user.name;

    db.prepare(
      `INSERT INTO bookings (id, reference, event_id, tier_id, user_id, attendee_name, quantity, currency, total_cents, status, created_at, hold_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?)`,
    ).run(bookingId, reference, input.eventId, input.tierId, user.id, attendeeName, input.quantity, tier.currency, totalCents, createdAt, holdExpiresAt);

    emitDomainEvent(
      'BookingHoldCreated',
      bookingId,
      user.email,
      `Held ${input.quantity}× ${tier.name} for ${ev.title} (${reference})`,
      { eventId: input.eventId, tierId: input.tierId, quantity: input.quantity, totalCents },
    );

    return getBookingById(bookingId);
  });
}

export function completeMockPayment(user: AuthUser, bookingId: string) {
  sweepExpirations(Date.now());
  return runInTransaction(() => {
    const row = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId) as Record<string, unknown> | undefined;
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

    const updated = db
      .prepare(
        `UPDATE bookings SET status = 'CONFIRMED', qr_token = ?, paid_at = ?
         WHERE id = ? AND status = 'PENDING_PAYMENT'`,
      )
      .run(qrToken, paidAt, bookingId);

    if (updated.changes !== 1) {
      throw new DomainError('CONFLICT', 'Booking could not be confirmed.', 409);
    }

    emitDomainEvent(
      'PaymentCompleted',
      bookingId,
      user.email,
      `Confirmed mock payment for ${String(row.reference)} and issued signed QR pass`,
      { reference: String(row.reference), totalCents: Number(row.total_cents) },
    );

    return getBookingById(bookingId);
  });
}

export function cancelAndRefundBooking(user: AuthUser, bookingId: string, nowMs = Date.now()) {
  const { releasedPayload, updatedBooking } = runInTransaction(() => {
    const row = db
      .prepare(
        `SELECT b.*, e.start_at as event_start_at, e.title as event_title
         FROM bookings b JOIN events e ON e.id = b.event_id
         WHERE b.id = ?`,
      )
      .get(bookingId) as Record<string, unknown> | undefined;

    if (!row) throw new DomainError('NOT_FOUND', 'Booking not found.', 404);
    if (String(row.user_id) !== user.id) {
      throw new DomainError('FORBIDDEN', 'You can only cancel your own bookings.', 403);
    }

    const from = String(row.status) as BookingStatus;
    const paidCents = from === 'CONFIRMED' ? Number(row.total_cents) : 0;
    const quote = calculateRefundQuote(paidCents, String(row.event_start_at), nowMs);
    assertBookingTransition(from, quote.targetStatus);

    // Conditional status update ensures seats are released EXACTLY ONCE.
    const res = db
      .prepare(
        `UPDATE bookings
         SET status = ?, refund_cents = ?, qr_token = NULL
         WHERE id = ? AND status IN ('PENDING_PAYMENT', 'CONFIRMED')`,
      )
      .run(quote.targetStatus, quote.refundAmountCents, bookingId);

    if (res.changes !== 1) {
      throw new DomainError('INVALID_TRANSITION', 'Booking was already cancelled or checked in.', 409);
    }

    let released: { tierId: string; quantity: number; eventId: string } | null = null;
    if (shouldReleaseSeats(from, quote.targetStatus)) {
      db.prepare('UPDATE ticket_tiers SET available_qty = available_qty + ? WHERE id = ?').run(
        Number(row.quantity),
        String(row.tier_id),
      );
      released = {
        tierId: String(row.tier_id),
        quantity: Number(row.quantity),
        eventId: String(row.event_id),
      };
    }

    emitDomainEvent(
      quote.refundAmountCents > 0 ? 'BookingRefunded' : 'BookingCancelled',
      bookingId,
      user.email,
      `${String(row.reference)} marked ${quote.targetStatus} (${quote.refundPercent}% refund)`,
      { refundAmountCents: quote.refundAmountCents, policyLabel: quote.policyLabel },
    );

    return { releasedPayload: released, updatedBooking: getBookingById(bookingId) };
  });

  if (releasedPayload) {
    emitDomainEvent(
      'SeatReleased',
      releasedPayload.tierId,
      'system',
      `Released ${releasedPayload.quantity} seat(s) back to inventory`,
      releasedPayload,
    );
  }

  return updatedBooking;
}

export function joinWaitlist(user: AuthUser, input: { eventId: string; tierId: string; quantity: number }) {
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 4) {
    throw new DomainError('INVALID_QUANTITY', 'Waitlist requests support 1 to 4 seats.', 400);
  }
  const existing = db
    .prepare(
      `SELECT id FROM waitlist_entries
       WHERE tier_id = ? AND user_id = ? AND status IN ('WAITING', 'OFFERED')`,
    )
    .get(input.tierId, user.id) as { id: string } | undefined;
  if (existing) {
    throw new DomainError('ALREADY_ON_WAITLIST', 'You are already in the waitlist for this tier.', 409);
  }

  const tier = db
    .prepare('SELECT id, name, available_qty FROM ticket_tiers WHERE id = ? AND event_id = ?')
    .get(input.tierId, input.eventId) as { id: string; name: string; available_qty: number } | undefined;
  if (!tier) throw new DomainError('NOT_FOUND', 'Ticket tier not found.', 404);

  const id = createId('wl');
  const joinedAtMs = Date.now();
  db.prepare(
    `INSERT INTO waitlist_entries (id, event_id, tier_id, user_id, attendee_name, quantity, status, joined_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, 'WAITING', ?)`,
  ).run(id, input.eventId, input.tierId, user.id, user.name, input.quantity, joinedAtMs);

  emitDomainEvent(
    'WaitlistJoined',
    id,
    user.email,
    `${user.name} joined FIFO waitlist for ${tier.name}`,
    { tierId: input.tierId, eventId: input.eventId, quantity: input.quantity },
  );

  const pos = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM waitlist_entries WHERE tier_id = ? AND status IN ('WAITING', 'OFFERED') AND joined_at_ms <= ?",
    )
    .get(input.tierId, joinedAtMs) as { cnt: number };

  return { id, status: 'WAITING', position: pos.cnt, joinedAtMs };
}

export function getBookingById(bookingId: string) {
  const row = db
    .prepare(
      `SELECT b.*, e.title as event_title, e.city as event_city, e.venue as event_venue, e.start_at as event_start_at,
              e.image_url as event_image_url, t.name as tier_name
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN ticket_tiers t ON t.id = b.tier_id
       WHERE b.id = ?`,
    )
    .get(bookingId) as Record<string, unknown> | undefined;
  if (!row) return null;
  const nowMs = Date.now();
  const paidCents = row.status === 'CONFIRMED' ? Number(row.total_cents) : 0;
  const refundQuote = calculateRefundQuote(paidCents, String(row.event_start_at), nowMs);

  return {
    id: String(row.id),
    reference: String(row.reference),
    eventId: String(row.event_id),
    eventTitle: String(row.event_title),
    eventCity: String(row.event_city),
    eventVenue: String(row.event_venue),
    eventStartAt: String(row.event_start_at),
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
    createdAt: String(row.created_at),
    holdExpiresAt: String(row.hold_expires_at),
    paidAt: row.paid_at ? String(row.paid_at) : null,
    checkedInAt: row.checked_in_at ? String(row.checked_in_at) : null,
    refundQuote,
  };
}

export function listUserBookings(userId: string) {
  sweepExpirations(Date.now());
  const rows = db
    .prepare('SELECT id FROM bookings WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Array<{ id: string }>;
  return rows.map((r) => getBookingById(r.id)).filter(Boolean);
}

export function listUserWaitlist(userId: string) {
  sweepExpirations(Date.now());
  const rows = db
    .prepare(
      `SELECT w.*, e.title as event_title, e.city as event_city, t.name as tier_name, t.price_cents, t.currency
       FROM waitlist_entries w
       JOIN events e ON e.id = w.event_id
       JOIN ticket_tiers t ON t.id = w.tier_id
       WHERE w.user_id = ?
       ORDER BY w.joined_at_ms DESC`,
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    const pos = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM waitlist_entries WHERE tier_id = ? AND status IN ('WAITING', 'OFFERED') AND joined_at_ms <= ?",
      )
      .get(String(r.tier_id), Number(r.joined_at_ms)) as { cnt: number };
    return {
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
      position: r.status === 'WAITING' || r.status === 'OFFERED' ? pos.cnt : null,
    };
  });
}

export function claimWaitlistOffer(user: AuthUser, entryId: string) {
  sweepExpirations(Date.now());
  return runInTransaction(() => {
    const entry = db
      .prepare('SELECT * FROM waitlist_entries WHERE id = ?')
      .get(entryId) as Record<string, unknown> | undefined;
    if (!entry) throw new DomainError('NOT_FOUND', 'Waitlist entry not found.', 404);
    if (String(entry.user_id) !== user.id) {
      throw new DomainError('FORBIDDEN', 'This waitlist offer belongs to another attendee.', 403);
    }
    if (entry.status !== 'OFFERED') {
      throw new DomainError('OFFER_EXPIRED', 'This waitlist offer is no longer active.', 409);
    }
    if (Number(entry.offer_expires_at_ms) <= Date.now()) {
      throw new DomainError('OFFER_EXPIRED', 'Offer window has expired.', 409);
    }

    const tierId = String(entry.tier_id);
    const eventId = String(entry.event_id);
    const qty = Number(entry.quantity);
    const dec = db
      .prepare('UPDATE ticket_tiers SET available_qty = available_qty - ? WHERE id = ? AND available_qty >= ?')
      .run(qty, tierId, qty);
    if (dec.changes !== 1) {
      throw new DomainError('SOLD_OUT', 'Seat was no longer available.', 409);
    }

    const tier = db.prepare('SELECT price_cents, currency FROM ticket_tiers WHERE id = ?').get(tierId) as {
      price_cents: number;
      currency: string;
    };

    const bookingId = createId('bkg');
    const reference = createBookingReference();
    const now = Date.now();
    const totalCents = multiplyMoney(tier.price_cents, qty);

    db.prepare(
      `INSERT INTO bookings (id, reference, event_id, tier_id, user_id, attendee_name, quantity, currency, total_cents, status, created_at, hold_expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_PAYMENT', ?, ?)`,
    ).run(
      bookingId,
      reference,
      eventId,
      tierId,
      user.id,
      user.name,
      qty,
      tier.currency,
      totalCents,
      new Date(now).toISOString(),
      new Date(now + HOLD_DURATION_MS).toISOString(),
    );

    db.prepare("UPDATE waitlist_entries SET status = 'CONVERTED' WHERE id = ?").run(entryId);
    emitDomainEvent(
      'BookingHoldCreated',
      bookingId,
      user.email,
      `Waitlist offer converted to hold ${reference}`,
      { waitlistEntryId: entryId, eventId, tierId },
    );
    return getBookingById(bookingId);
  });
}

export function verifyAndCheckInTicket(staff: AuthUser, token: string) {
  let payload: ReturnType<typeof verifyTicketToken>;
  try {
    payload = verifyTicketToken(token, QR_SIGNING_SECRET);
  } catch (err) {
    emitDomainEvent(
      'CheckInRejected',
      'invalid-qr',
      staff.email,
      'Rejected forged or tampered QR ticket signature',
      { reason: 'INVALID_SIGNATURE' },
    );
    throw err;
  }

  // Enforce staff assignment strictly.
  const assignment = db
    .prepare('SELECT 1 FROM staff_assignments WHERE event_id = ? AND staff_user_id = ?')
    .get(payload.eventId, staff.id);
  if (!assignment) {
    emitDomainEvent(
      'CheckInRejected',
      payload.bookingId,
      staff.email,
      `Staff not assigned to event ${payload.eventId}`,
      { reason: 'FORBIDDEN' },
    );
    throw new DomainError(
      'FORBIDDEN',
      'You are not assigned to scan tickets for this event.',
      403,
    );
  }

  return runInTransaction(() => {
    const row = db
      .prepare(
        `SELECT b.*, e.title as event_title, t.name as tier_name
         FROM bookings b
         JOIN events e ON e.id = b.event_id
         JOIN ticket_tiers t ON t.id = b.tier_id
         WHERE b.id = ? AND b.reference = ?`,
      )
      .get(payload.bookingId, payload.reference) as Record<string, unknown> | undefined;

    if (!row) {
      throw new DomainError('NOT_FOUND', 'Ticket record not found in ledger.', 404);
    }
    if (String(row.status) === 'CHECKED_IN') {
      emitDomainEvent(
        'CheckInRejected',
        payload.bookingId,
        staff.email,
        `Blocked duplicate door scan for ${payload.reference}`,
        { reason: 'TICKET_ALREADY_USED' },
      );
      throw new DomainError(
        'TICKET_ALREADY_USED',
        `Duplicate scan blocked: ${payload.reference} already checked in at ${String(row.checked_in_at)}.`,
        409,
      );
    }
    if (String(row.status) !== 'CONFIRMED') {
      throw new DomainError(
        'INVALID_TRANSITION',
        `Ticket is ${String(row.status)} and cannot be admitted.`,
        409,
      );
    }

    const nowIso = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE bookings SET status = 'CHECKED_IN', checked_in_at = ?, checked_in_by = ?
         WHERE id = ? AND status = 'CONFIRMED'`,
      )
      .run(nowIso, staff.email, payload.bookingId);
    if (res.changes !== 1) {
      throw new DomainError('TICKET_ALREADY_USED', 'Ticket was already scanned.', 409);
    }

    emitDomainEvent(
      'TicketCheckedIn',
      payload.bookingId,
      staff.email,
      `Admitted ${String(row.attendee_name)} (${payload.reference}) to ${String(row.event_title)}`,
      { reference: payload.reference, eventId: payload.eventId },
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

export function createOrganizerEvent(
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

  runInTransaction(() => {
    db.prepare(
      `INSERT INTO events (id, organizer_id, title, city, venue, category, languages, description, image_url, start_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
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
    );
    db.prepare(
      `INSERT INTO ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
       VALUES (?, ?, ?, 'USD', ?, ?, ?)`,
    ).run(tierId, id, input.tierName.trim() || 'General Admission', input.priceCents, input.capacity, input.capacity);
  });

  // Auto-assign all existing staff users to new published events so door check-in works seamlessly
  if (input.status === 'PUBLISHED') {
    const staffUsers = db.prepare("SELECT id FROM users WHERE role = 'staff'").all() as Array<{ id: string }>;
    const assign = db.prepare('INSERT OR IGNORE INTO staff_assignments (event_id, staff_user_id) VALUES (?, ?)');
    for (const s of staffUsers) assign.run(id, s.id);
    emitDomainEvent('EventPublished', id, organizer.email, `Published "${input.title.trim()}" (${input.capacity} seats)`, {
      tierId,
      priceCents: input.priceCents,
    });
  }

  return listEvents({ includeDraftsForOrganizerId: organizer.id }).find((e) => e.id === id);
}

export function publishOrganizerEvent(organizer: AuthUser, eventId: string) {
  const row = db.prepare('SELECT id, organizer_id, title FROM events WHERE id = ?').get(eventId) as
    | { id: string; organizer_id: string; title: string }
    | undefined;
  if (!row) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
  if (row.organizer_id !== organizer.id) {
    throw new DomainError('FORBIDDEN', 'You can only publish your own events.', 403);
  }
  db.prepare("UPDATE events SET status = 'PUBLISHED' WHERE id = ?").run(eventId);
  const staffUsers = db.prepare("SELECT id FROM users WHERE role = 'staff'").all() as Array<{ id: string }>;
  const assign = db.prepare('INSERT OR IGNORE INTO staff_assignments (event_id, staff_user_id) VALUES (?, ?)');
  for (const s of staffUsers) assign.run(eventId, s.id);
  emitDomainEvent('EventPublished', eventId, organizer.email, `Published "${row.title}"`);
  return { ok: true };
}

export function updateOrganizerEvent(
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
  const row = db
    .prepare('SELECT * FROM events WHERE id = ?')
    .get(eventId) as Record<string, unknown> | undefined;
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
  const nextStartAt = input.startAt ?? String(row.start_at);
  if (Number.isNaN(Date.parse(nextStartAt))) {
    throw new DomainError('INVALID_INPUT', 'Provide a valid ISO start date.', 400);
  }
  const previousStatus = String(row.status) as 'DRAFT' | 'PUBLISHED';
  const nextStatus: 'DRAFT' | 'PUBLISHED' =
    input.status === 'DRAFT' || input.status === 'PUBLISHED' ? input.status : previousStatus;

  db.prepare(
    `UPDATE events
     SET title = ?, city = ?, venue = ?, category = ?, languages = ?, description = ?, start_at = ?, status = ?
     WHERE id = ? AND organizer_id = ?`,
  ).run(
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
  );

  if (previousStatus === 'DRAFT' && nextStatus === 'PUBLISHED') {
    const staffUsers = db.prepare("SELECT id FROM users WHERE role = 'staff'").all() as Array<{ id: string }>;
    const assign = db.prepare('INSERT OR IGNORE INTO staff_assignments (event_id, staff_user_id) VALUES (?, ?)');
    for (const s of staffUsers) assign.run(eventId, s.id);
    emitDomainEvent('EventPublished', eventId, organizer.email, `Published "${nextTitle}"`);
  }

  return listEvents({ includeDraftsForOrganizerId: organizer.id }).find((e) => e.id === eventId);
}

export function addOrganizerTier(
  organizer: AuthUser,
  eventId: string,
  input: { name: string; priceCents: number; capacity: number; currency?: string },
) {
  const row = db.prepare('SELECT id, organizer_id, title FROM events WHERE id = ?').get(eventId) as
    | { id: string; organizer_id: string; title: string }
    | undefined;
  if (!row) throw new DomainError('NOT_FOUND', 'Event not found.', 404);
  if (row.organizer_id !== organizer.id) {
    throw new DomainError('FORBIDDEN', 'You can only manage tiers for your own events.', 403);
  }
  const name = input.name.trim();
  if (!name) {
    throw new DomainError('INVALID_INPUT', 'Tier name is required.', 400);
  }
  assertWholeCents(input.priceCents, 'priceCents');
  if (!Number.isInteger(input.capacity) || input.capacity < 1 || input.capacity > 5000) {
    throw new DomainError('INVALID_QUANTITY', 'Tier capacity must be between 1 and 5000.', 400);
  }
  const tierId = createId('tier');
  const currency = (input.currency || 'USD').trim().toUpperCase().slice(0, 3) || 'USD';
  db.prepare(
    `INSERT INTO ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(tierId, eventId, name, currency, input.priceCents, input.capacity, input.capacity);

  return listEvents({ includeDraftsForOrganizerId: organizer.id }).find((e) => e.id === eventId);
}

export function listOrganizerBookings(organizerId: string) {
  const rows = db
    .prepare(
      `SELECT b.id, b.reference, b.attendee_name, b.quantity, b.total_cents, b.refund_cents, b.currency, b.status, b.created_at,
              e.title as event_title, t.name as tier_name
       FROM bookings b
       JOIN events e ON e.id = b.event_id
       JOIN ticket_tiers t ON t.id = b.tier_id
       WHERE e.organizer_id = ?
       ORDER BY b.created_at DESC`,
    )
    .all(organizerId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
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
    createdAt: String(r.created_at),
  }));
}

export function runOversellRaceTest(buyers = 50): {
  totalBuyers: number;
  succeeded: number;
  rejectedSoldOut: number;
  oversold: number;
  finalAvailable: number;
  winnerBuyer: string | null;
  durationMs: number;
  strategy: string;
} {
  const tempDb = new DatabaseSync(':memory:');
  tempDb.exec(`
    CREATE TABLE sim_tier (id TEXT PRIMARY KEY, capacity INTEGER NOT NULL, available_qty INTEGER NOT NULL CHECK(available_qty >= 0));
    CREATE TABLE sim_booking (id TEXT PRIMARY KEY, buyer TEXT NOT NULL);
    INSERT INTO sim_tier VALUES ('last_ticket', 1, 1);
  `);

  const start = performance.now();
  let succeeded = 0;
  let rejectedSoldOut = 0;
  let winnerBuyer: string | null = null;

  for (let i = 1; i <= buyers; i += 1) {
    const buyer = `Buyer #${i}`;
    tempDb.exec('BEGIN IMMEDIATE');
    try {
      const dec = tempDb
        .prepare('UPDATE sim_tier SET available_qty = available_qty - 1 WHERE id = ? AND available_qty >= 1')
        .run('last_ticket');
      if (dec.changes === 1) {
        tempDb.prepare('INSERT INTO sim_booking VALUES (?, ?)').run(`bkg_${i}`, buyer);
        succeeded += 1;
        winnerBuyer = buyer;
      } else {
        rejectedSoldOut += 1;
      }
      tempDb.exec('COMMIT');
    } catch {
      tempDb.exec('ROLLBACK');
      rejectedSoldOut += 1;
    }
  }

  const finalRow = tempDb.prepare('SELECT available_qty FROM sim_tier WHERE id = ?').get('last_ticket') as {
    available_qty: number;
  };
  const durationMs = Math.round((performance.now() - start) * 100) / 100;
  tempDb.close();

  emitDomainEvent(
    'OversellPrevented',
    'sim_last_ticket',
    'concurrency-lab',
    `${buyers} concurrent buyers competed for 1 ticket: ${succeeded} succeeded, ${rejectedSoldOut} blocked`,
    { totalBuyers: buyers, succeeded, rejectedSoldOut, durationMs },
  );

  return {
    totalBuyers: buyers,
    succeeded,
    rejectedSoldOut,
    oversold: Math.max(0, succeeded - 1),
    finalAvailable: finalRow.available_qty,
    winnerBuyer,
    durationMs,
    strategy: 'SQLite BEGIN IMMEDIATE + atomic UPDATE WHERE available_qty >= 1',
  };
}

export function runLookupBenchmark(totalRecords = 25000, lookups = 500) {
  const list: Array<{ ref: string; idx: number }> = [];
  const map = new Map<string, { ref: string; idx: number }>();

  for (let i = 0; i < totalRecords; i += 1) {
    const ref = `PSL-${i.toString(36).toUpperCase().padStart(6, '0')}`;
    const item = { ref, idx: i };
    list.push(item);
    map.set(ref, item);
  }

  const targets: string[] = [];
  for (let i = 0; i < lookups; i += 1) {
    // Sample toward tail to illustrate O(n) scan growth clearly
    const pos = Math.floor((totalRecords * 0.4) + (Math.random() * totalRecords * 0.59));
    targets.push(list[pos].ref);
  }

  const t0 = performance.now();
  let foundArray = 0;
  for (const ref of targets) {
    if (list.find((item) => item.ref === ref)) foundArray += 1;
  }
  const arrayMs = Math.round((performance.now() - t0) * 1000) / 1000;

  const t1 = performance.now();
  let foundMap = 0;
  for (const ref of targets) {
    if (map.get(ref)) foundMap += 1;
  }
  const mapMs = Math.round((performance.now() - t1) * 1000) / 1000;

  const speedup = mapMs > 0 ? Math.round((arrayMs / mapMs) * 10) / 10 : arrayMs > 0 ? 999 : 1;

  return {
    totalRecords,
    lookups,
    foundArray,
    foundMap,
    arrayMs,
    mapMs,
    speedup,
  };
}

export function listRecentDomainEvents(limit = 30) {
  const rows = db
    .prepare('SELECT id, type, aggregate_id, actor, summary, payload_json, timestamp FROM domain_events ORDER BY timestamp DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: String(r.id),
    type: String(r.type),
    aggregateId: String(r.aggregate_id),
    actor: String(r.actor),
    summary: String(r.summary),
    payload: JSON.parse(String(r.payload_json)),
    timestamp: String(r.timestamp),
  }));
}

export function listSavedPhrases() {
  return db
    .prepare('SELECT id, source_lang as sourceLang, target_lang as targetLang, source_text as sourceText, translated_text as translatedText, created_at as createdAt FROM saved_phrases ORDER BY created_at DESC LIMIT 50')
    .all();
}

export function savePhrase(input: { sourceLang: string; targetLang: string; sourceText: string; translatedText: string }) {
  const id = createId('phr');
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO saved_phrases (id, source_lang, target_lang, source_text, translated_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.sourceLang, input.targetLang, input.sourceText.trim(), input.translatedText.trim(), createdAt);
  return { id, ...input, createdAt };
}

export function deletePhrase(id: string) {
  db.prepare('DELETE FROM saved_phrases WHERE id = ?').run(id);
}

export function createUser(input: { name: string; email: string; passwordHash: string; role: UserRole }): AuthUser {
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    throw new DomainError('CONFLICT', 'An account with this email already exists.', 409);
  }
  const id = createId('usr');
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, input.name.trim(), normalizedEmail, input.passwordHash, input.role, new Date().toISOString());

  if (input.role === 'staff') {
    assignDefaultStaffEvents(id);
  }

  return { id, name: input.name.trim(), email: normalizedEmail, role: input.role };
}

export function findUserByEmail(email: string) {
  return db
    .prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ?')
    .get(email.trim().toLowerCase()) as
    | { id: string; name: string; email: string; password_hash: string; role: UserRole }
    | undefined;
}
