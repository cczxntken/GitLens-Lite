import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import {
  buildReasoningRequest,
  chatCompletionsUrl,
  type AiReasoningEffort,
  type AiReviewSettings,
  type AiRuntimeConfig,
} from '../ai/providers';
import { buildMergeReviewPrompt } from '../ai/mergeAnalysis';
import type { GitMergeAnalysisContext } from '../git/models';
import { AiGenerationError } from './aiCommitMessage';

const RequestTimeout = 180_000;
const UserAgent = 'gitlens-lite/1.8.0';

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

export interface MergeAnalysisCallbacks {
  onChunk?: (text: string) => void;
  onReasoning?: (text: string) => void;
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

function sanitizeAnalysis(value: string): string {
  let text = value.replace(/\r\n/g, '\n').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  return text.slice(0, 30_000);
}

export class AiMergeAnalysisService {
  private readonly _sessionId = randomUUID();

  async analyze(
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    context: GitMergeAnalysisContext,
    callbacks: MergeAnalysisCallbacks,
    token?: CancellationToken,
  ): Promise<string> {
    if (config.error) throw new AiGenerationError(config.error, 'config');
    if (!apiKey.trim()) throw new AiGenerationError('尚未配置 API Key。', 'config');

    const prompt = buildMergeReviewPrompt(settings, reasoningEffort, context);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, RequestTimeout);
    const cancellation = token?.onCancellationRequested(() => controller.abort());

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      Authorization: `Bearer ${apiKey}`,
      'User-Agent': UserAgent,
    };
    if (settings.provider === 'opencodeGo') {
      headers['x-opencode-session'] = this._sessionId;
    }

    try {
      const response = await fetch(chatCompletionsUrl(config.baseUrl), {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          stream: true,
          ...buildReasoningRequest(settings.provider, reasoningEffort),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text();
        const message = apiErrorMessage(text);
        const hint = response.status === 401 || response.status === 403 ? '请检查 API Key 与权限。' : '';
        throw new AiGenerationError(
          `${config.definition.label} 返回 HTTP ${response.status}${hint ? `：${hint}` : '：'}${message}`,
          'request',
        );
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (response.body == null || !contentType.includes('text/event-stream')) {
        const text = await response.text();
        let data: StreamPayload;
        try {
          data = JSON.parse(text) as StreamPayload;
        } catch {
          throw new AiGenerationError(`无法解析 ${config.definition.label} 的响应。`, 'response');
        }
        const content = textContent(data.choices?.[0]?.message?.content);
        if (!content) throw new AiGenerationError(apiErrorMessage(text), 'response');
        callbacks.onChunk?.(content);
        return sanitizeAnalysis(content);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let content = '';
      let reasoning = '';
      let finished = false;

      const consumeLine = (raw: string): void => {
        const line = raw.trim();
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data) return;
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

      if (!content.trim()) {
        throw new AiGenerationError(
          reasoning.trim() ? '模型只返回了思考过程，没有最终分析结果。' : 'AI 返回了空的分析结果。',
          'response',
        );
      }
      return sanitizeAnalysis(content);
    } catch (error) {
      if (error instanceof AiGenerationError) throw error;
      if (token?.isCancellationRequested) {
        throw new AiGenerationError('已取消合并分析。', 'cancelled');
      }
      if (timedOut) {
        throw new AiGenerationError('分析请求超时（180 秒）。', 'request');
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AiGenerationError(`网络请求失败：${message}`, 'request');
    } finally {
      clearTimeout(timer);
      cancellation?.dispose();
    }
  }
}
