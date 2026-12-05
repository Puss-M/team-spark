/**
 * Session refresh middleware helper.
 *
 * This is the canonical @supabase/ssr pattern: create a client bound to the
 * request/response cookie pair, call `getUser()` (which refreshes an expired
 * access token as a side effect), then return the response carrying any
 * refreshed cookies. Cookies must be written to BOTH objects — the request copy
 * is what `getUser()` sees in this pass, the response copy is what the browser
 * stores for the next one.
 *
 * Called from `src/proxy.ts` (Next 16 renamed the middleware convention to proxy).
 */
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import type { Database } from './database.types';

export async function updateSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Without config there is no session to refresh; let the request through so
  // the app can render its "not configured" state instead of 500-ing globally.
  if (!url || !key) return response;

  const supabase = createServerClient<Database>(url, key, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // Do not remove: this call is what actually refreshes the token.
  await supabase.auth.getUser();

  return response;
}
