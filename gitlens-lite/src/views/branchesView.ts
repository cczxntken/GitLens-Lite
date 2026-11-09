import { Config } from '../config';
import { ConfigKeys } from '../constants';
import type { GitRepository } from '../services/gitService';
import { BaseViewProvider, type GitViewNode } from './base';
import { buildBranchTree, repositoriesOrBuild } from './helpers';
import { branchItem, groupItem, messageItem } from './treeItems';

export class BranchesViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(repository => this._build(repository));
  }

  private async _build(repository: GitRepository): Promise<GitViewNode[]> {
    const branches = await repository.getBranches();
    const local = branches.filter(branch => !branch.isRemote);
    const remote = branches.filter(branch => branch.isRemote);
    const tree = Config.get(ConfigKeys.viewsBranchesTree, true);
    const showRemote = Config.get(ConfigKeys.viewsShowRemoteBranches, false);

    const nodes: GitViewNode[] = [];
    if (tree) {
      nodes.push(...(await buildBranchTree(repository, local, `${repository.root}:local`)));
    } else {
      nodes.push(...local.map(branch => branchItem(repository, branch)));
    }

    if (showRemote && remote.length > 0) {
      nodes.push(
        groupItem(
          '远程分支',
          async () => {
            if (!tree) return remote.map(branch => branchItem(repository, branch));
            return buildBranchTree(repository, remote, `${repository.root}:remote`);
          },
          { description: `${remote.length} 个`, icon: 'cloud', id: `${repository.root}:remote-branches` },
        ),
      );
    }

    if (nodes.length === 0) {
      return [messageItem('没有分支', 'git-branch')];
    }
    return nodes;
  }
}
