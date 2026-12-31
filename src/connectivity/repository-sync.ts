/** Checks, saves, activates and deletes local files in the XS Classic repository (`docs/specs/connectivity/xsc-repository.md` §8). */
import { temporaryWorkspace, type ActivationResult, type ChangeChoice, type FileContent, type FileState, type Finding, type Repository } from './repository';
import { fileKey, type RepositoryFile } from './repository-names';
import { RestError } from './rest-error';
import { hashOf, type VersionStore } from './version-store';

/** A file of the workspace, and what it is in the repository. */
export interface LocalFile {
  readonly file: RepositoryFile;
  /** The key of the file in the record of the versions. */
  readonly key: string;
  readonly content: Uint8Array;
}

export type Difference = 'new' | 'same' | 'changed' | 'conflict';

/** A local file next to the repository (§8.2). */
export interface ComparedFile extends LocalFile {
  readonly hash: string;
  readonly difference: Difference;
  /** The version that the local file is compared with: the inactive one of the user unless it is stale, else the active one. */
  readonly base?: FileState;
  readonly active?: FileState;
  /** The inactive version of the user in the default workspace. A stale one cannot be activated any more. */
  readonly own: 'none' | 'live' | 'stale';
  /** The record has the file. Without one, a conflict means that nobody knows which version the local file came from. */
  readonly recorded: boolean;
  /** The local file is not the version of its record any more. */
  readonly edited: boolean;
  /** The hash of the version that it is compared with, when its content was read. */
  readonly baseHash?: string;
}

export interface OperationOptions {
  readonly change?: ChangeChoice;
  readonly signal?: AbortSignal;
}

/** Says how the repository `name` differs from a local file that is in a conflict with it. */
export function conflictText({ file, base, recorded }: ComparedFile, name: string): string {
  if (!base || base.deleted) return `${file.name} was deleted in the repository of ${name}.`;
  const by = base.activatedBy ? ` It was activated by ${base.activatedBy}.` : '';
  return recorded
    ? `The repository of ${name} has a newer version of ${file.name}.${by}`
    : `The repository of ${name} has another version of ${file.name}, and it is not known which one your file came from.${by}`;
}

/** The most requests at a time. */
const PARALLEL = 6;

/** Runs `run` for all items, some at a time. After a failure no other one starts, and those under way end first. */
export async function forAll<T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const work = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const at = next++;
      try {
        results[at] = await run(items[at]);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const ended = await Promise.allSettled(Array.from({ length: Math.min(PARALLEL, items.length) }, work));
  const failure = ended.find((end): end is PromiseRejectedResult => end.status === 'rejected');
  if (failure) throw failure.reason;
  return results;
}

/** What `promise` gives, or `undefined` when the repository does not have it. */
export async function orMissing<T>(promise: Promise<T>): Promise<T | undefined> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof RestError && error.reason === 'not-found') return undefined;
    throw error;
  }
}

/** The most files of one request, and the most characters of their names: they travel in a header (§3.2). */
const BATCH = { files: 50, names: 6000 };

/** Files in groups that fit into one request each. */
export function batchesOf<T extends RepositoryFile>(files: readonly T[]): T[][] {
  const batches: T[][] = [];
  let room = 0;
  for (const file of files) {
    // a character outside of ASCII takes six, and a percent sign three
    const length = fileKey(file).replace(/[^\x20-\x7e]/g, '\\u0000').replace(/%/g, '%25').length;
    let last = batches.at(-1);
    if (!last || last.length === BATCH.files || room < length) {
      batches.push((last = []));
      room = BATCH.names;
    }
    last.push(file);
    room -= length;
  }
  return batches;
}

/** Reads files and gives each group to `use` as soon as it is there. Files that are gone are left out. */
export async function readFiles<T extends RepositoryFile>(
  repository: Repository,
  files: readonly T[],
  version: 'current' | 'active',
  use: (contents: readonly { readonly file: T; readonly read: FileContent }[]) => Promise<void> | void,
  signal?: AbortSignal,
): Promise<void> {
  await forAll(batchesOf(files), async (batch) => {
    signal?.throwIfAborted();
    // one missing file refuses the whole request
    const found = batch.length > 1 ? await orMissing(repository.readMany(batch, version, signal)) : undefined;
    const contents = found ? batch.map((file) => found.get(fileKey(file))) : await forAll(batch, (file) => orMissing(repository.read(file, version, signal)));
    await use(batch.flatMap((file, i) => (contents[i] ? [{ file, read: contents[i] }] : [])));
  });
}

/** The versions that the user sees in the packages, by {@link fileKey}. A missing package has none. */
async function statesOf(repository: Repository, files: readonly RepositoryFile[], signal?: AbortSignal): Promise<Map<string, FileState>> {
  const lists = await forAll([...new Set(files.map((file) => file.package))], (name) => orMissing(repository.list(name, 1, signal)));
  return new Map(lists.flatMap((list) => list?.files ?? []).map((file) => [fileKey(file), file]));
}

/** An inactive version keeps the number after the active version that it was written on. */
const isStale = (own: FileState, active: FileState | undefined): boolean => active?.version !== undefined && own.version !== undefined && own.version <= active.version;

/**
 * Compares local files with the repository, and brings the record up to date where the contents are equal. `known`: the
 * versions that the user sees, by {@link fileKey}, when they are read already.
 */
export async function compareFiles<T extends LocalFile>(repository: Repository, files: readonly T[], store: VersionStore, signal?: AbortSignal, known?: ReadonlyMap<string, FileState>): Promise<(T & ComparedFile)[]> {
  const states = known ?? (await statesOf(repository, files.map(({ file }) => file), signal));
  const compared = await forAll(files, async (local): Promise<T & ComparedFile> => {
    const { file, key, content } = local;
    const hash = hashOf(content);
    const current = states.get(fileKey(file));
    const active = current && !current.active ? await orMissing(repository.state(file, 'active', signal)) : current;
    const own = !current || current.active ? 'none' : isStale(current, active) ? 'stale' : 'live';
    const base = own === 'live' ? current : active;
    const entry = store.get(key);
    const record = entry?.file === fileKey(file) ? entry : undefined;
    const edited = record !== undefined && record.hash !== hash;
    const isKnown = record !== undefined && base?.etag !== undefined && record.etag === base.etag;
    const difference: Difference = isKnown ? (edited ? 'changed' : 'same') : base || record ? 'conflict' : 'new';
    return { ...local, hash, base, active, own, recorded: record !== undefined, edited, difference };
  });
  // the record does not answer for these: the contents have to
  const equal = new Set<string>();
  const others = new Map<string, string>();
  for (const version of ['current', 'active'] as const) {
    const open = compared.filter(({ difference, base, own }) => difference === 'conflict' && base && !base.deleted && (own === 'live' ? 'current' : 'active') === version);
    // two folders of the workspace can have the same file
    const wanted = new Map(open.map(({ file }) => [fileKey(file), file]));
    await readFiles(repository, [...wanted.values()], version, (contents) => {
      const hashes = new Map(contents.map(({ file, read }) => [fileKey(file), { etag: read.etag, hash: hashOf(read.content) }]));
      for (const { file, key, hash } of open) {
        const read = hashes.get(fileKey(file));
        if (!read) continue;
        if (read.hash !== hash) {
          others.set(key, read.hash);
          continue;
        }
        equal.add(key);
        if (read.etag !== undefined) store.set(key, { file: fileKey(file), etag: read.etag, hash });
      }
    }, signal);
  }
  return compared.map((entry) => (equal.has(entry.key) ? { ...entry, difference: 'same' as const } : others.has(entry.key) ? { ...entry, baseHash: others.get(entry.key) } : entry));
}

/**
 * Takes versions of the repository for known ones. `known`: the hashes of earlier versions of a local file. When the
 * repository has one of them, nobody else changed the file, and it is recorded as the version that the local file came from.
 */
export const recognize = <T extends ComparedFile>(compared: readonly T[], known: (file: T) => readonly string[], store: VersionStore): T[] =>
  compared.map((entry) => {
    const { difference, baseHash, base, key, file } = entry;
    if (difference !== 'conflict' || baseHash === undefined || base?.etag === undefined || !known(entry).includes(baseHash)) return entry;
    store.set(key, { file: fileKey(file), etag: base.etag, hash: baseHash });
    return { ...entry, difference: 'changed', recorded: true, edited: true };
  });

/** Whether an activation would change something. */
export const needsActivation = ({ difference, own }: ComparedFile): boolean => difference !== 'same' || own === 'live';

/** Removes a temporary workspace. A failure is not worth a message: nobody uses its files. */
const discard = (repository: Repository, workspace: string): Promise<void> => repository.discardWorkspace(workspace).catch(() => undefined);

/** Checks the contents of the files, whatever the repository has. Their packages have to exist. Nothing stays in the repository. */
export async function checkFiles(repository: Repository, files: readonly LocalFile[], { change, signal }: OperationOptions = {}): Promise<ActivationResult> {
  const workspace = temporaryWorkspace();
  try {
    await forAll(files, ({ file, content }) => repository.write(file, content, { workspace, signal }));
    return await repository.check(files.map(({ file }) => file), { workspace, change, signal });
  } finally {
    await discard(repository, workspace);
  }
}

/** Creates the missing packages of files, and gives their names. */
export async function createPackages(repository: Repository, files: readonly RepositoryFile[]): Promise<string[]> {
  const created: string[] = [];
  // one after the other: a request creates the parents as well
  for (const name of [...new Set(files.map((file) => file.package))].sort()) if (await repository.createPackage(name)) created.push(name);
  return created;
}

const staleError = (file: RepositoryFile, advice: string): Error =>
  new Error(`Your inactive version of ${file.name} in the repository is older than the active one and cannot be activated any more. ${advice}`);

/** An inactive deletion has a version, but the repository compares with it as if there was no file. */
const etagOf = (state: FileState | undefined): string | undefined => (state?.deleted ? undefined : state?.etag);

/**
 * Activates files as {@link compareFiles} found them, and deletes the `removed` ones for all users in the same request:
 * all of them, or none. The versions of the repository have to be the ones of the comparison still. After a failure, the
 * repository is as it was before, unless one of the activated files had an inactive version already.
 */
export async function activateFiles(repository: Repository, files: readonly ComparedFile[], store: VersionStore, { change, signal }: OperationOptions = {}, removed: readonly ComparedFile[] = []): Promise<ActivationResult> {
  // a file that was never active has nothing to activate
  const gone = removed.filter(({ active }) => active);
  const all = [...files, ...gone];
  // an inactive version in the default workspace would become stale by an activation from another one
  const workspace = all.some(({ own }) => own === 'live') ? undefined : temporaryWorkspace();
  const stale = workspace === undefined && all.find(({ own }) => own === 'stale');
  if (stale) throw staleError(stale.file, 'Activate this file on its own first.');
  const written = new Map<string, FileState | undefined>();
  /** The inactive contents of the user that a deletion replaces. */
  const replaced = new Map<RepositoryFile, Buffer>();
  let done = false;
  try {
    await createPackages(repository, files.map(({ file }) => file));
    await forAll(files, async ({ file, content, base, difference }) => {
      written.set(fileKey(file), workspace === undefined && difference === 'same' ? base : await repository.write(file, content, { etag: etagOf(base), workspace, signal }));
    });
    await forAll(gone, async ({ file, own, base }) => {
      if (own === 'live' && base?.deleted) return;
      if (own === 'live') replaced.set(file, (await repository.read(file, 'current', signal)).content);
      await repository.delete(file, { activate: false, etag: etagOf(base), workspace });
    });
    const result: ActivationResult = all.length ? await repository.activate(all.map(({ file }) => file), { workspace, change, signal }) : { ok: true, findings: [] };
    done = result.ok;
    if (!done) return result;
    await forAll(removed.filter(({ active }) => !active), ({ file, base }) => repository.delete(file, { activate: false, etag: etagOf(base) }));
    for (const { key } of removed) store.set(key, undefined);
    if (files.length) await recordActive(repository, files, store, written);
    return result;
  } finally {
    if (!done && workspace !== undefined) await discard(repository, workspace);
    if (!done) for (const [file, content] of replaced) await repository.write(file, content);
  }
}

/** Records the active versions, when they are the ones that `written` has. Another user can have activated again. */
async function recordActive(repository: Repository, files: readonly { readonly file: RepositoryFile; readonly key: string; readonly hash: string }[], store: VersionStore, written: ReadonlyMap<string, FileState | undefined>): Promise<void> {
  // without the record, the next comparison reads the contents: no reason to call a successful activation a failure
  const states = await statesOf(repository, files.map(({ file }) => file)).catch(() => new Map<string, FileState>());
  for (const { file, key, hash } of files) {
    const state = states.get(fileKey(file));
    if (state?.active && state.etag !== undefined && state.version === written.get(fileKey(file))?.version) store.set(key, { file: fileKey(file), etag: state.etag, hash });
  }
}

/** Writes inactive versions into the default workspace, as {@link compareFiles} found the files. */
export async function saveFiles(repository: Repository, files: readonly ComparedFile[], store: VersionStore, signal?: AbortSignal): Promise<void> {
  const stale = files.find(({ own }) => own === 'stale');
  if (stale) throw staleError(stale.file, 'Activate the file instead of saving it.');
  await createPackages(repository, files.map(({ file }) => file));
  await forAll(files, async ({ file, key, content, hash, base }) => {
    const { etag } = await repository.write(file, content, { etag: etagOf(base), signal });
    store.set(key, etag === undefined ? undefined : { file: fileKey(file), etag, hash });
  });
}

/** Deletes a file for all users. After a failure, the repository has what it had before. */
export const deleteFile = (repository: Repository, compared: ComparedFile, store: VersionStore, options?: OperationOptions): Promise<ActivationResult> => activateFiles(repository, [], store, options, [compared]);

/** The inactive files of the user in a package and below it, deletions included. */
export async function inactiveFiles(repository: Repository, name: string, signal?: AbortSignal): Promise<(RepositoryFile & FileState)[]> {
  return (await repository.list(name, -1, signal)).files.filter(({ active }) => !active);
}

/** Activates inactive files as they are in the repository. `locals`: the files of the workspace that the record follows. */
export async function activateInactive(
  repository: Repository,
  files: readonly (RepositoryFile & FileState)[],
  locals: readonly { readonly file: RepositoryFile; readonly key: string }[],
  store: VersionStore,
  { change, signal }: OperationOptions = {},
): Promise<ActivationResult> {
  const result = await repository.activate(files, { change, signal });
  if (!result.ok) return result;
  const states = new Map<string, FileState>(files.map((file) => [fileKey(file), file]));
  const followed = locals.flatMap(({ file, key }) => {
    const record = store.get(key);
    const state = states.get(fileKey(file));
    return record && state && record.file === fileKey(file) && record.etag === state.etag ? [{ file, key, hash: record.hash }] : [];
  });
  await recordActive(repository, followed, store, states);
  return result;
}

/** The change lists that files are in already, by {@link fileKey}: the files have to stay in them (§4). */
export type AssignedLists = ReadonlyMap<string, { readonly id: string; readonly own: boolean }>;

/** The change lists of the files that the repository has; `undefined` when the system does not track changes. */
export async function assignedLists(repository: Repository, files: readonly RepositoryFile[], signal?: AbortSignal): Promise<AssignedLists | undefined> {
  const tracked = await repository.tracksChanges().catch((error: unknown) => {
    // an older API does not have this part
    if (error instanceof RestError && (error.reason === 'missing' || error.reason === 'not-found')) return false;
    throw error;
  });
  if (!tracked) return undefined;
  const states = await statesOf(repository, files, signal);
  return repository.changeListsOf(files.filter((file) => states.has(fileKey(file))));
}

/** Files that are in a list stay in it, the others go into `changeId`. */
export const changeChoice = (assigned: AssignedLists, changeId: string | undefined): ChangeChoice => ({
  changeId,
  byFile: new Map([...assigned].map(([file, { id }]) => [file, id])),
});

/** The change lists for a check, which puts nothing into them. With one, the repository does not create a list for it. */
export async function checkChange(repository: Repository, files: readonly RepositoryFile[], user: string, signal?: AbortSignal): Promise<ChangeChoice | undefined> {
  const assigned = await assignedLists(repository, files, signal);
  if (!assigned) return undefined;
  const [first] = assigned.values();
  return changeChoice(assigned, first?.id ?? (await repository.openChangeLists(user))[0]?.id);
}

const OLD_VERSION = 40129;
const OTHER_LIST = 40193;

/** The message of a finding for the user. Some of the repository need its inner terms to be understood. */
export function messageOf({ code, message }: Finding): string {
  if (code === OLD_VERSION) return 'Another version was activated since this inactive one was saved, so it cannot be activated any more. Activate your local file instead.';
  if (code !== OTHER_LIST) return message;
  const [, system, number] = /srcSystem: ([^\s,;]+), changeNumber: (\d+)/.exec(message) ?? [];
  return `The file is in the open change list ${system ? `${system}//${number}` : 'of another change'}, and can only be activated with it.`;
}
