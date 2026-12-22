-- Download counters used when the app is not wired to the upstream wallpaper_stats table.
-- Additive and idempotent; same access model as the other auth_* tables (service role only).
create table if not exists public.auth_download_stats (
  item_id     text primary key,
  downloads   integer not null default 0,
  updated_at  timestamptz not null default now()
);
alter table public.auth_download_stats enable row level security;
revoke all on table public.auth_download_stats from anon, authenticated;
