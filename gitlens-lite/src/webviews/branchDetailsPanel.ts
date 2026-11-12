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
import { buildCodeReviewPrompt, parseCodeReviewVerdict } from '../ai/codeReview';
import { buildMergeReviewPrompt, parseMergeVerdict } from '../ai/mergeAnalysis';
import { Config } from '../config';
import { Commands } from '../constants';
import type { GitCodeReviewContext, GitMergeAnalysisContext } from '../git/models';
import { Logger } from '../log';
import type { AiCodeReviewService } from '../services/aiCodeReview';
import type { AiFollowUpService } from '../services/aiFollowUp';
import type { AiMergeAnalysisService } from '../services/aiMergeAnalysis';
import type { AiSettingsService } from '../services/aiSettings';
import { GitService } from '../services/gitService';
import { createBranchDetailsPayload, type CodeReviewPayload, type MergeAnalysisPayload } from './data';
import { FollowUpRunner } from './followUp';
import { getBranchWebviewHtml, getMediaRoot } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  sha?: string;
  url?: string;
  scope?: string;
  question?: string;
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
  private _analysisContext: GitMergeAnalysisContext | undefined;
  private _codeReview: CodeReviewPayload | undefined;
  private _codeReviewBranch: string | undefined;
  private _codeReviewSha: string | undefined;
  private _codeReviewTarget: string | undefined;
  private _codeReviewAbort: CancellationTokenSource | undefined;
  private _codeReviewGeneration = 0;
  private _codeReviewContext: GitCodeReviewContext | undefined;
  private readonly _analysisFollowUp: FollowUpRunner;
  private readonly _codeReviewFollowUp: FollowUpRunner;
  private readonly _changeListener: Disposable;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _aiSettings: AiSettingsService,
    private readonly _aiAnalysis: AiMergeAnalysisService,
    private readonly _aiCodeReview: AiCodeReviewService,
    aiFollowUp: AiFollowUpService,
  ) {
    this._analysisFollowUp = new FollowUpRunner(aiFollowUp, message => this._postQaMessage(message));
    this._codeReviewFollowUp = new FollowUpRunner(aiFollowUp, message => this._postQaMessage(message));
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
      this._clearCodeReview();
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
          return;
        }
        // Webview 被隐藏后可能保留 DOM 而不重发 ready，需主动补发状态，否则后续提问与流式结果全部被丢弃。
        this._ready = true;
        void this._send();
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
      if (
        this._codeReview != null &&
        this._codeReviewBranch === this._fullName &&
        ((this._codeReviewSha != null && this._codeReviewSha !== branch.sha) ||
          (this._codeReviewTarget != null && this._codeReviewTarget !== currentBranch))
      ) {
        this._clearCodeReview();
      }
      const [commits, metrics] = await Promise.all([
        repository.getCommits(branch.name, this._commitLimit),
        repository.getBranchMetrics(branch.name, currentBranch),
      ]);
      if (generation !== this._generation || this._panel == null) return;

      const analysis =
        this._analysisBranch === this._fullName ? this._analysis : undefined;
      const codeReview =
        this._codeReviewBranch === this._fullName ? this._codeReview : undefined;
      const payload = await createBranchDetailsPayload(
        repository,
        branch,
        currentBranch,
        commits,
        metrics,
        Config.getLocale(),
        analysis,
        codeReview,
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
      // 面板重新显示或 Webview 重载后都会重新握手，必须重新下发状态，避免停留在空白/旧内容。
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
      case 'reviewCode':
        await this._startCodeReview();
        break;
      case 'cancelReview':
        this._cancelCodeReview(true);
        break;
      case 'askQuestion':
        await this._askQuestion(message.scope, message.question);
        break;
      case 'cancelQuestion':
        this._cancelQuestion(message.scope);
        break;
      case 'openCodeReviewSettings':
        await commands.executeCommand(Commands.openAiCodeReviewSettings);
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
        this._clearCodeReview();
        const localName = await commands.executeCommand<string | undefined>(Commands.checkoutBranch, args);
        if (localName != null) {
          this._fullName = `refs/heads/${localName}`;
          this._name = localName;
          this._commitLimit = InitialCommitLimit;
          await this._send();
        }
        break;
      }
      case 'createBranch': {
        const created = await commands.executeCommand<string | undefined>(Commands.createBranch, {
          root,
          branch: name,
        });
        if (created != null) {
          const current = await GitService.findRepository(root)?.getCurrentBranch();
          if (current === created) {
            this._clearAnalysis();
            this._clearCodeReview();
            this._fullName = `refs/heads/${created}`;
            this._name = created;
            this._commitLimit = InitialCommitLimit;
          }
        }
        await this._send();
        break;
      }
      case 'pull':
        this._clearAnalysis();
        this._clearCodeReview();
        await commands.executeCommand(Commands.pullBranch, args);
        await this._send();
        break;
      case 'push':
        await commands.executeCommand(Commands.pushBranch, args);
        await this._send();
        break;
      case 'merge':
        this._clearAnalysis();
        this._clearCodeReview();
        await commands.executeCommand(Commands.mergeBranch, args);
        await this._send();
        break;
      case 'rebase':
        this._clearAnalysis();
        this._clearCodeReview();
        await commands.executeCommand(Commands.rebaseBranch, args);
        await this._send();
        break;
      case 'reset':
        this._clearAnalysis();
        this._clearCodeReview();
        await commands.executeCommand(Commands.resetBranch, args);
        await this._send();
        break;
      case 'rename': {
        this._clearAnalysis();
        this._clearCodeReview();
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
      case 'openExternal': {
        if (message.url == null) break;
        let target: Uri;
        try {
          target = Uri.parse(message.url);
        } catch (error) {
          Logger.error('BranchDetailsController.openExternal.parse', `${message.url}: ${String(error)}`);
          break;
        }
        if (target.scheme !== 'http' && target.scheme !== 'https' && target.scheme !== 'mailto') {
          Logger.error('BranchDetailsController.openExternal.scheme', `不支持的链接协议：${target.scheme}`);
          break;
        }
        await env.openExternal(target);
        break;
      }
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
    this._analysisContext = undefined;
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
      qa: [],
    };
    this._postAnalysis();

    try {
      // 合并分析方向与代码评审一致：当前分支（准备合并）→ 选中分支（目标）。
      const context = await repository.getMergeAnalysisContext(current, this._name);
      if (generation !== this._analysisGeneration) return;
      if (context == null) throw new Error('无法收集合并分析上下文');
      this._analysisContext = context;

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
        `当前分支领先 ${context.ahead} · 目标分支领先 ${context.behind} · 当前分支提交 ${context.sourceCommits.length} 条 · 工作区 ${context.workingTreeChanges} 个更改`,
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
    this._analysisFollowUp.cancel('analysis', this._analysis?.qa, false);
    this._analysis = undefined;
    this._analysisContext = undefined;
    this._analysisBranch = undefined;
    this._analysisSha = undefined;
    this._analysisTarget = undefined;
  }

  private _cancelAnalysis(updateState: boolean): void {
    this._analysisFollowUp.cancel('analysis', this._analysis?.qa, false);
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
    if (this._panel != null && this._analysis != null) {
      void this._panel.webview.postMessage({ type: 'analysisState', analysis: this._analysis });
    }
  }

  private async _startCodeReview(): Promise<void> {
    if (this._root == null || this._fullName == null || this._name == null) return;
    if (this._codeReview?.status === 'running') return;

    const repository = GitService.findRepository(this._root);
    if (repository == null) return;

    const current = await repository.getCurrentBranch();
    if (current == null) {
      void window.showWarningMessage('GitLens Lite: 当前处于分离 HEAD 状态，无法评审分支差异。');
      return;
    }
    if (current === this._name) {
      void window.showInformationMessage('GitLens Lite: 当前分支不能作为评审目标，请选择准备合并到的目标分支。');
      return;
    }

    // 评审方向：当前分支（待合并）相对选中分支（目标）的改动。
    const metrics = await repository.getBranchMetrics(this._name, current);
    if (metrics.behindOfCurrent === 0) {
      void window.showInformationMessage(
        `GitLens Lite: 当前分支 “${current}” 没有相对 “${this._name}” 的新提交，无需评审。`,
      );
      return;
    }

    const settings = this._aiSettings.getCodeReviewSettings();
    const config = this._aiSettings.getCodeReviewRuntimeConfig(settings);
    if (config.error) {
      const action = await window.showWarningMessage(`GitLens Lite: ${config.error}`, '打开评审设置');
      if (action === '打开评审设置') await commands.executeCommand(Commands.openAiCodeReviewSettings);
      return;
    }
    const apiKey = await this._aiSettings.getApiKey(settings.provider);
    if (apiKey == null) {
      const action = await window.showWarningMessage(
        `GitLens Lite: 尚未配置 ${config.definition.label} 的 API Key。`,
        '打开评审设置',
      );
      if (action === '打开评审设置') await commands.executeCommand(Commands.openAiCodeReviewSettings);
      return;
    }

    this._cancelCodeReview(false);
    const generation = ++this._codeReviewGeneration;
    const abort = new CancellationTokenSource();
    this._codeReviewAbort = abort;
    this._codeReviewBranch = this._fullName;
    this._codeReviewSha = this._sha;
    this._codeReviewTarget = current;
    this._codeReviewContext = undefined;
    this._codeReview = {
      status: 'running',
      steps: [
        { id: 'collect', label: '读取评审基线', status: 'running' },
        { id: 'files', label: '收集差异文件与提交', status: 'pending' },
        { id: 'model', label: `调用 ${config.definition.label} / ${config.model}`, status: 'pending' },
        { id: 'stream', label: '接收模型评审', status: 'pending' },
        { id: 'done', label: '生成评审结论', status: 'pending' },
      ],
      output: '',
      reasoning: '',
      providerLabel: config.definition.label,
      model: config.model,
      startedAt: Date.now(),
      qa: [],
    };
    this._postCodeReview();

    try {
      const context = await repository.getCodeReviewContext(current, this._name);
      if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
      if (context == null) throw new Error('无法收集代码评审上下文');
      this._codeReviewContext = context;

      this._codeReview.fileCount = context.files.length;
      this._codeReview.commitCount = context.commits.length;
      this._setCodeReviewStep(
        'collect',
        'done',
        `基线 ${context.mergeBase.slice(0, 7)} · 当前分支领先 ${context.ahead} 个提交`,
      );
      this._setCodeReviewStep(
        'files',
        'done',
        `${context.files.length} 个文件 · 工作区 ${context.workingTreeChanges} 个更改`,
      );
      this._setCodeReviewStep('model', 'running');
      this._postCodeReview();

      let firstChunk = true;
      const output = await this._aiCodeReview.review(
        settings,
        config,
        apiKey,
        context,
        {
          onChunk: text => {
            if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
            if (firstChunk) {
              firstChunk = false;
              this._setCodeReviewStep('model', 'done');
              this._setCodeReviewStep('stream', 'running');
              this._postCodeReview();
            }
            this._codeReview.output += text;
            this._panel?.webview.postMessage({ type: 'codeReviewChunk', text });
          },
          onReasoning: text => {
            if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
            this._codeReview.reasoning += text;
            this._panel?.webview.postMessage({ type: 'codeReviewReasoningChunk', text });
          },
        },
        abort.token,
      );
      if (generation !== this._codeReviewGeneration || this._codeReview == null) return;

      this._codeReview.output = output;
      this._codeReview.verdict = parseCodeReviewVerdict(output);
      this._codeReview.status = 'done';
      this._codeReview.finishedAt = Date.now();
      this._setCodeReviewStep('stream', 'done');
      this._setCodeReviewStep('done', 'done', this._codeReview.verdict ? '已生成评审结论' : '已生成评审报告');
      this._postCodeReview();
    } catch (error) {
      if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
      const message = error instanceof Error ? error.message : String(error);
      if (abort.token.isCancellationRequested) {
        this._codeReview.status = 'cancelled';
        this._setCodeReviewStep('done', 'error', '评审已取消');
      } else {
        Logger.error('BranchDetailsController.reviewCode', error);
        this._codeReview.status = 'error';
        this._codeReview.error = message;
        for (const step of this._codeReview.steps) {
          if (step.status === 'running') step.status = 'error';
        }
      }
      this._codeReview.finishedAt = Date.now();
      this._postCodeReview();
    } finally {
      if (generation === this._codeReviewGeneration) {
        abort.dispose();
        this._codeReviewAbort = undefined;
      }
    }
  }

  private _clearCodeReview(): void {
    this._cancelCodeReview(false);
    this._codeReviewFollowUp.cancel('codeReview', this._codeReview?.qa, false);
    this._codeReview = undefined;
    this._codeReviewContext = undefined;
    this._codeReviewBranch = undefined;
    this._codeReviewSha = undefined;
    this._codeReviewTarget = undefined;
  }

  private _cancelCodeReview(updateState: boolean): void {
    this._codeReviewFollowUp.cancel('codeReview', this._codeReview?.qa, false);
    this._codeReviewGeneration += 1;
    this._codeReviewAbort?.cancel();
    this._codeReviewAbort?.dispose();
    this._codeReviewAbort = undefined;
    if (updateState && this._codeReview?.status === 'running') {
      this._codeReview.status = 'cancelled';
      this._codeReview.finishedAt = Date.now();
      for (const step of this._codeReview.steps) {
        if (step.status === 'running') {
          step.status = 'error';
          step.detail = '已取消';
        }
      }
      this._postCodeReview();
    }
  }

  private _setCodeReviewStep(id: string, status: 'pending' | 'running' | 'done' | 'error', detail?: string): void {
    const step = this._codeReview?.steps.find(item => item.id === id);
    if (step == null) return;
    step.status = status;
    step.detail = detail;
  }

  private _postCodeReview(): void {
    if (this._panel != null && this._codeReview != null) {
      void this._panel.webview.postMessage({ type: 'codeReviewState', codeReview: this._codeReview });
    }
  }

  private async _askQuestion(scope: string | undefined, question: string | undefined): Promise<void> {
    if (question == null || question.trim() === '') return;

    if (scope === 'codeReview') {
      const review = this._codeReview;
      if (review == null || review.status !== 'done' || review.output.trim() === '') {
        void window.showWarningMessage('GitLens Lite: 当前评审尚未完成，暂时无法提问。');
        return;
      }
      if (this._codeReviewFollowUp.running) return;
      const context = this._codeReviewContext;
      if (context == null) {
        void window.showWarningMessage('GitLens Lite: 评审上下文已失效，请重新评审后再提问。');
        return;
      }

      const settings = this._aiSettings.getCodeReviewSettings();
      const config = this._aiSettings.getCodeReviewRuntimeConfig(settings);
      if (config.error) {
        await this._promptSettings('打开评审设置', config.error, Commands.openAiCodeReviewSettings);
        return;
      }
      const apiKey = await this._aiSettings.getApiKey(settings.provider);
      if (apiKey == null) {
        await this._promptSettings(
          '打开评审设置',
          `尚未配置 ${config.definition.label} 的 API Key。`,
          Commands.openAiCodeReviewSettings,
        );
        return;
      }

      await this._codeReviewFollowUp.ask({
        scope: 'codeReview',
        qa: review.qa ?? (review.qa = []),
        basePrompt: buildCodeReviewPrompt(settings, settings.reasoningEffort, context),
        settings,
        config,
        apiKey,
        output: review.output,
        question,
      });
      return;
    }

    if (scope !== 'analysis') return;
    const analysis = this._analysis;
    if (analysis == null || analysis.status !== 'done' || analysis.output.trim() === '') {
      void window.showWarningMessage('GitLens Lite: 当前分析尚未完成，暂时无法提问。');
      return;
    }
    if (this._analysisFollowUp.running) return;
    const context = this._analysisContext;
    if (context == null) {
      void window.showWarningMessage('GitLens Lite: 分析上下文已失效，请重新分析后再提问。');
      return;
    }

    const settings = this._aiSettings.getReviewSettings();
    const config = this._aiSettings.getReviewRuntimeConfig(settings);
    if (config.error) {
      await this._promptSettings('打开分析设置', config.error, Commands.openAiReviewSettings);
      return;
    }
    const apiKey = await this._aiSettings.getApiKey(settings.provider);
    if (apiKey == null) {
      await this._promptSettings(
        '打开分析设置',
        `尚未配置 ${config.definition.label} 的 API Key。`,
        Commands.openAiReviewSettings,
      );
      return;
    }

    await this._analysisFollowUp.ask({
      scope: 'analysis',
      qa: analysis.qa ?? (analysis.qa = []),
      basePrompt: buildMergeReviewPrompt(settings, settings.reasoningEffort, context),
      settings,
      config,
      apiKey,
      output: analysis.output,
      question,
    });
  }

  private _cancelQuestion(scope: string | undefined): void {
    if (scope === 'codeReview') {
      this._codeReviewFollowUp.cancel('codeReview', this._codeReview?.qa, true);
      return;
    }
    if (scope === 'analysis') {
      this._analysisFollowUp.cancel('analysis', this._analysis?.qa, true);
    }
  }

  private async _promptSettings(button: string, message: string, command: string): Promise<void> {
    const action = await window.showWarningMessage(`GitLens Lite: ${message}`, button);
    if (action === button) await commands.executeCommand(command);
  }

  private _postQaMessage(message: unknown): void {
    if (this._panel != null) {
      void this._panel.webview.postMessage(message);
    }
  }

  dispose(): void {
    this._disposed = true;
    this._cancelAnalysis(false);
    this._cancelCodeReview(false);
    this._analysisFollowUp.dispose();
    this._codeReviewFollowUp.dispose();
    this._changeListener.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
