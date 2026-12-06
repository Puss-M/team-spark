/**
 * Route-level proof that the embedding endpoint is actually rate limited.
 *
 * The limiter has its own unit tests; this file exists to prove the route
 * *wires it in*, because a correct limiter nobody calls is the exact failure
 * mode the audit found (two unauthenticated inference endpoints).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Viewer } from '../../../domain/types';

const ctx = { viewer: { id: null, displayName: '访客', email: null } as Viewer };

vi.mock('../../../lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('../../../lib/auth/session')>(
    '../../../lib/auth/session',
  );
  return { ...actual, getViewer: async () => ctx.viewer };
});

vi.mock('../../../lib/ai', () => ({
  getEmbedder: () => ({ embed: async () => [0.1, 0.2] }),
}));

import { NextRequest } from 'next/server';
import { POST as embed } from '../../../app/api/embed/route';
import { POST as embedLegacy } from '../../../app/api/generate-embedding/route';
import { embedLimiter } from '../../../lib/http/rateLimit';

function req(ip = '1.1.1.1'): NextRequest {
  return new NextRequest('http://x/api/embed', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ text: 'hello world' }),
  });
}

beforeEach(() => embedLimiter.reset());
afterEach(() => embedLimiter.reset());

describe('POST /api/embed rate limiting', () => {
  it('returns 429 with a rate_limited body once the budget is spent', async () => {
    let last: Response | null = null;
    // EMBED_LIMIT.limit is 30; exhaust it and take the next response.
    for (let i = 0; i < 31; i++) last = await embed(req());
    expect(last!.status).toBe(429);
    const body = (await last!.json()) as { error: { code: string } };
    expect(body.error.code).toBe('rate_limited');
  });

  it('exposes the remaining budget on a successful response', async () => {
    const res = await embed(req());
    expect(res.status).toBe(200);
    expect(res.headers.get('X-RateLimit-Remaining')).toBe('29');
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('buckets separate IPs independently', async () => {
    for (let i = 0; i < 30; i++) await embed(req('2.2.2.2'));
    expect((await embed(req('2.2.2.2'))).status).toBe(429);
    // A different client still has its full budget.
    expect((await embed(req('3.3.3.3'))).status).toBe(200);
  });
});

describe('deprecated /api/generate-embedding', () => {
  it('is limited too and shares the budget with /api/embed', async () => {
    for (let i = 0; i < 30; i++) await embed(req('4.4.4.4'));
    const legacy = await embedLegacy(req('4.4.4.4'));
    expect(legacy.status).toBe(429);
  });

  it('still advertises its successor when allowed', async () => {
    const res = await embedLegacy(req('5.5.5.5'));
    expect(res.status).toBe(200);
    expect(res.headers.get('Deprecation')).toBe('true');
  });
});
