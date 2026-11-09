import { Uri, workspace, type TextDocumentContentProvider } from 'vscode';
import { GitScheme } from '../constants';
import type { GitRepository } from './gitService';

interface GitDocumentQuery {
  root: string;
  ref: string;
  path: string;
}

function parseQuery(uri: Uri): GitDocumentQuery | undefined {
  try {
    const parsed = JSON.parse(uri.query) as Partial<GitDocumentQuery>;
    if (typeof parsed.root !== 'string' || typeof parsed.ref !== 'string' || typeof parsed.path !== 'string') {
      return undefined;
    }
    return { root: parsed.root, ref: parsed.ref, path: parsed.path };
  } catch {
    return undefined;
  }
}

export class GitContentProvider implements TextDocumentContentProvider {
  constructor(private readonly _getRepository: (root: string) => GitRepository | undefined) {}

  static createUri(repository: GitRepository, ref: string, filePath: string): Uri {
    const query: GitDocumentQuery = { root: repository.root, ref, path: filePath };
    return Uri.from({
      scheme: GitScheme,
      path: `/${filePath.replace(/^\/+/, '')}`,
      query: JSON.stringify(query),
    });
  }

  async provideTextDocumentContent(uri: Uri): Promise<string> {
    const query = parseQuery(uri);
    if (query == null) return '';

    const repository = this._getRepository(query.root);
    if (repository == null) return '';
    return repository.getFileContent(query.ref, query.path);
  }

  register(): { dispose(): void } {
    return workspace.registerTextDocumentContentProvider(GitScheme, this);
  }
}
