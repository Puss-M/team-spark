import { NextRequest, NextResponse } from 'next/server';
import { embeddingRequestSchema } from '../../../domain/schemas';
import { badRequest, rateLimited, withErrorHandling } from '../../../lib/http/errors';
import { getViewer } from '../../../lib/auth/session';
import { embedLimiter, rateLimitKey } from '../../../lib/http/rateLimit';
import { getEmbedder } from '../../../lib/ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * @deprecated Superseded by `/api/embed`.
 *
 * Kept as a thin alias for one release. The body is duplicated rather than
 * re-exported because Next.js parses `runtime` / `dynamic` statically at build
 * time and refuses to follow a re-export of route segment config.
 *
 * It carries the same limiter as `/api/embed` and shares its buckets, so
 * keeping the deprecated alias does not re-open the unguarded inference path.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const viewer = await getViewer();
  const limit = embedLimiter.check(rateLimitKey(request, viewer));
  if (!limit.allowed) {
    throw rateLimited(`请求过于频繁，请 ${Math.ceil(limit.retryAfterMs / 1000)} 秒后重试`);
  }

  const body: unknown = await request.json().catch(() => {
    throw badRequest('请求体必须是合法的 JSON');
  });

  const parsed = embeddingRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      '文本不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const embedding = await getEmbedder().embed(parsed.data.text);
  return NextResponse.json(
    { embedding, dimensions: embedding.length },
    {
      headers: {
        Deprecation: 'true',
        Link: '</api/embed>; rel="successor-version"',
        'X-RateLimit-Remaining': String(limit.remaining),
      },
    },
  );
});
