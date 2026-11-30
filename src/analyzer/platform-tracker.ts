/**
 * VS Code side of the target platform set (docs/specs/diagnostics/sql-intellisense.md §11.2, §11.3).
 *
 * The settings are read on every call of `currentTargetPlatforms`, so a request never sees a stale value. The marker
 * files are searched only while the settings leave the set to them, and searched again when a marker is created or
 * deleted, when workspace folders change, or when a setting change makes the search needed.
 */
import * as vscode from 'vscode';
import {
  ALL_PLATFORMS,
  needsMarkers,
  PLATFORM_MARKER_EXCLUDE,
  PLATFORM_MARKER_GLOB,
  PLATFORM_MARKER_LIMIT,
  resolveTargetPlatforms,
  samePlatforms,
  type PlatformInputs,
  type TargetPlatforms,
} from './target-platforms';

const SETTINGS = ['hanasql.targetPlatforms', 'hanasql.analyze.targetPlatform'];

let markers: readonly string[] = [];
let last: TargetPlatforms = ALL_PLATFORMS;
const emitter = new vscode.EventEmitter<TargetPlatforms>();

function inputs(): PlatformInputs {
  const cfg = vscode.workspace.getConfiguration('hanasql');
  return { list: cfg.get('targetPlatforms'), single: cfg.get('analyze.targetPlatform'), markers };
}

/** The resolved set now; every platform until the first marker search ends. */
export function currentTargetPlatforms(): TargetPlatforms {
  return resolveTargetPlatforms(inputs());
}

/** Fires when the resolved set changes (a setting or the markers). */
export const onDidChangeTargetPlatforms = emitter.event;

/** Whether a configuration change can change the set. */
export function affectsTargetPlatforms(e: vscode.ConfigurationChangeEvent): boolean {
  return SETTINGS.some((s) => e.affectsConfiguration(s));
}

/** Starts the marker search and the watchers of §11.3. */
export function registerTargetPlatformTracker(): vscode.Disposable {
  let searched = false;
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const publish = (): void => {
    const next = currentTargetPlatforms();
    if (samePlatforms(next, last)) return;
    last = next;
    emitter.fire(next);
  };

  const search = async (): Promise<void> => {
    const mine = ++generation;
    searched = true;
    let found: readonly string[] = [];
    if (vscode.workspace.workspaceFolders?.length) {
      try {
        const uris = await vscode.workspace.findFiles(PLATFORM_MARKER_GLOB, PLATFORM_MARKER_EXCLUDE, PLATFORM_MARKER_LIMIT);
        found = uris.map((u) => u.path);
      } catch {
        found = [];
      }
    }
    if (mine !== generation) return; // a newer search started meanwhile
    markers = found;
    publish();
  };

  const searchSoon = (): void => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (needsMarkers(inputs())) void search();
      else searched = false; // the settings decide; search again once they stop deciding
    }, 300);
  };

  last = currentTargetPlatforms();
  if (needsMarkers(inputs())) void search();

  const watcher = vscode.workspace.createFileSystemWatcher(PLATFORM_MARKER_GLOB, false, true, false);
  return vscode.Disposable.from(
    watcher,
    watcher.onDidCreate(searchSoon),
    watcher.onDidDelete(searchSoon),
    vscode.workspace.onDidChangeWorkspaceFolders(searchSoon),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!affectsTargetPlatforms(e)) return;
      if (!searched && needsMarkers(inputs())) void search();
      else publish();
    }),
    { dispose: () => timer && clearTimeout(timer) }
  );
}
