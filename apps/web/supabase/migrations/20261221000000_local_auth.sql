-- Local auth layer: users, revocable sessions, passkeys, groups, tag permissions, auth log.
--
-- Additive and idempotent: nothing existing is altered or dropped, and every statement
-- can be re-run safely. All tables are reachable ONLY through the service-role key
-- (the Next.js server). RLS is enabled with no policies and the anon/authenticated
-- roles are revoked, so the public anon key can never read password hashes or sessions.

create table if not exists public.auth_users (
  id             uuid primary key default gen_random_uuid(),
  username       text not null,
  username_key   text not null unique,              -- lower(username), used for lookups
  password_hash  text,                              -- scrypt$..., null = passkey-only account
  role           text not null default 'user' check (role in ('admin', 'user')),
  disabled       boolean not null default false,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  last_login_at  timestamptz,
  last_login_ip  text
);

create table if not exists public.auth_sessions (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.auth_users(id) on delete cascade,
  token_hash    text not null unique,               -- sha256(session token); raw token only lives in the cookie
  csrf_token    text not null,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null,
  ip            text,
  user_agent    text
);
create index if not exists auth_sessions_user_idx    on public.auth_sessions (user_id);
create index if not exists auth_sessions_expires_idx on public.auth_sessions (expires_at);

create table if not exists public.auth_passkeys (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references public.auth_users(id) on delete cascade,
  credential_id  text not null unique,              -- base64url
  public_key     text not null,                     -- base64url COSE key
  counter        bigint not null default 0,
  transports     text[],
  label          text not null default 'Passkey',
  device_type    text,
  backed_up      boolean not null default false,
  created_at     timestamptz not null default now(),
  last_used_at   timestamptz
);
create index if not exists auth_passkeys_user_idx on public.auth_passkeys (user_id);

-- Single-use WebAuthn challenges (serverless-safe: no in-memory state).
create table if not exists public.auth_challenges (
  id          uuid primary key default gen_random_uuid(),
  purpose     text not null check (purpose in ('register', 'login')),
  challenge   text not null,
  user_id     uuid references public.auth_users(id) on delete cascade,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index if not exists auth_challenges_expires_idx on public.auth_challenges (expires_at);

create table if not exists public.auth_groups (
  id           uuid primary key default gen_random_uuid(),
  name         text not null,
  name_key     text not null unique,
  description  text not null default '',
  created_at   timestamptz not null default now()
);

create table if not exists public.auth_group_members (
  group_id  uuid not null references public.auth_groups(id) on delete cascade,
  user_id   uuid not null references public.auth_users(id) on delete cascade,
  primary key (group_id, user_id)
);
create index if not exists auth_group_members_user_idx on public.auth_group_members (user_id);

create table if not exists public.auth_group_tags (
  group_id  uuid not null references public.auth_groups(id) on delete cascade,
  tag       text not null,                          -- normalised: trimmed, lower-case
  primary key (group_id, tag)
);

-- Admin-assigned tags for library items (wallpaper id -> tag). The upstream wallpapers.json
-- has no tag field, so this is where editable tags live.
create table if not exists public.auth_item_tags (
  item_id  text not null,
  tag      text not null,
  primary key (item_id, tag)
);
create index if not exists auth_item_tags_tag_idx on public.auth_item_tags (tag);

create table if not exists public.auth_log (
  id                 bigint generated always as identity primary key,
  at                 timestamptz not null default now(),   -- UTC instant
  event              text not null,
  username           text,
  attempted_username text,
  user_id            uuid,                                 -- deliberately no FK: log outlives deleted users
  ip                 text,
  user_agent         text,
  detail             text
);
create index if not exists auth_log_at_idx        on public.auth_log (at desc);
create index if not exists auth_log_event_at_idx  on public.auth_log (event, at desc);
create index if not exists auth_log_ip_at_idx     on public.auth_log (ip, at desc);
create index if not exists auth_log_attempt_idx   on public.auth_log (attempted_username, at desc);

-- Short-lived locks (first-run admin bootstrap).
create table if not exists public.auth_meta (
  key         text primary key,
  created_at  timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array[
    'auth_users','auth_sessions','auth_passkeys','auth_challenges','auth_groups',
    'auth_group_members','auth_group_tags','auth_item_tags','auth_log','auth_meta'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
  end loop;
end $$;
