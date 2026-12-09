'use client';

/**
 * Typed HTTP client for the app's own API.
 *
 * Centralising this kills three recurring bugs in the previous codebase:
 *   - four different `fetch` call sites each with their own error handling
 *   - `alert()` for every failure
 *   - silently swallowing network errors so the UI looked "saved" when it wasn't
 */

import type {
  Comment,
  Idea,
  IdeaMatch,
  ListIdeasQuery,
  Page,
  Viewer,
  AppErrorBody,
} from '../domain/types';

/** Upper bound for any single API call, so the UI never hangs on a dead host. */
const REQUEST_TIMEOUT_MS = 15_000;

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly issues?: Array<{ path: string; message: string }>;

  constructor(status: number, body: AppErrorBody | null) {
    super(body?.error.message ?? `请求失败 (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body?.error.code ?? 'internal';
    this.issues = body?.error.issues;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // A fetch to a dead/blackholed host can hang far longer than any user will
  // wait, leaving the UI on a spinner forever. Bound every call.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal: init?.signal ?? controller.signal,
      headers: {
        ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
        ...init?.headers,
      },
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    throw new ApiError(0, {
      error: {
        code: 'upstream_failure',
        message: aborted ? '请求超时，请稍后重试' : '网络连接失败，请检查网络后重试',
      },
    });
  } finally {
    clearTimeout(timeout);
  }

  if (response.status === 204) return undefined as T;

  const body = (await response.json().catch(() => null)) as AppErrorBody | T | null;

  if (!response.ok) {
    throw new ApiError(response.status, body as AppErrorBody | null);
  }

  return body as T;
}

export const api = {
  viewer(): Promise<Viewer> {
    return request<Viewer>('/api/viewer');
  },

  listIdeas(query: ListIdeasQuery = {}): Promise<Page<Idea>> {
    const params = new URLSearchParams();
    if (query.search) params.set('search', query.search);
    if (query.mineOnly) params.set('mineOnly', 'true');
    if (query.tags?.length) params.set('tags', query.tags.join(','));
    if (query.sort) params.set('sort', query.sort);
    params.set('limit', String(query.limit ?? 20));
    params.set('offset', String(query.offset ?? 0));

    return request<Page<Idea>>(`/api/ideas?${params.toString()}`);
  },

  createIdea(input: {
    title: string;
    content: string;
    isPublic: boolean;
    tags: string[];
  }): Promise<Idea> {
    return request<Idea>('/api/ideas', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  deleteIdea(id: string): Promise<void> {
    return request<void>(`/api/ideas/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  matchIdeas(input: {
    ranking?: 'semantic' | 'guarded-hybrid';
    ideaId?: string;
    text?: string;
    threshold?: number;
    limit?: number;
  }): Promise<{ matches: IdeaMatch[] }> {
    return request<{ matches: IdeaMatch[] }>('/api/ideas/matches', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listComments(ideaId: string): Promise<{ comments: Comment[] }> {
    return request<{ comments: Comment[] }>(
      `/api/ideas/${encodeURIComponent(ideaId)}/comments`,
    );
  },

  addComment(ideaId: string, content: string): Promise<Comment> {
    return request<Comment>(`/api/ideas/${encodeURIComponent(ideaId)}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    });
  },

  setLiked(ideaId: string, liked: boolean): Promise<void> {
    return request<void>(`/api/ideas/${encodeURIComponent(ideaId)}/like`, {
      method: 'PUT',
      body: JSON.stringify({ liked }),
    });
  },
};
