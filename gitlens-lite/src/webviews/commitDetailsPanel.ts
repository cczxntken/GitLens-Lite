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
import { buildCommitReviewPrompt, parseCodeReviewVerdict } from '../ai/codeReview';
import { Config } from '../config';
import { Commands } from '../constants';
import { truncateText } from '../git/formats';
import type { GitCommitDetails, GitCommitReviewContext } from '../git/models';
import { Logger } from '../log';
import type { AiCodeReviewService } from '../services/aiCodeReview';
import type { AiFollowUpService } from '../services/aiFollowUp';
import type { AiSettingsService } from '../services/aiSettings';
import { GitService } from '../services/gitService';
import { createCommitDetailsPayload, type CodeReviewPayload } from './data';
import { FollowUpRunner } from './followUp';
import { getMediaRoot, getWebviewHtml } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  path?: string;
  sha?: string;
  scope?: string;
  question?: string;
}

export class CommitDetailsController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _root: string | undefined;
  private _sha: string | undefined;
  private _details: GitCommitDetails | undefined;
  private _generation = 0;
  private _disposed = false;
  private _codeReview: CodeReviewPayload | undefined;
  private _codeReviewSha: string | undefined;
  private _codeReviewAbort: CancellationTokenSource | undefined;
  private _codeReviewGeneration = 0;
  private _codeReviewContext: GitCommitReviewContext | undefined;
  private readonly _reviewFollowUp: FollowUpRunner;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _aiSettings: AiSettingsService,
    private readonly _aiCodeReview: AiCodeReviewService,
    aiFollowUp: AiFollowUpService,
  ) {
    this._reviewFollowUp = new FollowUpRunner(aiFollowUp, message => this._postQaMessage(message));
  }

  async show(root: string, sha: string): Promise<void> {
    if (this._disposed) return;
    if (this._root !== root || this._sha !== sha) {
      this._clearCodeReview();
    }
    this._root = root;
    this._sha = sha;

    if (this._panel == null) {
      this._panel = window.createWebviewPanel(
        'gitlens-lite.commitDetails',
        '提交详情',
        ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: false,
          localResourceRoots: [getMediaRoot(this._extensionUri)],
        },
      );
      this._panel.iconPath = Uri.joinPath(this._extensionUri, 'media/icon.png');
      this._panel.webview.onDidReceiveMessage(message => void this._onMessage(message as WebviewMessage));
      this._panel.webview.html = getWebviewHtml(this._panel.webview, this._extensionUri);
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

    await this._updateTitle();
    if (this._ready) {
      await this._send();
    }
  }

  private async _updateTitle(): Promise<void> {
    if (this._panel == null) return;
    const repository = this._root != null ? GitService.findRepository(this._root) : undefined;
    const details = repository != null && this._sha != null ? await repository.getCommitDetails(this._sha) : undefined;
    if (details != null) {
      this._details = details;
      this._panel.title = `${details.shortSha} · ${truncateText(details.subject, 56)}`;
    } else if (this._sha != null) {
      this._panel.title = `提交 ${this._sha.slice(0, 7)}`;
    }
  }

  private async _send(): Promise<void> {
    if (this._panel == null || this._root == null || this._sha == null) return;
    const generation = ++this._generation;

    const repository = GitService.findRepository(this._root);
    if (repository == null) {
      this._panel.webview.postMessage({ type: 'error', message: '找不到该提交所属的仓库。' });
      return;
    }

    try {
      const details = await repository.getCommitDetails(this._sha);
      if (generation !== this._generation) return;
      if (details == null) {
        this._panel.webview.postMessage({ type: 'error', message: '无法读取该提交，可能已被垃圾回收或仓库已变化。' });
        return;
      }

      this._details = details;
      if (this._codeReview != null && this._codeReviewSha !== details.sha) {
        this._clearCodeReview();
      }
      const codeReview = this._codeReviewSha === details.sha ? this._codeReview : undefined;
      const payload = await createCommitDetailsPayload(repository, details, Config.getLocale(), codeReview);
      if (generation !== this._generation || this._panel == null) return;
      this._panel.title = `${details.shortSha} · ${truncateText(details.subject, 56)}`;
      this._panel.webview.postMessage({ type: 'render', payload });
    } catch (error) {
      Logger.error('CommitDetailsController.send', error);
      this._panel?.webview.postMessage({ type: 'error', message: '加载提交详情时发生错误，请查看输出日志。' });
    }
  }

  private async _onMessage(message: WebviewMessage): Promise<void> {
    if (message.type === 'ready') {
      // 面板重新显示或 Webview 重载后都会重新握手，必须重新下发状态，避免停留在空白/旧内容。
      this._ready = true;
      await this._send();
      return;
    }

    if (message.type !== 'action' || this._root == null || this._sha == null) return;
    const root = this._root;
    const sha = this._sha;

    switch (message.action) {
      case 'refresh':
        await this._send();
        break;
      case 'reviewCommit':
        await this._startCodeReview();
        break;
      case 'cancelReview':
        this._cancelCodeReview(true);
        break;
      case 'askQuestion':
        await this._askQuestion(message.scope, message.question);
        break;
      case 'cancelQuestion':
        if (message.scope === 'commitReview') {
          this._reviewFollowUp.cancel('commitReview', this._codeReview?.qa, true);
        }
        break;
      case 'openCodeReviewSettings':
        await commands.executeCommand(Commands.openAiCodeReviewSettings);
        break;
      case 'copySha':
        await env.clipboard.writeText(sha);
        window.setStatusBarMessage('已复制提交哈希', 2000);
        break;
      case 'createBranch':
        await commands.executeCommand(Commands.createBranch, { root, sha });
        break;
      case 'copyMessage': {
        const details = this._details ?? (await GitService.findRepository(root)?.getCommitDetails(sha));
        if (details != null) {
          await env.clipboard.writeText(details.message);
          window.setStatusBarMessage('已复制提交信息', 2000);
        }
        break;
      }
      case 'diffPrevious':
        await commands.executeCommand(Commands.diffWithPrevious, { root, sha });
        break;
      case 'openRemote':
        await commands.executeCommand(Commands.openCommitOnRemote, { root, sha });
        break;
      case 'openFile':
        if (message.path) {
          await commands.executeCommand(Commands.openCommitFile, { root, sha, path: message.path });
        }
        break;
      case 'openCommit':
        if (message.sha) {
          await this.show(root, message.sha);
        }
        break;
      default:
        break;
    }
  }

  private async _startCodeReview(): Promise<void> {
    if (this._root == null || this._sha == null) return;
    if (this._codeReview?.status === 'running') return;

    const repository = GitService.findRepository(this._root);
    if (repository == null) return;

    const details = this._details ?? (await repository.getCommitDetails(this._sha));
    if (details == null) {
      void window.showWarningMessage('GitLens Lite: 无法读取该提交，可能已被垃圾回收或仓库已变化。');
      return;
    }
    if (details.files.length === 0) {
      void window.showInformationMessage('GitLens Lite: 该提交没有可评审的代码变更。');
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
    this._codeReviewSha = details.sha;
    this._codeReviewContext = undefined;
    this._codeReview = {
      status: 'running',
      steps: [
        { id: 'collect', label: '读取提交与评审基线', status: 'running' },
        { id: 'files', label: '收集变更文件与差异', status: 'pending' },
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
      const context = await repository.getCommitReviewContext(details.sha);
      if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
      if (context == null) throw new Error('无法收集该提交的评审上下文');
      this._codeReviewContext = context;

      this._codeReview.fileCount = context.files.length;
      const parent = context.parents[0];
      const additions = context.files.reduce((sum, file) => sum + file.additions, 0);
      const deletions = context.files.reduce((sum, file) => sum + file.deletions, 0);
      this._setCodeReviewStep(
        'collect',
        'done',
        parent != null
          ? `相对父提交 ${parent.slice(0, 7)}${context.parents.length > 1 ? '（合并提交，按第一父提交）' : ''}`
          : '根提交（与空树比较）',
      );
      this._setCodeReviewStep('files', 'done', `${context.files.length} 个文件 · +${additions} −${deletions}`);
      this._setCodeReviewStep('model', 'running');
      this._postCodeReview();

      let firstChunk = true;
      const output = await this._aiCodeReview.reviewCommit(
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
            this._panel?.webview.postMessage({ type: 'commitReviewChunk', text });
          },
          onReasoning: text => {
            if (generation !== this._codeReviewGeneration || this._codeReview == null) return;
            this._codeReview.reasoning += text;
            this._panel?.webview.postMessage({ type: 'commitReviewReasoningChunk', text });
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
        Logger.error('CommitDetailsController.reviewCommit', error);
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
    this._reviewFollowUp.cancel('commitReview', this._codeReview?.qa, false);
    this._codeReview = undefined;
    this._codeReviewContext = undefined;
    this._codeReviewSha = undefined;
  }

  private _cancelCodeReview(updateState: boolean): void {
    this._reviewFollowUp.cancel('commitReview', this._codeReview?.qa, false);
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
      void this._panel.webview.postMessage({ type: 'commitReviewState', review: this._codeReview });
    }
  }

  private async _askQuestion(scope: string | undefined, question: string | undefined): Promise<void> {
    if (scope !== 'commitReview' || question == null || question.trim() === '') return;
    const review = this._codeReview;
    if (review == null || review.status !== 'done' || review.output.trim() === '') {
      void window.showWarningMessage('GitLens Lite: 当前评审尚未完成，暂时无法提问。');
      return;
    }
    if (this._reviewFollowUp.running) return;
    const context = this._codeReviewContext;
    if (context == null) {
      void window.showWarningMessage('GitLens Lite: 评审上下文已失效，请重新评审后再提问。');
      return;
    }

    const settings = this._aiSettings.getCodeReviewSettings();
    const config = this._aiSettings.getCodeReviewRuntimeConfig(settings);
    if (config.error) {
      await this._promptSettings('打开评审设置', config.error);
      return;
    }
    const apiKey = await this._aiSettings.getApiKey(settings.provider);
    if (apiKey == null) {
      await this._promptSettings('打开评审设置', `尚未配置 ${config.definition.label} 的 API Key。`);
      return;
    }

    await this._reviewFollowUp.ask({
      scope: 'commitReview',
      qa: review.qa ?? (review.qa = []),
      basePrompt: buildCommitReviewPrompt(settings, settings.reasoningEffort, context),
      settings,
      config,
      apiKey,
      output: review.output,
      question,
    });
  }

  private async _promptSettings(button: string, message: string): Promise<void> {
    const action = await window.showWarningMessage(`GitLens Lite: ${message}`, button);
    if (action === button) await commands.executeCommand(Commands.openAiCodeReviewSettings);
  }

  private _postQaMessage(message: unknown): void {
    if (this._panel != null) {
      void this._panel.webview.postMessage(message);
    }
  }

  dispose(): void {
    this._disposed = true;
    this._cancelCodeReview(false);
    this._reviewFollowUp.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
