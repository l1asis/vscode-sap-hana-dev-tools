/** The access to a SAP HANA system, with stand-ins (`docs/specs/connectivity/live-access.md`). No test needs a system. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as path from 'node:path';
import { readDatabaseInfo } from '../src/connectivity/database-info';
import { HdiError, readContainerStatus } from '../src/connectivity/hdi-container';
import { openSession, type HdbClient } from '../src/connectivity/hdb-driver';
import { createHttpClient } from '../src/connectivity/node-http';
import { RestError, type RestFailure } from '../src/connectivity/rest-error';
import { restApiInfoOf, REST_INFO_PATH, type RestApiInfo } from '../src/connectivity/rest-info';
import { BatchError, isLargeValue, SqlError } from '../src/connectivity/sql';
import { REPO_ROOT } from './helpers/conformance';
import { fakeResult } from './helpers/hdb-client';
import { standInHttp, standInSql, type HttpReply } from './helpers/live-stand-ins';
import { readLiveSettings } from './live/settings';

// ---- database (§2)

test('database info: reads the row of M_DATABASE', async () => {
  const sql = standInSql([{ match: /FROM SYS\.M_DATABASE$/, rows: [{ SYSTEM_ID: 'TST', DATABASE_NAME: 'UNIT', VERSION: '9.10.011.12' }] }]);
  assert.deepEqual(await readDatabaseInfo(sql), { systemId: 'TST', databaseName: 'UNIT', version: '9.10.011.12' });
  assert.equal(sql.statements.length, 1);
});

test('database info: no row is an error, and an error of the database keeps its code', async () => {
  await assert.rejects(readDatabaseInfo(standInSql([{ match: /M_DATABASE/, rows: [] }])), /no row/);
  const refused = standInSql([{ match: /M_DATABASE/, error: new SqlError(258, 'refused by the stand-in') }]);
  await assert.rejects(readDatabaseInfo(refused), (e) => e instanceof SqlError && e.code === 258);
});

// ---- REST Info API (§3)

const INFO = { DeliveryUnit: { name: 'HANA_DT_BASE', version: '7', version_sp: '8', version_patch: '9' }, Commands: [REST_INFO_PATH, '/made/up'] };
const infoReply = (reply: Partial<HttpReply>) => standInHttp([{ path: REST_INFO_PATH, ...reply }]);
const readInfo = async (reply: Partial<HttpReply>): Promise<RestApiInfo> => restApiInfoOf(await infoReply(reply).request({ method: 'GET', path: REST_INFO_PATH }));

test('REST info: reads the version and the commands', async () => {
  assert.deepEqual(await readInfo({ body: JSON.stringify(INFO) }), { version: '7.8.9', commands: [REST_INFO_PATH, '/made/up'] });
});

test('REST info: each failure has its reason', async () => {
  const cases: [Partial<HttpReply>, RestFailure][] = [
    [{ status: 401 }, 'login'],
    [{ status: 303, headers: { location: '/login' } }, 'login'],
    [{ status: 200, headers: { 'x-sap-login-page': '/login' }, body: '<html></html>' }, 'login'],
    [{ status: 403 }, 'privilege'],
    [{ status: 404 }, 'missing'],
    [{ status: 404, body: '{"Message": "made up"}' }, 'missing'],
    [{ status: 500 }, 'response'],
    [{ status: 200, body: '<html></html>' }, 'response'],
    [{ status: 200, body: 'null' }, 'response'],
    [{ status: 200, body: JSON.stringify({ DeliveryUnit: { name: 'OTHER' } }) }, 'response'],
  ];
  for (const [reply, reason] of cases) {
    await assert.rejects(
      readInfo(reply),
      (e) => e instanceof RestError && e.reason === reason && e.status === reply.status,
      JSON.stringify(reply),
    );
  }
});

// ---- HDI container (§4)

const hdiReply = (returnCode: number, messages: Record<string, unknown>[] = [], files: Record<string, unknown>[] = []) =>
  standInSql([{ match: /^CALL .*"STATUS"\(/, result: { output: { RETURN_CODE: returnCode, REQUEST_ID: '9007199254740993' }, tables: [messages, files] } }]);

test('HDI status: returns the changed files and the messages', async () => {
  const sql = hdiReply(
    1,
    [{ SEVERITY: 'WARNING', MESSAGE_CODE: 42, MESSAGE: 'made up', PATH: 'src/a.hdbtable', LOCATION: '3:7' }],
    [{ PATH: 'src/a.hdbtable', STATUS: 'M' }],
  );
  assert.deepEqual(await readContainerStatus(sql, 'UNIT'), {
    requestId: '9007199254740993',
    messages: [{ severity: 'WARNING', code: '42', message: 'made up', path: 'src/a.hdbtable', location: '3:7', level: 0, type: '' }],
    files: [{ path: 'src/a.hdbtable', status: 'M' }],
  });
  assert.deepEqual(sql.statements, ['CALL "UNIT#DI"."STATUS"(_SYS_DI.T_NO_FILESFOLDERS, _SYS_DI.T_NO_PARAMETERS, ?, ?, ?, ?)']);
});

test('HDI status: the container name cannot leave its quotes', async () => {
  const sql = hdiReply(0);
  await readContainerStatus(sql, 'A"."B');
  assert.match(sql.statements[0], /^CALL "A""\.""B#DI"\."STATUS"\(/);
});

test('HDI status: a negative return code is an error with its messages', async () => {
  const messages = [
    { SEVERITY: 'INFO', MESSAGE: 'first', PATH: null },
    { SEVERITY: 'ERROR', MESSAGE: 'second', PATH: null },
  ];
  await assert.rejects(readContainerStatus(hdiReply(-1, messages), 'UNIT'), (e) => {
    assert.ok(e instanceof HdiError);
    assert.deepEqual([e.returnCode, e.message, e.messages.length, e.messages[0].path], [-1, 'second', 2, '']);
    return true;
  });
  // -2 comes without messages, and a call without a return code did not succeed
  await assert.rejects(readContainerStatus(hdiReply(-2), 'UNIT'), /return code -2/);
  const nothing = standInSql([{ match: /^CALL/, result: { output: {}, tables: [] } }]);
  await assert.rejects(readContainerStatus(nothing, 'UNIT'), HdiError);
});

// ---- stand-ins (§7)

test('stand-ins: an unexpected statement or request fails, and so does a closed connection', async () => {
  const sql = standInSql([{ match: /DUMMY/, rows: [] }]);
  await assert.rejects(sql.query('SELECT 1 FROM OTHER'), /no rows for: SELECT 1 FROM OTHER/);
  await assert.rejects(sql.call('CALL DUMMY()'), /no result/);
  await sql.close();
  assert.equal(sql.closed, true);
  await assert.rejects(sql.query('SELECT * FROM DUMMY'), /closed/);
  await assert.rejects(infoReply({}).request({ method: 'PUT', path: REST_INFO_PATH }), /no reply for: PUT/);
});

// ---- HTTP client (§1.1), against a server on this computer

const withServer = async (listener: http.RequestListener, run: (url: string) => Promise<void>): Promise<void> => {
  const server = http.createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
};
const LOGIN = { user: 'UNIT', password: 'pä:ss' };

test('HTTP client: sends credentials, path, headers and body, and returns any status', async () => {
  await withServer(
    (request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk: string) => (body += chunk));
      request.on('end', () => {
        const { method, url, headers } = request;
        response.writeHead(409, { 'X-Made-Up': 'yes' });
        response.end(JSON.stringify([method, url, headers.authorization, headers['orion-version'], headers['content-length'], body]));
      });
    },
    async (url) => {
      const client = createHttpClient({ url: `${url}/base/`, ...LOGIN });
      const response = await client.request({ method: 'PUT', path: '/a?b=c', headers: { 'Orion-Version': '1.0' }, body: 'ü' });
      assert.equal(response.status, 409);
      assert.equal(response.headers['x-made-up'], 'yes');
      const authorization = `Basic ${Buffer.from('UNIT:pä:ss').toString('base64')}`;
      assert.deepEqual(JSON.parse(response.body.toString()), ['PUT', '/base/a?b=c', authorization, '1.0', '2', 'ü']);
    },
  );
});

test('HTTP client: does not follow a redirect', async () => {
  let requests = 0;
  await withServer(
    (_request, response) => {
      requests++;
      response.writeHead(302, { location: '/login' }).end();
    },
    async (url) => assert.equal((await createHttpClient({ url, ...LOGIN }).request({ method: 'GET', path: '/' })).status, 302),
  );
  assert.equal(requests, 1);
});

test('HTTP client: a request without a complete response rejects', async () => {
  await withServer(
    () => undefined,
    (url) => assert.rejects(createHttpClient({ url, ...LOGIN, timeout: 50 }).request({ method: 'GET', path: '/' }), /No response within 0\.05 seconds/),
  );
  await withServer(
    (_request, response) => {
      response.writeHead(200, { 'content-length': '10' });
      response.write('half', () => response.destroy());
    },
    (url) => assert.rejects(createHttpClient({ url, ...LOGIN, timeout: 5000 }).request({ method: 'GET', path: '/' }), /aborted/),
  );
});

test('HTTP client: refuses addresses that could leak the credentials', async () => {
  assert.throws(() => createHttpClient({ url: 'http://a:b@host.test', ...LOGIN }), /must not contain/);
  assert.throws(() => createHttpClient({ url: 'ftp://host.test', ...LOGIN }), /http:/);
  await assert.rejects(createHttpClient({ url: 'http://host.test', ...LOGIN }).request({ method: 'GET', path: '@other.test/' }), /slash/);
});

// ---- SQL driver (§1.2)

const PARAMETERS = [
  { name: 'A', dataType: 3, length: 10, fraction: 0, ioType: 1 },
  { name: 'B', dataType: 11, length: 5, fraction: 0, ioType: 2 },
  { name: 'C', dataType: 26, length: 0, fraction: 0, ioType: 4 },
];

/** A client with the callbacks of the driver. `replies` holds the arguments of the callback of each statement. */
const fakeClient = (replies: Readonly<Record<string, unknown[]>>, connectError?: unknown) => {
  const log: string[] = [];
  const reply = (sql: string, callback: (...args: any[]) => void) => callback(...(replies[sql] ?? [new Error(`unexpected: ${sql}`)]));
  const client: HdbClient = {
    on: (event) => log.push(`on ${event}`),
    setAutoCommit: (on) => log.push(`auto-commit ${on}`),
    _connection: { _transaction: { kind: 'none' } },
    connect: (callback) => (log.push('connect'), callback(connectError)),
    exec: (sql, callback) => (log.push('exec'), reply(sql, callback)),
    execute: (sql, options, callback) => (log.push(`execute ${JSON.stringify(options)}`), reply(sql, callback)),
    prepare: (sql, callback) => {
      log.push('prepare');
      callback(null, {
        parameterMetadata: PARAMETERS,
        exec: (values, done) => (log.push(`run ${JSON.stringify(values)}`), reply(sql, done)),
        execute: (values, _options, done) => (log.push(`run ${JSON.stringify(values)}`), reply(sql, done)),
        drop: (done) => (log.push('drop'), done(null)),
      });
    },
    setClientInfo: () => undefined,
    disconnect: (callback) => (log.push('disconnect'), callback(null)),
    end: () => log.push('end'),
    destroy: (error) => log.push(`destroy ${error.message}`),
  };
  return { client, log };
};

test('hdb: runs statements directly, with parameters and as calls', async () => {
  const { client, log } = fakeClient({ q: [null, [{ A: 1 }]], p: [null, [{ A: 2 }]], c: [null, { R: 0 }, [{ B: 1 }], []] });
  const connection = await openSession(client);
  assert.deepEqual(await connection.query('q'), [{ A: 1 }]);
  assert.deepEqual(await connection.query('p', [5]), [{ A: 2 }]);
  assert.deepEqual(await connection.call('c'), { output: { R: 0 }, tables: [[{ B: 1 }], []] });
  await connection.close();
  assert.deepEqual(log, ['on error', 'connect', 'on close', 'exec', 'prepare', 'run [5]', 'drop', 'prepare', 'run []', 'drop', 'disconnect', 'end']);
});

test('hdb: a batch names the rows that the database refused, and the driver gets its own function back', async () => {
  const refused = Object.assign(new Error('not unique'), { code: 301 });
  const failing = async (affected: unknown, rows: readonly (readonly unknown[])[]): Promise<readonly number[] | undefined> => {
    const { client, log } = fakeClient({});
    const receive = (_buffer: unknown, _socket: unknown, done: (error: unknown, reply: unknown) => void): void => done(refused, { rowsAffected: affected });
    client._connection.receive = receive as (...given: unknown[]) => unknown;
    const prepare = client.prepare;
    client.prepare = (sql, callback) => prepare(sql, (error, statement) => callback(error, { ...statement, exec: (_values, done) => void client._connection.receive!('buffer', 'socket', (e: unknown) => done(e)) }));
    const session = await openSession(client);
    const batch = await session.prepare('i');
    const error = await batch.run(rows).then(() => assert.fail('it did not fail'), (e: unknown) => e);
    batch.close();
    assert.ok(error instanceof BatchError && error.code === 301 && error.message === 'not unique');
    assert.equal(client._connection.receive, receive);
    assert.equal(log.at(-1), 'drop');
    return error.rows;
  };
  assert.deepEqual(await failing([1, -3, 1, -3], [[1], [2], [3], [4]]), [1, 3]);
  assert.deepEqual(await failing(undefined, [[1]]), [0]);
  // the reply is only about the last of several requests
  assert.equal(await failing([1, -3], [[1], [2], [3]]), undefined);
  const { client, log } = fakeClient({ i: [null, [1, 1]] });
  await (await (await openSession(client)).prepare('i')).run([[1], [2]]);
  assert.equal(log.at(-1), 'run [[1],[2]]');
});

test('hdb: an error of the database becomes a SqlError, and the statement is dropped', async () => {
  const refused = Object.assign(new Error('refused'), { code: 258 });
  const { client, log } = fakeClient({ c: [refused] });
  const connection = await openSession(client);
  await assert.rejects(connection.call('c'), (e) => e instanceof SqlError && e.code === 258 && e.message === 'refused');
  assert.equal(log.at(-1), 'drop');
});

test('hdb: a session with a statement that waits is closed at once', async () => {
  const { client, log } = fakeClient({});
  client.exec = () => undefined;
  const connection = await openSession(client);
  void connection.query('waits');
  await connection.close();
  assert.deepEqual(log, ['on error', 'connect', 'on close', 'destroy Connection closed']);
});

test('hdb: what waits for an answer fails when the session ends, also when the driver forgets it', async () => {
  const { client } = fakeClient({});
  let end = (): void => undefined;
  client.on = (event, listener) => void (event === 'close' && (end = () => listener(false)));
  client.exec = () => undefined;
  const connection = await openSession(client);
  const waiting = [connection.query('one'), connection.query('two')];
  assert.equal(connection.busy, true);
  end();
  for (const one of waiting) await assert.rejects(one, (e: Error & { code?: string }) => e.message === 'Connection closed' && e.code === 'EHDBCLOSE');
  assert.equal(connection.busy, false);
});

test('hdb: the driver sends nothing in a session that ended, and says so instead of throwing', async () => {
  // it packs the rows of a batch in several steps, and nobody can catch what it throws between them. Its parts are private: an update that moves them has to fail here
  const { createClient } = require('hdb') as { createClient(options: object): HdbClient };
  const client = createClient({ host: 'unit.test', port: 30015 });
  client.connect = (callback) => callback(null);
  const connection = client._connection as HdbClient['_connection'] & { _cleanup(): void };
  const before = connection.send;
  assert.equal(typeof before, 'function');
  await openSession(client);
  assert.notEqual(connection.send, before);
  connection._cleanup();
  assert.equal(connection.readyState, 'closed');
  const errors: unknown[] = [];
  connection.send!({}, (error) => errors.push(error));
  assert.deepEqual(errors.map(String), ['Error: Connection closed']);
});

/** A LOB of the driver with `parts`, of which the first came with the row. */
class FakeLob extends EventEmitter {
  readonly type = 3;
  readonly locatorId = Buffer.from('id');
  finished = false;
  private at = 0;
  private paused = true;
  constructor(private readonly parts: readonly string[], private readonly fails?: Error) {
    super();
  }
  get length(): number {
    return this.parts.join('').length;
  }
  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
    while (!this.paused && this.at < this.parts.length) {
      const part = this.parts[this.at++];
      this.finished = this.at === this.parts.length;
      this.emit('data', Buffer.from(part));
    }
    if (this.paused) return;
    if (this.fails) this.emit('error', this.fails);
    else this.emit('end');
  }
}

test('hdb: a statement gives its affected rows, or its results page by page', async () => {
  const { client, log } = fakeClient({ change: [null, 3], none: [null, undefined], query: [null, fakeResult(['A', 'A'], 2500, (i) => [i, -i])], empty: [null, fakeResult(['A'], 0, () => [])] });
  const connection = await openSession(client);
  assert.deepEqual(await connection.execute('change'), { affected: 3, results: [] });
  assert.deepEqual(await connection.execute('none'), { results: [] });
  assert.ok(log.includes('execute {"rowsAsArray":true}'));
  const { results: [set] } = (await connection.execute('query'))!;
  assert.deepEqual(set.columns.map(({ name }) => name), ['A', 'A']);
  const pages = [await set.next(), await set.next(), await set.next()];
  assert.deepEqual(pages.map(({ rows, more }) => [rows.length, more]), [[1000, true], [1000, true], [500, false]]);
  assert.deepEqual(pages[1].rows[0], [1000, -1000]);
  assert.deepEqual(await (await connection.execute('empty'))!.results[0].next(), { rows: [], more: false });
});

test('hdb: a statement with parameters gets its values once their types are known', async () => {
  const { client, log } = fakeClient({ call: [null, { B: 'b', C: new FakeLob(['x'.repeat(900), 'y'.repeat(900)]) }, fakeResult(['X'], 1, () => [1])], stopped: [null, 1] });
  const connection = await openSession(client);
  const execution = (await connection.execute('call', async (parameters) => {
    assert.deepEqual(parameters.map(({ name, type }) => [name, type.code]), [['A', 3], ['B', 11]]);
    return [1, 'in'];
  }))!;
  const { columns, row: [b, c] } = execution.output!;
  assert.deepEqual([columns.map(({ name }) => name), b, execution.results.length], [['B', 'C'], 'b', 1]);
  assert.ok(isLargeValue(c) && !c.complete && c.start.length === 1000);
  assert.deepEqual([(await c.read(1)).bytes.length, (await c.read(1)).complete], [1800, true]);
  // a dropped statement would end its results
  assert.equal(log.includes('drop'), false);
  await execution.results[0].close();
  assert.equal(log.at(-1), 'drop');
  // without values nothing runs
  const runs = log.length;
  assert.equal(await connection.execute('stopped', async () => undefined), undefined);
  assert.deepEqual(log.slice(runs), ['prepare', 'drop']);
});

test('hdb: a large value has its beginning, and the rest is read when it is needed', async () => {
  const sizes = new Set<number>();
  const set = fakeResult(['L'], 2, (i) => [new FakeLob(i ? ['all'] : ['begin', 'more', 'end'])], (_, { readSize }) => { sizes.add(readSize); return new FakeLob(['begin', 'more', 'end']); });
  const connection = await openSession(fakeClient({ query: [null, set] }).client);
  const { rows: [[large], [small]] } = await (await connection.execute('query'))!.results[0].next();
  assert.ok(isLargeValue(large) && isLargeValue(small));
  assert.deepEqual([String(large.start), large.complete, String(small.start), small.complete], ['begin', false, 'all', true]);
  const read = async (limit: number): Promise<unknown[]> => [String((await large.read(limit)).bytes), (await large.read(limit)).complete];
  // never more than the limit, also when a part goes beyond it
  assert.deepEqual([await read(6), await read(11), await read(12), await read(100)], [['beginm', false], ['beginmoreen', false], ['beginmoreend', true], ['beginmoreend', true]]);
  // the beginning of a long value does not cost a large reply
  assert.deepEqual([...sizes], [6, 11, 12, 100]);
  sizes.clear();
  assert.equal(String((await small.read(1)).bytes), 'all');
  const parts: string[] = [];
  let isWriting = false;
  const write = async (part: Buffer): Promise<void> => {
    assert.equal(isWriting, false);
    isWriting = true;
    await new Promise(setImmediate);
    parts.push(String(part));
    isWriting = false;
  };
  await large.stream(write);
  await small.stream(write);
  assert.deepEqual(parts, ['begin', 'more', 'end', 'all']);
  // the driver would ask for about 200 KB at once
  await large.read(50 * 1024 * 1024);
  assert.deepEqual([...sizes], [4 * 1024 * 1024]);
  await assert.rejects(large.stream(async () => Promise.reject(new Error('disk full'))), /disk full/);
});

test('hdb: the session fails while a large value is read', async () => {
  const set = fakeResult(['L'], 1, () => [new FakeLob(['begin', 'more'])], () => new FakeLob(['begin'], Object.assign(new Error('gone'), { code: 2048 })));
  const connection = await openSession(fakeClient({ query: [null, set] }).client);
  const { rows: [[large]] } = await (await connection.execute('query'))!.results[0].next();
  assert.ok(isLargeValue(large));
  await assert.rejects(large.stream(async () => undefined), (e) => e instanceof SqlError && e.code === 2048);
});

test('hdb: wide rows end a page earlier, and none is lost', async () => {
  const text = 'x'.repeat(5000);
  const set = fakeResult(['N', ...Array(9).fill('T')], 1000, (i) => [i, ...Array(9).fill(text)]);
  const { results: [wide] } = (await (await openSession(fakeClient({ query: [null, set] }).client)).execute('query'))!;
  const pages: number[][] = [];
  for (let more = true; more; ) {
    const page = await wide.next();
    pages.push(page.rows.map(([n]) => n as number));
    ({ more } = page);
  }
  assert.deepEqual(pages.map(({ length }) => length), [200, 200, 200, 200, 200]);
  assert.deepEqual(pages.flat(), Array.from({ length: 1000 }, (_, i) => i));
});

test('hdb: the number of rows of a reply follows the size of the one before', async () => {
  const asked = async (columns: readonly number[], replies: readonly number[]): Promise<number[]> => {
    const sizes: number[] = [];
    let reply = (_: Buffer): void => undefined;
    const set = {
      ...fakeResult([], 0, () => []),
      metadata: columns.map((length) => ({ columnDisplayName: 'C', dataType: 11, length, fraction: 0 })),
      on: (_: string, listener: typeof reply) => void (reply = listener),
      setFetchSize: (rows: number) => sizes.push(rows),
    };
    await (await openSession(fakeClient({ query: [null, set] }).client)).execute('query');
    for (const kilobytes of replies) reply(Buffer.alloc(kilobytes * 1024));
    return sizes;
  };
  // small rows: up to what the protocol allows. The size of the first reply says nothing
  assert.deepEqual(await asked([10, 20], [1, 23, 92, 370, 800]), [1024, 4096, 16384, 32767, 32767]);
  // 50 full columns: fewer rows, and never more than fit into 128 MB
  const wide = Array<number>(50).fill(5000);
  assert.deepEqual(await asked(wide, [7800, 31_000, 1950]), [128, 16, 17]);
  assert.deepEqual((await asked(wide, [1, 1, 1, 1, 1])).at(-1), 537);
  // a LOB column has no length, or a very large one
  assert.deepEqual(await asked([0, 2 ** 31 - 1], []), [419]);
});

test('hdb: the plan of a statement has no result, and an error of the database keeps its code', async () => {
  const connection = await openSession(fakeClient({ plan: [new Error('Invalid or unsupported FunctionCode')], wrong: [Object.assign(new Error('refused'), { code: 257 })] }).client);
  assert.deepEqual(await connection.execute('plan'), { results: [] });
  await assert.rejects(connection.execute('wrong'), (e) => e instanceof SqlError && e.code === 257);
});

test('hdb: a failed login is tried once and ends the connection', async () => {
  const { client, log } = fakeClient({}, Object.assign(new Error('wrong'), { code: 10 }));
  await assert.rejects(openSession(client), (e) => e instanceof SqlError && e.code === 10);
  assert.deepEqual(log, ['on error', 'connect', 'end']);
});

// ---- settings of the live tests (§6)

test('live settings: nothing is set without variables, and an empty value counts as missing', () => {
  for (const env of [{}, { HANA_TEST_HOST: 'db.test', HANA_TEST_PORT: '', HANA_TEST_USER: '', HANA_TEST_PASSWORD: '' }]) {
    assert.ok(Object.values(readLiveSettings(env)).every((value) => value === undefined));
  }
});

test('live settings: TLS is on unless it is turned off, and the developer stands in for the other users', () => {
  const env = { HANA_TEST_HOST: 'db.test', HANA_TEST_PORT: '39015', HANA_TEST_USER: 'DEV', HANA_TEST_PASSWORD: 'one' };
  const settings = readLiveSettings(env);
  assert.deepEqual(settings.sql, { host: 'db.test', port: 39015, tls: true });
  assert.deepEqual([settings.xscUser, settings.hdiUser, settings.unprivileged], [settings.developer, settings.developer, undefined]);
  assert.equal(readLiveSettings({ ...env, HANA_TEST_TLS: 'False' }).sql?.tls, false);
  assert.equal(readLiveSettings({ ...env, HANA_TEST_TLS: '0' }).sql?.tls, true);
  const hdi = readLiveSettings({ ...env, HANA_TEST_HDI_USER: 'HDI', HANA_TEST_HDI_PASSWORD: 'two' });
  assert.deepEqual([hdi.hdiUser, hdi.xscUser], [{ user: 'HDI', password: 'two' }, hdi.developer]);
});

test('live settings: half a login and a wrong port are errors that show no value', () => {
  assert.throws(() => readLiveSettings({ HANA_TEST_XSC_PASSWORD: 'secret' }), (e) => e instanceof Error && /HANA_TEST_XSC_USER/.test(e.message) && !/secret/.test(e.message));
  assert.throws(() => readLiveSettings({ HANA_TEST_HOST: 'db.test', HANA_TEST_PORT: '39015x' }), /port number/);
});

// ---- offline and packaging

test('the live tests are not part of npm test, and the package has the driver with its licenses', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.match(pkg.scripts.test, / out\/test\/\*\.test\.js$/);
  assert.match(pkg.scripts['test:live'], / out\/test\/live\/\*\.test\.js$/);
  assert.ok(pkg.dependencies.hdb);

  const allowed = fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/);
  /** The packages that `name` needs, itself included. */
  const needed = (name: string): string[] => {
    const { dependencies = {}, optionalDependencies = {} } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'node_modules', name, 'package.json'), 'utf8'));
    return [name, ...Object.keys({ ...dependencies, ...optionalDependencies }).flatMap(needed)];
  };
  for (const name of needed('hdb')) {
    const lines = allowed.filter((line) => line.startsWith(`!node_modules/${name}/`));
    assert.ok(lines.includes(`!node_modules/${name}/package.json`), `${name} is not in .vscodeignore`);
    assert.ok(lines.some((line) => /LICENSE/.test(line)), `${name}: no license in .vscodeignore`);
  }
});
