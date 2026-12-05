/**
 * The single place the application decides *which* `Embedder` it gets.
 *
 * Routes and services import `getEmbedder` from here and nowhere else, so
 * swapping in the deterministic stub for CI or tests is a one-line env change
 * (`EMBEDDER=stub`) rather than a fork of every call site.
 */
import type { Embedder } from '../../domain/ports';
import { getEmbedder as getRealEmbedder } from './embedder';
import { createStubEmbedder } from './stubEmbedder';

export type { Embedder } from '../../domain/ports';
export { getEmbedder as getRealEmbedder, resetEmbedderForTests } from './embedder';
export { createStubEmbedder } from './stubEmbedder';
export {
  buildIdeaEmbeddingText,
  normalizeEmbedding,
  truncateForModel,
  MAX_EMBED_CHARS,
} from './text';

let stub: Embedder | null = null;

/**
 * Real model by default; the hash stub only when explicitly asked.
 *
 * Read the env at call time (not module load) so tests can toggle it without
 * resetting the module graph.
 */
export function getEmbedder(): Embedder {
  if (process.env.EMBEDDER === 'stub') {
    stub ??= createStubEmbedder();
    return stub;
  }
  return getRealEmbedder();
}
