import {
  Uri,
  ViewColumn,
  env,
  window,
  type Disposable,
  type WebviewPanel,
} from 'vscode';
import { normalizeAiSettings } from '../ai/providers';
import { Logger } from '../log';
import type { AiSettingsService } from '../services/aiSettings';
import { createAiSettingsPayload } from './data';
import { getAiSettingsWebviewHtml, getMediaRoot } from './html';

interface AiSettingsMessage {
  type: 'ready' | 'action';
  action?: 'saveGeneral' | 'openDocs' | 'refresh' | 'close';
  settings?: unknown;
  apiKey?: string;
  clearApiKey?: boolean;
  url?: string;
}

const PanelTitle = 'AI 提交信息设置';

export class AiSettingsPanelController implements Disposable {
  private _panel: WebviewPanel | undefined;
  private _ready = false;
  private _disposed = false;

  constructor(
    private readonly _extensionUri: Uri,
    private readonly _settings: AiSettingsService,
  ) {}

  async show(): Promise<void> {
    if (this._disposed) return;

    if (this._panel == null) {
      this._panel = window.createWebviewPanel(
        'gitlens-lite.aiSettings',
        PanelTitle,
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
      this._panel.title = PanelTitle;
    }

    if (this._ready) {
      await this._send();
    }
  }

  private async _send(): Promise<void> {
    if (this._panel == null) return;
    try {
      const payload = await createAiSettingsPayload(this._settings);
      this._panel.title = PanelTitle;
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
          const payload = await createAiSettingsPayload(this._settings);
          this._panel?.webview.postMessage({ type: 'saved', payload, message: 'AI 设置已保存。' });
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
