/**
 * In-process rate limiting for expensive endpoints.
 *
 * Scope, stated plainly rather than implied: this is a **single-process,
 * fixed-window** limiter. It protects one Node instance from being used as a
 * free model-inference engine. It does **not** survive a restart, is not shared
 * between instances, and is not a substitute for a gateway-level limiter in a
 * horizontally scaled deployment. For this app (one Next.js server, one ONNX
 * model per process) that is the right amount of machinery; a Redis-backed
 * limiter would add a dependency to guard against a threat this shape does not
 * have.
 *
 * Keying: authenticated callers are keyed by viewer id, guests by client IP
 * taken from the forwarded headers. Two requests that look like the same person
 * but arrive with different keys are counted separately — that is a known
 * limitation of any identity-less limiter, not a bug being papered over.
 */
import type { Viewer } from '../../domain/types';

export interface RateLimitOptions {
  /** Requests allowed inside one window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

interface Window {
  used: number;
  resetAt: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Milliseconds until the current window resets. */
  retryAfterMs: number;
}

/**
 * A small fixed-window limiter with opportunistic eviction.
 *
 * Windows are stored in a `Map`; entries are swept when the map grows past
 * `maxKeys` so a flood of distinct IPs cannot grow memory without bound. The
 * sweep is O(n) but only runs occasionally, which is the right trade for a
 * cheap endpoint guard.
 */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly maxKeys: number;

  constructor(
    private readonly options: RateLimitOptions,
    maxKeys = 10_000,
  ) {
    this.maxKeys = maxKeys;
  }

  check(key: string, now = Date.now()): RateLimitResult {
    const current = this.windows.get(key);

    if (!current || current.resetAt <= now) {
      this.evictIfNeeded(now);
      this.windows.set(key, { used: 1, resetAt: now + this.options.windowMs });
      return {
        allowed: true,
        remaining: this.options.limit - 1,
        retryAfterMs: this.options.windowMs,
      };
    }

    if (current.used >= this.options.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterMs: Math.max(0, current.resetAt - now),
      };
    }

    current.used += 1;
    return {
      allowed: true,
      remaining: this.options.limit - current.used,
      retryAfterMs: Math.max(0, current.resetAt - now),
    };
  }

  /** Test helper: forget all windows. */
  reset(): void {
    this.windows.clear();
  }

  private evictIfNeeded(now: number): void {
    if (this.windows.size < this.maxKeys) return;
    for (const [key, window] of this.windows) {
      if (window.resetAt <= now) this.windows.delete(key);
    }
    // Still full means every entry is live; drop the oldest insertions.
    if (this.windows.size >= this.maxKeys) {
      const overflow = this.windows.size - this.maxKeys + 1;
      let dropped = 0;
      for (const key of this.windows.keys()) {
        this.windows.delete(key);
        if (++dropped >= overflow) break;
      }
    }
  }
}

/**
 * Identity used for limiting. Authenticated users share one budget across
 * their devices; guests are bucketed by IP.
 */
export function rateLimitKey(request: Request, viewer: Viewer): string {
  if (viewer.id) return `user:${viewer.id}`;
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded?.split(',')[0]?.trim() || request.headers.get('x-real-ip');
  return `ip:${ip || 'unknown'}`;
}

/**
 * The embed budget. Deliberately modest: a human composing an idea sends a
 * handful of embedding requests, not hundreds. Anonymous users get the same
 * budget as signed-in ones so the endpoint cannot be farmed by logging out and
 * back in.
 */
export const EMBED_LIMIT: RateLimitOptions = { limit: 30, windowMs: 60_000 };

export const embedLimiter = new FixedWindowRateLimiter(EMBED_LIMIT);
