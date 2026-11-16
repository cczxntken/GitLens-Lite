export const ExtensionId = 'gitlens-lite';
export const ExtensionName = 'GitLens Lite';

export const Commands = {
  toggleLineBlame: 'gitlens-lite.toggleLineBlame',
  toggleFileBlame: 'gitlens-lite.toggleFileBlame',
  toggleFileHeatmap: 'gitlens-lite.toggleFileHeatmap',
  toggleFileChanges: 'gitlens-lite.toggleFileChanges',
  clearAnnotations: 'gitlens-lite.clearAnnotations',
  showCommitDetails: 'gitlens-lite.showCommitDetails',
  showBranchDetails: 'gitlens-lite.showBranchDetails',
  showMergeConflicts: 'gitlens-lite.showMergeConflicts',
  showQuickCommit: 'gitlens-lite.showQuickCommit',
  showFileHistory: 'gitlens-lite.showFileHistory',
  showLineHistory: 'gitlens-lite.showLineHistory',
  refresh: 'gitlens-lite.refresh',
  copySha: 'gitlens-lite.copySha',
  copyMessage: 'gitlens-lite.copyMessage',
  copyRemoteCommitUrl: 'gitlens-lite.copyRemoteCommitUrl',
  openCommitOnRemote: 'gitlens-lite.openCommitOnRemote',
  openFileOnRemote: 'gitlens-lite.openFileOnRemote',
  openBranchOnRemote: 'gitlens-lite.openBranchOnRemote',
  diffWithPrevious: 'gitlens-lite.diffWithPrevious',
  diffWithWorking: 'gitlens-lite.diffWithWorking',
  openCommitFile: 'gitlens-lite.openCommitFile',
  checkoutBranch: 'gitlens-lite.checkoutBranch',
  createBranch: 'gitlens-lite.createBranch',
  copyBranchName: 'gitlens-lite.copyBranchName',
  pullBranch: 'gitlens-lite.pullBranch',
  pushBranch: 'gitlens-lite.pushBranch',
  mergeBranch: 'gitlens-lite.mergeBranch',
  aiMergeBranch: 'gitlens-lite.aiMergeBranch',
  rebaseBranch: 'gitlens-lite.rebaseBranch',
  resetBranch: 'gitlens-lite.resetBranch',
  renameBranch: 'gitlens-lite.renameBranch',
  deleteBranch: 'gitlens-lite.deleteBranch',
  fetch: 'gitlens-lite.fetch',
  generateCommitMessage: 'gitlens-lite.generateCommitMessage',
  cancelGenerateCommitMessage: 'gitlens-lite.cancelGenerateCommitMessage',
  openAiSettings: 'gitlens-lite.openAiSettings',
  openAiReviewSettings: 'gitlens-lite.openAiReviewSettings',
  openAiCodeReviewSettings: 'gitlens-lite.openAiCodeReviewSettings',
  gitCommandPalette: 'gitlens-lite.gitCommandPalette',
  openSettings: 'gitlens-lite.openSettings',
  loadMoreFileHistory: 'gitlens-lite.loadMoreFileHistory',
  loadMoreLineHistory: 'gitlens-lite.loadMoreLineHistory',
} as const;

export type CommandId = (typeof Commands)[keyof typeof Commands];

export const Views = {
  fileHistory: 'gitlens-lite.views.scm.fileHistory',
  lineHistory: 'gitlens-lite.views.scm.lineHistory',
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
  generatingCommitMessage: 'gitlens-lite:generatingCommitMessage',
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
  viewsShowRemoteBranches: 'views.showRemoteBranches',
  viewsIncludeWorkingTree: 'views.includeWorkingTree',
  viewsBranchesTree: 'views.branchesTree',
} as const;

export const ConfigSection = 'gitlens-lite';
export const HistoryPageSize = 10;

export const GitScheme = 'gitlens-lite';

export const ViewItemContext = {
  commit: 'gitlens-lite.commit',
  commitFile: 'gitlens-lite.commitFile',
  branch: 'gitlens-lite.branch',
  currentBranch: 'gitlens-lite.currentBranch',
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
  more: 'gitlens-lite.more',
} as const;
