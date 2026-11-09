export interface ParsedRemoteUrl {
  host: string;
  path: string;
  baseUrl: string;
  kind: 'github' | 'gitlab' | 'bitbucket' | 'azure' | 'generic';
}

export interface WebRemote {
  parsed: ParsedRemoteUrl;
  commitUrl(sha: string): string;
  fileUrl(sha: string, filePath: string, startLine?: number, endLine?: number): string;
  branchUrl(branch: string): string;
}

function encodePath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .split('/')
    .filter(segment => segment.length > 0)
    .map(segment => encodeURIComponent(segment))
    .join('/');
}

export function parseRemoteUrl(rawUrl: string): ParsedRemoteUrl | undefined {
  const raw = rawUrl.trim();
  if (!raw) return undefined;

  let host = '';
  let path = '';

  const scpMatch = /^(?:[^@/]+)@([^:/]+):(.+)$/.exec(raw);
  if (scpMatch != null) {
    host = scpMatch[1]!;
    path = scpMatch[2]!;
  } else if (/^(?:https?|ssh|git):\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      host = url.hostname;
      path = decodeURIComponent(url.pathname);
    } catch {
      return undefined;
    }
  } else if (raw.startsWith('/') || raw.startsWith('file:')) {
    return undefined;
  } else {
    return undefined;
  }

  host = host.toLowerCase();
  path = path.replace(/^\/+/, '').replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!host || !path) return undefined;

  const kind: ParsedRemoteUrl['kind'] =
    host === 'github.com' || host.includes('github')
      ? 'github'
      : host === 'bitbucket.org' || host.includes('bitbucket')
        ? 'bitbucket'
        : host.includes('gitlab')
          ? 'gitlab'
          : host === 'dev.azure.com' || host.endsWith('visualstudio.com')
            ? 'azure'
            : 'generic';

  return {
    host,
    path,
    baseUrl: `https://${host}/${path}`,
    kind,
  };
}

export function createWebRemote(parsed: ParsedRemoteUrl): WebRemote {
  const { baseUrl, kind } = parsed;

  const commitUrl = (sha: string): string => {
    switch (kind) {
      case 'gitlab':
        return `${baseUrl}/-/commit/${sha}`;
      case 'bitbucket':
        return `${baseUrl}/commits/${sha}`;
      case 'azure':
        return `${baseUrl}/commit/${sha}`;
      default:
        return `${baseUrl}/commit/${sha}`;
    }
  };

  const branchUrl = (branch: string): string => {
    switch (kind) {
      case 'gitlab':
        return `${baseUrl}/-/tree/${encodeURIComponent(branch)}`;
      case 'bitbucket':
        return `${baseUrl}/branch/${encodeURIComponent(branch)}`;
      case 'azure':
        return `${baseUrl}?version=GB${encodeURIComponent(branch)}`;
      default:
        return `${baseUrl}/tree/${encodeURIComponent(branch)}`;
    }
  };

  const fileUrl = (sha: string, filePath: string, startLine?: number, endLine?: number): string => {
    const encodedPath = encodePath(filePath);
    switch (kind) {
      case 'gitlab': {
        const anchor =
          startLine == null ? '' : `#L${startLine}${endLine != null && endLine !== startLine ? `-${endLine}` : ''}`;
        return `${baseUrl}/-/blob/${sha}/${encodedPath}${anchor}`;
      }
      case 'bitbucket': {
        const anchor =
          startLine == null
            ? ''
            : `#lines-${startLine}${endLine != null && endLine !== startLine ? `:${endLine}` : ''}`;
        return `${baseUrl}/src/${sha}/${encodedPath}${anchor}`;
      }
      case 'azure': {
        const lineParam =
          startLine == null
            ? ''
            : `&line=${startLine}${endLine != null && endLine !== startLine ? `&lineEnd=${endLine + 1}` : ''}`;
        return `${baseUrl}?path=/${encodedPath}&version=GC${sha}${lineParam}`;
      }
      default: {
        const anchor =
          startLine == null ? '' : `#L${startLine}${endLine != null && endLine !== startLine ? `-L${endLine}` : ''}`;
        return `${baseUrl}/blob/${sha}/${encodedPath}${anchor}`;
      }
    }
  };

  return {
    parsed,
    commitUrl,
    fileUrl,
    branchUrl,
  };
}

export function getWebRemote(urls: readonly string[]): WebRemote | undefined {
  for (const url of urls) {
    const parsed = parseRemoteUrl(url);
    if (parsed != null) return createWebRemote(parsed);
  }
  return undefined;
}
