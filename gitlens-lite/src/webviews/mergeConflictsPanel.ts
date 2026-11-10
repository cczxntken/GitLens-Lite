import * as path from 'node:path';
import {
  CancellationTokenSource,
  ProgressLocation,
  Uri,
  ViewColumn,
  commands,
  window,
  type CancellationToken,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import type { AiReviewSettings, AiRuntimeConfig } from '../ai/providers';
import { Commands } from '../constants';
import { truncateText } from '../git/formats';
import type { GitOperationResult } from '../git/models';
import { Logger } from '../log';
import type { AiMergeChoice, AiMergeService } from '../services/aiMerge';
import { AiGenerationError } from '../services/aiCommitMessage';
import type { AiSettingsService } from '../services/aiSettings';
import { GitService, type GitRepository } from '../services/gitService';
import {
  createMergeConflictPayload,
  type AiMergeChoicePayload,
  type AiMergePayload,
  type AiMergeStatus,
  type AiMergeStepPayload,
} from './data';
import { getMediaRoot, getMergeConflictsWebviewHtml } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  path?: string;
  side?: 'ours' | 'theirs';
}

type AiMergeStep = AiMergeStepPayload;

interface AiMergeRun {
  status: AiMergeStatus;
  message: string;
  source?: string;
  target?: string;
  steps: AiMergeStep[];
  choices: AiMergeChoice[];
  selection: Map<string, 'ours' | 'theirs'>;
  resolvedText: number;
  totalText: number;
  aiResolved: Array<{ path: string; blocks: number }>;
  commitMessage?: string;
  commitMessageFallback?: boolean;
  commitMessageError?: string;
  error?: string;
}

interface AiContext {
  settings: AiReviewSettings;
  config: AiRuntimeConfig;
  apiKey: string;
}

const MergeEditorCommand = 'git.openMergeEditor';

function createAiMergeSteps(withMerge: boolean): AiMergeStep[] {
  return [
    {
      id: 'merge',
      label: withMerge ? '执行合并（--no-ff，提交前暂停）' : '读取现有合并状态',
      status: withMerge ? 'running' : 'done',
      detail: withMerge ? undefined : '沿用当前 MERGE_HEAD',
    },
    { id: 'scan', label: '分析冲突内容', status: 'pending' },
    { id: 'text', label: 'AI 精准合并文本冲突', status: 'pending' },
    { id: 'choice', label: '处理非文本冲突', status: 'pending' },
    { id: 'message', label: '生成合并提交信息', status: 'pending' },
    { id: 'commit', label: '提交合并', status: 'pending' },
  ];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeRef(ref: string): string {
  return ref.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '');
}

export class MergeConflictsController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _root: string | undefined;
  private _generation = 0;
  private _busy = false;
  private _disposed = false;
  private _ai: AiMergeRun | undefined;
  private _aiRunId = 0;
  private _aiAbort: CancellationTokenSource | undefined;
  private _aiStarting = false;
  private readonly _changeListener: Disposable;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _aiSettings: AiSettingsService,
    private readonly _aiMerge: AiMergeService,
  ) {
    this._changeListener = GitService.onDidChange(() => {
      if (this._panel?.visible && this._ready) {
        void this._send();
      }
    });
  }

  async show(root: string): Promise<void> {
    if (this._disposed) return;
    if (this._root != null && this._root !== root) {
      this._cancelAiMerge(false);
      this._ai = undefined;
    }
    this._generation += 1;
    this._root = root;

    if (this._panel == null) {
      this._panel = window.createWebviewPanel(
        'gitlens-lite.mergeConflicts',
        '合并冲突',
        ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: false,
          localResourceRoots: [getMediaRoot(this._extensionUri)],
        },
      );
      this._panel.iconPath = Uri.joinPath(this._extensionUri, 'media/icon.png');
      this._panel.webview.onDidReceiveMessage(message => void this._onMessage(message as WebviewMessage));
      this._panel.webview.html = getMergeConflictsWebviewHtml(this._panel.webview, this._extensionUri);
      this._panel.onDidDispose(() => {
        this._panel = undefined;
        this._ready = false;
        this._cancelAiMerge(false);
        this._ai = undefined;
      });
      this._panel.onDidChangeViewState(event => {
        if (!event.webviewPanel.visible) {
          this._ready = false;
        }
      });
      this._ready = false;
    } else {
      this._panel.reveal(undefined, true);
    }

    if (this._ready) {
      await this._send();
    }
  }

  async startAiMerge(repository: GitRepository, sourceRef: string): Promise<void> {
    if (this._aiStarting) {
      window.setStatusBarMessage('AI 合并正在启动', 2000);
      return;
    }
    this._aiStarting = true;
    try {
      await this._startAiMergeTask(repository, sourceRef);
    } catch (error) {
      Logger.error('MergeConflictsController.startAiMerge', error);
      this._ai = undefined;
      void window.showWarningMessage(`GitLens Lite: 执行 AI 合并失败：${truncateText(errorMessage(error), 500)}`);
      await this._send();
    } finally {
      this._aiStarting = false;
    }
  }

  private async _startAiMergeTask(repository: GitRepository, sourceRef: string): Promise<void> {
    if (this._disposed) return;
    if (this._ai != null && (this._ai.status === 'running' || this._ai.status === 'waiting' || this._ai.status === 'committing')) {
      window.setStatusBarMessage('已有 AI 合并正在进行', 2000);
      return;
    }

    const current = await repository.getCurrentBranch();
    if (current == null) {
      void window.showWarningMessage('GitLens Lite: 当前处于分离 HEAD 状态，无法执行 AI 合并。');
      return;
    }
    const existing = await repository.getMergeState();
    if (existing != null) {
      void window.showWarningMessage('GitLens Lite: 当前已有进行中的合并，请先完成或放弃合并。');
      await this.show(repository.root);
      return;
    }

    const trackedChanges = (await repository.getStatus()).filter(
      file => file.status !== 'untracked' && file.status !== 'ignored',
    );
    if (trackedChanges.length > 0) {
      void window.showWarningMessage(
        `GitLens Lite: 工作区有 ${trackedChanges.length} 个未提交的更改。请先提交或暂存后再执行 AI 合并。`,
      );
      return;
    }

    const context = await this._getAiContext();
    if (context == null) return;

    this._cancelAiMerge(false);
    this._aiRunId += 1;
    const runId = this._aiRunId;
    this._root = repository.root;
    this._ai = {
      status: 'running',
      message: `正在将 ${sourceRef} 合并到 ${current}…`,
      source: sourceRef,
      target: current,
      steps: createAiMergeSteps(true),
      choices: [],
      selection: new Map(),
      resolvedText: 0,
      totalText: 0,
      aiResolved: [],
    };

    let result: GitOperationResult;
    try {
      result = await window.withProgress(
        { location: ProgressLocation.Notification, title: `GitLens Lite: AI 正在合并 ${sourceRef}…` },
        () => this._aiMerge.mergeForAi(repository, sourceRef),
      );
    } catch (error) {
      Logger.error('MergeConflictsController.startAiMerge', error);
      this._ai = undefined;
      void window.showWarningMessage(`GitLens Lite: 执行 AI 合并失败：${truncateText(errorMessage(error), 500)}`);
      await this._send();
      return;
    }

    const state = await repository.getMergeState();
    if (state == null) {
      this._ai = undefined;
      void window.showWarningMessage(
        `GitLens Lite: AI 合并失败：${truncateText(result.message || 'Git 未进入合并状态', 500)}`,
      );
      await this._send();
      return;
    }

    if (this._ai == null || runId !== this._aiRunId) return;
    if (state.source != null && normalizeRef(state.source) !== normalizeRef(sourceRef)) {
      this._ai = undefined;
      void window.showWarningMessage(
        `GitLens Lite: 检测到进行中的合并属于 “${state.source}”，不是本次请求的 “${sourceRef}”，已停止 AI 合并。`,
      );
      await this._send();
      return;
    }
    this._ai.source = state.source ?? sourceRef;
    this._ai.target = state.targetBranch ?? current;
    this._setAiStep('merge', 'done', `${this._ai.source} → ${this._ai.target}`);
    this._ai.message =
      state.conflicts.length > 0 ? '合并产生冲突，正在分析冲突内容…' : '合并完成，正在生成合并提交信息…';

    await this.show(repository.root);
    this._postAiState();
    void this._runAiResolution(context, runId);
  }

  private async _send(): Promise<void> {
    if (this._panel == null || this._root == null) return;
    const generation = ++this._generation;

    const repository = GitService.findRepository(this._root);
    if (repository == null) {
      this._panel.webview.postMessage({ type: 'error', message: '找不到该合并所属的仓库。' });
      return;
    }

    try {
      const state = await repository.getMergeState();
      if (generation !== this._generation || this._panel == null) return;
      if (state == null) {
        const merging =
          this._ai != null &&
          this._ai.status === 'running' &&
          this._ai.steps.find(step => step.id === 'merge')?.status === 'running';
        if (merging) {
          // 合并尚未落盘时保持 AI 状态，避免 watcher 触发的刷新把流程取消。
          return;
        }
        if (this._ai != null) {
          this._cancelAiMerge(false);
          this._ai = undefined;
        }
        this._panel.title = '合并冲突';
        this._panel.webview.postMessage({ type: 'empty' });
        return;
      }

      if (this._ai?.status === 'waiting') {
        const conflictSet = new Set(state.conflicts);
        this._ai.choices = this._ai.choices.filter(choice => conflictSet.has(choice.path));
        if (this._ai.choices.length === 0) {
          this._ai.message = '冲突已全部解决，可继续生成合并提交信息。';
          this._setAiStep('choice', 'done', '冲突已全部解决');
        }
      }
      const aiMerge = this._aiPayload();
      const payload = createMergeConflictPayload(repository, state, aiMerge);
      this._panel.title = this._ai
        ? `AI 合并 · ${state.targetBranch ?? 'HEAD'}${state.source ? ` ← ${state.source}` : ''}`
        : `合并冲突 · ${state.targetBranch ?? 'HEAD'}${state.source ? ` ← ${state.source}` : ''}`;
      this._panel.webview.postMessage({ type: 'render', payload });
    } catch (error) {
      Logger.error('MergeConflictsController.send', error);
      if (generation === this._generation) {
        this._panel?.webview.postMessage({ type: 'error', message: '加载合并冲突时发生错误，请查看输出日志。' });
      }
    }
  }

  private async _onMessage(message: WebviewMessage): Promise<void> {
    if (message.type === 'ready') {
      if (this._ready) return;
      this._ready = true;
      await this._send();
      return;
    }
    if (message.type !== 'action') return;

    switch (message.action) {
      case 'cancelAiMerge':
        this._cancelAiMerge(true);
        return;
      case 'chooseAiConflict':
        this._chooseAiConflict(message.path, message.side);
        return;
      case 'aiResolveConflicts':
        void this._startAiResolve();
        return;
      case 'continueAiMerge':
        void this._continueAiMerge();
        return;
      case 'regenerateAiMergeMessage':
        void this._regenerateAiMergeMessage();
        return;
      case 'commitAiMerge':
        await this._runBusy(() => this._commitAiMerge());
        return;
      default:
        break;
    }

    if (this._busy) {
      window.setStatusBarMessage('正在处理上一个冲突操作…', 1500);
      return;
    }
    if (this._ai != null && (this._ai.status === 'running' || this._ai.status === 'committing')) {
      if (message.action !== 'refresh' && message.action !== 'abortMerge') {
        window.setStatusBarMessage('AI 合并正在进行，可等待完成或停止 AI 合并', 2000);
        return;
      }
    }

    await this._runBusy(() => this._handleAction(message));
  }

  private async _runBusy(action: () => Promise<void>): Promise<void> {
    this._busy = true;
    try {
      await action();
    } catch (error) {
      Logger.error('MergeConflictsController.onMessage', error);
      const detail = errorMessage(error);
      void window.showErrorMessage(`GitLens Lite: 处理合并冲突操作时发生错误：${truncateText(detail, 300)}`);
    } finally {
      this._busy = false;
    }
  }

  private async _handleAction(message: WebviewMessage): Promise<void> {
    if (this._root == null) return;
    const root = this._root;
    const repository = GitService.findRepository(root);
    if (repository == null) return;

    switch (message.action) {
      case 'refresh':
        repository.invalidate();
        await this._send();
        break;
      case 'openFile':
        await this._openFile(root, message.path);
        break;
      case 'openMergeEditor':
        await this._openMergeEditor(root, message.path);
        break;
      case 'resolveOurs':
      case 'resolveTheirs': {
        if (message.path == null) return;
        const side = message.action === 'resolveOurs' ? 'ours' : 'theirs';
        const result = await repository.resolveConflict(message.path, side);
        if (!result.ok) {
          void window.showWarningMessage(`GitLens Lite: 解决冲突失败：${truncateText(result.message, 400)}`);
        } else {
          window.setStatusBarMessage(
            `已使用${side === 'ours' ? '当前分支' : '合并分支'}版本解决 ${path.basename(message.path)}`,
            3000,
          );
          this._dropAiChoice(message.path);
        }
        await this._send();
        break;
      }
      case 'markResolved': {
        if (message.path == null) return;
        const result = await repository.stageConflict(message.path);
        if (!result.ok) {
          void window.showWarningMessage(`GitLens Lite: 标记冲突已解决失败：${truncateText(result.message, 400)}`);
        } else {
          window.setStatusBarMessage(`已标记 ${path.basename(message.path)} 为已解决`, 3000);
          this._dropAiChoice(message.path);
        }
        await this._send();
        break;
      }
      case 'commitMerge': {
        if (this._ai?.status === 'ready') {
          await this._commitAiMerge();
          break;
        }
        const state = await repository.getMergeState();
        if (state == null) {
          void window.showWarningMessage('GitLens Lite: 当前没有进行中的合并。');
          await this._send();
          return;
        }
        if (state.conflicts.length > 0) {
          void window.showWarningMessage(`GitLens Lite: 仍有 ${state.conflicts.length} 个冲突文件未解决。`);
          await this._send();
          return;
        }
        const proposed = this._ai?.commitMessage ?? state.proposedMessage;
        const confirmed = await window.showWarningMessage(
          `完成合并并提交？\n\n${truncateText(proposed, 500)}`,
          { modal: true },
          '提交合并',
        );
        if (confirmed !== '提交合并') return;

        const result = await repository.commitMerge();
        if (!result.ok) {
          void window.showWarningMessage(`GitLens Lite: 提交合并失败：${truncateText(result.message, 500)}`);
          await this._send();
          return;
        }
        this._disposeAfterMerge('合并已提交');
        break;
      }
      case 'abortMerge': {
        const confirmed = await window.showWarningMessage(
          '放弃本次合并并恢复合并前的工作区？未提交的冲突处理结果会丢失。',
          { modal: true },
          '放弃合并',
        );
        if (confirmed !== '放弃合并') return;

        this._cancelAiMerge(true);
        const result = await repository.abortMerge();
        if (!result.ok) {
          void window.showWarningMessage(`GitLens Lite: 放弃合并失败：${truncateText(result.message, 500)}`);
          await this._send();
          return;
        }
        this._disposeAfterMerge('已放弃合并');
        break;
      }
      default:
        break;
    }
  }

  private async _startAiResolve(): Promise<void> {
    if (this._aiStarting) return;
    this._aiStarting = true;
    try {
      await this._startAiResolveTask();
    } catch (error) {
      Logger.error('MergeConflictsController.startAiResolve', error);
      this._failAi(errorMessage(error));
    } finally {
      this._aiStarting = false;
    }
  }

  private async _startAiResolveTask(): Promise<void> {
    if (this._root == null) return;
    if (this._ai != null && (this._ai.status === 'running' || this._ai.status === 'waiting' || this._ai.status === 'committing')) {
      window.setStatusBarMessage('AI 合并正在进行', 2000);
      return;
    }
    const controlAtStart = this._aiRunId;
    const repository = GitService.findRepository(this._root);
    if (repository == null) return;
    const state = await repository.getMergeState();
    if (this._aiRunId !== controlAtStart) return;
    if (state == null) {
      void window.showWarningMessage('GitLens Lite: 当前没有进行中的合并。');
      await this._send();
      return;
    }
    if (state.conflicts.length === 0) {
      // 冲突已手动或 AI 解决后重新启动，直接生成合并提交信息。
      const context = await this._getAiContext();
      if (context == null || this._aiRunId !== controlAtStart) return;
      this._cancelAiMerge(false);
      const runId = ++this._aiRunId;
      this._ai = {
        status: 'running',
        message: '冲突已全部解决，正在生成合并提交信息…',
        source: state.source,
        target: state.targetBranch,
        steps: createAiMergeSteps(false),
        choices: [],
        selection: new Map(),
        resolvedText: 0,
        totalText: 0,
        aiResolved: [],
      };
      this._setAiStep('scan', 'done', '无需扫描');
      this._setAiStep('text', 'done', '无需 AI 合并');
      this._setAiStep('choice', 'done', '无需选择');
      await this._send();
      this._postAiState();
      const abort = new CancellationTokenSource();
      this._aiAbort = abort;
      try {
        await this._finalizeAiMerge(context, runId, abort.token);
      } finally {
        if (runId === this._aiRunId) {
          abort.dispose();
          this._aiAbort = undefined;
        }
      }
      return;
    }

    const context = await this._getAiContext();
    if (context == null || this._aiRunId !== controlAtStart) return;

    this._cancelAiMerge(false);
    const runId = ++this._aiRunId;
    this._ai = {
      status: 'running',
      message: '正在分析冲突内容…',
      source: state.source,
      target: state.targetBranch,
      steps: createAiMergeSteps(false),
      choices: [],
      selection: new Map(),
      resolvedText: 0,
      totalText: 0,
      aiResolved: [],
    };
    this._setAiStep('scan', 'running');
    await this._send();
    this._postAiState();
    void this._runAiResolution(context, runId);
  }

  private async _runAiResolution(context: AiContext, runId: number): Promise<void> {
    if (!this._isAiActive(runId) || this._ai == null || this._root == null) return;
    const repository = GitService.findRepository(this._root);
    if (repository == null) {
      this._failAi('找不到该合并所属的仓库。');
      return;
    }

    const abort = new CancellationTokenSource();
    this._aiAbort = abort;
    try {
      this._setAiStep('scan', 'running');
      this._postAiState();

      const state = await repository.getMergeState();
      if (!this._isAiActive(runId) || this._ai == null) return;
      if (state == null) {
        this._failAi('当前没有进行中的合并。');
        return;
      }
      this._ai.source = state.source ?? this._ai.source;
      this._ai.target = state.targetBranch ?? this._ai.target;

      const scan = await this._aiMerge.scanConflicts(repository);
      if (!this._isAiActive(runId) || this._ai == null) return;
      if (abort.token.isCancellationRequested) return;

      this._ai.totalText = scan.text.length;
      this._ai.choices = [...scan.choices];
      this._setAiStep('scan', 'done', `文本冲突 ${scan.text.length} · 需选择 ${scan.choices.length}`);
      this._setAiStep('text', 'running', scan.text.length > 0 ? `0 / ${scan.text.length}` : '无需 AI 合并');
      this._ai.message =
        scan.text.length > 0 ? `正在逐个合并 ${scan.text.length} 个文本冲突文件…` : '正在处理非文本冲突…';
      this._postAiState();
      await this._send();

      const sourceCommits = state.source
        ? (await repository.getCommits(state.source, 10)).map(commit => `${commit.shortSha} ${commit.subject}`)
        : [];

      for (let index = 0; index < scan.text.length; index++) {
        if (!this._isAiActive(runId) || this._ai == null || abort.token.isCancellationRequested) return;
        const conflict = scan.text[index]!;
        this._ai.message = `AI 正在合并 ${conflict.path}（${index + 1}/${scan.text.length}）…`;
        this._setAiStep('text', 'running', `${index + 1} / ${scan.text.length} · ${conflict.path}`);
        this._postAiState();

        try {
          const resolved = await this._aiMerge.resolveTextConflict(
            repository,
            context.settings,
            context.settings.reasoningEffort,
            context.config,
            context.apiKey,
            conflict,
            this._ai.target ?? '',
            this._ai.source ?? '',
            sourceCommits,
            abort.token,
          );
          if (!this._isAiActive(runId) || this._ai == null) return;
          this._ai.resolvedText += 1;
          this._ai.aiResolved.push(resolved);
          this._setAiStep('text', 'running', `${this._ai.resolvedText} / ${this._ai.totalText}`);
          this._postAiState();
        } catch (error) {
          if (abort.token.isCancellationRequested) return;
          Logger.error('MergeConflictsController.aiResolveText', error);
          if (error instanceof AiGenerationError && error.kind === 'cancelled') return;
          this._ai.choices.push({
            path: conflict.path,
            kind: 'ai-failed',
            reason: 'AI 未能安全合并该文件，请选择版本或手动编辑后继续',
            oursAvailable: true,
            theirsAvailable: true,
            aiError: errorMessage(error),
          });
        }
      }

      if (!this._isAiActive(runId) || this._ai == null) return;
      this._setAiStep('text', 'done', `${this._ai.resolvedText} / ${this._ai.totalText}`);
      if (this._ai.choices.length > 0) {
        this._setAiStep('choice', 'running', `${this._ai.choices.length} 个文件待选择`);
        this._ai.status = 'waiting';
        this._ai.message = '请为下列非文本或无法自动合并的文件选择版本，然后继续。';
        this._postAiState();
        await this._send();
        return;
      }

      this._setAiStep('choice', 'done', '无需选择');
      await this._send();
      await this._finalizeAiMerge(context, runId, abort.token);
    } catch (error) {
      if (!this._isAiActive(runId)) return;
      if (abort.token.isCancellationRequested) return;
      Logger.error('MergeConflictsController.runAiResolution', error);
      this._failAi(errorMessage(error));
    } finally {
      if (runId === this._aiRunId) {
        abort.dispose();
        this._aiAbort = undefined;
      }
    }
  }

  private async _continueAiMerge(): Promise<void> {
    if (this._aiStarting) return;
    this._aiStarting = true;
    try {
      await this._continueAiMergeTask();
    } catch (error) {
      Logger.error('MergeConflictsController.continueAiMerge', error);
      this._failAi(errorMessage(error));
    } finally {
      this._aiStarting = false;
    }
  }

  private async _continueAiMergeTask(): Promise<void> {
    if (this._ai == null || this._ai.status !== 'waiting' || this._root == null) return;
    const missing = this._ai.choices.filter(choice => this._ai!.selection.get(choice.path) == null);
    if (missing.length > 0) {
      void window.showWarningMessage(`GitLens Lite: 还有 ${missing.length} 个文件未选择版本。`);
      return;
    }

    const repository = GitService.findRepository(this._root);
    if (repository == null) return;
    const controlAtStart = this._aiRunId;
    const context = await this._getAiContext();
    if (context == null || this._aiRunId !== controlAtStart) return;
    if (this._ai == null || this._ai.status !== 'waiting') return;

    const runId = ++this._aiRunId;
    const abort = new CancellationTokenSource();
    this._aiAbort = abort;
    this._ai.status = 'running';
    this._ai.message = '正在应用所选版本…';
    this._setAiStep('choice', 'running', '正在应用所选版本');
    this._postAiState();

    try {
      const state = await repository.getMergeState();
      if (!this._isAiActive(runId) || this._ai == null) return;
      if (state == null) {
        this._failAi('当前没有进行中的合并。');
        return;
      }
      const conflictSet = new Set(state.conflicts);

      for (const choice of this._ai.choices) {
        if (!conflictSet.has(choice.path)) continue;
        const side = this._ai.selection.get(choice.path);
        if (side == null) {
          this._failAi(`尚未为 ${choice.path} 选择版本。`);
          return;
        }
        const result = await repository.resolveConflict(choice.path, side);
        if (!this._isAiActive(runId) || this._ai == null) return;
        if (!result.ok) {
          this._failAi(`应用 ${choice.path} 所选版本失败：${result.message}`);
          return;
        }
      }

      const after = await repository.getMergeState();
      if (!this._isAiActive(runId) || this._ai == null) return;
      if (after == null) {
        this._failAi('合并已结束，无法继续 AI 合并。');
        return;
      }
      if (after.conflicts.length > 0) {
        this._setAiStep('choice', 'error', `仍有 ${after.conflicts.length} 个冲突未解决`);
        this._failAi('仍有冲突未解决，请手动处理或重新开始 AI 解决。');
        return;
      }

      this._setAiStep('choice', 'done', '已应用用户选择');
      this._ai.message = '冲突已全部解决，正在生成合并提交信息…';
      this._postAiState();
      await this._send();
      await this._finalizeAiMerge(context, runId, abort.token);
    } catch (error) {
      if (!this._isAiActive(runId)) return;
      if (abort.token.isCancellationRequested) return;
      Logger.error('MergeConflictsController.continueAiMerge', error);
      this._failAi(errorMessage(error));
    } finally {
      if (runId === this._aiRunId) {
        abort.dispose();
        this._aiAbort = undefined;
      }
    }
  }

  private async _finalizeAiMerge(
    context: AiContext,
    runId: number,
    token?: CancellationToken,
  ): Promise<void> {
    if (!this._isAiActive(runId) || this._ai == null || this._root == null) return;
    const repository = GitService.findRepository(this._root);
    if (repository == null) {
      this._failAi('找不到该合并所属的仓库。');
      return;
    }

    const state = await repository.getMergeState();
    if (!this._isAiActive(runId) || this._ai == null) return;
    if (state == null) {
      this._failAi('当前没有进行中的合并。');
      return;
    }
    if (state.conflicts.length > 0) {
      this._failAi(`仍有 ${state.conflicts.length} 个冲突文件未解决。`);
      return;
    }

    this._ai.status = 'running';
    this._ai.message = '正在根据合并结果生成提交信息…';
    this._setAiStep('message', 'running');
    this._postAiState();

    try {
      const sourceCommits = state.source
        ? (await repository.getCommits(state.source, 10)).map(commit => `${commit.shortSha} ${commit.subject}`)
        : [];
      const metrics =
        state.source && state.targetBranch
          ? await repository.getBranchMetrics(state.source, state.targetBranch)
          : undefined;
      if (!this._isAiActive(runId) || this._ai == null || token?.isCancellationRequested) return;
      const aiResolved = this._ai.aiResolved;
      const chosen = this._ai.choices
        .filter(choice => this._ai!.selection.has(choice.path))
        .map(choice => ({
          path: choice.path,
          side: this._ai!.selection.get(choice.path)!,
          reason: choice.reason,
        }));

      const message = await this._aiMerge.generateCommitMessage(
        repository,
        context.settings,
        context.settings.reasoningEffort,
        context.config,
        context.apiKey,
        {
          targetBranch: state.targetBranch ?? this._ai.target ?? '',
          sourceBranch: state.source ?? this._ai.source ?? '',
          mergeBase: metrics?.mergeBase,
          aiResolved,
          chosen,
          resolvedFiles: state.resolvedFiles,
          sourceCommits,
        },
        token,
      );

      if (!this._isAiActive(runId) || this._ai == null) return;
      this._ai.commitMessage = message;
      this._ai.commitMessageFallback = false;
      this._ai.commitMessageError = undefined;
      this._ai.error = undefined;
      this._ai.status = 'ready';
      this._ai.message = '合并提交信息已生成，确认后完成提交。';
      this._setAiStep('message', 'done', '已生成 AI 合并提交信息');
      this._postAiState();
      await this._send();
    } catch (error) {
      if (!this._isAiActive(runId) || this._ai == null) return;
      if (token?.isCancellationRequested) return;
      Logger.error('MergeConflictsController.generateMergeMessage', error);
      this._ai.commitMessage = state.proposedMessage;
      this._ai.commitMessageFallback = true;
      this._ai.commitMessageError = errorMessage(error);
      this._ai.status = 'ready';
      this._ai.error = undefined;
      this._ai.message = 'AI 生成提交信息失败，已回退为 Git 默认合并信息。';
      this._setAiStep('message', 'error', 'AI 生成失败，已回退为 Git 默认合并信息');
      this._postAiState();
      await this._send();
    }
  }

  private async _regenerateAiMergeMessage(): Promise<void> {
    if (this._aiStarting) return;
    this._aiStarting = true;
    try {
      await this._regenerateAiMergeMessageTask();
    } catch (error) {
      Logger.error('MergeConflictsController.regenerateMergeMessage', error);
      this._failAi(errorMessage(error));
    } finally {
      this._aiStarting = false;
    }
  }

  private async _regenerateAiMergeMessageTask(): Promise<void> {
    if (this._ai == null || this._ai.status !== 'ready' || this._root == null) return;
    const repository = GitService.findRepository(this._root);
    if (repository == null) return;
    const controlAtStart = this._aiRunId;
    const context = await this._getAiContext();
    if (context == null || this._aiRunId !== controlAtStart) return;

    this._cancelAiMerge(false);
    const runId = ++this._aiRunId;
    const abort = new CancellationTokenSource();
    this._aiAbort = abort;
    this._ai.status = 'running';
    this._ai.message = '正在重新生成合并提交信息…';
    this._ai.commitMessageError = undefined;
    this._setAiStep('message', 'running', '重新生成');
    this._postAiState();
    await this._send();
    try {
      await this._finalizeAiMerge(context, runId, abort.token);
    } finally {
      if (runId === this._aiRunId) {
        abort.dispose();
        this._aiAbort = undefined;
      }
    }
  }

  private async _commitAiMerge(): Promise<void> {
    if (this._ai == null || this._ai.status !== 'ready' || this._root == null) {
      window.setStatusBarMessage('AI 合并尚未准备好提交', 2000);
      return;
    }
    const repository = GitService.findRepository(this._root);
    if (repository == null) return;
    const state = await repository.getMergeState();
    if (state == null) {
      void window.showWarningMessage('GitLens Lite: 当前没有进行中的合并。');
      await this._send();
      return;
    }
    if (state.conflicts.length > 0) {
      void window.showWarningMessage(`GitLens Lite: 仍有 ${state.conflicts.length} 个冲突文件未解决。`);
      await this._send();
      return;
    }

    const message = this._ai.commitMessage ?? state.proposedMessage;
    const resolved = this._ai.aiResolved.length;
    const note = resolved > 0 ? `\n\nAI 已自动合并 ${resolved} 个文本冲突文件，请确认变更内容无误后再提交。` : '';
    const confirmed = await window.showWarningMessage(
      `完成 AI 合并并提交？${note}\n\n${truncateText(message, 800)}`,
      { modal: true },
      '提交合并',
    );
    if (confirmed !== '提交合并') return;

    this._ai.status = 'committing';
    this._ai.message = '正在提交合并…';
    this._ai.error = undefined;
    this._setAiStep('commit', 'running');
    this._postAiState();

    const result = await repository.commitMerge(message);
    if (!result.ok) {
      if (this._ai != null) {
        this._ai.status = 'ready';
        this._ai.error = `提交合并失败：${result.message}`;
        this._setAiStep('commit', 'error', truncateText(result.message, 300));
        this._postAiState();
      }
      void window.showWarningMessage(`GitLens Lite: 提交合并失败：${truncateText(result.message, 500)}`);
      await this._send();
      return;
    }

    if (this._ai != null) {
      this._ai.status = 'ready';
      this._setAiStep('commit', 'done', '合并已提交');
    }
    this._disposeAfterMerge('AI 合并已提交');
  }

  private _chooseAiConflict(filePath: string | undefined, side: 'ours' | 'theirs' | undefined): void {
    if (filePath == null || side == null) return;
    if (this._ai == null || this._ai.status !== 'waiting') return;
    const choice = this._ai.choices.find(item => item.path === filePath);
    if (choice == null) return;
    if (side === 'ours' && !choice.oursAvailable) return;
    if (side === 'theirs' && !choice.theirsAvailable) return;
    this._ai.selection.set(filePath, side);
    this._postAiState();
  }

  private _dropAiChoice(filePath: string | undefined): void {
    if (filePath == null || this._ai == null) return;
    this._ai.choices = this._ai.choices.filter(choice => choice.path !== filePath);
    this._ai.selection.delete(filePath);
    if (this._ai.status === 'waiting') {
      this._postAiState();
    }
  }

  private _cancelAiMerge(updateState: boolean): void {
    if (updateState && this._ai?.status === 'committing') {
      window.setStatusBarMessage('正在提交合并，无法停止', 2000);
      return;
    }
    this._aiRunId += 1;
    this._aiAbort?.cancel();
    this._aiAbort?.dispose();
    this._aiAbort = undefined;
    if (updateState && this._ai != null) {
      if (this._ai.status !== 'running' && this._ai.status !== 'waiting') return;
      this._ai.status = 'cancelled';
      this._ai.message = 'AI 合并已停止，当前合并状态已保留，可手动继续或放弃合并。';
      for (const step of this._ai.steps) {
        if (step.status === 'running') {
          step.status = 'error';
          step.detail = '已停止';
        }
      }
      this._postAiState();
      void this._send();
    }
  }

  private _failAi(message: string): void {
    if (this._ai == null) return;
    this._ai.status = 'error';
    this._ai.error = message;
    this._ai.message = 'AI 合并未能完成。';
    for (const step of this._ai.steps) {
      if (step.status === 'running') {
        step.status = 'error';
        step.detail = '已停止';
      }
    }
    this._postAiState();
    void this._send();
  }

  private _isAiActive(runId: number): boolean {
    return !this._disposed && runId === this._aiRunId && this._ai != null;
  }

  private _setAiStep(
    id: string,
    status: AiMergeStep['status'],
    detail?: string,
  ): void {
    const step = this._ai?.steps.find(item => item.id === id);
    if (step == null) return;
    step.status = status;
    step.detail = detail;
  }

  private _aiPayload(): AiMergePayload | undefined {
    if (this._ai == null) return undefined;
    const choices: AiMergeChoicePayload[] = this._ai.choices.map(choice => ({
      path: choice.path,
      kind: choice.kind,
      reason: choice.reason,
      oursAvailable: choice.oursAvailable,
      theirsAvailable: choice.theirsAvailable,
      selected: this._ai!.selection.get(choice.path),
      aiError: choice.aiError,
    }));
    return {
      status: this._ai.status,
      message: this._ai.message,
      source: this._ai.source,
      target: this._ai.target,
      steps: this._ai.steps.map(step => ({ ...step })),
      choices,
      resolvedText: this._ai.resolvedText,
      totalText: this._ai.totalText,
      commitMessage: this._ai.commitMessage,
      commitMessageFallback: this._ai.commitMessageFallback,
      commitMessageError: this._ai.commitMessageError,
      error: this._ai.error,
    };
  }

  private _postAiState(): void {
    if (this._panel != null && this._ready) {
      void this._panel.webview.postMessage({ type: 'aiMergeState', aiMerge: this._aiPayload() });
    }
  }

  private async _getAiContext(): Promise<AiContext | undefined> {
    const settings = this._aiSettings.getReviewSettings();
    const config = this._aiSettings.getReviewRuntimeConfig(settings);
    if (config.error) {
      const action = await window.showWarningMessage(`GitLens Lite: ${config.error}`, '打开分析设置');
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return undefined;
    }
    const apiKey = await this._aiSettings.getApiKey(settings.provider);
    if (apiKey == null) {
      const action = await window.showWarningMessage(
        `GitLens Lite: 尚未配置 ${config.definition.label} 的 API Key。`,
        '打开分析设置',
      );
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return undefined;
    }
    return { settings, config, apiKey };
  }

  private _disposeAfterMerge(message: string): void {
    this._cancelAiMerge(false);
    this._ai = undefined;
    this._panel?.dispose();
    this._panel = undefined;
    this._ready = false;
    void commands.executeCommand(Commands.refresh);
    window.setStatusBarMessage(message, 3000);
  }

  private async _openFile(root: string, filePath: string | undefined): Promise<void> {
    const absolute = this._absolutePath(root, filePath);
    if (absolute == null) {
      void window.showWarningMessage('GitLens Lite: 无法定位该冲突文件。');
      return;
    }
    try {
      await window.showTextDocument(Uri.file(absolute), { preview: false });
    } catch (error) {
      Logger.error('MergeConflictsController.openFile', error);
      void window.showWarningMessage('GitLens Lite: 无法打开该文件。');
    }
  }

  private async _openMergeEditor(root: string, filePath: string | undefined): Promise<void> {
    const absolute = this._absolutePath(root, filePath);
    if (absolute == null) {
      void window.showWarningMessage('GitLens Lite: 无法定位该冲突文件。');
      return;
    }

    try {
      await commands.executeCommand(MergeEditorCommand, Uri.file(absolute));
    } catch (error) {
      Logger.error('MergeConflictsController.openMergeEditor', error);
      try {
        await window.showTextDocument(Uri.file(absolute), { preview: false });
      } catch {
        // 文件可能已被删除；下方提示用户改用某一侧版本。
      }
      void window.showWarningMessage(
        'GitLens Lite: 无法打开合并编辑器，已打开文件供手动解决。请确认内置 Git 扩展与合并编辑器可用。',
      );
    }
  }

  private _absolutePath(root: string, filePath: string | undefined): string | undefined {
    if (filePath == null || !filePath) return undefined;
    const repository = GitService.findRepository(root);
    if (repository == null) return undefined;
    const absolute = path.isAbsolute(filePath) ? filePath : path.join(repository.root, filePath);
    return repository.relativePath(absolute) != null ? absolute : undefined;
  }

  dispose(): void {
    this._disposed = true;
    this._cancelAiMerge(false);
    this._changeListener.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
