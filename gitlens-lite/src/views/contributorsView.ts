import { BaseViewProvider, type GitViewNode } from './base';
import { repositoriesOrBuild } from './helpers';
import { contributorItem, messageItem } from './treeItems';

export class ContributorsViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(async repository => {
      const contributors = await repository.getContributors();
      if (contributors.length === 0) return [messageItem('没有贡献者', 'person')];
      return contributors.map(contributor => contributorItem(repository, contributor));
    });
  }
}
