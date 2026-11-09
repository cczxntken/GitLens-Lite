import { BaseViewProvider, type GitViewNode } from './base';
import { repositoriesOrBuild } from './helpers';
import { messageItem, tagItem } from './treeItems';

export class TagsViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(async repository => {
      const tags = await repository.getTags();
      if (tags.length === 0) return [messageItem('没有标签', 'tag')];
      return tags.map(tag => tagItem(repository, tag));
    });
  }
}
