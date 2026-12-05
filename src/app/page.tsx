'use client';

import { useEffect } from 'react';
import Navigation from '../components/Navigation';
import IdeasFeed from '../components/IdeasFeed';
import IdeaInput from '../components/IdeaInput';
import MatchIdeasModal from '../components/MatchIdeasModal';
import { useAppStore } from '../store/useAppStore';

/**
 * App shell.
 *
 * Layout fix: the original was `<div className="flex h-screen">` with fixed
 * 256/384px side rails and no breakpoints — unusable below ~900px wide. Here the
 * two rails collapse into a stacked column on small screens, and the compose
 * box moves below the feed instead of off-screen.
 */
export default function Home() {
  const loadViewer = useAppStore((s) => s.loadViewer);

  useEffect(() => {
    void loadViewer();
  }, [loadViewer]);

  return (
    <div className="flex min-h-screen flex-col lg:h-screen lg:flex-row lg:overflow-hidden">
      <div className="order-1 shrink-0 border-b bg-background lg:w-60 lg:border-b-0 lg:border-r">
        <Navigation />
      </div>

      <main className="order-3 min-h-0 flex-1 overflow-y-auto scroll-pane lg:order-2">
        <IdeasFeed />
      </main>

      <div className="order-2 shrink-0 border-b bg-background lg:order-3 lg:w-88 lg:border-b-0 lg:border-l">
        <div className="lg:h-full">
          <IdeaInput />
        </div>
      </div>

      <MatchIdeasModal />
    </div>
  );
}
