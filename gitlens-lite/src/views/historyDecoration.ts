import {
  ThemeColor,
  Uri,
  window,
  type Disposable,
  type FileDecoration,
  type FileDecorationProvider,
} from 'vscode';

/**
 * 仅通过带标记 query 的 resourceUri 装饰文件/行历史中的当前文件，
 * 避免同一文件在资源管理器等其他视图里也被染色。
 */
export const HistoryTargetQuery = 'gitlens-lite-history-target';

export class HistoryTargetDecorationProvider implements FileDecorationProvider, Disposable {
  private readonly _registration: Disposable;

  constructor() {
    this._registration = window.registerFileDecorationProvider(this);
  }

  provideFileDecoration(uri: Uri): FileDecoration | undefined {
    if (uri.query !== HistoryTargetQuery) return undefined;
    return {
      color: new ThemeColor('gitlensLite.historyTargetForeground'),
      badge: '●',
      tooltip: '当前文件',
    };
  }

  dispose(): void {
    this._registration.dispose();
  }
}
