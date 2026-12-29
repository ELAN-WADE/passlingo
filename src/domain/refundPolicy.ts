import { calculatePercentCents } from './money';

export interface RefundQuote {
  refundPercent: number;
  refundAmountCents: number;
  hoursUntilEvent: number;
  policyLabel: string;
  targetStatus: 'REFUNDED' | 'CANCELLED';
}

export const REFUND_POLICY_TIERS = [
  { minHours: 168, percent: 100, label: '7 or more days before event (100% refund)' },
  { minHours: 48, percent: 50, label: '48 hours to 7 days before event (50% refund)' },
  { minHours: 0, percent: 0, label: 'Under 48 hours before event (no refund, seat still released)' },
] as const;

export function calculateRefundQuote(
  paidAmountCents: number,
  eventStartIso: string,
  nowMs: number,
): RefundQuote {
  const eventMs = Date.parse(eventStartIso);
  const hoursUntilEvent = Number.isFinite(eventMs)
    ? (eventMs - nowMs) / (1000 * 60 * 60)
    : 0;

  if (paidAmountCents <= 0) {
    return {
      refundPercent: 0,
      refundAmountCents: 0,
      hoursUntilEvent: Math.max(0, Math.round(hoursUntilEvent * 10) / 10),
      policyLabel: 'Unpaid hold cancelled — seat released immediately',
      targetStatus: 'CANCELLED',
    };
  }

  let refundPercent = 0;
  let policyLabel: string = REFUND_POLICY_TIERS[2].label;

  if (hoursUntilEvent >= 168) {
    refundPercent = 100;
    policyLabel = REFUND_POLICY_TIERS[0].label;
  } else if (hoursUntilEvent >= 48) {
    refundPercent = 50;
    policyLabel = REFUND_POLICY_TIERS[1].label;
  }

  const refundAmountCents = calculatePercentCents(paidAmountCents, refundPercent);

  return {
    refundPercent,
    refundAmountCents,
    hoursUntilEvent: Math.round(hoursUntilEvent * 10) / 10,
    policyLabel,
    targetStatus: refundAmountCents > 0 ? 'REFUNDED' : 'CANCELLED',
  };
}
