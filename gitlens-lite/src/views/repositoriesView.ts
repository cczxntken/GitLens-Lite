import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { GitService, type GitRepository } from '../services/gitService';
import { BaseViewProvider, type GitViewNode } from './base';
import { commitItem, groupItem, messageItem, repositoryItem, statusFileItem } from './treeItems';

export class RepositoriesViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();

    const nodes: GitViewNode[] = [];
    for (const repository of GitService.repositories) {
      const currentBranch = await repository.getCurrentBranch();
      nodes.push(
        repositoryItem(repository, currentBranch, async () => this._buildRepository(repository)),
      );
    }
    return nodes;
  }

  private async _buildRepository(repository: GitRepository): Promise<GitViewNode[]> {
    const nodes: GitViewNode[] = [];

    if (Config.get(ConfigKeys.viewsIncludeWorkingTree, true)) {
      const status = await repository.getStatus();
      if (status.length === 0) {
        nodes.push(messageItem('工作区干净', 'check'));
      } else {
        nodes.push(
          groupItem(
            `工作区更改 (${status.length})`,
            async () => status.map(file => statusFileItem(repository, file)),
            { icon: 'edit', id: `${repository.root}:status` },
          ),
        );
      }
    }

    const commits = await repository.getCommits(undefined, 10);
    if (commits.length > 0) {
      nodes.push(
        groupItem(
          '最近提交',
          async () => commits.map(commit => commitItem(repository, commit)),
          { description: `${commits.length} 个`, icon: 'history', id: `${repository.root}:recent-commits` },
        ),
      );
    }

    return nodes;
  }
}
