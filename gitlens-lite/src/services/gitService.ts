import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { EventEmitter, RelativePattern, Uri, window, workspace, type Disposable } from 'vscode';
import type {
  GitBlame,
  GitBranch,
  GitBranchMetrics,
  GitChangeHunk,
  GitCodeReviewContext,
  GitCommit,
  GitCommitDetails,
  GitCommitFile,
  GitCommitReviewContext,
  GitConflictSide,
  GitConflictStage,
  GitContributor,
  GitMergeAnalysisContext,
  GitMergeMode,
  GitMergeState,
  GitOperationResult,
  GitRemote,
  GitRepositoryInfo,
  GitResetMode,
  GitStash,
  GitStatusFile,
  GitTag,
} from '../git/models';
import {
  BranchRefFormat,
  CommitLogFormat,
  NullSeparator,
  StashFormat,
  TagRefFormat,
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
  shortSha,
} from '../git/parsers';
import { Logger } from '../log';
import { GitCli, type GitRunOptions } from './gitCli';

const CacheTtl = 60_000;
const ShortCacheTtl = 15_000;

class KeyedCache {
  private readonly _entries = new Map<string, { expires: number; promise: Promise<unknown> }>();

  get<T>(key: string, ttl: number, factory: () => Promise<T>): Promise<T> {
    const hit = this._entries.get(key);
    if (hit != null && hit.expires > Date.now()) {
      return hit.promise as Promise<T>;
    }

    const promise = factory();
    this._entries.set(key, { expires: Date.now() + ttl, promise });
    void promise.catch(() => {
      if (this._entries.get(key)?.promise === promise) {
        this._entries.delete(key);
      }
    });
    return promise;
  }

  clear(): void {
    this._entries.clear();
  }

  prune(): void {
    if (this._entries.size <= 300) return;
    const now = Date.now();
    for (const [key, entry] of this._entries) {
      if (entry.expires <= now || this._entries.size > 250) {
        this._entries.delete(key);
      }
    }
  }
}

export interface GitFileChanges {
  hunks: GitChangeHunk[];
  untracked: boolean;
}

export interface GitFileLens {
  commit?: GitCommit;
  commitCount: number;
  authorCount: number;
}

export interface GitStagedChanges {
  files: string[];
  stat: string;
  patch: string;
  branch?: string;
}

export class GitRepository {
  readonly root: string;
  readonly gitDir: string;
  readonly commonDir: string;
  readonly name: string;
  readonly displayPath: string;

  private readonly _cache = new KeyedCache();

  constructor(info: GitRepositoryInfo & { commonDir: string }) {
    this.root = info.root;
    this.gitDir = info.gitDir;
    this.commonDir = info.commonDir;
    this.name = info.name;
    this.displayPath = info.displayPath;
  }

  get info(): GitRepositoryInfo {
    return {
      root: this.root,
      gitDir: this.gitDir,
      name: this.name,
      displayPath: this.displayPath,
    };
  }

  invalidate(): void {
    this._cache.clear();
  }

  relativePath(fsPath: string): string | undefined {
    const relative = path.relative(this.root, fsPath);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    return relative.split(path.sep).join('/');
  }

  private _run(args: string[], options: GitRunOptions = {}): ReturnType<typeof GitCli.run> {
    return GitCli.run(this.root, args, options);
  }

  async getCurrentBranch(): Promise<string | undefined> {
    return this._cache.get('currentBranch', ShortCacheTtl, async () => {
      const result = await this._run(['symbolic-ref', '--short', '-q', 'HEAD'], { allowFailure: true });
      return result.ok ? result.stdout.trim() || undefined : undefined;
    });
  }

  async getRemotes(): Promise<GitRemote[]> {
    return this._cache.get('remotes', CacheTtl, async () => {
      const result = await this._run(['remote', '-v'], { allowFailure: true });
      return result.ok ? parseRemotes(result.stdout) : [];
    });
  }

  async getRemoteNames(): Promise<string[]> {
    return (await this.getRemotes()).map(remote => remote.name);
  }

  async getRemoteUrls(): Promise<string[]> {
    const remotes = await this.getRemotes();
    const ordered = [...remotes].sort((a, b) => {
      if (a.name === 'origin') return -1;
      if (b.name === 'origin') return 1;
      return a.name.localeCompare(b.name);
    });
    return ordered.flatMap(remote => [remote.fetchUrl, remote.pushUrl]).filter((url, index, urls) => url && urls.indexOf(url) === index);
  }

  async getBranches(): Promise<GitBranch[]> {
    return this._cache.get('branches', CacheTtl, async () => {
      const [currentBranch, remoteNames, result] = await Promise.all([
        this.getCurrentBranch(),
        this.getRemoteNames(),
        this._run(['for-each-ref', `--format=${BranchRefFormat}`, 'refs/heads', 'refs/remotes'], {
          allowFailure: true,
        }),
      ]);
      if (!result.ok) return [];
      return parseBranches(result.stdout, currentBranch, remoteNames);
    });
  }

  async getBranchMetrics(ref: string, currentBranch?: string): Promise<GitBranchMetrics> {
    const key = `branchMetrics:${ref}:${currentBranch ?? ''}`;
    return this._cache.get(key, CacheTtl, async () => {
      const compareRef = currentBranch != null && currentBranch !== ref ? `${currentBranch}...${ref}` : undefined;
      const [totalResult, compareResult, baseResult] = await Promise.all([
        this._run(['rev-list', '--count', ref], { allowFailure: true }),
        compareRef != null
          ? this._run(['rev-list', '--left-right', '--count', compareRef], { allowFailure: true })
          : undefined,
        compareRef != null
          ? this._run(['merge-base', currentBranch!, ref], { allowFailure: true })
          : undefined,
      ]);

      // current...branch 的左值属于当前分支（落后），右值属于目标分支（领先）。
      let aheadOfCurrent = 0;
      let behindOfCurrent = 0;
      if (compareResult?.ok) {
        const [left, right] = compareResult.stdout.trim().split(/\s+/).map(Number);
        behindOfCurrent = Number.isFinite(left) ? left! : 0;
        aheadOfCurrent = Number.isFinite(right) ? right! : 0;
      }

      return {
        totalCommits: totalResult.ok ? Number(totalResult.stdout.trim()) || 0 : 0,
        aheadOfCurrent,
        behindOfCurrent,
        mergeBase: baseResult?.ok ? baseResult.stdout.trim() || undefined : undefined,
      };
    });
  }

  async getTags(): Promise<GitTag[]> {
    return this._cache.get('tags', CacheTtl, async () => {
      const result = await this._run(['for-each-ref', `--format=${TagRefFormat}`, 'refs/tags'], {
        allowFailure: true,
      });
      return result.ok ? parseTags(result.stdout) : [];
    });
  }

  async getStashes(): Promise<GitStash[]> {
    return this._cache.get('stashes', CacheTtl, async () => {
      const result = await this._run(['stash', 'list', `--format=${StashFormat}`], { allowFailure: true });
      return result.ok ? parseStashes(result.stdout) : [];
    });
  }

  async getCommitsByAuthor(author: string, limit: number): Promise<GitCommit[]> {
    const key = `authorCommits:${author}:${limit}`;
    return this._cache.get(key, CacheTtl, async () => {
      const remoteNames = await this.getRemoteNames();
      const result = await this._run(
        ['log', '--all', `--author=${author}`, `--format=${CommitLogFormat}`, '-n', String(limit)],
        { allowFailure: true },
      );
      return result.ok ? parseCommitLog(result.stdout, remoteNames) : [];
    });
  }

  async getContributors(): Promise<GitContributor[]> {
    return this._cache.get('contributors', CacheTtl, async () => {
      const result = await this._run(['shortlog', '-sne', '--all'], { allowFailure: true });
      return result.ok ? parseContributors(result.stdout) : [];
    });
  }

  async getStatus(): Promise<GitStatusFile[]> {
    return this._cache.get('status', ShortCacheTtl, async () => {
      const result = await this._run(['status', '--porcelain=v1', '-z'], { allowFailure: true });
      return result.ok ? parseStatus(result.stdout) : [];
    });
  }

  async getCommits(ref: string | undefined, limit: number): Promise<GitCommit[]> {
    const target = ref ?? 'HEAD';
    return this._cache.get(`commits:${target}:${limit}`, CacheTtl, async () => {
      const remoteNames = await this.getRemoteNames();
      const result = await this._run(['log', `--format=${CommitLogFormat}`, '-n', String(limit), target, '--'], {
        allowFailure: true,
      });
      return result.ok ? parseCommitLog(result.stdout, remoteNames) : [];
    });
  }

  async getCommitDetails(sha: string): Promise<GitCommitDetails | undefined> {
    return this._cache.get(`commitDetails:${sha}`, CacheTtl, async () => {
      const [rawResult, remoteNames] = await Promise.all([
        this._run(['cat-file', 'commit', sha], { allowFailure: true }),
        this.getRemoteNames(),
      ]);
      if (!rawResult.ok) return undefined;

      const raw = parseRawCommit(rawResult.stdout);
      const [refsResult, files] = await Promise.all([
        this._run(['log', '-1', '--format=%d', sha], { allowFailure: true }),
        this._getCommitFiles(sha, raw.parents),
      ]);
      const refs = refsResult.ok ? parseDecorations(refsResult.stdout, remoteNames) : [];

      return {
        sha,
        shortSha: shortSha(sha),
        parents: raw.parents,
        author: raw.author.name,
        authorEmail: raw.author.email,
        authorDate: raw.author.date,
        committer: raw.committer.name,
        committerEmail: raw.committer.email,
        committerDate: raw.committer.date,
        subject: raw.subject,
        message: raw.message,
        refs,
        files,
        stats: {
          files: files.length,
          additions: files.reduce((sum, file) => sum + file.additions, 0),
          deletions: files.reduce((sum, file) => sum + file.deletions, 0),
        },
      };
    });
  }

  private async _getCommitFiles(sha: string, parents: readonly string[]): Promise<GitCommitFile[]> {
    const parent = parents[0];
    const diffArgs = parent
      ? ['diff', '--numstat', '-z', '-M', parent, sha]
      : ['diff-tree', '--root', '--no-commit-id', '-r', '-M', '--numstat', '-z', sha];
    const statusArgs = parent
      ? ['diff', '--name-status', '-z', '-M', parent, sha]
      : ['diff-tree', '--root', '--no-commit-id', '-r', '-M', '--name-status', '-z', sha];

    const [numstat, nameStatus] = await Promise.all([
      this._run(diffArgs, { allowFailure: true }),
      this._run(statusArgs, { allowFailure: true }),
    ]);

    const files = numstat.ok ? parseNumstat(numstat.stdout) : [];
    const statuses = nameStatus.ok ? parseNameStatus(nameStatus.stdout) : [];
    return mergeNameStatus(files, statuses);
  }

  async getStagedChanges(): Promise<GitStagedChanges | undefined> {
    const [names, stat, patch, branch] = await Promise.all([
      this._run(['diff', '--cached', '--name-only', '-z'], { allowFailure: true }),
      this._run(['diff', '--cached', '--stat', '--no-color', '--no-ext-diff'], { allowFailure: true }),
      this._run(['diff', '--cached', '--no-color', '--no-ext-diff', '--unified=3'], {
        allowFailure: true,
        maxBuffer: 64 * 1024 * 1024,
        timeout: 30_000,
      }),
      this.getCurrentBranch(),
    ]);
    if (!names.ok) return undefined;

    const files = names.stdout.split(NullSeparator).filter(Boolean);
    if (files.length === 0) return undefined;

    return {
      files,
      stat: stat.ok ? stat.stdout.trim() : '',
      patch: patch.ok ? patch.stdout : '',
      branch,
    };
  }

  async getFileHistory(fsPath: string, limit: number): Promise<GitCommit[]> {
    const relative = this.relativePath(fsPath);
    if (relative == null) return [];

    return this._cache.get(`fileHistory:${relative}:${limit}`, CacheTtl, async () => {
      const remoteNames = await this.getRemoteNames();
      const result = await this._run(
        ['log', '--follow', `--format=${CommitLogFormat}`, '-n', String(limit), '--', relative],
        { allowFailure: true },
      );
      return result.ok ? parseCommitLog(result.stdout, remoteNames) : [];
    });
  }

  async getLineHistory(fsPath: string, line: number, limit: number): Promise<GitCommit[]> {
    const relative = this.relativePath(fsPath);
    if (relative == null) return [];

    return this._cache.get(`lineHistory:${relative}:${line}:${limit}`, ShortCacheTtl, async () => {
      const history = await this._run(
        ['log', `-L${line},${line}:${relative}`, '--format=GL:%H', '--no-color', '-n', String(limit)],
        { allowFailure: true, timeout: 30_000 },
      );
      if (!history.ok) return [];

      const shas: string[] = [];
      for (const raw of history.stdout.split('\n')) {
        const match = /^GL:([0-9a-f]{40,64})$/.exec(raw.trim());
        if (match != null && !shas.includes(match[1]!)) {
          shas.push(match[1]!);
        }
      }
      if (shas.length === 0) return [];

      const remoteNames = await this.getRemoteNames();
      const commits = await this._run(
        ['log', '--no-walk', `--format=${CommitLogFormat}`, ...shas],
        { allowFailure: true },
      );
      if (!commits.ok) return [];

      const parsed = parseCommitLog(commits.stdout, remoteNames);
      const bySha = new Map(parsed.map(commit => [commit.sha, commit]));
      return shas.map(sha => bySha.get(sha)).filter((commit): commit is GitCommit => commit != null);
    });
  }

  async getBlame(fsPath: string): Promise<GitBlame | undefined> {
    const relative = this.relativePath(fsPath);
    if (relative == null) return undefined;

    let stat: { mtimeMs: number; size: number } | undefined;
    try {
      const info = await fs.stat(fsPath);
      stat = { mtimeMs: info.mtimeMs, size: info.size };
    } catch {
      return undefined;
    }

    this._cache.prune();
    const key = `blame:${relative}:${stat.mtimeMs}:${stat.size}`;
    return this._cache.get(key, 120_000, async () => {
      const tracked = await this._run(['ls-files', '--error-unmatch', '--', relative], { allowFailure: true });
      if (!tracked.ok) return undefined;

      const result = await this._run(['blame', '--line-porcelain', '--', relative], {
        allowFailure: true,
        maxBuffer: 64 * 1024 * 1024,
      });
      if (!result.ok) {
        Logger.error('GitRepository.getBlame', `${this.root}/${relative}: ${result.stderr.trim()}`);
        return undefined;
      }
      return parseBlame(result.stdout, relative);
    });
  }

  async getFileChanges(fsPath: string): Promise<GitFileChanges> {
    const relative = this.relativePath(fsPath);
    if (relative == null) return { hunks: [], untracked: false };

    let stat: { mtimeMs: number; size: number } | undefined;
    try {
      const info = await fs.stat(fsPath);
      stat = { mtimeMs: info.mtimeMs, size: info.size };
    } catch {
      return { hunks: [], untracked: false };
    }

    const key = `changes:${relative}:${stat.mtimeMs}:${stat.size}`;
    return this._cache.get(key, ShortCacheTtl, async () => {
      const tracked = await this._run(['ls-files', '--error-unmatch', '--', relative], { allowFailure: true });
      if (!tracked.ok) {
        return { hunks: [{ startLine: 1, lineCount: Number.MAX_SAFE_INTEGER, type: 'added', deletedLines: 0 }], untracked: true };
      }

      const result = await this._run(
        ['diff', 'HEAD', '--unified=0', '--no-color', '--no-ext-diff', '--', relative],
        { allowFailure: true },
      );
      if (!result.ok) return { hunks: [], untracked: false };
      return { hunks: parseDiffHunks(result.stdout), untracked: false };
    });
  }

  async getFileLens(fsPath: string): Promise<GitFileLens> {
    const relative = this.relativePath(fsPath);
    if (relative == null) return { commitCount: 0, authorCount: 0 };

    return this._cache.get(`fileLens:${relative}`, CacheTtl, async () => {
      const remoteNames = await this.getRemoteNames();
      const [latest, count, authors] = await Promise.all([
        this._run(['log', '-1', `--format=${CommitLogFormat}`, '--', relative], { allowFailure: true }),
        this._run(['rev-list', '--count', 'HEAD', '--', relative], { allowFailure: true }),
        this._run(['shortlog', '-sne', 'HEAD', '--', relative], { allowFailure: true }),
      ]);

      const commits = latest.ok ? parseCommitLog(latest.stdout, remoteNames) : [];
      const contributors = authors.ok ? parseContributors(authors.stdout) : [];
      return {
        commit: commits[0],
        commitCount: count.ok ? Number(count.stdout.trim()) || 0 : 0,
        authorCount: contributors.length,
      };
    });
  }

  async checkoutBranch(name: string): Promise<GitOperationResult> {
    return this._runBranchOperation('checkoutBranch', ['checkout', name], '切换分支失败');
  }

  async checkoutTrackingBranch(localName: string, remoteRef: string): Promise<GitOperationResult> {
    return this._runBranchOperation(
      'checkoutTrackingBranch',
      ['checkout', '-b', localName, '--track', remoteRef],
      '创建并切换到跟踪分支失败',
    );
  }

  async createBranch(name: string, startPoint: string, checkout: boolean): Promise<GitOperationResult> {
    const check = await this._run(['check-ref-format', '--branch', name], { allowFailure: true });
    if (!check.ok) {
      return { ok: false, message: check.stderr.trim() || '分支名不合法' };
    }
    return this._runBranchOperation(
      checkout ? 'createBranchAndCheckout' : 'createBranch',
      checkout ? ['checkout', '-b', name, startPoint] : ['branch', name, startPoint],
      checkout ? '创建并切换分支失败' : '创建分支失败',
    );
  }

  async pullCurrent(): Promise<GitOperationResult> {
    return this._runBranchOperation('pullCurrent', ['pull', '--no-edit'], '拉取分支失败', 120_000);
  }

  async pushBranch(
    localName: string,
    remote: string,
    remoteBranch: string | undefined,
    setUpstream: boolean,
  ): Promise<GitOperationResult> {
    const args = ['push'];
    if (setUpstream) args.push('--set-upstream');
    args.push(remote, remoteBranch != null ? `${localName}:${remoteBranch}` : localName);
    return this._runBranchOperation('pushBranch', args, '推送分支失败', 120_000);
  }

  async getMergeState(): Promise<GitMergeState | undefined> {
    const mergeHeadResult = await this._run(['rev-parse', '-q', '--verify', 'MERGE_HEAD'], { allowFailure: true });
    const mergeHead = mergeHeadResult.ok ? mergeHeadResult.stdout.trim() : '';
    if (!mergeHead) return undefined;

    const [unmergedResult, currentBranch, mergeMessage, branches] = await Promise.all([
      this._run(['diff', '--name-only', '--diff-filter=U', '-z'], { allowFailure: true }),
      this.getCurrentBranch(),
      this._readMergeMessage(),
      this.getBranches(),
    ]);

    const conflicts = unmergedResult.ok
      ? unmergedResult.stdout
          .split(NullSeparator)
          .filter(Boolean)
          .sort((a, b) => a.localeCompare(b))
      : [];
    const conflictSet = new Set(conflicts);
    const allFiles = new Set(parseMergeConflictFiles(mergeMessage));
    for (const file of conflicts) allFiles.add(file);
    const files = [...allFiles].sort((a, b) => a.localeCompare(b));
    const resolvedFiles = files.filter(file => !conflictSet.has(file));
    let source = parseMergeSource(mergeMessage);
    if (source != null && source === currentBranch) {
      // pull 冲突的 MERGE_MSG 使用远端同名的短分支名，改用上游引用避免两侧标签相同。
      const current = branches.find(branch => !branch.isRemote && branch.name === currentBranch);
      if (current?.upstream) source = current.upstream;
    }
    const title = this._mergeTitle(mergeMessage, currentBranch, source);

    return {
      mergeHead,
      targetBranch: currentBranch,
      source,
      title,
      conflicts,
      resolvedFiles,
      proposedMessage: this._mergeCommitMessage(title, files),
    };
  }

  async getMergeAnalysisContext(sourceRef: string, targetRef?: string): Promise<GitMergeAnalysisContext | undefined> {
    const targetBranch = targetRef ?? (await this.getCurrentBranch());
    if (!targetBranch) return undefined;

    const [baseResult, countsResult, mergeTreeResult, commitsResult, status] = await Promise.all([
      this._run(['merge-base', targetBranch, sourceRef], { allowFailure: true }),
      this._run(['rev-list', '--left-right', '--count', `${targetBranch}...${sourceRef}`], { allowFailure: true }),
      this._run(
        ['merge-tree', '--write-tree', '--name-only', '--no-messages', targetBranch, sourceRef],
        { allowFailure: true, timeout: 60_000 },
      ),
      this._run(['log', `--format=${CommitLogFormat}`, '-n', '30', `${targetBranch}..${sourceRef}`], {
        allowFailure: true,
      }),
      this.getStatus(),
    ]);

    const mergeBase = baseResult.ok ? baseResult.stdout.trim() || undefined : undefined;
    let ahead = 0;
    let behind = 0;
    if (countsResult.ok) {
      const [left, right] = countsResult.stdout.trim().split(/\s+/).map(Number);
      behind = Number.isFinite(left) ? left! : 0;
      ahead = Number.isFinite(right) ? right! : 0;
    }

    const lines = mergeTreeResult.stdout
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    const conflicts = mergeTreeResult.ok ? [] : lines.slice(1);
    const conflictScanError =
      !mergeTreeResult.ok && conflicts.length === 0 ? mergeTreeResult.stderr.trim() || undefined : undefined;

    let sourceDiffStat = '';
    let targetDiffStat = '';
    let sourceDiff = '';
    if (mergeBase) {
      const [sourceStatResult, targetStatResult, sourceDiffResult] = await Promise.all([
        this._run(['diff', '--stat', '--no-color', '--no-ext-diff', mergeBase, sourceRef], { allowFailure: true }),
        this._run(['diff', '--stat', '--no-color', '--no-ext-diff', mergeBase, targetBranch], { allowFailure: true }),
        this._run(
          ['diff', '--no-color', '--no-ext-diff', '--unified=3', mergeBase, sourceRef],
          { allowFailure: true, maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
        ),
      ]);
      sourceDiffStat = sourceStatResult.ok ? sourceStatResult.stdout.trim() : '';
      targetDiffStat = targetStatResult.ok ? targetStatResult.stdout.trim() : '';
      sourceDiff = sourceDiffResult.ok ? sourceDiffResult.stdout : '';
    }

    return {
      targetBranch,
      sourceBranch: sourceRef,
      mergeBase,
      ahead,
      behind,
      conflicts: conflicts.sort((a, b) => a.localeCompare(b)),
      conflictScanError,
      sourceCommits: commitsResult.ok ? parseCommitLog(commitsResult.stdout) : [],
      sourceDiffStat,
      targetDiffStat,
      sourceDiff,
      workingTreeChanges: status.length,
    };
  }

  async getCodeReviewContext(sourceRef: string, targetRef?: string): Promise<GitCodeReviewContext | undefined> {
    const targetBranch = targetRef ?? (await this.getCurrentBranch());
    if (!targetBranch) return undefined;

    const baseResult = await this._run(['merge-base', targetBranch, sourceRef], { allowFailure: true });
    const mergeBase = baseResult.ok ? baseResult.stdout.trim() : '';
    if (!mergeBase) return undefined;

    const [countsResult, commitsResult, numstat, nameStatus, statResult, diffResult, status] = await Promise.all([
      this._run(['rev-list', '--left-right', '--count', `${targetBranch}...${sourceRef}`], { allowFailure: true }),
      this._run(['log', `--format=${CommitLogFormat}`, '-n', '30', `${targetBranch}..${sourceRef}`], {
        allowFailure: true,
      }),
      this._run(['diff', '--numstat', '-z', '-M', mergeBase, sourceRef], { allowFailure: true }),
      this._run(['diff', '--name-status', '-z', '-M', mergeBase, sourceRef], { allowFailure: true }),
      this._run(['diff', '--stat', '--no-color', '--no-ext-diff', mergeBase, sourceRef], { allowFailure: true }),
      this._run(['diff', '--no-color', '--no-ext-diff', '--unified=3', '-M', mergeBase, sourceRef], {
        allowFailure: true,
        maxBuffer: 64 * 1024 * 1024,
        timeout: 30_000,
      }),
      this.getStatus(),
    ]);

    let ahead = 0;
    let behind = 0;
    if (countsResult.ok) {
      const [left, right] = countsResult.stdout.trim().split(/\s+/).map(Number);
      behind = Number.isFinite(left) ? left! : 0;
      ahead = Number.isFinite(right) ? right! : 0;
    }

    return {
      targetBranch,
      sourceBranch: sourceRef,
      mergeBase,
      ahead,
      behind,
      commits: commitsResult.ok ? parseCommitLog(commitsResult.stdout) : [],
      files: mergeNameStatus(
        numstat.ok ? parseNumstat(numstat.stdout) : [],
        nameStatus.ok ? parseNameStatus(nameStatus.stdout) : [],
      ),
      diffStat: statResult.ok ? statResult.stdout.trim() : '',
      diff: diffResult.ok ? diffResult.stdout : '',
      workingTreeChanges: status.length,
    };
  }

  async getCommitReviewContext(sha: string): Promise<GitCommitReviewContext | undefined> {
    const details = await this.getCommitDetails(sha);
    if (details == null) return undefined;

    // 合并提交按第一父提交评审，与提交详情的“更改的文件”口径一致；根提交与空树比较。
    const parent = details.parents[0];
    const [statResult, diffResult] = await Promise.all([
      this._run(
        parent
          ? ['diff', '--stat', '--no-color', '--no-ext-diff', '-M', parent, sha]
          : ['diff-tree', '--root', '--stat', '--no-commit-id', '-M', '--no-color', '--no-ext-diff', sha],
        { allowFailure: true },
      ),
      this._run(
        parent
          ? ['diff', '--no-color', '--no-ext-diff', '--unified=3', '-M', parent, sha]
          : ['diff-tree', '--root', '-p', '--no-commit-id', '-M', '--no-color', '--no-ext-diff', '--unified=3', sha],
        { allowFailure: true, maxBuffer: 64 * 1024 * 1024, timeout: 30_000 },
      ),
    ]);

    return {
      sha: details.sha,
      shortSha: details.shortSha,
      subject: details.subject,
      message: details.message,
      author: details.author,
      authorEmail: details.authorEmail,
      authorDate: details.authorDate,
      parents: details.parents,
      files: details.files,
      diffStat: statResult.ok ? statResult.stdout.trim() : '',
      diff: diffResult.ok ? diffResult.stdout : '',
    };
  }

  async resolveConflict(filePath: string, side: GitConflictSide): Promise<GitOperationResult> {
    const state = await this.getMergeState();
    if (state == null) return { ok: false, message: '当前没有进行中的合并' };
    if (!state.conflicts.includes(filePath)) {
      return { ok: false, message: '该文件不在未解决的冲突列表中' };
    }

    const stages = await this.getConflictStages(filePath);
    if (stages.length === 0) {
      return { ok: false, message: '找不到该文件的冲突版本' };
    }

    const stage = side === 'ours' ? 2 : 3;
    let result;
    if (stages.some(item => item.stage === stage)) {
      result = await this._run(
        ['checkout', side === 'ours' ? '--ours' : '--theirs', '--', filePath],
        { allowFailure: true },
      );
      if (result.ok) {
        result = await this._run(['add', '-A', '--', filePath], { allowFailure: true });
      }
    } else {
      // 所选一侧在冲突中没有文件版本（例如该侧删除了文件），以删除解决。
      result = await this._run(['rm', '-f', '--', filePath], { allowFailure: true });
    }

    this.invalidate();
    if (!result.ok) {
      const message = result.stderr.trim() || '解决冲突失败';
      Logger.error('GitRepository.resolveConflict', `${this.root}/${filePath} (${side}): ${message}`);
      return { ok: false, message };
    }
    return { ok: true, message: '' };
  }

  async stageConflict(filePath: string): Promise<GitOperationResult> {
    const state = await this.getMergeState();
    if (state == null) return { ok: false, message: '当前没有进行中的合并' };
    if (!state.conflicts.includes(filePath)) {
      return { ok: false, message: '该文件不在未解决的冲突列表中' };
    }

    const result = await this._run(['add', '-A', '--', filePath], { allowFailure: true });
    this.invalidate();
    if (!result.ok) {
      const message = result.stderr.trim() || '标记冲突已解决失败';
      Logger.error('GitRepository.stageConflict', `${this.root}/${filePath}: ${message}`);
      return { ok: false, message };
    }
    return { ok: true, message: '' };
  }

  async commitMerge(message?: string): Promise<GitOperationResult> {
    const state = await this.getMergeState();
    if (state == null) return { ok: false, message: '当前没有进行中的合并' };
    if (state.conflicts.length > 0) {
      return { ok: false, message: `仍有 ${state.conflicts.length} 个文件未解决` };
    }

    const commitMessage = message?.trim() ? message : state.proposedMessage;
    const result = await this._run(['commit', '-m', commitMessage], {
      allowFailure: true,
      timeout: 60_000,
    });
    this.invalidate();
    if (!result.ok) {
      const failure = result.stderr.trim() || result.stdout.trim() || '提交合并失败';
      Logger.error('GitRepository.commitMerge', `${this.root}: ${failure}`);
      return { ok: false, message: failure };
    }
    return { ok: true, message: '' };
  }

  async abortMerge(): Promise<GitOperationResult> {
    const state = await this.getMergeState();
    if (state == null) return { ok: false, message: '当前没有进行中的合并' };

    const result = await this._run(['merge', '--abort'], { allowFailure: true, timeout: 60_000 });
    this.invalidate();
    if (!result.ok) {
      const message = result.stderr.trim() || '放弃合并失败';
      Logger.error('GitRepository.abortMerge', `${this.root}: ${message}`);
      return { ok: false, message };
    }
    return { ok: true, message: '' };
  }

  async getConflictStages(filePath: string): Promise<GitConflictStage[]> {
    const result = await this._run(['ls-files', '-u', '-z', '--', filePath], { allowFailure: true });
    const stages: GitConflictStage[] = [];
    if (!result.ok) return stages;

    for (const entry of result.stdout.split(NullSeparator)) {
      if (!entry) continue;
      const tab = entry.indexOf('\t');
      const meta = (tab === -1 ? entry : entry.slice(0, tab)).split(' ');
      const [mode, sha, rawStage] = meta;
      const stage = Number(rawStage);
      if (mode == null || sha == null || !Number.isFinite(stage)) continue;
      stages.push({ stage, mode, sha });
    }
    return stages;
  }

  private async _readMergeMessage(): Promise<string> {
    try {
      return await fs.readFile(path.join(this.gitDir, 'MERGE_MSG'), 'utf8');
    } catch (error) {
      Logger.debug('GitRepository.readMergeMessage', `${this.root}: ${String(error)}`);
      return '';
    }
  }

  private _mergeTitle(message: string, targetBranch: string | undefined, source: string | undefined): string {
    const firstLine = message.split(/\r?\n/, 1)[0]?.trim();
    const title = firstLine || `Merge branch '${source ?? '...'}'`;
    if (targetBranch != null && !/\binto\b/.test(title)) {
      return `${title} into ${targetBranch}`;
    }
    return title;
  }

  private _mergeCommitMessage(title: string, files: readonly string[]): string {
    if (files.length === 0) return title;
    return `${title}\n\nConflicts resolved:\n${files.map(file => `- ${file}`).join('\n')}`;
  }

  async mergeBranch(ref: string, mode: GitMergeMode): Promise<GitOperationResult> {
    const args = ['merge', '--no-edit'];
    if (mode === 'ff-only') args.push('--ff-only');
    if (mode === 'no-ff') args.push('--no-ff');
    args.push(ref);
    return this._runBranchOperation('mergeBranch', args, '合并分支失败');
  }

  async mergeBranchForAi(ref: string): Promise<GitOperationResult> {
    // AI 合并始终生成合并提交，并暂停在提交前，以便统一生成提交信息和处理冲突。
    return this._runBranchOperation(
      'mergeBranchForAi',
      ['merge', '--no-commit', '--no-ff', ref],
      'AI 合并分支失败',
    );
  }

  async rebaseOnto(ref: string): Promise<GitOperationResult> {
    return this._runBranchOperation('rebaseOnto', ['rebase', ref], '变基失败', 120_000);
  }

  async resetCurrent(ref: string, mode: GitResetMode): Promise<GitOperationResult> {
    return this._runBranchOperation('resetCurrent', ['reset', `--${mode}`, ref], '重置分支失败');
  }

  async renameBranch(oldName: string, newName: string): Promise<GitOperationResult> {
    const check = await this._run(['check-ref-format', '--branch', newName], { allowFailure: true });
    if (!check.ok) {
      return { ok: false, message: check.stderr.trim() || '分支名不合法' };
    }

    const result = await this._run(['branch', '-m', oldName, newName], { allowFailure: true });
    if (!result.ok) {
      Logger.error('GitRepository.renameBranch', `${this.root} ${oldName} -> ${newName}: ${result.stderr.trim()}`);
      return { ok: false, message: result.stderr.trim() || '重命名分支失败' };
    }
    this.invalidate();
    return { ok: true, message: '' };
  }

  async deleteBranch(name: string, force: boolean): Promise<GitOperationResult> {
    const result = await this._run(['branch', force ? '-D' : '-d', name], { allowFailure: true });
    if (!result.ok) {
      return { ok: false, message: result.stderr.trim() || '删除分支失败' };
    }
    this.invalidate();
    return { ok: true, message: '' };
  }

  private async _runBranchOperation(
    scope: string,
    args: string[],
    failureMessage: string,
    timeout = 60_000,
  ): Promise<GitOperationResult> {
    const result = await this._run(args, { allowFailure: true, timeout });
    // 合并/变基冲突等失败也会改变仓库状态（如 MERGE_HEAD），所以无论成败都清空缓存。
    this.invalidate();
    if (result.ok) return { ok: true, message: result.stdout.trim() };
    const message = result.stderr.trim() || result.stdout.trim() || failureMessage;
    Logger.error(`GitRepository.${scope}`, `${this.root}: ${message}`);
    return { ok: false, message };
  }

  async fetch(): Promise<GitOperationResult> {
    const result = await this._run(['fetch', '--all', '--prune'], { allowFailure: true, timeout: 120_000 });
    if (!result.ok) {
      const message = result.stderr.trim() || '获取远程更新失败';
      Logger.error('GitRepository.fetch', `${this.root}: ${message}`);
      return { ok: false, message };
    }
    this.invalidate();
    return { ok: true, message: '' };
  }

  async getFileContent(ref: string, filePath: string): Promise<string> {
    if (!ref) return '';
    const result = await this._run(['show', `${ref}:${filePath}`], {
      allowFailure: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (!result.ok) {
      Logger.debug('GitRepository.getFileContent', `${this.root}/${filePath}@${ref}: ${result.stderr.trim()}`);
      return '';
    }
    return result.stdout;
  }
}

interface DiscoveredRepository {
  root: string;
  gitDir: string;
  commonDir: string;
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

const IgnoredDirectoryNames = new Set([
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  'dist',
  'out',
  'build',
  'target',
  'bin',
  'obj',
  'vendor',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
]);

async function findRepositories(
  directory: string,
  depth: number,
  results: string[],
  visited: Set<string>,
): Promise<void> {
  if (depth < 0 || results.length >= 50) return;

  const resolved = path.resolve(directory);
  if (visited.has(resolved)) return;
  visited.add(resolved);

  if (await pathExists(path.join(resolved, '.git'))) {
    results.push(resolved);
    return;
  }

  if (depth === 0) return;

  let entries;
  try {
    entries = await fs.readdir(resolved, { withFileTypes: true });
  } catch {
    return;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith('.') || IgnoredDirectoryNames.has(entry.name)) continue;
    await findRepositories(path.join(resolved, entry.name), depth - 1, results, visited);
    if (results.length >= 50) return;
  }
}

class GitServiceImpl {
  private _repositories: GitRepository[] = [];
  private _watchers: Disposable[] = [];
  private readonly _onDidChange = new EventEmitter<void>();
  private _refreshTimer: NodeJS.Timeout | undefined;
  private _discovering: Promise<void> | undefined;
  private _lastRoot: string | undefined;

  readonly onDidChange = this._onDidChange.event;

  get repositories(): readonly GitRepository[] {
    return this._repositories;
  }

  async initialize(): Promise<void> {
    await this.discoverRepositories();
  }

  async discoverRepositories(): Promise<void> {
    if (this._discovering != null) return this._discovering;

    this._discovering = (async () => {
      const roots = new Set<string>();
      const folders = workspace.workspaceFolders ?? [];

      for (const folder of folders) {
        const resolved = await this._resolveRoot(folder.uri.fsPath);
        if (resolved != null) {
          roots.add(resolved);
        } else {
          const nested: string[] = [];
          await findRepositories(folder.uri.fsPath, 2, nested, new Set());
          for (const root of nested) {
            roots.add(root);
          }
        }
      }

      const activeUri = window.activeTextEditor?.document.uri;
      if (activeUri?.scheme === 'file' && roots.size === 0) {
        const root = await this._findRepositoryRoot(path.dirname(activeUri.fsPath));
        if (root != null) roots.add(root);
      }

      const discovered: DiscoveredRepository[] = [];
      for (const root of roots) {
        const info = await this._readRepository(root);
        if (info != null) discovered.push(info);
      }

      discovered.sort((a, b) => a.root.localeCompare(b.root));

      this._repositories = discovered.map(info => {
        const displayPath = workspace.asRelativePath(info.root, false);
        return new GitRepository({
          ...info,
          name: path.basename(info.root),
          displayPath: displayPath === info.root ? info.root : displayPath,
        });
      });

      if (this._lastRoot != null && !this._repositories.some(repo => repo.root === this._lastRoot)) {
        this._lastRoot = undefined;
      }

      this._setupWatchers();
      Logger.debug('GitService', `发现 ${this._repositories.length} 个仓库`);
    })()
      .catch(error => {
        Logger.error('GitService.discoverRepositories', error);
      })
      .finally(() => {
        this._discovering = undefined;
      });

    return this._discovering;
  }

  private async _resolveRoot(directory: string): Promise<string | undefined> {
    const result = await GitCli.run(directory, ['rev-parse', '--show-toplevel'], { allowFailure: true });
    if (!result.ok) return undefined;
    const root = result.stdout.trim();
    return root ? path.resolve(root) : undefined;
  }

  private async _findRepositoryRoot(startDirectory: string): Promise<string | undefined> {
    let directory = path.resolve(startDirectory);
    for (let depth = 0; depth < 12; depth++) {
      if (await pathExists(path.join(directory, '.git'))) {
        return this._resolveRoot(directory);
      }
      const parent = path.dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
    return undefined;
  }

  private async _readRepository(root: string): Promise<DiscoveredRepository | undefined> {
    const [gitDir, commonDir] = await Promise.all([
      GitCli.run(root, ['rev-parse', '--absolute-git-dir'], { allowFailure: true }),
      GitCli.run(root, ['rev-parse', '--git-common-dir'], { allowFailure: true }),
    ]);
    if (!gitDir.ok) return undefined;

    const absoluteGitDir = path.resolve(gitDir.stdout.trim());
    let absoluteCommonDir = commonDir.ok ? commonDir.stdout.trim() : absoluteGitDir;
    if (!path.isAbsolute(absoluteCommonDir)) {
      absoluteCommonDir = path.resolve(root, absoluteCommonDir);
    }

    return {
      root,
      gitDir: absoluteGitDir,
      commonDir: absoluteCommonDir,
    };
  }

  async resolveRepository(uri?: Uri): Promise<GitRepository | undefined> {
    if (uri == null) {
      return this._lastRepository() ?? this._repositories[0];
    }
    if (uri.scheme !== 'file') {
      return this._lastRepository();
    }

    const known = this._repositories
      .filter(repo => isInside(repo.root, uri.fsPath))
      .sort((a, b) => b.root.length - a.root.length)[0];
    if (known != null) {
      this._lastRoot = known.root;
      return known;
    }

    const root = await this._findRepositoryRoot(path.dirname(uri.fsPath));
    if (root == null) return undefined;

    const existing = this._repositories.find(repo => repo.root === root);
    if (existing != null) {
      this._lastRoot = existing.root;
      return existing;
    }

    const info = await this._readRepository(root);
    if (info == null) return undefined;

    const displayPath = workspace.asRelativePath(info.root, false);
    const repository = new GitRepository({
      ...info,
      name: path.basename(info.root),
      displayPath: displayPath === info.root ? info.root : displayPath,
    });
    this._repositories = [...this._repositories, repository];
    this._lastRoot = repository.root;
    this._setupWatchers();
    return repository;
  }

  private _lastRepository(): GitRepository | undefined {
    if (this._lastRoot == null) return undefined;
    return this._repositories.find(repo => repo.root === this._lastRoot);
  }

  async getActiveRepository(): Promise<GitRepository | undefined> {
    const editor = window.activeTextEditor;
    if (editor?.document.uri.scheme === 'file') {
      const repository = await this.resolveRepository(editor.document.uri);
      if (repository != null) return repository;
    }
    return this._lastRepository() ?? this._repositories[0];
  }

  findRepository(root: string): GitRepository | undefined {
    return this._repositories.find(repo => repo.root === root);
  }

  refresh(): void {
    for (const repo of this._repositories) {
      repo.invalidate();
    }
    this._onDidChange.fire();
  }

  async refreshRepositories(): Promise<void> {
    await this.discoverRepositories();
    this.refresh();
  }

  private _setupWatchers(): void {
    for (const watcher of this._watchers) {
      watcher.dispose();
    }
    this._watchers = [];

    const patterns = ['{HEAD,index,packed-refs,ORIG_HEAD,refs/**,logs/HEAD}'];
    const directories = new Set<string>();
    for (const repo of this._repositories) {
      directories.add(repo.gitDir);
      directories.add(repo.commonDir);
    }

    for (const directory of directories) {
      for (const pattern of patterns) {
        const watcher = workspace.createFileSystemWatcher(new RelativePattern(directory, pattern));
        const listener = () => this._scheduleRefresh();
        this._watchers.push(
          watcher,
          watcher.onDidChange(listener),
          watcher.onDidCreate(listener),
          watcher.onDidDelete(listener),
        );
      }
    }
  }

  private _scheduleRefresh(): void {
    if (this._refreshTimer != null) {
      clearTimeout(this._refreshTimer);
    }
    this._refreshTimer = setTimeout(() => {
      this._refreshTimer = undefined;
      this.refresh();
    }, 400);
  }

  dispose(): void {
    if (this._refreshTimer != null) {
      clearTimeout(this._refreshTimer);
      this._refreshTimer = undefined;
    }
    for (const watcher of this._watchers) {
      watcher.dispose();
    }
    this._watchers = [];
    this._onDidChange.dispose();
  }
}

export const GitService = new GitServiceImpl();
