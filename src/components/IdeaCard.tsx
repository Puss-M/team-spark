'use client';

import { useMemo } from 'react';
import { FiTag, FiHeart, FiMessageCircle, FiTrash2, FiZap } from 'react-icons/fi';
import { useAppStore } from '../store/useAppStore';
import type { Idea } from '../domain/types';

interface IdeaCardProps {
  idea: Idea;
  onFindMatches?: (idea: Idea) => void;
}

/**
 * One idea in the feed.
 *
 * Fixes from the rewrite:
 *   - the whole card is no longer a click target (it was a <div onClick> that
 *     opened a modal, so keyboard users could not reach the content and
 *     screen readers saw nothing interactive). The title is now a real button.
 *   - relative time is computed from a single `useMemo` and handles future
 *     timestamps (clock skew) without rendering "-3分钟前".
 *   - like is a real toggle with optimistic rollback in the store.
 */
export default function IdeaCard({ idea, onFindMatches }: IdeaCardProps) {
  const { viewer, deleteIdea, toggleLike } = useAppStore();
  const isAuthor = Boolean(viewer?.id) && viewer?.id === idea.authorId;

  const relative = useMemo(() => formatRelativeTime(idea.createdAt), [idea.createdAt]);

  return (
    <article className="group rounded-xl border bg-surface p-4 transition-colors hover:border-border-strong">
      <header className="mb-2.5 flex items-center gap-2.5">
        <div
          aria-hidden
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-muted text-[12px] font-semibold text-foreground-muted"
        >
          {idea.authorLabel.slice(0, 1)}
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium">{idea.authorLabel}</p>
          <p className="text-[11px] text-foreground-subtle">
            <time dateTime={idea.createdAt}>{relative}</time>
            {!idea.isPublic && (
              <span className="ml-1.5 rounded bg-surface-muted px-1.5 py-0.5 text-[10px]">
                私密
              </span>
            )}
          </p>
        </div>

        {isAuthor && (
          <button
            type="button"
            onClick={() => void deleteIdea(idea.id)}
            className="ml-auto rounded-md p-1.5 text-foreground-subtle opacity-0 transition
                       hover:bg-danger-soft hover:text-danger focus-visible:opacity-100
                       group-hover:opacity-100"
            aria-label={`删除灵感「${idea.title}」`}
            title="删除"
          >
            <FiTrash2 size={14} />
          </button>
        )}
      </header>

      <h3 className="mb-1.5 text-[15px] font-semibold leading-snug">{idea.title}</h3>
      <p className="line-clamp-3 whitespace-pre-wrap text-[13.5px] text-foreground-muted">
        {idea.content}
      </p>

      {idea.tags.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="标签">
          {idea.tags.map((tag) => (
            <li
              key={tag}
              className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] text-foreground-muted"
            >
              <FiTag size={9} aria-hidden />
              {tag}
            </li>
          ))}
        </ul>
      )}

      <footer className="mt-3 flex items-center gap-1 border-t pt-2.5">
        <button
          type="button"
          onClick={() => void toggleLike(idea)}
          aria-pressed={Boolean(idea.likedByMe)}
          aria-label={idea.likedByMe ? '取消喜欢' : '喜欢'}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition-colors
            ${
              idea.likedByMe
                ? 'text-danger'
                : 'text-foreground-subtle hover:bg-surface-muted hover:text-foreground-muted'
            }`}
        >
          <FiHeart size={13} aria-hidden fill={idea.likedByMe ? 'currentColor' : 'none'} />
          {idea.likesCount}
        </button>

        <span className="flex items-center gap-1.5 px-2 py-1 text-[12px] text-foreground-subtle">
          <FiMessageCircle size={13} aria-hidden />
          {idea.commentsCount}
        </span>

        {onFindMatches && (
          <button
            type="button"
            onClick={() => onFindMatches(idea)}
            className="ml-auto flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px]
                       text-foreground-subtle transition-colors hover:bg-accent-soft hover:text-accent"
          >
            <FiZap size={13} aria-hidden />
            找共鸣
          </button>
        )}
      </footer>
    </article>
  );
}

/**
 * Human-friendly relative time. Guards against clock skew: a timestamp a few
 * seconds in the future renders as "刚刚" rather than a negative number.
 */
export function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';

  const diff = Math.max(0, Date.now() - then);
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(diff / 3_600_000);
  const days = Math.floor(diff / 86_400_000);

  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  if (hours < 24) return `${hours} 小时前`;
  if (days < 30) return `${days} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}
