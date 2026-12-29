import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { DomainEventDTO } from '../types';
import { apiFetch } from '../utils/api';
import { ParallaxBanner } from './ParallaxBackdrop';

interface StateEdge {
  from: string;
  to: string;
  trigger: string;
  releasesSeat: boolean;
}

interface RefundTier {
  minHours: number;
  percent: number;
  label: string;
}

interface RaceReport {
  totalBuyers: number;
  succeeded: number;
  rejectedSoldOut: number;
  oversold: number;
  finalAvailable: number;
  winnerBuyer: string | null;
  durationMs: number;
  strategy: string;
}

interface BenchReport {
  totalRecords: number;
  lookups: number;
  arrayMs: number;
  mapMs: number;
  speedup: number;
}

const LAB_STUDIO_IMG = '/src/assets/images/lab_architecture_studio_1798549206564.jpg';

export function LabView() {
  const [edges, setEdges] = useState<StateEdge[]>([]);
  const [refundTiers, setRefundTiers] = useState<RefundTier[]>([]);
  const [events, setEvents] = useState<DomainEventDTO[]>([]);

  const [buyers, setBuyers] = useState(50);
  const [raceReport, setRaceReport] = useState<RaceReport | null>(null);
  const [raceLoading, setRaceLoading] = useState(false);

  const [benchTotal, setBenchTotal] = useState(25000);
  const [benchReport, setBenchReport] = useState<BenchReport | null>(null);
  const [benchLoading, setBenchLoading] = useState(false);

  const loadOverview = async () => {
    try {
      const res = await apiFetch<{
        stateMachineEdges?: StateEdge[];
        refundPolicyTiers?: RefundTier[];
        domainEvents?: DomainEventDTO[];
      }>('/api/lab/overview');
      setEdges(Array.isArray(res.stateMachineEdges) ? res.stateMachineEdges : []);
      setRefundTiers(Array.isArray(res.refundPolicyTiers) ? res.refundPolicyTiers : []);
      setEvents(Array.isArray(res.domainEvents) ? res.domainEvents : []);
    } catch {
      // silent fallback
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  const handleRunRace = async () => {
    setRaceLoading(true);
    try {
      const res = await apiFetch<{ report: RaceReport }>('/api/lab/race-test', {
        method: 'POST',
        body: JSON.stringify({ buyers }),
      });
      setRaceReport(res.report);
      await loadOverview();
    } finally {
      setRaceLoading(false);
    }
  };

  const handleRunBenchmark = async () => {
    setBenchLoading(true);
    try {
      const res = await apiFetch<{ report: BenchReport }>('/api/lab/benchmark', {
        method: 'POST',
        body: JSON.stringify({ total: benchTotal }),
      });
      setBenchReport(res.report);
    } finally {
      setBenchLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
      <ParallaxBanner
        src={LAB_STUDIO_IMG}
        alt="Modern obsidian acoustic and systems engineering studio with fluted glass"
        scrimClassName="bg-gradient-to-r from-black/88 via-black/62 to-black/30"
        parallaxOffset={24}
        hideBgOnMobile
        className="min-h-[190px] max-md:min-h-0"
      >
        <div className="flex h-full flex-col justify-end p-6 max-md:px-1 max-md:py-3 sm:p-8 text-white max-w-2xl">
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Engineering lab
          </h1>
          <p className="mt-2 text-sm sm:text-base text-white/78 leading-relaxed">
            Verify the three core ticketing invariants live: atomic SQLite overselling prevention,
            O(1) reference lookups, time-based refund boundaries, and event-driven audit logging.
          </p>
        </div>
      </ParallaxBanner>

      {/* Interactive Experiments */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="glass-light rounded-[2rem] p-6 flex flex-col">
          <h2 className="font-display text-xl font-bold text-[#111111]">Overselling race test</h2>
          <p className="mt-1.5 text-sm text-neutral-500">
            Simulate concurrent buyers competing for the last seat inside an atomic SQLite{' '}
            <code className="font-mono text-xs text-[#111111]">BEGIN IMMEDIATE</code> transaction.
          </p>

          <div className="mt-5 flex items-end gap-3">
            <div className="w-28">
              <label htmlFor="race-buyers" className="block text-xs font-semibold text-neutral-600">
                Buyers
              </label>
              <input
                id="race-buyers"
                type="number"
                min={5}
                max={200}
                value={buyers}
                onChange={(e) => setBuyers(Number(e.target.value) || 50)}
                className="mt-1.5 w-full rounded-full border border-neutral-200 bg-white/85 px-4 py-2 text-sm font-semibold tabular-nums focus:border-[#D93829] focus:bg-white focus:outline-none"
              />
            </div>
            <button
              type="button"
              disabled={raceLoading}
              onClick={() => void handleRunRace()}
              className="rounded-full bg-[#D93829] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(217,56,41,0.3)] hover:bg-[#BE2F22] disabled:opacity-60 transition-colors"
            >
              {raceLoading ? 'Running...' : 'Run race test'}
            </button>
          </div>

          {raceReport && (
            <div className="mt-5 rounded-2xl bg-[#F4F3F2]/90 p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-4">
                <div>
                  <p className="text-[11px] text-neutral-500">Succeeded</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-emerald-700">
                    {raceReport.succeeded}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-500">Rejected</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-[#111111]">
                    {raceReport.rejectedSoldOut}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-500">Oversold</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-[#111111]">
                    {raceReport.oversold}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-neutral-500">Time</p>
                  <p className="mt-0.5 font-mono text-xl font-bold text-[#111111]">
                    {raceReport.durationMs}ms
                  </p>
                </div>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-neutral-200 flex">
                <div
                  className="h-full bg-emerald-600"
                  style={{ width: `${Math.max(4, (raceReport.succeeded / raceReport.totalBuyers) * 100)}%` }}
                />
                <div className="h-full flex-1 bg-[#111111]" />
              </div>

              <p className="text-xs text-neutral-600">
                Winner: <span className="font-semibold text-[#111111]">{raceReport.winnerBuyer}</span>{' '}
                · Final available seats: {raceReport.finalAvailable}
              </p>
            </div>
          )}
        </section>

        <section className="relative overflow-hidden rounded-[2rem] bg-[#111111] p-6 text-white shadow-[0_20px_50px_rgba(17,17,17,0.2)] flex flex-col">
          <img
            src={LAB_STUDIO_IMG}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-22"
          />
          <div className="relative z-10 flex flex-col h-full">
            <h2 className="font-display text-xl font-bold">Lookup benchmark</h2>
            <p className="mt-1.5 text-sm text-white/75">
              500 reference lookups comparing linear{' '}
              <code className="font-mono text-xs text-white">Array.find</code> O(n) against hash{' '}
              <code className="font-mono text-xs text-white">Map.get</code> O(1).
            </p>

            <div className="mt-5 flex items-end gap-3">
              <div className="w-36">
                <label htmlFor="bench-total" className="block text-xs font-semibold text-white/75">
                  Records
                </label>
                <div className="relative mt-1.5">
                  <select
                    id="bench-total"
                    value={benchTotal}
                    onChange={(e) => setBenchTotal(Number(e.target.value))}
                    className="w-full appearance-none rounded-full border border-white/25 bg-white/12 pl-4 pr-9 py-2 text-sm font-semibold text-white backdrop-blur-xl tabular-nums focus:border-[#D93829] focus:outline-none"
                  >
                    <option className="text-[#111111]" value={10000}>10,000</option>
                    <option className="text-[#111111]" value={25000}>25,000</option>
                    <option className="text-[#111111]" value={50000}>50,000</option>
                  </select>
                  <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/70" />
                </div>
              </div>
              <button
                type="button"
                disabled={benchLoading}
                onClick={() => void handleRunBenchmark()}
                className="rounded-full bg-[#D93829] px-5 py-2.5 text-sm font-semibold text-white shadow-[0_8px_20px_rgba(217,56,41,0.38)] hover:bg-[#BE2F22] disabled:opacity-60 transition-colors"
              >
                {benchLoading ? 'Measuring...' : 'Run benchmark'}
              </button>
            </div>

            {benchReport && (
              <div className="mt-5 rounded-2xl border border-white/15 bg-white/10 p-4 space-y-3 backdrop-blur-xl tabular-nums">
                <div className="space-y-2 text-xs">
                  <div>
                    <div className="flex justify-between text-white/80">
                      <span>Array.find O(n)</span>
                      <span className="font-mono font-semibold text-white">{benchReport.arrayMs}ms</span>
                    </div>
                    <div className="mt-1 h-2 w-full rounded-full bg-white/15 overflow-hidden">
                      <div className="h-full w-full rounded-full bg-white/70" />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-white/80">
                      <span>Map.get O(1)</span>
                      <span className="font-mono font-semibold text-[#FCA5A5]">{benchReport.mapMs}ms</span>
                    </div>
                    <div className="mt-1 h-2 w-full rounded-full bg-white/15 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#D93829]"
                        style={{
                          width: `${Math.max(2, Math.min(100, (benchReport.mapMs / Math.max(0.01, benchReport.arrayMs)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
                <p className="text-sm font-bold text-white">
                  {benchReport.speedup}× faster lookup with Map.get
                </p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* State Machine & Refund Policy */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="glass-light rounded-[2rem] p-6">
          <h2 className="font-display text-lg font-bold text-[#111111]">Booking state machine</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-neutral-200 text-neutral-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">From</th>
                  <th className="py-2 pr-3 font-medium">To</th>
                  <th className="py-2 pr-3 font-medium">Trigger</th>
                  <th className="py-2 font-medium text-right">Releases seat</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-200/70">
                {edges.map((edge, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 pr-3 font-mono text-neutral-500">{edge.from}</td>
                    <td className="py-2.5 pr-3 font-mono font-semibold text-[#111111]">{edge.to}</td>
                    <td className="py-2.5 pr-3 text-neutral-600">{edge.trigger}</td>
                    <td className="py-2.5 text-right font-semibold text-[#111111]">
                      {edge.releasesSeat ? 'Yes (once)' : 'No'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="glass-light rounded-[2rem] p-6">
          <h2 className="font-display text-lg font-bold text-[#111111]">Refund policy tiers</h2>
          <ul className="mt-3 divide-y divide-neutral-200/70 text-sm">
            {refundTiers.map((tier) => (
              <li key={tier.minHours} className="flex items-center justify-between py-3.5 gap-4">
                <span className="text-neutral-700">{tier.label}</span>
                <span className="font-mono text-base font-bold text-[#D93829] tabular-nums">
                  {tier.percent}%
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-neutral-500">
            All monetary values are stored strictly as whole integer cents in SQLite — never floats.
          </p>
        </section>
      </div>

      {/* Event-Driven Timeline Log */}
      <section className="glass-light mt-8 rounded-[2rem] p-6">
        <div className="flex items-center justify-between gap-4 border-b border-neutral-200/70 pb-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#111111]">Domain event stream</h2>
            <p className="text-xs text-neutral-500">
              Event-driven audit log persisted in SQLite. Releasing a seat emits SeatReleased and triggers FIFO waitlist offers.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="rounded-full border border-neutral-200 bg-white px-4 py-2 text-xs font-semibold text-[#111111] hover:bg-neutral-50"
          >
            Refresh log
          </button>
        </div>

        <ul className="mt-3 divide-y divide-neutral-200/70 text-xs">
          {events.map((ev) => (
            <li key={ev.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <span className="font-mono font-semibold text-[#D93829]">{ev.type}</span>
                <span className="mx-2 text-neutral-300">·</span>
                <span className="text-[#111111]">{ev.summary}</span>
              </div>
              <span className="font-mono text-neutral-400 tabular-nums shrink-0">
                {new Date(ev.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
