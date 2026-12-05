import { NextRequest, NextResponse } from 'next/server';
import { embeddingRequestSchema } from '../../../domain/schemas';
import { badRequest, withErrorHandling } from '../../../lib/http/errors';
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
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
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
  return NextResponse.json({ embedding, dimensions: embedding.length });
});
