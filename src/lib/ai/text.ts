/**
 * Pure text helpers shared by every embedder implementation.
 *
 * Kept dependency-free on purpose: these functions are the unit-testable core of
 * the embedding layer and must never pull in the model runtime (which would make
 * tests download a ~90MB model).
 */

/**
 * Hard cap on characters handed to the model.
 *
 * `Xenova/all-MiniLM-L6-v2` has a 512-token context window. Chinese text is
 * roughly 1–2 tokens per character and the tokenizer also adds `[CLS]`/`[SEP]`,
 * so ~2000 characters comfortably fits under 512 tokens for both CJK and Latin
 * input. We cap explicitly rather than letting the tokenizer truncate at a
 * token boundary, because that truncation is silent and order-dependent.
 *
 * The caller always prefixes the title (and tags) ahead of the content, so a
 * capped tail loses only the least-important part of a long idea, never the
 * whole idea's identity.
 */
export const MAX_EMBED_CHARS = 2000;

/** How many times the title is repeated to weight it above the body. */
const TITLE_WEIGHT = 2;

export interface IdeaEmbeddingSource {
  title: string;
  content: string;
  tags?: readonly string[];
}

/**
 * Canonical text an idea is embedded from.
 *
 * Layout: weighted title, then tags, then content. Repeating the title is a
 * cheap, model-agnostic way to bias the vector toward the idea's headline —
 * mean pooling has no notion of fields, so frequency is the only lever we have.
 *
 * Deterministic: same values in, identical string out.
 */
export function buildIdeaEmbeddingText({ title, content, tags }: IdeaEmbeddingSource): string {
  const parts: string[] = [];

  const trimmedTitle = title.trim();
  if (trimmedTitle.length > 0) {
    parts.push(Array.from({ length: TITLE_WEIGHT }, () => trimmedTitle).join('\n'));
  }

  const tagLine = (tags ?? [])
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .join(' ');
  if (tagLine.length > 0) parts.push(tagLine);

  const trimmedContent = content.trim();
  if (trimmedContent.length > 0) parts.push(trimmedContent);

  return parts.join('\n\n');
}

/**
 * L2-normalise a vector in place-safe fashion (returns a new array).
 *
 * A zero (or all-zero) vector is returned unchanged as zeros — normalising it
 * would produce `0/0 = NaN`, and a NaN vector poisons every later cosine
 * comparison. Callers should treat an all-zero vector as "no signal".
 */
export function normalizeEmbedding(vector: readonly number[]): number[] {
  let sumOfSquares = 0;
  for (const value of vector) sumOfSquares += value * value;

  if (sumOfSquares === 0 || !Number.isFinite(sumOfSquares)) {
    return vector.slice();
  }

  const magnitude = Math.sqrt(sumOfSquares);
  return vector.map((value) => value / magnitude);
}

/**
 * Truncate to at most `maxChars` UTF-16 code units without splitting a
 * surrogate pair.
 *
 * We iterate by code point (`Array.from`) and stop before the next code point
 * would exceed the budget, so an emoji or any astral-plane character is either
 * kept whole or dropped whole — never halved into a lone surrogate.
 */
export function truncateForModel(text: string, maxChars: number = MAX_EMBED_CHARS): string {
  if (maxChars <= 0) return '';
  if (text.length <= maxChars) return text;

  let used = 0;
  let result = '';
  for (const codePoint of Array.from(text)) {
    // `codePoint.length` is 1 for BMP chars, 2 for astral chars (emoji).
    if (used + codePoint.length > maxChars) break;
    used += codePoint.length;
    result += codePoint;
  }
  return result;
}
