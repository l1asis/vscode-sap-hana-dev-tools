/** The protocol of the database debugger (`docs/specs/connectivity/sqlscript-debugger.md` §1). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DebugClient, type DebugEvent } from '../src/connectivity/debug-client';
import { CONTEXT, DebuggerStandIn, type DebugRequest, type Reply } from './helpers/debugger-stand-in';

const turn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));
const started = async (server: DebuggerStandIn): Promise<{ readonly client: DebugClient; readonly events: DebugEvent[] }> => {
  const client = await DebugClient.start(server.connection(), server.connection());
  const events: DebugEvent[] = [];
  client.listenWith((event) => events.push(event));
  return { client, events };
};
const replying = (command: string, reply: Reply): DebuggerStandIn => new DebuggerStandIn({ reply: (request: DebugRequest) => (request.command === command ? reply : undefined) });

test('starts a session with two connections', async () => {
  const server = new DebuggerStandIn();
  const { client } = await started(server);
  assert.deepEqual(server.requests.map(({ arguments: args }) => args), [{ clientVersion: 11 }, { clientVersion: 11, sessionId: 'server:1', connectionType: 'event' }]);
  await client.end();
  assert.equal(server.commands().pop(), 'term');
  assert.equal(server.closed, 2);
});

test('asks for an older version when the server does not take the newest', async () => {
  const server = new DebuggerStandIn({ newest: 7 });
  const { client } = await started(server);
  assert.equal(server.requests.pop()?.arguments.clientVersion, 7);
  await client.end();
});

test('closes both connections when it cannot start', async () => {
  const server = new DebuggerStandIn({ newest: 5 });
  await assert.rejects(DebugClient.start(server.connection(), server.connection()), /unknown version/);
  assert.equal(server.closed, 2);
});

test('reports an answer of another interface', async () => {
  const server = new DebuggerStandIn();
  const other = { ...server.connection(), call: async () => ({ output: { OUTPUT: 'what?' }, tables: [] }) };
  await assert.rejects(DebugClient.start(other, server.connection()), /did not answer as expected/);
});

test('reads the events', async () => {
  const server = new DebuggerStandIn();
  const { client, events } = await started(server);
  server.tell('onToggleBreakpoints', { breakpoints: [{ handle: 1, line: 4, status: 'valid', code: 0 }, { handle: 2, line: 1, status: 'invalid', code: 101, message: 'no variable' }] });
  server.tell('onCompileForDebugStart', { handles: [1] });
  server.tell('onAttach', { connectionId: '400002' }, 'c2');
  server.stop('P', 4, 'breakpoint', 1);
  server.tell('onWarning', { value: { code: 220, message: 'changed' } });
  server.tell('onExecutionEnd', { location: server.at('P') }, CONTEXT);
  server.tell('onDetach', {}, 'c2');
  await turn();
  assert.deepEqual(events, [
    { type: 'breakpoints', breakpoints: [{ handle: 1, status: 'valid', line: 4 }, { handle: 2, status: 'invalid', line: 1, message: 'no variable' }] },
    { type: 'attached', context: { id: 'c2', connectionId: '400002' } },
    { type: 'stopped', contextId: CONTEXT, cause: 'breakpoint', handle: 1 },
    { type: 'warning', message: 'changed' },
    { type: 'finished', contextId: CONTEXT },
    { type: 'detached', contextId: 'c2' },
  ]);
  await client.end();
});

test('tells the end once, with a reason when nobody asked for it', async () => {
  for (const [end, pattern] of [[(s: DebuggerStandIn) => s.tell('onSessionEnd'), /ended the debug session/], [(s: DebuggerStandIn) => s.lose(), /Connection closed/]] as const) {
    const server = new DebuggerStandIn();
    const { client, events } = await started(server);
    let ends = 0;
    client.onEnd(() => ends++);
    await turn();
    end(server);
    await turn();
    const [event, ...more] = events;
    assert.ok(event.type === 'ended');
    assert.match(String(event.error?.message), pattern);
    await client.end();
    assert.deepEqual([more.length, ends, server.closed], [0, 1, 2]);
  }
});

test('sends breakpoints with their condition, and reads their states', async () => {
  const server = new DebuggerStandIn();
  const { client } = await started(server);
  const object = { namespace: 'DEV', name: 'P' };
  assert.deepEqual(await client.setBreakpoints([{ handle: 1, object, line: 3 }, { handle: 2, object, line: 4, condition: 'i = 1' }]), [{ handle: 1, status: 'pending', line: 3 }, { handle: 2, status: 'pending', line: 4 }]);
  const sent = server.requests.pop()!.arguments.breakpoints as Record<string, unknown>[];
  assert.deepEqual(sent.map(({ attributes }) => attributes), [{}, { condition: 'i = 1', conditionType: 'isTrue' }]);
  const before = server.requests.length;
  assert.deepEqual(await client.setBreakpoints([]), []);
  await client.deleteBreakpoints([]);
  assert.equal(server.requests.length, before);
  await client.end();
});

test('gives the reason of a session that may not be debugged', async () => {
  const { client } = await started(replying('attach', { status: { code: 1 }, body: { contexts: [{ id: null, connectionId: '-1', status: { code: 55, message: 'not authorized' } }] } }));
  await assert.rejects(client.attach({ type: 'USER_NAME', value: 'OTHER' }, 10), { name: 'DebugError', code: 55, message: 'not authorized' });
  await client.end();
});

test('reads the frames, the innermost first', async () => {
  const server = new DebuggerStandIn({
    reply: ({ command }) =>
      command === 'backtrace'
        ? { body: { frames: [
            { location: { resourceIdentifier: { namespace: 'DEV', name: 'OUTER' } }, scopes: [] },
            { location: { line: 3, resourceIdentifier: { namespace: 'DEV', name: 'P' } }, scopes: [
              { category: 'local', name: 'I', type: 'INTEGER', value: '1', trimmed: false },
              { category: 'output', name: 'R', type: 'NVARCHAR(9)', value: null, trimmed: true },
              { category: 'local', name: 'T', type: 'table', handle: 2000001, rowCount: 5 },
            ] },
          ] } }
        : undefined,
  });
  const { client } = await started(server);
  assert.deepEqual(await client.frames(CONTEXT), [
    { location: { object: { namespace: 'DEV', name: 'P' }, line: 3 }, variables: [
      { kind: 'scalar', category: 'local', name: 'I', type: 'INTEGER', value: '1', isCut: false },
      { kind: 'scalar', category: 'output', name: 'R', type: 'NVARCHAR(9)', value: null, isCut: true },
      { kind: 'table', category: 'local', name: 'T', handle: 2000001, rows: 5 },
    ] },
    { location: { object: { namespace: 'DEV', name: 'OUTER' }, line: undefined }, variables: [] },
  ]);
  assert.equal(server.requests.pop()?.contextId, CONTEXT);
  await client.resume(CONTEXT, 'in');
  assert.deepEqual(server.requests.pop()?.arguments, { stepAction: 'in' });
  await client.end();
});
