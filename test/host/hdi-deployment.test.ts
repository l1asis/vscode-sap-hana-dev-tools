/** The commands on an HDI container (docs/specs/connectivity/hdi-deployment.md) in a running extension host, against a stand-in for its API. */
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as vscode from 'vscode';
import { HdiStandIn } from '../helpers/hdi-stand-in';
import { withDriver, type Logins } from './driver';
import { test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql', root);
const PASSWORD = 'Deploy-Secret-1';
/** Another folder and server for each case: VS Code can still tell about the files of the last one, and no case has the password of another. */
let folder = '';
let cases = 0;
const host = (): string => `db${cases}.test`;

const uriOf = (path: string): vscode.Uri => vscode.Uri.joinPath(root, folder, path);
const put = (path: string, text: string): Thenable<void> => vscode.workspace.fs.writeFile(uriOf(path), Buffer.from(text));
const problemsOf = (path: string): string[] =>
  vscode.languages
    .getDiagnostics(uriOf(path))
    .filter(({ source }) => source === 'SAP HANA HDI')
    .map(({ message, code, range, severity }) => `${range.start.line}:${range.start.character}-${range.end.character} ${String(code)} ${message}${severity === vscode.DiagnosticSeverity.Error ? '' : ' (warning)'}`);

const TABLE = 'COLUMN TABLE "ITEM" ("ID" INTEGER NOT NULL, "PRICE" INTEGER)';
const VIEW = 'VIEW "ITEMS" AS\n  SELECT "ID", "PRICE" FROM "ITEM"';
const FILES = { 'db/src/.hdiconfig': '{ "file_suffixes": { "*": { "plugin_name": "com.sap.hana.di.copyonly" } } }', 'db/src/item.hdbtable': TABLE, 'db/src/items.hdbview': VIEW };

type Run = (command: string, paths: readonly string[], answers?: Answer[]) => Promise<Prompts & Logins>;

async function withContainer({ role = 'development', files = FILES }: { role?: string; files?: Record<string, string> }, body: (server: HdiStandIn, run: Run) => Promise<void>): Promise<void> {
  folder = `hdi-${++cases}`;
  const server = new HdiStandIn('SHOP', 'SHOP_DT');
  for (const [path, text] of Object.entries(files)) await put(path, text);
  await settings().update('connections', [{ name: 'DEV', host: host(), port: 30015, user: 'SHOP_DT', role, hdi: { container: 'SHOP' } }], vscode.ConfigurationTarget.Workspace);
  await settings().update('defaultConnection', 'DEV', vscode.ConfigurationTarget.Workspace);
  try {
    const { prompts } = await withDriver(() => answering(['DEV', PASSWORD], () => vscode.commands.executeCommand('hanasql.testConnection')), undefined, server.connection);
    assert.deepEqual(prompts, [`Password of SHOP_DT at ${host()}:30015`]);
    server.calls.length = 0;
    await body(server, (command, paths, answers = []) => {
      const uris = paths.map(uriOf);
      return withDriver(() => answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`, uris[0], uris)), undefined, server.connection);
    });
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(uriOf(''), { recursive: true, ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
  }
}

test('HDI: a file is deployed with its configuration, and a folder only when something changed', () =>
  withContainer({}, async (server, run) => {
    const first = await run('deployToHdi', ['db/src/item.hdbtable']);
    assert.deepEqual([first.prompts, first.logins], [[], [`SHOP_DT:${PASSWORD}@${host()}:30015`]]);
    assert.deepEqual(first.messages, ['SAP HANA: item.hdbtable is deployed to SHOP on DEV.']);
    assert.deepEqual([...server.deployed.keys()], ['src/.hdiconfig', 'src/item.hdbtable']);
    assert.equal(String(server.deployed.get('src/item.hdbtable')), TABLE);

    // the whole module, without the deployer in it
    await put('db/package.json', '{}');
    await put('db/src/.gitkeep', '');
    assert.deepEqual((await run('deployToHdi', ['db'])).messages, ['SAP HANA: items.hdbview is deployed to SHOP on DEV.']);
    assert.deepEqual([...server.deployed.keys()], ['src/.hdiconfig', 'src/item.hdbtable', 'src/items.hdbview']);
    assert.deepEqual((await run('deployToHdi', ['db/src'])).messages, ['SAP HANA: 2 files are deployed already to SHOP on DEV.']);

    // the editor: open changes are saved first
    const document = await vscode.workspace.openTextDocument(uriOf('db/src/item.hdbtable'));
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '-- made up\n'));
    const { messages } = await withDriver(() => answering([], () => vscode.commands.executeCommand('hanasql.deployToHdi')), undefined, server.connection);
    assert.deepEqual(messages, ['SAP HANA: item.hdbtable is deployed to SHOP on DEV.']);
    assert.match(String(server.deployed.get('src/item.hdbtable')), /^-- made up/);
  }));

test('HDI: errors are shown on their lines, also in a file that depends on the deployed one', () =>
  withContainer({}, async (server, run) => {
    server.problems = () => [
      { path: 'src/item.hdbtable', message: 'made up: wrong type', location: '1:28-35' },
      { path: 'src/items.hdbview', message: 'made up: invalid column name: PRICE: line 3 col 17 (at pos 40)' },
      { path: 'src/none.hdbview', message: 'made up: not here' },
    ];
    const failed = await run('deployToHdi', ['db/src/item.hdbtable'], [undefined]);
    assert.deepEqual(failed.messages, ['SAP HANA: Nothing was deployed to SHOP on DEV: 3 errors.']);
    assert.deepEqual(problemsOf('db/src/item.hdbtable'), ['0:27-34 8201003 made up: wrong type', '0:0-60 8201003 src/none.hdbview: made up: not here']);
    assert.deepEqual(problemsOf('db/src/items.hdbview'), ['1:16-21 8201003 made up: invalid column name: PRICE: line 3 col 17 (at pos 40)']);

    server.problems = () => [{ path: 'src/item.hdbtable', message: 'made up: old syntax', location: '0:0', severity: 'WARNING' }];
    const warned = await run('deployToHdi', ['db/src/item.hdbtable'], [undefined]);
    assert.deepEqual(warned.messages, ['SAP HANA: item.hdbtable is deployed to SHOP on DEV. The container has a warning.']);
    assert.deepEqual([problemsOf('db/src/item.hdbtable'), problemsOf('db/src/items.hdbview')], [['0:0-60 8201003 made up: old syntax (warning)'], []]);

    server.problems = () => [];
    await run('deployToHdi', ['db/src/item.hdbtable']);
    assert.deepEqual(problemsOf('db/src/item.hdbtable'), []);
  }));

test('HDI: errors of the analysis stop a deployment, unless the user goes on', () =>
  withContainer({ files: { ...FILES, 'db/src/broken.hdbview': 'VIEW "BROKEN" AS SELECT (1 FROM "ITEM"' } }, async (server, run) => {
    const analyzed = (): number => vscode.languages.getDiagnostics(uriOf('db/src/broken.hdbview')).filter(({ severity }) => severity === vscode.DiagnosticSeverity.Error).length;
    const stopped = await run('deployToHdi', ['db/src/broken.hdbview'], ['Show Problems']);
    assert.match(stopped.messages[0], /^The analysis found (?:an error|\d errors) in broken\.hdbview\. Deploy anyway\?$/);
    assert.deepEqual([stopped.logins, server.calls], [[], []]);
    assert.ok(analyzed() > 0);
    const all = await run('deployToHdi', ['db'], ['Deploy Anyway']);
    assert.equal(all.messages.at(-1), 'SAP HANA: 3 files are deployed to SHOP on DEV.');
    await put('db/src/broken.hdbview', VIEW);
    await run('deployToHdi', ['db/src/broken.hdbview']);
    assert.equal(analyzed(), 0);
  }));

test('HDI: a productive connection asks before each deployment', () =>
  withContainer({ role: 'productive' }, async (server, run) => {
    for (let i = 0; i < 2; i++) {
      const { messages, details } = await run('deployToHdi', ['db/src/item.hdbtable'], [undefined]);
      assert.deepEqual([messages, details], [['Deploy item.hdbtable to the productive system DEV?'], ['src/item.hdbtable']]);
    }
    assert.deepEqual(server.calls, []);
    for (let i = 0; i < 2; i++) assert.equal((await run('deployToHdi', ['db/src/item.hdbtable'], ['Deploy'])).messages.length, 2);
    const undeploy = await run('undeployFromHdi', ['db/src/item.hdbtable'], [undefined]);
    assert.match(undeploy.details[0], /^DEV is a productive system\./);
    assert.equal(server.deployed.size, 2);
  }));

test('HDI: undeploying lists the objects, the lost data and the dependent files first', () =>
  withContainer({}, async (server, run) => {
    await run('deployToHdi', ['db']);
    server.dependents = { 'src/item.hdbtable': ['src/items.hdbview'] };
    const kept = await run('undeployFromHdi', ['db/src/item.hdbtable'], [undefined]);
    assert.deepEqual(kept.messages, ['Undeploy item.hdbtable from SHOP on DEV?']);
    assert.equal(kept.details[0], [
      'The data of this table is lost:\nITEM',
      'These files depend on the selection and are undeployed as well:\nsrc/items.hdbview',
      'These objects disappear:\nITEM (table)\nITEMS (view)',
      'Your local files stay.',
    ].join('\n\n'));
    assert.equal(server.deployed.size, 3);

    // a folder shows what is deployed, with the files that are gone here chosen at first
    await vscode.workspace.fs.delete(uriOf('db/src/items.hdbview'));
    const gone = await run('undeployFromHdi', ['db'], ['*', 'Undeploy']);
    assert.deepEqual(gone.picks[0], ['item.hdbtable|', 'items.hdbview|not in the workspace']);
    assert.equal(gone.messages.at(-1), 'SAP HANA: items.hdbview is undeployed from SHOP on DEV. Your local files stay.');
    assert.deepEqual([...server.deployed.keys()], ['src/.hdiconfig', 'src/item.hdbtable']);
    assert.equal(server.work.has('src/items.hdbview'), false);

    server.problems = () => [{ path: 'src/item.hdbtable', message: 'made up: still in use' }];
    server.dependents = {};
    const failed = await run('undeployFromHdi', ['db/src/item.hdbtable'], ['Undeploy', undefined]);
    assert.equal(failed.messages.at(-1), 'SAP HANA: Nothing was undeployed from SHOP on DEV: item.hdbtable: made up: still in use');
    assert.deepEqual((await run('undeployFromHdi', ['db/src/items.hdbview'])).messages, ['SAP HANA: nothing of the selection is deployed to SHOP on DEV.']);
  }));

test('HDI: a file is compared with its deployed version', () =>
  withContainer({}, async (server, run) => {
    assert.deepEqual((await run('compareWithHdi', ['db/src/item.hdbtable'])).messages, ['SAP HANA: item.hdbtable is not deployed to SHOP on DEV.']);
    server.deployed.set('src/item.hdbtable', Buffer.from('old'));
    await run('compareWithHdi', ['db/src/item.hdbtable']);
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab?.input instanceof vscode.TabInputTextDiff);
    assert.equal(tab.label, 'item.hdbtable (DEV ↔ workspace)');
    assert.equal((await vscode.workspace.openTextDocument(tab.input.original)).getText(), 'old');
    assert.deepEqual((await run('compareWithHdi', ['db/src'])).messages, ['SAP HANA: select one file.']);
  }));

test('HDI: files without a module, of two modules, or that only the deployer can fill are refused', () =>
  withContainer({ files: { ...FILES, 'other/x.hdbview': VIEW, 'db2/src/.hdiconfig': '{}', 'db2/src/y.hdbview': VIEW, 'db2/cfg/.hdiconfig': '{}', 'db2/cfg/s.hdbsynonymconfig': '{ "S": { "target": { "schema.configure": "a/schema" } } }' } }, async (server, run) => {
    const messageOf = async (command: string, paths: string[]): Promise<string> => (await run(command, paths)).messages.join('|');
    assert.match(await messageOf('deployToHdi', ['other/x.hdbview']), /x\.hdbview has no \.hdiconfig in its folder or above it/);
    assert.match(await messageOf('deployToHdi', ['other']), /other has no \.hdiconfig/);
    assert.match(await messageOf('deployToHdi', ['']), /files of several modules: hdi-\d+\/db2?, hdi-\d+\/db2?\. Choose one of them\.$/);
    assert.match(await messageOf('undeployFromHdi', ['']), /files of several modules/);
    assert.match(await messageOf('deployToHdi', ['db2']), /s\.hdbsynonymconfig takes values from the services .* Deploy the module with @sap\/hdi-deploy\.$/);
    assert.match(await messageOf('deployHdiModule', ['db']), /db has no @sap\/hdi-deploy in its node_modules/);
    await settings().update('connections', [{ name: 'DEV', host: host(), port: 30015, user: 'X', role: 'test' }], vscode.ConfigurationTarget.Workspace);
    assert.match(await messageOf('deployToHdi', ['db/src/item.hdbtable']), /the connection DEV does not have an HDI container\. Select another one for the file, or add the container with SAP HANA: Add Connection from Service Binding…$/);
    assert.deepEqual(server.calls, []);
  }));

/** A package in place of the deployer: it writes a log as the real one, and fails when the module has an error. */
const DEPLOYER = `
const fs = require('fs');
const args = process.argv.slice(2);
const view = fs.readFileSync('src/items.hdbview', 'utf8');
const line = (o) => JSON.stringify(o) + '\\n';
let log = line({ origin: '@sap/hdi-deploy', severity: 'INFO', message: args[0] });
const bad = view.includes('NOPE');
if (bad) log += line({ origin: 'server', level: 5, type: 'PLUGIN', path: 'src/items.hdbview', severity: 'ERROR', message_code: 8201003, message: 'made up: invalid column name: NOPE', location: '2:10' });
fs.writeFileSync(args[args.indexOf('--structured-log') + 1], log);
process.exitCode = bad ? 1 : 0;
`;

test('HDI: a whole module goes through its own @sap/hdi-deploy, with the errors on the files', () => {
  // the server of this case
  const service = { schema: 'SHOP', host: `db${cases + 1}.test`, port: '30015', user: 'SHOP_RT', password: 'a', hdi_user: 'SHOP_DT', hdi_password: 'b' };
  const files = {
    ...FILES,
    'db/node_modules/@sap/hdi-deploy/package.json': '{ "name": "@sap/hdi-deploy", "version": "0.0.0", "main": "index.js" }',
    'db/node_modules/@sap/hdi-deploy/index.js': DEPLOYER,
    'db/default-env.json': JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'shop-db', label: 'hana', credentials: service }] } }),
  };
  return withContainer({ files }, async (server, run) => {
    const done = await run('deployToHdi', ['db'], ['Whole Module']);
    assert.deepEqual(done.messages, ['SAP HANA: @sap/hdi-deploy deployed db.']);
    // it logs in itself
    assert.deepEqual([done.logins, server.calls], [[], []]);

    await put('db/src/items.hdbview', VIEW.replace('"ID"', 'NOPE'));
    // the offline check reads the table from the workspace index
    const failed = await run('deployHdiModule', ['db/src'], ['Deploy Anyway', undefined]);
    assert.deepEqual(failed.messages, ['The analysis found an error in items.hdbview. Deploy anyway?', 'SAP HANA: @sap/hdi-deploy did not deploy db. The terminal has its log.']);
    assert.deepEqual(problemsOf('db/src/items.hdbview'), ['1:9-13 8201003 made up: invalid column name: NOPE']);
    assert.deepEqual(fs.readdirSync(uriOf('db').fsPath).sort(), ['default-env.json', 'node_modules', 'src']);

    // the changed files alone use the connection
    await put('db/src/items.hdbview', VIEW);
    await run('deployToHdi', ['db'], ['Changed Files']);
    assert.equal(server.deployed.size, 3);
    assert.deepEqual(problemsOf('db/src/items.hdbview'), []);

    // a container that no harmless connection has needs an answer
    await put('db/default-env.json', JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'x', label: 'hana', credentials: { ...service, schema: 'ELSE' } }] } }));
    const asked = await run('deployHdiModule', ['db'], [undefined]);
    assert.deepEqual(asked.messages, ['Deploy the whole module db with @sap/hdi-deploy?']);
    assert.match(asked.details[0], /leads to:\nELSE at db\d+\.test:30015\n\n/);
  });
});

test('HDI: a connection from a service binding deploys with the user of the container', () => {
  const credentials = { schema: 'SHOP', host: 'db.test', port: '30115', user: 'SHOP_RT', password: 'a', hdi_user: 'SHOP_DT', hdi_password: 'b' };
  const files = { ...FILES, '.gitignore': '*\n', 'db/default-env.json': JSON.stringify({ VCAP_SERVICES: { hana: [{ name: 'shop-db', label: 'hana', credentials }] } }) };
  return withContainer({ files }, async (server, run) => {
    await settings().update('connections', [{ name: 'DEV', role: 'development', binding: { file: `${folder}/db/default-env.json`, service: 'shop-db' } }], vscode.ConfigurationTarget.Workspace);
    const { messages, prompts, logins } = await run('deployToHdi', ['db/src/item.hdbtable']);
    assert.deepEqual([messages, prompts, logins], [['SAP HANA: item.hdbtable is deployed to SHOP on DEV.'], [], ['SHOP_DT:b@db.test:30115']]);
    assert.equal(server.deployed.size, 2);
  });
});
