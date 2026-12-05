-- =============================================================================
-- Team Spark — initial schema
--
-- Design notes
--   * `ideas.author_id` is nullable: NULL means an anonymous (guest) post made
--     during the "try before you sign up" flow. Guests may only create public
--     ideas; they can never read or mutate anything private.
--   * Embeddings are 384-dim (all-MiniLM-L6-v2). Retrieval is done in the
--     database (pgvector + HNSW), never by shipping vectors to the browser.
--   * Every table is protected by RLS. The anon key is public, so RLS is the
--     only thing standing between a visitor and other people's private ideas.
-- =============================================================================

create extension if not exists vector;
create extension if not exists pg_trgm;
create extension if not exists "uuid-ossp";

-- -----------------------------------------------------------------------------
-- profiles: one row per auth user, plus a denormalised display name so feeds do
-- not need to join auth.users (which is not readable via the public API).
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  avatar_url   text,
  role         text not null default 'member',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- ideas
-- -----------------------------------------------------------------------------
create table if not exists public.ideas (
  id             uuid primary key default gen_random_uuid(),
  author_id      uuid references public.profiles (id) on delete set null,
  -- Snapshot of the author name at write time. Keeps anonymous posts readable
  -- after the account is gone, and avoids a join on the hot feed path.
  author_label   text not null default '匿名',
  title          text not null check (char_length(title) between 1 and 200),
  content        text not null check (char_length(content) between 1 and 5000),
  is_public      boolean not null default true,
  tags           text[] not null default '{}',
  embedding      vector(384),
  likes_count    integer not null default 0 check (likes_count >= 0),
  comments_count integer not null default 0 check (comments_count >= 0),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  -- Guest posts have no profile row, so they must carry their own label.
  constraint ideas_guest_is_public check (author_id is not null or is_public)
);

comment on column public.ideas.author_id is
  'NULL = anonymous guest post created before sign-up.';

create index if not exists ideas_created_at_idx on public.ideas (created_at desc);
create index if not exists ideas_author_idx     on public.ideas (author_id);
create index if not exists ideas_tags_idx       on public.ideas using gin (tags);
create index if not exists ideas_title_trgm_idx on public.ideas using gin (title gin_trgm_ops);
-- HNSW gives sub-linear cosine search. Chosen over IVFFlat because it needs no
-- training pass and keeps recall stable as the table grows from 0 rows.
create index if not exists ideas_embedding_idx
  on public.ideas using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- -----------------------------------------------------------------------------
-- comments
-- -----------------------------------------------------------------------------
create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  idea_id    uuid not null references public.ideas (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  content    text not null check (char_length(content) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists comments_idea_idx on public.comments (idea_id, created_at);

-- -----------------------------------------------------------------------------
-- likes: one row per (idea, user); the primary key is the idempotency guard.
-- -----------------------------------------------------------------------------
create table if not exists public.likes (
  idea_id    uuid not null references public.ideas (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (idea_id, user_id)
);

-- -----------------------------------------------------------------------------
-- updated_at maintenance
-- -----------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists ideas_touch_updated_at on public.ideas;
-- A BEFORE trigger mutating NEW always runs as the invoking statement's owner
-- context here (the row is already writable, or the UPDATE would not reach it),
-- so no security definer is needed: if the caller may not update the row, the
-- trigger never runs at all.
create trigger ideas_touch_updated_at
  before update on public.ideas
  for each row execute function public.touch_updated_at();

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Counter maintenance. Kept as triggers rather than COUNT(*) on read so the
-- feed query stays O(page) instead of O(rows).
--
-- These MUST be `security definer`: the counter update touches an idea row
-- owned by someone else (Bob liking Alice's post), which `ideas_update_own`
-- would otherwise block — silently. The trigger would fire, the UPDATE would
-- affect 0 rows, and the like count would never move. Verified by
-- supabase/tests/rls.test.sql §4.
-- -----------------------------------------------------------------------------
create or replace function public.sync_likes_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.ideas set likes_count = likes_count + 1 where id = new.idea_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.ideas set likes_count = greatest(likes_count - 1, 0) where id = old.idea_id;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists likes_sync_count on public.likes;
create trigger likes_sync_count
  after insert or delete on public.likes
  for each row execute function public.sync_likes_count();

create or replace function public.sync_comments_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.ideas set comments_count = comments_count + 1 where id = new.idea_id;
    return new;
  elsif tg_op = 'DELETE' then
    update public.ideas set comments_count = greatest(comments_count - 1, 0) where id = old.idea_id;
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists comments_sync_count on public.comments;
create trigger comments_sync_count
  after insert or delete on public.comments
  for each row execute function public.sync_comments_count();

-- -----------------------------------------------------------------------------
-- Auto-provision a profile when a user signs up.
-- -----------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'display_name', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      '成员'
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- =============================================================================
-- Row Level Security
-- =============================================================================

alter table public.profiles enable row level security;
alter table public.ideas    enable row level security;
alter table public.comments enable row level security;
alter table public.likes    enable row level security;

-- Supabase grants these by default; a plain Postgres does not. Being explicit
-- keeps the local docker Postgres (used by the RLS test suite) faithful to
-- production. RLS is the *second* gate — without a table grant the policies are
-- never even consulted, and every query fails with "permission denied".
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on public.profiles to authenticated;
grant select on public.profiles to anon;
grant select, insert, update, delete on public.ideas, public.comments, public.likes
  to authenticated;
grant select, insert on public.ideas to anon;

-- profiles: public display data, so everyone may read; only the owner may edit.
drop policy if exists profiles_read_all on public.profiles;
create policy profiles_read_all on public.profiles
  for select using (true);

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Shared visibility predicate: public ideas are visible to everyone, private
-- ones only to their author.
drop policy if exists ideas_read_visible on public.ideas;
create policy ideas_read_visible on public.ideas
  for select using (is_public or author_id = auth.uid());

-- Signed-in users write ideas attributed to themselves.
drop policy if exists ideas_insert_authenticated on public.ideas;
create policy ideas_insert_authenticated on public.ideas
  for insert to authenticated
  with check (author_id = auth.uid());

-- Anonymous trial: anon role may post, but only unattributed public ideas.
drop policy if exists ideas_insert_anon on public.ideas;
create policy ideas_insert_anon on public.ideas
  for insert to anon
  with check (author_id is null and is_public);

drop policy if exists ideas_update_own on public.ideas;
create policy ideas_update_own on public.ideas
  for update using (author_id = auth.uid()) with check (author_id = auth.uid());

drop policy if exists ideas_delete_own on public.ideas;
create policy ideas_delete_own on public.ideas
  for delete using (author_id = auth.uid());

-- comments: readable iff the parent idea is readable; writable by signed-in users.
drop policy if exists comments_read_visible on public.comments;
create policy comments_read_visible on public.comments
  for select using (
    exists (
      select 1 from public.ideas i
      where i.id = idea_id and (i.is_public or i.author_id = auth.uid())
    )
  );

drop policy if exists comments_insert_authenticated on public.comments;
create policy comments_insert_authenticated on public.comments
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.ideas i
      where i.id = idea_id and (i.is_public or i.author_id = auth.uid())
    )
  );

drop policy if exists comments_delete_own on public.comments;
create policy comments_delete_own on public.comments
  for delete using (user_id = auth.uid());

-- likes
drop policy if exists likes_read_visible on public.likes;
create policy likes_read_visible on public.likes
  for select using (
    exists (
      select 1 from public.ideas i
      where i.id = idea_id and (i.is_public or i.author_id = auth.uid())
    )
  );

drop policy if exists likes_insert_own on public.likes;
create policy likes_insert_own on public.likes
  for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.ideas i
      where i.id = idea_id and (i.is_public or i.author_id = auth.uid())
    )
  );

drop policy if exists likes_delete_own on public.likes;
create policy likes_delete_own on public.likes
  for delete using (user_id = auth.uid());

-- =============================================================================
-- Retrieval functions
--
-- `security invoker` is deliberate: RLS still applies, so a caller can never
-- retrieve a private idea through the vector index that they could not read
-- directly.
-- =============================================================================

create or replace function public.match_ideas(
  query_embedding  vector(384),
  match_threshold  float default 0.5,
  match_count      int   default 10,
  exclude_idea_id  uuid  default null
)
returns table (
  id             uuid,
  author_id      uuid,
  author_label   text,
  title          text,
  content        text,
  is_public      boolean,
  tags           text[],
  likes_count    integer,
  comments_count integer,
  created_at     timestamptz,
  updated_at     timestamptz,
  similarity     float
)
language sql
stable
security invoker
set search_path = public
as $$
  select
    i.id, i.author_id, i.author_label, i.title, i.content, i.is_public,
    i.tags, i.likes_count, i.comments_count, i.created_at, i.updated_at,
    1 - (i.embedding <=> query_embedding) as similarity
  from public.ideas i
  where i.embedding is not null
    and (exclude_idea_id is null or i.id <> exclude_idea_id)
    and 1 - (i.embedding <=> query_embedding) >= match_threshold
  order by i.embedding <=> query_embedding
  limit least(match_count, 50);
$$;

-- Drop the previous 3-arg signature explicitly: CREATE OR REPLACE cannot change
-- the parameter list, and a leftover overload makes every 3-arg call ambiguous.
drop function if exists public.search_ideas(text, int, int);

create or replace function public.search_ideas(
  q           text,
  page_size   int  default 20,
  page_offset int  default 0,
  only_author uuid default null,
  any_tags    text[] default null
)
returns table (
  id             uuid,
  author_id      uuid,
  author_label   text,
  title          text,
  content        text,
  is_public      boolean,
  tags           text[],
  likes_count    integer,
  comments_count integer,
  created_at     timestamptz,
  updated_at     timestamptz,
  total_count    bigint
)
language sql
stable
security invoker
set search_path = public
as $$
  with matched as (
    select
      i.*,
      greatest(
        similarity(i.title, q),
        similarity(left(i.content, 500), q)
      ) as rank
    from public.ideas i
    where (
        i.title ilike '%' || q || '%'
        or i.content ilike '%' || q || '%'
        or exists (select 1 from unnest(i.tags) t where t ilike '%' || q || '%')
      )
      -- Filters are pushed into SQL. Filtering after a LIMIT/OFFSET would
      -- return short pages and wrong `hasMore` values.
      and (only_author is null or i.author_id = only_author)
      and (any_tags is null or i.tags && any_tags)
  )
  select
    m.id, m.author_id, m.author_label, m.title, m.content, m.is_public,
    m.tags, m.likes_count, m.comments_count, m.created_at, m.updated_at,
    count(*) over () as total_count
  from matched m
  order by m.rank desc, m.created_at desc
  limit least(page_size, 100) offset greatest(page_offset, 0);
$$;

grant execute on function public.match_ideas(vector, float, int, uuid) to anon, authenticated;
grant execute on function public.search_ideas(text, int, int, uuid, text[]) to anon, authenticated;
