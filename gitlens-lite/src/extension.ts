import {
  Uri,
  commands,
  languages,
  window,
  workspace,
  type Disposable,
  type ExtensionContext,
} from 'vscode';
import { AnnotationsController } from './annotations/annotationsController';
import { registerCommands } from './commands';
import { Config } from './config';
import { ConfigKeys, ContextKeys, ExtensionName } from './constants';
import { GitCodeLensProvider } from './features/codeLens';
import { BlameHoverProvider } from './features/hover';
import { Logger } from './log';
import { GitContentProvider } from './services/gitContentProvider';
import { GitService } from './services/gitService';
import { AvatarService } from './services/avatarService';
import { AiSettingsService } from './services/aiSettings';
import { AiCommitMessageService } from './services/aiCommitMessage';
import { AiMergeAnalysisService } from './services/aiMergeAnalysis';
import { AiCodeReviewService } from './services/aiCodeReview';
import { AiFollowUpService } from './services/aiFollowUp';
import { AiMergeService } from './services/aiMerge';
import { ViewsController } from './views';
import { HistoryTarget } from './views/historyTarget';
import { HistoryTargetDecorationProvider } from './views/historyDecoration';
import { CommitDetailsController } from './webviews/commitDetailsPanel';
import { BranchDetailsController } from './webviews/branchDetailsPanel';
import { MergeConflictsController } from './webviews/mergeConflictsPanel';
import { AiSettingsPanelController } from './webviews/aiSettingsPanel';

export interface GitLensLiteRepositoryInfo {
  root: string;
  name: string;
  gitDir: string;
  displayPath: string;
  currentBranch?: string;
}

export interface GitLensLiteBlameLine {
  line: number;
  sha: string;
  author: string;
  authorEmail: string;
  authorDate: string;
  summary: string;
  isUncommitted: boolean;
}

export interface GitLensLiteApi {
  version: string;
  getRepositories(): Promise<GitLensLiteRepositoryInfo[]>;
  getBlame(fsPath: string): Promise<{ lines: GitLensLiteBlameLine[]; hunkCount: number } | undefined>;
  getCommitDetails(root: string, sha: string): Promise<{
    sha: string;
    subject: string;
    author: string;
    files: Array<{ path: string; status: string; additions: number; deletions: number }>;
  } | undefined>;
  getStatus(root: string): Promise<Array<{ path: string; status: string }>>;
  refresh(): Promise<void>;
}

let disposables: Disposable[] = [];

export async function activate(context: ExtensionContext): Promise<GitLensLiteApi> {
  Logger.setDebugEnabled(Config.get(ConfigKeys.debug, false));
  Logger.info(ExtensionName, '正在激活');

  AvatarService.initialize(context);
  await GitService.initialize();

  const views = new ViewsController();
  const historyDecoration = new HistoryTargetDecorationProvider();
  const aiSettings = new AiSettingsService(context);
  const ai = new AiCommitMessageService();
  const aiAnalysis = new AiMergeAnalysisService();
  const aiCodeReview = new AiCodeReviewService();
  const aiFollowUp = new AiFollowUpService();
  const aiMerge = new AiMergeService();
  const commitDetails = new CommitDetailsController(context.extensionUri, aiSettings, aiCodeReview, aiFollowUp);
  const conflicts = new MergeConflictsController(context.extensionUri, aiSettings, aiMerge);
  const aiSettingsPanel = new AiSettingsPanelController(context.extensionUri, aiSettings);
  const branchDetails = new BranchDetailsController(context.extensionUri, aiSettings, aiAnalysis, aiCodeReview, aiFollowUp);
  const annotations = new AnnotationsController();
  const codeLens = new GitCodeLensProvider();
  const hover = new BlameHoverProvider();
  const contentProvider = new GitContentProvider(root => GitService.findRepository(root));
  const commandRegistration = registerCommands({
    extensionUri: context.extensionUri,
    annotations,
    views,
    codeLens,
    commitDetails,
    branchDetails,
    conflicts,
    ai,
    aiSettings,
    aiSettingsPanel,
  });

  const codeLensRegistration = languages.registerCodeLensProvider({ scheme: 'file' }, codeLens);
  const hoverRegistration = languages.registerHoverProvider({ scheme: 'file' }, hover);
  const contentRegistration = contentProvider.register();

  const repositoryListener = GitService.onDidChange(() => {
    void commands.executeCommand('setContext', ContextKeys.hasRepository, GitService.repositories.length > 0);
    codeLens.refresh();
  });

  const saveListener = workspace.onDidSaveTextDocument(() => {
    codeLens.refresh();
  });

  const activeEditorListener = window.onDidChangeActiveTextEditor(() => {
    codeLens.refresh();
  });

  const workspaceFoldersListener = workspace.onDidChangeWorkspaceFolders(async () => {
    HistoryTarget.clear();
    await GitService.refreshRepositories();
    views.refreshAll();
    codeLens.refresh();
    annotations.updateGlobalContext();
  });

  const configurationListener = workspace.onDidChangeConfiguration(event => {
    if (!event.affectsConfiguration('gitlens-lite')) return;
    Logger.setDebugEnabled(Config.get(ConfigKeys.debug, false));
    if (event.affectsConfiguration('gitlens-lite.views')) {
      views.refreshAll();
    }
    codeLens.refresh();
  });

  disposables = [
    views,
    historyDecoration,
    commitDetails,
    branchDetails,
    conflicts,
    aiSettingsPanel,
    annotations,
    codeLens,
    hover,
    commandRegistration,
    codeLensRegistration,
    hoverRegistration,
    contentRegistration,
    repositoryListener,
    saveListener,
    activeEditorListener,
    workspaceFoldersListener,
    configurationListener,
  ];
  context.subscriptions.push(...disposables);

  await commands.executeCommand('setContext', ContextKeys.enabled, Config.get(ConfigKeys.enabled, true));
  await commands.executeCommand('setContext', ContextKeys.hasRepository, GitService.repositories.length > 0);
  await commands.executeCommand('setContext', ContextKeys.activeGitFile, false);
  await commands.executeCommand('setContext', ContextKeys.generatingCommitMessage, false);

  const packageJson = context.extension.packageJSON as { version?: string };
  const api: GitLensLiteApi = {
    version: packageJson.version ?? '0.0.0',
    async getRepositories(): Promise<GitLensLiteRepositoryInfo[]> {
      return Promise.all(
        GitService.repositories.map(async repository => ({
          root: repository.root,
          name: repository.name,
          gitDir: repository.gitDir,
          displayPath: repository.displayPath,
          currentBranch: await repository.getCurrentBranch(),
        })),
      );
    },
    async getBlame(fsPath: string) {
      const repository = await GitService.resolveRepository(Uri.file(fsPath));
      if (repository == null) return undefined;
      const blame = await repository.getBlame(fsPath);
      if (blame == null) return undefined;
      return {
        lines: blame.lines.map(line => ({
          line: line.line,
          sha: line.sha,
          author: line.author,
          authorEmail: line.authorEmail,
          authorDate: line.authorDate.toISOString(),
          summary: line.summary,
          isUncommitted: line.isUncommitted,
        })),
        hunkCount: blame.hunks.length,
      };
    },
    async getCommitDetails(root: string, sha: string) {
      const repository = GitService.findRepository(root);
      if (repository == null) return undefined;
      const details = await repository.getCommitDetails(sha);
      if (details == null) return undefined;
      return {
        sha: details.sha,
        subject: details.subject,
        author: details.author,
        files: details.files.map(file => ({
          path: file.path,
          status: file.status,
          additions: file.additions,
          deletions: file.deletions,
        })),
      };
    },
    async getStatus(root: string) {
      const repository = GitService.findRepository(root);
      if (repository == null) return [];
      const status = await repository.getStatus();
      return status.map(file => ({ path: file.path, status: file.status }));
    },
    async refresh() {
      GitService.refresh();
      views.refreshAll();
      codeLens.refresh();
    },
  };

  Logger.info(ExtensionName, `已激活，发现 ${GitService.repositories.length} 个仓库`);
  return api;
}

export function deactivate(): void {
  for (const disposable of disposables) {
    disposable.dispose();
  }
  disposables = [];
  GitService.dispose();
}
