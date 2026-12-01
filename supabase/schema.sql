-- Popular Vote Music Festival - Supabase PostgreSQL Schema
-- Run this in Supabase SQL Editor before running seed.sql

create extension if not exists pgcrypto;

-- 1. Event settings table (supports multi-event create & archive)
create table if not exists public.event_settings (
  id integer primary key default 1,
  event_title text not null default 'โหวตวงดนตรีขวัญใจมหาชน',
  status text not null default 'waiting' check (status in ('waiting', 'open', 'closed')),
  opens_at timestamptz,
  closes_at timestamptz,
  is_archived boolean not null default false,
  archived_at timestamptz,
  updated_at timestamptz not null default now()
);

-- Upgrade existing event_settings table for multi-event support
alter table public.event_settings drop constraint if exists event_settings_id_check;
alter table public.event_settings add column if not exists is_archived boolean not null default false;
alter table public.event_settings add column if not exists archived_at timestamptz;

-- 2. Bands table
create table if not exists public.bands (
  id text primary key,
  event_id integer references public.event_settings(id) on delete cascade default 1,
  name text not null,
  tagline text,
  image_url text,
  sort_order integer not null default 0,
  is_active boolean not null default true,
  total_roses bigint not null default 0,
  created_at timestamptz not null default now()
);

alter table public.bands add column if not exists event_id integer references public.event_settings(id) on delete cascade default 1;
update public.bands set event_id = 1 where event_id is null;

-- 3. Votes table
create table if not exists public.votes (
  id uuid primary key default gen_random_uuid(),
  event_id integer references public.event_settings(id) on delete cascade default 1,
  band_id text not null references public.bands(id) on update cascade on delete cascade,
  roses integer not null check (roses > 0),
  amount_thb numeric not null check (amount_thb > 0),
  trans_ref text not null unique,
  raw_payload text,
  status text not null default 'verified' check (status in ('verified', 'flagged', 'rejected')),
  ocr_match_pct integer,
  ocr_detected_amount numeric,
  review_reason text,
  created_at timestamptz not null default now()
);

-- Ensure columns exist if upgrading an existing votes table
alter table public.votes add column if not exists event_id integer references public.event_settings(id) on delete cascade default 1;
update public.votes set event_id = 1 where event_id is null;
alter table public.votes add column if not exists ocr_match_pct integer;
alter table public.votes add column if not exists ocr_detected_amount numeric;
alter table public.votes add column if not exists review_reason text;

-- Helpful indexes for fast scoreboard & moderation queries
create index if not exists idx_event_settings_archived
  on public.event_settings (is_archived, id desc);

create index if not exists idx_bands_event_active_order
  on public.bands (event_id, is_active, total_roses desc, sort_order asc);

create index if not exists idx_bands_active_order
  on public.bands (is_active, total_roses desc, sort_order asc);

create index if not exists idx_votes_event_status_created
  on public.votes (event_id, status, created_at desc);

create index if not exists idx_votes_band_status
  on public.votes (band_id, status);

create index if not exists idx_votes_status_created
  on public.votes (status, created_at desc);

create index if not exists idx_votes_created_desc
  on public.votes (created_at desc);

-- Recalculate total_roses for a given band using ONLY verified votes
create or replace function public.recalculate_band_roses(p_band_id text)
returns void
language plpgsql
security definer
as $$
begin
  update public.bands
  set total_roses = coalesce(
    (
      select sum(v.roses)::bigint
      from public.votes v
      where v.band_id = p_band_id
        and v.status = 'verified'
    ),
    0
  )
  where id = p_band_id;
end;
$$;

-- Trigger function to keep bands.total_roses strictly consistent on every vote change
create or replace function public.trg_sync_band_total_roses()
returns trigger
language plpgsql
security definer
as $$
begin
  if (tg_op = 'DELETE') then
    perform public.recalculate_band_roses(old.band_id);
    return old;
  elsif (tg_op = 'UPDATE') then
    if (old.band_id is distinct from new.band_id) then
      perform public.recalculate_band_roses(old.band_id);
    end if;
    perform public.recalculate_band_roses(new.band_id);
    return new;
  else
    perform public.recalculate_band_roses(new.band_id);
    return new;
  end if;
end;
$$;

drop trigger if exists sync_band_total_roses on public.votes;
create trigger sync_band_total_roses
after insert or update or delete on public.votes
for each row
execute function public.trg_sync_band_total_roses();

-- Row Level Security & Grants
alter table public.bands enable row level security;
alter table public.votes enable row level security;
alter table public.event_settings enable row level security;

grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on all tables in schema public to postgres, anon, authenticated, service_role;
grant all on all sequences in schema public to postgres, anon, authenticated, service_role;
grant all on all routines in schema public to postgres, anon, authenticated, service_role;

drop policy if exists "allow_all_bands" on public.bands;
create policy "allow_all_bands" on public.bands for all to public using (true) with check (true);

drop policy if exists "allow_all_votes" on public.votes;
create policy "allow_all_votes" on public.votes for all to public using (true) with check (true);

drop policy if exists "allow_all_event_settings" on public.event_settings;
create policy "allow_all_event_settings" on public.event_settings for all to public using (true) with check (true);

-- Add OCR raw text column for debugging amount parsing issues (2000 char limit)
alter table public.votes add column if not exists ocr_raw_text varchar(2000);
