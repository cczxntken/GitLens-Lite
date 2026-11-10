import type { GitCodeReviewContext, GitCommitFile, GitCommitReviewContext } from '../git/models';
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

function formatFiles(files: readonly GitCommitFile[]): string {
  const lines = files.slice(0, MaxCodeReviewFiles).map(formatFileLine);
  if (files.length > MaxCodeReviewFiles) {
    lines.push(`- … 其余 ${files.length - MaxCodeReviewFiles} 个文件未列出`);
  }
  return lines.join('\n') || '(none)';
}

function clipDiff(diff: string): string {
  return diff.length > MaxCodeReviewDiffChars
    ? `${diff.slice(0, MaxCodeReviewDiffChars)}\n\n[Diff truncated because it exceeded the size limit.]`
    : diff;
}

function buildReviewSystem(
  settings: AiCodeReviewSettings,
  reasoningEffort: AiReasoningEffort,
  intro: readonly string[],
): string {
  const rules = settings.rules.trim();
  const extra = settings.prompt.trim();
  return [
    [...intro, `Respond in ${languageName(settings.language)}.`, reasoningInstruction(reasoningEffort)],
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
}

export function buildCodeReviewPrompt(
  settings: AiCodeReviewSettings,
  reasoningEffort: AiReasoningEffort,
  context: GitCodeReviewContext,
): { system: string; user: string } {
  const system = buildReviewSystem(settings, reasoningEffort, [
    'You are a senior software engineer performing a focused code review of the changes that the current branch (source) introduces on top of the target branch it is about to merge into.',
    'Review only the changed code in the provided diff; do not comment on code the current branch did not touch.',
    'Base every finding on the provided diff and repository facts. Do not invent files, line numbers, or behavior.',
  ]);

  const commits = context.commits
    .map(commit => `- ${commit.shortSha} ${commit.subject} (${commit.author}, ${shortDate(commit.authorDate)})`)
    .join('\n');

  const user = [
    `Target branch (selected, merge destination): ${context.targetBranch}`,
    `Source branch (current branch to merge into target): ${context.sourceBranch}`,
    `Merge base: ${context.mergeBase}`,
    `Source commits not in target (ahead): ${context.ahead}`,
    `Target commits not in source (behind): ${context.behind}`,
    `Working tree changes: ${context.workingTreeChanges}`,
    '',
    `Changed files (${context.files.length}):`,
    formatFiles(context.files),
    '',
    `Source commits (${context.commits.length}):`,
    commits || '(none)',
    '',
    'Diff stat:',
    context.diffStat || '(none)',
    '',
    'Diff (merge base → source):',
    clipDiff(context.diff) || '(none)',
  ].join('\n');

  return { system, user };
}

export function buildCommitReviewPrompt(
  settings: AiCodeReviewSettings,
  reasoningEffort: AiReasoningEffort,
  context: GitCommitReviewContext,
): { system: string; user: string } {
  const isMerge = context.parents.length > 1;
  const parent = context.parents[0];
  const system = buildReviewSystem(settings, reasoningEffort, [
    'You are a senior software engineer performing a focused code review of a single Git commit.',
    'Review only the changed code in the provided diff; do not comment on code the commit did not touch.',
    'Base every finding on the provided diff and commit facts. Do not invent files, line numbers, or behavior.',
    isMerge
      ? 'This is a merge commit reviewed against its first parent; focus on the changes it introduces relative to that parent.'
      : 'The diff shows everything the commit introduced relative to its parent (or the empty tree for a root commit).',
  ]);

  const parents = context.parents.length > 0 ? context.parents.join(', ') : '(root commit)';
  const base = parent != null ? `first parent ${parent}` : 'root commit (compared with the empty tree)';
  const author = `${context.author}${context.authorEmail ? ` <${context.authorEmail}>` : ''}`;

  const user = [
    `Commit: ${context.sha}`,
    `Subject: ${context.subject}`,
    `Author: ${author}, ${shortDate(context.authorDate)}`,
    `Parents: ${parents}`,
    `Review base: ${base}`,
    `Merge commit: ${isMerge ? 'yes' : 'no'}`,
    '',
    'Commit message:',
    context.message || '(none)',
    '',
    `Changed files (${context.files.length}):`,
    formatFiles(context.files),
    '',
    'Diff stat:',
    context.diffStat || '(none)',
    '',
    'Diff (base → commit):',
    clipDiff(context.diff) || '(none)',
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
