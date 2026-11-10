import type { Uri, Webview } from 'vscode';
import { Uri as UriImpl } from 'vscode';

export function getMediaRoot(extensionUri: Uri): Uri {
  return UriImpl.joinPath(extensionUri, 'media');
}

export function getWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'commitDetails');
}

export function getBranchWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'branchDetails');
}

export function getMergeConflictsWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'mergeConflicts');
}

export function getAiSettingsWebviewHtml(webview: Webview, extensionUri: Uri): string {
  return createWebviewHtml(webview, extensionUri, 'aiSettings');
}

function createWebviewHtml(
  webview: Webview,
  extensionUri: Uri,
  page: 'commitDetails' | 'branchDetails' | 'mergeConflicts' | 'aiSettings',
): string {
  const mediaRoot = getMediaRoot(extensionUri);
  const asset = (file: string): string =>
    webview.asWebviewUri(UriImpl.joinPath(mediaRoot, file)).toString();

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource}; font-src ${webview.cspSource};" />
  <link rel="stylesheet" href="${asset('shared.css')}" />
  <link rel="stylesheet" href="${asset(`${page}.css`)}" />
  <title>GitLens Lite</title>
</head>
<body class="gl-page" data-page="${page}">
  <div id="app" class="app-loading"><div class="loading">正在加载…</div></div>
  <script src="${asset(`${page}.js`)}"></script>
</body>
</html>`;
}
