/**
 * VS Code side of the target platform set (docs/specs/diagnostics/sql-intellisense.md §11.2, §11.3).
 *
 * The settings are read on every call of `currentTargetPlatforms`, so a request never sees a stale value. The marker
 * files are searched only while the settings leave the set to them, and searched again when a marker, or a folder that
 * may hold one, is created or deleted, when workspace folders change, or when a setting change makes the search needed.
 */
import * as vscode from 'vscode';
import {
  ALL_PLATFORMS,
  hasMarkerAt,
  isOutsideMarkerSearch,
  isPlatformMarker,
  needsMarkers,
  PLATFORM_MARKER_EXCLUDE,
  PLATFORM_MARKER_GLOB,
  PLATFORM_MARKER_LIMIT,
  resolveTargetPlatforms,
  samePlatforms,
  type PlatformId,
  type PlatformInputs,
  type TargetPlatforms,
} from './target-platforms';

/** The events of this time lead to one search. */
const SEARCH_DELAY_MS = 300;
/** The most created paths that are looked up on the disk; more of them start a search at once. */
const MAX_LOOKUPS = 20;

const SETTINGS = ['hanasql.targetPlatforms', 'hanasql.analyze.targetPlatform'];

let markers: readonly string[] = [];
let last: TargetPlatforms = ALL_PLATFORMS;
let searching: Promise<void> = Promise.resolve();
const emitter = new vscode.EventEmitter<TargetPlatforms>();

function inputs(): PlatformInputs {
  const cfg = vscode.workspace.getConfiguration('hanasql');
  return { list: cfg.get('targetPlatforms'), single: cfg.get('analyze.targetPlatform'), markers };
}

/** The resolved set now; every platform until the first marker search ends. */
export function currentTargetPlatforms(): TargetPlatforms {
  return resolveTargetPlatforms(inputs());
}

/**
 * The resolved set for one folder, once the marker search that runs now has ended. While the settings leave the set to
 * the marker files, `own`, the platforms that those at or above the folder stand for, are part of it: the search may
 * not have seen them yet, and the folder may be outside the workspace.
 */
export async function targetPlatformsWith(own: readonly PlatformId[]): Promise<TargetPlatforms> {
  await searching;
  const set = currentTargetPlatforms();
  return needsMarkers(inputs()) ? ALL_PLATFORMS.filter((p) => set.includes(p) || own.includes(p)) : set;
}

/** Fires when the resolved set changes (a setting or the markers). */
export const onDidChangeTargetPlatforms = emitter.event;

/** Whether a configuration change can change the set. */
export function affectsTargetPlatforms(e: vscode.ConfigurationChangeEvent): boolean {
  return SETTINGS.some((s) => e.affectsConfiguration(s));
}

const isFolder = async (uri: vscode.Uri): Promise<boolean> => {
  try {
    return ((await vscode.workspace.fs.stat(uri)).type & vscode.FileType.Directory) !== 0;
  } catch {
    return false; // gone again
  }
};

/** Starts the marker search and the watchers of §11.3. */
export function registerTargetPlatformTracker(): vscode.Disposable {
  let searched = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** An event since the last look needs a search. */
  let due = false;
  /** The created paths since the last look: a folder among them may hold a marker. */
  let created: vscode.Uri[] = [];
  let looking = false;
  /** The searches that run now. */
  let running = 0;
  let disposed = false;

  const publish = (): void => {
    const next = currentTargetPlatforms();
    if (samePlatforms(next, last)) return;
    last = next;
    emitter.fire(next);
  };

  const search = (): void => {
    searching = readMarkers();
  };

  const readMarkers = async (): Promise<void> => {
    const mine = ++generation;
    searched = true;
    running++;
    let found: readonly string[] = [];
    if (vscode.workspace.workspaceFolders?.length) {
      try {
        const uris = await vscode.workspace.findFiles(PLATFORM_MARKER_GLOB, PLATFORM_MARKER_EXCLUDE, PLATFORM_MARKER_LIMIT);
        found = uris.map((u) => u.path);
      } catch {
        found = [];
      }
    }
    running--;
    if (mine !== generation) return; // a newer search started meanwhile
    markers = found;
    publish();
  };

  /** Searches when the events since the last look need it. */
  const look = async (): Promise<void> => {
    const paths = created;
    const wanted = due;
    created = [];
    due = false;
    if (!needsMarkers(inputs())) {
      searched = false; // the settings decide; search again once they stop deciding
      return;
    }
    if (!wanted && paths.length <= MAX_LOOKUPS && !(await Promise.all(paths.map(isFolder))).includes(true)) return;
    search();
    await searching;
  };

  // not started anew by each event: files that are written all the time would put it off
  const lookSoon = (): void => {
    if (timer || looking || disposed) return;
    timer = setTimeout(() => {
      timer = undefined;
      looking = true;
      void look().finally(() => {
        looking = false;
        if (due || created.length > 0) lookSoon();
      });
    }, SEARCH_DELAY_MS);
  };

  const searchSoon = (): void => {
    due = true;
    lookSoon();
  };

  const onCreated = (uri: vscode.Uri): void => {
    if (isOutsideMarkerSearch(uri.path)) return;
    if (isPlatformMarker(uri.path)) due = true;
    else if (created.length <= MAX_LOOKUPS) created.push(uri);
    lookSoon();
  };

  const onDeleted = (uri: vscode.Uri): void => {
    if (isOutsideMarkerSearch(uri.path)) return;
    // a search that runs may still find the marker of a folder that is gone now
    if (running > 0 || isPlatformMarker(uri.path) || hasMarkerAt(markers, uri.path)) searchSoon();
  };

  last = currentTargetPlatforms();
  if (needsMarkers(inputs())) search();

  const watcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
  return vscode.Disposable.from(
    watcher,
    watcher.onDidCreate(onCreated),
    watcher.onDidDelete(onDeleted),
    vscode.workspace.onDidChangeWorkspaceFolders(searchSoon),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!affectsTargetPlatforms(e)) return;
      if (!searched && needsMarkers(inputs())) search();
      else publish();
    }),
    {
      dispose: () => {
        disposed = true;
        if (timer) clearTimeout(timer);
      },
    }
  );
}
