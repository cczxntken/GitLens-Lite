import type { GitBranch } from '../git/models';
import { GitService, type GitRepository } from '../services/gitService';
import { branchItem, folderItem, repositoryItem } from './treeItems';
import type { GitViewNode } from './base';

export async function repositoriesOrBuild(
  build: (repository: GitRepository) => Promise<GitViewNode[]>,
): Promise<GitViewNode[]> {
  const repositories = [...GitService.repositories];
  if (repositories.length === 0) return [];
  if (repositories.length === 1) return build(repositories[0]!);

  const nodes: GitViewNode[] = [];
  for (const repository of repositories) {
    const currentBranch = await repository.getCurrentBranch();
    nodes.push(repositoryItem(repository, currentBranch, () => build(repository)));
  }
  return nodes;
}

export async function buildBranchTree(
  repository: GitRepository,
  branches: GitBranch[],
  idPrefix: string,
  depth = 0,
): Promise<GitViewNode[]> {
  const sorted = [...branches].sort((a, b) => {
    if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  const leaves = sorted.filter(branch => branch.name.split('/').length === depth + 1);
  const groups = new Map<string, GitBranch[]>();

  for (const branch of sorted) {
    const segments = branch.name.split('/');
    if (segments.length <= depth + 1) continue;
    const segment = segments[depth]!;
    const list = groups.get(segment) ?? [];
    list.push(branch);
    groups.set(segment, list);
  }

  const nodes: GitViewNode[] = [];
  for (const [segment, group] of [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    nodes.push(folderItem(segment, () => buildBranchTree(repository, group, `${idPrefix}/${segment}`, depth + 1), `${idPrefix}/${segment}`));
  }

  for (const branch of leaves) {
    nodes.push(branchItem(repository, branch));
  }

  return nodes;
}
