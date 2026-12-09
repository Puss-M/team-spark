import type { Idea, Viewer } from './types';

/** Shared public board plus each author's own drafts; not an organisation ACL. */
export function isVisible(idea: Idea, viewer: Viewer): boolean {
  return idea.isPublic || (viewer.id !== null && idea.authorId === viewer.id);
}
