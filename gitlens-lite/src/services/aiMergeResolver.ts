import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import { anthropicBody, anthropicHeaders, anthropicMessagesUrl, anthropicResponseContent } from '../ai/anthropic';
import {
  buildMergeCommitPrompt,
  buildMergeResolutionPrompt,
  normalizeMergeCommitMessage,
  parseMergeResolutionResponse,
  type MergeCommitContext,
  type MergeResolutionInput,
} from '../ai/mergeResolution';
import { AiGenerationError } from '../ai/errors';
import {
  AiUserAgent,
  aiHttpErrorHint,
  aiProviderProtocol,
  buildReasoningRequest,
  chatCompletionsUrl,
  type AiReasoningEffort,
  type AiReviewSettings,
  type AiRuntimeConfig,
  type StagedChanges,
} from '../ai/providers';

const RequestTimeout = 180_000;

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

export class AiMergeResolverService {
  private readonly _sessionId = randomUUID();

  async resolveConflicts(
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    input: MergeResolutionInput,
    token?: CancellationToken,
  ): Promise<string[]> {
    const prompt = buildMergeResolutionPrompt(settings, reasoningEffort, input);
    const content = await this._complete(settings, reasoningEffort, config, apiKey, prompt, token);
    const resolutions = parseMergeResolutionResponse(content, input.parsed.blocks.length);
    if (resolutions == null) {
      throw new AiGenerationError(
        `AI 返回的合并结果不完整或包含未解决的冲突标记（${input.path}）。`,
        'response',
      );
    }
    return resolutions;
  }

  async generateCommitMessage(
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    staged: StagedChanges,
    context: MergeCommitContext,
    token?: CancellationToken,
  ): Promise<string> {
    const prompt = buildMergeCommitPrompt(settings, reasoningEffort, staged, context);
    const content = await this._complete(settings, reasoningEffort, config, apiKey, prompt, token);
    return normalizeMergeCommitMessage(content, context.sourceBranch, context.targetBranch);
  }

  private async _complete(
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    prompt: { system: string; user: string },
    token?: CancellationToken,
  ): Promise<string> {
    if (config.error) throw new AiGenerationError(config.error, 'config');
    if (!apiKey.trim()) throw new AiGenerationError('尚未配置 API Key。', 'config');

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, RequestTimeout);
    const cancellation = token?.onCancellationRequested(() => controller.abort());

    const protocol = aiProviderProtocol(config.definition);
    let headers: Record<string, string>;
    if (protocol === 'anthropic') {
      headers = anthropicHeaders(apiKey);
    } else {
      headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'User-Agent': AiUserAgent,
      };
      if (settings.provider === 'opencodeGo') {
        headers['x-opencode-session'] = this._sessionId;
      }
    }

    const url = protocol === 'anthropic' ? anthropicMessagesUrl(config.baseUrl) : chatCompletionsUrl(config.baseUrl);
    const body =
      protocol === 'anthropic'
        ? anthropicBody({
            model: config.model,
            system: prompt.system,
            user: prompt.user,
            effort: reasoningEffort,
            stream: false,
          })
        : {
            model: config.model,
            messages: [
              { role: 'system', content: prompt.system },
              { role: 'user', content: prompt.user },
            ],
            stream: false,
            ...buildReasoningRequest(settings.provider, reasoningEffort, false),
          };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const text = await response.text();
      if (!response.ok) {
        const message = apiErrorMessage(text);
        const hint = aiHttpErrorHint(settings.provider, config.baseUrl, response.status);
        throw new AiGenerationError(
          `${config.definition.label} 返回 HTTP ${response.status}${hint ? `：${hint}` : '：'}${message}`,
          'request',
        );
      }

      let content: string | undefined;
      if (protocol === 'anthropic') {
        content = anthropicResponseContent(text)?.content;
      } else {
        let data: ChatCompletionResponse;
        try {
          data = JSON.parse(text) as ChatCompletionResponse;
        } catch {
          throw new AiGenerationError(`无法解析 ${config.definition.label} 的响应。`, 'response');
        }
        content = responseContent(data);
      }

      if (content == null || !content.trim()) {
        throw new AiGenerationError(apiErrorMessage(text) || 'AI 返回了空内容。', 'response');
      }
      return content;
    } catch (error) {
      if (error instanceof AiGenerationError) throw error;
      if (token?.isCancellationRequested) {
        throw new AiGenerationError('已取消 AI 合并请求。', 'cancelled');
      }
      if (timedOut) {
        throw new AiGenerationError('AI 合并请求超时（180 秒）。', 'request');
      }
      const message = error instanceof Error ? error.message : String(error);
      throw new AiGenerationError(`网络请求失败：${message}`, 'request');
    } finally {
      clearTimeout(timer);
      cancellation?.dispose();
    }
  }
}
