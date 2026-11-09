import { Uri } from 'vscode';
import { GitService } from '../services/gitService';
import { HistoryTarget } from './historyTarget';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItems, messageItem } from './treeItems';

export class LineHistoryViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const fsPath = HistoryTarget.fsPath;
    if (fsPath == null) return [];

    const repository = await GitService.resolveRepository(Uri.file(fsPath));
    if (repository == null) return [];

    const line = HistoryTarget.line;
    const commits = await repository.getLineHistory(fsPath, line, 20);
    if (commits.length === 0) {
      return [messageItem('该行还没有提交历史', 'git-commit')];
    }
    return commitItems(repository, commits);
  }
}
