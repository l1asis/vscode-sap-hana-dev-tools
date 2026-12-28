/**
 * VS Code side of workspace analysis (docs/specs/diagnostics/workspace-analysis.md §1, §4, §5, §6): the commands,
 * the progress notification, the workspace results in the shared diagnostic collection, the file watcher and the
 * summary channel. Discovery, one file's analysis and the summary text come from the pure `workspace-files.ts`,
 * `workspace-analysis.ts` and `workspace-summary.ts`.
 */
import * as vscode from 'vscode';
import { PathMap } from './path-map';
import { currentTargetPlatforms } from './platform-tracker';
import type { SchemaIndex } from './schema-index';
import type { AnalyzerDiagnostic, AnalyzerOptions } from './types';
import { watchWorkspaceFiles } from './vscode-file-events';
import { analysisKey, analyzeWorkspaceFile, readsAny } from './workspace-analysis';
import {
  createExcludeMatcher,
  createLanguageIndex,
  decodeFileText,
  DEFAULT_WORKSPACE_EXCLUDE,
  discoverFiles,
  relativeUriPath,
  type DirectoryReader,
  type DiscoveredFile,
  type EntryKind,
  type LanguageContribution,
  type SkipReason,
} from './workspace-files';
import {
  createPositionMapper,
  formatWorkspaceSummary,
  type SummaryDiagnostic,
  type SummaryFile,
  type SummarySkipped,
  type SummaryStatus,
} from './workspace-summary';

export const ANALYZE_WORKSPACE_COMMAND = 'hanasql.analyzeWorkspace';
export const ANALYZE_FOLDER_COMMAND = 'hanasql.analyzeFolder';
export const CLEAR_WORKSPACE_COMMAND = 'hanasql.clearWorkspaceDiagnostics';

const MAX_FILES_SETTING = 'hanasql.analyze.workspace.maxFiles';
const DEFAULT_MAX_FILES = 5000;
const DISK_CHANGE_DELAY_MS = 300;

/** What the open-document analyzer of `vscode-provider.ts` lends to workspace analysis. */
export interface WorkspaceAnalysisHost {
  readonly collection: vscode.DiagnosticCollection;
  /** A document at `uri` is open, in any language: it owns the collection entry. */
  isOpen(uri: vscode.Uri): boolean;
  /** The options an open document at `uri` would get; `undefined` while `hanasql.analyze.enable` is `false`. */
  optionsFor(uri: vscode.Uri, languageId: string): AnalyzerOptions | undefined;
  /** Analyzes an open document now, without waiting for the pause after a change. */
  refresh(document: vscode.TextDocument): void;
  /** The diagnostics of the open document at `uri`, or `undefined` when it is not open. */
  openResult(uri: vscode.Uri): readonly AnalyzerDiagnostic[] | undefined;
  /** The workspace schema index while `hanasql.sql.workspaceIndex` is `true`, else `undefined` (§3). */
  schemaIndex(): SchemaIndex | undefined;
  /** Resolves once no index build runs. */
  indexBuilt(): Promise<void>;
  toVsDiagnostics(
    diagnostics: readonly AnalyzerDiagnostic[],
    positionAt: (offset: number) => vscode.Position
  ): vscode.Diagnostic[];
}

/** A file with errors. */
export interface FileErrors {
  readonly uri: vscode.Uri;
  readonly errors: number;
}

export interface WorkspaceAnalysis {
  readonly disposables: vscode.Disposable[];
  /** Analyzes files that a command is about to use, and gives those with errors (§1.1). */
  errorsIn(uris: readonly vscode.Uri[]): Promise<FileErrors[]>;
  /** A document closed; `true` when it keeps a workspace result, so its diagnostics stay (§4). */
  handleClose(doc: vscode.TextDocument): boolean;
  /** Settings, target platforms, XSJS mode or dialect, or `hanasql.sql.workspaceIndex` changed (§4). */
  inputsChanged(): void;
  /** The index announced names whose signature changed (§4, workspace-index.md §4.4). */
  signaturesChanged(names: ReadonlySet<string>): void;
}

interface Entry {
  readonly uri: vscode.Uri;
  readonly folder: vscode.WorkspaceFolder;
  readonly path: string;
  readonly languageId: string;
  diagnostics: readonly SummaryDiagnostic[];
  /** The options key of the last analysis from disk (§3). */
  optionsKey?: string;
  /** The names the file called at its last analysis from disk (§3). */
  reads?: ReadonlySet<string>;
}

interface Analyzed {
  readonly diagnostics: readonly SummaryDiagnostic[];
  readonly optionsKey: string;
  readonly reads: ReadonlySet<string> | undefined;
}

type AnalyzeOutcome = Analyzed | { readonly skip: SkipReason };

const summaryOf = (diags: readonly AnalyzerDiagnostic[]): SummaryDiagnostic[] =>
  diags.map((d) => ({ ruleId: d.ruleId, severity: d.severity }));

const isUnder = (key: string, prefix: string): boolean =>
  key === prefix || key.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`);

function entryKind(type: vscode.FileType): EntryKind {
  if (type & vscode.FileType.SymbolicLink) return type & vscode.FileType.File ? 'file' : 'other';
  if (type === vscode.FileType.File) return 'file';
  if (type === vscode.FileType.Directory) return 'directory';
  return 'other';
}

export function directoryReader(folder: vscode.WorkspaceFolder): DirectoryReader {
  return {
    async readDirectory(rel) {
      const uri = rel ? vscode.Uri.joinPath(folder.uri, ...rel.split('/')) : folder.uri;
      const entries = await vscode.workspace.fs.readDirectory(uri);
      return entries.map(([name, type]) => [name, entryKind(type)] as const);
    },
  };
}

/** `folder`-relative path of `uri`, `''` for the folder itself, `undefined` outside it. */
export function relativeTo(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string | undefined {
  if (uri.scheme !== folder.uri.scheme || uri.authority !== folder.uri.authority) return undefined;
  return relativeUriPath(folder.uri.path, uri.path);
}

function maxFiles(): number {
  const raw = vscode.workspace.getConfiguration().get<number>(MAX_FILES_SETTING);
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : DEFAULT_MAX_FILES;
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Waits for `promise`, or less when `token` is cancelled first. */
async function unlessCancelled(promise: Promise<void>, token: vscode.CancellationToken): Promise<void> {
  let sub: vscode.Disposable | undefined;
  try {
    await Promise.race([promise, new Promise<void>((resolve) => (sub = token.onCancellationRequested(() => resolve())))]);
  } finally {
    sub?.dispose();
  }
}

const recordAnalysis = (entry: Entry, analyzed: Analyzed): void => {
  entry.diagnostics = analyzed.diagnostics;
  entry.optionsKey = analyzed.optionsKey;
  entry.reads = analyzed.reads;
};

export function registerWorkspaceAnalysis(
  host: WorkspaceAnalysisHost,
  languages: readonly LanguageContribution[],
  analyzerLanguages: readonly string[]
): WorkspaceAnalysis {
  const results = new PathMap<Entry>();
  /** Keys of results whose callee changed since their last analysis (§4). */
  const outdated = new Set<string>();
  const diskTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let run: vscode.CancellationTokenSource | undefined;
  let refreshGeneration = 0;
  let watcher: vscode.Disposable | undefined;
  let output: vscode.OutputChannel | undefined;

  let inputsChangedDuringRun = false;
  const isOpen = (uri: vscode.Uri): boolean => host.isOpen(uri);

  const dropEntry = (key: string): void => {
    const entry = results.get(key);
    if (!entry) return;
    results.delete(key);
    outdated.delete(key);
    const timer = diskTimers.get(key);
    if (timer) clearTimeout(timer);
    diskTimers.delete(key);
    if (!isOpen(entry.uri)) host.collection.delete(entry.uri);
  };

  /** Reads and analyzes one closed file, and publishes its diagnostics unless it opened meanwhile. */
  const analyzeFromDisk = async (entry: Entry, options: AnalyzerOptions): Promise<AnalyzeOutcome> => {
    const key = entry.uri.toString();
    // a callee that changes while the file is read marks it again
    outdated.delete(key);
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(entry.uri);
    } catch {
      return { skip: 'unreadable' };
    }
    const decoded = decodeFileText(bytes);
    if ('skip' in decoded) return decoded;
    const index = host.schemaIndex();
    let diags: AnalyzerDiagnostic[];
    let reads: ReadonlySet<string> | undefined;
    try {
      ({ diagnostics: diags, reads } = analyzeWorkspaceFile({
        text: decoded.text,
        languageId: entry.languageId,
        filePath: entry.uri.fsPath,
        options,
        index,
        file: key,
      }));
    } catch {
      return { skip: 'analyzer error' };
    }
    if (!isOpen(entry.uri)) {
      const toPosition = createPositionMapper(decoded.text);
      host.collection.set(
        entry.uri,
        host.toVsDiagnostics(diags, (offset) => {
          const p = toPosition(offset);
          return new vscode.Position(p.line, p.character);
        })
      );
    }
    return { diagnostics: summaryOf(diags), optionsKey: analysisKey(options, index !== undefined), reads };
  };

  /** Analyzes a closed entry again; a skipped file loses its result. */
  const reanalyze = async (entry: Entry): Promise<void> => {
    const options = host.optionsFor(entry.uri, entry.languageId);
    if (!options || isOpen(entry.uri)) return;
    const key = entry.uri.toString();
    const outcome = await analyzeFromDisk(entry, options);
    if (results.get(key) !== entry) return; // dropped or replaced meanwhile
    if ('skip' in outcome) {
      dropEntry(key);
      return;
    }
    recordAnalysis(entry, outcome);
  };

  const stopWatcher = (): void => {
    watcher?.dispose();
    watcher = undefined;
  };

  const ensureWatcher = (): void => {
    if (watcher || results.size === 0) return;
    watcher = watchWorkspaceFiles({
      changed: (uri) => {
        const key = uri.toString();
        const entry = results.get(key);
        if (!entry || isOpen(uri)) return;
        const prev = diskTimers.get(key);
        if (prev) clearTimeout(prev);
        diskTimers.set(
          key,
          setTimeout(() => {
            diskTimers.delete(key);
            void reanalyze(entry);
          }, DISK_CHANGE_DELAY_MS)
        );
      },
      deleted: (uri) => {
        for (const key of results.keysUnder(uri.toString())) dropEntry(key);
        if (results.size === 0) stopWatcher();
      },
    });
  };

  const clear = (): void => {
    run?.cancel();
    run = undefined;
    refreshGeneration++;
    for (const key of [...results.keys()]) dropEntry(key);
    stopWatcher();
  };

  const channel = (): vscode.OutputChannel => (output ??= vscode.window.createOutputChannel('SAP HANA Analysis'));

  interface Root {
    readonly folder: vscode.WorkspaceFolder;
    readonly start: string;
  }

  const analyze = async (roots: readonly Root[]): Promise<void> => {
    if (vscode.workspace.getConfiguration('hanasql.analyze').get('enable') === false) {
      void vscode.window.showInformationMessage('SAP HANA analysis is turned off (hanasql.analyze.enable).');
      return;
    }
    run?.cancel();
    const cts = new vscode.CancellationTokenSource();
    run = cts;
    refreshGeneration++; // a background pass of §4 would race with this run

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'SAP HANA: Analyzing workspace', cancellable: true },
      async (progress, token) => {
        const sub = token.onCancellationRequested(() => cts.cancel());
        try {
          await runAnalysis(roots, cts.token, progress);
        } finally {
          sub.dispose();
          cts.dispose();
          if (run === cts) {
            run = undefined;
            // a cancelled run leaves the callers it did not reach out of date
            if (inputsChangedDuringRun || outdated.size > 0) {
              inputsChangedDuringRun = false;
              inputsChanged();
            }
          }
        }
      }
    );
  };

  const runAnalysis = async (
    roots: readonly Root[],
    token: vscode.CancellationToken,
    progress: vscode.Progress<{ message?: string; increment?: number }>
  ): Promise<void> => {
    progress.report({ message: 'Finding files…' });
    const limit = maxFiles();
    const found: { folder: vscode.WorkspaceFolder; file: DiscoveredFile }[] = [];
    let limitReached = false;
    for (const root of roots) {
      const cfg = vscode.workspace.getConfiguration(undefined, root.folder.uri);
      const discovery = await discoverFiles(directoryReader(root.folder), {
        languageOf: createLanguageIndex(languages, { analyzerLanguages, associations: cfg.get('files.associations') }),
        exclude: createExcludeMatcher([
          cfg.get('files.exclude'),
          cfg.get('search.exclude'),
          cfg.get('hanasql.analyze.workspace.exclude') ?? DEFAULT_WORKSPACE_EXCLUDE,
        ]),
        maxFiles: limit - found.length,
        start: root.start,
        isCancelled: () => token.isCancellationRequested,
      });
      if (discovery.cancelled) return;
      for (const file of discovery.files) found.push({ folder: root.folder, file });
      if (discovery.limitReached) {
        limitReached = true;
        break;
      }
    }
    if (token.isCancellationRequested) return;

    if (found.length === 0) {
      for (const key of [...results.keys()]) dropEntry(key);
      stopWatcher();
      void vscode.window.showInformationMessage('No SAP HANA files found in the workspace.');
      return;
    }

    // the CALL checks read the index: a build that runs has not read every file yet (§3)
    if (host.schemaIndex()) {
      progress.report({ message: 'Waiting for the workspace index…' });
      await unlessCancelled(host.indexBuilt(), token);
      if (token.isCancellationRequested) return;
    }

    const seen = new Set<string>();
    const analyzed: { root: string; path: string; entry: Entry }[] = [];
    const skipped: SummarySkipped[] = [];
    let done = 0;
    for (const { folder, file } of found) {
      if (token.isCancellationRequested) break;
      done++;
      progress.report({ message: `${done}/${found.length} ${folder.name}/${file.path}`, increment: 100 / found.length });
      const uri = vscode.Uri.joinPath(folder.uri, ...file.path.split('/'));
      const key = uri.toString();
      seen.add(key);
      const entry: Entry = { uri, folder, path: file.path, languageId: file.languageId, diagnostics: [] };
      if (isOpen(uri)) {
        entry.diagnostics = summaryOf(host.openResult(uri) ?? []);
      } else {
        const options = host.optionsFor(uri, file.languageId);
        if (!options) break; // turned off meanwhile: inputsChanged clears
        const outcome = await analyzeFromDisk(entry, options);
        if ('skip' in outcome) {
          skipped.push({ root: folder.name, path: file.path, reason: outcome.skip });
          dropEntry(key);
          continue;
        }
        recordAnalysis(entry, outcome);
        await yieldToEventLoop();
      }
      results.set(key, entry);
      analyzed.push({ root: folder.name, path: file.path, entry });
    }

    const cancelled = token.isCancellationRequested;
    if (!cancelled) {
      for (const key of [...results.keys()]) if (!seen.has(key)) dropEntry(key);
    }
    if (results.size > 0) ensureWatcher();
    else stopWatcher();

    const files: SummaryFile[] = analyzed.map(({ root, path, entry }) => {
      const open = host.openResult(entry.uri);
      return { root, path, diagnostics: open ? summaryOf(open) : entry.diagnostics };
    });
    const status: SummaryStatus = cancelled
      ? { kind: 'cancelled', done: analyzed.length + skipped.length, total: found.length }
      : limitReached
        ? { kind: 'limit', maxFiles: limit }
        : { kind: 'finished' };
    const out = channel();
    out.clear();
    out.append(
      formatWorkspaceSummary({
        date: new Date(),
        roots: roots.map((r) => (r.start ? `${r.folder.name}/${r.start}` : r.folder.name)),
        targetPlatforms: currentTargetPlatforms(),
        files,
        skipped,
        status,
      })
    );
    out.show(true);

    const problems = files.reduce((n, f) => n + f.diagnostics.length, 0);
    const withProblems = files.filter((f) => f.diagnostics.length > 0).length;
    vscode.window.setStatusBarMessage(`SAP HANA: ${problems} problems in ${withProblems} of ${files.length} files`, 5000);

    if (limitReached && !cancelled) {
      void vscode.window
        .showWarningMessage(`Analyze Workspace stopped at ${limit} files (${MAX_FILES_SETTING}).`, 'Open Setting')
        .then((choice) => {
          if (choice) void vscode.commands.executeCommand('workbench.action.openSettings', MAX_FILES_SETTING);
        });
    }
  };

  const analyzeWorkspace = async (): Promise<void> => {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      void vscode.window.showInformationMessage('Open a folder to analyze its SAP HANA files.');
      return;
    }
    await analyze(folders.map((folder) => ({ folder, start: '' })));
  };

  const analyzeFolder = async (uri?: unknown): Promise<void> => {
    if (!(uri instanceof vscode.Uri)) return analyzeWorkspace();
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const start = folder ? relativeTo(folder, uri) : undefined;
    if (!folder || start === undefined) {
      void vscode.window.showInformationMessage('Analyze Workspace works on folders of the open workspace.');
      return;
    }
    await analyze([{ folder, start }]);
  };

  const errorsIn = async (uris: readonly vscode.Uri[]): Promise<FileErrors[]> => {
    if (vscode.workspace.getConfiguration('hanasql.analyze').get('enable') === false) return [];
    if (host.schemaIndex()) await host.indexBuilt();
    const found: FileErrors[] = [];
    for (const uri of uris) {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      const path = folder && relativeTo(folder, uri);
      if (!folder || path === undefined) continue;
      const key = uri.toString();
      const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
      let diagnostics: readonly SummaryDiagnostic[];
      if (document) {
        host.refresh(document);
        diagnostics = host.openResult(uri) ?? [];
      } else {
        const associations = vscode.workspace.getConfiguration(undefined, folder.uri).get('files.associations');
        const languageId = createLanguageIndex(languages, { analyzerLanguages, associations })(path);
        const options = languageId === undefined ? undefined : host.optionsFor(uri, languageId);
        if (!options) continue;
        const known = results.get(key);
        const entry = known ?? { uri, folder, path, languageId: languageId!, diagnostics: [] };
        const outcome = await analyzeFromDisk(entry, options);
        if ('skip' in outcome) continue;
        recordAnalysis(entry, outcome);
        diagnostics = outcome.diagnostics;
        // the errors stay in view, and a file without any is not kept for them
        if (!known && diagnostics.some(({ severity }) => severity === 'error')) results.set(key, entry);
        else if (!known && !isOpen(uri)) host.collection.delete(uri);
        await yieldToEventLoop();
      }
      const errors = diagnostics.filter(({ severity }) => severity === 'error').length;
      if (errors) found.push({ uri, errors });
    }
    ensureWatcher();
    return found;
  };

  /**
   * Background pass of §4: closed entries whose options key changed, or whose callee changed, are analyzed again. A
   * newer pass checks every entry, so it takes over what an older one did not reach.
   */
  const inputsChanged = (): void => {
    if (results.size === 0) return;
    if (vscode.workspace.getConfiguration('hanasql.analyze').get('enable') === false) {
      clear();
      return;
    }
    if (run) {
      // the run reads the new options for the files it has not reached; the others are checked when it ends
      inputsChangedDuringRun = true;
      return;
    }
    const mine = ++refreshGeneration;
    void (async () => {
      // a listener of the same settings event may start an index build only after this one ran
      await yieldToEventLoop();
      if (host.schemaIndex()) await host.indexBuilt();
      for (const entry of [...results.values()]) {
        if (mine !== refreshGeneration) return;
        if (isOpen(entry.uri)) continue;
        const options = host.optionsFor(entry.uri, entry.languageId);
        if (!options) return;
        const current = analysisKey(options, host.schemaIndex() !== undefined) === entry.optionsKey;
        if (current && !outdated.has(entry.uri.toString())) continue;
        await reanalyze(entry);
        await yieldToEventLoop();
      }
    })();
  };

  const signaturesChanged = (names: ReadonlySet<string>): void => {
    let marked = false;
    for (const [key, entry] of results) {
      // an open document is analyzed again by vscode-provider.ts, and from disk when it closes
      if (isOpen(entry.uri) || !readsAny(entry.reads, names)) continue;
      outdated.add(key);
      marked = true;
    }
    if (marked) inputsChanged();
  };

  const handleClose = (doc: vscode.TextDocument): boolean => {
    const entry = results.get(doc.uri.toString());
    if (!entry) return false;
    // the document is gone from `textDocuments` once this event has run
    setTimeout(() => void reanalyze(entry), 0);
    return true;
  };

  return {
    disposables: [
      vscode.commands.registerCommand(ANALYZE_WORKSPACE_COMMAND, analyzeWorkspace),
      vscode.commands.registerCommand(ANALYZE_FOLDER_COMMAND, analyzeFolder),
      vscode.commands.registerCommand(CLEAR_WORKSPACE_COMMAND, clear),
      vscode.workspace.onDidChangeWorkspaceFolders((e) => {
        for (const removed of e.removed) {
          const prefix = removed.uri.toString();
          for (const key of [...results.keys()]) if (isUnder(key, prefix)) dropEntry(key);
        }
        if (results.size === 0) stopWatcher();
      }),
      {
        dispose: () => {
          run?.cancel();
          for (const timer of diskTimers.values()) clearTimeout(timer);
          stopWatcher();
          output?.dispose();
        },
      },
    ],
    errorsIn,
    handleClose,
    inputsChanged,
    signaturesChanged,
  };
}
