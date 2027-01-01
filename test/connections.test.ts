/** The connections without VS Code (`docs/specs/connectivity/connections.md`): settings, secrets, failures and the choice per file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { activeConnection, statusOf } from '../src/connectivity/connection-choice';
import { groupsOf, nodeText } from '../src/connectivity/connection-node';
import { ConnectionError, failureOf, LoginTimeoutError, toConnectionError, type ConnectionFailure } from '../src/connectivity/connection-error';
import {
  addressOf,
  credentialKey,
  parseConnection,
  parseHost,
  parsePort,
  portOf,
  readConnections,
  serverOf,
  tlsWarning,
  toSetting,
  updatedSetting,
  usedKeys,
  xsClassicOf,
  type Connection,
} from '../src/connectivity/connection-settings';
import { CredentialStore, SECRET_KEY, type Secrets } from '../src/connectivity/credential-store';
import { connectHdb, type HdbOptions } from '../src/connectivity/hdb-driver';
import { openConnection } from '../src/connectivity/open-connection';
import { SqlError } from '../src/connectivity/sql';
import { standInSql } from './helpers/live-stand-ins';
import { REPO_ROOT } from './helpers/conformance';

const DEV = { name: 'DEV', host: 'dev.test', port: 30015, user: 'TESTER', role: 'development' };
const FULL = {
  name: 'QAS', host: 'qas.test', instanceNumber: '07', database: 'T1', user: 'TESTER', schema: 'S', role: 'test',
  tls: { validateCertificate: false, caFile: '/ca.pem', certificateHost: 'real.test' },
  proxy: { type: 'socks5', host: 'proxy.test', port: 1080, user: 'P' },
  xsClassic: { url: 'https://t1.test:4307', user: 'XSC' },
};
const connection = (raw: unknown): Connection => {
  const parsed = parseConnection(raw);
  assert.ok(!('problem' in parsed), JSON.stringify(parsed));
  return parsed;
};

// ---- settings (§1)

test('connections: an entry becomes a connection, with TLS on and the certificate checked by default', () => {
  assert.deepEqual(connection(DEV).tls, { enabled: true, validateCertificate: true });
  assert.equal(connection({ ...DEV, name: ' DEV ', database: '' }).name, 'DEV');
  assert.equal(connection({ ...DEV, database: '' }).database, undefined);
  assert.deepEqual(toSetting(connection({ ...DEV, xsClassic: { activateOnSave: false } })), { ...DEV, xsClassic: {} });
  for (const raw of [DEV, FULL, { ...DEV, xsClassic: {} }, { ...DEV, xsClassic: { activateOnSave: true } }]) assert.deepEqual(toSetting(connection(raw)), raw);
});

test('connections: an entry that breaks a rule gives the reason', () => {
  const cases: [unknown, RegExp][] = [
    ['DEV', /not an object/],
    [{ ...DEV, name: ' ' }, /"name" is missing/],
    [{ ...DEV, host: 5 }, /"host" must be a text/],
    [{ ...DEV, user: undefined }, /"user" is missing/],
    [{ ...DEV, role: undefined }, /"role" must be one of/],
    [{ ...DEV, role: 'prod' }, /"role" must be one of/],
    [{ ...DEV, port: undefined }, /"port" or "instanceNumber" is missing/],
    [{ ...DEV, instanceNumber: '00' }, /both/],
    [{ ...DEV, port: '30015' }, /"port" must be a number/],
    [{ ...DEV, port: 65536 }, /"port" must be a number/],
    [{ ...DEV, port: undefined, instanceNumber: 0 }, /two digits in quotes/],
    [{ ...DEV, tls: false }, /"tls" must be an object/],
    [{ ...DEV, tls: { validateCertificate: 'no' } }, /"tls\.validateCertificate" must be true or false/],
    [{ ...DEV, port: 443, tls: { enabled: false } }, /443 always uses TLS/],
    [{ ...DEV, proxy: { type: 'ftp' } }, /"proxy\.type"/],
    [{ ...DEV, proxy: { type: 'http', host: 'p.test' } }, /"proxy\.port"/],
    [{ ...DEV, xsClassic: true }, /"xsClassic" must be an object/],
    [{ ...DEV, xsClassic: { url: 'dev.test:4300' } }, /"xsClassic\.url" must start with https/],
    [{ ...DEV, xsClassic: { url: 'dev' } }, /"xsClassic\.url" must be an address/],
    [{ ...DEV, xsClassic: { url: 'https://a:b@dev.test' } }, /"xsClassic\.url" must not contain a user/],
    [{ ...DEV, xsClassic: { url: 'https://dev.test/?a' } }, /"xsClassic\.url" must not contain "\?"/],
    [{ ...DEV, xsClassic: { activateOnSave: 'yes' } }, /"xsClassic\.activateOnSave" must be true or false/],
    [{ ...DEV, port: 443, xsClassic: {} }, /"xsClassic\.url" is missing/],
  ];
  for (const [raw, problem] of cases) {
    const parsed = parseConnection(raw);
    assert.match('problem' in parsed ? parsed.problem : 'no problem', problem, JSON.stringify(raw));
  }
});

test('connections: the workspace hides the user connection of the same name, and counts only when it is trusted', () => {
  const lists = { user: [DEV, FULL, DEV, {}], workspace: [{ ...DEV, host: 'other.test' }] };
  const shown = (trusted: boolean): string[] => readConnections(lists, trusted).map((e) => `${e.place} ${e.index} ${e.label} ${e.connection?.host ?? e.problem}`);
  const invalid = ['user 2 DEV another entry has the same name', 'user 3 Entry 4 "name" is missing'];
  assert.deepEqual(shown(true), ['workspace 0 DEV other.test', 'user 1 QAS qas.test', ...invalid]);
  assert.deepEqual(shown(false), ['user 0 DEV dev.test', 'user 1 QAS qas.test', ...invalid]);
  assert.deepEqual(readConnections({ user: undefined, workspace: 'x' }, true), []);
});

test('connections: a changed entry keeps the keys that the extension does not know', () => {
  const before = { ...FULL, note: 'mine' };
  assert.deepEqual(updatedSetting(before, connection(DEV)), { ...DEV, note: 'mine' });
});

test('connections: the port follows from the instance number and the database', () => {
  assert.equal(portOf({ instanceNumber: '07' }), 30715);
  assert.equal(portOf({ instanceNumber: '07', database: 'T1' }), 30713);
  assert.equal(portOf({ port: 30041, database: 'T1' }), 30041);
  assert.equal(addressOf(connection(FULL)), 'qas.test:30713 / T1');
  assert.equal(addressOf(connection({ ...DEV, host: '::1' })), '[::1]:30015');
});

test('connections: the address of XS Classic follows from the host and the instance', () => {
  const access = (raw: object) => xsClassicOf(connection({ ...DEV, xsClassic: {}, ...raw }));
  assert.equal(xsClassicOf(connection(DEV)), undefined);
  assert.deepEqual(access({}), { url: 'https://dev.test:4300', user: 'TESTER', ownUser: false, host: 'dev.test', certificateHost: undefined });
  assert.equal(access({ port: 39041 })?.url, 'https://dev.test:4390');
  assert.equal(access({ port: undefined, instanceNumber: '07', host: '::1' })?.url, 'https://[::1]:4307');
  const own = access({ xsClassic: { url: ' http://XS.test:8000/base/ ', user: 'XSC' }, tls: { certificateHost: 'real.test' } });
  assert.deepEqual(own, { url: 'http://xs.test:8000/base', user: 'XSC', ownUser: true, host: 'xs.test', certificateHost: undefined });
  assert.equal(access({ host: 'DEV.test', tls: { certificateHost: 'real.test' } })?.certificateHost, 'real.test');
  assert.equal(access({ xsClassic: { user: 'TESTER' } })?.ownUser, false);
});

test('connections: XS Classic without encryption is a warning of its own', () => {
  const warning = (raw: object) => tlsWarning(connection({ ...DEV, ...raw }));
  const http = { xsClassic: { url: 'http://dev.test:8000' } };
  assert.equal(warning({ xsClassic: {} }), undefined);
  assert.equal(warning(http), 'XS Classic is not encrypted');
  assert.equal(warning({ ...http, tls: { enabled: false } }), 'not encrypted, XS Classic is not encrypted');
});

test('connections: typed hosts and ports', () => {
  assert.deepEqual(parseHost(' db.test '), { host: 'db.test' });
  assert.deepEqual(parseHost('db.test:443'), { host: 'db.test', port: 443 });
  assert.deepEqual(parseHost('[::1]:30015'), { host: '::1', port: 30015 });
  assert.deepEqual(parseHost('fe80::1'), { host: 'fe80::1' });
  for (const typed of ['', 'https://db.test', 'a b', 'db.test:', 'db.test:0', 'db.test:70000', 'db.test/x']) assert.equal(parseHost(typed), undefined, typed);
  assert.deepEqual(parsePort('00'), { instanceNumber: '00' });
  assert.deepEqual(parsePort('443'), { port: 443 });
  for (const typed of ['', '7', '70000', '3x15', '-443']) assert.equal(parsePort(typed), undefined, typed);
});

test('connections: the schema in package.json has the keys that are read, and marks a password', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const { items } = contributes.configuration.flatMap((g: { properties: object }) => Object.entries(g.properties)).find(([name]: [string]) => name === 'hanasql.connections')[1];
  assert.deepEqual(Object.keys(items.properties).sort(), [...Object.keys(FULL), 'port', 'hdi', 'binding'].sort());
  assert.deepEqual(Object.keys(items.properties.tls.properties).sort(), ['ca', 'caFile', 'certificateHost', 'enabled', 'validateCertificate']);
  assert.deepEqual(Object.keys(items.properties.proxy.properties).sort(), Object.keys(FULL.proxy).sort());
  assert.deepEqual(Object.keys(items.properties.xsClassic.properties).sort(), ['activateOnSave', ...Object.keys(FULL.xsClassic)].sort());
  assert.deepEqual([items.properties.hdi, items.properties.binding].map(({ properties }) => Object.keys(properties)), [['container', 'user'], ['file', 'service']]);
  for (const schema of [items, items.properties.tls, items.properties.proxy, items.properties.xsClassic, items.properties.hdi, items.properties.binding]) assert.equal(schema.additionalProperties, false);
});

// ---- secrets (§2)

const memory = (): Secrets & { value?: string } => ({
  value: undefined,
  async get() {
    return this.value;
  },
  async store(key, value) {
    assert.equal(key, SECRET_KEY);
    this.value = value;
  },
  async delete() {
    this.value = undefined;
  },
});

test('secrets: another host, user, proxy or TLS option gets no password, another name does', () => {
  const key = credentialKey(connection(DEV));
  assert.equal(credentialKey(connection({ ...DEV, name: 'X', role: 'productive', schema: 'S', host: 'DEV.test' })), key);
  const others = [
    { host: 'evil.test' }, { port: 30041 }, { user: 'tester' }, { database: 'T1' }, { tls: { enabled: false } }, { tls: { validateCertificate: false } },
    { tls: { caFile: '/x' } }, { tls: { certificateHost: 'evil.test' } }, { proxy: { type: 'http', host: 'evil.test', port: 80 } },
    { xsClassic: {} }, { xsClassic: { url: 'https://evil.test' } }, { xsClassic: { user: 'XSC' } },
  ];
  for (const other of others) assert.notEqual(credentialKey(connection({ ...DEV, ...other })), key, JSON.stringify(other));
});

test('secrets: they are set, forgotten and deleted one by one', async () => {
  const secrets = memory();
  const store = new CredentialStore(secrets);
  await Promise.all([store.set('a', 'user', { password: '1' }), store.set('a', 'user', { proxyPassword: '2' }), store.set('b', 'user', { password: '3' })]);
  await store.set('a', 'user', { xscPassword: '4', hdiPassword: '5' });
  assert.deepEqual(await store.get('a'), { password: '1', proxyPassword: '2', xscPassword: '4', hdiPassword: '5' });
  await store.forget('a', 'password');
  await store.forget('a', 'xscPassword');
  await store.forget('a', 'hdiPassword');
  assert.deepEqual(await store.get('a'), { password: undefined, proxyPassword: '2', xscPassword: undefined, hdiPassword: undefined });
  await store.forget('a', 'proxyPassword');
  await store.delete('b');
  assert.equal(secrets.value, undefined, 'nothing is left');
  secrets.value = '{broken';
  assert.deepEqual(await new CredentialStore(secrets).get('a'), { password: undefined, proxyPassword: undefined, xscPassword: undefined, hdiPassword: undefined });
});

test('secrets: the cleanup deletes only what no connection of its settings uses', async () => {
  const store = new CredentialStore(memory());
  for (const [key, scope] of [['kept', 'user'], ['gone', 'user'], ['elsewhere', 'workspace B']]) await store.set(key, scope, { password: key });
  await store.prune(['user', 'workspace A'], new Set(['kept']));
  assert.deepEqual(await Promise.all(['kept', 'gone', 'elsewhere'].map(async (key) => (await store.get(key)).password)), ['kept', undefined, 'elsewhere']);
});

test('secrets: right after a change it does not trust an old value of the storage', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  let old: string | undefined;
  const store = new CredentialStore({ get: async () => old, store: async () => undefined, delete: async () => undefined });
  await store.set('a', 'user', { password: '1' });
  assert.equal((await store.get('a')).password, '1');
  old = JSON.stringify({ a: { password: '1', scope: 'user' } });
  await store.delete('a');
  assert.equal((await store.get('a')).password, undefined);
  // later the storage decides, because another window can have changed it
  t.mock.timers.tick(5_000);
  assert.equal((await store.get('a')).password, '1');
});

test('secrets: a user connection that the workspace hides still uses its password', () => {
  const other = { ...DEV, host: 'other.test' };
  assert.deepEqual(usedKeys({ user: [DEV, {}], workspace: [other] }), new Set([DEV, other].map((raw) => credentialKey(connection(raw)))));
});

// ---- opening and failures (§3)

const opening = (host: string, reason: string): Error => Object.assign(new Error(`Could not connect to any host: [ ${host}:30015 - ${reason} ]`), { code: 'EHDBOPENCONN' });

test('failures: codes of the database and the driver, and the texts of both TLS libraries', () => {
  const cases: [unknown, ConnectionFailure][] = [
    ...([[10, 'credentials'], [362, 'schema'], [414, 'password-change'], [415, 'deactivated'], [416, 'locked'], [488, 'database'], [663, 'client-refused'], [4321, 'tls-required'], [258, 'other']] as const)
      .map(([code, kind]): [unknown, ConnectionFailure] => [new SqlError(code, 'x'), kind]),
    [new LoginTimeoutError(30), 'timeout'],
    [Object.assign(new Error('x'), { code: 'EHDBCLOSE' }), 'no-answer'],
    ...([
      ['self-signed certificate in certificate chain', 'certificate-untrusted'],
      ['self signed certificate', 'certificate-untrusted'],
      ['unable to verify the first certificate; if the root CA is installed locally, try other options', 'certificate-untrusted'],
      ['unable to get local issuer certificate', 'certificate-untrusted'],
      ['certificate has expired', 'certificate-expired'],
      ["Hostname/IP does not match certificate's altnames: Host: a.test. is not in the cert's altnames: DNS:b.test", 'certificate-host'],
      ['write EPROTO 1:error:100000f7:SSL routines:OPENSSL_internal:WRONG_VERSION_NUMBER', 'tls-unsupported'],
      ['getaddrinfo ENOTFOUND db.test', 'unknown-host'],
      ['connect ETIMEDOUT 192.0.2.1:30015', 'unreachable'],
      ['', 'unreachable'],
      ['No initialization reply received within 5 sec', 'no-answer'],
      ['ERR_NETWORK_PROXY_AUTH_USERPASS_REJECT', 'proxy-login'],
      ['ERR_NETWORK_PROXY_CONNECT_CONN_REFUSED', 'proxy'],
      ["general error: database 'NO_TENANT' not connected", 'database'],
      // the name of a database decides nothing either
      ["general error: database 'ENOTFOUND' not connected", 'database'],
      ['general error: something else', 'other'],
      ['something new', 'other'],
    ] as const).map(([reason, kind]): [unknown, ConnectionFailure] => [opening('db.test', reason), kind]),
    // the name of a host decides nothing
    [opening('ENOTFOUND-certificate-has-expired.test', 'connect ECONNREFUSED 192.0.2.1:30015'), 'unreachable'],
  ];
  for (const [error, kind] of cases) assert.equal(failureOf(error), kind, String(error));
});

test('failures: every message names the connection and says what to do', () => {
  const kinds = [10, 362, 414, 415, 416, 488, 663, 4321].map((code) => new SqlError(code, 'x'));
  const messages = [...kinds, opening('h', ''), opening('h', 'getaddrinfo ENOTFOUND h'), opening('h', 'certificate has expired'), opening('h', 'EPROTO')].map((e) => toConnectionError(e, connection(DEV)));
  for (const { message } of messages) assert.match(message, /^DEV: .+\. .+\.$/);
  assert.equal(new Set(messages.map((m) => m.message)).size, messages.length);
  assert.match(toConnectionError(opening('h', 'connect ECONNREFUSED'), connection(FULL)).message, /the proxy proxy\.test:1080/);
  assert.equal(toConnectionError(new Error('made up'), connection(DEV)).message, 'DEV: made up');
  assert.equal(
    toConnectionError(opening('h', "general error: database 'T1' not connected"), connection(FULL)).message,
    `${FULL.name}: The database T1 does not exist. Check the name of the tenant database.`,
  );
});

test('failures: an address that cannot be reached is the one that was tried', () => {
  const tenant = connection({ ...DEV, port: undefined, instanceNumber: '90', database: 'T1' });
  const failed = (host: string, port: number, reason: string, at = tenant): string =>
    toConnectionError(Object.assign(new Error(`Could not connect to any host: [ ${host}:${port} - ${reason} ]`), { code: 'EHDBOPENCONN' }), at).message;
  assert.match(failed('dev.test', 39013, 'connect ECONNREFUSED'), /^DEV: dev\.test:39013 cannot be reached\./);
  assert.match(failed('dev.test', 39013, 'getaddrinfo ENOTFOUND dev.test'), /^DEV: The host dev\.test was not found\./);
  // the system database led to the tenant database
  assert.match(failed('10.0.0.2', 39015, 'connect ETIMEDOUT 10.0.0.2:39015'), /leads to T1 at 10\.0\.0\.2:39015, which cannot be reached\. .*SQL port of T1/);
  assert.match(failed('dev.test', 39015, 'connect ECONNREFUSED'), /leads to T1 at dev\.test:39015/);
  assert.match(failed('inside', 39015, 'getaddrinfo ENOTFOUND inside'), /at inside:39015, and the host inside was not found\./);
  // through a proxy, only the proxy is reached from here
  assert.match(failed('10.0.0.2', 39015, 'connect ECONNREFUSED', connection(FULL)), /the proxy proxy\.test:1080 cannot be reached/);
  const v6 = connection({ ...DEV, host: '::1', port: undefined, instanceNumber: '90', database: 'T1' });
  assert.match(failed('::1', 39013, 'connect ECONNREFUSED ::1:39013', v6), /^DEV: \[::1\]:39013 cannot be reached/);
});

test('opening: the options of a connection reach the driver', async () => {
  const seen: HdbOptions[] = [];
  const connect = async (options: HdbOptions) => (seen.push(options), standInSql([]));
  const caFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-ca-')), 'ca.pem');
  try {
    fs.writeFileSync(caFile, '-----BEGIN CERTIFICATE-----\n');
    await openConnection(connection({ ...FULL, tls: { ...FULL.tls, caFile } }), { password: 'a', proxyPassword: 'b' }, {}, connect);
    await openConnection(connection({ ...DEV, tls: { enabled: false, caFile: '/not/read.pem' } }), { password: 'a' }, {}, connect);
  } finally {
    fs.rmSync(path.dirname(caFile), { recursive: true });
  }
  assert.deepEqual(seen, [
    {
      host: 'qas.test', port: 30713, database: 'T1', user: 'TESTER', password: 'a', schema: 'S',
      tls: { ca: '-----BEGIN CERTIFICATE-----\n', certificateHost: 'real.test', validateCertificate: false },
      proxy: { ...FULL.proxy, password: 'b' }, exactValues: undefined,
    },
    { host: 'dev.test', port: 30015, database: undefined, user: 'TESTER', password: 'a', schema: undefined, tls: false, proxy: undefined, exactValues: undefined },
  ]);
});

test('opening: a file without a certificate is an error of the settings, and nothing connects', async () => {
  const connect = () => assert.fail('connected');
  for (const [caFile, reason] of [['ca.pem', /absolute path/], [path.join(os.tmpdir(), 'hanasql-no-such-file.pem'), /cannot be read/], [path.join(REPO_ROOT, 'package.json'), /no certificate/]] as const) {
    await assert.rejects(openConnection(connection({ ...DEV, tls: { caFile } }), {}, {}, connect), (e) => e instanceof ConnectionError && e.kind === 'settings' && reason.test(e.message));
  }
});

/** Runs `run` while the driver gives a client that answers each statement with `reply`. */
async function withClient(reply: (sql: string) => unknown, run: (log: string[]) => Promise<void>): Promise<void> {
  const hdb = require('hdb') as { createClient: unknown };
  const before = hdb.createClient;
  const log: string[] = [];
  const done = (callback: (error: null) => void): void => callback(null);
  hdb.createClient = (options: Record<string, unknown>) => {
    log.push(`trace ${options.dynatrace} ${options.openTelemetry}, first answer within ${options.initializationTimeout}`);
    return {
      on: () => undefined,
      _connection: { _transaction: { kind: 'none' } },
      connect: done,
      setClientInfo: (key: string) => log.push(key),
      exec: (sql: string, callback: (error: unknown, rows?: unknown) => void) => {
        log.push(sql);
        const answer = reply(sql);
        if (answer instanceof Error) callback(answer);
        else callback(null, answer);
      },
      disconnect: done,
      end: () => log.push('end'),
    };
  };
  try {
    await run(log);
  } finally {
    hdb.createClient = before;
  }
}

test('opening: the first statement sets the schema, without tracing', async () => {
  const options: HdbOptions = { host: 'h', port: 1, user: 'U', password: 'p', tls: false };
  await withClient(() => [], async (log) => {
    await connectHdb({ ...options, schema: 'A"B' });
    await connectHdb(options);
    assert.deepEqual(log, ['trace false false, first answer within 15000', 'APPLICATION', 'SET SCHEMA "A""B"', 'trace false false, first answer within 15000', 'APPLICATION', 'SELECT * FROM SYS.DUMMY']);
  });
});

test('opening: a password that has to be changed is found by the first statement, which ends the session', async () => {
  await withClient(() => Object.assign(new Error('x'), { code: 414 }), async (log) => {
    await assert.rejects(openConnection(connection(DEV), { password: 'p' }), (e) => e instanceof ConnectionError && e.kind === 'password-change');
    assert.equal(log.at(-1), 'end');
  });
});

// ---- the connection of an editor (§5)

test('choice: the file wins over the default, and a choice that is gone does not fall back to it', () => {
  const entries = readConnections({ user: [DEV, FULL], workspace: [] }, true);
  const active = (chosen?: string, byDefault?: string): string | undefined => {
    const found = activeConnection(entries, chosen, byDefault);
    return found && `${found.connection.name} ${found.from}`;
  };
  assert.equal(active('DEV', 'QAS'), 'DEV file');
  assert.equal(active(undefined, 'QAS'), 'QAS default');
  assert.equal(active('GONE', 'QAS'), undefined);
  assert.equal(active(), undefined);
});

test('status: a productive connection and weak TLS are marked', () => {
  const status = (raw: object) => statusOf({ connection: connection(raw), from: 'file' });
  assert.deepEqual([statusOf(undefined).text, statusOf(undefined).productive], ['$(database) Select Connection', false]);
  assert.deepEqual([status(DEV).text, status(DEV).productive], ['$(database) DEV', false]);
  const productive = status({ ...FULL, role: 'productive', name: 'P$(x)' });
  assert.equal(productive.productive, true);
  assert.equal(productive.text, '$(database) P$\u200b(x) (productive) $(unlock)');
  assert.match(productive.tooltip, /Warning: the certificate is not checked/);
  assert.match(productive.tooltip, /XS Classic: XSC at https:\/\/t1\.test:4307/);
  assert.match(status({ ...DEV, tls: { enabled: false } }).tooltip, /Warning: not encrypted/);
  assert.match(statusOf({ connection: connection(DEV), from: 'default' }, 'The editor uses the catalog of the database').tooltip, /\nThe default connection\nThe editor uses the catalog of the database$/);
});

// ---- view (§6)

const textOf = (raw: unknown): ReturnType<typeof nodeText> => nodeText(readConnections({ user: [raw], workspace: undefined }, true)[0]);

test('view: a connection shows its role and address, and a productive one and weak TLS are told apart in words', () => {
  const shown = (raw: unknown): unknown[] => {
    const { label, description, icon, color } = textOf(raw);
    return [label, description, icon, color];
  };
  assert.deepEqual(shown(DEV), ['DEV', 'development · dev.test:30015', 'database', undefined]);
  assert.deepEqual(shown({ ...DEV, role: 'productive', database: 'T1' }), ['DEV', 'productive · dev.test:30015 / T1', 'database', 'errorForeground']);
  assert.deepEqual(shown({ ...DEV, tls: { enabled: false } }), ['DEV', 'development · not encrypted · dev.test:30015', 'unlock', 'list.warningForeground']);
  assert.deepEqual(shown({ ...DEV, role: 'productive', tls: { validateCertificate: false } }),
    ['DEV', 'productive · the certificate is not checked · dev.test:30015', 'unlock', 'errorForeground']);
  assert.deepEqual(shown({ name: 'BAD' }), ['BAD', 'not valid: "host" is missing', 'warning', 'list.warningForeground']);
});

test('view: tooltips and labels for screen readers name everything that an icon shows', () => {
  const weak = textOf({ ...DEV, role: 'productive', tls: { enabled: false } });
  assert.equal(weak.spoken, 'DEV, productive, warning: not encrypted, TESTER at dev.test:30015');
  assert.equal(weak.tooltip, 'SAP HANA connection DEV (productive)\nTESTER at dev.test:30015\nWarning: not encrypted');
  assert.equal(textOf(DEV).spoken, 'DEV, development, TESTER at dev.test:30015');
  assert.equal(textOf(5).spoken, 'Entry 1, not valid: it is not an object');
});

test('view: the ID follows the login and not the role, and is unique in the list', () => {
  const { id } = textOf(DEV);
  assert.equal(textOf({ ...DEV, role: 'productive', schema: 'S' }).id, id);
  for (const change of [{ host: 'other.test' }, { user: 'OTHER' }, { name: 'DEV2' }, { tls: { enabled: false } }]) assert.notEqual(textOf({ ...DEV, ...change }).id, id);
  const entries = readConnections({ user: [DEV, DEV, 5, 5], workspace: [{ ...DEV, name: 'W' }, DEV] }, true);
  assert.equal(new Set(entries.map((entry) => nodeText(entry).id)).size, entries.length);
  assert.equal(entries.length, 5);
});

test('view: the places are told apart once the workspace has an entry, in the order of the settings', () => {
  const [a, b, c] = ['B', 'A', 'C'].map((name) => ({ ...DEV, name }));
  const groups = (user: unknown, workspace: unknown, trusted = true): unknown[] =>
    groupsOf(readConnections({ user, workspace }, trusted)).map(({ place, entries }) => [place, entries.map(({ label }) => label).join()]);
  assert.deepEqual(groups([a, b], undefined), [[undefined, 'B,A']]);
  assert.deepEqual(groups([a, b], [c]), [['workspace', 'C'], ['user', 'B,A']]);
  assert.deepEqual(groups(undefined, [c, a]), [['workspace', 'C,B']]);
  // the commands do not see the list of an untrusted workspace either
  assert.deepEqual(groups([a, b], [c], false), [[undefined, 'B,A']]);
});

test('view: the address to copy has no tenant database, and works in the prompt for the host', () => {
  const address = serverOf(connection({ ...DEV, port: undefined, instanceNumber: '00', database: 'T1' }));
  assert.equal(address, 'dev.test:30013');
  assert.deepEqual(parseHost(address), { host: 'dev.test', port: 30013 });
  assert.deepEqual(parseHost(serverOf(connection({ ...DEV, host: '::1' }))), { host: '::1', port: 30015 });
});

test('view: every action on a row is in the context menu too, and every action is a command', () => {
  interface Item { readonly command: string; readonly when: string; readonly group: string }
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { commands: { command: string; icon?: string }[]; menus: Record<string, Item[]>; viewsWelcome: { contents: string }[] };
  };
  const { commands, menus } = contributes;
  const items = menus['view/item/context'];
  const inline = items.filter(({ group }) => group.startsWith('inline'));
  assert.ok(inline.length > 0);
  // an entry for one node gives way to another one when several are selected
  const single = (when: string): string => when.replace(' && !listMultiSelection', '');
  for (const { command, when } of inline) {
    assert.ok(items.some((item) => item.command === command && single(item.when) === when && !item.group.startsWith('inline')), command);
    assert.ok(commands.find((c) => c.command === command)?.icon, `${command} has no icon`);
  }
  // VS Code shows the commands that all selected nodes have: packages and files share one download
  const selected = items.filter(({ command, group }) => command === 'hanasql.downloadRepositoryFiles' && !group.startsWith('inline')).map(({ when }) => when);
  assert.ok(selected.includes('view == hanasql.connections && viewItem == repositoryPackage && listMultiSelection'));
  assert.ok(selected.includes('view == hanasql.connections && viewItem == repositoryFile'));
  // a file that is deleted in the repository cannot be edited, and the Command Palette has the command for the keyboard
  assert.deepEqual(items.filter(({ command }) => command === 'hanasql.editRepositoryFile').map(({ when }) => when), ['view == hanasql.connections && viewItem == repositoryFile']);
  assert.equal(menus.commandPalette.find(({ command }) => command === 'hanasql.editRepositoryFile')?.when, menus['editor/title'].find(({ command }) => command === 'hanasql.editRepositoryFile')?.when);
  const linked = contributes.viewsWelcome.flatMap(({ contents }) => [...contents.matchAll(/\(command:([^)]+)\)/g)].map((m) => m[1]));
  for (const command of [...items, ...menus['view/title']].map((item) => item.command).concat(linked)) assert.ok(commands.some((c) => c.command === command), command);
});

test('view: every object of the catalog has its commands in the menu', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { contributes: { menus: Record<string, { command: string; when: string }[]> } };
  const items = contributes.menus['view/item/context'];
  const commandsFor = (context: string): Set<string> => {
    const fits = ({ when }: { readonly when: string }): boolean => {
      const pattern = /viewItem =~ \/(.+?)\/(?: |$)/.exec(when)?.[1];
      return pattern !== undefined ? new RegExp(pattern).test(context) : new RegExp(`viewItem == ${context}(?: |$)`).test(when);
    };
    return new Set(items.filter(fits).map(({ command }) => command.replace('hanasql.', '')));
  };
  for (const context of ['catalogObject', 'catalogObjectRows', 'catalogObjectTable', 'catalogObjectSequence', 'catalogTrigger']) {
    const commands = commandsFor(context);
    for (const command of ['openCatalogDefinition', 'copyCatalogName']) assert.ok(commands.has(command), `${context}: ${command}`);
    assert.equal(commands.has('generateCatalogStatement'), context !== 'catalogTrigger', context);
    assert.equal(commands.has('previewCatalogData'), /Rows|Table/.test(context), context);
    assert.equal(commands.has('importCatalogData'), context === 'catalogObjectTable', context);
    assert.equal(commands.has('showCatalogInDiagram'), !/Sequence|Trigger/.test(context), context);
  }
  for (const context of ['catalogSchema', 'catalogSchemaFiltered']) assert.ok(commandsFor(context).has('showCatalogInDiagram'), context);
  for (const context of ['catalog', 'catalogFolder', 'catalogFolderFiltered', 'catalogPart']) assert.ok(!commandsFor(context).has('showCatalogInDiagram'), context);
});
