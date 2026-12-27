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
}

export interface RepositoryServerOptions {
  /** The passwords by user. */
  readonly users?: Readonly<Record<string, string>>;
  /** The system has no REST API. */
  readonly missing?: boolean;
  readonly certificate?: TestCertificate;
  /** The packages of the start, with dots. The privileges of the users count for the first and all below it. */
  readonly packages?: readonly string[];
}

export interface RepositoryServer {
  readonly url: string;
  readonly port: number;
  /** `<method> <path>` of every request, with `login` when the credentials were checked. */
  readonly log: string[];
  /** The headers of the last request. */
  readonly lastHeaders: () => http.IncomingHttpHeaders;
  readonly packages: ReadonlySet<string>;
  /** Ends every session, as the time limit of the server does. */
  expire(): void;
  setPassword(user: string, password: string): void;
  close(): Promise<void>;
}

/** The errors that an activation finds in a text: `error(2)` in it stands for two. */
const errorsIn = (content: Buffer): number => Number(/error\((\d)\)/.exec(content.toString())?.[1] ?? 0);

export async function repositoryServer(options: RepositoryServerOptions = {}): Promise<RepositoryServer> {
  const users = new Map(Object.entries(options.users ?? { TESTER: 'secret' }));
  const packages = new Set(options.packages ?? ['unit']);
  const [granted] = packages;
  const sessions = new Map<string, { readonly user: string; readonly token: string }>();
  const inactive = new Map<string, Version | 'deleted'>();
  const active = new Map<string, Version>();
  const log: string[] = [];
  let lastHeaders: http.IncomingHttpHeaders = {};
  let clock = 1_000;

  const failure = (code: number, message: string, more: object = {}): object => ({
    Message: 'made up by the stand-in',
    CheckResult: { error_code: code, error_msg: message, location: '', severity: 3, ...more },
  });
  const noPrivilege = (user: string, privilege: string, name: string): [number, object] => [
    555,
    failure(40156, `Not authorized;User '${user}' has no authorization, privilege: '${privilege}', package: '${name || '.REPO_PACKAGE_ROOT'}'!`),
  ];
  const mayUse = (user: string, name: string): boolean => user !== 'NOPRIV' && (name === granted || name.startsWith(`${granted}.`));
  const metaOf = (key: string, version: Version, isActive: boolean): object => ({
    Name: key.slice(key.lastIndexOf('/') + 1),
    Directory: false,
    ETag: version.etag,
    Attributes: { SapBackPack: { Activated: isActive, IsDeletion: false } },
    SapBackPack: { LastChangedAt: Number(version.etag) },
  });

  const answer = (request: http.IncomingMessage, body: Buffer, user: string): [number, object | Buffer | undefined, Record<string, string>?] => {
    const url = new URL(request.url ?? '', 'http://stand-in');
    const pack = JSON.parse(String(request.headers.sapbackpack ?? '{}')) as Record<string, any>;
    if (options.missing || !url.pathname.startsWith(BASE)) return [404, Buffer.from('<html>made up</html>')];
    const path = url.pathname.slice(BASE.length);
    if (path === '/info') return [200, { DeliveryUnit: { name: 'HANA_DT_BASE', version: '1', version_sp: '2', version_patch: '3' }, Commands: [] }];
    if (path === '/change') return [200, { ChangeTrackingStatus: false }];
    // as the real server does, a name ends at `&`
    const parts = decodeURIComponent(path).split('&')[0].split('/').filter(Boolean).slice(1);
    const last = parts.at(-1) ?? '';

    if (pack.MassTransfer) {
      const keys = (pack.MassTransferData as { Pkg: string; Name: string }[]).map(({ Pkg, Name }) => `${Pkg}/${Name}`);
      const gone = keys.find((key) => !inactive.has(key) && !active.has(key));
      if (gone) return [404, failure(404, `File not found: ${gone}`)];
      const fine = { object: { package: '', name: '', stype: '' }, location: '', error_code: 0, error_msg: 'no error', severity: 0 };
      const findings = keys.flatMap((key) => {
        const version = inactive.get(key);
        const [, folder, name, suffix] = /^(.*)\/(.*)\.(.*)$/.exec(key)!;
        const object = { package: folder.replace(/\//g, '.'), name, stype: suffix };
        return Array.from({ length: version && version !== 'deleted' ? errorsIn(version.content) : 0 }, (_, i) => ({
          object, location: `line ${i + 1} position 2`, error_code: 40117, error_msg: `error ${i + 1}`, severity: 3,
        }));
      });
      // the repository can say the same twice
      const CheckResults = [fine, ...findings, ...findings.slice(0, 1)];
      if (findings.length) return [555, failure(40117, findings.map((f) => f.error_msg).join(' <br> '), { ...findings[0], CheckResults })];
      if (pack.ActivationMode === 0) {
        for (const key of keys) {
          const version = inactive.get(key);
          if (version && version !== 'deleted') active.set(key, version);
          inactive.delete(key);
        }
      }
      return [200, { ...fine, CheckResults }];
    }

    if (!last.includes('.')) {
      const name = parts.join('.');
      if (request.method === 'POST') {
        const slug = String(request.headers.slug);
        if (!mayUse(user, name)) return noPrivilege(user, 'REPO.MAINTAIN_NATIVE_PACKAGES', name);
        const all = [...parts, slug];
        all.forEach((_, i) => packages.add(all.slice(0, i + 1).join('.')));
        return [201, { Name: slug, Directory: true }];
      }
      const readable = [...packages].filter((p) => mayUse(user, p));
      if (request.method !== 'GET' || (name ? !readable.includes(name) : readable.length === 0)) return [404, failure(404, `Package not found: ${name}`)];
      const childrenOf = (parent: string, depth: number): object[] => {
        if (depth <= 0) return [];
        const folder = parent.replace(/\./g, '/');
        const directChild = (p: string): boolean => (parent ? p.startsWith(`${parent}.`) : true) && !p.slice(parent ? parent.length + 1 : 0).includes('.');
        const files = new Map<string, object>();
        for (const [key, version] of [...active, ...inactive]) {
          if (key.slice(0, key.lastIndexOf('/')) !== folder) continue;
          if (version === 'deleted') files.delete(key);
          else {
            const { ETag: _, SapBackPack, ...meta } = metaOf(key, version, active.get(key) === version) as Record<string, unknown>;
            files.set(key, { ...meta, SapBackPack: JSON.stringify(SapBackPack) });
          }
        }
        return [
          ...readable.filter((p) => p !== parent && directChild(p)).map((p) => ({ Name: p.split('.').at(-1), Directory: true, Children: childrenOf(p, depth - 1) })),
          ...files.values(),
        ];
      };
      return [200, { Name: last, Directory: true, Children: childrenOf(name, Number(url.searchParams.get('depth') ?? 0)) }];
    }

    const key = parts.join('/');
    const name = parts.slice(0, -1).join('.');
    const newest = inactive.get(key) ?? active.get(key);
    const current = pack.Active ? active.get(key) : newest === 'deleted' ? undefined : newest;
    const wanted = request.headers['if-match'];
    if (wanted !== undefined && wanted !== current?.etag) return [412, failure(412, 'Precondition failed')];
    if (request.method === 'PUT') {
      if (!packages.has(name)) return noPrivilege(user, 'REPO.EDIT_IMPORTED_OBJECTS', name);
      if (!mayUse(user, name)) return noPrivilege(user, 'REPO.EDIT_NATIVE_OBJECTS', name);
      const utf8 = body.equals(Buffer.from(body.toString('utf8')));
      const isUtf8Type = /charset=utf-8/i.test(request.headers['content-type'] ?? '');
      const content = !utf8 ? body : Buffer.from(body.toString(isUtf8Type ? 'utf8' : 'latin1').replace(/\r\n/g, '\n'));
      const version = { content, etag: String(++clock) };
      inactive.set(key, version);
      if (pack.Activate !== false) active.set(key, version);
      return [200, metaOf(key, version, pack.Activate !== false), { etag: version.etag }];
    }
    if (!current || !mayUse(user, name)) return [404, failure(404, `File not found: ${key}`)];
    if (request.method === 'DELETE') {
      if (pack.Activate !== false) active.delete(key);
      if (active.has(key)) inactive.set(key, 'deleted');
      else inactive.delete(key);
      return [204, undefined];
    }
    const meta = Buffer.from(JSON.stringify(metaOf(key, current, current === active.get(key))));
    const part = (type: string, content: Buffer): Buffer => Buffer.concat([Buffer.from(`--B0\r\nContent-Type: ${type}\r\nContent-Length: ${content.length}\r\n\r\n`), content, Buffer.from('\r\n')]);
    return [200, Buffer.concat([part('application/json', meta), part('text/plain', current.content), Buffer.from('--B0--\r\n')]), { 'content-type': 'multipart/form-data; boundary=B0' }];
  };

  const listener: http.RequestListener = (request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      lastHeaders = request.headers;
      const headers: Record<string, string> = {};
      const send = (status: number, body?: object | Buffer): void => {
        response.writeHead(status, headers);
        response.end(body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body));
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
    expire: () => sessions.clear(),
    setPassword: (user, password) => void users.set(user, password),
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
