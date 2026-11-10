import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CommitLogFormat,
  mergeNameStatus,
  parseBlame,
  parseBranches,
  parseCommitLog,
  parseContributors,
  parseDecorations,
  parseDiffHunks,
  parseMergeConflictFiles,
  parseMergeSource,
  parseNameStatus,
  parseNumstat,
  parseRawCommit,
  parseRemotes,
  parseStashes,
  parseStatus,
  parseTags,
} from '../../src/git/parsers';

const S = '\x1f';
const R = '\x1e';

function commitRecord(fields: {
  sha: string;
  parents?: string;
  subject: string;
  decoration?: string;
  author?: string;
  time?: number;
}): string {
  return [
    fields.sha,
    fields.sha.slice(0, 7),
    fields.parents ?? '',
    fields.author ?? '张三',
    'zhangsan@example.com',
    String(fields.time ?? 1700000000),
    fields.author ?? '张三',
    'zhangsan@example.com',
    String(fields.time ?? 1700000000),
    fields.decoration ?? '',
    fields.subject,
  ].join(S) + R;
}

test('CommitLogFormat 使用控制字符分隔字段和记录', () => {
  assert.ok(CommitLogFormat.includes('%x1f'));
  assert.ok(CommitLogFormat.endsWith('%x1e'));
});

test('parseCommitLog 解析提交、父提交与装饰引用', () => {
  const output =
    commitRecord({
      sha: 'a'.repeat(40),
      parents: `${'b'.repeat(40)} ${'c'.repeat(40)}`,
      subject: 'feat: 支持合并',
      decoration: ' (HEAD -> main, origin/main, tag: v1.0, feature/x)',
    }) + '\n';
  const commits = parseCommitLog(output, ['origin']);

  assert.equal(commits.length, 1);
  const commit = commits[0]!;
  assert.equal(commit.sha, 'a'.repeat(40));
  assert.equal(commit.shortSha, 'aaaaaaa');
  assert.deepEqual(commit.parents, ['b'.repeat(40), 'c'.repeat(40)]);
  assert.equal(commit.subject, 'feat: 支持合并');
  assert.equal(commit.author, '张三');

  const byName = new Map(commit.refs.map(ref => [`${ref.type}:${ref.name}`, ref]));
  assert.ok(byName.has('head:HEAD'));
  assert.equal(byName.get('branch:main')?.isCurrent, true);
  assert.ok(byName.has('remote:origin/main'));
  assert.ok(byName.has('tag:v1.0'));
  assert.ok(byName.has('branch:feature/x'));
});

test('parseDecorations 处理远程 HEAD 符号引用', () => {
  const refs = parseDecorations(' (origin/HEAD -> origin/main, origin/dev)', ['origin']);
  assert.deepEqual(
    refs.map(ref => `${ref.type}:${ref.name}`),
    ['remote:origin/main', 'remote:origin/dev'],
  );
});

test('parseBranches 解析当前分支、ahead/behind 与远程分支', () => {
  const output = [
    ['refs/heads/main', 'main', 'a'.repeat(40), 'origin/main', '[ahead 2, behind 1]', '1700000000', 'main commit'].join('\0'),
    ['refs/remotes/origin/feature/x', 'origin/feature/x', 'b'.repeat(40), '', '', '1700000000', 'feature commit'].join('\0'),
    ['refs/remotes/origin/HEAD', 'origin/HEAD', 'c'.repeat(40), '', '', '0', ''].join('\0'),
  ].join('\n');
  const branches = parseBranches(output, 'main', ['origin']);

  assert.equal(branches.length, 2);
  assert.equal(branches[0]!.isCurrent, true);
  assert.equal(branches[0]!.ahead, 2);
  assert.equal(branches[0]!.behind, 1);
  assert.equal(branches[0]!.remote, 'origin');
  assert.equal(branches[1]!.isRemote, true);
  assert.equal(branches[1]!.remote, 'origin');
});

test('parseStatus 解析暂存、未跟踪、重命名与冲突', () => {
  const output = ['M  staged.txt', ' M working.txt', '?? new.txt', 'R  new-name.txt', 'old-name.txt', 'UU conflict.txt', ''].join('\0');
  const files = parseStatus(output);

  assert.equal(files.length, 5);
  assert.equal(files[0]!.staged, true);
  assert.equal(files[0]!.workingTree, false);
  assert.equal(files[1]!.status, 'modified');
  assert.equal(files[1]!.workingTree, true);
  assert.equal(files[2]!.status, 'untracked');
  assert.equal(files[3]!.status, 'renamed');
  assert.equal(files[3]!.oldPath, 'old-name.txt');
  assert.equal(files[4]!.status, 'conflicted');
});

test('parseBlame 解析逐行追溯并压缩为 hunk', () => {
  const sha = 'a'.repeat(40);
  const output = [
    `${sha} 1 1 1`,
    'author 张三',
    'author-mail <zhangsan@example.com>',
    'author-time 1700000000',
    'summary 初始提交',
    'filename a.txt',
    '\tline 1',
    `${sha} 2 2 1`,
    'author 张三',
    'author-mail <zhangsan@example.com>',
    'author-time 1700000000',
    'summary 初始提交',
    'filename a.txt',
    '\tline 2',
    `${'0'.repeat(40)} 3 3 1`,
    'author Not Committed Yet',
    'author-mail <not.committed.yet>',
    'author-time 1700000100',
    'summary 未提交',
    'filename a.txt',
    '\tline 3',
  ].join('\n');
  const blame = parseBlame(output, 'a.txt');

  assert.equal(blame.lines.length, 3);
  assert.equal(blame.hunks.length, 2);
  assert.equal(blame.hunks[0]!.lineCount, 2);
  assert.equal(blame.hunks[1]!.isUncommitted, true);
  assert.equal(blame.byLine.get(3)!.shortSha, '0000000');
});

test('parseDiffHunks 解析新增、修改与删除', () => {
  const output = [
    'diff --git a/a.txt b/a.txt',
    '@@ -1,0 +2,3 @@',
    '+x',
    '+y',
    '+z',
    '@@ -5,2 +6,2 @@',
    '-a',
    '+b',
    '@@ -9,2 +10,0 @@',
    '-c',
    '-d',
  ].join('\n');
  const hunks = parseDiffHunks(output);

  assert.deepEqual(hunks, [
    { startLine: 2, lineCount: 3, type: 'added', deletedLines: 0 },
    { startLine: 6, lineCount: 2, type: 'modified', deletedLines: 2 },
    { startLine: 11, lineCount: 0, type: 'deleted', deletedLines: 2 },
  ]);
});

test('parseNumstat 与 parseNameStatus 合并重命名文件', () => {
  const numstat = '1\t0\t\0old.txt\0new.txt\0';
  const nameStatus = 'R075\0old.txt\0new.txt\0';
  const files = mergeNameStatus(parseNumstat(numstat), parseNameStatus(nameStatus));

  assert.equal(files.length, 1);
  assert.equal(files[0]!.path, 'new.txt');
  assert.equal(files[0]!.oldPath, 'old.txt');
  assert.equal(files[0]!.status, 'renamed');
  assert.equal(files[0]!.additions, 1);
});

test('parseRawCommit 解析头部与完整提交信息', () => {
  const raw = [
    'tree ' + 'd'.repeat(40),
    'parent ' + 'e'.repeat(40),
    'author 张三 <zhangsan@example.com> 1700000000 +0800',
    'committer 李四 <lisi@example.com> 1700000100 +0800',
    '',
    'feat: 新功能',
    '',
    '详细说明',
    '第二行',
  ].join('\n');
  const commit = parseRawCommit(raw);

  assert.equal(commit.tree, 'd'.repeat(40));
  assert.deepEqual(commit.parents, ['e'.repeat(40)]);
  assert.equal(commit.author.name, '张三');
  assert.equal(commit.author.email, 'zhangsan@example.com');
  assert.equal(commit.committer.name, '李四');
  assert.equal(commit.subject, 'feat: 新功能');
  assert.equal(commit.body, '详细说明\n第二行');
});

test('parseMergeConflictFiles / parseMergeSource 解析合并冲突元数据', () => {
  const message = [
    "Merge branch 'feature/login'",
    '',
    '# Conflicts:',
    '#	src/auth.ts',
    '#	src/session.ts',
  ].join('\n');
  assert.deepEqual(parseMergeConflictFiles(message), ['src/auth.ts', 'src/session.ts']);
  assert.equal(parseMergeSource(message), 'feature/login');

  assert.equal(parseMergeSource("Merge remote-tracking branch 'origin/main' into main"), 'origin/main');
  assert.equal(parseMergeSource("Merge tag 'v1.0' into main"), 'v1.0');
  assert.equal(parseMergeSource(''), undefined);
});

test('parseRemotes / parseTags / parseStashes / parseContributors', () => {
  const remotes = parseRemotes('origin\thttps://github.com/a/b.git (fetch)\norigin\thttps://github.com/a/b.git (push)\n');
  assert.deepEqual(remotes, [
    { name: 'origin', fetchUrl: 'https://github.com/a/b.git', pushUrl: 'https://github.com/a/b.git' },
  ]);

  const tags = parseTags(
    ['v1', 'a'.repeat(40), 'b'.repeat(40), '1700000000', 'release 1'].join('\0'),
  );
  assert.equal(tags[0]!.sha, 'b'.repeat(40));
  assert.equal(tags[0]!.isAnnotated, true);

  const stashes = parseStashes(['stash@{0}', 'c'.repeat(40), '1700000000', 'WIP on main'].join(S));
  assert.equal(stashes[0]!.index, 0);
  assert.equal(stashes[0]!.message, 'WIP on main');

  const contributors = parseContributors('  10\t张三 <zhangsan@example.com>\n   2\tAlice\n');
  assert.equal(contributors[0]!.name, '张三');
  assert.equal(contributors[0]!.email, 'zhangsan@example.com');
  assert.equal(contributors[1]!.email, '');
});
