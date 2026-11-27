import type { CancellationToken } from 'vscode';
import {
  anthropicBody,
  anthropicHeaders,
  anthropicMessagesUrl,
  anthropicResponseContent,
  anthropicStreamEvent,
} from '../ai/anthropic';
import { AiGenerationError } from '../ai/errors';
import {
  AiUserAgent,
  aiHttpErrorHint,
  aiProviderProtocol,
  buildReasoningRequest,
  chatCompletionsUrl,
  type AiProviderId,
  type AiReasoningEffort,
  type AiRuntimeConfig,
} from '../ai/providers';

interface StreamChoice {
  delta?: {
    content?: unknown;
    reasoning_content?: unknown;
    reasoning?: unknown;
  };
  message?: { content?: unknown };
}

interface StreamPayload {
  choices?: StreamChoice[];
  error?: { message?: string } | string;
  message?: string;
}

export interface AiChatCallbacks {
  onChunk?: (text: string) => void;
  onReasoning?: (text: string) => void;
}

export interface AiChatRequest {
  provider: AiProviderId;
  config: AiRuntimeConfig;
  apiKey: string;
  sessionId: string;
  reasoningEffort: AiReasoningEffort;
  prompt: { system: string; user: string };
  timeoutMs: number;
}

export interface AiChatMessages {
  cancelled: string;
  timeout: (seconds: number) => string;
  empty: string;
  reasoningOnly: string;
}

export interface AiChatResult {
  content: string;
  reasoning: string;
}

function apiErrorMessage(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '服务返回了空响应。';
  try {
    const data = JSON.parse(trimmed) as StreamPayload;
    if (typeof data.error === 'string') return data.error;
    if (data.error?.message) return data.error.message;
    if (data.message) return data.message;
  } catch {
    // 非 JSON 响应直接使用截断后的文本。
  }
  return trimmed.slice(0, 500);
}

function textContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return '';
  return value
    .map(part => {
      if (typeof part === 'string') return part;
      if (part != null && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
        return (part as { text: string }).text;
      }
      return '';
    })
    .join('');
}

/** 清理模型输出中的 CRLF 与代码围栏，并按字符上限截断。 */
export function sanitizeAiReport(value: string, maxChars: number): string {
  let text = value.replace(/\r\n/g, '\n').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  return text.slice(0, maxChars);
}

export async function streamAiChat(
  request: AiChatRequest,
  messages: AiChatMessages,
  callbacks: AiChatCallbacks,
  token?: CancellationToken,
): Promise<AiChatResult> {
  const { config } = request;
  if (config.error) throw new AiGenerationError(config.error, 'config');
  if (!request.apiKey.trim()) throw new AiGenerationError('尚未配置 API Key。', 'config');

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, request.timeoutMs);
  const cancellation = token?.onCancellationRequested(() => controller.abort());

  const protocol = aiProviderProtocol(config.definition);
  let headers: Record<string, string>;
  if (protocol === 'anthropic') {
    headers = anthropicHeaders(request.apiKey, true);
  } else {
    headers = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      Authorization: `Bearer ${request.apiKey}`,
      'User-Agent': AiUserAgent,
    };
    if (request.provider === 'opencodeGo') {
      headers['x-opencode-session'] = request.sessionId;
    }
  }

  const url = protocol === 'anthropic' ? anthropicMessagesUrl(config.baseUrl) : chatCompletionsUrl(config.baseUrl);
  const body =
    protocol === 'anthropic'
      ? anthropicBody({
          model: config.model,
          system: request.prompt.system,
          user: request.prompt.user,
          effort: request.reasoningEffort,
          stream: true,
        })
      : {
          model: config.model,
          messages: [
            { role: 'system', content: request.prompt.system },
            { role: 'user', content: request.prompt.user },
          ],
          stream: true,
          ...buildReasoningRequest(request.provider, request.reasoningEffort, true),
        };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!response.ok) {
      const text = await response.text();
      const message = apiErrorMessage(text);
      const hint = aiHttpErrorHint(request.provider, config.baseUrl, response.status);
      throw new AiGenerationError(
        `${config.definition.label} 返回 HTTP ${response.status}${hint ? `：${hint}` : '：'}${message}`,
        'request',
      );
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (response.body == null || !contentType.includes('text/event-stream')) {
      const text = await response.text();
      if (protocol === 'anthropic') {
        const parsed = anthropicResponseContent(text);
        if (parsed == null) throw new AiGenerationError(apiErrorMessage(text), 'response');
        if (!parsed.content.trim()) {
          throw new AiGenerationError(parsed.reasoning.trim() ? messages.reasoningOnly : messages.empty, 'response');
        }
        callbacks.onChunk?.(parsed.content);
        return { content: parsed.content, reasoning: parsed.reasoning };
      }
      let data: StreamPayload;
      try {
        data = JSON.parse(text) as StreamPayload;
      } catch {
        throw new AiGenerationError(`无法解析 ${config.definition.label} 的响应。`, 'response');
      }
      const content = textContent(data.choices?.[0]?.message?.content);
      if (!content) throw new AiGenerationError(apiErrorMessage(text), 'response');
      callbacks.onChunk?.(content);
      return { content, reasoning: '' };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoning = '';
    let finished = false;
    // 流内错误延后到读取循环结束后抛出，避免被外层 catch 改写成「网络请求失败」
    let streamError: string | undefined;

    const consumeLine = (raw: string): void => {
      const line = raw.trim();
      if (!line.startsWith('data:')) return;
      const data = line.slice(5).trim();
      if (!data) return;

      if (protocol === 'anthropic') {
        let payload: unknown;
        try {
          payload = JSON.parse(data);
        } catch {
          return;
        }
        const event = anthropicStreamEvent(payload);
        if (event.error != null) {
          streamError = `${config.definition.label} 返回流式错误：${event.error}`;
          finished = true;
          return;
        }
        if (event.reasoning) {
          reasoning += event.reasoning;
          callbacks.onReasoning?.(event.reasoning);
        }
        if (event.text) {
          content += event.text;
          callbacks.onChunk?.(event.text);
        }
        if (event.done) finished = true;
        return;
      }

      if (data === '[DONE]') {
        finished = true;
        return;
      }

      let payload: StreamPayload;
      try {
        payload = JSON.parse(data) as StreamPayload;
      } catch {
        return;
      }
      const choice = payload.choices?.[0];
      const delta = choice?.delta;
      const reasoningChunk = textContent(delta?.reasoning_content ?? delta?.reasoning);
      if (reasoningChunk) {
        reasoning += reasoningChunk;
        callbacks.onReasoning?.(reasoningChunk);
      }
      const chunk = textContent(delta?.content ?? choice?.message?.content);
      if (chunk) {
        content += chunk;
        callbacks.onChunk?.(chunk);
      }
    };

    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        consumeLine(line);
        if (finished) break;
      }
    }
    if (!finished && buffer.trim()) {
      consumeLine(buffer);
    }

    if (streamError != null) throw new AiGenerationError(streamError, 'response');

    if (!content.trim()) {
      throw new AiGenerationError(reasoning.trim() ? messages.reasoningOnly : messages.empty, 'response');
    }
    return { content, reasoning };
  } catch (error) {
    if (error instanceof AiGenerationError) throw error;
    if (token?.isCancellationRequested) {
      throw new AiGenerationError(messages.cancelled, 'cancelled');
    }
    if (timedOut) {
      throw new AiGenerationError(messages.timeout(Math.round(request.timeoutMs / 1000)), 'request');
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new AiGenerationError(`网络请求失败：${message}`, 'request');
  } finally {
    clearTimeout(timer);
    cancellation?.dispose();
  }
}
