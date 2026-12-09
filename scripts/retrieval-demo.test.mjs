import assert from 'node:assert/strict';
import test from 'node:test';
import { preview } from './retrieval-demo.mjs';

test('quiet query ranks the two public study proposals by relevance', () => {
  assert.deepEqual(preview(null).map(row => row.id), ['reading', 'pods']);
});
test('an author also sees their matching draft', () => {
  assert.deepEqual(preview('mei').map(row => row.id), ['draft', 'reading', 'pods']);
});
test('changing the query changes the winning idea', () => {
  assert.deepEqual(preview(null, [0, 1]).map(row => row.id), ['lunch']);
});
