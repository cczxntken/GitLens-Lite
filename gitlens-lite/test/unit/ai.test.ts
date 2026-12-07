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
  defaultAiSettings,
  getAiProvider,
  isAiReasoningEffort,
  normalizeAiSettings,
  reasoningInstruction,
  resolveAiProviderConfig,
  resolveAiRuntimeConfig,
  type AiProviderId,
  type AiSettings,
} from '../../src/ai/providers';
import { anthropicBody } from '../../src/ai/anthropic';
import {
  applyMergeResolutions,
  buildMergeCommitPrompt,
  buildMergeResolutionPrompt,
  normalizeMergeCommitMessage,
  parseMergeConflictFile,
  parseMergeResolutionResponse,
} from '../../src/ai/mergeResolution';
import { AiGenerationError } from '../../src/ai/errors';
import { AiCommitMessageService } from '../../src/services/aiCommitMessage';
import { AiMergeResolverService } from '../../src/services/aiMergeResolver';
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

test('AiSettingsService 把 API Key 存入 SecretStorage 而不是 globalState', async () => {
  const secrets = new Map<string, string>();
  const state = new Map<string, unknown>([
    ['gitlens-lite.ai.review', { provider: 'openai' }],
    ['gitlens-lite.ai.codeReview', { provider: 'openai' }],
  ]);
  const context = {
    globalState: {
      get: (key: string) => state.get(key),
      update: async (key: string, value: unknown) => {
        if (value === undefined) state.delete(key);
        else state.set(key, value);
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
  await Promise.resolve();
  assert.equal(state.has('gitlens-lite.ai.review'), false);
  assert.equal(state.has('gitlens-lite.ai.codeReview'), false);
  await service.setApiKey('deepseek', 'sk-test-secret');
  assert.equal(await service.getApiKey('deepseek'), 'sk-test-secret');
  assert.equal(secrets.get('gitlens-lite.ai.apiKey.deepseek'), 'sk-test-secret');
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-test-secret'));

  const saved = await service.saveSettings(customSettings('https://example.com/v1'));
  assert.equal(saved.provider, 'custom');
  assert.ok(!JSON.stringify([...state.entries()]).includes('sk-test-secret'));

  const mergeSettings = service.getMergeSettings();
  assert.equal(mergeSettings.provider, 'custom');
  assert.equal(mergeSettings.models.custom, 'test-model');
  const mergeConfig = service.getMergeRuntimeConfig(mergeSettings);
  assert.equal(mergeConfig.error, undefined);
  assert.equal(mergeConfig.baseUrl, 'https://example.com/v1');
  assert.equal(mergeConfig.model, 'test-model');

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

test('冲突解决提示词包含分支、文件与双方内容', () => {
  const settings = defaultAiSettings();
  const parsed = parseMergeConflictFile('<<<<<<< HEAD\nours\n=======\ntheirs\n>>>>>>> f\n');
  assert.ok(parsed != null);
  const prompt = buildMergeResolutionPrompt(settings, 'high', {
    path: 'src/config.ts',
    targetBranch: 'main',
    sourceBranch: 'feature',
    parsed: parsed!,
    sourceCommits: ['abc123 add config'],
  });
  assert.match(prompt.system, /Respond with exactly one section per conflict block/);
  assert.match(prompt.system, /===AI-MERGE-BLOCK 1===/);
  assert.match(prompt.user, /src\/config\.ts/);
  assert.match(prompt.user, /main/);
  assert.match(prompt.user, /feature/);
  assert.match(prompt.user, /ours/);
  assert.match(prompt.user, /theirs/);
});

test('合并提交信息提示词与规范化', () => {
  const settings = defaultAiSettings();
  const prompt = buildMergeCommitPrompt(settings, 'medium', staged, {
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
    const settings = customSettings(server.baseUrl);
    const config = resolveAiRuntimeConfig(settings);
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
    const settings = anthropicSettings(server.baseUrl);
    const config = resolveAiRuntimeConfig(settings);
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
    assert.match(body?.system ?? '', /===AI-MERGE-BLOCK 1===/);
    assert.equal(body?.messages?.length, 1);
    assert.equal(body?.messages?.[0]?.role, 'user');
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
