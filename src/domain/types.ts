/**
 * Domain types.
 *
 * These are hand-written rather than generated from the DB so the domain can be
 * unit-tested with no database attached. `Database` in `db/types.ts` is the
 * generated counterpart used for the Supabase client; the repository layer is
 * the single place that translates between the two.
 */

export type IdeaVisibility = 'public' | 'private';

/** An idea as the rest of the app sees it. */
export interface Idea {
  id: string;
  /**
   * `null` means an anonymous guest post made before sign-up. Such an idea is
   * always public (enforced by `ideas_guest_is_public` in the migration).
   */
  authorId: string | null;
  /** Author name captured at write time; survives account deletion. */
  authorLabel: string;
  title: string;
  content: string;
  isPublic: boolean;
  tags: string[];
  likesCount: number;
  commentsCount: number;
  createdAt: string;
  updatedAt: string;
  /** Present only when the caller is the author (or via search RPCs). */
  embedding?: number[];
  /** Whether the *requesting* user has liked this idea. */
  likedByMe?: boolean;
}

/** The current viewer. Anonymous visitors get `id: null`. */
export interface Viewer {
  id: string | null;
  displayName: string;
  email: string | null;
}

export interface AuthorProfile {
  id: string;
  displayName: string;
  avatarUrl: string | null;
  role: string;
}

export interface IdeaMatch {
  idea: Idea;
  /** Cosine similarity in [-1, 1]; only matches above the query threshold. */
  similarity: number;
}

export interface Comment {
  id: string;
  ideaId: string;
  userId: string;
  authorLabel: string;
  content: string;
  createdAt: string;
}

export type SortOrder = 'latest' | 'popular';

export interface ListIdeasQuery {
  /** Free-text search across title, content and tags. */
  search?: string;
  /** Only ideas authored by the viewer. */
  mineOnly?: boolean;
  tags?: string[];
  sort?: SortOrder;
  limit?: number;
  offset?: number;
}

/** Stable, typed failures. Everything leaves the API layer as one of these. */
export type AppErrorCode =
  | 'bad_request'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'upstream_failure'
  | 'internal';

export interface AppErrorBody {
  error: {
    code: AppErrorCode;
    message: string;
    /** Field-level detail for form UIs. Present on `bad_request`. */
    issues?: Array<{ path: string; message: string }>;
  };
}

/** Paginated envelope used by every list endpoint. */
export interface Page<T> {
  items: T[];
  total: number | null;
  limit: number;
  offset: number;
  hasMore: boolean;
}
