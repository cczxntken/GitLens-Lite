import * as path from 'node:path';
import {
  Uri,
  ViewColumn,
  commands,
  window,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import { Commands } from '../constants';
import { truncateText } from '../git/formats';
import { Logger } from '../log';
import { GitService } from '../services/gitService';
import { createMergeConflictPayload } from './data';
import { getMediaRoot, getMergeConflictsWebviewHtml } from './html';

interface WebviewMessage {
  type: 'ready' | 'action';
  action?: string;
  path?: string;
}

const MergeEditorCommand = 'git.openMergeEditor';

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class MergeConflictsController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _root: string | undefined;
  private _generation = 0;
  private _busy = false;
  private _disposed = false;
  private readonly _changeListener: Disposable;

  constructor(private readonly _extensionUri: Uri) {
    this._changeListener = GitService.onDidChange(() => {
      if (this._panel?.visible && this._ready) {
        void this._send();
      }
    });
  }

  async show(root: string): Promise<void> {
    if (this._disposed) return;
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
        this._panel.title = '合并冲突';
        this._panel.webview.postMessage({ type: 'empty' });
        return;
      }

      const payload = createMergeConflictPayload(repository, state);
      this._panel.title = `合并冲突 · ${state.targetBranch ?? 'HEAD'}${state.source ? ` ← ${state.source}` : ''}`;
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

    if (this._busy) {
      window.setStatusBarMessage('正在处理上一个冲突操作…', 1500);
      return;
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
        }
        await this._send();
        break;
      }
      case 'commitMerge': {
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
        const confirmed = await window.showWarningMessage(
          `完成合并并提交？\n\n${truncateText(state.proposedMessage, 500)}`,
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

  private _disposeAfterMerge(message: string): void {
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
    this._changeListener.dispose();
    this._panel?.dispose();
    this._panel = undefined;
  }
}
