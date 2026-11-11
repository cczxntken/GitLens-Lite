export type AiProviderId = 'deepseek' | 'openai' | 'grok' | 'opencodeGo' | 'gemini' | 'custom';

export type AiCommitFormat = 'conventional' | 'simple' | 'detailed' | 'custom';

export type AiLanguage = 'zh-CN' | 'en';

export type AiReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'max';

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
  reasoningEffort: AiReasoningEffort;
}

export interface AiReviewSettings {
  provider: AiProviderId;
  models: Record<AiProviderId, string>;
  rules: string;
  language: AiLanguage;
  reasoningEffort: AiReasoningEffort;
}

export interface AiCodeReviewSettings {
  provider: AiProviderId;
  models: Record<AiProviderId, string>;
  rules: string;
  prompt: string;
  language: AiLanguage;
  reasoningEffort: AiReasoningEffort;
}

export const AiUserAgent = 'gitlens-lite/1.18.1';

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

export const AiReasoningEfforts: ReadonlyArray<{ id: AiReasoningEffort; label: string; description: string }> = [
  { id: 'none', label: 'None', description: '不启用额外思考（最快，部分厂商仍会思考）' },
  { id: 'low', label: 'Low', description: '少量思考，适合简单任务' },
  { id: 'medium', label: 'Medium', description: '平衡速度与质量' },
  { id: 'high', label: 'High', description: '更深入的推理，适合复杂审查' },
  { id: 'max', label: 'Max', description: '最大思考深度，延迟与费用最高' },
];

export const DefaultReviewRules = [
  '你是一名资深代码审查与版本管理专家。请评估将源分支合并到目标分支的可行性，并按以下要点审核：',
  '1. 潜在冲突文件、冲突原因以及解决难度。',
  '2. 双方改动是否破坏公共接口、数据格式、序列化字段或运行时行为。',
  '3. 是否可能引入编译、资源加载、性能或平台兼容性回归。',
  '4. 是否缺少必要的测试、迁移步骤或回滚方案。',
  '5. 给出明确的合并建议（直接合并 / 先解决冲突 / 先补充测试 / 暂缓合并）。',
  '',
  '输出格式：',
  '结论：安全 | 需注意 | 高风险',
  '## 冲突分析',
  '...',
  '## 风险点',
  '...',
  '## 合并建议',
  '...',
].join('\n');

export const DefaultCodeReviewRules = [
  '你是一名资深代码审查专家。请审查当前分支相对目标分支引入的代码差异（当前分支准备合并到目标分支），只评论差异代码，不要评论未改动的代码。逐项检查：',
  '1. 逻辑缺陷：条件分支覆盖、边界条件、空值/越界、异常与失败路径。',
  '2. 并发与状态：共享状态、异步竞态、幂等性、资源生命周期与清理。',
  '3. 接口与兼容：公共接口、数据格式、序列化字段、配置项与外部依赖是否被破坏。',
  '4. 性能与资源：高频路径重复计算、无意义 I/O、内存与句柄泄漏。',
  '5. 安全：注入、路径穿越、命令执行、密钥与隐私泄漏。',
  '6. 可维护性：重复逻辑、过度抽象、无效日志与掩盖真实错误的兜底。',
  '7. 测试：是否缺少覆盖新增分支与失败路径的测试。',
  '能定位时给出文件与行号，并说明影响与修复建议；没有发现的问题不要编造。',
].join('\n');

export const DefaultCodeReviewPrompt = [
  '输出使用 Markdown，结构如下：',
  '结论：通过 | 需修改 | 高风险',
  '## 变更概览',
  '用一两句话说明这次分支改动做了什么。',
  '## 问题清单',
  '按严重程度从高到低排列，每条使用 `【高|中|低】文件:行号 — 问题标题`，随后说明影响与修复建议。没有问题时写“未发现明显问题”。',
  '## 改进建议',
  '给出可执行的测试、重构或文档补充建议。',
].join('\n');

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

export function isAiReasoningEffort(value: unknown): value is AiReasoningEffort {
  return value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'max';
}

export function getAiProvider(id: AiProviderId): AiProviderDefinition {
  return ProviderList.find(provider => provider.id === id) ?? ProviderList[0]!;
}

function normalizeModels(value: unknown): Record<AiProviderId, string> {
  const stored = isRecord(value) ? value : {};
  const models = {} as Record<AiProviderId, string>;
  for (const definition of ProviderList) {
    const custom = stringValue(stored[definition.id], '').trim();
    models[definition.id] = custom || definition.defaultModel;
  }
  return models;
}

export function defaultAiSettings(): AiSettings {
  return {
    provider: 'deepseek',
    models: normalizeModels(undefined),
    customBaseUrl: '',
    format: 'conventional',
    customFormat: DefaultCustomFormat,
    language: 'zh-CN',
    reasoningEffort: 'medium',
  };
}

export function normalizeAiSettings(value: unknown): AiSettings {
  const defaults = defaultAiSettings();
  if (!isRecord(value)) return defaults;

  const provider = isAiProviderId(value.provider) ? value.provider : defaults.provider;

  return {
    provider,
    models: normalizeModels(value.models),
    customBaseUrl: stringValue(value.customBaseUrl, defaults.customBaseUrl).trim(),
    format: isAiCommitFormat(value.format) ? value.format : defaults.format,
    customFormat: stringValue(value.customFormat, defaults.customFormat),
    language: isAiLanguage(value.language) ? value.language : defaults.language,
    reasoningEffort: isAiReasoningEffort(value.reasoningEffort) ? value.reasoningEffort : defaults.reasoningEffort,
  };
}

export function defaultAiReviewSettings(): AiReviewSettings {
  return {
    provider: 'deepseek',
    models: normalizeModels(undefined),
    rules: DefaultReviewRules,
    language: 'zh-CN',
    reasoningEffort: 'medium',
  };
}

export function normalizeAiReviewSettings(value: unknown): AiReviewSettings {
  const defaults = defaultAiReviewSettings();
  if (!isRecord(value)) return defaults;

  return {
    provider: isAiProviderId(value.provider) ? value.provider : defaults.provider,
    models: normalizeModels(value.models),
    rules: stringValue(value.rules, defaults.rules),
    language: isAiLanguage(value.language) ? value.language : defaults.language,
    reasoningEffort: isAiReasoningEffort(value.reasoningEffort) ? value.reasoningEffort : defaults.reasoningEffort,
  };
}

export function defaultAiCodeReviewSettings(): AiCodeReviewSettings {
  return {
    provider: 'deepseek',
    models: normalizeModels(undefined),
    rules: DefaultCodeReviewRules,
    prompt: DefaultCodeReviewPrompt,
    language: 'zh-CN',
    reasoningEffort: 'high',
  };
}

export function normalizeAiCodeReviewSettings(value: unknown): AiCodeReviewSettings {
  const defaults = defaultAiCodeReviewSettings();
  if (!isRecord(value)) return defaults;

  return {
    provider: isAiProviderId(value.provider) ? value.provider : defaults.provider,
    models: normalizeModels(value.models),
    rules: stringValue(value.rules, defaults.rules),
    prompt: stringValue(value.prompt, defaults.prompt),
    language: isAiLanguage(value.language) ? value.language : defaults.language,
    reasoningEffort: isAiReasoningEffort(value.reasoningEffort) ? value.reasoningEffort : defaults.reasoningEffort,
  };
}

export interface AiRuntimeConfig {
  definition: AiProviderDefinition;
  baseUrl: string;
  model: string;
  error?: string;
}

export function resolveAiProviderConfig(
  provider: AiProviderId,
  models: Record<AiProviderId, string>,
  customBaseUrl: string,
): AiRuntimeConfig {
  const definition = getAiProvider(provider);
  const baseUrl = (definition.customBaseUrl ? customBaseUrl : definition.baseUrl).trim();
  const model = (models[provider] || definition.defaultModel).trim();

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

export function resolveAiRuntimeConfig(settings: AiSettings): AiRuntimeConfig {
  return resolveAiProviderConfig(settings.provider, settings.models, settings.customBaseUrl);
}

export function buildReasoningRequest(
  provider: AiProviderId,
  effort: AiReasoningEffort,
): Record<string, unknown> {
  switch (provider) {
    case 'deepseek':
      return effort === 'none'
        ? { thinking: { type: 'disabled' } }
        : { thinking: { type: 'enabled' }, reasoning_effort: effort };
    case 'openai':
      return { reasoning_effort: effort === 'max' ? 'xhigh' : effort };
    case 'grok':
      return { reasoning_effort: effort === 'max' ? 'xhigh' : effort === 'none' ? 'low' : effort };
    case 'opencodeGo':
      return { reasoning_effort: effort === 'max' ? 'high' : effort };
    default:
      return {};
  }
}

export function reasoningInstruction(effort: AiReasoningEffort): string {
  switch (effort) {
    case 'none':
      return 'Keep thinking minimal; answer directly and concisely.';
    case 'low':
      return 'Use brief reasoning before answering.';
    case 'medium':
      return 'Reason carefully before answering, balancing depth and speed.';
    case 'high':
      return 'Reason deeply before answering and verify the important conclusions.';
    case 'max':
      return 'Use maximum reasoning depth; verify assumptions and edge cases before answering.';
    default:
      return '';
  }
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
    reasoningInstruction(settings.reasoningEffort),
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
