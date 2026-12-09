// All scoring functions operate on visible documents only. No judgments enter this module.
export interface DocumentText { id: string; text: string }

export function tokenize(text: string): string[] {
  const normalized = text.normalize('NFKC').toLowerCase();
  const latin = normalized.match(/[a-z0-9]+(?:[-_][a-z0-9]+)*/g) ?? [];
  const han = [...normalized.matchAll(new RegExp("\\p{Script=Han}+", "gu"))].flatMap(([run]) => {
    const chars = Array.from(run);
    return [...chars, ...chars.slice(1).map((c, i) => chars[i] + c)];
  });
  return [...latin, ...han];
}

export function bm25(query: string, docs: DocumentText[]): string[] {
  if (!docs.length) return [];
  const corpus = docs.map(({ id, text }) => ({ id, terms: tokenize(text) }));
  const meanLength = corpus.reduce((n, d) => n + d.terms.length, 0) / docs.length || 1;
  const scores = new Map(corpus.map(d => [d.id, 0]));
  for (const term of new Set(tokenize(query))) {
    const df = corpus.filter(doc => doc.terms.includes(term)).length;
    if (!df) continue;
    const idf = Math.log1p((docs.length - df + 0.5) / (df + 0.5));
    for (const doc of corpus) {
      const tf = doc.terms.filter(t => t === term).length;
      const norm = 1.2 * (0.25 + 0.75 * doc.terms.length / meanLength);
      scores.set(doc.id, scores.get(doc.id)! + idf * tf * 2.2 / (tf + norm));
    }
  }
  return [...scores].filter(([,s]) => s > 0).sort(([a,x],[b,y]) => y-x || a.localeCompare(b)).map(([id]) => id);
}

/** Unweighted reciprocal rank fusion, with standard k=60 fixed, not fitted. */
export function fuse(...rankings: string[][]): string[] {
  const scores = new Map<string, number>();
  for (const ranking of rankings) {
    [...new Set(ranking)].forEach((id, i) => scores.set(id, (scores.get(id) ?? 0) + 1 / (61+i)));
  }
  return [...scores].sort(([a,x],[b,y]) => y-x || a.localeCompare(b)).map(([id]) => id);
}

export function score(ids: string[], relevant: string[]) {
  const top = ids.slice(0, 3);
  const first = top.findIndex(id => relevant.includes(id));
  return { hit: first === 0 ? 1 : 0, rr: first < 0 ? 0 : 1/(first+1) };
}
