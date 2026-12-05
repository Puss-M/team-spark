/**
 * Viewer resolution.
 *
 * One function answers "who is calling?", for both route handlers and server
 * components. Anonymous visitors get a Viewer with `id: null` — that is the
 * guest mode, and it is a first-class state, not an error.
 */
import { createSupabaseServerClient } from '../supabase/server';
import type { Viewer } from '../../domain/types';

export const GUEST_VIEWER: Viewer = {
  id: null,
  displayName: '访客',
  email: null,
};

/**
 * Resolve the current viewer from the Supabase session cookie.
 *
 * Uses `getUser()` rather than `getSession()`: `getSession()` trusts a cookie
 * the client can forge, while `getUser()` validates the JWT with the auth
 * server. In a security-sensitive read path that distinction matters.
 */
export async function getViewer(): Promise<Viewer> {
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) return GUEST_VIEWER;

    const { data: profile } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', user.id)
      .maybeSingle();

    return {
      id: user.id,
      displayName:
        profile?.display_name ??
        user.email?.split('@')[0] ??
        '成员',
      email: user.email ?? null,
    };
  } catch {
    // A missing/unreachable auth backend must degrade to guest, never 500 the
    // public feed.
    return GUEST_VIEWER;
  }
}

export function isGuest(viewer: Viewer): boolean {
  return viewer.id === null;
}
