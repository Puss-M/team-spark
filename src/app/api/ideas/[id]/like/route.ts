import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandling } from '../../../../../lib/http/errors';
import { getViewer } from '../../../../../lib/auth/session';
import { getServices } from '../../../../../lib/services/container';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/**
 * Idempotent like toggle. The client sends the desired end state, so a double
 * click or a retried request converges instead of double-counting.
 */
export const PUT = withErrorHandling(async (request: NextRequest, ctx: Ctx) => {
  const { id } = await ctx.params;
  const viewer = await getViewer();
  const { ideas } = await getServices();

  const body = (await request.json().catch(() => ({}))) as { liked?: boolean };
  await ideas.setLiked(id, body.liked !== false, viewer);

  return new NextResponse(null, { status: 204 });
});
