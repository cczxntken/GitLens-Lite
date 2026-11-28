import { existsSync } from 'node:fs';
import * as path from 'node:path';
import {
  CancellationTokenSource,
  ProgressLocation,
  ThemeIcon,
  Uri,
  commands,
  env,
  extensions,
  window,
  workspace,
  type Disposable,
  type QuickPickItem,
} from 'vscode';
import type { AnnotationsController } from '../annotations/annotationsController';
import { Config } from '../config';
import { Commands, ContextKeys } from '../constants';
import { formatRelativeDate, truncateText } from '../git/formats';
import { isSamePath } from '../git/paths';
import type {
  GitBranch,
  GitCommit,
  GitCommitDetails,
  GitMergeMode,
  GitResetMode,
} from '../git/models';
import { getWebRemote, type WebRemote } from '../git/remote';
import { Logger } from '../log';
import { AiGenerationError } from '../ai/errors';
import type { AiCommitMessageService } from '../services/aiCommitMessage';
import type { AiSettingsService } from '../services/aiSettings';
import { GitContentProvider } from '../services/gitContentProvider';
import { GitService, type GitRepository } from '../services/gitService';
import type { ViewsController } from '../views';
import type { GitCodeLensProvider } from '../features/codeLens';
import type { CommitDetailsController } from '../webviews/commitDetailsPanel';
import type { BranchDetailsController } from '../webviews/branchDetailsPanel';
import type { MergeConflictsController } from '../webviews/mergeConflictsPanel';
import type { AiSettingsPanelController } from '../webviews/aiSettingsPanel';

interface CommandArgs {
  root?: string;
  sha?: string;
  path?: string;
  fsPath?: string;
  branch?: string;
  fullName?: string;
  name?: string;
  line?: number;
}

interface CommitQuickPick extends QuickPickItem {
  sha: string;
}

interface GitExtensionRepository {
  rootUri: Uri;
  inputBox: { value: string };
}

interface GitExtensionApi {
  repositories: GitExtensionRepository[];
}

interface GitExtensionExports {
  getAPI(version: 1): GitExtensionApi;
}

interface BranchQuickPick extends QuickPickItem {
  fullName: string;
}

export interface CommandServices {
  extensionUri: Uri;
  annotations: AnnotationsController;
  views: ViewsController;
  codeLens: GitCodeLensProvider;
  commitDetails: CommitDetailsController;
  branchDetails: BranchDetailsController;
  conflicts: MergeConflictsController;
  ai: AiCommitMessageService;
  aiSettings: AiSettingsService;
  aiSettingsPanel: AiSettingsPanelController;
}

function readArgs(value: unknown): CommandArgs {
  if (value == null) return {};
  if (value instanceof Uri) return { fsPath: value.fsPath };
  if (typeof value !== 'object') return {};

  const data = (value as { data?: unknown }).data;
  const source = (data != null && typeof data === 'object' ? data : value) as Record<string, unknown>;
  const result: CommandArgs = {};
  for (const key of ['root', 'sha', 'path', 'fsPath', 'branch', 'fullName', 'name'] as const) {
    const item = source[key];
    if (typeof item === 'string') result[key] = item;
  }
  if (typeof source.line === 'number') result.line = source.line;

  // SCM 标题栏按钮传入 SourceControl / SourceControlResourceState，rootUri 指向该仓库根目录。
  if (result.fsPath == null) {
    const uri =
      source.rootUri instanceof Uri
        ? source.rootUri
        : source.resourceUri instanceof Uri
          ? source.resourceUri
          : undefined;
    if (uri != null) result.fsPath = uri.fsPath;
  }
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
  if (repository != null) return repository;

  const repositories = GitService.repositories;
  if (repositories.length > 1) {
    const picked = await window.showQuickPick(
      repositories.map(item => ({
        label: item.name,
        description: item.displayPath,
        repository: item,
      })),
      { placeHolder: '选择要操作的 Git 仓库', matchOnDescription: true },
    );
    return picked?.repository;
  }

  void window.showWarningMessage('GitLens Lite: 当前没有可用的 Git 仓库。');
  return undefined;
}

function ensureTrusted(action: string): boolean {
  if (workspace.isTrusted) return true;
  void window.showWarningMessage(`GitLens Lite: 未受信任的工作区不允许${action}。`);
  return false;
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

function branchQuickPick(branch: GitBranch): BranchQuickPick {
  const detail = [branch.sha.slice(0, 7)];
  if (branch.upstream) detail.push(branch.upstream);
  return {
    label: branch.name,
    description: branch.isCurrent ? '当前分支' : branch.isRemote ? '远程分支' : '本地分支',
    detail: detail.join(' · '),
    iconPath: new ThemeIcon(branch.isRemote ? 'cloud' : 'git-branch'),
    fullName: branch.fullName,
  };
}

interface BranchPickOptions {
  excludeCurrent?: boolean;
  localOnly?: boolean;
  preferCurrent?: boolean;
}

async function pickBranch(
  branches: readonly GitBranch[],
  placeHolder: string,
  options: BranchPickOptions = {},
): Promise<GitBranch | undefined> {
  const candidates = branches.filter(
    branch => (!options.localOnly || !branch.isRemote) && (!options.excludeCurrent || !branch.isCurrent),
  );
  if (candidates.length === 0) {
    void window.showInformationMessage('GitLens Lite: 没有符合条件的分支。');
    return undefined;
  }

  const byFullName = new Map(candidates.map(branch => [branch.fullName, branch]));
  const picked = await window.showQuickPick(candidates.map(branchQuickPick), {
    placeHolder,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked != null ? byFullName.get(picked.fullName) : undefined;
}

function findBranch(branches: readonly GitBranch[], args: CommandArgs): GitBranch | undefined {
  if (args.fullName) return branches.find(branch => branch.fullName === args.fullName);
  if (args.branch) return branches.find(branch => branch.name === args.branch);
  return undefined;
}

async function chooseBranch(
  repository: GitRepository,
  args: CommandArgs,
  placeHolder: string,
  options: BranchPickOptions = {},
): Promise<GitBranch | undefined> {
  const branches = await repository.getBranches();
  const found = findBranch(branches, args);
  if (found != null) return found;
  if (args.branch || args.fullName) {
    void window.showWarningMessage('GitLens Lite: 找不到指定的分支。');
    return undefined;
  }
  if (options.preferCurrent) {
    const currentBranch = branches.find(branch => branch.isCurrent && !branch.isRemote);
    if (currentBranch != null) return currentBranch;
  }
  return pickBranch(branches, placeHolder, options);
}

function requireCurrentBranch(currentBranch: string | undefined): currentBranch is string {
  if (currentBranch != null) return true;
  void window.showWarningMessage('GitLens Lite: 当前处于分离 HEAD 状态，请先检出一个本地分支。');
  return false;
}

function reportOperationFailure(prefix: string, message: string): void {
  void window.showErrorMessage(`GitLens Lite: ${prefix}：${truncateText(message, 500)}`);
}

interface PushTarget {
  remote: string;
  remoteBranch?: string;
  setUpstream: boolean;
}

async function resolvePushTarget(repository: GitRepository, branch: GitBranch): Promise<PushTarget | undefined> {
  const remotes = await repository.getRemotes();
  if (remotes.length === 0) {
    void window.showWarningMessage('GitLens Lite: 当前仓库没有配置远程地址，无法推送。');
    return undefined;
  }

  if (branch.upstream) {
    const ordered = [...remotes].sort((a, b) => b.name.length - a.name.length);
    const remote = ordered.find(item => branch.upstream === item.name || branch.upstream!.startsWith(`${item.name}/`));
    if (remote == null) {
      void window.showWarningMessage(`GitLens Lite: 无法确定上游分支 “${branch.upstream}” 对应的远程。`);
      return undefined;
    }
    const remoteBranch = branch.upstream.slice(remote.name.length + 1);
    if (!remoteBranch) {
      void window.showWarningMessage(`GitLens Lite: 上游分支 “${branch.upstream}” 缺少远程分支名。`);
      return undefined;
    }
    return { remote: remote.name, remoteBranch, setUpstream: false };
  }

  let remoteName = remotes.find(item => item.name === 'origin')?.name ?? remotes[0]!.name;
  if (remotes.length > 1) {
    const picked = await window.showQuickPick(
      remotes.map(item => ({ label: item.name, description: item.pushUrl })),
      { placeHolder: `选择推送 “${branch.name}” 的远程` },
    );
    if (picked == null) return undefined;
    remoteName = picked.label;
  }
  return { remote: remoteName, remoteBranch: undefined, setUpstream: true };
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

async function applyCommitMessage(root: string, message: string): Promise<boolean> {
  try {
    const extension = extensions.getExtension<GitExtensionExports>('vscode.git');
    if (extension != null) {
      const exports = extension.isActive ? extension.exports : await extension.activate();
      const api = exports.getAPI(1);
      const repository = api.repositories.find(item => isSamePath(item.rootUri.fsPath, root));
      if (repository != null) {
        repository.inputBox.value = message;
        try {
          await commands.executeCommand('workbench.view.scm');
        } catch (error) {
          Logger.debug('applyCommitMessage.reveal', String(error));
        }
        return true;
      }
      Logger.debug('applyCommitMessage.repository', `vscode.git 中未找到根目录为 ${root} 的仓库`);
    }
  } catch (error) {
    Logger.error('applyCommitMessage', error);
  }

  await env.clipboard.writeText(message);
  void window.showInformationMessage('GitLens Lite: 无法写入 SCM 提交框，生成的信息已复制到剪贴板。');
  return false;
}

function refreshAll(services: CommandServices): void {
  GitService.refresh();
  services.views.refreshAll();
  services.codeLens.refresh();
  services.annotations.updateGlobalContext();
}

let services: CommandServices;
// 生成期间 SCM 标题栏用同一个按钮位置切换为停止按钮，因此只允许存在一个进行中的生成任务。
let commitMessageGeneration: CancellationTokenSource | undefined;

function setCommitMessageGenerating(generating: boolean): void {
  void commands.executeCommand('setContext', ContextKeys.generatingCommitMessage, generating);
}

function endCommitMessageGeneration(cancellation: CancellationTokenSource): void {
  if (commitMessageGeneration !== cancellation) return;
  commitMessageGeneration = undefined;
  setCommitMessageGenerating(false);
}

async function openMergeConflicts(repository: GitRepository): Promise<boolean> {
  const state = await repository.getMergeState();
  if (state == null || state.conflicts.length === 0) return false;
  void window.showWarningMessage(
    `GitLens Lite: 合并产生 ${state.conflicts.length} 个冲突，请在冲突面板中解决。`,
  );
  await services.conflicts.show(repository.root);
  return true;
}

export function registerCommands(dependencies: CommandServices): Disposable {
  services = dependencies;
  const disposables: Disposable[] = [];

  const register = (command: string, handler: (...args: unknown[]) => Promise<unknown> | unknown): void => {
    disposables.push(
      commands.registerCommand(command, async (...args: unknown[]) => {
        try {
          return await handler(...args);
        } catch (error) {
          Logger.error(`命令 ${command}`, error);
          void window.showErrorMessage('GitLens Lite: 命令执行失败，请查看“GitLens Lite”输出日志。');
          return undefined;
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

  register(Commands.showBranchDetails, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const branch = await chooseBranch(repository, args, '选择要查看的分支');
    if (branch != null) {
      await services.branchDetails.show(repository.root, branch.fullName);
    }
  });

  register(Commands.showMergeConflicts, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const state = await repository.getMergeState();
    if (state == null) {
      void window.showInformationMessage('GitLens Lite: 当前没有进行中的合并。');
      return;
    }
    await services.conflicts.show(repository.root);
  });

  register(Commands.generateCommitMessage, async arg => {
    if (!ensureTrusted('使用 AI 生成提交信息')) return;
    if (commitMessageGeneration != null) return;

    // 从参数校验阶段即占用生成状态，避免快速重复点击并发启动多次请求。
    const cancellation = new CancellationTokenSource();
    commitMessageGeneration = cancellation;

    try {
      const args = readArgs(arg);
      const repository = await requireRepository(args);
      if (repository == null) return;

      const mergeState = await repository.getMergeState();
      if (mergeState != null && mergeState.conflicts.length > 0) {
        void window.showWarningMessage('GitLens Lite: 请先解决合并冲突，再生成提交信息。');
        return;
      }

      const staged = await repository.getStagedChanges();
      if (!staged.ok) {
        void window.showErrorMessage(`GitLens Lite: 读取暂存内容失败：${truncateText(staged.message, 500)}`);
        return;
      }
      const changes = staged.changes;
      if (changes == null) {
        void window.showInformationMessage('GitLens Lite: 请先在“更改”中暂存要提交的内容。');
        return;
      }

      const settings = services.aiSettings.getSettings();
      const config = services.aiSettings.getRuntimeConfig(settings);
      if (config.error) {
        const action = await window.showWarningMessage(`GitLens Lite: ${config.error}`, '打开 AI 设置');
        if (action === '打开 AI 设置') await services.aiSettingsPanel.show('general');
        return;
      }

      const apiKey = await services.aiSettings.getApiKey(settings.provider);
      if (apiKey == null) {
        const action = await window.showWarningMessage(
          `GitLens Lite: 尚未配置 ${config.definition.label} 的 API Key。`,
          '打开 AI 设置',
        );
        if (action === '打开 AI 设置') await services.aiSettingsPanel.show('general');
        return;
      }

      try {
        const message = await window.withProgress(
          {
            location: ProgressLocation.SourceControl,
            title: `GitLens Lite: 正在使用 ${config.definition.label} 生成提交信息…`,
            cancellable: false,
          },
          async () => {
            setCommitMessageGenerating(true);
            try {
              return await services.ai.generate(settings, config, apiKey, changes, cancellation.token);
            } finally {
              // 请求结束立即恢复按钮，避免后续写入提交框或错误提示期间仍显示停止按钮。
              endCommitMessageGeneration(cancellation);
            }
          },
        );
        if (!message.trim()) return;

        await applyCommitMessage(repository.root, message);
        window.setStatusBarMessage('已生成提交信息', 3000);
      } catch (error) {
        if (error instanceof AiGenerationError && error.kind === 'cancelled') {
          window.setStatusBarMessage('已停止生成提交信息', 2000);
          return;
        }
        Logger.error('generateCommitMessage', error);
        const detail = error instanceof Error ? error.message : String(error);
        const action = await window.showErrorMessage(
          `GitLens Lite: 生成提交信息失败：${truncateText(detail, 500)}`,
          '打开 AI 设置',
        );
        if (action === '打开 AI 设置') await services.aiSettingsPanel.show('general');
      }
    } finally {
      endCommitMessageGeneration(cancellation);
      cancellation.dispose();
    }
  });

  register(Commands.cancelGenerateCommitMessage, () => {
    commitMessageGeneration?.cancel();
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

  register(Commands.refresh, () => {
    refreshAll(services);
  });

  register(Commands.loadMoreFileHistory, () => {
    services.views.fileHistory.loadMore();
  });

  register(Commands.loadMoreLineHistory, () => {
    services.views.lineHistory.loadMore();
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
    if (!ensureTrusted('切换分支')) return;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    const branch = await chooseBranch(repository, args, '选择要切换的分支');
    if (branch == null) return;

    let targetName = branch.name;
    let createTracking = false;
    if (branch.isRemote) {
      const remoteName = branch.remote ?? branch.name.split('/')[0]!;
      const localName = branch.name.slice(remoteName.length + 1);
      if (!localName) {
        void window.showWarningMessage('GitLens Lite: 无法从该远程引用推导出本地分支名。');
        return;
      }
      const existing = (await repository.getBranches()).find(item => !item.isRemote && item.name === localName);
      if (existing != null) {
        targetName = existing.name;
      } else {
        targetName = localName;
        createTracking = true;
      }
    }

    const current = await repository.getCurrentBranch();
    if (current === targetName) {
      void window.showInformationMessage(`GitLens Lite: 已经在分支 ${targetName} 上。`);
      return targetName;
    }

    const confirmLabel = createTracking ? '创建并切换' : '切换';
    const confirmed = await window.showWarningMessage(
      createTracking
        ? `从远程分支 “${branch.name}” 创建本地分支 “${targetName}” 并切换？`
        : `切换到分支 “${targetName}”？工作区有未提交改动时 Git 可能会拒绝切换。`,
      { modal: true },
      confirmLabel,
    );
    if (confirmed !== confirmLabel) return;

    const result = createTracking
      ? await repository.checkoutTrackingBranch(targetName, branch.name)
      : await repository.checkoutBranch(targetName);
    if (!result.ok) {
      reportOperationFailure('切换分支失败', result.message);
      return;
    }
    refreshAll(services);
    window.setStatusBarMessage(`已切换到分支 ${targetName}`, 3000);
    return targetName;
  });

  register(Commands.createBranch, async arg => {
    if (!ensureTrusted('创建分支')) return;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    const startPoint = (args.sha ?? args.branch ?? 'HEAD').trim() || 'HEAD';
    const startLabel =
      startPoint === 'HEAD'
        ? '当前 HEAD'
        : /^[0-9a-f]{7,64}$/i.test(startPoint)
          ? startPoint.slice(0, 7)
          : startPoint;
    const input = await window.showInputBox({
      prompt: `从 “${startLabel}” 创建新分支`,
      placeHolder: '例如 feature/my-change',
      ignoreFocusOut: true,
      validateInput: value => (value.trim() ? undefined : '请输入分支名称'),
    });
    if (input == null) return;
    const name = input.trim();
    if (!name) return;

    const choice = await window.showWarningMessage(
      `从 “${startLabel}” 创建新分支 “${name}”？`,
      { modal: true },
      '创建并切换',
      '仅创建',
    );
    if (choice !== '创建并切换' && choice !== '仅创建') return;
    const checkout = choice === '创建并切换';

    const result = await repository.createBranch(name, startPoint, checkout);
    if (!result.ok) {
      reportOperationFailure(checkout ? '创建并切换分支失败' : '创建分支失败', result.message);
      return;
    }
    refreshAll(services);
    window.setStatusBarMessage(`已创建${checkout ? '并切换到' : ''}分支 ${name}`, 3000);
    return name;
  });

  register(Commands.pullBranch, async arg => {
    if (!ensureTrusted('拉取分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const current = await repository.getCurrentBranch();
    if (!requireCurrentBranch(current)) return false;

    const branches = await repository.getBranches();
    const selected = findBranch(branches, args);
    if (selected != null && !selected.isCurrent) {
      void window.showWarningMessage(`GitLens Lite: 只能拉取当前分支；请先切换到 ${selected.name}。`);
      return false;
    }

    const currentBranch = branches.find(branch => !branch.isRemote && branch.name === current);
    if (currentBranch?.upstream == null) {
      void window.showWarningMessage('GitLens Lite: 当前分支还没有设置上游分支，请先推送并设置上游。');
      return false;
    }

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: `GitLens Lite: 正在拉取 ${current}…` },
      async () => repository.pullCurrent(),
    );
    refreshAll(services);
    if (!result.ok) {
      if (await openMergeConflicts(repository)) return false;
      reportOperationFailure('拉取分支失败', result.message);
      return false;
    }
    window.setStatusBarMessage(`已拉取分支 ${current}`, 3000);
    return true;
  });

  register(Commands.pushBranch, async arg => {
    if (!ensureTrusted('推送分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const branch = await chooseBranch(repository, args, '选择要推送的本地分支', {
      localOnly: true,
      preferCurrent: true,
    });
    if (branch == null) return false;
    if (branch.isRemote) {
      void window.showWarningMessage('GitLens Lite: 请选择本地分支进行推送。');
      return false;
    }

    const target = await resolvePushTarget(repository, branch);
    if (target == null) return false;

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: `GitLens Lite: 正在推送 ${branch.name}…` },
      async () => repository.pushBranch(branch.name, target.remote, target.remoteBranch, target.setUpstream),
    );
    refreshAll(services);
    if (!result.ok) {
      reportOperationFailure('推送分支失败', result.message);
      return false;
    }
    const upstream = target.setUpstream
      ? `${target.remote}/${target.remoteBranch ?? branch.name}`
      : branch.upstream;
    window.setStatusBarMessage(`已推送分支 ${branch.name}${upstream ? ` → ${upstream}` : ''}`, 3000);
    return true;
  });

  register(Commands.mergeBranch, async arg => {
    if (!ensureTrusted('合并分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const current = await repository.getCurrentBranch();
    if (!requireCurrentBranch(current)) return false;
    const branch = await chooseBranch(repository, args, `选择要合并到 ${current} 的分支`, { excludeCurrent: true });
    if (branch == null) return false;
    if (branch.isCurrent) {
      void window.showInformationMessage('GitLens Lite: 不能把当前分支合并到自身。');
      return false;
    }

    const modes: Array<QuickPickItem & { mode: GitMergeMode }> = [
      { label: '默认合并', description: 'git merge --no-edit', mode: 'default' },
      { label: '仅快进', description: 'git merge --ff-only', mode: 'ff-only' },
      { label: '禁止快进', description: 'git merge --no-ff', mode: 'no-ff' },
    ];
    const picked = await window.showQuickPick(modes, {
      placeHolder: `将 “${branch.name}” 合并到 “${current}”`,
    });
    if (picked == null) return false;

    const confirmed = await window.showWarningMessage(
      `将 “${branch.name}” 合并到 “${current}”（${picked.label}）？`,
      { modal: true },
      '合并',
    );
    if (confirmed !== '合并') return false;

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: `GitLens Lite: 正在合并 ${branch.name}…` },
      async () => repository.mergeBranch(branch.name, picked.mode),
    );
    refreshAll(services);
    if (!result.ok) {
      if (await openMergeConflicts(repository)) return false;
      reportOperationFailure('合并分支失败', result.message);
      return false;
    }
    window.setStatusBarMessage(`已将 ${branch.name} 合并到 ${current}`, 3000);
    return true;
  });

  register(Commands.aiMergeBranch, async arg => {
    if (!ensureTrusted('使用 AI 合并分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const current = await repository.getCurrentBranch();
    if (!requireCurrentBranch(current)) return false;
    const branch = await chooseBranch(repository, args, `选择要 AI 合并到 ${current} 的分支`, {
      excludeCurrent: true,
    });
    if (branch == null) return false;
    if (branch.isCurrent) {
      void window.showInformationMessage('GitLens Lite: 不能把当前分支合并到自身。');
      return false;
    }

    const mergeState = await repository.getMergeState();
    if (mergeState != null) {
      void window.showWarningMessage('GitLens Lite: 当前已有进行中的合并，请先完成或放弃合并。');
      await services.conflicts.show(repository.root);
      return false;
    }

    const trackedChanges = (await repository.getStatus()).filter(
      file => file.status !== 'untracked' && file.status !== 'ignored',
    );
    if (trackedChanges.length > 0) {
      void window.showWarningMessage(
        `GitLens Lite: 工作区有 ${trackedChanges.length} 个未提交的更改。请先提交或暂存后再执行 AI 合并。`,
      );
      return false;
    }

    const metrics = await repository.getBranchMetrics(branch.name, current);
    if (metrics.aheadOfCurrent === 0) {
      void window.showInformationMessage(`GitLens Lite: “${branch.name}” 没有需要合并到 “${current}” 的提交。`);
      return false;
    }

    const reviewSettings = services.aiSettings.getReviewSettings();
    const config = services.aiSettings.getReviewRuntimeConfig(reviewSettings);
    if (config.error) {
      const action = await window.showWarningMessage(`GitLens Lite: ${config.error}`, '打开分析设置');
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return false;
    }
    const apiKey = await services.aiSettings.getApiKey(reviewSettings.provider);
    if (apiKey == null) {
      const action = await window.showWarningMessage(
        `GitLens Lite: 尚未配置 ${config.definition.label} 的 API Key。`,
        '打开分析设置',
      );
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return false;
    }

    const confirmed = await window.showWarningMessage(
      `将 “${branch.name}” AI 合并到 “${current}”？\n\n将使用 --no-ff 生成合并提交；文本冲突由 AI 精准合并，图片、模型等非文本冲突会请你选择版本，最后生成合并提交信息，确认后提交。`,
      { modal: true },
      '开始 AI 合并',
    );
    if (confirmed !== '开始 AI 合并') return false;

    await services.conflicts.startAiMerge(repository, branch.name);
    return true;
  });

  register(Commands.rebaseBranch, async arg => {
    if (!ensureTrusted('变基分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const current = await repository.getCurrentBranch();
    if (!requireCurrentBranch(current)) return false;
    const branch = await chooseBranch(repository, args, `选择将 ${current} 变基到的目标分支`, { excludeCurrent: true });
    if (branch == null) return false;
    if (branch.isCurrent) {
      void window.showInformationMessage('GitLens Lite: 不能把当前分支变基到自身。');
      return false;
    }

    const confirmed = await window.showWarningMessage(
      `将当前分支 “${current}” 变基到 “${branch.name}”？这会重写当前分支的提交历史。`,
      { modal: true },
      '变基',
    );
    if (confirmed !== '变基') return false;

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: `GitLens Lite: 正在变基到 ${branch.name}…` },
      async () => repository.rebaseOnto(branch.name),
    );
    refreshAll(services);
    if (!result.ok) {
      const message = /conflict/i.test(result.message)
        ? `${result.message}\n解决冲突后执行 git rebase --continue，或执行 git rebase --abort 取消。`
        : result.message;
      reportOperationFailure('变基失败', message);
      return false;
    }
    window.setStatusBarMessage(`已将 ${current} 变基到 ${branch.name}`, 3000);
    return true;
  });

  register(Commands.resetBranch, async arg => {
    if (!ensureTrusted('重置分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const current = await repository.getCurrentBranch();
    if (!requireCurrentBranch(current)) return false;
    const branch = await chooseBranch(repository, args, `选择要将 ${current} 重置到的分支`, { excludeCurrent: true });
    if (branch == null) return false;
    if (branch.isCurrent) {
      void window.showInformationMessage('GitLens Lite: 不能把当前分支重置到自身。');
      return false;
    }

    const modes: Array<QuickPickItem & { mode: GitResetMode }> = [
      { label: '软重置 (--soft)', description: '移动分支指针，保留索引与工作区', mode: 'soft' },
      { label: '混合重置 (--mixed)', description: '重置索引，保留工作区文件', mode: 'mixed' },
      { label: '硬重置 (--hard)', description: '丢弃索引与工作区中的所有未提交更改', mode: 'hard' },
    ];
    const picked = await window.showQuickPick(modes, {
      placeHolder: `将 “${current}” 重置到 “${branch.name}”`,
    });
    if (picked == null) return false;

    const confirmed = await window.showWarningMessage(
      picked.mode === 'hard'
        ? `将 “${current}” 硬重置到 “${branch.name}”？这会永久丢弃索引与工作区中的未提交更改。`
        : `将 “${current}” 重置到 “${branch.name}”（${picked.label}）？`,
      { modal: true },
      '重置',
    );
    if (confirmed !== '重置') return false;

    const result = await window.withProgress(
      { location: ProgressLocation.Notification, title: `GitLens Lite: 正在重置 ${current}…` },
      async () => repository.resetCurrent(branch.name, picked.mode),
    );
    refreshAll(services);
    if (!result.ok) {
      reportOperationFailure('重置分支失败', result.message);
      return false;
    }
    window.setStatusBarMessage(`已将 ${current} 重置到 ${branch.name}`, 3000);
    return true;
  });

  register(Commands.renameBranch, async arg => {
    if (!ensureTrusted('重命名分支')) return;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;

    const branch = await chooseBranch(repository, args, '选择要重命名的本地分支', { localOnly: true });
    if (branch == null) return;
    if (branch.isRemote) {
      void window.showWarningMessage('GitLens Lite: 不能重命名远程分支。');
      return;
    }

    const input = await window.showInputBox({
      prompt: `重命名分支 “${branch.name}”`,
      value: branch.name,
      valueSelection: [0, branch.name.length],
      validateInput: value => {
        const name = value.trim();
        if (!name) return '分支名不能为空';
        if (name === branch.name) return '请输入新的分支名';
        if (/\s/.test(name)) return '分支名不能包含空白字符';
        return undefined;
      },
    });
    if (input == null) return;

    const newName = input.trim();
    if (!newName || newName === branch.name) return;

    const result = await repository.renameBranch(branch.name, newName);
    if (!result.ok) {
      reportOperationFailure('重命名分支失败', result.message);
      return;
    }
    refreshAll(services);
    window.setStatusBarMessage(`已将分支 ${branch.name} 重命名为 ${newName}`, 3000);
    return `refs/heads/${newName}`;
  });

  register(Commands.deleteBranch, async arg => {
    if (!ensureTrusted('删除分支')) return false;
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return false;

    const branch = await chooseBranch(repository, args, '选择要删除的本地分支', {
      localOnly: true,
      excludeCurrent: true,
    });
    if (branch == null) return false;
    if (branch.isRemote) {
      void window.showWarningMessage('GitLens Lite: 不能删除远程分支。');
      return false;
    }
    if (branch.isCurrent) {
      void window.showInformationMessage('GitLens Lite: 不能删除当前分支。');
      return false;
    }

    const confirmed = await window.showWarningMessage(
      `删除本地分支 “${branch.name}”？未合并的提交会在后续被强制删除时丢失。`,
      { modal: true },
      '删除',
    );
    if (confirmed !== '删除') return false;

    let result = await repository.deleteBranch(branch.name, false);
    if (!result.ok && /not fully merged/i.test(result.message)) {
      const forced = await window.showWarningMessage(
        `分支 “${branch.name}” 尚未完全合并，强制删除会丢失其提交。`,
        { modal: true },
        '强制删除',
      );
      if (forced !== '强制删除') return false;
      result = await repository.deleteBranch(branch.name, true);
    }
    if (!result.ok) {
      reportOperationFailure('删除分支失败', result.message);
      return false;
    }
    refreshAll(services);
    window.setStatusBarMessage(`已删除分支 ${branch.name}`, 3000);
    return true;
  });

  register(Commands.openBranchOnRemote, async arg => {
    const args = readArgs(arg);
    const repository = await requireRepository(args);
    if (repository == null) return;
    const branch = await chooseBranch(repository, args, '选择要打开的分支');
    if (branch == null) return;

    const remote = await remoteFor(repository);
    if (remote == null) {
      void window.showWarningMessage('GitLens Lite: 当前仓库没有可识别的远程地址。');
      return;
    }
    const remoteName = branch.isRemote
      ? branch.name.slice((branch.remote ?? branch.name.split('/')[0]!).length + 1)
      : branch.name;
    await openRemoteUrl(remote.branchUrl(remoteName));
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
      mode: 'terminal' | 'fetch' | 'branch' | 'pull' | 'push';
      command?: string;
      requiresConfirm?: boolean;
    }

    const items: PaletteItem[] = [
      { label: '获取远程更新', description: 'git fetch --all --prune', iconPath: new ThemeIcon('cloud-download'), mode: 'fetch' },
      { label: '拉取当前分支', description: 'git pull --no-edit', iconPath: new ThemeIcon('cloud-download'), mode: 'pull' },
      { label: '推送分支', description: 'git push', iconPath: new ThemeIcon('cloud-upload'), mode: 'push' },
      { label: '查看状态', description: 'git status', iconPath: new ThemeIcon('info'), mode: 'terminal', command: 'git status' },
      { label: '最近日志', description: 'git log --oneline -20', iconPath: new ThemeIcon('history'), mode: 'terminal', command: 'git log --oneline -20' },
      { label: '贮藏工作区更改', description: 'git stash push', iconPath: new ThemeIcon('archive'), mode: 'terminal', command: 'git stash push', requiresConfirm: true },
      { label: '应用最新贮藏', description: 'git stash pop', iconPath: new ThemeIcon('archive'), mode: 'terminal', command: 'git stash pop', requiresConfirm: true },
      { label: '切换分支…', iconPath: new ThemeIcon('git-branch'), mode: 'branch' },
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
    if (picked.mode === 'pull') {
      await commands.executeCommand(Commands.pullBranch);
      return;
    }
    if (picked.mode === 'push') {
      await commands.executeCommand(Commands.pushBranch);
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

  register(Commands.openAiSettings, async () => {
    await services.aiSettingsPanel.show('general');
  });

  register(Commands.openAiReviewSettings, async () => {
    await services.aiSettingsPanel.show('review');
  });

  register(Commands.openAiCodeReviewSettings, async () => {
    await services.aiSettingsPanel.show('codeReview');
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
