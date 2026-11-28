import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as https from 'node:https';
import * as path from 'node:path';
import { Uri, type ExtensionContext } from 'vscode';
import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { authorInitials } from '../git/formats';
import { Logger } from '../log';
import { getAvatarUrl } from './avatar';

export interface AvatarPerson {
  author: string;
  authorEmail: string;
}

interface AvatarCacheEntry {
  promise: Promise<Uri | undefined>;
}

const AvatarFetchTimeout = 1800;
const MaxAvatarBytes = 2 * 1024 * 1024;

function avatarKey(person: AvatarPerson): string {
  return person.authorEmail.trim().toLowerCase() || person.author.trim().toLowerCase();
}

function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, character => {
    switch (character) {
      case '&':
        return '&amp;';
      case '<':
        return '&lt;';
      case '>':
        return '&gt;';
      case '"':
        return '&quot;';
      default:
        return '&#39;';
    }
  });
}

function isImage(buffer: Buffer): boolean {
  if (buffer.length < 12) return false;
  const png = buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpeg = buffer[0] === 0xff && buffer[1] === 0xd8;
  const gif = buffer.subarray(0, 3).toString('ascii') === 'GIF';
  const webp = buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP';
  return png || jpeg || gif || webp;
}

function downloadAvatar(url: string, redirects = 0): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | undefined;
    const finish = (error: Error | undefined, buffer?: Buffer): void => {
      if (settled) return;
      settled = true;
      if (timer != null) clearTimeout(timer);
      if (error != null) {
        reject(error);
      } else {
        resolve(buffer ?? Buffer.alloc(0));
      }
    };

    const request = https.get(
      url,
      {
        headers: {
          'User-Agent': 'gitlens-lite/1.24.0',
          Accept: 'image/png,image/jpeg,image/*;q=0.8',
        },
      },
      response => {
        const status = response.statusCode ?? 0;
        if (status >= 300 && status < 400 && response.headers.location && redirects < 3) {
          response.resume();
          downloadAvatar(new URL(response.headers.location, url).toString(), redirects + 1)
            .then(buffer => finish(undefined, buffer))
            .catch(error => finish(error as Error));
          return;
        }
        if (status !== 200) {
          response.resume();
          finish(new Error(`HTTP ${status}`));
          return;
        }

        const chunks: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MaxAvatarBytes) {
            request.destroy();
            finish(new Error('头像文件过大'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () => finish(undefined, Buffer.concat(chunks)));
        response.on('error', error => finish(error));
      },
    );

    timer = setTimeout(() => {
      request.destroy();
      finish(new Error('请求超时'));
    }, AvatarFetchTimeout);
    request.on('error', error => finish(error));
  });
}

async function isNonEmptyFile(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

class AvatarServiceImpl {
  private _root: string | undefined;
  private readonly _cache = new Map<string, AvatarCacheEntry>();

  initialize(context: ExtensionContext): void {
    this._root = path.join(context.globalStorageUri.fsPath, 'avatars');
  }

  async resolveAvatars(people: readonly AvatarPerson[]): Promise<Map<string, Uri>> {
    const avatars = new Map<string, Uri>();
    if (!Config.get(ConfigKeys.avatarsEnabled, true) || this._root == null) return avatars;

    const unique = new Map<string, AvatarPerson>();
    for (const person of people) {
      const key = avatarKey(person);
      if (!key || unique.has(key)) continue;
      unique.set(key, person);
    }

    await Promise.all(
      [...unique.entries()].map(async ([key, person]) => {
        const uri = await this._resolve(key, person);
        if (uri != null) {
          avatars.set(key, uri);
        }
      }),
    );
    return avatars;
  }

  key(person: AvatarPerson): string {
    return avatarKey(person);
  }

  private _resolve(key: string, person: AvatarPerson): Promise<Uri | undefined> {
    const cached = this._cache.get(key);
    if (cached != null) return cached.promise;

    const promise = this._load(key, person);
    this._cache.set(key, { promise });
    return promise;
  }

  private async _load(key: string, person: AvatarPerson): Promise<Uri | undefined> {
    const root = this._root;
    if (root == null) return undefined;

    try {
      await fs.mkdir(root, { recursive: true });
    } catch (error) {
      Logger.debug('AvatarService.mkdir', `${root}: ${String(error)}`);
      return undefined;
    }

    const digest = createHash('md5').update(key).digest('hex');
    const imagePath = path.join(root, `${digest}.png`);
    if (await isNonEmptyFile(imagePath)) {
      return Uri.file(imagePath);
    }

    if (person.authorEmail) {
      const downloaded = await this._download(person.authorEmail, imagePath);
      if (downloaded) {
        return Uri.file(imagePath);
      }
    }

    return this._initials(root, digest, person);
  }

  private async _download(email: string, target: string): Promise<boolean> {
    const url = getAvatarUrl(email, 64);
    if (url == null) return false;

    try {
      const buffer = await downloadAvatar(url);
      if (!isImage(buffer)) return false;
      await fs.writeFile(target, buffer);
      return true;
    } catch (error) {
      Logger.debug('AvatarService.download', `${email}: ${String(error)}`);
      return false;
    }
  }

  private async _initials(root: string, digest: string, person: AvatarPerson): Promise<Uri | undefined> {
    const filePath = path.join(root, `${digest}-initials.svg`);
    if (await isNonEmptyFile(filePath)) {
      return Uri.file(filePath);
    }

    const initials = escapeXml(authorInitials(person.author) || '?');
    const hue = Number.parseInt(digest.slice(0, 6), 16) % 360;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
<circle cx="32" cy="32" r="32" fill="hsl(${hue}, 55%, 42%)"/>
<text x="32" y="41" text-anchor="middle" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" font-size="26" font-weight="600" fill="#ffffff">${initials}</text>
</svg>`;

    try {
      await fs.writeFile(filePath, svg, 'utf8');
      return Uri.file(filePath);
    } catch (error) {
      Logger.debug('AvatarService.initials', `${filePath}: ${String(error)}`);
      return undefined;
    }
  }
}

export const AvatarService = new AvatarServiceImpl();
export { avatarKey };
