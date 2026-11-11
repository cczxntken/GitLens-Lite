import {
  MarkdownString,
  ThemeIcon,
  TreeItem,
  TreeItemCollapsibleState,
  Uri,
} from 'vscode';
import { Commands, ViewItemContext } from '../constants';
import { formatDateOnly, formatDateTime, formatRelativeDate, truncateText } from '../git/formats';
import type {
  GitBranch,
  GitCommit,
  GitCommitFile,
  GitContributor,
  GitRemote,
  GitStash,
  GitStatusFile,
  GitTag,
} from '../git/models';
import type { GitRepository } from '../services/gitService';
import { AvatarService, avatarKey } from '../services/avatarService';
import { createNode, type GitViewNode } from './base';
import { HistoryTargetQuery } from './historyDecoration';

export interface CommitItemsOptions {
  /** 文件/行历史的目标文件相对路径；匹配时强调该文件行。 */
  highlightPath?: string;
}

function commitTooltip(commit: GitCommit, root: string): MarkdownString {
  const markdown = new MarkdownString(undefined, true);
  markdown.supportThemeIcons = true;
  markdown.appendMarkdown(`**${truncateText(commit.subject, 100)}**\n\n`);
  markdown.appendMarkdown(
    `${commit.author} · ${formatDateTime(commit.authorDate, 'zh-cn')} · \`${commit.shortSha}\`\n\n`,
  );
  if (commit.message && commit.message !== commit.subject) {
    markdown.appendMarkdown(`${truncateText(commit.message, 500)}\n\n`);
  }
  if (commit.refs.length > 0) {
    markdown.appendMarkdown(commit.refs.map(ref => `\`${ref.name}\``).join(' ') + '\n\n');
  }
  markdown.appendMarkdown(`[查看提交](command:${Commands.showCommitDetails}?${encodeURIComponent(JSON.stringify({ root, sha: commit.sha }))})`);
  return markdown;
}

export function commitItem(
  repository: GitRepository,
  commit: GitCommit,
  avatar?: Uri,
  options?: CommitItemsOptions,
): GitViewNode {
  const item = new TreeItem(truncateText(commit.subject, 90), TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:commit:${commit.sha}`;
  item.description = `${commit.author} · ${formatRelativeDate(commit.authorDate, 'zh-cn')}`;
  item.tooltip = commitTooltip(commit, repository.root);
  item.iconPath = avatar ?? new ThemeIcon('git-commit');
  item.contextValue = ViewItemContext.commit;
  item.command = {
    command: Commands.showCommitDetails,
    title: '显示提交详情',
    arguments: [{ root: repository.root, sha: commit.sha }],
  };

  return createNode(
    item,
    'commit',
    async () => {
      const details = await repository.getCommitDetails(commit.sha);
      if (details == null) return [];
      return details.files.map(file => commitFileItem(repository, commit.sha, file, options));
    },
    {
      root: repository.root,
      sha: commit.sha,
      subject: commit.subject,
      author: commit.author,
      authorEmail: commit.authorEmail,
      authorDate: commit.authorDate.getTime(),
    },
  );
}

export async function commitItems(
  repository: GitRepository,
  commits: readonly GitCommit[],
  options?: CommitItemsOptions,
): Promise<GitViewNode[]> {
  const avatars = await AvatarService.resolveAvatars(commits);
  return commits.map(commit => commitItem(repository, commit, avatars.get(avatarKey(commit)), options));
}

export function commitFileItem(
  repository: GitRepository,
  sha: string,
  file: GitCommitFile,
  options?: CommitItemsOptions,
): GitViewNode {
  const slash = file.path.lastIndexOf('/');
  const base = slash === -1 ? file.path : file.path.slice(slash + 1);
  const directory = slash === -1 ? '' : file.path.slice(0, slash + 1);
  const stats = file.binary ? '二进制' : `+${file.additions} −${file.deletions}`;
  const status = statusLabels[file.status] ?? '已更改';

  const highlightPath = options?.highlightPath;
  const highlighted =
    highlightPath != null && (file.path === highlightPath || file.oldPath === highlightPath);

  const item = new TreeItem(base, TreeItemCollapsibleState.None);
  item.id = `${repository.root}:file:${sha}:${file.path}`;
  // TreeView 的描述从左侧开始截断；统计放在前面，窄侧边栏下也不会被路径挤掉。
  item.description = directory ? `${stats}  ${directory}` : stats;
  item.tooltip = highlighted
    ? `当前文件\n${status}\n${file.path}\n${stats}${file.oldPath ? `\n重命名自: ${file.oldPath}` : ''}`
    : `${status}\n${file.path}\n${stats}${file.oldPath ? `\n重命名自: ${file.oldPath}` : ''}`;
  // 仅设置 resourceUri，让 VS Code 使用文件图标主题显示 C#/CSV 等文件类型图标。
  const resource = Uri.joinPath(Uri.file(repository.root), ...file.path.split('/').filter(Boolean));
  // TreeView 不支持字重，当前文件通过强调色 + 标签高亮 + 角标突出显示。
  if (highlighted) {
    item.label = { label: base, highlights: [[0, base.length]] };
    item.resourceUri = resource.with({ query: HistoryTargetQuery });
  } else {
    item.resourceUri = resource;
  }
  item.contextValue = ViewItemContext.commitFile;
  item.command = {
    command: Commands.openCommitFile,
    title: '打开提交中的文件',
    arguments: [{ root: repository.root, sha, path: file.path }],
  };
  return createNode(item, 'commitFile', undefined, { root: repository.root, sha, path: file.path });
}

export function branchItem(repository: GitRepository, branch: GitBranch): GitViewNode {
  const item = new TreeItem(branch.name, TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:branch:${branch.fullName}`;
  const tracking: string[] = [];
  if (branch.isCurrent) tracking.push('当前');
  if (branch.ahead > 0) tracking.push(`↑${branch.ahead}`);
  if (branch.behind > 0) tracking.push(`↓${branch.behind}`);
  if (branch.upstream && !branch.isCurrent) tracking.push(`跟踪 ${branch.upstream}`);
  item.description = tracking.join(' · ');

  const tooltip = new MarkdownString(undefined, true);
  tooltip.supportThemeIcons = true;
  tooltip.appendMarkdown(`**${branch.name}**${branch.isCurrent ? '（当前分支）' : ''}\n\n`);
  tooltip.appendMarkdown(
    `\`${branch.sha.slice(0, 7)}\`${branch.date ? ` · ${formatRelativeDate(branch.date, 'zh-cn')}` : ''}\n\n`,
  );
  if (branch.upstream) {
    tooltip.appendMarkdown(
      `跟踪 \`${branch.upstream}\`${branch.ahead > 0 || branch.behind > 0 ? ` · ↑${branch.ahead} ↓${branch.behind}` : ''}\n\n`,
    );
  }
  if (branch.subject) {
    tooltip.appendMarkdown(`${truncateText(branch.subject, 120)}\n\n`);
  }
  tooltip.appendMarkdown(`[查看分支详情](command:${Commands.showBranchDetails}?${encodeURIComponent(JSON.stringify({ root: repository.root, branch: branch.name, fullName: branch.fullName }))})`);
  item.tooltip = tooltip;

  item.iconPath = new ThemeIcon('git-branch');
  item.contextValue = branch.isRemote
    ? ViewItemContext.remoteBranch
    : branch.isCurrent
      ? ViewItemContext.currentBranch
      : ViewItemContext.branch;
  item.command = {
    command: Commands.showBranchDetails,
    title: '显示分支详情',
    arguments: [{ root: repository.root, branch: branch.name, fullName: branch.fullName }],
  };

  return createNode(
    item,
    branch.isRemote ? 'remoteBranch' : 'branch',
    async () => {
      const commits = await repository.getCommits(branch.name, 25);
      return commitItems(repository, commits);
    },
    { root: repository.root, branch: branch.name, fullName: branch.fullName, sha: branch.sha, isCurrent: branch.isCurrent },
  );
}

export function remoteItem(repository: GitRepository, remote: GitRemote): GitViewNode {
  const item = new TreeItem(remote.name, TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:remote:${remote.name}`;
  item.description = remote.fetchUrl;
  item.tooltip = `${remote.name}\nfetch: ${remote.fetchUrl}\npush: ${remote.pushUrl}`;
  item.iconPath = new ThemeIcon('cloud');
  item.contextValue = ViewItemContext.remote;

  return createNode(
    item,
    'remote',
    async () => {
      const branches = await repository.getBranches();
      const remoteBranches = branches.filter(branch => branch.isRemote && branch.remote === remote.name);
      return remoteBranches.map(branch => branchItem(repository, branch));
    },
    { root: repository.root, remote: remote.name },
  );
}

export function tagItem(repository: GitRepository, tag: GitTag): GitViewNode {
  const item = new TreeItem(tag.name, TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:tag:${tag.name}`;
  item.description = tag.date ? formatDateOnly(tag.date) : '';
  item.tooltip = `${tag.name}${tag.subject ? `\n${tag.subject}` : ''}\n\`${tag.sha.slice(0, 7)}\``;
  item.iconPath = new ThemeIcon('tag');
  item.contextValue = ViewItemContext.tag;
  item.command = {
    command: Commands.showCommitDetails,
    title: '显示标签提交',
    arguments: [{ root: repository.root, sha: tag.sha }],
  };

  return createNode(
    item,
    'tag',
    async () => {
      const commits = await repository.getCommits(tag.sha, 1);
      return commitItems(repository, commits);
    },
    { root: repository.root, sha: tag.sha, name: tag.name },
  );
}

export function stashItem(repository: GitRepository, stash: GitStash): GitViewNode {
  const item = new TreeItem(`stash@{${stash.index}}: ${truncateText(stash.message, 60)}`, TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:stash:${stash.sha}`;
  item.description = stash.date ? formatRelativeDate(stash.date, 'zh-cn') : '';
  item.tooltip = `${stash.message}\n\`${stash.sha.slice(0, 7)}\``;
  item.iconPath = new ThemeIcon('archive');
  item.contextValue = ViewItemContext.stash;

  return createNode(
    item,
    'stash',
    async () => {
      const details = await repository.getCommitDetails(stash.sha);
      return details?.files.map(file => commitFileItem(repository, stash.sha, file)) ?? [];
    },
    { root: repository.root, sha: stash.sha },
  );
}

export function contributorItem(repository: GitRepository, contributor: GitContributor, avatar?: Uri): GitViewNode {
  const item = new TreeItem(contributor.name || contributor.email, TreeItemCollapsibleState.Collapsed);
  item.id = `${repository.root}:contributor:${contributor.email || contributor.name}`;
  item.description = `${contributor.commits} 次提交`;
  item.tooltip = `${contributor.name}${contributor.email ? ` <${contributor.email}>` : ''}\n${contributor.commits} 次提交`;
  item.iconPath = avatar ?? new ThemeIcon('person');
  item.contextValue = ViewItemContext.contributor;

  return createNode(
    item,
    'contributor',
    async () => {
      const commits = await repository.getCommitsByAuthor(contributor.email || contributor.name, 30);
      return commitItems(repository, commits);
    },
    { root: repository.root, name: contributor.name, email: contributor.email },
  );
}

const statusLabels: Record<GitStatusFile['status'], string> = {
  added: '已添加',
  modified: '已修改',
  deleted: '已删除',
  renamed: '已重命名',
  copied: '已复制',
  untracked: '未跟踪',
  conflicted: '冲突',
  ignored: '已忽略',
  unknown: '已更改',
};

export function statusFileItem(repository: GitRepository, file: GitStatusFile): GitViewNode {
  const isDirectory = file.path.endsWith('/');
  const cleanPath = isDirectory ? file.path.replace(/\/+$/, '') : file.path;
  const slash = cleanPath.lastIndexOf('/');
  const base = `${slash === -1 ? cleanPath : cleanPath.slice(slash + 1)}${isDirectory ? '/' : ''}`;
  const directory = slash === -1 ? '' : cleanPath.slice(0, slash + 1);
  const status = statusLabels[file.status] ?? '已更改';
  const flags = [file.staged ? '已暂存' : '', file.workingTree ? '工作区有更改' : ''].filter(Boolean).join(' · ');

  const item = new TreeItem(base, TreeItemCollapsibleState.None);
  item.id = `${repository.root}:status:${file.path}`;
  // 文件状态由 Git 文件装饰（M/U 等）显示在右侧；目录没有装饰，补充状态文本。
  item.description = isDirectory ? (directory ? `${directory}  ${status}` : status) : directory;
  item.tooltip = `${status}${isDirectory ? '（目录）' : ''}\n${file.path}${file.oldPath ? `\n重命名自: ${file.oldPath}` : ''}${flags ? `\n${flags}` : ''}`;
  // 与提交文件列表一致：仅设置 resourceUri，使用文件类型/文件夹图标。
  item.resourceUri = Uri.joinPath(Uri.file(repository.root), ...cleanPath.split('/').filter(Boolean));
  item.contextValue = ViewItemContext.statusFile;
  if (!isDirectory) {
    item.command = {
      command: Commands.diffWithWorking,
      title: '与工作区比较',
      arguments: [{ root: repository.root, path: file.path }],
    };
  }
  return createNode(item, 'statusFile', undefined, { root: repository.root, path: file.path });
}

export function folderItem(label: string, children: () => Promise<GitViewNode[]>, idPrefix: string): GitViewNode {
  const item = new TreeItem(label, TreeItemCollapsibleState.Collapsed);
  item.id = idPrefix;
  item.iconPath = new ThemeIcon('folder');
  item.contextValue = ViewItemContext.folder;
  return createNode(item, 'folder', children);
}

export function groupItem(
  label: string,
  children: () => Promise<GitViewNode[]>,
  options: { description?: string; icon?: string; id?: string } = {},
): GitViewNode {
  const item = new TreeItem(label, TreeItemCollapsibleState.Expanded);
  item.id = options.id ?? `group:${label}`;
  item.description = options.description;
  item.iconPath = new ThemeIcon(options.icon ?? 'list-unordered');
  return createNode(item, 'group', children);
}

export function repositoryItem(
  repository: GitRepository,
  currentBranch: string | undefined,
  children: () => Promise<GitViewNode[]>,
): GitViewNode {
  const item = new TreeItem(repository.name, TreeItemCollapsibleState.Expanded);
  item.id = `${repository.root}:repository`;
  item.description = currentBranch ?? repository.displayPath;
  item.tooltip = `${repository.name}\n${repository.root}${currentBranch ? `\n当前分支: ${currentBranch}` : ''}`;
  item.iconPath = new ThemeIcon('repo');
  item.contextValue = ViewItemContext.repository;
  return createNode(item, 'repository', children, { root: repository.root });
}

export function loadMoreItem(command: string): GitViewNode {
  const item = new TreeItem('加载更多', TreeItemCollapsibleState.None);
  item.id = `gitlens-lite:more:${command}`;
  // 不放图标，让文本组在列表中部更接近居中；整行仍可点击。
  item.description = '+10';
  item.tooltip = '再加载 10 条记录';
  item.contextValue = ViewItemContext.more;
  item.command = { command, title: '加载更多' };
  return createNode(item, 'more');
}

export function messageItem(label: string, icon = 'info'): GitViewNode {
  const item = new TreeItem(label, TreeItemCollapsibleState.None);
  item.iconPath = new ThemeIcon(icon);
  item.contextValue = ViewItemContext.message;
  return createNode(item, 'message');
}

export function branchTreeItem(
  label: string,
  id: string,
  children: () => Promise<GitViewNode[]>,
): GitViewNode {
  return folderItem(label, children, id);
}
