/**
 * SQL consoles (docs/specs/connectivity/sql-console.md) in a running extension host: their editors, sessions and
 * transactions, the questions when one closes or its session is lost, the history, and what is stored. The driver gives a
 * client of the test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { ToResults } from '../../src/connectivity/results-protocol';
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
    assert.equal(tabOf(uri).isActive, true);
    assert.match(vscode.window.activeTextEditor!.document.getText(), /UPDATE T SET A = 1/);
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
    await vscode.commands.executeCommand('workbench.action.reopenClosedEditor');
    const again = await eventually(() => vscode.window.activeTextEditor ?? assert.fail('no editor'));
    assert.deepEqual([again.document.uri.toString(), textOf(again)], [editor.document.uri.toString(), 'DELETE FROM T;\n']);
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
