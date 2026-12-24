import { join } from "node:path";
import { CheckpointStore } from "@nexa-commons/sdk/transactions";
import type {
  EffectiveReviewSettings,
  ReviewDecision,
  ReviewFile,
  ReviewHighlight,
  ReviewOutcome,
  ReviewState,
  ReviewView,
} from "@nexa-harness/runtime";
import { MAX_REVIEW_FILES } from "@nexa-harness/runtime";
import {
  CodeLens,
  commands,
  EventEmitter,
  type Disposable,
  MarkdownString,
  Position,
  Range,
  RelativePattern,
  StatusBarAlignment,
  type StatusBarItem,
  type TextDocument,
  type TextEditor,
  type TextEditorDecorationType,
  ThemeColor,
  Uri,
  window,
  workspace,
  languages,
  type CodeLensProvider,
  TextEditorRevealType,
  Selection,
  ViewColumn,
} from "vscode";
import { AgentWorkspace, type StagedChange } from "../agentTools.js";
import type { Logger } from "../logging.js";
import {
  pendingHunks,
  reviewKey,
  toReviewFile,
  type StagedFile,
} from "./reviewModel.js";
import { ReviewService, type DecisionOutcome } from "./reviewService.js";
import { REVIEW_HIGHLIGHT_PALETTES } from "./highlightStyle.js";

export const ORIGINAL_SCHEME = "nexa-original";

interface ReviewDecorations {
  readonly added: TextEditorDecorationType;
  readonly removed: TextEditorDecorationType;
  readonly current: TextEditorDecorationType;
}

function createDecorations(highlight: ReviewHighlight): ReviewDecorations {
  const palette = REVIEW_HIGHLIGHT_PALETTES[highlight];
  const strong = highlight === "paper";
  return {
    added: window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor:
        palette.added?.background ??
        new ThemeColor("diffEditor.insertedLineBackground"),
      overviewRulerColor:
        palette.added?.ruler ??
        new ThemeColor("editorOverviewRuler.addedForeground"),
    }),
    removed: window.createTextEditorDecorationType({
      isWholeLine: true,
      borderWidth: strong ? "3px 0 0 0" : "2px 0 0 0",
      borderStyle: "solid",
      borderColor:
        palette.removed?.border ??
        new ThemeColor("editorGutter.deletedBackground"),
      overviewRulerColor:
        palette.removed?.ruler ??
        new ThemeColor("editorOverviewRuler.deletedForeground"),
    }),
    current: window.createTextEditorDecorationType({
      isWholeLine: true,
      borderWidth: strong ? "0 0 0 5px" : "0 0 0 3px",
      borderStyle: "solid",
      borderColor:
        palette.current?.border ?? new ThemeColor("editorWarning.foreground"),
    }),
  };
}

function disposeDecorations(decorations: ReviewDecorations): void {
  decorations.added.dispose();
  decorations.removed.dispose();
  decorations.current.dispose();
}
/** Total diff rows sent to the webview; beyond this, hunks are listed without their rows. */
const MAX_STATE_ROWS = 6_000;
const CHECKPOINT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1_000;

export interface ReviewControllerOptions {
  /** Trusted project root; undefined disables review (changes then apply directly). */
  readonly root: string | undefined;
  readonly logger: Logger;
  readonly settings: () => EffectiveReviewSettings;
  readonly saveView: (view: ReviewView) => Promise<void>;
  readonly publish: (state: ReviewState) => void;
}

interface Cursor {
  readonly path: string;
  readonly hunkId: string;
}

/**
 * VS Code face of change review for one project: original-content documents,
 * inline decorations and CodeLens, side-by-side diffs, navigation, the status
 * bar and the commands. All decisions go through {@link ReviewService}.
 */
export class ReviewController implements Disposable {
  readonly #options: ReviewControllerOptions;
  readonly #root: string | undefined;
  readonly #service: ReviewService | undefined;
  readonly #disposables: Disposable[] = [];
  readonly #statusBar: StatusBarItem;
  readonly #lensChanged = new EventEmitter<void>();
  readonly #originalChanged = new EventEmitter<Uri>();
  #decorations: ReviewDecorations;
  #highlight: ReviewHighlight;
  #cursor: Cursor | undefined;
  #outcome: ReviewOutcome | undefined;
  #disposed = false;

  constructor(options: ReviewControllerOptions) {
    this.#options = options;
    this.#root = options.root;
    if (options.root !== undefined) {
      const root = options.root;
      const agentWorkspace = new AgentWorkspace(root);
      this.#service = new ReviewService({
        workspace: agentWorkspace,
        checkpoints: new CheckpointStore(
          join(root, ".nexa", "data", "checkpoints"),
        ),
        ownersDirectory: join(root, ".nexa", "data", "review-owners"),
        projectRoot: root,
        logger: options.logger,
        onChanged: () => this.#changed(),
      });
    }
    this.#statusBar = window.createStatusBarItem(
      "nexa.review",
      StatusBarAlignment.Left,
      90,
    );
    this.#statusBar.name = "Nexa change review";
    this.#statusBar.command = "nexa.review.show";
    this.#highlight = options.settings().highlight;
    this.#decorations = createDecorations(this.#highlight);
    this.#disposables.push(
      this.#statusBar,
      this.#lensChanged,
      this.#originalChanged,
      workspace.registerTextDocumentContentProvider(ORIGINAL_SCHEME, {
        onDidChange: this.#originalChanged.event,
        provideTextDocumentContent: (uri) =>
          uri.query === "empty"
            ? ""
            : (this.#service?.file(uri.path.slice(1))?.original ?? ""),
      }),
      languages.registerCodeLensProvider(
        [{ scheme: "file" }],
        this.#codeLensProvider(),
      ),
      window.onDidChangeVisibleTextEditors(() => this.#decorateAll()),
      workspace.onDidChangeTextDocument((event) => {
        if (this.#fileFor(event.document.uri)) this.#decorateAll();
      }),
    );
    if (this.#root !== undefined) {
      const watcher = workspace.createFileSystemWatcher(
        new RelativePattern(Uri.file(this.#root), "**/*"),
      );
      const refresh = (uri: Uri): void => {
        const file = this.#fileFor(uri);
        if (file) void this.#service?.refresh(file.path);
      };
      this.#disposables.push(
        watcher,
        watcher.onDidChange(refresh),
        watcher.onDidCreate(refresh),
        watcher.onDidDelete(refresh),
      );
    }
    this.#changed();
  }

  get available(): boolean {
    return this.#service !== undefined;
  }

  /** Whether an applied change should enter review rather than being kept immediately. */
  get reviewing(): boolean {
    return (
      this.#service !== undefined && this.#options.settings().mode === "review"
    );
  }

  /** Routes an approved agent write through review: checkpoint, write, then track. */
  async apply(change: StagedChange, write: () => Promise<void>): Promise<void> {
    if (!this.#service || !this.reviewing) {
      await write();
      return;
    }
    await this.#service.track(change, write);
    const file = this.#service.file(change.target.relative);
    if (!file) return;
    this.#originalChanged.fire(this.#originalUri(file));
    if (this.#options.settings().revealOnChange) {
      const hunk = pendingHunks(file)[0];
      if (hunk) this.#cursor = { path: file.path, hunkId: hunk.hunk.id };
      await this.#reveal(file, hunk?.hunk.id, true).catch(() => undefined);
    }
  }

  state(): ReviewState {
    const settings = this.#options.settings();
    let budget = MAX_STATE_ROWS;
    const files: ReviewFile[] = (this.#service?.files ?? [])
      .slice(0, MAX_REVIEW_FILES)
      .map((file) => {
        const projected = toReviewFile(file);
        return {
          ...projected,
          hunks: projected.hunks.map((hunk) => {
            if (hunk.lines.length <= budget) {
              budget -= hunk.lines.length;
              return hunk;
            }
            return { ...hunk, lines: [], truncated: true };
          }),
        };
      });
    const cursor =
      this.#cursor && this.#service?.file(this.#cursor.path)
        ? this.#cursor
        : undefined;
    return {
      type: "review.state",
      files,
      view: settings.view,
      mode: settings.mode,
      available: this.available,
      ...(cursor ? { cursor } : {}),
      ...(this.#outcome ? { outcome: this.#outcome } : {}),
    };
  }

  async decide(
    path: string,
    hunkId: string | undefined,
    decision: ReviewDecision,
  ): Promise<void> {
    const service = this.#requireService();
    const file = service.file(path);
    if (!file) return;
    if (decision === "undo" && this.#refuseIfDirty(file)) return;
    const outcome = await service.decide(
      file.path,
      hunkId === undefined ? undefined : [hunkId],
      decision,
    );
    this.#report([outcome]);
  }

  async decideAll(decision: ReviewDecision): Promise<void> {
    const service = this.#requireService();
    if (service.files.length === 0) return;
    if (decision === "undo") {
      const dirty = service.files.filter((file) => this.#isDirty(file));
      if (dirty.length > 0) {
        this.#outcome = {
          status: "conflict",
          files: dirty.length,
          message:
            "Save or revert your unsaved edits to the changed files before undoing.",
        };
        this.#changed();
        return;
      }
      const files = service.files.length;
      const choice = await window.showWarningMessage(
        `Undo every pending agent change in ${files} file${files === 1 ? "" : "s"}?`,
        { modal: true },
        "Undo all",
      );
      if (choice !== "Undo all") return;
    }
    this.#report(await service.decideAll(decision));
  }

  async restore(path: string): Promise<void> {
    const service = this.#requireService();
    const file = service.file(path);
    if (!file || this.#refuseIfDirty(file)) return;
    const choice = await window.showWarningMessage(
      `Restore ${file.path} to how it was before the agent changed it? Edits made since then will be lost.`,
      { modal: true },
      "Restore original",
    );
    if (choice !== "Restore original") return;
    this.#report([await service.restore(file.path)]);
  }

  async open(
    path: string,
    hunkId: string | undefined,
    view?: ReviewView,
  ): Promise<void> {
    const file = this.#service?.file(path);
    if (!file) {
      this.#outcome = {
        status: "conflict",
        files: 0,
        message: "That file is no longer awaiting review.",
      };
      this.#changed();
      return;
    }
    if (hunkId !== undefined) this.#cursor = { path: file.path, hunkId };
    await this.#reveal(file, hunkId, false, view);
    this.#changed();
  }

  /** Moves to the next or previous pending change across files, wrapping around. */
  async navigate(direction: "next" | "previous"): Promise<void> {
    const stops = (this.#service?.files ?? []).flatMap((file) =>
      pendingHunks(file).map((entry) => ({
        path: file.path,
        hunkId: entry.hunk.id,
      })),
    );
    if (stops.length === 0) {
      void window.showInformationMessage(
        "No agent changes are awaiting review.",
      );
      return;
    }
    const index = this.#cursor
      ? stops.findIndex(
          (stop) =>
            reviewKey(stop.path) === reviewKey(this.#cursor?.path ?? "") &&
            stop.hunkId === this.#cursor?.hunkId,
        )
      : -1;
    const step = direction === "next" ? 1 : -1;
    const next =
      stops[
        index === -1
          ? direction === "next"
            ? 0
            : stops.length - 1
          : (index + step + stops.length) % stops.length
      ];
    if (next) await this.open(next.path, next.hunkId);
  }

  async selectView(view: ReviewView): Promise<void> {
    await this.#options.saveView(view);
    this.#changed();
  }

  /** Hunk under the active editor's cursor, for the keyboard keep/undo commands. */
  hunkAtCursor(): { path: string; hunkId: string } | undefined {
    const editor = window.activeTextEditor;
    const file = editor ? this.#fileFor(editor.document.uri) : undefined;
    if (!editor || !file) return undefined;
    const line = editor.selection.active.line + 1;
    const pending = pendingHunks(file);
    const hit =
      pending.find(
        (entry) =>
          line >= entry.hunk.afterStartLine &&
          line <=
            entry.hunk.afterStartLine +
              Math.max(entry.hunk.afterLineCount, 1) -
              1,
      ) ?? pending[0];
    return hit ? { path: file.path, hunkId: hit.hunk.id } : undefined;
  }

  /** Offers to restore or discard undecided changes a closed or crashed window left behind. */
  async recoverOrphans(): Promise<void> {
    const service = this.#service;
    if (!service) return;
    try {
      const checkpoints = new CheckpointStore(
        join(this.#root ?? "", ".nexa", "data", "checkpoints"),
      );
      await checkpoints.prune(new Date(Date.now() - CHECKPOINT_MAX_AGE_MS));
      const orphans = await service.orphanedCheckpoints();
      if (orphans.length === 0) return;
      const count = orphans.reduce(
        (total, manifest) => total + manifest.paths.length,
        0,
      );
      this.#options.logger.log("info", "review.recovery.offered", { count });
      const choice = await window.showWarningMessage(
        `Nexa found ${count} agent file change${count === 1 ? "" : "s"} from an earlier session that ${count === 1 ? "was" : "were"} never reviewed.`,
        "Keep changes",
        "Undo changes",
      );
      if (choice === undefined) return;
      for (const manifest of orphans)
        await service.recover(
          manifest.id,
          choice === "Undo changes" ? "restore" : "discard",
        );
    } catch {
      this.#options.logger.log("warn", "review.recovery.failed");
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    void this.#service?.release();
    void commands.executeCommand("setContext", "nexa.reviewing", false);
    disposeDecorations(this.#decorations);
    for (const disposable of this.#disposables.splice(0)) disposable.dispose();
  }

  /** Re-applies the highlight colours after the user picks a new palette. */
  refreshHighlight(): void {
    if (!this.#disposed) this.#decorateAll();
  }

  #requireService(): ReviewService {
    if (!this.#service)
      throw new Error("Change review needs a trusted project folder.");
    return this.#service;
  }

  #report(outcomes: readonly DecisionOutcome[]): void {
    const conflicts = outcomes.filter(
      (outcome) => outcome.status === "conflict",
    );
    const first = conflicts[0] ?? outcomes[0];
    if (!first) return;
    this.#outcome = {
      status: first.status,
      files: conflicts.length > 0 ? conflicts.length : outcomes.length,
      ...(first.reason === undefined ? {} : { message: first.reason }),
    };
    this.#changed();
  }

  #changed(): void {
    if (this.#disposed) return;
    const count = this.#service?.pendingCount ?? 0;
    const files = this.#service?.files.length ?? 0;
    if (count > 0) {
      this.#statusBar.text = `$(diff) ${count} change${count === 1 ? "" : "s"} in ${files} file${files === 1 ? "" : "s"}`;
      this.#statusBar.tooltip = "Review agent changes in Nexa";
      this.#statusBar.show();
    } else this.#statusBar.hide();
    void commands.executeCommand("setContext", "nexa.reviewing", count > 0);
    this.#lensChanged.fire();
    this.#decorateAll();
    this.#options.publish(this.state());
  }

  #fileFor(uri: Uri): StagedFile | undefined {
    if (uri.scheme !== "file" || this.#root === undefined || !this.#service)
      return undefined;
    const root = Uri.file(this.#root).fsPath.toLowerCase();
    const path = uri.fsPath.toLowerCase();
    if (!path.startsWith(`${root}\\`) && !path.startsWith(`${root}/`))
      return undefined;
    return this.#service.file(uri.fsPath.slice(root.length + 1));
  }

  #fileUri(file: StagedFile): Uri {
    return Uri.joinPath(
      Uri.file(this.#root ?? ""),
      ...file.path.split(/[\\/]/u),
    );
  }

  #originalUri(file: StagedFile, empty = false): Uri {
    return Uri.from({
      scheme: ORIGINAL_SCHEME,
      path: `/${file.path.replace(/\\/gu, "/")}`,
      ...(empty ? { query: "empty" } : {}),
    });
  }

  #isDirty(file: StagedFile): boolean {
    const target = this.#fileUri(file).toString().toLowerCase();
    return workspace.textDocuments.some(
      (document) =>
        document.isDirty && document.uri.toString().toLowerCase() === target,
    );
  }

  #refuseIfDirty(file: StagedFile): boolean {
    if (!this.#isDirty(file)) return false;
    this.#outcome = {
      status: "conflict",
      files: 1,
      message: `Save or revert your unsaved edits to ${file.path} before undoing.`,
    };
    this.#changed();
    return true;
  }

  async #reveal(
    file: StagedFile,
    hunkId: string | undefined,
    preserveFocus: boolean,
    view?: ReviewView,
  ): Promise<void> {
    const mode = view ?? this.#options.settings().view;
    const entry = file.hunks.find((candidate) => candidate.hunk.id === hunkId);
    const line = Math.max(0, (entry?.hunk.afterStartLine ?? 1) - 1);
    const options = {
      preview: true,
      preserveFocus,
      viewColumn: ViewColumn.Active,
      selection: new Range(line, 0, line, 0),
    };
    if (mode === "side-by-side" || file.kind === "delete") {
      const right =
        file.kind === "delete"
          ? this.#originalUri(file, true)
          : this.#fileUri(file);
      const left =
        file.kind === "create"
          ? this.#originalUri(file, true)
          : this.#originalUri(file);
      await commands.executeCommand(
        "vscode.diff",
        left,
        right,
        `${file.path} (agent ${file.kind === "create" ? "created" : file.kind === "delete" ? "deleted" : "changes"})`,
        options,
      );
      return;
    }
    const editor = await window.showTextDocument(this.#fileUri(file), options);
    const position = new Position(line, 0);
    editor.selection = new Selection(position, position);
    editor.revealRange(
      new Range(position, position),
      TextEditorRevealType.InCenterIfOutsideViewport,
    );
    this.#decorate(editor);
  }

  #decorateAll(): void {
    const highlight = this.#options.settings().highlight;
    if (highlight !== this.#highlight) {
      disposeDecorations(this.#decorations);
      this.#highlight = highlight;
      this.#decorations = createDecorations(highlight);
    }
    for (const editor of window.visibleTextEditors) this.#decorate(editor);
  }

  /** Inline view: added lines tinted, removed lines marked at the seam with a hover. */
  #decorate(editor: TextEditor): void {
    const file = this.#fileFor(editor.document.uri);
    const added: Range[] = [];
    const removed: {
      range: Range;
      hoverMessage: MarkdownString;
      renderOptions: object;
    }[] = [];
    const current: Range[] = [];
    if (file && !file.binary && file.kind !== "delete") {
      const lastLine = Math.max(0, editor.document.lineCount - 1);
      for (const entry of pendingHunks(file)) {
        const start = Math.min(
          lastLine,
          Math.max(0, entry.hunk.afterStartLine - 1),
        );
        if (entry.hunk.afterLineCount > 0) {
          const end = Math.min(lastLine, start + entry.hunk.afterLineCount - 1);
          added.push(new Range(start, 0, end, 0));
        }
        if (entry.hunk.deletions > 0) {
          const hover = new MarkdownString();
          hover.appendMarkdown(
            `**Removed by the agent** (${entry.hunk.deletions} line${entry.hunk.deletions === 1 ? "" : "s"})\n`,
          );
          hover.appendCodeblock(
            entry.hunk.beforeText.slice(0, 4_000),
            editor.document.languageId,
          );
          removed.push({
            range: new Range(start, 0, start, 0),
            hoverMessage: hover,
            renderOptions: {
              before: {
                contentText: `− ${entry.hunk.deletions} removed`,
                color: new ThemeColor("editorGutter.deletedBackground"),
                margin: "0 1em 0 0",
                fontStyle: "italic",
              },
            },
          });
        }
        if (
          this.#cursor &&
          reviewKey(this.#cursor.path) === reviewKey(file.path) &&
          this.#cursor.hunkId === entry.hunk.id
        ) {
          const end = Math.min(
            lastLine,
            start + Math.max(entry.hunk.afterLineCount, 1) - 1,
          );
          current.push(new Range(start, 0, end, 0));
        }
      }
    }
    editor.setDecorations(this.#decorations.added, added);
    editor.setDecorations(this.#decorations.removed, removed);
    editor.setDecorations(this.#decorations.current, current);
  }

  #codeLensProvider(): CodeLensProvider {
    return {
      onDidChangeCodeLenses: this.#lensChanged.event,
      provideCodeLenses: (document: TextDocument) => {
        const file = this.#fileFor(document.uri);
        if (!file) return [];
        const pending = pendingHunks(file);
        const lastLine = Math.max(0, document.lineCount - 1);
        return pending.flatMap((entry, index) => {
          const line = Math.min(
            lastLine,
            Math.max(0, entry.hunk.afterStartLine - 1),
          );
          const range = new Range(line, 0, line, 0);
          const args = [file.path, entry.hunk.id];
          return [
            new CodeLens(range, {
              title: "$(check) Keep",
              command: "nexa.review.keepHunk",
              arguments: args,
            }),
            new CodeLens(range, {
              title: "$(discard) Undo",
              command: "nexa.review.undoHunk",
              arguments: args,
            }),
            new CodeLens(range, {
              title: `Agent change ${index + 1} of ${pending.length}`,
              command: "nexa.review.show",
            }),
          ];
        });
      },
    };
  }
}
