import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AnthropicApiVersion,
  anthropicBody,
  anthropicHeaders,
  anthropicMessagesUrl,
  anthropicResponseContent,
  anthropicStreamEvent,
} from '../../src/ai/anthropic';

test('anthropicMessagesUrl 兼容服务根地址、/v1 与完整端点', () => {
  assert.equal(anthropicMessagesUrl('https://api.anthropic.com'), 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropicMessagesUrl('https://api.anthropic.com/'), 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropicMessagesUrl('https://api.anthropic.com/v1'), 'https://api.anthropic.com/v1/messages');
  assert.equal(anthropicMessagesUrl('https://api.anthropic.com/v1/'), 'https://api.anthropic.com/v1/messages');
  assert.equal(
    anthropicMessagesUrl('https://api.anthropic.com/v1/messages'),
    'https://api.anthropic.com/v1/messages',
  );
  assert.equal(
    anthropicMessagesUrl('https://token-plan.maas.qianwenaiapi.com/apps/anthropic'),
    'https://token-plan.maas.qianwenaiapi.com/apps/anthropic/v1/messages',
  );
});

test('anthropicHeaders 使用 x-api-key 与 anthropic-version', () => {
  const plain = anthropicHeaders('sk-test-key');
  assert.equal(plain['x-api-key'], 'sk-test-key');
  assert.equal(plain['anthropic-version'], AnthropicApiVersion);
  assert.equal(plain['anthropic-version'], '2023-06-01');
  assert.equal(plain['Content-Type'], 'application/json');
  assert.equal(plain.Accept, 'application/json');
  assert.equal(plain.Authorization, undefined);

  const streaming = anthropicHeaders('sk-test-key', true);
  assert.equal(streaming.Accept, 'text/event-stream, application/json');
  assert.equal(streaming['x-api-key'], 'sk-test-key');
});

test('anthropicBody 把 system 放顶层并只在启用思考时带 thinking', () => {
  const none = anthropicBody({
    model: 'claude-sonnet-4-5',
    system: 'system prompt',
    user: 'user prompt',
    effort: 'none',
    stream: false,
  });
  assert.equal(none.model, 'claude-sonnet-4-5');
  assert.equal(none.max_tokens, 8192);
  assert.equal(none.stream, false);
  assert.equal(none.system, 'system prompt');
  assert.deepEqual(none.messages, [{ role: 'user', content: 'user prompt' }]);
  assert.equal('thinking' in none, false);
  assert.equal('temperature' in none, false);

  const high = anthropicBody({
    model: 'claude-sonnet-4-5',
    system: 'system prompt',
    user: 'user prompt',
    effort: 'high',
    stream: true,
  });
  assert.equal(high.stream, true);
  const thinking = high.thinking as { type: string; budget_tokens: number };
  assert.equal(thinking.type, 'enabled');
  assert.equal(thinking.budget_tokens, 4096);
  assert.ok(thinking.budget_tokens < (high.max_tokens as number));
  // thinking 启用时不能同时指定 temperature
  assert.equal('temperature' in high, false);

  for (const [effort, budget] of [
    ['low', 1024],
    ['medium', 2048],
    ['max', 6144],
  ] as const) {
    const body = anthropicBody({ model: 'm', system: 's', user: 'u', effort, stream: false });
    const item = body.thinking as { budget_tokens: number };
    assert.equal(item.budget_tokens, budget);
    assert.ok(item.budget_tokens < (body.max_tokens as number));
  }
});

test('anthropicResponseContent 拼接 text 块并把 thinking 放进 reasoning', () => {
  const parsed = anthropicResponseContent(
    JSON.stringify({
      content: [
        { type: 'thinking', thinking: '先看差异。' },
        { type: 'text', text: 'feat(ai): ' },
        { type: 'text', text: '新增 Anthropic 服务商' },
      ],
      stop_reason: 'end_turn',
    }),
  );
  assert.deepEqual(parsed, { content: 'feat(ai): 新增 Anthropic 服务商', reasoning: '先看差异。' });

  assert.equal(anthropicResponseContent('not json'), undefined);
  assert.equal(anthropicResponseContent(JSON.stringify({ type: 'error', error: { message: 'boom' } })), undefined);
  assert.equal(anthropicResponseContent(JSON.stringify([1, 2, 3])), undefined);
  assert.deepEqual(anthropicResponseContent(JSON.stringify({ content: [] })), { content: '', reasoning: '' });
});

test('anthropicStreamEvent 识别增量、结束与错误事件', () => {
  assert.deepEqual(
    anthropicStreamEvent({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: '你好' },
    }),
    { text: '你好' },
  );
  assert.deepEqual(
    anthropicStreamEvent({
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: '先想一下。' },
    }),
    { reasoning: '先想一下。' },
  );
  assert.deepEqual(anthropicStreamEvent({ type: 'message_stop' }), { done: true });
  assert.deepEqual(
    anthropicStreamEvent({ type: 'error', error: { type: 'overloaded_error', message: '服务已过载' } }),
    { error: '服务已过载' },
  );
  assert.deepEqual(anthropicStreamEvent({ type: 'message_start', message: { id: 'msg_1' } }), {});
  assert.deepEqual(anthropicStreamEvent({ type: 'content_block_stop', index: 0 }), {});
  assert.deepEqual(anthropicStreamEvent({ type: 'content_block_delta', delta: { type: 'input_json_delta' } }), {});
  assert.deepEqual(anthropicStreamEvent(null), {});
});