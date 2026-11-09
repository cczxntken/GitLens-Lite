export interface FormatCommit {
  sha: string;
  author: string;
  authorEmail: string;
  authorDate: Date;
  subject: string;
  message?: string;
  isUncommitted?: boolean;
}

export interface FormatOptions {
  locale: string;
  now?: number;
}

export function isZhLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh');
}

export function authorInitials(author: string): string {
  const words = author.trim().split(/[\s._-]+/u).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) {
    return [...words[0]!].slice(0, 2).join('').toUpperCase();
  }
  return words
    .slice(0, 2)
    .map(word => [...word][0] ?? '')
    .join('')
    .toUpperCase();
}

export function truncateText(value: string, maxLength: number): string {
  const chars = [...value];
  if (chars.length <= maxLength) return value;
  return `${chars.slice(0, Math.max(0, maxLength - 1)).join('')}…`;
}

export function formatRelativeDate(date: Date, locale: string, now = Date.now()): string {
  const zh = isZhLocale(locale);
  const seconds = Math.max(0, Math.floor((now - date.getTime()) / 1000));

  if (seconds < 45) return zh ? '刚刚' : 'just now';

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return zh ? `${minutes} 分钟前` : `${minutes} min ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return zh ? `${hours} 小时前` : `${hours} hr ago`;

  const days = Math.floor(hours / 24);
  if (days < 30) return zh ? `${days} 天前` : `${days} d ago`;

  const months = Math.floor(days / 30);
  if (months < 12) return zh ? `${months} 个月前` : `${months} mo ago`;

  const years = Math.floor(days / 365);
  return zh ? `${years} 年前` : `${years} yr ago`;
}

export function formatDateOnly(date: Date): string {
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDateTime(date: Date, locale: string): string {
  if (Number.isNaN(date.getTime()) || date.getTime() <= 0) return '';
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  } catch {
    return date.toISOString();
  }
}

export function formatCommit(template: string, commit: FormatCommit, options: FormatOptions): string {
  const { locale } = options;
  const now = options.now ?? Date.now();
  const message = (commit.message ?? commit.subject).split('\n')[0] ?? '';
  const values: Record<string, string> = {
    author: commit.author || (isZhLocale(locale) ? '未知作者' : 'Unknown author'),
    authorEmail: commit.authorEmail,
    authorInitials: authorInitials(commit.author),
    ago: commit.isUncommitted ? (isZhLocale(locale) ? '刚刚' : 'just now') : formatRelativeDate(commit.authorDate, locale, now),
    date: formatDateOnly(commit.authorDate),
    message,
    shortSha: commit.sha.slice(0, 7),
    sha: commit.sha,
  };

  return template.replace(/\$\{([a-zA-Z]+)(?:\|(\d+))?\}/g, (token, name: string, limit?: string) => {
    const value = values[name];
    if (value == null) return token;
    const maxLength = limit == null ? undefined : Number(limit);
    return maxLength != null && Number.isFinite(maxLength) ? truncateText(value, maxLength) : value;
  });
}
