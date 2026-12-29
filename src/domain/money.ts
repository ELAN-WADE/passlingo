import { DomainError } from './errors';

export function assertWholeCents(amount: number, field = 'amountCents'): number {
  if (!Number.isInteger(amount) || amount < 0) {
    throw new DomainError(
      'INVALID_MONEY',
      `${field} must be a non-negative whole integer of cents/kobo.`,
      400,
      { field, value: amount },
    );
  }
  return amount;
}

export function multiplyMoney(unitCents: number, qty: number): number {
  assertWholeCents(unitCents, 'unitCents');
  if (!Number.isInteger(qty) || qty < 0) {
    throw new DomainError('INVALID_QUANTITY', 'Quantity must be a non-negative integer.', 400);
  }
  return unitCents * qty;
}

export function calculatePercentCents(amountCents: number, percent: number): number {
  assertWholeCents(amountCents, 'amountCents');
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new DomainError('INVALID_MONEY', 'Percent must be between 0 and 100.', 400);
  }
  return Math.floor((amountCents * percent) / 100);
}

export function formatMoney(amountCents: number, currency = 'USD'): string {
  const safeCents = Number.isInteger(amountCents) ? amountCents : Math.round(amountCents);
  if (safeCents === 0) return 'Free';
  const symbols: Record<string, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
    NGN: '₦',
    JPY: '¥',
  };
  const symbol = symbols[currency] ?? `${currency} `;
  if (currency === 'JPY') {
    return `${symbol}${safeCents.toLocaleString('en-US')}`;
  }
  const whole = Math.floor(safeCents / 100);
  const cents = Math.abs(safeCents % 100);
  return `${symbol}${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
}
