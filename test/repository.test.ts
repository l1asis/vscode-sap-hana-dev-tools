/** The XS Classic repository over the SAP HANA REST API (`docs/specs/connectivity/xsc-repository.md`), against a stand-in server on this computer. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { packageRootFolders, SchemaIndex } from '../src/analyzer/schema-index';
import { ConnectionError } from '../src/connectivity/connection-error';
import { parseConnection, type Connection } from '../src/connectivity/connection-settings';
import { createHttpClient } from '../src/connectivity/node-http';
import { openRepository } from '../src/connectivity/open-repository';
import { Repository } from '../src/connectivity/repository';
import { filePath, fileProblem, packagePath, packageProblem } from '../src/connectivity/repository-names';
import { RestError, type RestFailure } from '../src/connectivity/rest-error';
import { RestSession } from '../src/connectivity/rest-session';
import { selfSigned } from './helpers/certificates';
import { repositoryServer, type RepositoryServer, type RepositoryServerOptions } from './helpers/repository-server';

interface Opened {
  readonly server: RepositoryServer;
  readonly session: RestSession;
  readonly repository: Repository;
}

/** Runs `run` with a server, and a session of `user` that did not log in yet. */
async function withRepository(options: RepositoryServerOptions, run: (opened: Opened) => Promise<void>, user = 'TESTER', password = 'secret'): Promise<void> {
  const server = await repositoryServer(options);
  try {
    const session = new RestSession(createHttpClient({ url: server.url, user, password }));
    await run({ server, session, repository: new Repository(session) });
  } finally {
    await server.close();
  }
}

const failsWith =
  (reason: RestFailure, message = /./) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof RestError, String(error));
    assert.equal(error.reason, reason, error.message);
    assert.match(error.message, message);
    return true;
  };

const FILE = { package: 'unit', name: 'a.txt' };

// ---- session (§1)

test('session: one login serves all requests, also those at the same time', async () => {
  await withRepository({}, async ({ server, session, repository }) => {
    assert.equal((await session.open()).version, '1.2.3');
    await Promise.all([repository.list('unit'), repository.write(FILE, 'x'), repository.tracksChanges()]);
    await session.open();
    assert.deepEqual(server.log.filter((line) => line.endsWith('login')), ['GET /info login']);
    assert.equal(server.log.length, 4);
    assert.equal(server.lastHeaders()['orion-version'], '1.0');
  });
  await withRepository({}, async ({ server, repository }) => {
    await Promise.all([repository.list('unit'), repository.write(FILE, 'x')]);
    assert.equal(server.log.filter((line) => line.endsWith('login')).length, 1);
  });
});

test('session: a change after the session expired gets a new token and is sent again', async () => {
  await withRepository({}, async ({ server, repository }) => {
    await repository.write(FILE, 'one');
    server.expire();
    await repository.write(FILE, 'two');
    assert.equal((await repository.read(FILE)).content.toString(), 'two');
    assert.deepEqual(server.log.slice(2), ['PUT /file/unit/a.txt login', 'GET /info login', 'PUT /file/unit/a.txt', 'GET /file/unit/a.txt?parts=meta,body']);
  });
});

test('session: a read after it expired works, and the next request opens a new one', async () => {
  await withRepository({}, async ({ server, repository }) => {
    await repository.write(FILE, 'one');
    server.expire();
    await repository.read(FILE);
    await repository.write(FILE, 'two');
    assert.deepEqual(server.log.slice(2).map((line) => line.replace(/\?.*?(?= |$)/, '')), ['GET /file/unit/a.txt login', 'GET /info login', 'PUT /file/unit/a.txt']);
  });
});

test('session: refused credentials are sent once', async () => {
  await withRepository({}, async ({ server, session, repository }) => {
    await assert.rejects(session.open(), failsWith('login'));
    await assert.rejects(repository.list('unit'), failsWith('login'));
    assert.equal(server.log.length, 1);
  }, 'TESTER', 'wrong');
  // the password was changed while the session was open
  await withRepository({}, async ({ server, session, repository }) => {
    await session.open();
    server.setPassword('TESTER', 'other');
    server.expire();
    await assert.rejects(repository.write(FILE, 'x'), failsWith('login'));
    await assert.rejects(repository.write(FILE, 'x'), failsWith('login'));
    assert.equal(server.log.length, 2);
  });
});

test('session: a server that never accepts its own token ends the attempt', async () => {
  let requests = 0;
  const session = new RestSession({
    request: async ({ method }) => {
      requests++;
      return method === 'GET'
        ? { status: 200, headers: { 'x-csrf-token': 'T' }, body: Buffer.from('{"DeliveryUnit":{"name":"HANA_DT_BASE"}}') }
        : { status: 403, headers: { 'x-csrf-token': 'Required' }, body: Buffer.alloc(0) };
    },
  });
  await assert.rejects(new Repository(session).write(FILE, 'x'), failsWith('response', /security token/));
  assert.equal(requests, 4);
});

test('session: without a connection the next request tries again', async () => {
  let fail = true;
  const session = new RestSession({
    request: async () => {
      if (fail) throw new Error('made up');
      return { status: 200, headers: { 'x-csrf-token': 'T' }, body: Buffer.from('{"DeliveryUnit":{"name":"HANA_DT_BASE"}}') };
    },
  });
  await assert.rejects(session.open(), /made up/);
  fail = false;
  await session.open();
});

test('session: a system without the API', async () => {
  await withRepository({ missing: true }, ({ session }) => assert.rejects(session.open(), failsWith('missing', /HANA_DT_BASE/)));
});

// ---- names (§2)

test('names: paths of packages and files are encoded', () => {
  assert.equal(packagePath(''), '/sap/hana/xs/dt/base/file');
  assert.equal(packagePath('demo.my-app_1'), '/sap/hana/xs/dt/base/file/demo/my-app_1');
  assert.equal(filePath({ package: 'demo', name: 'ü #x%.txt' }), '/sap/hana/xs/dt/base/file/demo/%C3%BC%20%23x%25.txt');
});

test('names: one that could reach another file or package is refused before anything is sent', async () => {
  for (const name of ['a&b.txt', 'a?b.txt', 'a"b.txt', 'a/b.txt', 'a\\b.txt', 'a:b.txt', 'a*b.txt', 'a\nb.txt', 'noext', 'dot.', '..', '.', '']) assert.ok(fileProblem(name), name);
  for (const name of ['a.txt', '.xsaccess', 'two.dots.hdbtable', "it's (1)+~@.txt", '日本.txt']) assert.equal(fileProblem(name), undefined, name);
  for (const name of ['a b', '-a', 'a.', '.a', 'a..b', 'ä', 'a/b', 'a&b', '$a']) assert.ok(packageProblem(name), name);
  for (const name of ['', 'a', 'a.b-c.D_1', '1a']) assert.equal(packageProblem(name), undefined, name);
  await withRepository({}, async ({ server, repository }) => {
    await assert.rejects(repository.delete({ package: 'unit', name: 'a&b.txt' }, { activate: true }), /does not allow/);
    await assert.rejects(repository.delete({ package: 'unit', name: 'sub' }, { activate: true }), /no suffix/);
    await assert.rejects(repository.activate([{ package: 'unit/x', name: 'a.txt' }]), /not the name of a package/);
    assert.deepEqual(server.log, []);
  });
});

// ---- File API (§3)

test('files: text and binary content keep their bytes, except for the line ends of a text', async () => {
  await withRepository({}, async ({ repository }) => {
    const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const cases: [string, Uint8Array | string, Buffer][] = [
      ['text.sql', 'ä€日😀\n', Buffer.from('ä€日😀\n')],
      ['lines.sql', 'a\r\nb\r\n\r\n', Buffer.from('a\nb\n\n')],
      ['image.png', Buffer.concat([all, Buffer.from('\r\n--B0\r\n\r\n')]), Buffer.concat([all, Buffer.from('\r\n--B0\r\n\r\n')])],
      ['empty.txt', '', Buffer.alloc(0)],
    ];
    for (const [name, content, stored] of cases) {
      await repository.write({ package: 'unit', name }, content);
      assert.deepEqual((await repository.read({ package: 'unit', name })).content, stored, name);
    }
  });
});

test('files: a change is inactive until it is activated', async () => {
  await withRepository({}, async ({ server, repository }) => {
    const first = await repository.write(FILE, 'one');
    assert.deepEqual(JSON.parse(String(server.lastHeaders().sapbackpack)), { Activate: false });
    assert.equal(first.active, false);
    assert.deepEqual(await repository.activate([FILE]), { ok: true, findings: [] });
    const { etag, ...activated } = await repository.read(FILE);
    assert.deepEqual(activated, { active: true, deleted: false, version: 1, activatedBy: 'TESTER', content: Buffer.from('one') });
    assert.notEqual(etag, first.etag);
    await assert.rejects(repository.write(FILE, 'two', { etag: first.etag }), failsWith('changed'));
    await repository.write(FILE, 'two', { etag });
    assert.equal((await repository.read(FILE)).content.toString(), 'two');
    assert.equal((await repository.read(FILE, 'active')).content.toString(), 'one');
    await repository.delete(FILE, { activate: false });
    await assert.rejects(repository.read(FILE), failsWith('not-found', /REPO\.READ/));
    assert.equal((await repository.read(FILE, 'active')).active, true);
  });
});

test('files: a change of another version is refused', async () => {
  await withRepository({}, async ({ repository }) => {
    const { etag } = await repository.write(FILE, 'one');
    await repository.write(FILE, 'two', { etag });
    await assert.rejects(repository.write(FILE, 'three', { etag }), failsWith('changed'));
    await assert.rejects(repository.delete(FILE, { activate: true, etag }), failsWith('changed'));
    assert.equal((await repository.read(FILE)).content.toString(), 'two');
  });
});

test('files: a list gives the packages and the version of each file', async () => {
  await withRepository({ packages: ['unit', 'unit.sub', 'unit.sub.deep', 'other'] }, async ({ repository }) => {
    await repository.write(FILE, 'one');
    await repository.write({ package: 'unit.sub', name: 'b.txt' }, 'b');
    await repository.activate([FILE]);
    const { packages, files } = await repository.list('unit', 2);
    assert.deepEqual(packages, ['unit.sub', 'unit.sub.deep']);
    assert.deepEqual(files.map((f) => `${f.package}/${f.name} ${f.active}`), ['unit.sub/b.txt false', 'unit/a.txt true']);
    assert.equal(files[1].etag, (await repository.state(FILE)).etag);
    assert.deepEqual(files.map((f) => f.version), [1, 1]);
    assert.deepEqual((await repository.list('')).packages, ['unit']);
  });
});

test('packages: a missing one is created with its parents, and one that exists is left alone', async () => {
  await withRepository({}, async ({ server, repository }) => {
    assert.equal(await repository.createPackage('unit'), false);
    assert.equal(server.log.some((line) => line.startsWith('POST')), false);
    assert.equal(await repository.createPackage('unit.a.b'), true);
    assert.deepEqual([...server.packages], ['unit', 'unit.a', 'unit.a.b']);
    await repository.write({ package: 'unit.a.b', name: 'x.txt' }, 'x');
  });
});

test('activation: one answer has the errors of several files, each once', async () => {
  const [bad, worse, fine] = ['bad.xsjs', 'schlecht ü.xsjs', 'fine.xsjs'].map((name) => ({ package: 'unit', name }));
  await withRepository({}, async ({ server, repository }) => {
    await repository.write(bad, 'error(1)');
    await repository.write(worse, 'error(2)');
    await repository.write(fine, 'ok');
    for (const mode of ['check', 'activate'] as const) {
      const { ok, findings } = await repository[mode]([bad, worse, fine]);
      assert.equal(ok, false);
      assert.deepEqual(findings.map((f) => `${f.file?.package}/${f.file?.name} ${f.code} ${f.message}, ${f.location}`), [
        'unit/bad.xsjs 40117 error 1, line 1 position 2',
        'unit/schlecht ü.xsjs 40117 error 1, line 1 position 2',
        'unit/schlecht ü.xsjs 40117 error 2, line 2 position 2',
      ]);
      assert.match(String(server.lastHeaders().sapbackpack), new RegExp(`\\\\u00fc.*"ActivationMode":${mode === 'check' ? 5 : 0}`));
    }
    // none of the files was activated
    await assert.rejects(repository.read(fine, 'active'), failsWith('not-found'));
    assert.equal((await repository.check([fine])).ok, true);
    await assert.rejects(repository.read(fine, 'active'), failsWith('not-found'));
    await assert.rejects(repository.activate([{ package: 'unit', name: 'gone.txt' }]), failsWith('not-found', /gone\.txt/));
    // a request without files would activate everything
    const requests = server.log.length;
    assert.deepEqual(await repository.activate([]), { ok: true, findings: [] });
    assert.equal(server.log.length, requests);
  });
});

test('activation: a name with a percent sign means no other file', async () => {
  const [encoded, letter, single] = ['p%41q.txt', 'pAq.txt', '100%.txt'].map((name) => ({ package: 'unit', name }));
  await withRepository({ changeTracking: true }, async ({ server, repository }) => {
    for (const file of [encoded, letter, single]) await repository.write(file, file.name);
    const id = await repository.createChangeList('made up');
    const byFile = new Map([encoded, single].map((file) => [`unit/${file.name}`, id]));
    assert.equal((await repository.activate([encoded, single], { change: { byFile } })).ok, true);
    assert.deepEqual(server.inactive(), ['TESTER||unit/pAq.txt']);
    assert.deepEqual([...(await repository.changeListsOf([encoded, single, letter])).keys()], ['unit/p%41q.txt', 'unit/100%.txt']);
    assert.deepEqual([...(await repository.readMany([encoded, letter, single])).values()].map(({ content }) => content.toString()), ['p%41q.txt', 'pAq.txt', '100%.txt']);
  });
});

test('activation: a result without single findings is the finding, also with status 202', async () => {
  const session = { request: async () => ({ status: 202, headers: {}, body: Buffer.from('{"CheckResult":{"error_code":7,"error_msg":"made up","severity":3}}') }) };
  assert.deepEqual(await new Repository(session).activate([FILE]), { ok: false, findings: [{ code: 7, message: 'made up', location: '', severity: 3 }] });
});

test('answers of another server are errors', async () => {
  const repository = new Repository({ request: async () => ({ status: 200, headers: {}, body: Buffer.from('<html></html>') }) });
  for (const call of [repository.list('unit'), repository.read(FILE), repository.write(FILE, ''), repository.activate([FILE]), repository.tracksChanges(), repository.readMany([FILE]), repository.versions(FILE)]) {
    await assert.rejects(call, failsWith('response'));
  }
});

// ---- privileges (§5)

test('privileges: the missing one is named', async () => {
  const options = { users: { NOPRIV: 'secret' } };
  await withRepository(options, async ({ session, repository }) => {
    await session.open();
    await assert.rejects(repository.list(''), failsWith('not-found', /REPO\.READ/));
    await assert.rejects(repository.write(FILE, 'x'), (error) => failsWith('privilege', /REPO\.EDIT_NATIVE_OBJECTS on the package unit\./)(error) && (error as RestError).package === 'unit');
    await assert.rejects(repository.createPackage('new'), failsWith('privilege', /REPO\.MAINTAIN_NATIVE_PACKAGES on the root of the repository/));
  }, 'NOPRIV');
});

test('privileges: a system privilege has no package', async () => {
  const body = { CheckResult: { error_code: 555, error_msg: "User 'X' has no authorization, privilege: 'REPO.MODIFY_CHANGE'!" } };
  const repository = new Repository({ request: async () => ({ status: 555, headers: {}, body: Buffer.from(JSON.stringify(body)) }) });
  await assert.rejects(repository.activate([FILE]), (error) => failsWith('privilege', /the privilege REPO\.MODIFY_CHANGE\. Ask/)(error) && (error as RestError).package === undefined);
});

// ---- opening for a connection (connections.md §3.5)

const connectionTo = (url: string, more: object = {}): Connection => {
  const parsed = parseConnection({ name: 'DEV', host: 'localhost', port: 30015, user: 'TESTER', role: 'test', xsClassic: { url }, ...more });
  assert.ok(!('problem' in parsed), JSON.stringify(parsed));
  return parsed;
};
const failsAs =
  (kind: ConnectionError['kind'], message = /./) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof ConnectionError, String(error));
    assert.equal(error.kind, kind, `${error.message} ${String(error.cause)}`);
    assert.match(error.message, /^DEV, XS Classic: .+\. .+\.$/);
    assert.match(error.message, message);
    return true;
  };

test('opening: the user of the connection or another one logs in with its own password', async () => {
  const server = await repositoryServer({ users: { TESTER: 'a', XSC: 'b' } });
  const credentials = { password: 'a', xscPassword: 'b' };
  try {
    const { info, repository } = await openRepository(connectionTo(server.url), credentials);
    assert.equal(info.version, '1.2.3');
    assert.equal(await repository.tracksChanges(), false);
    const other = connectionTo(server.url, { xsClassic: { url: server.url, user: 'XSC' } });
    await openRepository(other, credentials);
    await assert.rejects(openRepository(other, { ...credentials, xscPassword: 'a' }), failsAs('xsc-login', /Enter the password again/));
    await assert.rejects(openRepository(connectionTo(server.url), { password: 'b' }), failsAs('xsc-login', /another database/));
    // a login that was cancelled fails with the reason
    const reason = new Error('cancelled');
    await assert.rejects(openRepository(connectionTo(server.url), credentials, AbortSignal.abort(reason)), (error) => error === reason);
  } finally {
    await server.close();
  }
  await assert.rejects(openRepository(connectionTo(server.url), credentials), failsAs('unreachable', new RegExp(`localhost:${server.port} cannot be reached`)));
});

test('opening: HTTPS checks the certificate, with the options of the connection', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-ca-'));
  const certificate = selfSigned('real.test');
  const caFile = path.join(dir, 'ca.pem');
  fs.writeFileSync(caFile, certificate.cert);
  const server = await repositoryServer({ certificate });
  const open = (tls: object, url = server.url) => openRepository(connectionTo(url, { tls }), { password: 'secret' });
  try {
    await assert.rejects(open({}), failsAs('certificate-untrusted'));
    await assert.rejects(open({ caFile }), failsAs('certificate-host', /not for localhost/));
    await open({ caFile, certificateHost: 'real.test' });
    await open({ validateCertificate: false });
    // the name counts for the host of the connection only
    await assert.rejects(open({ caFile, certificateHost: 'real.test' }, `https://127.0.0.1:${server.port}`), failsAs('certificate-host'));
    assert.equal(server.log.length, 2, 'no password went to a server without a checked certificate');
  } finally {
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('opening: a server that speaks something else', async () => {
  const plain = await repositoryServer({ missing: true });
  try {
    await assert.rejects(openRepository(connectionTo(plain.url), { password: 'secret' }), failsAs('xsc-missing'));
    await assert.rejects(openRepository(connectionTo(plain.url.replace('http:', 'https:')), { password: 'secret' }), failsAs('tls-unsupported', /Use http:\/\/ only/));
  } finally {
    await plain.close();
  }
});

test('opening: a server that refuses the user says which role it takes', async () => {
  const create = () => ({ request: async () => ({ status: 403, headers: {}, body: Buffer.from('<html></html>') }) });
  await assert.rejects(openRepository(connectionTo('https://dev.test'), { password: 'x' }, undefined, create), failsAs('xsc-response', /sap\.hana\.xs\.dt\.base::restapi/));
});

// ---- package of a workspace file (§7)

test('repository root: the setting names folders inside of the workspace folder', () => {
  const cases: [unknown, string[] | undefined][] = [
    ['src', ['src']], ['./src/db/', ['src', 'db']], ['src\\db', ['src', 'db']], ['.', []],
    ['', undefined], [' ', undefined], [undefined, undefined], [5, undefined], ['../x', undefined], ['/x', undefined], ['C:\\x', undefined],
  ];
  for (const [setting, folders] of cases) assert.deepEqual(packageRootFolders(setting), folders, String(setting));
});

test('repository root: the setting wins over the namespaces, which win over the workspace folder', () => {
  const root = 'mem://ws';
  const declaring = extractSchemaContent({ text: 'namespace demo.sales;\nentity C { key ID : Integer; };', languageId: 'hdbdd', file: `${root}/src/demo/sales/C.hdbdd`, root, path: 'src/demo/sales/C.hdbdd' });
  const guess = new SchemaIndex();
  assert.deepEqual(guess.repositoryPackage(root, ['src', 'demo']), { name: 'src.demo', from: 'folder' });
  assert.equal(guess.packageRoot(root), undefined);
  guess.set('c', declaring);
  assert.deepEqual(guess.repositoryPackage(root, ['src', 'demo']), { name: 'demo', from: 'namespaces' });
  assert.deepEqual(guess.packageRoot(root), ['src']);
  const set = new SchemaIndex(new Map([[root, ['src', 'demo']]]));
  set.set('c', declaring);
  assert.deepEqual(set.repositoryPackage(root, ['src', 'demo', 'sales']), { name: 'sales', from: 'setting' });
  assert.equal(set.packageOfFolder(root, ['src', 'demo', 'sales']), 'sales');
  assert.deepEqual(set.packageRoot(root), ['src', 'demo']);
  // outside of the root there is no package; names for completion keep the whole path
  assert.equal(set.repositoryPackage(root, ['docs', 'demo', 'x']), undefined);
  assert.equal(set.packageOfFolder(root, ['docs', 'demo', 'x']), 'docs.demo.x');
});
