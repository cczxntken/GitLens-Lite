import { existsSync } from 'node:fs';
import * as path from 'node:path';
import {
  ProgressLocation,
  ThemeIcon,
  Uri,
  commands,
  env,
  window,
  workspace,
  type Disposable,
  type QuickPickItem,
} from 'vscode';
import type { AnnotationsController } from '../annotations/annotationsController';
import { Config } from '../config';
import { Commands, Views } from '../constants';
import { formatRelativeDate, truncateText } from '../git/formats';
import type { GitCommit, GitCommitDetails } from '../git/models';
import { getWebRemote, type WebRemote } from '../git/remote';
import { Logger } from '../log';
import { GitContentProvider } from '../services/gitContentProvider';
import { GitService, type GitRepository } from '../services/gitService';
import type { ViewsController } from '../views';
import type { GitCodeLensProvider } from '../features/codeLens';
import type { CommitDetailsController } from '../webviews/commitDetailsPanel';
import { GraphPanel } from '../webviews/graphPanel';
import type { GraphViewProvider } from '../webviews/graphView';

interface CommandArgs {
  root?: string;
  sha?: string;
  path?: string;
  fsPath?: string;
  branch?: string;
  name?: string;
  line?: number;
}

interface CommitQuickPick extends QuickPickItem {
  sha: string;
}

export interface CommandServices {
  extensionUri: Uri;
  annotations: AnnotationsController;
  views: ViewsController;
  codeLens: GitCodeLensProvider;
  commitDetails: CommitDetailsController;
  graphView: GraphViewProvider;
}

function readArgs(value: unknown): CommandArgs {
  if (value == null) return {};
  if (value instanceof Uri) return { fsPath: value.fsPath };
  if (typeof value !== 'object') return {};

  const data = (value as { data?: unknown }).data;
  const source = (data != null && typeof data === 'object' ? data : value) as Record<string, unknown>;
  const result: CommandArgs = {};
  for (const key of ['root', 'sha', 'path', 'fsPath', 'branch', 'name'] as const) {
    const item = source[key];
    if (typeof item === 'string') result[key] = item;
  }
  if (typeof source.line === 'number') result.line = source.line;
  return result;
}

function getFileUri(args: CommandArgs): Uri | undefined {
  if (args.fsPath) return Uri.file(args.fsPath);
  const editor = window.activeTextEditor;
  return editor?.document.uri.scheme === 'file' ? editor.document.uri : undefined;
}

async function getRepository(args: CommandArgs = {}): Promise<GitRepository | undefined> {
  if (args.root) return GitService.findRepository(args.root);
  const uri = getFileUri(args);
  if (uri != null) return GitService.resolveRepository(uri);
  return GitService.getActiveRepository();
}

interface LineInfo {
  repository: GitRepository;
  fsPath: string;
  sha: string;
  line: number;
  isUncommitted: boolean;
}

async function getCurrentLineInfo(): Promise<LineInfo | undefined> {
  const editor = window.activeTextEditor;
  if (editor == null || editor.document.uri.scheme !== 'file') return undefined;
  const repository = await GitService.resolveRepository(editor.document.uri);
  if (repository == null) return undefined;
  const blame = await repository.getBlame(editor.document.uri.fsPath);
  const line = editor.selection.active.line + 1;
  const blameLine = blame?.byLine.get(line);
  if (blameLine == null) return undefined;
  return {
    repository,
    fsPath: editor.document.uri.fsPath,
    sha: blameLine.sha,
    line,
    isUncommitted: blameLine.isUncommitted,
  };
}

async function requireRepository(args: CommandArgs = {}): Promise<GitRepository | undefined> {
  const repository = await getRepository(args);
  if (repository == null) {
    void window.showWarningMessage('GitLens Lite: 当前没有可用的 Git 仓库。');
  }
  return repository;
}

function commitQuickPick(commit: GitCommit): CommitQuickPick {
  const locale = Config.getLocale();
  const refs = commit.refs.map(ref => ref.name).join(' ');
  return {
    label: truncateText(commit.subject, 90),
    description: `${commit.author}, ${formatRelativeDate(commit.authorDate, locale)}`,
    detail: `${commit.shortSha}${refs ? ` · ${refs}` : ''}`,
    iconPath: new ThemeIcon('git-commit'),
    sha: commit.sha,
  };
}

async function pickCommit(_repository: GitRepository, commits: GitCommit[], placeHolder: string): Promise<GitCommit | undefined> {
  if (commits.length === 0) {
    void window.showInformationMessage('GitLens Lite: 没有找到提交。');
    return undefined;
  }
  const bySha = new Map(commits.map(commit => [commit.sha, commit]));
  const picked = await window.showQuickPick(commits.map(commitQuickPick), {
    placeHolder,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked != null ? bySha.get(picked.sha) : undefined;
}

async function showCommit(repository: GitRepository, sha: string): Promise<void> {
  await services.commitDetails.show(repository.root, sha);
}

async function resolveCommit(args: CommandArgs): Promise<{ repository: GitRepository; sha: string } | undefined> {
  const repository = await getRepository(args);
  if (repository == null) return undefined;

  if (args.root && args.sha) {
    return { repository, sha: args.sha };
  }
  if (args.branch) {
    const commits = await repository.getCommits(args.branch, 1);
    const commit = commits[0];
    return commit != null ? { repository, sha: commit.sha } : undefined;
  }
  if (args.sha) {
    return { repository, sha: args.sha };
  }

  const info = await getCurrentLineInfo();
  if (info != null) {
    if (info.isUncommitted) {
      void window.showInformationMessage('GitLens Lite: 当前行尚无提交，无法获取提交信息。');
      return undefined;
    }
    return { repository: info.repository, sha: info.sha };
  }
  return undefined;
}

async function remoteFor(repository: GitRepository): Promise<WebRemote | undefined> {
  const urls = await repository.getRemoteUrls();
  return getWebRemote(urls);
}

async function openRemoteUrl(url: string | undefined): Promise<void> {
  if (!url) {
    void window.showWarningMessage('GitLens Lite: 无法从远程地址生成网页链接。');
    return;
  }
  await env.openExternal(Uri.parse(url));
}

async function copyRemoteUrl(url: string | undefined): Promise<void> {
  if (!url) {
    void window.showWarningMessage('GitLens Lite: 无法从远程地址生成网页链接。');
    return;
  }
  await env.clipboard.writeText(url);
  window.setStatusBarMessage('已复制远程链接', 2000);
}

async function openDiff(left: Uri, right: Uri, title: string): Promise<void> {
  await commands.executeCommand('vscode.diff', left, right, title);
}

async function openWorkingDiff(repository: GitRepository, filePath: string): Promise<void> {
  const absolute = path.join(repository.root, filePath);
  const exists = existsSync(absolute);
  const left = GitContentProvider.createUri(repository, 'HEAD', filePath);
  const right = exists ? Uri.file(absolute) : GitContentProvider.createUri(repository, '', '');
  await openDiff(
    left,
    right,
    `${path.basename(filePath)} (HEAD ↔ ${exists ? '工作区' : '已删除'})`,
  );
}

async function openCommitFileDiff(repository: GitRepository, details: GitCommitDetails, filePath: string): Promise<void> {
  const file = details.files.find(item => item.path === filePath || item.oldPath === filePath);
  if (file == null) {
    void window.showWarningMessage(`GitLens Lite: 提交 ${details.shortSha} 中找不到文件 ${filePath}。`);
    return;
  }

  const parent = details.parents[0];
  const leftRef = parent == null || file.status === 'added' ? '' : parent;
  const rightRef = file.status === 'deleted' ? '' : details.sha;
  const leftPath = file.oldPath ?? file.path;
  const left = GitContentProvider.createUri(repository, leftRef, leftPath);
  const right = GitContentProvider.createUri(repository, rightRef, file.path);
  const parentLabel = parent != null ? parent.slice(0, 7) : '空树';
  await openDiff(left, right, `${path.basename(file.path)} (${parentLabel} ↔ ${details.shortSha})`);
}

async function pickCommitFile(repository: GitRepository, details: GitCommitDetails): Promise<void> {
  if (details.files.length === 0) {
    void window.showInformationMessage('GitLens Lite: 该提交没有可比较的文件。');
    return;
  }
  if (details.files.length === 1) {
    await openCommitFileDiff(repository, details, details.files[0]!.path);
    return;
  }
  const picked = await window.showQuickPick(
    details.files.map(file => ({
      label: file.path,
      description: file.binary ? '二进制' : `+${file.additions} −${file.deletions}`,
      filePath: file.path,
    })),
    { placeHolder: '选择要比较的文件', matchOnDescription: true },
  );
  if (picked != null) {
    await openCommitFileDiff(repository, details, picked.filePath);
  }
}

function refreshAll(services: CommandServices): void {
  GitService.refresh();
  services.views.refreshAll();
  services.codeLens.refresh();
  services.graphView.refresh();
  GraphPanel.refreshCurrent();
  services.annotations.updateGlobalContext();
}

let services: CommandServices;

export function registerCommands(dependencies: CommandServices): Disposable {
  services = dependencies;
  const disposables: Disposable[] = [];

  const register = (command: string, handler: (...args: unknown[]) => Promise<void> | void): void => {
    disposables.push(
      commands.registerCommand(command, async (...args: unknown[]) => {
        try {
          await handler(...args);
        } catch (error) {
          Logger.error(`命令 ${command}`, error);
          void window.showErrorMessage('GitLens Lite: 命令执行失败，请查看“GitLens Lite”输出日志。');
        }
      }),
    );
  };

  register(Commands.toggleLineBlame, () => {
    services.annotations.toggleLineBlame();
  });

  register(Commands.toggleFileBlame, () => {
    services.annotations.toggleFileBlame();
  });

  register(Commands.toggleFileHeatmap, () => {
    services.annotations.toggleHeatmap();
  });

  register(Commands.toggleFileChanges, () => {
    services.annotations.toggleChanges();
  });

  register(Commands.clearAnnotations, () => {
    services.annotations.clearAll();
  });

  register(Commands.showCommitDetails, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    if (args.branch) {
      const commits = await repository.getCommits(args.branch, 1);
      if (commits[0] != null) {
        await showCommit(repository, commits[0].sha);
        return;
      }
    }

    const target = await resolveCommit(args);
    if (target != null) {
      await showCommit(target.repository, target.sha);
      return;
    }

    const commits = await repository.getCommits(undefined, 50);
    const picked = await pickCommit(repository, commits, '选择提交以查看详情');
    if (picked != null) await showCommit(repository, picked.sha);
  });

  register(Commands.showQuickCommit, async () => {
    const repository = await requireRepository();
    if (repository == null) return;
    const commits = await repository.getCommits(undefined, 50);
    const picked = await pickCommit(repository, commits, '选择提交以查看详情');
    if (picked != null) await showCommit(repository, picked.sha);
  });

  register(Commands.showFileHistory, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const uri = getFileUri(args);
    if (uri == null) {
      void window.showWarningMessage('GitLens Lite: 请先打开一个文件。');
      return;
    }
    const commits = await repository.getFileHistory(uri.fsPath, 100);
    const picked = await pickCommit(repository, commits, `${path.basename(uri.fsPath)} 的提交历史`);
    if (picked != null) await showCommit(repository, picked.sha);
  });

  register(Commands.showLineHistory, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const uri = getFileUri(args);
    if (uri == null) {
      void window.showWarningMessage('GitLens Lite: 请先打开一个文件。');
      return;
    }
    const line = args.line ?? (window.activeTextEditor?.selection.active.line ?? 0) + 1;
    const commits = await repository.getLineHistory(uri.fsPath, line, 20);
    const picked = await pickCommit(repository, commits, `第 ${line} 行的提交历史`);
    if (picked != null) await showCommit(repository, picked.sha);
  });

  register(Commands.showGraph, async arg => {
    const args = readArgs(arg);
    const repository = await getRepository(args);
    if (repository == null) {
      void window.showWarningMessage('GitLens Lite: 当前没有可用的 Git 仓库。');
      return;
    }
    services.graphView.setRoot(repository.root);
    GraphPanel.show(services.extensionUri, repository.root, (root, sha) => {
      void services.commitDetails.show(root, sha);
    });
  });

  register(Commands.refresh, () => {
    refreshAll(services);
  });

  register(Commands.copySha, async arg => {
    const target = await resolveCommit(readArgs(arg));
    if (target == null) {
      void window.showWarningMessage('GitLens Lite: 无法确定要复制的提交。');
      return;
    }
    await env.clipboard.writeText(target.sha);
    window.setStatusBarMessage('已复制提交哈希', 2000);
  });

  register(Commands.copyMessage, async arg => {
    const target = await resolveCommit(readArgs(arg));
    if (target == null) {
      void window.showWarningMessage('GitLens Lite: 无法确定要复制的提交。');
      return;
    }
    const details = await target.repository.getCommitDetails(target.sha);
    if (details == null) {
      void window.showWarningMessage('GitLens Lite: 无法读取提交信息。');
      return;
    }
    await env.clipboard.writeText(details.message);
    window.setStatusBarMessage('已复制提交信息', 2000);
  });

  register(Commands.copyRemoteCommitUrl, async arg => {
    const target = await resolveCommit(readArgs(arg));
    if (target == null) {
      void window.showWarningMessage('GitLens Lite: 无法确定要复制的提交。');
      return;
    }
    const remote = await remoteFor(target.repository);
    await copyRemoteUrl(remote?.commitUrl(target.sha));
  });

  register(Commands.openCommitOnRemote, async arg => {
    const target = await resolveCommit(readArgs(arg));
    if (target == null) {
      void window.showWarningMessage('GitLens Lite: 无法确定要打开的提交。');
      return;
    }
    const remote = await remoteFor(target.repository);
    await openRemoteUrl(remote?.commitUrl(target.sha));
  });

  register(Commands.openFileOnRemote, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const uri = getFileUri(args);
    if (uri == null) {
      void window.showWarningMessage('GitLens Lite: 请先打开一个文件。');
      return;
    }
    const relative = repository.relativePath(uri.fsPath);
    if (relative == null) {
      void window.showWarningMessage('GitLens Lite: 该文件不在当前仓库中。');
      return;
    }
    const remote = await remoteFor(repository);
    if (remote == null) {
      void window.showWarningMessage('GitLens Lite: 当前仓库没有可识别的远程地址。');
      return;
    }
    const head = (await repository.getCommits(undefined, 1))[0];
    if (head == null) {
      void window.showWarningMessage('GitLens Lite: 当前分支还没有提交。');
      return;
    }
    const editor = window.activeTextEditor;
    const startLine = editor?.document.uri.fsPath === uri.fsPath ? editor.selection.start.line + 1 : undefined;
    const endLine = editor?.document.uri.fsPath === uri.fsPath ? editor.selection.end.line + 1 : undefined;
    await openRemoteUrl(remote.fileUrl(head.sha, relative, startLine, endLine));
  });

  register(Commands.diffWithPrevious, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    if (args.sha) {
      const details = await repository.getCommitDetails(args.sha);
      if (details == null) {
        void window.showWarningMessage('GitLens Lite: 无法读取该提交。');
        return;
      }
      await pickCommitFile(repository, details);
      return;
    }

    const uri = getFileUri(args);
    if (uri == null) {
      void window.showWarningMessage('GitLens Lite: 请先打开一个文件。');
      return;
    }
    const relative = repository.relativePath(uri.fsPath);
    if (relative == null) {
      void window.showWarningMessage('GitLens Lite: 该文件不在当前仓库中。');
      return;
    }

    const lens = await repository.getFileLens(uri.fsPath);
    if (lens.commit == null) {
      void window.showInformationMessage('GitLens Lite: 该文件还没有提交历史。');
      return;
    }
    const details = await repository.getCommitDetails(lens.commit.sha);
    if (details == null) {
      void window.showWarningMessage('GitLens Lite: 无法读取该文件的最近一次提交。');
      return;
    }
    const parent = details.parents[0];
    const file = details.files.find(item => item.path === relative || item.oldPath === relative);
    const leftPath = file?.oldPath ?? relative;
    const left = GitContentProvider.createUri(repository, parent ?? '', leftPath);
    const parentLabel = parent != null ? parent.slice(0, 7) : '空树';
    await openDiff(left, uri, `${path.basename(uri.fsPath)} (${parentLabel} ↔ 工作区)`);
  });

  register(Commands.diffWithWorking, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    if (args.path) {
      await openWorkingDiff(repository, args.path);
      return;
    }

    const uri = getFileUri(args);
    if (uri == null) {
      void window.showWarningMessage('GitLens Lite: 请先打开一个文件。');
      return;
    }
    const relative = repository.relativePath(uri.fsPath);
    if (relative == null) {
      void window.showWarningMessage('GitLens Lite: 该文件不在当前仓库中。');
      return;
    }
    await openWorkingDiff(repository, relative);
  });

  register(Commands.openCommitFile, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    if (!args.sha || !args.path) {
      void window.showWarningMessage('GitLens Lite: 缺少提交或文件参数。');
      return;
    }
    const details = await repository.getCommitDetails(args.sha);
    if (details == null) {
      void window.showWarningMessage('GitLens Lite: 无法读取该提交。');
      return;
    }
    await openCommitFileDiff(repository, details, args.path);
  });

  register(Commands.checkoutBranch, async arg => {
    if (!workspace.isTrusted) {
      void window.showWarningMessage('GitLens Lite: 未受信任的工作区不允许切换分支。');
      return;
    }
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    let branch = args.branch ?? args.name;
    if (!branch) {
      const branches = (await repository.getBranches()).filter(item => !item.isRemote);
      const picked = await window.showQuickPick(
        branches.map(item => ({
          label: item.name,
          description: item.isCurrent ? '当前分支' : item.upstream ?? '',
          branch: item.name,
        })),
        { placeHolder: '选择要切换的分支' },
      );
      branch = picked?.branch;
    }
    if (!branch) return;

    const current = await repository.getCurrentBranch();
    if (current === branch) {
      void window.showInformationMessage(`GitLens Lite: 已经在分支 ${branch} 上。`);
      return;
    }

    const confirmed = await window.showWarningMessage(
      `切换到分支 “${branch}”？工作区有未提交改动时 Git 可能会拒绝切换。`,
      { modal: true },
      '切换',
    );
    if (confirmed !== '切换') return;

    const result = await repository.checkoutBranch(branch);
    if (!result.ok) {
      void window.showErrorMessage(`GitLens Lite: 切换分支失败：${result.message}`);
      return;
    }
    refreshAll(services);
    window.setStatusBarMessage(`已切换到分支 ${branch}`, 3000);
  });

  register(Commands.copyBranchName, async arg => {
    const args = readArgs(arg);
    const branch = args.branch ?? args.name;
    if (!branch) {
      void window.showWarningMessage('GitLens Lite: 无法确定要复制的分支。');
      return;
    }
    await env.clipboard.writeText(branch);
    window.setStatusBarMessage('已复制分支名', 2000);
  });

  register(Commands.fetch, async () => {
    if (!workspace.isTrusted) {
      void window.showWarningMessage('GitLens Lite: 未受信任的工作区不允许获取远程更新。');
      return;
    }
    const repository = await requireRepository();
    if (repository == null) return;

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: 'GitLens Lite: 正在获取远程更新…' },
      async () => repository.fetch(),
    );
    if (!result.ok) {
      void window.showErrorMessage(`GitLens Lite: 获取远程更新失败：${result.message}`);
      return;
    }
    refreshAll(services);
    window.setStatusBarMessage('已获取远程更新', 3000);
  });

  register(Commands.gitCommandPalette, async () => {
    const repository = await requireRepository();
    if (repository == null) return;

    interface PaletteItem extends QuickPickItem {
      mode: 'terminal' | 'fetch' | 'graph' | 'branch';
      command?: string;
      requiresConfirm?: boolean;
    }

    const items: PaletteItem[] = [
      { label: '获取远程更新', description: 'git fetch --all --prune', iconPath: new ThemeIcon('cloud-download'), mode: 'fetch' },
      { label: '拉取', description: 'git pull', iconPath: new ThemeIcon('arrow-down'), mode: 'terminal', command: 'git pull', requiresConfirm: true },
      { label: '推送', description: 'git push', iconPath: new ThemeIcon('arrow-up'), mode: 'terminal', command: 'git push', requiresConfirm: true },
      { label: '查看状态', description: 'git status', iconPath: new ThemeIcon('info'), mode: 'terminal', command: 'git status' },
      { label: '最近日志', description: 'git log --oneline -20', iconPath: new ThemeIcon('history'), mode: 'terminal', command: 'git log --oneline -20' },
      { label: '贮藏工作区更改', description: 'git stash push', iconPath: new ThemeIcon('archive'), mode: 'terminal', command: 'git stash push', requiresConfirm: true },
      { label: '应用最新贮藏', description: 'git stash pop', iconPath: new ThemeIcon('archive'), mode: 'terminal', command: 'git stash pop', requiresConfirm: true },
      { label: '切换分支…', iconPath: new ThemeIcon('git-branch'), mode: 'branch' },
      { label: '打开提交图', iconPath: new ThemeIcon('git-branch'), mode: 'graph' },
    ];

    const picked = await window.showQuickPick(items, {
      placeHolder: 'GitLens Lite: 选择要执行的 Git 操作',
      matchOnDescription: true,
    });
    if (picked == null) return;

    if (picked.mode === 'fetch') {
      await commands.executeCommand(Commands.fetch);
      return;
    }
    if (picked.mode === 'branch') {
      await commands.executeCommand(Commands.checkoutBranch);
      return;
    }
    if (picked.mode === 'graph') {
      await commands.executeCommand(Commands.showGraph);
      return;
    }
    if (picked.command == null) return;

    if (picked.requiresConfirm) {
      const confirmed = await window.showWarningMessage(`执行 “${picked.command}”？`, { modal: true }, '执行');
      if (confirmed !== '执行') return;
    }

    const terminal = window.createTerminal({ name: `GitLens Lite · ${repository.name}`, cwd: repository.root });
    terminal.show();
    terminal.sendText(picked.command);
  });

  register(Commands.selectRepository, async () => {
    if (GitService.repositories.length === 0) {
      void window.showWarningMessage('GitLens Lite: 当前没有检测到 Git 仓库。');
      return;
    }
    const picked = await window.showQuickPick(
      GitService.repositories.map(repository => ({
        label: repository.name,
        description: repository.displayPath,
        root: repository.root,
      })),
      { placeHolder: '选择要在提交图中显示的仓库', matchOnDescription: true },
    );
    if (picked == null) return;
    services.graphView.setRoot(picked.root);
    await commands.executeCommand(`${Views.graph}.focus`);
    services.graphView.refresh();
  });

  register(Commands.openSettings, async () => {
    await commands.executeCommand('workbench.action.openSettings', 'gitlens-lite');
  });

  return {
    dispose(): void {
      for (const disposable of disposables) {
        disposable.dispose();
      }
      disposables.length = 0;
    },
  };
}
