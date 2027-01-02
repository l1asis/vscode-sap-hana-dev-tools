/**
 * VS Code side of the workspace schema index (docs/specs/diagnostics/workspace-index.md §4, §5): discovery, the file
 * watcher, open-document updates through the per-document cache, and the rebuild command. Extraction, the store and
 * the features are pure (`schema-extract.ts`, `schema-index.ts`, `workspace-intellisense.ts`).
 */
import * as vscode from 'vscode';
import type { CdsTypeTable } from '../analyzer/cds-columns';
import { DocumentCache, defineSlot } from '../analyzer/document-cache';
import { HDI_CONFIG_LANGUAGE } from '../analyzer/hdi-config';
import { extractSchemaContent, INDEX_LANGUAGES, indexedByName } from '../analyzer/schema-extract';
import { PathMap } from '../analyzer/path-map';
import { currentTargetPlatforms } from '../analyzer/platform-tracker';
import { watchWorkspaceFiles } from '../analyzer/vscode-file-events';
import type { SystemViewReader } from '../analyzer/query-columns';
import {
  changedSignatureNames,
  packageRootFolders,
  SchemaIndex,
  SignatureChanges,
  type FileSchemaContent,
  type IndexedObject,
  type PackageRoots,
} from '../analyzer/schema-index';
import { COMPLETENESS_NAME } from '../analyzer/tabledata';
import { DATA_FILE_LANGUAGE } from '../analyzer/tabledata-source';
import { readAhead } from '../analyzer/read-ahead';
import { directoryReader, relativeTo } from '../analyzer/vscode-workspace';
import {
  createExcludeMatcher,
  createLanguageIndex,
  decodeFileText,
  DEFAULT_WORKSPACE_EXCLUDE,
  discoverFiles,
  type ExcludeMatcher,
  type LanguageContribution,
  type LanguageIndex,
} from '../analyzer/workspace-files';
import { CONSOLE_SCHEME } from '../connectivity/sql-console';
import { systemViewReader, type SystemObjectsMode } from './object-intellisense';

export const REBUILD_INDEX_COMMAND = 'hanasql.rebuildWorkspaceIndex';
const ENABLE_SETTING = 'sql.workspaceIndex';
/** The most files one build reads (§4.1). */
export const MAX_INDEX_FILES = 20000;
/** The most files read from disk at once, ahead of the one being indexed (§4.1 Pace). */
const READ_WIDTH = 16;
const UPDATE_DELAY_MS = 300;
/** The changes of files are announced together this long after the last of them, and at most this long after the first (§4.4). */
const ANNOUNCE_QUIET_MS = 50;
const ANNOUNCE_MAX_MS = 500;
/** When the folders are walked again after the watcher is created, for the changes it did not report yet (§4.2). */
const WATCHER_CHECK_DELAYS_MS = [2000, 5000, 10000];
/** How long before the watcher a file may say it changed and still be read again, for coarse or skewed clocks (§4.2). */
const CHANGE_MARGIN_MS = 2000;

let watcherEventsDropped = false;

/** Makes the watcher of the index drop every event, as one that does not report yet (§4.2): the host tests stand for one with it. */
export function dropWatcherEvents(drop: boolean): void {
  watcherEventsDropped = drop;
}

type WatcherEvents = Record<'created' | 'changed', (uri: vscode.Uri) => void>;
let watcherEvents: WatcherEvents | undefined;

/** Hands the index an event of its watcher, also while `dropWatcherEvents` drops them: the host tests choose with it when a late event comes (§4.2). */
export function reportWatcherEvent(kind: keyof WatcherEvents, uri: vscode.Uri): void {
  if (!watcherEvents) throw new Error('The index has no watcher.');
  watcherEvents[kind](uri);
}

const INDEX_LANGUAGE_SET: ReadonlySet<string> = new Set(INDEX_LANGUAGES);

export interface WorkspaceSchemaIndex {
  /** The current index; replaced as a whole when a build ends. */
  readonly index: SchemaIndex;
  readonly cache: DocumentCache;
  isEnabled(): boolean;
  /** The objects of an open document, from the cache (§5), with the columns of the CDS types of other files (§3.6). */
  objectsOf(doc: vscode.TextDocument): readonly IndexedObject[];
  /**
   * Fires with the names whose signature changed in the current index, the CDS entities and synonyms that lead to them
   * included (§4.4): a reference by one of these names may read another object.
   */
  readonly onDidChangeSignatures: vscode.Event<ReadonlySet<string>>;
  /** Fires after any change of the index: a file read or removed, a build ending, the index emptied (`database-diagram.md` §4.5). */
  readonly onDidChange: vscode.Event<void>;
  /** Whether discovery reads the folder of a workspace file (§4.1): no exclusion matches it or a folder above it. */
  covers(uri: vscode.Uri): boolean;
  /** Resolves once no build runs (§4.1) and the files renamed or deleted in VS Code are read or removed (§4.2), so that a reader of the index does not read one a build has not finished. */
  whenBuilt(): Promise<void>;
  /** Indexes the open documents as they are now, without the pause of §4.2. */
  readOpenDocuments(): void;
  readonly disposables: vscode.Disposable[];
}

const yieldToEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function isEnabled(): boolean {
  return vscode.workspace.getConfiguration('hanasql').get<boolean>(ENABLE_SETTING, true);
}

/** The workspace folder key and the relative path of a URI (§1.1 `root`, `path`). */
export function locate(uri: vscode.Uri): { root: string; path: string } {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const rel = folder ? relativeTo(folder, uri) : undefined;
  if (folder && rel) return { root: folder.uri.toString(), path: rel };
  return { root: '', path: uri.path.split('/').pop() ?? uri.path };
}

/** The schemes of documents that hold a file of their own. Others show a copy of one: a diff, a preview, a chat. */
const OWN_SCHEMES: ReadonlySet<string> = new Set(['file', 'untitled', 'vscode-notebook-cell', CONSOLE_SCHEME]);

/** Whether `uri` is a file or an unsaved document, and no copy that the editor shows of one (§4.2). */
export function isOwnDocument({ scheme }: vscode.Uri): boolean {
  return OWN_SCHEMES.has(scheme) || (vscode.workspace.workspaceFolders ?? []).some((f) => f.uri.scheme === scheme);
}

/**
 * The language a document is indexed as: its own when the index reads it, that of its name for a data file or a
 * `.hdiconfig` whatever its language (§2.13, §2.15), else `undefined`.
 */
function indexedLanguage(languageId: string, uri: vscode.Uri): string | undefined {
  if (INDEX_LANGUAGE_SET.has(languageId)) return languageId;
  return indexedByName(uri.path);
}

function contentOf(text: string, languageId: string, uri: vscode.Uri): FileSchemaContent {
  return extractSchemaContent({ text, languageId: indexedLanguage(languageId, uri) ?? languageId, file: uri.toString(), ...locate(uri) });
}

/** What the index keeps of a data file or `.hdiconfig` that it does not read: a binary one, or one of more than 5 MiB (§2.13, §2.15). */
function unreadFile(uri: vscode.Uri, languageId: string): FileSchemaContent | undefined {
  const facts = { file: uri.toString(), ...locate(uri) };
  if (languageId === DATA_FILE_LANGUAGE) return { objects: [], dataFile: facts };
  return languageId === HDI_CONFIG_LANGUAGE ? { objects: [], hdiConfig: facts } : undefined;
}

const CONTENT_SLOT = defineSlot('schema-content', (text, languageId, key) => contentOf(text, languageId, vscode.Uri.parse(key)));

interface FolderRules {
  readonly languageOf: LanguageIndex;
  readonly exclude: ExcludeMatcher;
}

/** The files of `read` that discovery finds in `folder` with the settings now (§4.1). */
export function folderRules(folder: vscode.WorkspaceFolder, languages: readonly LanguageContribution[], read: readonly string[]): FolderRules {
  const cfg = vscode.workspace.getConfiguration(undefined, folder.uri);
  return {
    languageOf: createLanguageIndex(languages, { analyzerLanguages: read, associations: cfg.get('files.associations') }),
    exclude: createExcludeMatcher([
      cfg.get('files.exclude'),
      cfg.get('search.exclude'),
      cfg.get('hanasql.analyze.workspace.exclude') ?? DEFAULT_WORKSPACE_EXCLUDE,
    ]),
  };
}

/** `hanasql.sql.systemObjects` now (sql-intellisense.md §7.6). */
export function systemObjectsMode(): SystemObjectsMode {
  return vscode.workspace.getConfiguration('hanasql').get<string>('sql.systemObjects', 'all') === 'qualified' ? 'qualified' : 'all';
}

/** The folders that `hanasql.repositoryRoot` names now, per workspace folder (xsc-repository.md §7). */
export function packageRoots(): PackageRoots {
  const roots = new Map<string, readonly string[]>();
  for (const { uri } of vscode.workspace.workspaceFolders ?? []) {
    const folders = packageRootFolders(vscode.workspace.getConfiguration('hanasql', uri).get('repositoryRoot'));
    if (folders) roots.set(uri.toString(), folders);
  }
  return roots;
}

let systemViews: { readonly key: string; readonly reader: SystemViewReader } | undefined;

/** `index` with the system views of the settings now, which its views may read (workspace-index.md §3.8). */
function withSystemViews(index: SchemaIndex): SchemaIndex {
  const target = currentTargetPlatforms();
  const mode = systemObjectsMode();
  const key = `${target.join()} ${mode}`;
  if (systemViews?.key !== key) systemViews = { key, reader: systemViewReader(target, mode) };
  index.useSystemViews(systemViews.reader);
  index.usePlatforms(target);
  return index;
}

export function registerWorkspaceSchemaIndex(languages: readonly LanguageContribution[]): WorkspaceSchemaIndex {
  let current = withSystemViews(new SchemaIndex(packageRoots()));
  /** The index a running build fills; updates go to both. */
  let building: SchemaIndex | undefined;
  let run: vscode.CancellationTokenSource | undefined;
  /** The last build started, until it ends. */
  let buildRun: Promise<void> | undefined;
  /** Ends when the files renamed or deleted in VS Code so far are read or removed. */
  let movesRead: Promise<void> = Promise.resolve();
  let watcher: vscode.Disposable | undefined;
  /** When the watcher was created: a change since then may have no event (§4.2). */
  let watchedSince = 0;
  /** The walks still to come for the changes the watcher missed. */
  let checkTimers: ReturnType<typeof setTimeout>[] = [];
  /** A walk fell due while a build ran: it is made when the build ends. */
  let checkAfterBuild = false;
  /** The walk being made, and whether another one fell due meanwhile. */
  let checking: Promise<void> | undefined;
  let checkAgain = false;
  /** Files of the workspace found by the last build or the watcher. */
  let diskFiles = new PathMap<true>();
  const cache = new DocumentCache();
  const timers = new PathMap<ReturnType<typeof setTimeout>>();
  const rulesByFolder = new Map<string, FolderRules>();
  const signaturesChanged = new vscode.EventEmitter<ReadonlySet<string>>();
  const changed = new vscode.EventEmitter<void>();

  /** Fires `onDidChangeSignatures` for `names` of the current index. `before`: its CDS types before the change. */
  const announce = (names: ReadonlySet<string>, before: CdsTypeTable): void => {
    if (names.size > 0) signaturesChanged.fire(current.dependentsOf(names, before));
  };
  /** Replaces the current index with `next` and announces the names that differ (§4.4). */
  /** The changes of files that wait to be announced together (§4.4), and when they are. */
  const pendingChanges = new SignatureChanges();
  let announceTimer: ReturnType<typeof setTimeout> | undefined;
  let announceBy = 0;
  /** Announces the changes of files that wait. */
  const announceChanges = (): void => {
    if (announceTimer) clearTimeout(announceTimer);
    announceTimer = undefined;
    const names = pendingChanges.take(current);
    if (!names) return;
    if (names.size > 0) signaturesChanged.fire(names);
    changed.fire();
  };
  /** Announces the changes of files once no other comes for a moment, or soon after the first. */
  const announceSoon = (): void => {
    const now = Date.now();
    if (announceTimer) clearTimeout(announceTimer);
    else announceBy = now + ANNOUNCE_MAX_MS;
    announceTimer = setTimeout(announceChanges, Math.max(0, Math.min(ANNOUNCE_QUIET_MS, announceBy - now)));
  };

  const replaceCurrent = (next: SchemaIndex): void => {
    // the names of the changes that wait are of the index before
    announceChanges();
    const before = current;
    current = next;
    const names = new Set<string>();
    for (const key of new Set([...before.keys(), ...next.keys()])) {
      for (const n of changedSignatureNames(before.contentOf(key), next.contentOf(key))) names.add(n);
    }
    // a synonym of the index before leads to a changed name too
    for (const n of before.withSynonymsOf(names)) names.add(n);
    // the checks of what the workspace lacks read a complete index alone (§4.1)
    if (before.complete !== next.complete) names.add(COMPLETENESS_NAME);
    announce(names, before.cdsTypes());
    changed.fire();
  };

  const rulesOf = (folder: vscode.WorkspaceFolder): FolderRules => {
    const key = folder.uri.toString();
    let rules = rulesByFolder.get(key);
    if (!rules) {
      const read = folderRules(folder, languages, INDEX_LANGUAGES);
      // a data file or a `.hdiconfig` is one by its name, whatever language it has (§2.13, §2.15)
      rules = { ...read, languageOf: (path) => read.languageOf(path) ?? indexedByName(path) };
      rulesByFolder.set(key, rules);
    }
    return rules;
  };

  /** The workspace folder, its rules and the relative path of a URI below it whose parent folders discovery reads. */
  const placeOf = (uri: vscode.Uri): { folder: vscode.WorkspaceFolder; rules: FolderRules; rel: string } | undefined => {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const rel = folder ? relativeTo(folder, uri) : undefined;
    if (!folder || !rel) return undefined;
    const rules = rulesOf(folder);
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) if (rules.exclude.excludesFolder(parts.slice(0, i).join('/'))) return undefined;
    return { folder, rules, rel };
  };

  /** The indexed language of a workspace file, or `undefined` when discovery would skip it. */
  const languageOfFile = (uri: vscode.Uri): string | undefined => {
    const place = placeOf(uri);
    if (!place || place.rules.exclude.excludesFile(place.rel, new Set())) return undefined;
    return place.rules.languageOf(place.rel);
  };

  const setFile = (key: string, content: FileSchemaContent): void => {
    pendingChanges.record(current, current.contentOf(key), content);
    current.set(key, content);
    building?.set(key, content);
    announceSoon();
  };
  const deleteFile = (key: string): void => {
    const before = current.contentOf(key);
    if (before) pendingChanges.record(current, before, undefined);
    current.delete(key);
    building?.delete(key);
    if (before) announceSoon();
  };

  const openDocument = (key: string): vscode.TextDocument | undefined =>
    vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);

  const indexDocument = (doc: vscode.TextDocument): void => {
    if (!isEnabled() || !indexedLanguage(doc.languageId, doc.uri) || !isOwnDocument(doc.uri)) return;
    setFile(doc.uri.toString(), cache.get(doc, CONTENT_SLOT));
  };

  /** The bytes of a file, `undefined` when it cannot be read. */
  const readBytes = async (uri: vscode.Uri): Promise<Uint8Array | undefined> => {
    try {
      return await vscode.workspace.fs.readFile(uri);
    } catch {
      return undefined;
    }
  };

  /** What the index keeps of a file read as `bytes`. */
  const contentFrom = (bytes: Uint8Array | undefined, uri: vscode.Uri, languageId: string): FileSchemaContent | undefined => {
    if (!bytes) return undefined;
    const decoded = decodeFileText(bytes);
    if ('text' in decoded) return contentOf(decoded.text, languageId, uri);
    return unreadFile(uri, languageId);
  };

  /** The type of the file or folder that now has exactly the name of `uri`, also in letter case; `undefined` without one. */
  const typeNow = async (uri: vscode.Uri): Promise<vscode.FileType | undefined> => {
    const name = uri.path.split('/').pop();
    try {
      return (await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(uri, '..'))).find(([entry]) => entry === name)?.[1];
    } catch {
      return undefined;
    }
  };

  /**
   * Indexes an open document that the index does not hold: its text counts, also when its file was away for a moment.
   * Without unsaved changes, the objects of a file that is gone are removed instead: the document stays open for a while,
   * and the event that says so may never come (§4.2).
   */
  const readOpen = async (doc: vscode.TextDocument): Promise<void> => {
    const key = doc.uri.toString();
    const gone = !doc.isDirty && (await typeNow(doc.uri)) === undefined;
    // it may have closed or changed meanwhile
    if (doc.isClosed) return;
    if (!gone || doc.isDirty) {
      if (!current.has(key)) indexDocument(doc);
      return;
    }
    deleteFile(key);
    diskFiles.delete(key);
  };

  /** Reads a closed workspace file again (§4.2). `read`: its bytes, when they were read ahead. */
  const readFromDisk = async (uri: vscode.Uri, read: () => Promise<Uint8Array | undefined> = () => readBytes(uri)): Promise<void> => {
    const key = uri.toString();
    if (!isEnabled()) return;
    const doc = openDocument(key);
    if (doc) return readOpen(doc);
    const languageId = languageOfFile(uri);
    if (!languageId) {
      deleteFile(key);
      diskFiles.delete(key);
      return;
    }
    const content = contentFrom(await read(), uri, languageId);
    if (openDocument(key)) return;
    if (content) {
      setFile(key, content);
      diskFiles.set(key, true);
    } else {
      deleteFile(key);
      diskFiles.delete(key);
    }
  };

  /**
   * Reads the indexed files below a folder created on disk (§4.2). A folder that arrives whole (renamed, or written
   * before its watch exists on Linux) may report no event for the files in it.
   */
  const readFolder = async (uri: vscode.Uri): Promise<void> => {
    if (!isEnabled()) return;
    const place = placeOf(uri);
    if (!place || place.rules.exclude.excludesFolder(place.rel)) return;
    try {
      // a link to a folder is not followed (workspace-analysis.md §2.1)
      if ((await vscode.workspace.fs.stat(uri)).type !== vscode.FileType.Directory) return;
    } catch {
      return;
    }
    const discovery = await discoverFiles(directoryReader(place.folder), {
      languageOf: place.rules.languageOf,
      exclude: place.rules.exclude,
      maxFiles: Math.max(0, MAX_INDEX_FILES - diskFiles.size),
      start: place.rel,
    });
    const uris = discovery.files.map((file) => vscode.Uri.joinPath(place.folder.uri, ...file.path.split('/')));
    await readAhead(uris, READ_WIDTH, readBytes, async (uri, bytes) => {
      await readFromDisk(uri, async () => bytes);
      await yieldToEventLoop();
    });
  };

  /** Indexes a file or folder renamed in VS Code: the watcher reports it a moment later, and a rename may follow at once. */
  const readRenamed = (from: vscode.Uri, to: vscode.Uri): Promise<void> => {
    for (const key of current.keysUnder(from.toString())) if (!openDocument(key)) deleteFile(key);
    return languageOfFile(to) ? readFromDisk(to) : readFolder(to);
  };

  const schedule = (key: string, action: () => void): void => {
    const prev = timers.get(key);
    if (prev) clearTimeout(prev);
    timers.set(
      key,
      setTimeout(() => {
        timers.delete(key);
        action();
      }, UPDATE_DELAY_MS)
    );
  };

  /** Removes what lay at a deleted file or folder, unless it is back: the event may come after the next change (§4.2). */
  const readDeleted = async (uri: vscode.Uri): Promise<void> => {
    const key = uri.toString();
    const file = current.has(key) || building?.has(key) === true || diskFiles.has(key);
    if (!file && !current.hasUnder(key) && !building?.hasUnder(key) && !timers.hasUnder(key) && !diskFiles.hasUnder(key)) return;
    const type = await typeNow(uri);
    const folder = type !== undefined && (type & vscode.FileType.Directory) !== 0;
    if (type !== undefined && !folder) {
      const doc = openDocument(key);
      if (doc) indexDocument(doc);
      else schedule(key, () => void readFromDisk(uri));
      return;
    }
    // a change just made in an open document of the file would index it again
    const waiting = file ? [key] : timers.keysUnder(key);
    for (const k of waiting) {
      clearTimeout(timers.get(k));
      timers.delete(k);
    }
    deleteFile(key);
    diskFiles.delete(key);
    if (!file) {
      for (const k of current.keysUnder(key)) deleteFile(k);
      building?.deleteUnder(key);
      for (const k of diskFiles.keysUnder(key)) diskFiles.delete(k);
    }
    if (folder) schedule(key, () => void readFolder(uri));
  };

  /** Whether the file changed since `since`, by its modification time; a file that cannot be read counts as changed. */
  const changedSince = async (uri: vscode.Uri, since: number): Promise<boolean> => {
    try {
      return (await vscode.workspace.fs.stat(uri)).mtime >= since;
    } catch {
      return true;
    }
  };

  /**
   * Walks the folders again for the changes the watcher may have missed since it was created (§4.2): reads the closed
   * files the index has not read or that changed since then, and those it read that are gone.
   */
  const checkFiles = async (): Promise<void> => {
    const since = watchedSince - CHANGE_MARGIN_MS;
    let left = MAX_INDEX_FILES;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      if (!isEnabled()) return;
      const rules = rulesOf(folder);
      const discovery = await discoverFiles(directoryReader(folder), { languageOf: rules.languageOf, exclude: rules.exclude, maxFiles: left });
      left -= discovery.files.length;
      const uris = discovery.files.map((file) => vscode.Uri.joinPath(folder.uri, ...file.path.split('/')));
      const seen = new Set(uris.map((uri) => uri.toString()));
      // the files to read again, with their bytes; `null`: one that is open or did not change
      const fetch = async (uri: vscode.Uri): Promise<Uint8Array | undefined | null> => {
        const key = uri.toString();
        if (openDocument(key) || (diskFiles.has(key) && !(await changedSince(uri, since)))) return null;
        return readBytes(uri);
      };
      await readAhead(uris, READ_WIDTH, fetch, async (uri, bytes) => {
        if (bytes !== null) await readFromDisk(uri, async () => bytes);
        await yieldToEventLoop();
      });
      // beyond the limit a file that the walk did not reach may still be there
      if (discovery.limitReached) return;
      const prefix = `${folder.uri.toString()}/`;
      for (const key of [...diskFiles.keys()]) {
        if (key.startsWith(prefix) && !seen.has(key)) await readFromDisk(vscode.Uri.parse(key));
      }
    }
  };

  /** Makes the walk of §4.2 now, or when the running build or walk ends. */
  const requestCheck = (): void => {
    if (building) checkAfterBuild = true;
    else if (checking) checkAgain = true;
    else {
      checking = checkFiles()
        .catch(() => undefined)
        .finally(() => {
          checking = undefined;
          if (!checkAgain) return;
          checkAgain = false;
          requestCheck();
        });
    }
  };

  const stopWatcher = (): void => {
    watcher?.dispose();
    watcher = undefined;
    watcherEvents = undefined;
    for (const timer of checkTimers) clearTimeout(timer);
    checkTimers = [];
    checkAfterBuild = false;
    checkAgain = false;
  };

  const startWatcher = (): void => {
    if (watcher) return;
    // VS Code may report its changes only a moment later
    watchedSince = Date.now();
    checkTimers = WATCHER_CHECK_DELAYS_MS.map((ms) => setTimeout(requestCheck, ms));
    const changed = (uri: vscode.Uri): void => {
      const key = uri.toString();
      const doc = openDocument(key);
      if (doc) void readOpen(doc);
      else if (languageOfFile(uri)) schedule(key, () => void readFromDisk(uri));
    };
    const created = (uri: vscode.Uri): void => {
      const key = uri.toString();
      const doc = openDocument(key);
      if (doc) void readOpen(doc);
      else if (languageOfFile(uri)) schedule(key, () => void readFromDisk(uri));
      else if (placeOf(uri)) schedule(key, () => void readFolder(uri));
    };
    watcherEvents = { created, changed };
    const unlessDropped = (handler: (uri: vscode.Uri) => void) => (uri: vscode.Uri): void => {
      if (!watcherEventsDropped) handler(uri);
    };
    watcher = watchWorkspaceFiles({
      created: unlessDropped(created),
      changed: unlessDropped(changed),
      deleted: unlessDropped((uri) => void readDeleted(uri)),
    });
  };

  /** Builds the index of every workspace folder and replaces the current one when it ends (§4.1). */
  const rebuild = async (): Promise<void> => {
    run?.cancel();
    run?.dispose();
    run = undefined;
    building = undefined;
    rulesByFolder.clear();
    if (!isEnabled()) {
      replaceCurrent(withSystemViews(new SchemaIndex(packageRoots())));
      diskFiles = new PathMap();
      stopWatcher();
      return;
    }
    const source = new vscode.CancellationTokenSource();
    run = source;
    const token = source.token;
    const next = withSystemViews(new SchemaIndex(packageRoots()));
    building = next;
    const found = new PathMap<true>();
    let complete = true;
    startWatcher();

    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const rules = rulesOf(folder);
      const discovery = await discoverFiles(directoryReader(folder), {
        languageOf: rules.languageOf,
        exclude: rules.exclude,
        maxFiles: MAX_INDEX_FILES - found.size,
        isCancelled: () => token.isCancellationRequested,
      });
      if (token.isCancellationRequested) return;
      const files = discovery.files.map((file) => ({ file, uri: vscode.Uri.joinPath(folder.uri, ...file.path.split('/')) }));
      // `null`: a file that was open when its turn to be read came
      const fetch = ({ uri }: (typeof files)[number]): Promise<Uint8Array | undefined | null> =>
        openDocument(uri.toString()) ? Promise.resolve(null) : readBytes(uri);
      await readAhead(files, READ_WIDTH, fetch, async ({ file, uri }, bytes) => {
        const key = uri.toString();
        found.set(key, true);
        if (!openDocument(key)) {
          const content = contentFrom(bytes === null ? await readBytes(uri) : bytes, uri, file.languageId);
          if (token.isCancellationRequested) return false;
          if (content && !openDocument(key)) next.set(key, content);
        }
        await yieldToEventLoop();
        return !token.isCancellationRequested;
      });
      if (token.isCancellationRequested) return;
      if (discovery.limitReached) {
        complete = false;
        break;
      }
    }
    for (const doc of vscode.workspace.textDocuments) {
      const deleted = complete && !doc.isDirty && !found.has(doc.uri.toString()) && languageOfFile(doc.uri) !== undefined;
      if (indexedLanguage(doc.languageId, doc.uri) && isOwnDocument(doc.uri) && !deleted) next.set(doc.uri.toString(), cache.get(doc, CONTENT_SLOT));
    }
    next.markComplete(complete);
    building = undefined;
    replaceCurrent(next);
    diskFiles = found;
    if (run === source) run = undefined;
    source.dispose();
    if (checkAfterBuild) {
      checkAfterBuild = false;
      requestCheck();
    }
  };

  const startBuild = (): Promise<void> => {
    const started = rebuild();
    buildRun = started;
    const ended = (): void => {
      if (buildRun === started) buildRun = undefined;
    };
    started.then(ended, ended);
    return started;
  };

  const rebuildSoon = (): void => {
    void startBuild();
  };

  /** Waits for the build that runs, for any build that starts before it ends, and for the files just renamed or deleted. */
  const whenBuilt = async (): Promise<void> => {
    for (let waited = buildRun; waited; waited = buildRun === waited ? undefined : buildRun) {
      await waited.catch(() => undefined);
    }
    await movesRead;
  };

  const disposables: vscode.Disposable[] = [
    signaturesChanged,
    changed,
    vscode.commands.registerCommand(REBUILD_INDEX_COMMAND, () => startBuild()),
    vscode.workspace.onDidOpenTextDocument((doc) => indexDocument(doc)),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (indexedLanguage(e.document.languageId, e.document.uri)) schedule(e.document.uri.toString(), () => indexDocument(e.document));
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = doc.uri.toString();
      cache.delete(doc.uri);
      const timer = timers.get(key);
      if (timer) clearTimeout(timer);
      timers.delete(key);
      if (!indexedLanguage(doc.languageId, doc.uri)) return;
      // also a file created or renamed while it was open, which the watcher left to the document
      if (languageOfFile(doc.uri)) void readFromDisk(doc.uri);
      else deleteFile(key);
    }),
    vscode.workspace.onDidRenameFiles(({ files }) => {
      const read = Promise.all([movesRead, ...files.map(({ oldUri, newUri }) => readRenamed(oldUri, newUri))]).then(() => undefined);
      movesRead = read.catch(() => undefined);
    }),
    vscode.workspace.onDidDeleteFiles(({ files }) => {
      // after the reads of a rename, which would bring a file back
      const removed = movesRead.then(() => Promise.all(files.map(readDeleted))).then(() => undefined);
      movesRead = removed.catch(() => undefined);
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(rebuildSoon),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (
        e.affectsConfiguration(`hanasql.${ENABLE_SETTING}`) ||
        e.affectsConfiguration('files.associations') ||
        e.affectsConfiguration('files.exclude') ||
        e.affectsConfiguration('search.exclude') ||
        e.affectsConfiguration('hanasql.analyze.workspace.exclude') ||
        e.affectsConfiguration('hanasql.repositoryRoot')
      ) {
        rebuildSoon();
      }
    }),
    {
      dispose: () => {
        run?.cancel();
        run?.dispose();
        stopWatcher();
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
        if (announceTimer) clearTimeout(announceTimer);
      },
    },
  ];

  for (const doc of vscode.workspace.textDocuments) indexDocument(doc);
  rebuildSoon();

  return {
    get index() {
      return withSystemViews(current);
    },
    cache,
    isEnabled,
    objectsOf: (doc) => withSystemViews(current).objectsOf(doc.uri.toString(), cache.get(doc, CONTENT_SLOT)),
    onDidChangeSignatures: signaturesChanged.event,
    onDidChange: changed.event,
    covers: (uri) => placeOf(uri) !== undefined,
    whenBuilt,
    readOpenDocuments: () => {
      for (const doc of vscode.workspace.textDocuments) {
        const key = doc.uri.toString();
        const timer = timers.get(key);
        // only a document with a change that waits
        if (timer === undefined) continue;
        clearTimeout(timer);
        timers.delete(key);
        indexDocument(doc);
      }
    },
    disposables,
  };
}
