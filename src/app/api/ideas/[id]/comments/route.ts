import { NextRequest, NextResponse } from 'next/server';
import { createCommentSchema } from '../../../../../domain/schemas';
import { badRequest, withErrorHandling } from '../../../../../lib/http/errors';
import { getViewer } from '../../../../../lib/auth/session';
import { getServices } from '../../../../../lib/services/container';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export const GET = withErrorHandling(async (_request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const viewer = await getViewer();
  const { ideas } = await getServices();
  const comments = await ideas.listComments(id, viewer);
  return NextResponse.json({ comments }, { headers: { 'Cache-Control': 'private, no-store' } });
});

export const POST = withErrorHandling(async (request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const body: unknown = await request.json().catch(() => {
    throw badRequest('请求体必须是合法的 JSON');
  });

  const parsed = createCommentSchema.safeParse(body);
  if (!parsed.success) {
    throw badRequest(
      '评论内容不合法',
      parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }

  const viewer = await getViewer();
  const { ideas } = await getServices();
  const comment = await ideas.addComment(id, parsed.data.content, viewer);
  return NextResponse.json(comment, { status: 201 });
});
