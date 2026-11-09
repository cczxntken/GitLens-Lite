import { MarkdownString } from 'vscode';
import { Commands, ConfigKeys } from '../constants';
import { formatDateTime, formatRelativeDate, truncateText } from '../git/formats';
import type { GitCommitDetails } from '../git/models';
import { Config } from '../config';
import { getAvatarUrl } from '../services/avatar';

export interface CommitHoverData {
  root: string;
  sha: string;
  author: string;
  authorEmail: string;
  authorDate: Date;
  subject: string;
  message?: string;
  isUncommitted?: boolean;
  stats?: GitCommitDetails['stats'];
  refs?: GitCommitDetails['refs'];
  locale: string;
}

export function commandLink(label: string, command: string, argument: unknown): string {
  return `[${label}](command:${command}?${encodeURIComponent(JSON.stringify(argument))})`;
}

export function buildCommitHover(data: CommitHoverData): MarkdownString {
  const markdown = new MarkdownString(undefined, true);
  markdown.supportThemeIcons = true;
  markdown.isTrusted = true;

  if (data.isUncommitted) {
    markdown.appendMarkdown(`**$(pencil) 未提交的更改**\n\n`);
    markdown.appendMarkdown(`该行存在于工作区中，尚未提交到 Git。`);
    return markdown;
  }

  const avatar =
    Config.get(ConfigKeys.avatarsEnabled, true) && data.authorEmail
      ? getAvatarUrl(data.authorEmail, 40)
      : undefined;

  if (avatar) {
    markdown.appendMarkdown(`![${data.author}](${avatar}) `);
  }
  markdown.appendMarkdown(`**${data.author}**  \n`);
  markdown.appendMarkdown(
    `${formatRelativeDate(data.authorDate, data.locale)} · ${formatDateTime(data.authorDate, data.locale)} · \`${data.sha.slice(0, 7)}\`\n\n`,
  );
  markdown.appendMarkdown(`---\n\n**${truncateText(data.subject, 120)}**\n\n`);

  const body = data.message?.trim();
  if (body && body !== data.subject) {
    markdown.appendMarkdown(`${truncateText(body, 600)}\n\n`);
  }

  if (data.stats != null) {
    markdown.appendMarkdown(
      `$(files) ${data.stats.files} 个文件 · $(diff-added) ${data.stats.additions} · $(diff-removed) ${data.stats.deletions}\n\n`,
    );
  }

  if (data.refs != null && data.refs.length > 0) {
    const labels = data.refs.slice(0, 4).map(ref => `\`${ref.name}\``).join(' ');
    markdown.appendMarkdown(`${labels}\n\n`);
  }

  markdown.appendMarkdown(
    [
      commandLink('查看提交', Commands.showCommitDetails, { root: data.root, sha: data.sha }),
      commandLink('复制哈希', Commands.copySha, { root: data.root, sha: data.sha }),
      commandLink('在浏览器中打开', Commands.openCommitOnRemote, { root: data.root, sha: data.sha }),
    ].join(' · '),
  );

  return markdown;
}
