/** The commands for the changed files of a Git repository (docs/specs/connectivity/git-changes.md) in a running extension host, with a real Git and stand-ins for SAP HANA. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { createHttpClient } from '../../src/connectivity/node-http';
import { Repository } from '../../src/connectivity/repository';
import { RestSession } from '../../src/connectivity/rest-session';
import { HdiStandIn } from '../helpers/hdi-stand-in';
import { repositoryServer, type RepositoryServer } from '../helpers/repository-server';
import { withDriver } from './driver';
import { eventually, remove, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql', root);
const PASSWORD = 'Git-Secret-1';
let cases = 0;

const TABLE = 'COLUMN TABLE "ITEM" ("ID" INTEGER NOT NULL, "PRICE" INTEGER)';
const SMALL = 'COLUMN TABLE "ITEM" ("ID" INTEGER NOT NULL)';
const VIEW = 'VIEW "ITEMS" AS\n  SELECT "ID" FROM "ITEM"';
const FILES = {
  'README.md': 'made up',
  'db/src/.hdiconfig': '{ "file_suffixes": { "*": { "plugin_name": "com.sap.hana.di.copyonly" } } }',
  'db/src/item.hdbtable': TABLE,
  'db/src/items.hdbview': VIEW,
  'xsc/unit/a.xsjs': '// one',
  'xsc/unit/b.xsjs': '// one',
};

/** Deletes the files of a case. On Windows, the folder stays: the Git extension still watches it. */
async function empty(folder: string): Promise<void> {
  // through VS Code, so that the index does not have the objects any more when the next case starts
  const edit = new vscode.WorkspaceEdit();
  for (const name of fs.readdirSync(folder)) if (name !== '.git') edit.deleteFile(vscode.Uri.file(path.join(folder, name)), { recursive: true });
  await vscode.workspace.applyEdit(edit);
  for (const name of fs.readdirSync(folder, { recursive: true }) as string[]) {
    const file = path.join(folder, name);
    if (!fs.statSync(file).isFile()) continue;
    // Git makes its objects read-only
    fs.chmodSync(file, 0o666);
    remove(file, { force: true });
  }
  if (process.platform !== 'win32') remove(folder);
}

/** What the cases need of the Git extension. */
interface GitApiRepository {
  readonly inputBox: { value: string };
  status(): Promise<void>;
}

interface Opened {
  readonly repository: GitApiRepository;
  readonly folder: string;
  readonly container: HdiStandIn;
  readonly server: RepositoryServer;
  /** Activates a file as another user. */
  activate(name: string, text: string): Promise<void>;
  git(...args: string[]): Promise<{ readonly code: number; readonly errors: string; readonly output: string }>;
  /** Runs Git, and lets VS Code look at the repository again. */
  move(...args: string[]): Promise<void>;
  put(name: string, text: string): void;
  drop(name: string): void;
  /** Runs a command for the repository, as from its menu. */
  run(command: string, answers?: Answer[]): Promise<Prompts>;
  /** Runs something else with the answers, and waits until they are used and `done` passes. */
  during(answers: Answer[], act: () => Promise<unknown>, done?: (seen: Prompts) => void): Promise<Prompts>;
}

/** An open repository whose first commit is in the database. One connection has the container and the packages. */
async function withRepository({ role = 'development' }: { role?: string }, body: (opened: Opened) => Promise<void>): Promise<void> {
  const name = `git ${++cases}`;
  const folder = path.join(root.fsPath, name);
  const uri = vscode.Uri.joinPath(root, name);
  const env = { ...process.env };
  // no settings of this computer
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' });
  const git: Opened['git'] = (...args) =>
    new Promise((resolve) => execFile('git', args, { cwd: folder }, (error, stdout, stderr) => resolve({ code: error ? Number(error.code) : 0, errors: stderr.replace(/\r\n/g, '\n').trim(), output: stdout.trim() })));
  const put: Opened['put'] = (file, text) => {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), text);
  };
  const container = new HdiStandIn('SHOP', 'SHOP_DT');
  const server = await repositoryServer({ users: { TESTER: PASSWORD, OTHER: PASSWORD } });
  const other = new Repository(new RestSession(createHttpClient({ url: server.url, user: 'OTHER', password: PASSWORD })));
  const activate: Opened['activate'] = async (file, text) => {
    await other.write({ package: 'unit', name: file }, text);
    assert.equal((await other.activate([{ package: 'unit', name: file }])).ok, true);
  };
  const host = `git${cases}.test`;
  const connection = { name: 'DEV', host, port: 30015, user: 'SHOP_DT', role, hdi: { container: 'SHOP' }, xsClassic: { url: server.url, user: 'TESTER' } };
  const during: Opened['during'] = async (answers, act, done = () => undefined) => {
    const { logins: _, calls: __, ...prompts } = await withDriver(() => answering(answers, async (seen) => {
      await act();
      await eventually(() => assert.deepEqual(answers, []));
      await eventually(() => done(seen));
    }), undefined, container.connection);
    return prompts;
  };
  const api = vscode.extensions.getExtension('vscode.git')!.exports.getAPI(1) as { openRepository(uri: vscode.Uri): Promise<GitApiRepository | null>; };
  try {
    for (const [file, text] of Object.entries(FILES)) put(file, text);
    for (const args of [['init', '--quiet', '--initial-branch=main'], ['config', 'user.name', 'Unit'], ['config', 'user.email', 'unit@example.com'], ['config', 'core.autocrlf', 'false'], ['add', '--all'], ['commit', '--quiet', '-m', 'first']]) {
      assert.equal((await git(...args)).errors, '');
    }
    await settings().update('connections', [connection], vscode.ConfigurationTarget.Workspace);
    await settings().update('defaultConnection', 'DEV', vscode.ConfigurationTarget.Workspace);
    await settings().update('repositoryRoot', `${name}/xsc`, vscode.ConfigurationTarget.WorkspaceFolder);
    await during(['DEV', PASSWORD], async () => vscode.commands.executeCommand('hanasql.testConnection'));
    await during(['unit', PASSWORD], async () => vscode.commands.executeCommand('hanasql.activateInactiveFiles'));
    const repository = await api.openRepository(uri);
    assert.ok(repository);
    await body({
      folder, repository, container, server, activate, git, put, during,
      // the Git extension looks by itself only while the window has the focus
      move: async (...args) => {
        assert.equal((await git(...args)).errors, '');
        await repository.status();
      },
      drop: (file) => fs.rmSync(path.join(folder, file)),
      run: (command, answers = []) => during(answers, async () => vscode.commands.executeCommand(`hanasql.${command}`, { rootUri: uri })),
    });
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
    await server.close();
    for (const key of ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM']) if (env[key] === undefined) delete process.env[key];
    await empty(folder);
  }
}

/** Brings the first commit to the database, as if another user had done it. */
async function fill({ container, activate }: Opened): Promise<void> {
  for (const [file, text] of Object.entries(FILES)) if (file.startsWith('db/')) container.deployed.set(file.slice(3), Buffer.from(text));
  for (const name of ['a.xsjs', 'b.xsjs']) await activate(name, '// one');
}

test('Git: changed, new and deleted files go to the database in one request for each target', () =>
  withRepository({}, async (opened) => {
    const { container, server, run, put, drop, git, folder } = opened;
    await fill(opened);
    assert.deepEqual((await run('deployChangedFiles')).messages, [`SAP HANA: no file has changed in git ${cases}.`]);
    put('README.md', 'changed');
    put('db/src/item.hdbtable', SMALL);
    drop('db/src/items.hdbview');
    put('db/src/all.hdbview', VIEW.replace('ITEMS', 'ALL'));
    put('xsc/unit/a.xsjs', '// two');
    drop('xsc/unit/b.xsjs');
    // staged or not does not matter
    await git('add', 'db');
    // open changes are saved, in the repository alone
    fs.writeFileSync(path.join(root.fsPath, 'other.txt'), 'made up');
    const [open, other] = await Promise.all([vscode.Uri.file(path.join(folder, 'xsc/unit/a.xsjs')), vscode.Uri.joinPath(root, 'other.txt')].map((uri) => vscode.workspace.openTextDocument(uri)));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(open.uri, new vscode.Position(0, 0), '// open\n');
    edit.insert(other.uri, new vscode.Position(0, 0), ' ');
    await vscode.workspace.applyEdit(edit);
    const { picks, details, messages } = await run('deployChangedFiles', ['*', 'Deploy', '*', 'Activate']);
    assert.deepEqual(picks, [
      ['all.hdbview|new', 'item.hdbtable|changed', 'items.hdbview|$(trash) deleted in the workspace'],
      ['a.xsjs|changed', 'b.xsjs|$(trash) deleted in the workspace'],
    ]);
    assert.deepEqual(details, [
      'The data of this column is lost:\nITEM.PRICE\n\nThese files are removed there, with their database objects:\nsrc/items.hdbview',
      'These files are removed there, with their database objects:\nunit/b.xsjs',
    ]);
    assert.deepEqual(messages, [
      'Deploy 3 files to SHOP on DEV?',
      'SAP HANA: 2 files are deployed, and items.hdbview is undeployed in SHOP on DEV.',
      'Activate 2 files on DEV?',
      'SAP HANA: a.xsjs is active, and b.xsjs is deleted on DEV.',
    ]);
    assert.deepEqual([...container.deployed.keys()].sort(), ['src/.hdiconfig', 'src/all.hdbview', 'src/item.hdbtable']);
    assert.deepEqual([server.active('unit/a.xsjs'), server.active('unit/b.xsjs')], ['// open\n// two', undefined]);
    assert.deepEqual([open.isDirty, other.isDirty], [false, true]);
    await vscode.window.showTextDocument(other);
    await vscode.commands.executeCommand('workbench.action.files.revert');
    assert.deepEqual((await run('deployChangedFiles')).messages, ['SAP HANA: the changed files are the same on SHOP on DEV and DEV.']);
    // later cases need a window without open documents
    const cleanup = new vscode.WorkspaceEdit();
    for (const { uri } of [open, other]) cleanup.deleteFile(uri);
    await vscode.workspace.applyEdit(cleanup);
  }));

test('Git: versions of others are not chosen at first, and an error changes nothing', () =>
  withRepository({}, async (opened) => {
    const { container, server, activate, run, put } = opened;
    await fill(opened);
    container.deployed.set('src/item.hdbtable', Buffer.from(`${TABLE} COMMENT 'made up'`));
    await activate('a.xsjs', '// theirs');
    put('db/src/item.hdbtable', SMALL);
    put('db/src/items.hdbview', `${VIEW} `);
    put('xsc/unit/a.xsjs', '// two');
    container.problems = () => [{ path: 'src/items.hdbview', message: 'made up: invalid' }];
    // only the view is chosen; then nothing of the packages
    const first = await run('deployChangedFiles', ['*', undefined, '*']);
    assert.deepEqual(first.picks, [['item.hdbtable|changed, $(warning) the container has another version', 'items.hdbview|changed'], ['a.xsjs|$(warning) the repository has another version']]);
    assert.deepEqual(first.messages, ['SAP HANA: Nothing was changed in SHOP on DEV: items.hdbview: made up: invalid']);
    assert.equal(String(container.deployed.get('src/items.hdbview')), VIEW);

    container.problems = () => [];
    const second = await run('deployChangedFiles', ['item.hdbtable', undefined, 'a.xsjs', 'Activate']);
    assert.deepEqual(second.details, [
      'The data of this column is lost:\nITEM.PRICE\n\nThese files have a version there that does not come from here, and it is replaced or removed:\nsrc/item.hdbtable',
      'These files have a version there that does not come from here, and it is replaced or removed:\nunit/a.xsjs',
    ]);
    assert.equal(server.active('unit/a.xsjs'), '// two');
  }));

test('Git: a branch switch offers its files, and an own commit does not', () =>
  withRepository({}, async (opened) => {
    const { container, server, move, put, during, run } = opened;
    await fill(opened);
    const view = (): string => String(container.deployed.get('src/items.hdbview'));
    const quiet = async (act: () => Promise<unknown>): Promise<void> => {
      // the time without another move, and some more
      const { messages } = await during([], async () => {
        await act();
        await new Promise((resolve) => setTimeout(resolve, 1700));
      });
      assert.deepEqual(messages, []);
    };
    await quiet(() => move('switch', '--quiet', '--create', 'other'));
    put('README.md', 'changed');
    put('db/src/items.hdbview', `${VIEW} -- other`);
    put('xsc/unit/a.xsjs', '// other');
    // nothing is lost and no version is unknown, so nothing is asked
    assert.equal((await run('deployChangedFiles', ['*', '*'])).messages.length, 2);
    await quiet(() => move('commit', '--quiet', '--all', '-m', 'other'));

    const text = 'SAP HANA: Git changed 2 files for SHOP on DEV and DEV. Compare with the database, and activate or deploy them?';
    const back = await during(['Show Files', '*', '*'], () => move('switch', '--quiet', 'main'), ({ messages }) => assert.equal(messages.length, 3));
    assert.equal(server.active('unit/a.xsjs'), '// one');
    assert.deepEqual([back.messages[0], back.picks], [text, [['items.hdbview|changed'], ['a.xsjs|changed']]]);
    assert.equal(view(), VIEW);

    // left alone, and back again: nothing is to do
    assert.deepEqual((await during([undefined], () => move('switch', '--quiet', 'other'))).messages, [text]);
    await quiet(() => move('switch', '--quiet', 'main'));
    assert.equal((await during(["Don't Ask Again"], () => move('switch', '--quiet', 'other'))).messages.length, 1);
    try {
      await eventually(() => assert.equal(settings().get('git.askAfterSwitch'), false));
      await quiet(() => move('switch', '--quiet', '--detach', 'main'));
      await quiet(() => move('switch', '--quiet', 'other'));
      // the command still has them
      assert.equal((await run('deployChangedFiles', [undefined, undefined])).picks.length, 2);
    } finally {
      await settings().update('git.askAfterSwitch', undefined, vscode.ConfigurationTarget.Global);
    }
  }));

test('Git: committed files stay in the list until the database has them, deleted ones too', () =>
  withRepository({}, async (opened) => {
    const { container, server, activate, move, put, drop, run } = opened;
    await fill(opened);
    put('db/src/items.hdbview', `${VIEW} `);
    put('xsc/unit/new.xsjs', '// new');
    await move('add', '--all');
    await move('commit', '--quiet', '-m', 'second');
    // a colleague gets it into the repository
    await activate('new.xsjs', '// new');
    drop('xsc/unit/new.xsjs');
    put('xsc/unit/a.xsjs', '// two');
    await move('add', '--all');
    await move('commit', '--quiet', '-m', 'third');
    const { picks } = await run('deployChangedFiles', ['*', '*']);
    assert.deepEqual(picks, [['items.hdbview|changed'], ['a.xsjs|changed', 'new.xsjs|$(trash) deleted in the workspace, $(warning) the repository has another version']]);
    assert.deepEqual([String(container.deployed.get('src/items.hdbview')), server.active('unit/a.xsjs'), server.active('unit/new.xsjs')], [`${VIEW} `, '// two', '// new']);
    assert.deepEqual((await run('deployChangedFiles', ['new.xsjs', 'Activate'])).picks.flat().length, 1);
    assert.equal(server.active('unit/new.xsjs'), undefined);
    // from now on, nothing is open
    assert.deepEqual((await run('deployChangedFiles')).messages, [`SAP HANA: no file has changed in git ${cases}.`]);
  }));

test('Git: the button Commit can activate and deploy the committed files', () =>
  withRepository({}, async (opened) => {
    const { container, server, repository, git, put, during } = opened;
    await fill(opened);
    put('db/src/items.hdbview', `${VIEW} `);
    put('xsc/unit/a.xsjs', '// two');
    put('xsc/unit/b.xsjs', '// two');
    await git('add', '--all');
    // more work after it, on one of the files and on another
    put('xsc/unit/b.xsjs', '// three');
    put('db/src/item.hdbtable', SMALL);
    repository.inputBox.value = 'made up';
    await repository.status();
    // as the entry of the button does it
    const { picks, messages } = await during(['*', '*'], async () => vscode.commands.executeCommand('git.commit', repository, 'hanasql.deployCommittedFiles'), ({ messages: { length } }) => assert.equal(length, 2));
    assert.match((await git('log', '-1', '--format=%s')).output, /^made up$/);
    assert.deepEqual(picks, [['items.hdbview|changed'], ['a.xsjs|changed', 'b.xsjs|changed, $(warning) has changes that are not committed']]);
    assert.deepEqual(messages, ['SAP HANA: items.hdbview is deployed to SHOP on DEV.', 'SAP HANA: a.xsjs is active on DEV.']);
    assert.deepEqual([String(container.deployed.get('src/item.hdbtable')), server.active('unit/b.xsjs')], [TABLE, '// one']);
    assert.equal(server.active('unit/a.xsjs'), '// two');
  }));

test('Git: the entry of the button Commit names what the connection can do', async () => {
  interface Provider {
    getCommands(repository: { readonly rootUri: vscode.Uri }): vscode.Command[];
  }
  const api = vscode.extensions.getExtension('vscode.git')!.exports.getAPI(1) as object;
  const prototype = Object.getPrototypeOf(api) as { registerPostCommitCommandsProvider(provider: Provider): vscode.Disposable };
  const register = prototype.registerPostCommitCommandsProvider;
  let open: Provider[] = [];
  prototype.registerPostCommitCommandsProvider = function (provider) {
    const registered = register.call(this, provider);
    open.push(provider);
    return { dispose: () => ((open = open.filter((one) => one !== provider)), registered.dispose()) };
  };
  const connection = { name: 'DEV', host: 'entry.test', port: 30015, user: 'UNIT', role: 'development' };
  const [hdi, xsClassic] = [{ container: 'SHOP' }, { url: 'http://entry.test:8000', user: 'UNIT' }];
  const titles = (): string[] => open.flatMap((provider) => provider.getCommands({ rootUri: root })).map(({ title }) => title);
  const becomes = async (key: string, value: unknown, expected: string[]): Promise<void> => {
    await settings().update(key, value, vscode.ConfigurationTarget.Workspace);
    await eventually(() => assert.deepEqual([open.length, titles()], [1, expected]));
  };
  try {
    await vscode.extensions.getExtension('l1asis.sap-hana-dev-tools')!.activate();
    await becomes('connections', [{ ...connection, hdi, xsClassic }], ['$(database) Commit & Activate/Deploy']);
    await becomes('connections', [{ ...connection, hdi }], ['$(database) Commit & Deploy']);
    await becomes('connections', [{ ...connection, xsClassic }], ['$(database) Commit & Activate']);
    await becomes('connections', [connection], []);
    // the connection of the folder counts first
    await becomes('connections', [{ ...connection, hdi }, { ...connection, name: 'OLD', xsClassic }], ['$(database) Commit & Activate/Deploy']);
    await becomes('defaultConnection', 'OLD', ['$(database) Commit & Activate']);
  } finally {
    prototype.registerPostCommitCommandsProvider = register;
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
  }
});

test('Git: the check before a commit runs in the hook, on the staged content', () =>
  withRepository({}, async (opened) => {
    const { container, server, git, put, run, during, folder } = opened;
    await fill(opened);
    const name = `git ${cases}`;
    const on = await run('toggleCommitCheck');
    assert.deepEqual(on.messages, [`SAP HANA: the staged files of ${name} are now checked before each commit, while VS Code is open. An error stops the commit.`]);
    const commit = async (...args: string[]): Promise<{ code: number; errors: string[] }> => {
      let result = { code: -1, errors: '' };
      const { messages } = await during([], async () => (result = await git('commit', '--quiet', '-m', 'made up', ...args)));
      assert.deepEqual(messages, []);
      return { code: result.code, errors: result.errors.split('\n') };
    };
    put('README.md', 'changed');
    assert.deepEqual(await commit('--all'), { code: 0, errors: [''] });

    put('xsc/unit/a.xsjs', 'error(1)');
    put('db/src/items.hdbview', `${VIEW} `);
    await git('add', '--all');
    put('xsc/unit/a.xsjs', '// fine on the disk');
    container.problems = () => [{ path: 'src/items.hdbview', message: 'made up: invalid', location: '1:1' }];
    const refused = await commit();
    assert.equal(refused.code, 1);
    assert.equal(refused.errors[0], 'SAP HANA: SHOP on DEV does not accept the files: src/items.hdbview: made up: invalid');
    assert.match(refused.errors[1], /^SAP HANA: DEV does not accept the files: unit\/a\.xsjs: /);
    assert.equal(refused.errors[2], 'To commit anyway, run git commit --no-verify.');
    const problems = (file: string): number => vscode.languages.getDiagnostics(vscode.Uri.file(path.join(folder, file))).filter(({ source }) => source?.startsWith('SAP HANA ')).length;
    assert.deepEqual([problems('db/src/items.hdbview'), problems('xsc/unit/a.xsjs')], [1, 1]);
    assert.deepEqual([server.active('unit/a.xsjs'), String(container.deployed.get('src/items.hdbview'))], ['// one', VIEW]);

    container.problems = () => [];
    const good = ['SAP HANA: items.hdbview can be deployed to SHOP on DEV.', 'SAP HANA: a.xsjs can be activated on DEV.'];
    assert.deepEqual(await commit('--all'), { code: 0, errors: good });
    assert.deepEqual([problems('db/src/items.hdbview'), problems('xsc/unit/a.xsjs')], [0, 0]);
    assert.deepEqual([server.active('unit/a.xsjs'), server.inactive()], ['// one', []]);

    // the system does not answer: that is no error of the files
    container.refusal = Object.assign(new Error('made up: no'), { code: 258 }) as never;
    put('db/src/items.hdbview', VIEW);
    const unanswered = await commit('--all');
    assert.equal(unanswered.code, 0);
    assert.match(unanswered.errors[0], /^SAP HANA: 1 file for SHOP on DEV could not be checked: /);

    assert.deepEqual((await run('toggleCommitCheck')).messages, [`SAP HANA: the files of ${name} are not checked before a commit any more.`]);
    assert.deepEqual(fs.readdirSync(path.join(folder, '.git', 'hooks')).filter((file) => !file.endsWith('.sample')), []);
  }));

test('Git: the command checks what is staged, else all changes, and leaves out a productive system', () =>
  withRepository({ role: 'productive' }, async (opened) => {
    const { container, run, put, git } = opened;
    await fill(opened);
    assert.deepEqual((await run('checkChangedFiles')).messages, [`SAP HANA: no file has changed in git ${cases}.`]);
    put('db/src/items.hdbview', `${VIEW} `);
    const productive = 'SAP HANA: 1 file for SHOP on DEV was not checked, because it is a productive system.';
    assert.deepEqual((await run('checkChangedFiles')).messages, [productive]);
    assert.deepEqual(container.calls.filter((call) => call.startsWith('MAKE')), []);
    await settings().update('connections', settings().get<object[]>('connections')!.map((connection) => ({ ...connection, role: 'test' })), vscode.ConfigurationTarget.Workspace);
    assert.deepEqual((await run('checkChangedFiles')).messages, ['SAP HANA: items.hdbview can be deployed to SHOP on DEV.']);
    container.problems = (deploy) => deploy.map((file) => ({ path: file, message: 'made up: invalid' }));
    put('db/src/item.hdbtable', SMALL);
    await git('add', 'db/src/item.hdbtable');
    assert.deepEqual((await run('checkChangedFiles', [undefined])).messages, ['SAP HANA: SHOP on DEV does not accept the files: src/item.hdbtable: made up: invalid']);
  }));

test('Git: hooks of the user stay, and the lines can be copied', () =>
  withRepository({}, async ({ run, folder }) => {
    const hook = path.join(folder, '.git', 'hooks', 'pre-commit');
    fs.mkdirSync(path.dirname(hook), { recursive: true });
    fs.writeFileSync(hook, '#!/bin/sh\necho mine\n');
    const { messages } = await run('toggleCommitCheck', ['Copy Lines']);
    assert.match(messages[0], /^SAP HANA: git \d+ has its own hooks in .*hooks\. To check the staged files/);
    assert.match(await vscode.env.clipboard.readText(), /^# >>> SAP HANA[^]*# <<< SAP HANA\n$/);
    assert.equal(fs.readFileSync(hook, 'utf8'), '#!/bin/sh\necho mine\n');
    await run('toggleCommitCheck');
  }));
