import type {
  GitBlame,
  GitBlameHunk,
  GitBlameLine,
  GitBranch,
  GitChangeHunk,
  GitCommit,
  GitCommitFile,
  GitContributor,
  GitFileStatus,
  GitRef,
  GitRemote,
  GitStash,
  GitStatusFile,
  GitTag,
} from './models';

export const FieldSeparator = '\x1f';
export const RecordSeparator = '\x1e';
export const NullSeparator = '\0';

export const CommitLogFormat = [
  '%H',
  '%h',
  '%P',
  '%an',
  '%ae',
  '%at',
  '%cn',
  '%ce',
  '%ct',
  '%d',
  '%s',
].join('%x1f') + '%x1e';

export const BranchRefFormat = [
  '%(refname)',
  '%(refname:short)',
  '%(objectname)',
  '%(upstream:short)',
  '%(upstream:track)',
  '%(committerdate:unix)',
  '%(contents:subject)',
].join('%00');

export const TagRefFormat = [
  '%(refname:short)',
  '%(objectname)',
  '%(*objectname)',
  '%(creatordate:unix)',
  '%(contents:subject)',
].join('%00');

export const StashFormat = ['%gd', '%H', '%ct', '%gs'].join('%x1f');

export function shortSha(sha: string): string {
  return sha.length > 7 ? sha.slice(0, 7) : sha;
}

function toDate(seconds: string | undefined): Date | undefined {
  const value = Number(seconds);
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return new Date(value * 1000);
}

function cleanRecord(record: string): string {
  return record.replace(/^\r?\n+/, '').replace(/\r?\n+$/, '');
}

export function parseDecorations(raw: string, remotes: readonly string[] = []): GitRef[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const content = trimmed.startsWith('(') && trimmed.endsWith(')') ? trimmed.slice(1, -1) : trimmed;
  const refs: GitRef[] = [];
  const seen = new Set<string>();
  const remoteNames = [...remotes].sort((a, b) => b.length - a.length);

  const add = (ref: GitRef): void => {
    const key = `${ref.type}:${ref.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(ref);
  };

  for (const token of content.split(', ')) {
    const ref = token.trim();
    if (!ref) continue;

    const arrowIndex = ref.indexOf(' -> ');
    if (arrowIndex !== -1) {
      const source = ref.slice(0, arrowIndex);
      const target = ref.slice(arrowIndex + 4);
      if (source === 'HEAD') {
        add({ type: 'head', name: 'HEAD', isCurrent: true });
        add({ type: 'branch', name: target, isCurrent: true });
      } else if (target) {
        add({ type: 'remote', name: target });
      }
      continue;
    }

    if (ref === 'HEAD') {
      add({ type: 'head', name: 'HEAD' });
      continue;
    }

    if (ref.startsWith('tag: ')) {
      add({ type: 'tag', name: ref.slice(5) });
      continue;
    }

    const remote = remoteNames.find(name => ref.startsWith(`${name}/`));
    if (remote != null) {
      add({ type: 'remote', name: ref });
    } else {
      add({ type: 'branch', name: ref });
    }
  }

  return refs;
}

export function parseCommitLog(output: string, remotes: readonly string[] = []): GitCommit[] {
  const commits: GitCommit[] = [];
  for (const record of output.split(RecordSeparator)) {
    const clean = cleanRecord(record);
    if (!clean) continue;

    const parts = clean.split(FieldSeparator);
    if (parts.length < 10) continue;

    const sha = parts[0]!;
    const subject = parts.slice(10).join(FieldSeparator);
    const authorDate = toDate(parts[5]);
    const committerDate = toDate(parts[8]);
    commits.push({
      sha,
      shortSha: parts[1] || shortSha(sha),
      parents: parts[2] ? parts[2].split(' ').filter(Boolean) : [],
      author: parts[3] || '',
      authorEmail: parts[4] || '',
      authorDate: authorDate ?? new Date(0),
      committer: parts[6] || '',
      committerEmail: parts[7] || '',
      committerDate: committerDate ?? new Date(0),
      subject: subject || '(无提交信息)',
      message: subject || '(无提交信息)',
      refs: parseDecorations(parts[9] ?? '', remotes),
    });
  }
  return commits;
}

export function parseBranches(
  output: string,
  currentBranch: string | undefined,
  remoteNames: readonly string[] = [],
): GitBranch[] {
  const branches: GitBranch[] = [];

  for (const line of output.split('\n')) {
    const clean = line.replace(/\r$/, '');
    if (!clean) continue;

    const fields = clean.split(NullSeparator);
    if (fields.length < 7) continue;

    const [fullName, name, sha, upstream, track, date, subject] = fields as [
      string,
      string,
      string,
      string,
      string,
      string,
      string,
    ];
    if (!fullName.startsWith('refs/heads/') && !fullName.startsWith('refs/remotes/')) continue;
    if (fullName.startsWith('refs/remotes/') && name.endsWith('/HEAD')) continue;

    const isRemote = fullName.startsWith('refs/remotes/');
    const trackInfo = track ?? '';
    const ahead = Number(/ahead (\d+)/.exec(trackInfo)?.[1] ?? 0);
    const behind = Number(/behind (\d+)/.exec(trackInfo)?.[1] ?? 0);
    const remote = isRemote ? name.split('/')[0] : remoteNames.find(r => upstream === r || upstream?.startsWith(`${r}/`));

    branches.push({
      name,
      fullName,
      sha,
      isRemote,
      isCurrent: !isRemote && currentBranch != null && name === currentBranch,
      remote,
      upstream: upstream || undefined,
      ahead,
      behind,
      date: toDate(date),
      subject: subject || undefined,
    });
  }

  return branches;
}

export function parseMergeConflictFiles(message: string): string[] {
  const files: string[] = [];
  let inConflicts = false;

  for (const line of message.split(/\r?\n/)) {
    if (line.trim() === '# Conflicts:') {
      inConflicts = true;
      continue;
    }
    if (!inConflicts) continue;
    if (!line.startsWith('#')) {
      inConflicts = false;
      continue;
    }
    const file = line.replace(/^#\s?/, '').trim();
    if (file) files.push(file);
  }

  return files;
}

export function parseMergeSource(message: string): string | undefined {
  const firstLine = message.split(/\r?\n/, 1)[0]?.trim() ?? '';
  const branch = /^Merge (?:remote-tracking )?branch '([^']+)'/.exec(firstLine);
  if (branch != null) return branch[1];
  const tag = /^Merge tag '([^']+)'/.exec(firstLine);
  return tag?.[1];
}

export function parseRemotes(output: string): GitRemote[] {
  const map = new Map<string, GitRemote>();

  for (const line of output.split('\n')) {
    const clean = line.replace(/\r$/, '');
    if (!clean) continue;

    const match = /^(\S+)\t(.+) \((fetch|push)\)$/.exec(clean);
    if (!match) continue;

    const name = match[1]!;
    const url = match[2]!;
    const kind = match[3]!;
    const existing = map.get(name) ?? { name, fetchUrl: '', pushUrl: '' };
    if (kind === 'fetch') {
      existing.fetchUrl = url;
    } else {
      existing.pushUrl = url;
    }
    map.set(name, existing);
  }

  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function parseTags(output: string): GitTag[] {
  const tags: GitTag[] = [];

  for (const line of output.split('\n')) {
    const clean = line.replace(/\r$/, '');
    if (!clean) continue;

    const fields = clean.split(NullSeparator);
    if (fields.length < 5) continue;

    const [name, objectSha, derefSha, date, subject] = fields as [string, string, string, string, string];
    const isAnnotated = Boolean(derefSha) && derefSha !== objectSha;
    tags.push({
      name,
      sha: derefSha || objectSha,
      date: toDate(date),
      subject: subject || undefined,
      isAnnotated,
    });
  }

  return tags.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
}

export function parseStashes(output: string): GitStash[] {
  const stashes: GitStash[] = [];

  for (const line of output.split('\n')) {
    const clean = line.replace(/\r$/, '');
    if (!clean) continue;

    const fields = clean.split(FieldSeparator);
    if (fields.length < 4) continue;

    const [ref, sha, date, message] = fields as [string, string, string, string];
    stashes.push({
      index: Number(/stash@\{(\d+)\}/.exec(ref)?.[1] ?? stashes.length),
      sha,
      date: toDate(date),
      message: message || '贮藏',
    });
  }

  return stashes;
}

function statusFromCode(code: string, untracked: boolean): GitFileStatus {
  if (untracked) return 'untracked';
  if (code === '?') return 'untracked';
  if (code === '!') return 'ignored';
  if (code === 'A') return 'added';
  if (code === 'D') return 'deleted';
  if (code === 'R') return 'renamed';
  if (code === 'C') return 'copied';
  if (code === 'U' || code === 'M' || code === 'T') return 'modified';
  return 'unknown';
}

export function parseStatus(output: string): GitStatusFile[] {
  const parts = output.split(NullSeparator);
  const files: GitStatusFile[] = [];

  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry || entry.length < 4) continue;

    const x = entry[0]!;
    const y = entry[1]!;
    const path = entry.slice(3);
    let oldPath: string | undefined;

    if (x === 'R' || x === 'C') {
      oldPath = parts[i + 1];
      i += 1;
    }

    const staged = x !== ' ' && x !== '?' && x !== '!';
    const workingTree = y !== ' ' && y !== '?' && y !== '!';
    const conflicted =
      x === 'U' ||
      y === 'U' ||
      (x === 'A' && y === 'A') ||
      (x === 'D' && y === 'D') ||
      (x === 'D' && y === 'U') ||
      (x === 'U' && y === 'D');

    let status: GitFileStatus;
    if (x === '?') {
      status = 'untracked';
    } else if (x === '!') {
      status = 'ignored';
    } else if (conflicted) {
      status = 'conflicted';
    } else if (workingTree) {
      status = statusFromCode(y, false);
    } else {
      status = statusFromCode(x, false);
    }

    files.push({ path, oldPath, status, staged, workingTree });
  }

  return files;
}

export function parseBlame(output: string, filePath: string): GitBlame {
  const lines: GitBlameLine[] = [];
  const headerPattern = /^(\^?[0-9a-f]{40,64}) (\d+) (\d+)(?: (\d+))?$/;

  let current:
    | {
        sha: string;
        line: number;
        author: string;
        authorEmail: string;
        authorTime: number;
        summary: string;
      }
    | undefined;

  for (const raw of output.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const header = headerPattern.exec(line);
    if (header != null) {
      current = {
        sha: header[1]!.replace(/^\^/, ''),
        line: Number(header[3]),
        author: '',
        authorEmail: '',
        authorTime: 0,
        summary: '',
      };
      continue;
    }

    if (current == null) continue;

    if (line.startsWith('author ')) {
      current.author = line.slice(7);
    } else if (line.startsWith('author-mail ')) {
      const mail = line.slice(12);
      current.authorEmail = /<(.*)>/.exec(mail)?.[1] ?? mail.trim();
    } else if (line.startsWith('author-time ')) {
      current.authorTime = Number(line.slice(12)) || 0;
    } else if (line.startsWith('summary ')) {
      current.summary = line.slice(8);
    } else if (line.startsWith('\t')) {
      const isUncommitted = /^0+$/.test(current.sha);
      lines.push({
        line: current.line,
        sha: current.sha,
        shortSha: shortSha(current.sha),
        author: current.author,
        authorEmail: current.authorEmail,
        authorDate: new Date(current.authorTime * 1000),
        summary: current.summary,
        isUncommitted,
      });
      current = undefined;
    }
  }

  lines.sort((a, b) => a.line - b.line);

  const hunks: GitBlameHunk[] = [];
  for (const line of lines) {
    const previous = hunks.at(-1);
    if (
      previous != null &&
      previous.sha === line.sha &&
      previous.startLine + previous.lineCount === line.line
    ) {
      previous.lineCount += 1;
      continue;
    }
    hunks.push({
      sha: line.sha,
      author: line.author,
      authorEmail: line.authorEmail,
      authorDate: line.authorDate,
      summary: line.summary,
      isUncommitted: line.isUncommitted,
      startLine: line.line,
      lineCount: 1,
    });
  }

  const byLine = new Map<number, GitBlameLine>();
  for (const line of lines) {
    byLine.set(line.line, line);
  }

  return { filePath, lines, hunks, byLine };
}

export function parseDiffHunks(output: string): GitChangeHunk[] {
  const hunks: GitChangeHunk[] = [];
  const pattern = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  for (const raw of output.split('\n')) {
    const match = pattern.exec(raw);
    if (match == null) continue;

    const oldCount = match[2] == null ? 1 : Number(match[2]);
    const newStart = Number(match[3]);
    const newCount = match[4] == null ? 1 : Number(match[4]);

    if (newCount === 0) {
      hunks.push({
        startLine: Math.max(1, newStart + 1),
        lineCount: 0,
        type: 'deleted',
        deletedLines: oldCount,
      });
      continue;
    }

    hunks.push({
      startLine: Math.max(1, newStart),
      lineCount: newCount,
      type: oldCount === 0 ? 'added' : 'modified',
      deletedLines: oldCount,
    });
  }

  return hunks;
}

export function parseNumstat(output: string): GitCommitFile[] {
  const files: GitCommitFile[] = [];
  const parts = output.split(NullSeparator);

  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (!entry) continue;

    const fields = entry.split('\t');
    if (fields.length < 3) continue;

    const additionsRaw = fields[0]!;
    const deletionsRaw = fields[1]!;
    let path = fields.slice(2).join('\t');
    let oldPath: string | undefined;

    if (!path) {
      oldPath = parts[i + 1];
      path = parts[i + 2] ?? '';
      i += 2;
    }

    if (!path) continue;

    const binary = additionsRaw === '-' || deletionsRaw === '-';
    const additions = binary ? 0 : Number(additionsRaw) || 0;
    const deletions = binary ? 0 : Number(deletionsRaw) || 0;

    files.push({
      path,
      oldPath,
      status: binary ? 'modified' : additions > 0 && deletions === 0 ? 'added' : additions === 0 && deletions > 0 ? 'deleted' : 'modified',
      additions,
      deletions,
      binary,
    });
  }

  return files;
}

export function parseNameStatus(output: string): Array<{ path: string; oldPath?: string; status: GitFileStatus }> {
  const files: Array<{ path: string; oldPath?: string; status: GitFileStatus }> = [];
  const parts = output.split(NullSeparator);

  for (let i = 0; i < parts.length; i++) {
    const code = parts[i];
    if (!code) continue;

    if (code.startsWith('R') || code.startsWith('C')) {
      const oldPath = parts[i + 1];
      const path = parts[i + 2];
      i += 2;
      if (!path) continue;
      files.push({ path, oldPath, status: code.startsWith('R') ? 'renamed' : 'copied' });
      continue;
    }

    const path = parts[i + 1];
    i += 1;
    if (!path) continue;

    const status: GitFileStatus =
      code === 'A'
        ? 'added'
        : code === 'D'
          ? 'deleted'
          : code === 'M' || code === 'T'
            ? 'modified'
            : 'unknown';
    files.push({ path, status });
  }

  return files;
}

export function mergeNameStatus(
  files: GitCommitFile[],
  statuses: Array<{ path: string; oldPath?: string; status: GitFileStatus }>,
): GitCommitFile[] {
  const byPath = new Map(statuses.map(item => [item.path, item]));
  const merged = files.map(file => {
    const status = byPath.get(file.path);
    if (status == null) return file;
    return {
      ...file,
      status: status.status,
      oldPath: status.oldPath ?? file.oldPath,
    };
  });

  const known = new Set(merged.map(file => file.path));
  for (const status of statuses) {
    if (known.has(status.path)) continue;
    merged.push({
      path: status.path,
      oldPath: status.oldPath,
      status: status.status,
      additions: 0,
      deletions: 0,
      binary: false,
    });
  }

  return merged.sort((a, b) => a.path.localeCompare(b.path));
}

interface RawIdentity {
  name: string;
  email: string;
  date: Date;
}

export interface RawCommit {
  parents: string[];
  tree: string;
  author: RawIdentity;
  committer: RawIdentity;
  message: string;
  subject: string;
  body: string;
}

function parseIdentity(value: string): RawIdentity {
  const match = /^(.*?) <(.*)> (\d+) ([+-]\d{4})$/.exec(value);
  if (match == null) {
    return { name: value, email: '', date: new Date(0) };
  }
  return {
    name: match[1]!,
    email: match[2]!,
    date: new Date(Number(match[3]) * 1000),
  };
}

export function parseRawCommit(output: string): RawCommit {
  const lines = output.split('\n');
  let index = 0;
  const parents: string[] = [];
  let tree = '';
  let author: RawIdentity = { name: '', email: '', date: new Date(0) };
  let committer: RawIdentity = { name: '', email: '', date: new Date(0) };

  for (; index < lines.length; index++) {
    const line = lines[index]!;
    if (line === '') {
      index += 1;
      break;
    }
    if (line.startsWith(' ')) continue;
    if (line.startsWith('tree ')) {
      tree = line.slice(5);
    } else if (line.startsWith('parent ')) {
      parents.push(line.slice(7));
    } else if (line.startsWith('author ')) {
      author = parseIdentity(line.slice(7));
    } else if (line.startsWith('committer ')) {
      committer = parseIdentity(line.slice(10));
    }
  }

  const message = lines.slice(index).join('\n');
  const firstBreak = message.indexOf('\n');
  const subject = (firstBreak === -1 ? message : message.slice(0, firstBreak)).trim();
  const body = firstBreak === -1 ? '' : message.slice(firstBreak + 1).trim();

  return {
    parents,
    tree,
    author,
    committer,
    message: message.trim(),
    subject: subject || '(无提交信息)',
    body,
  };
}

export function parseContributors(output: string): GitContributor[] {
  const contributors: GitContributor[] = [];

  for (const raw of output.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;

    const match = /^\s*(\d+)\t(.+?)(?: <([^>]*)>)?$/.exec(line);
    if (match == null) continue;

    contributors.push({
      commits: Number(match[1]),
      name: match[2]!.trim(),
      email: match[3] ?? '',
    });
  }

  return contributors.sort((a, b) => b.commits - a.commits);
}
