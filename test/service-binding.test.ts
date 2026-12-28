/** Service bindings and service keys (`docs/specs/connectivity/service-bindings.md`): the formats, the files and the connections of them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BindingFiles } from '../src/connectivity/binding-files';
import { toConnectionError, toContainerError } from '../src/connectivity/connection-error';
import {
  asHdiUser,
  credentialKey,
  hdiOf,
  parseConnection,
  readConnections,
  toSetting,
  updatedSetting,
  usedKeys,
  type BindingValues,
  type Connection,
  type ResolveBinding,
} from '../src/connectivity/connection-settings';
import { detailsOf } from '../src/connectivity/connection-choice';
import type { HdbOptions } from '../src/connectivity/hdb-driver';
import { gitExposureOf } from '../src/connectivity/git-exposure';
import { openConnection } from '../src/connectivity/open-connection';
import { parseBindingFile, parseEnvFile, parseServiceKey, type BoundService, type Services } from '../src/connectivity/service-binding';
import { SqlError } from '../src/connectivity/sql';
import { standInSql } from './helpers/live-stand-ins';

const PEM = '-----BEGIN CERTIFICATE-----\nVU5JVA==\n-----END CERTIFICATE-----';
/** The credentials of a container, as a service broker makes them. */
const SHOP = {
  schema: 'SHOP', host: 'db.test', port: '30115', user: 'SHOP_RT', password: 'app-1', hdi_user: 'SHOP_DT', hdi_password: 'deploy-1',
  db_hosts: [{ host: 'other.test', port: 30199 }], url: 'jdbc:sap://other.test:30199', driver: 'unit',
};
const service = (name: string, credentials: object, more: object = {}): object => ({ name, label: 'hana', plan: 'hdi-shared', tags: ['hana', 'database'], credentials, ...more });
const provided = (name: string, credentials: object): object => ({ name, label: 'user-provided', tags: [], credentials });
const env = (services: object, more: object = {}): string => JSON.stringify({ ...more, VCAP_SERVICES: services });

const listOf = (services: Services): readonly BoundService[] => {
  assert.ok('services' in services, JSON.stringify(services));
  return services.services;
};
const problemOf = (services: Services): string | undefined => ('problem' in services ? services.problem : services.services[0].problem);
const one = (credentials: object): BoundService => listOf(parseServiceKey(JSON.stringify(credentials)))[0];

// ---- the credentials (§1, §2)

test('bindings: a container gives its address, its schema and both users with their passwords', () => {
  const [found, ...others] = listOf(parseBindingFile(env({ hana: [service('shop-db', SHOP)], xsuaa: [{ name: 'auth', label: 'xsuaa', tags: ['xsuaa'], credentials: { clientid: 'x' } }] })));
  assert.deepEqual(others, []);
  assert.deepEqual(found, {
    name: 'shop-db',
    values: { host: 'db.test', port: 30115, user: 'SHOP_RT', schema: 'SHOP', ca: undefined, certificateHost: undefined, hdi: { container: 'SHOP', user: 'SHOP_DT' } },
    credentials: { password: 'app-1', hdiPassword: 'deploy-1' },
    weak: {},
  });
});

test('bindings: several services, those with the tag as well, in the order of the file', () => {
  const services = listOf(parseBindingFile(env({
    hana: [service('a', SHOP), service('b', { ...SHOP, schema: 'B' })],
    'user-provided': [provided('c', { ...SHOP, tags: ['hana'] }), provided('d', { ...SHOP, tags: 'hana' }), provided('e', SHOP)],
    hanatrial: [service('f', SHOP, { tags: [] })],
  })));
  assert.deepEqual(services.map(({ name }) => name), ['a', 'b', 'c', 'd', 'f']);
});

test('bindings: a binding with one user has one login', () => {
  const { hdi_user: _, hdi_password: __, ...app } = SHOP;
  assert.deepEqual([one(app).values?.hdi, one(app).values?.user, one(app).credentials], [undefined, 'SHOP_RT', { password: 'app-1', hdiPassword: undefined }]);
  const { user: ___, password: ____, ...deploy } = SHOP;
  assert.deepEqual([one(deploy).values?.hdi, one(deploy).values?.user, one(deploy).credentials], [{ container: 'SHOP', user: undefined }, 'SHOP_DT', { password: 'deploy-1', hdiPassword: undefined }]);
});

test('bindings: missing and wrong values give the reason, and never a password', () => {
  const cases: [object, RegExp][] = [
    [{ host: undefined }, /"host" is missing/],
    [{ port: undefined }, /"port" is missing/],
    [{ port: 'x' }, /"port" must be a number/],
    [{ port: 70000 }, /"port" must be a number/],
    [{ schema: undefined }, /"schema" is missing/],
    [{ user: undefined, hdi_user: undefined }, /"user" is missing/],
    [{ password: undefined }, /"password" is missing/],
    [{ password: '' }, /"password" is empty/],
    [{ password: [] }, /"password" is empty/],
    [{ password: 5 }, /"password" must be a text or a list/],
    [{ hdi_password: undefined }, /"hdi_password" is missing/],
    [{ password: ['gone'] }, /needs the service gone, which is not there/],
    [{ certificate: 'app-1' }, /no certificate in PEM format/],
    [{ client_authentication_certificate: PEM, client_authentication_private_key: 'k' }, /certificate of the user, which is not supported/],
    [{ hdi_password: `key ${PEM}` }, /certificate of the user, which is not supported/],
  ];
  for (const [change, reason] of cases) {
    const found = one({ ...SHOP, ...change });
    assert.match(found.problem ?? '', reason, JSON.stringify(change));
    assert.equal(found.values, undefined);
    assert.deepEqual(found.credentials, {});
    assert.doesNotMatch(found.problem ?? '', /app-1|deploy-1/);
  }
});

test('bindings: split passwords are put together in the order of the services', () => {
  const split = provided('split', { ...SHOP, password: ['second', 'first'], hdi_password: ['first'], tags: ['hana'] });
  const parts = [provided('first', { password: 'P1', hdi_password: 'H1', tags: ['password'] }), provided('second', { password: 'P2', tags: ['password'] })];
  const services = listOf(parseBindingFile(env({ hana: [], 'user-provided': [split, ...parts] })));
  assert.deepEqual(services.map(({ credentials }) => credentials), [{ password: 'P2P1', hdiPassword: 'H1' }]);
  const other = provided('split', { ...SHOP, hdi_password: ['second'], tags: ['hana'] });
  assert.match(problemOf(parseBindingFile(env({ 'user-provided': [other, ...parts] }))) ?? '', /"hdi_password" is missing in the service second/);
});

test('bindings: a service without an address belongs to the database of the container', () => {
  const grantor = provided('grantor', { user: 'G', password: 'g-1', schema: 'ERP', tags: ['hana'] });
  const target = service('shop-db', { ...SHOP, certificate: PEM, hostname_in_certificate: 'real.test' });
  const second = service('b', { ...SHOP, host: 'b.test' });
  const values = (services: object, more?: object): BindingValues | undefined => listOf(parseBindingFile(env(services, more))).find(({ name }) => name === 'grantor')?.values;
  assert.deepEqual(values({ hana: [target], 'user-provided': [grantor] }),
    { host: 'db.test', port: 30115, user: 'G', schema: 'ERP', ca: PEM, certificateHost: 'real.test', hdi: undefined });
  assert.equal(values({ hana: [target, second], 'user-provided': [grantor] }, { TARGET_CONTAINER: 'b' })?.host, 'b.test');
  // with several containers and no target, nothing says which database it is
  assert.equal(values({ hana: [target, second], 'user-provided': [grantor] }), undefined);
});

test('bindings: the certificate counts, and weaker TLS only as a question', () => {
  const secure = one({ ...SHOP, certificate: `${PEM}\n`.replace(/\n/g, '\\n'), encrypt: true, validate_certificate: 'true', hostname_in_certificate: 'real.test' });
  assert.deepEqual([secure.values?.ca, secure.values?.certificateHost, secure.weak], [PEM, 'real.test', {}]);
  assert.equal(one({ ...SHOP, ca: PEM }).values?.ca, PEM);
  assert.deepEqual(one({ ...SHOP, encrypt: 'false', validate_certificate: false }).weak, { encryption: true, certificate: true });
  assert.deepEqual(one({ ...SHOP, port: 443, encrypt: false }).weak, {});
});

// ---- the texts (§1.1, §1.2)

test('service keys: every form that the tools print, with their headings', () => {
  const expected = one(SHOP).values;
  const named = service('shop-db', SHOP);
  const texts = [
    JSON.stringify(SHOP),
    JSON.stringify({ credentials: SHOP }, null, 2),
    `Getting key k for service instance {shop} as someone@example.com...\n\n${JSON.stringify(SHOP, null, 2)}\n\nOK {done}`.replace('{shop}', 'shop'),
    JSON.stringify(named),
    env({ hana: [named] }),
    JSON.stringify({ hana: [named] }),
    `System-Provided:\n${env({ hana: [named] })}\n\n{"VCAP_APPLICATION": {}}`,
  ];
  for (const text of texts) assert.deepEqual(listOf(parseServiceKey(text))[0].values, expected, text.slice(0, 60));
  for (const text of ['', 'cf: not found', '{"host": "db.test"', '[]', '{}', '{"clientid": "x"}']) assert.ok(problemOf(parseServiceKey(text)), text);
  // braces and quotes in a password do not end the object
  assert.equal(one({ ...SHOP, password: 'a}"{\\' }).credentials.password, 'a}"{\\');
});

test('.env files: quotes, comments, line breaks and JSON', () => {
  const text = [
    '# comment', '', 'A=one # rest', "export B='two # not a comment' # rest", 'C="three\\nlines"', 'D=`four "x" \'y\'`', 'E=', ' F = six ',
    'G=\'{\n  "g": 1\n}\'', 'not an assignment', 'H="it\'s"', 'A=last', 'I="open', 'J=ten',
  ];
  for (const lineEnd of ['\n', '\r\n']) {
    const { G = '', ...others } = parseEnvFile(text.join(lineEnd));
    assert.deepEqual(others, { A: 'last', B: 'two # not a comment', C: 'three\nlines', D: 'four "x" \'y\'', E: '', F: 'six', H: "it's", I: '"open', J: 'ten' });
    assert.deepEqual(JSON.parse(G), { g: 1 });
  }
});

test('.env files: VCAP_SERVICES in every kind of quotes gives the same service', () => {
  const services = JSON.stringify({ hana: [service('shop-db', { ...SHOP, password: 'a#b}c', certificate: PEM })] });
  for (const value of [`'${services}'`, `\`${services}\``, services, `"${services}"`, `${services} # comment`]) {
    const found = listOf(parseBindingFile(`PORT=1\nVCAP_SERVICES=${value}\nTARGET_CONTAINER=shop-db\n`))[0];
    assert.deepEqual([found.name, found.credentials.password, found.values?.ca], ['shop-db', 'a#b}c', PEM], value.slice(0, 20));
  }
});

test('files: what is no binding is told apart from a damaged one', () => {
  const read = (text: string): unknown => {
    const services = parseBindingFile(text);
    return 'problem' in services ? [services.problem, services.unrelated] : 'services';
  };
  assert.deepEqual(read('PORT=1'), ['it has no VCAP_SERVICES', true]);
  assert.deepEqual(read('{"PORT": 1}'), ['it has no service for SAP HANA', true]);
  assert.deepEqual(read(env({ xsuaa: [service('x', {}, { label: 'xsuaa', tags: [] })] })), ['it has no service for SAP HANA', true]);
  assert.deepEqual(read(`\uFEFF${env({ hana: [service('a', SHOP)] })}`), 'services');
  assert.deepEqual(read(JSON.stringify({ VCAP_SERVICES: JSON.stringify({ hana: [service('a', SHOP)] }) })), 'services');
  assert.deepEqual(read('{"VCAP_SERVICES": {"hana": [ "app-1" ] '), ['it is not valid JSON', undefined]);
  assert.deepEqual(read('VCAP_SERVICES={"hana": app-1}'), ['VCAP_SERVICES is not valid JSON', undefined]);
});

// ---- the entries of the settings (§3, §4)

const VALUES: BindingValues = { host: 'db.test', port: 30115, user: 'SHOP_RT', schema: 'SHOP', ca: PEM, certificateHost: 'real.test', hdi: { container: 'SHOP', user: 'SHOP_DT' } };
const resolve: ResolveBinding = ({ service: name }) => (name === 'gone' ? { problem: 'the file has no such service' } : { values: VALUES });
const BOUND = { name: 'SHOP', role: 'development', binding: { file: 'db/default-env.json', service: 'shop-db' } };
const connection = (raw: unknown): Connection => {
  const parsed = parseConnection(raw, resolve, 'workspace');
  assert.ok(!('problem' in parsed), JSON.stringify(parsed));
  return parsed;
};

test('entries: a service binding gives the values, and the settings keep only its place', () => {
  const bound = connection(BOUND);
  assert.deepEqual([bound.host, bound.port, bound.user, bound.schema, hdiOf(bound)], ['db.test', 30115, 'SHOP_RT', 'SHOP', { container: 'SHOP', user: 'SHOP_DT', ownUser: true }]);
  assert.deepEqual([bound.tls.enabled, bound.tls.validateCertificate, bound.tls.ca, bound.tls.certificateHost], [true, true, PEM, 'real.test']);
  const full = { ...BOUND, tls: { caFile: '/ca.pem', certificateHost: 'mine.test' }, proxy: { type: 'http', host: 'proxy.test', port: 3128 } };
  for (const raw of [BOUND, full, { ...BOUND, binding: { file: '.env' } }, { ...BOUND, tls: { enabled: false } }]) assert.deepEqual(toSetting(connection(raw)), raw);
  // the settings win over the file
  assert.deepEqual([connection(full).tls.ca, connection(full).tls.caFile, connection(full).tls.certificateHost], [undefined, '/ca.pem', 'mine.test']);
  assert.deepEqual(updatedSetting({ ...BOUND, note: 'x' }, { ...bound, name: 'NEW' }), { ...BOUND, name: 'NEW', note: 'x' });
});

test('entries: a service binding takes no values of its own, and its problems are those of the entry', () => {
  const cases: [object, RegExp][] = [
    [{ host: 'evil.test' }, /both "binding" and "host"/],
    [{ user: 'U' }, /both "binding" and "user"/],
    [{ xsClassic: {} }, /both "binding" and "xsClassic"/],
    [{ tls: { ca: PEM } }, /both "binding" and "tls\.ca"/],
    [{ role: undefined }, /"role" must be/],
    [{ binding: { service: 'x' } }, /"binding\.file" is missing/],
    [{ binding: 'x' }, /"binding" must be an object/],
    [{ binding: { file: 'a', service: 'gone' } }, /no such service/],
  ];
  for (const [change, reason] of cases) {
    const parsed = parseConnection({ ...BOUND, ...change }, resolve, 'workspace');
    assert.match('problem' in parsed ? parsed.problem : '', reason);
  }
  const { ca: _, ...values } = VALUES;
  const tls443 = parseConnection({ ...BOUND, tls: { enabled: false } }, () => ({ values: { ...values, port: 443 } }));
  assert.match('problem' in tls443 ? tls443.problem : '', /443 always uses TLS/);
});

const KEYED = { name: 'KEY', host: 'db.test', port: 30115, user: 'SHOP_RT', schema: 'SHOP', role: 'test', tls: { ca: PEM, certificateHost: 'real.test' }, hdi: { container: 'SHOP', user: 'SHOP_DT' } };

test('entries: a pasted service key is a connection with a container', () => {
  assert.deepEqual(toSetting(connection(KEYED)), KEYED);
  assert.deepEqual(hdiOf(connection({ ...KEYED, hdi: { container: 'SHOP' } })), { container: 'SHOP', user: 'SHOP_RT', ownUser: false });
  for (const [change, reason] of [[{ hdi: { user: 'U' } }, /"hdi\.container" is missing/], [{ tls: { ca: PEM, caFile: '/x' } }, /both "tls\.caFile" and "tls\.ca"/]] as const) {
    const parsed = parseConnection({ ...KEYED, ...change });
    assert.match('problem' in parsed ? parsed.problem : '', reason);
  }
});

test('secrets: another certificate or container user gets no password, and older keys stay the same', () => {
  const plain = connection({ name: 'D', host: 'db.test', port: 30015, user: 'U', role: 'test' });
  // the passwords that are stored already have this key
  assert.equal(credentialKey(plain), JSON.stringify([JSON.stringify(['db.test', 30015, null, null, 'U']), [true, true, null, null], null]));
  const key = credentialKey(connection(KEYED));
  assert.notEqual(credentialKey(connection({ ...KEYED, hdi: { container: 'SHOP', user: 'OTHER' } })), key);
  assert.notEqual(credentialKey(connection({ ...KEYED, tls: { ca: `${PEM}x`, certificateHost: 'real.test' } })), key);
  assert.equal(credentialKey(connection({ ...KEYED, name: 'X', role: 'productive' })), key);
  // a relative path counts in the workspace alone
  const places: string[] = [];
  usedKeys({ user: [BOUND], workspace: [BOUND] }, (_, place) => (places.push(place), { values: VALUES }));
  assert.deepEqual(places, ['user', 'workspace']);
});

test('opening: each of the two users has a session of its own', async () => {
  const seen: HdbOptions[] = [];
  const open = (c: Connection, password: string) => openConnection(c, { password }, {}, async (options) => (seen.push(options), standInSql([])));
  await open(connection(BOUND), 'app-1');
  await open(asHdiUser(connection(BOUND)), 'deploy-1');
  assert.deepEqual(seen.map(({ user, password, schema }) => [user, password, schema]), [['SHOP_RT', 'app-1', 'SHOP'], ['SHOP_DT', 'deploy-1', undefined]]);
  for (const { tls } of seen) assert.deepEqual(tls, { ca: PEM, certificateHost: 'real.test', validateCertificate: true });
});

test('failures: a binding leads to its file, and a container that refuses the user is named', () => {
  assert.match(toConnectionError(new SqlError(10, 'x'), asHdiUser(connection(BOUND))).message, /^SHOP: The user SHOP_DT or its password in db\/default-env\.json is wrong/);
  assert.match(toConnectionError(new SqlError(10, 'x'), connection(KEYED)).message, /Enter the password again/);
  const refused = toContainerError(new SqlError(258, 'insufficient privilege'), connection(BOUND));
  assert.equal(refused.kind, 'hdi-container');
  assert.match(refused.message, /^SHOP: SHOP_DT cannot use the HDI container SHOP: insufficient privilege\. Check/);
  const details = detailsOf(connection(BOUND));
  assert.ok(details.includes('HDI container: SHOP_DT at SHOP') && details.includes('Service binding: shop-db in db/default-env.json'), details.join('\n'));
});

// ---- the files (§5)

const inTemp = async (run: (dir: string) => void | Promise<void>): Promise<void> => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hana-binding-')));
  try {
    await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
};

test('files: they are read again after a change, and the problem names the file', () =>
  inTemp((dir) => {
    const files = new BindingFiles(() => [{ name: 'app', path: dir }]);
    const ref = { file: 'default-env.json', service: 'shop-db' };
    const read = (): string => {
      const found = files.service(ref, 'workspace');
      return 'problem' in found ? found.problem : `${found.values.user}:${found.credentials.password}`;
    };
    const write = (text: string): void => fs.writeFileSync(path.join(dir, 'default-env.json'), text);
    assert.equal(read(), 'the file default-env.json cannot be used: it does not exist');
    write(env({ hana: [service('shop-db', SHOP)] }));
    assert.equal(read(), 'SHOP_RT:app-1');
    write(env({ hana: [service('shop-db', { ...SHOP, password: 'app-22' })] }));
    assert.equal(read(), 'SHOP_RT:app-22');
    write(env({ hana: [service('shop-db', { ...SHOP, password: undefined })] }));
    assert.equal(read(), 'the service shop-db in default-env.json cannot be used: "password" is missing');
    write(env({ hana: [service('b', SHOP), service('c', SHOP)] }));
    assert.equal(read(), 'the file default-env.json has no service shop-db for SAP HANA');
    const unnamed = files.service({ file: 'default-env.json' }, 'workspace');
    assert.match('problem' in unnamed ? unnamed.problem : '', /"binding\.service" is missing/);
    write('x'.repeat(1024 * 1024 + 1));
    assert.match(read(), /more than 1 MB/);
    const entry = readConnections({ user: undefined, workspace: [{ ...BOUND, binding: ref }] }, true, (r, place) => files.service(r, place))[0];
    assert.match(entry.problem ?? '', /default-env\.json cannot be used/);
  }));

test('files: a relative path counts in the workspace, with the name of the folder when there are several', () => {
  const [a, b] = ['a', 'b'].map((name) => ({ name, path: path.resolve('/w', name) }));
  const single = new BindingFiles(() => [a]);
  const both = new BindingFiles(() => [a, b]);
  const file = path.join(b.path, 'db', '.env');
  assert.equal(single.pathOf('db/.env', 'workspace'), path.join(a.path, 'db', '.env'));
  assert.equal(single.pathOf('db/.env', 'user'), undefined);
  assert.equal(new BindingFiles(() => []).pathOf('db/.env', 'workspace'), undefined);
  assert.equal(both.pathOf('b/db/.env', 'workspace'), file);
  assert.equal(both.pathOf('db/.env', 'workspace'), undefined);
  assert.equal(single.pathOf('~/x.json', 'user'), path.join(os.homedir(), 'x.json'));
  assert.equal(single.pathOf(file, 'user'), file);
  assert.equal(both.toSetting(file, 'workspace'), 'b/db/.env');
  assert.equal(single.toSetting(path.join(a.path, 'db', '.env'), 'workspace'), 'db/.env');
  for (const [files, place] of [[single, 'workspace'], [both, 'user']] as const) assert.equal(files.toSetting(file, place), file);
  assert.deepEqual([single.isInWorkspace(file), both.isInWorkspace(file)], [false, true]);
});

test('files: Git says whether a commit can take a file with passwords', () =>
  inTemp(async (dir) => {
    const git = (...args: string[]): Buffer => execFileSync('git', args, { cwd: dir, windowsHide: true, stdio: 'pipe' });
    const file = path.join(dir, 'default-env.json');
    fs.writeFileSync(file, '{}');
    // the folder for temporary files can be inside of a repository only by accident
    assert.equal(await gitExposureOf(file), undefined);
    git('init', '-q');
    assert.equal(await gitExposureOf(file), 'untracked');
    git('add', 'default-env.json');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'default-env.json\n');
    assert.equal(await gitExposureOf(file), 'tracked');
    git('rm', '-q', '--cached', 'default-env.json');
    assert.equal(await gitExposureOf(file), undefined);
    assert.equal(await gitExposureOf(file, path.join(dir, 'no-such-git')), undefined);
  }));
