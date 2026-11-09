import { EventEmitter, type Disposable, type TreeDataProvider, type TreeItem } from 'vscode';

export type NodeKind =
  | 'repository'
  | 'group'
  | 'folder'
  | 'commit'
  | 'commitFile'
  | 'branch'
  | 'remoteBranch'
  | 'remote'
  | 'tag'
  | 'stash'
  | 'stashFile'
  | 'contributor'
  | 'statusFile'
  | 'message'
  | 'more';

export type GitViewNode = TreeItem & {
  kind: NodeKind;
  children?: () => Promise<GitViewNode[]>;
  data?: Record<string, unknown>;
};

export function createNode(
  item: TreeItem,
  kind: NodeKind,
  children?: () => Promise<GitViewNode[]>,
  data?: Record<string, unknown>,
): GitViewNode {
  return Object.assign(item, { kind, children, data });
}

export abstract class BaseViewProvider implements TreeDataProvider<GitViewNode>, Disposable {
  protected readonly _onDidChangeTreeData = new EventEmitter<GitViewNode | undefined | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  getTreeItem(element: GitViewNode): TreeItem {
    return element;
  }

  abstract getChildren(element?: GitViewNode): Promise<GitViewNode[]>;

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  dispose(): void {
    this._onDidChangeTreeData.dispose();
  }
}
