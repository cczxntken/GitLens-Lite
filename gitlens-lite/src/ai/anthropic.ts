import { AiUserAgent, type AiReasoningEffort } from './providers';

export const AnthropicApiVersion = '2023-06-01';

const MaxTokens = 8192;

// thinking 预算必须严格小于 max_tokens，故最高只到 6144
const ThinkingBudgets: Record<Exclude<AiReasoningEffort, 'none' | 'off'>, number> = {
  low: 1024,
  medium: 2048,
  high: 4096,
  max: 6144,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/** 把服务根地址、/v1 地址或完整 /messages 端点统一补全为 Messages API 端点。 */
export function anthropicMessagesUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (trimmed.endsWith('/messages')) return trimmed;
  if (trimmed.endsWith('/v1')) return `${trimmed}/messages`;
  return `${trimmed}/v1/messages`;
}

export function anthropicHeaders(apiKey: string, stream = false): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Accept: stream ? 'text/event-stream, application/json' : 'application/json',
    'x-api-key': apiKey.trim(),
    'anthropic-version': AnthropicApiVersion,
    'User-Agent': AiUserAgent,
  };
}

export function anthropicBody(input: {
  model: string;
  system: string;
  user: string;
  effort: AiReasoningEffort;
  stream: boolean;
}): Record<string, unknown> {
  // Anthropic 只接受 user/assistant 角色，system 必须走顶层字段
  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: MaxTokens,
    system: input.system,
    messages: [{ role: 'user', content: input.user }],
    stream: input.stream,
  };
  if (input.effort !== 'none' && input.effort !== 'off') {
    body.thinking = { type: 'enabled', budget_tokens: ThinkingBudgets[input.effort] };
  }
  return body;
}

export function anthropicResponseContent(text: string): { content: string; reasoning: string } | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.content)) return undefined;

  let content = '';
  let reasoning = '';
  for (const block of parsed.content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') {
      content += block.text;
    } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
      reasoning += block.thinking;
    }
  }
  return { content, reasoning };
}

export interface AnthropicStreamEvent {
  text?: string;
  reasoning?: string;
  done?: boolean;
  error?: string;
}

/** 解析单条 SSE data 负载，未识别的事件返回空对象。 */
export function anthropicStreamEvent(payload: unknown): AnthropicStreamEvent {
  if (!isRecord(payload)) return {};

  if (payload.type === 'content_block_delta') {
    const delta = payload.delta;
    if (!isRecord(delta)) return {};
    if (delta.type === 'text_delta' && typeof delta.text === 'string') return { text: delta.text };
    if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') return { reasoning: delta.thinking };
    return {};
  }

  if (payload.type === 'message_stop') return { done: true };

  if (payload.type === 'error') {
    const error = payload.error;
    if (isRecord(error) && typeof error.message === 'string') return { error: error.message };
    return { error: 'error 事件未携带可读的错误信息。' };
  }

  return {};
}