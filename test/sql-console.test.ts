/** The session of an SQL console against a stand-in for the driver. Spec: docs/specs/connectivity/sql-console.md §2 – §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openSession, type HdbClient } from '../src/connectivity/hdb-driver';
import { selectedStatements } from '../src/connectivity/run-statements';
import { gapAfter, KeptTexts, SqlConsole, type ConsoleHost } from '../src/connectivity/sql-console';
import { SqlRun, type RunHost } from '../src/connectivity/sql-run';
import { fakeResult, hdbClient, type RunStandIn, type SessionStandIn } from './helpers/hdb-client';

const RUN: RunHost = { ask: async () => assert.fail('asked for values'), confirm: async () => true, changed: () => undefined };
const never = (): Promise<never> => new Promise(() => undefined);
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

interface Own {
  readonly sql: SqlConsole;
  /** The sessions in the order of their logins, also those that cancelled a statement. */
  readonly sessions: SessionStandIn[];
  /** What the console told its host. */
  readonly told: string[];
  readonly run: (text: string) => Promise<SqlRun>;
}

function consoleWith(execute: RunStandIn['execute'] = async () => [1], own: Partial<ConsoleHost> = {}, limits = { idle: 60_000, cancel: 100, offer: 60_000 }): Own {
  const sessions: SessionStandIn[] = [];
  const told: string[] = [];
  const createClient = hdbClient({ runs: { execute }, sessions });
  const open = async () => openSession(createClient({ user: 'TESTER', password: 'x', host: 'unit.test', port: 30015 }) as HdbClient);
  const sql = new SqlConsole({ open, openSecond: open, mayEnd: async (reason) => assert.fail(`could not cancel: ${String(reason)}`), offerEnd: async () => assert.fail('offered to end the session'), changed: () => undefined, lost: (hadChanges) => void told.push(hadChanges ? 'lost with changes' : 'lost'), ...own }, limits);
  const run = async (text: string): Promise<SqlRun> => {
    const started = new SqlRun(sql.forRun(), selectedStatements(text), RUN);
    await started.start();
    return started;
  };
  return { sql, sessions, told, run };
}
const states = (run: SqlRun): string[] => run.reports.map(({ state }) => state);

test('console: all runs use one session, and two consoles share none', async () => {
  const one = consoleWith(async () => [fakeResult(['A'], 5000, (i) => [String(i)])]);
  assert.equal(one.sql.state, 'new');
  assert.deepEqual(await Promise.all([one.sql.connect(), one.sql.connect()]), [true, true]);
  assert.deepEqual([one.sql.state, one.sql.schema], ['open', 'TESTER']);
  const first = await one.run('SELECT A FROM #T');
  assert.equal(first.open, true);
  // the next run frees the result, and the session goes on
  await first.close();
  await first.loadMore(0);
  assert.equal(first.results[0].rows.length, 1000);
  await one.run('SELECT A FROM #T');
  const two = consoleWith();
  await two.sql.connect();
  assert.deepEqual([one.sessions.length, one.sessions[0].sent.length, one.sessions[0].isClosed], [1, 2, false]);
  assert.notEqual(one.sessions[0].id, two.sessions[0].id);
  await Promise.all([one.sql.close(), two.sql.close()]);
  assert.deepEqual([one.sql.state, one.sessions[0].isClosed, one.told], ['new', true, []]);
});

test('console: a login that the user leaves, and one that fails, open nothing', async () => {
  const left = consoleWith(undefined, { open: async () => undefined });
  assert.deepEqual([await left.sql.connect(), left.sql.state], [false, 'new']);
  let isFirst = true;
  const retried = consoleWith(undefined, { open: async () => (isFirst ? ((isFirst = false), Promise.reject(new Error('refused'))) : undefined) });
  await assert.rejects(retried.sql.connect(), /refused/);
  assert.equal(await retried.sql.connect(), false);
  await assert.rejects(retried.sql.endTransaction('COMMIT'), /no session/);
});

test('console: closed during the login, it gets no session, and the next one has a login of its own', async () => {
  const logins: (() => void)[] = [];
  const sessions: SessionStandIn[] = [];
  const createClient = hdbClient({ runs: { execute: async () => [1], login: () => new Promise((resolve) => void logins.push(resolve)) }, sessions });
  const { sql, told } = consoleWith(undefined, { open: async () => openSession(createClient({ user: 'TESTER', password: 'x', host: 'unit.test', port: 30015 }) as HdbClient) });
  const first = sql.connect();
  await pause(5);
  await sql.close();
  const second = sql.connect();
  await pause(5);
  logins.reverse().forEach((login) => login());
  assert.deepEqual(await Promise.all([first, second, sql.connect()]), [false, true, true]);
  assert.deepEqual([sql.state, sessions.map(({ isClosed }) => isClosed), told], ['open', [false, true], []]);
  await sql.close();
  assert.equal(sessions[0].isClosed, true);
});

test('console: a network that does not answer holds up neither its end nor the next statement', async () => {
  let asked = 0;
  const createClient = hdbClient({ runs: { execute: async (text) => (text.startsWith('SELECT') ? [{ ...fakeResult(['A'], 5000, () => ['1']), close: () => void asked++ }] : [1]) } });
  const client = createClient({ user: 'TESTER', password: 'x', host: 'unit.test', port: 30015 }) as HdbClient & { disconnect: unknown };
  client.disconnect = () => void asked++;
  const { sql, run } = consoleWith(undefined, { open: async () => openSession(client) });
  await sql.connect();
  const read = await run('SELECT A FROM T');
  await read.close();
  assert.deepEqual([states(await run('DELETE FROM T')), asked], [['done'], 1]);
  const start = Date.now();
  await sql.close();
  assert.ok(asked === 2 && Date.now() - start < 8000, `${Date.now() - start} ms`);
});

test('transaction: changes stay open until a commit or a rollback, by the button or as a statement', async () => {
  const { sql, sessions, run } = consoleWith(async (text) => (text.startsWith('SELECT') ? [fakeResult(['A'], 1, () => ['1'])] : [1]));
  await sql.connect();
  await run('INSERT INTO T SELECT 1 FROM U');
  assert.deepEqual([sql.autoCommit, sql.hasChanges], [true, false]);
  sql.setAutoCommit(false);
  await run('SELECT A FROM T');
  assert.equal(sql.hasChanges, false);
  for (const end of ['COMMIT', 'ROLLBACK'] as const) {
    await run('UPDATE T SET A = 1');
    assert.equal(sql.hasChanges, true);
    // it would commit them
    assert.throws(() => sql.setAutoCommit(true), /commit the changes or roll them back first/);
    await sql.endTransaction(end);
    assert.deepEqual([sql.hasChanges, sessions[0].sent.at(-1)], [false, end]);
  }
  await run('UPDATE T SET A = 1; COMMIT');
  assert.equal(sql.hasChanges, false);
  sql.setAutoCommit(true);
  assert.equal(sql.autoCommit, true);
  await sql.close();
});

test('transaction: a failing statement leaves the changes before it open', async () => {
  const { sql, run } = consoleWith(async (text) => (text.startsWith('DROP') ? Promise.reject(Object.assign(new Error('invalid table name'), { code: 259 })) : [1]));
  await sql.connect();
  sql.setAutoCommit(false);
  assert.deepEqual(states(await run('INSERT INTO T SELECT 1 FROM U; DROP TABLE NOPE')), ['done', 'failed']);
  assert.equal(sql.hasChanges, true);
  await sql.endTransaction('ROLLBACK');
  await sql.close();
});

test('lost: the session says so at once, keeps its mode, and only the user opens another one', async () => {
  const { sql, sessions, told, run } = consoleWith();
  await sql.connect();
  sql.setAutoCommit(false);
  await run('INSERT INTO T SELECT 1 FROM U');
  sessions[0].end();
  assert.deepEqual([sql.state, sql.schema, sql.hasChanges, told], ['lost', undefined, false, ['lost with changes']]);
  // nothing runs without a session, and nothing opens one
  const failed = await run('SELECT 1 FROM T');
  assert.deepEqual([states(failed), failed.reports[0].error?.message, sessions.length], [['failed'], 'the console has no session.', 1]);
  await sql.refresh();
  await sql.connect();
  assert.deepEqual([sql.state, sql.autoCommit, sessions.length, sessions[1].sent], ['open', false, 2, []]);
  await sql.close();
});

test('lost: a statement that runs fails, and is not sent again', async () => {
  const { sql, sessions, told, run } = consoleWith(never);
  await sql.connect();
  const running = run('CALL SLOW()');
  await pause(5);
  sessions[0].end();
  assert.deepEqual(states(await running), ['failed']);
  assert.deepEqual([sql.state, sessions.length, sessions[0].sent, told], ['lost', 1, ['CALL SLOW()'], ['lost']]);
});

test('cancel: a second session ends only the statement', async () => {
  const { sql, sessions, run } = consoleWith(async (text) => (text.startsWith('CALL') ? never() : [1]));
  await sql.connect();
  sql.setAutoCommit(false);
  await run('INSERT INTO T SELECT 1 FROM U');
  const running = new SqlRun(sql.forRun(), selectedStatements('CALL SLOW(); DELETE FROM T'), RUN);
  const over = running.start();
  await pause(5);
  // also when the user asks twice
  await Promise.all([running.cancel(), running.cancel()]);
  await over;
  assert.deepEqual(states(running), ['cancelled', 'skipped']);
  assert.deepEqual([sql.state, sessions[0].isClosed, sessions.length], ['open', false, 2]);
  assert.deepEqual([sessions[1].sent, sessions[1].isClosed], [[`ALTER SYSTEM CANCEL SESSION '${sessions[0].id}'`], true]);
  assert.deepEqual(states(await run('DELETE FROM T')), ['done']);
  await sql.close();
});

test('cancel: the rows of a query that ends by itself at the same moment are not shown', async () => {
  let answer: (result: unknown[]) => void = () => undefined;
  const { sql } = consoleWith(() => new Promise((resolve) => (answer = resolve)), { openSecond: async () => ({ query: async () => (answer([fakeResult(['N'], 1, () => ['1002'])]), []), call: never, close: async () => undefined }) });
  await sql.connect();
  const run = new SqlRun(sql.forRun(), selectedStatements('SELECT COUNT(*) AS N FROM BIG; DELETE FROM T'), RUN);
  const over = run.start();
  await pause(5);
  await run.cancel();
  await over;
  assert.deepEqual([states(run), run.results.length, sql.state], [['cancelled', 'skipped'], 0, 'open']);
  await sql.close();
});

test('cancel: a change that was done before the request arrived counts as done', async () => {
  let answer: (result: unknown[]) => void = () => undefined;
  const { sql } = consoleWith(() => new Promise((resolve) => (answer = resolve)), { openSecond: async () => ({ query: async () => (answer([7]), []), call: never, close: async () => undefined }) });
  await sql.connect();
  const run = new SqlRun(sql.forRun(), selectedStatements('DELETE FROM T; DELETE FROM U'), RUN);
  const over = run.start();
  await pause(5);
  await run.cancel();
  await over;
  assert.deepEqual([states(run), run.reports[0].affected], [['done', 'skipped'], 7]);
  await sql.close();
});

test('cancel: nothing else is sent until the request is answered', async () => {
  // it would end the next statement
  let end: (result: unknown[]) => void = () => undefined;
  let answer: (rows: []) => void = () => undefined;
  const { sql, sessions } = consoleWith((text) => (text.startsWith('CALL') ? new Promise((resolve) => (end = resolve)) : Promise.resolve([1])), { openSecond: async () => ({ query: () => new Promise((resolve) => (answer = resolve)), call: never, close: async () => undefined }) });
  await sql.connect();
  const run = new SqlRun(sql.forRun(), selectedStatements('CALL SLOW()'), RUN);
  const over = run.start();
  await pause(5);
  const cancelled = run.cancel();
  await pause(5);
  end([]);
  await over;
  assert.deepEqual(states(run), ['cancelled']);
  const next = new SqlRun(sql.forRun(), selectedStatements('DELETE FROM T'), RUN);
  const nextOver = next.start();
  const committed = sql.endTransaction('COMMIT');
  await pause(5);
  assert.deepEqual(sessions[0].sent, ['CALL SLOW()']);
  answer([]);
  await Promise.all([cancelled, nextOver, committed]);
  assert.deepEqual([states(next), sessions[0].sent.length], [['done'], 3]);
  await sql.close();
});

test('cancel: a statement that still waits for the request before it is not sent', async () => {
  let answer: (rows: []) => void = () => undefined;
  const { sql, sessions, run } = consoleWith((text) => (text.startsWith('CALL') ? pause(10).then(() => []) : Promise.resolve([1])), { openSecond: async () => ({ query: () => new Promise((resolve) => (answer = resolve)), call: never, close: async () => undefined }) });
  await sql.connect();
  const first = new SqlRun(sql.forRun(), selectedStatements('CALL SLOW()'), RUN);
  const firstOver = first.start();
  await pause(5);
  const cancelled = first.cancel();
  await firstOver;
  const second = new SqlRun(sql.forRun(), selectedStatements('DELETE FROM T; DELETE FROM U'), RUN);
  const secondOver = second.start();
  await pause(5);
  const again = second.cancel();
  answer([]);
  await Promise.all([cancelled, again, secondOver]);
  assert.deepEqual([states(second), sessions[0].sent], [['cancelled', 'skipped'], ['CALL SLOW()']]);
  assert.deepEqual(states(await run('DELETE FROM T')), ['done']);
  await sql.close();
});

test('cancel: it is sent again, and then the user decides about the session', async () => {
  const reasons: string[] = [];
  let sent = 0;
  let mayEnd = false;
  const { sql, told } = consoleWith(
    never,
    {
      openSecond: async () => ({ query: async () => (sent++, []), call: never, close: async () => undefined }),
      mayEnd: async (reason) => (reasons.push((reason as Error).message), mayEnd),
    },
    { idle: 60_000, cancel: 10, offer: 60_000 },
  );
  await sql.connect();
  const run = new SqlRun(sql.forRun(), selectedStatements('CALL SLOW()'), RUN);
  const over = run.start();
  await pause(5);
  await run.cancel();
  assert.deepEqual([sent, reasons, sql.state, run.running], [5, ['the database did not end it.'], 'open', true]);
  mayEnd = true;
  await run.cancel();
  await over;
  assert.deepEqual([states(run), sql.state, told], [['cancelled'], 'lost', ['lost']]);
});

test('cancel: while the database answers nobody, the user can end the session, and is asked again on request', async () => {
  let offers = 0;
  let isWanted = false;
  const { sql, told, run } = consoleWith((text) => (text.startsWith('CALL') ? never() : Promise.resolve([1])), { openSecond: never, offerEnd: async () => (offers++, isWanted) }, { idle: 60_000, cancel: 10, offer: 20 });
  await sql.connect();
  const slow = new SqlRun(sql.forRun(), selectedStatements('CALL SLOW()'), RUN);
  const over = slow.start();
  await pause(5);
  const cancelled = slow.cancel();
  void slow.cancel();
  assert.equal(offers, 0);
  await pause(60);
  // the user goes on waiting
  assert.deepEqual([offers, sql.state, slow.running], [1, 'open', true]);
  isWanted = true;
  void slow.cancel();
  await Promise.all([cancelled, over]);
  assert.deepEqual([offers, states(slow), sql.state, told], [2, ['cancelled'], 'lost', ['lost']]);
  // the request that still waits for its login holds nothing up
  await sql.connect();
  assert.deepEqual(states(await run('DELETE FROM T')), ['done']);
  await sql.close();
});

test('cancel: a late answer does not end the session under the next statement', async () => {
  let answer: (isWanted: boolean) => void = () => undefined;
  let end: (result: unknown[]) => void = () => undefined;
  const { sql, told } = consoleWith(() => new Promise((resolve) => (end = resolve)), { openSecond: async () => ({ query: async () => [], call: never, close: async () => undefined }), offerEnd: () => new Promise((resolve) => (answer = resolve)) }, { idle: 60_000, cancel: 1000, offer: 10 });
  await sql.connect();
  const first = new SqlRun(sql.forRun(), selectedStatements('DELETE FROM T'), RUN);
  const firstOver = first.start();
  await pause(5);
  const cancelled = first.cancel();
  await pause(30);
  end([1]);
  await Promise.all([firstOver, cancelled]);
  const second = new SqlRun(sql.forRun(), selectedStatements('DELETE FROM U'), RUN);
  const secondOver = second.start();
  await pause(5);
  answer(true);
  await pause(5);
  assert.deepEqual([sql.state, second.running, told], ['open', true, []]);
  end([1]);
  await secondOver;
  assert.deepEqual(states(second), ['done']);
  await sql.close();
});

test('idle: a session that nobody uses is closed, but not one that runs or has changes', async () => {
  const limits = { idle: 30, cancel: 10, offer: 60_000 };
  const alive = setInterval(() => undefined, 1000);
  try {
    const unused = consoleWith(undefined, {}, limits);
    await unused.sql.connect();
    const changed = consoleWith(undefined, {}, limits);
    await changed.sql.connect();
    changed.sql.setAutoCommit(false);
    await changed.run('INSERT INTO T SELECT 1 FROM U');
    const busy = consoleWith(never, {}, limits);
    await busy.sql.connect();
    void busy.run('CALL SLOW()');
    await pause(150);
    assert.deepEqual([unused, changed, busy].map(({ sql, told }) => [sql.state, told.length]), [['lost', 1], ['open', 0], ['open', 0]]);
    assert.equal(unused.sessions[0].isClosed, true);
    await changed.sql.endTransaction('COMMIT');
    await pause(150);
    assert.equal(changed.sql.state, 'lost');
    await busy.sql.close();
  } finally {
    clearInterval(alive);
  }
});

/** Numbers between 0 and 1, the same for the same `seed`. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

test('console: no order of runs, requests to cancel, commits and ends breaks its rules', async () => {
  const texts = ['SELECT 1 FROM T', 'DELETE FROM T', 'CALL P()', 'DELETE FROM T; SELECT 1 FROM T; UPDATE T SET A = 1', 'DROP TABLE NOPE'];
  await Promise.all(
    Array.from({ length: 150 }, async (_, seed) => {
      const random = randomFrom(seed);
      const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
      const wait = (): Promise<void> => pause(random() * 6);
      const cancelledByNobody: string[] = [];
      const { sql, sessions } = consoleWith(
        async (text) => {
          await wait();
          if (text.startsWith('DROP')) throw Object.assign(new Error('invalid table name'), { code: 259 });
          return text.startsWith('SELECT') ? [fakeResult(['A'], 2500, () => ['1'])] : [1];
        },
        { mayEnd: async () => random() < 0.5, offerEnd: async () => (await wait(), random() < 0.5) },
        { idle: 60_000, cancel: 20, offer: 2 },
      );
      let isCancelled = false;
      let current: SqlRun | undefined;
      let over: Promise<void> = Promise.resolve();
      const steps = {
        run: async () => {
          // as the editor does: the last run ends first
          await over;
          await current?.close();
          if (!(await sql.connect())) return;
          isCancelled = false;
          const run = (current = new SqlRun(sql.forRun(), selectedStatements(pick(texts)), RUN));
          over = run.start().then(() => {
            if (!isCancelled && run.reports.some(({ error }) => error?.code === 139)) cancelledByNobody.push(run.reports[0].statement.text);
          });
        },
        cancel: async () => {
          isCancelled = current?.running ?? false;
          void current?.cancel();
        },
        more: async () => void current?.loadMore(0),
        lose: async () => sessions.filter(({ isClosed }) => !isClosed).forEach((session) => void (random() < 0.3 && session.end())),
        commit: async () => void sql.endTransaction(pick(['COMMIT', 'ROLLBACK'] as const)).catch(() => undefined),
        mode: async () => {
          if (!current?.running && !sql.hasChanges) sql.setAutoCommit(!sql.autoCommit);
        },
        close: async () => void sql.close(),
        wait,
      };
      for (let i = 0; i < 25; i++) {
        await steps[pick(['run', 'run', 'run', 'cancel', 'more', 'lose', 'commit', 'mode', 'close', 'wait', 'wait'] as const)]();
        if (sql.state !== 'open') assert.deepEqual([sql.hasChanges, sql.schema], [false, undefined]);
      }
      // everything comes to an end
      await over;
      await sql.close();
      await pause(30);
      assert.deepEqual([current?.running ?? false, sessions.filter(({ isClosed }) => !isClosed).length, cancelledByNobody, sql.state], [false, 0, [], 'new'], `seed ${seed}`);
    }),
  );
});

test('schema: read again after a run', async () => {
  const { sql, sessions } = consoleWith();
  await sql.connect();
  sessions[0].schema = 'SALES';
  await sql.refresh();
  assert.equal(sql.schema, 'SALES');
  await sql.close();
});

test('history: the newest first, each text once, without what did not run', async () => {
  const { sql, run } = consoleWith(async (text) => (text.startsWith('DROP') ? Promise.reject(new Error('no')) : [1]));
  await sql.connect();
  const at = new Date(2026, 0, 1);
  sql.remember((await run('DELETE FROM A; DELETE FROM B; DROP TABLE C; DELETE FROM D')).reports, at);
  sql.remember((await run('DELETE FROM A')).reports);
  assert.deepEqual(sql.history.map(({ text, state }) => [text, state]), [['DELETE FROM A', 'done'], ['DROP TABLE C', 'failed'], ['DELETE FROM B', 'done']]);
  assert.equal(sql.history[1].at, at);
  sql.remember((await run(Array.from({ length: 250 }, (_, i) => `DELETE FROM T${i}`).join(';'))).reports);
  assert.deepEqual([sql.history.length, sql.history[0].text], [200, 'DELETE FROM T249']);
  // it is there as long as the console, not as long as the session
  await sql.close();
  assert.equal(sql.history.length, 200);
});

test('history: a statement at the end is separated from the one before', () => {
  const cases: [string, string][] = [
    ['', ''],
    [' \n', ''],
    ['SELECT 1 FROM T;', '\n\n'],
    ['SELECT 1 FROM T', ';\n\n'],
    ['SELECT 1 FROM T; -- one', '\n\n'],
    ['SELECT 1 FROM T -- one;', '\n;\n\n'],
    ['SELECT 1 FROM T /* one */', '\n;\n\n'],
    ['-- only a comment', '\n\n'],
    ["SELECT ';' FROM T WHERE A = ';'", ';\n\n'],
  ];
  for (const [text, gap] of cases) assert.equal(gapAfter(text), gap, text);
});

test('texts: stored only while the setting is on', () => {
  const stored = new Map<string, unknown>();
  let isOn = false;
  const texts = new KeptTexts({ get: <T>(key: string, fallback: T) => (stored.get(key) as T | undefined) ?? fallback, update: async (key, value) => void (value === undefined ? stored.delete(key) : stored.set(key, value)) }, () => isOn);
  texts.set('one', 'SELECT 1 FROM T');
  texts.replace([['one', 'SELECT 1 FROM T']]);
  assert.equal(stored.size, 0);
  isOn = true;
  texts.replace([['one', 'SELECT 1 FROM T']]);
  texts.set('two', 'SELECT 2 FROM T');
  assert.deepEqual([texts.of('one'), texts.of('two'), texts.of('three')], ['SELECT 1 FROM T', 'SELECT 2 FROM T', undefined]);
  // a closed console
  texts.drop('one');
  assert.deepEqual([...stored.values()], [{ two: 'SELECT 2 FROM T' }]);
  isOn = false;
  assert.equal(texts.of('two'), undefined);
  texts.replace([['two', 'SELECT 2 FROM T']]);
  assert.equal(stored.size, 0);
});

test('driver: the flag for changes is where the console reads it', () => {
  // the driver has no public access to it: an update that moves it has to fail here
  const { createClient } = require('hdb') as { createClient(options: object): HdbClient };
  const client = createClient({ host: 'unit.test', port: 30015 });
  assert.equal(client._connection._transaction.kind, 'none');
  client.setAutoCommit(false);
});
