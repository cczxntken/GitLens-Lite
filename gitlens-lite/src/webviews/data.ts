import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { authorInitials, formatDateTime, formatRelativeDate } from '../git/formats';
import { computeGraphLayout } from '../git/graphLayout';
import type { GitCommit, GitCommitDetails, GitRef } from '../git/models';
import { getWebRemote } from '../git/remote';
import type { GitRepository } from '../services/gitService';
import { GitService } from '../services/gitService';
import { getAvatarUrl } from '../services/avatar';

export interface CommitDetailsPayload {
  placement: 'panel';
  root: string;
  repoName: string;
  sha: string;
  shortSha: string;
  subject: string;
  message: string;
  body: string;
  author: string;
  authorEmail: string;
  authorInitials: string;
  authorAvatar?: string;
  authorDate: number;
  authorDateText: string;
  authorRelative: string;
  committer: string;
  committerEmail: string;
  committerDateText: string;
  parents: string[];
  refs: Array<{ type: GitRef['type']; name: string }>;
  hasRemote: boolean;
  stats: { files: number; additions: number; deletions: number };
  files: Array<{
    path: string;
    oldPath?: string;
    status: string;
    additions: number;
    deletions: number;
    binary: boolean;
  }>;
}

export interface GraphCommitRow {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  authorInitials: string;
  authorAvatar?: string;
  relative: string;
  absolute: string;
  refs: Array<{ type: GitRef['type']; name: string }>;
  lane: number;
  passThrough: number[];
  edges: Array<{ lane: number }>;
  isHead: boolean;
}

export interface GraphPayload {
  placement: 'view' | 'panel';
  root: string;
  repoName: string;
  currentBranch?: string;
  repos: Array<{ root: string; name: string; branch?: string }>;
  rows: GraphCommitRow[];
  laneCount: number;
  laneWidth: number;
  rowHeight: number;
  graphWidth: number;
  total: number;
  limit: number;
  truncated: boolean;
  locale: string;
}

function avatarsEnabled(): boolean {
  return Config.get(ConfigKeys.avatarsEnabled, true);
}

export async function createCommitDetailsPayload(
  repository: GitRepository,
  details: GitCommitDetails,
  locale: string,
): Promise<CommitDetailsPayload> {
  const remoteUrls = await repository.getRemoteUrls();
  const hasRemote = getWebRemote(remoteUrls) != null;
  const avatar = avatarsEnabled() && details.authorEmail ? getAvatarUrl(details.authorEmail, 80) : undefined;
  const body = details.message.startsWith(details.subject)
    ? details.message.slice(details.subject.length).trim()
    : details.message;

  return {
    placement: 'panel',
    root: repository.root,
    repoName: repository.name,
    sha: details.sha,
    shortSha: details.shortSha,
    subject: details.subject,
    message: details.message,
    body,
    author: details.author,
    authorEmail: details.authorEmail,
    authorInitials: authorInitials(details.author),
    authorAvatar: avatar,
    authorDate: details.authorDate.getTime(),
    authorDateText: formatDateTime(details.authorDate, locale),
    authorRelative: formatRelativeDate(details.authorDate, locale),
    committer: details.committer,
    committerEmail: details.committerEmail,
    committerDateText: formatDateTime(details.committerDate, locale),
    parents: details.parents,
    refs: details.refs.map(ref => ({ type: ref.type, name: ref.name })),
    hasRemote,
    stats: details.stats,
    files: details.files.map(file => ({
      path: file.path,
      oldPath: file.oldPath,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binary,
    })),
  };
}

export async function createGraphPayload(
  repository: GitRepository,
  placement: 'view' | 'panel',
  locale: string,
): Promise<GraphPayload> {
  const limit = Config.get(ConfigKeys.graphLimit, 500);
  const [commits, currentBranch, repoOptions] = await Promise.all([
    repository.getGraphCommits(limit),
    repository.getCurrentBranch(),
    Promise.all(
      GitService.repositories.map(async repo => ({
        root: repo.root,
        name: repo.name,
        branch: await repo.getCurrentBranch(),
      })),
    ),
  ]);

  const layout = computeGraphLayout(commits);
  const laneWidth = layout.laneCount > 12 ? 9 : 16;
  const graphWidth = Math.max(52, Math.min(layout.laneCount * laneWidth + 16, 280));
  const rows: GraphCommitRow[] = commits.map((commit, index) => {
    const layoutRow = layout.rows[index];
    const avatar = avatarsEnabled() && commit.authorEmail ? getAvatarUrl(commit.authorEmail, 36) : undefined;
    return {
      sha: commit.sha,
      shortSha: commit.shortSha,
      subject: commit.subject,
      author: commit.author,
      authorInitials: authorInitials(commit.author),
      authorAvatar: avatar,
      relative: formatRelativeDate(commit.authorDate, locale),
      absolute: formatDateTime(commit.authorDate, locale),
      refs: commit.refs.map(ref => ({ type: ref.type, name: ref.name })),
      lane: layoutRow?.lane ?? 0,
      passThrough: layoutRow?.passThrough ?? [],
      edges: layoutRow?.edges ?? [],
      isHead: commit.refs.some(ref => ref.type === 'head'),
    };
  });

  return {
    placement,
    root: repository.root,
    repoName: repository.name,
    currentBranch,
    repos: repoOptions,
    rows,
    laneCount: layout.laneCount,
    laneWidth,
    rowHeight: 30,
    graphWidth,
    total: commits.length,
    limit,
    truncated: commits.length >= limit,
    locale,
  };
}

export type { GitCommit };
