/** The files of the workspace for the commands on an HDI container (`docs/specs/connectivity/hdi-deployment.md` §3). */
import * as vscode from 'vscode';
import { containerOf } from '../analyzer/hdi-config';
import type { HdiFile } from './hdi-container';
import { configurationFor, ignoredBy, isConfiguration, isForeign, localPaths, problemOf } from './hdi-module';
import { nameOf, readIfThere, shown } from './vscode-repository-files';

/** A file of a module. */
export interface ModuleFile {
  readonly uri: vscode.Uri;
  /** The path in the container. */
  readonly path: string;
}

export type ReadFile = ModuleFile & Required<HdiFile>;

export interface Module {
  readonly uri: vscode.Uri;
  readonly files: readonly ModuleFile[];
  readonly configuration: readonly ModuleFile[];
  /** A folder was selected, and not only files. */
  readonly hasFolder: boolean;
  /** One of the selected folders holds the whole module. */
  readonly isWhole: boolean;
}

const LEFT_OUT = '**/{node_modules,.git}/**';

const isFolder = (uri: vscode.Uri): Thenable<boolean> => vscode.workspace.fs.stat(uri).then(({ type }) => (type & vscode.FileType.Directory) !== 0, () => false);
export const exists = (uri: vscode.Uri): Thenable<boolean> => vscode.workspace.fs.stat(uri).then(() => true, () => false);

const isInside = (folder: vscode.Uri, uri: vscode.Uri): boolean => uri.toString() === folder.toString() || uri.toString().startsWith(`${folder.toString()}/`);

/** The place of a file below a folder, with `/`. */
export const pathBelow = (folder: vscode.Uri, uri: vscode.Uri): string => uri.path.slice(folder.path.length + 1);

/** The configuration files of the workspace folders of some files, and the folder of the module of a file. */
export class Modules {
  private constructor(
    private readonly configuration: readonly vscode.Uri[],
    private readonly folders: ReadonlySet<string>,
  ) {}

  /** `gone`: files that were deleted. Their `.hdiconfig` still says where a module was. */
  static async around(uris: readonly vscode.Uri[], gone: readonly vscode.Uri[] = []): Promise<Modules> {
    const roots = new Map(uris.map((uri) => {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      if (!folder) throw new Error(`${shown(uri)} is not in a folder of the workspace.`);
      return [folder.uri.toString(), folder];
    }));
    // read from the disk, because the index can be turned off
    const found = (await Promise.all([...roots.values()].map((root) => vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/.hdi{config,namespace}'), LEFT_OUT)))).flat();
    return new Modules(found, new Set([...found, ...gone].filter((uri) => nameOf(uri) === '.hdiconfig').map((uri) => vscode.Uri.joinPath(uri, '..').toString())));
  }

  /** The folder of the module of a file, without the end `/`. */
  of(uri: vscode.Uri): vscode.Uri | undefined {
    const place = containerOf({ hdiConfigs: () => this.folders }, uri.toString());
    return place && vscode.Uri.parse(place.container, true);
  }

  /** The modules below a folder. */
  below(folder: vscode.Uri): vscode.Uri[] {
    const modules = this.configuration.filter((uri) => isInside(folder, uri)).flatMap((uri) => this.of(uri) ?? []);
    return [...new Map(modules.map((uri) => [uri.toString(), uri])).values()];
  }

  configurationIn(module: vscode.Uri): ModuleFile[] {
    return this.configuration.filter((uri) => this.of(uri)?.toString() === module.toString()).map((uri) => ({ uri, path: pathBelow(module, uri) }));
  }
}

const MISSING = 'has no .hdiconfig in its folder or above it, so it does not belong to an HDI container.';

function onlyOne(modules: readonly vscode.Uri[], selected: readonly vscode.Uri[]): vscode.Uri {
  const [module, ...others] = [...new Map(modules.map((uri) => [uri.toString(), uri])).values()];
  if (!module) throw new Error(`${shown(selected[0])} ${MISSING}`);
  if (others.length) throw new Error(`the selection has files of several modules: ${[module, ...others].map(shown).join(', ')}. Choose one of them.`);
  return module;
}

/** What the `.hdiignore` of a module leaves out. */
export const ignoredIn = async (module: vscode.Uri): Promise<(path: string) => boolean> => ignoredBy(new TextDecoder().decode(await readIfThere(vscode.Uri.joinPath(module, '.hdiignore'))));

/** The files that a selection of files and folders means. Throws when they are not of one module. */
export async function moduleOf(selected: readonly vscode.Uri[]): Promise<Module> {
  if (!selected.length) throw new Error('open a file, or select one in the Explorer.');
  const modules = await Modules.around(selected);
  const files = new Map<string, vscode.Uri>();
  /** Files that were selected themselves are never left out. */
  const chosen = new Set<string>();
  const folders: vscode.Uri[] = [];
  for (const uri of selected) {
    if (await isFolder(uri)) {
      folders.push(uri);
      for (const file of await vscode.workspace.findFiles(new vscode.RelativePattern(uri, '**/*'), LEFT_OUT)) if (modules.of(file)) files.set(file.toString(), file);
    } else {
      if (!modules.of(uri)) throw new Error(`${shown(uri)} ${MISSING}`);
      files.set(uri.toString(), uri);
      chosen.add(uri.toString());
    }
  }
  const module = onlyOne([...files.values()].map((uri) => modules.of(uri)!), selected);
  const ignored = await ignoredIn(module);
  const placed = [...files.values()].map((uri) => ({ uri, path: pathBelow(module, uri) })).filter(({ uri, path }) => chosen.has(uri.toString()) || !(isForeign(path) || isConfiguration(path) || ignored(path)));
  if (!placed.length) throw new Error('the folder has no files for the HDI container.');
  placed.sort((a, b) => (a.path < b.path ? -1 : 1));
  const all = modules.configurationIn(module);
  const needed = new Set(configurationFor(placed.map(({ path }) => path), all.map(({ path }) => path)));
  return {
    uri: module,
    files: placed,
    configuration: all.filter(({ path }) => needed.has(path)),
    hasFolder: folders.length > 0,
    isWhole: folders.some((folder) => isInside(folder, module)),
  };
}

/** The module of a selection for files that may exist only in the container: paths, or a folder of them with `/` at the end. */
export async function placeInModule(selected: readonly vscode.Uri[]): Promise<{ readonly uri: vscode.Uri; readonly paths: readonly string[] }> {
  if (!selected.length) throw new Error('open a file, or select one in the Explorer.');
  const modules = await Modules.around(selected);
  const found: { readonly module: vscode.Uri; readonly path: string }[] = [];
  for (const uri of selected) {
    const folder = await isFolder(uri);
    const module = modules.of(folder ? vscode.Uri.joinPath(uri, 'x') : uri);
    if (module) found.push({ module, path: folder ? `${pathBelow(module, uri)}/` : pathBelow(module, uri) });
    else if (folder && modules.below(uri).length) found.push(...modules.below(uri).map((below) => ({ module: below, path: '/' })));
    else throw new Error(`${shown(uri)} ${MISSING}`);
  }
  const uri = onlyOne(found.map(({ module }) => module), selected);
  return { uri, paths: found.map(({ path }) => (path === '/' ? '' : path)) };
}

/** Reads the files as they are on the disk. Throws for one that the container cannot take. */
export const readFiles = (files: readonly ModuleFile[]): Promise<ReadFile[]> =>
  Promise.all(files.map(async ({ uri, path }) => {
    const content = await vscode.workspace.fs.readFile(uri);
    const problem = problemOf(path, content);
    if (problem) throw new Error(problem);
    return { uri, path, content };
  }));

/** The file of the workspace for a path in the container, when it is there. */
export async function localOf(module: vscode.Uri, path: string): Promise<vscode.Uri | undefined> {
  for (const candidate of localPaths(path)) {
    const uri = vscode.Uri.joinPath(module, ...candidate.split('/'));
    if (await exists(uri)) return uri;
  }
  return undefined;
}
