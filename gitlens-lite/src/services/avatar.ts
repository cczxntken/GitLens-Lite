import { createHash } from 'node:crypto';

export function getAvatarUrl(email: string, size = 32): string | undefined {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return undefined;
  const hash = createHash('md5').update(normalized).digest('hex');
  return `https://www.gravatar.com/avatar/${hash}?d=identicon&s=${size}`;
}
