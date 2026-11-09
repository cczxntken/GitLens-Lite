import { Config } from '../config';
import { ConfigKeys } from '../constants';
import type { GitRepository } from '../services/gitService';
import { BaseViewProvider, type GitViewNode } from './base';
import { repositoriesOrBuild } from './helpers';
import { commitItem, groupItem, messageItem } from './treeItems';

export class CommitsViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(repository => this._build(repository));
  }

  private async _build(repository: GitRepository): Promise<GitViewNode[]> {
    const limit = Config.get(ConfigKeys.viewsCommitsLimit, 100);
    const [currentBranch, commits] = await Promise.all([
      repository.getCurrentBranch(),
      repository.getCommits(undefined, limit),
    ]);

    if (commits.length === 0) {
      return [messageItem('当前分支还没有提交', 'git-commit')];
    }

    return [
      groupItem(currentBranch ? `当前分支：${currentBranch}` : 'HEAD（分离）', async () => commits.map(commit => commitItem(repository, commit)), {
        description: `${commits.length} 个提交`,
        icon: 'git-branch',
        id: `${repository.root}:commits`,
      }),
    ];
  }
}
