import { Range, type Disposable, type Hover, type HoverProvider, type TextDocument, type Position } from 'vscode';
import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { GitService } from '../services/gitService';
import { buildCommitHover } from './markdown';

export class BlameHoverProvider implements HoverProvider, Disposable {
  async provideHover(document: TextDocument, position: Position): Promise<Hover | undefined> {
    if (!Config.get(ConfigKeys.enabled, true) || !Config.get(ConfigKeys.hoversEnabled, true)) return undefined;
    if (document.uri.scheme !== 'file') return undefined;

    const repository = await GitService.resolveRepository(document.uri);
    if (repository == null) return undefined;

    const blame = await repository.getBlame(document.uri.fsPath);
    const line = blame?.byLine.get(position.line + 1);
    if (line == null) return undefined;

    if (line.isUncommitted) {
      return {
        range: new Range(position.line, 0, position.line, document.lineAt(position.line).text.length),
        contents: [buildCommitHover({
          root: repository.root,
          sha: line.sha,
          author: line.author,
          authorEmail: line.authorEmail,
          authorDate: line.authorDate,
          subject: line.summary,
          isUncommitted: true,
          locale: Config.getLocale(),
        })],
      };
    }

    const details = await repository.getCommitDetails(line.sha);
    return {
      range: new Range(position.line, 0, position.line, document.lineAt(position.line).text.length),
      contents: [
        buildCommitHover({
          root: repository.root,
          sha: line.sha,
          author: details?.author ?? line.author,
          authorEmail: details?.authorEmail ?? line.authorEmail,
          authorDate: details?.authorDate ?? line.authorDate,
          subject: details?.subject ?? line.summary,
          message: details?.message,
          stats: details?.stats,
          refs: details?.refs,
          locale: Config.getLocale(),
        }),
      ],
    };
  }

  dispose(): void {
    // 无内部资源
  }
}
