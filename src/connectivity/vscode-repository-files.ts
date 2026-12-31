/**
 * The files of the workspace for the commands on the XS Classic repository: which ones a selection means, the package of
 * each, and the file that a finding is about (`docs/specs/connectivity/xsc-repository.md` §7, §8.5).
 */
import * as vscode from 'vscode';
import { relativeTo } from '../analyzer/vscode-workspace';
import { SchemaIndex } from '../analyzer/schema-index';
import { packageRoots, type WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { fileKey, fileProblem, packageProblem, type RepositoryFile } from './repository-names';
import { localSystem, type LocalPackages } from './repository-packages';
import { forAll, type LocalFile } from './repository-sync';

/** A file of the workspace with its place in the repository. */
export interface PlacedFile {
  readonly uri: vscode.Uri;
  readonly file: RepositoryFile;
}

export type WorkspaceFile = LocalFile & PlacedFile;

/** Where the packages start: the folders from a workspace folder to the root of the repository. */
export interface PackagePlace {
  readonly folder: vscode.WorkspaceFolder;
  readonly start: readonly string[];
}

/** The path of a file in the repository, with its packages as folders. */
export const pathOf = (file: RepositoryFile): string => [...file.package.split('.').filter(Boolean), file.name].join('/');

/** The local file of a file in the repository, whose names have to be checked before. */
export const localUri = ({ folder, start }: PackagePlace, file: RepositoryFile): vscode.Uri =>
  vscode.Uri.joinPath(folder.uri, ...start, ...file.package.split('.').filter(Boolean), file.name);

/** The folder of a package; the one of the root for an empty name. */
export const packageFolder = ({ folder, start }: PackagePlace, name: string): vscode.Uri => vscode.Uri.joinPath(folder.uri, ...start, ...name.split('.').filter(Boolean));

export const nameOf = (uri: vscode.Uri): string => uri.path.slice(uri.path.lastIndexOf('/') + 1);
export const shown = (uri: vscode.Uri): string => vscode.workspace.asRelativePath(uri);

/** Files that tools leave in folders. A dot at the start alone says nothing: `.xsaccess` is one of the repository. */
const isForeign = (name: string): boolean => name.startsWith('.git') || name === '.DS_Store';

/** The files that a selection of files and folders means. Those in folders are left out when the repository cannot have them. */
export async function filesOf(uris: readonly vscode.Uri[]): Promise<{ readonly files: vscode.Uri[]; readonly hasFolder: boolean }> {
  const files = new Map<string, vscode.Uri>();
  let hasFolder = false;
  for (const uri of uris) {
    const folder = await isFolder(uri);
    hasFolder ||= folder;
    const found = folder ? await vscode.workspace.findFiles(new vscode.RelativePattern(uri, '**/*'), '**/{node_modules,.git}/**') : [uri];
    for (const file of found) if (!folder || (!isForeign(nameOf(file)) && !fileProblem(nameOf(file)))) files.set(file.toString(), file);
  }
  return { files: [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)), hasFolder };
}

/** Whether the name of a folder can be one part of a package. */
const isPart = (name: string): boolean => name !== '' && !name.includes('.') && !packageProblem(name);

const isFolder = (uri: vscode.Uri): Thenable<boolean> => vscode.workspace.fs.stat(uri).then(({ type }) => (type & vscode.FileType.Directory) !== 0, () => false);

/** The content of a file, or `undefined` when there is none. */
export const readIfThere = (uri: vscode.Uri): Promise<Uint8Array | undefined> => Promise.resolve(vscode.workspace.fs.readFile(uri)).catch(() => undefined);

/** The folders directly in a folder that can be packages. */
async function packagesIn(folder: vscode.Uri): Promise<string[]> {
  const entries = await Promise.resolve(vscode.workspace.fs.readDirectory(folder)).catch(() => []);
  return entries.filter(([name, type]) => (type & vscode.FileType.Directory) !== 0 && name !== 'node_modules' && isPart(name)).map(([name]) => name).sort();
}

/** The local files of packages and all packages below them. An empty name means every package that has a folder. */
export async function localPackages(place: PackagePlace, names: readonly string[]): Promise<{ readonly names: string[]; readonly local: LocalPackages }> {
  const all = (await Promise.all(names.map(async (name) => (name ? [name] : packagesIn(packageFolder(place, '')))))).flat();
  const folders: vscode.Uri[] = [];
  for (const name of all) if (await isFolder(packageFolder(place, name))) folders.push(packageFolder(place, name));
  const placed = (await filesOf(folders)).files.flatMap((uri): PlacedFile[] => {
    const found = placeOf(uri);
    // a workspace folder inside of another one has packages of its own
    if (found?.folder.uri.toString() !== place.folder.uri.toString()) return [];
    const parts = found.folders.slice(place.start.length);
    return parts.every(isPart) ? [{ uri, file: { package: parts.join('.'), name: nameOf(uri) } }] : [];
  });
  return {
    names: all,
    local: {
      system: localSystem(),
      // a file can be gone since the search
      files: (await forAll(placed, (file) => readLocal(file).catch(() => undefined))).filter((file) => file !== undefined),
      keyOf: (file) => localUri(place, file).toString(),
      read: (file) => readIfThere(localUri(place, file)),
    },
  };
}

/** The content of a file as it is on the disk. */
export async function readLocal({ uri, file }: PlacedFile): Promise<WorkspaceFile> {
  return { uri, file, key: uri.toString(), content: await vscode.workspace.fs.readFile(uri) };
}

/** The workspace folder of a file, and the folders from there to it. */
function placeOf(uri: vscode.Uri): { readonly folder: vscode.WorkspaceFolder; readonly folders: readonly string[] } | undefined {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const path = folder && relativeTo(folder, uri);
  return folder && path !== undefined ? { folder, folders: path.split('/').slice(0, -1) } : undefined;
}

export class PackageFinder {
  constructor(private readonly host: () => WorkspaceSchemaIndex | undefined) {}

  private async index(): Promise<SchemaIndex> {
    const host = this.host();
    if (!host?.isEnabled()) return new SchemaIndex(packageRoots());
    await host.whenBuilt();
    return host.index;
  }

  /**
   * The package of each file. When only the workspace folder says it, the user chooses the folder where the packages
   * start; `undefined` when the user cancels, or without `ask`. Throws for a file that has no place in the repository.
   */
  async place(uris: readonly vscode.Uri[], ask = true): Promise<PlacedFile[] | undefined> {
    return this.placeWith(uris, ask, (problem) => {
      throw new Error(problem);
    });
  }

  /** As {@link place}, without the files that have no place in the repository. */
  placeSome(uris: readonly vscode.Uri[], ask: boolean): Promise<PlacedFile[] | undefined> {
    return this.placeWith(uris, ask, () => undefined);
  }

  private async placeWith(uris: readonly vscode.Uri[], ask: boolean, refuse: (problem: string) => void): Promise<PlacedFile[] | undefined> {
    const index = await this.index();
    /** The answers of this call: the index follows the settings a moment later. */
    const chosen = new Map<string, readonly string[]>();
    const placed: PlacedFile[] = [];
    for (const uri of uris) {
      const place = placeOf(uri);
      if (!place) {
        refuse(`${shown(uri)} is not in a folder of the workspace, so its package is not known.`);
        continue;
      }
      const { folder, folders } = place;
      const root = folder.uri.toString();
      let found = index.repositoryPackage(root, folders);
      if (found?.from === 'folder') {
        const start = chosen.get(root) ?? (ask ? await askRoot(folder, folders) : undefined);
        if (!start) return undefined;
        chosen.set(root, start);
        found = start.every((name, i) => name === folders[i]) ? { name: folders.slice(start.length).join('.'), from: 'setting' } : undefined;
      }
      const problem = !found
        ? `${shown(uri)} is outside of the folder where the packages start. Check the setting hanasql.repositoryRoot.`
        : found.name === ''
          ? `${shown(uri)} is not in a package. The repository has no files outside of packages.`
          : packageProblem(found.name) ?? fileProblem(nameOf(uri));
      if (problem) refuse(problem);
      else placed.push({ uri, file: { package: found!.name, name: nameOf(uri) } });
    }
    return placed;
  }

  /**
   * The package of a folder of the Explorer; empty for the folder where the packages start, or one above it. Asks as
   * {@link place} does; `undefined` when the user cancels.
   */
  async placeFolder(uri: vscode.Uri): Promise<{ readonly place: PackagePlace; readonly name: string } | undefined> {
    const found = placeOf(vscode.Uri.joinPath(uri, 'x'));
    if (!found) throw new Error(`${shown(uri)} is not in a folder of the workspace, so its package is not known.`);
    const { folder, folders } = found;
    const index = await this.index();
    const known = index.repositoryPackage(folder.uri.toString(), folders);
    const start = known?.from === 'folder' ? await (folders.length ? askRoot(folder, folders, true) : askStart(folder)) : index.packageRoot(folder.uri.toString());
    if (!start) return undefined;
    const place = { folder, start };
    if (folders.every((name, i) => i >= start.length || name === start[i]) && folders.length <= start.length) return { place, name: '' };
    if (!start.every((name, i) => name === folders[i])) throw new Error(`${shown(uri)} is outside of the folder where the packages start. Check the setting hanasql.repositoryRoot.`);
    const name = folders.slice(start.length).join('.');
    const problem = packageProblem(name);
    if (problem) throw new Error(problem);
    return { place, name };
  }

  /** Where the packages start, for a package that may have no folder yet; `undefined` when the user cancels. `what` names several packages. */
  async start(name: string, what = name): Promise<PackagePlace | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (!folders.length) throw new Error('open a folder first. The packages are compared with it and downloaded into it.');
    const folder = folders.length === 1 ? folders[0] : (await vscode.window.showQuickPick(folders.map((entry) => ({ label: entry.name, entry })), { title: `SAP HANA: Workspace Folder for ${what}`, ignoreFocusOut: true }))?.entry;
    if (!folder) return undefined;
    const start = (await this.index()).packageRoot(folder.uri.toString()) ?? (await askStart(folder, name));
    return start && { folder, start };
  }

  /** The package of a folder, for a prompt; empty when nothing says it. */
  async packageOf(folder: vscode.Uri): Promise<string> {
    const place = placeOf(vscode.Uri.joinPath(folder, 'x'));
    return (place && (await this.index()).repositoryPackage(place.folder.uri.toString(), place.folders)?.name) ?? '';
  }

  /** The file of the workspace that is `file` in the repository. */
  async localOf(file: RepositoryFile): Promise<vscode.Uri | undefined> {
    const quoted = (text: string): string => text.replace(/[[\]{}*?!]/g, '[$&]');
    const last = file.package.slice(file.package.lastIndexOf('.') + 1);
    const found = await vscode.workspace.findFiles(`**/${quoted(last)}/${quoted(file.name)}`, '**/{node_modules,.git}/**');
    if (!found.length) return undefined;
    const index = await this.index();
    return found.find((uri) => {
      const place = placeOf(uri);
      return place && index.repositoryPackage(place.folder.uri.toString(), place.folders)?.name === file.package;
    });
  }
}

const keepRoot = (folder: vscode.WorkspaceFolder, start: readonly string[]): Thenable<void> =>
  vscode.workspace.getConfiguration('hanasql', folder.uri).update('repositoryRoot', start.join('/') || '.', vscode.ConfigurationTarget.WorkspaceFolder);

/** As {@link askRoot}, when no folder of a package is known: the workspace folder, or one directly in it. */
async function askStart(folder: vscode.WorkspaceFolder, name = 'a.b'): Promise<readonly string[] | undefined> {
  const path = name.split('.').join('/');
  const items = [[], ...(await packagesIn(folder.uri)).map((sub) => [sub])].map((start) => ({
    label: start.join('/') || folder.name,
    description: `the package ${name} is the folder ${[...start, path].join('/')}`,
    start,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    title: 'SAP HANA: Folder Where the Packages Start',
    placeHolder: 'The answer is kept in the settings of the workspace',
    ignoreFocusOut: true,
  });
  if (!picked) return undefined;
  await keepRoot(folder, picked.start);
  return picked.start;
}

/** Asks where the packages start, and writes the answer to the settings of the workspace folder. `orHere`: the folder itself can be the answer. */
async function askRoot(folder: vscode.WorkspaceFolder, folders: readonly string[], orHere = false): Promise<readonly string[] | undefined> {
  const items = folders.map((_, i) => {
    const start = folders.slice(0, i);
    return { label: folders.slice(i).join('.'), description: `packages start in ${start.join('/') || folder.name}`, start };
  }).filter(({ label }) => !packageProblem(label));
  const here = { label: '$(folder) No package: the packages start here', description: `packages start in ${folders.join('/')}`, start: folders };
  if (!items.length && !orHere) return [];
  const picked = await vscode.window.showQuickPick(orHere ? [...items, here] : items, {
    title: 'SAP HANA: Package in the Repository',
    placeHolder: `The package of the folder ${folders.join('/')}. The answer is kept in the settings of the workspace`,
    ignoreFocusOut: true,
  });
  if (!picked) return undefined;
  await keepRoot(folder, picked.start);
  return picked.start;
}

/** Names files in a message. */
export const namesOf = (files: readonly { readonly file: RepositoryFile }[]): string => (files.length === 1 ? files[0].file.name : `${files.length} files`);
export const listOf = (files: readonly { readonly file: RepositoryFile }[], most = 10): string =>
  [...files.slice(0, most).map(({ file }) => fileKey(file)), ...(files.length > most ? [`and ${files.length - most} more`] : [])].join('\n');
