import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { authorInitials, formatDateTime, formatRelativeDate } from '../git/formats';
import type { GitCommitDetails, GitRef } from '../git/models';
import { getWebRemote } from '../git/remote';
import type { GitRepository } from '../services/gitService';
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

