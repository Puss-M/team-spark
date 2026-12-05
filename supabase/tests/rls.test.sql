-- RLS + integrity test suite. Run against a real Postgres (see docker-compose).
--
-- Every assertion here is a negative one: it proves a hostile or merely
-- careless client *cannot* do something. A green run is the evidence behind
-- the "private ideas stay private" claim in the README.
--
--   docker exec -i team-spark-db psql -U postgres -d team_spark -v ON_ERROR_STOP=1 \
--     < supabase/tests/rls.test.sql

\set ON_ERROR_STOP on
set client_min_messages = warning;

-- ---------------------------------------------------------------------------
-- Fixtures. Two real users; we then impersonate them by setting the JWT claim.
-- ---------------------------------------------------------------------------
begin;

delete from public.likes;
delete from public.comments;
delete from public.ideas;
delete from public.profiles;
delete from auth.users;

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'alice@example.com', '{"display_name":"爱丽丝"}'),
  ('22222222-2222-2222-2222-222222222222', 'bob@example.com',   '{"display_name":"鲍勃"}');

-- The trigger should have created profiles.
do $$
begin
  if (select count(*) from public.profiles) <> 2 then
    raise exception 'FAIL: handle_new_user trigger did not create 2 profiles (found %)',
      (select count(*) from public.profiles);
  end if;
  if (select display_name from public.profiles
      where id = '11111111-1111-1111-1111-111111111111') <> '爱丽丝' then
    raise exception 'FAIL: profile display_name not taken from raw_user_meta_data';
  end if;
end;
$$;

-- Alice writes one public and one private idea, as a real client would.
set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';

insert into public.ideas (author_id, author_label, title, content, is_public, embedding)
values
  ('11111111-1111-1111-1111-111111111111', '爱丽丝', 'Alice 公开', '公开内容',
   true, (select array_fill(0.1, array[384])::vector)),
  ('11111111-1111-1111-1111-111111111111', '爱丽丝', 'Alice 私密', '私密内容',
   false, (select array_fill(0.1, array[384])::vector));

-- ---------------------------------------------------------------------------
-- 1. Cross-user read isolation
-- ---------------------------------------------------------------------------
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

do $$
begin
  if exists (select 1 from public.ideas where title = 'Alice 私密') then
    raise exception 'FAIL: Bob can read Alice''s private idea';
  end if;
  if not exists (select 1 from public.ideas where title = 'Alice 公开') then
    raise exception 'FAIL: Bob cannot read Alice''s public idea';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Anonymous visitor sees public ideas only
-- ---------------------------------------------------------------------------
set local role anon;
set local request.jwt.claim.sub = '';

do $$
begin
  if exists (select 1 from public.ideas where title = 'Alice 私密') then
    raise exception 'FAIL: anon can read a private idea';
  end if;
  if (select count(*) from public.ideas) <> 1 then
    raise exception 'FAIL: anon should see exactly 1 public idea, saw %',
      (select count(*) from public.ideas);
  end if;
end;
$$;

-- 2b. Anonymous may post, but only as an unattributed public idea.
insert into public.ideas (author_id, title, content, is_public)
values (null, '访客想法', '匿名的公开想法', true);

do $$
begin
  begin
    insert into public.ideas (author_id, title, content, is_public)
    values (null, '访客私密', '不应该成功', false);
    raise exception 'FAIL: anon was allowed to create a private idea';
  exception when insufficient_privilege or check_violation then
    null; -- expected
  end;
end;
$$;

-- 2c. Anonymous may not impersonate a real user.
do $$
begin
  begin
    insert into public.ideas (author_id, title, content, is_public)
    values ('11111111-1111-1111-1111-111111111111', '伪造', '冒名顶替', true);
    raise exception 'FAIL: anon was allowed to post as another user';
  exception when insufficient_privilege or check_violation then
    null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Cross-user write isolation
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

do $$
declare
  affected int;
begin
  update public.ideas set title = '被篡改' where title = 'Alice 公开';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: Bob updated % of Alice''s ideas', affected;
  end if;

  delete from public.ideas where title = 'Alice 公开';
  get diagnostics affected = row_count;
  if affected <> 0 then
    raise exception 'FAIL: Bob deleted % of Alice''s ideas', affected;
  end if;
end;
$$;

-- 3b. Bob cannot attribute an idea to Alice.
do $$
begin
  begin
    insert into public.ideas (author_id, author_label, title, content, is_public)
    values ('11111111-1111-1111-1111-111111111111', '爱丽丝', '冒名', '内容', true);
    raise exception 'FAIL: Bob was allowed to insert an idea as Alice';
  exception when insufficient_privilege or check_violation then
    null;
  end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Counters are maintained by triggers
-- ---------------------------------------------------------------------------
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into public.likes (idea_id, user_id)
select id, '22222222-2222-2222-2222-222222222222'
from public.ideas where title = 'Alice 公开';

insert into public.comments (idea_id, user_id, content)
select id, '22222222-2222-2222-2222-222222222222', '好想法'
from public.ideas where title = 'Alice 公开';

do $$
begin
  if (select likes_count from public.ideas where title = 'Alice 公开') <> 1 then
    raise exception 'FAIL: likes_count trigger did not fire';
  end if;
  if (select comments_count from public.ideas where title = 'Alice 公开') <> 1 then
    raise exception 'FAIL: comments_count trigger did not fire';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Vector search must not leak private ideas
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

do $$
declare
  leaked int;
begin
  select count(*) into leaked
  from public.match_ideas(
    (select array_fill(0.1, array[384])::vector),
    0.0, 50, null
  ) m
  where m.title = 'Alice 私密';

  if leaked > 0 then
    raise exception 'FAIL: match_ideas() leaked a private idea to Bob';
  end if;
end;
$$;

-- 6. search_ideas() honours RLS too.
do $$
declare
  leaked int;
begin
  select count(*) into leaked from public.search_ideas('Alice 私密', 20, 0, null, null) s
  where s.title = 'Alice 私密';
  if leaked > 0 then
    raise exception 'FAIL: search_ideas() leaked a private idea to Bob';
  end if;
end;
$$;

-- 6b. search_ideas() applies filters in SQL, not after pagination.
--     Without only_author pushed down, "my ideas" search would return other
--     people's public posts and the page would come back short.
do $$
declare
  foreign_rows int;
  total bigint;
begin
  -- Bob searches with only_author = Bob. Alice's matching public idea must not
  -- appear, and the window count must reflect only Bob's rows.
  select count(*) filter (where s.author_id is distinct from '22222222-2222-2222-2222-222222222222'),
         max(s.total_count)
    into foreign_rows, total
  from public.search_ideas('Alice', 20, 0, '22222222-2222-2222-2222-222222222222', null) s;

  if foreign_rows > 0 then
    raise exception 'FAIL: only_author filter leaked % foreign rows', foreign_rows;
  end if;

  -- Tag filter must be applied inside the query as well.
  select count(*) into foreign_rows
  from public.search_ideas('Alice', 20, 0, null, array['nonexistent-tag']) s;
  if foreign_rows <> 0 then
    raise exception 'FAIL: any_tags filter returned % rows for a tag nothing has', foreign_rows;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. HNSW index actually exists (a silent regression to seq-scan would not
--    break correctness, but would destroy latency at scale).
-- ---------------------------------------------------------------------------
reset role;
do $$
begin
  if not exists (
    select 1 from pg_indexes
    where tablename = 'ideas' and indexname = 'ideas_embedding_idx'
  ) then
    raise exception 'FAIL: HNSW index on ideas.embedding is missing';
  end if;
end;
$$;

rollback;

\echo 'ALL RLS TESTS PASSED'
