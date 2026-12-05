'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { FiLock, FiUnlock, FiSend, FiZap } from 'react-icons/fi';
import { useAppStore } from '../store/useAppStore';
import { ApiError } from '../lib/api-client';
import { MAX_CONTENT, MAX_TAGS, MAX_TITLE } from '../domain/schemas';

/**
 * Compose box.
 *
 * Differences from the original:
 *   - identity is the server session, not a text field the user retypes
 *   - guests are told plainly that they are posting anonymously, instead of the
 *     "私密" radio silently doing nothing (it used to insert `is_public: false`
 *     for an anonymous author, which the DB now rejects)
 *   - the semantic match panel updates as you type (debounced), instead of only
 *     appearing *after* you submit — which was too late to be useful
 *   - real character limits, disabled state while submitting, and an inline
 *     error instead of `alert()`
 */
export default function IdeaInput() {
  const { viewer, createIdea, matches, matchesLoading, findMatchesForText, clearMatches } =
    useAppStore();

  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [tags, setTags] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justPosted, setJustPosted] = useState(false);

  const isGuest = !viewer?.id;
  const canSubmit = title.trim().length > 0 && content.trim().length > 0 && !submitting;

  // Extract #hashtags from the body, mirroring what the old UI advertised.
  const handleContentChange = (value: string) => {
    setContent(value);
    const found = value.match(/#[\w\u4e00-\u9fa5]+/g) ?? [];
    const cleaned = Array.from(
      new Set(found.map((t) => t.slice(1).toLowerCase()).filter(Boolean)),
    ).slice(0, MAX_TAGS);
    setTags(cleaned);
  };

  // Debounced live matching against what is currently typed.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const body = `${title} ${content}`.trim();
    if (body.length < 8) {
      clearMatches();
      return;
    }
    debounceRef.current = setTimeout(() => {
      void findMatchesForText(body);
    }, 600);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [title, content, findMatchesForText, clearMatches]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!canSubmit) return;

      setSubmitting(true);
      setError(null);
      try {
        await createIdea({ title, content, isPublic, tags });
        setTitle('');
        setContent('');
        setTags([]);
        clearMatches();
        setJustPosted(true);
        setTimeout(() => setJustPosted(false), 2500);
      } catch (err) {
        setError(
          err instanceof ApiError ? err.message : '发布失败，请稍后重试',
        );
      } finally {
        setSubmitting(false);
      }
    },
    [canSubmit, createIdea, title, content, isPublic, tags, clearMatches],
  );

  return (
    <div className="flex h-full flex-col">
      <form onSubmit={handleSubmit} className="flex flex-1 flex-col gap-3 p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[14px] font-semibold">记录灵感</h2>
          <span className="text-[11px] text-foreground-subtle">
            {isGuest ? '以访客身份发布' : `以 ${viewer?.displayName} 发布`}
          </span>
        </div>

        {isGuest && (
          <p className="rounded-lg bg-accent-soft px-3 py-2 text-[11.5px] leading-relaxed text-accent">
            未登录也可以发表公开灵感。
            <Link href="/login" className="underline underline-offset-2 hover:no-underline">
              登录
            </Link>
            后可以发布私密灵感并管理自己的内容。
          </p>
        )}

        <div>
          <label htmlFor="idea-title" className="sr-only">
            标题
          </label>
          <input
            id="idea-title"
            type="text"
            placeholder="一句话概括你的想法"
            maxLength={MAX_TITLE}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full rounded-lg border bg-surface px-3 py-2 text-[14px] font-medium
                       placeholder:font-normal placeholder:text-foreground-subtle
                       focus:border-accent-ring focus:outline-none"
          />
        </div>

        <div className="flex min-h-0 flex-1 flex-col">
          <label htmlFor="idea-content" className="sr-only">
            内容
          </label>
          <textarea
            id="idea-content"
            placeholder="展开说说。支持 #标签……"
            maxLength={MAX_CONTENT}
            value={content}
            onChange={(e) => handleContentChange(e.target.value)}
            className="flex-1 resize-none rounded-lg border bg-surface px-3 py-2 text-[13.5px]
                       leading-relaxed placeholder:text-foreground-subtle
                       focus:border-accent-ring focus:outline-none"
          />
          <div className="mt-1 flex items-center justify-between text-[11px] text-foreground-subtle">
            <div className="flex flex-wrap gap-1">
              {tags.map((tag) => (
                <span key={tag} className="rounded-full bg-surface-muted px-1.5 py-0.5">
                  #{tag}
                </span>
              ))}
            </div>
            <span aria-live="polite">
              {content.length}/{MAX_CONTENT}
            </span>
          </div>
        </div>

        <fieldset className="flex items-center gap-3">
          <legend className="sr-only">可见性</legend>
          <label
            className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] transition-colors ${
              isPublic ? 'border-accent-ring bg-accent-soft text-accent' : 'text-foreground-muted'
            }`}
          >
            <input
              type="radio"
              name="visibility"
              checked={isPublic}
              onChange={() => setIsPublic(true)}
              className="sr-only"
            />
            <FiUnlock size={12} aria-hidden />
            公开
          </label>

          <label
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] transition-colors ${
              !isPublic
                ? 'border-accent-ring bg-accent-soft text-accent'
                : 'text-foreground-muted'
            } ${isGuest ? 'cursor-not-allowed opacity-40' : 'cursor-pointer'}`}
            title={isGuest ? '登录后才能发布私密灵感' : undefined}
          >
            <input
              type="radio"
              name="visibility"
              checked={!isPublic}
              disabled={isGuest}
              onChange={() => setIsPublic(false)}
              className="sr-only"
            />
            <FiLock size={12} aria-hidden />
            私密
          </label>
        </fieldset>

        {error && (
          <p role="alert" className="rounded-md bg-danger-soft px-2.5 py-1.5 text-[12px] text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!canSubmit}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-accent py-2
                     text-[13px] font-medium text-white transition-colors
                     hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
        >
          {submitting ? '发布中…' : '发布'}
          {!submitting && <FiSend size={13} aria-hidden />}
        </button>

        {justPosted && (
          <p role="status" className="text-center text-[12px] text-accent">
            已发布
          </p>
        )}
      </form>

      {/* Live semantic matches */}
      <div className="border-t p-4">
        <div className="mb-2 flex items-center gap-1.5 text-[11.5px] font-medium text-foreground-subtle">
          <FiZap size={12} aria-hidden />
          共鸣
          {matchesLoading && <span className="animate-pulse">· 检索中</span>}
        </div>

        {matches.length === 0 ? (
          <p className="text-[11.5px] leading-relaxed text-foreground-subtle">
            开始输入后，这里会显示团队里语义相近的旧想法。
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5" aria-label="相似灵感">
            {matches.map(({ idea, similarity }) => (
              <li
                key={idea.id}
                className="rounded-lg border bg-surface p-2.5 text-[12px] leading-snug"
              >
                <p className="line-clamp-1 font-medium">{idea.title}</p>
                <p className="mt-0.5 text-[11px] text-foreground-subtle">
                  {idea.authorLabel} · 相似度 {Math.round(similarity * 100)}%
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
