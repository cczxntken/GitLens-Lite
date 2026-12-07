import type { ExtensionContext } from 'vscode';
import {
  normalizeAiSettings,
  resolveAiRuntimeConfig,
  type AiProviderId,
  type AiRuntimeConfig,
  type AiSettings,
} from '../ai/providers';

const SettingsKey = 'gitlens-lite.ai.settings';
const LegacySettingsKeys = ['gitlens-lite.ai.review', 'gitlens-lite.ai.codeReview'] as const;
const ApiKeyPrefix = 'gitlens-lite.ai.apiKey.';

export class AiSettingsService {
  constructor(private readonly _context: ExtensionContext) {
    this._cleanupLegacyKeys();
  }

  private _cleanupLegacyKeys(): void {
    for (const key of LegacySettingsKeys) {
      if (this._context.globalState.get(key) === undefined) continue;
      Promise.resolve(this._context.globalState.update(key, undefined)).catch(error => {
        console.error('[GitLens Lite] AiSettingsService.cleanupLegacyKeys', key, error);
      });
    }
  }

  getSettings(): AiSettings {
    return normalizeAiSettings(this._context.globalState.get(SettingsKey));
  }

  async saveSettings(value: AiSettings): Promise<AiSettings> {
    const settings = normalizeAiSettings(value);
    await this._context.globalState.update(SettingsKey, settings);
    return settings;
  }

  getRuntimeConfig(settings: AiSettings): AiRuntimeConfig {
    return resolveAiRuntimeConfig(settings);
  }

  getMergeSettings(): AiSettings {
    return this.getSettings();
  }

  getMergeRuntimeConfig(settings: AiSettings): AiRuntimeConfig {
    return this.getRuntimeConfig(settings);
  }

  async getApiKey(provider: AiProviderId): Promise<string | undefined> {
    const value = await this._context.secrets.get(`${ApiKeyPrefix}${provider}`);
    const trimmed = value?.trim();
    return trimmed ? trimmed : undefined;
  }

  async hasApiKey(provider: AiProviderId): Promise<boolean> {
    return (await this.getApiKey(provider)) != null;
  }

  async setApiKey(provider: AiProviderId, value: string): Promise<void> {
    const key = value.trim();
    if (!key) {
      await this.deleteApiKey(provider);
      return;
    }
    await this._context.secrets.store(`${ApiKeyPrefix}${provider}`, key);
  }

  async deleteApiKey(provider: AiProviderId): Promise<void> {
    await this._context.secrets.delete(`${ApiKeyPrefix}${provider}`);
  }
}
