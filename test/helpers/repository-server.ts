/**
 * A stand-in for the SAP HANA REST API on this computer (`docs/specs/connectivity/xsc-repository.md`): sessions, tokens
 * and the File API on a repository in memory. Its texts are written for this project.
 */
import { randomBytes } from 'node:crypto';
import * as http from 'node:http';
import * as https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TestCertificate } from './certificates';

const BASE = '/sap/hana/xs/dt/base';

interface Version {
  readonly content: Buffer;
  readonly etag: string;
  /** The number of the version; an inactive one has the number after the active version that it was written on. */
  readonly number: number;
  readonly user: string;
  readonly deleted?: boolean;
}

interface ChangeList {
  readonly description: string;
  readonly user: string;
  readonly released: boolean;
}

export interface RepositoryServerOptions {
  /** The passwords by user. */
  readonly users?: Readonly<Record<string, string>>;
  /** The system has no REST API. */
  readonly missing?: boolean;
  readonly certificate?: TestCertificate;
  /** The packages of the start, with dots. The privileges of the users count for the first and all below it. */
  readonly packages?: readonly string[];
  /** The active files of the start by `<a/b>/<name>`, in packages of {@link packages}. The first user activated them. */
  readonly files?: Readonly<Record<string, string>>;
  /** Other packages for which users have their privileges, instead of the first one. */
  readonly rights?: Readonly<Record<string, readonly string[]>>;
  /** Change tracking is on. */
  readonly changeTracking?: boolean;
  /** What an activation or a check finds in a file, besides the errors that its text asks for. `path` is `<a/b>/<name>`. */
  readonly inspect?: (path: string, text: string) => readonly { readonly code: number; readonly message: string }[];
  /** The milliseconds until each answer, as over a network. */
  readonly delay?: number;
}

export interface RepositoryServer {
  readonly url: string;
  readonly port: number;
  /** `<method> <path>` of every request, with `login` when the credentials were checked. */
  readonly log: string[];
  /** The headers of the last request. */
  readonly lastHeaders: () => http.IncomingHttpHeaders;
  readonly packages: ReadonlySet<string>;
  /** The inactive versions as `<user>|<workspace>|<file>`. */
  readonly inactive: () => string[];
  /** The file in the active version, or `undefined`. */
  readonly active: (key: string) => string | undefined;
  /** The change lists: the description and the files that are in it. */
  readonly changeLists: () => Record<string, { readonly description: string; readonly released: boolean; readonly files: readonly string[] }>;
  /** The files that were generated again. */
  readonly regenerated: string[];
  /** Ends every session, as the time limit of the server does. */
  expire(): void;
  setPassword(user: string, password: string): void;
  close(): Promise<void>;
}

/** The errors that an activation finds in a text: `error(2)` in it stands for two. */
const errorsIn = (content: Buffer): number => Number(/error\((\d)\)/.exec(content.toString())?.[1] ?? 0);
/** The dependent object that an activation makes invalid: `breaks(a/b/V.hdbview)`. A check does not find it. */
const brokenBy = (content: Buffer): string | undefined => /breaks\(([^)]+)\)/.exec(content.toString())?.[1];

export async function repositoryServer(options: RepositoryServerOptions = {}): Promise<RepositoryServer> {
  const users = new Map(Object.entries(options.users ?? { TESTER: 'secret' }));
  const packages = new Set(options.packages ?? ['unit']);
  const [granted] = packages;
  const sessions = new Map<string, { readonly user: string; readonly token: string }>();
  /** By user, workspace and file: nobody else sees them. */
  const inactive = new Map<string, Version>();
  const active = new Map<string, Version>();
  /** The active versions of each file so far, the oldest first. */
  const history = new Map<string, Version[]>();
  const activateVersion = (key: string, version: Version): void => {
    if (version.deleted) active.delete(key);
    else active.set(key, version);
    history.set(key, [...(history.get(key) ?? []), version]);
  };
  const lists = new Map<string, ChangeList>();
  const listOfFile = new Map<string, string>();
  const regenerated: string[] = [];
  const log: string[] = [];
  let lastHeaders: http.IncomingHttpHeaders = {};
  let clock = 1_000;
  for (const [key, text] of Object.entries(options.files ?? {})) activateVersion(key, { content: Buffer.from(text), etag: String(++clock), user: [...users.keys()][0], number: 1 });

  const failure = (code: number, message: string, more: object = {}): object => ({
    Message: 'made up by the stand-in',
    CheckResult: { error_code: code, error_msg: message, location: '', severity: 3, ...more },
  });
  const noPrivilege = (user: string, privilege: string, name: string): [number, object] => [
    555,
    failure(40156, `Not authorized;User '${user}' has no authorization, privilege: '${privilege}', package: '${name || '.REPO_PACKAGE_ROOT'}'!`),
  ];
  const mayUse = (user: string, name: string): boolean => user !== 'NOPRIV' && (options.rights?.[user] ?? [granted]).some((right) => name === right || name.startsWith(`${right}.`));
  const metaOf = (key: string, version: Version, isActive: boolean): object => ({
    Name: key.slice(key.lastIndexOf('/') + 1),
    Directory: false,
    ETag: version.etag,
    Attributes: { SapBackPack: { Activated: isActive, IsDeletion: version.deleted === true } },
    SapBackPack: { ...(isActive ? { ActivatedAt: Number(version.etag), ActivatedBy: version.user } : { LastChangedAt: Number(version.etag) }), Version: version.number },
  });
  const newList = (description: string, user: string, released: boolean): string => {
    const id = `HXE@HXE//${lists.size + 1}`;
    lists.set(id, { description, user, released });
    return id;
  };

  /** The requests for change lists (§4). */
  const answerChange = (method: string | undefined, pack: Record<string, any>, body: Buffer, user: string): [number, object] => {
    if (method === 'POST') return [201, { ChangeId: newList((JSON.parse(body.toString()) as { Description?: string }).Description ?? '', user, false) }];
    if (pack.MassTransfer) {
      const AssignedContributor: object[] = [];
      const AssignedNotContributor: object[] = [];
      for (const { Path } of pack.MassTransferData as { Path: string }[]) {
        if (!active.has(Path) && ![...inactive.keys()].some((k) => k.endsWith(`|${Path}`))) return [404, failure(404, `File not found: ${Path}`)];
        const ChangeId = listOfFile.get(Path);
        const list = lists.get(ChangeId ?? '');
        if (list && !list.released) (list.user === user ? AssignedContributor : AssignedNotContributor).push({ Path, ChangeId });
      }
      return [200, { AssignedContributor, AssignedNotContributor }];
    }
    if (pack.Status === 1) {
      return [200, [...lists].filter(([, list]) => !list.released && list.user === pack.User).map(([changeID, list]) => ({ changeID, description: list.description, createdBy: list.user }))];
    }
    return [200, { ChangeTrackingStatus: options.changeTracking === true }];
  };

  /** What change tracking says against an activation; `undefined` when it goes on. */
  const refusedByTracking = (keys: readonly string[], pack: Record<string, any>): [number, object] | undefined => {
    const byFile = new Map(((pack.ChangeIdList ?? []) as { Path: string; ChangeId: string }[]).map(({ Path, ChangeId }) => [Path, ChangeId]));
    if (byFile.size > 0 && pack.ChangeId === undefined && keys.some((key) => !byFile.has(key))) return [555, { Message: 'made up by the stand-in', CheckResult: {} }];
    for (const key of keys) {
      const given = byFile.get(key) ?? (pack.ChangeId as string | undefined);
      if (given !== undefined && !lists.has(given)) return [555, failure(40112, 'made up: unknown change list')];
      if (given !== undefined && lists.get(given)!.released) return [555, failure(40194, 'made up: the change list is released')];
      const needed = listOfFile.get(key);
      if (needed !== undefined && !lists.get(needed)!.released && needed !== given) {
        const [system, number] = needed.split('//');
        return [555, failure(40193, `made up: the object is in an open change list, srcSystem: ${system}, changeNumber: ${number}`)];
      }
    }
    return undefined;
  };

  /** A request for several files: an activation, a check, or a new generation. */
  const answerActivation = (pack: Record<string, any>, user: string, own: (key: string) => string): [number, object | undefined] => {
    const keys = (pack.MassTransferData as { Pkg: string; Name: string }[]).map(({ Pkg, Name }) => `${Pkg}/${Name}`);
    const gone = keys.find((key) => !inactive.has(own(key)) && !active.has(key));
    if (gone) return [404, failure(404, `File not found: ${gone}`)];
    const fine = { object: { package: '', name: '', stype: '' }, location: '', error_code: 0, error_msg: 'no error', severity: 0 };
    if (pack.Regenerate) {
      if (!pack.Activate) return [204, undefined];
      regenerated.push(...keys);
      return [200, { ...fine, objects: [], CheckResults: [fine] }];
    }
    const objectOf = (key: string, suffixKey: string): object => {
      const [, folder, name, suffix] = /^(.*)\/(.*)\.(.*)$/.exec(key)!;
      return { package: folder.replace(/\//g, '.'), name, [suffixKey]: suffix };
    };
    if (options.changeTracking) {
      const refused = refusedByTracking(keys, pack);
      if (refused) return refused;
    }
    const findings = keys.flatMap((key) => {
      const version = inactive.get(own(key));
      const object = objectOf(key, 'suffix');
      if (!version) return [{ object, location: '', error_code: 40112, error_msg: 'made up: there is no inactive version', severity: 3 }];
      if (version.number <= (active.get(key)?.number ?? 0)) return [{ object, location: '', error_code: 40129, error_msg: 'made up: the version is too old', severity: 3 }];
      const broken = pack.ActivationMode === 0 ? brokenBy(version.content) : undefined;
      return [
        ...Array.from({ length: errorsIn(version.content) }, (_, i) => ({ object, location: `line ${i + 1} position 2`, error_code: 40117, error_msg: `error ${i + 1}`, severity: 3 })),
        ...(options.inspect?.(key, version.content.toString()) ?? []).map(({ code, message }) => ({ object, location: '', error_code: code, error_msg: message, severity: 3 })),
        ...(broken ? [{ object: objectOf(broken, 'stype'), location: '', error_code: 40136, error_msg: 'made up: the object is not valid any more', severity: 3 }] : []),
      ];
    });
    // the repository can say the same twice
    const CheckResults = [fine, ...findings, ...findings.slice(0, 1)];
    if (findings.length) return [555, failure(findings[0].error_code, findings.map((f) => f.error_msg).join(' <br> '), { ...findings[0], CheckResults })];
    if (pack.ActivationMode === 0) {
      const created = options.changeTracking && pack.ChangeId === undefined && !pack.ChangeIdList ? newList('', user, true) : undefined;
      const byFile = new Map(((pack.ChangeIdList ?? []) as { Path: string; ChangeId: string }[]).map(({ Path, ChangeId }) => [Path, ChangeId]));
      for (const key of keys) {
        const version = inactive.get(own(key))!;
        activateVersion(key, { ...version, etag: String(++clock), user });
        inactive.delete(own(key));
        if (options.changeTracking) listOfFile.set(key, byFile.get(key) ?? (pack.ChangeId as string | undefined) ?? created!);
      }
    }
    return [200, { ...fine, CheckResults }];
  };

  const answer = (request: http.IncomingMessage, body: Buffer, user: string): [number, object | Buffer | undefined, Record<string, string>?] => {
    const url = new URL(request.url ?? '', 'http://stand-in');
    let pack: Record<string, any>;
    try {
      // as the real server does: the names in this header are decoded
      pack = JSON.parse(String(request.headers.sapbackpack ?? '{}'), (key, value: unknown) => (typeof value === 'string' && (key === 'Name' || key === 'Path') ? decodeURIComponent(value) : value)) as Record<string, any>;
    } catch {
      return [556, failure(556, 'made up: malformed name')];
    }
    if (options.missing || !url.pathname.startsWith(BASE)) return [404, Buffer.from('<html>made up</html>')];
    const path = url.pathname.slice(BASE.length);
    if (path === '/info') return [200, { DeliveryUnit: { name: 'HANA_DT_BASE', version: '1', version_sp: '2', version_patch: '3' }, Commands: [] }];
    if (path === '/change') return answerChange(request.method, pack, body, user);
    const own = (key: string): string => `${user}|${(pack.Workspace as string | undefined) ?? ''}|${key}`;
    // as the real server does, a name ends at `&`
    const parts = decodeURIComponent(path).split('&')[0].split('/').filter(Boolean).slice(1);
    const last = parts.at(-1) ?? '';

    const part = (type: string, content: Buffer): Buffer => Buffer.concat([Buffer.from(`--B0\r\nContent-Type: ${type}\r\nContent-Length: ${content.length}\r\n\r\n`), content, Buffer.from('\r\n')]);
    const multipart = (meta: unknown, contents: readonly Buffer[]): [number, Buffer, Record<string, string>] => [
      200,
      Buffer.concat([part('application/json', Buffer.from(JSON.stringify(meta))), ...contents.map((content) => part('text/plain', content)), Buffer.from('--B0--\r\n')]),
      { 'content-type': 'multipart/form-data; boundary=B0' },
    ];

    if (pack.MassTransfer && request.method === 'GET') {
      const wanted = (pack.MassTransferData as { Pkg: string; Name: string }[]).map(({ Pkg, Name }) => `${Pkg}/${Name}`);
      const found = wanted.map((key) => ({ key, version: pack.Active ? active.get(key) : inactive.get(own(key)) ?? active.get(key) }));
      const gone = found.find(({ key, version }) => !version || !mayUse(user, key.slice(0, key.lastIndexOf('/')).replace(/\//g, '.')));
      if (gone) return [404, failure(404, `File not found: ${gone.key}`)];
      return multipart(
        found.map(({ key, version }) => ({ ...metaOf(key, version!, version === active.get(key)), RunLocation: `/${key}` })),
        found.map(({ version }) => version!.content),
      );
    }
    if (pack.MassTransfer) return answerActivation(pack, user, own);

    if (!last.includes('.')) {
      const name = parts.join('.');
      if (request.method === 'DELETE' && name === '' && pack.ProcessWorkspace && pack.Workspace) {
        for (const key of [...inactive.keys()]) if (key.startsWith(own(''))) inactive.delete(key);
        return [204, undefined];
      }
      if (request.method === 'POST') {
        const slug = String(request.headers.slug);
        if (!mayUse(user, name)) return noPrivilege(user, 'REPO.MAINTAIN_NATIVE_PACKAGES', name);
        const all = [...parts, slug];
        all.forEach((_, i) => packages.add(all.slice(0, i + 1).join('.')));
        return [201, { Name: slug, Directory: true }];
      }
      const readable = [...packages].filter((p) => mayUse(user, p));
      // also the packages above one that the user may read, without their files
      const visible = [...packages].filter((p) => readable.some((r) => r === p || r.startsWith(`${p}.`)));
      if (request.method !== 'GET' || (name ? !visible.includes(name) : visible.length === 0)) return [404, failure(404, `Package not found: ${name}`)];
      const childrenOf = (parent: string, depth: number): object[] => {
        const folder = parent.replace(/\./g, '/');
        const directChild = (p: string): boolean => (parent ? p.startsWith(`${parent}.`) : true) && !p.slice(parent ? parent.length + 1 : 0).includes('.');
        const files = new Map<string, object>();
        // -1 stands for all levels, and ends below a package that the user may not read
        const isLast = depth === 1 || (depth < 0 && !readable.includes(parent));
        const seen = !readable.includes(parent) ? [] : [...[...active].map(([key, version]) => [key, version, true] as const), ...[...inactive].filter(([key]) => key.startsWith(own(''))).map(([key, version]) => [key.slice(own('').length), version, false] as const)];
        for (const [key, version, isActive] of seen) {
          if (key.slice(0, key.lastIndexOf('/')) !== folder) continue;
          const { ETag: _, SapBackPack, ...meta } = metaOf(key, version, isActive) as Record<string, unknown>;
          files.set(key, { ...meta, SapBackPack: JSON.stringify(SapBackPack) });
        }
        return [
          ...visible.filter((p) => p !== parent && directChild(p)).map((p) => ({ Name: p.split('.').at(-1), Directory: true, ...(isLast ? {} : { Children: childrenOf(p, depth - 1) }) })),
          ...files.values(),
        ];
      };
      return [200, { Name: last, Directory: true, Children: childrenOf(name, Number(url.searchParams.get('depth') ?? 0)) }];
    }

    const key = parts.join('/');
    const name = parts.slice(0, -1).join('.');
    const mine = inactive.get(own(key));
    const past = typeof pack.Version === 'number' && active.has(key) ? history.get(key)?.find(({ number }) => number === pack.Version) : undefined;
    const shown = typeof pack.Version === 'number' ? past : pack.Active ? active.get(key) : mine ?? active.get(key);
    const current = shown?.deleted ? undefined : shown;
    const wanted = request.headers['if-match'];
    if (wanted !== undefined && wanted !== current?.etag) return [412, failure(412, 'Precondition failed')];
    if (request.method === 'PUT') {
      if (!packages.has(name)) return noPrivilege(user, 'REPO.EDIT_IMPORTED_OBJECTS', name);
      if (!mayUse(user, name)) return noPrivilege(user, 'REPO.EDIT_NATIVE_OBJECTS', name);
      const utf8 = body.equals(Buffer.from(body.toString('utf8')));
      const isUtf8Type = /charset=utf-8/i.test(request.headers['content-type'] ?? '');
      const content = !utf8 ? body : Buffer.from(body.toString(isUtf8Type ? 'utf8' : 'latin1').replace(/\r\n/g, '\n'));
      const etag = String(++clock);
      if (pack.Activate !== false) {
        activateVersion(key, { content, etag, user, number: (history.get(key)?.at(-1)?.number ?? 0) + 1 });
        inactive.delete(own(key));
        return [200, metaOf(key, active.get(key)!, true), { etag }];
      }
      // a version that is too old stays so
      const version = { content, etag, user, number: mine?.number ?? (history.get(key)?.at(-1)?.number ?? 0) + 1 };
      inactive.set(own(key), version);
      return [200, metaOf(key, version, false), { etag }];
    }
    if (request.method === 'GET' && url.searchParams.get('parts') === 'meta' && shown && mayUse(user, name)) {
      const meta = metaOf(key, shown, shown === active.get(key)) as { SapBackPack: object };
      const versions = [...(history.get(key) ?? [])].reverse().map((version) => ({ Version: version.number, ActivatedAt: Number(version.etag), ActivatedBy: version.user, IsDeletion: version.deleted === true }));
      return [200, pack.Versions ? { ...meta, SapBackPack: { ...meta.SapBackPack, Versions: versions } } : meta];
    }
    if (!current || !mayUse(user, name)) return [404, failure(404, `File not found: ${key}`)];
    if (request.method === 'DELETE') {
      if (pack.Activate !== false) {
        activateVersion(key, { content: Buffer.alloc(0), etag: String(++clock), user, number: active.get(key)!.number + 1, deleted: true });
        inactive.delete(own(key));
      } else if (active.has(key)) inactive.set(own(key), { content: Buffer.alloc(0), etag: String(++clock), user, number: mine?.number ?? active.get(key)!.number + 1, deleted: true });
      else inactive.delete(own(key));
      return [204, undefined];
    }
    return multipart(metaOf(key, current, current === active.get(key)), [current.content]);
  };

  const listener: http.RequestListener = (request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      lastHeaders = request.headers;
      const headers: Record<string, string> = {};
      const send = (status: number, body?: object | Buffer): void => {
        const end = (): void => {
          response.writeHead(status, headers);
          response.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body));
        };
        if (options.delay) setTimeout(end, options.delay);
        else end();
      };
      let id = /xsId1=(\w+)/.exec(request.headers.cookie ?? '')?.[1] ?? '';
      const known = sessions.has(id);
      log.push(`${request.method} ${request.url?.replace(BASE, '')}${known ? '' : ' login'}`);
      if (!known) {
        const [, user, password] = /^([^:]*):(.*)$/.exec(Buffer.from((request.headers.authorization ?? '').replace('Basic ', ''), 'base64').toString()) ?? [];
        if (user === undefined || users.get(user) !== password) {
          headers.location = '/made/up/login.html';
          return send(303);
        }
        id = randomBytes(8).toString('hex');
        sessions.set(id, { user, token: randomBytes(8).toString('hex') });
        headers['set-cookie'] = `xsId1=${id}; path=/; HttpOnly`;
      }
      const { user, token } = sessions.get(id)!;
      const sent = request.headers['x-csrf-token'];
      if (request.method === 'GET') {
        if (sent === 'Fetch') headers['x-csrf-token'] = token;
      } else if (sent !== token) {
        headers['x-csrf-token'] = 'Required';
        return send(403, Buffer.from('<html>made up</html>'));
      }
      const [status, body, more] = answer(request, Buffer.concat(chunks), user);
      Object.assign(headers, more);
      send(status, body);
    });
  };

  const { certificate } = options;
  const server = certificate ? https.createServer(certificate, listener) : http.createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `${certificate ? 'https' : 'http'}://localhost:${port}`,
    port,
    log,
    lastHeaders: () => lastHeaders,
    packages,
    inactive: () => [...inactive.keys()],
    active: (key) => active.get(key)?.content.toString(),
    changeLists: () => Object.fromEntries([...lists].map(([id, { description, released }]) => [id, { description, released, files: [...listOfFile].filter(([, list]) => list === id).map(([file]) => file) }])),
    regenerated,
    expire: () => sessions.clear(),
    setPassword: (user, password) => void users.set(user, password),
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
