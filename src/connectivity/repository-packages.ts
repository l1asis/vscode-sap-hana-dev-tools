/** Whole packages: how their files differ from the workspace, and what a download changes (`docs/specs/connectivity/xsc-repository.md` §9). */
import { isUtf8 } from 'node:buffer';
import type { FileState, Repository } from './repository';
import { fileKey, fileProblem, packageProblem, type RepositoryFile } from './repository-names';
import { compareFiles, forAll, orMissing, type ComparedFile, type LocalFile } from './repository-sync';
import type { VersionStore } from './version-store';

/** How a file differs, in the order of the view. */
export const STATUSES = ['changed-both', 'changed-remote', 'changed-local', 'remote', 'local', 'inactive'] as const;
export type FileStatus = (typeof STATUSES)[number];

/** A file of a comparison that is not the same on both sides, or not active yet (§9.1). */
export interface FileDifference {
  readonly file: RepositoryFile;
  /** The key of the local file in the record, also when there is no such file. */
  readonly key: string;
  readonly status: FileStatus;
  /** What the user sees in the repository. Missing when it has no such file. */
  readonly base?: FileState;
  /** The base is the inactive version of the user. */
  readonly ownInactive: boolean;
  /** The hash of the local file; missing without one. */
  readonly hash?: string;
  /** `deleted-remote`: the repository has it no more. `deleted-local`: it was in the workspace. `unknown`: nobody knows which version the local file came from. */
  readonly note?: 'deleted-remote' | 'deleted-local' | 'unknown';
}

/** A file that has no place on this computer. */
export interface LeftOut {
  readonly file: RepositoryFile;
  readonly reason: string;
}

export interface PackageComparison {
  readonly differences: readonly FileDifference[];
  readonly leftOut: readonly LeftOut[];
  /** All files that were compared. */
  readonly total: number;
  /** The packages that the repository does not have, or that the user may not read. */
  readonly missing: readonly string[];
  /** The packages that the user may not read, while there are packages below them that the user may read. */
  readonly unreadable: readonly string[];
  /** The single files that the repository does not have, or not any more. */
  readonly gone: readonly RepositoryFile[];
}

const isBelow = (name: string, above: string): boolean => name.startsWith(`${above}.`);

/** A selection without the packages and files that are in another package of it (§9.6). */
export function withoutNested(names: readonly string[], files: readonly RepositoryFile[]): { readonly names: string[]; readonly files: RepositoryFile[] } {
  const top = [...new Set(names)].filter((name) => !names.some((other) => isBelow(name, other)));
  const single = files.filter((file) => !top.some((name) => file.package === name || isBelow(file.package, name)));
  return { names: top, files: [...new Map(single.map((file) => [fileKey(file), file])).values()] };
}

/** The status of a local file; `undefined` when it is the same and active. */
export function differenceOf({ file, key, hash, difference, base, own, recorded, edited }: ComparedFile): FileDifference | undefined {
  const ownInactive = own === 'live';
  const common = { file, key, hash, base, ownInactive };
  switch (difference) {
    case 'new':
      return { ...common, status: 'local' };
    case 'same':
      return ownInactive ? { ...common, status: 'inactive' } : undefined;
    case 'changed':
      return { ...common, status: 'changed-local' };
    case 'conflict': {
      // with a stale version of the user, the local file has work that was never active
      const status = recorded && !edited && own !== 'stale' ? 'changed-remote' : 'changed-both';
      if (!base || base.deleted) return { ...common, status, note: 'deleted-remote' };
      return { ...common, status, ...(recorded ? {} : { note: 'unknown' }) };
    }
  }
}

/** What the extension has to know about the computer (§9.3). */
export interface LocalSystem {
  /** Names have the rules of Windows. */
  readonly windows: boolean;
  /** `a` and `A` are the same file. */
  readonly ignoresCase: boolean;
}

export const localSystem = (platform: NodeJS.Platform = process.platform): LocalSystem => ({ windows: platform === 'win32', ignoresCase: platform === 'win32' || platform === 'darwin' });

const DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

/** Splits the files of the repository into those that this computer can have, and the others. `exists`: the keys of the local files. */
export function placeable<T extends RepositoryFile>(files: readonly T[], { windows, ignoresCase }: LocalSystem, exists: (file: RepositoryFile) => boolean): { readonly files: T[]; readonly leftOut: LeftOut[] } {
  const leftOut: LeftOut[] = [];
  const placed = new Map<string, T>();
  for (const file of files) {
    // an answer of a server: no path is made of a name before this
    const problem = packageProblem(file.package) ?? fileProblem(file.name);
    if (problem) leftOut.push({ file, reason: problem });
    else if (windows && ([...file.package.split('.'), file.name].some((part) => DEVICE.test(part)) || file.name.endsWith(' '))) {
      leftOut.push({ file, reason: 'Windows does not allow this name.' });
    } else {
      const path = ignoresCase ? fileKey(file).toLowerCase() : fileKey(file);
      const other = placed.get(path);
      const wins = other !== undefined && exists(file) && !exists(other);
      if (!other || wins) placed.set(path, file);
      if (other) leftOut.push({ file: wins ? other : file, reason: `Its path differs from ${fileKey(wins ? file : other)} only in upper and lower case.` });
    }
  }
  return { files: [...placed.values()], leftOut };
}

/** The workspace, as a comparison needs it. */
export interface LocalPackages {
  readonly system: LocalSystem;
  /** The local files in the packages. A file that the search does not find is looked for with `read`. */
  readonly files: readonly LocalFile[];
  /** The key of the local file for a file of the repository. */
  keyOf(file: RepositoryFile): string;
  /** The content of the local file, or `undefined` without one. */
  read(file: RepositoryFile): Promise<Uint8Array | undefined>;
}

/** Compares packages and all packages below them with the workspace, and the single files `others`. */
export async function comparePackages(repository: Repository, wanted: readonly string[], local: LocalPackages, store: VersionStore, signal?: AbortSignal, others: readonly RepositoryFile[] = []): Promise<PackageComparison> {
  const { names, files } = withoutNested(wanted, others);
  const lists = await forAll(names, (name) => orMissing(repository.list(name, -1, signal)));
  const single = new Set(files.map(fileKey));
  const around = await forAll([...new Set(files.map((file) => file.package))], (name) => orMissing(repository.list(name, 1, signal)));
  const found = around.flatMap((list) => list?.files ?? []).filter((file) => single.has(fileKey(file)));
  const there = new Set(found.map(fileKey));
  const unreadable = lists.flatMap((list) => list?.unreadable ?? []);
  const shut = new Set(unreadable);
  const known = new Set([...names, ...lists.flatMap((list) => list?.packages ?? [])]);
  // nobody knows whether the repository has a local file in a package that the user may not read
  const isShut = (name: string): boolean => (known.has(name) ? shut.has(name) : name.includes('.') && isShut(name.slice(0, name.lastIndexOf('.'))));
  const visible = unreadable.length ? { ...local, files: local.files.filter(({ file }) => !isShut(file.package)) } : local;
  const compared = await compareListed(repository, [...lists.flatMap((list) => list?.files ?? []), ...found], visible, store, signal);
  return {
    ...compared,
    missing: names.filter((_, i) => !lists[i]),
    unreadable,
    gone: files.filter((file) => !there.has(fileKey(file))),
  };
}

/** Compares files of the repository, as a list gave them, with the workspace. */
async function compareListed(repository: Repository, listed: readonly (RepositoryFile & FileState)[], local: LocalPackages, store: VersionStore, signal?: AbortSignal): Promise<Pick<PackageComparison, 'differences' | 'leftOut' | 'total'>> {
  const { system, keyOf } = local;
  const found = new Map(local.files.map((entry) => [fileKey(entry.file), entry]));
  const { files, leftOut } = placeable(listed, system, (file) => found.has(fileKey(file)));
  const states = new Map<string, FileState>(files.map((file) => [fileKey(file), file]));

  // a hidden file, or one whose folders are written in another case
  const hidden = (
    await forAll(files.filter((file) => !found.has(fileKey(file))), async ({ package: folder, name }): Promise<LocalFile[]> => {
      signal?.throwIfAborted();
      const file = { package: folder, name };
      const content = await local.read(file);
      return content ? [{ file, key: keyOf(file), content }] : [];
    })
  ).flat();
  const pathOf = (file: RepositoryFile): string => (system.ignoresCase ? fileKey(file).toLowerCase() : fileKey(file));
  const other = new Set([...hidden.map(({ file }) => pathOf(file)), ...leftOut.map(({ file }) => pathOf(file))]);
  const locals = [...[...found.values()].filter(({ file }) => states.has(fileKey(file)) || !other.has(pathOf(file))), ...hidden];

  const compared = await compareFiles(repository, locals, store, signal, states);
  const present = new Set(locals.map(({ file }) => fileKey(file)));
  const remote = files
    .filter((file) => !present.has(fileKey(file)) && !file.deleted)
    .map((state): FileDifference => {
      const file = { package: state.package, name: state.name };
      const key = keyOf(file);
      return { file, key, status: 'remote', base: state, ownInactive: !state.active, ...(store.get(key)?.file === fileKey(file) ? { note: 'deleted-local' } : {}) };
    });
  return {
    differences: [...compared.flatMap((entry) => differenceOf(entry) ?? []), ...remote].sort((a, b) => (fileKey(a.file) < fileKey(b.file) ? -1 : 1)),
    leftOut,
    total: locals.length + remote.length,
  };
}

/** Whether the repository has a content for the file. */
export const isInRepository = ({ base }: FileDifference): boolean => base !== undefined && !base.deleted;

/** The files that a download writes: new ones, and those that replace a local file, which the user has to choose (§9.2). */
export function downloadPlan(differences: readonly FileDifference[]): { readonly create: FileDifference[]; readonly overwrite: FileDifference[] } {
  const open = differences.filter((entry) => isInRepository(entry) && entry.status !== 'inactive');
  return { create: open.filter(({ hash }) => hash === undefined), overwrite: open.filter(({ hash }) => hash !== undefined) };
}

/** The files that changed only in the repository, new and deleted ones included. A file that was deleted locally is a local change. */
export const updatePlan = (differences: readonly FileDifference[]): FileDifference[] =>
  differences.filter(({ status, note }) => status === 'changed-remote' || (status === 'remote' && note !== 'deleted-local'));

/** The content for a local file that is replaced: a text keeps the line ends of Windows, which the repository does not store. */
export function withLineEnds(content: Buffer, before: Uint8Array | undefined): Buffer {
  if (!before || !isUtf8(before) || !isUtf8(content) || content.includes('\r')) return content;
  const text = Buffer.from(before).toString('latin1');
  return text.includes('\r\n') && !/(?<!\r)\n/.test(text) ? Buffer.from(content.toString('latin1').replace(/\n/g, '\r\n'), 'latin1') : content;
}

/** Whether an editor can show the content. */
export const isText = (content: Uint8Array): boolean => isUtf8(content) && !content.includes(0);
