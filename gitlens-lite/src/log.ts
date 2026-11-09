import { window, type OutputChannel } from 'vscode';

const Level = {
  debug: 'debug',
  info: 'info',
  error: 'error',
} as const;

type Level = (typeof Level)[keyof typeof Level];

class LoggerImpl {
  private readonly _channel: OutputChannel;
  private _debugEnabled = false;

  constructor() {
    this._channel = window.createOutputChannel('GitLens Lite');
  }

  setDebugEnabled(enabled: boolean): void {
    this._debugEnabled = enabled;
  }

  debug(scope: string, message: string): void {
    if (!this._debugEnabled) return;
    this._write(Level.debug, scope, message);
  }

  info(scope: string, message: string): void {
    this._write(Level.info, scope, message);
  }

  error(scope: string, error: unknown): void {
    this._write(Level.error, scope, this._describe(error));
  }

  show(): void {
    this._channel.show(true);
  }

  dispose(): void {
    this._channel.dispose();
  }

  private _describe(error: unknown): string {
    if (error instanceof Error) {
      return error.stack ?? error.message;
    }
    if (typeof error === 'string') return error;
    try {
      return JSON.stringify(error);
    } catch {
      return String(error);
    }
  }

  private _write(level: Level, scope: string, message: string): void {
    this._channel.appendLine(`${new Date().toISOString()} [${level}] ${scope}: ${message}`);
  }
}

export const Logger = new LoggerImpl();
