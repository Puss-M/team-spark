'use client';

/**
 * Client-side UI state only.
 *
 * Deliberately thin: identity comes from the server (`/api/viewer`), data comes
 * from the API, and there is no vector maths in here. The previous store owned
 * a second copy of cosine similarity, a localStorage "author", and a full
 * O(n²) scan over every embedding on the main thread — all of that now lives
 * behind the repository/RPC boundary.
 */
import { create } from 'zustand';
import { api, ApiError } from '../lib/api-client';
import type { Idea, IdeaMatch, ListIdeasQuery, Viewer, SortOrder } from '../domain/types';

export type FeedMode = 'all' | 'mine';

interface AppState {
  viewer: Viewer | null;
  viewerLoaded: boolean;
  loadViewer: () => Promise<void>;
  signOut: () => Promise<void>;

  ideas: Idea[];
  isLoading: boolean;
  loadError: string | null;
  hasMore: boolean;

  feedMode: FeedMode;
  sortBy: SortOrder;
  search: string;
  selectedTags: string[];

  setFeedMode: (mode: FeedMode) => void;
  setSortBy: (sort: SortOrder) => void;
  setSearch: (q: string) => void;
  setSelectedTags: (tags: string[]) => void;
  fetchIdeas: (opts?: { append?: boolean }) => Promise<void>;

  createIdea: (input: {
    title: string;
    content: string;
    isPublic: boolean;
    tags: string[];
  }) => Promise<Idea>;

  deleteIdea: (id: string) => Promise<void>;
  toggleLike: (idea: Idea) => Promise<void>;

  // Semantic match panel
  matches: IdeaMatch[];
  matchesLoading: boolean;
  matchSource: Idea | null;
  findMatchesForText: (text: string) => Promise<void>;
  findMatchesForIdea: (idea: Idea) => Promise<void>;
  clearMatches: () => void;
}

const PAGE_SIZE = 20;

function toQuery(state: AppState, offset: number): ListIdeasQuery {
  return {
    search: state.search.trim() || undefined,
    mineOnly: state.feedMode === 'mine' && Boolean(state.viewer?.id),
    tags: state.selectedTags.length ? state.selectedTags : undefined,
    sort: state.sortBy,
    limit: PAGE_SIZE,
    offset,
  };
}

export const useAppStore = create<AppState>((set, get) => ({
  viewer: null,
  viewerLoaded: false,
  loadViewer: async () => {
    try {
      const viewer = await api.viewer();
      set({ viewer, viewerLoaded: true });
    } catch {
      // A guest is a valid state; only a real transport failure lands here.
      set({ viewer: { id: null, displayName: '访客', email: null }, viewerLoaded: true });
    }
  },
  signOut: async () => {
    await fetch('/auth/signout', { method: 'POST' });
    set({ viewer: { id: null, displayName: '访客', email: null }, ideas: [], matches: [] });
  },

  ideas: [],
  isLoading: false,
  loadError: null,
  hasMore: false,

  feedMode: 'all',
  sortBy: 'latest',
  search: '',
  selectedTags: [],

  setFeedMode: (feedMode) => {
    set({ feedMode });
    void get().fetchIdeas();
  },
  setSortBy: (sortBy) => {
    set({ sortBy });
    void get().fetchIdeas();
  },
  setSearch: (search) => set({ search }),
  setSelectedTags: (selectedTags) => {
    set({ selectedTags });
    void get().fetchIdeas();
  },

  fetchIdeas: async ({ append = false } = {}) => {
    const state = get();
    const offset = append ? state.ideas.length : 0;
    set({ isLoading: true, ...(append ? {} : { loadError: null }) });

    try {
      const page = await api.listIdeas(toQuery(state, offset));
      set({
        ideas: append ? [...state.ideas, ...page.items] : page.items,
        hasMore: page.hasMore,
        isLoading: false,
      });
    } catch (error) {
      set({
        isLoading: false,
        loadError:
          error instanceof ApiError ? error.message : '加载灵感失败，请稍后重试',
      });
    }
  },

  createIdea: async (input) => {
    const idea = await api.createIdea(input);
    // Prepend without refetching: the server already returned the canonical row.
    set((state) => ({ ideas: [idea, ...state.ideas] }));
    return idea;
  },

  deleteIdea: async (id) => {
    const previous = get().ideas;
    set({ ideas: previous.filter((i) => i.id !== id) });
    try {
      await api.deleteIdea(id);
    } catch (error) {
      set({ ideas: previous }); // roll back the optimistic removal
      throw error;
    }
  },

  toggleLike: async (idea) => {
    const nextLiked = !idea.likedByMe;
    const delta = nextLiked ? 1 : -1;

    set((state) => ({
      ideas: state.ideas.map((i) =>
        i.id === idea.id
          ? { ...i, likedByMe: nextLiked, likesCount: Math.max(0, i.likesCount + delta) }
          : i,
      ),
    }));

    try {
      await api.setLiked(idea.id, nextLiked);
    } catch (error) {
      // Revert; do not leave the heart filled when the server rejected it.
      set((state) => ({
        ideas: state.ideas.map((i) =>
          i.id === idea.id
            ? { ...i, likedByMe: idea.likedByMe, likesCount: idea.likesCount }
            : i,
        ),
      }));
      throw error;
    }
  },

  matches: [],
  matchesLoading: false,
  matchSource: null,

  findMatchesForText: async (text) => {
    if (text.trim().length < 8) {
      set({ matches: [], matchSource: null });
      return;
    }
    set({ matchesLoading: true });
    try {
      const { matches } = await api.matchIdeas({ text, threshold: 0.45, limit: 5 });
      set({ matches, matchesLoading: false, matchSource: null });
    } catch {
      set({ matchesLoading: false });
    }
  },

  findMatchesForIdea: async (idea) => {
    set({ matchesLoading: true, matchSource: idea });
    try {
      const { matches } = await api.matchIdeas({ ideaId: idea.id, threshold: 0.45, limit: 5 });
      set({ matches, matchesLoading: false });
    } catch {
      set({ matches: [], matchesLoading: false });
    }
  },

  clearMatches: () => set({ matches: [], matchSource: null }),
}));
