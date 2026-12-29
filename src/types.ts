export type AppTab = 'interpreter' | 'events' | 'tickets' | 'console' | 'lab';
export type UserRole = 'organizer' | 'attendee' | 'staff';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface TicketTierDTO {
  id: string;
  name: string;
  currency: string;
  priceCents: number;
  capacity: number;
  availableQty: number;
  waitlistCount: number;
}

export interface EventDTO {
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
  tiers: TicketTierDTO[];
}

export interface RefundQuoteDTO {
  refundPercent: number;
  refundAmountCents: number;
  hoursUntilEvent: number;
  policyLabel: string;
  targetStatus: 'REFUNDED' | 'CANCELLED';
}

export interface BookingDTO {
  id: string;
  reference: string;
  eventId: string;
  eventTitle: string;
  eventCity: string;
  eventVenue: string;
  eventStartAt: string;
  eventImageUrl?: string;
  tierId: string;
  tierName: string;
  attendeeName: string;
  quantity: number;
  currency: string;
  totalCents: number;
  refundCents: number;
  status: 'PENDING_PAYMENT' | 'CONFIRMED' | 'CANCELLED' | 'REFUNDED' | 'EXPIRED' | 'CHECKED_IN';
  qrToken: string | null;
  createdAt: string;
  holdExpiresAt: string;
  paidAt: string | null;
  checkedInAt: string | null;
  refundQuote: RefundQuoteDTO;
}

export interface WaitlistDTO {
  id: string;
  eventId: string;
  eventTitle: string;
  eventCity: string;
  tierId: string;
  tierName: string;
  priceCents: number;
  currency: string;
  quantity: number;
  status: string;
  joinedAtMs: number;
  offerExpiresAtMs: number | null;
  position: number | null;
}

export interface SavedPhraseDTO {
  id: string;
  sourceLang: string;
  targetLang: string;
  sourceText: string;
  translatedText: string;
  createdAt: string;
}

export interface DomainEventDTO {
  id: string;
  type: string;
  aggregateId: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

export interface LanguageOption {
  code: string;
  label: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', label: 'English', nativeName: 'English' },
  { code: 'es', label: 'Spanish', nativeName: 'Español' },
  { code: 'fr', label: 'French', nativeName: 'Français' },
  { code: 'yo', label: 'Yoruba', nativeName: 'Èdè Yorùbá' },
  { code: 'ja', label: 'Japanese', nativeName: '日本語' },
  { code: 'pt', label: 'Portuguese', nativeName: 'Português' },
  { code: 'de', label: 'German', nativeName: 'Deutsch' },
  { code: 'it', label: 'Italian', nativeName: 'Italiano' },
  { code: 'ar', label: 'Arabic', nativeName: 'العربية' },
  { code: 'zh', label: 'Mandarin', nativeName: '中文' },
  { code: 'ko', label: 'Korean', nativeName: '한국어' },
  { code: 'hi', label: 'Hindi', nativeName: 'हिन्दी' },
];

export const PRESET_VOICES = [
  { id: '', label: 'Mirror speaker voice' },
  { id: 'Zephyr', label: 'Zephyr (Neutral)' },
  { id: 'Kore', label: 'Kore (Clear)' },
  { id: 'Puck', label: 'Puck (Warm)' },
  { id: 'Charon', label: 'Charon (Deep)' },
  { id: 'Fenrir', label: 'Fenrir (Crisp)' },
];

export function formatCurrency(amountCents: number, currency = 'USD'): string {
  if (amountCents === 0) return 'Free';
  const symbols: Record<string, string> = { USD: '$', EUR: '€', GBP: '£', NGN: '₦', JPY: '¥' };
  const symbol = symbols[currency] ?? `${currency} `;
  if (currency === 'JPY') return `${symbol}${amountCents.toLocaleString('en-US')}`;
  const whole = Math.floor(amountCents / 100);
  const cents = Math.abs(amountCents % 100);
  return `${symbol}${whole.toLocaleString('en-US')}.${cents.toString().padStart(2, '0')}`;
}
