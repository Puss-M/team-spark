/**
 * Vector maths, in one place.
 *
 * The old codebase had this implemented twice (src/lib/ai.ts and again at the
 * bottom of the zustand store) with subtly different empty-vector handling.
 */
import type { IdeaMatch, Idea } from '../domain/types';

/**
 * Cosine similarity in [-1, 1].
 *
 * Returns 0 for length mismatches or zero-magnitude vectors instead of NaN, so
 * a bad embedding degrades to "not similar" rather than poisoning a sorted
 * result list with NaN comparisons.
 */
export function cosineSimilarity(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }

  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface RankOptions {
  /** Drop matches below this cosine similarity. */
  threshold?: number;
  /** Maximum number of matches to return. */
  limit?: number;
  /** Ideas authored by this viewer are excluded — you cannot inspire yourself. */
  excludeAuthorId?: string | null;
  /** The source idea itself is always excluded. */
  excludeIdeaId?: string;
}

/**
 * Rank candidate ideas against a query embedding.
 *
 * Deterministic ordering: similarity descending, then `createdAt` descending,
 * then `id` — so equal-scoring results never shuffle between renders.
 */
export function rankMatches(
  queryEmbedding: readonly number[],
  candidates: readonly Idea[],
  options: RankOptions = {},
): IdeaMatch[] {
  const { threshold = 0.5, limit = 10, excludeAuthorId, excludeIdeaId } = options;

  const scored: IdeaMatch[] = [];

  for (const idea of candidates) {
    if (!idea.embedding) continue;
    if (excludeIdeaId && idea.id === excludeIdeaId) continue;
    if (excludeAuthorId && idea.authorId === excludeAuthorId) continue;

    const similarity = cosineSimilarity(queryEmbedding, idea.embedding);
    if (similarity >= threshold) scored.push({ idea, similarity });
  }

  scored.sort(
    (x, y) =>
      y.similarity - x.similarity ||
      y.idea.createdAt.localeCompare(x.idea.createdAt) ||
      x.idea.id.localeCompare(y.idea.id),
  );

  return scored.slice(0, limit);
}
