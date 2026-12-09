// Deterministic teaching vectors: coordinate 1 = quiet, coordinate 2 = social.
import { rankMatches } from '../src/domain/similarity.ts';
import { isVisible } from '../src/domain/visibility.ts';
import { pathToFileURL } from 'node:url';

const board = [
  ['reading', '静音阅读角', 'lin', true, [1, 0]],
  ['pods', '自习隔间', 'mei', true, [0.9, 0.1]],
  ['lunch', '组队午餐', 'rui', true, [0, 1]],
  ['draft', '我的无声工位草案', 'mei', false, [1, 0]],
].map(([id, title, authorId, isPublic, embedding]) => ({
  id, title, authorId, authorLabel: authorId, isPublic, embedding,
  content: title, tags: [], likesCount: 0, commentsCount: 0,
  createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z',
}));

export function preview(viewerId, query = [1, 0]) {
  const viewer = { id: viewerId, displayName: '', email: null };
  const visible = board.filter(idea => isVisible(idea, viewer));
  return rankMatches(query, visible, { threshold: 0.6 }).map(({ idea, similarity }) => ({
    id: idea.id, title: idea.title, score: Number(similarity.toFixed(3)),
  }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [label, viewer] of [['访客', null], ['作者 Mei', 'mei']]) {
    console.log(label + '搜索「安静自习」');
    console.table(preview(viewer));
  }
}
