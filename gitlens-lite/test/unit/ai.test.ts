import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import {
  buildCommitPrompt,
  chatCompletionsUrl,
  normalizeAiSettings,
  resolveAiRuntimeConfig,
  type AiSettings,
} from '../../src/ai/providers';
import { AiCommitMessageService, AiGenerationError } from '../../src/services/aiCommitMessage';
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
  settings.customBaseUrl = baseUrl;
  settings.models.custom = 'test-model';
  settings.language = 'zh-CN';
  return settings;
}

async function listen(handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = createServer(handler);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address == null || typeof address === 'string') throw new Error('无法获取测试端口');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise(resolve => server.close(() => resolve())),
  };
}

test('normalizeAiSettings 提供默认厂商、模型与格式', () => {
  const settings = normalizeAiSettings(undefined);
  assert.equal(settings.provider, 'deepseek');
  assert.equal(settings.models.deepseek, 'deepseek-flash');
  assert.equal(settings.models.openai, 'gpt-5.4-mini');
  assert.equal(settings.format, 'conventional');
  assert.equal(settings.language, 'zh-CN');
});

test('resolveAiRuntimeConfig 校验自定义 Base URL', () => {
  const invalid = customSettings('');
  assert.ok(resolveAiRuntimeConfig(invalid).error);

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
