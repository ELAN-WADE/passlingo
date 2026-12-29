// Capstone lookup benchmark: compare O(n) Array.find vs O(1) Map.get
// Double BOOKINGS and re-run to observe linear vs constant lookup scaling.
const BOOKINGS = Number(process.env.BOOKINGS || 100_000);
const LOOKUPS = Number(process.env.LOOKUPS || 500);

interface BenchmarkRecord {
  reference: string;
  index: number;
}

const list: BenchmarkRecord[] = [];
const byRef = new Map<string, BenchmarkRecord>();

for (let i = 0; i < BOOKINGS; i += 1) {
  const reference = `PSL-${i.toString(36).toUpperCase().padStart(6, '0')}`;
  const rec: BenchmarkRecord = { reference, index: i };
  list.push(rec);
  byRef.set(reference, rec);
}

const targets: string[] = [];
for (let i = 0; i < LOOKUPS; i += 1) {
  // Sample across the second half to illustrate O(n) scan clearly
  const pos = Math.floor(BOOKINGS * 0.4 + Math.random() * BOOKINGS * 0.59);
  targets.push(list[pos].reference);
}

const arrayStart = performance.now();
let arrayHits = 0;
for (const ref of targets) {
  if (list.find((item) => item.reference === ref)) arrayHits += 1;
}
const arrayMs = performance.now() - arrayStart;

const mapStart = performance.now();
let mapHits = 0;
for (const ref of targets) {
  if (byRef.get(ref)) mapHits += 1;
}
const mapMs = performance.now() - mapStart;

const speedup = mapMs > 0 ? arrayMs / mapMs : Number.POSITIVE_INFINITY;

console.log('=== Passlingo Capstone — Lookup Benchmark ===');
console.log(`Bookings:   ${BOOKINGS.toLocaleString()}`);
console.log(`Lookups:    ${LOOKUPS.toLocaleString()}`);
console.log(`Array.find: ${arrayMs.toFixed(2)} ms (${arrayHits}/${LOOKUPS} found)  [O(n)]`);
console.log(`Map.get:    ${mapMs.toFixed(3)} ms (${mapHits}/${LOOKUPS} found)  [O(1)]`);
console.log(`Speedup:    ${speedup.toFixed(1)}x faster with Map`);
