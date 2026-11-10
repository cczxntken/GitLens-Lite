import type { Uri, Webview } from 'vscode';
import { Uri as UriImpl } from 'vscode';

export function getMediaRoot(extensionUri: Uri): Uri {
  return UriImpl.joinPath(extensionUri, 'media');
}

export function getWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'commitDetails', {
    styles: ['review.css', 'markdown.css'],
    scripts: ['markdown.js'],
  });
}

export function getBranchWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'branchDetails', {
    styles: ['review.css', 'markdown.css'],
    scripts: ['markdown.js'],
  });
}

export function getMergeConflictsWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'mergeConflicts');
}

export function getAiSettingsWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'aiSettings');
}

interface WebviewAssets {
  styles?: readonly string[];
  scripts?: readonly string[];
}

function createWebviewHtml(
  webview: Webview,
  extensionUri: Uri,
  page: 'commitDetails' | 'branchDetails' | 'mergeConflicts' | 'aiSettings',
  assets: WebviewAssets = {},
): string {
  const mediaRoot = getMediaRoot(extensionUri);
  const asset = (file: string): string =>
    webview.asWebviewUri(UriImpl.joinPath(mediaRoot, file)).toString();

  const styles = ['shared.css', `${page}.css`, ...(assets.styles ?? [])];
  const scripts = [...(assets.scripts ?? []), `${page}.js`];

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource}; font-src ${webview.cspSource};" />
${styles.map(file => `  <link rel="stylesheet" href="${asset(file)}" />`).join('\n')}
  <title>GitLens Lite</title>
</head>
<body class="gl-page" data-page="${page}">
  <div id="app" class="app-loading"><div class="loading">正在加载…</div></div>
${scripts.map(file => `  <script src="${asset(file)}"></script>`).join('\n')}
</body>
</html>`;
}
