/**
 * The SQLScript debugger (docs/specs/connectivity/sqlscript-debugger.md) in a running extension host: VS Code starts it for
 * an SQL console, sends its breakpoints, shows where a call waits, and ends it. The database is a stand-in of the test.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import { filterOf } from '../../src/connectivity/vscode-debugger';
import { DebuggerStandIn, SCHEMA } from '../helpers/debugger-stand-in';
import type { SessionStandIn } from '../helpers/hdb-client';
import { withDriver } from './driver';
import { eventually, test } from './harness';
import { answering, type Answer, type Prompts } from './prompts';

const DEFINITION = 'CREATE PROCEDURE P (OUT r INTEGER) AS\nBEGIN\n  r = 1;\nEND';
const settings = (): vscode.WorkspaceConfiguration => vscode.workspace.getConfiguration('hanasql');
const CON = { name: 'DBG', host: 'debug.test', port: 30015, user: SCHEMA, role: 'development' };

interface Own {
  readonly server: DebuggerStandIn;
  readonly sessions: SessionStandIn[];
  readonly prompts: Prompts;
}

const consoleTabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).filter(({ input }) => input instanceof vscode.TabInputText && input.uri.scheme === 'hanasql-console');

/** Runs `body` with a connection and the debugger of the stand-in, and ends what it left. */
async function withDebugger(answers: Answer[], body: (own: Own) => Promise<void>, connection: object = CON, waitsIn = 'P'): Promise<Prompts> {
  await settings().update('connections', [connection], vscode.ConfigurationTarget.Global);
  await settings().update('sql.databaseCatalog', false, vscode.ConfigurationTarget.Global);
  const server = new DebuggerStandIn({
    routines: { P: DEFINITION, Q: DEFINITION.replace('P', 'Q') },
    reply: ({ command }) => (command === 'backtrace' ? { body: { frames: [{ location: server.at(waitsIn, 3), scopes: [{ category: 'output', name: 'R', type: 'INTEGER', value: '5' }] }] } } : undefined),
  });
  const sessions: SessionStandIn[] = [];
  let seen: Prompts | undefined;
  try {
    await withDriver(
      async () => {
        seen = await answering(answers, async (prompts) => {
          try {
            await body({ server, sessions, prompts });
          } finally {
            await vscode.debug.stopDebugging();
            await vscode.window.tabGroups.close(consoleTabs());
            await eventually(() => assert.ok(sessions.every(({ isClosed }) => isClosed), 'every session ends'));
          }
        });
        return {};
      },
      undefined,
      server.connection(),
      undefined,
      { execute: async () => [1] },
      sessions,
    );
    return seen!;
  } finally {
    vscode.debug.removeBreakpoints(vscode.debug.breakpoints);
    await settings().update('connections', undefined, vscode.ConfigurationTarget.Global);
    await settings().update('sql.databaseCatalog', undefined, vscode.ConfigurationTarget.Global);
  }
}

const command = async (name: string, ...args: unknown[]): Promise<void> => void (await vscode.commands.executeCommand(`hanasql.${name}`, ...args));
/** The password is only asked for by the first case: it stays in the store of the window. */
const openConsole = async (): Promise<vscode.Uri> => {
  await command('openConsole');
  return vscode.window.activeTextEditor!.document.uri;
};
const active = (): Promise<vscode.DebugSession> => eventually(() => vscode.debug.activeDebugSession ?? assert.fail('no debug session'));

test('debugger: stops at a breakpoint in a file, and ends with the session of VS Code', async () => {
  await withDebugger(['DBG', 'Correct-Horse-9'], async ({ server, sessions }) => {
    const document = await vscode.workspace.openTextDocument({ language: 'hanasql', content: `-- a script\n${DEFINITION};\n` });
    vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(document.uri, new vscode.Position(3, 0)))]);
    const uri = await openConsole();
    // a "Save As" window for the unsaved script would stop the test here
    await command('debugConsole', uri);
    const session = await active();
    assert.ok(document.isUntitled && document.isDirty, 'the script stays unsaved');
    assert.deepEqual([session.type, session.name], ['hanasql', 'Debug DBG 1']);
    await eventually(() => assert.ok(server.commands().includes('attach')));
    const [{ location }] = server.requests.find(({ command: name }) => name === 'setBreakpoints')!.arguments.breakpoints as { location: unknown }[];
    assert.deepEqual(location, { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'P' } });
    assert.deepEqual(server.requests.find(({ command: name }) => name === 'attach')!.arguments.connections, [{ type: 'CONNECTION_ID', values: [sessions[0].id] }]);

    server.stop('P', 3);
    // VS Code opens the file at the line
    await eventually(() => {
      const editor = vscode.window.activeTextEditor;
      assert.deepEqual([editor?.document.uri.toString(), editor?.selection.active.line], [document.uri.toString(), 3]);
    });
    const { stackFrames } = await session.customRequest('stackTrace', { threadId: 1 });
    const { scopes } = await session.customRequest('scopes', { frameId: stackFrames[0].id });
    assert.equal((await session.customRequest('variables', { variablesReference: scopes[0].variablesReference })).variables[0].value, '5');

    await vscode.debug.stopDebugging(session);
    await eventually(() => assert.equal(server.commands().at(-1), 'term'));
    assert.ok(!sessions[0].isClosed, 'the console keeps its session');
  });
});

test('debugger: a breakpoint in a definition of the database stays for the next debug session', async () => {
  await withDebugger(
    ['DBG'],
    async ({ server }) => {
      const uri = await openConsole();
      const attached = (times: number): Promise<void> => eventually(() => assert.equal(server.commands().filter((name) => name === 'attach').length, times));
      const places = (): unknown[] => server.requests.filter(({ command: name }) => name === 'setBreakpoints').map(({ arguments: args }) => (args.breakpoints as { location: unknown }[])[0].location);
      await command('debugConsole', uri);
      const session = await active();
      await attached(1);
      server.stop('Q', 3);
      const source = await eventually(() => {
        const shown = vscode.window.activeTextEditor?.document.uri;
        assert.equal(shown?.scheme, 'debug');
        return shown!;
      });
      vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(2, 0)))]);
      await eventually(() => assert.equal(places().length, 1));
      await vscode.debug.stopDebugging(session);
      await eventually(() => assert.equal(vscode.debug.activeDebugSession, undefined));
      await command('debugConsole', uri);
      await attached(2);
      const place = { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'Q' } };
      assert.deepEqual(places(), [place, place]);
    },
    CON,
    'Q',
  );
});

test('debugger: ends with the session of the console', async () => {
  await withDebugger(['DBG'], async ({ server }) => {
    const uri = await openConsole();
    await command('debugConsole', uri);
    await active();
    await eventually(() => assert.ok(server.commands().includes('attach')));
    await command('renewConsoleSession', uri);
    await eventually(() => assert.equal(vscode.debug.activeDebugSession, undefined));
    assert.ok(server.commands().includes('term'));
  });
});

test('debugger: asks before it attaches to every session of a user', async () => {
  const configuration = { type: 'hanasql', request: 'attach', name: 'User', connection: 'DBG', user: 'BATCH' };
  const { messages, details } = await withDebugger([undefined], async ({ server, prompts }) => {
    assert.equal(await vscode.debug.startDebugging(undefined, configuration), false);
    await eventually(() => assert.equal(prompts.messages.length, 1));
    assert.deepEqual(server.commands(), []);
  });
  assert.equal(messages[0], 'Debug on DBG?');
  assert.match(details[0], /Every session of BATCH stops/);
});

test('debugger: says what is missing in a configuration', async () => {
  const start = (more: object): Thenable<boolean> => vscode.debug.startDebugging(undefined, { type: 'hanasql', request: 'attach', name: 'Wrong', ...more });
  const { messages } = await withDebugger([], async ({ server }) => {
    await start({});
    await start({ user: 'A', debugToken: 'B' });
    assert.deepEqual(server.commands(), []);
  });
  assert.match(messages[0], /open an SQL console first/);
  assert.match(messages[1], /only one of debugToken and user/);
});

test('debugger: asks on a productive system, and knows the filters of a configuration', async () => {
  const { messages, details } = await withDebugger(
    ['DBG', undefined],
    async ({ server }) => {
      await command('debugConsole', await openConsole());
      assert.deepEqual([server.commands(), vscode.debug.activeDebugSession], [[], undefined]);
    },
    { ...CON, role: 'productive' },
  );
  assert.ok(messages.includes('Debug on DBG?'));
  assert.match(details.join(), /DBG is a productive system/);
  assert.deepEqual(filterOf({ connectionId: 400001 }), { type: 'CONNECTION_ID', value: '400001' });
  // the application user is the closer one
  assert.deepEqual(filterOf({ user: 'A', applicationUser: 'B' }), { type: 'APPLICATION_USER_NAME', value: 'B' });
  assert.equal(filterOf({ console: 'DBG 1' }), undefined);
});

test('debugger: F5 in an unsaved script asks for no file name', async () => {
  for (const languageId of ['hanasql', 'hdbprocedure', 'hdbfunction', 'hdbtablefunction', 'hdbscalarfunction']) {
    assert.equal(vscode.workspace.getConfiguration('debug', { languageId }).get('saveBeforeStart'), 'nonUntitledEditorsInActiveGroup', languageId);
  }
});

test('debugger: a definition of the database takes breakpoints like a file', async () => {
  const provider = vscode.workspace.registerTextDocumentContentProvider('debug-test', { provideTextDocumentContent: () => `${DEFINITION};\n` });
  try {
    await withDebugger(['DBG'], async ({ server }) => {
      const source = vscode.Uri.from({ scheme: 'debug-test', path: '/DBG/DEV.a b%.sql', query: 'DBG 1' });
      const document = await vscode.languages.setTextDocumentLanguage(await vscode.workspace.openTextDocument(source), 'hanasql');
      await vscode.window.showTextDocument(document);
      vscode.debug.addBreakpoints([new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(2, 0)))]);
      await command('debugConsole', await openConsole());
      await eventually(() => assert.ok(server.commands().includes('attach')));
      server.stop('P', 3);
      await eventually(() => assert.deepEqual([vscode.window.activeTextEditor?.document.uri.toString(), vscode.window.activeTextEditor?.selection.active.line], [source.toString(), 2]));
    });
  } finally {
    provider.dispose();
  }
});
