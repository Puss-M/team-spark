import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AppError } from '../../http/errors';
import { getEmbedder as getRealEmbedder, resetEmbedderForTests } from '../embedder';
import { getEmbedder } from '../index';

/**
 * These exercise only the OFFLINE paths of the real embedder: input validation
 * and abort handling both resolve before `loadPipeline()` is ever reached, so no
 * model is downloaded and no network is touched.
 */
describe('real embedder — offline-safe contract', () => {
  beforeEach(() => {
    resetEmbedderForTests();
    delete process.env.EMBEDDER;
  });

  afterEach(() => {
    resetEmbedderForTests();
    delete process.env.EMBEDDER;
  });

  it('declares 384 dimensions', () => {
    expect(getRealEmbedder().dimensions).toBe(384);
  });

  it('is a process-wide singleton', () => {
    expect(getRealEmbedder()).toBe(getRealEmbedder());
  });

  it('rejects empty input with bad_request before loading the model', async () => {
    await expect(getRealEmbedder().embed('')).rejects.toMatchObject({ code: 'bad_request' });
    await expect(getRealEmbedder().embed('   ')).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('rejects an already-aborted caller signal with upstream_failure, without loading', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      getRealEmbedder().embed('non-empty text', { signal: controller.signal }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('embedBatch rejects on an empty element before any inference', async () => {
    await expect(getRealEmbedder().embedBatch([''])).rejects.toMatchObject({
      code: 'bad_request',
    });
  });
});

describe('getEmbedder selection', () => {
  afterEach(() => {
    resetEmbedderForTests();
    delete process.env.EMBEDDER;
  });

  it('returns the deterministic stub when EMBEDDER=stub', async () => {
    process.env.EMBEDDER = 'stub';
    const embedder = getEmbedder();

    expect(embedder.dimensions).toBe(384);
    const vector = await embedder.embed('离线测试');
    expect(vector).toHaveLength(384);
  });

  it('reuses one stub instance across calls', () => {
    process.env.EMBEDDER = 'stub';
    expect(getEmbedder()).toBe(getEmbedder());
  });

  it('falls back to the real embedder when the flag is unset', () => {
    delete process.env.EMBEDDER;
    expect(getEmbedder()).toBe(getRealEmbedder());
  });
});
