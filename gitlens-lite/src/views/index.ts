import { window, workspace, type Disposable } from 'vscode';
import { Views } from '../constants';
import { GitService } from '../services/gitService';
import { HistoryTarget } from './historyTarget';
import { BaseViewProvider, type GitViewNode } from './base';
import { BranchesViewProvider } from './branchesView';
import { CommitsViewProvider } from './commitsView';
import { ContributorsViewProvider } from './contributorsView';
import { FileHistoryViewProvider } from './fileHistoryView';
import { LineHistoryViewProvider } from './lineHistoryView';
import { RemotesViewProvider } from './remotesView';
import { RepositoriesViewProvider } from './repositoriesView';
import { StashesViewProvider } from './stashesView';
import { TagsViewProvider } from './tagsView';

export class ViewsController implements Disposable {
  readonly commits = new CommitsViewProvider();
  readonly branches = new BranchesViewProvider();
  readonly remotes = new RemotesViewProvider();
  readonly stashes = new StashesViewProvider();
  readonly tags = new TagsViewProvider();
  readonly contributors = new ContributorsViewProvider();
  readonly repositories = new RepositoriesViewProvider();
  readonly fileHistory = new FileHistoryViewProvider();
  readonly lineHistory = new LineHistoryViewProvider();

  private readonly _disposables: Disposable[] = [];
  private _lineTimer: NodeJS.Timeout | undefined;

  constructor() {
    HistoryTarget.update(window.activeTextEditor);
    const views: Array<[string, BaseViewProvider]> = [
      [Views.commits, this.commits],
      [Views.branches, this.branches],
      [Views.remotes, this.remotes],
      [Views.stashes, this.stashes],
      [Views.tags, this.tags],
      [Views.contributors, this.contributors],
      [Views.repositories, this.repositories],
      [Views.fileHistory, this.fileHistory],
      [Views.lineHistory, this.lineHistory],
    ];
    for (const [viewId, provider] of views) {
      this._disposables.push(window.registerTreeDataProvider(viewId, provider));
    }

    this._disposables.push(
      GitService.onDidChange(() => this.refreshAll()),
      workspace.onDidSaveTextDocument(() => this.refreshAll()),
      window.onDidChangeActiveTextEditor(editor => {
        // 只跟随真实文件；打开 diff/临时文档时保留当前文件的历史。
        if (!HistoryTarget.update(editor)) return;
        this.fileHistory.refresh();
        this.lineHistory.refresh();
      }),
      window.onDidChangeTextEditorSelection(event => {
        if (event.textEditor !== window.activeTextEditor) return;
        if (!HistoryTarget.update(event.textEditor)) return;
        if (this._lineTimer != null) clearTimeout(this._lineTimer);
        this._lineTimer = setTimeout(() => {
          this._lineTimer = undefined;
          this.lineHistory.refresh();
        }, 300);
      }),
    );
  }

  refreshAll(): void {
    this.commits.refresh();
    this.branches.refresh();
    this.remotes.refresh();
    this.stashes.refresh();
    this.tags.refresh();
    this.contributors.refresh();
    this.repositories.refresh();
    this.fileHistory.refresh();
    this.lineHistory.refresh();
  }

  dispose(): void {
    if (this._lineTimer != null) {
      clearTimeout(this._lineTimer);
      this._lineTimer = undefined;
    }
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
    this.commits.dispose();
    this.branches.dispose();
    this.remotes.dispose();
    this.stashes.dispose();
    this.tags.dispose();
    this.contributors.dispose();
    this.repositories.dispose();
    this.fileHistory.dispose();
    this.lineHistory.dispose();
  }
}

export type { GitViewNode };
