export type AiProviderId =
  | 'deepseek'
  | 'openai'
  | 'grok'
  | 'opencodeGo'
  | 'gemini'
  | 'qwen'
  | 'custom'
  | 'customAnthropic';

export type AiCommitFormat = 'conventional' | 'simple' | 'detailed' | 'custom';

export type AiLanguage = 'zh-CN' | 'en';

export type AiReasoningEffort = 'off' | 'none' | 'low' | 'medium' | 'high' | 'max';

export interface AiModelPreset {
  id: string;
  /** 档位说明，如「最新最强」；省略时下拉只显示模型 ID */
  label?: string;
  /** 下拉分组（optgroup）名称，如「Qwen3.7」；省略时平铺显示 */
  group?: string;
}

export interface AiProviderDefinition {
  id: AiProviderId;
  label: string;
  description: string;
  baseUrl: string;
  defaultModel: string;
  apiKeyUrl: string;
  editableBaseUrl?: boolean;
  baseUrlHint?: string;
  protocol?: 'openai' | 'anthropic';
  modelPlaceholder?: string;
  modelPresets?: ReadonlyArray<AiModelPreset>;
}

export interface AiSettings {
  provider: AiProviderId;
  models: Record<AiProviderId, string>;
  baseUrls: Record<AiProviderId, string>;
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

export const AiUserAgent = 'gitlens-lite/1.24.0';

const ProviderList: AiProviderDefinition[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    description: 'DeepSeek 官方 API，OpenAI 兼容',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-flash',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    // 模型预设目录：ID 取自 2026-11-28 各厂商官方文档核实结果，仅用于设置页下拉快速填入模型输入框，不参与默认值推导。
    modelPresets: [
      { id: 'deepseek-flash', label: '最新最强 / 本代最便宜', group: 'V4.1（当前代）' },
      { id: 'deepseek-v4-pro', label: '上一代最强', group: 'V4（上一代）' },
      { id: 'deepseek-v4-flash', label: '兼容别名', group: 'V4（上一代）' },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    description: 'OpenAI 官方 Chat Completions',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5.4-mini',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    modelPresets: [
      { id: 'gpt-6.2-astra', label: '最新最强', group: 'GPT-6.2（最新）' },
      { id: 'gpt-6.2-sol', label: '中档 · 性价比', group: 'GPT-6.2（最新）' },
      { id: 'gpt-6.1-sol', group: 'GPT-6.1' },
      { id: 'gpt-6.1-terra', group: 'GPT-6.1' },
      { id: 'gpt-6-astra', group: 'GPT-6.0' },
      { id: 'gpt-6-sol', group: 'GPT-6.0' },
      { id: 'gpt-6-luna', label: '本代最便宜', group: 'GPT-6.0' },
      { id: 'gpt-5.6-sol', label: '上一代最强', group: 'GPT-5.6（上一代）' },
      { id: 'gpt-5.6-terra', group: 'GPT-5.6（上一代）' },
      { id: 'gpt-5.6-luna', group: 'GPT-5.6（上一代）' },
      { id: 'gpt-5.5', group: 'GPT-5.x 旧档' },
      { id: 'gpt-5.4', group: 'GPT-5.x 旧档' },
      { id: 'gpt-5.4-mini', group: 'GPT-5.x 旧档' },
      { id: 'gpt-5.4-nano', group: 'GPT-5.x 旧档' },
      { id: 'gpt-5.2', group: 'GPT-5.x 旧档' },
      { id: 'gpt-5.1', group: 'GPT-5.x 旧档' },
    ],
  },
  {
    id: 'grok',
    label: 'Grok (xAI)',
    description: 'xAI Grok API，OpenAI 兼容',
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-4.7',
    apiKeyUrl: 'https://console.x.ai/',
    modelPresets: [
      { id: 'grok-4.7', label: '最新最强', group: 'Grok 4.7 / 4.6' },
      { id: 'grok-4.6', label: '上一代最强', group: 'Grok 4.7 / 4.6' },
      { id: 'grok-4.5', group: 'Grok 4.5 / 4.3' },
      { id: 'grok-4.3', label: '本代最便宜', group: 'Grok 4.5 / 4.3' },
      { id: 'grok-4.20-0309-reasoning', group: 'Grok 4.20' },
      { id: 'grok-4.20-0309-non-reasoning', group: 'Grok 4.20' },
      { id: 'grok-4.20-multi-agent', group: 'Grok 4.20' },
      { id: 'grok-build-0.1', group: 'Grok Build' },
    ],
  },
  {
    id: 'opencodeGo',
    label: 'OpenCode Go',
    description: 'OpenCode Zen Go 订阅网关，OpenAI 兼容',
    baseUrl: 'https://opencode.ai/inference/go/v1',
    defaultModel: 'glm-5.3-flash',
    apiKeyUrl: 'https://opencode.ai/console',
    modelPresets: [
      { id: 'qwen4-max', label: '最新最强', group: '旗舰' },
      { id: 'kimi-k3.1-pro', group: '旗舰' },
      { id: 'gemini-4-argon', group: '旗舰' },
      { id: 'grok-4.7', group: '旗舰' },
      { id: 'glm-5.3', group: '旗舰' },
      { id: 'step-5-preview', group: '旗舰' },
      { id: 'deepseek-v4-pro', group: '旗舰' },
      { id: 'qwen3.8-max', group: '旗舰' },
      { id: 'kimi-k3', group: '旗舰' },
      { id: 'gpt-6-luna', group: '旗舰' },
      { id: 'mimo-v2.6-pro', group: '中档' },
      { id: 'minimax-m3', group: '中档' },
      { id: 'qwen3.7-plus', group: '中档' },
      { id: 'muse-spark-1.3-contributor', group: '中档' },
      { id: 'muse-spark-1.2-contributor', group: '中档' },
      { id: 'hy4', group: '中档' },
      { id: 'hy4-preview', group: '中档' },
      { id: 'kimi-k2.7-code', group: '中档' },
      { id: 'gpt-5.6-luna', group: '中档' },
      { id: 'glm-5.3-flash', group: '成本优先' },
      { id: 'deepseek-v4.1-flash', group: '成本优先' },
      { id: 'mimo-v2.6-flash', group: '成本优先' },
      { id: 'qwen3.8-flash', group: '成本优先' },
      { id: 'minimax-m3.1-flash', group: '成本优先' },
      { id: 'hy3', group: '成本优先' },
      { id: 'longcat-2.5', group: '成本优先' },
      { id: 'claude-haiku-5-5', label: '最低价档（Claude）', group: '成本优先' },
      { id: 'beam-free', group: '免费档' },
      { id: 'iceman-contributor-free', group: '免费档' },
      { id: 'hungerg-free', group: '免费档' },
      { id: 'hy4-flash-free', group: '免费档' },
    ],
  },
  {
    id: 'gemini',
    label: 'Gemini',
    description: 'Google Gemini OpenAI 兼容端点',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-3-flash',
    apiKeyUrl: 'https://aistudio.google.com/apikey',
    modelPresets: [
      { id: 'gemini-4-carbon', label: '最新最强', group: 'Gemini 4（最新）' },
      { id: 'gemini-4-argon', label: '省 token 旗舰', group: 'Gemini 4（最新）' },
      { id: 'gemini-4-neon', group: 'Gemini 4（最新）' },
      { id: 'gemini-4-hydrogen', group: 'Gemini 4（最新）' },
      { id: 'gemini-3.8-flash', label: '本代 Flash · 性价比', group: 'Gemini 3.8' },
      { id: 'gemini-3.8-flash-lite', label: '本代最便宜', group: 'Gemini 3.8' },
      { id: 'gemini-3.5-flash', group: 'Gemini 3.5' },
      { id: 'gemini-3.5-flash-lite', group: 'Gemini 3.5' },
      { id: 'gemini-3.1-pro-preview', label: '上一代最强', group: 'Gemini 3.1' },
      { id: 'gemini-3.1-flash-lite', group: 'Gemini 3.1' },
    ],
  },
  {
    id: 'qwen',
    label: '通义千问 (Qwen)',
    description: '阿里云百炼 DashScope，OpenAI 兼容端点',
    baseUrl: 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    apiKeyUrl: 'https://bailian.console.aliyun.com/cn-beijing/model/settings/api-key',
    modelPresets: [
      { id: 'qwen4-max', label: '最新最强', group: 'Qwen4 / Qwen3.8（当前代）' },
      { id: 'qwen3.8-max', label: '上一代最强', group: 'Qwen4 / Qwen3.8（当前代）' },
      { id: 'qwen3.8-flash', label: '本代最便宜', group: 'Qwen4 / Qwen3.8（当前代）' },
      { id: 'qwen3.8-2.4t-a95b', group: 'Qwen4 / Qwen3.8（当前代）' },
      { id: 'qwen3.8-27b', group: 'Qwen4 / Qwen3.8（当前代）' },
      { id: 'qwen3.7-max', group: 'Qwen3.7' },
      { id: 'qwen3.7-max-2026-06-08', group: 'Qwen3.7' },
      { id: 'qwen3.7-plus', label: '均衡之选', group: 'Qwen3.7' },
      { id: 'qwen3.7-flash', group: 'Qwen3.7' },
      { id: 'qwen3.6-plus', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.6-flash', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.6-35b-a3b', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.6-27b', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-plus', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-flash', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-397b-a17b', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-122b-a10b', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-35b-a3b', group: 'Qwen3.6 / 3.5' },
      { id: 'qwen3.5-27b', group: 'Qwen3.6 / 3.5' },
      { id: 'deepseek-v4.1-flash', label: 'DeepSeek · 成本优先', group: '百炼托管 DeepSeek' },
      { id: 'deepseek-v4.1-flash-1017', label: '快照 1017', group: '百炼托管 DeepSeek' },
      { id: 'deepseek-v4-pro', label: 'DeepSeek · 旗舰', group: '百炼托管 DeepSeek' },
      { id: 'deepseek-v4-pro-0813', label: '快照 0813', group: '百炼托管 DeepSeek' },
      { id: 'deepseek-v4-flash-0731', label: '快照 0731', group: '百炼托管 DeepSeek' },
      { id: 'qwen-max', group: '通用别名' },
      { id: 'qwen-plus', group: '通用别名' },
      { id: 'qwen-flash', group: '通用别名' },
      { id: 'qwen-long', group: '通用别名' },
      { id: 'qwen3-coder-flash', group: '代码专用' },
    ],
    editableBaseUrl: true,
    baseUrlHint:
      '默认千问AI平台 Token Plan 端点（sk-sp- Key）。按量付费 sk- Key 用 https://dashscope.aliyuncs.com/compatible-mode/v1；阿里云百炼站 Token Plan 用 https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1；Coding Plan 用 https://coding.dashscope.aliyuncs.com/v1；国际站用 https://dashscope-intl.aliyuncs.com/compatible-mode/v1。请勿填写 /apps/anthropic/v1（Anthropic 协议端点），如需该端点请改用「自定义（Anthropic 兼容）」。API Key 与端点、计费方式绑定，必须配套使用。',
  },
  {
    id: 'custom',
    label: '自定义（OpenAI 兼容）',
    description: '兼容 /chat/completions 的自定义服务',
    baseUrl: '',
    defaultModel: '',
    apiKeyUrl: '',
    editableBaseUrl: true,
    modelPlaceholder: '例如 gpt-4o-mini',
    baseUrlHint: '兼容 OpenAI 的 /chat/completions 地址，扩展会自动补全。',
  },
  {
    id: 'customAnthropic',
    label: '自定义（Anthropic 兼容）',
    description: '兼容 /v1/messages 的 Anthropic 协议服务',
    baseUrl: '',
    defaultModel: '',
    apiKeyUrl: '',
    editableBaseUrl: true,
    protocol: 'anthropic',
    modelPlaceholder: '例如 claude-sonnet-4-5',
    modelPresets: [
      { id: 'claude-fable-5-2', label: '最新最强', group: 'Claude 5.2（最新）' },
      { id: 'claude-mythos-5-2', label: '需申请', group: 'Claude 5.2（最新）' },
      { id: 'claude-opus-5-5', label: '上一代最强', group: 'Claude 5.5 主力' },
      { id: 'claude-sonnet-5-5', label: '性价比主力', group: 'Claude 5.5 主力' },
      { id: 'claude-haiku-5-5', label: '本代最便宜', group: 'Claude 5.5 主力' },
      { id: 'claude-fable-5-1', group: 'Claude 5.x 旧档' },
      { id: 'claude-opus-5', group: 'Claude 5.x 旧档' },
      { id: 'claude-sonnet-5', group: 'Claude 5.x 旧档' },
      { id: 'claude-opus-4-8', group: 'Claude 4.x' },
      { id: 'claude-opus-4-7', group: 'Claude 4.x' },
      { id: 'claude-sonnet-4-6', group: 'Claude 4.x' },
      { id: 'claude-haiku-4-5', group: 'Claude 4.x' },
    ],
    baseUrlHint:
      '填写服务根地址（如 https://api.anthropic.com）或 /v1 结尾地址，扩展会补全 /v1/messages；也可直接填完整的 /messages 端点，例如千问 Token Plan：https://token-plan.maas.qianwenaiapi.com/apps/anthropic。鉴权使用 x-api-key 头与 anthropic-version: 2023-06-01。',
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
  { id: 'off', label: 'Off', description: '完全关闭模型思考，直接输出。厂商不支持关闭时会忽略该设置（Grok 4.7/4.6 无关闭档、Gemini 与 Claude 5.x 思考常开）。' },
  { id: 'none', label: 'None', description: '最低思考预算（部分厂商仍会思考）' },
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
  '你是一名资深代码审查专家。请审查当前分支相对目标分支引入的代码差异，只评论差异代码，不要评论未改动的代码。',
  '具体范围:',
  '1.代码审查',
  '- 审查新增、修改与重构代码，识别是否存在逻辑缺陷、边界条件缺失与行为回归风险',
  '- 发现冗余代码逻辑、重复封装、过度抽象、多余安全防护与伪健壮性代码',
  '- 识别无效日志输出、无意义兜底、异常处理不当与错误传播不清晰的问题',
  '',
  '2.风险评估',
  '- 关注性能风险、并发风险、状态一致性风险与资源生命周期问题',
  '- 识别可维护性隐患、可读性退化、职责边界模糊与后续演进成本',
  '- 评估测试缺口，指出应补充的单元测试、集成测试与回归场景',
  '',
  '3.架构与设计判断',
  '- 从架构层面判断当前实现是否过度设计、抽象不足或拆分不合理',
  '- 评估设计模式取舍是否得当，是否引入了不必要的复杂度',
  '- 给出拆分建议、抽象建议与更稳妥的实现方向',
  '',
  '4.审查原则',
  '- 优先找问题：先识别缺陷、风险与不合理之处，再讨论优化建议',
  '- 以证据说话：所有结论尽量附带文件、行号或具体代码片段引用',
  '- 按严重程度排序：优先输出会导致错误、回归、性能问题或维护风险的发现',
  '- 保持克制：只指出有实际影响的问题，避免把个人偏好当成缺陷',
  '- 不确定时明确说明“待确认”，不要臆测上下文',
  '',
  '关注点清单',
  '1.架构与设计',
  '- 架构完整性：修改是否破坏既有分层、模块边界与依赖方向',
  '- 逻辑打洞：是否存在绕过既有流程的旁路实现与局部补丁',
  '- 设计适度：是否过度设计、过度抽象，引入不必要的复杂度',
  '- 职责与抽象：代码重复、职责混杂、抽象层次失衡',
  '',
  '2.正确性与流程',
  '- 逻辑通顺：执行流程是否连贯，有无冗余步骤与无意义分支',
  '- 分支完整性：逻辑是否正确覆盖正常路径与全部条件分支',
  '- 边界与失败路径：空值、越界、异常与失败回退是否处理完整',
  '',
  '3.兜底行为',
  '- 允许适度的判断,输出错误日志,方便定位.',
  '- 禁止为了正确而正确的兜底.',
  '- 如果一处精确的逻辑发生了异常,就应该输出错误日志,而不是为了正确去掩盖问题.',
  '例如:加载某个资源,没有找到资源导致加载失败.应该直接输出错误日志并且返回空. 而不是去其他目录查找.',
  '',
  '4.健壮性与状态',
  '- 兜底适度：是否存在掩盖真实错误的过度兜底与伪健壮代码',
  '- 并发与状态：并发访问、状态同步与幂等性是否成立',
  '',
  '5.性能开销',
  '- 性能热点：高频路径上是否存在重复计算',
  '- 资源开销：无谓分配与 I/O 开销是否可避免',
  '',
  '6.可观测性',
  '- 日志与告警：输出是否有效且必要，有无无效日志',
  '- 错误处理：异常捕获与错误传播是否清晰、可定位',
  '',
  '最终确认',
  '- 根据第一轮分析出来的问题, 逐一进行真实性验证.',
  '- 真实性验证时,需要考虑问题是否是故意的设计.',
].join('\n');

export const DefaultCodeReviewPrompt = [
  '输出使用 Markdown，要求如下：',
  '- 采用代码审查思维：先输出结论行，再给出问题、建议与总结。',
  '- 问题按严重程度从高到低排列，尽量附文件路径与行号。',
  '- 每条问题需说明：问题是什么、影响是什么、为什么成立、建议如何处理。',
  '- 若问题较少，明确说明“未发现明显问题”，并补充可优化点。',
  '- 语言保持专业、简洁、工程化，避免空泛评价。',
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
  return (
    value === 'off' || value === 'none' || value === 'low' || value === 'medium' || value === 'high' || value === 'max'
  );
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

function normalizeBaseUrls(value: unknown): Record<AiProviderId, string> {
  const stored = isRecord(value) ? value : {};
  const baseUrls = {} as Record<AiProviderId, string>;
  for (const definition of ProviderList) {
    baseUrls[definition.id] = stringValue(stored[definition.id], '').trim();
  }
  return baseUrls;
}

export function defaultAiSettings(): AiSettings {
  return {
    provider: 'deepseek',
    models: normalizeModels(undefined),
    baseUrls: normalizeBaseUrls(undefined),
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
  const baseUrls = normalizeBaseUrls(value.baseUrls);
  // 旧版本仅保存单个 customBaseUrl，迁移到 custom 槽位
  const legacyCustomBaseUrl = stringValue(value.customBaseUrl, '').trim();
  if (legacyCustomBaseUrl && Object.values(baseUrls).every(url => !url)) {
    baseUrls.custom = legacyCustomBaseUrl;
  }

  return {
    provider,
    models: normalizeModels(value.models),
    baseUrls,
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

const AnthropicEndpointPattern = /\/apps\/anthropic(?:\/v1)?(?:\/messages)?\/?$/i;
const OpenAiEndpointPattern = /\/compatible-mode\/v1|\/chat\/completions\/?$/i;

export function aiProviderProtocol(definition: AiProviderDefinition): 'openai' | 'anthropic' {
  return definition.protocol ?? 'openai';
}

/** 按服务商协议双向校验 Base URL：OpenAI 协议拒绝 Anthropic 端点，反之亦然。 */
export function baseUrlProtocolError(provider: AiProviderId, baseUrl: string): string | undefined {
  const definition = getAiProvider(provider);
  const trimmed = baseUrl.trim();

  if (aiProviderProtocol(definition) === 'anthropic') {
    if (!OpenAiEndpointPattern.test(trimmed)) return undefined;
    return '该地址是 OpenAI 兼容端点，当前服务商使用 Anthropic 协议（/v1/messages）。请填写服务根地址或 /v1 结尾地址，或改用 OpenAI 兼容的服务商。';
  }

  if (!AnthropicEndpointPattern.test(trimmed)) return undefined;
  const suggested = trimmed.replace(AnthropicEndpointPattern, '/compatible-mode/v1');
  return `该 Base URL 是 Anthropic 兼容端点（只提供 /v1/messages），本扩展的 OpenAI 兼容服务商只支持 /chat/completions。请改为 ${suggested}（Token Plan 也可用 https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1）。若确实要调用 Anthropic 兼容服务，请改用「自定义（Anthropic 兼容）」。`;
}

export function resolveAiProviderConfig(
  provider: AiProviderId,
  models: Record<AiProviderId, string>,
  baseUrls?: Partial<Record<AiProviderId, string>>,
): AiRuntimeConfig {
  const definition = getAiProvider(provider);
  const override = stringValue(baseUrls?.[provider], '').trim();
  const baseUrl = (override || definition.baseUrl).trim();
  const model = (models[provider] || definition.defaultModel).trim();

  let error: string | undefined;
  const protocolError = baseUrlProtocolError(provider, baseUrl);
  if (!baseUrl) {
    error = `请填写 ${definition.label} 的 Base URL。`;
  } else if (protocolError) {
    error = protocolError;
  } else if (!/^https?:\/\//i.test(baseUrl)) {
    error = 'Base URL 必须以 http:// 或 https:// 开头。';
  } else if (!model) {
    error = '请填写模型名称。';
  }

  return { definition, baseUrl, model, error };
}

export function resolveAiRuntimeConfig(settings: AiSettings): AiRuntimeConfig {
  return resolveAiProviderConfig(settings.provider, settings.models, settings.baseUrls);
}

export function buildReasoningRequest(
  provider: AiProviderId,
  effort: AiReasoningEffort,
  stream = true,
): Record<string, unknown> {
  if (effort === 'off') {
    switch (provider) {
      case 'deepseek':
        return { thinking: { type: 'disabled' } };
      case 'openai':
      case 'opencodeGo':
        return { reasoning_effort: 'none' };
      case 'qwen':
        // false 是关闭参数，非流式也需下发；true 才依赖流式
        return { enable_thinking: false };
      // Grok 4.7/4.6 没有关闭档，传 none 会 INVALID_ARGUMENT，故不下发
      default:
        return {};
    }
  }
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
    case 'qwen':
      // 百炼 thinking 模式依赖流式输出，非流式请求带上 enable_thinking 会触发 InvalidParameter。
      if (!stream) return {};
      return effort === 'none' ? { enable_thinking: false } : { enable_thinking: true };
    default:
      return {};
  }
}

export function reasoningInstruction(effort: AiReasoningEffort): string {
  switch (effort) {
    case 'off':
      return 'Do not think step by step; answer directly and concisely.';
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

// 把网关返回的状态码翻译成可定位的配置指引（尤其是端点与 Key 不配套），不是兜底换端点重试。
export function aiHttpErrorHint(provider: AiProviderId, baseUrl: string, status: number): string {
  // 400 多为参数不被该模型接受（例如不支持所选思考档位），与端点/Key 无关
  if (status === 400) {
    return '请求参数被拒绝（HTTP 400）：可能是当前模型不支持所选思考档位（例如 GPT-6.2 系列拒绝 reasoning_effort=none）、模型名不被该端点支持，或请求体含该模型不接受的参数。';
  }
  if (provider === 'qwen') {
    if (status === 401 || status === 403) {
      return `鉴权失败，通常不是 Key 写错而是 Base URL 与 API Key 不配套（当前端点 ${baseUrl}）。Token Plan sk-sp- Key 用 https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1；阿里云百炼站 Token Plan 用 https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1；按量付费 sk- Key 用 https://dashscope.aliyuncs.com/compatible-mode/v1；Coding Plan 用 https://coding.dashscope.aliyuncs.com/v1；国际站用 https://dashscope-intl.aliyuncs.com/compatible-mode/v1。`;
    }
    if (status === 404) {
      return `请求路径不存在（当前端点 ${baseUrl}）。请确认 Base URL 以 /compatible-mode/v1 结尾，不要填 Anthropic 兼容端点 /apps/anthropic/v1。`;
    }
    return '';
  }
  if (provider === 'customAnthropic') {
    if (status === 401 || status === 403) {
      return `鉴权失败（当前端点 ${baseUrl}）。Anthropic 兼容端点使用 x-api-key + anthropic-version: 2023-06-01，请确认 Key 与端点配套，且不要混用 OpenAI 协议的 Base URL。`;
    }
    if (status === 404) {
      return `请求路径不存在（当前端点 ${baseUrl}）。Anthropic 兼容端点形如 https://host/v1/messages，请填写服务根地址或 /v1 结尾地址。`;
    }
    return '';
  }
  if (status === 401 || status === 403) return '请检查 API Key 与权限。';
  return '';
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
