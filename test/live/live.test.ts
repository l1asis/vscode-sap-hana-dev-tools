/**
 * The live access against a SAP HANA system (`docs/specs/connectivity/live-access.md` §6). Run with
 * `npm run test:live`. Each test is skipped while the variables that it needs are missing.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as net from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { Catalog } from '../../src/connectivity/catalog';
import { CatalogGraph } from '../../src/connectivity/catalog-diagram';
import { analyzeDocument } from '../../src/analyzer/dispatch';
import { SchemaIndex } from '../../src/analyzer/schema-index';
import type { AnalyzerDiagnostic } from '../../src/analyzer/types';
import { formOf, readSample, sampleRows, widthOf } from '../../src/connectivity/csv-file';
import { checkFile, hasHeader, matchColumns, sendRows, type ImportMode, type ImportPlan } from '../../src/connectivity/data-import';
import { fileOf, type CatalogKind, type CatalogObject } from '../../src/connectivity/catalog-objects';
import { CatalogCache, FileCatalog } from '../../src/connectivity/editor-catalog';
import type { HttpClient } from '../../src/connectivity/http';
import { BindingFiles } from '../../src/connectivity/binding-files';
import { defaultFilter, emptyDiagramFile } from '../../src/diagram/diagram-file';
import { NODE_KINDS } from '../../src/diagram/database-diagram';
import { asHdiUser, parseConnection } from '../../src/connectivity/connection-settings';
import { readDatabaseInfo } from '../../src/connectivity/database-info';
import { HdiContainer, readContainerStatus } from '../../src/connectivity/hdi-container';
import { DebugAdapter, type ProtocolMessage } from '../../src/connectivity/debug-adapter';
import { DebugClient } from '../../src/connectivity/debug-client';
import { deployedContent, deployedFiles, deployFiles, planUndeploy, undeployFiles } from '../../src/connectivity/hdi-deployment';
import { findingsOf, reasonOf } from '../../src/connectivity/hdi-findings';
import { connectHdb } from '../../src/connectivity/hdb-driver';
import { createHttpClient } from '../../src/connectivity/node-http';
import { openConnection } from '../../src/connectivity/open-connection';
import { Repository, type ActivationResult } from '../../src/connectivity/repository';
import { fileKey, packagePath, type RepositoryFile } from '../../src/connectivity/repository-names';
import {
  activateFiles,
  assignedLists,
  changeChoice,
  checkChange,
  checkFiles,
  compareFiles,
  deleteFile,
  messageOf,
  needsActivation,
  readFiles,
  saveFiles,
  type LocalFile,
  type OperationOptions,
} from '../../src/connectivity/repository-sync';
import type { VersionRecord } from '../../src/connectivity/version-store';
import { comparePackages, downloadPlan, localSystem, withLineEnds, type LocalPackages } from '../../src/connectivity/repository-packages';
import { exportWriter, readOptions, type ExportOptions } from '../../src/connectivity/export-formats';
import { countIn } from '../../src/connectivity/export-progress';
import { rangeOfFinding, rangeOfHdiMessage, rangeOfSqlError } from '../../src/connectivity/finding-position';
import { RestError } from '../../src/connectivity/rest-error';
import { explainSelected } from '../../src/connectivity/explain-statements';
import { CROSS_PRODUCT_RULE, crossesOf, verdictOn } from '../../src/connectivity/plan-check';
import { REST_INFO_PATH } from '../../src/connectivity/rest-info';
import { RestSession } from '../../src/connectivity/rest-session';
import { findStatements } from '../../src/connectivity/run-statements';
import { delimited, SqlError, type LastingSession, type SqlConnection, type SqlSession } from '../../src/connectivity/sql';
import { SqlConsole } from '../../src/connectivity/sql-console';
import { isCut, planAccess, SqlRun, type ExportRequest, type RunHost } from '../../src/connectivity/sql-run';
import { typedValue } from '../../src/connectivity/sql-values';
import { XlsxWriter } from '../../src/connectivity/xlsx';
import { allRowsSql, countSql, isSortable, operatorsFor, PreviewSession, previewSql, queryStatement } from '../../src/connectivity/data-preview';
import type { FilterOperator, FilterView, SortView } from '../../src/connectivity/results-protocol';
import { parameterArguments, parameterFields } from '../../src/connectivity/view-parameters';
import { REPO_ROOT } from '../helpers/conformance';
import {
  DOUBLE_BLOCK_FORMS, ETAG_FORMS, KEYWORD_TEXTS, NO_KEYWORD_FORMS, REJECTED_BLOCK_FORMS, RETAIN_ORDER_FORMS, VALID_BLOCK_FORMS, WRONG_CASE_FORMS,
  XSA_CLAUSE_FORMS, XSA_SETTING_FORMS,
} from '../helpers/odata-block-forms';
import { readLiveSettings, type LiveSettings, type Login } from './settings';
import { HDI_PROBES } from './hdi-probes';
import { REPOSITORY_PROBES } from './repository-probes';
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
  hdiApp: 'HANA_TEST_HDI_APP_USER and HANA_TEST_HDI_APP_PASSWORD',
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

/** A session that only the caller uses, once the login is known to work. */
const ownSession = async (login: Login, more: { readonly exactValues?: boolean } = {}): Promise<LastingSession> => {
  await session(login);
  return connectHdb({ ...settings.sql!, ...login, ...more, tls: settings.sql!.tls && { ca } });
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

test('live: a service binding opens a session for each of its two users', { skip: missing('sql', 'container', 'hdiUser', 'hdiApp') }, async (t) => {
  const { sql, container, hdiUser, hdiApp } = settings as Required<LiveSettings>;
  // a wrong password fails here, and is not sent a second time
  await Promise.all([session(hdiUser), session(hdiApp)]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-live-'));
  try {
    // no service broker here: the binding is written by hand, with one password that is put together
    const [first, second] = [hdiUser.password.slice(0, 5), hdiUser.password.slice(5)];
    const credentials = {
      schema: container, host: sql.host, port: String(sql.port), certificate: ca, tags: ['hana'],
      user: hdiApp.user, password: hdiApp.password, hdi_user: hdiUser.user, hdi_password: ['first', 'second'],
    };
    const provided = [{ name: 'live', credentials }, { name: 'first', credentials: { hdi_password: first } }, { name: 'second', credentials: { hdi_password: second } }];
    fs.writeFileSync(path.join(dir, 'default-env.json'), JSON.stringify({ VCAP_SERVICES: { 'user-provided': provided } }), { mode: 0o600 });
    const files = new BindingFiles(() => [{ name: 'live', path: dir }]);
    const binding = { file: 'default-env.json', service: 'live' };
    const connection = parseConnection({ name: 'LIVE', role: 'test', tls: { enabled: sql.tls }, binding }, (ref, place) => files.service(ref, place), 'workspace');
    assert.ok(!('problem' in connection), 'problem' in connection ? connection.problem : '');
    const service = files.service(binding, 'workspace');
    assert.ok(!('problem' in service));

    const app = await openConnection(connection, service.credentials);
    try {
      const [row] = await app.query('SELECT CURRENT_USER AS U, CURRENT_SCHEMA AS S FROM SYS.DUMMY');
      assert.deepEqual({ ...row }, { U: hdiApp.user, S: container });
      const [schema] = await app.query('SELECT HAS_PRIVILEGES FROM SYS.SCHEMAS WHERE SCHEMA_NAME = ?', [container]);
      assert.equal(schema?.HAS_PRIVILEGES, 'TRUE');
      // why a feature has to choose between the two
      await assert.rejects(readContainerStatus(app, container), (error) => error instanceof SqlError && error.code === 258);
    } finally {
      await app.close();
    }
    const deployer = await openConnection(asHdiUser(connection), { password: service.credentials.hdiPassword });
    try {
      assert.match((await readContainerStatus(deployer, container)).requestId, /^\d+$/);
      assert.match((await readDatabaseInfo(deployer)).version, /^\d/);
      // a schema is accepted without a privilege for it, so a login with one shows nothing about the container
      await deployer.query(`SET SCHEMA ${delimited(container)}`);
    } finally {
      await deployer.close();
    }
    t.diagnostic(`sessions of ${hdiApp.user} and ${hdiUser.user}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('live: files are deployed to the HDI container, fail with positions, and are undeployed', { skip: missing('sql', 'container', 'hdiUser') }, async (t) => {
  const container = new HdiContainer(await session(settings.hdiUser!), settings.container!);
  // the folder of a module below the root, so that the files of another one are not touched
  const name = `vscode_${randomBytes(6).toString('hex')}`;
  const file = (path: string, text: string) => ({ path: `${name}/src/${path}`, content: Buffer.from(text) });
  const plugin = (id: string) => ({ plugin_name: `com.sap.hana.di.${id}` });
  const configuration = [
    file('.hdiconfig', JSON.stringify({ plugin_version: '2.0.0.0', file_suffixes: { hdbtable: plugin('table'), hdbview: plugin('view') } })),
    file('.hdinamespace', JSON.stringify({ name, subfolder: 'ignore' })),
  ];
  const table = (columns: string) => file('item.hdbtable', `COLUMN TABLE "${name}::ITEM" (${columns})`);
  const view = (columns: string) => file('data/items.hdbview', `VIEW "${name}::ITEMS" AS\n  SELECT "ID", ${columns}\n  FROM "${name}::ITEM"`);
  const both = [table('"ID" INTEGER, "PRICE" INTEGER'), view('"PRICE"')];
  const deploy = (files: typeof both, changedOnly = false) => deployFiles(container, { files, configuration, changedOnly });
  /** The findings as the file, the line and the marked text. */
  const placed = ({ messages }: Awaited<ReturnType<typeof deploy>>, files: typeof both): string[] =>
    findingsOf(messages).map((finding) => {
      const text = String(files.find(({ path }) => path === finding.path)?.content);
      const { line, start, end } = rangeOfHdiMessage(finding, text);
      return `${path.posix.basename(finding.path)}:${line}:${text.split('\n')[line].slice(start, end)}`;
    });
  try {
    const first = await deploy(both, true);
    assert.deepEqual([first.outcome, first.made.length], ['done', 2], reasonOf(first.messages));
    const again = await deploy(both, true);
    assert.deepEqual([again.outcome, again.made], ['done', []]);

    const wrong = [view('"NONE"')];
    const failed = await deploy(wrong);
    assert.deepEqual([failed.outcome, placed(failed, wrong)], ['failed', ['items.hdbview:1:"NONE"']]);
    // the view depends on the column, and is not part of the request
    const dependent = await deploy([table('"ID" INTEGER')]);
    assert.deepEqual([dependent.outcome, placed(dependent, both)], ['failed', ['items.hdbview:1:"PRICE"']]);
    t.diagnostic(`error in a dependent file: ${findingsOf(dependent.messages)[0].message}`);
    assert.equal(String(await deployedContent(container, both[0].path)), String(both[0].content));
    assert.equal(await deployedContent(container, `${name}/src/none.hdbview`), undefined);

    const plan = await planUndeploy(container, [both[0].path]);
    assert.deepEqual([plan.dependents, plan.objects.map((object) => `${object.type} ${object.name}`)], [[both[1].path], [`TABLE ${name}::ITEM`, `VIEW ${name}::ITEMS`]]);
    assert.equal((await undeployFiles(container, plan)).outcome, 'done');
    assert.deepEqual([...(await deployedFiles(container)).keys()].filter((path) => path.startsWith(name)).sort(), configuration.map(({ path }) => path).sort());
  } finally {
    const left = [...(await deployedFiles(container)).keys()].filter((path) => path.startsWith(`${name}/`));
    if (left.length) await undeployFiles(container, { files: left, dependents: [], objects: [] });
    await container.delete([...both, ...configuration].map(({ path }) => path));
    await container.delete([`${name}/src/data/`, `${name}/src/`, `${name}/`]);
  }
});

test('live: changed files are checked and deployed together with removed ones', { skip: missing('sql', 'container', 'hdiUser') }, async (t) => {
  const container = new HdiContainer(await session(settings.hdiUser!), settings.container!);
  const name = `vscode_${randomBytes(6).toString('hex')}`;
  const file = (path: string, text: string) => ({ path: `${name}/src/${path}`, content: Buffer.from(text) });
  const plugin = (id: string) => ({ plugin_name: `com.sap.hana.di.${id}` });
  const configuration = [
    file('.hdiconfig', JSON.stringify({ plugin_version: '2.0.0.0', file_suffixes: { hdbtable: plugin('table'), hdbview: plugin('view') } })),
    file('.hdinamespace', JSON.stringify({ name, subfolder: 'ignore' })),
  ];
  const table = (id: string) => file(`${id}.hdbtable`, `COLUMN TABLE "${name}::${id}" ("ID" INTEGER)`);
  const view = (id: string) => file('items.hdbview', `VIEW "${name}::ITEMS" AS SELECT "ID" FROM "${name}::${id}"`);
  const [old, other] = [table('OLD'), table('NEW')];
  const deployed = async (): Promise<string[]> => [...(await deployedFiles(container))].filter(([path]) => path.startsWith(`${name}/`)).map(([path, hash]) => `${path} ${hash}`).sort();
  const run = (files: (typeof old)[], undeploy: string[], simulate = false) => deployFiles(container, { files, configuration, changedOnly: false, undeploy }, { simulate });
  try {
    assert.equal((await run([old, view('OLD')], [])).outcome, 'done');
    const before = await deployed();
    assert.deepEqual(before, [...configuration, old, view('OLD')].map(({ path, content }) => `${path} ${createHash('sha256').update(content).digest('hex')}`).sort());

    // the view still needs the table, and is not part of the request
    for (const simulate of [true, false]) {
      const failed = await run([other], [old.path], simulate);
      assert.deepEqual([failed.outcome, [...new Set(findingsOf(failed.messages).map(({ path }) => path))]], ['failed', [view('OLD').path]]);
      if (simulate) t.diagnostic(`simulated: ${findingsOf(failed.messages)[0].message}`);
    }
    assert.equal((await run([other, view('NEW')], [old.path], true)).outcome, 'done');
    assert.deepEqual(await deployed(), before);
    assert.equal((await run([other, view('NEW')], [old.path])).outcome, 'done');
    assert.deepEqual((await deployed()).map((line) => line.split(' ')[0]), [...configuration, other, view('NEW')].map(({ path }) => path).sort());
    assert.deepEqual([...(await container.readAllDeployed([other.path, view('NEW').path]))].map(([path, content]) => `${path} ${content}`).sort(), [other, view('NEW')].map(({ path, content }) => `${path} ${content}`).sort());
  } finally {
    const left = (await deployed()).map((line) => line.split(' ')[0]);
    if (left.length) await undeployFiles(container, { files: left, dependents: [], objects: [] });
    await container.delete([...configuration, old, other, view('OLD')].map(({ path }) => path));
    await container.delete([`${name}/src/`, `${name}/`]);
  }
});

/** The objects of the catalog test, without their prefix. A `$` in a statement stands for it. */
const CATALOG_OBJECTS: readonly (readonly [kind: CatalogKind, name: string, ddl: string])[] = [
  ['table', 'PARENT', `CREATE COLUMN TABLE "$PARENT" (ID INTEGER NOT NULL, SUB NVARCHAR(10) NOT NULL, NAME NVARCHAR(20) COMMENT 'the name', PRIMARY KEY (SUB, ID)) COMMENT 'a parent'`],
  ['table', 'app::Child', `CREATE COLUMN TABLE "$app::Child" (ID BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, "p Sub" NVARCHAR(10), P_ID INTEGER, D DECIMAL, E DECIMAL(5,0), T TIMESTAMP, H INTEGER HIDDEN, CONSTRAINT "$FK" FOREIGN KEY ("p Sub", P_ID) REFERENCES "$PARENT" (SUB, ID) ON DELETE CASCADE, CONSTRAINT "$UQ" UNIQUE (E, P_ID))`],
  ['table', 'Q"x%_', `CREATE ROW TABLE "$Q""x%_" (A INTEGER)`],
  ['tableType', 'TT', `CREATE TYPE "$TT" AS TABLE (ID INTEGER, NAME NVARCHAR(5))`],
  ['view', 'V', `CREATE VIEW "$V" (IN P DECIMAL(9,3)) AS SELECT ID, NAME FROM "$PARENT" WHERE ID > :P`],
  ['procedure', 'P', `CREATE PROCEDURE "$P" (IN A INTEGER DEFAULT 1, OUT B "$TT", INOUT C DECIMAL, IN T TABLE (X INTEGER, "y" DECIMAL(5,2))) LANGUAGE SQLSCRIPT AS BEGIN /* mine */ B = SELECT ID, NAME FROM "$PARENT"; END`],
  ['function', 'F', `CREATE FUNCTION "$F" (A INTEGER) RETURNS TABLE (X INTEGER) AS BEGIN RETURN SELECT ID AS X FROM "$PARENT" WHERE ID = :A; END`],
  ['library', 'L', `CREATE LIBRARY "$L" LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v CONSTANT INTEGER = 1; PRIVATE FUNCTION f(IN x INTEGER) RETURNS r INTEGER AS BEGIN r = :x; END; END`],
  ['sequence', 'S', `CREATE SEQUENCE "$S"`],
  ['synonym', 'Y', `CREATE SYNONYM "$Y" FOR "$PARENT"`],
  ['trigger', 'R', `CREATE TRIGGER "$R" AFTER INSERT ON "$PARENT" FOR EACH STATEMENT BEGIN DECLARE X INTEGER; X = 1; END`],
];

test('live: the catalog has every kind of object, with its parts and its definition', { skip: missing('sql', 'developer') }, async (t) => {
  const connection = await session(settings.developer!);
  const prefix = `CAT_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const made: (readonly [CatalogKind, string])[] = [];
  try {
    for (const [kind, name, ddl] of CATALOG_OBJECTS) {
      await connection.query(ddl.replaceAll('"$', `"${prefix}`));
      made.unshift([kind, prefix + name]);
    }
    const catalog = new Catalog(connection);
    const schema = (await catalog.ownSchemas())[0].name;
    assert.equal((await catalog.schemas()).items[0].name, schema);

    const found = new Map<string, CatalogObject>();
    for (const kind of new Set(CATALOG_OBJECTS.map(([k]) => k))) {
      const { items } = await catalog.objects(kind, schema, { filter: prefix.toLowerCase() });
      assert.deepEqual(items.map(({ name }) => name).sort(), made.filter(([k]) => k === kind).map(([, name]) => name).sort(), kind);
      for (const item of items) found.set(item.name.slice(prefix.length), item);
    }
    assert.deepEqual((await catalog.objects('table', schema, { filter: 'q"x%_' })).items.map(({ name }) => name), [`${prefix}Q"x%_`]);

    const read = async (name: string) => catalog.read(found.get(name)!);
    const child = await read('app::Child');
    assert.deepEqual(child.object.columns?.map(({ name, type, key, generated, hidden }) => [name, type, key, !!generated, !!hidden]), [
      ['ID', 'BIGINT', true, true, false],
      ['p Sub', 'NVARCHAR(10)', false, false, false],
      ['P_ID', 'INTEGER', false, false, false],
      ['D', 'DECIMAL', false, false, false],
      ['E', 'DECIMAL(5,0)', false, false, false],
      ['T', 'TIMESTAMP', false, false, false],
      ['H', 'INTEGER', false, false, true],
    ]);
    assert.deepEqual([child.object.primaryKey, child.object.uniqueKeys], [['ID'], [['E', 'P_ID']]]);
    const [relation] = child.object.relations!;
    assert.deepEqual([relation.target, relation.sourceColumns, relation.targetColumns, relation.onDelete], [{ schema, name: `${prefix}PARENT` }, ['p Sub', 'P_ID'], ['SUB', 'ID'], 'CASCADE']);
    const parent = await read('PARENT');
    assert.deepEqual([parent.object.comment, parent.object.columns?.[2].comment, parent.object.primaryKey, parent.triggers.map(({ name }) => name)], ['a parent', 'the name', ['SUB', 'ID'], [`${prefix}R`]]);
    const view = await read('V');
    assert.deepEqual([view.object.columns?.map(({ name }) => name), view.object.parameters?.map(({ name, type }) => [name, type])], [['ID', 'NAME'], [['P', 'DECIMAL(9,3)']]]);
    const procedure = await read('P');
    assert.deepEqual(procedure.object.parameters?.map(({ name, mode, type, hasDefault }) => [name, mode, type, hasDefault]), [
      ['A', 'IN', 'INTEGER', true],
      ['B', 'OUT', `"${schema}"."${prefix}TT"`, false],
      ['C', 'INOUT', 'DECIMAL', false],
      ['T', 'IN', 'TABLE ("X" INTEGER, "y" DECIMAL(5,2))', false],
    ]);
    assert.deepEqual(procedure.others.map(({ name, columns }) => [name, columns?.length]), [[`${prefix}TT`, 2]]);
    const table = await read('F');
    assert.deepEqual([table.object.returns, table.object.columns?.map(({ name }) => name), table.object.parameters?.length], ['TABLE', ['X'], 1]);
    const { members, variables } = (await read('L')).object;
    assert.deepEqual([members?.map(({ name, access }) => [name, access]), variables?.map(({ name, access }) => [name, access])], [[['F', 'PRIVATE']], [['V', 'PUBLIC']]]);
    assert.equal((await catalog.targetOf(found.get('Y')!))?.name, `${prefix}PARENT`);

    for (const [name, object] of found) {
      const { text } = await catalog.definition(object);
      assert.match(text, /^\s*CREATE /i, name);
      if (name === 'P') assert.match(text, /\/\* mine \*\//, 'the text of the author');
    }
    await assert.rejects(catalog.definition({ kind: 'table', schema, name: `${prefix}GONE` }), /does not exist any more/);

    // the editor reads all kinds in one statement, with the same result (editor-catalog.md §3)
    const indexed = [...found.values()].filter(({ kind }) => kind !== 'trigger');
    const sorted = (objects: readonly CatalogObject[]): CatalogObject[] => [...objects].sort((a, b) => (a.name < b.name ? -1 : 1));
    const named = sorted(await catalog.named([...indexed, { schema, name: `${prefix}GONE` }]));
    assert.deepEqual(named, sorted(indexed));
    const described = await catalog.describe(named);
    for (const [i, { details, flexible }] of described.entries()) {
      const { relations: _, ...object } = (await catalog.read(named[i])).object;
      // only the Catalog view shows the parameters of a view
      const { parameters: __, ...view } = object;
      assert.deepEqual([details.object, flexible], [object.kind === 'view' ? view : object, false]);
    }
    const starting = async (typed: string): Promise<string[]> => (await catalog.starting(schema, typed)).objects.map(({ name }) => name).sort();
    assert.deepEqual(await starting(prefix.toLowerCase()), named.map(({ name }) => name).sort());
    assert.ok((await starting('chil')).includes(`${prefix}app::Child`), 'the last part of a name');
    assert.ok((await catalog.schemaNames()).names.includes(schema));

    if (settings.unprivileged) {
      // without a privilege nothing is there, and nothing fails
      const other = new Catalog(await session(settings.unprivileged));
      assert.deepEqual((await other.objects('table', schema, { filter: prefix })).items, []);
      await connection.query(`GRANT EXECUTE ON "${prefix}P" TO ${delimited(settings.unprivileged.user)}`);
      const [seen] = (await other.objects('procedure', schema, { filter: prefix })).items;
      assert.equal((await other.read(seen)).object.parameters?.length, 4);
      await assert.rejects(other.definition(seen), /does not show the definition/);
    } else t.diagnostic(`not checked without ${NAMES.unprivileged}`);
  } finally {
    const kinds: Readonly<Partial<Record<CatalogKind, string>>> = { tableType: 'TYPE' };
    for (const [kind, name] of made) await connection.query(`DROP ${kinds[kind] ?? kind.toUpperCase()} ${delimited(name)}`);
  }
});

test('live: the catalog starts with the schema of the HDI container', { skip: missing('sql', 'container', 'hdiApp') }, async () => {
  const catalog = new Catalog(await session(settings.hdiApp!), settings.container);
  assert.deepEqual((await catalog.schemas()).items[0], { name: settings.container, own: 'container' });
});

test('live: the editor finds what the names of a file stand for', { skip: missing('sql', 'developer') }, async () => {
  const connection = await session(settings.developer!);
  const prefix = `EDC_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const statements: string[] = [];
  const catalog = new Catalog({
    query: (sql, parameters) => {
      statements.push(sql);
      return connection.query(sql, parameters);
    },
    call: (sql, parameters) => connection.call(sql, parameters),
  });
  const cache = new CatalogCache('LIVE', {
    run: (work) => work(catalog),
    changed: () => undefined,
    refused: (error) => assert.fail(error),
    stopped: (error) => assert.fail(String(error)),
  });
  const lookup = async (name: string, schema?: string, text = '') => {
    for (;;) {
      const file = new FileCatalog(cache, { text, languageId: 'hanasql' }, false);
      const found = file.lookup(schema === undefined ? { name } : { schema, name }, false);
      if (!file.missing) return found;
      await cache.whenIdle();
    }
  };
  try {
    for (const ddl of [`CREATE COLUMN TABLE "${prefix}T" (ID INTEGER)`, `CREATE COLUMN TABLE "${prefix}FLEX" (ID INTEGER) WITH SCHEMA FLEXIBILITY`, `CREATE SYNONYM "${prefix}Y" FOR "${prefix}T"`]) await connection.query(ddl);
    cache.start();
    const [table] = await lookup(`${prefix}T`);
    assert.deepEqual([table.kind, table.connection, table.columns?.map(({ name }) => name), table.columnsComplete], ['table', 'LIVE', ['ID'], undefined]);
    assert.equal((await lookup(`${prefix}FLEX`))[0].columnsComplete, false);
    const [synonym] = await lookup(`${prefix}Y`);
    const sent = statements.length;
    assert.equal((await lookup(synonym.target!.object, synonym.target!.schema))[0].name, `${prefix}T`);
    assert.equal(statements.length, sent, 'the target came with the synonym');
    assert.deepEqual(await lookup(`${prefix}GONE`), []);

    // a public synonym, also behind DEFAULT SCHEMA, and the schemas
    const [dummy] = await lookup('DUMMY');
    assert.deepEqual([dummy.kind, dummy.schema, dummy.target], ['synonym', 'PUBLIC', { schema: 'SYS', object: 'DUMMY' }]);
    assert.deepEqual(await lookup(`${prefix}T`, undefined, 'SET SCHEMA SYS;'), []);
    assert.ok(new FileCatalog(cache, { text: '', languageId: 'hanasql' }, false).hasSchema('SYS'));

    // an object of the current schema wins over a public synonym of the same name, for the database too
    const isFree = async (): Promise<boolean> => !(await catalog.objects('table', table.schema!, { filter: 'DATA_TYPES' })).items.some(({ name }) => name === 'DATA_TYPES');
    if (await isFree()) {
      await connection.query('CREATE COLUMN TABLE DATA_TYPES (ONLY_HERE INTEGER)');
      try {
        await connection.query('SELECT ONLY_HERE FROM DATA_TYPES');
        assert.equal((await lookup('DATA_TYPES'))[0].kind, 'table');
      } finally {
        await connection.query('DROP TABLE DATA_TYPES');
      }
    }
  } finally {
    cache.stop();
    await connection.query(`DROP SYNONYM "${prefix}Y"`).catch(() => undefined);
    for (const name of ['T', 'FLEX']) await connection.query(`DROP TABLE "${prefix}${name}"`).catch(() => undefined);
  }
});

/** A run of `sql` in a session of its own, with `values` for its placeholders. The caller closes it. */
async function runSql(sql: string, values: readonly (string | null)[] = [], started: (run: SqlRun) => void = () => undefined): Promise<SqlRun> {
  const { statements, unclearFrom } = findStatements(sql);
  assert.equal(unclearFrom, undefined);
  const run = new SqlRun(await connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true }), statements, {
    ask: async (_, parameters) =>
      parameters.map(({ type }, i) => {
        const typed = typedValue(values[i], type);
        return 'value' in typed ? typed.value : assert.fail(typed.problem);
      }),
    // no statement of these tests changes something that stays
    confirm: async () => true,
    changed: () => undefined,
  });
  started(run);
  await run.start();
  return run;
}
const statesOf = (run: SqlRun): string[] => run.reports.map(({ state, error }) => (error ? `${state} ${error.code}` : state));

test('live: SQL runs with values for its placeholders, and its results have every digit', { skip: missing('sql', 'developer') }, async () => {
  const text = '\u{1f600}'.repeat(1500);
  const run = await runSql(
    `CREATE LOCAL TEMPORARY COLUMN TABLE #RUN (ID BIGINT, NAME NVARCHAR(20), PRICE DECIMAL(10,2), AT TIMESTAMP, OK BOOLEAN, BYTES VARBINARY(4), LONGTEXT NCLOB);
INSERT INTO #RUN (ID, NAME, PRICE, AT, OK, BYTES, LONGTEXT) VALUES (?, ?, ?, ?, ?, ?, ?);
INSERT INTO #RUN (ID, NAME) VALUES (1, '');
SELECT * FROM #RUN ORDER BY ID DESC;
EXPLAIN PLAN SET STATEMENT_NAME = 'LIVE_RUN' FOR SELECT * FROM DUMMY;
DO BEGIN SELECT 1 AS A, 2 AS A FROM DUMMY; SELECT 3 AS B FROM DUMMY; END;
DELETE FROM EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME = 'LIVE_RUN';`,
    ['9223372036854775807', 'gr\u00fcn', '-1.5', '2024-02-03 04:05:06.1234567', 'true', '00ff', text],
  );
  try {
    assert.deepEqual(statesOf(run), Array(7).fill('done'));
    assert.deepEqual([run.reports[1].affected, run.reports[4].affected, run.reports[6].affected! > 0], [1, undefined, true]);
    const [table, first, second] = run.results;
    const [[...cells], other] = table.rows;
    const large = cells.pop()!;
    assert.deepEqual(cells, ['9223372036854775807', 'gr\u00fcn', '-1.50', '2024-02-03 04:05:06.1234567', 'TRUE', '00FF']);
    assert.deepEqual(other, ['1', '', null, null, null, null, null]);
    // the beginning came with the row, and the rest can still be read
    assert.ok(isCut(large) && large.text.length < text.length && text.startsWith(large.text));
    assert.deepEqual(await run.whole(large, table.columns[6]), { text });
    assert.deepEqual([first.columns.map(({ name }) => name), first.rows, second.rows], [['A', 'A'], [['1', '2']], [['3']]]);
  } finally {
    await run.close();
  }
});

/** The columns of the preview test: the type, and three values in their order, as SQL writes them. */
const PREVIEW_COLUMNS: Readonly<Record<string, readonly [type: string, ...values: string[]]>> = {
  ID: ['INTEGER', '1', '2', '3'],
  B: ['BIGINT', '-9223372036854775808', '0', '9223372036854775807'],
  D: ['DECIMAL(10,2)', '-0.50', '0', '12345678.90'],
  F: ['DECIMAL', '-1.5', '0.001', '1e10'],
  R: ['REAL', '-2.5', '0.1', '3.4e10'],
  X: ['DOUBLE', '-1e-300', '0.1', '1e300'],
  S: ['NVARCHAR(40)', "'50% off_\\ it''s'", "'Ab'", "'gr\u00fcn'"],
  V: ['VARCHAR(10)', "'a'", "'b'", "'c'"],
  DD: ['DATE', "'0001-01-01'", "'2026-02-28'", "'9999-12-31'"],
  TT: ['TIME', "'00:00:00'", "'08:30:00'", "'24:00:00'"],
  SD: ['SECONDDATE', "'2026-01-01 00:00:00'", "'2026-01-01 08:30:00'", "'2027-01-01 00:00:00'"],
  TS: ['TIMESTAMP', "'2026-01-01 00:00:00'", "'2026-01-01 08:30:00.1234567'", "'2027-01-01 00:00:00.1'"],
  O: ['BOOLEAN', 'FALSE', 'TRUE', 'TRUE'],
  Y: ['VARBINARY(4)', "X'00'", "X'0AFF'", "X'FF'"],
  'n "q"': ['NCLOB', "'first text'", "'Second text'", "'third'"],
  L: ['BLOB', "X'00'", "X'01'", "X'02'"],
};

test('live: a preview filters and sorts every type in the database, and says what is missing', { skip: missing('sql', 'developer') }, async (t) => {
  const connection = await session(settings.developer!);
  const prefix = `PRE_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const made: string[] = [];
  const preview = new PreviewSession(() => connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true }));
  /** The rows of one query of a preview, which has to be one that the form can make. */
  const rowsOf = async (name: string, schema: string, own: { readonly filters?: readonly FilterView[]; readonly order?: readonly SortView[]; readonly arguments?: readonly string[]; readonly limit?: number } = {}, columns: SqlRun['results'][number]['columns'] = []): Promise<SqlRun> => {
    const query = previewSql({ object: { kind: name.endsWith('V') ? 'view' : 'table', schema, name }, arguments: [], filters: [], order: [], limit: 100, ...own }, columns);
    if (!('sql' in query)) return assert.fail(query.problems.join(' '));
    const run = new SqlRun(preview.forQuery(), findStatements(query.sql).statements, { ask: async () => undefined, confirm: async () => false, changed: () => undefined });
    await run.start();
    assert.deepEqual(statesOf(run), ['done'], `${query.sql} ${run.reports[0].error?.message ?? ''}`);
    return run;
  };
  try {
    const catalog = new Catalog(connection);
    const schema = (await catalog.ownSchemas())[0].name;
    const names = Object.keys(PREVIEW_COLUMNS);
    await connection.query(`CREATE COLUMN TABLE "${prefix}a ""T""" (${names.map((name) => `${delimited(name)} ${PREVIEW_COLUMNS[name][0]}`).join(', ')})`);
    made.push(`TABLE "${prefix}a ""T"""`);
    for (const i of [2, 3, 1]) await connection.query(`INSERT INTO "${prefix}a ""T""" VALUES (${names.map((name) => PREVIEW_COLUMNS[name][i]).join(', ')})`);
    await connection.query(`INSERT INTO "${prefix}a ""T""" (ID) VALUES (4)`);
    const table = `${prefix}a "T"`;
    const all = await rowsOf(table, schema, { order: [{ column: 'ID', descending: false }] });
    const [{ columns, rows }] = all.results;
    assert.deepEqual([columns.map(({ name }) => name), rows.length], [names, 4]);

    /** The IDs of the rows that fit one condition, which the value of the grid is for. */
    const fitting = async (column: string, operator: FilterOperator, value = ''): Promise<string> => {
      const run = await rowsOf(table, schema, { filters: [{ column, operator, value }], order: [{ column: 'ID', descending: false }] }, columns);
      return run.results[0].rows.map(([id]) => id).join('');
    };
    for (const [at, { name, type }] of columns.entries()) {
      const middle = rows[1][at];
      const text = isCut(middle) ? middle.text : String(middle);
      // FALSE, TRUE, TRUE
      const expected: Readonly<Record<FilterOperator, string>> = { '=': name === 'O' ? '23' : '2', '<>': name === 'O' ? '1' : '13', '<': '1', '<=': '12', '>': '3', '>=': '23', contains: '2', starts: '2', null: name === 'ID' ? '' : '4', notNull: name === 'ID' ? '1234' : '123' };
      const possible = operatorsFor(type).filter((operator) => name !== 'ID' || operator === 'null' || operator === 'notNull');
      for (const operator of possible) assert.equal(await fitting(name, operator, operator === 'null' || operator === 'notNull' ? '' : text), expected[operator], `${name} ${operator} ${text}`);
      if (!isSortable(type)) continue;
      const sorted = await rowsOf(table, schema, { filters: [{ column: name, operator: 'notNull', value: '' }], order: [{ column: name, descending: true }, { column: 'ID', descending: true }] }, columns);
      assert.equal(sorted.results[0].rows.map(([id]) => id).join(''), name === 'ID' ? '4321' : '321', `${name} sorted`);
    }
    // the value of every row finds its row again, also at the ends of a type
    for (const name of ['B', 'D', 'F', 'R', 'X', 'S', 'DD', 'TT', 'SD', 'TS', 'Y']) for (const i of [0, 2]) assert.equal(await fitting(name, '=', String(rows[i][names.indexOf(name)])), String(i + 1), `${name} row ${i + 1}`);
    for (const [value, ids] of [['% OFF_', '1'], ["_\\ IT'S", '1'], ['%', '1'], ['_', '1'], ['GR\u00dcN', '3']]) assert.equal(await fitting('S', 'contains', value), ids, value);
    assert.equal(await fitting('n "q"', 'contains', 'TEXT'), '12');
    assert.equal((await rowsOf(table, schema, { order: [{ column: 'B', descending: true }], limit: 1 }, columns)).results[0].rows[0][0], '3', 'the limit comes after the order');

    await connection.query(`CREATE VIEW "${prefix}V" (IN P_FROM DATE, IN "Most" INTEGER DEFAULT 2) AS SELECT ID FROM "${prefix}a ""T""" WHERE DD >= :P_FROM AND ID <= :"Most"`);
    made.unshift(`VIEW "${prefix}V"`);
    const [view] = await catalog.named([{ schema, name: `${prefix}V` }]);
    const parameters = await catalog.previewParameters(view);
    assert.deepEqual(parameterFields(parameters), [{ name: 'P_FROM', type: 'DATE', value: '' }, { name: 'Most', type: 'INTEGER', value: null, box: 'default' }]);
    const given = async (...values: (string | null)[]): Promise<string> => {
      const passed = parameterArguments(parameters, values);
      assert.ok('arguments' in passed);
      const run = await rowsOf(`${prefix}V`, schema, { arguments: passed.arguments, order: [{ column: 'ID', descending: false }] });
      return run.results[0].rows.map(([id]) => id).join('');
    };
    assert.deepEqual([await given('2026-01-01', null), await given('2026-01-01', '3'), await given('0001-01-01', null)], ['2', '23', '12']);

    assert.deepEqual([await catalog.accessTo({ schema, name: table }), await catalog.accessTo({ schema, name: `${prefix}V` }), await catalog.accessTo({ schema, name: `${prefix}GONE` }), await catalog.accessTo({ schema: `${prefix}S`, name: 'T' })], ['allowed', 'allowed', 'missing', 'missing']);
    if (settings.unprivileged) assert.equal(await new Catalog(await session(settings.unprivileged)).accessTo({ schema, name: table }), 'denied');
    else t.diagnostic(`not checked without ${NAMES.unprivileged}`);
  } finally {
    await preview.close();
    for (const object of made) await connection.query(`DROP ${object}`);
  }
});

test('live: a query with a million rows shows its first page without the rest', { skip: missing('sql', 'developer') }, async (t) => {
  const run = await runSql('SELECT ROW_NUMBER() OVER () AS N FROM (SELECT TOP 1000 1 AS X FROM OBJECTS) A, (SELECT TOP 1000 1 AS X FROM OBJECTS) B');
  try {
    const [{ rows }] = run.results;
    assert.deepEqual([rows.length, run.results[0].more, run.open], [1000, true, true]);
    t.diagnostic(`the first page after ${Math.round(run.reports[0].time!)} ms`);
    await run.loadMore(0);
    assert.deepEqual([rows.length, rows[1999]], [2000, ['2000']]);
  } finally {
    await run.close();
  }
});

/** Exports the first result of `run`. */
const exporting = (run: SqlRun, write: (part: string) => Promise<void>, options: Partial<ExportOptions> = {}, request: ExportRequest = {}, table?: string): Promise<number | undefined> =>
  run.export(0, exportWriter({ ...readOptions(undefined), ...options }, { title: 'Result 1', columns: run.results[0].columns, table }, (part) => write(String(part))), request);

/** The export of the first result, its hash without the mark and the header, and the longest part that was written. */
async function exportOf(run: SqlRun): Promise<{ readonly rows: number | undefined; readonly hash: string; readonly longest: number }> {
  const hash = createHash('sha256');
  let [longest, isFirst] = [0, true];
  const rows = await exporting(run, async (text) => {
    longest = Math.max(longest, text.length);
    hash.update(isFirst ? text.slice(text.indexOf('\r\n') + 2) : text);
    isFirst = false;
  });
  return { rows, hash: hash.digest('hex'), longest };
}
const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex');

test('live: an export has every row, also when the grid is full, and wide rows come in small pages', { skip: missing('sql', 'developer') }, async (t) => {
  const small = await runSql('SELECT GENERATED_PERIOD_START AS N FROM SERIES_GENERATE_INTEGER(1, 0, 150000) ORDER BY 1');
  try {
    const start = Date.now();
    const { rows, hash } = await exportOf(small);
    assert.deepEqual([rows, hash], [150_000, hashOf(Array.from({ length: 150_000 }, (_, i) => `${i}\r\n`).join(''))]);
    assert.deepEqual([small.results[0].rows.length, small.results[0].full, small.missing(0).rows], [100_000, true, true]);
    t.diagnostic(`150,000 rows after ${Date.now() - start} ms`);
  } finally {
    await small.close();
  }
  const columns = Array.from({ length: 20 }, (_, i) => `RPAD(TO_NVARCHAR(GENERATED_PERIOD_START), 5000, '${i % 10}') AS C${i}`);
  const wide = await runSql(`SELECT ${columns.join(', ')} FROM SERIES_GENERATE_INTEGER(1, 0, 600) ORDER BY GENERATED_PERIOD_START`);
  try {
    assert.equal(wide.results[0].rows.length, 100);
    const { rows, hash, longest } = await exportOf(wide);
    const line = (row: number): string => `${Array.from({ length: 20 }, (_, i) => String(row).padEnd(5000, String(i % 10))).join(',')}\r\n`;
    assert.deepEqual([rows, hash], [600, hashOf(Array.from({ length: 600 }, (_, i) => line(i)).join(''))]);
    assert.ok(longest < 1_200_000, String(longest));
  } finally {
    await wide.close();
  }
});

test('live: all rows of a view with a parameter go to the export without being kept, and a missing privilege is known', { skip: missing('sql', 'developer') }, async (t) => {
  const connection = await session(settings.developer!);
  const name = `EXP_${randomBytes(4).toString('hex').toUpperCase()} "V"`;
  const total = 120_000;
  const open = (login: NonNullable<typeof settings.developer>): PreviewSession => new PreviewSession(() => connectHdb({ ...settings.sql!, ...login, tls: settings.sql!.tls && { ca }, exactValues: true }));
  const runOf = (from: PreviewSession, sql: string): SqlRun => new SqlRun(from.forQuery(), [queryStatement(sql)], { ask: async () => undefined, confirm: async () => false, changed: () => undefined }, undefined, 0);
  const own = open(settings.developer!);
  try {
    const schema = (await new Catalog(connection).ownSchemas())[0].name;
    await connection.query(`CREATE VIEW ${delimited(name)} (IN P_LAST INTEGER) AS SELECT GENERATED_PERIOD_START AS N, CASE WHEN MOD(GENERATED_PERIOD_START, 40000) = 0 THEN TO_NCLOB(RPAD('x', 3000, 'y')) END AS "l o" FROM SERIES_GENERATE_INTEGER(1, 1, :P_LAST)`);
    const sql = allRowsSql({ schema, name }, [`P_LAST => ${total + 1}`]);
    const run = runOf(own, sql);
    await run.start();
    assert.deepEqual(statesOf(run), ['done'], run.reports[0].error?.message);
    const [count, seen, long] = [new Set<string>(), { lines: 0 }, { found: 0 }];
    let rest = '';
    const rows = await exporting(run, async (part) => {
      const lines = (rest + part).split('\r\n');
      rest = lines.pop()!;
      for (const line of lines.slice(seen.lines ? 0 : 1)) {
        const [, n, value] = /^(\d+),(.*)$/.exec(line)!;
        count.add(n);
        if (value === `"${'x'.padEnd(3000, 'y')}"`) long.found++;
        else assert.equal(value, '', line.slice(0, 50));
      }
      seen.lines += lines.length;
    });
    assert.deepEqual([rows, count.size, seen.lines, rest, long.found, run.results[0].rows.length], [total, total, total + 1, '', total / 40_000, 0]);
    if (!settings.unprivileged) return t.diagnostic(`not checked without ${NAMES.unprivileged}`);
    const other = open(settings.unprivileged);
    try {
      const denied = runOf(other, sql);
      await denied.start();
      assert.equal(denied.reports[0].error?.code, 258);
    } finally {
      await other.close();
    }
  } finally {
    await own.close();
    await connection.query(`DROP VIEW ${delimited(name)}`);
  }
});

test('live: a workbook that will be too large ends early, and the rows are counted in another session while they are read', { skip: missing('sql', 'developer') }, async (t) => {
  const connection = await connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true });
  const object = { schema: 'SYS', name: 'SERIES_GENERATE_INTEGER' };
  const values = ['1', '0', '1000000'];
  const run = new SqlRun(connection, [queryStatement(allRowsSql(object, values))], { ask: async () => undefined, confirm: async () => false, changed: () => undefined }, undefined, 0);
  try {
    await run.start();
    assert.deepEqual(statesOf(run), ['done']);
    const [{ columns }] = run.results;
    let written = 0;
    const going = new AbortController().signal;
    const open = (): Promise<LastingSession> => connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca } });
    const total = await countIn(open, countSql(object, values), going);
    // one that takes too long ends, and the rows still arrive
    const start = Date.now();
    const slow = 'SELECT COUNT(*) AS N FROM (SELECT A.GENERATED_PERIOD_START * B.GENERATED_PERIOD_START AS X FROM SERIES_GENERATE_INTEGER(1, 0, 1000000) A, SERIES_GENERATE_INTEGER(1, 0, 1000000) B) WHERE MOD(X, 7) = 3';
    assert.equal(await countIn(open, slow, going, 3000), undefined);
    assert.ok(Date.now() - start < 8000, String(Date.now() - start));
    const writer = new XlsxWriter('R', columns, async () => undefined, () => total, { size: 2_000_000, large: 200_000 });
    await assert.rejects(run.export(0, writer, { progress: (rows) => (written = rows) }), /^Error: a workbook with all 1,000,000 rows would have about/);
    assert.equal(total, 1_000_000);
    assert.ok(written > 0 && written < 200_000, String(written));
    t.diagnostic(`ended after ${written} rows`);
    // the session is still good
    assert.equal((await connection.query('SELECT 1 AS N FROM DUMMY')).length, 1);
  } finally {
    await run.close();
  }
});

test('live: a large value is exported whole, and an export fails when its session ends', { skip: missing('sql', 'developer') }, async () => {
  // characters with 1, 2, 3 and 6 bytes, and quotes. The first request ends after 4,194,304 UTF-16 units, which is between
  // the two halves of an emoji because of the three characters at the beginning
  const word = '\u{1f600}a"\u00fc\u20ac';
  const count = 1500;
  assert.equal((4 * 1024 * 1024 - 3) % word.length, 1);
  const doubled = Array(8).fill('C').join(' || ');
  const create = `CREATE LOCAL TEMPORARY COLUMN TABLE #A (C NCLOB); CREATE LOCAL TEMPORARY COLUMN TABLE #B (C NCLOB); CREATE LOCAL TEMPORARY COLUMN TABLE #C (ID INTEGER, C NCLOB);
INSERT INTO #A VALUES (?); INSERT INTO #B SELECT ${doubled} FROM #A; INSERT INTO #A SELECT ${doubled} FROM #B; INSERT INTO #C SELECT 1, 'xyz' || ${doubled} FROM #A WHERE LENGTH(C) > 100000;`;
  const run = await runSql(`${create} SELECT * FROM #C`, [word.repeat(count)]);
  try {
    assert.deepEqual(statesOf(run), Array(8).fill('done'));
    const { rows, hash } = await exportOf(run);
    assert.deepEqual([rows, hash], [1, hashOf(`1,"xyz${word.repeat(count * 512).replace(/"/g, '""')}"\r\n`)]);
    // the first write comes in the middle of the value
    await assert.rejects(exporting(run, () => run.close()));
    assert.equal(run.missing(0).values, 1);
  } finally {
    await run.close();
  }
});

test('live: INSERT statements of an export give the same rows in another session', { skip: missing('sql', 'developer') }, async () => {
  const table = (name: string): string =>
    `CREATE LOCAL TEMPORARY COLUMN TABLE ${name} (ID INTEGER, "b""c" BIGINT, D1 DECIMAL(38,10), D2 DECIMAL, F1 REAL, F2 DOUBLE, OK BOOLEAN, DA DATE, TI TIME, TS TIMESTAMP, SD SECONDDATE, T1 VARCHAR(20), T2 NVARCHAR(5000), B1 VARBINARY(4), L1 NCLOB, L2 BLOB, L3 CLOB, GE ST_GEOMETRY)`;
  const row = (...values: string[]): string => `INSERT INTO #SOURCE VALUES (${values.join(', ')})`;
  // longer than a request of the driver is by default
  const long = `'${"\u{1f600}''a".repeat(70_000)}'`;
  const first = await runSql(
    [
      table('#SOURCE'),
      row('1', '-9223372036854775808', '-1234567890123456789012345678.0123456789', '1.234567890123456789012345678901234E60', '1.1', '1.7976931348623157e+308', 'TRUE', "'0001-01-01'", "'24:00:00'", "'9999-12-31 23:59:59.9999999'", "'2024-02-03 04:05:06'", "'it''s'", "'gr\u00fcn \u{1f600}\r\n\t; -- ?'", "X'00FF'", "'\u{1f600}'", "X'00FF10'", "'abc'", "ST_GeomFromText('LINESTRING(1 2,3 4)')"),
      row('2', ...Array<string>(17).fill('NULL')),
      row('3', '9223372036854775807', '0', '1E-60', '-16777216', '5e-324', 'FALSE', "'9999-12-31'", "'00:00:00'", "'0001-01-01 00:00:00'", 'NULL', "''", "'a' || CHAR(0) || 'b'", "X''", long, `X'${'00FF'.repeat(2000)}'`, "''", 'NULL'),
      'SELECT * FROM #SOURCE ORDER BY ID',
    ].join(';\n'),
  );
  let text = '';
  try {
    assert.deepEqual(statesOf(first), Array(5).fill('done'));
    assert.equal(await exporting(first, async (part) => void (text += part), { format: 'sql' }, {}, '#COPY'), 3);
    const second = await runSql(`${table('#COPY')};\n${text}SELECT * FROM #COPY ORDER BY ID`);
    try {
      assert.deepEqual(statesOf(second), Array(5).fill('done'));
      const all = { top: 0, bottom: 2, left: 0, right: 17 };
      const copied = (run: SqlRun) => run.copy(0, all, 'headers');
      assert.deepEqual(await copied(second), await copied(first));
      assert.ok(text.length > 300_000);
    } finally {
      await second.close();
    }
    // numbers of JSON with all of their digits
    let json = '';
    await exporting(first, async (part) => void (json += part), { format: 'jsonl' });
    const lines = json.trimEnd().split('\n');
    assert.match(lines[0], /^\{"ID":1,"b\\"c":-9223372036854775808,"D1":-1234567890123456789012345678\.0123456789,"D2":12345678901234567890123456789012340{27},"F1":1\.1,/);
    assert.deepEqual(lines.map((line) => Object.keys(JSON.parse(line) as object).length), [18, 18, 18]);
  } finally {
    await first.close();
  }
});

/** Runs `run` with a folder, a session with the catalog, and a name for a table that nobody else has. Nothing of it stays. */
async function withImports(run: (own: { readonly dir: string; readonly connection: SqlConnection; readonly name: string; readonly plan: (content: string, mode?: ImportMode) => Promise<ImportPlan> }) => Promise<void>): Promise<void> {
  const connection = await session(settings.developer!);
  const name = `IMP_${randomBytes(4).toString('hex').toUpperCase()}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-import-'));
  const plan = async (content: string, mode: ImportMode = 'insert'): Promise<ImportPlan> => {
    const file = path.join(dir, 'rows.csv');
    fs.writeFileSync(file, content);
    const catalog = new Catalog(connection);
    const table = (await catalog.importTable({ kind: 'table', schema: await catalog.currentSchema(), name }))!;
    const sample = await readSample(file);
    const form = formOf(sample);
    const rows = sampleRows(sample, form);
    const header = hasHeader(rows, table.columns);
    return { file, options: { ...form, header, mode }, table, matches: matchColumns(table.columns, rows[0].values, header), width: widthOf(rows) };
  };
  try {
    await run({ dir, connection, name, plan });
  } finally {
    // it fails when the table was not created
    await connection.query(`DROP TABLE ${name}`).catch(() => undefined);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const never = new AbortController().signal;

/** Imports in a session of its own, as the extension does. */
async function importAs(login: Login, plan: ImportPlan, signal: AbortSignal = never, progress?: (rows: number) => void): Promise<boolean> {
  const check = (await checkFile(plan, never))!;
  assert.deepEqual(check.problems, []);
  const own = await connectHdb({ ...settings.sql!, ...login, tls: settings.sql!.tls && { ca }, exactValues: true });
  try {
    return await sendRows(own, plan, check, signal, progress);
  } finally {
    await own.close();
  }
}

test('live: an import gives every type back that an export wrote', { skip: missing('sql', 'developer') }, () =>
  withImports(async ({ connection, name, plan }) => {
    const columns = 'ID INTEGER PRIMARY KEY, TI TINYINT, BI BIGINT, D1 DECIMAL(38,10), D2 DECIMAL, D3 SMALLDECIMAL, F1 REAL, F2 DOUBLE, OK BOOLEAN, DA DATE, CL TIME, TS TIMESTAMP, SD SECONDDATE, T1 VARCHAR(20), T2 NVARCHAR(50), AN ALPHANUM(8), SH SHORTTEXT(20), B1 VARBINARY(4), L1 NCLOB, L2 BLOB, L3 CLOB, L4 TEXT, GE ST_GEOMETRY(4326), PO ST_POINT';
    await connection.query(`CREATE COLUMN TABLE ${name} (${columns})`);
    const long = '\u{1f600}a"b\r\n;,'.repeat(40_000);
    const values = ["1, 255, -9223372036854775808, -1234567890123456789012345678.0123456789, 1.234567890123456789012345678901234E30, 1.5, 1.1, 1.7976931348623157e+308, TRUE, '0001-01-01', '23:59:59', '9999-12-31 23:59:59.9999999', '2024-02-29 04:05:06', 'it''s', '\u{1f600} gr\u00fcn, \"x\"', '12', 'short', X'00FF', 'n', X'00FF10', 'c', 'some text', ST_GeomFromText('LINESTRING(1 2,3 4)', 4326), ST_GeomFromText('POINT(1 2)')", `2${', NULL'.repeat(23)}`, "3, 0, 0, 0, 0, 0, 0, 0, FALSE, '9999-12-31', '00:00:00', '0001-01-01 00:00:00', '0001-01-01 00:00:00', '', '', '', '', X'', '', X'', '', '', NULL, NULL"];
    for (const row of values) await connection.query(`INSERT INTO ${name} VALUES (${row})`);
    const bind = async () => [4, Buffer.from(long.replace(/\u{1f600}/gu, '\u00fc'))];
    await (connection as SqlSession).execute(`INSERT INTO ${name} (ID, L1) VALUES (?, ?)`, bind);
    /** The table as the grid has it, and as a file. */
    const read = async (): Promise<{ readonly cells: string; readonly file: string }> => {
      const run = await runSql(`SELECT * FROM ${name} ORDER BY ID`);
      try {
        let file = '';
        await exporting(run, async (part) => void (file += part), { nullText: '\\N', delimiter: ';' });
        return { cells: (await run.copy(0, { top: 0, bottom: 3, left: 0, right: 23 }, 'headers'))!.text, file };
      } finally {
        await run.close();
      }
    };
    const before = await read();
    assert.ok(before.file.length > 300_000);
    await connection.query(`DELETE FROM ${name}`);
    const planned = await plan(before.file);
    assert.deepEqual([planned.options.delimiter, planned.options.header, planned.width, planned.table.others], [';', true, 24, []]);
    assert.equal(await importAs(settings.developer!, { ...planned, options: { ...planned.options, nullText: '\\N' } }), true);
    assert.equal((await read()).cells === before.cells, true);
    const [{ S }] = await connection.query(`SELECT GE.ST_SRID() AS S FROM ${name} WHERE ID = 1`);
    assert.equal(S, 4326);
  }));

test('live: an import that fails or is cancelled leaves the table as it was, and names the line', { skip: missing('sql', 'developer') }, (t) =>
  withImports(async ({ connection, name, plan }) => {
    await connection.query(`CREATE COLUMN TABLE ${name} (ID INTEGER PRIMARY KEY, NAME VARCHAR(5), KEPT INTEGER DEFAULT 7, TWICE INTEGER GENERATED ALWAYS AS (ID * 2))`);
    await connection.query(`INSERT INTO ${name} (ID, NAME, KEPT) VALUES (1, 'old', 1)`);
    const count = async (): Promise<number> => Number((await connection.query(`SELECT COUNT(*) AS N FROM ${name}`))[0].N);
    const rows = (last: string): string => `ID,NAME\n${Array.from({ length: 7000 }, (_, i) => `${i + 2},a`).join('\n')}\n${last}\n`;
    const failed = await plan(rows('1,x\n9000,b\n5,y'));
    assert.deepEqual(failed.table.others, ['TWICE']);
    await assert.rejects(importAs(settings.developer!, failed), /^Error: Lines 7002, 7004: .*\(301\)\. A row with the same key, .* Nothing was imported\.$/);
    assert.equal(await count(), 1);
    // on SAP HANA 2.0 a VARCHAR counts bytes, which only the database can tell
    await assert.rejects(importAs(settings.developer!, await plan(rows('9000,\u00fc\u00fc\u00fc\u00fc'))), /^Error: Line 7002: .*\(274\)/);
    assert.equal(await count(), 1);
    const many = await plan(`ID,NAME\n${Array.from({ length: 60_000 }, (_, i) => `${i + 2},a`).join('\n')}\n`);
    const stop = new AbortController();
    assert.equal(await importAs(settings.developer!, many, stop.signal, () => stop.abort()), false);
    // a COUNT does not wait for a lock, and a change does: it goes on once the rows are taken back
    await connection.query(`UPDATE ${name} SET NAME = 'same' WHERE ID = 1`);
    assert.equal(await count(), 1);
    const start = performance.now();
    assert.equal(await importAs(settings.developer!, await plan('ID,NAME\n1,new\n2,two\n2,last\n', 'upsert')), true);
    t.diagnostic(`a small import: ${Math.round(performance.now() - start)} ms with its login`);
    assert.deepEqual(await connection.query(`SELECT * FROM ${name} ORDER BY ID`), [{ ID: 1, NAME: 'new', KEPT: 1, TWICE: 2 }, { ID: 2, NAME: 'last', KEPT: 7, TWICE: 4 }]);
    if (settings.unprivileged) await assert.rejects(importAs(settings.unprivileged, await plan('ID\n3\n')), /^Error: The user needs the INSERT privilege on .* Nothing was imported\.$/);
  }));

/** A way to the database that a test can cut. `isDeaf`: requests go through, and answers do not. */
async function withCutter(run: (way: { readonly port: number; isDeaf: boolean; cut(): void }) => Promise<void>): Promise<void> {
  const sockets: net.Socket[] = [];
  const server = net.createServer((near) => {
    const far = net.connect(settings.sql!.port, settings.sql!.host);
    sockets.push(near, far);
    near.on('data', (data) => far.write(data));
    far.on('data', (data) => way.isDeaf || near.write(data));
    for (const socket of [near, far]) socket.on('error', () => undefined).on('close', () => (near.destroy(), far.destroy()));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const way = { port: (server.address() as net.AddressInfo).port, isDeaf: false, cut: () => sockets.forEach((socket) => socket.resetAndDestroy()) };
  try {
    await run(way);
  } finally {
    way.cut();
    server.close();
  }
}

test('live: an import whose connection is cut ends with the truth about its rows', { skip: missing('sql', 'developer') }, () =>
  withImports(async ({ connection, name, plan }) => {
    await connection.query(`CREATE COLUMN TABLE ${name} (ID INTEGER PRIMARY KEY)`);
    const planned = await plan(`ID\n${Array.from({ length: 12_000 }, (_, i) => i).join('\n')}\n`);
    const check = (await checkFile(planned, never))!;
    const cases: [string, RegExp, number][] = [
      ['batch', /Nothing was imported\.$/, 0],
      ['before the commit', /^Error: The connection was lost during the commit: /, 0],
      ['after the commit', /^Error: The connection was lost during the commit: /, 12_000],
    ];
    for (const [when, message, rows] of cases) {
      await withCutter(async (way) => {
        const own = await connectHdb({ ...settings.sql!, ...settings.developer!, host: '127.0.0.1', port: way.port, tls: settings.sql!.tls && { ca, certificateHost: settings.sql!.host } });
        const query = async (sql: string) => {
          if (sql === 'COMMIT' && when === 'before the commit') way.cut();
          if (sql === 'COMMIT' && when === 'after the commit') {
            // the answer to the request before it
            await new Promise((resolve) => setTimeout(resolve, 500));
            way.isDeaf = true;
            setTimeout(() => way.cut(), 1500);
          }
          return own.query(sql);
        };
        await assert.rejects(sendRows({ setAutoCommit: own.setAutoCommit, prepare: own.prepare, query }, planned, check, never, () => when === 'batch' && way.cut()), message, when);
      });
      // a change waits until the rows are taken back
      await connection.query(`LOCK TABLE ${name} IN EXCLUSIVE MODE`);
      assert.equal(Number((await connection.query(`SELECT COUNT(*) AS N FROM ${name}`))[0].N), rows, when);
    }
  }));

test('live: an import that waits too long for a lock is not sent again', { skip: missing('sql', 'developer') }, () =>
  withImports(async ({ connection, name, plan }) => {
    await connection.query(`CREATE COLUMN TABLE ${name} (ID INTEGER PRIMARY KEY)`);
    const planned = await plan('ID\n1\n2\n3\n');
    const [other, own] = await Promise.all([ownSession(settings.developer!), ownSession(settings.developer!)]);
    try {
      other.setAutoCommit(false);
      await other.query(`LOCK TABLE ${name} IN EXCLUSIVE MODE`);
      await own.query('SET TRANSACTION LOCK WAIT TIMEOUT 1000');
      let batches = 0;
      const prepare = async (sql: string) => {
        const { run, close } = await own.prepare(sql);
        return { close, run: (rows: readonly (readonly unknown[])[]) => (batches++, run(rows)) };
      };
      const check = (await checkFile(planned, never))!;
      await assert.rejects(sendRows({ setAutoCommit: own.setAutoCommit, query: own.query, prepare }, planned, check, never), /^Error: In lines 2 to 4: .*\(131\)\. Another session /);
      assert.equal(batches, 1);
    } finally {
      await Promise.all([other.close(), own.close()]);
    }
  }));

test('live: masks are known to the user who gets them, and to nobody else', { skip: missing('sql', 'developer', 'unprivileged') }, async () => {
  const [owner, reader] = await Promise.all([session(settings.developer!), session(settings.unprivileged!)]);
  const [{ S: schema }] = await owner.query('SELECT CURRENT_SCHEMA AS S FROM SYS.DUMMY');
  const [{ U: user }] = await reader.query('SELECT CURRENT_USER AS U FROM SYS.DUMMY');
  const prefix = `MASK_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const objects = { PEOPLE: 'table', STRICT: 'table', V_OWN: 'view', V_BELOW: 'view', V_STRICT: 'view', STAFF: 'synonym' } as const;
  type Name = keyof typeof objects;
  const named = (name: Name): string => `${delimited(String(schema))}.${prefix}${name}`;
  /** The queries that the system refused: the catalog goes on without them, so a mistake in one would stay unseen. */
  const refused: string[] = [];
  const masksOf = async (connection: SqlConnection, name: Name): Promise<readonly string[]> => {
    const catalog = new Catalog({
      call: (sql, parameters) => connection.call(sql, parameters),
      query: (sql, parameters) =>
        connection.query(sql, parameters).catch((error: unknown) => {
          refused.push(`${String(error)}: ${sql}`);
          throw error;
        }),
    });
    const [object] = await catalog.find(objects[name], `${prefix}${name}`, String(schema));
    return catalog.masksFor(object);
  };
  /** The columns of the only row that are not what the owner gets. */
  const differences = async (name: Name): Promise<string[]> => {
    const [[seen], [real]] = await Promise.all([reader.query(`SELECT * FROM ${named(name)}`), owner.query(`SELECT * FROM ${named(name)}`)]);
    return Object.keys(real).filter((column) => seen[column] !== real[column]);
  };
  try {
    await owner.query(`CREATE COLUMN TABLE ${named('PEOPLE')} (ID INTEGER PRIMARY KEY, NAME NVARCHAR(20), TAX_NO NVARCHAR(20)) WITH MASK (TAX_NO USING 'XXXX')`);
    await owner.query(`CREATE COLUMN TABLE ${named('STRICT')} (ID INTEGER PRIMARY KEY, TAX_NO NVARCHAR(20)) WITH SESSION USER MASK (TAX_NO USING 'XXXX')`);
    await owner.query(`INSERT INTO ${named('PEOPLE')} VALUES (1, 'Ada', '123-45')`);
    await owner.query(`INSERT INTO ${named('STRICT')} VALUES (1, '123-45')`);
    await owner.query(`CREATE VIEW ${named('V_OWN')} AS SELECT ID, NAME FROM ${named('PEOPLE')} WITH MASK (NAME USING '-')`);
    await owner.query(`CREATE VIEW ${named('V_BELOW')} AS SELECT ID, TAX_NO AS NO FROM ${named('PEOPLE')}`);
    await owner.query(`CREATE VIEW ${named('V_STRICT')} AS SELECT ID, TAX_NO AS NO FROM ${named('STRICT')}`);
    await owner.query(`CREATE SYNONYM ${named('STAFF')} FOR ${named('PEOPLE')}`);
    for (const name of Object.keys(objects) as Name[]) await owner.query(`GRANT SELECT ON ${named(name)} TO ${delimited(String(user))}`);
    for (const [name, columns] of [['PEOPLE', ['TAX_NO']], ['STRICT', ['TAX_NO']], ['STAFF', ['TAX_NO']], ['V_OWN', ['NAME']], ['V_BELOW', []]] as const) {
      assert.deepEqual([await differences(name), await masksOf(reader, name), await masksOf(owner, name)], [columns, columns, []], name);
    }
    // without CATALOG READ, nothing tells that the view gives masks
    assert.deepEqual([await differences('V_STRICT'), await masksOf(reader, 'V_STRICT')], [['NO'], []]);
    assert.deepEqual(refused, []);
    const details = await new Catalog(owner).read({ kind: 'table', schema: String(schema), name: `${prefix}PEOPLE` });
    assert.deepEqual(details.masked, ['TAX_NO']);

    await owner.query(`GRANT INSERT, UPDATE ON ${named('PEOPLE')} TO ${delimited(String(user))}`);
    const masked = async (): Promise<(boolean | undefined)[]> => (await new Catalog(reader).importTable({ kind: 'table', schema: String(schema), name: `${prefix}PEOPLE` }))!.columns.map((column) => column.masked);
    assert.deepEqual(await masked(), [false, false, true]);
    // a column that is left out keeps its value, and a mask replaces it
    await reader.query(`UPSERT ${named('PEOPLE')} (ID, NAME) VALUES (1, 'Eve') WITH PRIMARY KEY`);
    assert.deepEqual((await owner.query(`SELECT NAME, TAX_NO FROM ${named('PEOPLE')}`)).map((row) => ({ ...row })), [{ NAME: 'Eve', TAX_NO: '123-45' }]);
    await owner.query(`GRANT UNMASKED ON ${named('PEOPLE')} TO ${delimited(String(user))}`);
    assert.deepEqual([await differences('PEOPLE'), await masksOf(reader, 'PEOPLE'), await masked()], [[], [], [false, false, false]]);
    await owner.query(`REVOKE UNMASKED ON ${named('PEOPLE')} FROM ${delimited(String(user))}`);
    await reader.query(`UPSERT ${named('PEOPLE')} (ID, NAME, TAX_NO) SELECT ID, NAME, TAX_NO FROM ${named('PEOPLE')}`);
    assert.equal((await owner.query(`SELECT TAX_NO FROM ${named('PEOPLE')}`))[0].TAX_NO, 'XXXX');
  } finally {
    for (const [name, kind] of Object.entries(objects).reverse()) await owner.query(`DROP ${kind} ${named(name as Name)}`).catch(() => undefined);
  }
});

test('live: the diagram of a schema has the relations of its tables, views and routines', { skip: missing('sql', 'developer', 'unprivileged') }, async () => {
  const [owner, reader] = await Promise.all([session(settings.developer!), session(settings.unprivileged!)]);
  const [{ S: schema }] = await owner.query('SELECT CURRENT_SCHEMA AS S FROM SYS.DUMMY');
  const [{ U: user }] = await reader.query('SELECT CURRENT_USER AS U FROM SYS.DUMMY');
  const prefix = `DGM_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const objects = { CUSTOMERS: 'table', ORDERS: 'table', LOG: 'table', TT_IDS: 'type', SY_ORDERS: 'synonym', V_OPEN: 'view', F_OPEN: 'function', P_LOG: 'procedure', P_CLOSE: 'procedure' } as const;
  type Name = keyof typeof objects;
  const p = (name: Name): string => `${prefix}${name}`;
  /** The diagram, with the connection in place of one that logs in. */
  const drawn = async (connection: SqlConnection, focus?: readonly [CatalogKind, Name]) => {
    const catalog = new Catalog(connection);
    const graph = new CatalogGraph({ connection: 'LIVE', ask: (run) => run(catalog), systemView: () => undefined, workspaceOf: () => undefined });
    const filter = { ...defaultFilter(), kinds: [...NODE_KINDS], name: focus ? '' : `${prefix}*` };
    const drawing = await graph.draw({ file: emptyDiagramFile(filter, focus && [fileOf(focus[0], String(schema), p(focus[1]))]), schema: String(schema), limit: 300 });
    const { nodes, edges } = drawing.resolved.diagram;
    const labels = new Map(nodes.map((n) => [n.id, n.label.replace(prefix, '')]));
    return { graph, drawing, nodes: nodes.map((n) => `${n.detail} ${labels.get(n.id)}`).sort(), edges: edges.map((e) => `${labels.get(e.from)} ${e.label ?? e.kind} ${labels.get(e.to)}`).sort() };
  };
  try {
    await owner.query(`CREATE COLUMN TABLE ${p('CUSTOMERS')} (ID INTEGER PRIMARY KEY, NAME NVARCHAR(20))`);
    await owner.query(`CREATE COLUMN TABLE ${p('ORDERS')} (ID INTEGER PRIMARY KEY, CUSTOMER INTEGER, STATUS NVARCHAR(1), CONSTRAINT ${prefix}FK FOREIGN KEY (CUSTOMER) REFERENCES ${p('CUSTOMERS')} (ID)) WITH ASSOCIATIONS (JOIN ${p('CUSTOMERS')} AS TO_CUSTOMER ON CUSTOMER = TO_CUSTOMER.ID)`);
    await owner.query(`CREATE COLUMN TABLE ${p('LOG')} (ID INTEGER)`);
    await owner.query(`CREATE TYPE ${p('TT_IDS')} AS TABLE (ID INTEGER)`);
    await owner.query(`CREATE SYNONYM ${p('SY_ORDERS')} FOR ${p('ORDERS')}`);
    await owner.query(`CREATE VIEW ${p('V_OPEN')} AS SELECT O.ID, C.NAME FROM ${p('SY_ORDERS')} O JOIN ${p('CUSTOMERS')} C ON C.ID = O.CUSTOMER`);
    await owner.query(`CREATE FUNCTION ${p('F_OPEN')} () RETURNS TABLE (ID INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT ID FROM ${p('V_OPEN')}; END`);
    await owner.query(`CREATE PROCEDURE ${p('P_LOG')} (IN N INTEGER) LANGUAGE SQLSCRIPT AS BEGIN INSERT INTO ${p('LOG')} VALUES (:N); END`);
    await owner.query(`CREATE PROCEDURE ${p('P_CLOSE')} (IN IDS ${p('TT_IDS')}) LANGUAGE SQLSCRIPT AS BEGIN
  UPDATE ${p('SY_ORDERS')} SET STATUS = 'C' WHERE ID IN (SELECT ID FROM :IDS);
  CALL ${p('P_LOG')}(1);
  EXEC 'DELETE FROM ${p('LOG')}';
END`);

    const all = await drawn(owner);
    assert.deepEqual(all.nodes, ['procedure P_CLOSE', 'procedure P_LOG', 'table CUSTOMERS', 'table LOG', 'table ORDERS', 'table function F_OPEN', 'table type TT_IDS', 'view V_OPEN']);
    assert.deepEqual(all.edges, [
      'F_OPEN reads V_OPEN', 'ORDERS TO_CUSTOMER CUSTOMERS', 'ORDERS foreign-key CUSTOMERS', 'P_CLOSE calls P_LOG', 'P_CLOSE parameter type TT_IDS', 'P_CLOSE writes LOG', 'P_CLOSE writes ORDERS',
      'P_LOG writes LOG', 'V_OPEN view-source CUSTOMERS', 'V_OPEN view-source ORDERS',
    ]);
    const { nodes, edges } = all.drawing.resolved.diagram;
    const id = (name: Name): string => nodes.find((n) => n.label === p(name))!.id;
    const writes = edges.find((e) => e.from === id('P_CLOSE') && e.to === id('ORDERS'))!;
    assert.deepEqual((await all.graph.columnsOf(writes, all.drawing))?.writes, ['STATUS']);
    assert.deepEqual(nodes.find((n) => n.label === p('ORDERS'))!.columns.map(({ name, key }) => [name, !!key]), [['ID', true], ['CUSTOMER', false], ['STATUS', false]]);

    // the neighbours of one object: the database does not know the EXEC of the other procedure
    assert.deepEqual((await drawn(owner, ['table', 'LOG'])).nodes, ['procedure P_LOG', 'table LOG']);

    // without the right to see the text, the database does not say what the procedure does
    await owner.query(`GRANT EXECUTE ON ${p('P_CLOSE')} TO ${delimited(String(user))}`);
    await owner.query(`GRANT SELECT ON ${p('ORDERS')} TO ${delimited(String(user))}`);
    const seen = await drawn(reader, ['procedure', 'P_CLOSE']);
    assert.deepEqual([seen.nodes, seen.edges], [['procedure P_CLOSE', 'table ORDERS'], ['P_CLOSE uses ORDERS']]);
  } finally {
    for (const [name, kind] of Object.entries(objects).reverse()) await owner.query(`DROP ${kind} ${p(name as Name)}`).catch(() => undefined);
  }
});

test('live: an error ends a run, and its position is the one of the statement', { skip: missing('sql', 'developer') }, async () => {
  const cases: [string, string, string][] = [
    ["SELECT '\u{1f600}' AS A,\n  NOPE\nFROM DUMMY", 'NOPE', 'failed 260'],
    ['SELECT 1\nFROM NOPE', 'NOPE', 'failed 259'],
    ['SELECT 1 FROM\nWHERE 1 = 1', 'WHERE', 'failed 257'],
    ['DO BEGIN\n  DECLARE A INTEGER;\n  A = 1 / 0;\nEND', 'A', 'failed 304'],
  ];
  for (const [sql, word, state] of cases) {
    const run = await runSql(`${sql};\nCOMMIT`);
    assert.deepEqual(statesOf(run), [state, 'skipped'], sql);
    const { line, start, end } = rangeOfSqlError(run.reports[0].error!.message, sql);
    assert.equal(sql.split('\n')[line].slice(start, end), word, run.reports[0].error!.message);
  }
});

test('live: a run that is cancelled ends at once, and its statement ends in the database', { skip: missing('sql', 'developer') }, async () => {
  const name = `RUN${randomBytes(4).toString('hex')}`;
  const others = await session(settings.developer!);
  const active = async (): Promise<number> =>
    (await others.query(`SELECT STATEMENT_STRING FROM M_ACTIVE_STATEMENTS WHERE STATEMENT_STRING LIKE '%AS ${name};%' AND CONNECTION_ID <> CURRENT_CONNECTION`)).length;
  const start = Date.now();
  let before = 0;
  const run = await runSql(`COMMIT;\nDO BEGIN USING SQLSCRIPT_SYNC AS ${name}; CALL ${name}:SLEEP_SECONDS(30); END;\nCOMMIT`, [], (own) =>
    setTimeout(() => void active().then((count) => ((before = count), own.cancel())), 1500),
  );
  assert.deepEqual(statesOf(run), ['done', 'cancelled', 'skipped']);
  assert.ok(before > 0 && Date.now() - start < 10_000);
  for (let i = 0; (await active()) > 0; i++) {
    assert.ok(i < 20, 'the statement still runs');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
});

// ---- SQL consoles (sql-console.md) -----------------------------------------------------------------------------------

/** Runs `body` with a function that opens consoles of the developer, and closes them. */
async function withConsoles(body: (open: () => Promise<{ readonly sql: SqlConsole; readonly lost: boolean[]; readonly run: (sql: string, cancelAfter?: number) => Promise<SqlRun> }>) => Promise<void>): Promise<void> {
  const consoles: SqlConsole[] = [];
  const connect = () => connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true });
  const host: RunHost = { ask: async () => assert.fail('asked for values'), confirm: async () => true, changed: () => undefined };
  try {
    await body(async () => {
      const lost: boolean[] = [];
      const sql = new SqlConsole({ open: connect, openSecond: connect, mayEnd: async (reason) => assert.fail(`not cancelled: ${String(reason)}`), offerEnd: async () => false, changed: () => undefined, lost: (hadChanges) => void lost.push(hadChanges) });
      consoles.push(sql);
      await sql.connect();
      const run = async (text: string, cancelAfter?: number): Promise<SqlRun> => {
        const started = new SqlRun(sql.forRun(), findStatements(text).statements, host);
        const timer = cancelAfter === undefined ? undefined : setTimeout(() => void started.cancel(), cancelAfter);
        await started.start();
        clearTimeout(timer);
        return started;
      };
      return { sql, lost, run };
    });
  } finally {
    await Promise.all(consoles.map((sql) => sql.close().catch(() => undefined)));
  }
}

test('live: a console keeps its session, and shares it with no other one', { skip: missing('sql', 'developer') }, async () => {
  await withConsoles(async (open) => {
    const [one, two] = await Promise.all([open(), open()]);
    assert.equal(one.sql.schema, settings.developer!.user);
    assert.deepEqual(statesOf(await one.run("CREATE LOCAL TEMPORARY TABLE #T (A INTEGER);\nINSERT INTO #T VALUES (7);\nSET 'MINE' = 'yes';\nSET SCHEMA SYS")), ['done', 'done', 'done', 'done']);
    await one.sql.refresh();
    assert.equal(one.sql.schema, 'SYS');
    // the temporary table belongs to the schema in which it was created
    const read = `SELECT A, SESSION_CONTEXT('MINE') AS B, CURRENT_SCHEMA AS C FROM ${delimited(settings.developer!.user)}.#T`;
    const { reports, results } = await one.run(read);
    assert.equal(reports[0].error, undefined);
    assert.deepEqual(results[0].rows, [['7', 'yes', 'SYS']]);
    assert.deepEqual(statesOf(await two.run(read)), ['failed 259']);
    // an administrator, or the database, ends it
    const [{ ID }] = await session(settings.developer!).then((others) => others.query(`SELECT TO_NVARCHAR(MAX(CONNECTION_ID)) AS ID FROM M_CONNECTIONS WHERE CURRENT_SCHEMA_NAME = 'SYS' AND USER_NAME = CURRENT_USER AND CONNECTION_STATUS = 'IDLE' AND CONNECTION_ID <> CURRENT_CONNECTION`));
    await (await session(settings.developer!)).query(`ALTER SYSTEM DISCONNECT SESSION '${ID}'`);
    for (let i = 0; one.sql.state === 'open' && i < 50; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([one.sql.state, one.lost, two.sql.state], ['lost', [false], 'open']);
  });
});

test('live: a console knows from the database whether changes are not committed', { skip: missing('sql', 'developer') }, async () => {
  const table = `CON${randomBytes(4).toString('hex').toUpperCase()}`;
  await withConsoles(async (open) => {
    const [{ sql, run }, other] = await Promise.all([open(), open()]);
    const after = async (text: string): Promise<boolean> => (assert.deepEqual(statesOf(await run(text)), ['done']), sql.hasChanges);
    const count = async (): Promise<unknown> => (await other.run(`SELECT COUNT(*) AS N FROM ${table}`)).results[0].rows[0][0];
    try {
      assert.equal(await after(`CREATE TABLE ${table} (A INTEGER)`), false);
      assert.equal(await after(`INSERT INTO ${table} VALUES (1)`), false);
      sql.setAutoCommit(false);
      assert.equal(await after(`SELECT A FROM ${table}`), false);
      assert.equal(await after(`INSERT INTO ${table} VALUES (2)`), true);
      // an error leaves the change open
      assert.deepEqual([statesOf(await run('SELECT A FROM NO_SUCH_TABLE')), sql.hasChanges], [['failed 259'], true]);
      assert.equal(await count(), '1');
      await sql.endTransaction('ROLLBACK');
      assert.deepEqual([sql.hasChanges, await count()], [false, '1']);
      await run(`INSERT INTO ${table} VALUES (2)`);
      await sql.endTransaction('COMMIT');
      assert.deepEqual([sql.hasChanges, await count()], [false, '2']);
      assert.equal(await after(`DO BEGIN INSERT INTO ${table} VALUES (3); COMMIT; END`), false);
      await run(`INSERT INTO ${table} VALUES (4)`);
      // DDL commits it as well
      assert.equal(await after(`ALTER TABLE ${table} ADD (B INTEGER)`), false);
      assert.equal(await count(), '4');
    } finally {
      await other.run(`DROP TABLE ${table}`);
    }
  });
});

test('live: a console cancels a statement and keeps its session, but not the changes before it', { skip: missing('sql', 'developer') }, async () => {
  const sleep = 'DO BEGIN USING SQLSCRIPT_SYNC AS SYNC; CALL SYNC:SLEEP_SECONDS(20); END;';
  await withConsoles(async (open) => {
    await Promise.all(
      [true, false].map(async (isAutoCommit) => {
        const { sql, run, lost } = await open();
        await run('CREATE LOCAL TEMPORARY TABLE #T (A INTEGER)');
        sql.setAutoCommit(isAutoCommit);
        const start = Date.now();
        assert.deepEqual(statesOf(await run(`${sleep}\nCOMMIT`, 1000)), ['cancelled', 'skipped']);
        assert.ok(Date.now() - start < 15_000, `${Date.now() - start} ms`);
        await run('INSERT INTO #T VALUES (1)');
        const slow = await run('SELECT SUM(MOD(A.GENERATED_PERIOD_START * B.GENERATED_PERIOD_START, 7)) AS N FROM SERIES_GENERATE_INTEGER(1, 0, 60000) A, SERIES_GENERATE_INTEGER(1, 0, 60000) B', 1000);
        assert.deepEqual([statesOf(slow), slow.results.length, sql.hasChanges], [['cancelled'], 0, false]);
        // the session has its temporary table
        assert.deepEqual([(await run('SELECT A FROM #T')).results[0].rows, sql.state, lost], [isAutoCommit ? [['1']] : [], 'open', []]);
      }),
    );
  });
});

test('live: what a console says about a cancelled change is what the database did', { skip: missing('sql', 'developer') }, async (t) => {
  const table = `CON${randomBytes(4).toString('hex').toUpperCase()}`;
  await withConsoles(async (open) => {
    const [other, ...consoles] = await Promise.all(Array.from({ length: 3 }, open));
    await other.run(`CREATE TABLE ${table} (C INTEGER, N INTEGER, A INTEGER)`);
    try {
      const seen = { done: 0, cancelled: 0 };
      await Promise.all(
        consoles.map(async ({ sql, run }, c) => {
          const wanted: number[] = [];
          for (let n = 0; n < 15; n++) {
            // the request comes before, during and after the statement; a busy system would hold up its login
            const values = 'SERIES_GENERATE_INTEGER(1, 0, 1500)';
            const slow = `SELECT ${c}, ${n}, MOD(X.GENERATED_PERIOD_START * Y.GENERATED_PERIOD_START, 100) FROM ${values} X, ${values} Y GROUP BY MOD(X.GENERATED_PERIOD_START * Y.GENERATED_PERIOD_START, 100)`;
            const first = await run(`INSERT INTO ${table} ${slow}`, Math.random() * 1000);
            const [state] = statesOf(first);
            assert.ok(state === 'done' || state === 'cancelled', `${state}: ${first.reports[0].error?.message}`);
            seen[state]++;
            if (state === 'done') wanted.push(n);
            // the request does not reach the next statement
            assert.deepEqual(statesOf(await run(`INSERT INTO ${table} VALUES (${c}, ${1000 + n}, 0)`)), ['done']);
            wanted.push(1000 + n);
          }
          const { rows } = (await run(`SELECT N, COUNT(*) FROM ${table} WHERE C = ${c} GROUP BY N ORDER BY N`)).results[0];
          assert.deepEqual(rows, wanted.sort((a, b) => a - b).map((n) => [String(n), n < 1000 ? '100' : '1']));
          assert.equal(sql.state, 'open');
        }),
      );
      t.diagnostic(`${seen.done} done, ${seen.cancelled} cancelled`);
      assert.ok(seen.done && seen.cancelled);
    } finally {
      await other.run(`DROP TABLE ${table}`);
    }
  });
});

test('live: a console that lost its session with an open result goes on with a new one', { skip: missing('sql', 'developer') }, async () => {
  const many = 'SELECT GENERATED_PERIOD_START AS N FROM SERIES_GENERATE_INTEGER(1, 0, 200000)';
  await withConsoles(async (open) => {
    const { sql, run, lost } = await open();
    sql.setAutoCommit(false);
    await run('CREATE LOCAL TEMPORARY TABLE #T (A INTEGER)');
    await run('INSERT INTO #T VALUES (1)');
    const [[ID]] = (await run('SELECT CURRENT_CONNECTION FROM DUMMY')).results[0].rows;
    const read = await run(many);
    assert.equal(read.results[0].more, true);
    await (await session(settings.developer!)).query(`ALTER SYSTEM DISCONNECT SESSION '${ID}'`);
    for (let i = 0; sql.state === 'open' && i < 50; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual([sql.state, lost], ['lost', [true]]);
    await read.loadMore(0);
    assert.ok(read.results[0].rows.length < 200_000);
    await read.close();
    await sql.connect();
    assert.deepEqual([sql.autoCommit, statesOf(await run('SELECT A FROM #T')), statesOf(await run(many))], [false, ['failed 259'], ['done']]);
  });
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
    const second = await repository.write(file, 'var a = 2;\n', { etag: active.etag });
    await assert.rejects(repository.write(file, 'var a = 3;\n', { etag: active.etag }), refusedAs('changed'));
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

/** A package with a random name, which is deleted at the end with what is in it, and the operations on files in it. */
async function withPackage(run: (tools: PackageTools) => Promise<void>): Promise<void> {
  const session = restSession(settings.xscUser!);
  const repository = new Repository(session);
  const name = `${settings.xscPackage}.t${randomBytes(6).toString('hex')}`;
  const records = new Map<string, VersionRecord>();
  const store = { get: (key: string) => records.get(key), set: (key: string, record: VersionRecord | undefined) => void (record ? records.set(key, record) : records.delete(key)) };
  const local = (file: string, text: string): LocalFile => ({ file: { package: name, name: file }, key: file, content: Buffer.from(text) });
  const compare = (...files: LocalFile[]) => compareFiles(repository, files, store);
  try {
    await run({
      repository,
      name,
      local,
      compare,
      activate: async (files, options) => activateFiles(repository, (await compare(...files)).filter(needsActivation), store, options),
      save: async (...files) => saveFiles(repository, await compare(...files), store),
      remove: async (file, options) => deleteFile(repository, (await compare(file))[0], store, options),
    });
  } finally {
    if (await repository.hasPackage(name)) {
      const response = await session.request({ method: 'DELETE', path: packagePath(name), headers: { SapBackPack: JSON.stringify({ ForceDelete: true }) } });
      assert.equal(response.status, 204, response.body.toString());
    }
  }
}

interface PackageTools {
  readonly repository: Repository;
  readonly name: string;
  local(file: string, text: string): LocalFile;
  compare(...files: LocalFile[]): ReturnType<typeof compareFiles>;
  activate(files: LocalFile[], options?: OperationOptions): Promise<ActivationResult>;
  save(...files: LocalFile[]): Promise<void>;
  remove(file: LocalFile, options?: OperationOptions): Promise<ActivationResult>;
}

const OK = { ok: true, findings: [] };
/** The findings as `<file>:<line>:<marked text>`. */
const marked = ({ findings }: ActivationResult, files: readonly LocalFile[]): string[] =>
  findings.map((finding) => {
    const { file, content } = files.find((f) => finding.file && fileKey(f.file) === fileKey(finding.file)) ?? {};
    if (!file) return finding.file?.name ?? '';
    const { line, start, end } = rangeOfFinding(finding, file.name, String(content));
    return `${file.name}:${line + 1}:${String(content).split('\n')[line].slice(start, end)}`;
  });

test('live: files are checked, activated and deleted, and a failure leaves nothing', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ repository, name, local, compare, activate, save, remove }) => {
    const active = async (file: string): Promise<string> => (await repository.read({ package: name, name: file }, 'active')).content.toString();
    const inactive = async (): Promise<string[]> => (await repository.list(name, -1)).files.filter((f) => !f.active).map((f) => f.name);
    const change = async (...files: RepositoryFile[]) => checkChange(repository, files, settings.xscUser!.user);
    const one = local('a.xsjs', 'var a = 1;\r\n');
    // the package is created with the file
    assert.deepEqual(await activate([one]), OK);
    assert.deepEqual((await compare(one)).map((f) => f.difference), ['same']);

    const [bad, worse] = [local('a.xsjs', 'var a = 1;\nvar ä = 2; if (;\n'), local('b.xsjs', 'function (')];
    const checked = await checkFiles(repository, [bad, worse], { change: await change(bad.file, worse.file) });
    assert.deepEqual(marked(checked, [bad, worse]).map((m) => m.slice(0, 8)), ['a.xsjs:2', 'b.xsjs:1']);
    assert.equal((await activate([bad, worse])).ok, false);
    assert.deepEqual([await active('a.xsjs'), await inactive()], ['var a = 1;\n', []]);

    // an inactive version of the user is used up by the activation
    await save(local('a.xsjs', 'var a = 2;\n'));
    assert.deepEqual(await inactive(), ['a.xsjs']);
    assert.deepEqual((await compare(local('a.xsjs', 'var a = 2;\n'))).map((f) => `${f.difference} ${f.own}`), ['same live']);
    assert.deepEqual(await activate([local('a.xsjs', 'var a = 3;\n')]), OK);
    assert.deepEqual([await active('a.xsjs'), await inactive()], ['var a = 3;\n', []]);
    assert.deepEqual(await repository.regenerate([one.file]), OK);

    // and is too old once another one is activated
    await save(local('a.xsjs', 'var a = 4;\n'));
    const [stale] = await compare(local('a.xsjs', 'var a = 4;\n'));
    assert.deepEqual(await activateFiles(repository, [{ ...stale, own: 'none', base: stale.active, content: Buffer.from('var a = 5;\n') }], { get: () => undefined, set: () => undefined }), OK);
    const refused = await repository.activate([one.file]);
    assert.match(messageOf(refused.findings[0]), /cannot be activated any more/);
    assert.deepEqual((await compare(local('a.xsjs', 'var a = 6;\n'))).map((f) => `${f.difference} ${f.own}`), ['conflict stale']);

    assert.deepEqual(await remove(local('a.xsjs', 'x')), OK);
    await assert.rejects(active('a.xsjs'), refusedAs('not-found'));
  });
});

test('live: an activation reports the objects that depend on a file, a check does not', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ repository, name, local, activate, remove }) => {
    const schema = settings.xscUser!.user.toUpperCase();
    const table = (column: string): LocalFile =>
      local('T.hdbtable', `table.schemaName = "${schema}";\ntable.tableType = COLUMNSTORE;\ntable.columns = [\n  {name = "A"; sqlType = INTEGER;},\n  {name = "${column}"; sqlType = INTEGER;}\n];\n`);
    const view = local('V.hdbview', `schema="${schema}";\nquery="SELECT A, B FROM \\"${schema}\\".\\"${name}::T\\"";\n`);
    assert.deepEqual(await activate([table('B'), view]), OK);
    const change = await checkChange(repository, [table('C').file], settings.xscUser!.user);
    assert.deepEqual(await checkFiles(repository, [table('C')], { change }), OK);
    const result = await activate([table('C')]);
    assert.equal(result.ok, false);
    assert.deepEqual([...new Set(result.findings.map(({ file }) => file && fileKey(file)))], [`${name}/V.hdbview`]);
    const wrong = local('T.hdbtable', String(table('C').content).replace('{name = "C"; sqlType = INTEGER', '{name = "ä"; sqlType = NOTYPE'));
    assert.deepEqual(marked(await checkFiles(repository, [wrong], { change }), [wrong]), ['T.hdbtable:5:NOTYPE']);
    // the view first: nothing else depends on it
    assert.deepEqual([await remove(view), await remove(table('B'))], [OK, OK]);
  });
});

test('live: an object that does not exist is marked in the routine that uses it', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ repository, name, local, activate }) => {
    const schema = settings.xscUser!.user.toUpperCase();
    const routine = (type: string, rest: string, statement: string): LocalFile =>
      local(`r.hdb${type.toLowerCase().replace(' ', '')}`, `${type.split(' ').at(-1)} "${schema}"."${name}::r" () ${rest}\n  LANGUAGE SQLSCRIPT AS\nBEGIN\n  ${statement}\nEND`);
    const cases: [LocalFile, string][] = [
      [routine('PROCEDURE', '', 'DELETE FROM "SHOP"."ORDER";'), '"SHOP"."ORDER"'],
      [routine('PROCEDURE', '', 'DELETE FROM shop.orders;'), 'shop.orders'],
      [routine('PROCEDURE', '', 'DELETE FROM nosuchorders;'), 'nosuchorders'],
      [routine('PROCEDURE', '', 'DELETE FROM "SHOP"."my.Größe 1";'), '"SHOP"."my.Größe 1"'],
      [routine('PROCEDURE', '', 'DECLARE lt "SHOP"."ORDER";'), '"SHOP"."ORDER"'],
      [routine('SCALAR FUNCTION', 'RETURNS n INTEGER', 'SELECT COUNT(*) INTO n FROM "SHOP"."ORDER";'), '"SHOP"."ORDER"'],
      [routine('TABLE FUNCTION', 'RETURNS TABLE (A INTEGER)', 'RETURN SELECT A FROM "SHOP"."ORDER";'), '"SHOP"."ORDER"'],
    ];
    await repository.createPackage(name);
    const change = await checkChange(repository, cases.map(([{ file }]) => file), settings.xscUser!.user);
    for (const [file, text] of cases) {
      const expected = [`${file.file.name}:4:${text}`];
      assert.deepEqual(marked(await checkFiles(repository, [file], { change }), [file]), expected);
      assert.deepEqual(marked(await activate([file]), [file]), expected);
    }
  });
});

test('live: changed files are activated together with removed ones', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ repository, name, local, compare, activate, remove }) => {
    const schema = settings.xscUser!.user.toUpperCase();
    const table = (id: string): LocalFile => local(`${id}.hdbtable`, `table.schemaName = "${schema}";\ntable.tableType = COLUMNSTORE;\ntable.columns = [{name = "A"; sqlType = INTEGER;}];\n`);
    const view = (id: string): LocalFile => local('V.hdbview', `schema="${schema}";\nquery="SELECT A FROM \\"${schema}\\".\\"${name}::${id}\\"";\n`);
    const active = async (): Promise<string[]> => (await repository.list(name, -1)).files.filter((file) => file.active).map((file) => file.name).sort();
    const store = { get: () => undefined, set: () => undefined };
    assert.deepEqual(await activate([table('T'), view('T')]), OK);
    const refused = await activateFiles(repository, await compare(table('U')), store, {}, await compare(table('T')));
    assert.deepEqual([refused.ok, await active()], [false, ['T.hdbtable', 'V.hdbview']]);
    assert.deepEqual(await activateFiles(repository, await compare(table('U'), view('U')), store, {}, await compare(table('T'))), OK);
    assert.deepEqual(await active(), ['U.hdbtable', 'V.hdbview']);
    assert.deepEqual([await remove(view('U')), await remove(table('U'))], [OK, OK]);
  });
});

test('live: an OData service is activated only with its blocks in order', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ local, activate }) => {
    // the empty service creates the package
    assert.deepEqual(await activate([local('a.xsodata', 'service { }')]), OK);
    const activated = async (forms: readonly string[]): Promise<string[]> => {
      const out: string[] = [];
      // a `//` comment needs a line break after it
      for (const form of forms) if ((await activate([local('b.xsodata', `${form}\n`)])).ok) out.push(form);
      return out;
    };
    assert.deepEqual(await activated(VALID_BLOCK_FORMS), VALID_BLOCK_FORMS);
    assert.deepEqual(await activated([...REJECTED_BLOCK_FORMS, ...DOUBLE_BLOCK_FORMS].map(([form]) => form)), []);
  });
});

test('live: the keywords of an OData service are case-sensitive', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ local, activate }) => {
    for (const text of KEYWORD_TEXTS) {
      const { findings } = await activate([local('a.xsodata', text)]);
      assert.ok(!findings.some((finding) => /Syntax error/.test(messageOf(finding))), text);
    }
    for (const { form, at } of WRONG_CASE_FORMS) {
      const { ok, findings } = await activate([local('a.xsodata', form)]);
      assert.equal(ok, false, form);
      // at the word, or at the one before it when both are read together, as `key and` is
      const before = form.slice(0, at).trimEnd().search(/\S+$/);
      assert.ok([at, before].some((k) => messageOf(findings[0]) === `Syntax error at line: 1, column: ${k + 1}.`), `${form}: ${messageOf(findings[0])}`);
    }
  });
});

test('live: XS Classic has no `etag`, `hints` and `limits` in an OData service', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ local, activate }) => {
    for (const { form, at } of [...ETAG_FORMS, ...XSA_SETTING_FORMS, ...NO_KEYWORD_FORMS]) {
      const { ok, findings } = await activate([local('a.xsodata', form)]);
      assert.deepEqual([ok, messageOf(findings[0])], [false, `Syntax error at line: 1, column: ${at + 1}.`], form);
    }
  });
});

test('live: XS Classic takes `retain order` and `metadata using` in an OData service, and no other clause that the guides do not describe', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ local, activate }) => {
    for (const form of [...RETAIN_ORDER_FORMS.xsc, 'service { metadata using "x::y"; }']) assert.deepEqual(await activate([local('a.xsodata', form)]), OK, form);
    for (const { form, at } of [...XSA_CLAUSE_FORMS, ...RETAIN_ORDER_FORMS.rejected]) {
      const { ok, findings } = await activate([local('a.xsodata', form)]);
      assert.deepEqual([ok, messageOf(findings[0])], [false, `Syntax error at line: 1, column: ${at + 1}.`], form);
    }
  });
});

test('live: XS Classic rejects `concurrencytoken` with a generated key only', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ name, local, activate, remove }) => {
    const schema = settings.xscUser!.user.toUpperCase();
    const table = local('T.hdbtable', `table.schemaName = "${schema}";\ntable.tableType = COLUMNSTORE;\ntable.columns = [{name = "A"; sqlType = INTEGER; nullable = false;}, {name = "B"; sqlType = INTEGER;}];\ntable.primaryKey.pkcolumns = ["A"];\n`);
    const view = local('V.hdbview', `schema="${schema}";\nquery="SELECT A, B FROM \\"${schema}\\".\\"${name}::T\\"";\n`);
    assert.deepEqual(await activate([table, view]), OK);
    const [T, V] = [`"${schema}"."${name}::T" as "T"`, `"${schema}"."${name}::V" as "V"`];
    const service = (entity: string): LocalFile => local('a.xsodata', `service { ${entity}; }`);
    for (const entity of [`${T} concurrencytoken ("A")`, `${V} key ("A") concurrencytoken ("A")`, `${V} key ("A") concurrencytoken aggregates always (SUM of "B")`]) assert.deepEqual(await activate([service(entity)]), OK, entity);
    for (const entity of [`${T} key generate local "G" concurrencytoken`, `${V} key generate local "G" concurrencytoken ("B")`, `${V} key generate local "G" concurrencytoken ("G")`]) {
      const { ok, findings } = await activate([service(entity)]);
      assert.deepEqual([ok, messageOf(findings[0])], [false, 'Concurrency token cannot be used with generated key.'], entity);
    }
    // nothing depends on the service, then on the view, then on the table
    for (const file of [service(''), view, table]) assert.deepEqual(await remove(file), OK, file.file.name);
  });
});

test('live: packages are listed, read in bulk and compared, and old versions can be read', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async () => {
  await withPackage(async ({ repository, name, local, activate, remove }) => {
    const bytes = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
    const contents = new Map<string, Buffer>([
      ['a.txt', Buffer.from('ä\nb\n')],
      ['pic.png', bytes],
      ['ü #x%+.txt', Buffer.from('x')],
      ['p%41q.txt', Buffer.from('percent')],
      ['pAq.txt', Buffer.from('letter')],
      ['empty.txt', Buffer.alloc(0)],
      ...Array.from({ length: 60 }, (_, i): [string, Buffer] => [`file_${i}.txt`, Buffer.from(`text ${i}\n`)]),
    ]);
    assert.deepEqual(await activate([...contents].map(([file, content]) => ({ ...local(file, ''), content }))), OK);
    assert.deepEqual(await activate([local('a.txt', 'two\n')]), OK);
    await repository.write({ package: name, name: 'a.txt' }, 'inactive\n');

    // every version, the newest first
    const { current, versions } = await repository.versions({ package: name, name: 'a.txt' });
    assert.deepEqual([current.active, current.version, versions.map(({ version }) => version)], [false, 3, [2, 1]]);
    assert.ok(versions.every(({ activatedAt, activatedBy, deleted }) => Number(activatedAt) > 1e12 && activatedBy === settings.xscUser!.user.toUpperCase() && !deleted));
    assert.deepEqual((await repository.read({ package: name, name: 'a.txt' }, 1)).content, contents.get('a.txt'));

    // all files with a few requests, byte by byte
    const { files } = await repository.list(name, -1);
    const read = new Map<string, Buffer>();
    await readFiles(repository, files, 'active', (found) => found.forEach((entry) => read.set(entry.file.name, entry.read.content)));
    assert.deepEqual(new Map([...read].sort()), new Map([...new Map([...contents, ['a.txt', Buffer.from('two\n')]])].sort()));
    // one file that is gone does not refuse the others
    const few: string[] = [];
    await readFiles(repository, [files[0], { package: name, name: 'none.txt' }], 'current', (found) => void few.push(...found.map(({ file }) => file.name)));
    assert.deepEqual(few, [files[0].name]);

    // a workspace with the active contents, which has a line end of Windows and one change
    const disk = new Map(contents);
    disk.set('a.txt', withLineEnds(Buffer.from('inactive\n'), Buffer.from('x\r\n')));
    disk.set('pic.png', Buffer.from('mine'));
    disk.delete('empty.txt');
    const records = new Map<string, VersionRecord>();
    const store = { get: (key: string) => records.get(key), set: (key: string, record: VersionRecord | undefined) => void (record ? records.set(key, record) : records.delete(key)) };
    const workspace = (): LocalPackages => ({
      system: localSystem('linux'),
      files: [...disk].map(([file, content]) => ({ ...local(file, ''), content })),
      keyOf: (file) => file.name,
      read: async (file) => disk.get(file.name),
    });
    const compare = async (): Promise<string[]> => (await comparePackages(repository, [name], workspace(), store)).differences.map(({ file, status, note }) => `${file.name} ${status}${note ? ` ${note}` : ''}`);
    assert.deepEqual(await compare(), ['a.txt inactive', 'empty.txt remote', 'pic.png changed-both unknown']);
    const plan = downloadPlan((await comparePackages(repository, [name], workspace(), store)).differences);
    assert.deepEqual([plan.create.length, plan.overwrite.length], [1, 1]);
    // the user gives the inactive version up, or somebody deletes a file
    assert.deepEqual(await activate([local('a.txt', 'inactive\n')]), OK);
    disk.set('file_1.txt', Buffer.from('mine'));
    assert.deepEqual(await remove(local('file_2.txt', 'text 2\n')), OK);
    assert.deepEqual((await compare()).filter((line) => line.startsWith('file')), ['file_1.txt changed-local', 'file_2.txt changed-remote deleted-remote']);
  });
});

/** Runs only for a user who may read little of `sap`: a list of all of it takes minutes for the others. */
test('live: a selection of packages and files, and packages that the user may not read', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async (t) => {
  await withPackage(async ({ repository, name, activate, local }) => {
    const inPackage = (folder: string, file: string): LocalFile => ({ ...local(file, `${folder}\n`), file: { package: folder, name: file } });
    const files = [inPackage(name, 'a.txt'), inPackage(name, 'b.txt'), inPackage(`${name}.one`, 'c.txt'), inPackage(`${name}.one.low`, 'd.txt'), inPackage(`${name}.two`, 'e.txt')];
    assert.deepEqual(await activate(files), OK);
    const workspace: LocalPackages = { system: localSystem('linux'), files: [], keyOf: fileKey, read: async () => undefined };
    const store = { get: () => undefined, set: () => undefined };
    const single = [{ package: name, name: 'a.txt' }, { package: `${name}.one`, name: 'c.txt' }, { package: name, name: 'none.txt' }];
    const compared = await comparePackages(repository, [`${name}.one.low`, `${name}.one`, `${name}.none`], workspace, store, undefined, single);
    assert.deepEqual(compared.differences.map(({ file, status }) => `${fileKey(file).slice(name.length)} ${status}`), ['.one.low/d.txt remote', '.one/c.txt remote', '/a.txt remote']);
    assert.deepEqual([compared.missing, compared.gone, compared.unreadable], [[`${name}.none`], [single[2]], []]);

    assert.ok((await repository.list('')).packages.includes(settings.xscPackage!.split('.')[0]));
    const top = await repository.list('sap').catch(() => undefined);
    if (top?.packages.length !== 1 || top.files.length) return t.skip('the user may read all of sap, or nothing');
    const { packages, unreadable } = await repository.list('sap', -1);
    assert.deepEqual(unreadable.slice(0, 2), ['sap', 'sap.hana']);
    assert.ok(packages.some((entry) => entry.split('.').length > 3), packages.join());
  });
});

/** Runs only where change tracking is on. The change list that it creates stays, because the API cannot release one. */
test('live: the files of an open change list stay in it', { skip: missing('xscUrl', 'xscUser', 'xscPackage') }, async (t) => {
  await withPackage(async ({ repository, local, activate, remove }) => {
    if (!(await repository.tracksChanges())) return t.skip('change tracking is off');
    const { user } = settings.xscUser!;
    const [a, b] = [local('a.txt', 'one\n'), local('b.txt', 'one\n')];
    const id = await repository.createChangeList('live test of the VS Code extension');
    assert.equal((await repository.openChangeLists(user)).find((list) => list.id === id)?.description, 'live test of the VS Code extension');
    assert.deepEqual(await assignedLists(repository, [a.file, b.file]), new Map());
    assert.deepEqual(await activate([a], { change: { changeId: id } }), OK);
    const assigned = await assignedLists(repository, [a.file, b.file]);
    assert.deepEqual(assigned, new Map([[fileKey(a.file), { id, own: true }]]));
    try {
      const changed = local('a.txt', 'two\n');
      const refused = await activate([changed]);
      assert.equal(refused.ok, false);
      assert.match(messageOf(refused.findings[0]), new RegExp(`change list ${id},`));
      const change = await checkChange(repository, [a.file, b.file], user);
      assert.deepEqual(await checkFiles(repository, [changed, b], { change }), OK);
      assert.deepEqual(await assignedLists(repository, [a.file, b.file]), assigned);
      assert.deepEqual(await activate([changed, b], { change: changeChoice(assigned!, id) }), OK);
    } finally {
      const lists = (await assignedLists(repository, [a.file, b.file]))!;
      for (const file of [a, b]) if (lists.has(fileKey(file.file))) assert.deepEqual(await remove(file, { change: changeChoice(lists, undefined) }), OK);
    }
  });
});

// ---- plans (query-plan.md) ------------------------------------------------------------------------------------------

const PLAN_HOST: RunHost = { ask: async () => assert.fail('asked for values'), confirm: async () => assert.fail('asked for a confirmation'), changed: () => undefined };
/** The rows of plans of this extension that are committed, seen by another session of the same user. */
const plansLeft = async (): Promise<number> =>
  Number((await (await session(settings.developer!)).query("SELECT (SELECT COUNT(*) FROM SYS.EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME LIKE 'hanasql-%') + (SELECT COUNT(*) FROM SYS.EXPLAIN_CALL_PLANS WHERE STATEMENT_NAME LIKE 'hanasql-%') AS N FROM DUMMY"))[0].N);

/** Runs `body` with the name of a table with 2,000 rows, and deletes it. */
async function withPlanTable(body: (table: string, developer: SqlConnection) => Promise<void>): Promise<void> {
  const table = `PLAN${randomBytes(4).toString('hex').toUpperCase()}`;
  const developer = await session(settings.developer!);
  await developer.query(`CREATE COLUMN TABLE ${table} (ID INTEGER PRIMARY KEY, G INTEGER)`);
  try {
    await developer.query(`INSERT INTO ${table} SELECT ELEMENT_NUMBER, MOD(ELEMENT_NUMBER, 7) FROM SERIES_GENERATE_INTEGER(1, 0, 2000)`);
    await body(table, developer);
  } finally {
    await developer.query(`DROP TABLE ${table}`);
  }
}

test('live: statements are explained with their variables, executed by nobody, and no rows are left', { skip: missing('sql', 'developer') }, async () => {
  await withPlanTable(async (table, developer) => {
    const explain = async (text: string): Promise<SqlRun> => {
      const { statements, problems } = explainSelected(text);
      assert.deepEqual(problems, []);
      const run = new SqlRun(planAccess(await connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true })), statements, PLAN_HOST);
      await run.start();
      return run;
    };
    const [done, crossing, failed] = await Promise.all([
      explain(`lt = SELECT G FROM ${table} WHERE ID = :x;\nSELECT COUNT(*) INTO n FROM ${table} WHERE ID > :row.id;\nINSERT INTO ${table} SELECT ID + 5000, G FROM ${table};\nDELETE FROM ${table} WHERE ID = ?`),
      explain(`SELECT A.G FROM ${table} A, ${table} B WITH HINT (USE_HEX_PLAN);\nSELECT A.G FROM ${table} A, ${table} B WITH HINT (NO_USE_HEX_PLAN);\nSELECT A.G FROM ${table} A JOIN ${table} B ON A.ID = B.ID WITH HINT (NO_USE_HEX_PLAN)`),
      explain(`SELECT ID,\n    NOPE FROM ${table} WHERE ID = :x`),
    ]);
    assert.deepEqual(statesOf(done), Array(4).fill('done'));
    for (const { nodes } of done.plans) {
      assert.ok(nodes.length);
      // its level is in the tree, and the own database in no name
      for (const { name, database } of nodes) assert.deepEqual([name.trim(), database], [name, undefined]);
      assert.ok(nodes.some(({ schema, object }) => schema === settings.developer!.user && object === table));
    }
    // the operators that write have no estimates
    for (const { nodes } of done.plans.slice(0, 2)) assert.ok(nodes[0].cost! > 0 && nodes.some(({ tableRows }) => tableRows === 2000));
    assert.deepEqual(crossing.plans.map(({ nodes }) => [nodes.filter((n) => n.isCrossProduct).length, nodes[0].isLarge]), [[1, true], [1, true], [0, false]]);
    assert.deepEqual(statesOf(failed), ['failed 260']);
    const { error, statement } = failed.reports[0];
    const { line, start, end } = rangeOfSqlError(error!.message, statement.text);
    assert.equal(statement.text.split('\n')[line].slice(start, end), 'NOPE');
    const [{ N }] = await developer.query(`SELECT COUNT(*) AS N FROM ${table}`);
    assert.deepEqual([Number(N), await plansLeft()], [2000, 0]);
  });
});

test('live: a console explains without committing, and keeps its changes', { skip: missing('sql', 'developer') }, async () => {
  await withPlanTable(async (table) => {
    await withConsoles(async (open) => {
      const { sql, run } = await open();
      const explain = async (text: string): Promise<string[]> => {
        const started = new SqlRun(sql.forPlans(), explainSelected(text).statements, PLAN_HOST);
        await started.start();
        return statesOf(started);
      };
      await run('CREATE LOCAL TEMPORARY TABLE #T (A INTEGER); INSERT INTO #T VALUES (1)');
      assert.deepEqual([await explain(`SELECT * FROM #T, ${table}`), sql.hasChanges, await plansLeft()], [['done'], false, 0]);
      sql.setAutoCommit(false);
      await run(`INSERT INTO ${table} VALUES (9000, 1)`);
      assert.deepEqual([await explain(`SELECT * FROM ${table}; DELETE FROM ${table}`), sql.hasChanges], [['done', 'done'], true]);
      assert.deepEqual([await explain('SELECT * FROM NO_SUCH_TABLE'), sql.hasChanges], [['failed 259'], true]);
      // also when the changes are committed after that
      await sql.endTransaction('COMMIT');
      const { results } = await run(`SELECT COUNT(*) AS N, (SELECT COUNT(*) FROM #T) AS T FROM ${table}`);
      assert.deepEqual([results[0].rows, await plansLeft()], [[['2001', '1']], 0]);
      await sql.endTransaction('ROLLBACK');
      // a transaction that keeps its view of the data goes on
      const count = async (): Promise<unknown> => (await run(`SELECT COUNT(*) AS N FROM ${table}`)).results[0].rows[0][0];
      await run('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      assert.equal(await count(), '2001');
      await (await session(settings.developer!)).query(`INSERT INTO ${table} VALUES (9001, 1)`);
      assert.deepEqual([await explain(`SELECT * FROM ${table}`), await count(), await plansLeft()], [['done'], '2001', 0]);
      await sql.endTransaction('ROLLBACK');
    });
  });
});

test('live: the keys and columns of the catalog decide cross products, and the plan agrees', { skip: missing('sql', 'developer') }, async () => {
  const developer = await session(settings.developer!);
  const [a, b] = ['A', 'B'].map((name) => `CROSS${randomBytes(4).toString('hex').toUpperCase()}${name}`);
  const catalog = new Catalog(developer);
  const cache = new CatalogCache('LIVE', { run: (work) => work(catalog), changed: () => undefined, refused: (error) => assert.fail(error), stopped: (error) => assert.fail(String(error)) });
  const index = new SchemaIndex();
  index.markComplete();
  /** The findings without and with the catalog. */
  const findingsOf = async (text: string): Promise<[AnalyzerDiagnostic[], AnalyzerDiagnostic[]]> => {
    for (;;) {
      const file = new FileCatalog(cache, { text, languageId: 'hanasql' }, true);
      const run = (more: object): AnalyzerDiagnostic[] => analyzeDocument({ text, languageId: 'hanasql', options: { schemaIndex: index, ...more } }).filter(({ ruleId }) => ruleId === CROSS_PRODUCT_RULE);
      const found = run({ database: { index: index.withCatalog(file), connection: 'LIVE' } });
      if (!file.missing) return [run({}), found];
      await cache.whenIdle();
    }
  };
  try {
    await developer.query(`CREATE COLUMN TABLE ${a} (ID INTEGER PRIMARY KEY, K INTEGER)`);
    await developer.query(`CREATE COLUMN TABLE ${b} (NO INTEGER, CODE INTEGER, X INTEGER UNIQUE, N INTEGER, PRIMARY KEY INVERTED INDIVIDUAL (NO, CODE))`);
    await developer.query(`CREATE UNIQUE INDEX ${b}U ON ${b} (N DESC)`);
    await developer.query(`CREATE INDEX ${b}I ON ${b} (CODE)`);
    await developer.query(`INSERT INTO ${a} SELECT ELEMENT_NUMBER, MOD(ELEMENT_NUMBER, 7) FROM SERIES_GENERATE_INTEGER(1, 0, 2000)`);
    await developer.query(`INSERT INTO ${b} SELECT ELEMENT_NUMBER, MOD(ELEMENT_NUMBER, 9), ELEMENT_NUMBER, ELEMENT_NUMBER FROM SERIES_GENERATE_INTEGER(1, 0, 2000)`);
    cache.start();
    // the condition, the findings without and with the catalog, and whether the plan has the cross product
    const cases: [string, number, number, boolean][] = [
      [`, ${b} WHERE K > 2`, 0, 1, true],
      [`, ${b} B WHERE B.CODE = 1`, 1, 1, true],
      [`, ${b} B WHERE B.NO = 1`, 1, 1, false],
      [`, ${b} B WHERE B.NO = 1 AND B.CODE = 1`, 1, 0, false],
      [`, ${b} B WHERE B.X = ?`, 1, 0, false],
      [`, ${b} B WHERE B.N = 7`, 1, 0, false],
      [` INNER JOIN ${b} B ON K = 3`, 0, 1, true],
      [` LEFT JOIN ${b} B ON A.K = 3`, 1, 1, true],
      [`, ${b} B WHERE K = CODE`, 0, 0, false],
    ];
    const runs = await Promise.all(
      cases.map(async ([rest]) => {
        const text = `SELECT A.ID, X FROM ${a} A${rest}`;
        const [alone, found] = await findingsOf(text);
        const run = new SqlRun(planAccess(await connectHdb({ ...settings.sql!, ...settings.developer!, tls: settings.sql!.tls && { ca }, exactValues: true })), explainSelected(text).statements, PLAN_HOST);
        await run.start();
        assert.deepEqual(statesOf(run), ['done'], text);
        const crosses = crossesOf(run.plans[0].nodes);
        const crossed = found[0]?.crossed ?? alone[0]?.crossed;
        const isCrossed = crossed !== undefined && / has this cross product, /.test(verdictOn({ statement: text, connection: 'LIVE', crosses }, crossed).text);
        return [rest, alone.length, found.length, crossed ? isCrossed : crosses.length > 0];
      }),
    );
    assert.deepEqual(runs, cases);
    assert.equal(await plansLeft(), 0);
  } finally {
    cache.stop();
    for (const name of [a, b]) await developer.query(`DROP TABLE ${name}`).catch(() => undefined);
  }
});

// ---- probes (§6.1) ---------------------------------------------------------------------------------------------------

/** The objects of the probes. Each view, routine and trigger is dropped before the tables that it reads. */
const PROBE_OBJECTS = [
  ['TRIGGER', 'SYS.TRIGGERS', 'TRIGGER_NAME'],
  ['VIEW', 'SYS.VIEWS', 'VIEW_NAME'],
  ['LIBRARY', 'SYS.LIBRARIES', 'LIBRARY_NAME'],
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

test('live: the debugger stops in a procedure and a library, steps, and shows their variables', { skip: missing('sql', 'developer') }, async () => {
  const own = await ownSession(settings.developer!);
  const [main, events] = await Promise.all([ownSession(settings.developer!, { exactValues: true }), ownSession(settings.developer!)]);
  const prefix = `DBG_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const inner = `CREATE LIBRARY ${prefix}B LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE M (IN k INTEGER, OUT x INTEGER) READS SQL DATA AS BEGIN\n    x = :k * 2;\n  END;\nEND`;
  const outer = `CREATE PROCEDURE ${prefix}A (OUT r INTEGER) LANGUAGE SQLSCRIPT READS SQL DATA AS\nBEGIN\n  DECLARE s NVARCHAR(20) = 'é''s'; DECLARE a INTEGER ARRAY = ARRAY(5, 6);\n  t = SELECT 7 AS N, TO_NCLOB('é') AS L, 1.50 AS D FROM DUMMY;\n  r = 1;\n  CALL ${prefix}B:M (:r, r);\n  r = :r + 1;\nEND`;
  const file = `-- a script\n${inner};\n${outer};\n`;
  const messages: ProtocolMessage[] = [];
  const [{ ID, S }] = await own.query("SELECT SESSION_CONTEXT('CONN_ID') AS ID, CURRENT_SCHEMA AS S FROM DUMMY");
  const made: string[] = [];
  const adapter = new DebugAdapter(
    {
      open: async () => ({ client: await DebugClient.start(main, events), filter: { type: 'CONNECTION_ID', value: String(ID) }, most: 1, schemas: [String(S)], schema: String(S) }),
      textOf: async () => file,
      filesOf: () => ['/script.sql'],
    },
    (message) => messages.push(message),
  );
  let seq = 0;
  const ask = async (command: string, args: object = {}): Promise<Record<string, any>> => {
    await adapter.handle({ type: 'request', seq: ++seq, command, arguments: args });
    const { success, body, message } = messages.find(({ request_seq }) => request_seq === seq)!;
    assert.ok(success, `${command}: ${String(message)}`);
    return body as Record<string, any>;
  };
  /** Waits for the next stop, and gives its lines. */
  let stops = 0;
  const stopped = async (): Promise<unknown[]> => {
    stops++;
    for (const end = Date.now() + 20_000; messages.filter(({ event }) => event === 'stopped').length < stops; ) {
      assert.ok(Date.now() < end, 'the debugger did not stop');
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return (await ask('stackTrace', { threadId: 1 })).stackFrames.map(({ name, line }: { name: string; line: number }) => [name.replace(prefix, ''), line]);
  };
  const valueOf = async (expression: string): Promise<string> => (await ask('evaluate', { expression, frameId: (await ask('stackTrace', { threadId: 1 })).stackFrames[0].id })).result as string;
  try {
    for (const [name, text] of [['B', inner], ['A', outer]]) {
      await own.query(text);
      made.unshift(name);
    }
    await ask('attach');
    const { breakpoints } = await ask('setBreakpoints', { source: { path: '/script.sql' }, breakpoints: [{ line: 13 }, { line: 14, condition: ':r = 2' }, { line: 14, condition: ':r = 9' }, { line: 5, condition: 'x = 1' }] });
    assert.equal(breakpoints.length, 4);
    await ask('configurationDone');
    const call = own.call(`CALL ${prefix}A (?)`);
    assert.deepEqual(await stopped(), [['A', 13]]);
    assert.deepEqual([await valueOf('r'), await valueOf('s'), await valueOf('t')], ['1', "'é''s'", '1 row']);
    const frameId = (await ask('stackTrace', { threadId: 1 })).stackFrames[0].id;
    const { variablesReference } = await ask('evaluate', { expression: 't', frameId });
    assert.equal((await ask('variables', { variablesReference })).variables[0].value, "N: 7, L: 'é', D: 1.50");
    const array = await ask('evaluate', { expression: 'a', frameId });
    assert.deepEqual((await ask('variables', { variablesReference: array.variablesReference })).variables.map(({ name, value }: { name: string; value: string }) => `${name} ${value}`), ['[1] 5', '[2] 6']);
    await ask('stepIn', { threadId: 1 });
    assert.deepEqual(await stopped(), [['B:M', 5], ['A', 13]]);
    await ask('continue', { threadId: 1 });
    assert.deepEqual(await stopped(), [['A', 14]]);
    assert.equal(await valueOf('r'), '2');
    // the last line of the file has a semicolon that the definition does not have
    await ask('next', { threadId: 1 });
    assert.deepEqual(await stopped(), [['A', 15]]);
    assert.equal((await ask('stackTrace', { threadId: 1 })).stackFrames[0].source.path, '/script.sql');
    // the call goes on when the debugger leaves
    await ask('disconnect');
    assert.deepEqual((await call).output, { R: 3 });
    assert.deepEqual(await own.query("SELECT TABLE_NAME FROM SYS.TABLES WHERE SCHEMA_NAME = CURRENT_SCHEMA AND TABLE_NAME LIKE 'VSCODE_DEBUG%'"), []);
  } finally {
    await adapter.end();
    for (const name of made) await own.query(`DROP ${name === 'A' ? 'PROCEDURE' : 'LIBRARY'} ${prefix}${name}`);
    await own.close();
  }
});

test('live: the debugger says which right is missing', { skip: missing('sql', 'developer', 'unprivileged') }, async () => {
  const [main, events] = await Promise.all([ownSession(settings.unprivileged!), ownSession(settings.unprivileged!)]);
  const client = await DebugClient.start(main, events);
  try {
    await assert.rejects(client.attach({ type: 'USER_NAME', value: settings.developer!.user.toUpperCase() }, 1), { name: 'DebugError', code: 55 });
  } finally {
    await client.end();
  }
});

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

/** A value of each type of the confirmed conversion table, or the texts for its target. */
const CONVERSION_VALUES: Readonly<Record<string, string>> = { VARBINARY: "X'31'", BLOB: "X'31'", DATE: 'CURRENT_DATE', TIME: 'CURRENT_TIME', SECONDDATE: 'CURRENT_TIMESTAMP', TIMESTAMP: 'CURRENT_TIMESTAMP', BOOLEAN: 'TRUE' };
const TEXT_TYPES = new Set(['VARCHAR', 'NVARCHAR', 'ALPHANUM', 'CLOB', 'NCLOB']);
const CONVERSION_TEXTS = { number: '31', day: '2024-01-31', time: '10:30:00', truth: 'true' } as const;
const textFor = (target: string): keyof typeof CONVERSION_TEXTS => (target === 'TIME' ? 'time' : target === 'BOOLEAN' ? 'truth' : /DATE$|^TIMESTAMP$/.test(target) ? 'day' : 'number');

test('live: probe: the confirmed conversion table', { skip: missing('sql', 'developer', 'probes') }, async () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/type-conversions.json'), 'utf8')) as { confirmedTables: { targets: string[]; rows: Record<string, string[]> }[] };
  const [{ targets, rows }] = catalog.confirmedTables;
  const connection = await session(settings.developer!);
  const prefix = `PROBE_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const declared = (type: string): string => (/^(?:N?VARCHAR|ALPHANUM|VARBINARY)$/.test(type) ? `${type}(50)` : type.replace('(p,s)', '(9, 2)'));
  const works = async (sql: string): Promise<boolean> =>
    connection.query(sql).then(
      () => true,
      (error: unknown) => {
        if (error instanceof SqlError) return false;
        throw error;
      }
    );
  const found: Record<string, string[]> = {};
  try {
    const columns = targets.map((type, i) => `C${i} ${declared(type)}`).join(', ');
    await connection.query(`CREATE COLUMN TABLE ${prefix}FROM (K VARCHAR(9), ${columns})`);
    await connection.query(`CREATE COLUMN TABLE ${prefix}TO (${columns})`);
    for (const [kind, text] of Object.entries(CONVERSION_TEXTS)) {
      const values = targets.map((type) => (TEXT_TYPES.has(type) ? `'${text}'` : CONVERSION_VALUES[type] ?? '1'));
      await connection.query(`INSERT INTO ${prefix}FROM VALUES ('${kind}', ${values.join(', ')})`);
    }
    for (const [i, from] of targets.entries()) {
      found[from] = [];
      for (const [j, to] of targets.entries()) {
        if (i === j) {
          found[from].push('=');
          continue;
        }
        const row = `FROM ${prefix}FROM WHERE K = '${textFor(to)}'`;
        const cell = [
          (await works(`DO BEGIN DECLARE a ${declared(from)}; DECLARE v ${declared(to)}; SELECT C${i} INTO a ${row}; v = :a; END`)) ? 'A' : '',
          (await works(`INSERT INTO ${prefix}TO (C${j}) SELECT C${i} ${row}`)) ? 'Q' : '',
          (await works(`SELECT CAST(C${i} AS ${declared(to)}) AS X ${row}`)) ? 'C' : '',
        ].join('');
        found[from].push(cell || '-');
      }
    }
  } finally {
    await dropProbeObjects(connection, prefix);
  }
  assert.deepEqual(found, rows, 'This system answers otherwise than type-rules.md §7.5 says');
});

test('live: probe: the confirmed comparisons', { skip: missing('sql', 'developer', 'probes') }, async () => {
  const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/type-conversions.json'), 'utf8')) as { confirmedComparisons: { groups: string[][]; withAll: string[]; neverInSql: string[] }[] };
  const [{ groups, withAll, neverInSql }] = catalog.confirmedComparisons;
  const scalars = [...groups.flat(), ...withAll];
  const columns = [...scalars, ...neverInSql];
  const compares = (a: string, b: string): boolean => withAll.includes(a) || withAll.includes(b) || groups.some((g) => g.includes(a) && g.includes(b));
  const connection = await session(settings.developer!);
  const prefix = `PROBE_${randomBytes(4).toString('hex').toUpperCase()}_`;
  const declared = (type: string): string => (/^(?:N?VARCHAR|ALPHANUM|VARBINARY)$/.test(type) ? `${type}(50)` : type.replace('(p,s)', '(9, 2)'));
  /** A value that does not fit (303, 339) is compared; 266 and the general error 2 say that the types are not. */
  const answer = async (sql: string): Promise<boolean> =>
    connection.query(sql).then(
      () => true,
      (error: unknown) => {
        if (error instanceof SqlError) return error.code !== 266 && error.code !== 2;
        throw error;
      }
    );
  const wrong: string[] = [];
  try {
    await connection.query(`CREATE COLUMN TABLE ${prefix}VALUES (${columns.map((type, i) => `C${i} ${declared(type)}`).join(', ')})`);
    await connection.query(`INSERT INTO ${prefix}VALUES VALUES (${columns.map((type) => (TEXT_TYPES.has(type) ? "'31'" : CONVERSION_VALUES[type] ?? '1')).join(', ')})`);
    for (const [i, a] of columns.entries()) {
      for (const [j, b] of columns.entries()) {
        const inSql = !neverInSql.includes(a) && !neverInSql.includes(b) && compares(a, b);
        if (i < j && (await answer(`SELECT COUNT(*) FROM ${prefix}VALUES WHERE C${i} = C${j}`)) !== inSql) wrong.push(`${a} = ${b} in a query`);
        if (i >= j || !scalars.includes(a) || !scalars.includes(b)) continue;
        const script = `DO BEGIN DECLARE a ${declared(a)}; DECLARE b ${declared(b)}; DECLARE n INTEGER; SELECT C${i}, C${j} INTO a, b FROM ${prefix}VALUES; IF :a = :b THEN n = 1; END IF; END`;
        if ((await answer(script)) !== compares(a, b)) wrong.push(`${a} = ${b} in SQLScript`);
      }
    }
  } finally {
    await dropProbeObjects(connection, prefix);
  }
  assert.deepEqual(wrong, [], 'This system answers otherwise than type-rules.md §7.5 says');
});

for (const probe of HDI_PROBES) {
  test(`live: probe: ${probe.name}`, { skip: missing('sql', 'container', 'hdiUser', 'hdiApp', 'probes') }, async () => {
    const container = new HdiContainer(await session(settings.hdiUser!), settings.container!);
    const application = await session(settings.hdiApp!);
    const name = `vscode_${randomBytes(6).toString('hex')}`;
    const file = (path: string, text: string) => ({ path: `${name}/src/${path}`, content: Buffer.from(text.replace(/\$(?=::|;)/g, name)) });
    const plugin = (id: string) => ({ plugin_name: `com.sap.hana.di.${id}` });
    const configuration = [
      file('.hdiconfig', JSON.stringify({ plugin_version: '2.0.0.0', file_suffixes: { hdbtable: plugin('table'), hdbdropcreatetable: plugin('dropcreatetable'), hdbmigrationtable: plugin('table.migration'), hdbview: plugin('view'), hdbcds: plugin('cds'), hdbcalculationview: plugin('calculationview') } })),
      file('.hdinamespace', JSON.stringify({ name, subfolder: 'ignore' })),
    ];
    const files = probe.files.map(([path, text]) => file(path, text));
    const rejected = (probe.rejected ?? []).map(([path, text, code]) => ({ file: file(path, text), code }));
    const answers: [string, Answer][] = [];
    try {
      const deployed = await deployFiles(container, { files, configuration, changedOnly: false });
      assert.equal(deployed.outcome, 'done', reasonOf(deployed.messages));
      for (const { file, code } of rejected) {
        const failed = await deployFiles(container, { files: [file], configuration, changedOnly: false });
        assert.deepEqual([failed.outcome, findingsOf(failed.messages)[0]?.code], ['failed', code], file.path);
      }
      await application.query(`SET SCHEMA ${delimited(settings.container!)}`);
      for (const [sql, expected] of probe.statements) {
        const answer = await application.query(sql.replace(/\$(?=::)/g, name)).then(
          (rows): Answer => (expected === 'ok' ? 'ok' : rows.map((row) => ({ ...row }))),
          (error: unknown): Answer => {
            if (error instanceof SqlError) return error.code;
            throw error;
          }
        );
        answers.push([sql, answer]);
      }
    } finally {
      const left = [...(await deployedFiles(container)).keys()].filter((path) => path.startsWith(`${name}/`));
      if (left.length) await undeployFiles(container, { files: left, dependents: [], objects: [] });
      await container.delete([...configuration, ...files, ...rejected.map(({ file }) => file)].map(({ path }) => path));
      await container.delete([`${name}/src/`, `${name}/`]);
    }
    assert.deepEqual(answers, probe.statements.map(([sql, expected]) => [sql, expected]), `This system answers otherwise than ${probe.spec} says`);
  });
}

for (const probe of REPOSITORY_PROBES) {
  test(`live: probe: ${probe.name}`, { skip: missing('xscUrl', 'xscUser', 'xscPackage', 'sql', 'developer', 'probes') }, async () => {
    const connection = await session(settings.developer!);
    await withPackage(async ({ name, local, activate }) => {
      const file = (path: string, text: string) => local(path, text.replace(/(?<!\$)\$(?=::|\/)/g, name).replaceAll('@SCHEMA', settings.xscUser!.user.toUpperCase()));
      for (const [path, text] of probe.files) assert.deepEqual([path, await activate([file(path, text)])], [path, OK]);
      for (const [path, text, code] of probe.rejected) {
        const { ok, findings } = await activate([file(path, text)]);
        const codes = findings.map((finding) => finding.code);
        assert.ok(!ok && codes.includes(code), `${path}: ${codes.join(', ') || 'activated'} instead of ${code}, unlike ${probe.spec}`);
      }
      const answers: unknown[] = [];
      for (const [sql, expected] of probe.statements) {
        const answer = await connection.query(sql.replace(/(?<!\$)\$(?=::|\/|')/g, name)).then(
          (rows): Answer => (expected === 'ok' ? 'ok' : JSON.parse(JSON.stringify(rows).replaceAll(name, '$'))),
          (error: unknown): Answer => {
            if (error instanceof SqlError) return error.code;
            throw error;
          },
        );
        answers.push(answer);
      }
      assert.deepEqual(answers, probe.statements.map(([, expected]) => expected), `This system answers otherwise than ${probe.spec} says`);
    });
  });
}
