import { describe, expect, it } from 'vitest';
import { cosineSimilarity, rankMatches } from '../similarity';
import type { Idea } from '../types';

function idea(over: Partial<Idea> & { id: string }): Idea {
  return {
    id: over.id,
    authorId: over.authorId ?? 'u1',
    authorLabel: over.authorLabel ?? 'A',
    title: over.title ?? 't',
    content: over.content ?? 'c',
    isPublic: over.isPublic ?? true,
    tags: over.tags ?? [],
    likesCount: 0,
    commentsCount: 0,
    createdAt: over.createdAt ?? '2026-01-01T00:00:00.000Z',
    updatedAt: over.updatedAt ?? '2026-01-01T00:00:00.000Z',
    ...(over.embedding ? { embedding: over.embedding } : {}),
  };
}

describe('cosineSimilarity', () => {
  it('returns 1 for identical direction', () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 10);
  });

  it('returns 0 for orthogonal vectors', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 10);
  });

  it('returns -1 for opposite vectors', () => {
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 10);
  });

  it('is scale-invariant', () => {
    expect(cosineSimilarity([1, 1], [10, 10])).toBeCloseTo(1, 10);
  });

  it('returns 0 (not NaN) on length mismatch', () => {
    const result = cosineSimilarity([1, 2], [1, 2, 3]);
    expect(result).toBe(0);
    expect(Number.isNaN(result)).toBe(false);
  });

  it('returns 0 on a zero vector', () => {
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0);
  });

  it('returns 0 on empty input', () => {
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it('returns 0 when a component is NaN/Infinity rather than poisoning the sort', () => {
    expect(cosineSimilarity([Number.NaN, 1], [1, 1])).toBe(0);
    expect(cosineSimilarity([Number.POSITIVE_INFINITY, 1], [1, 1])).toBe(0);
  });
});

describe('rankMatches', () => {
  const query = [1, 0, 0];

  it('keeps only matches at or above the threshold', () => {
    const candidates = [
      idea({ id: 'close', embedding: [0.9, 0.1, 0] }),
      idea({ id: 'orthogonal', embedding: [0, 1, 0] }),
    ];

    const matches = rankMatches(query, candidates, { threshold: 0.5 });
    expect(matches.map((m) => m.idea.id)).toEqual(['close']);
  });

  it('sorts by similarity descending', () => {
    const candidates = [
      idea({ id: 'a', embedding: [0.7, 0.7, 0] }),
      idea({ id: 'b', embedding: [0.99, 0.01, 0] }),
      idea({ id: 'c', embedding: [0.8, 0.5, 0] }),
    ];

    const matches = rankMatches(query, candidates, { threshold: 0 });
    expect(matches.map((m) => m.idea.id)).toEqual(['b', 'c', 'a']);
  });

  it('is deterministic for equal scores (createdAt desc, then id)', () => {
    const candidates = [
      idea({ id: 'x', embedding: [1, 0, 0], createdAt: '2026-01-01T00:00:00.000Z' }),
      idea({ id: 'y', embedding: [1, 0, 0], createdAt: '2026-06-01T00:00:00.000Z' }),
      idea({ id: 'z', embedding: [1, 0, 0], createdAt: '2026-06-01T00:00:00.000Z' }),
    ];

    const order = rankMatches(query, candidates, { threshold: 0 }).map((m) => m.idea.id);
    expect(order).toEqual(['y', 'z', 'x']);
  });

  it('excludes the source idea', () => {
    const candidates = [
      idea({ id: 'self', embedding: [1, 0, 0] }),
      idea({ id: 'other', embedding: [0.9, 0, 0] }),
    ];

    const matches = rankMatches(query, candidates, { threshold: 0, excludeIdeaId: 'self' });
    expect(matches.map((m) => m.idea.id)).toEqual(['other']);
  });

  it('excludes the viewer’s own ideas', () => {
    const candidates = [
      idea({ id: 'mine', embedding: [1, 0, 0], authorId: 'me' }),
      idea({ id: 'theirs', embedding: [0.95, 0, 0], authorId: 'them' }),
    ];

    const matches = rankMatches(query, candidates, {
      threshold: 0,
      excludeAuthorId: 'me',
    });
    expect(matches.map((m) => m.idea.id)).toEqual(['theirs']);
  });

  it('skips candidates without an embedding', () => {
    const candidates = [idea({ id: 'no-vector' }), idea({ id: 'has', embedding: [1, 0, 0] })];
    const matches = rankMatches(query, candidates, { threshold: 0 });
    expect(matches.map((m) => m.idea.id)).toEqual(['has']);
  });

  it('honours the limit', () => {
    const candidates = Array.from({ length: 10 }, (_, i) =>
      idea({ id: `i${i}`, embedding: [1, i * 0.01, 0] }),
    );
    expect(rankMatches(query, candidates, { threshold: 0, limit: 3 })).toHaveLength(3);
  });
});
