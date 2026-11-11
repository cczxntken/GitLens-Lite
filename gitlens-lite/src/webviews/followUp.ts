import { randomUUID } from 'node:crypto';
import { CancellationTokenSource } from 'vscode';
import {
  buildFollowUpPrompt,
  trimFollowUpQuestion,
  type FollowUpTurn,
} from '../ai/followUp';
import type {
  AiLanguage,
  AiProviderId,
  AiReasoningEffort,
  AiRuntimeConfig,
} from '../ai/providers';
import { Logger } from '../log';
import type { AiFollowUpService } from '../services/aiFollowUp';
import type { AiQaTurnPayload } from './data';

export type FollowUpScope = 'analysis' | 'codeReview' | 'commitReview';

export interface FollowUpAskArgs {
  scope: FollowUpScope;
  qa: AiQaTurnPayload[];
  basePrompt: { system: string; user: string };
  settings: { provider: AiProviderId; language: AiLanguage; reasoningEffort: AiReasoningEffort };
  config: AiRuntimeConfig;
  apiKey: string;
  output: string;
  question: string;
}

/**
 * 单个分析/评审区块的追问会话：同一时间只允许一个回答，
 * 取消或重跑分析时通过 generation 丢弃过期结果。
 */
export class FollowUpRunner {
  private _abort: CancellationTokenSource | undefined;
  private _generation = 0;

  constructor(
    private readonly _service: AiFollowUpService,
    private readonly _post: (message: unknown) => void,
  ) {}

  get running(): boolean {
    return this._abort != null;
  }

  cancel(scope: FollowUpScope, qa: readonly AiQaTurnPayload[] | undefined, updateState: boolean): void {
    this._generation += 1;
    this._abort?.cancel();
    this._abort?.dispose();
    this._abort = undefined;
    if (qa == null) return;
    const turn = qa.find(item => item.status === 'running');
    if (turn == null) return;
    turn.status = 'cancelled';
    turn.finishedAt = Date.now();
    if (updateState) this._postState(scope, qa);
  }

  async ask(args: FollowUpAskArgs): Promise<void> {
    const question = trimFollowUpQuestion(args.question);
    if (!question || this._abort != null) return;

    const turn: AiQaTurnPayload = {
      id: randomUUID(),
      question,
      answer: '',
      status: 'running',
      startedAt: Date.now(),
    };
    args.qa.push(turn);
    const generation = ++this._generation;
    const abort = new CancellationTokenSource();
    this._abort = abort;
    this._postState(args.scope, args.qa);

    try {
      const history: FollowUpTurn[] = args.qa
        .filter(item => item.id !== turn.id && item.status === 'done' && item.answer.trim() !== '')
        .map(item => ({ question: item.question, answer: item.answer }));
      const prompt = buildFollowUpPrompt(args.basePrompt, {
        language: args.settings.language,
        reasoningEffort: args.settings.reasoningEffort,
        output: args.output,
        history,
        question,
      });

      const answer = await this._service.ask(
        {
          provider: args.settings.provider,
          config: args.config,
          apiKey: args.apiKey,
          reasoningEffort: args.settings.reasoningEffort,
          prompt,
        },
        {
          onChunk: text => {
            if (generation !== this._generation) return;
            turn.answer += text;
            this._post({ type: 'qaChunk', scope: args.scope, turnId: turn.id, text });
          },
        },
        abort.token,
      );
      if (generation !== this._generation) return;

      turn.answer = answer;
      turn.status = 'done';
      turn.finishedAt = Date.now();
      this._postState(args.scope, args.qa);
    } catch (error) {
      if (generation !== this._generation) return;
      if (abort.token.isCancellationRequested) {
        turn.status = 'cancelled';
      } else {
        Logger.error(`FollowUpRunner.${args.scope}`, error);
        turn.status = 'error';
        turn.error = error instanceof Error ? error.message : String(error);
      }
      turn.finishedAt = Date.now();
      this._postState(args.scope, args.qa);
    } finally {
      if (generation === this._generation) {
        abort.dispose();
        this._abort = undefined;
      }
    }
  }

  dispose(): void {
    this._generation += 1;
    this._abort?.cancel();
    this._abort?.dispose();
    this._abort = undefined;
  }

  private _postState(scope: FollowUpScope, qa: readonly AiQaTurnPayload[]): void {
    this._post({ type: 'qaState', scope, qa });
  }
}
