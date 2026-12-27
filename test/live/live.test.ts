/**
 * The live access against a SAP HANA system (`docs/specs/connectivity/live-access.md` §6). Run with
 * `npm run test:live`. Each test is skipped while the variables that it needs are missing.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import type { HttpClient } from '../../src/connectivity/http';
import { readDatabaseInfo } from '../../src/connectivity/database-info';
import { readContainerStatus } from '../../src/connectivity/hdi-container';
import { connectHdb } from '../../src/connectivity/hdb-driver';
import { createHttpClient } from '../../src/connectivity/node-http';
import { Repository } from '../../src/connectivity/repository';
import { packagePath } from '../../src/connectivity/repository-names';
import { RestError } from '../../src/connectivity/rest-error';
import { REST_INFO_PATH } from '../../src/connectivity/rest-info';
import { RestSession } from '../../src/connectivity/rest-session';
import { delimited, SqlError, type SqlConnection } from '../../src/connectivity/sql';
import { REPO_ROOT } from '../helpers/conformance';
import { readLiveSettings, type LiveSettings, type Login } from './settings';
import { SQL_PROBES, type Answer } from './sql-probes';

const envFile = path.join(REPO_ROOT, '.env.live');
// variables that are set already win over the file
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const settings = readLiveSettings(process.env);
const ca = settings.caFile === undefined ? undefined : fs.readFileSync(settings.caFile, 'utf8');

const NAMES = {
  sql: 'HANA_TEST_HOST and HANA_TEST_PORT',
  xscUrl: 'HANA_TEST_XSC_URL',
  xscPackage: 'HANA_TEST_XSC_PACKAGE',
  container: 'HANA_TEST_HDI_CONTAINER',
  developer: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  xscUser: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  hdiUser: 'HANA_TEST_USER and HANA_TEST_PASSWORD',
  unprivileged: 'HANA_TEST_NOPRIV_USER and HANA_TEST_NOPRIV_PASSWORD',
  probes: 'HANA_TEST_PROBES=true',
} as const satisfies Partial<Record<keyof LiveSettings, string>>;

/** The reason to skip a test, or `false` when all of `needed` is set. */
const missing = (...needed: (keyof typeof NAMES)[]): string | false => {
  const names = needed.filter((key) => settings[key] === undefined).map((key) => NAMES[key]);
  return names.length > 0 && `not set: ${names.join(', ')}`;
};

/** One session per user, also after a failed login: a repeated one would lock the user. */
const sessions = new Map<string, Promise<SqlConnection>>();
const session = (login: Login): Promise<SqlConnection> => {
  let open = sessions.get(login.user);
  if (!open) sessions.set(login.user, (open = connectHdb({ ...settings.sql!, ...login, tls: settings.sql!.tls && { ca } })));
  return open;
};

after(async () => {
  for (const open of sessions.values()) await open.then((connection) => connection.close(), () => undefined);
});

const restClient = (login: Login) => createHttpClient({ url: settings.xscUrl!, ...login, ca });
/** One session of the REST API per user, for the same reason. */
const restSessions = new Map<string, RestSession>();
const restSession = (login: Login): RestSession => {
  let open = restSessions.get(login.user);
  if (!open) restSessions.set(login.user, (open = new RestSession(restClient(login))));
  return open;
};

test('live: the database gives its version', { skip: missing('sql', 'developer') }, async (t) => {
  const info = await readDatabaseInfo(await session(settings.developer!));
  assert.match(info.version, /^\d+(\.\d+)+/);
  t.diagnostic(`SAP HANA ${info.version}`);
});

test('live: the REST Info API gives the version of the delivery unit', { skip: missing('xscUrl', 'xscUser') }, async (t) => {
  const info = await restSession(settings.xscUser!).open();
  assert.match(info.version, /^\d+(\.\d+)*$/);
  assert.ok(info.commands.includes(REST_INFO_PATH));
  t.diagnostic(`HANA_DT_BASE ${info.version}`);
});

test('live: the API of the HDI container answers', { skip: missing('sql', 'container', 'hdiUser') }, async (t) => {
  const status = await readContainerStatus(await session(settings.hdiUser!), settings.container!);
  assert.match(status.requestId, /^\d+$/);
  t.diagnostic(`changed files in the container: ${status.files.length}`);
});

test('live: the REST Info API refuses an unknown user', { skip: missing('xscUrl') }, async (t) => {
  // a name that no system has: a wrong password for a real user could lock that user
  const unknown = { user: 'VSC_LIVE_TEST_NO_SUCH_USER', password: 'none' };
  await assert.rejects(restSession(unknown).open(), (error) => {
    assert.ok(error instanceof RestError, String(error));
    assert.equal(error.reason, 'login', error.message);
    t.diagnostic(`refused as "${error.reason}" with HTTP ${error.status}`);
    return true;
  });
});

test('live: the REST Info API does not check the role of the user', { skip: missing('xscUrl', 'unprivileged') }, async () => {
  const info = await restSession(settings.unprivileged!).open();
  assert.ok(info.commands.includes(REST_INFO_PATH));
});

test('live: the HDI container refuses a user without privileges', { skip: missing('sql', 'container', 'unprivileged') }, async (t) => {
  // the login has to work, so that its failure does not count as the refusal
  const connection = await session(settings.unprivileged!);
  await assert.rejects(readContainerStatus(connection, settings.container!), (error) => {
    assert.ok(error instanceof SqlError, String(error));
    t.diagnostic(`refused with SQL error ${error.code}`);
    return true;
  });
});

const refusedAs =
  (reason: RestError['reason'], message = /./) =>
  (error: unknown): boolean => {
    assert.ok(error instanceof RestError, String(error));
    assert.equal(error.reason, reason, error.message);
    assert.match(error.message, message);
    return true;
  };

test('live: the repository says which privilege is missing', { skip: missing('xscUrl', 'unprivileged') }, async () => {
  const repository = new Repository(restSession(settings.unprivileged!));
  await assert.rejects(repository.list(''), refusedAs('not-found'));
  await assert.rejects(repository.createPackage('vsc_live_test_not_allowed'), refusedAs('privilege', /REPO\.MAINTAIN_NATIVE_PACKAGES on the root/));
});

test('live: the repository keeps, versions and activates files', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async (t) => {
  // the cookies can be spoiled, as if the session had expired
  let expired = false;
  let logins = 0;
  const client = restClient(settings.xscUser!);
  const counting: HttpClient = {
    request: (request) => {
      if (request.path === REST_INFO_PATH) logins++;
      const headers = expired && request.headers?.Cookie ? { ...request.headers, Cookie: request.headers.Cookie.replace(/=[^;]*/g, '=0') } : request.headers;
      if (request.headers?.Cookie) expired = false;
      return client.request({ ...request, headers });
    },
  };
  const session = new RestSession(counting);
  const repository = new Repository(session);
  const top = `${settings.xscPackage}.t${randomBytes(6).toString('hex')}`;
  const deep = `${top}.with-dash.UPPER_1`;
  const at = (name: string) => ({ package: deep, name });
  assert.equal(await repository.createPackage(settings.xscPackage!), false);
  try {
    assert.equal(await repository.createPackage(deep), true);
    assert.equal(await repository.createPackage(deep), false);

    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const contents: [string, Uint8Array | string, Uint8Array | string][] = [
      ['text.txt', 'ä€日😀\n', 'ä€日😀\n'],
      ['lines.txt', 'a\r\nb\rc\r\n', 'a\nb\rc\n'],
      ['binary.png', Buffer.concat([bytes, Buffer.from('\r\n--\r\n')]), Buffer.concat([bytes, Buffer.from('\r\n--\r\n')])],
      ['empty.txt', '', ''],
      [".hidden", 'x', 'x'],
      ["ü日 #x%+;=@,!'(~)^[]{}$.two.txt", 'x', 'x'],
    ];
    for (const [name, content, stored] of contents) {
      await repository.write(at(name), content);
      assert.deepEqual((await repository.read(at(name))).content, Buffer.from(stored), name);
    }

    // versions
    const file = at('good.xsjs');
    const first = await repository.write(file, 'var a = 1;\n');
    assert.equal(first.active, false);
    assert.deepEqual(await repository.check([file]), { ok: true, findings: [] });
    assert.equal((await repository.read(file)).active, false, 'a check activates nothing');
    assert.deepEqual(await repository.activate([file]), { ok: true, findings: [] });
    const active = await repository.read(file);
    assert.equal(active.active, true);
    const second = await repository.write(file, 'var a = 2;\n', active.etag);
    await assert.rejects(repository.write(file, 'var a = 3;\n', active.etag), refusedAs('changed'));
    assert.equal((await repository.read(file, 'active')).content.toString(), 'var a = 1;\n');
    const listed = (await repository.list(top, 3)).files;
    assert.deepEqual(listed.map((f) => f.name).sort(), [...contents.map(([name]) => name), 'good.xsjs'].sort());
    assert.equal(listed.find((f) => f.name === 'good.xsjs')?.etag, second.etag);

    // several errors in one answer, and nothing is activated
    const [one, two] = [at('bad1.xsjs'), at('bad2.xsjs')];
    await repository.write(one, 'function (');
    await repository.write(two, 'var x = ;');
    const result = await repository.activate([one, two, file]);
    assert.equal(result.ok, false);
    assert.deepEqual(result.findings.map((f) => `${f.file?.package} ${f.file?.name}`), [one, two].map((f) => `${f.package} ${f.name}`));
    assert.equal((await repository.read(file, 'active')).content.toString(), 'var a = 1;\n');

    // an expired session
    for (const change of [true, false]) {
      const before = logins;
      expired = true;
      if (change) await repository.write(at('text.txt'), 'later');
      else await repository.read(at('text.txt'));
      await repository.write(at('text.txt'), 'last');
      assert.equal(logins, before + 1, change ? 'after a change' : 'after a read');
    }

    // a deletion is inactive first
    await repository.delete(file, { activate: false });
    await assert.rejects(repository.read(file), refusedAs('not-found'));
    assert.equal((await repository.read(file, 'active')).active, true);
    t.diagnostic(`change tracking: ${await repository.tracksChanges()}`);
  } finally {
    // the package has a random name and was made above
    const response = await session.request({ method: 'DELETE', path: packagePath(top), headers: { SapBackPack: JSON.stringify({ ForceDelete: true }) } });
    assert.equal(response.status, 204, response.body.toString());
  }
  assert.ok(!(await repository.list(settings.xscPackage!)).packages.includes(top), 'the package is gone');
});

// ---- probes (§6.1) ---------------------------------------------------------------------------------------------------

/** The objects of the probes. Each view, routine and trigger is dropped before the tables that it reads. */
const PROBE_OBJECTS = [
  ['TRIGGER', 'SYS.TRIGGERS', 'TRIGGER_NAME'],
  ['VIEW', 'SYS.VIEWS', 'VIEW_NAME'],
  ['PROCEDURE', 'SYS.PROCEDURES', 'PROCEDURE_NAME'],
  ['FUNCTION', 'SYS.FUNCTIONS', 'FUNCTION_NAME'],
  ['TABLE', 'SYS.TABLES', 'TABLE_NAME'],
] as const;

/** Drops what the probes created: the objects whose names start with `prefix`, in the schema of the user. */
async function dropProbeObjects(connection: SqlConnection, prefix: string): Promise<void> {
  for (const [kind, view, column] of PROBE_OBJECTS) {
    const rows = await connection.query(`SELECT SCHEMA_NAME, ${column} AS NAME FROM ${view} WHERE SCHEMA_NAME = CURRENT_SCHEMA AND LEFT(${column}, ${prefix.length}) = '${prefix}'`);
    for (const { SCHEMA_NAME, NAME } of rows) await connection.query(`DROP ${kind} ${delimited(String(SCHEMA_NAME))}.${delimited(String(NAME))}`);
  }
}

for (const { name, spec, statements } of SQL_PROBES) {
  test(`live: probe: ${name}`, { skip: missing('sql', 'developer', 'probes') }, async () => {
    const connection = await session(settings.developer!);
    const prefix = `PROBE_${randomBytes(4).toString('hex').toUpperCase()}_`;
    const answers: [string, Answer][] = [];
    try {
      for (const [sql, expected] of statements) {
        const answer = await connection.query(sql.replace(/@(?=[A-Z])/g, prefix)).then(
          (rows): Answer => (expected === 'ok' ? 'ok' : rows.map((row) => ({ ...row }))),
          (error: unknown): Answer => {
            if (error instanceof SqlError) return error.code;
            throw error;
          }
        );
        answers.push([sql, answer]);
      }
    } finally {
      await dropProbeObjects(connection, prefix);
    }
    assert.deepEqual(answers, statements.map(([sql, expected]) => [sql, expected]), `This system answers otherwise than ${spec} says`);
  });
}
