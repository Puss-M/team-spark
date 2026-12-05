/**
 * Array-backed implementation of `IdeaRepository`.
 *
 * This is not a toy: it is the reference implementation used by contract tests
 * and by any dev flow without a database. It deliberately re-implements the
 * database's rules in-process —
 *
 *   - guests (`viewer.id === null`) may only create *public* ideas
 *   - private ideas are invisible to anyone but their author
 *   - only the author may update or delete
 *   - likes are idempotent and keep `likesCount` in sync
 *
 * — so that a test passing here is evidence about production behaviour, not
 * about this mock's lenience. `matchByEmbedding` reuses the real ranking code
 * from `domain/similarity.ts`.
 */
import type { IdeaRepository } from '../../domain/ports';
import type { CreateIdeaInput, UpdateIdeaInput } from '../../domain/schemas';
import type { Comment, Idea, IdeaMatch, ListIdeasQuery, Page, Viewer } from '../../domain/types';
import { rankMatches } from '../../domain/similarity';
import { badRequest, forbidden, notFound, unauthorized } from '../http/errors';

const DEFAULT_LIMIT = 20;

function cloneIdea(idea: Idea): Idea {
  return {
    ...idea,
    tags: [...idea.tags],
    ...(idea.embedding ? { embedding: [...idea.embedding] } : {}),
  };
}

function isVisible(idea: Idea, viewer: Viewer): boolean {
  return idea.isPublic || (viewer.id !== null && idea.authorId === viewer.id);
}

function matchesSearch(idea: Idea, needle: string): boolean {
  const q = needle.toLowerCase();
  return (
    idea.title.toLowerCase().includes(q) ||
    idea.content.toLowerCase().includes(q) ||
    idea.tags.some((t) => t.toLowerCase().includes(q))
  );
}

export function createInMemoryIdeaRepository(seed: Idea[] = []): IdeaRepository {
  const ideas = new Map<string, Idea>();
  /** Embeddings are stored out-of-band so they never leak through list(). */
  const embeddings = new Map<string, number[]>();
  const comments = new Map<string, Comment>();
  /** `${ideaId}:${userId}` — the same idempotency guard as the likes PK. */
  const likes = new Set<string>();
  const likeKey = (ideaId: string, userId: string) => `${ideaId}:${userId}`;

  let sequence = 0;
  const nextId = (): string => {
    sequence += 1;
    // Deterministic ids make failures reproducible.
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
  };
  const now = (): string => new Date().toISOString();

  for (const idea of seed) {
    ideas.set(idea.id, cloneIdea(idea));
    if (idea.embedding) embeddings.set(idea.id, [...idea.embedding]);
  }

  function likeCount(ideaId: string): number {
    let count = 0;
    for (const key of likes) {
      if (key.startsWith(`${ideaId}:`)) count += 1;
    }
    return count;
  }

  function commentCount(ideaId: string): number {
    let count = 0;
    for (const comment of comments.values()) {
      if (comment.ideaId === ideaId) count += 1;
    }
    return count;
  }

  function requireVisibleIdea(id: string, viewer: Viewer): Idea {
    const idea = ideas.get(id);
    // A private idea the caller may not see is indistinguishable from a
    // missing one — that is exactly what RLS does.
    if (!idea || !isVisible(idea, viewer)) throw notFound('想法不存在或无权访问');
    return idea;
  }

  function requireAuthoredIdea(id: string, viewer: Viewer): Idea {
    if (viewer.id === null) throw unauthorized('请先登录');
    const idea = requireVisibleIdea(id, viewer);
    if (idea.authorId !== viewer.id) throw forbidden('只有作者本人可以执行该操作');
    return idea;
  }

  const repository: IdeaRepository = {
    async list(query: ListIdeasQuery, viewer: Viewer): Promise<Page<Idea>> {
      const limit = query.limit && query.limit > 0 ? query.limit : DEFAULT_LIMIT;
      const offset = query.offset && query.offset > 0 ? query.offset : 0;

      let rows = [...ideas.values()].filter((idea) => isVisible(idea, viewer));

      if (query.mineOnly) {
        rows = rows.filter((idea) => viewer.id !== null && idea.authorId === viewer.id);
      }

      if (query.tags && query.tags.length > 0) {
        const wanted = new Set(query.tags.map((t) => t.toLowerCase()));
        rows = rows.filter((idea) => idea.tags.some((t) => wanted.has(t.toLowerCase())));
      }

      const search = query.search?.trim();
      if (search) rows = rows.filter((idea) => matchesSearch(idea, search));

      rows.sort((a, b) => {
        if (query.sort === 'popular') {
          return b.likesCount - a.likesCount || b.createdAt.localeCompare(a.createdAt);
        }
        return b.createdAt.localeCompare(a.createdAt);
      });

      const total = rows.length;
      const pageRows = rows.slice(offset, offset + limit);

      const items = pageRows.map((idea) => {
        const copy = cloneIdea(idea);
        copy.likesCount = likeCount(idea.id);
        copy.commentsCount = commentCount(idea.id);
        if (viewer.id !== null) copy.likedByMe = likes.has(likeKey(idea.id, viewer.id));
        return copy;
      });

      return {
        items,
        total,
        limit,
        offset,
        hasMore: offset + items.length < total,
      };
    },

    async getById(id: string, viewer: Viewer): Promise<Idea | null> {
      const idea = ideas.get(id);
      if (!idea || !isVisible(idea, viewer)) return null;

      const copy = cloneIdea(idea);
      copy.likesCount = likeCount(idea.id);
      copy.commentsCount = commentCount(idea.id);
      if (viewer.id !== null && idea.authorId === viewer.id) {
        const vector = embeddings.get(idea.id);
        if (vector) copy.embedding = [...vector];
      }
      if (viewer.id !== null) copy.likedByMe = likes.has(likeKey(idea.id, viewer.id));
      return copy;
    },

    async create(input: CreateIdeaInput, viewer: Viewer, embedding?: number[]): Promise<Idea> {
      const isPublic = input.isPublic ?? true;

      // Mirrors `ideas_guest_is_public`: a guest post has no profile row, so it
      // must stand on its own as public.
      if (viewer.id === null && !isPublic) {
        throw badRequest('游客只能发布公开想法，登录后才能发布私密想法');
      }

      const timestamp = now();
      const idea: Idea = {
        id: nextId(),
        authorId: viewer.id,
        authorLabel: viewer.id === null ? '匿名' : viewer.displayName || '匿名',
        title: input.title,
        content: input.content,
        isPublic,
        tags: [...(input.tags ?? [])],
        likesCount: 0,
        commentsCount: 0,
        createdAt: timestamp,
        updatedAt: timestamp,
      };

      ideas.set(idea.id, idea);
      if (embedding && embedding.length > 0) embeddings.set(idea.id, [...embedding]);

      return cloneIdea(idea);
    },

    async update(id: string, input: UpdateIdeaInput, viewer: Viewer): Promise<Idea> {
      const existing = requireAuthoredIdea(id, viewer);

      const next: Idea = {
        ...existing,
        title: input.title ?? existing.title,
        content: input.content ?? existing.content,
        isPublic: input.isPublic ?? existing.isPublic,
        tags: input.tags ? [...input.tags] : existing.tags,
        likesCount: likeCount(id),
        commentsCount: commentCount(id),
        updatedAt: now(),
      };

      // The CHECK constraint is database-wide, not just on INSERT.
      if (next.authorId === null && !next.isPublic) {
        throw badRequest('匿名想法必须是公开的');
      }

      ideas.set(id, next);
      return cloneIdea(next);
    },

    async remove(id: string, viewer: Viewer): Promise<void> {
      requireAuthoredIdea(id, viewer);
      ideas.delete(id);
      embeddings.delete(id);
      for (const [commentId, comment] of comments) {
        if (comment.ideaId === id) comments.delete(commentId);
      }
      for (const key of [...likes]) {
        if (key.startsWith(`${id}:`)) likes.delete(key);
      }
    },

    async matchByEmbedding(
      embedding: number[],
      opts: { threshold: number; limit: number; excludeIdeaId?: string; viewer: Viewer },
    ): Promise<IdeaMatch[]> {
      const candidates = [...ideas.values()]
        .filter((idea) => isVisible(idea, opts.viewer))
        .map((idea) => {
          const copy = cloneIdea(idea);
          const vector = embeddings.get(idea.id);
          if (vector) copy.embedding = vector;
          copy.likesCount = likeCount(idea.id);
          copy.commentsCount = commentCount(idea.id);
          return copy;
        });

      return rankMatches(embedding, candidates, {
        threshold: opts.threshold,
        limit: opts.limit,
        excludeIdeaId: opts.excludeIdeaId,
      });
    },

    async listComments(ideaId: string, viewer: Viewer): Promise<Comment[]> {
      requireVisibleIdea(ideaId, viewer);
      return [...comments.values()]
        .filter((comment) => comment.ideaId === ideaId)
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .map((comment) => ({ ...comment }));
    },

    async addComment(ideaId: string, content: string, viewer: Viewer): Promise<Comment> {
      if (viewer.id === null) throw unauthorized('请先登录后再评论');
      requireVisibleIdea(ideaId, viewer);

      const comment: Comment = {
        id: nextId(),
        ideaId,
        userId: viewer.id,
        authorLabel: viewer.displayName || '成员',
        content,
        createdAt: now(),
      };
      comments.set(comment.id, comment);
      return { ...comment };
    },

    async setLiked(ideaId: string, liked: boolean, viewer: Viewer): Promise<void> {
      if (viewer.id === null) throw unauthorized('请先登录后再点赞');
      requireVisibleIdea(ideaId, viewer);

      const key = likeKey(ideaId, viewer.id);
      // Set add/delete are already idempotent, which mirrors the composite PK.
      if (liked) likes.add(key);
      else likes.delete(key);
    },
  };

  return repository;
}
