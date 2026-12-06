import { describe, expect, it } from 'vitest';
import { FixedWindowRateLimiter, rateLimitKey, type RateLimitOptions } from '../rateLimit';
import type { Viewer } from '../../../domain/types';

const opts: RateLimitOptions = { limit: 3, windowMs: 1_000 };
const alice: Viewer = { id: 'user-alice', displayName: 'Alice', email: null };
const guest: Viewer = { id: null, displayName: '访客', email: null };

describe('FixedWindowRateLimiter', () => {
  it('allows exactly `limit` requests then blocks', () => {
    const limiter = new FixedWindowRateLimiter(opts);
    expect(limiter.check('k', 0).allowed).toBe(true);
    expect(limiter.check('k', 0).allowed).toBe(true);
    expect(limiter.check('k', 0).allowed).toBe(true);
    const blocked = limiter.check('k', 0);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
  });

  it('counts down remaining accurately', () => {
    const limiter = new FixedWindowRateLimiter(opts);
    expect(limiter.check('k', 0).remaining).toBe(2);
    expect(limiter.check('k', 0).remaining).toBe(1);
    expect(limiter.check('k', 0).remaining).toBe(0);
  });

  it('resets once the window elapses', () => {
    const limiter = new FixedWindowRateLimiter(opts);
    for (let i = 0; i < 3; i++) limiter.check('k', 0);
    expect(limiter.check('k', 0).allowed).toBe(false);
    expect(limiter.check('k', 1_001).allowed).toBe(true);
  });

  it('reports a sane retryAfterMs while blocked', () => {
    const limiter = new FixedWindowRateLimiter(opts);
    for (let i = 0; i < 3; i++) limiter.check('k', 500);
    const blocked = limiter.check('k', 600);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBe(900); // window ends at 1500
  });

  it('keeps budgets independent per key', () => {
    const limiter = new FixedWindowRateLimiter(opts);
    for (let i = 0; i < 3; i++) limiter.check('a', 0);
    expect(limiter.check('a', 0).allowed).toBe(false);
    expect(limiter.check('b', 0).allowed).toBe(true);
  });

  it('bounds memory by evicting expired windows', () => {
    const limiter = new FixedWindowRateLimiter(opts, 5);
    for (let i = 0; i < 5; i++) limiter.check(`k${i}`, 0);
    // All five are expired; a new key at a later time must not grow past the cap.
    limiter.check('fresh', 2_000);
    // The fresh key still works, and its budget is intact.
    expect(limiter.check('fresh', 2_000).allowed).toBe(true);
  });

  it('drops oldest insertions when every window is live', () => {
    const limiter = new FixedWindowRateLimiter(opts, 3);
    limiter.check('oldest', 0);
    limiter.check('middle', 0);
    limiter.check('newest', 0);
    // Map is full and nothing has expired; inserting evicts the oldest key.
    limiter.check('overflow', 0);
    // The evicted key starts fresh rather than being permanently blocked.
    expect(limiter.check('oldest', 0).remaining).toBe(2);
  });
});

describe('rateLimitKey', () => {
  it('keys authenticated users by id, not ip', () => {
    const req = new Request('http://x/', { headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(rateLimitKey(req, alice)).toBe('user:user-alice');
  });

  it('keys guests by the first forwarded ip', () => {
    const req = new Request('http://x/', {
      headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' },
    });
    expect(rateLimitKey(req, guest)).toBe('ip:1.2.3.4');
  });

  it('falls back to x-real-ip then unknown', () => {
    const realIp = new Request('http://x/', { headers: { 'x-real-ip': '9.9.9.9' } });
    expect(rateLimitKey(realIp, guest)).toBe('ip:9.9.9.9');
    const bare = new Request('http://x/');
    expect(rateLimitKey(bare, guest)).toBe('ip:unknown');
  });
});
