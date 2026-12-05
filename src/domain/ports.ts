/**
 * Ports. The application talks to these interfaces only; Supabase is an
 * implementation detail swapped in at the edge.
 *
 * That is not architecture astronautics — it is what lets the API routes be
 * tested against an in-memory store with no network, and what lets the vector
 * search move from an RPC to a different provider later without touching a
 * single route handler.
 */
import type {
  Comment,
  Idea,
  IdeaMatch,
  ListIdeasQuery,
  Page,
  Viewer,
} from '../domain/types';
import type { CreateIdeaInput, UpdateIdeaInput } from '../domain/schemas';

export interface IdeaRepository {
  list(query: ListIdeasQuery, viewer: Viewer): Promise<Page<Idea>>;
  getById(id: string, viewer: Viewer): Promise<Idea | null>;
  /**
   * `embedding` is passed separately from the validated input because it is not
   * user input: it is an optional, best-effort enrichment that may be absent
   * when the model is unavailable.
   */
  create(input: CreateIdeaInput, viewer: Viewer, embedding?: number[]): Promise<Idea>;
  update(id: string, input: UpdateIdeaInput, viewer: Viewer): Promise<Idea>;
  remove(id: string, viewer: Viewer): Promise<void>;

  /** Nearest neighbours by embedding, computed in the database. */
  matchByEmbedding(
    embedding: number[],
    opts: { threshold: number; limit: number; excludeIdeaId?: string; viewer: Viewer },
  ): Promise<IdeaMatch[]>;

  listComments(ideaId: string, viewer: Viewer): Promise<Comment[]>;
  addComment(ideaId: string, content: string, viewer: Viewer): Promise<Comment>;

  setLiked(ideaId: string, liked: boolean, viewer: Viewer): Promise<void>;
}

/**
 * Text → unit-normalised 384-dim vector.
 *
 * `embed` is async and may reject with an `upstream_failure` AppError; callers
 * must treat embedding as an optional enhancement, never a precondition for
 * saving an idea.
 */
export interface Embedder {
  readonly dimensions: number;
  embed(text: string, opts?: { signal?: AbortSignal }): Promise<number[]>;
  embedBatch(texts: string[], opts?: { signal?: AbortSignal }): Promise<number[][]>;
}

/** Auth surface used by route handlers, satisfied by Supabase Auth in prod. */
export interface SessionProvider {
  getViewer(): Promise<Viewer>;
}
