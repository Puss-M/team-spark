/**
 * Route-handler tests.
 *
 * These drive the real Next.js route functions with a real `Request`, swapping
 * only the composition root (`getServices`) and the session (`getViewer`) for
 * in-memory implementations. That means the thing under test is exactly the
 * code that runs in production: zod validation, the guest rule, the embedding
 * best-effort fallback, and the AppError → HTTP status mapping.
 *
 * What is deliberately NOT mocked: the repository's own security rules. It is
 * the in-memory reference implementation, which re-implements RLS semantics, so
 * a 201 vs 403 here is a statement about behaviour, not about a stub.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createInMemoryIdeaRepository } from '../inMemoryIdeaRepository';
import { createStubEmbedder } from '../../ai/stubEmbedder';
import type { IdeaRepository } from '../../../domain/ports';
import type { Viewer } from '../../../domain/types';

const alice: Viewer = { id: 'user-alice', displayName: 'Alice', email: 'alice@test.dev' };
const guest: Viewer = { id: null, displayName: '访客', email: null };

/** Mutable session + repo, reset between tests. */
const ctx = {
  viewer: guest as Viewer,
  repo: null as unknown as IdeaRepository,
};

vi.mock('../../services/container', () => ({
  getServices: async () => ({ ideas: ctx.repo, embedder: createStubEmbedder() }),
}));

vi.mock('../../auth/session', async () => {
  const actual = await vi.importActual<typeof import('../../auth/session')>(
    '../../auth/session',
  );
  return {
    ...actual,
    getViewer: async () => ctx.viewer,
  };
});

// Imported after the mocks so the route picks them up.
import { GET as listIdeas, POST as createIdea } from '../../../app/api/ideas/route';
import {
  GET as getIdea,
  PATCH as updateIdea,
  DELETE as deleteIdea,
} from '../../../app/api/ideas/[id]/route';
import { POST as matchIdeas } from '../../../app/api/ideas/matches/route';

function jsonRequest(url: string, method: string, body?: unknown): Request {
  return new Request(url, {
    method,
    ...(body !== undefined
      ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }
      : {}),
  });
}

function ctxFor(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  ctx.viewer = guest;
  ctx.repo = createInMemoryIdeaRepository();
});

describe('POST /api/ideas', () => {
  it('creates a public idea for a guest', async () => {
    const res = await createIdea(
      jsonRequest('http://localhost/api/ideas', 'POST', {
        title: 'Hello',
        content: 'A guest idea',
        isPublic: true,
        tags: ['#Team'],
      }) as never,
    );

    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.title).toBe('Hello');
    expect(body.authorId).toBeNull();
    expect(body.isPublic).toBe(true);
    // Tags are normalised (lowercased, '#' stripped) by the schema.
    expect(body.tags).toEqual(['team']);
  });

  it('rejects an empty title with a field-level 400', async () => {
    const res = await createIdea(
      jsonRequest('http://localhost/api/ideas', 'POST', {
        title: '   ',
        content: 'body',
        isPublic: true,
        tags: [],
      }) as never,
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('bad_request');
    expect(body.error.issues.some((i: { path: string }) => i.path === 'title')).toBe(true);
  });

  it('forbids a guest from posting a private idea', async () => {
    const res = await createIdea(
      jsonRequest('http://localhost/api/ideas', 'POST', {
        title: 'Secret',
        content: 'should not persist',
        isPublic: false,
        tags: [],
      }) as never,
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('forbidden');
  });

  it('allows a signed-in user to post privately', async () => {
    ctx.viewer = alice;
    const res = await createIdea(
      jsonRequest('http://localhost/api/ideas', 'POST', {
        title: 'Private',
        content: 'only alice',
        isPublic: false,
        tags: [],
      }) as never,
    );

    expect(res.status).toBe(201);
    expect((await res.json()).isPublic).toBe(false);
  });

  it('rejects malformed JSON without a 500', async () => {
    const res = await createIdea(
      new Request('http://localhost/api/ideas', {
        method: 'POST',
        body: '{not json',
        headers: { 'Content-Type': 'application/json' },
      }) as never,
    );

    expect(res.status).toBe(400);
  });
});

describe('GET /api/ideas', () => {
  it('returns a paginated envelope', async () => {
    ctx.viewer = alice;
    await ctx.repo.create({ title: 'one', content: 'body one', isPublic: true, tags: [] }, alice);

    const res = await listIdeas(new Request('http://localhost/api/ideas?limit=10') as never);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items).toHaveLength(1);
    expect(body.limit).toBe(10);
    expect(body.offset).toBe(0);
  });

  it('never exposes a private idea to a guest', async () => {
    await ctx.repo.create(
      { title: 'secret', content: 'private body', isPublic: false, tags: [] },
      alice,
    );

    const res = await listIdeas(new Request('http://localhost/api/ideas') as never);
    const body = await res.json();
    expect(body.items).toHaveLength(0);
  });

  it('rejects an out-of-range limit', async () => {
    const res = await listIdeas(new Request('http://localhost/api/ideas?limit=9999') as never);
    expect(res.status).toBe(400);
  });
});

describe('GET/PATCH/DELETE /api/ideas/[id]', () => {
  it('returns 404 (not 403) when a private idea is not visible', async () => {
    const created = await ctx.repo.create(
      { title: 'secret', content: 'body', isPublic: false, tags: [] },
      alice,
    );

    const res = await getIdea(
      new Request(`http://localhost/api/ideas/${created.id}`) as never,
      ctxFor(created.id),
    );
    expect(res.status).toBe(404);
  });

  it('rejects an anonymous caller with 401 — logging in is the actual remedy', async () => {
    const created = await ctx.repo.create(
      { title: 'alices', content: 'body', isPublic: true, tags: [] },
      alice,
    );

    // ctx.viewer is a guest here. 401 ("请先登录") is correct: 403 would imply
    // the caller is authenticated-but-not-allowed, which is a different fix.
    const res = await updateIdea(
      jsonRequest(`http://localhost/api/ideas/${created.id}`, 'PATCH', { title: 'hacked' }) as never,
      ctxFor(created.id),
    );

    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('unauthorized');
  });

  it('forbids a signed-in non-author with 403', async () => {
    const created = await ctx.repo.create(
      { title: 'alices', content: 'body', isPublic: true, tags: [] },
      alice,
    );
    ctx.viewer = { id: 'user-bob', displayName: 'Bob', email: 'bob@test.dev' };

    const res = await updateIdea(
      jsonRequest(`http://localhost/api/ideas/${created.id}`, 'PATCH', { title: 'hacked' }) as never,
      ctxFor(created.id),
    );

    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('forbidden');
  });

  it('deletes the author’s own idea with 204', async () => {
    ctx.viewer = alice;
    const created = await ctx.repo.create(
      { title: 'mine', content: 'body', isPublic: true, tags: [] },
      alice,
    );

    const res = await deleteIdea(
      new Request(`http://localhost/api/ideas/${created.id}`, { method: 'DELETE' }) as never,
      ctxFor(created.id),
    );

    expect(res.status).toBe(204);
    expect(await ctx.repo.getById(created.id, alice)).toBeNull();
  });
});

describe('POST /api/ideas/matches', () => {
  it('rejects a request with neither ideaId nor text', async () => {
    const res = await matchIdeas(
      jsonRequest('http://localhost/api/ideas/matches', 'POST', {}) as never,
    );
    expect(res.status).toBe(400);
  });

  it('finds semantic neighbours by free text', async () => {
    ctx.viewer = alice;
    const embedder = createStubEmbedder();
    const text = 'a garden full of ideas';
    const emb = await embedder.embed(text);
    await ctx.repo.create({ title: text, content: text, isPublic: true, tags: [] }, alice, emb);

    const res = await matchIdeas(
      jsonRequest('http://localhost/api/ideas/matches', 'POST', {
        text,
        threshold: 0,
        limit: 5,
      }) as never,
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.matches.length).toBeGreaterThan(0);
  });

  it('only opts free-text requests into the literal guard; keeps cosine and limit', async () => {
    const text = 'PASS-402';
    const embedder = createStubEmbedder();
    const primary = await embedder.embed(text);
    const weaker = await embedder.embed('PASS-402 office desk');
    const other = await ctx.repo.create({title:'General guide',content:'Welcome',isPublic:true,tags:[]},alice,primary);
    const exact = await ctx.repo.create({title:text,content:'Replacement card',isPublic:true,tags:[]},alice,weaker);
    const search = async (ranking?: string) => {
      const res = await matchIdeas(jsonRequest('http://localhost/api/ideas/matches', 'POST', {
        text, threshold:0, limit:1, ...(ranking ? {ranking} : {}),
      }) as never);
      expect(res.status).toBe(200);
      const {matches} = await res.json();
      expect(matches).toHaveLength(1);
      return matches[0];
    };
    const ordinary = await search();
    const guarded = await search('guarded-hybrid');
    expect(ordinary.idea.id).toBe(other.id);
    expect(guarded.idea.id).toBe(exact.id);
    expect(guarded.similarity).toBeLessThan(ordinary.similarity);
  });

  it('404s for an unknown ideaId', async () => {
    const res = await matchIdeas(
      jsonRequest('http://localhost/api/ideas/matches', 'POST', {
        ideaId: '00000000-0000-4000-8000-000000000000',
      }) as never,
    );
    expect(res.status).toBe(404);
  });
});
