import {
  CodeLens,
  EventEmitter,
  Range,
  type CodeLensProvider,
  type Disposable,
  type TextDocument,
} from 'vscode';
import { Config } from '../config';
import { Commands, ConfigKeys } from '../constants';
import { formatDateOnly, truncateText } from '../git/formats';
import { GitService } from '../services/gitService';

export class GitCodeLensProvider implements CodeLensProvider, Disposable {
  private readonly _onDidChangeCodeLenses = new EventEmitter<void>();
  readonly onDidChangeCodeLenses = this._onDidChangeCodeLenses.event;

  refresh(): void {
    this._onDidChangeCodeLenses.fire();
  }

  async provideCodeLenses(document: TextDocument): Promise<CodeLens[]> {
    if (!Config.get(ConfigKeys.enabled, true) || !Config.get(ConfigKeys.codeLensEnabled, true)) return [];
    if (document.uri.scheme !== 'file') return [];

    const repository = await GitService.resolveRepository(document.uri);
    if (repository == null) return [];

    const lens = await repository.getFileLens(document.uri.fsPath);
    if (lens.commit == null) return [];

    const range = new Range(0, 0, 0, 0);
    const codeLenses: CodeLens[] = [];

    if (Config.get(ConfigKeys.codeLensRecentChangeEnabled, true)) {
      const title = `$(git-commit) ${lens.commit.author}, ${formatDateOnly(lens.commit.authorDate)} • ${truncateText(lens.commit.subject, 60)}`;
      codeLenses.push(
        new CodeLens(range, {
          title,
          command: Commands.showCommitDetails,
          arguments: [{ root: repository.root, sha: lens.commit.sha }],
        }),
      );
    }

    if (Config.get(ConfigKeys.codeLensAuthorsEnabled, true)) {
      codeLenses.push(
        new CodeLens(range, {
          title: `$(person) ${lens.authorCount} 位作者 · ${lens.commitCount} 次提交`,
          command: Commands.showFileHistory,
          arguments: [{ fsPath: document.uri.fsPath }],
        }),
      );
    }

    return codeLenses;
  }

  dispose(): void {
    this._onDidChangeCodeLenses.dispose();
  }
}
