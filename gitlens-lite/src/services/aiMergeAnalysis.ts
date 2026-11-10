import { randomUUID } from 'node:crypto';
import type { CancellationToken } from 'vscode';
import { buildMergeReviewPrompt } from '../ai/mergeAnalysis';
import type { AiReasoningEffort, AiReviewSettings, AiRuntimeConfig } from '../ai/providers';
import type { GitMergeAnalysisContext } from '../git/models';
import { sanitizeAiReport, streamAiChat, type AiChatCallbacks } from './aiChat';

const RequestTimeout = 180_000;
const MaxResultChars = 30_000;

export type MergeAnalysisCallbacks = AiChatCallbacks;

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
    const { content } = await streamAiChat(
      {
        provider: settings.provider,
        config,
        apiKey,
        sessionId: this._sessionId,
        reasoningEffort,
        prompt: buildMergeReviewPrompt(settings, reasoningEffort, context),
        timeoutMs: RequestTimeout,
      },
      {
        cancelled: '已取消合并分析。',
        timeout: seconds => `分析请求超时（${seconds} 秒）。`,
        empty: 'AI 返回了空的分析结果。',
        reasoningOnly: '模型只返回了思考过程，没有最终分析结果。',
      },
      callbacks,
      token,
    );

    return sanitizeAiReport(content, MaxResultChars);
  }
}
