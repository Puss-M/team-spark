/**
 * Deterministic, offline `Embedder` for tests and CI.
 *
 * This is NOT a semantic model. It is a stable hash-based projection: tokens are
 * hashed into a fixed 384-dim space (the "hashing trick"), then L2-normalised.
 * That gives the two properties tests actually need —
 *
 *   1. Identical text → identical vector (determinism).
 *   2. Text sharing tokens → vectors with meaningful cosine overlap, so ranking
 *      and similarity plumbing can be exercised without a 90MB download.
 *
 * It never touches the network and returns instantly.
 */
import type { Embedder } from '../../domain/ports';
import { badRequest } from '../http/errors';
import { normalizeEmbedding } from './text';

const DIMENSIONS = 384;

/** FNV-1a, 32-bit. Small, fast, and stable across runtimes. */
function fnv1a(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  // Convert to unsigned 32-bit.
  return hash >>> 0;
}

/**
 * Split text into hashing tokens.
 *
 * Latin words are kept whole; CJK runs are split into individual characters AND
 * overlapping bigrams, because CJK has no spaces and single characters alone
 * give too little signal for "somewhat similar" to mean anything.
 */
function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  for (const word of lower.match(/[a-z0-9]+/g) ?? []) tokens.push(word);

  for (const run of lower.match(/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]+/g) ?? []) {
    const chars = Array.from(run);
    for (let i = 0; i < chars.length; i++) {
      tokens.push(chars[i]);
      if (i + 1 < chars.length) tokens.push(chars[i] + chars[i + 1]);
    }
  }

  // Text with no alphanumeric/CJK content (e.g. "!!!") would otherwise yield a
  // zero vector; hash the raw text instead so it still has a stable direction.
  if (tokens.length === 0) {
    const fallback = lower.trim();
    if (fallback.length > 0) tokens.push(fallback);
  }

  return tokens;
}

/** Hash `text` into an L2-normalised 384-dim vector. */
function hashEmbed(text: string): number[] {
  const vector = new Array<number>(DIMENSIONS).fill(0);

  for (const token of tokenize(text)) {
    const hash = fnv1a(token);
    const index = hash % DIMENSIONS;
    // A sign bit decorrelates collisions instead of always reinforcing.
    const sign = (hash & 0x80000000) === 0 ? 1 : -1;
    vector[index] += sign;
  }

  return normalizeEmbedding(vector);
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw badRequest('嵌入请求已取消');
}

function assertNonEmpty(text: string): void {
  if (text.trim().length === 0) {
    throw badRequest('嵌入文本不能为空');
  }
}

export function createStubEmbedder(): Embedder {
  return {
    dimensions: DIMENSIONS,

    async embed(text: string, opts?: { signal?: AbortSignal }): Promise<number[]> {
      assertNotAborted(opts?.signal);
      assertNonEmpty(text);
      return hashEmbed(text);
    },

    async embedBatch(texts: string[], opts?: { signal?: AbortSignal }): Promise<number[][]> {
      assertNotAborted(opts?.signal);
      // Sequential and deterministic; mirrors the real embedder's contract.
      const out: number[][] = [];
      for (const text of texts) {
        assertNonEmpty(text);
        out.push(hashEmbed(text));
      }
      return out;
    },
  };
}
