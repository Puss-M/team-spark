/**
 * Repository contract test.
 *
 * The *same* assertion body runs against two implementations of
 * `IdeaRepository`:
 *
 *   1. `createInMemoryIdeaRepository` — always runs.
 *   2. `createSupabaseIdeaRepository` — runs only when `SUPABASE_TEST_URL` and
 *      `SUPABASE_TEST_SERVICE_KEY` are set, because it creates real auth users
 *      and needs a reachable project.
 *
 * These assertions encode the *security model* (guest posting, private
 * visibility, ownership, like idempotency), not the implementation. If the
 * in-memory repo passes and Supabase does not, the difference is the database's
 * RLS — which is exactly the signal this test exists to produce.
 *
 * Note on identity: for Supabase, identity comes from the *client's* session,
 * so the harness hands out one repository per viewer. In memory the viewer is
 * passed explicitly, so every viewer shares the same instance.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { IdeaRepository } from '../../../domain/ports';
import type { Viewer } from '../../../domain/types';
import type { Database } from '../../supabase/database.types';
import { createInMemoryIdeaRepository } from '../inMemoryIdeaRepository';
import { createSupabaseIdeaRepository } from '../supabaseIdeaRepository';

const DIMENSIONS = 384;

/** A deterministic mostly-sparse 384-dim vector for the pgvector column. */
function vec(first: number, second: number, rest = 0): number[] {
  const out = new Array<number>(DIMENSIONS).fill(rest);
  out[0] = first;
  out[1] = second;
  return out;
}

interface ContractHarness {
  guest: Viewer;
  alice: Viewer;
  bob: Viewer;
  /** Repository bound to the given viewer's identity. */
  repoFor(viewer: Viewer): IdeaRepository;
  /** Called after each successful create so remote rows can be cleaned up. */
  track?(ideaId: string): void;
}

/** Runs the full contract against a harness; called once per implementation. */
function runContract(getHarness: () => ContractHarness): void {
  it('guest can create a public idea', async () => {
    const h = getHarness();
    const repo = h.repoFor(h.guest);
    const idea = await repo.create(
      { title: '游客的想法', content: '不需要登录', isPublic: true, tags: [] },
      h.guest,
    );
    h.track?.(idea.id);

    expect(idea.id).toBeTruthy();
    expect(idea.authorId).toBeNull();
    expect(idea.isPublic).toBe(true);
    expect(idea.authorLabel).toBe('匿名');

    expect((await repo.getById(idea.id, h.guest))?.id).toBe(idea.id);
  });

  it('guest cannot create a private idea', async () => {
    const h = getHarness();
    await expect(
      h.repoFor(h.guest).create(
        { title: '私密游客', content: '不该被允许', isPublic: false, tags: [] },
        h.guest,
      ),
    ).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('non-author cannot read a private idea', async () => {
    const h = getHarness();
    const aliceRepo = h.repoFor(h.alice);

    const idea = await aliceRepo.create(
      { title: 'Alice 的私密想法', content: '只有我能看', isPublic: false, tags: [] },
      h.alice,
    );
    h.track?.(idea.id);

    expect((await aliceRepo.getById(idea.id, h.alice))?.id).toBe(idea.id);
    expect(await h.repoFor(h.bob).getById(idea.id, h.bob)).toBeNull();
    expect(await h.repoFor(h.guest).getById(idea.id, h.guest)).toBeNull();

    const bobList = await h.repoFor(h.bob).list({}, h.bob);
    expect(bobList.items.some((i) => i.id === idea.id)).toBe(false);
  });

  it('non-author cannot update or delete an idea', async () => {
    const h = getHarness();
    const aliceRepo = h.repoFor(h.alice);
    const bobRepo = h.repoFor(h.bob);

    const idea = await aliceRepo.create(
      { title: '原文', content: '原始内容', isPublic: true, tags: [] },
      h.alice,
    );
    h.track?.(idea.id);

    await expect(bobRepo.update(idea.id, { title: '被篡改' }, h.bob)).rejects.toMatchObject({
      code: 'forbidden',
    });
    await expect(bobRepo.remove(idea.id, h.bob)).rejects.toMatchObject({ code: 'forbidden' });

    // Failed attempts must have changed nothing.
    expect((await aliceRepo.getById(idea.id, h.alice))?.title).toBe('原文');
  });

  it('likes are idempotent and the counter stays correct', async () => {
    const h = getHarness();
    const aliceRepo = h.repoFor(h.alice);
    const bobRepo = h.repoFor(h.bob);

    const idea = await aliceRepo.create(
      { title: '点赞测试', content: '大家都来点赞', isPublic: true, tags: [] },
      h.alice,
    );
    h.track?.(idea.id);

    await bobRepo.setLiked(idea.id, true, h.bob);
    await bobRepo.setLiked(idea.id, true, h.bob); // idempotent: still one like
    const liked = await bobRepo.getById(idea.id, h.bob);
    expect(liked?.likesCount).toBe(1);
    expect(liked?.likedByMe).toBe(true);

    // The list must reflect the same aggregate (from its single batch query).
    const page = await bobRepo.list({ search: '点赞测试' }, h.bob);
    expect(page.items.find((i) => i.id === idea.id)?.likesCount).toBe(1);
    expect(page.items.find((i) => i.id === idea.id)?.likedByMe).toBe(true);

    await bobRepo.setLiked(idea.id, false, h.bob);
    await bobRepo.setLiked(idea.id, false, h.bob); // idempotent: never below 0
    const unliked = await bobRepo.getById(idea.id, h.bob);
    expect(unliked?.likesCount).toBe(0);
    expect(unliked?.likedByMe).toBe(false);
  });

  it('matchByEmbedding excludes the source idea and ranks by similarity', async () => {
    const h = getHarness();
    const repo = h.repoFor(h.alice);
    const tag = `match-${Math.random().toString(36).slice(2, 10)}`;

    const source = await repo.create(
      { title: `${tag} source`, content: 'source', isPublic: true, tags: [] },
      h.alice,
      vec(1, 0),
    );
    const near = await repo.create(
      { title: `${tag} near`, content: 'near', isPublic: true, tags: [] },
      h.alice,
      vec(1, 0),
    );
    const medium = await repo.create(
      { title: `${tag} medium`, content: 'medium', isPublic: true, tags: [] },
      h.alice,
      vec(0.8, 0.6),
    );
    const orthogonal = await repo.create(
      { title: `${tag} far`, content: 'far', isPublic: true, tags: [] },
      h.alice,
      vec(0, 1),
    );
    for (const idea of [source, near, medium, orthogonal]) h.track?.(idea.id);

    const matches = await repo.matchByEmbedding(vec(1, 0), {
      threshold: 0.5,
      limit: 20,
      excludeIdeaId: source.id,
      viewer: h.alice,
    });

    const ids = matches.map((m) => m.idea.id);
    expect(ids).not.toContain(source.id);
    expect(ids).toContain(near.id);
    expect(ids).toContain(medium.id);
    expect(ids).not.toContain(orthogonal.id);

    // Similarity descending: near (1.0) before medium (~0.8).
    const nearIndex = ids.indexOf(near.id);
    const mediumIndex = ids.indexOf(medium.id);
    expect(nearIndex).toBeLessThan(mediumIndex);
    expect(matches[nearIndex].similarity).toBeGreaterThanOrEqual(matches[mediumIndex].similarity);
  });

  it('create accepts an optional embedding, and omitting it does not throw', async () => {
    const h = getHarness();
    const repo = h.repoFor(h.alice);
    const tag = `emb-${Math.random().toString(36).slice(2, 10)}`;

    // No embedding: must succeed, and simply not be discoverable by vector.
    const withoutEmbedding = await repo.create(
      { title: `${tag} plain`, content: 'no vector here', isPublic: true, tags: [] },
      h.alice,
    );
    const withEmbedding = await repo.create(
      { title: `${tag} with-vector`, content: 'vector attached', isPublic: true, tags: [] },
      h.alice,
      vec(1, 0),
    );
    h.track?.(withoutEmbedding.id);
    h.track?.(withEmbedding.id);

    const matches = await repo.matchByEmbedding(vec(1, 0), {
      threshold: 0.5,
      limit: 50,
      viewer: h.alice,
    });
    const ids = matches.map((m) => m.idea.id);
    expect(ids).toContain(withEmbedding.id);
    expect(ids).not.toContain(withoutEmbedding.id);
  });
}

// -----------------------------------------------------------------------------
// Always-on suite: the in-memory reference implementation.
// -----------------------------------------------------------------------------
describe('IdeaRepository contract (in-memory)', () => {
  const repo = createInMemoryIdeaRepository();
  const harness: ContractHarness = {
    guest: { id: null, displayName: '访客', email: null },
    alice: {
      id: '11111111-1111-4111-8111-111111111111',
      displayName: 'Alice',
      email: 'alice@test.dev',
    },
    bob: {
      id: '22222222-2222-4222-8222-222222222222',
      displayName: 'Bob',
      email: 'bob@test.dev',
    },
    repoFor: () => repo,
  };

  runContract(() => harness);
});

// -----------------------------------------------------------------------------
// Opt-in suite: a real Supabase project, with real RLS.
//
// The service key provisions users and cleans up only. Every repository call
// runs on a session-bound (or bare anon, for the guest) client, so RLS applies.
// -----------------------------------------------------------------------------
const TEST_URL = process.env.SUPABASE_TEST_URL;
const TEST_SERVICE_KEY = process.env.SUPABASE_TEST_SERVICE_KEY;
const TEST_ANON_KEY =
  process.env.SUPABASE_TEST_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const hasSupabaseEnv = Boolean(TEST_URL && TEST_SERVICE_KEY && TEST_ANON_KEY);

describe.skipIf(!hasSupabaseEnv)('IdeaRepository contract (supabase)', () => {
  let admin: SupabaseClient<Database>;
  let harness: ContractHarness;
  const createdIdeaIds: string[] = [];
  const createdUserIds: string[] = [];

  async function provision(
    label: string,
  ): Promise<{ client: SupabaseClient<Database>; viewer: Viewer }> {
    const suffix = Math.random().toString(36).slice(2, 10);
    const email = `contract-${label}-${suffix}@test.dev`;
    const password = `pw-${suffix}-${Math.random().toString(36).slice(2, 10)}`;

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: label },
    });
    if (error || !data.user) throw new Error(`failed to create ${label}: ${error?.message}`);
    createdUserIds.push(data.user.id);

    const client = createClient<Database>(TEST_URL as string, TEST_ANON_KEY as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const signIn = await client.auth.signInWithPassword({ email, password });
    if (signIn.error) throw new Error(`failed to sign in ${label}: ${signIn.error.message}`);

    return {
      client,
      viewer: { id: data.user.id, displayName: label, email },
    };
  }

  beforeAll(async () => {
    admin = createClient<Database>(TEST_URL as string, TEST_SERVICE_KEY as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const guestClient = createClient<Database>(TEST_URL as string, TEST_ANON_KEY as string, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const alice = await provision('Alice');
    const bob = await provision('Bob');

    const repos = new Map<string | null, IdeaRepository>([
      [null, createSupabaseIdeaRepository(guestClient)],
      [alice.viewer.id, createSupabaseIdeaRepository(alice.client)],
      [bob.viewer.id, createSupabaseIdeaRepository(bob.client)],
    ]);

    harness = {
      guest: { id: null, displayName: '访客', email: null },
      alice: alice.viewer,
      bob: bob.viewer,
      repoFor(viewer) {
        const repo = repos.get(viewer.id);
        if (!repo) throw new Error(`no client provisioned for viewer ${String(viewer.id)}`);
        return repo;
      },
      track(ideaId) {
        createdIdeaIds.push(ideaId);
      },
    };
  });

  afterAll(async () => {
    if (createdIdeaIds.length > 0) {
      await admin.from('ideas').delete().in('id', createdIdeaIds);
    }
    for (const id of createdUserIds) {
      await admin.auth.admin.deleteUser(id);
    }
  });

  runContract(() => harness);
});
