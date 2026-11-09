import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  authorInitials,
  formatCommit,
  formatRelativeDate,
  formatDateOnly,
  truncateText,
} from '../../src/git/formats';

test('authorInitials 生成姓名首字母', () => {
  assert.equal(authorInitials('张三'), '张三');
  assert.equal(authorInitials('Eric Amodio'), 'EA');
  assert.equal(authorInitials('mary-jane watson'), 'MJ');
  assert.equal(authorInitials(''), '?');
});

test('truncateText 按字符截断并追加省略号', () => {
  assert.equal(truncateText('abcdef', 4), 'abc…');
  assert.equal(truncateText('abc', 4), 'abc');
  assert.equal(truncateText('中文测试', 3), '中文…');
});

test('formatRelativeDate 中文与英文输出', () => {
  const now = new Date('2026-11-09T12:00:00Z').getTime();
  const date = new Date('2026-11-07T12:00:00Z');
  assert.equal(formatRelativeDate(date, 'zh-cn', now), '2 天前');
  assert.equal(formatRelativeDate(date, 'en', now), '2 d ago');
  assert.equal(formatRelativeDate(new Date(now - 30_000), 'zh-cn', now), '刚刚');
  assert.equal(formatRelativeDate(new Date(now - 15 * 60_000), 'zh-cn', now), '15 分钟前');
});

test('formatDateOnly 输出 ISO 日期', () => {
  assert.equal(formatDateOnly(new Date(2026, 6, 20)), '2026-07-20');
  assert.equal(formatDateOnly(new Date(0)), '');
});

test('formatCommit 替换占位符并支持截断', () => {
  const template = '${author}, ${ago} • ${message|8} (${shortSha})';
  const text = formatCommit(
    template,
    {
      sha: 'a'.repeat(40),
      author: '张三',
      authorEmail: 'zhangsan@example.com',
      authorDate: new Date('2026-11-07T12:00:00Z'),
      subject: '这是一个很长的提交信息',
    },
    { locale: 'zh-cn', now: new Date('2026-11-09T12:00:00Z').getTime() },
  );
  assert.equal(text, '张三, 2 天前 • 这是一个很长的… (aaaaaaa)');
});

test('formatCommit 支持未提交标记与未知占位符保留', () => {
  const text = formatCommit(
    '${author} ${ago} ${unknown}',
    {
      sha: '0'.repeat(40),
      author: 'Not Committed Yet',
      authorEmail: '',
      authorDate: new Date(),
      subject: '未提交',
      isUncommitted: true,
    },
    { locale: 'zh-cn' },
  );
  assert.ok(text.startsWith('Not Committed Yet 刚刚 ${unknown}'));
});
