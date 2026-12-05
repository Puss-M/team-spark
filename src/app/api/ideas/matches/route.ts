import { NextRequest, NextResponse } from 'next/server';
import { matchIdeasSchema } from '../../../../domain/schemas';
import { badRequest, withErrorHandling } from '../../../../lib/http/errors';
import { getViewer } from '../../../../lib/auth/session';
import { getServices } from '../../../../lib/services/container';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Semantic neighbours for the compose box.
 *
 * Retrieval happens in Postgres (HNSW) via `match_ideas`, which runs under
 * `security invoker` — so RLS decides visibility, and this endpoint cannot
 * return a private idea that the caller could not read directly.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const body: unknown = await request.json().catch(() => {
    throw badRequest('请求体必须是合法的 JSON');
  });

  const parsed = matchIdeasSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      '匹配参数不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const { ideaId, text, threshold, limit } = parsed.data;
  const viewer = await getViewer();
  const { ideas, embedder } = await getServices();

  let embedding: number[];
  let excludeIdeaId: string | undefined;

  if (ideaId) {
    const source = await ideas.getById(ideaId, viewer);
    if (!source) {
      return NextResponse.json(
        { error: { code: 'not_found', message: '灵感不存在' } },
        { status: 404 },
      );
    }
    // An idea stored while the model was down has no vector; embed its text
    // now so matching still works.
    embedding = await embedder.embed(`${source.title}\n${source.content}\n${source.tags.join(' ')}`);
    excludeIdeaId = source.id;
  } else {
    embedding = await embedder.embed(text!);
  }

  const matches = await ideas.matchByEmbedding(embedding, {
    threshold,
    limit,
    ...(excludeIdeaId ? { excludeIdeaId } : {}),
    viewer,
  });

  return NextResponse.json({ matches }, { headers: { 'Cache-Control': 'private, no-store' } });
});
