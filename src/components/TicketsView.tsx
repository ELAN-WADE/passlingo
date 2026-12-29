import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import QRCode from 'qrcode';
import { Check, Copy, Ticket } from 'lucide-react';
import { formatCurrency, type AuthUser, type BookingDTO, type WaitlistDTO } from '../types';
import { apiFetch } from '../utils/api';
import { ParallaxBanner } from './ParallaxBackdrop';

interface TicketsViewProps {
  user: AuthUser | null;
  refreshSignal: number;
  onRequireAuth: (message: string) => void;
  onBrowseEvents: () => void;
}

const TICKETS_ATMOSPHERE = '/src/assets/images/tickets_gala_atmosphere_1798549207755.jpg';
const GHOST_IMG_LEFT = '/src/assets/images/event_madrid_culinary_night_1798546173558.jpg';
const GHOST_IMG_RIGHT = '/src/assets/images/event_tokyo_design_forum_1798546171910.jpg';

const BARCODE_WEIGHTS = [
  3, 1, 2, 1, 4, 1, 2, 2, 1, 3, 2, 1, 1, 3, 1, 2, 4, 1, 1, 2, 3, 1, 2, 1, 2, 3, 1, 1, 4, 2, 1, 3,
];

function DecorativeBarcode() {
  return (
    <div
      aria-hidden="true"
      className="flex h-11 w-full items-stretch justify-between gap-[2px] px-1 opacity-85"
    >
      {BARCODE_WEIGHTS.map((w, i) => (
        <span
          key={i}
          className={i % 2 === 0 ? 'bg-[#111111] rounded-[1px]' : 'bg-transparent'}
          style={{ flexGrow: w }}
        />
      ))}
    </div>
  );
}

function QrImage({ value }: { value: string }) {
  const [dataUrl, setDataUrl] = useState<string>('');
  useEffect(() => {
    QRCode.toDataURL(value, {
      margin: 1,
      width: 240,
      color: { dark: '#111111', light: '#FFFFFF' },
    })
      .then(setDataUrl)
      .catch(() => setDataUrl(''));
  }, [value]);

  if (!dataUrl) return <div className="h-24 w-24 rounded-xl bg-neutral-100" />;
  return (
    <img
      src={dataUrl}
      alt="Signed QR entry pass"
      className="h-24 w-24 rounded-xl border border-neutral-200 bg-white p-1"
    />
  );
}

function TicketPoster({ src, title }: { src?: string; title: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div className="h-full w-full bg-gradient-to-br from-[#111111] via-[#27272A] to-[#991B1B]" />
    );
  }
  return (
    <img
      src={src}
      alt={title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover"
    />
  );
}

export function TicketsView({ user, refreshSignal, onRequireAuth, onBrowseEvents }: TicketsViewProps) {
  const [bookings, setBookings] = useState<BookingDTO[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadMyData = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [bRes, wRes] = await Promise.all([
        apiFetch<{ bookings?: BookingDTO[] }>('/api/my/bookings'),
        apiFetch<{ waitlist?: WaitlistDTO[] }>('/api/my/waitlist'),
      ]);
      setBookings(Array.isArray(bRes.bookings) ? bRes.bookings : []);
      setWaitlist(Array.isArray(wRes.waitlist) ? wRes.waitlist : []);
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to load your tickets.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMyData();
  }, [user, refreshSignal]);

  const handlePay = async (bookingId: string) => {
    setFeedback(null);
    try {
      await apiFetch(`/api/bookings/${bookingId}/pay`, { method: 'POST' });
      setFeedback({ kind: 'ok', text: 'Payment confirmed. Signed QR pass is ready.' });
      await loadMyData();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Payment failed.' });
    }
  };

  const handleCancel = async (bookingId: string) => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ booking: BookingDTO }>(`/api/bookings/${bookingId}/cancel`, {
        method: 'POST',
      });
      const b = res.booking;
      setFeedback({
        kind: 'ok',
        text: `Booking ${b.reference} marked ${b.status}. Refund: ${formatCurrency(
          b.refundCents,
          b.currency,
        )}. Seat released once to inventory.`,
      });
      await loadMyData();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Cancellation failed.' });
    }
  };

  const handleClaimOffer = async (entryId: string) => {
    setFeedback(null);
    try {
      const res = await apiFetch<{ booking: BookingDTO }>(`/api/waitlist/${entryId}/claim`, {
        method: 'POST',
      });
      setFeedback({
        kind: 'ok',
        text: `Waitlist offer converted to hold ${res.booking.reference}. Complete payment to issue your pass.`,
      });
      await loadMyData();
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof Error ? err.message : 'Could not claim offer.' });
    }
  };

  const handleCopyToken = async (id: string, token: string) => {
    try {
      await navigator.clipboard.writeText(token);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  if (!user) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <ParallaxBanner
          src={TICKETS_ATMOSPHERE}
          alt="Evening festival courtyard illuminated with warm crimson and golden lanterns"
          scrimClassName="bg-gradient-to-b from-black/58 via-black/66 to-black/88"
          hideBgOnMobile
          className="px-4 py-12 max-md:px-0 max-md:py-4 sm:px-8 sm:py-16"
        >
          <div className="text-center max-w-md mx-auto text-white mb-10">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Mobile Ticket</h1>
            <p className="mt-2 text-sm text-white/75 leading-relaxed">
              After you book an event pass, your signed QR boarding ticket appears right here for
              instant door check-in.
            </p>
          </div>

          {/* Fanned Boarding-Pass Ticket Stack inspired by reference artifact */}
          <div className="relative mx-auto flex max-w-sm items-center justify-center pt-2 pb-4">
            {/* Left Ghost Card */}
            <div
              aria-hidden="true"
              className="hidden sm:block pointer-events-none absolute -left-14 top-10 h-[380px] w-64 -rotate-6 overflow-hidden rounded-[2rem] opacity-55 shadow-2xl"
            >
              <img src={GHOST_IMG_LEFT} alt="" className="h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
            </div>

            {/* Right Ghost Card */}
            <div
              aria-hidden="true"
              className="hidden sm:block pointer-events-none absolute -right-14 top-10 h-[380px] w-64 rotate-6 overflow-hidden rounded-[2rem] opacity-55 shadow-2xl"
            >
              <img src={GHOST_IMG_RIGHT} alt="" className="h-full w-full object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
            </div>

            {/* Center Perforated Sign-In Ticket Card */}
            <motion.article
              initial={{ opacity: 0, y: 22 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 w-full max-w-[340px] flex flex-col drop-shadow-[0_28px_55px_rgba(0,0,0,0.52)]"
            >
              <div className="overflow-hidden rounded-t-[2rem] bg-white">
                {/* Poster Header */}
                <div className="relative h-52 w-full overflow-hidden bg-[#111111]">
                  <img
                    src={TICKETS_ATMOSPHERE}
                    alt="Evening cultural gala courtyard"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/10"
                  />
                  <div className="absolute left-5 top-4 flex h-10 w-10 items-center justify-center rounded-2xl bg-white/20 text-white backdrop-blur-xl">
                    <Ticket className="h-5 w-5" />
                  </div>
                  <div className="absolute inset-x-5 bottom-4 text-white">
                    <p className="font-script text-xl font-bold leading-none text-white/90">
                      Passlingo
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-bold tracking-tight">
                      Your passes
                    </h2>
                  </div>
                </div>

                {/* Ticket Metadata Preview */}
                <div className="grid grid-cols-2 gap-x-5 gap-y-3.5 px-6 pt-5 pb-4 text-sm">
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Pass format</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">Signed QR</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Verification</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">HMAC-SHA256</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Refunds</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">Time-tiered</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Waitlist</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">FIFO auto-offer</p>
                  </div>
                </div>
              </div>

              {/* True Transparent Perforated Tear Line */}
              <div className="ticket-perforation flex h-7 items-center px-6 -my-[1px]">
                <div className="w-full border-t border-dashed border-neutral-300" />
              </div>

              {/* Bottom Stub: Barcode + Sign in Action */}
              <div className="rounded-b-[2rem] bg-white px-6 pt-4 pb-6 space-y-4">
                <DecorativeBarcode />
                <button
                  type="button"
                  onClick={() =>
                    onRequireAuth('Sign in to access your private ticket passes and waitlist offers.')
                  }
                  className="w-full rounded-full bg-[#D93829] px-6 py-3.5 text-sm font-bold text-white shadow-[0_12px_28px_rgba(217,56,41,0.38)] hover:bg-[#BE2F22] transition-colors"
                >
                  Sign in to view tickets
                </button>
              </div>
            </motion.article>
          </div>
        </ParallaxBanner>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <ParallaxBanner
        src={TICKETS_ATMOSPHERE}
        alt="Twilight cultural courtyard backdrop"
        scrimClassName="bg-gradient-to-b from-black/65 via-black/72 to-black/88"
        parallaxOffset={28}
        hideBgOnMobile
        className="p-5 max-md:px-0 max-md:py-4 sm:p-8"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="text-white">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Tickets</h1>
            <p className="mt-1 text-sm text-white/75">
              {user.name} · {user.email} · {user.role}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadMyData()}
            className="rounded-full border border-white/25 bg-white/12 px-4 py-2 text-xs font-semibold text-white backdrop-blur-xl hover:bg-white/22 self-start sm:self-auto"
          >
            Refresh passes
          </button>
        </div>

        {feedback && (
          <div
            role="status"
            className={`mt-5 rounded-2xl border px-4 py-3 text-sm backdrop-blur-xl ${
              feedback.kind === 'error'
                ? 'border-red-400/40 bg-red-500/25 text-red-100'
                : 'border-emerald-400/40 bg-emerald-500/25 text-emerald-100'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {loading ? (
          <p className="mt-8 text-sm text-white/70">Loading your passes...</p>
        ) : bookings.length === 0 ? (
          <div className="mt-8 flex justify-center py-2">
            <motion.article
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="relative w-full max-w-[360px] flex flex-col drop-shadow-[0_26px_55px_rgba(0,0,0,0.48)]"
            >
              <div className="overflow-hidden rounded-t-[2rem] bg-white">
                <div className="relative h-44 w-full overflow-hidden bg-[#111111]">
                  <img
                    src={GHOST_IMG_RIGHT}
                    alt="Upcoming Passlingo summit"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-black/15"
                  />
                  <div className="absolute inset-x-5 bottom-4 text-white">
                    <p className="text-xs text-white/75">Empty ticket wallet</p>
                    <h2 className="mt-0.5 font-display text-2xl font-bold tracking-tight">
                      No passes yet
                    </h2>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-5 gap-y-3.5 px-6 pt-5 pb-4 text-sm">
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Holder</p>
                    <p className="mt-0.5 font-semibold text-[#111111] truncate">{user.name}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Status</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">Ready to book</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">Seats</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">0 reserved</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-neutral-400">QR pass</p>
                    <p className="mt-0.5 font-semibold text-[#111111]">Issued on pay</p>
                  </div>
                </div>
              </div>

              <div className="ticket-perforation flex h-7 items-center px-6 -my-[1px]">
                <div className="w-full border-t border-dashed border-neutral-300" />
              </div>

              <div className="rounded-b-[2rem] bg-white px-6 pt-4 pb-6 space-y-4">
                <DecorativeBarcode />
                <button
                  type="button"
                  onClick={onBrowseEvents}
                  className="w-full rounded-full bg-[#D93829] px-6 py-3.5 text-sm font-bold text-white shadow-[0_12px_28px_rgba(217,56,41,0.38)] hover:bg-[#BE2F22] transition-colors"
                >
                  Browse events
                </button>
              </div>
            </motion.article>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 gap-6 xl:grid-cols-2">
            {bookings.map((b, idx) => {
              const startDate = new Date(b.eventStartAt);
              const dateStr = startDate.toLocaleDateString('en-US', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              });
              const timeStr = startDate.toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
              });

              const statusClass =
                b.status === 'CONFIRMED' || b.status === 'CHECKED_IN'
                  ? 'bg-emerald-500 text-white'
                  : b.status === 'PENDING_PAYMENT'
                    ? 'bg-amber-500 text-white'
                    : 'bg-neutral-700 text-white';

              return (
                <motion.article
                  key={b.id}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: idx * 0.06, ease: [0.16, 1, 0.3, 1] }}
                  whileHover={{ y: -4 }}
                  className="relative flex flex-col drop-shadow-[0_24px_50px_rgba(0,0,0,0.44)]"
                >
                  <div className="overflow-hidden rounded-t-[2rem] bg-white">
                    {/* Top Poster Zone */}
                    <div className="relative h-48 w-full overflow-hidden bg-[#111111]">
                      <TicketPoster src={b.eventImageUrl} title={b.eventTitle} />
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/30 to-black/15"
                      />
                      <span
                        className={`absolute right-4 top-4 rounded-full px-3 py-1 text-[11px] font-semibold tracking-wide shadow-md ${statusClass}`}
                      >
                        {b.status.replace('_', ' ')}
                      </span>
                      <div className="absolute inset-x-5 bottom-4 text-white">
                        <p className="text-xs text-white/75">{b.eventCity}</p>
                        <h2 className="mt-0.5 font-display text-xl font-bold leading-tight">
                          {b.eventTitle}
                        </h2>
                      </div>
                    </div>

                    {/* Ticket Metadata Grid */}
                    <div className="grid grid-cols-2 gap-x-6 gap-y-3.5 px-6 pt-5 pb-4 text-sm">
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Date</p>
                        <p className="mt-0.5 font-semibold text-[#111111] tabular-nums">{dateStr}</p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Time</p>
                        <p className="mt-0.5 font-semibold text-[#111111] tabular-nums">{timeStr}</p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Venue</p>
                        <p className="mt-0.5 font-semibold text-[#111111] truncate">{b.eventVenue}</p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Seats</p>
                        <p className="mt-0.5 font-semibold text-[#111111] truncate">
                          {b.quantity}× {b.tierName}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Holder</p>
                        <p className="mt-0.5 font-semibold text-[#111111] truncate">{b.attendeeName}</p>
                      </div>
                      <div>
                        <p className="text-[11px] font-medium text-neutral-400">Reference</p>
                        <p className="mt-0.5 font-mono text-sm font-semibold text-[#D93829] tabular-nums">
                          {b.reference}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* True Transparent Perforated Tear Line */}
                  <div className="ticket-perforation flex h-7 items-center px-6 -my-[1px]">
                    <div className="w-full border-t border-dashed border-neutral-300" />
                  </div>

                  {/* Ticket Stub: QR Code + Controls */}
                  <div className="flex flex-col gap-4 rounded-b-[2rem] bg-white px-6 pt-4 pb-6 sm:flex-row sm:items-center sm:justify-between">
                    <div className="space-y-2 min-w-0">
                      <p className="text-xs text-neutral-500 tabular-nums">
                        Total: <span className="font-semibold text-[#111111]">{formatCurrency(b.totalCents, b.currency)}</span>
                        {b.refundCents > 0 && ` · Refunded ${formatCurrency(b.refundCents, b.currency)}`}
                      </p>
                      {b.status === 'CONFIRMED' && (
                        <p className="text-xs text-neutral-500 leading-relaxed">
                          Cancel quote: {b.refundQuote.refundPercent}% ({formatCurrency(b.refundQuote.refundAmountCents, b.currency)}) · {b.refundQuote.hoursUntilEvent}h left
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {b.status === 'PENDING_PAYMENT' && (
                          <button
                            type="button"
                            onClick={() => void handlePay(b.id)}
                            className="rounded-full bg-[#D93829] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BE2F22]"
                          >
                            Complete payment
                          </button>
                        )}
                        {(b.status === 'PENDING_PAYMENT' || b.status === 'CONFIRMED') && (
                          <button
                            type="button"
                            onClick={() => void handleCancel(b.id)}
                            className="rounded-full border border-neutral-200 bg-white px-4 py-2 text-xs font-semibold text-neutral-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700"
                          >
                            Cancel pass
                          </button>
                        )}
                        {b.qrToken && (
                          <button
                            type="button"
                            onClick={() => void handleCopyToken(b.id, b.qrToken!)}
                            className="inline-flex items-center gap-1.5 rounded-full bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-800"
                          >
                            {copiedId === b.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedId === b.id ? 'Copied' : 'Copy QR'}
                          </button>
                        )}
                      </div>
                    </div>

                    {b.qrToken && (
                      <div className="flex flex-col items-center gap-1 shrink-0">
                        <QrImage value={b.qrToken} />
                        <span className="font-mono text-[10px] text-neutral-400">HMAC-SHA256</span>
                      </div>
                    )}
                  </div>
                </motion.article>
              );
            })}
          </div>
        )}
      </ParallaxBanner>

      {/* Waitlist Queue Section */}
      <section className="glass-light mt-8 rounded-[2rem] p-6">
        <div className="flex items-baseline justify-between border-b border-neutral-200/70 pb-3">
          <h2 className="text-lg font-bold text-[#111111]">Waitlist queue</h2>
          <span className="text-xs font-medium text-neutral-500 tabular-nums">
            {waitlist.length} active
          </span>
        </div>
        {waitlist.length === 0 ? (
          <p className="mt-4 text-sm text-neutral-500">
            Not waiting on any sold-out tiers. Try the sold-out Evening Salon tier in Tokyo Design & Mobility Forum.
          </p>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {waitlist.map((w) => (
              <article key={w.id} className="rounded-2xl border border-neutral-200/80 bg-white/85 p-5 backdrop-blur-md">
                <p className="text-xs font-semibold text-[#D93829]">
                  {w.status}
                  {w.position ? ` · Position #${w.position}` : ''}
                </p>
                <h3 className="mt-1 font-display text-base font-bold text-[#111111]">
                  {w.eventTitle}
                </h3>
                <p className="mt-0.5 text-xs text-neutral-500">
                  {w.quantity}× {w.tierName} · {formatCurrency(w.priceCents, w.currency)}
                </p>
                {w.status === 'OFFERED' && (
                  <button
                    type="button"
                    onClick={() => void handleClaimOffer(w.id)}
                    className="mt-4 w-full rounded-full bg-[#D93829] px-4 py-2 text-xs font-semibold text-white hover:bg-[#BE2F22]"
                  >
                    Claim offered seat
                  </button>
                )}
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
