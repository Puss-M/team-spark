/**
 * Browser-side Supabase client.
 *
 * Env resolution happens at *call* time, not module load, so `next build` on a
 * machine with placeholder (or empty) `NEXT_PUBLIC_*` values still succeeds.
 * A misconfigured deployment then fails loudly on first use instead of
 * shipping a client that silently talks to nowhere.
 */
import { createBrowserClient } from '@supabase/ssr';
import { AppError } from '../http/errors';
import type { Database } from './database.types';
import type { SupabaseClient } from '@supabase/supabase-js';

export function createBrowserSupabaseClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) {
    throw new AppError(
      'internal',
      'Supabase 未配置：缺少 NEXT_PUBLIC_SUPABASE_URL 或 NEXT_PUBLIC_SUPABASE_ANON_KEY',
    );
  }

  // Production uses a dedicated PostgREST schema so the rewritten app can share a
  // free-plan Supabase project without colliding with legacy/NutriSnap tables.
  const schema = (process.env.NEXT_PUBLIC_SUPABASE_SCHEMA || 'public') as 'public';

  return createBrowserClient<Database>(url, key, { db: { schema } });
}
