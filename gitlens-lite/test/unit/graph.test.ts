import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCommitGraph } from '../../src/git/graph';

test('buildCommitGraph 线性历史使用单车道', () => {
  const graph = buildCommitGraph([
    { sha: 'c3', parents: ['c2'] },
    { sha: 'c2', parents: ['c1'] },
    { sha: 'c1', parents: [] },
  ]);

  assert.equal(graph.laneCount, 1);
  assert.deepEqual(
    graph.rows.map(row => row.lane),
    [0, 0, 0],
  );
  assert.deepEqual(graph.rows[0]!.activeBefore, [false]);
  assert.deepEqual(graph.rows[0]!.activeAfter, [true]);
  assert.deepEqual(graph.rows[1]!.activeBefore, [true]);
  assert.deepEqual(graph.rows[2]!.activeAfter, []);
  assert.deepEqual(graph.rows[2]!.branches, []);
});

test('buildCommitGraph 合并提交分叉到第二车道', () => {
  const graph = buildCommitGraph([
    { sha: 'm', parents: ['a', 'b'] },
    { sha: 'a', parents: [] },
    { sha: 'b', parents: [] },
  ]);

  assert.equal(graph.laneCount, 2);
  assert.deepEqual(graph.rows[0]!.branches, [1]);
  assert.deepEqual(graph.rows[0]!.activeAfter, [true, true]);
  assert.deepEqual(graph.rows[1]!.lane, 0);
  assert.deepEqual(graph.rows[1]!.activeAfter, [false, true]);
  assert.deepEqual(graph.rows[2]!.lane, 1);
  assert.deepEqual(graph.rows[2]!.activeAfter, []);
});

test('buildCommitGraph 多条车道汇入同一提交', () => {
  const graph = buildCommitGraph([
    { sha: 'm', parents: ['a', 'b'] },
    { sha: 'b', parents: ['a'] },
    { sha: 'a', parents: [] },
  ]);

  assert.equal(graph.laneCount, 2);
  assert.deepEqual(graph.rows[0]!.branches, [1]);
  assert.deepEqual(graph.rows[1]!.lane, 1);
  assert.deepEqual(graph.rows[1]!.activeAfter, [true, true]);
  assert.deepEqual(graph.rows[2]!.lane, 0);
  assert.deepEqual(graph.rows[2]!.converges, [1]);
  assert.deepEqual(graph.rows[2]!.activeAfter, []);
});

test('buildCommitGraph 空历史返回基准车道', () => {
  const graph = buildCommitGraph([]);
  assert.equal(graph.laneCount, 1);
  assert.deepEqual(graph.rows, []);
});
