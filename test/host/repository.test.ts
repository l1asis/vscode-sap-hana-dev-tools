/**
 * The commands on the XS Classic repository (docs/specs/connectivity/xsc-repository.md §8) in a running extension host,
 * against a stand-in server on this computer.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { createHttpClient } from '../../src/connectivity/node-http';
import { Repository } from '../../src/connectivity/repository';
import { RestSession } from '../../src/connectivity/rest-session';
import { repositoryServer, type RepositoryServer, type RepositoryServerOptions } from '../helpers/repository-server';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const root = vscode.workspace.workspaceFolders![0].uri;
/** The folder where the packages of these cases start. */
const FOLDER = 'xsc-repository';
const uriOf = (path: string): vscode.Uri => vscode.Uri.joinPath(root, FOLDER, path);
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql', root);

const put = (path: string, text: string): Thenable<void> => vscode.workspace.fs.writeFile(uriOf(path), Buffer.from(text));
const read = async (path: string): Promise<string> => Buffer.from(await vscode.workspace.fs.readFile(uriOf(path))).toString();

const run = (command: string, paths: readonly string[], answers: Answer[] = []): Promise<Prompts> => {
  const uris = paths.map(uriOf);
  return answering(answers, () => vscode.commands.executeCommand(`hanasql.${command}`, uris[0], uris));
};
const problemsOf = (path: string): string[] =>
  vscode.languages
    .getDiagnostics(uriOf(path))
    .filter(({ source }) => source === 'SAP HANA repository')
    .map(({ message, code, range, severity }) => `${range.start.line}:${range.start.character}-${range.end.character} ${String(code)} ${message}${severity === vscode.DiagnosticSeverity.Error ? '' : ' (warning)'}`);

interface Options extends RepositoryServerOptions {
  readonly role?: string;
  readonly activateOnSave?: boolean;
}

/** Runs `body` with a server, its connection as the default, and an empty folder for the packages. */
async function withServer({ role = 'development', activateOnSave, ...options }: Options, body: (server: RepositoryServer, other: Repository) => Promise<void>): Promise<void> {
  const server = await repositoryServer({ users: { TESTER: 'secret', OTHER: 'secret' }, ...options });
  const connection = { name: 'XSC', host: 'localhost', port: 30015, user: 'TESTER', role, xsClassic: { url: server.url, ...(activateOnSave ? { activateOnSave } : {}) } };
  await settings().update('connections', [connection], vscode.ConfigurationTarget.Workspace);
  await settings().update('defaultConnection', 'XSC', vscode.ConfigurationTarget.Workspace);
  await settings().update('repositoryRoot', FOLDER, vscode.ConfigurationTarget.WorkspaceFolder);
  try {
    // the login of the window; every server has another address, so its password is not known
    const { prompts } = await answering(['unit', 'secret'], () => vscode.commands.executeCommand('hanasql.activateInactiveFiles'));
    assert.match(prompts[1], /Password of TESTER for XS Classic at http/);
    await body(server, new Repository(new RestSession(createHttpClient({ url: server.url, user: 'OTHER', password: 'secret' }))));
  } finally {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const edit = new vscode.WorkspaceEdit();
    edit.deleteFile(uriOf(''), { recursive: true, ignoreIfNotExists: true });
    await vscode.workspace.applyEdit(edit);
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    await settings().update('defaultConnection', undefined, vscode.ConfigurationTarget.Workspace);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Workspace);
    await server.close();
  }
}

test('repository: a file is checked, activated and shown with its errors', async () => {
  await withServer({}, async (server) => {
    await put('unit/a.hdbrole', 'role unit::a {}');
    const first = await run('activateInRepository', ['unit/a.hdbrole']);
    assert.deepEqual(first.messages, ['SAP HANA: a.hdbrole is active on XSC.']);
    assert.equal(server.active('unit/a.hdbrole'), 'role unit::a {}');
    assert.deepEqual((await run('activateInRepository', ['unit/a.hdbrole'])).messages, ['SAP HANA: a.hdbrole is active already on XSC.']);

    await put('unit/a.hdbrole', 'role unit::a {}\nx error(2)');
    const checked = await run('checkInRepository', ['unit/a.hdbrole'], [undefined]);
    assert.deepEqual(checked.messages, ['SAP HANA: The check on XSC found 2 errors.']);
    assert.deepEqual(problemsOf('unit/a.hdbrole'), ['0:0-4 40117 error 1', '1:0-1 40117 error 2']);
    const failed = await run('activateInRepository', ['unit/a.hdbrole'], [undefined]);
    assert.deepEqual(failed.messages, ['SAP HANA: Nothing was activated on XSC: 2 errors.']);
    assert.deepEqual([server.active('unit/a.hdbrole'), server.inactive()], ['role unit::a {}', []]);
    assert.equal(problemsOf('unit/a.hdbrole').length, 2);

    await put('unit/a.hdbrole', 'role unit::a { x; }');
    assert.deepEqual((await run('checkInRepository', ['unit/a.hdbrole'])).messages, ['SAP HANA: a.hdbrole can be activated on XSC. Nothing was changed.']);
    assert.deepEqual(problemsOf('unit/a.hdbrole'), []);
    assert.equal(server.active('unit/a.hdbrole'), 'role unit::a {}');
    // one login serves all commands
    assert.equal(server.log.filter((line) => line.endsWith('login')).length, 1);
  });
});

test('repository: an error in another file goes with the next run and with its document', async () => {
  await withServer({ packages: ['unit', 'unit.sub'] }, async () => {
    await put('unit/sub/v.hdbrole', 'role unit.sub::v {}');
    await put('unit/a.hdbrole', 'breaks(unit/sub/v.hdbrole)');
    const seen = await run('activateInRepository', ['unit/a.hdbrole'], [undefined]);
    assert.match(seen.messages[0], /Nothing was activated on XSC: made up: the object is not valid any more/);
    assert.equal(problemsOf('unit/sub/v.hdbrole').length, 1);
    await run('checkInRepository', ['unit/a.hdbrole']);
    assert.deepEqual(problemsOf('unit/sub/v.hdbrole'), []);

    // nobody has the file here
    await put('unit/a.hdbrole', 'breaks(unit/none.hdbrole)');
    await vscode.window.showTextDocument(uriOf('unit/a.hdbrole'));
    await run('activateInRepository', ['unit/a.hdbrole'], [undefined]);
    assert.deepEqual(problemsOf('unit/a.hdbrole'), ['0:0-25 40136 unit/none.hdbrole: made up: the object is not valid any more']);
    await vscode.languages.setTextDocumentLanguage(vscode.window.activeTextEditor!.document, 'plaintext');
    assert.deepEqual(problemsOf('unit/a.hdbrole'), []);
  });
});

test('repository: another version is compared, and overwritten only when the user says so', async () => {
  await withServer({}, async (server, other) => {
    await put('unit/a.hdbrole', 'mine');
    await run('activateInRepository', ['unit/a.hdbrole']);
    const file = { package: 'unit', name: 'a.hdbrole' };
    await other.write(file, 'theirs');
    await other.activate([file]);
    await put('unit/a.hdbrole', 'mine again');
    const kept = await run('activateInRepository', ['unit/a.hdbrole'], ['Compare', undefined]);
    assert.match(kept.messages[0], /newer version of a\.hdbrole\. It was activated by OTHER\. Nothing was changed/);
    assert.equal(server.active('unit/a.hdbrole'), 'theirs');
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    assert.ok(tab instanceof vscode.TabInputTextDiff);
    assert.equal((await vscode.workspace.openTextDocument(tab.original)).getText(), 'theirs');
    const overwritten = await run('activateInRepository', ['unit/a.hdbrole'], ['Overwrite']);
    assert.equal(overwritten.messages.at(-1), 'SAP HANA: a.hdbrole is active on XSC.');
    assert.equal(server.active('unit/a.hdbrole'), 'mine again');
  });
});

test('repository: a folder shows its files, and missing packages are created', async () => {
  await withServer({}, async (server) => {
    await put('unit/a.hdbrole', 'a');
    await put('unit/new/b.hdbrole', 'b');
    await put('unit/new/no-suffix', 'x');
    await put('unit/.gitkeep', '');
    const checked = await run('checkInRepository', ['unit'], ['*', 'Create Package']);
    assert.deepEqual(checked.picks, [['a.hdbrole|new', 'b.hdbrole|new']]);
    assert.match(checked.messages[0], /Create the package unit\.new on XSC\?/);
    const saved = await run('saveToRepository', ['unit'], ['b.hdbrole']);
    assert.deepEqual(saved.messages, ['SAP HANA: b.hdbrole is saved on XSC for you alone, and not active.']);
    assert.deepEqual(server.inactive(), ['TESTER||unit/new/b.hdbrole']);
    const activated = await run('activateInRepository', ['unit'], ['*']);
    assert.deepEqual(activated.picks, [['a.hdbrole|new', 'b.hdbrole|saved, not active']]);
    assert.deepEqual([server.active('unit/a.hdbrole'), server.active('unit/new/b.hdbrole'), server.inactive()], ['a', 'b', []]);

    await put('unit/a.hdbrole', 'a2');
    await run('saveToRepository', ['unit/a.hdbrole']);
    const inactive = await run('activateInactiveFiles', ['unit'], ['unit', '*']);
    assert.deepEqual(inactive.picks, [['a.hdbrole|saved, not active']]);
    assert.equal(server.active('unit/a.hdbrole'), 'a2');
    assert.match((await run('activateInactiveFiles', ['unit'], ['unit'])).messages[0], /no inactive files in unit/);

    await run('regenerateInRepository', ['unit/a.hdbrole']);
    assert.deepEqual(server.regenerated, ['unit/a.hdbrole']);
  });
});

test('repository: a file is deleted after a confirmation, and stays in the workspace', async () => {
  await withServer({}, async (server) => {
    await put('unit/a.hdbrole', 'a');
    await run('activateInRepository', ['unit/a.hdbrole']);
    await run('deleteFromRepository', ['unit/a.hdbrole'], [undefined]);
    assert.equal(server.active('unit/a.hdbrole'), 'a');
    const deleted = await run('deleteFromRepository', ['unit/a.hdbrole'], ['Delete']);
    assert.match(deleted.messages[0], /Delete unit\/a\.hdbrole from the repository of XSC\?/);
    assert.equal(server.active('unit/a.hdbrole'), undefined);
    assert.equal(await read('unit/a.hdbrole'), 'a');
    assert.match((await run('deleteFromRepository', ['unit/a.hdbrole'])).messages[0], /not in the repository/);
  });
});

test('repository: a productive system asks before every change', async () => {
  await withServer({ role: 'productive' }, async (server) => {
    await put('unit/a.hdbrole', 'a');
    for (const command of ['activateInRepository', 'saveToRepository']) {
      const { messages } = await run(command, ['unit/a.hdbrole'], [undefined]);
      assert.match(messages[0], /on the productive system XSC\?/);
    }
    assert.deepEqual([server.active('unit/a.hdbrole'), server.inactive()], [undefined, []]);
    // nothing stays after a check
    await run('checkInRepository', ['unit/a.hdbrole']);
    await run('activateInRepository', ['unit/a.hdbrole'], ['Continue']);
    assert.equal(server.active('unit/a.hdbrole'), 'a');
  });
});

test('repository: the change list is chosen when the system tracks changes', async () => {
  await withServer({ changeTracking: true }, async (server) => {
    await put('unit/a.hdbrole', 'a');
    await run('activateInRepository', ['unit/a.hdbrole'], [undefined]);
    assert.equal(server.active('unit/a.hdbrole'), undefined);
    await run('activateInRepository', ['unit/a.hdbrole'], ['New open change list', 'made up']);
    const [[id, list]] = Object.entries(server.changeLists());
    assert.deepEqual(list, { description: 'made up', released: false, files: ['unit/a.hdbrole'] });
    // the file stays in its list without a question; another one is asked for
    await put('unit/a.hdbrole', 'a2');
    await run('activateInRepository', ['unit/a.hdbrole']);
    await put('unit/a.hdbrole', 'a3');
    await put('unit/b.hdbrole', 'b');
    await run('checkInRepository', ['unit/a.hdbrole', 'unit/b.hdbrole']);
    const { picks } = await run('activateInRepository', ['unit/a.hdbrole', 'unit/b.hdbrole'], ['made up']);
    assert.deepEqual(picks, [[`made up|${id}`, '$(add) New open change list…|']]);
    assert.deepEqual(server.changeLists()[id].files, ['unit/a.hdbrole', 'unit/b.hdbrole']);
  });
});

test('repository: a saved file is activated only with the setting', async () => {
  const change = async (text: string): Promise<void> => {
    const { document } = await vscode.window.showTextDocument(uriOf('unit/a.hdbrole'));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), text);
    await vscode.workspace.applyEdit(edit);
    // the command saves as the user does; the method of the document counts as an automatic save in no version
    await vscode.commands.executeCommand('workbench.action.files.save');
  };
  await withServer({}, async (server) => {
    await put('unit/a.hdbrole', 'a');
    await change('b');
    await run('activateInRepository', ['unit/a.hdbrole']);
    assert.equal(server.active('unit/a.hdbrole'), 'b');
    assert.equal(server.log.filter((line) => line.startsWith('PUT /file?')).length, 1);
  });
  await withServer({ activateOnSave: true }, async (server) => {
    await put('unit/a.hdbrole', 'a');
    await run('activateInRepository', ['unit/a.hdbrole']);
    await answering([], async () => {
      await change('b');
      await eventually(() => assert.equal(server.active('unit/a.hdbrole'), 'b'));
    });
    // a command that saves the document activates it once
    const { document } = await vscode.window.showTextDocument(uriOf('unit/a.hdbrole'));
    const edit = new vscode.WorkspaceEdit();
    edit.insert(document.uri, new vscode.Position(0, 0), 'c');
    await vscode.workspace.applyEdit(edit);
    await run('activateInRepository', ['unit/a.hdbrole']);
    assert.equal(server.active('unit/a.hdbrole'), 'cb');
    assert.equal(server.log.filter((line) => line.startsWith('PUT /file?')).length, 3);
  });
});

test('repository: a file outside of the packages is refused before anything is sent', async () => {
  await withServer({}, async (server) => {
    const requests = server.log.length;
    await put('a.hdbrole', 'a');
    assert.match((await run('activateInRepository', ['a.hdbrole'])).messages[0], /is not in a package/);
    const outside = await answering([], () => vscode.commands.executeCommand('hanasql.activateInRepository', vscode.Uri.joinPath(root, 'README.md')));
    assert.match(outside.messages[0], /outside of the folder where the packages start/);
    assert.equal(server.log.length, requests);
  });
});

test('repository: the folder where the packages start is asked for once', async () => {
  await withServer({}, async () => {
    await put('unit/a.hdbrole', 'a');
    await settings().update('repositoryRoot', undefined, vscode.ConfigurationTarget.WorkspaceFolder);
    const { PackageFinder } = require('../../src/connectivity/vscode-repository-files') as typeof import('../../src/connectivity/vscode-repository-files');
    const finder = new PackageFinder(() => undefined);
    let placed: Awaited<ReturnType<typeof finder.place>>;
    assert.equal(await finder.place([uriOf('unit/a.hdbrole')], false), undefined);
    const { picks } = await answering(['unit'], async () => (placed = await finder.place([uriOf('unit/a.hdbrole')])));
    assert.deepEqual(picks, [[`${FOLDER}.unit|packages start in ${vscode.workspace.workspaceFolders![0].name}`, `unit|packages start in ${FOLDER}`]]);
    assert.deepEqual(placed!.map(({ file }) => file.package), [`${FOLDER}.unit`]);
    assert.equal(settings().get('repositoryRoot'), '.');
  });
});
