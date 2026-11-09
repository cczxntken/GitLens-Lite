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
import { ConfigKeys, ContextKeys, ExtensionName, Views } from './constants';
import { GitCodeLensProvider } from './features/codeLens';
import { BlameHoverProvider } from './features/hover';
import { computeGraphLayout } from './git/graphLayout';
import { Logger } from './log';
import { GitContentProvider } from './services/gitContentProvider';
import { GitService } from './services/gitService';
import { ViewsController } from './views';
import { CommitDetailsController } from './webviews/commitDetailsPanel';
import { GraphPanel } from './webviews/graphPanel';
import { GraphViewProvider } from './webviews/graphView';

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
  getGraph(root: string): Promise<{ commitCount: number; laneCount: number }>;
  getStatus(root: string): Promise<Array<{ path: string; status: string }>>;
  refresh(): Promise<void>;
}

let disposables: Disposable[] = [];

export async function activate(context: ExtensionContext): Promise<GitLensLiteApi> {
  Logger.setDebugEnabled(Config.get(ConfigKeys.debug, false));
  Logger.info(ExtensionName, '正在激活');

  await GitService.initialize();

  const views = new ViewsController();
  const commitDetails = new CommitDetailsController(context.extensionUri);
  const graphView = new GraphViewProvider(context.extensionUri, (root, sha) => {
    void commitDetails.show(root, sha);
  });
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
    graphView,
  });

  const graphViewRegistration = window.registerWebviewViewProvider(Views.graph, graphView, {
    webviewOptions: { retainContextWhenHidden: true },
  });
  const codeLensRegistration = languages.registerCodeLensProvider({ scheme: 'file' }, codeLens);
  const hoverRegistration = languages.registerHoverProvider({ scheme: 'file' }, hover);
  const contentRegistration = contentProvider.register();

  const repositoryListener = GitService.onDidChange(() => {
    void commands.executeCommand('setContext', ContextKeys.hasRepository, GitService.repositories.length > 0);
    codeLens.refresh();
    graphView.refresh();
    GraphPanel.refreshCurrent();
  });

  const saveListener = workspace.onDidSaveTextDocument(() => {
    codeLens.refresh();
  });

  const activeEditorListener = window.onDidChangeActiveTextEditor(() => {
    codeLens.refresh();
  });

  const workspaceFoldersListener = workspace.onDidChangeWorkspaceFolders(async () => {
    await GitService.refreshRepositories();
    views.refreshAll();
    codeLens.refresh();
    graphView.refresh();
    GraphPanel.refreshCurrent();
    annotations.updateGlobalContext();
  });

  const configurationListener = workspace.onDidChangeConfiguration(event => {
    if (!event.affectsConfiguration('gitlens-lite')) return;
    Logger.setDebugEnabled(Config.get(ConfigKeys.debug, false));
    if (event.affectsConfiguration('gitlens-lite.graph') || event.affectsConfiguration('gitlens-lite.avatars')) {
      graphView.refresh();
      GraphPanel.refreshCurrent();
    }
    if (event.affectsConfiguration('gitlens-lite.views')) {
      views.refreshAll();
    }
    codeLens.refresh();
  });

  disposables = [
    views,
    commitDetails,
    graphView,
    annotations,
    codeLens,
    hover,
    commandRegistration,
    graphViewRegistration,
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
    async getGraph(root: string) {
      const repository = GitService.findRepository(root);
      if (repository == null) return { commitCount: 0, laneCount: 0 };
      const commits = await repository.getGraphCommits(Config.get(ConfigKeys.graphLimit, 500));
      return { commitCount: commits.length, laneCount: computeGraphLayout(commits).laneCount };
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
      graphView.refresh();
      GraphPanel.refreshCurrent();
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
