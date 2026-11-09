import { window } from 'vscode';
import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { GitService } from '../services/gitService';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItem, messageItem } from './treeItems';

export class FileHistoryViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const editor = window.activeTextEditor;
    if (editor == null || editor.document.uri.scheme !== 'file') return [];

    const repository = await GitService.resolveRepository(editor.document.uri);
    if (repository == null) return [];

    const limit = Config.get(ConfigKeys.viewsFileHistoryLimit, 50);
    const commits = await repository.getFileHistory(editor.document.uri.fsPath, limit);
    if (commits.length === 0) {
      return [messageItem('该文件还没有提交历史', 'history')];
    }
    return commits.map(commit => commitItem(repository, commit));
  }
}
