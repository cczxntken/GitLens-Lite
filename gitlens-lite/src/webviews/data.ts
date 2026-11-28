import {
  AiProviders,
  type AiCodeReviewSettings,
  type AiModelPreset,
  type AiProviderDefinition,
  type AiReviewSettings,
  type AiSettings,
} from '../ai/providers';
import type { MergeVerdict } from '../ai/mergeAnalysis';
import type { CodeReviewVerdict } from '../ai/codeReview';
import { Config } from '../config';
import { ConfigKeys } from '../constants';
import { authorInitials, formatDateTime, formatRelativeDate } from '../git/formats';
import type {
  GitBranch,
  GitBranchMetrics,
  GitCommit,
  GitCommitDetails,
  GitMergeState,
  GitRef,
} from '../git/models';
import { buildCommitGraph, type CommitGraph } from '../git/graph';
import { shortSha } from '../git/parsers';
import { getWebRemote } from '../git/remote';
import type { AiMergeChoiceKind } from '../services/aiMerge';
import type { AiSettingsService } from '../services/aiSettings';
import type { GitRepository } from '../services/gitService';
import { getAvatarUrl } from '../services/avatar';

export interface CommitDetailsPayload {
  placement: 'panel';
  root: string;
  repoName: string;
  sha: string;
  shortSha: string;
  subject: string;
  message: string;
  body: string;
  author: string;
  authorEmail: string;
  authorInitials: string;
  authorAvatar?: string;
  authorDate: number;
  authorDateText: string;
  authorRelative: string;
  committer: string;
  committerEmail: string;
  committerDateText: string;
  parents: string[];
  refs: Array<{ type: GitRef['type']; name: string }>;
  hasRemote: boolean;
  stats: { files: number; additions: number; deletions: number };
  files: Array<{
    path: string;
    oldPath?: string;
    status: string;
    additions: number;
    deletions: number;
    binary: boolean;
  }>;
  codeReview?: CodeReviewPayload;
}

function avatarsEnabled(): boolean {
  return Config.get(ConfigKeys.avatarsEnabled, true);
}

export async function createCommitDetailsPayload(
  repository: GitRepository,
  details: GitCommitDetails,
  locale: string,
  codeReview?: CodeReviewPayload,
): Promise<CommitDetailsPayload> {
  const remoteUrls = await repository.getRemoteUrls();
  const hasRemote = getWebRemote(remoteUrls) != null;
  const avatar = avatarsEnabled() && details.authorEmail ? getAvatarUrl(details.authorEmail, 80) : undefined;
  const body = details.message.startsWith(details.subject)
    ? details.message.slice(details.subject.length).trim()
    : details.message;

  return {
    placement: 'panel',
    root: repository.root,
    repoName: repository.name,
    sha: details.sha,
    shortSha: details.shortSha,
    subject: details.subject,
    message: details.message,
    body,
    author: details.author,
    authorEmail: details.authorEmail,
    authorInitials: authorInitials(details.author),
    authorAvatar: avatar,
    authorDate: details.authorDate.getTime(),
    authorDateText: formatDateTime(details.authorDate, locale),
    authorRelative: formatRelativeDate(details.authorDate, locale),
    committer: details.committer,
    committerEmail: details.committerEmail,
    committerDateText: formatDateTime(details.committerDate, locale),
    parents: details.parents,
    refs: details.refs.map(ref => ({ type: ref.type, name: ref.name })),
    hasRemote,
    stats: details.stats,
    files: details.files.map(file => ({
      path: file.path,
      oldPath: file.oldPath,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binary,
    })),
    codeReview,
  };
}

export interface BranchCommitPayload {
  sha: string;
  shortSha: string;
  subject: string;
  author: string;
  authorInitials: string;
  authorAvatar?: string;
  relative: string;
  refs: Array<{ type: GitRef['type']; name: string }>;
  isMerge: boolean;
}

export interface AnalysisStepPayload {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

export interface AiQaTurnPayload {
  id: string;
  question: string;
  answer: string;
  status: 'running' | 'done' | 'cancelled' | 'error';
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

export interface MergeAnalysisPayload {
  status: 'idle' | 'running' | 'done' | 'cancelled' | 'error';
  steps: AnalysisStepPayload[];
  output: string;
  reasoning: string;
  verdict?: MergeVerdict;
  error?: string;
  model?: string;
  providerLabel?: string;
  startedAt?: number;
  finishedAt?: number;
  qa?: AiQaTurnPayload[];
}

export interface CodeReviewPayload {
  status: 'idle' | 'running' | 'done' | 'cancelled' | 'error';
  steps: AnalysisStepPayload[];
  output: string;
  reasoning: string;
  verdict?: CodeReviewVerdict;
  error?: string;
  model?: string;
  providerLabel?: string;
  fileCount?: number;
  commitCount?: number;
  startedAt?: number;
  finishedAt?: number;
  qa?: AiQaTurnPayload[];
}

export interface BranchDetailsPayload {
  placement: 'panel';
  root: string;
  repoName: string;
  name: string;
  fullName: string;
  isRemote: boolean;
  isCurrent: boolean;
  remoteName?: string;
  upstream?: string;
  sha: string;
  shortSha: string;
  totalCommits: number;
  loadedCommits: number;
  hasMore: boolean;
  hasRemote: boolean;
  hasRemotes: boolean;
  tracking: {
    hasUpstream: boolean;
    ahead: number;
    behind: number;
  };
  current: {
    exists: boolean;
    name?: string;
    ahead: number;
    behind: number;
    mergeBase?: string;
  };
  analysis?: MergeAnalysisPayload;
  codeReview?: CodeReviewPayload;
  tip: {
    subject: string;
    author: string;
    authorInitials: string;
    authorAvatar?: string;
    dateText: string;
    relative: string;
  };
  commits: BranchCommitPayload[];
  graph: CommitGraph;
}

function commitAvatar(commit: GitCommit): string | undefined {
  return avatarsEnabled() && commit.authorEmail ? getAvatarUrl(commit.authorEmail, 60) : undefined;
}

function branchCommitPayload(commit: GitCommit, locale: string): BranchCommitPayload {
  return {
    sha: commit.sha,
    shortSha: commit.shortSha,
    subject: commit.subject,
    author: commit.author,
    authorInitials: authorInitials(commit.author),
    authorAvatar: commitAvatar(commit),
    relative: formatRelativeDate(commit.authorDate, locale),
    refs: commit.refs.map(ref => ({ type: ref.type, name: ref.name })),
    isMerge: commit.parents.length > 1,
  };
}

export async function createBranchDetailsPayload(
  repository: GitRepository,
  branch: GitBranch,
  currentBranch: string | undefined,
  commits: readonly GitCommit[],
  metrics: GitBranchMetrics,
  locale: string,
  analysis?: MergeAnalysisPayload,
  codeReview?: CodeReviewPayload,
): Promise<BranchDetailsPayload> {
  const [remoteUrls, remotes] = await Promise.all([repository.getRemoteUrls(), repository.getRemotes()]);
  const hasRemote = getWebRemote(remoteUrls) != null;
  const tipCommit = commits[0];
  const tip = tipCommit
    ? {
        subject: tipCommit.subject,
        author: tipCommit.author,
        authorInitials: authorInitials(tipCommit.author),
        authorAvatar: commitAvatar(tipCommit),
        dateText: formatDateTime(tipCommit.authorDate, locale),
        relative: formatRelativeDate(tipCommit.authorDate, locale),
      }
    : {
        subject: branch.subject ?? '(无提交信息)',
        author: '',
        authorInitials: '?',
        authorAvatar: undefined,
        dateText: branch.date ? formatDateTime(branch.date, locale) : '',
        relative: branch.date ? formatRelativeDate(branch.date, locale) : '',
      };

  return {
    placement: 'panel',
    root: repository.root,
    repoName: repository.name,
    name: branch.name,
    fullName: branch.fullName,
    isRemote: branch.isRemote,
    isCurrent: branch.isCurrent,
    remoteName: branch.remote,
    upstream: branch.upstream,
    sha: branch.sha,
    shortSha: shortSha(branch.sha),
    totalCommits: metrics.totalCommits,
    loadedCommits: commits.length,
    hasMore: metrics.totalCommits > commits.length,
    hasRemote,
    hasRemotes: remotes.length > 0,
    analysis,
    codeReview,
    tracking: {
      hasUpstream: branch.upstream != null,
      ahead: branch.ahead,
      behind: branch.behind,
    },
    current: {
      exists: currentBranch != null,
      name: currentBranch,
      ahead: metrics.aheadOfCurrent,
      behind: metrics.behindOfCurrent,
      mergeBase: metrics.mergeBase ? shortSha(metrics.mergeBase) : undefined,
    },
    tip,
    commits: commits.map(commit => branchCommitPayload(commit, locale)),
    graph: buildCommitGraph(commits.map(commit => ({ sha: commit.sha, parents: commit.parents }))),
  };
}



export type AiMergeStatus = 'running' | 'waiting' | 'ready' | 'committing' | 'error' | 'cancelled';

export interface AiMergeStepPayload {
  id: string;
  label: string;
  status: 'pending' | 'running' | 'done' | 'error';
  detail?: string;
}

export interface AiMergeChoicePayload {
  path: string;
  kind: AiMergeChoiceKind;
  reason: string;
  oursAvailable: boolean;
  theirsAvailable: boolean;
  selected?: 'ours' | 'theirs';
  aiError?: string;
}

export interface AiMergePayload {
  status: AiMergeStatus;
  message: string;
  source?: string;
  target?: string;
  steps: AiMergeStepPayload[];
  choices: AiMergeChoicePayload[];
  resolvedText: number;
  totalText: number;
  commitMessage?: string;
  commitMessageFallback?: boolean;
  commitMessageError?: string;
  error?: string;
}

export interface MergeConflictPayload {
  placement: 'panel';
  root: string;
  repoName: string;
  targetBranch?: string;
  source?: string;
  oursLabel: string;
  theirsLabel: string;
  conflicts: string[];
  resolvedFiles: string[];
  total: number;
  resolvedCount: number;
  canCommit: boolean;
  proposedMessage: string;
  aiMerge?: AiMergePayload;
}

export function createMergeConflictPayload(
  repository: GitRepository,
  state: GitMergeState,
  aiMerge?: AiMergePayload,
): MergeConflictPayload {
  return {
    placement: 'panel',
    root: repository.root,
    repoName: repository.name,
    targetBranch: state.targetBranch,
    source: state.source,
    oursLabel: state.targetBranch ?? '当前 HEAD',
    theirsLabel: state.source == null ? '合并分支' : state.source === state.targetBranch ? '远程版本' : state.source,
    conflicts: state.conflicts,
    resolvedFiles: state.resolvedFiles,
    total: state.conflicts.length + state.resolvedFiles.length,
    resolvedCount: state.resolvedFiles.length,
    canCommit: state.conflicts.length === 0 && (aiMerge == null || aiMerge.status === 'ready'),
    proposedMessage: aiMerge?.status === 'ready' && aiMerge.commitMessage ? aiMerge.commitMessage : state.proposedMessage,
    aiMerge,
  };
}


export type AiSettingsTab = 'general' | 'review' | 'codeReview';

export interface AiSettingsPanelPayload {
  placement: 'panel';
  activeTab: AiSettingsTab;
  providers: Array<{
    id: AiProviderDefinition['id'];
    label: string;
    description: string;
    baseUrl: string;
    defaultModel: string;
    apiKeyUrl: string;
    editableBaseUrl?: boolean;
    baseUrlHint?: string;
    modelPlaceholder?: string;
    modelPresets?: ReadonlyArray<AiModelPreset>;
  }>;
  general: {
    settings: AiSettings;
    apiKeyStates: Record<string, boolean>;
  };
  review: {
    settings: AiReviewSettings;
    apiKeyStates: Record<string, boolean>;
    baseUrls: Record<string, string>;
  };
  codeReview: {
    settings: AiCodeReviewSettings;
    apiKeyStates: Record<string, boolean>;
    baseUrls: Record<string, string>;
  };
}

export async function createAiSettingsPayload(
  settingsService: AiSettingsService,
  activeTab: AiSettingsTab,
): Promise<AiSettingsPanelPayload> {
  const general = settingsService.getSettings();
  const review = settingsService.getReviewSettings();
  const codeReview = settingsService.getCodeReviewSettings();
  const entries = await Promise.all(
    AiProviders.map(async provider => [provider.id, await settingsService.hasApiKey(provider.id)] as const),
  );
  const apiKeyStates = Object.fromEntries(entries);

  return {
    placement: 'panel',
    activeTab,
    providers: AiProviders.map(provider => ({
      id: provider.id,
      label: provider.label,
      description: provider.description,
      baseUrl: provider.baseUrl,
      defaultModel: provider.defaultModel,
      apiKeyUrl: provider.apiKeyUrl,
      editableBaseUrl: provider.editableBaseUrl,
      baseUrlHint: provider.baseUrlHint,
      modelPlaceholder: provider.modelPlaceholder,
      modelPresets: provider.modelPresets,
    })),
    general: { settings: general, apiKeyStates },
    review: { settings: review, apiKeyStates, baseUrls: general.baseUrls },
    codeReview: { settings: codeReview, apiKeyStates, baseUrls: general.baseUrls },
  };
}
