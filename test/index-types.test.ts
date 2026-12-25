/**
 * The SQLScript type model on the workspace schema index (`docs/specs/diagnostics/type-rules.md` §6.4, §8.2, §8.4;
 * `docs/specs/diagnostics/workspace-index.md` §4.4): table types, `TABLE LIKE` / `ROW LIKE` / `LIKE <table>.<column>`,
 * the `OUT` table parameters a `CALL` binds, scalar functions and the columns of a query, each with the declaring
 * artifact in another file. `HANA-LINT-407`, `408`, `410` and `411` read the types; without the index, and for a
 * reference that is not certain, they stay silent.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';
import { indexNames, readsAny } from '../src/analyzer/workspace-analysis';

const ROOT = 'mem://ws';
const CALLER = `${ROOT}/src/p_main.hdbprocedure`;

const FILES: Record<string, [string, string]> = {
  'src/tt_orders.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_orders" AS TABLE (id INTEGER, amount DECIMAL(15, 2), created TIME)'],
  'src/orders.hdbtable': [
    'hdbtable',
    'COLUMN TABLE "app::orders" (id INTEGER PRIMARY KEY, amount DECIMAL(15, 2), created_at TIME, label NVARCHAR(20))',
  ],
  'src/open_orders.hdbview': ['hdbview', 'VIEW "app::open_orders" AS SELECT id, created_at, TO_TIME(created_at) AS late FROM "app::orders"'],
  'src/model.hdbcds': ['hdbcds', 'namespace app;\ncontext model {\n  entity Item {\n    key id : Integer;\n    created : LocalTime;\n  };\n};'],
  'src/f_time.hdbfunction': ['hdbfunction', 'FUNCTION "app::f_time" (IN iv_n INTEGER) RETURNS rv TIME AS BEGIN\n  rv = CURRENT_TIME;\nEND'],
  'src/f_bare.hdbfunction': ['hdbfunction', 'FUNCTION "app::f_bare" (IN iv_n INTEGER) RETURNS TIME AS BEGIN\nEND'],
  'src/f_two.hdbfunction': ['hdbfunction', 'FUNCTION "app::f_two" (IN iv_n INTEGER) RETURNS ra TIME, rb TIME AS BEGIN\n  ra = CURRENT_TIME;\n  rb = CURRENT_TIME;\nEND'],
  'src/f_rows.hdbfunction': ['hdbfunction', 'FUNCTION "app::f_rows" (IN iv_n INTEGER) RETURNS TABLE (created TIME) AS BEGIN\n  RETURN SELECT CURRENT_TIME AS created FROM dummy;\nEND'],
  'src/p_rows.hdbprocedure': [
    'hdbprocedure',
    'PROCEDURE "app::p_rows" (IN iv_n INTEGER, OUT et_orders "app::tt_orders", OUT et_times TABLE (id INTEGER, created TIME))\nAS BEGIN\nEND',
  ],
  'src/p_day.hdbprocedure': ['hdbprocedure', 'PROCEDURE "app::p_day" (IN iv_day DATE) AS BEGIN\nEND'],
  'src/syn.hdbsynonym': ['hdbsynonym', JSON.stringify({ 'app::tt_alias': { target: { object: 'app::tt_orders' } } })],
  // One table type in two files, with different columns: not certain.
  'src/tt_dup.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_dup" AS TABLE (id INTEGER)'],
  'gen/tt_dup.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_dup" AS TABLE (id NVARCHAR(10))'],
};

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const withIndex = (index = indexOf(FILES)): Partial<AnalyzerOptions> => ({ schemaIndex: index, schemaIndexFile: CALLER });

/** A caller procedure of its own file, with an `IN` parameter of a table type of another file. */
function caller(...body: string[]): string {
  return [
    'PROCEDURE "app::p_main" (IN it_orders "app::tt_orders", OUT ev_count INTEGER)',
    'LANGUAGE SQLSCRIPT AS BEGIN',
    '  DECLARE lv_n INTEGER;',
    '  DECLARE lv_stamp TIMESTAMP;',
    '  DECLARE la_ids INTEGER ARRAY;',
    ...body.map((line) => `  ${line}`),
    'END',
  ].join('\n');
}

function findings(text: string, rule: string, options: Partial<AnalyzerOptions> = {}): string[] {
  return analyzeDocument({ languageId: 'hdbprocedure', text, options })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}

const TIME_TO_STAMP = 'SAP HANA converts TIME to TIMESTAMP only with CAST or a conversion function.';
const nano = (value: string): string => `${value}: ADD_NANO100 takes TIMESTAMP as <time>, and this value is TIME: ${TIME_TO_STAMP}`;

// ---------------------------------------------------------------------------
// Table types, TABLE LIKE, ROW LIKE, LIKE <table>.<column>
// ---------------------------------------------------------------------------

test('table type: a parameter and a variable of a table type of the index are tables with typed columns', () => {
  const text = caller(
    'DECLARE lt_copy "app::tt_orders";',
    'lv_n = :it_orders + 1;',
    'lv_n = :lt_copy;',
    'lv_stamp = ADD_NANO100(:it_orders.created[1], 10);',
    'lt_copy.id[1] = \'many\';',
    'lv_n = RECORD_COUNT(:it_orders) + :it_orders.id[1];',
    'ev_count = RECORD_COUNT(:lt_copy);'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-407', withIndex()), [
    "it_orders: 'it_orders' is a table variable and cannot be used as a scalar value. Read a cell with :it_orders.<column>[<index>], or use RECORD_COUNT(:it_orders) or IS_EMPTY(:it_orders).",
    "lt_copy: Cannot assign table variable 'lt_copy' to 'lv_n', which is declared as INTEGER. Read a cell with :lt_copy.<column>[<index>], or select one value INTO lv_n.",
  ]);
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), [nano(':it_orders.created[1]')]);
  assert.deepEqual(findings(text, 'HANA-LINT-408', withIndex()), ["'many': 'many' is no number and cannot become INTEGER."]);
  // Without the index the type name is unknown, and every rule is silent.
  for (const rule of ['HANA-LINT-407', 'HANA-LINT-408', 'HANA-LINT-411']) assert.deepEqual(findings(text, rule), [], rule);
});

test('table type: through a synonym; a type of two files with different columns, a table and an unknown name are unknown', () => {
  const text = caller('DECLARE lt_a "app::tt_alias";', 'DECLARE lt_d "app::tt_dup";', 'DECLARE lt_t "app::orders";', 'DECLARE lt_x "app::tt_none";', 'lv_n = :lt_a;', 'lv_n = :lt_d;', 'lv_n = :lt_t;', 'lv_n = :lt_x;');
  assert.deepEqual(findings(text, 'HANA-LINT-407', withIndex()).map((f) => f.split(':')[0]), ['lt_a']);
  // A SEARCH KEY after the table type keeps it a table.
  const keyed = caller('DECLARE lt_k "app::tt_orders" SEARCH KEY (id);', 'lv_n = :lt_k;');
  assert.equal(findings(keyed, 'HANA-LINT-407', withIndex()).length, 1);
});

test('TABLE LIKE and ROW LIKE take the columns of a table or view of the index; LIKE <table>.<column> its type', () => {
  const text = caller(
    'DECLARE lt_like TABLE LIKE "app::orders";',
    'DECLARE lr_like ROW LIKE "app::orders";',
    'DECLARE lv_time LIKE "app::orders".created_at;',
    'DECLARE lt_view TABLE LIKE "app::open_orders";',
    'DECLARE lt_cds TABLE LIKE "app::model.Item";',
    'lv_stamp = ADD_NANO100(:lt_like.created_at[1], 1);',
    'lv_stamp = ADD_NANO100(:lr_like.created_at, 1);',
    'lv_stamp = ADD_NANO100(:lv_time, 1);',
    'lv_stamp = ADD_NANO100(:lt_view.created_at[1], 1);',
    'lv_stamp = ADD_NANO100(:lt_view.late[1], 1);',
    'lv_stamp = ADD_NANO100(:lt_cds.created[1], 1);',
    'lr_like.label = \'a label longer than twenty\';'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), [
    nano(':lt_like.created_at[1]'),
    nano(':lr_like.created_at'),
    nano('lv_time'),
    nano(':lt_view.created_at[1]'),
  ]);
  assert.deepEqual(findings(text, 'HANA-LINT-408', withIndex()), [
    "'a label longer than twenty': 'a label longer than twenty' has 26 characters, and NVARCHAR(20) holds 20.",
  ]);
  for (const rule of ['HANA-LINT-408', 'HANA-LINT-411']) assert.deepEqual(findings(text, rule), [], rule);
});

// ---------------------------------------------------------------------------
// OUT parameters of a called procedure
// ---------------------------------------------------------------------------

test('CALL: a table variable bound to an OUT table parameter of another file takes its columns', () => {
  const text = caller(
    'CALL "app::p_rows"(1, lt_orders, lt_times);',
    'lv_stamp = ADD_NANO100(:lt_orders.created[1], 1);',
    'lv_stamp = ADD_NANO100(:lt_times.created[1], 1);',
    'lv_n = :lt_orders;'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), [nano(':lt_orders.created[1]'), nano(':lt_times.created[1]')]);
  assert.deepEqual(findings(text, 'HANA-LINT-407', withIndex()).map((f) => f.split(':')[0]), ['lt_orders']);
  assert.deepEqual(findings(text, 'HANA-LINT-411'), []);

  // A scalar for an OUT parameter of a table type: a kind that does not fit.
  const scalar = caller('CALL "app::p_rows"(1, lv_n, lt_times);');
  assert.deepEqual(findings(scalar, 'HANA-LINT-410', withIndex()), [
    `lv_n: 'lv_n' is declared as INTEGER, and parameter 'et_orders' of "app::p_rows" takes a table.`,
  ]);
});

test('CALL: a procedure of the same file types the table variable it binds, without the index', () => {
  const sql = [
    'CREATE PROCEDURE p_rows (OUT et_rows TABLE (id INTEGER, created TIME)) AS BEGIN',
    'END;',
    'CREATE PROCEDURE p_main (OUT ev_stamp TIMESTAMP) AS BEGIN',
    '  CALL p_rows(lt_rows);',
    '  ev_stamp = ADD_NANO100(:lt_rows.created[1], 1);',
    'END;',
  ].join('\n');
  const found = analyzeDocument({ languageId: 'hanasql', text: sql, options: {} }).filter((d) => d.ruleId === 'HANA-LINT-411');
  assert.equal(found.length, 1);
});

// ---------------------------------------------------------------------------
// Scalar functions
// ---------------------------------------------------------------------------

test('function: a scalar function of the index types its call', () => {
  const text = caller(
    'lv_stamp = ADD_NANO100("app::f_time"(1), 10);',
    'lv_stamp = ADD_NANO100("app::f_bare"(1), 10);',
    'la_ids = "app::f_time"(1);',
    'CALL "app::p_day"("app::f_time"(2));'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), [nano('"app::f_time"(1)'), nano('"app::f_bare"(1)')]);
  assert.deepEqual(findings(text, 'HANA-LINT-407', withIndex()), [
    `"app::f_time"(1): Cannot assign a scalar value to array 'la_ids': set one element with la_ids[<index>] = <value>, or build the array with ARRAY(...).`,
  ]);
  assert.deepEqual(findings(text, 'HANA-LINT-410', withIndex()), [
    `"app::f_time"(2): Cannot pass a TIME value to parameter 'iv_day' of "app::p_day", which is declared as DATE: SAP HANA does not convert TIME to DATE.`,
  ]);
  for (const rule of ['HANA-LINT-407', 'HANA-LINT-410', 'HANA-LINT-411']) assert.deepEqual(findings(text, rule), [], rule);
});

test('function: several return values, a table function, an unknown function and a routine of the file are unknown', () => {
  const text = caller(
    'lv_stamp = ADD_NANO100("app::f_two"(1), 10);',
    'lv_stamp = ADD_NANO100("app::f_rows"(1), 10);',
    'lv_stamp = ADD_NANO100("app::f_none"(1), 10);',
    'lv_stamp = ADD_NANO100(s."app::f_time"(1), 10);'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), []);
  const sql = [
    'CREATE FUNCTION "app::f_time" (IN iv_n INTEGER) RETURNS rv DATE AS BEGIN',
    '  rv = CURRENT_DATE;',
    'END;',
    'DO BEGIN',
    '  DECLARE lv_stamp TIMESTAMP = ADD_NANO100("app::f_time"(1), 10);',
    'END;',
  ].join('\n');
  const own = analyzeDocument({ languageId: 'hanasql', text: sql, options: withIndex() }).filter((d) => d.ruleId === 'HANA-LINT-411');
  assert.deepEqual(own, []);
});

test('HANA-LINT-405: a call of a scalar function of the index assigned to an undeclared name', () => {
  const text = caller(
    'zz_a = "app::f_time"(1);',
    'zz_b = "app::f_bare"(1);',
    'zz_c = "app::f_alias"(1);',
    'zz_d = app."f_rate"(:lv_n);',
    'lt_a = "app::f_rows"(1);',
    'lt_b = "app::f_two"(1);',
    'lt_c = "app::f_none"(1);',
    'lt_d = "app::tt_orders"(1);',
    'lt_e = lib:f_time(1);',
    'lv_n = "app::f_time"(1);'
  );
  const index = indexOf({
    ...FILES,
    'src/f_rate.hdbfunction': ['hdbfunction', 'FUNCTION app."f_rate" (IN iv_n INTEGER) RETURNS DECIMAL(5, 2) ARRAY AS BEGIN\nEND'],
    'src/f_syn.hdbsynonym': ['hdbsynonym', JSON.stringify({ 'app::f_alias': { target: { object: 'app::f_time' } } })],
  });
  const message = (name: string) => `${name}: '${name}' is not declared: declare it with DECLARE before assigning a value to it.`;
  assert.deepEqual(findings(text, 'HANA-LINT-405', withIndex(index)), ['zz_a', 'zz_b', 'zz_c', 'zz_d'].map(message));
  // Without the index every call may be a table function: silent.
  assert.deepEqual(findings(text, 'HANA-LINT-405'), []);
  // A function of the analyzed file is not read from the index.
  const sql = [
    'CREATE FUNCTION "app::f_time" (IN iv_n INTEGER) RETURNS TABLE (n INTEGER) AS BEGIN',
    '  RETURN SELECT 1 AS n FROM dummy;',
    'END;',
    'DO BEGIN',
    '  lt_own = "app::f_time"(1);',
    'END;',
  ].join('\n');
  assert.deepEqual(analyzeDocument({ languageId: 'hanasql', text: sql, options: withIndex() }).filter((d) => d.ruleId === 'HANA-LINT-405'), []);
});

test('HANA-LINT-412: inserts into table variables typed by a table type, TABLE LIKE and a CALL of another file', () => {
  const text = caller(
    'DECLARE lt_like TABLE LIKE "app::orders";',
    'DECLARE lt_cds TABLE LIKE "app::model.Item";',
    'DECLARE lv_time TIME = CURRENT_TIME;',
    'CALL "app::p_rows"(1, lt_bound, lt_times);',
    ':it_orders.INSERT((1, 2.5));',
    'INSERT INTO :lt_like (id, amt) VALUES (1, 2);',
    'INSERT INTO :lt_like VALUES (1, 2.5, :lv_time, \'a label\');',
    'INSERT INTO :lt_like VALUES (1, 2.5, :lv_time);',
    ':lt_bound.INSERT((1, 2.5, \'10:75:00\'));',
    ':lt_times.(id).INSERT((1, 2));',
    'INSERT INTO :lt_cds VALUES (1);'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-412', withIndex()), [
    "(1, 2.5): Table variable 'it_orders' has 3 columns, and this insert gives 2 values.",
    "amt: Table variable 'lt_like' has no column amt.",
    "(1, 2.5, :lv_time): Table variable 'lt_like' has 4 columns, and this insert gives 3 values.",
    '2: The column list names 1 column, and this insert gives 2 values.',
    "(1): Table variable 'lt_cds' has 2 columns, and this insert gives 1 value.",
  ]);
  assert.deepEqual(findings(text, 'HANA-LINT-408', withIndex()), ["'10:75:00': '10:75:00' is no valid time and cannot become TIME."]);
  // Without the index the columns are not known: silent.
  for (const rule of ['HANA-LINT-408', 'HANA-LINT-412']) assert.deepEqual(findings(text, rule), [], rule);
});

// ---------------------------------------------------------------------------
// Columns of a query
// ---------------------------------------------------------------------------

test('query: a column of the one table of a query, or a qualified column, takes its type', () => {
  const text = caller(
    'SELECT ADD_NANO100(created_at, 1) INTO lv_stamp FROM "app::orders";',
    'SELECT ADD_NANO100(o.created_at, 1) INTO lv_stamp FROM "app::orders" AS o JOIN :it_orders AS i ON o.id = i.id;',
    'SELECT MAX(ADD_NANO100("app::orders".created_at, 1)) INTO lv_stamp FROM "app::orders" WHERE id > 0;',
    'lt_x = SELECT id FROM "app::orders" WHERE ADD_NANO100(created_at, 1) > CURRENT_TIMESTAMP;'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), [
    nano('created_at'),
    nano('o.created_at'),
    nano('"app::orders".created_at'),
    nano('created_at'),
  ]);
  assert.deepEqual(findings(text, 'HANA-LINT-411'), []);
});

test('query: a column that is not certain stays unknown', () => {
  const text = caller(
    // two tables: a bare name may be a column of either
    'SELECT ADD_NANO100(created_at, 1) INTO lv_stamp FROM "app::orders" AS o JOIN :it_orders AS i ON o.id = i.id;',
    // a WITH name and a table variable hide the table
    'WITH "app::orders" AS (SELECT CURRENT_TIMESTAMP AS created_at FROM dummy) SELECT ADD_NANO100(created_at, 1) INTO lv_stamp FROM "app::orders";',
    'SELECT ADD_NANO100(created, 1) INTO lv_stamp FROM :lt_none;',
    'SELECT ADD_NANO100(created, 1) INTO lv_stamp FROM :it_orders AS i JOIN :it_orders AS j ON i.id = j.id;',
    // a view column of an expression, a CDS element in another letter case, a table of another schema, a column the table does not have
    'SELECT ADD_NANO100(late, 1) INTO lv_stamp FROM "app::open_orders";',
    'SELECT ADD_NANO100(created, 1) INTO lv_stamp FROM "app::model.Item";',
    'SELECT ADD_NANO100(created_at, 1) INTO lv_stamp FROM other."app::orders";',
    'SELECT ADD_NANO100(created, 1) INTO lv_stamp FROM "app::orders";',
    // a select list alias of the same name, and a variable of the same name
    'SELECT CURRENT_TIMESTAMP AS created_at INTO lv_stamp FROM "app::orders" ORDER BY ADD_NANO100(created_at, 1);',
    'SELECT ADD_NANO100(lv_stamp, 1) INTO lv_stamp FROM "app::orders";',
    // a qualifier that names no table of the query, and a correlated column of the outer query
    'SELECT ADD_NANO100(x.created_at, 1) INTO lv_stamp FROM "app::orders" AS o;',
    'SELECT (SELECT MAX(ADD_NANO100(o.created_at, 1)) FROM dummy) INTO lv_stamp FROM "app::orders" AS o;'
  );
  assert.deepEqual(findings(text, 'HANA-LINT-411', withIndex()), []);
});

// ---------------------------------------------------------------------------
// The analyzed file's own objects, and the announcements
// ---------------------------------------------------------------------------

test('index: the analyzed file is not read from the index', () => {
  const text = caller('DECLARE lt_copy "app::tt_orders";', 'lv_n = :lt_copy;');
  const self = { schemaIndex: indexOf(FILES), schemaIndexFile: `${ROOT}/src/tt_orders.hdbtabletype` };
  assert.deepEqual(findings(text, 'HANA-LINT-407', self), []);
});

test('index: column and return type changes are announced, and a file that names the object reads them', () => {
  const content = (path: string, text = FILES[path][1]) => extractSchemaContent({ text, languageId: FILES[path][0], file: path, root: '', path });
  const names = (path: string, text: string) => [...changedSignatureNames(content(path), content(path, text))].sort();
  assert.deepEqual(names('src/tt_orders.hdbtabletype', FILES['src/tt_orders.hdbtabletype'][1].replace('created TIME', 'created DATE')), ['tt_orders']);
  assert.deepEqual(names('src/orders.hdbtable', FILES['src/orders.hdbtable'][1].replace('label NVARCHAR(20)', 'label NVARCHAR(40)')), ['orders']);
  assert.deepEqual(names('src/orders.hdbtable', FILES['src/orders.hdbtable'][1].replace('created_at TIME', 'created_at TIME NOT NULL')), ['orders']);
  assert.deepEqual(names('src/orders.hdbtable', FILES['src/orders.hdbtable'][1].replace('created_at TIME', 'created_at  TIME')), []);
  assert.deepEqual(names('src/f_time.hdbfunction', FILES['src/f_time.hdbfunction'][1].replace('RETURNS rv TIME', 'RETURNS rv DATE')), ['f_time']);

  const reads = indexNames(caller('CALL "app::p_rows"(1, lt_o, lt_t);', 'SELECT id INTO lv_n FROM orders;', 'lv_n = lib:twice(1);'), 'hdbprocedure');
  for (const name of ['tt_orders', 'p_rows', 'ORDERS', 'LIB', 'TWICE']) assert.equal(reads?.has(name), true, name);
  assert.equal(readsAny(reads, new Set(['tt_dup'])), false);
  assert.deepEqual([...(indexNames('COLUMN TABLE t (a INTEGER)', 'hdbtable') ?? [])], ['T']);
});
