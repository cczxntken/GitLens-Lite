import { Uri, ViewColumn, window, type Disposable, type WebviewPanel } from 'vscode';
import { GitService } from '../services/gitService';
import { getMediaRoot, getWebviewHtml } from './html';
import { GraphHost } from './graphHost';

export class GraphPanel implements Disposable {
  private static _current: GraphPanel | undefined;

  static show(
    extensionUri: Uri,
    root: string | undefined,
    openCommit: (root: string, sha: string) => void,
  ): void {
    if (GraphPanel._current != null) {
      GraphPanel._current._panel.reveal(undefined, false);
      GraphPanel._current._host.setRoot(root);
      return;
    }
    GraphPanel._current = new GraphPanel(extensionUri, root, openCommit);
  }

  static refreshCurrent(): void {
    void GraphPanel._current?._host.refresh();
  }

  private readonly _panel: WebviewPanel;
  private readonly _host: GraphHost;

  private constructor(
    extensionUri: Uri,
    root: string | undefined,
    openCommit: (root: string, sha: string) => void,
  ) {
    const repository = root != null ? GitService.findRepository(root) : undefined;
    this._panel = window.createWebviewPanel(
      'gitlens-lite.graph',
      repository != null ? `提交图 · ${repository.name}` : '提交图',
      ViewColumn.Active,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [getMediaRoot(extensionUri)],
      },
    );
    this._panel.iconPath = Uri.joinPath(extensionUri, 'media/icon.png');
    this._panel.webview.html = getWebviewHtml(this._panel.webview, extensionUri, 'graph');

    this._host = new GraphHost(this._panel.webview, 'panel', { openCommit }, root);

    this._panel.onDidDispose(() => {
      this._host.dispose();
      GraphPanel._current = undefined;
    });
  }

  dispose(): void {
    this._host.dispose();
    this._panel.dispose();
    if (GraphPanel._current === this) {
      GraphPanel._current = undefined;
    }
  }
}
