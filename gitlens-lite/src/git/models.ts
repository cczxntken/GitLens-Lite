export interface GitRef {
  type: 'head' | 'branch' | 'remote' | 'tag' | 'other';
  name: string;
  isCurrent?: boolean;
}

export interface GitCommit {
  sha: string;
  shortSha: string;
  parents: string[];
  author: string;
  authorEmail: string;
  authorDate: Date;
  committer: string;
  committerEmail: string;
  committerDate: Date;
  subject: string;
  message: string;
  refs: GitRef[];
}

export interface GitCommitFile {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  additions: number;
  deletions: number;
  binary: boolean;
}

export type GitFileStatus =
  | 'added'
  | 'modified'
  | 'deleted'
  | 'renamed'
  | 'copied'
  | 'untracked'
  | 'conflicted'
  | 'ignored'
  | 'unknown';

export interface GitCommitDetails extends GitCommit {
  files: GitCommitFile[];
  stats: {
    files: number;
    additions: number;
    deletions: number;
  };
}

export interface GitBranch {
  name: string;
  fullName: string;
  sha: string;
  isRemote: boolean;
  isCurrent: boolean;
  remote?: string;
  upstream?: string;
  ahead: number;
  behind: number;
  date?: Date;
  subject?: string;
}

export interface GitBranchMetrics {
  totalCommits: number;
  aheadOfCurrent: number;
  behindOfCurrent: number;
  mergeBase?: string;
}

export type GitMergeMode = 'default' | 'ff-only' | 'no-ff';

export type GitResetMode = 'soft' | 'mixed' | 'hard';

export type GitConflictSide = 'ours' | 'theirs';

export interface GitConflictStage {
  stage: number;
  mode: string;
  sha: string;
}

export interface GitOperationResult {
  ok: boolean;
  message: string;
}

export interface GitMergeAnalysisContext {
  targetBranch: string;
  sourceBranch: string;
  mergeBase?: string;
  ahead: number;
  behind: number;
  conflicts: string[];
  conflictScanError?: string;
  sourceCommits: GitCommit[];
  sourceDiffStat: string;
  targetDiffStat: string;
  sourceDiff: string;
  workingTreeChanges: number;
}

export interface GitCodeReviewContext {
  targetBranch: string;
  sourceBranch: string;
  mergeBase: string;
  ahead: number;
  behind: number;
  commits: GitCommit[];
  files: GitCommitFile[];
  diffStat: string;
  diff: string;
  workingTreeChanges: number;
}

export interface GitCommitReviewContext {
  sha: string;
  shortSha: string;
  subject: string;
  message: string;
  author: string;
  authorEmail: string;
  authorDate: Date;
  parents: string[];
  files: GitCommitFile[];
  diffStat: string;
  diff: string;
}

export interface GitMergeState {
  mergeHead: string;
  targetBranch?: string;
  source?: string;
  title: string;
  conflicts: string[];
  resolvedFiles: string[];
  proposedMessage: string;
}

export interface GitRemote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}

export interface GitTag {
  name: string;
  sha: string;
  date?: Date;
  subject?: string;
  isAnnotated: boolean;
}

export interface GitStash {
  index: number;
  sha: string;
  message: string;
  date?: Date;
}

export interface GitContributor {
  name: string;
  email: string;
  commits: number;
}

export interface GitStatusFile {
  path: string;
  oldPath?: string;
  status: GitFileStatus;
  staged: boolean;
  workingTree: boolean;
}

export interface GitBlameLine {
  line: number;
  sha: string;
  shortSha: string;
  author: string;
  authorEmail: string;
  authorDate: Date;
  summary: string;
  isUncommitted: boolean;
}

export interface GitBlameHunk {
  sha: string;
  author: string;
  authorEmail: string;
  authorDate: Date;
  summary: string;
  isUncommitted: boolean;
  startLine: number;
  lineCount: number;
}

export interface GitBlame {
  filePath: string;
  lines: GitBlameLine[];
  hunks: GitBlameHunk[];
  byLine: Map<number, GitBlameLine>;
}

export interface GitChangeHunk {
  startLine: number;
  lineCount: number;
  type: 'added' | 'modified' | 'deleted';
  deletedLines: number;
}

export interface GitRepositoryInfo {
  root: string;
  gitDir: string;
  name: string;
  displayPath: string;
}
