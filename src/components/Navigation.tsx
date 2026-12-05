'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import {
  FiSearch,
  FiTrendingUp,
  FiClock,
  FiUser,
  FiGlobe,
  FiLogOut,
  FiLogIn,
} from 'react-icons/fi';
import { useAppStore } from '../store/useAppStore';

/**
 * Left rail: identity, feed scope, sort order, search.
 *
 * Replaces the old Navigation, which was ~40% hardcoded placeholder UI
 * ("# 产品设计组", "# 市场营销制暴") with no data behind it. Everything here
 * drives real state.
 */
export default function Navigation() {
  const {
    viewer,
    feedMode,
    setFeedMode,
    sortBy,
    setSortBy,
    search,
    setSearch,
    fetchIdeas,
    signOut,
  } = useAppStore();

  const isSignedIn = Boolean(viewer?.id);

  // Debounce the search box so typing doesn't fire a request per keystroke.
  useEffect(() => {
    const handle = setTimeout(() => {
      void fetchIdeas();
    }, 350);
    return () => clearTimeout(handle);
  }, [search, fetchIdeas]);

  return (
    <aside className="flex h-full flex-col gap-6 p-4">
      <div className="flex items-center gap-2.5">
        <div
          aria-hidden
          className="grid h-8 w-8 place-items-center rounded-lg bg-accent text-sm font-semibold text-white"
        >
          火
        </div>
        <div>
          <h1 className="text-[15px] font-semibold leading-tight tracking-tight">Team Spark</h1>
          <p className="text-[11px] leading-tight text-foreground-subtle">团队灵感共鸣</p>
        </div>
      </div>

      <div className="relative">
        <FiSearch
          aria-hidden
          className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle"
          size={15}
        />
        <label htmlFor="feed-search" className="sr-only">
          搜索灵感
        </label>
        <input
          id="feed-search"
          type="search"
          placeholder="搜索标题、内容或标签"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full rounded-lg border bg-surface py-2 pl-9 pr-3 text-[13px]
                     placeholder:text-foreground-subtle focus:border-accent-ring focus:outline-none"
        />
      </div>

      <nav className="flex flex-col gap-5" aria-label="浏览">
        <section>
          <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-foreground-subtle">
            范围
          </h2>
          <ul className="flex flex-col gap-0.5">
            <li>
              <button
                type="button"
                onClick={() => setFeedMode('all')}
                aria-current={feedMode === 'all' ? 'page' : undefined}
                className={navItemClass(feedMode === 'all')}
              >
                <FiGlobe size={15} aria-hidden />
                灵感广场
              </button>
            </li>
            <li>
              <button
                type="button"
                onClick={() => setFeedMode('mine')}
                disabled={!isSignedIn}
                title={isSignedIn ? undefined : '登录后可用'}
                aria-current={feedMode === 'mine' ? 'page' : undefined}
                className={`${navItemClass(feedMode === 'mine')} disabled:cursor-not-allowed disabled:opacity-40`}
              >
                <FiUser size={15} aria-hidden />
                我的灵感
              </button>
            </li>
          </ul>
        </section>

        <section>
          <h2 className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider text-foreground-subtle">
            排序
          </h2>
          <div className="flex gap-1.5 px-1" role="group" aria-label="排序方式">
            <button
              type="button"
              onClick={() => setSortBy('latest')}
              aria-pressed={sortBy === 'latest'}
              className={pillClass(sortBy === 'latest')}
            >
              <FiClock size={13} aria-hidden />
              最新
            </button>
            <button
              type="button"
              onClick={() => setSortBy('popular')}
              aria-pressed={sortBy === 'popular'}
              className={pillClass(sortBy === 'popular')}
            >
              <FiTrendingUp size={13} aria-hidden />
              热门
            </button>
          </div>
        </section>
      </nav>

      <div className="mt-auto border-t pt-3">
        {viewer === null ? (
          <div className="h-9 animate-pulse rounded-md bg-surface-muted" aria-hidden />
        ) : isSignedIn ? (
          <div className="flex items-center gap-2">
            <div
              aria-hidden
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent"
            >
              {viewer.displayName.slice(0, 1)}
            </div>
            <span className="min-w-0 flex-1 truncate text-[13px]" title={viewer.displayName}>
              {viewer.displayName}
            </span>
            <button
              type="button"
              onClick={() => void signOut()}
              className="rounded-md p-1.5 text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground"
              title="退出登录"
              aria-label="退出登录"
            >
              <FiLogOut size={14} />
            </button>
          </div>
        ) : (
          <Link
            href="/login"
            className="flex items-center justify-center gap-1.5 rounded-lg border bg-surface
                       py-2 text-[13px] font-medium transition-colors hover:bg-surface-muted"
          >
            <FiLogIn size={14} aria-hidden />
            登录
          </Link>
        )}
      </div>
    </aside>
  );
}

function navItemClass(active: boolean): string {
  return [
    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
    active
      ? 'bg-accent-soft text-accent'
      : 'text-foreground-muted hover:bg-surface-muted hover:text-foreground',
  ].join(' ');
}

function pillClass(active: boolean): string {
  return [
    'flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
    active
      ? 'bg-surface text-foreground shadow-sm ring-1 ring-border'
      : 'text-foreground-muted hover:text-foreground',
  ].join(' ');
}
