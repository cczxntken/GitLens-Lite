import {
  Uri,
  ViewColumn,
  commands,
  env,
  window,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import { Config } from '../config';
import { Commands } from '../constants';
import { truncateText } from '../git/formats';
import type { GitCommitDetails } from '../git/models';
import { Logger } from '../log';
import { GitService } from '../services/gitService';
import { createCommitDetailsPayload } from './data';
import { getMediaRoot, getWebviewHtml } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  path?: string;
  sha?: string;
}

export class CommitDetailsController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _root: string | undefined;
  private _sha: string | undefined;
  private _details: GitCommitDetails | undefined;
  private _generation = 0;
  private _disposed = false;

  constructor(private readonly _extensionUri: Uri) {}

  async show(root: string, sha: string): Promise<void> {
    if (this._disposed) return;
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
      const payload = await createCommitDetailsPayload(repository, details, Config.getLocale());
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

  dispose(): void {
    this._disposed = true;
    this._panel?.dispose();
    this._panel = undefined;
  }
}
