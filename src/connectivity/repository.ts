/** The XS Classic repository through the File API (`docs/specs/connectivity/xsc-repository.md` §3, §4). */
import { randomBytes } from 'node:crypto';
import type { HttpRequest, HttpResponse } from './http';
import { changePath, fileKey, filePath, massTransferEntry, packagePath, pathOf, type RepositoryFile } from './repository-names';
import { isRecord, jsonOf, RestError, restErrorOf } from './rest-error';
import { REST_API } from './rest-info';
import type { RestSession } from './rest-session';

/** The state of one version of a file. */
export interface FileState {
  /** Names the version, for the check before a change. Missing when the server does not say it. */
  readonly etag?: string;
  /** Whether this is the active version. */
  readonly active: boolean;
  /** The file is deleted, and the deletion is not active yet. */
  readonly deleted: boolean;
  /** The number of the version. An inactive one has the number that it gets once it is active. */
  readonly version?: number;
  /** Who activated the version. */
  readonly activatedBy?: string;
}

export interface FileContent extends FileState {
  readonly content: Buffer;
}

/** An active version of a file: the one now, or one before it. */
export interface FileVersion {
  readonly version: number;
  /** Milliseconds since 1970, as the clock of the server had it. */
  readonly activatedAt?: number;
  readonly activatedBy?: string;
  /** The version deleted the file, and has no content. */
  readonly deleted: boolean;
}

/** Which version of a file is meant: what the user sees, which can be an inactive one, the active one, or one by its number. */
export type VersionChoice = 'current' | 'active' | number;

export interface PackageContent {
  /** The packages below, with their full names. */
  readonly packages: readonly string[];
  readonly files: readonly (RepositoryFile & FileState)[];
  /** Packages of a list of all levels that the user may not read. Only what is below them is in the list. */
  readonly unreadable: readonly string[];
}

export interface Finding {
  /** The file that it is about, when the repository says it. */
  readonly file?: RepositoryFile;
  readonly code: number;
  readonly message: string;
  /** The position as the repository writes it; often empty. */
  readonly location: string;
  readonly severity: number;
}

export interface ActivationResult {
  /** Whether the files were activated, or could be. */
  readonly ok: boolean;
  readonly findings: readonly Finding[];
}

/** What a change is written with. */
export interface WriteOptions {
  /** The version that the repository still has to have. */
  readonly etag?: string;
  /** The repository workspace of the inactive version; the default one when missing (§3.5). */
  readonly workspace?: string;
  readonly signal?: AbortSignal;
}

/** An open change list of the system (§4). */
export interface ChangeList {
  readonly id: string;
  readonly description: string;
  readonly createdBy: string;
}

/** The change lists for an activation. Without any, the repository creates one and releases it. */
export interface ChangeChoice {
  /** For the files that `byFile` does not have. */
  readonly changeId?: string;
  /** The change lists by {@link fileKey}, for files that are in one already. */
  readonly byFile?: ReadonlyMap<string, string>;
}

export interface ActivationOptions {
  readonly workspace?: string;
  readonly change?: ChangeChoice;
  readonly signal?: AbortSignal;
}

/** The name of a workspace that nobody uses. */
export const temporaryWorkspace = (): string => `vscode_${randomBytes(6).toString('hex')}`;

/** An activation compiles the files and all objects that depend on them. */
const ACTIVATION_TIMEOUT = 600_000;
/** `ActivationMode`: 0 commits when all files and dependent objects are valid, 5 changes nothing. */
const MODE = { activate: 0, check: 5 } as const;

/** The header with what is specific to SAP HANA. A header holds only ASCII. */
const sapBackPack = (value: object): Record<string, string> => ({
  SapBackPack: JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`),
});

/** A list of all levels: the server needs about 1.5 ms for each file, and `sap` has 70,000. */
const LIST_TIMEOUT = 600_000;
/** The most lists at a time. */
const LISTS = 4;

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

function stateOf(meta: Record<string, unknown>): FileState {
  const state = record(record(meta.Attributes).SapBackPack);
  // a list has a JSON text here, and no ETag
  const { SapBackPack: more } = meta;
  const { LastChangedAt, ActivatedAt, ActivatedBy, Version } = record(typeof more === 'string' ? jsonOf(Buffer.from(more)) : more);
  const etag = [meta.ETag, LastChangedAt, ActivatedAt].find((value) => (typeof value === 'string' && value !== '') || typeof value === 'number');
  const version = Number(Version ?? NaN);
  return {
    etag: etag === undefined ? undefined : String(etag),
    active: state.Activated === true,
    deleted: state.IsDeletion === true,
    ...(Number.isInteger(version) ? { version } : {}),
    ...(textOf(ActivatedBy) ? { activatedBy: textOf(ActivatedBy) } : {}),
  };
}

/** The header that names a version to read. */
const versionPack = (version: VersionChoice): object => (version === 'current' ? {} : version === 'active' ? { Active: true } : { Version: version });

/** The bodies of a multipart response. */
function partsOf({ headers, body }: HttpResponse): Buffer[] {
  const boundary = /boundary="?([^";]+)"?/i.exec(String(headers['content-type'] ?? ''))?.[1];
  if (!boundary) return [];
  const parts: Buffer[] = [];
  let at = body.indexOf(`--${boundary}`);
  while (at >= 0) {
    const start = body.indexOf('\r\n\r\n', at);
    if (start < 0) break;
    // the length says where the content ends, whatever bytes it has
    const length = /^content-length:\s*(\d+)/im.exec(body.toString('latin1', at, start))?.[1];
    const next = body.indexOf(`\r\n--${boundary}`, start + 4 + Number(length ?? 0));
    if (next < 0) break;
    parts.push(body.subarray(start + 4, length === undefined ? next : start + 4 + Number(length)));
    at = next + 2;
  }
  return parts;
}

function findingOf(result: Record<string, unknown>): Finding {
  const object = record(result.object);
  const [name, suffix] = [textOf(object.name), textOf(object.suffix) || textOf(object.stype)];
  return {
    ...(name || suffix ? { file: { package: textOf(object.package), name: `${name}.${suffix}` } } : {}),
    code: Number(result.error_code),
    message: textOf(result.error_msg),
    location: textOf(result.location),
    severity: Number(result.severity ?? 0),
  };
}

const hasError = ({ error_code }: Record<string, unknown>): boolean => typeof error_code === 'number' && error_code !== 0;

/** The findings of a `CheckResult`, each once. */
function findingsOf(result: Record<string, unknown>): Finding[] {
  const single = Array.isArray(result.CheckResults) ? result.CheckResults.map(record).filter(hasError) : [];
  const found = (single.length ? single : [result].filter(hasError)).map(findingOf);
  const named = new Set(found.filter(({ file }) => file).map(({ code, message }) => `${code} ${message}`));
  const useful = found.filter(({ file, code, message }) => file || !named.has(`${code} ${message}`));
  return [...new Map(useful.map((finding) => [JSON.stringify(finding), finding])).values()];
}

export class Repository {
  constructor(private readonly session: Pick<RestSession, 'request'>) {}

  /** What a package holds, `depth` levels deep; -1 stands for all. */
  async list(name: string, depth = 1, signal?: AbortSignal): Promise<PackageContent> {
    const { packages, files, closed } = await this.listOnce(name, depth, signal);
    if (depth >= 0 || !closed.length) return { packages, files, unreadable: [] };
    // the server opens nothing below a package that the user may not read (§3.2)
    const below: PackageContent[] = [];
    for (let i = 0; i < closed.length; i += LISTS) below.push(...(await Promise.all(closed.slice(i, i + LISTS).map((sub) => this.list(sub, depth, signal)))));
    return {
      packages: [...packages, ...below.flatMap((content) => content.packages)],
      files: [...files, ...below.flatMap((content) => content.files)],
      unreadable: [...(name && !files.length && closed.length === packages.length ? [name] : []), ...below.flatMap((content) => content.unreadable)],
    };
  }

  /** One list. `closed`: the packages whose content the answer does not have. */
  private async listOnce(name: string, depth: number, signal?: AbortSignal): Promise<Omit<PackageContent, 'unreadable'> & { readonly closed: readonly string[] }> {
    const response = await this.send({ method: 'GET', path: `${packagePath(name)}?depth=${depth}`, signal, ...(depth < 0 ? { timeout: LIST_TIMEOUT } : {}) });
    const packages: string[] = [];
    const files: (RepositoryFile & FileState)[] = [];
    const closed: string[] = [];
    const visit = (parent: string, children: unknown): void => {
      if (!Array.isArray(children)) return;
      for (const child of children.map(record)) {
        const childName = textOf(child.Name);
        if (child.Directory !== true) files.push({ package: parent, name: childName, ...stateOf(child) });
        else {
          const full = parent ? `${parent}.${childName}` : childName;
          packages.push(full);
          if (!Array.isArray(child.Children)) closed.push(full);
          visit(full, child.Children);
        }
      }
    };
    const json = jsonOf(response.body);
    if (!isRecord(json) || !Array.isArray(json.Children)) throw unexpected(response);
    visit(name, json.Children);
    return { packages, files, closed };
  }

  /** One version of a file with its content. */
  async read(file: RepositoryFile, version: VersionChoice = 'current', signal?: AbortSignal): Promise<FileContent> {
    const response = await this.send({ method: 'GET', path: `${filePath(file)}?parts=meta,body`, headers: sapBackPack(versionPack(version)), signal });
    const [meta, content] = partsOf(response);
    const json = meta && jsonOf(meta);
    if (!isRecord(json) || !content) throw unexpected(response);
    return { ...stateOf(json), content };
  }

  /**
   * Several files with one request, by {@link fileKey}. All of them have to exist, and the names have to fit into a header:
   * the callers send some at a time. An inactive deletion has an empty content.
   */
  async readMany(files: readonly RepositoryFile[], version: 'current' | 'active' = 'current', signal?: AbortSignal): Promise<Map<string, FileContent>> {
    const found = new Map<string, FileContent>();
    // without a list, the request would mean the whole repository
    if (files.length === 0) return found;
    const pack = { MassTransfer: true, MassTransferData: files.map(massTransferEntry), ...versionPack(version) };
    const response = await this.send({ method: 'GET', path: `${packagePath('')}?parts=meta,body`, headers: sapBackPack(pack), signal });
    const [first, ...contents] = partsOf(response);
    const metas = first && jsonOf(first);
    if (!Array.isArray(metas) || metas.length !== contents.length) throw unexpected(response);
    const keys = new Map(files.map((file) => [`/${pathOf(file)}`, fileKey(file)]));
    metas.map(record).forEach((meta, i) => {
      const key = keys.get(textOf(meta.RunLocation));
      if (key !== undefined) found.set(key, { ...stateOf(meta), content: contents[i] });
    });
    if (found.size !== keys.size) throw unexpected(response);
    return found;
  }

  /** What the user sees of a file, and its active versions, the newest first. */
  async versions(file: RepositoryFile, signal?: AbortSignal): Promise<{ readonly current: FileState; readonly versions: readonly FileVersion[] }> {
    const response = await this.send({ method: 'GET', path: `${filePath(file)}?parts=meta`, headers: sapBackPack({ Versions: true }), signal });
    const json = jsonOf(response.body);
    if (!isRecord(json)) throw unexpected(response);
    const { Versions } = record(json.SapBackPack);
    const versions = (Array.isArray(Versions) ? Versions.map(record) : []).flatMap(({ Version, ActivatedAt, ActivatedBy, IsDeletion }): FileVersion[] =>
      typeof Version !== 'number'
        ? []
        : [{ version: Version, deleted: IsDeletion === true, ...(typeof ActivatedAt === 'number' ? { activatedAt: ActivatedAt } : {}), ...(textOf(ActivatedBy) ? { activatedBy: textOf(ActivatedBy) } : {}) }],
    );
    return { current: stateOf(json), versions: versions.sort((a, b) => b.version - a.version) };
  }

  /** The state of the current version, which can be an inactive one or a deletion, or of the active version. */
  async state(file: RepositoryFile, version: 'current' | 'active' = 'current', signal?: AbortSignal): Promise<FileState> {
    const response = await this.send({ method: 'GET', path: `${filePath(file)}?parts=meta`, headers: sapBackPack(versionPack(version)), signal });
    const json = jsonOf(response.body);
    if (!isRecord(json)) throw unexpected(response);
    return stateOf(json);
  }

  /**
   * Writes an inactive version. With `etag`, only when the repository still has that version. The package has to exist
   * ({@link createPackage}). The repository stores the line ends of a text as LF.
   */
  async write(file: RepositoryFile, content: string | Uint8Array, { etag, workspace, signal }: WriteOptions = {}): Promise<FileState> {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', ...sapBackPack({ Activate: false, ...inWorkspace(workspace) }), ...ifMatch(etag) };
    const response = await this.send({ method: 'PUT', path: filePath(file), headers, body: content, signal });
    const json = jsonOf(response.body);
    if (!isRecord(json)) throw unexpected(response);
    return stateOf(json);
  }

  /** Deletes a file, for all users with `activate`, else as an inactive deletion. With `etag`, only when the repository still has that version. */
  async delete(file: RepositoryFile, { activate, etag, workspace }: WriteOptions & { readonly activate: boolean }): Promise<void> {
    await this.send({ method: 'DELETE', path: filePath(file), headers: { ...sapBackPack({ Activate: activate, ...inWorkspace(workspace) }), ...ifMatch(etag) } });
  }

  /** Removes the inactive versions of a workspace. The active versions stay. */
  async discardWorkspace(name: string): Promise<void> {
    // without a name, the request would be about the packages of the root
    if (!/^\w+$/.test(name)) throw new Error(`${name} is not the name of a workspace that can be discarded.`);
    await this.send({ method: 'DELETE', path: packagePath(''), headers: sapBackPack({ Workspace: name, ProcessWorkspace: true }) });
  }

  /** Whether a package exists, and the user may see it. */
  async hasPackage(name: string): Promise<boolean> {
    try {
      await this.send({ method: 'GET', path: packagePath(name) });
      return true;
    } catch (error) {
      if (error instanceof RestError && error.reason === 'not-found') return false;
      throw error;
    }
  }

  /** Creates a package with its missing parents, and says whether it did. One that exists stays as it is. */
  async createPackage(name: string): Promise<boolean> {
    if (await this.hasPackage(name)) return false;
    const last = name.slice(name.lastIndexOf('.') + 1);
    await this.send({
      method: 'POST',
      path: `${packagePath(name.slice(0, -last.length - 1))}/`,
      headers: { 'Content-Type': 'application/json', Slug: last },
      body: JSON.stringify({ Name: last, Directory: 'true' }),
    });
    return true;
  }

  /** Activates inactive files together: all of them, or none when one has an error. */
  activate(files: readonly RepositoryFile[], options: ActivationOptions = {}): Promise<ActivationResult> {
    return this.runActivation(files, { Activate: true, ActivationMode: MODE.activate }, options);
  }

  /** Checks inactive files, but not the objects that depend on them, and changes nothing. */
  check(files: readonly RepositoryFile[], options: ActivationOptions = {}): Promise<ActivationResult> {
    return this.runActivation(files, { Activate: true, ActivationMode: MODE.check }, options);
  }

  /** Generates the runtime objects of active files again. */
  regenerate(files: readonly RepositoryFile[], signal?: AbortSignal): Promise<ActivationResult> {
    return this.runActivation(files, { Activate: true, Regenerate: true }, { signal });
  }

  /** Whether change tracking is on in the system. */
  async tracksChanges(): Promise<boolean> {
    const response = await this.send({ method: 'GET', path: `${REST_API}/change` });
    const json = jsonOf(response.body);
    if (!isRecord(json) || typeof json.ChangeTrackingStatus !== 'boolean') throw unexpected(response);
    return json.ChangeTrackingStatus;
  }

  /** The open change lists to which `user` contributes. */
  async openChangeLists(user: string): Promise<ChangeList[]> {
    const response = await this.send({ method: 'GET', path: `${REST_API}/change`, headers: sapBackPack({ User: user, Status: 1 }) });
    const json = jsonOf(response.body);
    if (!Array.isArray(json)) throw unexpected(response);
    return json.map(record).map((list) => ({ id: textOf(list.changeID), description: textOf(list.description), createdBy: textOf(list.createdBy) })).filter(({ id }) => id !== '');
  }

  /** Creates an open change list and gives its ID. */
  async createChangeList(description: string): Promise<string> {
    const response = await this.send({ method: 'POST', path: `${REST_API}/change`, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ Description: description }) });
    const json = jsonOf(response.body);
    if (!isRecord(json) || !textOf(json.ChangeId)) throw unexpected(response);
    return textOf(json.ChangeId);
  }

  /** The open change lists that files are in, by {@link fileKey}. All files have to exist. `own`: the user contributes to it. */
  async changeListsOf(files: readonly RepositoryFile[]): Promise<Map<string, { readonly id: string; readonly own: boolean }>> {
    const found = new Map<string, { readonly id: string; readonly own: boolean }>();
    if (files.length === 0) return found;
    const response = await this.send({ method: 'GET', path: `${REST_API}/change`, headers: sapBackPack({ MassTransfer: true, MassTransferData: files.map((file) => ({ Path: changePath(file) })) }) });
    const json = jsonOf(response.body);
    if (!isRecord(json)) throw unexpected(response);
    const keys = new Map(files.map((file) => [pathOf(file), fileKey(file)]));
    for (const own of [true, false]) {
      const assigned = own ? json.AssignedContributor : json.AssignedNotContributor;
      for (const { Path, ChangeId } of Array.isArray(assigned) ? assigned.map(record) : []) {
        const key = keys.get(textOf(Path));
        if (key !== undefined && textOf(ChangeId)) found.set(key, { id: textOf(ChangeId), own });
      }
    }
    return found;
  }

  private async runActivation(files: readonly RepositoryFile[], mode: object, { workspace, change, signal }: ActivationOptions): Promise<ActivationResult> {
    // without a list, the request would mean every inactive file
    if (files.length === 0) return { ok: true, findings: [] };
    const response = await this.session.request({
      method: 'PUT',
      path: `${packagePath('')}?parts=meta`,
      headers: { 'Content-Type': 'application/json', ...sapBackPack({ MassTransfer: true, MassTransferData: files.map(massTransferEntry), ...mode, ...inWorkspace(workspace), ...changeOf(files, change) }) },
      body: '{}',
      signal,
      timeout: ACTIVATION_TIMEOUT,
    });
    const json = jsonOf(response.body);
    const success = response.status === 200;
    const result = isRecord(json) ? (isRecord(json.CheckResult) ? json.CheckResult : success ? json : undefined) : undefined;
    if (!result || typeof result.error_code !== 'number') throw success ? unexpected(response) : restErrorOf(response);
    if (!success) {
      const error = restErrorOf(response);
      if (error.reason !== 'refused') throw error;
    }
    return { ok: success && result.error_code === 0, findings: findingsOf(result) };
  }

  private async send(request: HttpRequest): Promise<HttpResponse> {
    const response = await this.session.request(request);
    if (response.status < 200 || response.status >= 300) throw restErrorOf(response);
    return response;
  }
}

const inWorkspace = (workspace: string | undefined): object => (workspace === undefined ? {} : { Workspace: workspace });

/** The change lists of an activation, for the header. */
function changeOf(files: readonly RepositoryFile[], { changeId, byFile }: ChangeChoice = {}): object {
  const list = files.flatMap((file) => {
    const id = byFile?.get(fileKey(file));
    return id === undefined ? [] : [{ Path: changePath(file), ChangeId: id }];
  });
  return { ...(changeId === undefined ? {} : { ChangeId: changeId }), ...(list.length ? { ChangeIdList: list } : {}) };
}

const ifMatch = (etag: string | undefined): Record<string, string> => (etag === undefined ? {} : { 'If-Match': etag });

const unexpected = ({ status }: HttpResponse): RestError => new RestError('response', `The server did not answer like the SAP HANA REST API (HTTP ${status}).`, { status });
