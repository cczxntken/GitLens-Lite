import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import { buildCodeReviewPrompt } from '../ai/codeReview';
import type { AiCodeReviewSettings, AiRuntimeConfig } from '../ai/providers';
import type { GitCodeReviewContext } from '../git/models';
import { sanitizeAiReport, streamAiChat, type AiChatCallbacks } from './aiChat';

const RequestTimeout = 180_000;
const MaxResultChars = 40_000;

export type CodeReviewCallbacks = AiChatCallbacks;

export class AiCodeReviewService {
  private readonly _sessionId = randomUUID();

  async review(
    settings: AiCodeReviewSettings,
    config: AiRuntimeConfig,
    apiKey: string,
    context: GitCodeReviewContext,
    callbacks: CodeReviewCallbacks,
    token?: CancellationToken,
  ): Promise<string> {
    const { content } = await streamAiChat(
      {
        provider: settings.provider,
        config,
        apiKey,
        sessionId: this._sessionId,
        reasoningEffort: settings.reasoningEffort,
        prompt: buildCodeReviewPrompt(settings, settings.reasoningEffort, context),
        timeoutMs: RequestTimeout,
      },
      {
        cancelled: '已取消代码评审。',
        timeout: seconds => `评审请求超时（${seconds} 秒）。`,
        empty: 'AI 返回了空的评审结果。',
        reasoningOnly: '模型只返回了思考过程，没有最终评审结果。',
      },
      callbacks,
      token,
    );

    return sanitizeAiReport(content, MaxResultChars);
  }
}
