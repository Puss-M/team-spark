import { NextRequest, NextResponse } from 'next/server';
import { embeddingRequestSchema } from '../../../domain/schemas';
import { badRequest, rateLimited, withErrorHandling } from '../../../lib/http/errors';
import { getViewer } from '../../../lib/auth/session';
import { embedLimiter, rateLimitKey } from '../../../lib/http/rateLimit';
import { getEmbedder } from '../../../lib/ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Text → 384-dim embedding.
 *
 * Replaces the two duplicate routes (`/api/embed` and `/api/generate-embedding`)
 * that existed before. The model is a process-wide singleton (see
 * src/lib/ai/embedder.ts), so the first call pays the load cost and every later
 * call is a warm inference.
 *
 * Rate limited: inference is CPU-bound and the model is ~90MB, so an
 * unauthenticated caller looping this endpoint is both a denial-of-service and
 * a cost risk. See `src/lib/http/rateLimit.ts` for the exact — and deliberately
 * modest — scope of the limiter (per process, not per cluster).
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
        'X-RateLimit-Remaining': String(limit.remaining),
        'Cache-Control': 'private, no-store',
      },
    },
  );
});
