import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { test } from 'node:test';
import {
  buildCommitPrompt,
  buildReasoningRequest,
  chatCompletionsUrl,
  defaultAiCodeReviewSettings,
  defaultAiReviewSettings,
  normalizeAiCodeReviewSettings,
  normalizeAiReviewSettings,
  normalizeAiSettings,
  resolveAiProviderConfig,
  resolveAiRuntimeConfig,
  type AiSettings,
} from '../../src/ai/providers';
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

test('normalizeAiSettings 提供默认厂商、模型、格式与思考程度', () => {
  const settings = normalizeAiSettings(undefined);
  assert.equal(settings.provider, 'deepseek');
  assert.equal(settings.models.deepseek, 'deepseek-flash');
  assert.equal(settings.models.openai, 'gpt-5.4-mini');
  assert.equal(settings.format, 'conventional');
  assert.equal(settings.language, 'zh-CN');
  assert.equal(settings.reasoningEffort, 'medium');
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

test('思考程度映射到厂商参数', () => {
  assert.deepEqual(buildReasoningRequest('deepseek', 'none'), { thinking: { type: 'disabled' } });
  assert.deepEqual(buildReasoningRequest('deepseek', 'high'), {
    thinking: { type: 'enabled' },
    reasoning_effort: 'high',
  });
  assert.deepEqual(buildReasoningRequest('openai', 'max'), { reasoning_effort: 'xhigh' });
  assert.deepEqual(buildReasoningRequest('grok', 'none'), { reasoning_effort: 'low' });
  assert.deepEqual(buildReasoningRequest('custom', 'high'), {});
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
    const config = resolveAiProviderConfig('custom', review.models, server.baseUrl);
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
    const config = resolveAiProviderConfig('custom', review.models, server.baseUrl);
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
    const config = resolveAiProviderConfig('custom', review.models, server.baseUrl);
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
    const config = resolveAiProviderConfig('custom', settings.models, server.baseUrl);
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
    const config = resolveAiProviderConfig('custom', settings.models, server.baseUrl);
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
