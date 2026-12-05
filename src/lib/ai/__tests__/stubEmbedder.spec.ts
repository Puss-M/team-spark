import { describe, expect, it } from 'vitest';

import { AppError } from '../../http/errors';
import { createStubEmbedder } from '../stubEmbedder';

const embedder = createStubEmbedder();

describe('stubEmbedder', () => {
  it('reports 384 dimensions', () => {
    expect(embedder.dimensions).toBe(384);
  });

  it('returns a vector of the declared dimension', async () => {
    const vector = await embedder.embed('一个想法');
    expect(vector).toHaveLength(384);
    expect(vector.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('is deterministic for identical text', async () => {
    const a = await embedder.embed('智能咖啡机 自动磨豆');
    const b = await embedder.embed('智能咖啡机 自动磨豆');
    expect(a).toEqual(b);
  });

  it('produces different vectors for different text', async () => {
    const a = await embedder.embed('智能咖啡机');
    const b = await embedder.embed('可回收火箭');
    expect(a).not.toEqual(b);
  });

  it('gives similar text more overlap than unrelated text', async () => {
    const base = await embedder.embed('智能 咖啡机');
    const related = await embedder.embed('智能 咖啡机 家用');
    const unrelated = await embedder.embed('深海 潜水艇');

    const dot = (x: number[], y: number[]): number =>
      x.reduce((sum, value, i) => sum + value * y[i], 0);

    expect(dot(base, related)).toBeGreaterThan(dot(base, unrelated));
  });

  it('is L2-normalised', async () => {
    const vector = await embedder.embed('普通文本 normal text');
    const magnitude = Math.hypot(...vector);
    expect(magnitude).toBeCloseTo(1, 6);
  });

  it('embedBatch length matches input and agrees with embed', async () => {
    const texts = ['第一', '第二', 'third'];
    const batch = await embedder.embedBatch(texts);

    expect(batch).toHaveLength(texts.length);
    for (let i = 0; i < texts.length; i++) {
      expect(batch[i]).toEqual(await embedder.embed(texts[i]));
    }
  });

  it('embedBatch handles an empty list', async () => {
    expect(await embedder.embedBatch([])).toEqual([]);
  });

  it('rejects empty input with a bad_request AppError', async () => {
    await expect(embedder.embed('')).rejects.toBeInstanceOf(AppError);
    await expect(embedder.embed('   ')).rejects.toMatchObject({ code: 'bad_request' });
  });

  it('embedBatch rejects when any text is empty', async () => {
    await expect(embedder.embedBatch(['ok', '  '])).rejects.toMatchObject({
      code: 'bad_request',
    });
  });

  it('rejects immediately when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    await expect(
      embedder.embed('some text', { signal: controller.signal }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
