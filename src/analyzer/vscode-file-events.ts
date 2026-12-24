/**
 * The file events of the workspace (docs/specs/diagnostics/workspace-index.md §4.2): those of a watcher of VS Code and,
 * on Linux, those of the folders that appear during the session, which VS Code may leave unwatched below the top one.
 */
import * as vscode from 'vscode';
import { MAX_WATCHED_FOLDERS, NewFolderWatch } from './new-folder-watch';
import { createExcludeMatcher, DEFAULT_WORKSPACE_EXCLUDE, isInExcludedFolder, relativeUriPath } from './workspace-files';

const created = new vscode.EventEmitter<vscode.Uri>();
const changed = new vscode.EventEmitter<vscode.Uri>();
const deleted = new vscode.EventEmitter<vscode.Uri>();

/** What a user of the events does with each; a file may be reported twice. */
export interface WorkspaceFileHandlers {
  created?(uri: vscode.Uri): void;
  changed?(uri: vscode.Uri): void;
  deleted?(uri: vscode.Uri): void;
}

/** Calls the handlers for every file and folder of the workspace until it is disposed. */
export function watchWorkspaceFiles(handlers: WorkspaceFileHandlers): vscode.Disposable {
  const watcher = vscode.workspace.createFileSystemWatcher('**/*', !handlers.created, !handlers.changed, !handlers.deleted);
  const disposables: vscode.Disposable[] = [watcher];
  const add = (handler: ((uri: vscode.Uri) => void) | undefined, ...events: vscode.Event<vscode.Uri>[]): void => {
    if (handler) for (const event of events) disposables.push(event(handler));
  };
  add(handlers.created, watcher.onDidCreate, created.event);
  add(handlers.changed, watcher.onDidChange, changed.event);
  add(handlers.deleted, watcher.onDidDelete, deleted.event);
  return vscode.Disposable.from(...disposables);
}

/** The excluded folders of each workspace folder, until a setting changes. */
const excludes = new Map<string, (relative: string) => boolean>();

function excludesOf(folder: vscode.WorkspaceFolder): (relative: string) => boolean {
  const key = folder.uri.toString();
  const known = excludes.get(key);
  if (known) return known;
  const cfg = vscode.workspace.getConfiguration(undefined, folder.uri);
  const index = createExcludeMatcher([
    cfg.get('files.exclude'),
    cfg.get('search.exclude'),
    cfg.get('hanasql.analyze.workspace.exclude') ?? DEFAULT_WORKSPACE_EXCLUDE,
  ]);
  // apart: an entry of this setting must not replace one of the others
  const watchers = createExcludeMatcher([cfg.get('files.watcherExclude')]);
  const matches = (relative: string): boolean => isInExcludedFolder(index, relative) || isInExcludedFolder(watchers, relative);
  excludes.set(key, matches);
  return matches;
}

/** Whether the settings leave the folder at `file` out of the index or of the watchers of VS Code. */
function isExcluded(file: string): boolean {
  const uri = vscode.Uri.file(file);
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const relative = folder && relativeUriPath(folder.uri.path, uri.path);
  return !folder || relative === undefined || excludesOf(folder)(relative);
}

/** Watches the new folders of the workspace on Linux; elsewhere VS Code reports what happens in them. */
export function registerNewFolderWatch(log: (line: string) => void): vscode.Disposable {
  if (process.platform !== 'linux') return new vscode.Disposable(() => undefined);
  const fire = (emitter: vscode.EventEmitter<vscode.Uri>) => (file: string) => emitter.fire(vscode.Uri.file(file));
  const folders = new NewFolderWatch({
    created: fire(created),
    changed: fire(changed),
    deleted: fire(deleted),
    excludes: isExcluded,
    onLimit: () =>
      log(
        `[Workspace] Some of the folders created in this session are not watched: the limit is ${MAX_WATCHED_FOLDERS} folders, or what the system allows. ` +
          'If files in them change outside VS Code, run "SAP HANA: Rebuild Workspace Index".'
      ),
  });
  const watcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
  return vscode.Disposable.from(
    watcher,
    watcher.onDidCreate((uri) => {
      if (uri.scheme === 'file') void folders.add(uri.fsPath);
    }),
    watcher.onDidDelete((uri) => folders.remove(uri.fsPath)),
    vscode.workspace.onDidChangeConfiguration(() => excludes.clear()),
    vscode.workspace.onDidChangeWorkspaceFolders((e) => {
      excludes.clear();
      for (const { uri } of e.removed) folders.remove(uri.fsPath);
    }),
    { dispose: () => folders.dispose() }
  );
}
