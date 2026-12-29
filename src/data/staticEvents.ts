import lagosImg from '../assets/images/event_lagos_tech_summit_1798546171677.jpg';
import lisbonImg from '../assets/images/event_lisbon_travel_exchange_1798546174014.jpg';
import madridImg from '../assets/images/event_madrid_culinary_night_1798546173558.jpg';
import tokyoImg from '../assets/images/event_tokyo_design_forum_1798546171910.jpg';
import { filterAndSortEvents, type EventSortKey } from '../domain/sort.ts';
import type { EventDTO } from '../types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const BASE_TIME = Date.now();

export const STATIC_EVENTS: EventDTO[] = [
  {
    id: 'evt_madrid_night',
    organizerId: 'usr_seed_org',
    title: 'Madrid Courtyard Culinary Night',
    city: 'Madrid',
    venue: 'Casa del Patio, Salamanca',
    category: 'Culture',
    languages: 'Spanish · English · Italian',
    description:
      'An intimate twilight tasting symposium featuring regional chefs and storytellers with live bilingual table interpretation.',
    imageUrl: madridImg,
    startAt: new Date(BASE_TIME + 36 * 60 * 60 * 1000).toISOString(),
    status: 'PUBLISHED',
    minPriceCents: 12000,
    totalCapacity: 30,
    totalAvailable: 5,
    tiers: [
      {
        id: 'tier_madrid_table',
        name: 'Courtyard Seating',
        currency: 'USD',
        priceCents: 12000,
        capacity: 30,
        availableQty: 5,
        waitlistCount: 0,
      },
    ],
  },
  {
    id: 'evt_lisbon_exchange',
    organizerId: 'usr_seed_org',
    title: 'Lisbon Travel & Trade Exchange',
    city: 'Lisbon',
    venue: 'Alcântara Riverfront Warehouse',
    category: 'Travel',
    languages: 'Portuguese · English · Spanish',
    description:
      'Cross-border hospitality operators and travel technologists connecting over keynote briefings, multilingual roundtables, and harbor demos.',
    imageUrl: lisbonImg,
    startAt: new Date(BASE_TIME + 5 * DAY_MS).toISOString(),
    status: 'PUBLISHED',
    minPriceCents: 5500,
    totalCapacity: 62,
    totalAvailable: 15,
    tiers: [
      {
        id: 'tier_lisbon_last',
        name: 'Last-Minute Balcony',
        currency: 'USD',
        priceCents: 5500,
        capacity: 12,
        availableQty: 1,
        waitlistCount: 0,
      },
      {
        id: 'tier_lisbon_pass',
        name: 'Full Day Delegate',
        currency: 'USD',
        priceCents: 8000,
        capacity: 50,
        availableQty: 14,
        waitlistCount: 0,
      },
    ],
  },
  {
    id: 'evt_lagos_summit',
    organizerId: 'usr_seed_org',
    title: 'Lagos Engineering & Systems Summit',
    city: 'Lagos',
    venue: 'Victoria Island Civic Hall',
    category: 'Engineering',
    languages: 'English · Yoruba · French',
    description:
      'A two-day conference exploring distributed systems, atomic booking engines, and real-time voice infrastructure across West Africa.',
    imageUrl: lagosImg,
    startAt: new Date(BASE_TIME + 24 * DAY_MS).toISOString(),
    status: 'PUBLISHED',
    minPriceCents: 6500,
    totalCapacity: 105,
    totalAvailable: 30,
    tiers: [
      {
        id: 'tier_lagos_std',
        name: 'General Delegate',
        currency: 'USD',
        priceCents: 6500,
        capacity: 80,
        availableQty: 24,
        waitlistCount: 0,
      },
      {
        id: 'tier_lagos_vip',
        name: 'Speaker Workshop Pass',
        currency: 'USD',
        priceCents: 14000,
        capacity: 25,
        availableQty: 6,
        waitlistCount: 0,
      },
    ],
  },
  {
    id: 'evt_tokyo_forum',
    organizerId: 'usr_seed_org',
    title: 'Tokyo Design & Mobility Forum',
    city: 'Tokyo',
    venue: 'Nohara Pavilion, Shibuya',
    category: 'Design',
    languages: 'Japanese · English',
    description:
      'Architects, transit planners, and product designers gather in Shibuya with live two-way booth interpretation included for every pass.',
    imageUrl: tokyoImg,
    startAt: new Date(BASE_TIME + 40 * DAY_MS).toISOString(),
    status: 'PUBLISHED',
    minPriceCents: 9500,
    totalCapacity: 80,
    totalAvailable: 18,
    tiers: [
      {
        id: 'tier_tokyo_ga',
        name: 'Standard Entry',
        currency: 'USD',
        priceCents: 9500,
        capacity: 60,
        availableQty: 18,
        waitlistCount: 0,
      },
      {
        id: 'tier_tokyo_studio',
        name: 'Evening Salon',
        currency: 'USD',
        priceCents: 16500,
        capacity: 20,
        availableQty: 0,
        waitlistCount: 0,
      },
    ],
  },
];

export function getStaticEvents(options: {
  query?: string;
  category?: string;
  sortKey?: string;
}): EventDTO[] {
  return filterAndSortEvents(STATIC_EVENTS, {
    query: options.query,
    category: options.category,
    sortKey: (options.sortKey || 'date_asc') as EventSortKey,
  });
}
