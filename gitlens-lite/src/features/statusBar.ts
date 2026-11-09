import { StatusBarAlignment, window, type Disposable, type StatusBarItem } from 'vscode';
import { Config } from '../config';
import { Commands, ConfigKeys } from '../constants';
import { formatCommit } from '../git/formats';
import type { GitBlameLine } from '../git/models';
import { buildCommitHover } from './markdown';

export interface StatusBarBlame {
  root: string;
  line: GitBlameLine;
}

export class StatusBar implements Disposable {
  private _item: StatusBarItem;
  private _disposed = false;

  constructor() {
    this._item = this._createItem();
  }

  private _createItem(): StatusBarItem {
    const alignment = Config.get<string>(ConfigKeys.statusBarAlignment, 'right');
    const item = window.createStatusBarItem(
      alignment === 'left' ? StatusBarAlignment.Left : StatusBarAlignment.Right,
      100,
    );
    item.name = 'GitLens Lite';
    return item;
  }

  reload(): void {
    const alignment = Config.get<string>(ConfigKeys.statusBarAlignment, 'right');
    const current = this._item.alignment === StatusBarAlignment.Left ? 'left' : 'right';
    if (current === alignment) return;
    this._item.dispose();
    this._item = this._createItem();
  }

  update(data: StatusBarBlame): void {
    if (this._disposed) return;

    const enabled = Config.get(ConfigKeys.statusBarEnabled, true) && Config.get(ConfigKeys.enabled, true);
    if (!enabled) {
      this.hide();
      return;
    }

    const { line, root } = data;
    const locale = Config.getLocale();
    const text = line.isUncommitted
      ? '未提交的更改'
      : formatCommit(Config.get(ConfigKeys.statusBarFormat, '${author}, ${ago}'), {
          sha: line.sha,
          author: line.author,
          authorEmail: line.authorEmail,
          authorDate: line.authorDate,
          subject: line.summary,
          message: line.summary,
          isUncommitted: line.isUncommitted,
        }, { locale });

    this._item.text = `$(git-commit) ${text}`;
    this._item.tooltip = buildCommitHover({
      root,
      sha: line.sha,
      author: line.author,
      authorEmail: line.authorEmail,
      authorDate: line.authorDate,
      subject: line.summary,
      isUncommitted: line.isUncommitted,
      locale,
    });

    if (line.isUncommitted) {
      this._item.command = undefined;
    } else {
      this._item.command = {
        command: Commands.showCommitDetails,
        title: '显示提交详情',
        arguments: [{ root, sha: line.sha }],
      };
    }

    this._item.show();
  }

  hide(): void {
    this._item.hide();
  }

  dispose(): void {
    this._disposed = true;
    this._item.dispose();
  }
}
