/** The SQLScript debugger for the debug views of VS Code (`docs/specs/connectivity/sqlscript-debugger.md` §3, §4). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionOf, DebugAdapter, type ProtocolMessage } from '../src/connectivity/debug-adapter';
import { DebugClient } from '../src/connectivity/debug-client';
import { CONTEXT, DebuggerStandIn, SCHEMA } from './helpers/debugger-stand-in';

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
const DEFINITION = 'CREATE PROCEDURE P (OUT r INTEGER) AS\nBEGIN\n  r = 1;\n\n  r = 2;\nEND';
const FILE = `-- a script\n\n${DEFINITION};\n`;
const VARIABLES = [
  { category: 'system', name: '::ROWCOUNT', type: 'BIGINT', value: '0' },
  { category: 'local', name: 'S', type: 'NVARCHAR(9)', value: "it's", trimmed: true },
  { category: 'output', name: 'R', type: 'INTEGER', value: null },
  { category: 'local', name: 'T', type: 'table', handle: 7, rowCount: 3 },
  { category: 'local', name: 'EMPTY', type: 'table', handle: 8, rowCount: 0 },
];

type Body = Record<string, any>;

interface Session {
  readonly server: DebuggerStandIn;
  readonly adapter: DebugAdapter;
  readonly events: { readonly event: string; readonly body: Body }[];
  /** Sends a request, and gives the body of the answer. */
  ask(command: string, args?: object): Promise<Body>;
  refused(command: string, args?: object): Promise<string>;
}

interface Options {
  readonly files?: Readonly<Record<string, string>>;
  readonly routines?: Readonly<Record<string, string | null>>;
  readonly frames?: readonly object[];
  readonly saved?: () => { readonly columns: Readonly<Record<string, number>>; readonly rows: readonly (readonly unknown[])[] };
  readonly refuse?: string;
}

async function start({ files = { '/p.sql': FILE }, routines = { P: DEFINITION }, frames, saved, refuse }: Options = {}): Promise<Session> {
  const server = new DebuggerStandIn({
    routines,
    saved,
    reply: ({ command }) =>
      command === refuse ? { status: { code: 3, internalMessage: `refused {${command}}` } } : command === 'backtrace' ? { body: { frames: frames ?? [{ location: server.at('P', 3), scopes: VARIABLES }] } } : undefined,
  });
  const events: { event: string; body: Body }[] = [];
  const answers = new Map<unknown, ProtocolMessage>();
  const adapter = new DebugAdapter(
    {
      open: async () => ({ client: await DebugClient.start(server.connection(), server.connection()), filter: { type: 'CONNECTION_ID', value: '400001' }, most: 1, schemas: [SCHEMA], schema: SCHEMA }),
      textOf: async (path) => files[path] ?? assert.fail(`no file ${path}`),
      filesOf: () => Object.keys(files),
    },
    (message) => (message.type === 'event' ? events.push(message as unknown as { event: string; body: Body }) : answers.set(message.request_seq, message)),
  );
  let seq = 0;
  const send = async (command: string, args?: object): Promise<ProtocolMessage> => {
    const own = ++seq;
    await adapter.handle({ type: 'request', seq: own, command, arguments: args });
    return answers.get(own)!;
  };
  const session: Session = {
    server,
    adapter,
    events,
    ask: async (command, args) => {
      const { success, body, message } = await send(command, args);
      assert.ok(success, String(message));
      return body as Body;
    },
    refused: async (command, args) => {
      const { success, message } = await send(command, args);
      assert.equal(success, false);
      return String(message);
    },
  };
  await session.ask('initialize');
  await session.ask('attach');
  return session;
}

const breakAt = ({ ask }: Session, lines: readonly (number | { line: number; condition: string })[], path = '/p.sql'): Promise<Body[]> =>
  ask('setBreakpoints', { source: { path }, breakpoints: lines.map((line) => (typeof line === 'number' ? { line } : line)) }).then(({ breakpoints }) => breakpoints as Body[]);

/** Stops at the third line of the definition, and gives the innermost frame. */
async function stopped(session: Session): Promise<Body> {
  await session.ask('configurationDone');
  session.server.stop('P', 3);
  await turn();
  return (await session.ask('stackTrace', { threadId: 1 })).stackFrames[0];
}

test('tells VS Code to send the breakpoints, and attaches after them', async () => {
  const session = await start();
  assert.deepEqual(session.events.map(({ event }) => event), ['initialized']);
  await breakAt(session, [5]);
  await session.ask('configurationDone');
  assert.deepEqual(session.server.commands().slice(2), ['setBreakpoints', 'attach']);
  assert.deepEqual(await session.ask('threads'), { threads: [{ id: 1, name: 'Connection 400001' }] });
  await session.adapter.end();
});

test('sets a breakpoint at the line of the definition, and shows that of the file', async () => {
  const session = await start();
  const [answer] = await breakAt(session, [5]);
  assert.deepEqual([answer.verified, answer.line], [false, 5]);
  const [sent] = session.server.requests.pop()!.arguments.breakpoints as Body[];
  assert.deepEqual(sent.location, { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'P' } });
  session.server.tell('onToggleBreakpoints', { breakpoints: [{ handle: answer.id, line: 5, status: 'valid' }] });
  await turn();
  assert.deepEqual(session.events.pop(), { type: 'event', seq: 5, event: 'breakpoint', body: { reason: 'changed', breakpoint: { id: answer.id, verified: true, line: 7 } } });
  await session.adapter.end();
});

test('keeps a state that comes before the answer with the breakpoint', async () => {
  const session = await start();
  const { server } = session;
  const real = server.requests.push.bind(server.requests);
  server.requests.push = (request) => {
    if (request.command === 'setBreakpoints') server.tell('onToggleBreakpoints', { breakpoints: [{ handle: 1, line: 3, status: 'valid' }] });
    return real(request);
  };
  await breakAt(session, [5]);
  await turn();
  assert.deepEqual(session.events.map(({ event, body }) => [event, body.breakpoint?.verified]), [['initialized', undefined], ['breakpoint', true]]);
  await session.adapter.end();
});

test('replaces the breakpoints of a source', async () => {
  const session = await start();
  const [first] = await breakAt(session, [5]);
  await breakAt(session, []);
  const { command, arguments: args } = session.server.requests.pop()!;
  assert.deepEqual([command, args], ['deleteBreakpoints', { handles: [first.id] }]);
  await session.adapter.end();
});

test('says why a line has no breakpoint', async () => {
  const session = await start({ files: { '/p.sql': FILE.replace('r = 2', 'r = 3'), '/none.sql': 'SELECT 1 FROM DUMMY;', '/other.sql': 'CREATE PROCEDURE Q AS BEGIN END' } });
  const reason = async (line: number, path: string): Promise<string> => (await breakAt(session, [line], path))[0].message as string;
  assert.match(await reason(7, '/p.sql'), /The line differs from P in the database/);
  assert.match(await reason(1, '/none.sql'), /no procedure, function or library/);
  assert.match(await reason(1, '/other.sql'), /has no procedure Q/);
  assert.ok(!session.server.commands().includes('setBreakpoints'));
  await session.adapter.end();
});

test('takes the line of the file when the definition may not be read', async () => {
  const session = await start({ routines: { P: null } });
  const [answer] = await breakAt(session, [5]);
  assert.match(answer.message as string, /may not read the definition of P/);
  assert.equal((session.server.requests.pop()!.arguments.breakpoints as Body[])[0].location.line, 5);
  await session.adapter.end();
});

test('sends a condition without the colons of its variables', async () => {
  const session = await start();
  await breakAt(session, [{ line: 5, condition: ' :r = 1 ' }, { line: 7, condition: '  ' }]);
  assert.deepEqual((session.server.requests.pop()!.arguments.breakpoints as Body[]).map(({ attributes }) => attributes.condition), ['r = 1', undefined]);
  assert.equal(conditionOf(`:a = ':b' AND :"c:d" > 1`), `a = ':b' AND "c:d" > 1`);
  await session.adapter.end();
});

test('shows a frame in its file, and another object with its definition', async () => {
  const session = await start({ frames: [{ location: { resourceIdentifier: { namespace: SCHEMA, name: '(DO statement)' } } }, { location: { line: 2, resourceIdentifier: { namespace: SCHEMA, name: 'Q' } } }, { location: { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'P' } } }], routines: { P: DEFINITION, Q: 'CREATE PROCEDURE Q AS\nBEGIN CALL P(r); END' } });
  await stopped(session);
  const { stackFrames, totalFrames } = await session.ask('stackTrace', { threadId: 1 });
  assert.equal(totalFrames, 3);
  assert.deepEqual(stackFrames.map(({ name, line, source }: Body) => [name, line, source?.path, source?.sourceReference]), [['P', 5, '/p.sql', undefined], ['Q', 2, 'DEV.Q.sql', 1], ['(DO statement)', 0, undefined, undefined]]);
  assert.match((await session.ask('source', { sourceReference: 1 })).content as string, /BEGIN CALL P/);
  // a breakpoint in the definition
  await session.ask('setBreakpoints', { source: { path: 'DEV.Q.sql', sourceReference: 1 }, breakpoints: [{ line: 2 }] });
  assert.deepEqual((session.server.requests.pop()!.arguments.breakpoints as Body[])[0].location, { line: 2, resourceIdentifier: { namespace: SCHEMA, name: 'Q' } });
  await session.adapter.end();
});

test('a breakpoint of a definition from an earlier debug session finds its object by the path', async () => {
  const session = await start({ files: {}, routines: { Q: 'CREATE PROCEDURE Q AS BEGIN END', 'a.b::R': 'CREATE PROCEDURE "a.b::R" AS\nBEGIN\nEND' }, frames: [{ location: { line: 1, resourceIdentifier: { namespace: SCHEMA, name: 'Q' } } }] });
  const breakIn = async (path: string): Promise<Body> => (await session.ask('setBreakpoints', { source: { path, sourceReference: 1 }, breakpoints: [{ line: 2 }] })).breakpoints[0];
  assert.match((await breakIn('DEV.GONE.sql')).message as string, /has no DEV\.GONE that you can see/);
  await stopped(session);
  // the reference 1 is now Q
  await breakIn('DEV.a.b::R.sql');
  assert.deepEqual((session.server.requests.pop()!.arguments.breakpoints as Body[])[0].location, { line: 2, resourceIdentifier: { namespace: SCHEMA, name: 'a.b::R' } });
  await session.adapter.end();
});

test('stays in the file at the last line, whose semicolon the definition does not have', async () => {
  const session = await start({ frames: [{ location: { line: 6, resourceIdentifier: { namespace: SCHEMA, name: 'P' } } }] });
  await breakAt(session, [8]);
  assert.equal((session.server.requests.pop()!.arguments.breakpoints as Body[])[0].location.line, 6);
  const { line, source } = await stopped(session);
  assert.deepEqual([line, source.path], [8, '/p.sql']);
  await session.adapter.end();
});

test('follows a file that changes while a call waits', async () => {
  const files = { '/p.sql': FILE };
  const session = await start({ files });
  await breakAt(session, [5]);
  assert.equal((await stopped(session)).line, 5);
  files['/p.sql'] = `-- one more line\n${FILE}`;
  const { line, source } = (await session.ask('stackTrace', { threadId: 1 })).stackFrames[0];
  assert.deepEqual([line, source.path], [6, '/p.sql']);
  await session.adapter.end();
});

test('without the right to read a definition, a frame has the file of its breakpoint or no source', async () => {
  const frames = ['Q', 'P'].map((name) => ({ location: { line: 3, resourceIdentifier: { namespace: SCHEMA, name } } }));
  const session = await start({ routines: { P: null, Q: null }, frames });
  await breakAt(session, [3]);
  await stopped(session);
  const { stackFrames } = await session.ask('stackTrace', { threadId: 1 });
  assert.deepEqual(stackFrames.map(({ name, line, source }: Body) => [name, line, source?.path]), [['P', 3, '/p.sql'], ['Q', 0, undefined]]);
  await session.adapter.end();
});

test('names the member of a library', async () => {
  const session = await start({ frames: [{ functionName: 'M', location: { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'P', type: 'library' } } }] });
  assert.equal((await stopped(session)).name, 'P:M');
  await session.adapter.end();
});

test('shows the definition when the line of the file is another one', async () => {
  const session = await start({ files: { '/p.sql': FILE.replace('r = 1', 'r = 9') } });
  assert.equal((await stopped(session)).source.sourceReference, 1);
  await session.adapter.end();
});

test('shows the variables with their types', async () => {
  const session = await start();
  const { id } = await stopped(session);
  const { scopes } = await session.ask('scopes', { frameId: id });
  const [own, system] = await Promise.all(scopes.map(({ variablesReference }: Body) => session.ask('variables', { variablesReference })));
  assert.deepEqual(own.variables.map(({ name, value }: Body) => [name, value]), [['S', "'it''s'…"], ['R', 'NULL'], ['T', '3 rows'], ['EMPTY', '0 rows']]);
  assert.equal(own.variables[3].variablesReference, 0);
  assert.deepEqual(system.variables.map(({ name, value }: Body) => [name, value]), [['ROWCOUNT', '0']]);
  assert.equal((await session.ask('evaluate', { expression: ':r', frameId: id })).result, 'NULL');
  assert.match(await session.refused('evaluate', { expression: 'r + 1', frameId: id }), /no variable r \+ 1/);
  await session.adapter.end();
});

test('reads the rows of a table variable once, and drops its table', async () => {
  const session = await start({ saved: () => ({ columns: { A: 3, B: 11 }, rows: [[1, 'x'], [null, "it's"]] }) });
  const { id } = await stopped(session);
  const { variablesReference } = await session.ask('evaluate', { expression: 'T', frameId: id });
  const rows = (await session.ask('variables', { variablesReference })).variables as Body[];
  assert.deepEqual(rows.map(({ name, value }) => [name, value]), [['[1]', "A: 1, B: 'x'"], ['[2]', "A: NULL, B: 'it''s'"], ['…', '1 more row']]);
  assert.deepEqual((await session.ask('variables', { variablesReference: rows[0].variablesReference })).variables.map(({ name, value }: Body) => [name, value]), [['A', '1'], ['B', "'x'"]]);
  await session.ask('variables', { variablesReference });
  const { schema, table } = session.server.requests.filter(({ command }) => command === 'saveTable').map(({ arguments: args }) => args.target as Body)[0];
  assert.equal(schema, SCHEMA);
  assert.match(table, /^VSCODE_DEBUG_[0-9A-F]{16}$/);
  assert.deepEqual(session.server.statements, [`SELECT TOP 100 * FROM "${SCHEMA}"."${table}"`, `DROP TABLE "${SCHEMA}"."${table}"`]);
  await session.adapter.end();
});

test('drops the table also when its rows cannot be read', async () => {
  const session = await start({ saved: () => assert.fail('no rows') });
  const { id } = await stopped(session);
  const { variablesReference } = await session.ask('evaluate', { expression: 'T', frameId: id });
  assert.match(await session.refused('variables', { variablesReference }), /no rows/);
  assert.match(session.server.statements.pop()!, /^DROP TABLE/);
  await session.adapter.end();
});

test('shows the cells of a table variable by their types', async () => {
  const text = (value: string, complete = true) => ({ start: Buffer.from(value), complete, read: () => assert.fail('only the start is needed') });
  const cells: Readonly<Record<string, readonly [type: number, value: unknown, shown: string]>> = {
    AMOUNT: [5, '1.50', '1.50'],
    DAY: [14, '2027-01-01', "'2027-01-01'"],
    IS_OPEN: [28, true, 'TRUE'],
    RAW: [13, Buffer.from([0, 255]), "X'00FF'"],
    NOTE: [26, text('é'), "'é'"],
    LONG: [26, text('abc', false), "'abc'…"],
    FILE: [27, text('a'), "X'61'"],
    WIDE: [11, 'x'.repeat(2000), `'${'x'.repeat(1024)}'…`],
  };
  const session = await start({ saved: () => ({ columns: Object.fromEntries(Object.entries(cells).map(([name, [type]]) => [name, type])), rows: [Object.values(cells).map(([, value]) => value)] }) });
  const { id } = await stopped(session);
  const { variablesReference } = await session.ask('evaluate', { expression: 'T', frameId: id });
  const [row] = (await session.ask('variables', { variablesReference })).variables as Body[];
  const shown = (await session.ask('variables', { variablesReference: row.variablesReference })).variables as Body[];
  assert.deepEqual(shown.map(({ name, value }) => [name, value]), Object.entries(cells).map(([name, [, , wanted]]) => [name, wanted]));
  await session.adapter.end();
});

test('shows arrays, dates, binary values and variables of a row type', async () => {
  const scopes = [
    { category: 'local', name: 'A', type: 'array', handle: 9, rowCount: 2 },
    { category: 'local', name: 'NONE', type: 'array', handle: 10, rowCount: 0 },
    { category: 'local', name: 'RW', type: '<STRUCTURED TYPE>', value: 'not supported' },
    { category: 'local', name: 'DAY', type: 'DAYDATE', value: '2027-01-01' },
    { category: 'local', name: 'RAW', type: 'VARBINARY(10)', value: '00FF' },
    { category: 'local', name: 'IS_OPEN', type: 'BOOLEAN', value: 'true' },
    { category: 'local', name: 'CUT', type: 'NVARCHAR(50)', value: 'a\ud83d', trimmed: true },
  ];
  const session = await start({ frames: [{ location: { line: 3, resourceIdentifier: { namespace: SCHEMA, name: 'P' } }, scopes }], saved: () => ({ columns: { column: 3 }, rows: [[7], [null]] }) });
  const { id } = await stopped(session);
  const [{ variablesReference }] = (await session.ask('scopes', { frameId: id })).scopes;
  const { variables } = await session.ask('variables', { variablesReference });
  assert.deepEqual(variables.map(({ name, value }: Body) => [name, value]), [['A', '2 elements'], ['NONE', '0 elements'], ['RW', '(not shown by the database)'], ['DAY', "'2027-01-01'"], ['RAW', "X'00FF'"], ['IS_OPEN', 'TRUE'], ['CUT', "'a'…"]]);
  assert.deepEqual((await session.ask('variables', { variablesReference: variables[0].variablesReference })).variables.map(({ name, value }: Body) => [name, value]), [['[1]', '7'], ['[2]', 'NULL']]);
  await session.adapter.end();
});

test('a call that is cancelled while it waits goes on for VS Code', async () => {
  const session = await start();
  await stopped(session);
  session.server.tell('onExecutionEnd', {}, CONTEXT);
  await turn();
  const { event, body } = session.events.pop()!;
  assert.deepEqual({ event, body }, { event: 'continued', body: { threadId: 1, allThreadsContinued: false } });
  assert.match(await session.refused('next', { threadId: 1 }), /does not wait/);
  // the end of a call that did not wait says nothing
  session.server.tell('onExecutionEnd', {}, CONTEXT);
  await turn();
  assert.ok(session.events.every(({ event: name }) => name !== 'continued'));
  await session.adapter.end();
});

test('goes on and steps, and forgets the variables', async () => {
  const session = await start();
  const { id } = await stopped(session);
  const { scopes } = await session.ask('scopes', { frameId: id });
  for (const [command, action] of [['next', 'next'], ['stepIn', 'in'], ['stepOut', 'out'], ['continue', undefined]] as const) {
    await session.ask(command, { threadId: 1 });
    const { arguments: args, contextId } = session.server.requests.pop()!;
    assert.deepEqual([args.stepAction, contextId], [action, CONTEXT]);
    assert.match(await session.refused(command, { threadId: 1 }), /does not wait/);
    session.server.stop('P', 3, 'stepOver');
    await turn();
    assert.equal(session.events.pop()?.body.reason, 'step');
  }
  assert.deepEqual(await session.ask('variables', { variablesReference: scopes[0].variablesReference }), { variables: [] });
  await session.adapter.end();
});

test('still waits when the database refuses a step', async () => {
  const session = await start({ refuse: 'continue' });
  await stopped(session);
  assert.match(await session.refused('next', { threadId: 1 }), /refused/);
  assert.equal((await session.ask('stackTrace', { threadId: 1 })).totalFrames, 1);
  await session.adapter.end();
});

test('shows sessions that come and go', async () => {
  const session = await start();
  await session.ask('configurationDone');
  session.server.tell('onAttach', { connectionId: '400002' }, 'server:1:400002:2');
  await turn();
  assert.equal((await session.ask('threads')).threads.length, 2);
  session.server.tell('onDetach', {}, 'server:1:400002:2');
  await turn();
  assert.equal((await session.ask('threads')).threads.length, 1);
  assert.deepEqual(session.events.map(({ event, body }) => [event, body.reason]).slice(1), [['thread', 'started'], ['thread', 'started'], ['thread', 'exited']]);
  await session.adapter.end();
});

test('shows a warning of the database', async () => {
  const session = await start();
  session.server.tell('onWarning', { value: { code: 220, message: 'The procedure changed.' } });
  await turn();
  assert.deepEqual(session.events.pop()?.body, { category: 'important', output: 'The procedure changed.\n' });
  await session.adapter.end();
});

test('ends with VS Code, with the database, and when it may not attach', async () => {
  const mine = await start();
  await mine.ask('disconnect');
  assert.equal(mine.server.commands().pop(), 'term');
  const theirs = await start();
  await turn();
  theirs.server.lose();
  await turn();
  assert.deepEqual(theirs.events.find(({ event }) => event === 'output')?.body, { category: 'important', output: 'Connection closed\n' });
  const refused = await start({ refuse: 'attach' });
  assert.match(await refused.refused('configurationDone'), /refused/);
  for (const { events, server } of [mine, theirs, refused]) {
    assert.equal(events.filter(({ event }) => event === 'terminated').length, 1);
    assert.equal(server.closed, 2);
  }
  assert.match(await mine.refused('pause', { threadId: 1 }), /does not support pause/);
});

test('a start that the user declines is no error to show', async () => {
  const sent: ProtocolMessage[] = [];
  const adapter = new DebugAdapter({ open: async () => undefined, textOf: async () => '', filesOf: () => [] }, (message) => sent.push(message));
  await adapter.handle({ type: 'request', seq: 1, command: 'attach', arguments: {} });
  const [{ success, body }] = sent.filter(({ type }) => type === 'response');
  assert.deepEqual([success, (body as Body).error.showUser], [false, false]);
});
