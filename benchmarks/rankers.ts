export { bm25, fuse, tokenize, guard } from '../src/domain/hybridRanking';

export function score(ids: string[], relevant: string[]) {
  const top = ids.slice(0, 3);
  const first = top.findIndex(id => relevant.includes(id));
  return { hit: first === 0 ? 1 : 0, rr: first < 0 ? 0 : 1/(first+1) };
}
