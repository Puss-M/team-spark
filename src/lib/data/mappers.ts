/**
 * DB row -> domain type translation, in one pure place.
 *
 * No Supabase import lives here on purpose: these functions are trivially
 * unit-testable and the repository is the only thing that knows about
 * PostgREST. Every field that can arrive differently from the domain type
 * (vector-as-text, nullable arrays, timestamp strings) is normalised here.
 */
import type { Comment, Idea, IdeaMatch } from '../../domain/types';

/** Shape of an `ideas` row as returned by PostgREST, including RPC results. */
export interface IdeaRowShape {
  id: string;
  author_id: string | null;
  author_label: string;
  title: string;
  content: string;
  is_public: boolean;
  tags: string[] | null;
  likes_count: number;
  comments_count: number;
  created_at: string;
  updated_at: string;
  /**
   * `vector(384)` is transported as text by PostgREST. Tolerate an already
   * decoded number[] as well so tests and future clients keep working.
   */
  embedding?: string | number[] | null;
  /** Present only on `match_ideas` results. */
  similarity?: number | null;
}

/** Shape of a `comments` row, optionally carrying a joined author label. */
export interface CommentRowShape {
  id: string;
  idea_id: string;
  user_id: string;
  content: string;
  created_at: string;
  /** Denormalised/joined label when the caller fetched one. */
  author_label?: string | null;
  profiles?: { display_name: string | null } | null;
}

/**
 * Parse a pgvector literal (`"[0.1,0.2]"`) or a decoded numeric array.
 * Returns `undefined` for NULL/empty/malformed input — a missing embedding must
 * never crash a feed response.
 */
export function parseEmbedding(value: unknown): number[] | undefined {
  if (Array.isArray(value)) {
    const nums = value.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    return nums.length === value.length && nums.length > 0 ? nums : undefined;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return undefined;
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) return undefined;

    const nums: number[] = [];
    for (const part of inner.split(',')) {
      const n = Number(part.trim());
      if (!Number.isFinite(n)) return undefined;
      nums.push(n);
    }
    return nums.length > 0 ? nums : undefined;
  }

  return undefined;
}

function normaliseTags(tags: string[] | null | undefined): string[] {
  return Array.isArray(tags) ? tags.filter((t) => typeof t === 'string') : [];
}

function normaliseCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function rowToIdea(row: IdeaRowShape): Idea {
  const idea: Idea = {
    id: row.id,
    authorId: row.author_id ?? null,
    authorLabel: row.author_label,
    title: row.title,
    content: row.content,
    isPublic: row.is_public,
    tags: normaliseTags(row.tags),
    likesCount: normaliseCount(row.likes_count),
    commentsCount: normaliseCount(row.comments_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  const embedding = parseEmbedding(row.embedding);
  if (embedding) idea.embedding = embedding;

  return idea;
}

export function rowToIdeaMatch(row: IdeaRowShape & { similarity: number }): IdeaMatch {
  return {
    idea: rowToIdea(row),
    similarity: typeof row.similarity === 'number' && Number.isFinite(row.similarity)
      ? row.similarity
      : 0,
  };
}

export function rowToComment(row: CommentRowShape): Comment {
  const label =
    row.author_label ??
    row.profiles?.display_name ??
    '成员';

  return {
    id: row.id,
    ideaId: row.idea_id,
    userId: row.user_id,
    authorLabel: label,
    content: row.content,
    createdAt: row.created_at,
  };
}
