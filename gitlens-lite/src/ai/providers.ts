export type AiProviderId = 'deepseek' | 'openai' | 'grok' | 'opencodeGo' | 'gemini' | 'custom';

export type AiCommitFormat = 'conventional' | 'simple' | 'detailed' | 'custom';

export type AiLanguage = 'zh-CN' | 'en';

export interface AiProviderDefinition {
  id: AiProviderId;
  label: string;
  description: string;
  baseUrl: string;
  defaultModel: string;
  apiKeyUrl: string;
  customBaseUrl?: boolean;
}

export interface AiSettings {
  provider: AiProviderId;
  models: Record<AiProviderId, string>;
  customBaseUrl: string;
  format: AiCommitFormat;
  customFormat: string;
  language: AiLanguage;
}

const ProviderList: AiProviderDefinition[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek 官方 API，OpenAI 兼容',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'OpenAI 官方 Chat Completions',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5.4-mini',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'grok',
    label: 'Grok (xAI)',
    description: 'xAI Grok API，OpenAI 兼容',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-4.7',
    apiKeyUrl: 'https://console.x.ai/',
  },
  {
    id: 'opencodeGo',
    label: 'OpenCode Go',
    description: 'OpenCode Zen Go 订阅网关，OpenAI 兼容',
    baseUrl: 'https://opencode.ai/inference/go/v1',
    defaultModel: 'glm-5.3-flash',
    apiKeyUrl: 'https://opencode.ai/console',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    description: 'Google Gemini OpenAI 兼容端点',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3-flash',
    apiKeyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'custom',
    label: '自定义（OpenAI 兼容）',
    description: '兼容 /chat/completions 的自定义服务',
    baseUrl: '',
    defaultModel: '',
    apiKeyUrl: '',
    customBaseUrl: true,
  },
];

export const AiProviders: readonly AiProviderDefinition[] = ProviderList;

export const AiProviderIds = ProviderList.map(provider => provider.id);

export const AiCommitFormats: ReadonlyArray<{ id: AiCommitFormat; label: string; description: string }> = [
  { id: 'conventional', label: 'Conventional Commits', description: 'type(scope): subject，必要时补充正文' },
  { id: 'simple', label: '简洁', description: '只生成一行提交摘要' },
  { id: 'detailed', label: '详细', description: '摘要 + 分点描述主要改动' },
  { id: 'custom', label: '自定义', description: '使用自定义格式/提示词' },
];

export const AiLanguages: ReadonlyArray<{ id: AiLanguage; label: string }> = [
  { id: 'zh-CN', label: '简体中文' },
  { id: 'en', label: 'English' },
];

export const DefaultCustomFormat = [
  '使用以下格式生成提交信息：',
  '<type>(<scope>): <subject>',
  '',
  '<body>',
].join('\n');

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function stringValue(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === 'string' && AiProviderIds.includes(value as AiProviderId);
}

export function isAiCommitFormat(value: unknown): value is AiCommitFormat {
  return value === 'conventional' || value === 'simple' || value === 'detailed' || value === 'custom';
}

export function isAiLanguage(value: unknown): value is AiLanguage {
  return value === 'zh-CN' || value === 'en';
}

export function getAiProvider(id: AiProviderId): AiProviderDefinition {
  return ProviderList.find(provider => provider.id === id) ?? ProviderList[0]!;
}

export function defaultAiSettings(): AiSettings {
  const models = {} as Record<AiProviderId, string>;
  for (const provider of ProviderList) {
    models[provider.id] = provider.defaultModel;
  }
  return {
    provider: 'deepseek',
    models,
    customBaseUrl: '',
    format: 'conventional',
    customFormat: DefaultCustomFormat,
    language: 'zh-CN',
  };
}

export function normalizeAiSettings(value: unknown): AiSettings {
  const defaults = defaultAiSettings();
  if (!isRecord(value)) return defaults;

  const provider = isAiProviderId(value.provider) ? value.provider : defaults.provider;
  const storedModels = isRecord(value.models) ? value.models : {};
  const models = {} as Record<AiProviderId, string>;
  for (const definition of ProviderList) {
    const custom = stringValue(storedModels[definition.id], '').trim();
    models[definition.id] = custom || definition.defaultModel;
  }

  return {
    provider,
    models,
    customBaseUrl: stringValue(value.customBaseUrl, defaults.customBaseUrl).trim(),
    format: isAiCommitFormat(value.format) ? value.format : defaults.format,
    customFormat: stringValue(value.customFormat, defaults.customFormat),
    language: isAiLanguage(value.language) ? value.language : defaults.language,
  };
}

export interface AiRuntimeConfig {
  definition: AiProviderDefinition;
  baseUrl: string;
  model: string;
  error?: string;
}

export function resolveAiRuntimeConfig(settings: AiSettings): AiRuntimeConfig {
  const definition = getAiProvider(settings.provider);
  const baseUrl = (definition.customBaseUrl ? settings.customBaseUrl : definition.baseUrl).trim();
  const model = (settings.models[settings.provider] || definition.defaultModel).trim();

  let error: string | undefined;
  if (!baseUrl) {
    error = '请填写自定义服务的 Base URL。';
  } else if (!/^https?:\/\//i.test(baseUrl)) {
    error = 'Base URL 必须以 http:// 或 https:// 开头。';
  } else if (!model) {
    error = '请填写模型名称。';
  }

  return { definition, baseUrl, model, error };
}

export function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/chat/completions') ? trimmed : `${trimmed}/chat/completions`;
}

export interface StagedChanges {
  files: string[];
  stat: string;
  patch: string;
  branch?: string;
}

const MaxDiffChars = 60_000;

function formatInstruction(settings: AiSettings): string {
  switch (settings.format) {
    case 'conventional':
      return [
        'Use Conventional Commits: <type>(<scope>): <subject>.',
        'Allowed types: feat, fix, docs, refactor, perf, test, build, ci, chore, style, revert.',
        'Add a body only when it provides useful context; separate it from the subject with a blank line.',
      ].join(' ');
    case 'simple':
      return 'Return a single concise subject line only. Do not include a body.';
    case 'detailed':
      return 'Return a concise subject line, a blank line, then a body with 2-5 short bullet points describing the important changes.';
    case 'custom':
      return `Follow this commit message format/instruction exactly:\n${settings.customFormat.trim() || DefaultCustomFormat}`;
    default:
      return 'Write a clear and concise commit message.';
  }
}

export function buildCommitPrompt(settings: AiSettings, staged: StagedChanges): { system: string; user: string } {
  const language = settings.language === 'zh-CN' ? 'Simplified Chinese' : 'English';
  const format = formatInstruction(settings);
  const system = [
    'You are an expert software engineer writing Git commit messages.',
    'Analyze only the staged changes provided by the user. Do not invent changes, files, or behavior.',
    'Return only the final commit message text.',
    'Do not wrap it in code fences, do not use markdown headings, and do not add explanations or prefixes such as "Commit message:".',
    `Write the commit message in ${language}.`,
    format,
    'Keep the subject line under 72 characters when possible.',
  ].join('\n');

  const patch = staged.patch.length > MaxDiffChars ? staged.patch.slice(0, MaxDiffChars) : staged.patch;
  const truncated = staged.patch.length > MaxDiffChars ? '\n\n[Diff truncated because it exceeded the size limit.]' : '';
  const branch = staged.branch ? `Current branch: ${staged.branch}\n` : '';
  const user = [
    `${branch}Staged files (${staged.files.length}):`,
    staged.files.join('\n'),
    '',
    'Diff stat:',
    staged.stat || '(no stat)',
    '',
    'Staged diff:',
    patch + truncated,
  ].join('\n');

  return { system, user };
}
