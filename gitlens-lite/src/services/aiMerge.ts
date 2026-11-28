import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { CancellationToken } from 'vscode';
import {
  applyMergeResolutions,
  parseMergeConflictFile,
  type MergeCommitContext,
  type MergeResolutionInput,
  type ParsedMergeConflictFile,
} from '../ai/mergeResolution';
import type { AiReasoningEffort, AiReviewSettings, AiRuntimeConfig } from '../ai/providers';
import type { GitOperationResult } from '../git/models';
import { Logger } from '../log';
import { AiGenerationError } from '../ai/errors';
import { AiMergeResolverService } from './aiMergeResolver';
import type { GitRepository } from './gitService';

const MaxTextFileBytes = 4 * 1024 * 1024;
const MaxConflictChars = 120_000;
const MaxConflictBlocks = 80;

const BinaryExtensions = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.ico',
  '.tif',
  '.tiff',
  '.psd',
  '.ai',
  '.eps',
  '.heic',
  '.avif',
  '.pdf',
  '.zip',
  '.rar',
  '.7z',
  '.gz',
  '.tgz',
  '.bz2',
  '.xz',
  '.tar',
  '.jar',
  '.war',
  '.ear',
  '.wasm',
  '.mp3',
  '.mp4',
  '.mov',
  '.avi',
  '.mkv',
  '.wav',
  '.flac',
  '.ogg',
  '.webm',
  '.glb',
  '.fbx',
  '.blend',
  '.onnx',
  '.safetensors',
  '.pt',
  '.pth',
  '.ckpt',
  '.h5',
  '.tflite',
  '.pb',
  '.mlmodel',
  '.gguf',
  '.ggml',
  '.3ds',
  '.max',
  '.ma',
  '.mb',
  '.ttf',
  '.otf',
  '.woff',
  '.woff2',
  '.eot',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
  '.ppt',
  '.pptx',
  '.sqlite',
  '.db',
  '.bin',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.class',
  '.pyc',
  '.o',
  '.a',
  '.lib',
]);

export type AiMergeChoiceKind = 'binary' | 'missing-side' | 'too-large' | 'unreadable' | 'ai-failed';

export interface AiMergeChoice {
  path: string;
  kind: AiMergeChoiceKind;
  reason: string;
  oursAvailable: boolean;
  theirsAvailable: boolean;
  aiError?: string;
}

export interface AiTextConflict {
  path: string;
  parsed: ParsedMergeConflictFile;
}

export interface AiConflictScan {
  text: AiTextConflict[];
  choices: AiMergeChoice[];
}

export interface AiResolvedFile {
  path: string;
  blocks: number;
}

function looksBinary(buffer: Buffer): boolean {
  return buffer.includes(0);
}

function utf8Text(buffer: Buffer): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    return undefined;
  }
}

export class AiMergeService {
  constructor(private readonly _resolver = new AiMergeResolverService()) {}

  mergeForAi(repository: GitRepository, sourceRef: string): Promise<GitOperationResult> {
    return repository.mergeBranchForAi(sourceRef);
  }

  async scanConflicts(repository: GitRepository): Promise<AiConflictScan> {
    const state = await repository.getMergeState();
    const text: AiTextConflict[] = [];
    const choices: AiMergeChoice[] = [];
    if (state == null) return { text, choices };

    for (const filePath of state.conflicts) {
      const stages = await repository.getConflictStages(filePath);
      const oursAvailable = stages.some(stage => stage.stage === 2);
      const theirsAvailable = stages.some(stage => stage.stage === 3);
      if (!oursAvailable || !theirsAvailable) {
        choices.push({
          path: filePath,
          kind: 'missing-side',
          reason: oursAvailable
            ? '合并分支删除了该文件，需选择保留还是删除'
            : '当前分支删除了该文件，需选择保留还是删除',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      const extension = path.extname(filePath).toLowerCase();
      if (BinaryExtensions.has(extension)) {
        choices.push({
          path: filePath,
          kind: 'binary',
          reason: `二进制或资源文件（${extension || '未知类型'}）无法由 AI 安全合并`,
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      const absolute = path.join(repository.root, filePath);
      let stat;
      try {
        stat = await fs.lstat(absolute);
      } catch (error) {
        Logger.error('AiMergeService.scanConflicts.stat', `${this._rootPath(repository, filePath)}: ${String(error)}`);
        choices.push({
          path: filePath,
          kind: 'unreadable',
          reason: '无法读取工作区中的冲突文件',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      if (stat.isSymbolicLink() || !stat.isFile()) {
        choices.push({
          path: filePath,
          kind: 'binary',
          reason: '符号链接、子模块或非普通文件无法由 AI 安全合并',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      if (stat.size > MaxTextFileBytes) {
        choices.push({
          path: filePath,
          kind: 'too-large',
          reason: `文件过大（${Math.round(stat.size / 1024)} KB），超出 AI 合并上限`,
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      let buffer: Buffer;
      try {
        buffer = await fs.readFile(absolute);
      } catch (error) {
        Logger.error('AiMergeService.scanConflicts.read', `${this._rootPath(repository, filePath)}: ${String(error)}`);
        choices.push({
          path: filePath,
          kind: 'unreadable',
          reason: '无法读取工作区中的冲突文件',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      if (looksBinary(buffer)) {
        choices.push({
          path: filePath,
          kind: 'binary',
          reason: '检测到二进制内容，无法由 AI 安全合并',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      const content = utf8Text(buffer);
      if (content == null) {
        choices.push({
          path: filePath,
          kind: 'unreadable',
          reason: '文件不是有效的 UTF-8 文本',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      const parsed = parseMergeConflictFile(content);
      if (parsed == null) {
        choices.push({
          path: filePath,
          kind: 'unreadable',
          reason: '未找到可解析的冲突标记',
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      const conflictChars = parsed.blocks.reduce(
        (total, block) => total + block.ours.length + block.theirs.length + (block.base?.length ?? 0),
        0,
      );
      if (parsed.blocks.length > MaxConflictBlocks || conflictChars > MaxConflictChars) {
        choices.push({
          path: filePath,
          kind: 'too-large',
          reason: `冲突内容过大（${parsed.blocks.length} 个冲突块），超出 AI 合并上限`,
          oursAvailable,
          theirsAvailable,
        });
        continue;
      }

      text.push({ path: filePath, parsed });
    }

    return { text, choices };
  }

  async resolveTextConflict(
    repository: GitRepository,
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    conflict: AiTextConflict,
    targetBranch: string,
    sourceBranch: string,
    sourceCommits: readonly string[],
    token?: CancellationToken,
  ): Promise<AiResolvedFile> {
    const input: MergeResolutionInput = {
      path: conflict.path,
      targetBranch,
      sourceBranch,
      parsed: conflict.parsed,
      sourceCommits,
    };
    const resolutions = await this._resolver.resolveConflicts(
      settings,
      reasoningEffort,
      config,
      apiKey,
      input,
      token,
    );
    if (token?.isCancellationRequested) {
      throw new AiGenerationError('已取消 AI 合并请求。', 'cancelled');
    }

    const merged = applyMergeResolutions(conflict.parsed, resolutions);
    const absolute = path.join(repository.root, conflict.path);

    let currentBuffer: Buffer;
    try {
      currentBuffer = await fs.readFile(absolute);
    } catch (error) {
      throw new AiGenerationError(`读取冲突文件失败：${String(error)}`, 'response');
    }
    const current = utf8Text(currentBuffer);
    if (current == null || current.replace(/\r\n/g, '\n') !== conflict.parsed.content) {
      throw new AiGenerationError('文件在 AI 处理期间被修改，已停止自动写入。', 'response');
    }
    if (token?.isCancellationRequested) {
      throw new AiGenerationError('已取消 AI 合并请求。', 'cancelled');
    }

    try {
      await fs.writeFile(absolute, merged, 'utf8');
    } catch (error) {
      throw new AiGenerationError(`写入合并结果失败：${String(error)}`, 'response');
    }

    const staged = await repository.stageConflict(conflict.path);
    if (!staged.ok) {
      Logger.error('AiMergeService.resolveTextConflict.stage', `${this._rootPath(repository, conflict.path)}: ${staged.message}`);
      throw new AiGenerationError(`合并结果已写入但暂存失败：${staged.message}`, 'response');
    }
    return { path: conflict.path, blocks: conflict.parsed.blocks.length };
  }

  async generateCommitMessage(
    repository: GitRepository,
    settings: AiReviewSettings,
    reasoningEffort: AiReasoningEffort,
    config: AiRuntimeConfig,
    apiKey: string,
    context: MergeCommitContext,
    token?: CancellationToken,
  ): Promise<string> {
    const staged = await repository.getStagedChanges();
    if (!staged.ok) {
      throw new AiGenerationError(`读取暂存内容失败：${staged.message}`, 'response');
    }
    if (staged.changes == null) {
      throw new AiGenerationError('没有可用于生成合并提交信息的已暂存内容。', 'response');
    }
    return this._resolver.generateCommitMessage(
      settings,
      reasoningEffort,
      config,
      apiKey,
      staged.changes,
      context,
      token,
    );
  }

  private _rootPath(repository: GitRepository, filePath: string): string {
    return `${repository.root}/${filePath}`;
  }
}
