import {
  reasoningInstruction,
  type AiLanguage,
  type AiReasoningEffort,
} from './providers';

export const MaxFollowUpQuestionChars = 2_000;
const MaxFollowUpOutputChars = 30_000;
const MaxFollowUpHistoryTurns = 6;
const MaxFollowUpHistoryAnswerChars = 4_000;

export interface FollowUpTurn {
  question: string;
  answer: string;
}

export interface FollowUpPromptOptions {
  language: AiLanguage;
  reasoningEffort: AiReasoningEffort;
  output: string;
  history: readonly FollowUpTurn[];
  question: string;
}

function languageName(language: AiLanguage): string {
  return language === 'zh-CN' ? 'Simplified Chinese' : 'English';
}

function clipAnswer(answer: string): string {
  const trimmed = answer.trim();
  return trimmed.length > MaxFollowUpHistoryAnswerChars
    ? `${trimmed.slice(0, MaxFollowUpHistoryAnswerChars)}…`
    : trimmed;
}

export function trimFollowUpQuestion(question: string): string {
  return question.replace(/\r\n/g, '\n').trim().slice(0, MaxFollowUpQuestionChars);
}

export function buildFollowUpPrompt(
  base: { system: string; user: string },
  options: FollowUpPromptOptions,
): { system: string; user: string } {
  const system = [
    base.system,
    '',
    '=== Follow-up questions ===',
    'You are now answering follow-up questions about the review output below.',
    'Use the review output and the repository facts as the source of truth; do not invent files, line numbers, or behavior.',
    'If a question cannot be answered from the provided material, say so explicitly instead of guessing.',
    'Answer concisely and actionably. Do not repeat the whole review unless the user asks for it.',
    `Respond in ${languageName(options.language)}.`,
    reasoningInstruction(options.reasoningEffort),
  ].join('\n');

  const history = options.history
    .slice(-MaxFollowUpHistoryTurns)
    .map((turn, index) => `Q${index + 1}: ${turn.question.trim()}\nA${index + 1}: ${clipAnswer(turn.answer)}`)
    .join('\n\n');
  const output =
    options.output.length > MaxFollowUpOutputChars
      ? `${options.output.slice(0, MaxFollowUpOutputChars)}\n[Review output truncated]`
      : options.output;

  const sections = [
    ['=== Repository facts ===', base.user],
    ['=== Review output ===', output || '(none)'],
    history ? ['=== Previous follow-up questions ===', history] : [],
    ['=== Question ===', options.question.trim() || '(none)'],
  ];

  const user = sections
    .map(lines => lines.join('\n'))
    .filter(Boolean)
    .join('\n\n');

  return { system, user };
}
