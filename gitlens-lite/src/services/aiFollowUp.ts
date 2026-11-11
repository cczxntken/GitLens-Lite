import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import type { AiProviderId, AiReasoningEffort, AiRuntimeConfig } from '../ai/providers';
import { sanitizeAiReport, streamAiChat, type AiChatCallbacks } from './aiChat';

const RequestTimeout = 120_000;
const MaxResultChars = 20_000;

export interface AiFollowUpRequest {
  provider: AiProviderId;
  config: AiRuntimeConfig;
  apiKey: string;
  reasoningEffort: AiReasoningEffort;
  prompt: { system: string; user: string };
}

export class AiFollowUpService {
  private readonly _sessionId = randomUUID();

  async ask(
    request: AiFollowUpRequest,
    callbacks: AiChatCallbacks,
    token?: CancellationToken,
  ): Promise<string> {
    const { content } = await streamAiChat(
      {
        provider: request.provider,
        config: request.config,
        apiKey: request.apiKey,
        sessionId: this._sessionId,
        reasoningEffort: request.reasoningEffort,
        prompt: request.prompt,
        timeoutMs: RequestTimeout,
      },
      {
        cancelled: '已取消提问。',
        timeout: seconds => `提问请求超时（${seconds} 秒）。`,
        empty: 'AI 返回了空回答。',
        reasoningOnly: '模型只返回了思考过程，没有最终回答。',
      },
      callbacks,
      token,
    );

    return sanitizeAiReport(content, MaxResultChars);
  }
}
