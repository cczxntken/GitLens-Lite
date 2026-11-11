import { Uri } from 'vscode';
import { Commands, HistoryPageSize } from '../constants';
import { GitService } from '../services/gitService';
import { HistoryTarget } from './historyTarget';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItems, loadMoreItem, messageItem } from './treeItems';

export class FileHistoryViewProvider extends BaseViewProvider {
  private _target: string | undefined;
  private _limit = HistoryPageSize;

  loadMore(): void {
    this._limit += HistoryPageSize;
    this.refresh();
  }

  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const fsPath = HistoryTarget.fsPath;
    if (fsPath == null) {
      this._target = undefined;
      return [];
    }
    if (fsPath !== this._target) {
      this._target = fsPath;
      this._limit = HistoryPageSize;
    }

    const repository = await GitService.resolveRepository(Uri.file(fsPath));
    if (repository == null) return [];

    const commits = await repository.getFileHistory(fsPath, this._limit + 1);
    if (commits.length === 0) {
      return [messageItem('该文件还没有提交历史', 'history')];
    }

    const targetPath = repository.relativePath(fsPath);
    const items = await commitItems(
      repository,
      commits.slice(0, this._limit),
      targetPath ? { highlightPath: targetPath } : undefined,
    );
    if (commits.length > this._limit) {
      items.push(loadMoreItem(Commands.loadMoreFileHistory));
    }
    return items;
  }
}
