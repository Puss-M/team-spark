import { readFileSync } from 'node:fs';
import { createStubEmbedder } from '../src/lib/ai/stubEmbedder';
import { buildIdeaEmbeddingText } from '../src/lib/ai/text';
import { rankMatches } from '../src/domain/similarity';
import { isVisible } from '../src/domain/visibility';
import { bm25, fuse, guard, score } from './rankers';

type Pool = {
  documents: [string, string, string, string?][];
  queries: [string, string, string, string|null, string[]][];
};
const pool: Pool = JSON.parse(readFileSync(new URL(process.argv.includes('--heldout') ? './workplace-heldout.json' : './workplace.json', import.meta.url), 'utf8'));
const modelDirectory = process.env.TEAM_SPARK_LOCAL_MODELS;
const variant = modelDirectory ? 'minilm' : 'hash';
const embedder = await (async () => {
  if (!modelDirectory) return createStubEmbedder();
  const { env } = await import('@xenova/transformers');
  env.allowRemoteModels = false;
  env.localModelPath = modelDirectory;
  const { getEmbedder } = await import('../src/lib/ai/embedder');
  return getEmbedder();
})();
const docs = await Promise.all(pool.documents.map(async ([id, title, content, owner]) => {
  const text = buildIdeaEmbeddingText({title,content,tags:[]});
  return { id, title, content, text, authorId: owner ?? 'team', isPublic: !owner,
    authorLabel: owner ?? 'team', tags: [], likesCount: 0, commentsCount: 0,
    createdAt: '2025-01-01', updatedAt: '2025-01-01', embedding: await embedder.embed(text) };
}));
const rows = [];
for (const [id, group, query, viewerId, judgments] of pool.queries) {
  const visible = docs.filter(doc => isVisible(doc, { id: viewerId, email: null, displayName: '' }));
  if (!judgments.length || !judgments.every(gold => visible.some(doc => doc.id === gold))) {
    throw new Error('Judgment missing from visible pool: ' + id);
  }
  const lexical = bm25(query,visible);
  const vector = rankMatches(await embedder.embed(query),visible,{threshold:Number.EPSILON,limit:visible.length})
    .map(result=>result.idea.id);
  const hybrid = fuse(lexical,vector);
  for (const [method, ids] of Object.entries({bm25:lexical,[variant]:vector,rrf:hybrid, guarded:guard(query,visible,hybrid)})) {
    rows.push({id,group,method,top3:ids.slice(0,3),...score(ids,judgments)});
  }
}
for (const group of ['all', ...new Set(rows.map(r=>r.group))]) {
  for (const method of ['bm25',variant,'rrf','guarded']) {
    const part = rows.filter(r=>(group==='all'||r.group===group)&&r.method===method);
    const mean = (key: 'hit'|'rr') => (part.reduce((s,r)=>s+r[key],0)/part.length).toFixed(3);
    console.log([group,method,'n='+part.length,'Hit@1='+mean('hit'),'MRR@3='+mean('rr')].join('\t'));
  }
}
for (const row of rows) console.log([row.id,row.method,row.top3.join(',') || '(none)'].join('\t'));
