import { BaseViewProvider, type GitViewNode } from './base';
import { repositoriesOrBuild } from './helpers';
import { messageItem, remoteItem } from './treeItems';

export class RemotesViewProvider extends BaseViewProvider {
  async getChildren(element?: GitViewNode): Promise<GitViewNode[]> {
    if (element?.children != null) return element.children();
    return repositoriesOrBuild(async repository => {
      const remotes = await repository.getRemotes();
      if (remotes.length === 0) return [messageItem('没有配置远程仓库', 'cloud')];
      return remotes.map(remote => remoteItem(repository, remote));
    });
  }
}
