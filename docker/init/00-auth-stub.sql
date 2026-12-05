-- Minimal stand-in for the pieces of Supabase that the migrations depend on.
--
-- This file exists so `docker compose up` gives you a Postgres that can run the
-- real production migrations *and* the real RLS policies, with no Supabase
-- account. `auth.uid()` reads the `request.jwt.claim.sub` setting, which is
-- exactly how Supabase's own auth.uid() is implemented.
--
-- It is test scaffolding only. Never ship this to production.

create schema if not exists auth;

create table if not exists auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now()
);

create or replace function auth.uid()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

-- Roles that Supabase provisions for you.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    create role service_role nologin noinherit bypassrls;
  end if;
end;
$$;

grant usage on schema public, auth to anon, authenticated, service_role;
grant usage on schema public to postgres;
