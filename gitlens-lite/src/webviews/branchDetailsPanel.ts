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
import { Logger } from '../log';
import { GitService } from '../services/gitService';
import { createBranchDetailsPayload } from './data';
import { getBranchWebviewHtml, getMediaRoot } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  sha?: string;
  url?: string;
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
  private readonly _changeListener: Disposable;

  constructor(private readonly _extensionUri: Uri) {
    this._changeListener = GitService.onDidChange(() => {
      if (this._panel?.visible && this._ready) {
        void this._send();
      }
    });
  }

  async show(root: string, fullName: string): Promise<void> {
    if (this._disposed) return;
    this._generation += 1;

    if (this._root !== root || this._fullName !== fullName) {
      this._name = undefined;
      this._sha = undefined;
      this._commitLimit = InitialCommitLimit;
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
      const [commits, metrics] = await Promise.all([
        repository.getCommits(branch.name, this._commitLimit),
        repository.getBranchMetrics(branch.name, currentBranch),
      ]);
      if (generation !== this._generation || this._panel == null) return;

      const payload = await createBranchDetailsPayload(
        repository,
        branch,
        currentBranch,
        commits,
        metrics,
        Config.getLocale(),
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
      case 'aiMerge': {
        await commands.executeCommand<boolean>(Commands.aiMergeBranch, args);
        await this._send();
        break;
      }
      case 'loadMore':
        this._commitLimit += CommitPageSize;
        await this._send();
        break;
      case 'checkout': {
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
            this._fullName = `refs/heads/${created}`;
            this._name = created;
            this._commitLimit = InitialCommitLimit;
          }
        }
        await this._send();
        break;
      }
      case 'pull':
        await commands.executeCommand(Commands.pullBranch, args);
        await this._send();
        break;
      case 'push':
        await commands.executeCommand(Commands.pushBranch, args);
        await this._send();
        break;
      case 'merge':
        await commands.executeCommand(Commands.mergeBranch, args);
        await this._send();
        break;
      case 'rebase':
        await commands.executeCommand(Commands.rebaseBranch, args);
        await this._send();
        break;
      case 'reset':
        await commands.executeCommand(Commands.resetBranch, args);
        await this._send();
        break;
      case 'rename': {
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

  dispose(): void {
    this._disposed = true;
    this._changeListener.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
