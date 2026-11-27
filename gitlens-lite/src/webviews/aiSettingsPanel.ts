import {
  Uri,
  ViewColumn,
  env,
  window,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import {
  normalizeAiCodeReviewSettings,
  normalizeAiReviewSettings,
  normalizeAiSettings,
} from '../ai/providers';
import { Logger } from '../log';
import type { AiSettingsService } from '../services/aiSettings';
import { createAiSettingsPayload, type AiSettingsTab } from './data';
import { getAiSettingsWebviewHtml, getMediaRoot } from './html';

interface AiSettingsMessage {
  type: 'ready' | 'action';
  action?:
    | 'saveGeneral'
    | 'saveReview'
    | 'saveCodeReview'
    | 'switchTab'
    | 'openDocs'
    | 'refresh'
    | 'close';
  tab?: AiSettingsTab;
  settings?: unknown;
  apiKey?: string;
  clearApiKey?: boolean;
  url?: string;
}

function isSettingsTab(value: unknown): value is AiSettingsTab {
  return value === 'general' || value === 'review' || value === 'codeReview';
}

function panelTitle(tab: AiSettingsTab): string {
  switch (tab) {
    case 'review':
      return 'AI 合并分析设置';
    case 'codeReview':
      return 'AI 代码评审设置';
    default:
      return 'AI 提交信息设置';
  }
}

export class AiSettingsPanelController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _disposed = false;
  private _activeTab: AiSettingsTab = 'general';

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _settings: AiSettingsService,
  ) {}

  async show(tab?: AiSettingsTab): Promise<void> {
    if (this._disposed) return;
    if (tab != null) {
      this._activeTab = tab;
    }

    if (this._panel == null) {
      this._panel = window.createWebviewPanel(
        'gitlens-lite.aiSettings',
        panelTitle(this._activeTab),
        ViewColumn.Active,
        {
          enableScripts: true,
          retainContextWhenHidden: false,
          localResourceRoots: [getMediaRoot(this._extensionUri)],
        },
      );
      this._panel.iconPath = Uri.joinPath(this._extensionUri, 'media/icon.png');
      this._panel.webview.onDidReceiveMessage(message => void this._onMessage(message as AiSettingsMessage));
      this._panel.webview.html = getAiSettingsWebviewHtml(this._panel.webview, this._extensionUri);
      this._panel.onDidDispose(() => {
        this._panel = undefined;
        this._ready = false;
      });
      this._panel.onDidChangeViewState(event => {
        if (!event.webviewPanel.visible) {
          this._ready = false;
        }
      });
      this._ready = false;
    } else {
      this._panel.reveal(undefined, true);
      this._panel.title = panelTitle(this._activeTab);
    }

    if (this._ready) {
      await this._send();
    }
  }

  private async _send(): Promise<void> {
    if (this._panel == null) return;
    try {
      const payload = await createAiSettingsPayload(this._settings, this._activeTab);
      this._panel.title = panelTitle(this._activeTab);
      this._panel.webview.postMessage({ type: 'render', payload });
    } catch (error) {
      Logger.error('AiSettingsPanelController.send', error);
      this._panel.webview.postMessage({ type: 'error', message: '加载 AI 设置时发生错误，请查看输出日志。' });
    }
  }

  private async _onMessage(message: AiSettingsMessage): Promise<void> {
    if (message.type === 'ready') {
      if (this._ready) return;
      this._ready = true;
      await this._send();
      return;
    }

    if (message.type !== 'action') return;

    try {
      switch (message.action) {
        case 'switchTab':
          if (isSettingsTab(message.tab)) {
            this._activeTab = message.tab;
            if (this._panel != null) {
              this._panel.title = panelTitle(this._activeTab);
            }
          }
          break;
        case 'refresh':
          await this._send();
          break;
        case 'close':
          this._panel?.dispose();
          this._panel = undefined;
          this._ready = false;
          break;
        case 'openDocs':
          if (message.url && /^https:\/\//i.test(message.url)) {
            await env.openExternal(Uri.parse(message.url));
          }
          break;
        case 'saveGeneral': {
          const settings = normalizeAiSettings(message.settings);
          const config = this._settings.getRuntimeConfig(settings);
          if (config.error) {
            this._panel?.webview.postMessage({ type: 'saveResult', ok: false, message: config.error });
            return;
          }

          const apiKey = message.apiKey?.trim() ?? '';
          if (apiKey) {
            await this._settings.setApiKey(settings.provider, apiKey);
          } else if (message.clearApiKey) {
            await this._settings.deleteApiKey(settings.provider);
          }

          await this._settings.saveSettings(settings);
          this._activeTab = 'general';
          const payload = await createAiSettingsPayload(this._settings, this._activeTab);
          this._panel?.webview.postMessage({ type: 'saved', payload, message: 'AI 设置已保存。' });
          break;
        }
        case 'saveReview': {
          const settings = normalizeAiReviewSettings(message.settings);
          const config = this._settings.getReviewRuntimeConfig(settings);
          if (config.error) {
            this._panel?.webview.postMessage({
              type: 'saveResult',
              ok: false,
              message: config.definition.editableBaseUrl
                ? '请先在“AI 设置”中配置自定义服务的 Base URL。'
                : config.error,
            });
            return;
          }

          await this._settings.saveReviewSettings(settings);
          this._activeTab = 'review';
          const payload = await createAiSettingsPayload(this._settings, this._activeTab);
          this._panel?.webview.postMessage({ type: 'saved', payload, message: '合并分析设置已保存。' });
          break;
        }
        case 'saveCodeReview': {
          const settings = normalizeAiCodeReviewSettings(message.settings);
          const config = this._settings.getCodeReviewRuntimeConfig(settings);
          if (config.error) {
            this._panel?.webview.postMessage({
              type: 'saveResult',
              ok: false,
              message: config.definition.editableBaseUrl
                ? '请先在“AI 设置”中配置自定义服务的 Base URL。'
                : config.error,
            });
            return;
          }

          await this._settings.saveCodeReviewSettings(settings);
          this._activeTab = 'codeReview';
          const payload = await createAiSettingsPayload(this._settings, this._activeTab);
          this._panel?.webview.postMessage({ type: 'saved', payload, message: '代码评审设置已保存。' });
          break;
        }
        default:
          break;
      }
    } catch (error) {
      Logger.error('AiSettingsPanelController.onMessage', error);
      this._panel?.webview.postMessage({ type: 'saveResult', ok: false, message: '保存设置失败，请查看输出日志。' });
    }
  }

  dispose(): void {
    this._disposed = true;
    this._panel?.dispose();
    this._panel = undefined;
  }
}
