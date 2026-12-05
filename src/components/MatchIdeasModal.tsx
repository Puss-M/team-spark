'use client';

import { useEffect, useRef } from 'react';
import { FiX, FiZap } from 'react-icons/fi';
import { useAppStore } from '../store/useAppStore';

/**
 * Semantic-neighbour dialog, opened from a card's "找共鸣" action.
 *
 * Uses the native <dialog> element with showModal(), which gives us focus
 * trapping, Esc-to-close, inert background and a ::backdrop for free. The
 * previous version was a <div className="fixed inset-0"> with none of that:
 * keyboard and screen-reader users could tab straight into the page behind it.
 */
export default function MatchIdeasModal() {
  const { matchSource, matches, matchesLoading, clearMatches } = useAppStore();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const open = matchSource !== null;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!matchSource) return null;

  return (
    <dialog
      ref={dialogRef}
      onClose={clearMatches}
      onClick={(e) => {
        // Click on the backdrop (the dialog element itself, not its content).
        if (e.target === dialogRef.current) clearMatches();
      }}
      className="w-full max-w-lg rounded-2xl border bg-surface p-0 text-foreground
                 backdrop:bg-black/40 open:shadow-xl"
      aria-labelledby="match-dialog-title"
    >
      <div className="flex items-start justify-between gap-3 border-b p-4">
        <div className="min-w-0">
          <h2 id="match-dialog-title" className="flex items-center gap-1.5 text-[14px] font-semibold">
            <FiZap size={14} aria-hidden className="text-accent" />
            与「{matchSource.title}」共鸣的想法
          </h2>
          <p className="mt-0.5 text-[11.5px] text-foreground-subtle">
            {matchesLoading
              ? '正在检索…'
              : `找到 ${matches.length} 个语义相近的灵感`}
          </p>
        </div>
        <button
          type="button"
          onClick={clearMatches}
          className="rounded-md p-1.5 text-foreground-subtle transition-colors hover:bg-surface-muted hover:text-foreground"
          aria-label="关闭"
        >
          <FiX size={15} />
        </button>
      </div>

      <div className="max-h-[60vh] overflow-y-auto p-4 scroll-pane">
        {!matchesLoading && matches.length === 0 ? (
          <p className="py-6 text-center text-[12.5px] text-foreground-subtle">
            暂时没有找到相近的想法。
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {matches.map(({ idea, similarity }) => (
              <li key={idea.id} className="rounded-lg border bg-surface-muted/50 p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="truncate text-[13px] font-medium">{idea.title}</p>
                  <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] text-accent">
                    {Math.round(similarity * 100)}%
                  </span>
                </div>
                <p className="line-clamp-2 text-[12px] text-foreground-muted">{idea.content}</p>
                <p className="mt-1.5 text-[11px] text-foreground-subtle">by {idea.authorLabel}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </dialog>
  );
}
