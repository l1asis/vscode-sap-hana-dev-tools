/** A run of statements against a stand-in for the session. Spec: docs/specs/connectivity/run-sql.md §2, §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { exportWriter, readOptions, type ExportOptions } from '../src/connectivity/export-formats';
import { rangeOfSqlError } from '../src/connectivity/finding-position';
import { selectedStatements } from '../src/connectivity/run-statements';
import { SqlError, type Bind, type LargeValue, type SqlColumn, type SqlExecution, type SqlParameter, type SqlResultSet, type SqlSession } from '../src/connectivity/sql';
import { isCut, MAX_LENGTH, MAX_ROWS, SqlRun, type ExportRequest, type RunHost } from '../src/connectivity/sql-run';
import { encodeText } from '../src/connectivity/sql-values';

const ID: SqlColumn = { name: 'ID', type: { code: 3, length: 10, fraction: 0 } };
const NAME: SqlColumn = { name: 'NAME', type: { code: 11, length: 20, fraction: 0 } };
const LOB: SqlColumn = { name: 'LOB', type: { code: 26, length: 0, fraction: 0 } };
const BLOB: SqlColumn = { name: 'BLOB', type: { code: 27, length: 0, fraction: 0 } };

/** `count` rows in pages of `size`. `read` gets the number of each page that is read. */
function rows(count: number, size = 1000, read: number[] = []): SqlResultSet {
  let at = 0;
  return {
    columns: [ID],
    close: async () => undefined,
    next: async () => {
      read.push(read.length + 1);
      const page = Array.from({ length: Math.min(size, count - at) }, (_, i) => [at + i + 1]);
      at += page.length;
      return { rows: page, more: at < count };
    },
  };
}
const result = (columns: readonly SqlColumn[], ...values: unknown[][]): SqlResultSet => ({ columns, next: async () => ({ rows: values, more: false }), close: async () => undefined });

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
/** Exports a result, as CSV unless `options` say something else. */
function exporting(run: SqlRun, write: (part: string | Buffer) => Promise<void>, request: ExportRequest = {}, options: Partial<ExportOptions> = {}, id = 0): Promise<number | undefined> {
  const { title, columns } = run.results[id];
  const { range } = request;
  return run.export(id, exportWriter({ ...readOptions(undefined), ...options }, { title, columns: range ? columns.slice(range.left, range.right + 1) : columns }, write), request);
}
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
  const written = await exporting(run, async (text) => {
    lines += String(text).split('\r\n').length - 1;
    last = String(text);
  });
  assert.deepEqual([written, lines, last.endsWith(`${total}\r\n`)], [total, total + 1, true]);
  // those rows are gone now
  assert.deepEqual([run.missing(0), await exporting(run, async () => undefined)], [{ rows: true, values: 0, output: false }, MAX_ROWS]);
  await run.close();
});

/** What an export of the first result writes. */
async function exported(run: SqlRun, request: ExportRequest = {}, options: Partial<ExportOptions> = {}): Promise<{ readonly written: number | undefined; readonly text: string; readonly longest: number }> {
  const parts: string[] = [];
  const written = await exporting(run, async (part) => void parts.push(String(part)), request, options);
  return { written, text: parts.join(''), longest: Math.max(...parts.map(({ length }) => length)) };
}

test('rows: a run that keeps none gives each of them to the export, and waits for it', async () => {
  for (const [total, pages] of [[5000, 5], [3, 1], [0, 1]]) {
    const read: number[] = [];
    const sql = session({ results: [rows(total, 1000, read)] });
    const run = new SqlRun(sql, selectedStatements('SELECT * FROM BIG'), host(), undefined, 0);
    await run.start();
    assert.deepEqual([read.length, run.results[0].rows.length], [1, 0]);
    let text = '';
    assert.equal(await exporting(run, async (part) => void (text += part)), total);
    assert.deepEqual(text.split('\r\n').slice(1, -1), Array.from({ length: total }, (_, i) => String(i + 1)));
    assert.deepEqual([read.length, run.results[0].rows.length], [pages, 0]);
    await run.close();
    assert.equal(sql.closed, 1);
  }
});

test('rows: long texts fill the grid earlier, and the rest of a page is still exported', async () => {
  const long = 'x'.repeat(12_000);
  const total = 6500;
  let at = 0;
  const set: SqlResultSet = {
    columns: [ID, NAME],
    close: async () => undefined,
    next: async () => {
      const page = Array.from({ length: Math.min(700, total - at) }, () => [++at, long]);
      return { rows: page, more: at < total };
    },
  };
  const run = new SqlRun(session({ results: [set] }), selectedStatements('SELECT * FROM WIDE'), host());
  await run.start();
  for (let i = 0; i < 12; i++) await run.loadMore(0);
  const [wide] = run.results;
  assert.ok(wide.rows.length < total && wide.rows.length % 700 > 0, 'the last page fits only in part');
  assert.ok(Math.abs(wide.rows.length * long.length - MAX_LENGTH) < 100_000);
  assert.deepEqual([wide.full, wide.more, run.missing(0)], [true, true, { rows: false, values: 0, output: false }]);
  const { written, text, longest } = await exported(run);
  assert.equal(written, total);
  assert.deepEqual(text.split('\r\n').slice(1, -1).map((line) => Number(line.slice(0, line.indexOf(',')))), Array.from({ length: total }, (_, i) => i + 1));
  assert.ok(longest < 1_100_000, String(longest));
  await run.close();
});

test('rows: the rest of the last page needs no session', async () => {
  const run = new SqlRun(session({ results: [rows(MAX_ROWS + 10, MAX_ROWS + 10)] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  assert.deepEqual([run.open, run.results[0].rows.length, run.results[0].more, run.missing(0).rows], [false, MAX_ROWS, true, false]);
  assert.equal((await exported(run)).written, MAX_ROWS + 10);
});

test('rows: an error while more are read stays with the result', async () => {
  const set: SqlResultSet = { columns: [ID], close: async () => undefined, next: async () => (set.next = async () => Promise.reject(new Error('gone')), { rows: [[1]], more: true }) } as SqlResultSet & { next: unknown };
  const run = new SqlRun(session({ results: [set] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  await run.loadMore(0);
  assert.deepEqual([run.results[0].problem, run.results[0].more, run.results[0].rows.length], ['gone', false, 1]);
  assert.deepEqual([run.missing(0).rows, (await exported(run)).written], [true, 1]);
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

test('session: an export keeps it open', async () => {
  const sql = session({ results: [rows(3000)] });
  const run = new SqlRun(sql, selectedStatements('SELECT * FROM T'), host(), 5);
  await run.start();
  assert.equal(await exporting(run, () => (assert.ok(run.exporting), new Promise((resolve) => setTimeout(resolve, 40)))), 3000);
  assert.deepEqual([run.exporting, sql.closed], [false, 0]);
  await run.close();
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
  const large: LargeValue = { start: Buffer.from(text.slice(0, 1000)), complete: false, read: async () => (reads++, { bytes: Buffer.from(text), complete: true }), stream: async () => assert.fail('is not exported') };
  const small: LargeValue = { start: Buffer.from('small'), complete: true, read: async () => assert.fail('is complete'), stream: async () => assert.fail('is complete') };
  const run = new SqlRun(session({ results: [result([ID, LOB], [1, large], [2, small])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  const [first, second] = run.results[0].rows;
  assert.ok(isCut(first[1]) && first[1].text.length === 1000);
  assert.deepEqual([second[1], reads, run.open], ['small', 0, true]);
  const range = { top: 0, bottom: 1, left: 0, right: 1 };
  assert.deepEqual(await run.copy(0, range, 'headers'), { text: `ID\tLOB\n1\t${text}\n2\tsmall`, cut: 0 });
  await run.close();
  assert.deepEqual(await run.whole(first[1], LOB), { text: text.slice(0, 1000), missing: 'session' });
  assert.equal((await run.copy(0, range, 'cells'))!.cut, 1);
  assert.equal(reads, 1);
});

/** A large value that arrives in `parts`, of which the first came with the row. `onPart` runs before each. */
const inParts = (parts: readonly Buffer[], onPart: (i: number) => void = () => undefined): LargeValue => ({
  start: parts[0],
  complete: false,
  read: async (limit) => {
    const bytes = Buffer.concat(parts);
    return { bytes: bytes.subarray(0, limit), complete: bytes.length <= limit };
  },
  stream: async (write) => {
    for (const [i, part] of parts.entries()) {
      onPart(i);
      await write(part);
    }
  },
});
const withLobs = async (sql: SqlSession): Promise<SqlRun> => {
  const run = new SqlRun(sql, selectedStatements('SELECT * FROM T'), host());
  await run.start();
  return run;
};

test('export: large values are written part by part, also when a part ends inside a character', async () => {
  const text = 'say "\u{1f600}\u20ac\u00fc"\n';
  const bytes = encodeText(text);
  const single = Array.from(bytes, (_, i) => bytes.subarray(i, i + 1));
  const part = Buffer.alloc(300_000, 'y');
  const run = await withLobs(session({ results: [result([ID, LOB, BLOB], [1, inParts(single), null], [2, inParts(Array(200).fill(part)), inParts([Buffer.from([0, 255]), Buffer.from([16])])])] }));
  const { written, text: file, longest } = await exported(run);
  const [first, second] = [`\ufeffID,LOB,BLOB\r\n1,"${text.replace(/"/g, '""')}",\r\n`, `2,"${'y'.repeat(60_000_000)}","00FF10"\r\n`];
  assert.equal(written, 2);
  assert.ok(file.startsWith(first) && file.endsWith(',"00FF10"\r\n') && file.length === first.length + second.length);
  assert.ok(longest < 1_400_000, String(longest));
  await run.close();
});

test('export: fails when the session ends meanwhile, and can be stopped inside a value', async () => {
  const parts = Array<Buffer>(50).fill(Buffer.from('part'));
  const stop = new AbortController();
  const stopped = await withLobs(session({ results: [result([LOB], [inParts(parts, (i) => (assert.ok(i < 6), i === 5 && stop.abort()))])] }));
  assert.equal(await exporting(stopped, async () => undefined, { signal: stop.signal }), undefined);
  await stopped.close();

  const gone = await withLobs(session({ results: [result([LOB], [inParts(parts, (i) => i === 5 && assert.fail('Connection closed'))])] }));
  await assert.rejects(exported(gone), /Connection closed/);
  await gone.close();

  const pages = rows(5000);
  let read = 0;
  const between: SqlRun = await withLobs(session({ results: [{ ...pages, next: async () => (++read === 3 && (await between.close()), pages.next()) }] }));
  await assert.rejects(exported(between), /the result was closed/);
  // what it left behind is no longer complete, and says so
  assert.equal(between.missing(0).rows, true);
  assert.equal(between.exporting, false);
});

test('export and copy: end at once when they are stopped, also when the database does not answer', async () => {
  const silent = new Promise<never>(() => undefined);
  const stopping = async (work: (signal: AbortSignal) => Promise<unknown>): Promise<void> => {
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 20);
    assert.equal(await work(stop.signal), undefined);
  };
  const large: LargeValue = { start: Buffer.from('begin'), complete: false, read: () => silent, stream: async (write) => (await write(Buffer.from('begin')), silent) };
  const inValue = await withLobs(session({ results: [result([LOB], [large])] }));
  await stopping((signal) => exporting(inValue, async () => assert.fail('nothing is written'), { signal }));
  await stopping((signal) => inValue.copy(0, { top: 0, bottom: 0, left: 0, right: 0 }, 'cells', signal));
  assert.equal(inValue.exporting, false);
  await inValue.close();

  // a page that comes later is not lost, and nothing is written for the export that was stopped
  const pages = rows(5000);
  let [read, answer] = [0, (): void => undefined];
  const between = await withLobs(session({ results: [{ ...pages, next: async () => (++read === 3 && (await new Promise<void>((resolve) => (answer = resolve))), pages.next()) }] }));
  let isOver = false;
  await stopping((signal) => exporting(between, async () => assert.equal(isOver, false), { signal }));
  isOver = true;
  const next = exported(between);
  answer();
  const { written, text } = await next;
  assert.deepEqual([written, text], [5000, `\ufeffID\r\n${Array.from({ length: 5000 }, (_, i) => `${i + 1}\r\n`).join('')}`]);
  await between.close();
});

test('export: fails when something was lost before it starts, which nobody accepted', async () => {
  const run = await withLobs(session({ results: [rows(MAX_ROWS + 5000, 5000)] }));
  // the second one waits, and the first one takes the rows that the grid does not keep
  const [first, second] = await Promise.allSettled([exported(run), exported(run)]);
  assert.equal(first.status === 'fulfilled' && first.value.written, MAX_ROWS + 5000);
  assert.match(String(second.status === 'rejected' && second.reason), /was lost before it started/);
  assert.equal((await exported(run)).written, MAX_ROWS);
  await run.close();

  const idle = await withLobs(session({ results: [rows(3000)] }));
  const accepted = idle.missing(0);
  await idle.close();
  await assert.rejects(exporting(idle, async () => assert.fail('nothing is written'), { accepted }), /was lost before it started/);
});

test('export: without the session, it has the beginning of large values', async () => {
  const run = await withLobs(session({ results: [result([ID, LOB], [1, inParts([Buffer.from('a,b'), Buffer.from('c')])])] }));
  assert.deepEqual(run.missing(0), { rows: false, values: 0, output: false });
  await run.close();
  assert.deepEqual([run.missing(0), (await exported(run)).text], [{ rows: false, values: 1, output: false }, '\ufeffID,LOB\r\n1,"a,b"\r\n']);
});

test('large values: an editor and the clipboard have a limit, and an output parameter can be cut', async () => {
  const part = Buffer.alloc(8 * 1024 * 1024, 'z');
  const huge = inParts(Array(8).fill(part));
  const run = await withLobs(session({ output: { columns: [LOB], row: [{ ...huge, isShort: true }] }, results: [result([LOB, BLOB], [huge, huge])] }));
  const [output, { rows: [[text, bytes]] }] = run.results;
  for (const [cell, column] of [[text, LOB], [bytes, BLOB]] as const) {
    const whole = await run.whole(cell, column);
    assert.deepEqual([whole.text!.length, whole.missing], [48 * 1024 * 1024, 'size']);
  }
  assert.equal((await run.whole(output.rows[0][0], LOB)).missing, 'output');
  assert.deepEqual([run.missing(0), run.missing(1)], [{ rows: false, values: 0, output: true }, { rows: false, values: 0, output: false }]);
  const cell = { top: 0, bottom: 0, left: 0, right: 0 };
  await assert.rejects(run.copy(1, cell, 'cells'), /too large for the clipboard/);
  assert.equal(await run.copy(1, cell, 'cells', AbortSignal.abort()), undefined);
  await run.close();

  const many = await withLobs(session({ results: [result([NAME], ...Array<unknown[]>(4000).fill(['x'.repeat(13_000)]))] }));
  await assert.rejects(many.copy(0, { ...cell, bottom: 3999 }, 'cells'), /too large for the clipboard/);
});

test('copy: one cell goes as it is', async () => {
  const run = new SqlRun(session({ results: [result([NAME, NAME], ['two\n"lines"', null])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  const cell = (column: number) => run.copy(0, { top: 0, bottom: 0, left: column, right: column }, 'cells').then((copied) => copied!.text);
  assert.deepEqual([await cell(0), await cell(1)], ['two\n"lines"', '']);
});

test('export: UTF-8 with a mark, a header and CRLF, and it can be stopped', async () => {
  const run = new SqlRun(session({ results: [result([ID, NAME], [1, null], [2, ''], [3, 'a,b'])] }), selectedStatements('SELECT * FROM T'), host());
  await run.start();
  let text = '';
  assert.equal(await exporting(run, async (part) => void (text += part)), 3);
  assert.equal(text, '\ufeffID,NAME\r\n1,\r\n2,""\r\n3,"a,b"\r\n');
  assert.equal(await exporting(run, async () => assert.fail('is stopped'), { signal: AbortSignal.abort() }), undefined);
});

test('export: only the selected cells, which need no session, except for large values', async () => {
  const run = await withLobs(session({ results: [{ ...rows(5000), columns: [ID, LOB, NAME], next: async () => ({ rows: [[1, inParts([Buffer.from('a'), Buffer.from('b')]), 'x'], [2, null, 'y'], [3, null, null]], more: true }) }] }));
  const selected = (top: number, bottom: number, left: number, right: number): ExportRequest => ({ range: { top, bottom, left, right } });
  assert.deepEqual((await exported(run, selected(0, 1, 0, 1), { mark: false })).text, 'ID,LOB\r\n1,"ab"\r\n2,\r\n');
  // the database has more rows than the grid
  assert.deepEqual([run.exportedRows(0), run.exportedRows(0, selected(1, 2, 0, 0).range)], [undefined, 2]);
  await run.close();
  assert.deepEqual([run.missing(0), run.missing(0, selected(1, 2, 0, 2).range), run.missing(0, selected(0, 0, 1, 1).range)], [{ rows: true, values: 1, output: false }, { rows: false, values: 0, output: false }, { rows: false, values: 1, output: false }]);
  const { written, text } = await exported(run, selected(1, 2, 2, 2), { mark: false, header: false });
  assert.deepEqual([written, text], [2, 'y\r\n\r\n']);
});

test('export: large values in JSON and SQL part by part, and only the first characters for Excel', async () => {
  const text = 'it\'s "\u{1f600}"\n\\';
  const bytes = encodeText(text);
  const single = (): LargeValue => inParts(Array.from(bytes, (_, i) => bytes.subarray(i, i + 1)));
  const run = await withLobs(session({ results: [result([ID, LOB, BLOB], [1, single(), inParts([Buffer.from([0]), Buffer.from([255])])])] }));
  assert.deepEqual(JSON.parse((await exported(run, {}, { format: 'json' })).text), [{ ID: 1, LOB: text, BLOB: '00FF' }]);
  assert.equal((await exported(run, {}, { format: 'sql' })).text, `INSERT INTO "TABLE" ("ID", "LOB", "BLOB") VALUES (1, '${text.replace("'", "''")}', X'00FF');\n`);
  await run.close();

  const limits: number[] = [];
  const huge: LargeValue = { start: Buffer.from('z'), complete: false, read: async (limit) => (limits.push(limit), { bytes: Buffer.alloc(limit, 'z'), complete: false }), stream: async () => assert.fail('reads all of it') };
  const wide = await withLobs(session({ results: [result([LOB, BLOB], [huge, huge])] }));
  const { columns } = wide.results[0];
  const writer = exportWriter({ ...readOptions(undefined), format: 'xlsx' }, { title: 'Result 1', columns }, async () => undefined);
  assert.equal(await wide.export(0, writer), 1);
  assert.ok(limits.length === 2 && limits.every((limit) => limit < 100_000));
  assert.match(writer.notes().join(), /^2 values were cut after 32,767 characters/);
  await wide.close();
});

test('copy: as a Markdown table, also of one cell', async () => {
  const run = await withLobs(session({ results: [result([ID, { ...NAME, name: 'A|B' }], [1, 'a|b\n_c_ d_e <x>'], [2, null], [3, ''])] }));
  const copied = (right: number, bottom: number) => run.copy(0, { top: 0, bottom, left: 0, right }, 'markdown').then((c) => c!.text);
  assert.equal(await copied(1, 2), '| ID | A\\|B |\n| ---: | :--- |\n| 1 | a\\|b<br>\\_c\\_ d_e \\<x> |\n| 2 | NULL |\n| 3 |  |');
  assert.equal(await copied(0, 0), '| ID |\n| ---: |\n| 1 |');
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
