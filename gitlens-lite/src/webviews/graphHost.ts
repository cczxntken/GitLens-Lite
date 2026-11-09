import { env, window, type Disposable, type Webview } from 'vscode';
import { Config } from '../config';
import { GitService, type GitRepository } from '../services/gitService';
import { Logger } from '../log';
import { createGraphPayload } from './data';

export interface GraphHostCallbacks {
  openCommit: (root: string, sha: string) => void;
  openInEditor?: (root: string) => void;
}

interface GraphMessage {
  type: 'ready' | 'refresh' | 'selectRepo' | 'openCommit' | 'openInEditor' | 'copySha';
  root?: string;
  sha?: string;
}

export class GraphHost implements Disposable {
  private readonly _disposables: Disposable[] = [];
  private _ready = false;
  private _root: string | undefined;
  private _currentRoot: string | undefined;
  private _generation = 0;
  private _disposed = false;

  constructor(
    private readonly _webview: Webview,
    private readonly _placement: 'view' | 'panel',
    private readonly _callbacks: GraphHostCallbacks,
    root?: string,
  ) {
    this._root = root;
    this._disposables.push(this._webview.onDidReceiveMessage(message => void this._onMessage(message as GraphMessage)));
  }

  setRoot(root: string | undefined): void {
    this._root = root;
    if (this._ready) {
      void this.refresh();
    }
  }

  async refresh(): Promise<void> {
    if (this._disposed || !this._ready) return;
    const generation = ++this._generation;

    try {
      let repository: GitRepository | undefined;
      if (this._root != null) {
        repository = GitService.findRepository(this._root);
        if (repository == null) {
          this._webview.postMessage({ type: 'error', message: '找不到该仓库，可能已被移除。' });
          return;
        }
      } else {
        repository = await GitService.getActiveRepository();
      }

      if (repository == null) {
        this._webview.postMessage({
          type: 'error',
          message: '未检测到 Git 仓库。请打开一个包含 Git 仓库的文件夹后刷新。',
        });
        return;
      }

      const payload = await createGraphPayload(repository, this._placement, Config.getLocale());
      if (generation !== this._generation || this._disposed) return;

      this._currentRoot = repository.root;
      this._webview.postMessage({ type: 'render', payload });
    } catch (error) {
      Logger.error('GraphHost.refresh', error);
      this._webview.postMessage({ type: 'error', message: '加载提交图时发生错误，请查看输出日志。' });
    }
  }

  private async _onMessage(message: GraphMessage): Promise<void> {
    switch (message.type) {
      case 'ready':
        this._ready = true;
        await this.refresh();
        break;
      case 'refresh': {
        const repository = this._currentRoot != null ? GitService.findRepository(this._currentRoot) : undefined;
        repository?.invalidate();
        await this.refresh();
        break;
      }
      case 'selectRepo':
        if (message.root) {
          this._root = message.root;
          await this.refresh();
        }
        break;
      case 'openCommit':
        if (message.sha) {
          this._callbacks.openCommit(this._currentRoot ?? this._root ?? '', message.sha);
        }
        break;
      case 'openInEditor':
        if (this._callbacks.openInEditor != null) {
          const root = this._currentRoot ?? this._root;
          if (root != null) this._callbacks.openInEditor(root);
        }
        break;
      case 'copySha':
        if (message.sha) {
          await env.clipboard.writeText(message.sha);
          window.setStatusBarMessage('已复制提交哈希', 2000);
        }
        break;
      default:
        break;
    }
  }

  dispose(): void {
    this._disposed = true;
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
  }
}
