import { BaseViewProvider, type GitViewNode } from './base';
import { repositoriesOrBuild } from './helpers';
import { messageItem, stashItem } from './treeItems';

export class StashesViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(async repository => {
      const stashes = await repository.getStashes();
      if (stashes.length === 0) return [messageItem('没有贮藏', 'archive')];
      return stashes.map(stash => stashItem(repository, stash));
    });
  }
}
