import type { NextRequest } from 'next/server';
import { updateSession } from './lib/supabase/update-session';

/**
 * Proxy (formerly `middleware` in Next.js < 16).
 *
 * Every request passes through here so the Supabase session cookie stays fresh.
 * Without it, an access token that expires mid-visit is never refreshed and the
 * user is silently logged out at a random moment — the single most common way
 * Supabase SSR apps break in production.
 *
 * The proxy always runs on the Node.js runtime in Next 16; a `runtime` export
 * would fail the build.
 */
export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    /*
     * Run on page routes and API routes, but skip static assets and image
     * optimisation so the refresh round-trip is not paid for every icon.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
