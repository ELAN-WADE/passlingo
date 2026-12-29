export type EventSortKey = 'date_asc' | 'price_asc' | 'price_desc' | 'seats_desc' | 'title_asc';

export interface SortableEvent {
  id: string;
  title: string;
  city: string;
  category: string;
  startAt: string;
  minPriceCents: number;
  totalAvailable: number;
  description?: string;
}

export function mergeSort<T>(items: readonly T[], compare: (a: T, b: T) => number): T[] {
  if (items.length <= 1) return items.slice();
  const mid = Math.floor(items.length / 2);
  const left = mergeSort(items.slice(0, mid), compare);
  const right = mergeSort(items.slice(mid), compare);
  return merge(left, right, compare);
}

function merge<T>(left: T[], right: T[], compare: (a: T, b: T) => number): T[] {
  const result: T[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    // Using <= preserves stability: equal elements keep original relative order.
    if (compare(left[i], right[j]) <= 0) {
      result.push(left[i]);
      i += 1;
    } else {
      result.push(right[j]);
      j += 1;
    }
  }
  while (i < left.length) {
    result.push(left[i]);
    i += 1;
  }
  while (j < right.length) {
    result.push(right[j]);
    j += 1;
  }
  return result;
}

export function getEventComparator(sortKey: EventSortKey): (a: SortableEvent, b: SortableEvent) => number {
  switch (sortKey) {
    case 'price_asc':
      return (a, b) => a.minPriceCents - b.minPriceCents;
    case 'price_desc':
      return (a, b) => b.minPriceCents - a.minPriceCents;
    case 'seats_desc':
      return (a, b) => b.totalAvailable - a.totalAvailable;
    case 'title_asc':
      return (a, b) => a.title.localeCompare(b.title);
    case 'date_asc':
    default:
      return (a, b) => Date.parse(a.startAt) - Date.parse(b.startAt);
  }
}

export function filterAndSortEvents<T extends SortableEvent>(
  events: readonly T[],
  options: { query?: string; category?: string; sortKey?: EventSortKey },
): T[] {
  const normalizedQuery = (options.query ?? '').trim().toLowerCase();
  const normalizedCategory = (options.category ?? 'All').trim().toLowerCase();

  const filtered = events.filter((event) => {
    const matchesCategory =
      normalizedCategory === 'all' || event.category.toLowerCase() === normalizedCategory;
    if (!matchesCategory) return false;
    if (!normalizedQuery) return true;
    const haystack = `${event.title} ${event.city} ${event.category} ${event.description ?? ''}`.toLowerCase();
    return haystack.includes(normalizedQuery);
  });

  return mergeSort(filtered, getEventComparator(options.sortKey ?? 'date_asc'));
}
