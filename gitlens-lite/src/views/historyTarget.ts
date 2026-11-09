import { window, type TextEditor } from 'vscode';

class HistoryTargetImpl {
  private _fsPath: string | undefined;
  private _line = 1;
  private _lineCount = 1;

  /**
   * 记录真实文件编辑器。diff、Webview、设置页等虚拟编辑器不改变历史目标，
   * 否则打开提交中的文件后，文件/行历史会被切换成临时文档并变为空。
   */
  update(editor: TextEditor | undefined = window.activeTextEditor): boolean {
    if (editor == null || editor.document.uri.scheme !== 'file') return false;

    const fsPath = editor.document.uri.fsPath;
    const lineCount = Math.max(1, editor.document.lineCount);
    const line = Math.min(Math.max(1, editor.selection.active.line + 1), lineCount);
    const changed = fsPath !== this._fsPath || line !== this._line || lineCount !== this._lineCount;

    this._fsPath = fsPath;
    this._line = line;
    this._lineCount = lineCount;
    return changed;
  }

  get fsPath(): string | undefined {
    if (this._fsPath == null) {
      this.update(window.activeTextEditor);
    }
    return this._fsPath;
  }

  get line(): number {
    return this._line;
  }

  clear(): void {
    this._fsPath = undefined;
    this._line = 1;
    this._lineCount = 1;
  }
}

export const HistoryTarget = new HistoryTargetImpl();
