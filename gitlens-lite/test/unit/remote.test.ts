import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebRemote, getWebRemote, parseRemoteUrl } from '../../src/git/remote';

test('parseRemoteUrl 支持 scp、ssh 与 https 形式', () => {
  assert.deepEqual(parseRemoteUrl('git@github.com:owner/repo.git'), {
    host: 'github.com',
    path: 'owner/repo',
    baseUrl: 'https://github.com/owner/repo',
    kind: 'github',
  });
  assert.deepEqual(parseRemoteUrl('ssh://git@gitlab.example.com/group/sub/repo.git'), {
    host: 'gitlab.example.com',
    path: 'group/sub/repo',
    baseUrl: 'https://gitlab.example.com/group/sub/repo',
    kind: 'gitlab',
  });
  assert.equal(parseRemoteUrl('https://user@bitbucket.org/owner/repo.git')?.kind, 'bitbucket');
  assert.equal(parseRemoteUrl('not-a-url'), undefined);
});

test('WebRemote 生成提交、分支与文件链接', () => {
  const github = createWebRemote(parseRemoteUrl('git@github.com:owner/repo.git')!);
  assert.equal(github.commitUrl('abc'), 'https://github.com/owner/repo/commit/abc');
  assert.equal(github.fileUrl('abc', 'src/a b.ts', 3, 5), 'https://github.com/owner/repo/blob/abc/src/a%20b.ts#L3-L5');
  assert.equal(github.branchUrl('feature/x'), 'https://github.com/owner/repo/tree/feature%2Fx');

  const gitlab = createWebRemote(parseRemoteUrl('https://gitlab.com/group/repo.git')!);
  assert.equal(gitlab.commitUrl('abc'), 'https://gitlab.com/group/repo/-/commit/abc');
  assert.equal(gitlab.fileUrl('abc', 'a.ts', 3, 3), 'https://gitlab.com/group/repo/-/blob/abc/a.ts#L3');

  const bitbucket = createWebRemote(parseRemoteUrl('git@bitbucket.org:owner/repo.git')!);
  assert.equal(bitbucket.commitUrl('abc'), 'https://bitbucket.org/owner/repo/commits/abc');
  assert.equal(bitbucket.fileUrl('abc', 'a.ts', 3, 5), 'https://bitbucket.org/owner/repo/src/abc/a.ts#lines-3:5');
});

test('getWebRemote 跳过不可解析地址', () => {
  const remote = getWebRemote(['/local/path', 'git@github.com:owner/repo.git']);
  assert.equal(remote?.parsed.host, 'github.com');
});
