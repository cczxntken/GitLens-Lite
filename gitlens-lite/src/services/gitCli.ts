import { execFile } from 'node:child_process';
import { Logger } from '../log';

export interface GitRunOptions {
  allowFailure?: boolean;
  timeout?: number;
  maxBuffer?: number;
}

export interface GitRunResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  code: number | string;
}

const DefaultTimeout = 20_000;
const DefaultMaxBuffer = 32 * 1024 * 1024;

interface SpawnFailure {
  code?: string | number | null;
  killed?: boolean;
  message: string;
}

function describeSpawnError(error: SpawnFailure, stderr: string): string {
  if (error.code === 'ENOENT') return '未找到 git 可执行文件，请确认已安装 Git 并加入 PATH';
  if (error.killed) return 'git 命令执行超时';
  return stderr.trim() || error.message;
}

class GitCliImpl {
  run(cwd: string, args: string[], options: GitRunOptions = {}): Promise<GitRunResult> {
    const fullArgs = [
      '-c',
      'core.quotepath=false',
      '-c',
      'color.ui=false',
      '-c',
      'core.pager=cat',
      ...args,
    ];

    return new Promise(resolve => {
      execFile(
        'git',
        fullArgs,
        {
          cwd,
          timeout: options.timeout ?? DefaultTimeout,
          maxBuffer: options.maxBuffer ?? DefaultMaxBuffer,
          windowsHide: true,
          encoding: 'utf8',
          env: {
            ...process.env,
            GIT_OPTIONAL_LOCKS: '0',
            GIT_TERMINAL_PROMPT: '0',
            LC_ALL: 'C',
            LANG: 'C',
          },
        },
        (error, stdout, stderr) => {
          const ok = error == null;
          const failure = error as SpawnFailure | null;
          const code =
            failure == null
              ? 0
              : typeof failure.code === 'number' || typeof failure.code === 'string'
                ? failure.code
                : 1;
          if (!ok && options.allowFailure !== true) {
            Logger.error(
              `git ${args.slice(0, 3).join(' ')}`,
              `${cwd}: ${describeSpawnError(failure as SpawnFailure, stderr ?? '')}`,
            );
          }
          resolve({
            ok,
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            code,
          });
        },
      );
    });
  }
}

export const GitCli = new GitCliImpl();
