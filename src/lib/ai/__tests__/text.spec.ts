import { describe, expect, it } from 'vitest';

import {
  MAX_EMBED_CHARS,
  buildIdeaEmbeddingText,
  normalizeEmbedding,
  truncateForModel,
} from '../text';

describe('buildIdeaEmbeddingText', () => {
  it('includes title, content and tags', () => {
    const text = buildIdeaEmbeddingText({
      title: '智能咖啡机',
      content: '自动磨豆并冲煮',
      tags: ['硬件', '厨房'],
    });

    expect(text).toContain('智能咖啡机');
    expect(text).toContain('自动磨豆并冲煮');
    expect(text).toContain('硬件');
    expect(text).toContain('厨房');
  });

  it('weights the title by repeating it', () => {
    const text = buildIdeaEmbeddingText({ title: '火箭', content: '可回收' });
    const occurrences = text.split('火箭').length - 1;
    expect(occurrences).toBeGreaterThan(1);
  });

  it('is stable for identical input', () => {
    const input = { title: 'A', content: 'B', tags: ['c'] };
    expect(buildIdeaEmbeddingText(input)).toBe(buildIdeaEmbeddingText(input));
  });

  it('omits empty fields without leaving separators behind', () => {
    const text = buildIdeaEmbeddingText({ title: '只有标题', content: '   ', tags: [] });
    expect(text).toBe('只有标题\n只有标题');
  });

  it('tolerates missing tags', () => {
    const text = buildIdeaEmbeddingText({ title: 't', content: 'c' });
    expect(text).toContain('t');
    expect(text).toContain('c');
  });

  it('trims whitespace on each field', () => {
    const text = buildIdeaEmbeddingText({ title: '  标题  ', content: '  正文  ', tags: [' 标签 '] });
    expect(text).not.toContain('  标题  ');
    expect(text).toContain('标题');
    expect(text).toContain('正文');
    expect(text).toContain('标签');
    expect(text).not.toContain(' 标签 ');
  });
});

describe('truncateForModel', () => {
  it('respects the cap', () => {
    const long = 'a'.repeat(5000);
    expect(truncateForModel(long, 100).length).toBeLessThanOrEqual(100);
  });

  it('uses MAX_EMBED_CHARS as the default cap', () => {
    const long = 'a'.repeat(MAX_EMBED_CHARS + 500);
    expect(truncateForModel(long).length).toBe(MAX_EMBED_CHARS);
  });

  it('returns short text unchanged', () => {
    expect(truncateForModel('hello', 100)).toBe('hello');
  });

  it('never splits a surrogate pair', () => {
    // Each emoji is a surrogate pair (length 2). With a budget of 4 we can keep
    // exactly two whole emoji and must not emit a lone surrogate.
    const text = '😀😀😀😀';
    const cut = truncateForModel(text, 4);

    expect(cut).toBe('😀😀');
    expect(cut.length).toBe(4);
    // A lone high/low surrogate would show up as a replacement-ish char here.
    expect(cut).toBe(Array.from(cut).join(''));
    for (const ch of cut) {
      const code = ch.charCodeAt(0);
      expect(code < 0xd800 || code > 0xdfff || ch.length === 2).toBe(true);
    }
  });

  it('drops a whole emoji rather than half when the budget lands mid-pair', () => {
    const cut = truncateForModel('ab😀', 3);
    // "ab" (2) + emoji (2) = 4 > 3, so the emoji must be dropped entirely.
    expect(cut).toBe('ab');
  });

  it('returns empty string for a non-positive cap', () => {
    expect(truncateForModel('abc', 0)).toBe('');
    expect(truncateForModel('abc', -5)).toBe('');
  });
});

describe('normalizeEmbedding', () => {
  it('produces unit length', () => {
    const normalised = normalizeEmbedding([3, 4]);
    const magnitude = Math.hypot(...normalised);
    expect(magnitude).toBeCloseTo(1, 12);
  });

  it('preserves direction', () => {
    const normalised = normalizeEmbedding([3, 4]);
    expect(normalised[0] / normalised[1]).toBeCloseTo(3 / 4, 12);
  });

  it('handles a zero vector without NaN', () => {
    const result = normalizeEmbedding([0, 0, 0]);
    expect(result).toEqual([0, 0, 0]);
    expect(result.some(Number.isNaN)).toBe(false);
  });

  it('does not mutate the input', () => {
    const input = [3, 4];
    normalizeEmbedding(input);
    expect(input).toEqual([3, 4]);
  });

  it('handles an empty vector', () => {
    expect(normalizeEmbedding([])).toEqual([]);
  });
});
