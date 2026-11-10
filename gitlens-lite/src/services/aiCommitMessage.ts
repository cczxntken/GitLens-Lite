import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import {
  buildCommitPrompt,
  buildReasoningRequest,
  chatCompletionsUrl,
  type AiRuntimeConfig,
  type AiSettings,
  type StagedChanges,
} from '../ai/providers';

const RequestTimeout = 60_000;
const UserAgent = 'gitlens-lite/1.8.0';

export type AiErrorKind = 'config' | 'request' | 'response' | 'cancelled';

export class AiGenerationError extends Error {
  constructor(
    message: string,
    readonly kind: AiErrorKind,
  ) {
    super(message);
    this.name = 'AiGenerationError';
  }
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  error?: { message?: string } | string;
  message?: string;
}

function apiErrorMessage(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '服务返回了空响应。';
  try {
    const data = JSON.parse(trimmed) as ChatCompletionResponse;
    if (typeof data.error === 'string') return data.error;
    if (data.error?.message) return data.error.message;
    if (data.message) return data.message;
  } catch {
    // 非 JSON 响应直接使用截断后的文本。
  }
  return trimmed.slice(0, 500);
}

function responseContent(data: ChatCompletionResponse): string | undefined {
  const content = data.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  return content
    .map(part => {
      if (typeof part === 'string') return part;
      if (part != null && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
        return (part as { text: string }).text;
      }
      return '';
    })
    .join('');
}

function sanitizeCommitMessage(value: string): string {
  let text = value.replace(/\r\n/g, '\n').trim();
  if (text.startsWith('```')) {
    text = text.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }
  text = text.replace(/^(?:commit message|提交信息)\s*[:：]\s*/i, '').trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith('“') && text.endsWith('”'))
  ) {
    text = text.slice(1, -1).trim();
  }
  text = text
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .join('\n')
    .trim();
  return text.slice(0, 6000);
}

export class AiCommitMessageService {
  private readonly _sessionId = randomUUID();

  async generate(
    settings: AiSettings,
    config: AiRuntimeConfig,
    apiKey: string,
    staged: StagedChanges,
    token?: CancellationToken,
  ): Promise<string> {
    if (config.error) throw new AiGenerationError(config.error, 'config');
    if (!apiKey.trim()) throw new AiGenerationError('尚未配置 API Key。', 'config');

    const prompt = buildCommitPrompt(settings, staged);
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, RequestTimeout);
    const cancellation = token?.onCancellationRequested(() => controller.abort());

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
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
          stream: false,
          ...buildReasoningRequest(settings.provider, settings.reasoningEffort),
        }),
        signal: controller.signal,
      });
      const text = await response.text();

      if (!response.ok) {
        const message = apiErrorMessage(text);
        const hint = response.status === 401 || response.status === 403 ? '请检查 API Key 与权限。' : '';
        throw new AiGenerationError(
          `${config.definition.label} 返回 HTTP ${response.status}${hint ? `：${hint}` : '：'}${message}`,
          'request',
        );
      }

      let data: ChatCompletionResponse;
      try {
        data = JSON.parse(text) as ChatCompletionResponse;
      } catch {
        throw new AiGenerationError(`无法解析 ${config.definition.label} 的响应。`, 'response');
      }

      const content = responseContent(data);
      if (content == null) {
        throw new AiGenerationError(apiErrorMessage(text), 'response');
      }

      const message = sanitizeCommitMessage(content);
      if (!message) {
        throw new AiGenerationError('AI 返回了空的提交信息。', 'response');
      }
      return message;
    } catch (error) {
      if (error instanceof AiGenerationError) throw error;
      if (token?.isCancellationRequested) {
        throw new AiGenerationError('已取消生成提交信息。', 'cancelled');
      }
      if (timedOut) {
        throw new AiGenerationError('请求超时（60 秒）。', 'request');
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AiGenerationError(`网络请求失败：${message}`, 'request');
    } finally {
      clearTimeout(timer);
      cancellation?.dispose();
    }
  }
}
