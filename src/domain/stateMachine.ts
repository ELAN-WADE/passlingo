import { DomainError } from './errors';

export type BookingStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'EXPIRED'
  | 'CHECKED_IN';

const ALLOWED_TRANSITIONS: Record<BookingStatus, readonly BookingStatus[]> = {
  PENDING_PAYMENT: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['CHECKED_IN', 'CANCELLED', 'REFUNDED'],
  CANCELLED: [],
  REFUNDED: [],
  EXPIRED: [],
  CHECKED_IN: [],
};

export function canTransitionBooking(from: BookingStatus, to: BookingStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertBookingTransition(from: BookingStatus, to: BookingStatus): void {
  if (!canTransitionBooking(from, to)) {
    throw new DomainError(
      'INVALID_TRANSITION',
      `Cannot transition booking from ${from} to ${to}.`,
      409,
      { from, to },
    );
  }
}

export function getAllowedTransitions(from: BookingStatus): readonly BookingStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

export function shouldReleaseSeats(from: BookingStatus, to: BookingStatus): boolean {
  const activeStates: BookingStatus[] = ['PENDING_PAYMENT', 'CONFIRMED'];
  const releaseStates: BookingStatus[] = ['CANCELLED', 'REFUNDED', 'EXPIRED'];
  return activeStates.includes(from) && releaseStates.includes(to);
}

export const STATE_MACHINE_EDGES: Array<{
  from: BookingStatus;
  to: BookingStatus;
  trigger: string;
  releasesSeat: boolean;
}> = [
  { from: 'PENDING_PAYMENT', to: 'CONFIRMED', trigger: 'Payment confirmed', releasesSeat: false },
  { from: 'PENDING_PAYMENT', to: 'CANCELLED', trigger: 'Attendee cancels hold', releasesSeat: true },
  { from: 'PENDING_PAYMENT', to: 'EXPIRED', trigger: 'Hold timer expires', releasesSeat: true },
  { from: 'CONFIRMED', to: 'CHECKED_IN', trigger: 'Staff scans valid QR', releasesSeat: false },
  { from: 'CONFIRMED', to: 'REFUNDED', trigger: 'Cancel with refund > 0%', releasesSeat: true },
  { from: 'CONFIRMED', to: 'CANCELLED', trigger: 'Cancel inside 48h (0%)', releasesSeat: true },
];
