import type { GitMergeAnalysisContext } from '../git/models';
import { reasoningInstruction, type AiLanguage, type AiReasoningEffort, type AiReviewSettings } from './providers';

export type MergeVerdict = 'safe' | 'caution' | 'risky';

const MaxDiffChars = 50_000;

function languageName(language: AiLanguage): string {
  return language === 'zh-CN' ? 'Simplified Chinese' : 'English';
}

function shortDate(date: Date): string {
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

export function buildMergeReviewPrompt(
  settings: AiReviewSettings,
  reasoningEffort: AiReasoningEffort,
  context: GitMergeAnalysisContext,
): { system: string; user: string } {
  const system = [
    'You are a senior software engineer and Git merge reviewer.',
    'Assess whether merging the current branch (source) into the selected target branch is safe and practical.',
    'Use only the repository facts provided. Do not invent files, commits, or behavior.',
    `Respond in ${languageName(settings.language)}.`,
    reasoningInstruction(reasoningEffort),
    '',
    'Follow these custom review rules:',
    settings.rules.trim(),
    '',
    'Always include an explicit verdict line in this form:',
    '结论：安全 | 需注意 | 高风险',
    'Then include the sections required by the review rules.',
  ].join('\n');

  const commits = context.sourceCommits
    .map(commit => `- ${commit.shortSha} ${commit.subject} (${commit.author}, ${shortDate(commit.authorDate)})`)
    .join('\n');
  const diff = context.sourceDiff.length > MaxDiffChars
    ? `${context.sourceDiff.slice(0, MaxDiffChars)}\n[Diff truncated]`
    : context.sourceDiff;

  const user = [
    `Target branch (selected, merge destination): ${context.targetBranch}`,
    `Source branch (current branch to merge into target): ${context.sourceBranch}`,
    `Merge base: ${context.mergeBase ?? '(none / unrelated histories)'}`,
    `Source commits not in target (ahead): ${context.ahead}`,
    `Target commits not in source (behind): ${context.behind}`,
    `Working tree changes: ${context.workingTreeChanges}`,
    '',
    `Potential conflict files (${context.conflicts.length}):`,
    context.conflicts.length ? context.conflicts.map(file => `- ${file}`).join('\n') : '(none detected)',
    context.conflictScanError ? `Conflict scan error: ${context.conflictScanError}` : '',
    '',
    `Source commits (${context.sourceCommits.length}):`,
    commits || '(none)',
    '',
    'Source diff stat:',
    context.sourceDiffStat || '(none)',
    '',
    'Target diff stat:',
    context.targetDiffStat || '(none)',
    '',
    'Source diff (merge base → source):',
    diff || '(none)',
  ]
    .filter((line, index, lines) => !(line === '' && lines[index - 1] === ''))
    .join('\n');

  return { system, user };
}

export function parseMergeVerdict(text: string): MergeVerdict | undefined {
  const chinese = /结论\s*[*_]*\s*[:：]\s*[*_]*\s*(安全|需注意|高风险|高風險|风险|風險)/.exec(text);
  if (chinese != null) {
    const value = chinese[1]!;
    if (value === '安全') return 'safe';
    if (value === '高风险' || value === '高風險' || value === '风险' || value === '風險') return 'risky';
    return 'caution';
  }

  const english = /(?:verdict|conclusion)\s*[*_]*\s*[:：]\s*[*_]*\s*(safe|caution|risky|high risk)/i.exec(text);
  if (english != null) {
    const value = english[1]!.toLowerCase();
    if (value === 'safe') return 'safe';
    if (value === 'risky' || value === 'high risk') return 'risky';
    return 'caution';
  }

  return undefined;
}

export function verdictLabel(verdict: MergeVerdict): string {
  switch (verdict) {
    case 'safe':
      return '安全';
    case 'caution':
      return '需注意';
    case 'risky':
      return '高风险';
    default:
      return '未知';
  }
}
