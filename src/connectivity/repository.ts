/** The XS Classic repository through the File API (`docs/specs/connectivity/xsc-repository.md` §3, §4). */
import type { HttpRequest, HttpResponse } from './http';
import { filePath, massTransferEntry, packagePath, type RepositoryFile } from './repository-names';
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
}

export interface FileContent extends FileState {
  readonly content: Buffer;
}

export interface PackageContent {
  /** The packages below, with their full names. */
  readonly packages: readonly string[];
  readonly files: readonly (RepositoryFile & FileState)[];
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

/** An activation compiles the files and all objects that depend on them. */
const ACTIVATION_TIMEOUT = 600_000;
/** `ActivationMode`: 0 commits when all files and dependent objects are valid, 5 changes nothing. */
const MODE = { activate: 0, check: 5 } as const;

/** The header with what is specific to SAP HANA. A header holds only ASCII. */
const sapBackPack = (value: object): Record<string, string> => ({
  SapBackPack: JSON.stringify(value).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`),
});

const record = (value: unknown): Record<string, unknown> => (isRecord(value) ? value : {});
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

function stateOf(meta: Record<string, unknown>): FileState {
  const state = record(record(meta.Attributes).SapBackPack);
  // a list has a JSON text here, and no ETag
  const { SapBackPack: more } = meta;
  const { LastChangedAt, ActivatedAt } = record(typeof more === 'string' ? jsonOf(Buffer.from(more)) : more);
  const etag = [meta.ETag, LastChangedAt, ActivatedAt].find((value) => (typeof value === 'string' && value !== '') || typeof value === 'number');
  return { etag: etag === undefined ? undefined : String(etag), active: state.Activated === true, deleted: state.IsDeletion === true };
}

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
  return [...new Map(found.map((finding) => [JSON.stringify(finding), finding])).values()];
}

export class Repository {
  constructor(private readonly session: Pick<RestSession, 'request'>) {}

  /** What a package holds, `depth` levels deep. */
  async list(name: string, depth = 1, signal?: AbortSignal): Promise<PackageContent> {
    const response = await this.send({ method: 'GET', path: `${packagePath(name)}?depth=${depth}`, signal });
    const packages: string[] = [];
    const files: (RepositoryFile & FileState)[] = [];
    const visit = (parent: string, children: unknown): void => {
      if (!Array.isArray(children)) return;
      for (const child of children.map(record)) {
        const childName = textOf(child.Name);
        if (child.Directory !== true) files.push({ package: parent, name: childName, ...stateOf(child) });
        else {
          const full = parent ? `${parent}.${childName}` : childName;
          packages.push(full);
          visit(full, child.Children);
        }
      }
    };
    const json = jsonOf(response.body);
    if (!isRecord(json) || !Array.isArray(json.Children)) throw unexpected(response);
    visit(name, json.Children);
    return { packages, files };
  }

  /** The current version of a file, which can be inactive, or the active one. */
  async read(file: RepositoryFile, version: 'current' | 'active' = 'current', signal?: AbortSignal): Promise<FileContent> {
    const response = await this.send({ method: 'GET', path: `${filePath(file)}?parts=meta,body`, headers: version === 'active' ? sapBackPack({ Active: true }) : {}, signal });
    const [meta, content] = partsOf(response);
    const json = meta && jsonOf(meta);
    if (!isRecord(json) || !content) throw unexpected(response);
    return { ...stateOf(json), content };
  }

  /**
   * Writes an inactive version. With `etag`, only when the repository still has that version. The package has to exist
   * ({@link createPackage}). The repository stores the line ends of a text as LF.
   */
  async write(file: RepositoryFile, content: string | Uint8Array, etag?: string, signal?: AbortSignal): Promise<FileState> {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8', ...sapBackPack({ Activate: false }), ...ifMatch(etag) };
    const response = await this.send({ method: 'PUT', path: filePath(file), headers, body: content, signal });
    const json = jsonOf(response.body);
    if (!isRecord(json)) throw unexpected(response);
    return stateOf(json);
  }

  /** Deletes a file, for all users with `activate`, else as an inactive deletion. With `etag`, only when the repository still has that version. */
  async delete(file: RepositoryFile, { activate, etag }: { readonly activate: boolean; readonly etag?: string }): Promise<void> {
    await this.send({ method: 'DELETE', path: filePath(file), headers: { ...sapBackPack({ Activate: activate }), ...ifMatch(etag) } });
  }

  /** Creates a package with its missing parents, and says whether it did. One that exists stays as it is. */
  async createPackage(name: string): Promise<boolean> {
    const path = packagePath(name);
    try {
      await this.send({ method: 'GET', path });
      return false;
    } catch (error) {
      if (!(error instanceof RestError && error.reason === 'not-found')) throw error;
    }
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
  activate(files: readonly RepositoryFile[], signal?: AbortSignal): Promise<ActivationResult> {
    return this.runActivation(files, 'activate', signal);
  }

  /** Checks whether inactive files could be activated, and changes nothing. */
  check(files: readonly RepositoryFile[], signal?: AbortSignal): Promise<ActivationResult> {
    return this.runActivation(files, 'check', signal);
  }

  /** Whether change tracking is on in the system. */
  async tracksChanges(): Promise<boolean> {
    const response = await this.send({ method: 'GET', path: `${REST_API}/change` });
    const json = jsonOf(response.body);
    if (!isRecord(json) || typeof json.ChangeTrackingStatus !== 'boolean') throw unexpected(response);
    return json.ChangeTrackingStatus;
  }

  private async runActivation(files: readonly RepositoryFile[], mode: keyof typeof MODE, signal?: AbortSignal): Promise<ActivationResult> {
    // without a list, the request would mean every inactive file
    if (files.length === 0) return { ok: true, findings: [] };
    const response = await this.session.request({
      method: 'PUT',
      path: `${packagePath('')}?parts=meta`,
      headers: { 'Content-Type': 'application/json', ...sapBackPack({ MassTransfer: true, MassTransferData: files.map(massTransferEntry), Activate: true, ActivationMode: MODE[mode] }) },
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

const ifMatch = (etag: string | undefined): Record<string, string> => (etag === undefined ? {} : { 'If-Match': etag });

const unexpected = ({ status }: HttpResponse): RestError => new RestError('response', `The server did not answer like the SAP HANA REST API (HTTP ${status}).`, { status });
