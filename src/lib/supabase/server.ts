/**
 * Server-side Supabase client, bound to Next 16's async `cookies()` store.
 *
 * Uses the `getAll`/`setAll` cookie methods (the `get`/`set`/`remove` trio is
 * deprecated in @supabase/ssr 0.8). `setAll` is wrapped in try/catch because
 * the same factory is used from Server Components, where mutating cookies is
 * illegal — that throw is expected and must not propagate; the middleware is
 * what actually refreshes tokens.
 */
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { AppError } from '../http/errors';
import type { Database } from './database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

export async function createSupabaseServerClient(): Promise<SupabaseClient<Database>> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new AppError(
      'internal',
      'Supabase 未配置：缺少 NEXT_PUBLIC_SUPABASE_URL 或 NEXT_PUBLIC_SUPABASE_ANON_KEY',
    );
  }

  const cookieStore = await cookies();

  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || 'public') as 'public';

  return createServerClient<Database>(url, key, {
    db: { schema },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component: cookie mutation is not allowed
          // here. Session refresh is the middleware's job, so ignore.
        }
      },
    },
  });
}

/** Back-compat alias for callers using the older name. */
export const getServerSupabase = createSupabaseServerClient;
