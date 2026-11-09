import { window } from 'vscode';
import { GitService } from '../services/gitService';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItem, messageItem } from './treeItems';

export class LineHistoryViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const editor = window.activeTextEditor;
    if (editor == null || editor.document.uri.scheme !== 'file') return [];

    const repository = await GitService.resolveRepository(editor.document.uri);
    if (repository == null) return [];

    const line = editor.selection.active.line + 1;
    const commits = await repository.getLineHistory(editor.document.uri.fsPath, line, 20);
    if (commits.length === 0) {
      return [messageItem('该行还没有提交历史', 'git-commit')];
    }
    return commits.map(commit => commitItem(repository, commit));
  }
}
