-- Passlingo seed data for Supabase / PostgreSQL
-- Run after supabase/schema.sql in Supabase SQL Editor. Safe to re-run (idempotent).

insert into public.users (id, name, email, password_hash, role, created_at)
values (
  'usr_seed_org',
  'Passlingo Events Team',
  'events-team@passlingo.local',
  'seeded-account-locked',
  'organizer',
  now()
)
on conflict (id) do nothing;

insert into public.events (
  id, organizer_id, title, city, venue, category, languages, description, image_url, start_at, status, created_at
)
values
  (
    'evt_lagos_summit',
    'usr_seed_org',
    'Lagos Engineering & Systems Summit',
    'Lagos',
    'Victoria Island Civic Hall',
    'Engineering',
    'English · Yoruba · French',
    'A two-day conference exploring distributed systems, atomic booking engines, and real-time voice infrastructure across West Africa.',
    '/src/assets/images/event_lagos_tech_summit_1798546171677.jpg',
    now() + interval '24 days',
    'PUBLISHED',
    now()
  ),
  (
    'evt_tokyo_forum',
    'usr_seed_org',
    'Tokyo Design & Mobility Forum',
    'Tokyo',
    'Nohara Pavilion, Shibuya',
    'Design',
    'Japanese · English',
    'Architects, transit planners, and product designers gather in Shibuya with live two-way booth interpretation included for every pass.',
    '/src/assets/images/event_tokyo_design_forum_1798546171910.jpg',
    now() + interval '40 days',
    'PUBLISHED',
    now()
  ),
  (
    'evt_lisbon_exchange',
    'usr_seed_org',
    'Lisbon Travel & Trade Exchange',
    'Lisbon',
    'Alcântara Riverfront Warehouse',
    'Travel',
    'Portuguese · English · Spanish',
    'Cross-border hospitality operators and travel technologists connecting over keynote briefings, multilingual roundtables, and harbor demos.',
    '/src/assets/images/event_lisbon_travel_exchange_1798546174014.jpg',
    now() + interval '5 days',
    'PUBLISHED',
    now()
  ),
  (
    'evt_madrid_night',
    'usr_seed_org',
    'Madrid Courtyard Culinary Night',
    'Madrid',
    'Casa del Patio, Salamanca',
    'Culture',
    'Spanish · English · Italian',
    'An intimate twilight tasting symposium featuring regional chefs and storytellers with live bilingual table interpretation.',
    '/src/assets/images/event_madrid_culinary_night_1798546173558.jpg',
    now() + interval '36 hours',
    'PUBLISHED',
    now()
  )
on conflict (id) do nothing;

insert into public.ticket_tiers (id, event_id, name, currency, price_cents, capacity, available_qty)
values
  ('tier_lagos_std', 'evt_lagos_summit', 'General Delegate', 'USD', 6500, 80, 24),
  ('tier_lagos_vip', 'evt_lagos_summit', 'Speaker Workshop Pass', 'USD', 14000, 25, 6),
  ('tier_tokyo_ga', 'evt_tokyo_forum', 'Standard Entry', 'USD', 9500, 60, 18),
  ('tier_tokyo_studio', 'evt_tokyo_forum', 'Evening Salon', 'USD', 16500, 20, 0),
  ('tier_lisbon_pass', 'evt_lisbon_exchange', 'Full Day Delegate', 'USD', 8000, 50, 14),
  ('tier_lisbon_last', 'evt_lisbon_exchange', 'Last-Minute Balcony', 'USD', 5500, 12, 1),
  ('tier_madrid_table', 'evt_madrid_night', 'Courtyard Seating', 'USD', 12000, 30, 5)
on conflict (id) do nothing;
