import type { ExtensionContext } from 'vscode';
import {
  normalizeAiCodeReviewSettings,
  normalizeAiReviewSettings,
  normalizeAiSettings,
  resolveAiProviderConfig,
  resolveAiRuntimeConfig,
  type AiCodeReviewSettings,
  type AiProviderId,
  type AiReviewSettings,
  type AiRuntimeConfig,
  type AiSettings,
} from '../ai/providers';

const SettingsKey = 'gitlens-lite.ai.settings';
const ReviewSettingsKey = 'gitlens-lite.ai.review';
const CodeReviewSettingsKey = 'gitlens-lite.ai.codeReview';
const ApiKeyPrefix = 'gitlens-lite.ai.apiKey.';

export class AiSettingsService {
  constructor(private readonly _context: ExtensionContext) {}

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

  getReviewSettings(): AiReviewSettings {
    return normalizeAiReviewSettings(this._context.globalState.get(ReviewSettingsKey));
  }

  async saveReviewSettings(value: AiReviewSettings): Promise<AiReviewSettings> {
    const settings = normalizeAiReviewSettings(value);
    await this._context.globalState.update(ReviewSettingsKey, settings);
    return settings;
  }

  getReviewRuntimeConfig(settings: AiReviewSettings): AiRuntimeConfig {
    const general = this.getSettings();
    return resolveAiProviderConfig(settings.provider, settings.models, general.customBaseUrl);
  }

  getCodeReviewSettings(): AiCodeReviewSettings {
    return normalizeAiCodeReviewSettings(this._context.globalState.get(CodeReviewSettingsKey));
  }

  async saveCodeReviewSettings(value: AiCodeReviewSettings): Promise<AiCodeReviewSettings> {
    const settings = normalizeAiCodeReviewSettings(value);
    await this._context.globalState.update(CodeReviewSettingsKey, settings);
    return settings;
  }

  getCodeReviewRuntimeConfig(settings: AiCodeReviewSettings): AiRuntimeConfig {
    const general = this.getSettings();
    return resolveAiProviderConfig(settings.provider, settings.models, general.customBaseUrl);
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
