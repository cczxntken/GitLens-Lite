import {
  reasoningInstruction,
  type AiLanguage,
  type AiReasoningEffort,
  type AiReviewSettings,
  type StagedChanges,
} from './providers';

const ContextLines = 5;
const MaxCommitBodyChars = 6_000;
const MaxCommitDiffChars = 60_000;

export interface MergeConflictBlock {
  /** 1-based block index in the prompt. */
  index: number;
  startLine: number;
  endLine: number;
  startOffset: number;
  endOffset: number;
  /** 冲突块后面是否还有内容（包括文件末尾换行）。 */
  addsTrailingNewline: boolean;
  ours: string;
  theirs: string;
  base?: string;
  contextBefore: string;
  contextAfter: string;
}

export interface ParsedMergeConflictFile {
  blocks: MergeConflictBlock[];
  /** 原始文本，换行统一为 \n，用于计算偏移。 */
  content: string;
  eol: '\n' | '\r\n';
}

export interface MergeResolutionInput {
  path: string;
  targetBranch: string;
  sourceBranch: string;
  parsed: ParsedMergeConflictFile;
  sourceCommits?: readonly string[];
}

export interface MergeCommitContext {
  targetBranch: string;
  sourceBranch: string;
  mergeBase?: string;
  aiResolved: ReadonlyArray<{ path: string; blocks: number }>;
  chosen: ReadonlyArray<{ path: string; side: 'ours' | 'theirs'; reason: string }>;
  resolvedFiles?: readonly string[];
  sourceCommits?: readonly string[];
}

function languageName(language: AiLanguage): string {
  return language === 'zh-CN' ? 'Simplified Chinese' : 'English';
}

function isStartMarker(line: string): boolean {
  return /^<{7}(?:\s|$)/.test(line);
}

function isBaseMarker(line: string): boolean {
  return /^\|{7}(?:\s|$)/.test(line);
}

function isSeparator(line: string): boolean {
  return /^={7}\s*$/.test(line);
}

function isEndMarker(line: string): boolean {
  return /^>{7}(?:\s|$)/.test(line);
}

function hasConflictMarkers(value: string): boolean {
  return value.split('\n').some(line => isStartMarker(line) || isBaseMarker(line) || isEndMarker(line));
}

function contextAfter(lines: readonly string[], startIndex: number): string {
  return lines.slice(startIndex, Math.min(lines.length, startIndex + ContextLines)).join('\n');
}

/**
 * 解析工作区文件的冲突块。AI 只处理能明确识别的标准冲突标记，其余情况交给用户选择版本。
 */
export function parseMergeConflictFile(text: string): ParsedMergeConflictFile | undefined {
  const eol: '\n' | '\r\n' = text.includes('\r\n') ? '\r\n' : '\n';
  const content = text.replace(/\r\n/g, '\n');
  const lines = content.split('\n');
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }

  const blocks: MergeConflictBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    if (!isStartMarker(lines[index]!)) {
      index += 1;
      continue;
    }

    const start = index;
    let baseStart = -1;
    let separator = -1;
    let end = -1;

    for (let cursor = start + 1; cursor < lines.length; cursor++) {
      const line = lines[cursor]!;
      if (isStartMarker(line)) return undefined;
      if (isBaseMarker(line) && baseStart === -1 && separator === -1) {
        baseStart = cursor;
        continue;
      }
      if (isSeparator(line)) {
        separator = cursor;
        break;
      }
    }
    if (separator === -1) return undefined;

    for (let cursor = separator + 1; cursor < lines.length; cursor++) {
      const line = lines[cursor]!;
      if (isStartMarker(line)) return undefined;
      if (isEndMarker(line)) {
        end = cursor;
        break;
      }
    }
    if (end === -1) return undefined;

    const oursStart = baseStart === -1 ? start + 1 : baseStart + 1;
    const blockIndex = blocks.length + 1;
    blocks.push({
      index: blockIndex,
      startLine: start + 1,
      endLine: end + 1,
      startOffset: lineStarts[start]!,
      endOffset: end + 1 < lines.length ? lineStarts[end + 1]! : content.length,
      addsTrailingNewline: end + 1 < lines.length,
      ours: lines.slice(oursStart, separator).join('\n'),
      base: baseStart === -1 ? undefined : lines.slice(baseStart + 1, separator).join('\n'),
      theirs: lines.slice(separator + 1, end).join('\n'),
      contextBefore: lines.slice(Math.max(0, start - ContextLines), start).join('\n'),
      contextAfter: contextAfter(lines, end + 1),
    });

    index = end + 1;
  }

  if (blocks.length === 0) return undefined;
  return { blocks, content, eol };
}

/**
 * 用 AI 返回的每个冲突块结果替换原冲突标记，非冲突内容保持逐字节不变（仅换行符按原文件恢复）。
 */
export function applyMergeResolutions(
  parsed: ParsedMergeConflictFile,
  resolutions: readonly string[],
): string {
  if (resolutions.length !== parsed.blocks.length) {
    throw new Error('冲突块数量与 AI 返回结果数量不一致');
  }

  let output = parsed.content;
  for (let index = parsed.blocks.length - 1; index >= 0; index--) {
    const block = parsed.blocks[index]!;
    let replacement = resolutions[index]!.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\n+$/, '');
    if (hasConflictMarkers(replacement)) {
      throw new Error(`冲突块 ${block.index} 的 AI 结果仍包含冲突标记`);
    }
    if (replacement && block.addsTrailingNewline) {
      replacement += '\n';
    }
    output = output.slice(0, block.startOffset) + replacement + output.slice(block.endOffset);
  }

  return parsed.eol === '\r\n' ? output.replace(/\n/g, '\r\n') : output;
}

export function buildMergeResolutionPrompt(
  settings: AiReviewSettings,
  reasoningEffort: AiReasoningEffort,
  input: MergeResolutionInput,
): { system: string; user: string } {
  const system = [
    'You are a senior software engineer performing a precise Git merge conflict resolution.',
    'Resolve every conflict block by combining the intent of both sides. Do not discard changes unless they are clearly obsolete or duplicated.',
    'Preserve the file structure, indentation, quotes, comments, imports, and code style. Keep all non-conflicted code unchanged.',
    'Do not leave any conflict markers (<<<<<<<, |||||||, >>>>>>>) in the result.',
    `Use ${languageName(settings.language)} only for comments or user-facing text you must write; keep code in its original language.`,
    reasoningInstruction(reasoningEffort),
    '',
    'Project-specific merge rules:',
    settings.rules.trim() || '(none)',
    'If these rules contain review-only output conventions or anything that conflicts with the required response format, ignore those parts and follow the format below.',
    '',
    'Respond with exactly one section per conflict block, in ascending order, using this format:',
    '===AI-MERGE-BLOCK 1===',
    '<final merged content for block 1>',
    '===AI-MERGE-END 1===',
    '===AI-MERGE-BLOCK 2===',
    '<final merged content for block 2>',
    '===AI-MERGE-END 2===',
    'Do not wrap the response in code fences and do not add explanations outside the sections.',
  ].join('\n');

  const sections = input.parsed.blocks.map(block => {
    const parts = [
      `=== Conflict block ${block.index} · lines ${block.startLine}-${block.endLine} ===`,
      'Context before:',
      block.contextBefore || '(none)',
      '',
      'Ours (target / current branch):',
      block.ours,
      '',
    ];
    if (block.base != null) {
      parts.push('Base (common ancestor):', block.base, '');
    }
    parts.push(
      'Theirs (source / incoming branch):',
      block.theirs,
      '',
      'Context after:',
      block.contextAfter || '(none)',
    );
    return parts.join('\n');
  });

  const commits = input.sourceCommits?.length ? input.sourceCommits.join('\n') : '';
  const user = [
    `File: ${input.path}`,
    `Target branch (ours): ${input.targetBranch}`,
    `Source branch (theirs): ${input.sourceBranch}`,
    commits ? `Source commits:\n${commits}` : '',
    `Conflict blocks: ${input.parsed.blocks.length}`,
    '',
    sections.join('\n\n'),
  ]
    .filter((line, index, lines) => !(line === '' && lines[index - 1] === ''))
    .join('\n');

  return { system, user };
}

export function parseMergeResolutionResponse(text: string, expected: number): string[] | undefined {
  let value = text.replace(/\r\n/g, '\n').trim();
  if (value.startsWith('```')) {
    value = value.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  const pattern =
    /^===AI-MERGE-BLOCK\s+(\d+)\s*===[ \t]*\n([\s\S]*?)^===AI-MERGE-END\s+\1\s*===[ \t]*$/gm;
  const results = new Map<number, string>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(value)) != null) {
    const index = Number(match[1]);
    if (!Number.isInteger(index) || index < 1 || index > expected || results.has(index)) return undefined;
    const content = (match[2] ?? '').replace(/\n$/, '');
    if (hasConflictMarkers(content)) return undefined;
    results.set(index, content);
  }

  if (results.size !== expected) return undefined;
  const resolutions: string[] = [];
  for (let index = 1; index <= expected; index++) {
    const content = results.get(index);
    if (content == null) return undefined;
    resolutions.push(content);
  }
  return resolutions;
}

export function mergeCommitSubject(sourceBranch: string, targetBranch: string): string {
  const source = sourceBranch.trim() || 'source';
  const target = targetBranch.trim() || 'HEAD';
  return `Merge branch '${source}' into ${target}`;
}

export function buildMergeCommitPrompt(
  settings: AiReviewSettings,
  reasoningEffort: AiReasoningEffort,
  staged: StagedChanges,
  context: MergeCommitContext,
): { system: string; user: string } {
  const subject = mergeCommitSubject(context.sourceBranch, context.targetBranch);
  const system = [
    'You are an expert software engineer writing a Git merge commit message.',
    `The first line must be exactly: ${subject}`,
    `After one blank line, write a concise body in ${languageName(settings.language)} with 2-5 bullet points.`,
    'Summarize what the merged branch changes and explicitly mention how notable conflicts were resolved.',
    'Use only the repository facts provided. Do not invent files, commits, or behavior.',
    'Do not use markdown headings, code fences, or extra explanations.',
    reasoningInstruction(reasoningEffort),
  ].join('\n');

  const aiResolved = context.aiResolved.length
    ? context.aiResolved.map(item => `- ${item.path} (${item.blocks} 个冲突块由 AI 合并)`).join('\n')
    : '(none)';
  const chosen = context.chosen.length
    ? context.chosen.map(item => `- ${item.path} (${item.side === 'ours' ? '使用当前分支' : '使用合并分支'}；${item.reason})`).join('\n')
    : '(none)';
  const resolvedFiles = context.resolvedFiles?.length
    ? context.resolvedFiles.map(file => `- ${file}`).join('\n')
    : '(none)';
  const commits = context.sourceCommits?.length ? context.sourceCommits.join('\n') : '(none)';
  const fileList = staged.files.length > 200
    ? [...staged.files.slice(0, 200), `... 另有 ${staged.files.length - 200} 个文件`]
    : staged.files;
  const patch = staged.patch.length > MaxCommitDiffChars
    ? `${staged.patch.slice(0, MaxCommitDiffChars)}\n[Diff truncated]`
    : staged.patch;

  const user = [
    `Target branch: ${context.targetBranch}`,
    `Source branch: ${context.sourceBranch}`,
    `Merge base: ${context.mergeBase ?? '(none)'}`,
    '',
    `Source commits:\n${commits}`,
    '',
    `AI resolved conflicts:\n${aiResolved}`,
    '',
    `User selected conflict versions:\n${chosen}`,
    '',
    `Conflict files resolved in this merge:\n${resolvedFiles}`,
    '',
    `Staged files (${staged.files.length}):`,
    fileList.join('\n'),
    '',
    'Diff stat:',
    staged.stat || '(none)',
    '',
    'Staged diff:',
    patch || '(none)',
  ]
    .filter((line, index, lines) => !(line === '' && lines[index - 1] === ''))
    .join('\n');

  return { system, user };
}

export function normalizeMergeCommitMessage(text: string, sourceBranch: string, targetBranch: string): string {
  const subject = mergeCommitSubject(sourceBranch, targetBranch);
  let value = text.replace(/\r\n/g, '\n').trim();
  if (value.startsWith('```')) {
    value = value.replace(/^```[^\n]*\n?/, '').replace(/\n?```$/, '').trim();
  }

  const lines = value.split('\n');
  if (lines.length > 0 && /^Merge (?:branch|remote-tracking branch|tag)\b/i.test(lines[0]!.trim())) {
    lines.shift();
  }
  while (lines.length > 0 && !lines[0]!.trim()) {
    lines.shift();
  }
  const body = lines.join('\n').trim().slice(0, MaxCommitBodyChars);
  return body ? `${subject}\n\n${body}` : subject;
}
