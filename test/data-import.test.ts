/** The import of a CSV file: the match of the columns, the values, the check and the transaction. Spec: docs/specs/connectivity/data-import.md §1, §3, §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { Catalog } from '../src/connectivity/catalog';
import { canFill, canImport, type ImportColumn, type ImportTable } from '../src/connectivity/catalog-objects';
import { formOf, readSample, sampleRows, widthOf } from '../src/connectivity/csv-file';
import { checkFile, fitted, hasHeader, importSql, matchColumns, planProblem, sendRows, type ImportOptions, type ImportPlan, type ImportSession } from '../src/connectivity/data-import';
import { BatchError, SqlError } from '../src/connectivity/sql';
import { catalogStandIn, column, placed, table } from './helpers/catalog-stand-in';

const col = (name: string, type: string, more: Partial<ImportColumn> = {}): ImportColumn => ({ name, type, key: false, notNull: false, hasDefault: false, masked: false, ...more });
const ORDERS: ImportTable = {
  object: { kind: 'table', schema: 'SHOP', name: 'ORDERS' },
  columns: [col('ID', 'INTEGER', { key: true, notNull: true }), col('CUSTOMER_NAME', 'NVARCHAR(5)'), col('PRICE', 'DECIMAL(5,2)'), col('STATE', 'NVARCHAR(2)', { notNull: true, hasDefault: true })],
  others: [],
};
const row = (...values: (string | null)[]): { line: number; values: (string | null)[] } => ({ line: 1, values });

// ---- columns -------------------------------------------------------------------------------------------------------------

test('import: columns match by name, then without regard to case, spaces and underscores, or by place', () => {
  const { columns } = ORDERS;
  assert.deepEqual(matchColumns(columns, ['PRICE', 'id', 'Customer Name', 'other'], true), [1, 2, 0, null]);
  // the exact name wins, and no column of the file is taken twice
  assert.deepEqual(matchColumns([col('A_B', 'DATE'), col('AB', 'DATE'), col('a b', 'DATE')], ['ab', 'AB', 'a_b'], true), [0, 1, 2]);
  assert.deepEqual(matchColumns(columns, ['x', 'y'], false), [0, 1, null, null]);
  assert.deepEqual(matchColumns(columns, [null, 'ID'], true), [1, null, null, null]);
});

test('import: a header is the name of a column, or a text above a value of another type', () => {
  const { columns } = ORDERS;
  assert.equal(hasHeader([row('Price', 'x'), row('1', 'a')], columns), true);
  assert.equal(hasHeader([row('Nummer', 'Kunde'), row('1', 'a')], columns), true);
  assert.equal(hasHeader([row('1', 'a'), row('2', 'b')], columns), false);
  // a text for NULL above a number, in a row with another number
  assert.equal(hasHeader([row('1', 'a', '-'), row('2', 'b', '3')], columns), false);
  // nothing tells
  assert.equal(hasHeader([row('x', 'a'), row('y', 'b')], columns), false);
  assert.equal(hasHeader([row('1', 'a')], columns), false);
});

test('import: what keeps it from starting', () => {
  const options = { mode: 'insert' } as ImportOptions;
  const problem = (matches: (number | null)[], mode: ImportOptions['mode'] = 'insert', from = ORDERS): string | undefined => planProblem({ table: from, matches, options: { ...options, mode } });
  assert.equal(problem([0, null, null, null]), undefined);
  assert.equal(problem([null, 1, null, null]), 'This column needs a value: ID.');
  assert.equal(problem([null, null, null, null]), 'Choose the values for at least one column.');
  assert.equal(problem([0, null, null, null], 'upsert'), undefined);
  const wide = { ...ORDERS, columns: [...ORDERS.columns, col('POS', 'INTEGER', { key: true, notNull: true, hasDefault: true })] };
  assert.match(problem([0, null, null, null, null], 'upsert', wide)!, /whole primary key\. Missing: POS\.$/);
  assert.match(problem([0], 'upsert', { ...ORDERS, columns: [col('A', 'DATE')] })!, /no primary key/);
  const many = Array.from({ length: 32_768 }, (_, i) => i);
  const widest = { ...ORDERS, columns: many.map((i) => col(`C${i}`, 'TINYINT', { key: i === 0 })) };
  for (const mode of ['insert', 'upsert'] as const) {
    assert.match(problem(many, mode, widest)!, /at most 32,767 columns, and this one would fill 32,768\./);
    assert.equal(problem([...many.slice(0, -1), null], mode, widest), undefined);
  }
});

// ---- values --------------------------------------------------------------------------------------------------------------

test('import: values that fit their type', () => {
  const good: [string | null, string, unknown][] = [
    ['5', 'INTEGER', '5'], [' 7 ', 'BIGINT', '7'], ['', 'INTEGER', null], [null, 'NVARCHAR(5)', null], ['', 'NVARCHAR(5)', ''], ['abcde', 'NVARCHAR(5)', 'abcde'], ['\u{1f600}\u{1f600}', 'NVARCHAR(4)', '\u{1f600}\u{1f600}'],
    ['999.99', 'DECIMAL(5,2)', '999.99'], ['1.500', 'DECIMAL(5,2)', '1.500'], ['0000123.4', 'DECIMAL(5,2)', '0000123.4'], ['1.2e2', 'DECIMAL(5,2)', '1.2e2'], ['0e999999999', 'DECIMAL(5,2)', '0e999999999'], ['.5', 'DECIMAL(2,2)', '.5'],
    ['1234567890123456789012345678901234', 'DECIMAL', '1234567890123456789012345678901234'], ['1.5', 'SMALLDECIMAL', '1.5'], ['1e38', 'REAL', '1e38'], ['1e308', 'DOUBLE', '1e308'],
    ['2024-02-29', 'DATE', '2024-02-29'], ['2026-01-31T08:30:00', 'TIMESTAMP', '2026-01-31 08:30:00'], ['TRUE', 'BOOLEAN', 'true'], ['', 'DATE', null],
  ];
  for (const [text, type, value] of good) assert.deepEqual(fitted(text, col('C', type)), { value }, `${text} as ${type}`);
  assert.deepEqual(fitted('00ff', col('C', 'VARBINARY(2)')), { value: Buffer.from([0, 255]) });
  assert.deepEqual(fitted('k\u00fchl', col('C', 'NCLOB')), { value: Buffer.from('k\u00fchl') });
});

test('import: values that do not fit, and numbers that lose digits', () => {
  const bad: [string | null, string, RegExp][] = [
    ['abcdef', 'NVARCHAR(5)', /^NVARCHAR\(5\) is too short for 6 characters\.$/], ['\u{1f600}\u{1f600}', 'NVARCHAR(3)', /too short for 4/], ['00ff00', 'VARBINARY(2)', /too short for 3 bytes/],
    ['1000', 'DECIMAL(5,2)', /too large/], ['1e3', 'DECIMAL(5,2)', /too large/], ['1e999999999', 'DECIMAL(5,2)', /too large/], ['1', 'DECIMAL(2,2)', /too large/], ['1,5', 'DECIMAL(5,2)', /with a point/],
    ['1e39', 'REAL', /too large/], ['1e400', 'DOUBLE', /too large/], ['300', 'TINYINT', /0 to 255/], ['2023-02-29', 'DATE', /^There is no day 2023-02-29\.$/], ['0000-01-01', 'DATE', /no day/], ['2026-04-31 00:00:00', 'TIMESTAMP', /no day 2026-04-31/], ['31.01.2026', 'DATE', /YYYY/],
  ];
  for (const [text, type, problem] of bad) {
    const fit = fitted(text, col('C', type));
    assert.ok('problem' in fit && problem.test(fit.problem), `${text} as ${type}: ${JSON.stringify(fit)}`);
  }
  for (const text of [null, '']) assert.deepEqual(fitted(text, col('C', 'INTEGER', { notNull: true, hasDefault: true })), { problem: 'The column takes no NULL.' });
  const cut: [string, string][] = [['1.239', 'DECIMAL(5,2)'], ['1e-3', 'DECIMAL(5,2)'], ['12345678901234567890123456789012345', 'DECIMAL'], ['12345678901234567', 'SMALLDECIMAL']];
  for (const [text, type] of cut) assert.deepEqual(fitted(text, col('C', type)), { value: text, cut: true }, text);
});

// ---- catalog -------------------------------------------------------------------------------------------------------------

test('import: the catalog gives the columns that take values, also behind a synonym', async () => {
  const owner = { SCHEMA_NAME: 'SHOP', TABLE_NAME: 'ORDERS' };
  const synonym = { SCHEMA_NAME: 'PUBLIC', SYNONYM_NAME: 'O', OBJECT_DATABASE: 'UNIT', OBJECT_SCHEMA: 'SHOP', OBJECT_NAME: 'ORDERS', OBJECT_TYPE: 'TABLE' };
  const catalog = new Catalog(
    catalogStandIn({
      currentSchema: 'SHOP',
      views: {
        TABLES: [table('SHOP', 'ORDERS')],
        SYNONYMS: [synonym],
        TABLE_COLUMNS: placed([
          column(owner, 'ID', 'BIGINT', { IS_NULLABLE: 'FALSE', GENERATION_TYPE: 'BY DEFAULT AS IDENTITY' }),
          column(owner, 'NAME', 'NVARCHAR(20)', { IS_NULLABLE: 'FALSE', DEFAULT_VALUE: 'x' }),
          column(owner, 'TOTAL', 'DECIMAL(10,2)', { GENERATION_TYPE: 'ALWAYS AS' }),
          column(owner, 'TAGS', 'ARRAY'),
          column(owner, 'SECRET', 'INTEGER', { IS_HIDDEN: 'TRUE' }),
        ]),
        INDEX_COLUMNS: placed([{ ...owner, INDEX_NAME: '_SYS_TREE_1', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: 'ID' }]),
      },
    }),
  );
  const expected: ImportTable = {
    object: { kind: 'table', schema: 'SHOP', name: 'ORDERS', type: 'COLUMN' },
    columns: [col('ID', 'BIGINT', { key: true, notNull: true, hasDefault: true }), col('NAME', 'NVARCHAR(20)', { notNull: true, hasDefault: true })],
    others: ['TOTAL', 'TAGS'],
  };
  assert.deepEqual(await catalog.importTable({ kind: 'table', schema: 'SHOP', name: 'ORDERS', type: 'COLUMN' }), expected);
  const [found] = await catalog.find('synonym', 'O');
  assert.equal(canImport(found), true);
  assert.deepEqual(await catalog.importTable(found), expected);
  assert.equal(await catalog.importTable({ kind: 'view', schema: 'SHOP', name: 'V' }), undefined);
  assert.equal(canImport({ kind: 'view' }), false);
  assert.deepEqual(['ST_GEOMETRY', 'SMALLDECIMAL', 'NCLOB', 'REAL_VECTOR', 'BINTEXT', 'NEW_TYPE'].map((type) => canFill(type, '')), [true, true, true, false, false, false]);
});

// ---- file and transaction ----------------------------------------------------------------------------------------------------

const never = new AbortController().signal;

/** A plan for a file with this content, as the form makes it. */
async function withPlan(content: string, run: (plan: ImportPlan) => Promise<void>, more: Partial<ImportOptions> = {}, target = ORDERS): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hanasql-import-'));
  try {
    const file = path.join(dir, 'orders.csv');
    fs.writeFileSync(file, content);
    const sample = await readSample(file);
    const form = formOf(sample);
    const rows = sampleRows(sample, form);
    const header = hasHeader(rows, target.columns);
    await run({ file, options: { ...form, header, mode: 'insert', ...more }, table: target, matches: matchColumns(target.columns, rows[0].values, header), width: widthOf(rows) });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

interface Sent {
  readonly log: string[];
  readonly rows: (readonly unknown[])[];
  readonly session: ImportSession;
}
/** `refuse`: what the database does with a batch. */
function database(refuse: (rows: readonly (readonly unknown[])[], batch: number) => Promise<void> = async () => undefined, statement: (sql: string) => void = () => undefined): Sent {
  const log: string[] = [];
  const rows: (readonly unknown[])[] = [];
  let batches = 0;
  const session: ImportSession = {
    setAutoCommit: (on) => void log.push(`auto-commit ${on}`),
    prepare: async (sql) => {
      log.push(sql);
      statement(sql);
      return {
        run: async (given) => {
          log.push(`batch ${given.length}`);
          await refuse(given, batches++);
          rows.push(...given);
        },
        close: () => void log.push('drop'),
      };
    },
    query: async (sql) => (log.push(sql), statement(sql), []),
  };
  return { log, rows, session };
}

test('import: the check reads the whole file, and lists what does not fit with its line', async () => {
  await withPlan('ID;Customer name;Price\n1;Alma;1.239\n\nx;too long;1\n;b;2000\n4;c\n5;"d;\n', async (plan) => {
    assert.deepEqual(plan.matches, [0, 1, 2, null]);
    const found = (await checkFile(plan, never))!;
    assert.deepEqual([found.rows, found.problemCount, found.cutCount, found.firstCut], [5, 6, 1, { line: 2, column: 'PRICE', value: '1.239', problem: 'DECIMAL(5,2) keeps fewer digits.' }]);
    assert.deepEqual(found.problems.map(({ line, column: name, value }) => [line, name, value]), [[4, 'ID', 'x'], [4, 'CUSTOMER_NAME', 'too long'], [5, 'ID', undefined], [5, 'PRICE', '2000'], [6, undefined, undefined], [7, undefined, undefined]]);
    assert.deepEqual(found.problems.slice(4).map(({ problem }) => problem), ['The row has 2 values instead of 3.', 'The quotes of a value are not closed.']);
    const stop = new AbortController();
    stop.abort();
    assert.equal(await checkFile(plan, stop.signal), undefined);
  });
  await withPlan(`ID\n${'x\n'.repeat(250)}`, async (plan) => {
    const { problems, problemCount } = (await checkFile(plan, never))!;
    assert.deepEqual([problems.length, problemCount], [100, 250]);
  });
});

test('import: a file with one column keeps its blank lines', () =>
  withPlan('CUSTOMER_NAME\na\n\nb\n', async (plan) => {
    const { session, rows } = database();
    const check = (await checkFile(plan, never))!;
    assert.equal(check.rows, 3);
    assert.equal(await sendRows(session, plan, check, never), true);
    assert.deepEqual(rows, [['a'], [null], ['b']]);
  }));

test('import: all rows go in batches of one transaction', async () => {
  const content = `Price,ID\n${Array.from({ length: 12_000 }, (_, i) => `1.5,${i}`).join('\n')}`;
  await withPlan(content, async (plan) => {
    const { session, log, rows } = database();
    const steps: number[] = [];
    assert.equal(await sendRows(session, plan, (await checkFile(plan, never))!, never, (sent) => steps.push(sent)), true);
    assert.deepEqual(log, ['auto-commit false', 'INSERT INTO SHOP.ORDERS (ID, PRICE) VALUES (?, ?)', 'batch 5000', 'batch 5000', 'batch 2000', 'drop', 'COMMIT']);
    assert.deepEqual([rows.length, rows[11_999], steps], [12_000, ['11999', '1.5'], [5000, 10_000, 12_000]]);
  });
  await withPlan('ID\n1\n', async (plan) => assert.equal(importSql(plan), 'UPSERT SHOP.ORDERS (ID) VALUES (?) WITH PRIMARY KEY'), { mode: 'upsert' });
  // long values make the requests smaller
  const texts: ImportTable = { ...ORDERS, columns: [col('a"b', 'NVARCHAR(5000)')] };
  await withPlan(`a"b\n${`${'x'.repeat(5000)}\n`.repeat(1000)}`, async (plan) => {
    const { session, log } = database();
    await sendRows(session, plan, (await checkFile(plan, never))!, never);
    assert.deepEqual(log.slice(1, -2), ['INSERT INTO SHOP.ORDERS ("a""b") VALUES (?)', 'batch 799', 'batch 201']);
  }, {}, texts);
  // and so do many empty ones
  const wide: ImportTable = { ...ORDERS, columns: Array.from({ length: 1000 }, (_, i) => col(`C${i}`, 'INTEGER')) };
  await withPlan(`${wide.columns.map(({ name }) => name).join()}\n${`${','.repeat(999)}\n`.repeat(600)}`, async (plan) => {
    const { session, log } = database();
    await sendRows(session, plan, (await checkFile(plan, never))!, never);
    assert.deepEqual(log.slice(2, -2), ['batch 500', 'batch 100']);
  }, {}, wide);
  // large values take requests of their own
  const notes: ImportTable = { ...ORDERS, columns: [col('NOTE', 'NCLOB')] };
  for (const [length, count, sizes] of [[4, 6000, ['batch 5000', 'batch 1000']], [5000, 150, ['batch 100', 'batch 50']]] as const) {
    await withPlan(`NOTE\n${`${'x'.repeat(length)}\n`.repeat(count)}`, async (plan) => {
      const { session, log } = database();
      await sendRows(session, plan, (await checkFile(plan, never))!, never);
      assert.deepEqual(log.slice(2, -2), sizes);
    }, {}, notes);
  }
});

test('import: a refused row is named with its line, and everything is taken back', async () => {
  const content = `ID\n${Array.from({ length: 6000 }, (_, i) => i).join('\n')}`;
  await withPlan(content, async (plan) => {
    const check = (await checkFile(plan, never))!;
    const failing = async (error: Error): Promise<string> => {
      const { session, log } = database(async (_, batch) => {
        if (batch === 1) throw error;
      });
      const failure = await sendRows(session, plan, check, never).then(() => assert.fail('it did not fail'), (e: Error) => e.message);
      assert.deepEqual(log.slice(-4), ['batch 5000', 'batch 1000', 'ROLLBACK', 'drop']);
      return failure;
    };
    assert.equal(await failing(new BatchError(301, 'unique constraint violated', [3])), 'Line 5005: unique constraint violated (301). A row with the same key, or with the same values in a unique index, is in the table or earlier in the file. Nothing was imported.');
    assert.match(await failing(new BatchError(461, 'refused', [0, 1, 2, 3, 4, 5, 999])), /^Lines 5002, 5003, 5004, 5005, 5006 and 2 more: refused \(461\)\. Nothing/);
    // no row causes these, and each further try would wait for the lock again
    assert.equal(await failing(new BatchError(131, 'lock wait timeout')), 'In lines 5002 to 6001: lock wait timeout (131). Another session has changed these rows or locked the table, and did not end its transaction in time. Nothing was imported.');
    assert.match(await failing(new BatchError(133, 'deadlock')), /^In lines 5002 to 6001: deadlock \(133\)\. Another session changes the same rows\. Import the file again once it is done\. Nothing/);
    assert.match(await failing(new Error('Connection closed')), /^Connection closed\. Nothing was imported\.$/);
    const denied = database(undefined, (sql) => {
      if (sql.startsWith('INSERT')) throw new SqlError(258, 'insufficient privilege');
    });
    await assert.rejects(sendRows(denied.session, plan, check, never), /^Error: The user needs the INSERT privilege on SHOP\.ORDERS\. Nothing was imported\.$/);
  });
});

test('import: a batch that the database refuses as a whole is halved until the line is found', async () => {
  await withPlan(`ID\n${Array.from({ length: 6000 }, (_, i) => i).join('\n')}`, async (plan) => {
    const check = (await checkFile(plan, never))!;
    const tooLarge = new BatchError(274, 'inserted value too large');
    /** The message, and the sizes of the batches after the refused one. */
    const failing = async (refuse: (ids: readonly unknown[], batch: number) => void): Promise<readonly [string, string[]]> => {
      const { session, log } = database(async (rows, batch) => refuse(rows.map(([id]) => id), batch));
      const failure = await sendRows(session, plan, check, never).then(() => assert.fail('it did not fail'), (e: Error) => e.message);
      assert.ok(log.at(-1) === 'drop' && log.at(-2) === 'ROLLBACK' && !log.includes('COMMIT'), log.join());
      return [failure, log.slice(log.indexOf('ROLLBACK') + 1, -1)];
    };
    for (const id of [5000, 5001, 5499, 5998, 5999]) {
      const [failure, tried] = await failing((ids) => {
        if (ids.includes(String(id))) throw tooLarge;
      });
      assert.equal(failure, `Line ${id + 2}: inserted value too large (274). Nothing was imported.`);
      // each part is taken back
      assert.ok(tried.length <= 22 && tried.every((one, i) => (i % 2 ? one === 'ROLLBACK' : one.startsWith('batch'))), tried.join());
    }
    // the first of several
    assert.match((await failing((ids) => {
      if (ids.includes('5998') || ids.includes('5100')) throw tooLarge;
    }))[0], /^Line 5102: /);
    // no row fails alone, or a part fails in another way
    for (const later of [undefined, new BatchError(131, 'rolled back'), new Error('Connection closed')]) {
      assert.match((await failing((_, batch) => {
        if (batch === 1) throw tooLarge;
        if (batch > 1 && later) throw later;
      }))[0], /^In lines 5002 to 6001: inserted value too large \(274\)\./);
    }
    const stop = new AbortController();
    const slow = database(async (_, batch) => {
      if (batch === 1) throw tooLarge;
      if (batch > 1) await new Promise(() => stop.abort());
    });
    assert.equal(await sendRows(slow.session, plan, check, stop.signal), false);
  });
});

test('import: a stopped one sends no commit, and a commit cannot be stopped', () =>
  withPlan('ID\n1\n2\n', async (plan) => {
    const check = (await checkFile(plan, never))!;
    const stop = new AbortController();
    // the database does not answer any more
    const slow = database(() => new Promise(() => stop.abort()));
    assert.equal(await sendRows(slow.session, plan, check, stop.signal), false);
    assert.ok(!slow.log.includes('COMMIT'), String(slow.log));
    const late = new AbortController();
    const done = database(undefined, (sql) => void (sql === 'COMMIT' && late.abort()));
    assert.equal(await sendRows(done.session, plan, check, late.signal), true);
    const lost = database(undefined, (sql) => {
      if (sql === 'COMMIT') throw Object.assign(new Error('Connection closed'), { code: 'EHDBCLOSE' });
    });
    await assert.rejects(sendRows(lost.session, plan, check, never), (e: Error) => /lost during the commit/.test(e.message) && !/Nothing was imported/.test(e.message));
    const refused = database(undefined, (sql) => {
      if (sql === 'COMMIT') throw new SqlError(1, 'refused');
    });
    await assert.rejects(sendRows(refused.session, plan, check, never), /^Error: refused \(1\)\. Nothing was imported\.$/);
  }));

test('import: a stopped one does not wait forever for the answer to its commit', () =>
  withPlan('ID\n1\n', async (plan) => {
    const check = (await checkFile(plan, never))!;
    for (const isEarly of [true, false]) {
      const stop = new AbortController();
      const { session, log } = database();
      const silent: ImportSession = { ...session, query: (sql) => (log.push(sql), isEarly ? stop.abort() : setTimeout(() => stop.abort(), 5), new Promise(() => undefined)) };
      await assert.rejects(sendRows(silent, plan, check, stop.signal, undefined, 20), /^Error: The connection was lost during the commit: the database does not answer\. Look into the table to see whether the rows are there\.$/);
      assert.equal(log.at(-1), 'COMMIT');
    }
  }));

test('import: a file that changed after the check is not imported', async () => {
  for (const content of ['ID\n1\n2\n3\n', 'ID\n1\nx\n', 'ID\n1\n9\n']) {
    await withPlan('ID\n1\n2\n', async (plan) => {
      const check = (await checkFile(plan, never))!;
      fs.writeFileSync(plan.file, content);
      // also when the clock of the disk is coarse
      fs.utimesSync(plan.file, new Date(), new Date(Date.now() + 5000));
      const { session, log } = database();
      await assert.rejects(sendRows(session, plan, check, never), /^Error: The file changed since it was checked\. Nothing was imported\.$/);
      assert.ok(log.includes('ROLLBACK') && !log.includes('COMMIT'));
    });
  }
});
