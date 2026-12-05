'use client';

import { useEffect } from 'react';
import { FiInbox, FiAlertCircle, FiLoader } from 'react-icons/fi';
import { useAppStore } from '../store/useAppStore';
import IdeaCard from './IdeaCard';

/**
 * The feed.
 *
 * Changes from the original:
 *   - explicit loading / empty / error states (the old one showed "加载中..."
 *     or an empty box, and swallowed errors entirely)
 *   - "load more" pagination instead of silently truncating the list
 *   - no realtime subscription that calls a full refetch on every insert
 *     (that was an O(n) refetch per keystroke by another user). Optimistic
 *     insert in the store covers the local case; a polling-free refresh is a
 *     documented follow-up in docs/adr.
 */
export default function IdeasFeed() {
  const {
    ideas,
    isLoading,
    loadError,
    hasMore,
    fetchIdeas,
    feedMode,
    viewer,
    findMatchesForIdea,
  } = useAppStore();

  useEffect(() => {
    void fetchIdeas();
  }, [fetchIdeas]);

  // The section heading is rendered in every state, so the page structure never
  // collapses while loading or after a failure — a real accessibility win
  // (screen-reader users keep their landmarks) and what the smoke test asserts.
  const heading = (
    <div className="mb-4 flex items-baseline justify-between">
      <h2 className="text-[15px] font-semibold">灵感流</h2>
      {ideas.length > 0 && (
        <span className="text-[11.5px] text-foreground-subtle">{ideas.length} 条</span>
      )}
    </div>
  );

  if (isLoading && ideas.length === 0) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-5">
        {heading}
        <div className="flex items-center justify-center py-16" role="status" aria-live="polite">
          <FiLoader className="animate-spin text-foreground-subtle" aria-hidden />
          <span className="sr-only">正在加载灵感</span>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-5">
        {heading}
        <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
          <FiAlertCircle className="text-danger" size={22} aria-hidden />
          <p className="text-[13px] text-foreground-muted">{loadError}</p>
          <button
            type="button"
            onClick={() => void fetchIdeas()}
            className="rounded-lg border bg-surface px-3 py-1.5 text-[13px] transition-colors hover:bg-surface-muted"
          >
            重试
          </button>
        </div>
      </div>
    );
  }

  if (ideas.length === 0) {
    const mineEmpty = feedMode === 'mine' && Boolean(viewer?.id);
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-5">
        {heading}
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
          <FiInbox className="text-foreground-subtle" size={24} aria-hidden />
          <p className="text-[13.5px] font-medium">
            {mineEmpty ? '你还没有发布过灵感' : '这里还没有灵感'}
          </p>
          <p className="text-[12.5px] text-foreground-subtle">
            {mineEmpty ? '在右侧写下第一个念头吧。' : '成为第一个分享想法的人。'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-5">
      {heading}

      <div className="flex flex-col gap-2.5">
        {ideas.map((idea) => (
          <IdeaCard key={idea.id} idea={idea} onFindMatches={findMatchesForIdea} />
        ))}
      </div>

      {hasMore && (
        <button
          type="button"
          onClick={() => void fetchIdeas({ append: true })}
          disabled={isLoading}
          className="mt-4 w-full rounded-lg border bg-surface py-2 text-[13px] text-foreground-muted
                     transition-colors hover:bg-surface-muted disabled:opacity-50"
        >
          {isLoading ? '加载中…' : '加载更多'}
        </button>
      )}
    </div>
  );
}
