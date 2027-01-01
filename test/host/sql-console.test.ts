/**
 * SQL consoles (docs/specs/connectivity/sql-console.md) in a running extension host: their editors, sessions and
 * transactions, the questions when one closes or its session is lost, the history, and what is stored. The driver gives a
 * client of the test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { ToResults } from '../../src/connectivity/results-protocol';
import { KeptTexts } from '../../src/connectivity/sql-console';
import { onResultsMessage, resultsRequest } from '../../src/connectivity/vscode-run-sql';
import { fakeResult, type RunStandIn, type SessionStandIn } from '../helpers/hdb-client';
import { withDriver } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const CON = { name: 'CON', host: 'console.test', port: 30015, user: 'TESTER', role: 'development' };
const PASSWORD = 'Correct-Horse-9';
const [STOP, RENEW] = ['Stop It and Close', 'Open New Session and Run'];

type State = Extract<ToResults, { type: 'state' }>;
interface Own {
  readonly sessions: SessionStandIn[];
  readonly messages: ToResults[];
  readonly prompts: Prompts;
  readonly state: () => State;
}

const command = (name: string, ...args: unknown[]): Promise<void> => (async () => void (await vscode.commands.executeCommand(`hanasql.${name}`, ...args)))();
const states = ({ statements }: State): string[] => statements.map(({ state }) => state);
const never = (): Promise<never> => new Promise(() => undefined);
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const CHANGES: RunStandIn = { execute: async (sql) => (sql.startsWith('SELECT') ? [fakeResult(['A'], 1, () => ['1'])] : [1]) };

/** The text of a console, with the line ends of every system. */
const textOf = ({ document }: vscode.TextEditor): string => document.getText().replace(/\r\n/g, '\n');

/** The names of the consoles that have an editor. */
const open = (): string[] =>
  vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs.flatMap(({ input }) => (input instanceof vscode.TabInputText && input.uri.scheme === 'hanasql-console' ? [input.uri.path] : [])));
const tabOf = (uri: vscode.Uri): vscode.Tab =>
  vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).find(({ input }) => input instanceof vscode.TabInputText && input.uri.toString() === uri.toString()) ?? assert.fail(`no editor of ${uri.path}`);
const close = async (uri: vscode.Uri): Promise<void> => void (await vscode.window.tabGroups.close(tabOf(uri)));

/** Opens the console again that was closed last. */
async function reopen(uri: vscode.Uri): Promise<vscode.TextEditor> {
  await vscode.commands.executeCommand('workbench.action.reopenClosedEditor');
  return eventually(() => {
    const editor = vscode.window.activeTextEditor;
    assert.equal(editor?.document.uri.toString(), uri.toString());
    return editor!;
  });
}

/** What the user answers in the case that runs. */
let queue: Answer[] = [];

/** Opens a console, and selects the only connection for it. */
async function openConsole(): Promise<vscode.TextEditor> {
  const before = open();
  queue.unshift('CON');
  await command('openConsole');
  assert.equal(open().length, before.length + 1);
  return vscode.window.activeTextEditor!;
}

/** Writes `text` at the end of a console, with the cursor in it. */
async function type(editor: vscode.TextEditor, text: string): Promise<void> {
  const { document } = editor;
  const end = document.lineAt(document.lineCount - 1).range.end;
  assert.ok(await editor.edit((edit) => edit.insert(end, `${text}\n`)));
  editor.selection = new vscode.Selection(end, end);
}
const runs = async (editor: vscode.TextEditor, text: string): Promise<void> => {
  await type(editor, text);
  await command('runStatement');
};

/** Closes the consoles of a case that failed, so that the next ones start without them. */
async function closeAll(): Promise<void> {
  const window = vscode.window as unknown as { showWarningMessage: unknown };
  const { showWarningMessage } = window;
  // stops the statement, and rolls back
  window.showWarningMessage = async (_text: string, ...rest: unknown[]) => rest.at(-1);
  try {
    await eventually(async () => {
      await vscode.window.tabGroups.close(vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).filter(({ input }) => input instanceof vscode.TabInputText && input.uri.scheme === 'hanasql-console'));
      await pause(300);
      assert.deepEqual(open(), []);
    });
  } finally {
    window.showWarningMessage = showWarningMessage;
  }
}

/** Runs `body` with a connection, and closes the consoles that it left. */
async function withConsoles(answers: Answer[], runStandIn: RunStandIn, body: (own: Own) => Promise<void>, connection: { readonly name: string } = CON): Promise<Prompts> {
  await settings().update('connections', [connection], vscode.ConfigurationTarget.Global);
  // the catalog of the editor has a session of its own
  await settings().update('sql.databaseCatalog', false, vscode.ConfigurationTarget.Global);
  const sessions: SessionStandIn[] = [];
  const messages: ToResults[] = [];
  const listener = onResultsMessage((message) => messages.push(message));
  let seen: Prompts | undefined;
  queue = answers;
  try {
    await withDriver(
      async () => {
        seen = await answering(answers, async (prompts) => {
          await body({ sessions, messages, prompts, state: () => messages.filter((m) => m.type === 'state').at(-1) ?? assert.fail('no state') });
          for (const tab of vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs)) if (tab.input instanceof vscode.TabInputText && tab.input.uri.scheme === 'hanasql-console') await vscode.window.tabGroups.close(tab);
          await eventually(() => assert.ok(sessions.every(({ isClosed }) => isClosed), 'every console ends its session'));
        });
        return {};
      },
      undefined,
      undefined,
      undefined,
      runStandIn,
      sessions,
    );
    assert.deepEqual(open(), []);
    return seen!;
  } catch (error) {
    await closeAll();
    throw error;
  } finally {
    listener.dispose();
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('sql.databaseCatalog', undefined, vscode.ConfigurationTarget.Global);
  }
}

test('SQL console: an editor in the language, whose runs share one session', async () => {
  await withConsoles([PASSWORD], CHANGES, async ({ sessions, messages }) => {
    const one = await openConsole();
    assert.deepEqual([one.document.uri.path, one.document.uri.query, one.document.languageId, one.document.getText()], ['/CON 1.sql', 'CON', 'hanasql', '']);
    // the session is there before the first run
    assert.equal(sessions.length, 1);
    await runs(one, 'INSERT INTO #T SELECT 1 FROM U;');
    await runs(one, 'SELECT A FROM #T;');
    assert.deepEqual(sessions.map(({ sent }) => sent), [['INSERT INTO #T SELECT 1 FROM U', 'SELECT A FROM #T']]);
    assert.deepEqual(messages.filter((m) => m.type === 'run').map((m) => [m.connection, m.role]).at(-1), ['CON 1', 'development']);
    const two = await openConsole();
    assert.equal(two.document.uri.path, '/CON 2.sql');
    await runs(two, 'DELETE FROM T;');
    assert.deepEqual(sessions.map(({ sent }) => sent.length), [2, 1]);
    // the commands that select a connection for a file leave it alone
    assert.equal(sessions.every(({ isClosed }) => !isClosed), true);
    // only this one ends
    await close(two.document.uri);
    await eventually(() => assert.deepEqual(sessions.map(({ isClosed }) => isClosed), [false, true]));
  });
});

test('SQL console: consoles run at the same time, and the view follows the active editor', async () => {
  let finish: (results: unknown[]) => void = () => undefined;
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('CALL') ? new Promise((resolve) => (finish = resolve)) : CHANGES.execute(sql)) };
  await withConsoles([], slow, async ({ messages, state }) => {
    const shown = (): string => messages.filter((m) => m.type === 'run').at(-1)?.connection ?? '';
    const one = await openConsole();
    await type(one, 'CALL SLOW();');
    const running = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    const two = await openConsole();
    await runs(two, 'SELECT A FROM T;');
    assert.deepEqual([shown(), states(state()), state().running], [two.document.uri.path.slice(1, -4), ['done'], false]);
    await vscode.window.showTextDocument(one.document);
    await eventually(() => assert.deepEqual([shown(), states(state())], [one.document.uri.path.slice(1, -4), ['running']]));
    finish([]);
    await running;
    assert.deepEqual(states(state()), ['done']);
  });
});

test('SQL console: a cancelled statement leaves the session, and one that runs is asked about', async () => {
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('CALL') ? never() : CHANGES.execute(sql)) };
  const seen = await withConsoles([undefined, 'Stop It and Run'], slow, async ({ sessions, state }) => {
    const editor = await openConsole();
    await type(editor, 'CALL SLOW();');
    const first = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    await command('runStatement');
    assert.deepEqual(states(state()), ['running']);
    // the next run waits until the session is free
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    const second = command('runStatement');
    await first;
    await eventually(() => assert.deepEqual([states(state()), sessions[0].sent.length], [['running'], 2]));
    await command('cancelRun');
    await second;
    assert.deepEqual([states(state()), sessions[0].isClosed], [['cancelled'], false]);
    await runs(editor, 'DELETE FROM T;');
    assert.deepEqual([states(state()), sessions[0].sent.at(-1)], [['done'], 'DELETE FROM T']);
  });
  assert.match(seen.messages[0], /^SQL is still running in CON \d+\.$/);
});

test('SQL console: cancelling a statement asks first when it would roll back earlier changes', async () => {
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('SELECT') ? never() : CHANGES.execute(sql)) };
  const seen = await withConsoles([undefined, 'Cancel and Roll Back'], slow, async ({ state }) => {
    const editor = await openConsole();
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    await type(editor, 'SELECT A FROM T;');
    const running = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    await command('cancelRun');
    assert.deepEqual(states(state()), ['running']);
    await command('cancelRun');
    await running;
    assert.deepEqual(states(state()), ['cancelled']);
  });
  assert.deepEqual(seen.messages.map((text) => text.replace(/\d+/, 'n')), Array(2).fill('CON n has changes that are not committed.'));
});

test('SQL console: without auto-commit, changes are committed or rolled back by the user', async () => {
  await withConsoles(['Commit'], CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    await command('rollBackConsole');
    assert.deepEqual(sessions[0].sent, ['UPDATE T SET A = 1', 'ROLLBACK']);
    await runs(editor, 'UPDATE T SET A = 2;');
    // turning it on would commit them with the next statement
    await command('toggleAutoCommit');
    assert.match(prompts.messages.at(-1)!, /^CON \d+ has changes that are not committed\.$/);
    assert.equal(sessions[0].sent.at(-1), 'COMMIT');
  });
});

test('SQL console: closing one with open changes asks first, and opens it again without an answer', async () => {
  const answers: Answer[] = [undefined, 'Roll Back'];
  const seen = await withConsoles(answers, CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    const { uri } = editor.document;
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    await close(uri);
    await eventually(() => assert.deepEqual([prompts.messages.length, open()], [1, [uri.path]]));
    assert.deepEqual([sessions[0].isClosed, sessions[0].sent.length], [false, 1]);
    // with its text
    await eventually(() => assert.equal(tabOf(uri).isActive, true));
    await eventually(() => assert.match(vscode.window.activeTextEditor!.document.getText(), /UPDATE T SET A = 1/));
    await close(uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    assert.deepEqual([sessions[0].sent.at(-1), open()], ['ROLLBACK', []]);
  });
  assert.equal(seen.messages.length, 2);
});

test('SQL console: closing one with a statement that runs asks first', async () => {
  await withConsoles([undefined, STOP], { execute: never }, async ({ sessions, state, prompts }) => {
    const { document } = await openConsole();
    await type(vscode.window.activeTextEditor!, 'CALL SLOW();');
    const running = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    await close(document.uri);
    await eventually(() => assert.deepEqual([prompts.messages.length, open().length], [1, 1]));
    assert.equal(state().running, true);
    await close(document.uri);
    await running;
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    assert.deepEqual(states(state()), ['cancelled']);
  });
});

test('SQL console: moving it to another group keeps the session', async () => {
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const { document } = await openConsole();
    await vscode.commands.executeCommand('workbench.action.moveEditorToNextGroup');
    await pause(200);
    assert.deepEqual([sessions[0].isClosed, open()], [false, [document.uri.path]]);
  });
  await vscode.commands.executeCommand('workbench.action.joinAllGroups');
});

test('SQL console: after a lost session, nothing runs without a yes', async () => {
  const seen = await withConsoles([undefined, RENEW], CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    sessions[0].end();
    await eventually(() => assert.match(prompts.messages.at(-1)!, /^SAP HANA: the session of CON \d+ has ended\. The database rolls back/));
    await runs(editor, 'DELETE FROM T;');
    assert.equal(sessions.length, 1);
    editor.selection = new vscode.Selection(1, 0, 1, 0);
    await command('runStatement');
    assert.deepEqual(sessions.map(({ sent }) => sent), [['UPDATE T SET A = 1'], ['DELETE FROM T']]);
    await command('rollBackConsole');
  });
  assert.match(seen.details[0], /temporary tables and session variables are gone/);
});

test('SQL console: a new session on request, and one after the console was opened again', async () => {
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const editor = await openConsole();
    await command('renewConsoleSession');
    assert.deepEqual(sessions.map(({ isClosed }) => isClosed), [true, false]);
    await runs(editor, 'DELETE FROM T;');
    await close(editor.document.uri);
    await eventually(() => assert.equal(sessions[1].isClosed, true));
    const again = await reopen(editor.document.uri);
    assert.equal(textOf(again), 'DELETE FROM T;\n');
    assert.equal(sessions.length, 2);
    again.selection = new vscode.Selection(0, 0, 0, 0);
    await command('runStatement');
    assert.deepEqual(sessions.map(({ sent }) => sent.length), [0, 1, 1]);
  });
});

test('SQL console: the history selects a statement, and adds one that is gone', async () => {
  await withConsoles(['DELETE FROM A', 'DELETE FROM B'], CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    await command('showConsoleHistory');
    assert.match(prompts.messages.at(-1)!, /^SAP HANA: nothing ran in CON \d+ yet\.$/);
    await runs(editor, 'DELETE FROM A;');
    await runs(editor, 'DELETE FROM B;');
    await command('showConsoleHistory');
    assert.deepEqual(prompts.picks.at(-1)!.map((item) => item.split('|')[0]), ['$(check) DELETE FROM B', '$(check) DELETE FROM A']);
    const selected = (): string => vscode.window.activeTextEditor!.document.getText(vscode.window.activeTextEditor!.selection);
    assert.deepEqual([selected(), sessions[0].sent.length], ['DELETE FROM A', 2]);
    await editor.edit((edit) => edit.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), 'SELECT 1 FROM T'));
    await command('showConsoleHistory');
    assert.deepEqual([selected(), textOf(editor)], ['DELETE FROM B', 'SELECT 1 FROM T;\n\nDELETE FROM B;\n']);
  });
});

test('SQL console: on a productive system each change is asked for', async () => {
  const seen = await withConsoles([PASSWORD, undefined], CHANGES, async ({ state }) => {
    const editor = await openConsole();
    await runs(editor, 'DELETE FROM T;');
    assert.deepEqual(states(state()), ['skipped']);
  }, { ...CON, name: 'CONPRD', host: 'prd-console.test', role: 'productive' } as { name: string });
  assert.equal(seen.messages.at(-1), 'Run this statement on the productive system CONPRD?');
});

test('SQL console: the text is saved to the memory before VS Code would write a backup, and as it was typed', async () => {
  const format = (value: boolean | undefined): Thenable<void> => vscode.workspace.getConfiguration('editor').update('formatOnSave', value, vscode.ConfigurationTarget.Global);
  await format(true);
  try {
    await withConsoles([], CHANGES, async () => {
      const editor = await openConsole();
      await type(editor, 'delete   from T;');
      assert.equal(editor.document.isDirty, true);
      const start = Date.now();
      await eventually(() => assert.equal(editor.document.isDirty, false));
      assert.ok(Date.now() - start < 1000, `${Date.now() - start} ms`);
      assert.equal(textOf(editor), 'delete   from T;\n');
    });
  } finally {
    await format(undefined);
  }
});

test('SQL console: the results of a closed one stay in the view', async () => {
  await withConsoles([], CHANGES, async ({ state }) => {
    const editor = await openConsole();
    await runs(editor, 'SELECT A FROM T;');
    await close(editor.document.uri);
    await eventually(() => assert.equal(state().open, false));
    await resultsRequest({ type: 'cancel' });
    assert.deepEqual(states(state()), ['done']);
  });
});

// ---- what goes wrong between two steps ----------------------------------------------------------------------------------

/** A file of the workspace with a change that is not saved, in an editor. */
async function unsavedFile(name: string): Promise<vscode.TextDocument> {
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, name);
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode('saved\n'));
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  assert.ok(await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), 'not ')));
  return document;
}

/** Deletes a file of {@link unsavedFile} with its editor and its document, which the cases of other files would find. */
async function dropFile(document: vscode.TextDocument): Promise<void> {
  await document.save();
  const edit = new vscode.WorkspaceEdit();
  edit.deleteFile(document.uri);
  assert.ok(await vscode.workspace.applyEdit(edit));
  await eventually(() => assert.equal(document.isClosed, true));
}

/** Runs `body` with a login that waits until `go` is called. */
function slowLogin(): { readonly login: () => Promise<void>; waits: boolean; go: () => void } {
  const own = { waits: false, go: () => undefined as void, login: () => (own.waits ? new Promise<void>((resolve) => (own.go = resolve)) : Promise.resolve()) };
  return own;
}

test('SQL console: saving its text never saves another file', async () => {
  const { executeCommand } = vscode.commands;
  const sent: string[] = [];
  const commands = vscode.commands as { executeCommand: unknown };
  commands.executeCommand = (id: string, ...args: unknown[]) => (sent.push(id), executeCommand(id, ...args));
  const other = await unsavedFile('console-other.txt');
  const format = (value: boolean | undefined): Thenable<void> => vscode.workspace.getConfiguration('editor').update('formatOnSave', value, vscode.ConfigurationTarget.Global);
  await format(true);
  try {
    await withConsoles([], CHANGES, async () => {
      const editor = await openConsole();
      // the user goes to another file at the moment of the save
      for (const ms of [286, 289, 291, 293, 295, 298]) {
        await vscode.window.showTextDocument(editor.document);
        await type(vscode.window.activeTextEditor!, 'select   1 from T;');
        await pause(ms);
        await vscode.window.showTextDocument(other, { preview: false });
        await eventually(() => assert.equal(editor.document.isDirty, false));
        assert.equal(other.isDirty, true, `${ms} ms`);
      }
      assert.equal(editor.document.getText().replace(/\r/g, ''), 'select   1 from T;\n'.repeat(6));
      // the user can still format it
      const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', editor.document.uri, { tabSize: 2, insertSpaces: true });
      assert.ok(edits.length > 0);
    });
    assert.deepEqual(sent.filter((id) => id.includes('files.save')), []);
  } finally {
    commands.executeCommand = executeCommand;
    await format(undefined);
    await dropFile(other);
  }
});

test('SQL console: what VS Code trims on save stays at the cursor, and goes elsewhere', async () => {
  const trim = async (on: boolean | undefined): Promise<void> => {
    for (const key of ['trimTrailingWhitespace', 'trimFinalNewlines']) await vscode.workspace.getConfiguration('files').update(key, on, vscode.ConfigurationTarget.Global);
  };
  const { executeCommand } = vscode.commands;
  const commands = vscode.commands as { executeCommand: unknown };
  let used = 0;
  commands.executeCommand = (id: string, ...args: unknown[]) => (id.includes('files.save') && used++, executeCommand(id, ...args));
  await trim(true);
  try {
    await withConsoles([], CHANGES, async () => {
      const editor = await openConsole();
      const { document } = editor;
      // the text, the cursor, and the text after it was saved
      const cases: [string, number, number, string][] = [
        ['SELECT A   ', 0, 11, 'SELECT A   '],
        ['SELECT A   \nFROM T', 1, 6, 'SELECT A\nFROM T'],
        ['SELECT A   ', 0, 8, 'SELECT A'],
        ['SELECT A\n\n\n', 3, 0, 'SELECT A\n\n\n'],
        ['SELECT A;\n\n\n', 0, 3, 'SELECT A;\n'],
      ];
      for (const [text, line, character, after] of cases) {
        await editor.edit((edit) => edit.replace(new vscode.Range(0, 0, document.lineCount, 0), text));
        editor.selection = new vscode.Selection(line, character, line, character);
        const before = used;
        const start = Date.now();
        const saved = await new Promise<number>((resolve) => {
          const listener = vscode.workspace.onDidSaveTextDocument((d) => d === document && (listener.dispose(), resolve(Date.now() - start)));
        });
        // VS Code writes a backup after one second
        assert.ok(saved < 1000, `${saved} ms`);
        await eventually(() => assert.equal(document.isDirty, false));
        assert.deepEqual([textOf(editor), used - before], [after, text === after ? 1 : 0], JSON.stringify(text));
      }
    });
  } finally {
    commands.executeCommand = executeCommand;
    await trim(undefined);
  }
});

test('SQL console: while the database does not answer a request to cancel, the session can be ended', async () => {
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('CALL') ? never() : CHANGES.execute(sql)) };
  const login = slowLogin();
  await withConsoles(['End Session', RENEW], { ...slow, login: login.login }, async ({ sessions, state, prompts }) => {
    const editor = await openConsole();
    await type(editor, 'CALL SLOW();');
    const running = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    login.waits = true;
    const start = Date.now();
    await command('cancelRun');
    await running;
    assert.ok(Date.now() - start < 8000, `${Date.now() - start} ms`);
    assert.match(prompts.messages[0], /^SAP HANA: the database has not cancelled the statement in CON \d+ yet\./);
    assert.deepEqual([states(state()), sessions[0].isClosed], [['cancelled'], true]);
    const late = login.go;
    login.waits = false;
    await type(editor, 'DELETE FROM T;');
    await command('runStatement');
    assert.deepEqual([states(state()), sessions[1].sent], [['done'], ['DELETE FROM T']]);
    late();
    await eventually(() => assert.equal(sessions[2].isClosed, true));
    assert.deepEqual([sessions[2].sent, sessions[1].isClosed], [[], false]);
  });
});

test('SQL console: nothing runs in a console that is closed during the login', async () => {
  const slow = slowLogin();
  await withConsoles([], { ...CHANGES, login: slow.login }, async ({ sessions }) => {
    const editor = await openConsole();
    const { uri } = editor.document;
    await type(editor, 'DELETE FROM T;');
    await close(uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    const again = await reopen(uri);
    again.selection = new vscode.Selection(0, 0, 0, 0);
    slow.waits = true;
    const running = command('runStatement');
    await pause(50);
    await close(uri);
    await pause(300);
    slow.go();
    await running;
    await eventually(() => assert.deepEqual(sessions.map(({ sent, isClosed }) => [sent, isClosed]), [[[], true], [[], true]]));
  });
});

test('SQL console: a second request while the last run is stopped starts no second run', async () => {
  let end: (() => void) | undefined;
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('CALL') ? never() : new Promise((resolve) => (end = () => resolve([1])))) };
  const login = slowLogin();
  await withConsoles(['Stop It and Run'], { ...slow, login: login.login }, async ({ sessions, state, messages, prompts }) => {
    const editor = await openConsole();
    await type(editor, 'CALL SLOW();');
    const first = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    await type(editor, 'DELETE FROM T;');
    // the session that cancels the statement takes its time
    login.waits = true;
    const second = command('runStatement');
    await pause(50);
    const third = command('runStatement');
    await pause(50);
    login.waits = false;
    login.go();
    await Promise.all([first, third]);
    await eventually(() => assert.deepEqual(sessions[0].sent, ['CALL SLOW()', 'DELETE FROM T']));
    await pause(100);
    assert.equal(prompts.messages.length, 1);
    assert.deepEqual([sessions[0].sent.length, messages.filter(({ type: kind }) => kind === 'run').length], [2, 2]);
    end!();
    await second;
    assert.deepEqual(states(state()), ['done']);
  });
});

test('SQL console: with other settings of the connection, a request to cancel does not go to the other system', async () => {
  const slow: RunStandIn = { execute: (sql) => (sql.startsWith('CALL') ? never() : CHANGES.execute(sql)) };
  const seen = await withConsoles(['End Session'], slow, async ({ sessions, state }) => {
    const editor = await openConsole();
    await type(editor, 'CALL SLOW();');
    const running = command('runStatement');
    await eventually(() => assert.deepEqual(states(state()), ['running']));
    await settings().update('connections', [{ ...CON, host: 'moved.test' }], vscode.ConfigurationTarget.Global);
    await command('cancelRun');
    await running;
    assert.deepEqual([sessions.length, states(state())], [1, ['cancelled']]);
  });
  assert.match(seen.details[0], /the settings of the connection are other ones now/);
});

test('SQL console: a connection that becomes productive asks before the next change', async () => {
  await withConsoles([undefined], CHANGES, async ({ sessions, prompts, state }) => {
    const editor = await openConsole();
    await settings().update('connections', [{ ...CON, role: 'productive' }], vscode.ConfigurationTarget.Global);
    await runs(editor, 'DELETE FROM T;');
    assert.deepEqual([prompts.messages, states(state()), sessions[0].sent], [['Run this statement on the productive system CON?'], ['skipped'], []]);
  });
});

test('SQL console: without its connection, the session goes on and no new one opens', async () => {
  const seen = await withConsoles([], CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    await settings().update('connections', [], vscode.ConfigurationTarget.Global);
    await runs(editor, 'DELETE FROM T;');
    assert.deepEqual(sessions[0].sent, ['DELETE FROM T']);
    await command('renewConsoleSession');
    assert.deepEqual([sessions.length, prompts.messages.length], [1, 1]);
  });
  assert.match(seen.messages[0], /^SAP HANA: the connection of CON \d+ is no longer in the settings\.$/);
});

test('SQL console: consoles that close together ask one after the other', async () => {
  const answers: Answer[] = ['Commit', undefined, 'Roll Back'];
  await withConsoles(answers, CHANGES, async ({ sessions, prompts }) => {
    const uris: vscode.Uri[] = [];
    for (let i = 0; i < 2; i++) {
      const editor = await openConsole();
      uris.push(editor.document.uri);
      await command('toggleAutoCommit');
      await runs(editor, 'UPDATE T SET A = 1;');
    }
    await vscode.window.tabGroups.close(uris.map(tabOf));
    // the second one opens again
    await eventually(() => assert.deepEqual([prompts.messages.length, open()], [2, [uris[1].path]]));
    assert.deepEqual(sessions.map(({ sent, isClosed }) => [sent.at(-1), isClosed]), [['COMMIT', true], ['UPDATE T SET A = 1', false]]);
    await close(uris[1]);
    await eventually(() => assert.deepEqual([sessions[1].sent.at(-1), sessions[1].isClosed], ['ROLLBACK', true]));
  });
});

test('SQL console: it opens again when the commit at its end fails', async () => {
  await withConsoles(['Commit', 'Roll Back'], CHANGES, async ({ sessions, prompts }) => {
    const editor = await openConsole();
    const { uri } = editor.document;
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    sessions[0].refuse = 'transaction rolled back';
    await close(uri);
    await eventually(() => assert.deepEqual([prompts.messages.at(-1), open()], ['SAP HANA: transaction rolled back', [uri.path]]));
    assert.equal(sessions[0].isClosed, false);
    sessions[0].refuse = undefined;
  });
});

test('SQL console: in two editors, it closes with the last one', async () => {
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const { document } = await openConsole();
    await vscode.commands.executeCommand('workbench.action.splitEditor');
    await eventually(() => assert.equal(open().length, 2));
    await close(document.uri);
    await pause(300);
    assert.deepEqual([open().length, sessions[0].isClosed], [1, false]);
    await close(document.uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
  });
});

test('SQL console: moving it to another window and back keeps the session', async () => {
  const move = 'workbench.action.moveEditorToNewWindow';
  // VS Code 1.85
  if (!(await vscode.commands.getCommands()).includes(move)) return;
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const { document } = await openConsole();
    await vscode.commands.executeCommand(move);
    await pause(1000);
    assert.deepEqual([open(), sessions[0].isClosed], [[document.uri.path], false]);
    await vscode.commands.executeCommand('workbench.action.restoreEditorsToMainWindow');
    await pause(500);
    assert.deepEqual([open(), sessions[0].isClosed], [[document.uri.path], false]);
  });
});

test('SQL console: closing one that waits for values leaves nothing behind', async () => {
  const asks: RunStandIn = { ...CHANGES, parameters: () => [{ dataType: 3, length: 10, fraction: 0 }] };
  await withConsoles([STOP], asks, async ({ sessions, messages }) => {
    const editor = await openConsole();
    await type(editor, 'DELETE FROM T WHERE A = ?;');
    const running = command('runStatement');
    await eventually(() => assert.ok(messages.some((m) => m.type === 'form' && m.form)));
    await close(editor.document.uri);
    await running;
    await eventually(() => assert.deepEqual([sessions.length, sessions[0].sent, sessions[0].isClosed], [1, [], true]));
    assert.equal(messages.filter((m) => m.type === 'form').at(-1)?.form, undefined);
  });
});

test('SQL console: the text that was typed right before closing is there again', async () => {
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const editor = await openConsole();
    const { uri } = editor.document;
    await type(editor, 'SELECT 1 FROM T;');
    await pause(400);
    await type(editor, 'SELECT 2 FROM T;');
    await close(uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    const again = await reopen(uri);
    assert.equal(textOf(again), 'SELECT 1 FROM T;\nSELECT 2 FROM T;\n');
  });
});

test('SQL console: the name of a connection can have every character', async () => {
  const name = 'ä/b\\c ? # 50% & "d" $(x) 😀';
  const connection = { ...CON, name, host: 'names.test' };
  await withConsoles([PASSWORD], CHANGES, async ({ sessions }) => {
    queue.unshift('ä/b');
    await command('openConsole');
    const editor = vscode.window.activeTextEditor!;
    assert.deepEqual([editor.document.uri.path, editor.document.uri.query, editor.document.languageId], [`/${name.replace(/[\\/]/g, '_')} 1.sql`, name, 'hanasql']);
    await runs(editor, 'DELETE FROM T;');
    await command('renewConsoleSession');
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    await command('runStatement');
    assert.deepEqual(sessions.map(({ sent }) => sent), [['DELETE FROM T'], ['DELETE FROM T']]);
  }, connection);
});

test('SQL console: a plan leaves the changes, the history and the database as they were', async () => {
  const row = { OPERATOR_ID: 1, PARENT_OPERATOR_ID: null, POSITION: 1, OPERATOR_NAME: 'TABLE SCAN', EXECUTION_ENGINE: 'HEX', OUTPUT_SIZE: 1, SUBTREE_COST: 1 };
  await withConsoles(['UPDATE T', 'Roll Back'], { ...CHANGES, plan: async () => [row] }, async ({ sessions, state, messages, prompts }) => {
    const editor = await openConsole();
    const explain = async (text: string): Promise<void> => {
      await type(editor, text);
      await command('explainStatement');
      assert.deepEqual([states(state()), messages.filter((m) => m.type === 'plan').length > 0], [['done'], true]);
    };
    await explain('SELECT B FROM T;');
    // in the same session, which commits the next statement again
    assert.deepEqual([sessions.length, sessions[0].sent.length, sessions[0].sent[1]], [1, 2, 'ROLLBACK']);
    await runs(editor, 'SELECT A FROM T;');
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    await explain('SELECT C FROM T;');
    assert.equal(sessions[0].sent.filter((sql) => sql === 'ROLLBACK').length, 1);
    await command('showConsoleHistory');
    const listed = prompts.picks.at(-1)!.join();
    assert.ok(listed.includes('UPDATE T SET A = 1') && !listed.includes('SELECT B') && !listed.includes('SELECT C'), listed);
    // the change is still open, so closing asks
    await close(editor.document.uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    assert.ok(prompts.messages.some((text) => /has changes/.test(text)));
    assert.deepEqual(sessions[0].plans, { open: [], committed: [] });
  });
});

test('SQL console: the history takes no part of a longer statement', async () => {
  await withConsoles(['DELETE FROM T', 'DELETE FROM T'], CHANGES, async () => {
    const editor = await openConsole();
    await runs(editor, 'DELETE FROM T;');
    const write = (text: string): Thenable<boolean> => editor.edit((edit) => edit.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), text));
    await write('DELETE FROM T;\nDELETE FROM T WHERE A = 1;\n');
    await command('showConsoleHistory');
    assert.deepEqual([editor.selection.start.line, editor.document.getText(editor.selection)], [0, 'DELETE FROM T']);
    // the `;` has to come after the comment
    await write('DELETE FROM T WHERE A = 1 -- one');
    await command('showConsoleHistory');
    assert.deepEqual([textOf(editor), editor.document.getText(editor.selection)], ['DELETE FROM T WHERE A = 1 -- one\n;\n\nDELETE FROM T;\n', 'DELETE FROM T']);
  });
});

test('SQL console: with the setting, the text is kept as long as an editor has it', async () => {
  const keepText = (on: boolean | undefined): Thenable<void> => settings().update('console.keepText', on, vscode.ConfigurationTarget.Global);
  const { set, drop } = KeptTexts.prototype;
  const kept = new Map<string, string>();
  KeptTexts.prototype.set = function (uri, text) {
    kept.set(uri, text);
    set.call(this, uri, text);
  };
  KeptTexts.prototype.drop = function (uri) {
    kept.delete(uri);
    drop.call(this, uri);
  };
  await keepText(true);
  try {
    await withConsoles([], CHANGES, async ({ sessions }) => {
      const editor = await openConsole();
      const { uri } = editor.document;
      await type(editor, 'SELECT 1 FROM T;');
      await eventually(() => assert.match(kept.get(uri.toString()) ?? '', /^SELECT 1/));
      await close(uri);
      await eventually(() => assert.deepEqual([sessions[0].isClosed, kept.size], [true, 0]));
      // also without another change
      await vscode.commands.executeCommand('workbench.action.reopenClosedEditor');
      await eventually(() => assert.match(kept.get(uri.toString()) ?? '', /^SELECT 1/));
    });
    await eventually(() => assert.equal(kept.size, 0));
  } finally {
    Object.assign(KeptTexts.prototype, { set, drop });
    await keepText(undefined);
  }
});

test('SQL console: a closed one follows the new name of its connection, also when another connection gets the old one', async () => {
  await withConsoles([], CHANGES, async ({ sessions, prompts }) => {
    const { uri } = (await openConsole()).document;
    await type(vscode.window.activeTextEditor!, 'DELETE FROM T;');
    await close(uri);
    await eventually(() => assert.equal(sessions[0].isClosed, true));
    queue.push('CON', 'Name', 'CON-NEW', 'Save');
    await command('editConnection');
    await settings().update('connections', [...settings().get<object[]>('connections')!, CON], vscode.ConfigurationTarget.Global);
    const editor = await reopen(uri);
    // only the new name is left
    await settings().update('connections', [CON], vscode.ConfigurationTarget.Global);
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    await command('runStatement');
    assert.match(prompts.messages.at(-1)!, /^SAP HANA: the connection of CON \d+ is no longer in the settings\.$/);
    assert.equal(sessions.length, 1);
    await settings().update('connections', [{ ...CON, name: 'CON-NEW' }], vscode.ConfigurationTarget.Global);
    await command('runStatement');
    assert.deepEqual([sessions.length, sessions[1].sent], [2, ['DELETE FROM T']]);
  });
});

test('SQL console: a session that ends while the question about its changes is open needs no roll back', async () => {
  await withConsoles([], CHANGES, async ({ sessions }) => {
    const editor = await openConsole();
    await command('toggleAutoCommit');
    await runs(editor, 'UPDATE T SET A = 1;');
    const window = vscode.window as unknown as { showWarningMessage: unknown };
    const { showWarningMessage } = window;
    const asked: string[] = [];
    window.showWarningMessage = async (text: string) => {
      asked.push(text);
      if (!/has changes/.test(text)) return undefined;
      sessions[0].end();
      return 'Roll Back';
    };
    try {
      await close(editor.document.uri);
      await eventually(() => assert.equal(asked.length, 2));
      await pause(300);
      assert.deepEqual([open(), sessions[0].sent], [[], ['UPDATE T SET A = 1']]);
    } finally {
      window.showWarningMessage = showWarningMessage;
    }
  });
});
