import { describe, expect, it } from 'vitest';
import { bm25, fuse, score, tokenize } from '../../../benchmarks/rankers';

describe('offline retrieval benchmark', () => {
  it('keeps normalized ticket IDs whole and indexes Han bi-grams', () => {
    expect(tokenize('ＫＩＴ-204 自习')).toEqual(['kit-204', '自', '习', '自习']);
  });
  it('does not invent BM25 matches when there is no lexical evidence', () => {
    expect(bm25('water', [{id:'x',text:'food'}])).toEqual([]);
    expect(bm25('water', [])).toEqual([]);
  });
  it('uses corpus-level rarity and matches the entire identifier', () => {
    expect(bm25('KIT-240', [{id:'a',text:'KIT-204 camera'}, {id:'b',text:'KIT-240 camera'}])).toEqual(['b']);
  });
  it('deduplicates fusion input and rewards agreement', () => {
    expect(fuse(['a','b','b'], ['b','c'])).toEqual(['b','a','c']);
  });
  it('truncates reciprocal rank at three and scores abstentions as misses', () => {
    expect(score(['w','x','y','z'], ['z'])).toEqual({hit:0,rr:0});
    expect(score(['x','y'], ['y'])).toEqual({hit:0,rr:0.5});
    expect(score([], ['anything'])).toEqual({hit:0,rr:0});
  });
});

import {guard} from '../hybridRanking';
describe('literal guard', () => {
  const docs = [{id:'x',text:'PASS-4020 预算清单'}, {id:'y',text:'PASS-402 搬迁预算清单'}];
  it('does not treat a ticket prefix as an identifier match', () => {
    expect(guard('ＰＡＳＳ-402',docs,['x','y'])).toEqual(['y','x']);
  });
  it('protects a unique Chinese phrase but not an ambiguous one', () => {
    expect(guard('搬迁预算',docs,['x','y'])).toEqual(['y','x']);
    expect(guard('预算清单',docs,['x','y'])).toEqual(['x','y']);
  });
  it('never introduces missing candidates or alters a paraphrase', () => {
    expect(guard('PASS-402',docs,['x'])).toEqual(['x']);
    expect(guard('where to sit',docs,['x','y'])).toEqual(['x','y']);
  });
});
