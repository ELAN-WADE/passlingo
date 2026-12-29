import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryCore } from './inventory';
import { DomainError } from './errors';
import { WaitlistQueue } from './waitlistQueue';
import { assertBookingTransition, shouldReleaseSeats } from './stateMachine';
import { calculateRefundQuote } from './refundPolicy';
import { mergeSort, filterAndSortEvents } from './sort';
import { formatMoney, multiplyMoney } from './money';
import { DomainEventBus } from './eventBus';

test('money arithmetic uses whole cents only and rejects decimals', () => {
  assert.equal(multiplyMoney(1500, 3), 4500);
  assert.equal(formatMoney(1500, 'USD'), '$15.00');
  assert.equal(formatMoney(0, 'USD'), 'Free');
  assert.equal(formatMoney(500000, 'NGN'), '₦5,000.00');
  assert.throws(() => multiplyMoney(15.5, 2), DomainError);
});

test('inventory core prevents overselling and returns next FIFO waitlist entry on cancel', () => {
  const core = new InventoryCore();
  core.addTier({ id: 't1', name: 'General', priceCents: 2500, capacity: 3 });

  const ada = core.book('t1', 'Ada', 2, 1000);
  assert.equal(core.getTier('t1')?.available, 1);

  assert.throws(
    () => core.book('t1', 'Bayo', 2, 1001),
    (err: unknown) => err instanceof DomainError && err.code === 'INSUFFICIENT_SEATS',
  );

  core.book('t1', 'Chidi', 1, 1002);
  assert.equal(core.getTier('t1')?.available, 0);

  assert.throws(
    () => core.book('t1', 'Dami', 1, 1003),
    (err: unknown) => err instanceof DomainError && err.code === 'SOLD_OUT',
  );

  core.joinWaitlist('t1', 'Efe', 1, 1004);
  core.joinWaitlist('t1', 'Femi', 1, 1005);

  assert.equal(core.findByReference(ada.reference)?.attendeeName, 'Ada');

  const result = core.cancel(ada.reference, 'CANCELLED');
  assert.equal(core.getTier('t1')?.available, 2);
  assert.equal(result.nextWaitlist?.attendeeName, 'Efe');

  // Cancelling the same booking twice must fail (seats released exactly once).
  assert.throws(
    () => core.cancel(ada.reference, 'CANCELLED'),
    (err: unknown) => err instanceof DomainError && err.code === 'INVALID_TRANSITION',
  );
  assert.equal(core.getTier('t1')?.available, 2);
});

test('linked-list WaitlistQueue enforces strict FIFO ordering', () => {
  const queue = new WaitlistQueue<string>();
  assert.equal(queue.isEmpty(), true);
  queue.enqueue('first');
  queue.enqueue('second');
  queue.enqueue('third');
  assert.equal(queue.size, 3);
  assert.equal(queue.peek(), 'first');
  assert.equal(queue.dequeue(), 'first');
  assert.equal(queue.dequeue(), 'second');
  assert.equal(queue.dequeue(), 'third');
  assert.equal(queue.dequeue(), undefined);
  assert.equal(queue.isEmpty(), true);
});

test('booking state machine allows valid transitions and forbids terminal mutations', () => {
  assertBookingTransition('PENDING_PAYMENT', 'CONFIRMED');
  assertBookingTransition('CONFIRMED', 'CHECKED_IN');
  assert.equal(shouldReleaseSeats('CONFIRMED', 'REFUNDED'), true);
  assert.equal(shouldReleaseSeats('CONFIRMED', 'CHECKED_IN'), false);
  assert.throws(() => assertBookingTransition('REFUNDED', 'CONFIRMED'), DomainError);
  assert.throws(() => assertBookingTransition('CHECKED_IN', 'CANCELLED'), DomainError);
});

test('refund policy computes exact boundary refunds with controllable clock', () => {
  const eventStart = '2027-06-10T12:00:00.000Z';
  const eventMs = Date.parse(eventStart);

  const full = calculateRefundQuote(10000, eventStart, eventMs - 168 * 3600 * 1000);
  assert.equal(full.refundPercent, 100);
  assert.equal(full.refundAmountCents, 10000);
  assert.equal(full.targetStatus, 'REFUNDED');

  const half = calculateRefundQuote(10000, eventStart, eventMs - 48 * 3600 * 1000);
  assert.equal(half.refundPercent, 50);
  assert.equal(half.refundAmountCents, 5000);
  assert.equal(half.targetStatus, 'REFUNDED');

  const none = calculateRefundQuote(10000, eventStart, eventMs - 47.9 * 3600 * 1000);
  assert.equal(none.refundPercent, 0);
  assert.equal(none.refundAmountCents, 0);
  assert.equal(none.targetStatus, 'CANCELLED');
});

test('custom merge sort is stable and preserves relative order of ties', () => {
  const items = [
    { id: '1', score: 2 },
    { id: '2', score: 1 },
    { id: '3', score: 2 },
    { id: '4', score: 1 },
  ];
  const sorted = mergeSort(items, (a, b) => a.score - b.score);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ['2', '4', '1', '3'],
  );

  const filtered = filterAndSortEvents(
    [
      { id: 'a', title: 'Tokyo Forum', city: 'Tokyo', category: 'Design', startAt: '2027-05-01', minPriceCents: 8000, totalAvailable: 10 },
      { id: 'b', title: 'Lagos Summit', city: 'Lagos', category: 'Engineering', startAt: '2027-04-01', minPriceCents: 4000, totalAvailable: 20 },
    ],
    { query: 'tokyo', sortKey: 'price_asc' },
  );
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, 'a');
});

test('domain event bus notifies specific and wildcard subscribers', () => {
  const bus = new DomainEventBus();
  const seen: string[] = [];
  const off = bus.on('SeatReleased', (e) => seen.push(`direct:${e.type}`));
  bus.on('*', (e) => seen.push(`all:${e.type}`));

  bus.emit({
    id: 'evt_1',
    type: 'SeatReleased',
    aggregateId: 'tier_1',
    actor: 'system',
    summary: 'Released 1 seat',
    payload: { qty: 1 },
    timestamp: new Date(0).toISOString(),
  });
  off();
  bus.emit({
    id: 'evt_2',
    type: 'SeatReleased',
    aggregateId: 'tier_1',
    actor: 'system',
    summary: 'Released 1 seat',
    payload: { qty: 1 },
    timestamp: new Date(0).toISOString(),
  });

  assert.deepEqual(seen, ['direct:SeatReleased', 'all:SeatReleased', 'all:SeatReleased']);
});
