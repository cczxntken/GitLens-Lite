import {
  Range,
  ThemeColor,
  window,
  workspace,
  OverviewRulerLane,
  DecorationRangeBehavior,
  commands,
  Uri,
  type DecorationOptions,
  type Disposable,
  type TextEditor,
  type TextEditorDecorationType,
} from 'vscode';
import { Config } from '../config';
import { ConfigKeys, ContextKeys } from '../constants';
import { formatCommit } from '../git/formats';
import type { GitBlame, GitBlameHunk } from '../git/models';
import type { GitFileChanges } from '../services/gitService';
import { GitService } from '../services/gitService';
import { StatusBar } from '../features/statusBar';
import { buildCommitHover } from '../features/markdown';
import { mixHexColors, toRgba } from './colors';

const HeatmapBuckets = 20;
const GutterMargin = '0 20px 0 0';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function textWidth(value: string): number {
  let width = 0;
  for (const char of value) {
    width += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/u.test(char)
      ? 2
      : 1;
  }
  return width;
}

export class AnnotationsController implements Disposable {
  private readonly _disposables: Disposable[] = [];
  private readonly _timers = new Map<string, NodeJS.Timeout>();
  private readonly _statusBar = new StatusBar();
  private readonly _fileBlameEditors = new Set<string>();
  private readonly _heatmapEditors = new Set<string>();
  private readonly _changesEditors = new Set<string>();
  private readonly _contextState = new Map<string, boolean>();

  private _lineBlameEnabled: boolean;
  private _lineType: TextEditorDecorationType | undefined;
  private _lineHighlightType: TextEditorDecorationType | undefined;
  private _gutterType: TextEditorDecorationType | undefined;
  private _gutterWidth = 0;
  private _heatmapTypes: TextEditorDecorationType[] = [];
  private _addedType: TextEditorDecorationType | undefined;
  private _modifiedType: TextEditorDecorationType | undefined;
  private _deletedType: TextEditorDecorationType | undefined;
  private _previousEditor: TextEditor | undefined;
  private _lineGeneration = 0;
  private _annotationGeneration = 0;
  private _disposed = false;

  constructor() {
    this._lineBlameEnabled = Config.get(ConfigKeys.currentLineEnabled, true);
    this._createDecorationTypes();
    this._registerEvents();
    this.updateGlobalContext();
    const editor = window.activeTextEditor;
    if (editor != null) {
      this._previousEditor = editor;
      this._updateEditorContext(editor);
      void this._updateCurrentLine(editor);
      void this._renderFileAnnotations(editor);
    }
  }

  private _registerEvents(): void {
    this._disposables.push(
      window.onDidChangeActiveTextEditor(editor => this._onActiveEditorChanged(editor)),
      window.onDidChangeTextEditorSelection(event => {
        if (event.textEditor !== window.activeTextEditor) return;
        this._debounce('line', 60, () => void this._updateCurrentLine(event.textEditor));
      }),
      window.onDidChangeTextEditorVisibleRanges(event => {
        if (event.textEditor !== window.activeTextEditor) return;
        this._debounce('visible', 120, () => void this._renderFileAnnotations(event.textEditor));
      }),
      workspace.onDidChangeTextDocument(event => {
        const editor = window.activeTextEditor;
        if (editor == null || editor.document !== event.document) return;
        this._debounce('typing', 650, () => {
          void this._updateCurrentLine(editor);
          void this._renderFileAnnotations(editor);
        });
      }),
      workspace.onDidSaveTextDocument(document => {
        const editor = window.activeTextEditor;
        if (editor == null || editor.document !== document) return;
        void this._updateCurrentLine(editor);
        void this._renderFileAnnotations(editor);
      }),
      workspace.onDidCloseTextDocument(document => this._forgetDocument(document.uri)),
      GitService.onDidChange(() => {
        this.updateGlobalContext();
        this._debounce('repository', 180, () => void this._refreshActive());
      }),
      Config.onDidChange(keys => this._onConfigChanged(keys)),
    );
  }

  updateGlobalContext(): void {
    this._setContext(ContextKeys.enabled, Config.get(ConfigKeys.enabled, true));
    this._setContext(ContextKeys.hasRepository, GitService.repositories.length > 0);
    this._setContext(ContextKeys.lineBlame, this._lineBlameEnabled);
  }

  private _onActiveEditorChanged(editor: TextEditor | undefined): void {
    if (this._previousEditor != null && this._previousEditor !== editor) {
      this._clearLineDecorations(this._previousEditor);
    }
    this._previousEditor = editor;

    if (editor == null) {
      this._statusBar.hide();
      this._setContext(ContextKeys.activeGitFile, false);
      this._setContext(ContextKeys.fileBlame, false);
      this._setContext(ContextKeys.heatmap, false);
      this._setContext(ContextKeys.changes, false);
      return;
    }

    this._updateEditorContext(editor);
    void this._updateCurrentLine(editor);
    void this._renderFileAnnotations(editor);
  }

  private async _refreshActive(): Promise<void> {
    const editor = window.activeTextEditor;
    if (editor == null) return;
    await this._updateCurrentLine(editor);
    await this._renderFileAnnotations(editor);
  }

  private async _updateCurrentLine(editor: TextEditor): Promise<void> {
    const generation = ++this._lineGeneration;

    if (this._disposed || editor !== window.activeTextEditor) return;
    if (!Config.get(ConfigKeys.enabled, true)) {
      this._clearLineDecorations(editor);
      this._statusBar.hide();
      this._setContext(ContextKeys.activeGitFile, false);
      return;
    }

    const repository = await GitService.resolveRepository(editor.document.uri);
    if (generation !== this._lineGeneration || editor !== window.activeTextEditor) return;

    if (repository == null) {
      this._clearLineDecorations(editor);
      this._statusBar.hide();
      this._setContext(ContextKeys.activeGitFile, false);
      return;
    }

    this._setContext(ContextKeys.activeGitFile, true);
    const blame = await repository.getBlame(editor.document.uri.fsPath);
    if (generation !== this._lineGeneration || editor !== window.activeTextEditor) return;

    const lineIndex = Math.min(editor.selection.active.line, Math.max(0, editor.document.lineCount - 1));
    const blameLine = blame?.byLine.get(lineIndex + 1);
    if (blameLine == null) {
      this._clearLineDecorations(editor);
      this._statusBar.hide();
      return;
    }

    this._statusBar.update({ root: repository.root, line: blameLine });

    if (!this._lineBlameEnabled) {
      this._clearLineDecorations(editor);
      return;
    }

    const locale = Config.getLocale();
    const text = blameLine.isUncommitted
      ? Config.get(ConfigKeys.currentLineUncommittedFormat, '未提交的更改') ||
        formatCommit(
          Config.get(ConfigKeys.currentLineFormat, '${author}, ${ago} • ${message}'),
          {
            sha: blameLine.sha,
            author: blameLine.author,
            authorEmail: blameLine.authorEmail,
            authorDate: blameLine.authorDate,
            subject: blameLine.summary,
            isUncommitted: true,
          },
          { locale },
        )
      : formatCommit(
          Config.get(ConfigKeys.currentLineFormat, '${author}, ${ago} • ${message}'),
          {
            sha: blameLine.sha,
            author: blameLine.author,
            authorEmail: blameLine.authorEmail,
            authorDate: blameLine.authorDate,
            subject: blameLine.summary,
            isUncommitted: false,
          },
          { locale },
        );

    if (this._lineType == null || this._lineHighlightType == null) return;

    const lineText = editor.document.lineAt(lineIndex).text;
    const options: DecorationOptions = {
      range: new Range(lineIndex, lineText.length, lineIndex, lineText.length),
      hoverMessage: buildCommitHover({
        root: repository.root,
        sha: blameLine.sha,
        author: blameLine.author,
        authorEmail: blameLine.authorEmail,
        authorDate: blameLine.authorDate,
        subject: blameLine.summary,
        isUncommitted: blameLine.isUncommitted,
        locale,
      }),
      renderOptions: {
        after: {
          contentText: `  ${text}  `,
        },
      },
    };

    editor.setDecorations(this._lineType, [options]);
    editor.setDecorations(this._lineHighlightType, [
      { range: new Range(lineIndex, 0, lineIndex, lineText.length) },
    ]);
  }

  private async _renderFileAnnotations(editor: TextEditor): Promise<void> {
    if (this._disposed || editor !== window.activeTextEditor) return;

    const key = editor.document.uri.toString();
    const showBlame = this._fileBlameEditors.has(key);
    const showHeatmap = this._heatmapEditors.has(key);
    const showChanges = this._changesEditors.has(key);

    this._updateEditorContext(editor);

    if (!Config.get(ConfigKeys.enabled, true) || (!showBlame && !showHeatmap && !showChanges)) {
      this._clearFileDecorations(editor);
      return;
    }

    if (editor.document.uri.scheme !== 'file') {
      this._clearFileDecorations(editor);
      return;
    }

    const generation = ++this._annotationGeneration;
    const repository = await GitService.resolveRepository(editor.document.uri);
    if (generation !== this._annotationGeneration || editor !== window.activeTextEditor) return;
    if (repository == null) {
      this._clearFileDecorations(editor);
      return;
    }

    const [blame, changes] = await Promise.all([
      showBlame || showHeatmap ? repository.getBlame(editor.document.uri.fsPath) : Promise.resolve(undefined),
      showChanges ? repository.getFileChanges(editor.document.uri.fsPath) : Promise.resolve(undefined),
    ]);

    if (generation !== this._annotationGeneration || editor !== window.activeTextEditor) return;

    if (showBlame) {
      this._applyGutter(editor, blame, repository.root);
    } else {
      this._clearGutter(editor);
    }

    if (showHeatmap) {
      this._applyHeatmap(editor, blame);
    } else {
      this._clearHeatmap(editor);
    }

    if (showChanges) {
      this._applyChanges(editor, changes);
    } else {
      this._clearChanges(editor);
    }
  }

  private _visibleWindow(editor: TextEditor): [number, number] {
    const document = editor.document;
    const lineCount = document.lineCount;
    const ranges = editor.visibleRanges;
    if (ranges.length === 0) return [0, lineCount - 1];

    const start = Math.max(0, ranges[0]!.start.line - 80);
    const end = Math.min(lineCount - 1, ranges[ranges.length - 1]!.end.line + 120);
    return [start, end];
  }

  private _applyGutter(editor: TextEditor, blame: GitBlame | undefined, root: string): void {
    if (blame == null || blame.hunks.length === 0) {
      this._clearGutter(editor);
      return;
    }

    const locale = Config.getLocale();
    const format = Config.get(ConfigKeys.fileBlameFormat, '${author}, ${ago}');
    const uncommittedFormat = Config.get(ConfigKeys.currentLineUncommittedFormat, '未提交的更改');
    const compact = Config.get(ConfigKeys.fileBlameCompact, true);
    const maxWidth = clamp(Config.get(ConfigKeys.fileBlameWidth, 22), 12, 60);

    const texts = new Map<GitBlameHunk, string>();
    for (const hunk of blame.hunks) {
      texts.set(hunk, this._formatHunk(hunk, format, uncommittedFormat, locale));
    }

    let width = 12;
    for (const text of texts.values()) {
      width = Math.max(width, textWidth(text) + 2);
    }
    width = Math.min(width, maxWidth);
    this._ensureGutterType(width);

    const [windowStart, windowEnd] = this._visibleWindow(editor);
    const options: DecorationOptions[] = [];
    const hoverBySha = new Map<string, ReturnType<typeof buildCommitHover>>();

    for (const hunk of blame.hunks) {
      const hunkEnd = hunk.startLine + hunk.lineCount - 1;
      if (hunkEnd < windowStart + 1 || hunk.startLine > windowEnd + 1) continue;

      let hover = hoverBySha.get(hunk.sha);
      if (hover == null) {
        hover = buildCommitHover({
          root,
          sha: hunk.sha,
          author: hunk.author,
          authorEmail: hunk.authorEmail,
          authorDate: hunk.authorDate,
          subject: hunk.summary,
          isUncommitted: hunk.isUncommitted,
          locale,
        });
        hoverBySha.set(hunk.sha, hover);
      }

      const from = Math.max(hunk.startLine, windowStart + 1);
      const to = Math.min(hunkEnd, windowEnd + 1);
      for (let line = from; line <= to; line++) {
        const isFirstVisible = line === hunk.startLine;
        const content = compact && !isFirstVisible ? '' : texts.get(hunk)!;
        const decoration: DecorationOptions = {
          range: new Range(line - 1, 0, line - 1, 0),
          renderOptions: {
            before: {
              contentText: content ? ` ${content}` : ' ',
            },
          },
        };
        if (hunk.isUncommitted) {
          decoration.renderOptions!.before!.color = new ThemeColor('gitlensLite.gutterUncommittedForegroundColor');
        }
        if (isFirstVisible) {
          decoration.hoverMessage = hover;
        }
        options.push(decoration);
      }
    }

    if (this._gutterType != null) {
      editor.setDecorations(this._gutterType, options);
    }
  }

  private _formatHunk(hunk: GitBlameHunk, format: string, uncommittedFormat: string, locale: string): string {
    if (hunk.isUncommitted && uncommittedFormat) return uncommittedFormat;
    return formatCommit(format, {
      sha: hunk.sha,
      author: hunk.author,
      authorEmail: hunk.authorEmail,
      authorDate: hunk.authorDate,
      subject: hunk.summary,
      isUncommitted: hunk.isUncommitted,
    }, { locale });
  }

  private _applyHeatmap(editor: TextEditor, blame: GitBlame | undefined): void {
    if (blame == null || this._heatmapTypes.length !== HeatmapBuckets) {
      this._clearHeatmap(editor);
      return;
    }

    const threshold = Math.max(1, Config.get(ConfigKeys.heatmapAgeThreshold, 90));
    const thresholdMs = threshold * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const [windowStart, windowEnd] = this._visibleWindow(editor);
    const buckets: DecorationOptions[][] = Array.from({ length: HeatmapBuckets }, () => []);

    for (const line of blame.lines) {
      if (line.line - 1 < windowStart || line.line - 1 > windowEnd) continue;
      const age = line.isUncommitted ? 0 : Math.max(0, now - line.authorDate.getTime());
      const ratio = line.isUncommitted ? 0 : Math.min(1, age / thresholdMs);
      const bucket = Math.min(HeatmapBuckets - 1, Math.floor(ratio * (HeatmapBuckets - 1)));
      buckets[bucket]!.push({
        range: new Range(line.line - 1, 0, line.line - 1, editor.document.lineAt(line.line - 1).text.length),
      });
    }

    for (let index = 0; index < this._heatmapTypes.length; index++) {
      const type = this._heatmapTypes[index];
      if (type != null) {
        editor.setDecorations(type, buckets[index] ?? []);
      }
    }
  }

  private _applyChanges(editor: TextEditor, changes: GitFileChanges | undefined): void {
    if (changes == null || changes.hunks.length === 0) {
      this._clearChanges(editor);
      return;
    }

    const lineCount = editor.document.lineCount;
    const added: DecorationOptions[] = [];
    const modified: DecorationOptions[] = [];
    const deleted: DecorationOptions[] = [];

    for (const hunk of changes.hunks) {
      if (hunk.type === 'deleted' || hunk.lineCount === 0) {
        const line = clamp(hunk.startLine, 1, lineCount);
        const text = editor.document.lineAt(line - 1).text;
        deleted.push({
          range: new Range(line - 1, text.length, line - 1, text.length),
          renderOptions: {
            after: {
              contentText: `  −${hunk.deletedLines} 行已删除  `,
            },
          },
        });
        continue;
      }

      const start = clamp(hunk.startLine, 1, lineCount);
      const end = clamp(hunk.startLine + hunk.lineCount - 1, 1, lineCount);
      const range = new Range(start - 1, 0, end - 1, editor.document.lineAt(end - 1).text.length);
      if (hunk.type === 'added') {
        added.push({ range });
      } else {
        modified.push({ range });
      }
    }

    if (this._addedType != null) editor.setDecorations(this._addedType, added);
    if (this._modifiedType != null) editor.setDecorations(this._modifiedType, modified);
    if (this._deletedType != null) editor.setDecorations(this._deletedType, deleted);
  }

  private _ensureGutterType(width: number): void {
    if (this._gutterType != null && this._gutterWidth === width) return;
    this._gutterType?.dispose();
    this._gutterWidth = width;
    this._gutterType = window.createTextEditorDecorationType({
      before: {
        backgroundColor: new ThemeColor('gitlensLite.gutterBackgroundColor'),
        color: new ThemeColor('gitlensLite.gutterForegroundColor'),
        height: '100%',
        margin: GutterMargin,
        width: `${width}ch`,
        textDecoration:
          'none; box-sizing: border-box; padding: 0 8px; white-space: pre; overflow: hidden; font-variant-numeric: tabular-nums;',
      },
      rangeBehavior: DecorationRangeBehavior.ClosedClosed,
    });
  }

  private _createDecorationTypes(): void {
    const fontSize = Config.get(ConfigKeys.currentLineFontSize, 0);
    const fontStyle = Config.get(ConfigKeys.currentLineFontStyle, 'normal');

    this._lineType = window.createTextEditorDecorationType({
      after: {
        color: new ThemeColor('gitlensLite.trailingLineForegroundColor'),
        backgroundColor: new ThemeColor('gitlensLite.trailingLineBackgroundColor'),
        margin: '0 0 0 2em',
        fontStyle,
        textDecoration: `none; white-space: pre; font-variant-numeric: tabular-nums;${fontSize > 0 ? ` font-size: ${fontSize}px;` : ''}`,
      },
      rangeBehavior: DecorationRangeBehavior.ClosedClosed,
    });

    this._lineHighlightType = window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new ThemeColor('gitlensLite.lineHighlightBackgroundColor'),
      overviewRulerColor: new ThemeColor('gitlensLite.lineHighlightOverviewRulerColor'),
      overviewRulerLane: OverviewRulerLane.Right,
    });

    this._addedType = window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: 'rgba(46, 160, 67, 0.16)',
      borderWidth: '0 0 0 2px',
      borderStyle: 'solid',
      borderColor: 'rgba(46, 160, 67, 0.85)',
      overviewRulerColor: 'rgba(46, 160, 67, 0.7)',
      overviewRulerLane: OverviewRulerLane.Left,
    });

    this._modifiedType = window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: 'rgba(56, 139, 253, 0.16)',
      borderWidth: '0 0 0 2px',
      borderStyle: 'solid',
      borderColor: 'rgba(56, 139, 253, 0.85)',
      overviewRulerColor: 'rgba(56, 139, 253, 0.7)',
      overviewRulerLane: OverviewRulerLane.Left,
    });

    this._deletedType = window.createTextEditorDecorationType({
      after: {
        color: '#f85149',
        fontStyle: 'italic',
        margin: '0 0 0 2em',
        textDecoration: 'none; white-space: pre;',
      },
      rangeBehavior: DecorationRangeBehavior.ClosedClosed,
    });

    const hot = Config.get(ConfigKeys.heatmapHotColor, '#f66a0a');
    const cold = Config.get(ConfigKeys.heatmapColdColor, '#0a60f6');
    const fade = Config.get(ConfigKeys.heatmapFadeLines, true);
    this._heatmapTypes = Array.from({ length: HeatmapBuckets }, (_, index) => {
      const ratio = index / (HeatmapBuckets - 1);
      const color = mixHexColors(hot, cold, ratio);
      return window.createTextEditorDecorationType({
        isWholeLine: true,
        backgroundColor: toRgba(color, 0.16),
        borderWidth: '0 0 0 2px',
        borderStyle: 'solid',
        borderColor: toRgba(color, 0.9),
        overviewRulerColor: toRgba(color, 0.75),
        overviewRulerLane: OverviewRulerLane.Left,
        opacity: fade ? String(Math.max(0.82, 1 - index * 0.009)) : undefined,
      });
    });

    this._gutterType?.dispose();
    this._gutterType = undefined;
    this._gutterWidth = 0;
  }

  private _disposeDecorationTypes(): void {
    this._lineType?.dispose();
    this._lineType = undefined;
    this._lineHighlightType?.dispose();
    this._lineHighlightType = undefined;
    this._gutterType?.dispose();
    this._gutterType = undefined;
    this._gutterWidth = 0;
    for (const type of this._heatmapTypes) {
      type.dispose();
    }
    this._heatmapTypes = [];
    this._addedType?.dispose();
    this._addedType = undefined;
    this._modifiedType?.dispose();
    this._modifiedType = undefined;
    this._deletedType?.dispose();
    this._deletedType = undefined;
  }

  private _clearLineDecorations(editor: TextEditor): void {
    if (this._lineType != null) editor.setDecorations(this._lineType, []);
    if (this._lineHighlightType != null) editor.setDecorations(this._lineHighlightType, []);
  }

  private _clearGutter(editor: TextEditor): void {
    if (this._gutterType != null) editor.setDecorations(this._gutterType, []);
  }

  private _clearHeatmap(editor: TextEditor): void {
    for (const type of this._heatmapTypes) {
      editor.setDecorations(type, []);
    }
  }

  private _clearChanges(editor: TextEditor): void {
    if (this._addedType != null) editor.setDecorations(this._addedType, []);
    if (this._modifiedType != null) editor.setDecorations(this._modifiedType, []);
    if (this._deletedType != null) editor.setDecorations(this._deletedType, []);
  }

  private _clearFileDecorations(editor: TextEditor): void {
    this._clearGutter(editor);
    this._clearHeatmap(editor);
    this._clearChanges(editor);
  }

  private _clearAllEditors(): void {
    for (const editor of window.visibleTextEditors) {
      this._clearLineDecorations(editor);
      this._clearFileDecorations(editor);
    }
  }

  toggleLineBlame(): boolean {
    this._lineBlameEnabled = !this._lineBlameEnabled;
    this._setContext(ContextKeys.lineBlame, this._lineBlameEnabled);
    const editor = window.activeTextEditor;
    if (editor != null) {
      if (this._lineBlameEnabled) {
        void this._updateCurrentLine(editor);
      } else {
        this._clearLineDecorations(editor);
      }
    }
    return this._lineBlameEnabled;
  }

  toggleFileBlame(editor = window.activeTextEditor): boolean {
    if (editor == null) return false;
    const key = editor.document.uri.toString();
    const enabled = !this._fileBlameEditors.has(key);
    if (enabled) {
      this._fileBlameEditors.add(key);
    } else {
      this._fileBlameEditors.delete(key);
    }
    this._updateEditorContext(editor);
    void this._renderFileAnnotations(editor);
    return enabled;
  }

  toggleHeatmap(editor = window.activeTextEditor): boolean {
    if (editor == null) return false;
    const key = editor.document.uri.toString();
    const enabled = !this._heatmapEditors.has(key);
    if (enabled) {
      this._heatmapEditors.add(key);
    } else {
      this._heatmapEditors.delete(key);
    }
    this._updateEditorContext(editor);
    void this._renderFileAnnotations(editor);
    return enabled;
  }

  toggleChanges(editor = window.activeTextEditor): boolean {
    if (editor == null) return false;
    const key = editor.document.uri.toString();
    const enabled = !this._changesEditors.has(key);
    if (enabled) {
      this._changesEditors.add(key);
    } else {
      this._changesEditors.delete(key);
    }
    this._updateEditorContext(editor);
    void this._renderFileAnnotations(editor);
    return enabled;
  }

  clearAll(): void {
    this._fileBlameEditors.clear();
    this._heatmapEditors.clear();
    this._changesEditors.clear();
    this._lineBlameEnabled = false;
    this._clearAllEditors();
    this._statusBar.hide();
    this._setContext(ContextKeys.lineBlame, false);
    const editor = window.activeTextEditor;
    if (editor != null) this._updateEditorContext(editor);
  }

  isFileBlameEnabled(editor = window.activeTextEditor): boolean {
    return editor != null && this._fileBlameEditors.has(editor.document.uri.toString());
  }

  isHeatmapEnabled(editor = window.activeTextEditor): boolean {
    return editor != null && this._heatmapEditors.has(editor.document.uri.toString());
  }

  isChangesEnabled(editor = window.activeTextEditor): boolean {
    return editor != null && this._changesEditors.has(editor.document.uri.toString());
  }

  private _updateEditorContext(editor: TextEditor): void {
    const key = editor.document.uri.toString();
    this._setContext(ContextKeys.fileBlame, this._fileBlameEditors.has(key));
    this._setContext(ContextKeys.heatmap, this._heatmapEditors.has(key));
    this._setContext(ContextKeys.changes, this._changesEditors.has(key));
    this._setContext(ContextKeys.lineBlame, this._lineBlameEnabled);
  }

  private _setContext(key: string, value: boolean): void {
    if (this._contextState.get(key) === value) return;
    this._contextState.set(key, value);
    void commands.executeCommand('setContext', key, value);
  }

  private _forgetDocument(uri: Uri): void {
    const key = uri.toString();
    this._fileBlameEditors.delete(key);
    this._heatmapEditors.delete(key);
    this._changesEditors.delete(key);
  }

  private _onConfigChanged(keys: readonly string[]): void {
    const enabled = Config.get(ConfigKeys.enabled, true);
    if (keys.length === 0 || keys.includes(ConfigKeys.currentLineEnabled)) {
      this._lineBlameEnabled = Config.get(ConfigKeys.currentLineEnabled, true);
    }
    this._statusBar.reload();

    this._disposeDecorationTypes();
    if (enabled) {
      this._createDecorationTypes();
    }

    if (!enabled) {
      this.clearAll();
      this._setContext(ContextKeys.enabled, false);
      return;
    }

    this._setContext(ContextKeys.enabled, true);
    this._annotationGeneration += 1;
    this._lineGeneration += 1;

    if (keys.length > 0) {
      this._debounce('config', 80, () => void this._refreshActive());
    } else {
      void this._refreshActive();
    }
  }

  private _debounce(key: string, delay: number, action: () => void): void {
    const existing = this._timers.get(key);
    if (existing != null) clearTimeout(existing);
    const timer = setTimeout(() => {
      this._timers.delete(key);
      action();
    }, delay);
    this._timers.set(key, timer);
  }

  dispose(): void {
    this._disposed = true;
    for (const timer of this._timers.values()) {
      clearTimeout(timer);
    }
    this._timers.clear();
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
    this._clearAllEditors();
    this._disposeDecorationTypes();
    this._statusBar.dispose();
  }
}
