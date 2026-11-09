export const ExtensionId = 'gitlens-lite';
export const ExtensionName = 'GitLens Lite';

export const Commands = {
  toggleLineBlame: 'gitlens-lite.toggleLineBlame',
  toggleFileBlame: 'gitlens-lite.toggleFileBlame',
  toggleFileHeatmap: 'gitlens-lite.toggleFileHeatmap',
  toggleFileChanges: 'gitlens-lite.toggleFileChanges',
  clearAnnotations: 'gitlens-lite.clearAnnotations',
  showCommitDetails: 'gitlens-lite.showCommitDetails',
  showQuickCommit: 'gitlens-lite.showQuickCommit',
  showFileHistory: 'gitlens-lite.showFileHistory',
  showLineHistory: 'gitlens-lite.showLineHistory',
  showGraph: 'gitlens-lite.showGraph',
  refresh: 'gitlens-lite.refresh',
  copySha: 'gitlens-lite.copySha',
  copyMessage: 'gitlens-lite.copyMessage',
  copyRemoteCommitUrl: 'gitlens-lite.copyRemoteCommitUrl',
  openCommitOnRemote: 'gitlens-lite.openCommitOnRemote',
  openFileOnRemote: 'gitlens-lite.openFileOnRemote',
  diffWithPrevious: 'gitlens-lite.diffWithPrevious',
  diffWithWorking: 'gitlens-lite.diffWithWorking',
  openCommitFile: 'gitlens-lite.openCommitFile',
  checkoutBranch: 'gitlens-lite.checkoutBranch',
  copyBranchName: 'gitlens-lite.copyBranchName',
  fetch: 'gitlens-lite.fetch',
  gitCommandPalette: 'gitlens-lite.gitCommandPalette',
  selectRepository: 'gitlens-lite.selectRepository',
  openSettings: 'gitlens-lite.openSettings',
} as const;

export type CommandId = (typeof Commands)[keyof typeof Commands];

export const Views = {
  graph: 'gitlens-lite.views.graph',
  fileHistory: 'gitlens-lite.views.fileHistory',
  lineHistory: 'gitlens-lite.views.lineHistory',
  repositories: 'gitlens-lite.views.repositories',
  commits: 'gitlens-lite.views.commits',
  branches: 'gitlens-lite.views.branches',
  remotes: 'gitlens-lite.views.remotes',
  stashes: 'gitlens-lite.views.stashes',
  tags: 'gitlens-lite.views.tags',
  contributors: 'gitlens-lite.views.contributors',
} as const;

export const ViewIds = Object.values(Views);

export const ContextKeys = {
  enabled: 'gitlens-lite:enabled',
  hasRepository: 'gitlens-lite:hasRepository',
  activeGitFile: 'gitlens-lite:activeGitFile',
  fileBlame: 'gitlens-lite:fileBlame',
  heatmap: 'gitlens-lite:heatmap',
  changes: 'gitlens-lite:changes',
  lineBlame: 'gitlens-lite:lineBlame',
} as const;

export const ConfigKeys = {
  enabled: 'enabled',
  debug: 'debug',
  avatarsEnabled: 'avatars.enabled',
  currentLineEnabled: 'currentLine.enabled',
  currentLineFormat: 'currentLine.format',
  currentLineUncommittedFormat: 'currentLine.uncommittedChangesFormat',
  currentLineFontSize: 'currentLine.fontSize',
  currentLineFontStyle: 'currentLine.fontStyle',
  statusBarEnabled: 'statusBar.enabled',
  statusBarFormat: 'statusBar.format',
  statusBarAlignment: 'statusBar.alignment',
  hoversEnabled: 'hovers.enabled',
  codeLensEnabled: 'codeLens.enabled',
  codeLensRecentChangeEnabled: 'codeLens.recentChange.enabled',
  codeLensAuthorsEnabled: 'codeLens.authors.enabled',
  fileBlameFormat: 'fileBlame.format',
  fileBlameCompact: 'fileBlame.compact',
  fileBlameWidth: 'fileBlame.width',
  heatmapAgeThreshold: 'heatmap.ageThreshold',
  heatmapHotColor: 'heatmap.hotColor',
  heatmapColdColor: 'heatmap.coldColor',
  heatmapFadeLines: 'heatmap.fadeLines',
  viewsCommitsLimit: 'views.commitsLimit',
  viewsFileHistoryLimit: 'views.fileHistoryLimit',
  viewsShowRemoteBranches: 'views.showRemoteBranches',
  viewsIncludeWorkingTree: 'views.includeWorkingTree',
  viewsBranchesTree: 'views.branchesTree',
  graphLimit: 'graph.limit',
  graphShowAllBranches: 'graph.showAllBranches',
} as const;

export const ConfigSection = 'gitlens-lite';

export const GitScheme = 'gitlens-lite';

export const ViewItemContext = {
  commit: 'gitlens-lite.commit',
  commitFile: 'gitlens-lite.commitFile',
  branch: 'gitlens-lite.branch',
  remoteBranch: 'gitlens-lite.remoteBranch',
  remote: 'gitlens-lite.remote',
  tag: 'gitlens-lite.tag',
  stash: 'gitlens-lite.stash',
  stashFile: 'gitlens-lite.stashFile',
  contributor: 'gitlens-lite.contributor',
  repository: 'gitlens-lite.repository',
  folder: 'gitlens-lite.folder',
  statusFile: 'gitlens-lite.statusFile',
  message: 'gitlens-lite.message',
} as const;
