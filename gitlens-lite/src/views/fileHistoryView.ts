import { Uri } from 'vscode';
import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { GitService } from '../services/gitService';
import { HistoryTarget } from './historyTarget';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItems, messageItem } from './treeItems';

export class FileHistoryViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const fsPath = HistoryTarget.fsPath;
    if (fsPath == null) return [];

    const repository = await GitService.resolveRepository(Uri.file(fsPath));
    if (repository == null) return [];

    const limit = Config.get(ConfigKeys.viewsFileHistoryLimit, 50);
    const commits = await repository.getFileHistory(fsPath, limit);
    if (commits.length === 0) {
      return [messageItem('该文件还没有提交历史', 'history')];
    }
    return commitItems(repository, commits);
  }
}
