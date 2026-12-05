import { NextRequest, NextResponse } from 'next/server';
import { embeddingRequestSchema } from '../../../domain/schemas';
import { badRequest, withErrorHandling } from '../../../lib/http/errors';
import { getEmbedder } from '../../../lib/ai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * @deprecated Superseded by `/api/embed`.
 *
 * Kept as a thin alias for one release. The body is duplicated rather than
 * re-exported because Next.js parses `runtime` / `dynamic` statically at build
 * time and refuses to follow a re-export of route segment config.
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
  return NextResponse.json(
    { embedding, dimensions: embedding.length },
    { headers: { Deprecation: 'true', Link: '</api/embed>; rel="successor-version"' } },
  );
});
