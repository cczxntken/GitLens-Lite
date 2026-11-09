import {
  Uri,
  type Disposable,
  type WebviewView,
  type WebviewViewProvider,
} from 'vscode';
import { getMediaRoot, getWebviewHtml } from './html';
import { GraphHost } from './graphHost';
import { GraphPanel } from './graphPanel';

export class GraphViewProvider implements WebviewViewProvider, Disposable {
  private _host: GraphHost | undefined;
  private _root: string | undefined;
  private _disposed = false;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _openCommit: (root: string, sha: string) => void,
  ) {}

  resolveWebviewView(view: WebviewView): void {
    if (this._disposed) return;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [getMediaRoot(this._extensionUri)],
    };
    view.webview.html = getWebviewHtml(view.webview, this._extensionUri, 'graph');

    this._host?.dispose();
    this._host = new GraphHost(
      view.webview,
      'view',
      {
        openCommit: this._openCommit,
        openInEditor: root => GraphPanel.show(this._extensionUri, root, this._openCommit),
      },
      this._root,
    );

    view.onDidChangeVisibility(() => {
      if (view.visible) {
        void this._host?.refresh();
      }
    });
    view.onDidDispose(() => {
      this._host?.dispose();
      this._host = undefined;
    });
  }

  setRoot(root: string | undefined): void {
    this._root = root;
    this._host?.setRoot(root);
  }

  refresh(): void {
    void this._host?.refresh();
  }

  dispose(): void {
    this._disposed = true;
    this._host?.dispose();
    this._host = undefined;
  }
}
