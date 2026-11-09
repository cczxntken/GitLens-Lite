import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeGraphLayout } from '../../src/git/graphLayout';

test('线性历史保持单泳道', () => {
  const layout = computeGraphLayout([
    { sha: 'c', parents: ['b'] },
    { sha: 'b', parents: ['a'] },
    { sha: 'a', parents: [] },
  ]);

  assert.equal(layout.laneCount, 1);
  assert.deepEqual(
    layout.rows.map(row => row.lane),
    [0, 0, 0],
  );
  assert.deepEqual(layout.rows[0]!.passThrough, []);
  assert.deepEqual(layout.rows[1]!.edges, [{ lane: 0 }]);
});

test('合并提交分配第二条泳道并在共同祖先处汇合', () => {
  const layout = computeGraphLayout([
    { sha: 'a', parents: ['b', 'c'] },
    { sha: 'b', parents: ['d'] },
    { sha: 'c', parents: ['d'] },
    { sha: 'd', parents: [] },
  ]);

  assert.equal(layout.rows[0]!.lane, 0);
  assert.deepEqual(layout.rows[0]!.edges, [{ lane: 0 }, { lane: 1 }]);
  assert.deepEqual(layout.rows[1]!.passThrough, [1]);
  assert.equal(layout.rows[2]!.lane, 1);
  assert.deepEqual(layout.rows[2]!.edges, [{ lane: 0 }]);
  assert.deepEqual(layout.rows[2]!.passThrough, [0]);
  assert.equal(layout.rows[3]!.lane, 0);
  assert.equal(layout.rows[3]!.laneCount, 1);
});

test('两个独立分支各自占用泳道', () => {
  const layout = computeGraphLayout([
    { sha: 'a1', parents: ['a0'] },
    { sha: 'b1', parents: ['b0'] },
    { sha: 'a0', parents: [] },
    { sha: 'b0', parents: [] },
  ]);

  assert.deepEqual(
    layout.rows.map(row => row.lane),
    [0, 1, 0, 1],
  );
  assert.equal(layout.laneCount, 2);
});
