import { useEffect, useState, type FormEvent } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Pencil, Plus, QrCode, ShieldCheck, X } from 'lucide-react';
import { formatCurrency, type AuthUser, type EventDTO } from '../types';
import { apiFetch } from '../utils/api';
import { ParallaxBanner } from './ParallaxBackdrop';

interface ConsoleViewProps {
  user: AuthUser | null;
  onRequireAuth: (message: string, role?: 'organizer' | 'staff') => void;
}

interface OrgBookingRow {
  id: string;
  reference: string;
  attendeeName: string;
  eventTitle: string;
  tierName: string;
  quantity: number;
  totalCents: number;
  refundCents: number;
  currency: string;
  status: string;
  createdAt: string;
}

const CONSOLE_BACKDROP = '/src/assets/images/console_parallax_backdrop_1798549206960.jpg';
const ORGANIZER_IMG = '/src/assets/images/console_organizer_graphic_1798553589069.jpg';
const DOOR_STAFF_IMG = '/src/assets/images/console_doorstaff_graphic_1798553586772.jpg';

export function ConsoleView({ user, onRequireAuth }: ConsoleViewProps) {
  const [orgEvents, setOrgEvents] = useState<EventDTO[]>([]);
  const [orgBookings, setOrgBookings] = useState<OrgBookingRow[]>([]);
  const [eventFilter, setEventFilter] = useState<'ALL' | 'PUBLISHED' | 'DRAFT'>('ALL');
  const [title, setTitle] = useState('');
  const [city, setCity] = useState('');
  const [venue, setVenue] = useState('');
  const [category, setCategory] = useState('Engineering');
  const [languages, setLanguages] = useState('English · Spanish');
  const [priceDollars, setPriceDollars] = useState('45.00');
  const [capacity, setCapacity] = useState('50');
  const [startAt, setStartAt] = useState('2027-07-15T10:00');
  const [createStatus, setCreateStatus] = useState<'PUBLISHED' | 'DRAFT'>('PUBLISHED');
  const [orgMessage, setOrgMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    title: '',
    city: '',
    venue: '',
    category: 'Engineering',
    startAt: '',
    status: 'PUBLISHED' as 'DRAFT' | 'PUBLISHED',
  });

  const [tierEventId, setTierEventId] = useState<string | null>(null);
  const [tierForm, setTierForm] = useState({ name: '', priceDollars: '75.00', capacity: '20' });

  const [qrInput, setQrInput] = useState('');
  const [scanResult, setScanResult] = useState<{
    kind: 'ok' | 'error';
    headline: string;
    detail: string;
  } | null>(null);

  const loadOrganizerOverview = async () => {
    if (user?.role !== 'organizer') return;
    try {
      const res = await apiFetch<{ events?: EventDTO[]; bookings?: OrgBookingRow[] }>(
        '/api/organizer/overview',
      );
      setOrgEvents(Array.isArray(res.events) ? res.events : []);
      setOrgBookings(Array.isArray(res.bookings) ? res.bookings : []);
    } catch (err) {
      setOrgMessage({ kind: 'error', text: err instanceof Error ? err.message : 'Load failed.' });
    }
  };

  useEffect(() => {
    void loadOrganizerOverview();
  }, [user]);

  const handleCreateEvent = async (e: FormEvent) => {
    e.preventDefault();
    setOrgMessage(null);
    const parsedDollars = Number.parseFloat(priceDollars);
    const priceCents = Number.isFinite(parsedDollars) ? Math.round(parsedDollars * 100) : 0;
    try {
      await apiFetch('/api/organizer/events', {
        method: 'POST',
        body: JSON.stringify({
          title,
          city,
          venue,
          category,
          languages,
          description: `International ${category.toLowerCase()} gathering in ${city} with real-time interpretation.`,
          startAt: new Date(startAt).toISOString(),
          status: createStatus,
          tierName: 'General Admission',
          priceCents,
          capacity: Math.max(1, Number.parseInt(capacity, 10) || 40),
        }),
      });
      setTitle('');
      setCity('');
      setVenue('');
      setOrgMessage({
        kind: 'ok',
        text:
          createStatus === 'DRAFT'
            ? 'Draft saved privately. Publish it whenever you are ready.'
            : 'Event published and assigned to door staff.',
      });
      await loadOrganizerOverview();
    } catch (err) {
      setOrgMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not save event.',
      });
    }
  };

  const handlePublishEvent = async (eventId: string) => {
    setOrgMessage(null);
    try {
      await apiFetch(`/api/organizer/events/${eventId}/publish`, { method: 'POST' });
      setOrgMessage({ kind: 'ok', text: 'Event published and assigned to door staff.' });
      await loadOrganizerOverview();
    } catch (err) {
      setOrgMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not publish event.',
      });
    }
  };

  const openEditEvent = (ev: EventDTO) => {
    setTierEventId(null);
    setEditingEventId(ev.id);
    const localDate = ev.startAt ? ev.startAt.slice(0, 16) : '2027-07-15T10:00';
    setEditForm({
      title: ev.title,
      city: ev.city,
      venue: ev.venue,
      category: ev.category,
      startAt: localDate,
      status: ev.status,
    });
  };

  const handleSaveEdit = async (e: FormEvent, eventId: string) => {
    e.preventDefault();
    setOrgMessage(null);
    try {
      await apiFetch(`/api/organizer/events/${eventId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editForm.title,
          city: editForm.city,
          venue: editForm.venue,
          category: editForm.category,
          startAt: new Date(editForm.startAt).toISOString(),
          status: editForm.status,
        }),
      });
      setEditingEventId(null);
      setOrgMessage({ kind: 'ok', text: 'Event details updated.' });
      await loadOrganizerOverview();
    } catch (err) {
      setOrgMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update event.',
      });
    }
  };

  const handleAddTier = async (e: FormEvent, eventId: string) => {
    e.preventDefault();
    setOrgMessage(null);
    const parsedDollars = Number.parseFloat(tierForm.priceDollars);
    const priceCents = Number.isFinite(parsedDollars) ? Math.round(parsedDollars * 100) : 0;
    try {
      await apiFetch(`/api/organizer/events/${eventId}/tiers`, {
        method: 'POST',
        body: JSON.stringify({
          name: tierForm.name,
          priceCents,
          capacity: Math.max(1, Number.parseInt(tierForm.capacity, 10) || 10),
        }),
      });
      setTierEventId(null);
      setTierForm({ name: '', priceDollars: '75.00', capacity: '20' });
      setOrgMessage({ kind: 'ok', text: 'Ticket tier added.' });
      await loadOrganizerOverview();
    } catch (err) {
      setOrgMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not add ticket tier.',
      });
    }
  };

  const handleScan = async (e: FormEvent) => {
    e.preventDefault();
    setScanResult(null);
    try {
      const res = await apiFetch<{
        admitted: boolean;
        ticket: { reference: string; attendeeName: string; eventTitle: string; tierName: string; quantity: number };
      }>('/api/staff/check-in', {
        method: 'POST',
        body: JSON.stringify({ token: qrInput }),
      });
      setScanResult({
        kind: 'ok',
        headline: `Admitted · ${res.ticket.reference}`,
        detail: `${res.ticket.attendeeName} (${res.ticket.quantity}× ${res.ticket.tierName}) checked into ${res.ticket.eventTitle}.`,
      });
    } catch (err) {
      setScanResult({
        kind: 'error',
        headline: 'Check-in rejected',
        detail: err instanceof Error ? err.message : 'Signature or status check failed.',
      });
    }
  };

  if (!user || user.role === 'attendee') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <ParallaxBanner
          src={CONSOLE_BACKDROP}
          alt="Moody architectural gallery hall illuminated with warm vermilion lighting"
          scrimClassName="bg-gradient-to-b from-black/55 via-black/45 to-black/75"
          parallaxOffset={32}
          hideBgOnMobile
          className="px-5 py-10 max-md:px-0 max-md:py-4 sm:px-10 sm:py-12"
        >
          <div className="text-center max-w-2xl mx-auto">
            <h1 className="text-3xl font-bold tracking-tight text-white sm:text-5xl">
              Console
            </h1>
            <p className="mt-3 text-sm sm:text-base text-white/75 leading-relaxed">
              Role-based access control separates organizer event publishing from door-staff HMAC QR
              check-in verification.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Organizer Full-Bleed Photography Card */}
            <motion.article
              whileHover={{ y: -5 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className="group relative flex min-h-[440px] flex-col justify-between overflow-hidden rounded-[2rem] border border-white/20 bg-[#111111] shadow-[0_24px_60px_rgba(0,0,0,0.4)] cursor-pointer"
              onClick={() => onRequireAuth('Create an organizer account to publish events and view your bookings.', 'organizer')}
            >
              <img
                src={ORGANIZER_IMG}
                alt="Event organizer reviewing a glowing stage seating plan on a tablet with headset and lanyard"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-transform duration-700 group-hover:scale-[1.06]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/38 to-black/15"
              />

              <div className="relative z-10 p-6">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/25 bg-black/35 text-white backdrop-blur-xl">
                  <ShieldCheck className="h-5 w-5" />
                </div>
              </div>

              <div className="relative z-10 p-6 pt-12 text-white">
                <h2 className="font-display text-2xl font-bold tracking-tight">Organizer</h2>
                <p className="mt-2 text-sm text-white/80 leading-relaxed max-w-sm">
                  Create and publish events, configure whole-cent ticket tiers, and inspect bookings
                  strictly scoped to your own events.
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequireAuth('Create an organizer account to publish events and view your bookings.', 'organizer');
                  }}
                  className="mt-6 flex w-full items-center justify-between rounded-full bg-[#D93829] px-5 py-3.5 text-sm font-semibold text-white shadow-[0_12px_28px_rgba(217,56,41,0.42)] hover:bg-[#BE2F22] transition-colors"
                >
                  <span>Sign in as organizer</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </motion.article>

            {/* Door Staff Full-Bleed Photography Card */}
            <motion.article
              whileHover={{ y: -5 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className="group relative flex min-h-[440px] flex-col justify-between overflow-hidden rounded-[2rem] border border-white/20 bg-[#111111] shadow-[0_24px_60px_rgba(0,0,0,0.4)] cursor-pointer"
              onClick={() => onRequireAuth('Create a staff account to scan signed QR passes at the door.', 'staff')}
            >
              <img
                src={DOOR_STAFF_IMG}
                alt="Venue door host scanning a guest's smartphone QR pass at a luxury gala entrance"
                referrerPolicy="no-referrer"
                className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top transition-transform duration-700 group-hover:scale-[1.06]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/95 via-black/38 to-black/15"
              />

              <div className="relative z-10 p-6">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/25 bg-black/35 text-white backdrop-blur-xl">
                  <QrCode className="h-5 w-5" />
                </div>
              </div>

              <div className="relative z-10 p-6 pt-12 text-white">
                <h2 className="font-display text-2xl font-bold tracking-tight">Door Staff</h2>
                <p className="mt-2 text-sm text-white/80 leading-relaxed max-w-sm">
                  Scan and verify HMAC-signed QR passes for assigned events. Forged signatures and
                  duplicate scans are rejected immediately.
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRequireAuth('Create a staff account to scan signed QR passes at the door.', 'staff');
                  }}
                  className="mt-6 flex w-full items-center justify-between rounded-full border border-white/30 bg-white/95 px-5 py-3.5 text-sm font-semibold text-[#111111] shadow-xl hover:bg-white transition-colors"
                >
                  <span>Sign in as door staff</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </motion.article>
          </div>
        </ParallaxBanner>
      </div>
    );
  }

  if (user.role === 'staff') {
    return (
      <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        <ParallaxBanner
          src={DOOR_STAFF_IMG}
          alt="Gala entrance check-in foyer"
          scrimClassName="bg-gradient-to-b from-black/65 via-black/65 to-black/85"
          hideBgOnMobile
          className="px-4 py-12 max-md:px-0 max-md:py-4 sm:px-8"
        >
          <div className="mx-auto max-w-xl">
            <h1 className="text-3xl font-bold tracking-tight text-white">Door check-in</h1>
            <p className="mt-1.5 text-sm text-white/75">
              Paste any signed QR token copied from Tickets to verify authenticity and prevent repeat entry.
            </p>

            <div className="mt-7 flex flex-col drop-shadow-[0_24px_55px_rgba(0,0,0,0.42)]">
              <div className="rounded-t-[2rem] bg-[#111111] px-6 py-5 text-white">
                <p className="text-xs text-white/60">Assigned verifier</p>
                <h2 className="mt-0.5 font-display text-lg font-bold">{user.name}</h2>
              </div>

              <div className="ticket-perforation flex h-7 items-center px-6 -my-[1px]">
                <div className="w-full border-t border-dashed border-neutral-300" />
              </div>

              <form onSubmit={handleScan} className="rounded-b-[2rem] bg-white p-6 pt-4 space-y-4">
                <div>
                  <label htmlFor="qr-token-input" className="block text-xs font-semibold text-neutral-700">
                    Signed QR ticket payload
                  </label>
                  <textarea
                    id="qr-token-input"
                    rows={3}
                    required
                    value={qrInput}
                    onChange={(e) => setQrInput(e.target.value)}
                    placeholder="PSL1.bkg_..."
                    className="mt-1.5 w-full rounded-2xl border border-neutral-200 bg-neutral-50/70 px-4 py-3 font-mono text-xs text-[#111111] focus:border-[#D93829] focus:bg-white focus:outline-none"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    className="rounded-full bg-[#D93829] px-6 py-2.5 text-sm font-semibold text-white hover:bg-[#BE2F22] transition-colors"
                  >
                    Verify & admit
                  </button>
                  <button
                    type="button"
                    disabled={!qrInput}
                    onClick={() => setQrInput(`${qrInput}X`)}
                    className="rounded-full border border-neutral-200 bg-white px-4 py-2.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 disabled:opacity-40"
                  >
                    Simulate forgery
                  </button>
                </div>

                {scanResult && (
                  <div
                    role="alert"
                    className={`rounded-2xl border px-4 py-3.5 text-sm ${
                      scanResult.kind === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                        : 'border-red-200 bg-red-50 text-red-900'
                    }`}
                  >
                    <p className="font-bold">{scanResult.headline}</p>
                    <p className="mt-0.5 text-xs">{scanResult.detail}</p>
                  </div>
                )}
              </form>
            </div>
          </div>
        </ParallaxBanner>
      </div>
    );
  }

  const filteredEvents =
    eventFilter === 'ALL' ? orgEvents : orgEvents.filter((e) => e.status === eventFilter);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <ParallaxBanner
        src={ORGANIZER_IMG}
        alt="Organizer summit production stage"
        scrimClassName="bg-gradient-to-r from-black/88 via-black/62 to-black/35"
        parallaxOffset={24}
        hideBgOnMobile
        className="min-h-[168px] max-md:min-h-0"
      >
        <div className="flex h-full flex-col justify-end gap-4 p-6 max-md:px-1 max-md:py-3 sm:flex-row sm:items-end sm:justify-between sm:p-8">
          <div className="text-white">
            <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Organizer</h1>
            <p className="mt-1 text-sm text-white/75">
              Manage published events and own-event bookings for {user.email}.
            </p>
          </div>

          <div className="flex items-center gap-6 border-b border-white/25 text-sm">
            {(['ALL', 'PUBLISHED', 'DRAFT'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setEventFilter(tab)}
                className={`pb-2 capitalize font-semibold transition-colors ${
                  eventFilter === tab
                    ? 'border-b-2 border-[#D93829] text-white'
                    : 'text-white/60 hover:text-white'
                }`}
              >
                {tab.toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      </ParallaxBanner>

      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-[1fr_1.35fr]">
        <form
          onSubmit={handleCreateEvent}
          className="glass-light rounded-[2rem] p-6 space-y-4 self-start"
        >
          <h2 className="font-display text-lg font-bold text-[#111111]">
            {createStatus === 'DRAFT' ? 'Create draft event' : 'Create new event'}
          </h2>

          <div>
            <label htmlFor="org-title" className="block text-xs font-semibold text-neutral-700">Title</label>
            <input id="org-title" required value={title} onChange={(e) => setTitle(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3.5 py-2.5 text-sm focus:border-[#D93829] focus:bg-white focus:outline-none" />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="org-city" className="block text-xs font-semibold text-neutral-700">City</label>
              <input id="org-city" required value={city} onChange={(e) => setCity(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3.5 py-2.5 text-sm focus:border-[#D93829] focus:bg-white focus:outline-none" />
            </div>
            <div>
              <label htmlFor="org-venue" className="block text-xs font-semibold text-neutral-700">Venue</label>
              <input id="org-venue" required value={venue} onChange={(e) => setVenue(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3.5 py-2.5 text-sm focus:border-[#D93829] focus:bg-white focus:outline-none" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="org-cat" className="block text-xs font-semibold text-neutral-700">Category</label>
              <select id="org-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3 py-2.5 text-sm focus:border-[#D93829] focus:bg-white focus:outline-none">
                <option>Engineering</option>
                <option>Design</option>
                <option>Travel</option>
                <option>Culture</option>
              </select>
            </div>
            <div>
              <label htmlFor="org-langs" className="block text-xs font-semibold text-neutral-700">Languages</label>
              <input id="org-langs" value={languages} onChange={(e) => setLanguages(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3.5 py-2.5 text-sm focus:border-[#D93829] focus:bg-white focus:outline-none" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="org-price" className="block text-xs font-semibold text-neutral-700">Price ($)</label>
              <input id="org-price" type="number" step="0.01" min="0" value={priceDollars} onChange={(e) => setPriceDollars(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3 py-2.5 text-sm tabular-nums focus:border-[#D93829] focus:bg-white focus:outline-none" />
            </div>
            <div>
              <label htmlFor="org-cap" className="block text-xs font-semibold text-neutral-700">Seats</label>
              <input id="org-cap" type="number" min="1" value={capacity} onChange={(e) => setCapacity(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3 py-2.5 text-sm tabular-nums focus:border-[#D93829] focus:bg-white focus:outline-none" />
            </div>
          </div>

          <div>
            <label htmlFor="org-date" className="block text-xs font-semibold text-neutral-700">Date & time</label>
            <input id="org-date" type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white/85 px-3.5 py-2.5 text-sm tabular-nums focus:border-[#D93829] focus:bg-white focus:outline-none" />
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="text-xs font-semibold text-neutral-700">
              Visibility
            </span>
            <div className="flex rounded-full border border-neutral-200 bg-white/80 p-0.5 text-xs font-semibold" role="group" aria-label="Event visibility">
              {(['PUBLISHED', 'DRAFT'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setCreateStatus(st)}
                  className={`rounded-full px-3.5 py-1.5 transition-colors ${
                    createStatus === st
                      ? 'bg-[#111111] text-white'
                      : 'text-neutral-600 hover:text-[#111111]'
                  }`}
                >
                  {st === 'PUBLISHED' ? 'Publish now' : 'Save draft'}
                </button>
              ))}
            </div>
          </div>

          {orgMessage && (
            <p className={`rounded-2xl border px-3.5 py-2.5 text-xs ${orgMessage.kind === 'error' ? 'border-red-200 bg-red-50 text-red-700' : 'border-emerald-200 bg-emerald-50 text-emerald-700'}`}>
              {orgMessage.text}
            </p>
          )}

          <button type="submit" className="w-full rounded-full bg-[#D93829] px-5 py-3 text-sm font-semibold text-white shadow-[0_8px_22px_rgba(217,56,41,0.3)] hover:bg-[#BE2F22] transition-colors">
            {createStatus === 'DRAFT' ? 'Save draft event' : 'Publish event'}
          </button>
        </form>

        <div className="space-y-6">
          <section className="glass-light rounded-[2rem] p-6">
            <h2 className="font-display text-lg font-bold text-[#111111]">
              Your events ({filteredEvents.length})
            </h2>
            {filteredEvents.length === 0 ? (
              <p className="mt-2 text-sm text-neutral-500">Create your first event to see live inventory here.</p>
            ) : (
              <ul className="mt-4 divide-y divide-neutral-200/70">
                {filteredEvents.map((ev) => (
                  <li key={ev.id} className="py-4 text-sm space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-[#111111] truncate">{ev.title}</p>
                        <p className="text-xs text-neutral-500 tabular-nums">
                          {ev.city} · {ev.status} · {ev.totalAvailable}/{ev.totalCapacity} seats left
                        </p>
                        {ev.tiers.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-neutral-600 tabular-nums">
                            {ev.tiers.map((tier) => (
                              <span key={tier.id}>
                                {tier.name}:{' '}
                                <span className="font-mono font-semibold text-[#111111]">
                                  {formatCurrency(tier.priceCents, tier.currency)}
                                </span>{' '}
                                ({tier.availableQty}/{tier.capacity})
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {ev.status === 'DRAFT' && (
                          <button
                            type="button"
                            onClick={() => void handlePublishEvent(ev.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-[#D93829] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#BE2F22]"
                          >
                            <Check className="h-3 w-3" />
                            Publish
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            editingEventId === ev.id ? setEditingEventId(null) : openEditEvent(ev)
                          }
                          className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                        >
                          <Pencil className="h-3 w-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingEventId(null);
                            setTierEventId(tierEventId === ev.id ? null : ev.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                        >
                          <Plus className="h-3 w-3" />
                          Add tier
                        </button>
                      </div>
                    </div>

                    {editingEventId === ev.id && (
                      <form
                        onSubmit={(e) => void handleSaveEdit(e, ev.id)}
                        className="rounded-2xl border border-neutral-200 bg-white/90 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#111111]">Edit event</span>
                          <button
                            type="button"
                            aria-label="Cancel edit"
                            onClick={() => setEditingEventId(null)}
                            className="text-neutral-400 hover:text-neutral-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <input
                          required
                          value={editForm.title}
                          onChange={(e) => setEditForm({ ...editForm, title: e.target.value })}
                          placeholder="Event title"
                          className="w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            required
                            value={editForm.city}
                            onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                            placeholder="City"
                            className="w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                          />
                          <input
                            required
                            value={editForm.venue}
                            onChange={(e) => setEditForm({ ...editForm, venue: e.target.value })}
                            placeholder="Venue"
                            className="w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <select
                            value={editForm.category}
                            onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                            className="rounded-xl border border-neutral-200 px-2 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                          >
                            <option>Engineering</option>
                            <option>Design</option>
                            <option>Travel</option>
                            <option>Culture</option>
                          </select>
                          <input
                            type="datetime-local"
                            value={editForm.startAt}
                            onChange={(e) => setEditForm({ ...editForm, startAt: e.target.value })}
                            className="rounded-xl border border-neutral-200 px-2 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                          />
                          <select
                            value={editForm.status}
                            onChange={(e) =>
                              setEditForm({
                                ...editForm,
                                status: e.target.value as 'DRAFT' | 'PUBLISHED',
                              })
                            }
                            className="rounded-xl border border-neutral-200 px-2 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                          >
                            <option value="PUBLISHED">Published</option>
                            <option value="DRAFT">Draft</option>
                          </select>
                        </div>
                        <button
                          type="submit"
                          className="rounded-full bg-[#111111] px-4 py-1.5 text-xs font-semibold text-white hover:bg-neutral-800"
                        >
                          Save changes
                        </button>
                      </form>
                    )}

                    {tierEventId === ev.id && (
                      <form
                        onSubmit={(e) => void handleAddTier(e, ev.id)}
                        className="rounded-2xl border border-neutral-200 bg-white/90 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-[#111111]">Add ticket tier</span>
                          <button
                            type="button"
                            aria-label="Cancel add tier"
                            onClick={() => setTierEventId(null)}
                            className="text-neutral-400 hover:text-neutral-700"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <div>
                            <label className="block text-[11px] font-medium text-neutral-500">Tier name</label>
                            <input
                              required
                              value={tierForm.name}
                              onChange={(e) => setTierForm({ ...tierForm, name: e.target.value })}
                              placeholder="e.g. VIP Lounge"
                              className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs focus:border-[#D93829] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-neutral-500">Price ($)</label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={tierForm.priceDollars}
                              onChange={(e) =>
                                setTierForm({ ...tierForm, priceDollars: e.target.value })
                              }
                              className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs tabular-nums focus:border-[#D93829] focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-neutral-500">Seats</label>
                            <input
                              type="number"
                              min="1"
                              value={tierForm.capacity}
                              onChange={(e) => setTierForm({ ...tierForm, capacity: e.target.value })}
                              className="mt-1 w-full rounded-xl border border-neutral-200 px-3 py-2 text-xs tabular-nums focus:border-[#D93829] focus:outline-none"
                            />
                          </div>
                        </div>
                        <button
                          type="submit"
                          className="rounded-full bg-[#D93829] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#BE2F22]"
                        >
                          Create tier
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-light rounded-[2rem] p-6">
            <h2 className="font-display text-lg font-bold text-[#111111]">
              Own-event bookings ({orgBookings.length})
            </h2>
            {orgBookings.length === 0 ? (
              <p className="mt-2 text-sm text-neutral-500">Bookings for your published events will appear here.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-neutral-200 text-neutral-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Reference</th>
                      <th className="py-2 pr-3 font-medium">Attendee</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200/70 tabular-nums">
                    {orgBookings.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3 font-mono font-semibold text-[#111111]">{b.reference}</td>
                        <td className="py-2.5 pr-3 text-neutral-700">{b.attendeeName}</td>
                        <td className="py-2.5 pr-3 text-neutral-500">{b.status}</td>
                        <td className="py-2.5 text-right font-mono text-[#111111]">
                          {formatCurrency(b.totalCents, b.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
