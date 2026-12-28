/** Which connection and which part of it the changed files of a Git repository belong to (`docs/specs/connectivity/git-changes.md` §2.2). */
import * as vscode from 'vscode';
import { hdiOf, xsClassicOf } from './connection-settings';
import type { GitChange } from './git';
import { isForeign } from './hdi-module';
import type { PickedConnection } from './vscode-connections';
import type { ChangedModule } from './vscode-hdi';
import { ignoredIn, Modules, pathBelow } from './vscode-hdi-files';
import type { RepositoryAccess } from './vscode-repository-access';
import type { PackageFinder, PlacedFile } from './vscode-repository-files';

/** A changed file of the workspace. */
export interface WorkspaceChange {
  readonly uri: vscode.Uri;
  readonly deleted: boolean;
}

/** The files of one request: those of a module, or of the packages of XS Classic. */
export type ChangeTarget =
  | { readonly kind: 'hdi'; readonly entry: PickedConnection; readonly module: ChangedModule }
  | { readonly kind: 'xsc'; readonly entry: PickedConnection; readonly files: readonly (WorkspaceChange & PlacedFile)[] };

export const changesOf = (target: ChangeTarget): readonly WorkspaceChange[] => (target.kind === 'hdi' ? target.module.files : target.files);

/** The name of a target in a message. */
export const targetName = ({ kind, entry: { connection } }: ChangeTarget): string => (kind === 'hdi' ? `${hdiOf(connection)!.container} on ${connection.name}` : connection.name);

export interface TargetOptions {
  /** Asks for a connection, and for the folder of the packages, when nothing says them. */
  readonly ask: boolean;
  /** Leaves out files of which only the place says that they belong to a package. */
  readonly artifactsOnly: boolean;
}

export class ChangeTargets {
  constructor(
    private readonly access: RepositoryAccess,
    private readonly packages: PackageFinder,
    private readonly languageOf: (path: string) => string | undefined,
  ) {}

  /** The targets of the changes below `root`. `undefined` when the user cancels a question. */
  async of(root: vscode.Uri, changes: readonly GitChange[], { ask, artifactsOnly }: TargetOptions): Promise<ChangeTarget[] | undefined> {
    const { connections } = this.access;
    const files = changes
      .filter(({ path }) => !/(?:^|\/)node_modules\//.test(path))
      .map(({ path, deleted }): WorkspaceChange => ({ uri: vscode.Uri.joinPath(root, path), deleted }))
      .filter(({ uri }) => vscode.workspace.getWorkspaceFolder(uri));
    if (!files.length) return [];
    const modules = await Modules.around(files.map(({ uri }) => uri), files.flatMap(({ uri, deleted }) => (deleted ? [uri] : [])));

    const inModules = new Map<string, { readonly entry: PickedConnection; readonly module: vscode.Uri; readonly files: WorkspaceChange[] }>();
    const inPackages = new Map<string, { readonly entry: PickedConnection; readonly files: WorkspaceChange[] }>();
    const addTo = (module: vscode.Uri | undefined, entry: PickedConnection, file: WorkspaceChange): void => {
      const { name } = entry.connection;
      const key = `${name}\n${module?.toString() ?? ''}`;
      if (module) inModules.set(key, inModules.get(key) ?? { entry, module, files: [] });
      else inPackages.set(key, inPackages.get(key) ?? { entry, files: [] });
      (module ? inModules : inPackages).get(key)!.files.push(file);
    };
    const open: { readonly module?: vscode.Uri; readonly file: WorkspaceChange }[] = [];
    for (const file of files) {
      const module = modules.of(file.uri);
      const entry = connections.entryFor(file.uri);
      if (!entry) open.push({ module, file });
      else if (module ? hdiOf(entry.connection) : xsClassicOf(entry.connection)) addTo(module, entry, file);
    }
    if (ask && !inModules.size && !inPackages.size) {
      const usable = connections.entries().flatMap(({ connection }) => connection ?? []);
      const hdi = usable.some(hdiOf) ? open.filter(({ module }) => module) : [];
      const xsc = usable.some(xsClassicOf) ? open.filter(({ module, file }) => !module && this.languageOf(file.uri.path) !== undefined) : [];
      for (const [group, choose] of [[hdi, connections.hdiFor], [xsc, connections.xsClassicFor]] as const) {
        if (!group.length) continue;
        const entry = await choose.call(connections, group.map(({ file }) => file.uri));
        if (!entry) return undefined;
        for (const { module, file } of group) addTo(module, entry, file);
      }
    }

    const targets: ChangeTarget[] = [];
    for (const { entry, module, files: found } of inModules.values()) {
      const ignored = await ignoredIn(module);
      const own = found.map((file) => ({ ...file, path: pathBelow(module, file.uri) })).filter(({ path }) => !isForeign(path) && !ignored(path));
      if (own.length) targets.push({ kind: 'hdi', entry, module: { uri: module, files: own, configuration: modules.configurationIn(module) } });
    }
    for (const { entry, files: found } of inPackages.values()) {
      const placed = await this.placed(entry, found, ask, artifactsOnly);
      if (!placed) return undefined;
      if (placed.length) targets.push({ kind: 'xsc', entry, files: placed });
    }
    return targets;
  }

  private async placed({ connection }: PickedConnection, files: readonly WorkspaceChange[], ask: boolean, artifactsOnly: boolean): Promise<(WorkspaceChange & PlacedFile)[] | undefined> {
    const records = await this.access.recordsOf(xsClassicOf(connection)!.url);
    const isArtifact = ({ uri }: WorkspaceChange): boolean => this.languageOf(uri.path) !== undefined || records.get(uri.toString()) !== undefined;
    const artifacts = files.filter(isArtifact);
    // the folder of the first one is what the user is asked about
    const wanted = artifactsOnly ? artifacts : [...artifacts, ...files.filter((file) => !isArtifact(file))];
    const byKey = new Map(wanted.map((file) => [file.uri.toString(), file]));
    const placed = await this.packages.placeSome(wanted.map(({ uri }) => uri), ask && artifacts.length > 0);
    if (!placed) return ask && artifacts.length > 0 ? undefined : [];
    return placed.map((file) => ({ ...file, deleted: byKey.get(file.uri.toString())!.deleted }));
  }
}
