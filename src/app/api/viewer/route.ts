import { NextResponse } from 'next/server';
import { withErrorHandling } from '../../../lib/http/errors';
import { getViewer } from '../../../lib/auth/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Who am I? Called once on mount by the client so the server session is the
 * single source of truth for identity — the old app trusted a localStorage
 * string that anyone could type.
 */
export const GET = withErrorHandling(async () => {
  const viewer = await getViewer();
  return NextResponse.json(viewer, { headers: { 'Cache-Control': 'private, no-store' } });
});
