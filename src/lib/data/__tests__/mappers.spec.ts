/**
 * Tests for the DB-row → domain-type mappers.
 *
 * These are the functions every single row of production data passes through.
 * Before this file they had ~6% coverage, which meant a wrong field mapping
 * (snake_case → camelCase, a NULL tag array, a vector arriving as text) would
 * silently corrupt the whole read path and no test would notice.
 */
import { describe, expect, it } from 'vitest';
import {
  parseEmbedding,
  rowToComment,
  rowToIdea,
  rowToIdeaMatch,
  type CommentRowShape,
  type IdeaRowShape,
} from '../mappers';

function ideaRow(overrides: Partial<IdeaRowShape> = {}): IdeaRowShape {
  return {
    id: 'idea-1',
    author_id: 'user-1',
    author_label: 'Alice',
    title: 'T',
    content: 'C',
    is_public: true,
    tags: ['a', 'b'],
    likes_count: 3,
    comments_count: 2,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-02T00:00:00Z',
    ...overrides,
  };
}

describe('parseEmbedding', () => {
  it('parses a pgvector text literal', () => {
    expect(parseEmbedding('[0.1,0.2,-0.3]')).toEqual([0.1, 0.2, -0.3]);
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseEmbedding('  [ 1 , 2 ]  ')).toEqual([1, 2]);
  });

  it('passes through a decoded numeric array', () => {
    expect(parseEmbedding([1, 2, 3])).toEqual([1, 2, 3]);
  });

  it('rejects arrays containing non-finite numbers', () => {
    expect(parseEmbedding([1, Number.NaN, 3])).toBeUndefined();
    expect(parseEmbedding([1, Infinity])).toBeUndefined();
  });

  it('rejects mixed non-numeric arrays', () => {
    expect(parseEmbedding([1, '2'])).toBeUndefined();
  });

  it('returns undefined for NULL and empty inputs', () => {
    expect(parseEmbedding(null)).toBeUndefined();
    expect(parseEmbedding(undefined)).toBeUndefined();
    expect(parseEmbedding('')).toBeUndefined();
    expect(parseEmbedding('[]')).toBeUndefined();
  });

  it('returns undefined for malformed text', () => {
    expect(parseEmbedding('0.1,0.2')).toBeUndefined(); // no brackets
    expect(parseEmbedding('[0.1,abc]')).toBeUndefined();
    expect(parseEmbedding('[0.1')).toBeUndefined();
  });

  it('ignores non-string non-array values', () => {
    expect(parseEmbedding(42)).toBeUndefined();
    expect(parseEmbedding({})).toBeUndefined();
  });
});

describe('rowToIdea', () => {
  it('maps every snake_case field to its camelCase counterpart', () => {
    expect(rowToIdea(ideaRow())).toEqual({
      id: 'idea-1',
      authorId: 'user-1',
      authorLabel: 'Alice',
      title: 'T',
      content: 'C',
      isPublic: true,
      tags: ['a', 'b'],
      likesCount: 3,
      commentsCount: 2,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
    });
  });

  it('normalises a null author_id to null, not undefined', () => {
    expect(rowToIdea(ideaRow({ author_id: null })).authorId).toBeNull();
  });

  it('turns a null tags array into []', () => {
    expect(rowToIdea(ideaRow({ tags: null })).tags).toEqual([]);
  });

  it('drops non-string entries from tags', () => {
    const row = ideaRow({ tags: ['ok', 5 as unknown as string] });
    expect(rowToIdea(row).tags).toEqual(['ok']);
  });

  it('coerces non-numeric counts to 0', () => {
    const row = ideaRow({
      likes_count: 'many' as unknown as number,
      comments_count: Number.NaN,
    });
    const idea = rowToIdea(row);
    expect(idea.likesCount).toBe(0);
    expect(idea.commentsCount).toBe(0);
  });

  it('attaches the embedding when present', () => {
    expect(rowToIdea(ideaRow({ embedding: '[1,2,3]' })).embedding).toEqual([1, 2, 3]);
  });

  it('omits the embedding key entirely when absent', () => {
    const idea = rowToIdea(ideaRow({ embedding: null }));
    expect('embedding' in idea).toBe(false);
  });
});

describe('rowToIdeaMatch', () => {
  it('wraps the idea and carries a finite similarity', () => {
    const match = rowToIdeaMatch({ ...ideaRow(), similarity: 0.87 });
    expect(match.idea.id).toBe('idea-1');
    expect(match.similarity).toBe(0.87);
  });

  it('defaults a non-finite similarity to 0 rather than NaN', () => {
    const match = rowToIdeaMatch({ ...ideaRow(), similarity: Number.NaN });
    expect(match.similarity).toBe(0);
  });
});

describe('rowToComment', () => {
  const base: CommentRowShape = {
    id: 'c1',
    idea_id: 'idea-1',
    user_id: 'user-2',
    content: 'nice',
    created_at: '2026-01-01T00:00:00Z',
  };

  it('maps fields and falls back to 成员 with no label', () => {
    expect(rowToComment(base)).toEqual({
      id: 'c1',
      ideaId: 'idea-1',
      userId: 'user-2',
      authorLabel: '成员',
      content: 'nice',
      createdAt: '2026-01-01T00:00:00Z',
    });
  });

  it('prefers author_label over the joined profile', () => {
    const row: CommentRowShape = {
      ...base,
      author_label: 'Explicit',
      profiles: { display_name: 'Joined' },
    };
    expect(rowToComment(row).authorLabel).toBe('Explicit');
  });

  it('falls back to the joined profile display_name', () => {
    expect(rowToComment({ ...base, profiles: { display_name: 'Joined' } }).authorLabel).toBe(
      'Joined',
    );
  });

  it('treats a null profile display_name as absent', () => {
    expect(rowToComment({ ...base, profiles: { display_name: null } }).authorLabel).toBe('成员');
  });
});
