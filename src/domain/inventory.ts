import { DomainError } from './errors';
import { createBookingReference, createId } from './ids';
import { assertWholeCents, multiplyMoney } from './money';
import { assertBookingTransition, BookingStatus, shouldReleaseSeats } from './stateMachine';
import { WaitlistQueue } from './waitlistQueue';

export interface DomainTier {
  id: string;
  name: string;
  priceCents: number;
  capacity: number;
  available: number;
}

export interface DomainBooking {
  id: string;
  reference: string;
  tierId: string;
  attendeeName: string;
  quantity: number;
  totalCents: number;
  status: BookingStatus;
  createdAtMs: number;
  expiresAtMs: number;
}

export interface WaitlistEntry {
  id: string;
  tierId: string;
  attendeeName: string;
  quantity: number;
  joinedAtMs: number;
}

/**
 * Pure in-memory domain core representing Build 1 rules without I/O or HTTP.
 * Server persistence mirrors these exact invariants inside atomic SQLite transactions.
 */
export class InventoryCore {
  private tiers = new Map<string, DomainTier>();
  private bookingsByRef = new Map<string, DomainBooking>();
  private waitlists = new Map<string, WaitlistQueue<WaitlistEntry>>();

  addTier(input: { id: string; name: string; priceCents: number; capacity: number }): DomainTier {
    assertWholeCents(input.priceCents, 'priceCents');
    if (!Number.isInteger(input.capacity) || input.capacity < 1) {
      throw new DomainError('INVALID_QUANTITY', 'Capacity must be a positive integer.', 400);
    }
    const tier: DomainTier = {
      id: input.id,
      name: input.name,
      priceCents: input.priceCents,
      capacity: input.capacity,
      available: input.capacity,
    };
    this.tiers.set(tier.id, tier);
    this.waitlists.set(tier.id, new WaitlistQueue<WaitlistEntry>());
    return { ...tier };
  }

  book(
    tierId: string,
    attendeeName: string,
    quantity: number,
    nowMs: number,
    holdDurationMs = 10 * 60 * 1000,
  ): DomainBooking {
    const tier = this.tiers.get(tierId);
    if (!tier) throw new DomainError('NOT_FOUND', `Tier ${tierId} not found.`, 404);
    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new DomainError('INVALID_QUANTITY', 'Booking quantity must be at least 1.', 400);
    }
    if (tier.available < quantity) {
      throw new DomainError(
        tier.available === 0 ? 'SOLD_OUT' : 'INSUFFICIENT_SEATS',
        `Requested ${quantity} seat(s) but only ${tier.available} available.`,
        409,
      );
    }
    tier.available -= quantity;
    const booking: DomainBooking = {
      id: createId('bkg'),
      reference: createBookingReference(),
      tierId,
      attendeeName,
      quantity,
      totalCents: multiplyMoney(tier.priceCents, quantity),
      status: 'PENDING_PAYMENT',
      createdAtMs: nowMs,
      expiresAtMs: nowMs + holdDurationMs,
    };
    this.bookingsByRef.set(booking.reference, booking);
    return { ...booking };
  }

  findByReference(reference: string): DomainBooking | undefined {
    const found = this.bookingsByRef.get(reference);
    return found ? { ...found } : undefined;
  }

  cancel(reference: string, target: 'CANCELLED' | 'REFUNDED' | 'EXPIRED' = 'CANCELLED'): {
    booking: DomainBooking;
    nextWaitlist?: WaitlistEntry;
  } {
    const booking = this.bookingsByRef.get(reference);
    if (!booking) throw new DomainError('NOT_FOUND', `Booking ${reference} not found.`, 404);
    assertBookingTransition(booking.status, target);
    const shouldRelease = shouldReleaseSeats(booking.status, target);
    booking.status = target;
    let nextWaitlist: WaitlistEntry | undefined;
    if (shouldRelease) {
      const tier = this.tiers.get(booking.tierId);
      if (tier) {
        tier.available = Math.min(tier.capacity, tier.available + booking.quantity);
        const queue = this.waitlists.get(tier.id);
        if (queue && !queue.isEmpty()) {
          nextWaitlist = queue.peek();
        }
      }
    }
    return { booking: { ...booking }, nextWaitlist };
  }

  joinWaitlist(tierId: string, attendeeName: string, quantity: number, nowMs: number): WaitlistEntry {
    const queue = this.waitlists.get(tierId);
    if (!queue) throw new DomainError('NOT_FOUND', `Tier ${tierId} not found.`, 404);
    const entry: WaitlistEntry = {
      id: createId('wl'),
      tierId,
      attendeeName,
      quantity,
      joinedAtMs: nowMs,
    };
    queue.enqueue(entry);
    return entry;
  }

  getTier(tierId: string): DomainTier | undefined {
    const t = this.tiers.get(tierId);
    return t ? { ...t } : undefined;
  }
}
