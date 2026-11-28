import { NullSeparator } from './parsers';

export interface GitStagedChanges {
  files: string[];
  stat: string;
  patch: string;
  branch?: string;
}

export interface GitRunSummary {
  ok: boolean;
  stdout: string;
  stderr?: string;
  code?: number | string;
}

export type GitStagedChangesResult =
  | { ok: true; changes?: GitStagedChanges }
  | { ok: false; message: string };

// git 执行失败与暂存区为空必须区分：前者要让调用方报错，后者才是"没有可提交内容"。
export function resolveStagedChanges(
  names: GitRunSummary,
  stat: GitRunSummary,
  patch: GitRunSummary,
  branch: string | undefined,
): GitStagedChangesResult {
  if (!names.ok) {
    const detail = names.stderr?.trim() || `git 退出码 ${names.code ?? '未知'}`;
    return { ok: false, message: `git diff --cached 失败：${detail}` };
  }

  const files = names.stdout.split(NullSeparator).filter(Boolean);
  if (files.length === 0) return { ok: true };

  return {
    ok: true,
    changes: {
      files,
      stat: stat.ok ? stat.stdout.trim() : '',
      patch: patch.ok ? patch.stdout : '',
      branch,
    },
  };
}