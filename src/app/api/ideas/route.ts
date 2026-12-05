import { NextRequest, NextResponse } from 'next/server';
import { listIdeasSchema, createIdeaSchema } from '../../../domain/schemas';
import { badRequest, forbidden, withErrorHandling } from '../../../lib/http/errors';
import { getViewer, isGuest } from '../../../lib/auth/session';
import { getServices } from '../../../lib/services/container';
import type { Page, Idea } from '../../../domain/types';

export const runtime = 'nodejs';
// The feed is per-viewer (privacy rules), so it must never be cached at the edge.
export const dynamic = 'force-dynamic';

export const GET = withErrorHandling(async (request: NextRequest) => {
  const url = new URL(request.url);
  const parsed = listIdeasSchema.safeParse(Object.fromEntries(url.searchParams));

  if (!parsed.success) {
    throw badRequest(
      '查询参数不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const viewer = await getViewer();
  const { ideas } = await getServices();
  const page: Page<Idea> = await ideas.list(parsed.data, viewer);

  return NextResponse.json(page, {
    headers: { 'Cache-Control': 'private, no-store' },
  });
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const body: unknown = await request.json().catch(() => {
    throw badRequest('请求体必须是合法的 JSON');
  });

  const parsed = createIdeaSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      '灵感内容不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const viewer = await getViewer();

  // Guests may only publish public ideas. The DB enforces this too
  // (`ideas_guest_is_public`); failing fast here produces a useful message
  // instead of a constraint violation.
  if (isGuest(viewer) && parsed.data.isPublic === false) {
    throw forbidden('登录后才能发布私有灵感');
  }

  const { ideas, embedder } = await getServices();

  // Embedding is best-effort: a model outage must not stop someone from
  // saving an idea. The idea is stored without a vector and simply will not
  // show up in semantic matching until it is re-embedded.
  let embedding: number[] | undefined;
  try {
    embedding = await embedder.embed(
      `${parsed.data.title}\n${parsed.data.content}\n${parsed.data.tags.join(' ')}`,
    );
  } catch (error) {
    console.warn('[ideas] embedding skipped:', (error as Error).message);
  }

  const created = await ideas.create(parsed.data, viewer, embedding);

  return NextResponse.json(created, { status: 201 });
});
