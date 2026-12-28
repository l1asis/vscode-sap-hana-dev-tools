/** Deployment to an HDI container (`docs/specs/connectivity/hdi-deployment.md`) against a stand-in for its API. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { toDeploymentError } from '../src/connectivity/connection-error';
import { DEFAULT_TLS, type Connection } from '../src/connectivity/connection-settings';
import { rangeOfHdiMessage } from '../src/connectivity/finding-position';
import { HdiContainer, HdiError, type HdiMessage } from '../src/connectivity/hdi-container';
import { deployedContent, deployedFiles, deployFiles, foldersOf, planUndeploy, undeployFiles, type FollowOptions } from '../src/connectivity/hdi-deployment';
import { findingsOf, logLine, readStructuredLog, reasonOf } from '../src/connectivity/hdi-findings';
import { configurationFor, ignoredBy, localPaths, problemOf } from '../src/connectivity/hdi-module';
import { SqlError } from '../src/connectivity/sql';
import { HdiStandIn } from './helpers/hdi-stand-in';

const file = (path: string, text = path) => ({ path, content: Buffer.from(text) });
const CONFIG = file('src/.hdiconfig', '{}');
const TABLE = file('src/data/item.hdbtable');
const VIEW = file('src/data/items.hdbview');

/** A container with the options of a test: no waiting, and a record of the progress and the log. */
function setup() {
  const server = new HdiStandIn();
  const reports: string[] = [];
  const log: HdiMessage[] = [];
  const options: FollowOptions = { pollMs: 0, cancelMs: 20, report: (text) => reports.push(text), log: (message) => log.push(message) };
  return { server, container: new HdiContainer(server.connection, 'UNIT'), reports, log, options };
}

test('HDI deployment: the files are written with their folders and configuration, and made', async () => {
  const { server, container, options, log } = setup();
  const result = await deployFiles(container, { files: [TABLE, VIEW], configuration: [CONFIG], changedOnly: false }, options);
  assert.deepEqual([result.outcome, result.made, findingsOf(result.messages)], ['done', [TABLE.path, VIEW.path], []]);
  assert.deepEqual(server.calls, [
    'WRITE src/ src/data/ src/.hdiconfig src/data/item.hdbtable src/data/items.hdbview',
    'STATUS src/.hdiconfig',
    'MAKE_ASYNC src/.hdiconfig src/data/item.hdbtable src/data/items.hdbview',
  ]);
  assert.equal(String(server.deployed.get(TABLE.path)), TABLE.path);
  // one request for all rows of a table, and no table stays
  assert.deepEqual([server.inserts, server.openTables], [[5, 1, 3], 0]);
  // each message is logged once
  assert.deepEqual(log, result.messages);
  assert.equal(log.length, 2);
});

test('HDI deployment: files and configuration that did not change are left out', async () => {
  const { server, container, options } = setup();
  const request = { files: [TABLE, VIEW], configuration: [CONFIG] };
  await deployFiles(container, { ...request, changedOnly: true }, options);
  const same = await deployFiles(container, { ...request, changedOnly: true }, options);
  assert.deepEqual([same.outcome, same.made, same.messages], ['done', [], []]);
  assert.match(server.calls.at(-1)!, /^STATUS/);

  const changed = await deployFiles(container, { files: [file(TABLE.path, 'new'), VIEW], configuration: [CONFIG], changedOnly: true }, options);
  assert.deepEqual(changed.made, [TABLE.path]);
  // a file that the user chose is always made
  await deployFiles(container, { files: [VIEW], configuration: [CONFIG], changedOnly: false }, options);
  assert.equal(server.calls.at(-1), `MAKE_ASYNC ${VIEW.path}`);
  await deployFiles(container, { files: [VIEW], configuration: [file(CONFIG.path, '{ }')], changedOnly: true }, options);
  assert.equal(server.calls.at(-1), `MAKE_ASYNC ${CONFIG.path}`);
});

test('HDI deployment: errors with and without a position, also in a dependent file', async () => {
  const { server, container, options } = setup();
  server.problems = () => [
    { path: TABLE.path, message: 'made up: syntax error', location: '3:7' },
    { path: VIEW.path, message: 'made up: invalid column name: B: line 2 col 28 (at pos 34)' },
    { path: VIEW.path, message: 'made up: old', severity: 'WARNING' },
  ];
  const result = await deployFiles(container, { files: [TABLE], configuration: [CONFIG], changedOnly: false }, options);
  assert.equal(result.outcome, 'failed');
  assert.equal(server.deployed.size, 0);
  assert.deepEqual(findingsOf(result.messages).map(({ path, location, isError, message }) => `${path} ${location} ${isError} ${message}`), [
    'src/data/item.hdbtable 3:7 true made up: syntax error',
    'src/data/items.hdbview 0:0 true made up: invalid column name: B: line 2 col 28 (at pos 34)',
    'src/data/items.hdbview 0:0 false made up: old',
  ]);
});

test('HDI deployment: a container that someone else uses is waited for, and the progress says so', async () => {
  const { server, container, options, reports } = setup();
  server.occupy(3);
  assert.equal((await deployFiles(container, { files: [TABLE], configuration: [], changedOnly: false }, options)).outcome, 'done');
  assert.deepEqual(reports.slice(0, 3), ['waiting for the deployment of OTHER (7 of 9)', 'waiting for the deployment of OTHER (8 of 9)', 'writing the files']);

  // cancelled while it waits
  server.occupy(1000);
  const abort = new AbortController();
  const calls = server.calls.length;
  const waiting = deployFiles(container, { files: [TABLE], configuration: [], changedOnly: false }, { ...options, signal: abort.signal });
  setTimeout(() => abort.abort(new Error('stopped by the user')), 5);
  await assert.rejects(waiting, /stopped by the user/);
  assert.equal(server.calls.length, calls);
});

test('HDI deployment: a make that comes after another one says that it waits', async () => {
  const { server, container, options, reports } = setup();
  const start = container.startMake.bind(container);
  container.startMake = (...given) => {
    server.occupy(2, 'FASTER');
    return start(...given);
  };
  assert.equal((await deployFiles(container, { files: [TABLE], configuration: [], changedOnly: false }, options)).outcome, 'done');
  assert.ok(reports.includes('waiting for the deployment of FASTER (8 of 9)'), reports.join('\n'));
});

test('HDI deployment: cancelling ends the make in the container, or says that it goes on', async () => {
  for (const [hangs, outcome] of [[false, 'stopped'], [true, 'running']] as const) {
    const { server, container, options } = setup();
    server.duration = 1000;
    server.cancelHangs = hangs;
    const abort = new AbortController();
    const report = (text: string): void => {
      if (/ of 1000$/.test(text)) abort.abort(new Error('stopped by the user'));
    };
    const result = await deployFiles(container, { files: [TABLE], configuration: [], changedOnly: false }, { ...options, report, signal: abort.signal });
    assert.equal(result.outcome, outcome);
    assert.equal(server.calls.at(-1), 'CANCEL');
    assert.equal(server.deployed.size, 0);
  }
});

test('HDI deployment: a call that hangs is given up with the signal', async () => {
  const { container, options } = setup();
  container.write = () => new Promise(() => undefined);
  const abort = new AbortController();
  const hanging = deployFiles(container, { files: [TABLE], configuration: [], changedOnly: false }, { ...options, signal: abort.signal });
  setTimeout(() => abort.abort(new Error('stopped by the user')), 5);
  await assert.rejects(hanging, /stopped by the user/);
});

test('HDI undeployment: the plan has all dependents and objects, and the work files go as well', async () => {
  const { server, container, options } = setup();
  const last = file('src/data/top.hdbview');
  await deployFiles(container, { files: [TABLE, VIEW, last], configuration: [CONFIG], changedOnly: true }, options);
  server.dependents = { [TABLE.path]: [VIEW.path], [VIEW.path]: [last.path], [last.path]: [VIEW.path] };
  const plan = await planUndeploy(container, [TABLE.path], options);
  assert.deepEqual(plan, {
    files: [TABLE.path],
    dependents: [VIEW.path, last.path],
    objects: [
      { name: 'ITEM', type: 'TABLE', path: TABLE.path },
      { name: 'ITEMS', type: 'VIEW', path: VIEW.path },
      { name: 'TOP', type: 'VIEW', path: last.path },
    ],
  });
  assert.equal((await undeployFiles(container, plan, options)).outcome, 'done');
  assert.deepEqual([[...(await deployedFiles(container, options)).keys()], [...server.work.keys()]], [[CONFIG.path], ['src/', 'src/data/', CONFIG.path]]);
});

test('HDI undeployment: a failure keeps the work files', async () => {
  const { server, container, options } = setup();
  await deployFiles(container, { files: [TABLE], configuration: [], changedOnly: true }, options);
  server.problems = (_, undeploy) => undeploy.map((path) => ({ path, message: 'made up: still in use' }));
  assert.equal((await undeployFiles(container, { files: [TABLE.path], dependents: [], objects: [] }, options)).outcome, 'failed');
  assert.deepEqual([server.deployed.size, server.work.has(TABLE.path)], [1, true]);
});

test('HDI container: the deployed content, and none for a file that is not deployed', async () => {
  const { server, container, options } = setup();
  server.deployed.set(TABLE.path, Buffer.from('content'));
  assert.equal(String(await deployedContent(container, TABLE.path, options)), 'content');
  assert.equal(await deployedContent(container, VIEW.path, options), undefined);
  await assert.rejects(container.write([VIEW]), (error) => error instanceof HdiError && /no folder src/.test(error.message));
  assert.equal(server.openTables, 0);
  await assert.rejects(container.cancel('1) DROP'), /is no request/);
});

test('HDI container: a missing privilege and a missing container are explained', () => {
  const connection: Connection = { name: 'DEV', host: 'db.test', port: 30015, user: 'APP', role: 'development', tls: DEFAULT_TLS, hdi: { container: 'SHOP', user: 'SHOP_DT' } };
  const text = (error: unknown): string => toDeploymentError(error, connection).message;
  assert.match(text(new SqlError(258, 'x')), /^DEV: SHOP_DT does not have all privileges .* container SHOP\. .*GRANT_CONTAINER_API_PRIVILEGES.*T_DEFAULT_CONTAINER_USER_PRIVILEGES\.$/);
  for (const code of [328, 362]) assert.match(text(new SqlError(code, 'x')), /^DEV: the HDI container SHOP does not exist, or SHOP_DT may not see it\./);
  assert.equal(text(new SqlError(2048, 'made up')), 'DEV, HDI container SHOP: made up');
  assert.equal(text(new HdiError(-2, '1', [])), 'DEV, HDI container SHOP: The HDI call failed with return code -2.');
  assert.match(text(Object.assign(new Error('Connection closed'), { code: 'EHDBCLOSE' })), /^DEV: /);
  assert.equal(text(new Error('own')), 'own');
});

test('HDI findings: only the reason of an error counts, and each finding once', () => {
  const message = (level: number, path: string, text: string, severity = 'ERROR'): HdiMessage => ({ level, path, message: text, severity, code: '1', location: '0:0', type: 'HDI' });
  const messages = [
    message(4, 'a', 'failed'), message(5, 'a', 'reason'), message(5, 'a', 'info', 'INFO'), message(5, 'a', 'reason'),
    message(4, 'b', 'alone'), message(5, 'c', 'other file'), message(2, '', 'making... failed'), message(0, '', 'all failed'),
  ];
  assert.deepEqual(findingsOf(messages).map((finding) => `${finding.path} ${finding.message}`), ['a reason', 'b alone', 'c other file']);
  assert.equal(reasonOf(messages.slice(-2)), 'making... failed');
  assert.equal(reasonOf([]), undefined);
  assert.equal(logLine({ ...messages[1], location: '2:3' }), '          ERROR: reason (a:2:3)');
  assert.equal(logLine(messages[2]), '          info');
});

test('HDI findings: the log of the HDI Deployer', () => {
  const server = { origin: 'server', level: 5, type: 'PLUGIN', path: 'src/v.hdbview', severity: 'ERROR', message_code: 8201003, message: 'made up', location: '3:5' };
  const log = ['{"origin":"@sap/hdi-deploy","severity":"ERROR","message":"x"}', JSON.stringify(server), 'no JSON', 'null', '{"origin":"server"}', ''].join('\n');
  assert.deepEqual(findingsOf(readStructuredLog(log)), [{ isError: true, code: '8201003', message: 'made up', path: 'src/v.hdbview', location: '3:5' }]);
});

test('HDI findings: the position of a message', () => {
  const text = 'VIEW "V" AS SELECT A, Größe, B\r\n  FROM "ns::T"\n    WHERE NOPE = 1';
  const at = (location: string, message = ''): string => {
    const { line, start, end } = rangeOfHdiMessage({ location, message }, text);
    return `${line}:${text.split(/\r?\n/)[line].slice(start, end)}`;
  };
  assert.equal(at('1:20-21'), '0:A');
  // the whole name in quotes, also when only its start is given
  assert.equal(at('2:8'), '1:"ns::T"');
  assert.equal(at('0:0', 'invalid table name: ns::T: line 3 col 8 (at pos 40)'), '1:"ns::T"');
  // characters are counted, and not bytes
  assert.equal(at('1:30'), '0:B');
  assert.equal(at('2:8-15'), '1:"ns::T"');
  assert.equal(at('3:11'), '2:NOPE');
  // an end after the line is ignored
  assert.equal(at('3:11-99'), '2:NOPE');
  // the statement of the database has a line more, or not
  assert.equal(at('0:0', 'invalid column name: NOPE: line 4 col 11 (at pos 60)'), '2:NOPE');
  assert.equal(at('0:0', 'invalid column name: NOPE: line 3 col 11 (at pos 60)'), '2:NOPE');
  // at another word the position is not the one of the file
  assert.equal(at('0:0', 'invalid name: "ns::T": line 9 col 11'), '1:ns::T');
  assert.equal(at('', 'nothing to find'), '0:VIEW "V" AS SELECT A, Größe, B');
  assert.equal(at('99:1'), '2:WHERE NOPE = 1');
});

test('HDI module: the configuration files of the deployed ones', () => {
  const all = ['src/other/.hdinamespace', 'src/data/.hdinamespace', 'src/.hdinamespace', 'src/.hdiconfig', 'cfg/.hdiconfig', 'src/data/x.hdbview'];
  assert.deepEqual(configurationFor([TABLE.path], all), ['src/.hdiconfig', 'src/.hdinamespace', 'src/data/.hdinamespace']);
  assert.deepEqual(configurationFor(['src/.hdiconfig', 'cfg/a.hdbsynonymconfig'], all), ['cfg/.hdiconfig', 'src/.hdinamespace']);
  assert.deepEqual(foldersOf([TABLE.path, 'cfg/x']), ['src/', 'cfg/', 'src/data/'].sort((a, b) => a.length - b.length || (a < b ? 1 : -1)));
});

test('HDI module: files that are left out, refused, or found in another folder', () => {
  const ignored = ignoredBy('src/a.hdbtable\r\n\n# comment\nsrc/*_2.hdbtable\n./src/old/\n');
  assert.deepEqual(['src/a.hdbtable', 'src/b_2.hdbtable', 'src/old/deep/x.hdbview', 'src/b.hdbtable', 'src/sub/b_2.hdbtable'].filter(ignored), ['src/a.hdbtable', 'src/b_2.hdbtable', 'src/old/deep/x.hdbview']);
  assert.equal(ignoredBy('')('src/a'), false);

  const template = Buffer.from('{ "S": { "target": { "schema.configure": "service/schema" } } }');
  assert.match(problemOf('cfg/s.hdbsynonymconfig', template)!, /^s\.hdbsynonymconfig takes values .*@sap\/hdi-deploy\.$/);
  assert.match(problemOf('src/s.hdbsynonymtemplate', Buffer.from('{}'))!, /^s\.hdbsynonymtemplate/);
  assert.equal(problemOf('cfg/s.hdbsynonymconfig', Buffer.from('{ "S": {} }')), undefined);
  assert.equal(problemOf('src/s.hdbsynonym', template), undefined);
  assert.match(problemOf(`src/${'x'.repeat(510)}`, Buffer.from(''))!, /more than 511 characters/);

  assert.deepEqual(localPaths('src/a.hdbview'), ['src/a.hdbview']);
  assert.deepEqual(localPaths('lib/base/a.hdbview'), ['lib/base/a.hdbview', 'node_modules/base/src/a.hdbview']);
  assert.deepEqual(localPaths('lib/@my/base/b/a.hdbview').at(-1), 'node_modules/@my/base/src/b/a.hdbview');
  assert.deepEqual([localPaths('../a'), localPaths('src//a'), localPaths('')], [[], [], []]);
});

test('HDI deployment: removed files are undeployed with the same make', async () => {
  const { server, container, options } = setup();
  const other = file('src/data/part.hdbtable');
  await deployFiles(container, { files: [TABLE, VIEW], configuration: [CONFIG], changedOnly: false }, options);
  const request = { files: [other, VIEW], configuration: [CONFIG], changedOnly: false, undeploy: [TABLE.path] };
  server.problems = (_, undeploy) => undeploy.map((path) => ({ path, message: 'made up: still in use' }));
  assert.equal((await deployFiles(container, request, options)).outcome, 'failed');
  assert.deepEqual([server.deployed.has(TABLE.path), server.deployed.has(other.path), server.work.has(TABLE.path)], [true, false, true]);
  server.problems = () => [];
  assert.equal((await deployFiles(container, request, options)).outcome, 'done');
  assert.deepEqual([server.deployed.has(TABLE.path), server.deployed.has(other.path), server.work.has(TABLE.path)], [false, true, false]);

  // nothing but a removal
  server.calls.length = 0;
  assert.equal((await deployFiles(container, { files: [], configuration: [], changedOnly: false, undeploy: [other.path] }, options)).outcome, 'done');
  assert.deepEqual(server.calls.map((call) => call.split(' ')[0]), ['MAKE_ASYNC', 'DELETE']);
});

test('HDI deployment: a simulated make reports the errors and changes nothing', async () => {
  const { server, container, options } = setup();
  await deployFiles(container, { files: [TABLE], configuration: [CONFIG], changedOnly: false }, options);
  const before = await deployedFiles(container, options);
  assert.equal(before.get(TABLE.path), createHash('sha256').update(TABLE.content).digest('hex'));
  const request = { files: [file(TABLE.path, 'new'), VIEW], configuration: [CONFIG], changedOnly: false };
  const simulate = { ...options, simulate: true };
  assert.equal((await deployFiles(container, request, simulate)).outcome, 'done');
  assert.equal((await deployFiles(container, { ...request, undeploy: [TABLE.path], files: [] }, simulate)).outcome, 'done');
  assert.deepEqual(await deployedFiles(container, options), before);
  server.problems = () => [{ path: VIEW.path, message: 'made up: invalid' }];
  const failed = await deployFiles(container, request, simulate);
  assert.deepEqual([failed.outcome, findingsOf(failed.messages).map(({ path }) => path)], ['failed', [VIEW.path]]);
});

test('HDI deployment: several deployed files are read with one call', async () => {
  const { server, container, options } = setup();
  await deployFiles(container, { files: [TABLE, VIEW], configuration: [CONFIG], changedOnly: false }, options);
  server.calls.length = 0;
  const contents = await container.readAllDeployed([TABLE.path, VIEW.path]);
  assert.deepEqual([...contents].map(([path, content]) => `${path}: ${content}`), [TABLE, VIEW].map(({ path }) => `${path}: ${path}`));
  assert.equal((await container.readAllDeployed([])).size, 0);
  assert.equal(server.calls.length, 1);
});

test('HDI deployment: a hash that the container leaves out comes from the content', async () => {
  const { server, container, options } = setup();
  await deployFiles(container, { files: [TABLE, VIEW], configuration: [CONFIG], changedOnly: false }, options);
  const all = await deployedFiles(container, options);
  server.hashesWorkFilesOnly = true;
  await container.delete([TABLE.path, VIEW.path]);
  assert.deepEqual([...(await deployedFiles(container, options)).values()], [all.get(CONFIG.path), '', '']);
  assert.deepEqual(await deployedFiles(container, options, [TABLE.path, VIEW.path, 'src/none.hdbview']), all);
});
