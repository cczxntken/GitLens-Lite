import {
  CancellationTokenSource,
  Uri,
  ViewColumn,
  commands,
  env,
  window,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import { parseMergeVerdict } from '../ai/mergeAnalysis';
import { Config } from '../config';
import { Commands } from '../constants';
import { Logger } from '../log';
import type { AiMergeAnalysisService } from '../services/aiMergeAnalysis';
import type { AiSettingsService } from '../services/aiSettings';
import { GitService } from '../services/gitService';
import { createBranchDetailsPayload, type MergeAnalysisPayload } from './data';
import { getBranchWebviewHtml, getMediaRoot } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  sha?: string;
}

const InitialCommitLimit = 40;
const CommitPageSize = 40;

function displayName(fullName: string): string {
  return fullName.replace(/^refs\/heads\//, '').replace(/^refs\/remotes\//, '');
}

export class BranchDetailsController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _root: string | undefined;
  private _fullName: string | undefined;
  private _name: string | undefined;
  private _sha: string | undefined;
  private _commitLimit = InitialCommitLimit;
  private _generation = 0;
  private _disposed = false;
  private _analysis: MergeAnalysisPayload | undefined;
  private _analysisBranch: string | undefined;
  private _analysisSha: string | undefined;
  private _analysisTarget: string | undefined;
  private _analysisAbort: CancellationTokenSource | undefined;
  private _analysisGeneration = 0;
  private readonly _changeListener: Disposable;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _aiSettings: AiSettingsService,
    private readonly _aiAnalysis: AiMergeAnalysisService,
  ) {
    this._changeListener = GitService.onDidChange(() => {
      if (this._panel?.visible && this._ready) {
        void this._send();
      }
    });
  }

  async show(root: string, fullName: string): Promise<void> {
    if (this._disposed) return;
    // 使上一个分支仍在途的渲染失效，避免旧载荷覆盖新面板。
    this._generation += 1;

    if (this._root !== root || this._fullName !== fullName) {
      this._name = undefined;
      this._sha = undefined;
      this._commitLimit = InitialCommitLimit;
      this._clearAnalysis();
    }
    this._root = root;
    this._fullName = fullName;

    if (this._panel == null) {
      this._panel = window.createWebviewPanel(
        'gitlens-lite.branchDetails',
        `${displayName(fullName)} · 分支`,
        ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: false,
          localResourceRoots: [getMediaRoot(this._extensionUri)],
        },
      );
      this._panel.iconPath = Uri.joinPath(this._extensionUri, 'media/icon.png');
      this._panel.webview.onDidReceiveMessage(message => void this._onMessage(message as WebviewMessage));
      this._panel.webview.html = getBranchWebviewHtml(this._panel.webview, this._extensionUri);
      this._panel.onDidDispose(() => {
        this._panel = undefined;
        this._ready = false;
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

    this._panel.title = `${displayName(fullName)} · 分支`;
    if (this._ready) {
      await this._send();
    }
  }

  private async _send(): Promise<void> {
    if (this._panel == null || this._root == null || this._fullName == null) return;
    const generation = ++this._generation;

    const repository = GitService.findRepository(this._root);
    if (repository == null) {
      this._panel.webview.postMessage({ type: 'error', message: '找不到该分支所属的仓库。' });
      return;
    }

    try {
      const branches = await repository.getBranches();
      if (generation !== this._generation || this._panel == null) return;
      const branch = branches.find(item => item.fullName === this._fullName);
      if (branch == null) {
        this._panel.title = `${displayName(this._fullName)} · 分支`;
        this._panel.webview.postMessage({ type: 'error', message: '该分支已不存在，可能已被重命名或删除。' });
        return;
      }

      const currentBranch = await repository.getCurrentBranch();
      if (
        this._analysis != null &&
        this._analysisBranch === this._fullName &&
        ((this._analysisSha != null && this._analysisSha !== branch.sha) ||
          (this._analysisTarget != null && this._analysisTarget !== currentBranch))
      ) {
        this._clearAnalysis();
      }
      const [commits, metrics] = await Promise.all([
        repository.getCommits(branch.name, this._commitLimit),
        repository.getBranchMetrics(branch.name, currentBranch),
      ]);
      if (generation !== this._generation || this._panel == null) return;

      const analysis =
        this._analysisBranch === this._fullName ? this._analysis : undefined;
      const payload = await createBranchDetailsPayload(
        repository,
        branch,
        currentBranch,
        commits,
        metrics,
        Config.getLocale(),
        analysis,
      );
      if (generation !== this._generation || this._panel == null) return;

      this._name = branch.name;
      this._sha = branch.sha;
      this._panel.title = `${branch.name} · ${branch.isCurrent ? '当前分支' : branch.isRemote ? '远程分支' : '分支'}`;
      this._panel.webview.postMessage({ type: 'render', payload });
    } catch (error) {
      Logger.error('BranchDetailsController.send', error);
      if (generation === this._generation) {
        this._panel?.webview.postMessage({ type: 'error', message: '加载分支详情时发生错误，请查看输出日志。' });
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

    if (message.type !== 'action' || this._root == null || this._fullName == null || this._name == null) return;
    const root = this._root;
    const fullName = this._fullName;
    const name = this._name;
    const sha = this._sha;
    const args = { root, branch: name, fullName };

    switch (message.action) {
      case 'refresh':
        GitService.findRepository(root)?.invalidate();
        await this._send();
        break;
      case 'analyzeMerge':
        await this._startAnalysis();
        break;
      case 'aiMerge': {
        const started = await commands.executeCommand<boolean>(Commands.aiMergeBranch, args);
        if (started) this._clearAnalysis();
        await this._send();
        break;
      }
      case 'cancelAnalysis':
        this._cancelAnalysis(true);
        break;
      case 'openReviewSettings':
        await commands.executeCommand(Commands.openAiReviewSettings);
        break;
      case 'loadMore':
        this._commitLimit += CommitPageSize;
        await this._send();
        break;
      case 'checkout': {
        this._clearAnalysis();
        const localName = await commands.executeCommand<string | undefined>(Commands.checkoutBranch, args);
        if (localName != null) {
          this._fullName = `refs/heads/${localName}`;
          this._name = localName;
          this._commitLimit = InitialCommitLimit;
          await this._send();
        }
        break;
      }
      case 'pull':
        this._clearAnalysis();
        await commands.executeCommand(Commands.pullBranch, args);
        await this._send();
        break;
      case 'push':
        await commands.executeCommand(Commands.pushBranch, args);
        await this._send();
        break;
      case 'merge':
        this._clearAnalysis();
        await commands.executeCommand(Commands.mergeBranch, args);
        await this._send();
        break;
      case 'rebase':
        this._clearAnalysis();
        await commands.executeCommand(Commands.rebaseBranch, args);
        await this._send();
        break;
      case 'reset':
        this._clearAnalysis();
        await commands.executeCommand(Commands.resetBranch, args);
        await this._send();
        break;
      case 'rename': {
        this._clearAnalysis();
        const renamed = await commands.executeCommand<string | undefined>(Commands.renameBranch, args);
        if (renamed != null) {
          this._fullName = renamed;
          this._name = renamed.replace(/^refs\/heads\//, '');
          await this._send();
        }
        break;
      }
      case 'delete': {
        const deleted = await commands.executeCommand<boolean>(Commands.deleteBranch, args);
        if (deleted) {
          this._panel?.dispose();
          this._panel = undefined;
          this._ready = false;
        } else {
          await this._send();
        }
        break;
      }
      case 'copyName':
        await env.clipboard.writeText(name);
        window.setStatusBarMessage('已复制分支名', 2000);
        break;
      case 'copySha':
        if (sha != null) {
          await env.clipboard.writeText(sha);
          window.setStatusBarMessage('已复制最新提交哈希', 2000);
        }
        break;
      case 'openRemote':
        await commands.executeCommand(Commands.openBranchOnRemote, args);
        break;
      case 'openCommit':
        if (message.sha) {
          await commands.executeCommand(Commands.showCommitDetails, { root, sha: message.sha });
        }
        break;
      case 'fetch':
        await commands.executeCommand(Commands.fetch);
        await this._send();
        break;
      default:
        break;
    }
  }

  private async _startAnalysis(): Promise<void> {
    if (this._root == null || this._fullName == null || this._name == null) return;
    if (this._analysis?.status === 'running') return;

    const repository = GitService.findRepository(this._root);
    if (repository == null) return;

    const current = await repository.getCurrentBranch();
    if (current == null) {
      void window.showWarningMessage('GitLens Lite: 当前处于分离 HEAD 状态，无法分析合并。');
      return;
    }
    const mergeState = await repository.getMergeState();
    if (mergeState != null && mergeState.conflicts.length > 0) {
      void window.showWarningMessage('GitLens Lite: 请先处理当前的合并冲突，再进行合并分析。');
      return;
    }
    if (current === this._name) {
      void window.showInformationMessage('GitLens Lite: 请选择另一个分支进行合并分析。');
      return;
    }

    const reviewSettings = this._aiSettings.getReviewSettings();
    const config = this._aiSettings.getReviewRuntimeConfig(reviewSettings);
    if (config.error) {
      const action = await window.showWarningMessage(`GitLens Lite: ${config.error}`, '打开分析设置');
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return;
    }
    const apiKey = await this._aiSettings.getApiKey(reviewSettings.provider);
    if (apiKey == null) {
      const action = await window.showWarningMessage(
        `GitLens Lite: 尚未配置 ${config.definition.label} 的 API Key。`,
        '打开分析设置',
      );
      if (action === '打开分析设置') await commands.executeCommand(Commands.openAiReviewSettings);
      return;
    }

    this._cancelAnalysis(false);
    const generation = ++this._analysisGeneration;
    const abort = new CancellationTokenSource();
    this._analysisAbort = abort;
    this._analysisBranch = this._fullName;
    this._analysisSha = this._sha;
    this._analysisTarget = current;
    this._analysis = {
      status: 'running',
      steps: [
        { id: 'collect', label: '读取分支与合并基线', status: 'running' },
        { id: 'conflicts', label: '检测潜在冲突', status: 'pending' },
        { id: 'context', label: '收集提交与变更摘要', status: 'pending' },
        { id: 'model', label: `调用 ${config.definition.label} / ${config.model}`, status: 'pending' },
        { id: 'stream', label: '接收模型分析', status: 'pending' },
        { id: 'done', label: '生成结论', status: 'pending' },
      ],
      output: '',
      reasoning: '',
      providerLabel: config.definition.label,
      model: config.model,
      startedAt: Date.now(),
    };
    this._postAnalysis();

    try {
      const context = await repository.getMergeAnalysisContext(this._name, current);
      if (generation !== this._analysisGeneration) return;
      if (context == null) throw new Error('无法收集合并分析上下文');

      this._setStep('collect', 'done', context.mergeBase ? `合并基线 ${context.mergeBase.slice(0, 7)}` : '无共同祖先');
      this._setStep(
        'conflicts',
        'done',
        context.conflictScanError
          ? `检测失败：${context.conflictScanError}`
          : context.conflicts.length > 0
            ? `${context.conflicts.length} 个文件可能冲突`
            : '未发现潜在冲突',
      );
      this._setStep(
        'context',
        'done',
        `领先 ${context.ahead} · 落后 ${context.behind} · ${context.sourceCommits.length} 个源提交 · ${context.workingTreeChanges} 个工作区更改`,
      );
      this._setStep('model', 'running');
      this._postAnalysis();

      let firstChunk = true;
      const output = await this._aiAnalysis.analyze(
        reviewSettings,
        reviewSettings.reasoningEffort,
        config,
        apiKey,
        context,
        {
          onChunk: text => {
            if (generation !== this._analysisGeneration || this._analysis == null) return;
            if (firstChunk) {
              firstChunk = false;
              this._setStep('model', 'done');
              this._setStep('stream', 'running');
              this._postAnalysis();
            }
            this._analysis.output += text;
            this._panel?.webview.postMessage({ type: 'analysisChunk', text });
          },
          onReasoning: text => {
            if (generation !== this._analysisGeneration || this._analysis == null) return;
            this._analysis.reasoning += text;
            this._panel?.webview.postMessage({ type: 'analysisReasoningChunk', text });
          },
        },
        abort.token,
      );
      if (generation !== this._analysisGeneration || this._analysis == null) return;

      this._analysis.output = output;
      this._analysis.verdict = parseMergeVerdict(output);
      this._analysis.status = 'done';
      this._analysis.finishedAt = Date.now();
      this._setStep('stream', 'done');
      this._setStep('done', 'done', this._analysis.verdict ? '已生成结论' : '已生成分析结果');
      this._postAnalysis();
    } catch (error) {
      if (generation !== this._analysisGeneration || this._analysis == null) return;
      const message = error instanceof Error ? error.message : String(error);
      if (abort.token.isCancellationRequested) {
        this._analysis.status = 'cancelled';
        this._setStep('done', 'error', '分析已取消');
      } else {
        Logger.error('BranchDetailsController.analyzeMerge', error);
        this._analysis.status = 'error';
        this._analysis.error = message;
        for (const step of this._analysis.steps) {
          if (step.status === 'running') step.status = 'error';
        }
      }
      this._analysis.finishedAt = Date.now();
      this._postAnalysis();
    } finally {
      if (generation === this._analysisGeneration) {
        abort.dispose();
        this._analysisAbort = undefined;
      }
    }
  }

  private _clearAnalysis(): void {
    this._cancelAnalysis(false);
    this._analysis = undefined;
    this._analysisBranch = undefined;
    this._analysisSha = undefined;
    this._analysisTarget = undefined;
  }

  private _cancelAnalysis(updateState: boolean): void {
    this._analysisGeneration += 1;
    this._analysisAbort?.cancel();
    this._analysisAbort?.dispose();
    this._analysisAbort = undefined;
    if (updateState && this._analysis?.status === 'running') {
      this._analysis.status = 'cancelled';
      this._analysis.finishedAt = Date.now();
      for (const step of this._analysis.steps) {
        if (step.status === 'running') {
          step.status = 'error';
          step.detail = '已取消';
        }
      }
      this._postAnalysis();
    }
  }

  private _setStep(id: string, status: 'pending' | 'running' | 'done' | 'error', detail?: string): void {
    const step = this._analysis?.steps.find(item => item.id === id);
    if (step == null) return;
    step.status = status;
    step.detail = detail;
  }

  private _postAnalysis(): void {
    if (this._panel != null && this._ready && this._analysis != null) {
      void this._panel.webview.postMessage({ type: 'analysisState', analysis: this._analysis });
    }
  }

  dispose(): void {
    this._disposed = true;
    this._cancelAnalysis(false);
    this._changeListener.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
