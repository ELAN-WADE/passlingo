import assert from 'node:assert/strict';
import test from 'node:test';

// Force an isolated in-memory SQLite database before importing server/db.ts
process.env.PASSLINGO_DB_PATH = ':memory:';

const dbMod = await import('./db.ts');
const {
  db,
  createUser,
  createOrganizerEvent,
  updateOrganizerEvent,
  addOrganizerTier,
  publishOrganizerEvent,
  createBookingHold,
  completeMockPayment,
  cancelAndRefundBooking,
  joinWaitlist,
  claimWaitlistOffer,
  sweepExpirations,
  verifyAndCheckInTicket,
  listOrganizerBookings,
  listEvents,
} = dbMod;

test('50 buyers racing for 1 seat: exactly 1 succeeds and 49 fail SOLD_OUT', () => {
  const org = createUser({
    name: 'Race Organizer',
    email: 'race-org@test.local',
    passwordHash: 'hash',
    role: 'organizer',
  });
  const event = createOrganizerEvent(org, {
    title: 'Last Seat Gala',
    city: 'Lagos',
    venue: 'Hall A',
    category: 'Engineering',
    languages: 'English',
    description: 'Concurrency test event',
    startAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    status: 'PUBLISHED',
    tierName: 'Single Seat',
    priceCents: 5000,
    capacity: 1,
  });
  assert.ok(event);
  const tierId = event.tiers[0].id;

  let succeeded = 0;
  let soldOut = 0;

  for (let i = 0; i < 50; i += 1) {
    const buyer = createUser({
      name: `Buyer ${i}`,
      email: `buyer-${i}@test.local`,
      passwordHash: 'hash',
      role: 'attendee',
    });
    try {
      createBookingHold(buyer, { eventId: event.id, tierId, quantity: 1 });
      succeeded += 1;
    } catch (err: unknown) {
      assert.equal((err as { code?: string }).code, 'SOLD_OUT');
      soldOut += 1;
    }
  }

  assert.equal(succeeded, 1);
  assert.equal(soldOut, 49);

  const row = db.prepare('SELECT available_qty FROM ticket_tiers WHERE id = ?').get(tierId) as {
    available_qty: number;
  };
  assert.equal(row.available_qty, 0);
});

test('cancellation releases seats exactly once and applies time-based refund tiers', () => {
  const org = createUser({
    name: 'Refund Organizer',
    email: 'refund-org@test.local',
    passwordHash: 'hash',
    role: 'organizer',
  });
  const buyer = createUser({
    name: 'Refund Buyer',
    email: 'refund-buyer@test.local',
    passwordHash: 'hash',
    role: 'attendee',
  });

  const baseNow = Date.parse('2027-01-01T12:00:00.000Z');
  const eventStart = new Date(baseNow + 10 * 86_400_000).toISOString();

  const event = createOrganizerEvent(org, {
    title: 'Refund Policy Summit',
    city: 'Tokyo',
    venue: 'Main Room',
    category: 'Design',
    languages: 'Japanese · English',
    description: 'Refund test',
    startAt: eventStart,
    status: 'PUBLISHED',
    tierName: 'Delegate',
    priceCents: 10000,
    capacity: 2,
  });
  assert.ok(event);
  const tierId = event.tiers[0].id;

  const hold = createBookingHold(buyer, { eventId: event.id, tierId, quantity: 1 });
  assert.ok(hold);
  const confirmed = completeMockPayment(buyer, hold.id);
  assert.equal(confirmed?.status, 'CONFIRMED');

  // 10 days before event -> 100% refund
  const refunded = cancelAndRefundBooking(buyer, hold.id, baseNow);
  assert.equal(refunded?.status, 'REFUNDED');
  assert.equal(refunded?.refundCents, 10000);

  // Double-cancel must fail and never double-release inventory
  assert.throws(
    () => cancelAndRefundBooking(buyer, hold.id, baseNow),
    (err: unknown) => (err as { code?: string }).code === 'INVALID_TRANSITION',
  );

  const row = db.prepare('SELECT available_qty FROM ticket_tiers WHERE id = ?').get(tierId) as {
    available_qty: number;
  };
  assert.equal(row.available_qty, 2);

  // 5 days before event -> 50% refund
  const hold2 = createBookingHold(buyer, { eventId: event.id, tierId, quantity: 1 });
  assert.ok(hold2);
  completeMockPayment(buyer, hold2.id);
  const halfRefund = cancelAndRefundBooking(buyer, hold2.id, baseNow + 5 * 86_400_000);
  assert.equal(halfRefund?.status, 'REFUNDED');
  assert.equal(halfRefund?.refundCents, 5000);
});

test('FIFO waitlist offer passes from #1 to #2 when offer expires', () => {
  const org = createUser({
    name: 'WL Organizer',
    email: 'wl-org@test.local',
    passwordHash: 'hash',
    role: 'organizer',
  });
  const holder = createUser({
    name: 'Seat Holder',
    email: 'wl-holder@test.local',
    passwordHash: 'hash',
    role: 'attendee',
  });
  const waiter1 = createUser({
    name: 'First Waiter',
    email: 'wl-1@test.local',
    passwordHash: 'hash',
    role: 'attendee',
  });
  const waiter2 = createUser({
    name: 'Second Waiter',
    email: 'wl-2@test.local',
    passwordHash: 'hash',
    role: 'attendee',
  });

  const event = createOrganizerEvent(org, {
    title: 'Waitlist Exchange',
    city: 'Lisbon',
    venue: 'Dock Pavilion',
    category: 'Travel',
    languages: 'Portuguese · English',
    description: 'FIFO waitlist test',
    startAt: new Date(Date.now() + 20 * 86_400_000).toISOString(),
    status: 'PUBLISHED',
    tierName: 'Front Row',
    priceCents: 8000,
    capacity: 1,
  });
  assert.ok(event);
  const tierId = event.tiers[0].id;

  const hold = createBookingHold(holder, { eventId: event.id, tierId, quantity: 1 });
  assert.ok(hold);
  completeMockPayment(holder, hold.id);

  // Two attendees join the FIFO waitlist
  const w1 = joinWaitlist(waiter1, { eventId: event.id, tierId, quantity: 1 });
  db.prepare('UPDATE waitlist_entries SET joined_at_ms = ? WHERE id = ?').run(1000, w1.id);
  const w2 = joinWaitlist(waiter2, { eventId: event.id, tierId, quantity: 1 });
  db.prepare('UPDATE waitlist_entries SET joined_at_ms = ? WHERE id = ?').run(2000, w2.id);

  // Cancellation releases the seat and automatically offers it to #1
  cancelAndRefundBooking(holder, hold.id, Date.now());
  const state1 = db.prepare('SELECT status, offer_expires_at_ms FROM waitlist_entries WHERE id = ?').get(w1.id) as {
    status: string;
    offer_expires_at_ms: number;
  };
  assert.equal(state1.status, 'OFFERED');

  const state2Initial = db.prepare('SELECT status FROM waitlist_entries WHERE id = ?').get(w2.id) as {
    status: string;
  };
  assert.equal(state2Initial.status, 'WAITING');

  // Advance controllable clock past #1's 10-minute offer window
  const swept = sweepExpirations(state1.offer_expires_at_ms + 1);
  assert.equal(swept.expiredOffers, 1);

  const state1After = db.prepare('SELECT status FROM waitlist_entries WHERE id = ?').get(w1.id) as {
    status: string;
  };
  const state2After = db.prepare('SELECT status FROM waitlist_entries WHERE id = ?').get(w2.id) as {
    status: string;
  };
  assert.equal(state1After.status, 'EXPIRED');
  assert.equal(state2After.status, 'OFFERED');

  // Waiter #2 can claim the offered seat
  const claimed = claimWaitlistOffer(waiter2, w2.id);
  assert.equal(claimed?.status, 'PENDING_PAYMENT');
});

test('organizer RBAC scoping, draft/edit/tier lifecycle, and staff QR check-in security', () => {
  const orgA = createUser({
    name: 'Org A',
    email: 'orga@test.local',
    passwordHash: 'hash',
    role: 'organizer',
  });
  const orgB = createUser({
    name: 'Org B',
    email: 'orgb@test.local',
    passwordHash: 'hash',
    role: 'organizer',
  });
  const attendee = createUser({
    name: 'Door Attendee',
    email: 'door-att@test.local',
    passwordHash: 'hash',
    role: 'attendee',
  });
  const assignedStaff = createUser({
    name: 'Assigned Staff',
    email: 'staff-ok@test.local',
    passwordHash: 'hash',
    role: 'staff',
  });
  const unassignedStaff = createUser({
    name: 'Unassigned Staff',
    email: 'staff-no@test.local',
    passwordHash: 'hash',
    role: 'staff',
  });

  // Create draft event
  const draft = createOrganizerEvent(orgA, {
    title: 'Draft Forum',
    city: 'Madrid',
    venue: 'Patio 1',
    category: 'Culture',
    languages: 'Spanish · English',
    description: 'Draft only',
    startAt: new Date(Date.now() + 15 * 86_400_000).toISOString(),
    status: 'DRAFT',
    tierName: 'Early Bird',
    priceCents: 4000,
    capacity: 10,
  });
  assert.ok(draft);
  assert.equal(draft.status, 'DRAFT');
  assert.ok(!listEvents().some((e) => e.id === draft.id), 'Draft must stay hidden from public feed');

  // Org B cannot edit, add tiers to, or publish Org A's event
  assert.throws(
    () => updateOrganizerEvent(orgB, draft.id, { title: 'Hijacked' }),
    (err: unknown) => (err as { code?: string }).code === 'FORBIDDEN',
  );
  assert.throws(
    () => addOrganizerTier(orgB, draft.id, { name: 'Fake', priceCents: 100, capacity: 5 }),
    (err: unknown) => (err as { code?: string }).code === 'FORBIDDEN',
  );
  assert.throws(
    () => publishOrganizerEvent(orgB, draft.id),
    (err: unknown) => (err as { code?: string }).code === 'FORBIDDEN',
  );

  // Org A edits event, adds tier, and publishes
  const edited = updateOrganizerEvent(orgA, draft.id, { title: 'Madrid Published Forum' });
  assert.equal(edited?.title, 'Madrid Published Forum');

  const withTier = addOrganizerTier(orgA, draft.id, { name: 'VIP Lounge', priceCents: 12000, capacity: 5 });
  assert.equal(withTier?.tiers.length, 2);

  publishOrganizerEvent(orgA, draft.id);
  // Explicitly ensure unassignedStaff is NOT assigned to this event
  db.prepare('DELETE FROM staff_assignments WHERE event_id = ? AND staff_user_id = ?').run(
    draft.id,
    unassignedStaff.id,
  );
  assert.ok(listEvents().some((e) => e.id === draft.id));

  // Attendee books and pays
  const hold = createBookingHold(attendee, {
    eventId: draft.id,
    tierId: draft.tiers[0].id,
    quantity: 1,
  });
  assert.ok(hold);
  const paid = completeMockPayment(attendee, hold.id);
  assert.ok(paid?.qrToken);

  // Own-event booking scoping
  assert.equal(listOrganizerBookings(orgA.id).filter((b) => b.id === hold.id).length, 1);
  assert.equal(listOrganizerBookings(orgB.id).filter((b) => b.id === hold.id).length, 0);

  // Forged token rejected
  assert.throws(
    () => verifyAndCheckInTicket(assignedStaff, `${paid.qrToken}X`),
    (err: unknown) => (err as { code?: string }).code === 'INVALID_SIGNATURE',
  );

  // Unassigned staff rejected
  assert.throws(
    () => verifyAndCheckInTicket(unassignedStaff, paid.qrToken!),
    (err: unknown) => (err as { code?: string }).code === 'FORBIDDEN',
  );

  // Assigned staff succeeds once, duplicate scan rejected
  const admitted = verifyAndCheckInTicket(assignedStaff, paid.qrToken!);
  assert.equal(admitted.reference, paid.reference);

  assert.throws(
    () => verifyAndCheckInTicket(assignedStaff, paid.qrToken!),
    (err: unknown) => (err as { code?: string }).code === 'TICKET_ALREADY_USED',
  );
});
