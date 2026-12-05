import { NextRequest, NextResponse } from 'next/server';
import { updateIdeaSchema } from '../../../../domain/schemas';
import { badRequest, withErrorHandling } from '../../../../lib/http/errors';
import { getViewer } from '../../../../lib/auth/session';
import { getServices } from '../../../../lib/services/container';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const viewer = await getViewer();
  const { ideas } = await getServices();

  // Not-found and not-visible are deliberately indistinguishable: telling a
  // stranger "this exists but is private" is itself a leak.
  const idea = await ideas.getById(id, viewer);
  if (!idea) {
    return NextResponse.json(
      { error: { code: 'not_found', message: '灵感不存在' } },
      { status: 404 },
    );
  }
  return NextResponse.json(idea, { headers: { 'Cache-Control': 'private, no-store' } });
});

export const PATCH = withErrorHandling(async (request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body: unknown = await request.json().catch(() => {
    throw badRequest('请求体必须是合法的 JSON');
  });

  const parsed = updateIdeaSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      '更新内容不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const viewer = await getViewer();
  const { ideas } = await getServices();
  const updated = await ideas.update(id, parsed.data, viewer);
  return NextResponse.json(updated);
});

export const DELETE = withErrorHandling(async (_request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const viewer = await getViewer();
  const { ideas } = await getServices();
  await ideas.remove(id, viewer);
  return new NextResponse(null, { status: 204 });
});
