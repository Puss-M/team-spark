/**
 * Supabase implementation of `IdeaRepository`.
 *
 * This is the single place where PostgREST lives. Everything above it speaks
 * domain types; everything below it speaks snake_case rows. Two rules hold
 * throughout:
 *
 *   - no raw `PostgrestError` ever escapes — every failure is translated into
 *     an `AppError` with a meaningful code (`translateError`)
 *   - RLS is not circumvented. Where the DB returns 0 rows for a write we ask
 *     *why* first (missing vs. not-the-author) so the client gets `not_found`
 *     or `forbidden` rather than a silent success.
 *
 * The client passed in must already carry the caller's auth (anon key + cookie
 * session via `createSupabaseServerClient`), because correctness depends on
 * RLS seeing the right `auth.uid()`.
 */
import type { SupabaseClient, PostgrestError } from '@supabase/supabase-js';
import type { IdeaRepository } from '../../domain/ports';
import type { CreateIdeaInput, UpdateIdeaInput } from '../../domain/schemas';
import type { Comment, Idea, IdeaMatch, ListIdeasQuery, Page, Viewer } from '../../domain/types';
import {
  badRequest,
  forbidden,
  notFound,
  unauthorized,
  upstreamFailure,
  AppError,
} from '../http/errors';
import { rowToComment, rowToIdea, rowToIdeaMatch } from './mappers';
import type { CommentRowShape, IdeaRowShape } from './mappers';
import type { Database } from '../supabase/database.types';

type Client = SupabaseClient<Database>;

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * pgvector literal. PostgREST serialises `vector` arguments as text, so the
 * RPC's `vector(384)` parameter is sent as `"[0.1,0.2,...]"`, not a JSON array.
 */
function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`;
}

function isPostgrestError(value: unknown): value is PostgrestError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    'message' in value &&
    typeof (value as { message: unknown }).message === 'string'
  );
}

/**
 * The error boundary. Codes follow the brief:
 *   23514      check violation          -> bad_request
 *   42501/42501-ish RLS/permission      -> forbidden
 *   PGRST116   no rows (single())       -> not_found
 *   network    fetch failed / 5xx-ish   -> upstream_failure
 *   default                             -> internal (logged)
 */
export function translateError(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (isPostgrestError(error)) {
    switch (error.code) {
      case '23514':
        return badRequest('数据不符合约束条件');
      case '23505':
        return badRequest('该记录已存在');
      case '42501':
        return forbidden('没有权限执行该操作');
      case 'PGRST116':
        return notFound('资源不存在');
      case 'PGRST301':
        return unauthorized('登录状态已失效，请重新登录');
      default:
        break;
    }

    // PostgREST reports an RLS-hidden row as an empty result; some setups
    // surface "permission denied" as a plain message with no code.
    if (/permission denied|row-level security/i.test(error.message)) {
      return forbidden('没有权限执行该操作');
    }
    if (/fetch failed|network|ECONNREFUSED|ENOTFOUND|timeout/i.test(error.message)) {
      return upstreamFailure('数据库暂时不可用');
    }
  }

  const message = error instanceof Error ? error.message : String(error);
  if (/fetch failed|network|ECONNREFUSED|ENOTFOUND|timeout/i.test(message)) {
    return upstreamFailure('数据库暂时不可用');
  }

  console.error('[data] unexpected supabase error:', error);
  return new AppError('internal', '数据库操作失败');
}

/** Narrow an untyped PostgREST payload to a row before mapping. */
function asIdeaRow(value: unknown): IdeaRowShape {
  return value as IdeaRowShape;
}

function asCommentRow(value: unknown): CommentRowShape {
  return value as CommentRowShape;
}

export function createSupabaseIdeaRepository(client: Client): IdeaRepository {
  /** One query for the whole page, never one per idea. */
  async function likedIdsFor(ideaIds: string[], viewer: Viewer): Promise<Set<string>> {
    if (viewer.id === null || ideaIds.length === 0) return new Set();

    const { data, error } = await client
      .from('likes')
      .select('idea_id')
      .eq('user_id', viewer.id)
      .in('idea_id', ideaIds);

    if (error) throw translateError(error);
    return new Set((data ?? []).map((row) => row.idea_id));
  }

  async function findRaw(id: string) {
    const { data, error } = await client
      .from('ideas')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw translateError(error);
    return data;
  }

  return {
    async list(query: ListIdeasQuery, viewer: Viewer): Promise<Page<Idea>> {
      const limit = Math.min(query.limit && query.limit > 0 ? query.limit : DEFAULT_LIMIT, MAX_LIMIT);
      const offset = query.offset && query.offset > 0 ? query.offset : 0;
      const search = query.search?.trim();

      // mineOnly is meaningless for a guest; short-circuit without a query.
      if (query.mineOnly && viewer.id === null) {
        return { items: [], total: 0, limit, offset, hasMore: false };
      }

      let rows: IdeaRowShape[];
      let total: number | null = null;

      if (search) {
        // Filters are pushed into the RPC. Applying them after the RPC's
        // LIMIT/OFFSET would return short pages and a wrong `hasMore`.
        const { data, error } = await client.rpc('search_ideas', {
          q: search,
          page_size: limit,
          page_offset: offset,
          only_author: query.mineOnly ? viewer.id : null,
          any_tags: query.tags && query.tags.length > 0 ? query.tags : null,
        });
        if (error) throw translateError(error);
        rows = (data ?? []).map(asIdeaRow);
        // The RPC reports the window total as a column on each row.
        const firstTotal = (data?.[0] as { total_count?: number } | undefined)?.total_count;
        total = typeof firstTotal === 'number' ? firstTotal : 0;
      } else {
        let request = client
          .from('ideas')
          .select('*', { count: 'exact' })
          .order(query.sort === 'popular' ? 'likes_count' : 'created_at', {
            ascending: false,
          });

        if (query.sort === 'popular') request = request.order('created_at', { ascending: false });

        if (query.mineOnly && viewer.id !== null) request = request.eq('author_id', viewer.id);
        if (query.tags && query.tags.length > 0) request = request.overlaps('tags', query.tags);

        const { data, error, count } = await request.range(offset, offset + limit - 1);
        if (error) throw translateError(error);
        rows = (data ?? []).map(asIdeaRow);
        total = typeof count === 'number' ? count : null;
      }

      const liked = await likedIdsFor(
        rows.map((row) => row.id),
        viewer,
      );

      const items = rows.map((row) => {
        const idea = rowToIdea(row);
        if (viewer.id !== null) idea.likedByMe = liked.has(row.id);
        return idea;
      });

      return {
        items,
        total: search ? null : total,
        limit,
        offset,
        hasMore: items.length === limit && (total === null || offset + items.length < total),
      };
    },

    async getById(id: string, viewer: Viewer): Promise<Idea | null> {
      // RLS hides private ideas from non-authors, so a hidden row simply does
      // not come back — exactly the `null` the port promises.
      const data = await findRaw(id);
      if (!data) return null;

      const idea = rowToIdea(asIdeaRow(data));

      if (viewer.id !== null) {
        const liked = await likedIdsFor([id], viewer);
        idea.likedByMe = liked.has(id);
      }

      return idea;
    },

    async create(input: CreateIdeaInput, viewer: Viewer, embedding?: number[]): Promise<Idea> {
      const isPublic = input.isPublic ?? true;

      // Fail before touching the DB so the constraint never surfaces raw.
      if (viewer.id === null && !isPublic) {
        throw badRequest('游客只能发布公开想法，登录后才能发布私密想法');
      }

      const { data, error } = await client
        .from('ideas')
        .insert({
          author_id: viewer.id,
          author_label: viewer.id === null ? '匿名' : viewer.displayName || '匿名',
          title: input.title,
          content: input.content,
          is_public: isPublic,
          tags: input.tags ?? [],
          embedding: embedding && embedding.length > 0 ? toVectorLiteral(embedding) : null,
        })
        .select()
        .single();

      if (error) throw translateError(error);
      return rowToIdea(asIdeaRow(data));
    },

    async update(id: string, input: UpdateIdeaInput, viewer: Viewer): Promise<Idea> {
      if (viewer.id === null) throw unauthorized('请先登录');

      // Distinguish "gone" from "not yours" *before* the write, because RLS
      // turns both into a 0-row update and the API needs to tell them apart.
      const existing = await findRaw(id);
      if (!existing) throw notFound('想法不存在');
      if (existing.author_id !== viewer.id) throw forbidden('只有作者本人可以修改该想法');

      const patch: Database['public']['Tables']['ideas']['Update'] = {};
      if (input.title !== undefined) patch.title = input.title;
      if (input.content !== undefined) patch.content = input.content;
      if (input.isPublic !== undefined) patch.is_public = input.isPublic;
      if (input.tags !== undefined) patch.tags = input.tags;
      patch.updated_at = new Date().toISOString();

      const { data, error } = await client
        .from('ideas')
        .update(patch)
        .eq('id', id)
        .select()
        .maybeSingle();

      if (error) throw translateError(error);
      if (!data) throw notFound('想法不存在或无权修改');

      return rowToIdea(asIdeaRow(data));
    },

    async remove(id: string, viewer: Viewer): Promise<void> {
      if (viewer.id === null) throw unauthorized('请先登录');

      const existing = await findRaw(id);
      if (!existing) throw notFound('想法不存在');
      if (existing.author_id !== viewer.id) throw forbidden('只有作者本人可以删除该想法');

      const { error, count } = await client
        .from('ideas')
        .delete({ count: 'exact' })
        .eq('id', id);

      if (error) throw translateError(error);
      if (count === 0) throw notFound('想法不存在或无权删除');
    },

    async matchByEmbedding(
      embedding: number[],
      opts: { threshold: number; limit: number; excludeIdeaId?: string; viewer: Viewer },
    ): Promise<IdeaMatch[]> {
      if (embedding.length === 0) return [];

      const { data, error } = await client.rpc('match_ideas', {
        // Text literal, not number[]: see toVectorLiteral.
        query_embedding: toVectorLiteral(embedding),
        match_threshold: opts.threshold,
        match_count: opts.limit,
        exclude_idea_id: opts.excludeIdeaId ?? null,
      });

      if (error) throw translateError(error);

      // RLS already filtered private rows; no client-side visibility check.
      return (data ?? []).map((row) =>
        rowToIdeaMatch(asIdeaRow(row) as IdeaRowShape & { similarity: number }),
      );
    },

    async listComments(ideaId: string, viewer: Viewer): Promise<Comment[]> {
      // No viewer-specific fields on comments today; RLS scopes the rows to
      // ideas the caller may read, so the join is all the filtering needed.
      // (`viewer` stays in the signature for the port and future `likedByMe`.)
      void viewer;
      const { data, error } = await client
        .from('comments')
        .select('id, idea_id, user_id, content, created_at, profiles(display_name)')
        .eq('idea_id', ideaId)
        .order('created_at', { ascending: true });

      if (error) throw translateError(error);

      return (data ?? []).map(asCommentRow).map(rowToComment);
    },

    async addComment(ideaId: string, content: string, viewer: Viewer): Promise<Comment> {
      if (viewer.id === null) throw unauthorized('请先登录后再评论');

      const { data, error } = await client
        .from('comments')
        .insert({
          idea_id: ideaId,
          user_id: viewer.id,
          content,
        })
        .select('id, idea_id, user_id, content, created_at')
        .single();

      if (error) throw translateError(error);

      const comment = rowToComment(asCommentRow(data));
      // Prefer the live display name; the insert has no joined profile.
      return { ...comment, authorLabel: viewer.displayName || comment.authorLabel };
    },

    async setLiked(ideaId: string, liked: boolean, viewer: Viewer): Promise<void> {
      if (viewer.id === null) throw unauthorized('请先登录后再点赞');

      if (liked) {
        // Composite PK (idea_id, user_id) makes this idempotent at the DB.
        const { error } = await client
          .from('likes')
          .upsert(
            { idea_id: ideaId, user_id: viewer.id },
            { onConflict: 'idea_id,user_id', ignoreDuplicates: true },
          );
        if (error) throw translateError(error);
      } else {
        const { error } = await client
          .from('likes')
          .delete()
          .eq('idea_id', ideaId)
          .eq('user_id', viewer.id);
        if (error) throw translateError(error);
      }
    },
  };
}
