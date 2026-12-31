/** A run of statements against a stand-in for the session. Spec: docs/specs/connectivity/run-sql.md §2, §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { rangeOfSqlError } from '../src/connectivity/finding-position';
import { selectedStatements } from '../src/connectivity/run-statements';
import { SqlError, type Bind, type SqlColumn, type SqlExecution, type SqlParameter, type SqlResultSet, type SqlSession } from '../src/connectivity/sql';
import { isCut, MAX_ROWS, SqlRun, type RunHost } from '../src/connectivity/sql-run';

const ID: SqlColumn = { name: 'ID', type: { code: 3, length: 10, fraction: 0 } };
const NAME: SqlColumn = { name: 'NAME', type: { code: 11, length: 20, fraction: 0 } };
const LOB: SqlColumn = { name: 'LOB', type: { code: 26, length: 0, fraction: 0 } };

/** `count` rows in pages of `size`. `read` gets the number of each page that is read. */
function rows(count: number, size = 1000, read: number[] = []): SqlResultSet {
  let at = 0;
  return {
    columns: [ID],
    next: async () => {
      read.push(read.length + 1);
      const page = Array.from({ length: Math.min(size, count - at) }, (_, i) => [at + i + 1]);
      at += page.length;
      return { rows: page, more: at < count };
    },
  };
}
const result = (columns: readonly SqlColumn[], ...values: unknown[][]): SqlResultSet => ({ columns, next: async () => ({ rows: values, more: false }) });

type Answer = SqlExecution | Error | ((bind?: Bind) => Promise<SqlExecution | undefined>);
/** A session that gives `answers` in their order. */
function session(...answers: Answer[]): SqlSession & { readonly sent: string[]; readonly closed: number } {
  const sent: string[] = [];
  let closed = 0;
  const unused = async (): Promise<never> => assert.fail('not used by a run');
  return {
    sent,
    get closed() {
      return closed;
    },
    query: unused,
    call: unused,
    execute: async (sql, bind) => {
      sent.push(sql);
      const answer = answers.shift() ?? assert.fail(`no answer for ${sql}`);
      if (answer instanceof Error) throw answer;
      return typeof answer === 'function' ? answer(bind) : answer;
    },
    close: async () => void closed++,
  };
}
const host = (own: Partial<RunHost> = {}): RunHost => ({ ask: async () => assert.fail('asked for values'), confirm: async () => true, changed: () => undefined, ...own });
const states = (run: SqlRun): string[] => run.reports.map(({ state }) => state);

test('run: statements in order, with their affected rows, results and times', async () => {
  const sql = session({ results: [] }, { affected: 3, results: [] }, { results: [rows(2)] }, { affected: 1, results: [] });
  const changes: string[] = [];
  const run: SqlRun = new SqlRun(sql, selectedStatements('CREATE TABLE T (ID INTEGER); INSERT INTO T SELECT 1 FROM U; SELECT * FROM T; MERGE DELTA OF T'), host({ changed: () => changes.push(states(run).join(' ')) }));
  await run.start();
  assert.deepEqual(sql.sent, ['CREATE TABLE T (ID INTEGER)', 'INSERT INTO T SELECT 1 FROM U', 'SELECT * FROM T', 'MERGE DELTA OF T']);
  assert.deepEqual(run.reports.map(({ affected }) => affected), [undefined, 3, undefined, undefined]);
  assert.ok(run.reports.every(({ time }) => time! >= 0));
  assert.deepEqual(run.results.map(({ title, statement, rows: own, more }) => [title, statement, own, more]), [['Result 1', 2, [['1'], ['2']], false]]);
  assert.deepEqual([changes[0], changes.at(-1)], ['running waiting waiting waiting', 'done done done done']);
  // nothing needs the session any more
  assert.deepEqual([run.running, run.open, sql.closed], [false, false, 1]);
});

test('run: stops at the first error, and keeps what the earlier statements gave', async () => {
  const sql = session({ results: [rows(1)] }, new SqlError(259, 'invalid table name: line 1 col 15'));
  const run = new SqlRun(sql, selectedStatements('SELECT 1 FROM T; SELECT * FROM NOPE; COMMIT'), host());
  await run.start();
  assert.deepEqual(states(run), ['done', 'failed', 'skipped']);
  assert.deepEqual(run.reports[1].error, { code: 259, message: 'invalid table name: line 1 col 15' });
  assert.deepEqual([sql.sent.length, run.results.length, sql.closed], [2, 1, 1]);
});

test('run: the outputs of a call come before its tables, and keep NULL apart from an empty string', async () => {
  const sql = session({ output: { columns: [ID, NAME], row: [null, ''] }, results: [result([NAME, NAME], ['a', 'b']), rows(1)] });
  const run = new SqlRun(sql, selectedStatements('CALL P()'), host());
  await run.start();
  assert.deepEqual(run.results.map(({ title, rows: own }) => [title, own]), [['Output', [[null, '']]], ['Result 1', [['a', 'b']]], ['Result 2', [['1']]]]);
});

test('rows: a query with a million rows reads one page, and the next ones on demand', async () => {
  const read: number[] = [];
  const sql = session({ results: [rows(1_000_000, 1000, read)] });
  const run = new SqlRun(sql, selectedStatements('SELECT * FROM BIG'), host());
  await run.start();
  assert.deepEqual([read.length, run.results[0].rows.length, run.results[0].more, run.open], [1, 1000, true, true]);
  // two requests at once give two pages, one after the other
  await Promise.all([run.loadMore(0), run.loadMore(0)]);
  assert.deepEqual([read.length, run.results[0].rows.length, run.results[0].rows[2999]], [3, 3000, ['3000']]);
  await run.close();
  await run.loadMore(0);
  assert.deepEqual([read.length, sql.closed], [3, 1]);
});

test('rows: the grid stops at its limit, and the export still gets all', async () => {
  const total = MAX_ROWS + 5000;
  const sql = session({ results: [rows(total, 20_000)] });
  const run = new SqlRun(sql, selectedStatements('SELECT * FROM BIG'), host());
  await run.start();
  for (let i = 0; i < 10; i++) await run.loadMore(0);
  const [big] = run.results;
  assert.deepEqual([big.rows.length, big.full, big.more], [MAX_ROWS, true, true]);
  let lines = 0;
  let last = '';
  const written = await run.exportCsv(0, async (text) => {
    lines += text.split('\r\n').length - 1;
    last = text;
  });
  assert.deepEqual([written, lines, last.endsWith(`${total}\r\n`)], [{ rows: total, partial: false, cut: 0 }, total + 1, true]);
  // those rows are gone now
  assert.deepEqual(await run.exportCsv(0, async () => undefined), { rows: MAX_ROWS, partial: true, cut: 0 });
  await run.close();
});

test('rows: an error while more are read stays with the result', async () => {
  const set: SqlResultSet = { columns: [ID], next: async () => (set.next = async () => Promise.reject(new Error('gone')), { rows: [[1]], more: true }) } as { columns: SqlColumn[]; next: SqlResultSet['next'] };
  const run = new SqlRun(session({ results: [set] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  await run.loadMore(0);
  assert.deepEqual([run.results[0].problem, run.results[0].more, run.results[0].rows.length], ['gone', false, 1]);
  assert.equal((await run.exportCsv(0, async () => undefined)).partial, true);
  await run.close();
});

test('session: closed after a time without a request', async () => {
  const sql = session({ results: [rows(5000)] });
  const changed = new Promise<void>((resolve) => {
    const run: SqlRun = new SqlRun(sql, selectedStatements('SELECT * FROM T'), host({ changed: () => void (run.running || run.open || resolve()) }), 5);
    void run.start();
  });
  // the timer of the run does not keep the process alive
  const alive = setInterval(() => undefined, 50);
  await changed;
  clearInterval(alive);
  assert.equal(sql.closed, 1);
});

test('cancel: ends the session, the statement counts as cancelled, and the rest does not run', async () => {
  let fail = (_: Error): void => undefined;
  const sql = session({ affected: 1, results: [] }, () => new Promise((_, reject) => (fail = reject)));
  const close = sql.close;
  sql.close = async () => (await close(), fail(new Error('Connection closed')));
  const run = new SqlRun(sql, selectedStatements('DELETE FROM T; CALL SLOW(); COMMIT'), host());
  const running = run.start();
  await new Promise(setImmediate);
  assert.deepEqual(states(run), ['done', 'running', 'waiting']);
  await run.cancel();
  await running;
  assert.deepEqual([states(run), run.reports[1].error, run.cancelled, sql.closed], [['done', 'cancelled', 'skipped'], undefined, true, 1]);
});

const PARAMETERS: SqlParameter[] = [{ type: ID.type }];
/** A statement with placeholders, which sends the values that it gets. */
const prepared = (bound: unknown[]): Answer => async (bind) => {
  const values = await bind!(PARAMETERS);
  if (!values) return undefined;
  bound.push(values);
  return { affected: 1, results: [] };
};

test('values: asked for once the types are known, and none stops the run', async () => {
  const bound: unknown[] = [];
  const run = new SqlRun(session(prepared(bound)), selectedStatements('DELETE FROM T WHERE ID = ?'), host({ ask: async (statement, parameters) => (assert.deepEqual([statement.placeholders, parameters], [['ID'], PARAMETERS]), ['7']) }));
  await run.start();
  assert.deepEqual([bound, states(run)], [[['7']], ['done']]);
  const stopped = new SqlRun(session(prepared(bound)), selectedStatements('DELETE FROM T WHERE ID = ?; COMMIT'), host({ ask: async () => undefined }));
  await stopped.start();
  assert.deepEqual([bound.length, states(stopped)], [1, ['skipped', 'skipped']]);
});

test('questions: only for changes, after the values, and without a yes nothing is sent', async () => {
  const order: string[] = [];
  const bound: unknown[] = [];
  const asking = host({ ask: async () => (order.push('values'), ['7']), confirm: async ({ verb }) => (order.push(verb), verb !== 'DROP') });
  const sql = session({ results: [rows(1)] }, { results: [] }, prepared(bound));
  const run = new SqlRun(sql, selectedStatements('SELECT 1 FROM T; SET SCHEMA S; DELETE FROM T WHERE ID = ?; DROP TABLE T; COMMIT'), asking);
  await run.start();
  assert.deepEqual([order, bound.length, sql.sent.length], [['values', 'DELETE', 'DROP'], 1, 3]);
  assert.deepEqual(states(run), ['done', 'done', 'done', 'skipped', 'skipped']);
});

test('large values: only the beginning is there until one is needed', async () => {
  const text = 'x'.repeat(5000);
  let reads = 0;
  const large = { start: Buffer.from(text.slice(0, 1000)), complete: false, read: async () => (reads++, { bytes: Buffer.from(text), complete: true }) };
  const small = { start: Buffer.from('small'), complete: true, read: async () => assert.fail('is complete') };
  const run = new SqlRun(session({ results: [result([ID, LOB], [1, large], [2, small])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  const [first, second] = run.results[0].rows;
  assert.ok(isCut(first[1]) && first[1].text.length === 1000);
  assert.deepEqual([second[1], reads, run.open], ['small', 0, true]);
  const range = { top: 0, bottom: 1, left: 0, right: 1 };
  assert.deepEqual(await run.copy(0, range, true), { text: `ID\tLOB\n1\t${text}\n2\tsmall`, rows: 2, partial: false, cut: 0 });
  await run.close();
  assert.deepEqual(await run.whole(first[1], LOB), { text: text.slice(0, 1000), complete: false });
  assert.equal((await run.copy(0, range, false)).cut, 1);
  assert.equal(reads, 1);
});

test('copy: one cell goes as it is', async () => {
  const run = new SqlRun(session({ results: [result([NAME, NAME], ['two\n"lines"', null])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  const cell = (column: number) => run.copy(0, { top: 0, bottom: 0, left: column, right: column }, false).then(({ text }) => text);
  assert.deepEqual([await cell(0), await cell(1)], ['two\n"lines"', '']);
});

test('export: UTF-8 with a mark, a header and CRLF, and it can be stopped', async () => {
  const run = new SqlRun(session({ results: [result([ID, NAME], [1, null], [2, ''], [3, 'a,b'])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  let text = '';
  assert.deepEqual(await run.exportCsv(0, async (part) => void (text += part)), { rows: 3, partial: false, cut: 0 });
  assert.equal(text, '\ufeffID,NAME\r\n1,\r\n2,""\r\n3,"a,b"\r\n');
  assert.equal((await run.exportCsv(0, async () => undefined, () => true)).rows, 0);
});

test('error positions: the name at the line and column of the statement', () => {
  const place = (message: string, text: string): string => {
    const { line, start, end } = rangeOfSqlError(message, text);
    return `${line}:${text.split('\n')[line].slice(start, end)}`;
  };
  const query = 'SELECT A,\n  "My ""Name""" FROM T';
  assert.equal(place('invalid column name: line 2 col 3 (at pos 12)', query), '1:"My ""Name"""');
  assert.equal(place('sql syntax error: incorrect syntax near "FROM": line 2 col 17 (at pos 27)', query), '1:FROM');
  assert.equal(place('feature not supported', query), '0:SELECT A,');
  assert.equal(place('"S"."P": line 2 col 3 (at pos 30): [301] unique constraint violated', 'CALL P(\n  1)'), '0:CALL P(');
  assert.equal(place('"S"."(DO statement)": line 2 col 3 (at pos 12): division by zero', 'DO BEGIN\n  X = 1/0;\nEND'), '1:X');
});
