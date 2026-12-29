-- Passlingo Event Ticketing & Live Interpreter
-- Supabase / PostgreSQL Schema (1:1 migration target from server/db.ts SQLite schema)
-- Run this in Supabase SQL Editor (Dashboard -> SQL Editor -> New query).

create table if not exists public.users (
  id text primary key,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('organizer', 'attendee', 'staff')),
  created_at timestamptz not null default now()
);

create table if not exists public.events (
  id text primary key,
  organizer_id text not null references public.users(id) on delete cascade,
  title text not null,
  city text not null,
  venue text not null,
  category text not null,
  languages text not null,
  description text not null,
  image_url text not null,
  start_at timestamptz not null,
  status text not null check (status in ('DRAFT', 'PUBLISHED')),
  created_at timestamptz not null default now()
);

create table if not exists public.ticket_tiers (
  id text primary key,
  event_id text not null references public.events(id) on delete cascade,
  name text not null,
  currency text not null default 'USD',
  price_cents integer not null check (price_cents >= 0),
  capacity integer not null check (capacity >= 1),
  available_qty integer not null check (available_qty >= 0)
);

create table if not exists public.bookings (
  id text primary key,
  reference text not null unique,
  event_id text not null references public.events(id) on delete cascade,
  tier_id text not null references public.ticket_tiers(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  attendee_name text not null,
  quantity integer not null check (quantity >= 1),
  currency text not null,
  total_cents integer not null check (total_cents >= 0),
  refund_cents integer not null default 0 check (refund_cents >= 0),
  status text not null check (
    status in ('PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'CHECKED_IN')
  ),
  qr_token text,
  created_at timestamptz not null default now(),
  hold_expires_at timestamptz not null,
  paid_at timestamptz,
  checked_in_at timestamptz,
  checked_in_by text
);

create table if not exists public.waitlist_entries (
  id text primary key,
  event_id text not null references public.events(id) on delete cascade,
  tier_id text not null references public.ticket_tiers(id) on delete cascade,
  user_id text not null references public.users(id) on delete cascade,
  attendee_name text not null,
  quantity integer not null check (quantity >= 1),
  status text not null check (
    status in ('WAITING', 'OFFERED', 'CONVERTED', 'EXPIRED', 'CANCELLED')
  ),
  joined_at_ms bigint not null,
  offer_expires_at_ms bigint
);

create table if not exists public.staff_assignments (
  event_id text not null references public.events(id) on delete cascade,
  staff_user_id text not null references public.users(id) on delete cascade,
  primary key (event_id, staff_user_id)
);

create table if not exists public.domain_events (
  id text primary key,
  type text not null,
  aggregate_id text not null,
  actor text not null,
  summary text not null,
  payload_json jsonb not null default '{}'::jsonb,
  timestamp timestamptz not null default now()
);

create table if not exists public.saved_phrases (
  id text primary key,
  source_lang text not null,
  target_lang text not null,
  source_text text not null,
  translated_text text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_bookings_user on public.bookings(user_id);
create index if not exists idx_bookings_event on public.bookings(event_id);
create index if not exists idx_bookings_ref on public.bookings(reference);
create index if not exists idx_waitlist_tier_fifo
  on public.waitlist_entries(tier_id, status, joined_at_ms, id);
create index if not exists idx_events_status_start
  on public.events(status, start_at);

-- Atomic conditional seat decrement helper (prevents overselling under concurrent bookings).
create or replace function public.reserve_seats(p_tier_id text, p_qty integer)
returns integer
language plpgsql
as $$
declare
  v_remaining integer;
begin
  if p_qty < 1 then
    raise exception 'INVALID_QUANTITY';
  end if;

  update public.ticket_tiers
     set available_qty = available_qty - p_qty
   where id = p_tier_id
     and available_qty >= p_qty
  returning available_qty into v_remaining;

  if not found then
    return -1;
  end if;

  return v_remaining;
end;
$$;

-- Row-Level Security: lock down all private tables by default while allowing
-- public read access strictly to published events and their ticket tiers.
alter table public.users enable row level security;
alter table public.events enable row level security;
alter table public.ticket_tiers enable row level security;
alter table public.bookings enable row level security;
alter table public.waitlist_entries enable row level security;
alter table public.staff_assignments enable row level security;
alter table public.domain_events enable row level security;
alter table public.saved_phrases enable row level security;

drop policy if exists "Public can read published events" on public.events;
create policy "Public can read published events"
  on public.events
  for select
  using (status = 'PUBLISHED');

drop policy if exists "Public can read tiers for published events" on public.ticket_tiers;
create policy "Public can read tiers for published events"
  on public.ticket_tiers
  for select
  using (
    exists (
      select 1
      from public.events e
      where e.id = ticket_tiers.event_id
        and e.status = 'PUBLISHED'
    )
  );
