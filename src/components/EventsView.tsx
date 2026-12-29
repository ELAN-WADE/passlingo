import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, MapPin, Search, X } from 'lucide-react';
import { formatCurrency, type AuthUser, type BookingDTO, type EventDTO, type TicketTierDTO } from '../types';
import { getStaticEvents } from '../data/staticEvents';
import { ApiError, apiFetch } from '../utils/api';

interface EventsViewProps {
  user: AuthUser | null;
  onRequireAuth: (message: string) => void;
  onBookingCreated: () => void;
}

const CATEGORIES = ['All', 'Engineering', 'Design', 'Travel', 'Culture'];

function getDateParts(iso: string) {
  const d = new Date(iso);
  return {
    day: d.getDate().toString().padStart(2, '0'),
    month: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    full: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }),
  };
}

function EventCover({
  src,
  title,
  className = 'h-full w-full object-cover transition-transform duration-700 group-hover:scale-[1.04]',
}: {
  src: string;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  if (failed || !src) {
    return (
      <div className="h-full w-full bg-gradient-to-br from-[#1C1917] via-[#292524] to-[#7F1D1D]" />
    );
  }
  return (
    <img
      src={src}
      alt={title}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}

export function EventsView({ user, onRequireAuth, onBookingCreated }: EventsViewProps) {
  const [events, setEvents] = useState<EventDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [sortKey, setSortKey] = useState('date_asc');
  const [focusedDateId, setFocusedDateId] = useState<string | null>(null);
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isStaticPreview, setIsStaticPreview] = useState(false);

  const [selectedEvent, setSelectedEvent] = useState<EventDTO | null>(null);
  const [selectedTier, setSelectedTier] = useState<TicketTierDTO | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [attendeeName, setAttendeeName] = useState('');
  const [activeHold, setActiveHold] = useState<BookingDTO | null>(null);
  const [modalFeedback, setModalFeedback] = useState<{ kind: 'error' | 'ok'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [countdownSec, setCountdownSec] = useState<number | null>(null);

  const loadEvents = async (forceLive = false) => {
    setError(null);
    if (isStaticPreview && !forceLive) {
      setEvents(getStaticEvents({ query, category, sortKey }));
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const params = new URLSearchParams({ q: query, category, sort: sortKey });
      const res = await apiFetch<{ events?: EventDTO[] }>(`/api/events?${params.toString()}`);
      setIsStaticPreview(false);
      setEvents(Array.isArray(res.events) ? res.events : []);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'API_UNAVAILABLE') {
        setIsStaticPreview(true);
        setEvents(getStaticEvents({ query, category, sortKey }));
        setError(null);
      } else {
        setEvents([]);
        setError(err instanceof Error ? err.message : 'Unable to load events.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const delay = query && !isStaticPreview ? 180 : 0;
    const timer = setTimeout(() => {
      void loadEvents();
    }, delay);
    return () => clearTimeout(timer);
  }, [query, category, sortKey, isStaticPreview]);

  useEffect(() => {
    if (!activeHold || activeHold.status !== 'PENDING_PAYMENT') {
      setCountdownSec(null);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.floor((Date.parse(activeHold.holdExpiresAt) - Date.now()) / 1000));
      setCountdownSec(remaining);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [activeHold]);

  const openEventModal = (event: EventDTO) => {
    setSelectedEvent(event);
    setSelectedTier(event.tiers[0] ?? null);
    setQuantity(1);
    setAttendeeName(user?.name ?? '');
    setActiveHold(null);
    setModalFeedback(null);
  };

  const handleHoldSeat = async () => {
    if (isStaticPreview) {
      setModalFeedback({
        kind: 'error',
        text: 'Showing built-in events for preview. Connect the backend server to complete live seat holds and payments.',
      });
      return;
    }
    if (!user) {
      onRequireAuth('Sign in or create an attendee account to reserve tickets.');
      return;
    }
    if (!selectedEvent || !selectedTier) return;
    setBusy(true);
    setModalFeedback(null);
    try {
      const res = await apiFetch<{ booking: BookingDTO }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({
          eventId: selectedEvent.id,
          tierId: selectedTier.id,
          quantity,
          attendeeName: attendeeName || user.name,
        }),
      });
      setActiveHold(res.booking);
      setModalFeedback({
        kind: 'ok',
        text: `Seats held under ${res.booking.reference}. Complete simulated payment before the timer expires.`,
      });
      await loadEvents();
    } catch (err) {
      setModalFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to hold seats.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleMockPay = async () => {
    if (!activeHold) return;
    setBusy(true);
    setModalFeedback(null);
    try {
      const res = await apiFetch<{ booking: BookingDTO }>(`/api/bookings/${activeHold.id}/pay`, {
        method: 'POST',
      });
      setActiveHold(res.booking);
      setModalFeedback({
        kind: 'ok',
        text: `Confirmed. Signed QR pass issued for ${res.booking.reference}. Open Tickets to view or scan.`,
      });
      onBookingCreated();
    } catch (err) {
      setModalFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Payment confirmation failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleJoinWaitlist = async () => {
    if (isStaticPreview) {
      setModalFeedback({
        kind: 'error',
        text: 'Showing built-in events for preview. Connect the backend server to join the live FIFO waitlist.',
      });
      return;
    }
    if (!user) {
      onRequireAuth('Sign in to join the FIFO waitlist for this sold-out tier.');
      return;
    }
    if (!selectedEvent || !selectedTier) return;
    setBusy(true);
    setModalFeedback(null);
    try {
      const res = await apiFetch<{ entry: { position: number } }>('/api/waitlist', {
        method: 'POST',
        body: JSON.stringify({
          eventId: selectedEvent.id,
          tierId: selectedTier.id,
          quantity,
        }),
      });
      setModalFeedback({
        kind: 'ok',
        text: `Added to FIFO waitlist at position #${res.entry.position}. You will be offered the seat automatically if one opens.`,
      });
      await loadEvents();
    } catch (err) {
      setModalFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not join waitlist.',
      });
    } finally {
      setBusy(false);
    }
  };

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const visibleEvents = focusedDateId
    ? events.filter((e) => e.id === focusedDateId)
    : events;

  const modalDate = selectedEvent ? getDateParts(selectedEvent.startAt) : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
      {/* Header & Search */}
      <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-[#111111] max-md:text-white sm:text-4xl">
            Events
          </h1>
          <p className="mt-1.5 text-sm text-neutral-500 max-md:text-white/75">
            Browse upcoming global summits, design salons, and cultural nights with live interpretation.
          </p>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="search-led-ring w-full sm:w-72">
            <div className="relative z-10 flex items-center rounded-full bg-white/95 backdrop-blur-xl">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-neutral-500" />
              <label htmlFor="event-search" className="sr-only">
                Search events
              </label>
              <input
                id="event-search"
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setFocusedDateId(null);
                }}
                placeholder="City, title, or topic..."
                className="w-full rounded-full border-0 bg-transparent py-2.5 pl-10 pr-4 text-sm text-[#111111] placeholder:text-neutral-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="relative">
            <label htmlFor="event-sort" className="sr-only">
              Sort events
            </label>
            <select
              id="event-sort"
              value={sortKey}
              onChange={(e) => setSortKey(e.target.value)}
              className="w-full sm:w-auto appearance-none rounded-full border border-white/80 bg-white/80 pl-4 pr-9 py-2.5 text-xs font-semibold text-[#111111] backdrop-blur-xl shadow-[0_6px_20px_rgba(17,17,17,0.05)] max-md:border-white/25 max-md:bg-white/14 max-md:text-white focus:border-[#D93829] focus:bg-white max-md:focus:bg-[#1a1330] focus:outline-none"
            >
              <option value="date_asc" className="text-[#111111]">Soonest first</option>
              <option value="price_asc" className="text-[#111111]">Price: low to high</option>
              <option value="price_desc" className="text-[#111111]">Price: high to low</option>
              <option value="seats_desc" className="text-[#111111]">Most seats left</option>
              <option value="title_asc" className="text-[#111111]">Title: A–Z</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500 max-md:text-white/80" />
          </div>
        </div>
      </div>

      {/* Category Filter Strip */}
      <div className="mt-6 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-1">
        {CATEGORIES.map((cat) => {
          const active = category === cat;
          return (
            <button
              key={cat}
              type="button"
              onClick={() => {
                setCategory(cat);
                setFocusedDateId(null);
              }}
              className={`rounded-full px-3 sm:px-4 py-1.5 sm:py-2 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-[#111111] text-white shadow-[0_6px_16px_rgba(17,17,17,0.18)] max-md:bg-white max-md:text-[#111111] max-md:shadow-[0_8px_20px_rgba(0,0,0,0.28)]'
                  : 'border border-white/80 bg-white/75 text-neutral-600 backdrop-blur-md hover:bg-white hover:text-[#111111] max-md:border-white/20 max-md:bg-white/14 max-md:text-white/85 max-md:hover:bg-white/24 max-md:hover:text-white'
              }`}
            >
              {cat}
            </button>
          );
        })}
        {focusedDateId && (
          <button
            type="button"
            onClick={() => setFocusedDateId(null)}
            className="ml-auto rounded-full bg-[#D93829]/12 px-3.5 py-2 text-xs font-semibold text-[#D93829] backdrop-blur-md hover:bg-[#D93829]/20 whitespace-nowrap shrink-0"
          >
            Show all dates
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between rounded-2xl border border-red-200/80 bg-red-50/95 p-4 text-sm text-red-800 backdrop-blur-xl shadow-lg"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadEvents(true)}
            className="self-start sm:self-auto rounded-full bg-[#D93829] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#BE2F22] whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="aspect-[16/11] animate-pulse rounded-[2rem] bg-neutral-200/80" />
          ))}
        </div>
      ) : error && visibleEvents.length === 0 ? null : visibleEvents.length === 0 ? (
        <div className="glass-light mt-8 rounded-[2rem] p-12 text-center">
          <p className="text-sm text-neutral-600">No events match your current search or category.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setCategory('All');
              setFocusedDateId(null);
            }}
            className="mt-4 rounded-full bg-[#111111] px-5 py-2 text-xs font-semibold text-white hover:bg-[#D93829] transition-colors"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="mt-8 flex gap-6 lg:gap-8">
          {/* Vertical Date Timeline Rail */}
          <aside
            aria-label="Event date timeline"
            className="hidden sm:flex flex-col items-center w-16 shrink-0 pt-2"
          >
            <div className="relative flex flex-col items-center gap-5 w-full">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-4 bottom-4 left-1/2 -translate-x-1/2 border-l border-dashed border-neutral-300"
              />
              {events.map((ev) => {
                const dp = getDateParts(ev.startAt);
                const isSelected = focusedDateId === ev.id;
                return (
                  <button
                    key={`rail-${ev.id}`}
                    type="button"
                    onClick={() => setFocusedDateId(isSelected ? null : ev.id)}
                    aria-label={`Focus ${ev.title} on ${dp.full}`}
                    className={`relative z-10 flex w-14 flex-col items-center justify-center rounded-2xl py-2.5 transition-all tabular-nums ${
                      isSelected
                        ? 'bg-[#D93829] text-white shadow-[0_8px_20px_rgba(217,56,41,0.32)]'
                        : 'border border-white/80 bg-white/80 text-[#111111] backdrop-blur-md hover:bg-[#111111] hover:text-white'
                    }`}
                  >
                    <span className="font-display text-base font-bold leading-none">{dp.day}</span>
                    <span className={`mt-1 text-[10px] font-semibold tracking-wider ${isSelected ? 'text-white/90' : 'text-neutral-500'}`}>
                      {dp.month}
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Full-Bleed Image-Overlay Event Cards */}
          <div className="flex-1 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {visibleEvents.map((event, idx) => {
              const dp = getDateParts(event.startAt);
              const isRevealed = activeCardId === event.id;
              return (
                <motion.article
                  key={event.id}
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
                  whileHover={{ y: -4 }}
                  className="group relative aspect-[16/11] w-full overflow-hidden rounded-[2rem] border-0 bg-[#111111] shadow-[0_18px_46px_rgba(17,17,17,0.14)] cursor-pointer select-none"
                  onMouseEnter={() => setActiveCardId(null)}
                  onClick={() => {
                    const canHover =
                      typeof window !== 'undefined' &&
                      window.matchMedia('(hover: hover)').matches;
                    if (canHover || isRevealed) {
                      openEventModal(event);
                    } else {
                      setActiveCardId(event.id);
                    }
                  }}
                >
                  <EventCover
                    src={event.imageUrl}
                    title={event.title}
                    className={`h-full w-full object-cover transition-transform duration-700 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-[1.06] ${
                      isRevealed ? 'scale-[1.06]' : ''
                    }`}
                  />
                  <div
                    aria-hidden="true"
                    className={`absolute inset-0 bg-gradient-to-t from-black/92 via-black/32 to-black/10 transition-opacity duration-300 ${
                      isRevealed ? 'opacity-100' : 'opacity-90 group-hover:opacity-100'
                    }`}
                  />

                  {/* Top Row: Borderless Price + Seats Pop-In on Hover/Touch + Floating Calendar Tile */}
                  <div className="absolute inset-x-0 top-0 flex items-start justify-between p-4 sm:p-5">
                    <div
                      className={`flex items-center gap-2 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                        isRevealed
                          ? 'translate-y-0 opacity-100'
                          : 'translate-y-2 opacity-0 pointer-events-none group-hover:translate-y-0 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100'
                      }`}
                    >
                      <span className="rounded-full border-0 bg-black/58 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-xl tabular-nums shadow-lg">
                        From {formatCurrency(event.minPriceCents)}
                      </span>
                      <span
                        className={`rounded-full border-0 px-3 py-1.5 text-xs font-semibold backdrop-blur-xl tabular-nums shadow-lg ${
                          event.totalAvailable > 0
                            ? 'bg-white/92 text-[#111111]'
                            : 'bg-[#D93829] text-white'
                        }`}
                      >
                        {event.totalAvailable > 0 ? `${event.totalAvailable} left` : 'Sold out'}
                      </span>
                    </div>

                    <div className="flex h-12 w-12 flex-col items-center justify-center rounded-2xl border-0 bg-white/95 text-[#111111] backdrop-blur-md shadow-lg tabular-nums shrink-0">
                      <span className="font-display text-base font-bold leading-none">{dp.day}</span>
                      <span className="mt-0.5 text-[9px] font-semibold tracking-wider text-neutral-500">
                        {dp.month}
                      </span>
                    </div>
                  </div>

                  {/* Bottom Row: Clean Title & Location at Rest, View tiers rises on Hover/Touch */}
                  <div className="absolute inset-x-0 bottom-0 p-5 text-white">
                    <div
                      className={`transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                        isRevealed ? '-translate-y-1' : 'translate-y-0 group-hover:-translate-y-1'
                      }`}
                    >
                      <p className="text-xs font-medium text-white/80">
                        {event.category} <span aria-hidden="true">·</span> {event.languages}
                      </p>
                      <h2 className="mt-1 font-display text-xl font-bold leading-snug tracking-tight text-white">
                        {event.title}
                      </h2>

                      <div className="mt-2.5 flex items-end justify-between gap-3">
                        <p className="flex items-center gap-1.5 text-xs text-white/85 truncate pb-1">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-white/75" />
                          <span className="truncate">
                            {event.venue}, {event.city}
                          </span>
                        </p>

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEventModal(event);
                          }}
                          className={`rounded-full border-0 bg-[#D93829] px-4 py-2 text-xs font-semibold text-white shadow-[0_8px_22px_rgba(217,56,41,0.42)] hover:bg-[#BE2F22] whitespace-nowrap shrink-0 transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                            isRevealed
                              ? 'translate-y-0 scale-100 opacity-100 pointer-events-auto'
                              : 'translate-y-3 scale-95 opacity-0 pointer-events-none group-hover:translate-y-0 group-hover:scale-100 group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:scale-100 group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
                          }`}
                        >
                          View tiers
                        </button>
                      </div>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </div>
        </div>
      )}

      {/* Tall Full-Bleed Image-Overlay Booking Modal with Frosted Glass Controls */}
      <AnimatePresence>
        {selectedEvent && (
          <motion.div
            key="event-modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-modal-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-3 sm:p-6 backdrop-blur-md"
            onClick={() => setSelectedEvent(null)}
          >
            <motion.div
              key={selectedEvent.id}
              initial={{ opacity: 0, scale: 0.94, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 16 }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="relative flex min-h-[600px] sm:min-h-[650px] max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-[2rem] bg-[#111111] shadow-[0_32px_90px_rgba(0,0,0,0.55)]"
            >
              {/* Full-bleed background photography spanning the entire modal height */}
              <div className="pointer-events-none absolute inset-0">
                <EventCover
                  src={selectedEvent.imageUrl}
                  title={selectedEvent.title}
                  className="h-full w-full object-cover scale-[1.03]"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/95 via-black/65 to-black/25"
                />
              </div>

              {/* Top Controls Floating Directly Over Photography */}
              <div className="relative z-10 flex items-start justify-between p-5 sm:p-6">
                {modalDate && (
                  <div className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl bg-white/95 text-[#111111] shadow-lg backdrop-blur-md tabular-nums">
                    <span className="font-display text-lg font-bold leading-none">{modalDate.day}</span>
                    <span className="mt-0.5 text-[10px] font-semibold tracking-wider text-neutral-500">
                      {modalDate.month}
                    </span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setSelectedEvent(null)}
                  aria-label="Close booking dialog"
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/25 bg-black/40 text-white backdrop-blur-xl hover:bg-black/65 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Bottom Editorial Title + Glassmorphism Booking Form Overlaid on Photo */}
              <div className="relative z-10 mt-auto overflow-y-auto px-5 pb-6 pt-16 sm:px-6 sm:pb-7">
                <p className="text-xs font-medium text-white/80">
                  {selectedEvent.category} · {selectedEvent.languages}
                </p>
                <h2
                  id="event-modal-title"
                  className="mt-1 font-display text-2xl sm:text-3xl font-bold leading-tight tracking-tight text-white"
                >
                  {selectedEvent.title}
                </h2>
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-white/80">
                  <MapPin className="h-3.5 w-3.5 shrink-0 text-[#F87171]" />
                  <span>
                    {selectedEvent.venue}, {selectedEvent.city}
                    {modalDate ? ` · ${modalDate.time}` : ''}
                  </span>
                </p>

                {!activeHold ? (
                  <div className="mt-5 space-y-4">
                    <div>
                      <span className="block text-[11px] font-semibold tracking-wide text-white/75">
                        Select ticket tier
                      </span>
                      <div className="mt-2 space-y-2">
                        {selectedEvent.tiers.map((tier) => {
                          const isSelected = selectedTier?.id === tier.id;
                          const soldOut = tier.availableQty === 0;
                          return (
                            <button
                              key={tier.id}
                              type="button"
                              onClick={() => {
                                setSelectedTier(tier);
                                setModalFeedback(null);
                              }}
                              className={`flex w-full items-center justify-between rounded-2xl border px-4 py-3 text-left backdrop-blur-xl transition-all ${
                                isSelected
                                  ? 'border-[#D93829] bg-[#D93829]/28 text-white shadow-[0_0_0_1px_rgba(217,56,41,0.45)]'
                                  : 'border-white/20 bg-white/10 text-white hover:bg-white/18'
                              }`}
                            >
                              <div>
                                <p className="text-sm font-semibold text-white">{tier.name}</p>
                                <p className="text-xs text-white/70 tabular-nums">
                                  {soldOut
                                    ? `Sold out · ${tier.waitlistCount} waiting`
                                    : `${tier.availableQty} of ${tier.capacity} seats left`}
                                </p>
                              </div>
                              <span className="font-mono text-sm font-semibold text-white tabular-nums">
                                {formatCurrency(tier.priceCents, tier.currency)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {selectedTier && (
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor="booking-qty" className="block text-[11px] font-semibold text-white/80">
                            Quantity
                          </label>
                          <input
                            id="booking-qty"
                            type="number"
                            min={1}
                            max={selectedTier.availableQty > 0 ? Math.min(4, selectedTier.availableQty) : 4}
                            value={quantity}
                            onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
                            className="glass-input-dark mt-1.5 w-full rounded-2xl px-4 py-2.5 text-sm font-semibold text-white placeholder-white/45 tabular-nums focus:border-[#D93829] focus:outline-none"
                          />
                        </div>
                        <div>
                          <label htmlFor="attendee-name" className="block text-[11px] font-semibold text-white/80">
                            Attendee name
                          </label>
                          <input
                            id="attendee-name"
                            type="text"
                            value={attendeeName}
                            onChange={(e) => setAttendeeName(e.target.value)}
                            placeholder={user?.name || 'Full name for pass'}
                            className="glass-input-dark mt-1.5 w-full rounded-2xl px-4 py-2.5 text-sm text-white placeholder-white/45 focus:border-[#D93829] focus:outline-none"
                          />
                        </div>
                      </div>
                    )}

                    <p className="rounded-2xl border border-white/15 bg-black/35 px-4 py-2.5 text-[11px] text-white/75 leading-relaxed backdrop-blur-xl">
                      Refund policy: 100% 7+ days out · 50% between 48h and 7 days · 0% inside 48h. Released seats pass directly to the FIFO waitlist.
                    </p>

                    {modalFeedback && (
                      <p
                        role="alert"
                        className={`rounded-2xl border px-3.5 py-2.5 text-xs backdrop-blur-xl ${
                          modalFeedback.kind === 'error'
                            ? 'border-red-400/40 bg-red-500/25 text-red-100'
                            : 'border-emerald-400/40 bg-emerald-500/25 text-emerald-100'
                        }`}
                      >
                        {modalFeedback.text}
                      </p>
                    )}

                    {selectedTier && selectedTier.availableQty === 0 ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleJoinWaitlist()}
                        className="w-full rounded-full border border-white/30 bg-white/95 px-5 py-3.5 text-sm font-bold text-[#111111] shadow-xl hover:bg-white disabled:opacity-60 transition-all"
                      >
                        {busy ? 'Joining waitlist...' : 'Join FIFO waitlist'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || !selectedTier}
                        onClick={() => void handleHoldSeat()}
                        className="w-full rounded-full bg-[#D93829] px-5 py-3.5 text-sm font-bold text-white shadow-[0_12px_30px_rgba(217,56,41,0.45)] hover:bg-[#BE2F22] disabled:opacity-60 transition-all tabular-nums"
                      >
                        {busy
                          ? 'Reserving seats...'
                          : `Reserve ${quantity} ${quantity === 1 ? 'ticket' : 'tickets'} · ${formatCurrency(
                              (selectedTier?.priceCents ?? 0) * quantity,
                              selectedTier?.currency,
                            )}`}
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="mt-5 space-y-4">
                    <div className="space-y-2.5 rounded-2xl border border-white/20 bg-white/12 p-4 text-sm text-white backdrop-blur-xl">
                      <div className="flex justify-between">
                        <span className="text-white/70">Reference</span>
                        <span className="font-mono font-semibold text-white">
                          {activeHold.reference}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-white/70">Status</span>
                        <span className="font-semibold text-white">{activeHold.status}</span>
                      </div>
                      <div className="flex justify-between tabular-nums">
                        <span className="text-white/70">Total (simulated)</span>
                        <span className="font-mono font-semibold text-white">
                          {formatCurrency(activeHold.totalCents, activeHold.currency)}
                        </span>
                      </div>
                      {countdownSec !== null && (
                        <div className="flex justify-between tabular-nums">
                          <span className="text-white/70">Hold expires in</span>
                          <span className="font-mono font-semibold text-[#FCA5A5]">
                            {formatCountdown(countdownSec)}
                          </span>
                        </div>
                      )}
                    </div>

                    {modalFeedback && (
                      <p
                        className={`rounded-2xl border px-3.5 py-2.5 text-xs backdrop-blur-xl ${
                          modalFeedback.kind === 'error'
                            ? 'border-red-400/40 bg-red-500/25 text-red-100'
                            : 'border-emerald-400/40 bg-emerald-500/25 text-emerald-100'
                        }`}
                      >
                        {modalFeedback.text}
                      </p>
                    )}

                    {activeHold.status === 'PENDING_PAYMENT' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleMockPay()}
                        className="w-full rounded-full bg-[#D93829] px-5 py-3.5 text-sm font-bold text-white shadow-[0_12px_30px_rgba(217,56,41,0.45)] hover:bg-[#BE2F22] disabled:opacity-60 transition-all"
                      >
                        {busy ? 'Confirming...' : 'Complete simulated payment'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setSelectedEvent(null)}
                        className="w-full rounded-full bg-white px-5 py-3.5 text-sm font-bold text-[#111111] shadow-xl hover:bg-neutral-100 transition-all"
                      >
                        Done
                      </button>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
