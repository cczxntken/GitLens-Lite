import type { GitCodeReviewContext, GitCommitFile } from '../git/models';
import {
  reasoningInstruction,
  type AiCodeReviewSettings,
  type AiLanguage,
  type AiReasoningEffort,
} from './providers';

export type CodeReviewVerdict = 'pass' | 'changes' | 'risky';

export const MaxCodeReviewDiffChars = 80_000;
const MaxCodeReviewFiles = 200;

function languageName(language: AiLanguage): string {
  return language === 'zh-CN' ? 'Simplified Chinese' : 'English';
}

function shortDate(date: Date): string {
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function fileStatusLabel(file: GitCommitFile): string {
  switch (file.status) {
    case 'added':
      return 'A';
    case 'deleted':
      return 'D';
    case 'renamed':
      return 'R';
    case 'copied':
      return 'C';
    default:
      return 'M';
  }
}

function formatFileLine(file: GitCommitFile): string {
  const rename = file.oldPath ? `${file.oldPath} → ` : '';
  const size = file.binary ? 'binary' : `+${file.additions} -${file.deletions}`;
  return `- ${fileStatusLabel(file)} ${rename}${file.path} (${size})`;
}

export function buildCodeReviewPrompt(
  settings: AiCodeReviewSettings,
  reasoningEffort: AiReasoningEffort,
  context: GitCodeReviewContext,
): { system: string; user: string } {
  const rules = settings.rules.trim();
  const extra = settings.prompt.trim();
  const system = [
    [
      'You are a senior software engineer performing a focused code review of a Git branch.',
      'Review only the changed code in the provided diff; do not comment on code the branch did not touch.',
      'Base every finding on the provided diff and repository facts. Do not invent files, line numbers, or behavior.',
      `Respond in ${languageName(settings.language)}.`,
      reasoningInstruction(reasoningEffort),
    ],
    rules ? ['Follow these custom review rules:', rules] : [],
    extra ? ['Additional instructions:', extra] : [],
    [
      'Always include an explicit verdict line in this form:',
      '结论：通过 | 需修改 | 高风险',
      'Then include the sections required by the review rules or additional instructions.',
    ],
  ]
    .map(lines => lines.join('\n'))
    .filter(Boolean)
    .join('\n\n');

  const files = context.files.slice(0, MaxCodeReviewFiles).map(formatFileLine);
  if (context.files.length > MaxCodeReviewFiles) {
    files.push(`- … 其余 ${context.files.length - MaxCodeReviewFiles} 个文件未列出`);
  }
  const commits = context.commits
    .map(commit => `- ${commit.shortSha} ${commit.subject} (${commit.author}, ${shortDate(commit.authorDate)})`)
    .join('\n');
  const diff =
    context.diff.length > MaxCodeReviewDiffChars
      ? `${context.diff.slice(0, MaxCodeReviewDiffChars)}\n\n[Diff truncated because it exceeded the size limit.]`
      : context.diff;

  const user = [
    `Target branch: ${context.targetBranch}`,
    `Source branch: ${context.sourceBranch}`,
    `Merge base: ${context.mergeBase}`,
    `Source commits not in target (ahead): ${context.ahead}`,
    `Target commits not in source (behind): ${context.behind}`,
    `Working tree changes: ${context.workingTreeChanges}`,
    '',
    `Changed files (${context.files.length}):`,
    files.join('\n') || '(none)',
    '',
    `Source commits (${context.commits.length}):`,
    commits || '(none)',
    '',
    'Diff stat:',
    context.diffStat || '(none)',
    '',
    'Diff (merge base → source):',
    diff || '(none)',
  ].join('\n');

  return { system, user };
}

export function parseCodeReviewVerdict(text: string): CodeReviewVerdict | undefined {
  const chinese = /结论\s*[*_]*\s*[:：]\s*[*_]*\s*(不通过|通过|需修改|需要修改|建议修改|高风险)/.exec(text);
  if (chinese != null) {
    const value = chinese[1]!;
    if (value === '通过') return 'pass';
    if (value === '高风险' || value === '不通过') return 'risky';
    return 'changes';
  }

  const english = /(?:verdict|conclusion)\s*[*_]*\s*[:：]\s*[*_]*\s*(pass|approved|changes requested|needs changes|risky|high risk)/i.exec(text);
  if (english != null) {
    const value = english[1]!.toLowerCase();
    if (value === 'pass' || value === 'approved') return 'pass';
    if (value === 'risky' || value === 'high risk') return 'risky';
    return 'changes';
  }

  return undefined;
}

export function codeReviewVerdictLabel(verdict: CodeReviewVerdict): string {
  switch (verdict) {
    case 'pass':
      return '通过';
    case 'changes':
      return '需修改';
    case 'risky':
      return '高风险';
    default:
      return '未知';
  }
}
