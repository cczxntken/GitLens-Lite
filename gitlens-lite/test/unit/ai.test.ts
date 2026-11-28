import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import {
  aiHttpErrorHint,
  AiProviders,
  AiReasoningEfforts,
  baseUrlProtocolError,
  buildCommitPrompt,
  buildReasoningRequest,
  chatCompletionsUrl,
  defaultAiCodeReviewSettings,
  defaultAiReviewSettings,
  defaultAiSettings,
  getAiProvider,
  isAiReasoningEffort,
  normalizeAiCodeReviewSettings,
  normalizeAiReviewSettings,
  normalizeAiSettings,
  reasoningInstruction,
  resolveAiProviderConfig,
  resolveAiRuntimeConfig,
  type AiProviderId,
  type AiSettings,
} from '../../src/ai/providers';
import { anthropicBody } from '../../src/ai/anthropic';
import {
  buildCodeReviewPrompt,
  buildCommitReviewPrompt,
  codeReviewVerdictLabel,
  parseCodeReviewVerdict,
} from '../../src/ai/codeReview';
import { buildFollowUpPrompt, trimFollowUpQuestion } from '../../src/ai/followUp';
import { buildMergeReviewPrompt, parseMergeVerdict } from '../../src/ai/mergeAnalysis';
import {
  applyMergeResolutions,
  buildMergeCommitPrompt,
  buildMergeResolutionPrompt,
  normalizeMergeCommitMessage,
  parseMergeConflictFile,
  parseMergeResolutionResponse,
} from '../../src/ai/mergeResolution';
import { AiGenerationError } from '../../src/ai/errors';
import { streamAiChat } from '../../src/services/aiChat';
import { AiCommitMessageService } from '../../src/services/aiCommitMessage';
import { AiCodeReviewService } from '../../src/services/aiCodeReview';
import { AiFollowUpService } from '../../src/services/aiFollowUp';
import { AiMergeAnalysisService } from '../../src/services/aiMergeAnalysis';
import { AiMergeResolverService } from '../../src/services/aiMergeResolver';
import type { GitCodeReviewContext, GitCommitReviewContext, GitMergeAnalysisContext } from '../../src/git/models';
import { AiSettingsService } from '../../src/services/aiSettings';
import type { ExtensionContext } from 'vscode';

const staged = {
  files: ['src/ai.ts'],
  stat: ' src/ai.ts | 2 ++',
  patch: 'diff --git a/src/ai.ts b/src/ai.ts\n+export const value = 1;',
  branch: 'main',
};

function customSettings(baseUrl: string): AiSettings {
  const settings = normalizeAiSettings(undefined);
  settings.provider = 'custom';
  settings.baseUrls.custom = baseUrl;
  settings.models.custom = 'test-model';
  settings.language = 'zh-CN';
  return settings;
}

function anthropicSettings(baseUrl: string): AiSettings {
  const settings = normalizeAiSettings(undefined);
  settings.provider = 'customAnthropic';
  settings.baseUrls.customAnthropic = baseUrl;
  settings.models.customAnthropic = 'claude-sonnet-4-5';
  settings.language = 'zh-CN';
  return settings;
}

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  // 关闭 keep-alive：临时端口会被后续用例复用，池化连接命中已关闭的 socket 会让 fetch 偶发 ECONNRESET
  const server = createServer((request, response) => {
    response.setHeader('Connection', 'close');
    handler(request, response);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address == null || typeof address === 'string') throw new Error('无法获取测试端口');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

test('normalizeAiSettings 提供默认厂商、模型、格式与思考程度', () => {
  const settings = normalizeAiSettings(undefined);
  assert.equal(settings.provider, 'deepseek');
  assert.equal(settings.models.deepseek, 'deepseek-flash');
  assert.equal(settings.models.openai, 'gpt-5.4-mini');
  assert.equal(settings.format, 'conventional');
  assert.equal(settings.language, 'zh-CN');
  assert.equal(settings.reasoningEffort, 'medium');
});

test('通义千问使用 Token Plan 默认端点与默认模型', () => {
  assert.equal(defaultAiSettings().models.qwen, 'qwen-plus');

  const qwen = getAiProvider('qwen');
  assert.equal(qwen.baseUrl, 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1');
  assert.equal(qwen.editableBaseUrl, true);

  const models = defaultAiSettings().models;
  const fallback = resolveAiProviderConfig('qwen', models, {});
  assert.equal(fallback.error, undefined);
  assert.equal(fallback.baseUrl, 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1');
  assert.equal(fallback.model, 'qwen-plus');

  const override = resolveAiProviderConfig('qwen', models, {
    qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
  });
  assert.equal(override.error, undefined);
  assert.equal(override.baseUrl, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
});

test('baseUrls 缺省时覆盖全部厂商且为空字符串', () => {
  const settings = normalizeAiSettings({});
  const ids = Object.keys(settings.baseUrls) as AiProviderId[];
  assert.equal(ids.length, 8);
  for (const id of ids) {
    assert.equal(settings.baseUrls[id], '');
  }
  assert.equal(settings.baseUrls.qwen, '');
  assert.equal(settings.baseUrls.custom, '');
  assert.equal(settings.baseUrls.customAnthropic, '');
});

test('旧版 customBaseUrl 迁移到 custom 槽位且保持原值', () => {
  const settings = normalizeAiSettings({ customBaseUrl: 'https://x.example.com/v1' });
  assert.equal(settings.baseUrls.custom, 'https://x.example.com/v1');
  assert.equal(settings.baseUrls.qwen, '');

  const untouched = normalizeAiSettings({
    customBaseUrl: 'https://legacy.example.com/v1',
    baseUrls: { qwen: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
  });
  assert.equal(untouched.baseUrls.custom, '');
  assert.equal(untouched.baseUrls.qwen, 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1');
});

test('合并分析设置与审核规范默认值', () => {
  const review = defaultAiReviewSettings();
  assert.equal(review.provider, 'deepseek');
  assert.equal(review.reasoningEffort, 'medium');
  assert.match(review.rules, /结论：安全/);
  const normalized = normalizeAiReviewSettings({
    provider: 'openai',
    models: { openai: 'review-model' },
    rules: '自定义规则',
    reasoningEffort: 'high',
  });
  assert.equal(normalized.provider, 'openai');
  assert.equal(normalized.models.openai, 'review-model');
  assert.equal(normalized.rules, '自定义规则');
  assert.equal(normalized.reasoningEffort, 'high');
});

test('代码评审设置与合并审核设置相互独立', () => {
  const review = defaultAiCodeReviewSettings();
  assert.equal(review.provider, 'deepseek');
  assert.equal(review.reasoningEffort, 'high');
  assert.match(review.rules, /逻辑缺陷/);
  assert.match(review.prompt, /未发现明显问题/);
  assert.doesNotMatch(review.rules, /5\.输出要求/);

  const mergeReview = defaultAiReviewSettings();
  assert.notEqual(review.rules, mergeReview.rules);
  assert.notEqual(review.prompt, mergeReview.rules);

  const normalized = normalizeAiCodeReviewSettings({
    provider: 'openai',
    models: { openai: 'code-review-model' },
    rules: '自定义评审规则',
    prompt: '自定义评审提示词',
    language: 'en',
    reasoningEffort: 'max',
  });
  assert.equal(normalized.provider, 'openai');
  assert.equal(normalized.models.openai, 'code-review-model');
  assert.equal(normalized.rules, '自定义评审规则');
  assert.equal(normalized.prompt, '自定义评审提示词');
  assert.equal(normalized.language, 'en');
  assert.equal(normalized.reasoningEffort, 'max');
  assert.equal(normalized.models.deepseek, review.models.deepseek);
});

test('代码评审提示词包含规则、提示词、文件与差异', () => {
  const settings = defaultAiCodeReviewSettings();
  settings.rules = '重点检查并发与资源释放。';
  settings.prompt = '只输出高优先级问题。';
  const context: GitCodeReviewContext = {
    targetBranch: 'main',
    sourceBranch: 'feature',
    mergeBase: 'b'.repeat(40),
    ahead: 2,
    behind: 1,
    commits: [],
    files: [
      { path: 'src/new.ts', status: 'added', additions: 12, deletions: 0, binary: false },
      { path: 'src/old.ts', oldPath: 'src/legacy.ts', status: 'renamed', additions: 3, deletions: 4, binary: false },
    ],
    diffStat: ' src/new.ts | 12 ++++++++++++',
    diff: '+export const value = 1;',
    workingTreeChanges: 1,
  };
  const prompt = buildCodeReviewPrompt(settings, 'high', context);
  assert.match(prompt.system, /重点检查并发与资源释放/);
  assert.match(prompt.system, /只输出高优先级问题/);
  assert.match(prompt.system, /结论：通过/);
  assert.match(prompt.system, /current branch \(source\)/);
  assert.match(prompt.system, /Reason deeply/);
  assert.match(prompt.user, /Target branch \(selected, merge destination\): main/);
  assert.match(prompt.user, /Source branch \(current branch to merge into target\): feature/);
  assert.match(prompt.user, /A src\/new\.ts/);
  assert.match(prompt.user, /R src\/legacy\.ts → src\/old\.ts/);
  assert.match(prompt.user, /Source commits not in target \(ahead\): 2/);
  assert.match(prompt.user, /\+export const value = 1;/);
});

test('提交评审提示词包含提交、父提交、文件与差异', () => {
  const settings = defaultAiCodeReviewSettings();
  settings.rules = '重点检查错误处理。';
  settings.prompt = '只输出阻断性问题。';
  const context: GitCommitReviewContext = {
    sha: 'c'.repeat(40),
    shortSha: 'ccccccc',
    subject: 'fix: 处理空值',
    message: 'fix: 处理空值\n\n补充边界判断。',
    author: 'Test User',
    authorEmail: 'test@example.com',
    authorDate: new Date('2026-11-10T12:00:00Z'),
    parents: ['b'.repeat(40)],
    files: [
      { path: 'src/a.ts', status: 'modified', additions: 3, deletions: 2, binary: false },
      { path: 'logo.png', status: 'added', additions: 0, deletions: 0, binary: true },
    ],
    diffStat: ' src/a.ts | 5 +++--',
    diff: '+const value = 1;',
  };
  const prompt = buildCommitReviewPrompt(settings, 'high', context);
  assert.match(prompt.system, /single Git commit/);
  assert.match(prompt.system, /重点检查错误处理/);
  assert.match(prompt.system, /只输出阻断性问题/);
  assert.match(prompt.system, /结论：通过/);
  assert.match(prompt.system, /Reason deeply/);
  assert.match(prompt.user, new RegExp(`Commit: ${context.sha}`));
  assert.match(prompt.user, /Subject: fix: 处理空值/);
  assert.match(prompt.user, /Test User <test@example\.com>/);
  assert.match(prompt.user, /Review base: first parent b{40}/);
  assert.match(prompt.user, /Merge commit: no/);
  assert.match(prompt.user, /M src\/a\.ts \(\+3 -2\)/);
  assert.match(prompt.user, /A logo\.png \(binary\)/);
  assert.match(prompt.user, /\+const value = 1;/);
});

test('根提交与合并提交使用不同的评审基线', () => {
  const settings = defaultAiCodeReviewSettings();
  const base: GitCommitReviewContext = {
    sha: 'c'.repeat(40),
    shortSha: 'ccccccc',
    subject: 'fix: 处理空值',
    message: 'fix: 处理空值',
    author: 'Test User',
    authorEmail: 'test@example.com',
    authorDate: new Date('2026-11-10T12:00:00Z'),
    parents: [],
    files: [{ path: 'src/a.ts', status: 'added', additions: 1, deletions: 0, binary: false }],
    diffStat: ' src/a.ts | 1 +',
    diff: '+const value = 1;',
  };

  const rootPrompt = buildCommitReviewPrompt(settings, 'medium', base);
  assert.match(rootPrompt.system, /empty tree for a root commit/);
  assert.match(rootPrompt.user, /Parents: \(root commit\)/);
  assert.match(rootPrompt.user, /Review base: root commit \(compared with the empty tree\)/);

  const mergePrompt = buildCommitReviewPrompt(settings, 'medium', {
    ...base,
    parents: ['b'.repeat(40), 'd'.repeat(40)],
  });
  assert.match(mergePrompt.system, /merge commit reviewed against its first parent/);
  assert.match(mergePrompt.user, /Review base: first parent b{40}/);
  assert.match(mergePrompt.user, new RegExp(`Parents: b{40}, d{40}`));
  assert.match(mergePrompt.user, /Merge commit: yes/);
});

test('代码评审结论解析与标签', () => {
  assert.equal(parseCodeReviewVerdict('结论：通过\n## 变更概览'), 'pass');
  assert.equal(parseCodeReviewVerdict('**结论**：需修改'), 'changes');
  assert.equal(parseCodeReviewVerdict('结论：高风险'), 'risky');
  assert.equal(parseCodeReviewVerdict('结论：不通过'), 'risky');
  assert.equal(parseCodeReviewVerdict('Verdict: changes requested'), 'changes');
  assert.equal(parseCodeReviewVerdict('conclusion: PASS'), 'pass');
  assert.equal(parseCodeReviewVerdict('没有结论行'), undefined);
  assert.equal(codeReviewVerdictLabel('pass'), '通过');
  assert.equal(codeReviewVerdictLabel('changes'), '需修改');
  assert.equal(codeReviewVerdictLabel('risky'), '高风险');
});

test('Anthropic 兼容端点被识别并给出 OpenAI 兼容端点建议', () => {
  const anthropic = baseUrlProtocolError('qwen', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1');
  assert.ok(anthropic != null);
  assert.match(anthropic!, /https:\/\/token-plan\.maas\.qianwenaiapi\.com\/compatible-mode\/v1/);
  assert.match(anthropic!, /Anthropic 兼容端点/);
  assert.match(anthropic!, /自定义（Anthropic 兼容）/);

  assert.ok(baseUrlProtocolError('qwen', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic') != null);
  assert.ok(
    baseUrlProtocolError('qwen', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1/messages') != null,
  );
  assert.ok(baseUrlProtocolError('custom', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1') != null);
  assert.equal(
    baseUrlProtocolError('qwen', 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1'),
    undefined,
  );
  assert.equal(baseUrlProtocolError('qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1'), undefined);
});

test('Anthropic 协议服务商反向拒绝 OpenAI 兼容端点', () => {
  const conflict = baseUrlProtocolError('customAnthropic', 'https://x.example.com/compatible-mode/v1');
  assert.ok(conflict != null);
  assert.match(conflict!, /OpenAI 兼容端点/);
  assert.match(conflict!, /\/v1\/messages/);

  assert.ok(baseUrlProtocolError('customAnthropic', 'https://x.example.com/v1/chat/completions') != null);
  assert.equal(baseUrlProtocolError('customAnthropic', 'https://api.anthropic.com'), undefined);
  assert.equal(
    baseUrlProtocolError('customAnthropic', 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic'),
    undefined,
  );
});

test('resolveAiProviderConfig 拦截 Anthropic 兼容端点且不再发请求', () => {
  const models = defaultAiSettings().models;
  const config = resolveAiProviderConfig('qwen', models, {
    qwen: 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1',
  });
  assert.ok(config.error != null);
  assert.match(config.error!, /Anthropic 兼容端点/);
  assert.match(config.error!, /https:\/\/token-plan\.maas\.qianwenaiapi\.com\/compatible-mode\/v1/);
});

test('HTTP 错误提示按厂商与状态码给出端点诊断', () => {
  const baseUrl = 'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1';
  const unauthorized = aiHttpErrorHint('qwen', baseUrl, 401);
  assert.ok(unauthorized.includes(baseUrl));
  assert.match(unauthorized, /token-plan/);
  assert.match(aiHttpErrorHint('qwen', baseUrl, 403), /按量付费 sk- Key/);

  const notFound = aiHttpErrorHint('qwen', baseUrl, 404);
  assert.ok(notFound.includes(baseUrl));
  assert.match(notFound, /compatible-mode\/v1/);

  assert.equal(aiHttpErrorHint('qwen', baseUrl, 500), '');
  assert.equal(aiHttpErrorHint('openai', baseUrl, 401), '请检查 API Key 与权限。');
  assert.equal(aiHttpErrorHint('openai', baseUrl, 500), '');
});

test('Anthropic 协议服务商的 HTTP 错误提示指向 x-api-key 与 /v1/messages', () => {
  const baseUrl = 'https://api.anthropic.com';
  const unauthorized = aiHttpErrorHint('customAnthropic', baseUrl, 401);
  assert.ok(unauthorized.includes(baseUrl));
  assert.match(unauthorized, /x-api-key/);
  assert.match(unauthorized, /anthropic-version: 2023-06-01/);
  assert.equal(aiHttpErrorHint('customAnthropic', baseUrl, 403), unauthorized);

  const notFound = aiHttpErrorHint('customAnthropic', baseUrl, 404);
  assert.ok(notFound.includes(baseUrl));
  assert.match(notFound, /\/v1\/messages/);

  assert.equal(aiHttpErrorHint('customAnthropic', baseUrl, 500), '');
});

test('思考程度映射到厂商参数', () => {
  assert.deepEqual(buildReasoningRequest('deepseek', 'none'), { thinking: { type: 'disabled' } });
  assert.deepEqual(buildReasoningRequest('deepseek', 'high'), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'high',
  });
  assert.deepEqual(buildReasoningRequest('openai', 'max'), { reasoning_effort: 'xhigh' });
  assert.deepEqual(buildReasoningRequest('grok', 'none'), { reasoning_effort: 'low' });
  assert.deepEqual(buildReasoningRequest('qwen', 'none'), { enable_thinking: false });
  assert.deepEqual(buildReasoningRequest('qwen', 'high'), { enable_thinking: true });
  assert.deepEqual(buildReasoningRequest('qwen', 'high', true), { enable_thinking: true });
  // 非流式请求（提交信息）不带 enable_thinking，避免百炼 400 InvalidParameter
  assert.deepEqual(buildReasoningRequest('qwen', 'high', false), {});
  assert.deepEqual(buildReasoningRequest('qwen', 'none', false), {});
  assert.deepEqual(buildReasoningRequest('custom', 'high'), {});
});

test('思考程度 Off 档关闭厂商思考参数', () => {
  assert.equal(isAiReasoningEffort('off'), true);
  assert.equal(AiReasoningEfforts[0]?.id, 'off');

  assert.deepEqual(buildReasoningRequest('deepseek', 'off'), { thinking: { type: 'disabled' } });
  assert.deepEqual(buildReasoningRequest('openai', 'off'), { reasoning_effort: 'none' });
  assert.deepEqual(buildReasoningRequest('opencodeGo', 'off'), { reasoning_effort: 'none' });
  assert.deepEqual(buildReasoningRequest('qwen', 'off', true), { enable_thinking: false });
  // Off 是关闭参数，非流式也必须下发，否则非流式请求（提交信息、合并解决）等于没关思考
  assert.deepEqual(buildReasoningRequest('qwen', 'off', false), { enable_thinking: false });
  // Grok 无关闭档，Gemini/custom 走默认空参数，均不下发思考开关
  assert.deepEqual(buildReasoningRequest('grok', 'off'), {});
  assert.deepEqual(buildReasoningRequest('gemini', 'off'), {});

  assert.ok(reasoningInstruction('off').length > 0);
  assert.notEqual(reasoningInstruction('off'), reasoningInstruction('none'));
});

test('思考程度 Off 档可保存且不回落默认值', () => {
  assert.equal(normalizeAiSettings({ reasoningEffort: 'off' }).reasoningEffort, 'off');
  assert.equal(normalizeAiReviewSettings({ reasoningEffort: 'off' }).reasoningEffort, 'off');
  assert.equal(normalizeAiCodeReviewSettings({ reasoningEffort: 'off' }).reasoningEffort, 'off');
  assert.equal(normalizeAiSettings({ reasoningEffort: 'bogus' }).reasoningEffort, 'medium');
});

test('Anthropic 协议在 Off 档不下发 thinking', () => {
  const body = anthropicBody({
    model: 'claude-sonnet-4-5',
    system: 'system prompt',
    user: 'user prompt',
    effort: 'off',
    stream: true,
  });
  assert.equal('thinking' in body, false);
  assert.equal(body.max_tokens, 8192);
});

test('HTTP 400 提示指向思考档位与模型参数兼容性', () => {
  const hint = aiHttpErrorHint('openai', 'https://api.openai.com/v1', 400);
  assert.match(hint, /400/);
  assert.match(hint, /思考档位/);
  assert.match(aiHttpErrorHint('grok', 'https://api.x.ai/v1', 400), /思考档位/);
  // 400 分支不得覆盖既有鉴权诊断
  assert.match(aiHttpErrorHint('qwen', 'https://dashscope.aliyuncs.com/compatible-mode/v1', 401), /按量付费 sk- Key/);
});

test('合并分析提示词与结论解析', () => {
  const review = defaultAiReviewSettings();
  review.rules = '重点检查资源加载。';
  const context: GitMergeAnalysisContext = {
    targetBranch: 'main',
    sourceBranch: 'feature',
    mergeBase: 'a'.repeat(40),
    ahead: 2,
    behind: 1,
    conflicts: ['src/a.ts'],
    sourceCommits: [],
    sourceDiffStat: ' src/a.ts | 2 ++',
    targetDiffStat: '',
    sourceDiff: '+changed',
    workingTreeChanges: 0,
  };
  const prompt = buildMergeReviewPrompt(review, 'high', context);
  assert.match(prompt.system, /重点检查资源加载/);
  assert.match(prompt.system, /current branch \(source\)/);
  assert.match(prompt.system, /逻辑思维|Reason deeply|verify/i);
  assert.match(prompt.user, /Target branch \(selected, merge destination\): main/);
  assert.match(prompt.user, /Source branch \(current branch to merge into target\): feature/);
  assert.match(prompt.user, /src\/a\.ts/);
  assert.match(prompt.user, /ahead: 2|Source commits not in target \(ahead\): 2/);
  assert.equal(parseMergeVerdict('结论：安全\n## 冲突分析'), 'safe');
  assert.equal(parseMergeVerdict('**结论**：需注意'), 'caution');
  assert.equal(parseMergeVerdict('ConclUsion: risky'), 'risky');
});

test('resolveAiRuntimeConfig 校验自定义 Base URL', () => {
  const invalid = customSettings('');
  assert.match(resolveAiRuntimeConfig(invalid).error ?? '', /自定义（OpenAI 兼容）/);

  const valid = customSettings('https://example.com/v1');
  const config = resolveAiRuntimeConfig(valid);
  assert.equal(config.error, undefined);
  assert.equal(config.baseUrl, 'https://example.com/v1');
  assert.equal(config.model, 'test-model');
});

test('chatCompletionsUrl 兼容 base URL 与完整端点', () => {
  assert.equal(chatCompletionsUrl('https://api.openai.com/v1'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(chatCompletionsUrl('https://api.openai.com/v1/'), 'https://api.openai.com/v1/chat/completions');
  assert.equal(
    chatCompletionsUrl('http://localhost:1234/v1/chat/completions'),
    'http://localhost:1234/v1/chat/completions',
  );
});

test('buildCommitPrompt 包含语言、格式与暂存差异', () => {
  const settings = customSettings('https://example.com/v1');
  const prompt = buildCommitPrompt(settings, staged);
  assert.match(prompt.system, /Simplified Chinese/);
  assert.match(prompt.system, /Conventional Commits/);
  assert.match(prompt.user, /src\/ai\.ts/);
  assert.match(prompt.user, /Current branch: main/);
  assert.match(prompt.user, /\+export const value/);
});

test('AiCommitMessageService 解析 OpenAI 兼容响应并清理代码围栏', async () => {
  let authorization = '';
  let body: { model?: string; messages?: Array<{ role: string; content: string }> } | undefined;
  const server = await listen((request, response) => {
    authorization = String(request.headers.authorization ?? '');
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          choices: [{ message: { content: '```text\nfeat(ai): 生成提交信息\n\n- 新增设置页面\n```' } }],
        }),
      );
    });
  });

  try {
    const settings = customSettings(server.baseUrl);
    const config = resolveAiRuntimeConfig(settings);
    const service = new AiCommitMessageService();
    const message = await service.generate(settings, config, 'test-key', staged);
    assert.equal(message, 'feat(ai): 生成提交信息\n\n- 新增设置页面');
    assert.equal(authorization, 'Bearer test-key');
    assert.equal(body?.model, 'test-model');
    assert.equal(body?.messages?.[0]?.role, 'system');
  } finally {
    await server.close();
  }
});

test('AiCodeReviewService 流式返回评审报告与思考过程', async () => {
  let body: { model?: string; stream?: boolean } | undefined;
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '先看差异文件。' } }] })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '结论：需修改\n## 问题清单\n' } }] })}\n\n`,
      );
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '发现一处边界问题。' } }] })}\n\n`,
      );
      response.end('data: [DONE]\n\n');
    });
  });

  try {
    const review = defaultAiCodeReviewSettings();
    review.provider = 'custom';
    review.models.custom = 'code-review-model';
    const config = resolveAiProviderConfig('custom', review.models, { custom: server.baseUrl });
    const context: GitCodeReviewContext = {
      targetBranch: 'main',
      sourceBranch: 'feature',
      mergeBase: 'b'.repeat(40),
      ahead: 1,
      behind: 0,
      commits: [],
      files: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 0, binary: false }],
      diffStat: ' src/a.ts | 1 +',
      diff: '+changed',
      workingTreeChanges: 0,
    };
    const chunks: string[] = [];
    const reasoningChunks: string[] = [];
    const service = new AiCodeReviewService();
    const result = await service.review(review, config, 'test-key', context, {
      onChunk: text => chunks.push(text),
      onReasoning: text => reasoningChunks.push(text),
    });
    assert.equal(result, '结论：需修改\n## 问题清单\n发现一处边界问题。');
    assert.equal(chunks.join(''), result);
    assert.equal(reasoningChunks.join(''), '先看差异文件。');
    assert.equal(body?.model, 'code-review-model');
    assert.equal(body?.stream, true);
  } finally {
    await server.close();
  }
});

test('AiCodeReviewService 评审单个提交并返回报告', async () => {
  let body: { model?: string; stream?: boolean } | undefined;
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(
        `data: ${JSON.stringify({ choices: [{ delta: { content: '结论：通过\n## 提交评审\n改动合理。' } }] })}\n\n`,
      );
      response.end('data: [DONE]\n\n');
    });
  });

  try {
    const review = defaultAiCodeReviewSettings();
    review.provider = 'custom';
    review.models.custom = 'commit-review-model';
    const config = resolveAiProviderConfig('custom', review.models, { custom: server.baseUrl });
    const context: GitCommitReviewContext = {
      sha: 'c'.repeat(40),
      shortSha: 'ccccccc',
      subject: 'fix: 处理空值',
      message: 'fix: 处理空值',
      author: 'Test User',
      authorEmail: 'test@example.com',
      authorDate: new Date('2026-11-10T12:00:00Z'),
      parents: ['b'.repeat(40)],
      files: [{ path: 'src/a.ts', status: 'modified', additions: 1, deletions: 1, binary: false }],
      diffStat: ' src/a.ts | 2 +-',
      diff: '-old\n+new',
    };
    const chunks: string[] = [];
    const service = new AiCodeReviewService();
    const result = await service.reviewCommit(review, config, 'test-key', context, {
      onChunk: text => chunks.push(text),
      onReasoning: () => undefined,
    });
    assert.equal(result, '结论：通过\n## 提交评审\n改动合理。');
    assert.equal(chunks.join(''), result);
    assert.equal(body?.model, 'commit-review-model');
    assert.equal(body?.stream, true);
  } finally {
    await server.close();
  }
});

test('AiMergeAnalysisService 解析流式分析内容与思考过程', async () => {
  const server = await listen((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: '先检查冲突文件。' } }] })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: '结论：需注意\n## 冲突分析\n' } }] })}\n\n`,
    );
    response.write(
      `data: ${JSON.stringify({ choices: [{ delta: { content: '需要先解决 src/a.ts。' } }] })}\n\n`,
    );
    response.end('data: [DONE]\n\n');
  });

  try {
    const review = defaultAiReviewSettings();
    review.provider = 'custom';
    review.models.custom = 'review-model';
    const config = resolveAiProviderConfig('custom', review.models, { custom: server.baseUrl });
    const context: GitMergeAnalysisContext = {
      targetBranch: 'main',
      sourceBranch: 'feature',
      mergeBase: 'a'.repeat(40),
      ahead: 1,
      behind: 1,
      conflicts: ['src/a.ts'],
      sourceCommits: [],
      sourceDiffStat: ' src/a.ts | 1 +',
      targetDiffStat: '',
      sourceDiff: '+changed',
      workingTreeChanges: 0,
    };
    const chunks: string[] = [];
    const reasoningChunks: string[] = [];
    const service = new AiMergeAnalysisService();
    const result = await service.analyze(review, 'high', config, 'test-key', context, {
      onChunk: text => chunks.push(text),
      onReasoning: text => reasoningChunks.push(text),
    });
    assert.equal(result, '结论：需注意\n## 冲突分析\n需要先解决 src/a.ts。');
    assert.equal(chunks.join(''), result);
    assert.equal(reasoningChunks.join(''), '先检查冲突文件。');
  } finally {
    await server.close();
  }
});

test('AiSettingsService 把 API Key 存入 SecretStorage 而不是 globalState', async () => {
  const secrets = new Map<string, string>();
  const state = new Map<string, unknown>();
  const context = {
    globalState: {
      get: (key: string) => state.get(key),
      update: async (key: string, value: unknown) => {
        state.set(key, value);
      },
    },
    secrets: {
      get: async (key: string) => secrets.get(key),
      store: async (key: string, value: string) => {
        secrets.set(key, value);
      },
      delete: async (key: string) => {
        secrets.delete(key);
      },
    },
  } as unknown as ExtensionContext;

  const service = new AiSettingsService(context);
  await service.setApiKey('deepseek', 'sk-test-secret');
  assert.equal(await service.getApiKey('deepseek'), 'sk-test-secret');
  assert.equal(secrets.get('gitlens-lite.ai.apiKey.deepseek'), 'sk-test-secret');
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-test-secret'));

  const saved = await service.saveSettings(customSettings('https://example.com/v1'));
  assert.equal(saved.provider, 'custom');
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-test-secret'));

  const codeReviewSettings = normalizeAiCodeReviewSettings(undefined);
  codeReviewSettings.provider = 'custom';
  codeReviewSettings.models.custom = 'code-review-model';
  codeReviewSettings.rules = '评审规则 X';
  codeReviewSettings.prompt = '评审提示词 Y';
  codeReviewSettings.reasoningEffort = 'max';
  await service.saveCodeReviewSettings(codeReviewSettings);

  const storedCodeReview = service.getCodeReviewSettings();
  assert.equal(storedCodeReview.rules, '评审规则 X');
  assert.equal(storedCodeReview.prompt, '评审提示词 Y');
  assert.equal(storedCodeReview.reasoningEffort, 'max');
  assert.equal(storedCodeReview.provider, 'custom');
  const codeReviewConfig = service.getCodeReviewRuntimeConfig(storedCodeReview);
  assert.equal(codeReviewConfig.error, undefined);
  assert.equal(codeReviewConfig.model, 'code-review-model');
  // 代码评审设置与合并审核设置彼此独立
  assert.notEqual(service.getReviewSettings().rules, storedCodeReview.rules);
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-test-secret'));

  await service.deleteApiKey('deepseek');
  assert.equal(await service.getApiKey('deepseek'), undefined);
  assert.equal(secrets.has('gitlens-lite.ai.apiKey.deepseek'), false);
});

test('AiCommitMessageService 将 HTTP 错误转换为可读异常', async () => {
  const server = await listen((_request, response) => {
    response.writeHead(401, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ error: { message: 'invalid api key' } }));
  });

  try {
    const settings = customSettings(server.baseUrl);
    const config = resolveAiRuntimeConfig(settings);
    const service = new AiCommitMessageService();
    await assert.rejects(
      () => service.generate(settings, config, 'bad-key', staged),
      (error: unknown) => error instanceof AiGenerationError && error.kind === 'request' && /invalid api key/.test(error.message),
    );
  } finally {
    await server.close();
  }
});

test('Anthropic 兼容端点在配置阶段被拦截，不发起 HTTP 请求', async () => {
  let hits = 0;
  const server = await listen((_request, response) => {
    hits += 1;
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
  });

  try {
    const settings = normalizeAiSettings(undefined);
    settings.provider = 'qwen';
    settings.baseUrls.qwen = `${server.baseUrl}/apps/anthropic/v1`;
    const config = resolveAiRuntimeConfig(settings);
    assert.match(config.error ?? '', /Anthropic 兼容端点/);

    const service = new AiCommitMessageService();
    await assert.rejects(
      () => service.generate(settings, config, 'sk-test', staged),
      (error: unknown) => error instanceof AiGenerationError && error.kind === 'config',
    );
    assert.equal(hits, 0);
  } finally {
    await server.close();
  }
});

test('解析并应用标准冲突块', () => {
  const text = 'line a\n<<<<<<< HEAD\nours 1\n=======\ntheirs 1\n>>>>>>> feature\nline b\n';
  const parsed = parseMergeConflictFile(text);
  assert.ok(parsed != null);
  assert.equal(parsed!.blocks.length, 1);
  assert.equal(parsed!.blocks[0]!.ours, 'ours 1');
  assert.equal(parsed!.blocks[0]!.theirs, 'theirs 1');
  assert.equal(parsed!.blocks[0]!.base, undefined);
  assert.equal(parsed!.blocks[0]!.contextBefore, 'line a');
  assert.equal(parsed!.blocks[0]!.contextAfter, 'line b\n');

  const merged = applyMergeResolutions(parsed!, ['ours 1\ntheirs 1']);
  assert.equal(merged, 'line a\nours 1\ntheirs 1\nline b\n');
});

test('解析 diff3 冲突块并保留 base 内容', () => {
  const text =
    'x\n<<<<<<< HEAD\nours\n||||||| base\nancestor\n=======\ntheirs\n>>>>>>> feature\ny\n';
  const parsed = parseMergeConflictFile(text);
  assert.ok(parsed != null);
  assert.equal(parsed!.blocks.length, 1);
  assert.equal(parsed!.blocks[0]!.base, 'ancestor');
  assert.equal(applyMergeResolutions(parsed!, ['merged']), 'x\nmerged\ny\n');
});

test('CRLF 冲突文件按原始换行符写回', () => {
  const text = 'a\r\n<<<<<<< HEAD\r\nours\r\n=======\r\ntheirs\r\n>>>>>>> f\r\nb\r\n';
  const parsed = parseMergeConflictFile(text);
  assert.ok(parsed != null);
  assert.equal(parsed!.eol, '\r\n');
  assert.equal(applyMergeResolutions(parsed!, ['merged']), 'a\r\nmerged\r\nb\r\n');
});

test('多冲突块与非法结果校验', () => {
  const text =
    '<<<<<<< HEAD\none\n=======\ntwo\n>>>>>>> f\nmiddle\n<<<<<<< HEAD\nthree\n=======\nfour\n>>>>>>> f\n';
  const parsed = parseMergeConflictFile(text);
  assert.ok(parsed != null);
  assert.equal(parsed!.blocks.length, 2);
  assert.equal(applyMergeResolutions(parsed!, ['1+2', '3+4']), '1+2\nmiddle\n3+4\n');
  assert.throws(() => applyMergeResolutions(parsed!, ['<<<<<<< HEAD\nx\n>>>>>>> f']));
  assert.equal(parseMergeConflictFile('no conflict here\n'), undefined);
  assert.equal(parseMergeConflictFile('<<<<<<< HEAD\nbroken\n'), undefined);
});

test('冲突解决响应解析要求每个块且拒绝冲突标记', () => {
  const response = [
    '===AI-MERGE-BLOCK 1===',
    'merged 1',
    '===AI-MERGE-END 1===',
    '===AI-MERGE-BLOCK 2===',
    'merged 2',
    '===AI-MERGE-END 2===',
  ].join('\n');
  assert.deepEqual(parseMergeResolutionResponse(response, 2), ['merged 1', 'merged 2']);
  assert.equal(parseMergeResolutionResponse(response, 3), undefined);

  const unresolved = [
    '===AI-MERGE-BLOCK 1===',
    '<<<<<<< HEAD',
    'x',
    '>>>>>>> f',
    '===AI-MERGE-END 1===',
  ].join('\n');
  assert.equal(parseMergeResolutionResponse(unresolved, 1), undefined);

  const fenced = ['```', response, '```'].join('\n');
  assert.deepEqual(parseMergeResolutionResponse(fenced, 2), ['merged 1', 'merged 2']);
});

test('冲突解决提示词包含分支、文件、双方内容与自定义规则', () => {
  const review = defaultAiReviewSettings();
  review.rules = '保留所有日志字段。';
  const parsed = parseMergeConflictFile('<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> f\n');
  assert.ok(parsed != null);
  const prompt = buildMergeResolutionPrompt(review, 'high', {
    path: 'src/config.ts',
    targetBranch: 'main',
    sourceBranch: 'feature',
    parsed: parsed!,
    sourceCommits: ['abc123 add config'],
  });
  assert.match(prompt.system, /保留所有日志字段/);
  assert.match(prompt.system, /===AI-MERGE-BLOCK 1===/);
  assert.match(prompt.user, /src\/config\.ts/);
  assert.match(prompt.user, /main/);
  assert.match(prompt.user, /feature/);
  assert.match(prompt.user, /ours/);
  assert.match(prompt.user, /theirs/);
});

test('合并提交信息提示词与规范化', () => {
  const review = defaultAiReviewSettings();
  const prompt = buildMergeCommitPrompt(review, 'medium', staged, {
    targetBranch: 'main',
    sourceBranch: 'feature',
    mergeBase: 'a'.repeat(40),
    aiResolved: [{ path: 'src/a.ts', blocks: 2 }],
    chosen: [{ path: 'logo.png', side: 'theirs', reason: '二进制文件' }],
    sourceCommits: ['abc123 add feature'],
  });
  assert.match(prompt.system, /Merge branch 'feature' into main/);
  assert.match(prompt.user, /src\/a\.ts/);
  assert.match(prompt.user, /logo\.png/);

  const normalized = normalizeMergeCommitMessage(
    "```\nMerge branch 'feature' into main\n\n- 合并支付配置\n- 使用远端 logo\n```",
    'feature',
    'main',
  );
  assert.equal(normalized, "Merge branch 'feature' into main\n\n- 合并支付配置\n- 使用远端 logo");
  assert.equal(normalizeMergeCommitMessage(' Merge branch \'feature\' into main ', 'feature', 'main'), "Merge branch 'feature' into main");
});

test('AiMergeResolverService 解析冲突结果并生成合并提交信息', async () => {
  const requests: Array<{ system: string; user: string }> = [];
  const server = await listen((request, response) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
    });
    request.on('end', () => {
      const payload = JSON.parse(body) as { messages: Array<{ content: string }> };
      requests.push({ system: payload.messages[0]!.content, user: payload.messages[1]!.content });
      const isCommit = payload.messages[0]!.content.includes('merge commit message');
      const content = isCommit
        ? "Merge branch 'feature' into main\n\n- 合并支付配置\n- 解决冲突"
        : '===AI-MERGE-BLOCK 1===\nmerged content\n===AI-MERGE-END 1===';
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });

  try {
    const settings = defaultAiReviewSettings();
    settings.provider = 'custom';
    settings.models.custom = 'test-model';
    settings.rules = '保留公共接口。';
    const config = resolveAiProviderConfig('custom', settings.models, { custom: server.baseUrl });
    const parsed = parseMergeConflictFile('<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> f\n');
    assert.ok(parsed != null);
    const service = new AiMergeResolverService();

    const resolutions = await service.resolveConflicts(settings, 'medium', config, 'sk-test', {
      path: 'src/a.ts',
      targetBranch: 'main',
      sourceBranch: 'feature',
      parsed: parsed!,
    });
    assert.deepEqual(resolutions, ['merged content']);

    const message = await service.generateCommitMessage(settings, 'medium', config, 'sk-test', staged, {
      targetBranch: 'main',
      sourceBranch: 'feature',
      aiResolved: [{ path: 'src/a.ts', blocks: 1 }],
      chosen: [],
    });
    assert.equal(message, "Merge branch 'feature' into main\n\n- 合并支付配置\n- 解决冲突");
    assert.equal(requests.length, 2);
  } finally {
    await server.close();
  }
});

test('AiMergeResolverService 按 Anthropic 协议解析冲突结果', async () => {
  let body: { system?: string; stream?: boolean; messages?: Array<{ role: string; content: string }> } | undefined;
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          content: [{ type: 'text', text: '===AI-MERGE-BLOCK 1===\nmerged content\n===AI-MERGE-END 1===' }],
        }),
      );
    });
  });

  try {
    const settings = defaultAiReviewSettings();
    settings.provider = 'customAnthropic';
    settings.models.customAnthropic = 'claude-sonnet-4-5';
    settings.rules = '保留公共接口。';
    const config = resolveAiProviderConfig('customAnthropic', settings.models, {
      customAnthropic: server.baseUrl,
    });
    const parsed = parseMergeConflictFile('<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> f\n');
    assert.ok(parsed != null);

    const resolutions = await new AiMergeResolverService().resolveConflicts(settings, 'medium', config, 'sk-test', {
      path: 'src/a.ts',
      targetBranch: 'main',
      sourceBranch: 'feature',
      parsed: parsed!,
    });
    assert.deepEqual(resolutions, ['merged content']);
    assert.equal(body?.stream, false);
    assert.match(body?.system ?? '', /保留公共接口/);
    assert.equal(body?.messages?.length, 1);
    assert.equal(body?.messages?.[0]?.role, 'user');
  } finally {
    await server.close();
  }
});

test('追问提示词包含结论、历史与当前问题', () => {
  const prompt = buildFollowUpPrompt(
    {
      system: 'SYSTEM RULES',
      user: 'REPOSITORY FACTS',
    },
    {
      language: 'zh-CN',
      reasoningEffort: 'high',
      output: '结论：需修改\n## 问题清单\nreview.txt 缺少边界判断。',
      history: [{ question: '第一个问题', answer: '第一个回答' }],
      question: '这个风险会影响哪些调用方？',
    },
  );
  assert.match(prompt.system, /SYSTEM RULES/);
  assert.match(prompt.system, /follow-up questions/i);
  assert.match(prompt.system, /Simplified Chinese/);
  assert.match(prompt.system, /Reason deeply/);
  assert.match(prompt.user, /REPOSITORY FACTS/);
  assert.match(prompt.user, /Review output/);
  assert.match(prompt.user, /结论：需修改/);
  assert.match(prompt.user, /Q1: 第一个问题/);
  assert.match(prompt.user, /A1: 第一个回答/);
  assert.match(prompt.user, /=== Question ===\n这个风险会影响哪些调用方？/);
  assert.equal(trimFollowUpQuestion('  a\r\nb  '), 'a\nb');
  assert.equal(trimFollowUpQuestion('x'.repeat(2500)).length, 2000);
});

test('AiFollowUpService 流式返回追问回答', async () => {
  let body: { model?: string; stream?: boolean } | undefined;
  const server = await listen((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '这个风险只会影响 ' } }] })}\n\n`);
      response.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'review.txt 的写入。' } }] })}\n\n`);
      response.end('data: [DONE]\n\n');
    });
  });

  try {
    const settings = defaultAiCodeReviewSettings();
    settings.provider = 'custom';
    settings.models.custom = 'follow-up-model';
    const config = resolveAiProviderConfig('custom', settings.models, { custom: server.baseUrl });
    const service = new AiFollowUpService();
    const chunks: string[] = [];
    const answer = await service.ask(
      {
        provider: 'custom',
        config,
        apiKey: 'test-key',
        reasoningEffort: 'high',
        prompt: { system: 'system', user: 'user' },
      },
      { onChunk: text => chunks.push(text) },
    );
    assert.equal(answer, '这个风险只会影响 review.txt 的写入。');
    assert.equal(chunks.join(''), answer);
    assert.equal(body?.model, 'follow-up-model');
    assert.equal(body?.stream, true);
  } finally {
    await server.close();
  }
});

test('AiCommitMessageService 按 Anthropic 协议请求 /v1/messages 并取出 text 块', async () => {
  let path = '';
  let apiKeyHeader = '';
  let versionHeader = '';
  let authorization: string | undefined;
  let body:
    | {
        model?: string;
        max_tokens?: number;
        system?: string;
        stream?: boolean;
        thinking?: unknown;
        messages?: Array<{ role: string; content: string }>;
      }
    | undefined;
  const server = await listen((request, response) => {
    path = request.url ?? '';
    apiKeyHeader = String(request.headers['x-api-key'] ?? '');
    versionHeader = String(request.headers['anthropic-version'] ?? '');
    authorization = request.headers.authorization;
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(
        JSON.stringify({
          content: [
            { type: 'thinking', thinking: '先看暂存差异。' },
            { type: 'text', text: 'feat(ai): 新增 Anthropic 服务商' },
          ],
          stop_reason: 'end_turn',
        }),
      );
    });
  });

  try {
    const settings = anthropicSettings(server.baseUrl);
    const config = resolveAiRuntimeConfig(settings);
    assert.equal(config.error, undefined);

    const message = await new AiCommitMessageService().generate(settings, config, 'test-key', staged);
    // thinking 块不进入提交信息，只取 text 块
    assert.equal(message, 'feat(ai): 新增 Anthropic 服务商');
    assert.equal(path, '/v1/messages');
    assert.equal(apiKeyHeader, 'test-key');
    assert.equal(versionHeader, '2023-06-01');
    assert.equal(authorization, undefined);
    assert.equal(body?.model, 'claude-sonnet-4-5');
    assert.equal(body?.max_tokens, 8192);
    assert.equal(body?.stream, false);
    assert.deepEqual(body?.thinking, { type: 'enabled', budget_tokens: 2048 });
    assert.match(body?.system ?? '', /Simplified Chinese/);
    assert.equal(body?.messages?.length, 1);
    assert.equal(body?.messages?.[0]?.role, 'user');
  } finally {
    await server.close();
  }
});

test('streamAiChat 解析 Anthropic SSE 的文本与思考增量', async () => {
  let path = '';
  let accept = '';
  let body:
    | {
        stream?: boolean;
        max_tokens?: number;
        thinking?: { type: string; budget_tokens: number };
        messages?: Array<{ role: string; content: string }>;
      }
    | undefined;
  const server = await listen((request, response) => {
    path = request.url ?? '';
    accept = String(request.headers.accept ?? '');
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(Buffer.from(chunk)));
    request.on('end', () => {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      response.writeHead(200, { 'Content-Type': 'text/event-stream' });
      response.write(
        `event: message_start\ndata: ${JSON.stringify({ type: 'message_start', message: { id: 'msg_1' } })}\n\n`,
      );
      response.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '先看差异。' },
        })}\n\n`,
      );
      response.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: 'feat: 新增' },
        })}\n\n`,
      );
      response.write(
        `event: content_block_delta\ndata: ${JSON.stringify({
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'text_delta', text: ' Anthropic 服务商' },
        })}\n\n`,
      );
      response.end(`event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`);
    });
  });

  try {
    const config = resolveAiRuntimeConfig(anthropicSettings(server.baseUrl));
    const chunks: string[] = [];
    const reasoningChunks: string[] = [];
    const result = await streamAiChat(
      {
        provider: 'customAnthropic',
        config,
        apiKey: 'test-key',
        sessionId: 'session-1',
        reasoningEffort: 'high',
        prompt: { system: 'system prompt', user: 'user prompt' },
        timeoutMs: 10_000,
      },
      {
        cancelled: '已取消。',
        timeout: seconds => `超时（${seconds} 秒）。`,
        empty: 'AI 返回了空回答。',
        reasoningOnly: '模型只返回了思考过程。',
      },
      { onChunk: text => chunks.push(text), onReasoning: text => reasoningChunks.push(text) },
    );

    assert.equal(result.content, 'feat: 新增 Anthropic 服务商');
    assert.equal(result.reasoning, '先看差异。');
    assert.equal(chunks.join(''), result.content);
    assert.equal(reasoningChunks.join(''), result.reasoning);
    assert.equal(path, '/v1/messages');
    assert.equal(accept, 'text/event-stream, application/json');
    assert.equal(body?.stream, true);
    assert.equal(body?.max_tokens, 8192);
    assert.deepEqual(body?.thinking, { type: 'enabled', budget_tokens: 4096 });
    assert.equal(body?.messages?.length, 1);
  } finally {
    await server.close();
  }
});

test('streamAiChat 将 Anthropic 流式 error 事件抛为未被包装的 AiGenerationError', async () => {
  const server = await listen((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/event-stream' });
    response.write(
      `event: error\ndata: ${JSON.stringify({
        type: 'error',
        error: { type: 'overloaded_error', message: '服务已过载' },
      })}\n\n`,
    );
    response.end();
  });

  try {
    const config = resolveAiRuntimeConfig(anthropicSettings(server.baseUrl));
    await assert.rejects(
      () =>
        streamAiChat(
          {
            provider: 'customAnthropic',
            config,
            apiKey: 'test-key',
            sessionId: 'session-1',
            reasoningEffort: 'none',
            prompt: { system: 'system prompt', user: 'user prompt' },
            timeoutMs: 10_000,
          },
          {
            cancelled: '已取消。',
            timeout: seconds => `超时（${seconds} 秒）。`,
            empty: 'AI 返回了空回答。',
            reasoningOnly: '模型只返回了思考过程。',
          },
          {},
        ),
      (error: unknown) =>
        error instanceof AiGenerationError &&
        error.kind === 'response' &&
        /自定义（Anthropic 兼容） 返回流式错误：服务已过载/.test(error.message) &&
        !/网络请求失败/.test(error.message),
    );
  } finally {
    await server.close();
  }
});

test('配置了预设的服务商都提供完整的模型预设目录', () => {
  const configured = AiProviders.filter(provider => provider.modelPresets != null);
  assert.equal(configured.length, 7);
  for (const provider of configured) {
    const presets = provider.modelPresets ?? [];
    assert.ok(presets.length >= 2, `${provider.id} 的预设数量应不少于 2`);
    const ids = presets.map(preset => preset.id);
    assert.equal(new Set(ids).size, ids.length, `${provider.id} 的预设 ID 重复`);
    for (const preset of presets) {
      assert.ok(preset.id.length > 0, `${provider.id} 存在空预设 ID`);
      assert.equal(preset.id, preset.id.trim(), `${provider.id} 的预设 ID 含前后空白`);
      // label 改为可选：省略时下拉只显示模型 ID
      if (preset.label !== undefined) {
        assert.ok(preset.label.trim().length > 0, `${provider.id} 的 ${preset.id} 标签为空`);
      }
      if (preset.group !== undefined) {
        assert.equal(typeof preset.group, 'string', `${provider.id} 的 ${preset.id} 分组类型错误`);
        assert.ok(preset.group.trim().length > 0, `${provider.id} 的 ${preset.id} 分组为空字符串`);
      }
    }
    // 下拉按代际/家族分组：deepseek 只有两代，其余服务商至少两组
    const groups = new Set(presets.map(preset => preset.group).filter(group => group != null));
    assert.ok(groups.size >= 2, `${provider.id} 的分组数量应不少于 2，实际 ${groups.size}`);
  }
});

test('自定义（OpenAI 兼容）服务商保持手动输入，不提供预设', () => {
  assert.equal(getAiProvider('custom').modelPresets, undefined);
});

test('OpenAI 预设覆盖 GPT-6 全家族', () => {
  const ids = (getAiProvider('openai').modelPresets ?? []).map(preset => preset.id);
  assert.ok(ids.includes('gpt-6.2-astra'));
  assert.ok(ids.includes('gpt-6-luna'));
  // 6.0 / 6.1 / 6.2 三代全家族，至少 5 个 gpt-6 前缀 ID
  assert.ok(ids.filter(id => id.startsWith('gpt-6')).length >= 5, '`gpt-6` 前缀预设不足 5 个');
  // 预设目录与默认模型解耦：默认值（gpt-5.4-mini）不在预设内也属正常，不做强制包含
});

test('通义千问预设覆盖全部代际与百炼托管 DeepSeek 快照', () => {
  const presets = getAiProvider('qwen').modelPresets ?? [];
  const ids = presets.map(preset => preset.id);
  for (const id of [
    'qwen4-max',
    'qwen3.8-max',
    'qwen3.8-flash',
    'qwen3.8-2.4t-a95b',
    'qwen3.7-max-2026-06-08',
    'qwen3.6-plus',
    'qwen3.5-397b-a17b',
    'deepseek-v4.1-flash',
    'deepseek-v4.1-flash-1017',
    'deepseek-v4-pro',
    'deepseek-v4-pro-0813',
    'deepseek-v4-flash-0731',
  ]) {
    assert.ok(ids.includes(id), `qwen 缺少预设 ${id}`);
  }
  assert.ok(ids.filter(id => id.startsWith('qwen')).length >= 20, 'qwen 代际预设数量不足');
  assert.ok(
    ids.filter(id => id.startsWith('deepseek-')).length >= 5,
    '百炼托管 DeepSeek 预设数量不足（含快照 ID）',
  );
  assert.ok(presets.some(preset => preset.group === '百炼托管 DeepSeek'));
});

test('OpenCode Go 预设覆盖官方模型端点返回的全部档位', () => {
  const presets = getAiProvider('opencodeGo').modelPresets ?? [];
  assert.ok(presets.length >= 30, `opencodeGo 预设数量不足 30，实际 ${presets.length}`);
  const groups = new Set(presets.map(preset => preset.group));
  for (const group of ['旗舰', '中档', '成本优先', '免费档']) {
    assert.ok(groups.has(group), `opencodeGo 缺少分组 ${group}`);
  }
});

test('每个服务商的预设都区分最强与最便宜档位', () => {
  for (const provider of AiProviders.filter(item => item.modelPresets != null)) {
    const labels = (provider.modelPresets ?? []).map(preset => preset.label ?? '');
    assert.ok(labels.some(label => label.includes('最强')), `${provider.id} 缺少「最强」档位`);
    // OpenCode Go 的最低档写作「最低价档（Claude）」而非「最便宜」
    assert.ok(
      labels.some(label => label.includes('最便宜') || label.includes('最低价')),
      `${provider.id} 缺少「最便宜」档位`,
    );
  }
});

test('预设目录与 defaultModel 无关，空默认模型仍有完整预设', () => {
  // customAnthropic 的 defaultModel 为空却仍提供预设，证明预设不是由默认模型推导出来的
  const anthropic = getAiProvider('customAnthropic');
  assert.equal(anthropic.defaultModel, '');
  assert.ok((anthropic.modelPresets ?? []).length >= 2);
});
