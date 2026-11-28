import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveStagedChanges } from '../../src/git/staged';

test('resolveStagedChanges 将 git 失败与空暂存区分开', () => {
  const failed = resolveStagedChanges(
    { ok: false, stdout: '', stderr: 'fatal: not a git repository', code: 128 },
    { ok: false, stdout: '' },
    { ok: false, stdout: '' },
    undefined,
  );
  assert.equal(failed.ok, false);
  assert.match(failed.ok ? '' : failed.message, /not a git repository/);

  const empty = resolveStagedChanges({ ok: true, stdout: '' }, { ok: true, stdout: '' }, { ok: true, stdout: '' }, 'main');
  assert.equal(empty.ok, true);
  assert.equal(empty.ok ? empty.changes : 'unexpected', undefined);
});

test('resolveStagedChanges 在没有 stderr 时回退到退出码', () => {
  const failed = resolveStagedChanges({ ok: false, stdout: '', code: 128 }, { ok: true, stdout: '' }, { ok: true, stdout: '' }, undefined);
  assert.equal(failed.ok, false);
  assert.match(failed.ok ? '' : failed.message, /128/);
});

test('resolveStagedChanges 解析暂存文件、统计与补丁', () => {
  const result = resolveStagedChanges(
    { ok: true, stdout: 'a.ts\0b.ts\0' },
    { ok: true, stdout: ' 2 files changed, 3 insertions(+)\n' },
    { ok: true, stdout: 'diff --git a/a.ts b/a.ts\n' },
    'main',
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.changes : undefined, {
    files: ['a.ts', 'b.ts'],
    stat: '2 files changed, 3 insertions(+)',
    patch: 'diff --git a/a.ts b/a.ts\n',
    branch: 'main',
  });
});

test('resolveStagedChanges 容忍统计与补丁命令失败', () => {
  const result = resolveStagedChanges(
    { ok: true, stdout: 'a.ts\0' },
    { ok: false, stdout: '', stderr: 'timeout' },
    { ok: false, stdout: '', stderr: 'timeout' },
    undefined,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(result.ok ? result.changes : undefined, { files: ['a.ts'], stat: '', patch: '', branch: undefined });
});