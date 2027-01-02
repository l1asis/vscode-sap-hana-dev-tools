/**
 * The types of a function call on hover (docs/specs/diagnostics/sql-intellisense.md §6.6).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { isDesignTimeConfigOrKvMode } from '../src/sql/artifact-intellisense';
import { getSqlCompletions, getSqlHover, SQL_INTELLISENSE_LANGUAGES, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';
import { sampleLanguageId, walkSamples } from './helpers/samples';

const ROOT = 'mem://ws';
const TABLE =
  'CREATE TABLE orders (id INTEGER, name NVARCHAR(40), order_date DATE, placed TIMESTAMP, amount DECIMAL(15, 2), doc NCLOB, geo ST_POINT(4326));\n';
const BLOCK = /^```hanasql\n([\s\S]*?)\n```\n\n(?=```hanasql(?:-syntax)?\n)/;

/** The block with the types on the card at `|` of `code`, or `-` for a card without it. */
function call(code: string, options?: SqlIntelliSenseOptions): string {
  const at = code.indexOf('|');
  const card = getSqlHover(code.replace('|', ''), at, options)?.markdown;
  assert.ok(card, `no card: ${code}`);
  return BLOCK.exec(card)?.[1] ?? '-';
}

/** The block for the first word of `expression`, or for the word at `|`, in a query of `orders`. */
const column = (expression: string): string => {
  const marked = expression.includes('|') ? expression : `${expression[0]}|${expression.slice(1)}`;
  return call(`${TABLE}SELECT ${marked} FROM orders;`);
};
const body = (...statements: string[]): string => ['DO BEGIN', ...statements, 'END;'].join('\n');

test('call: columns, variables and the result have their types', () => {
  assert.equal(column('ADD_DAYS(order_date, 5)'), 'ADD_DAYS(order_date DATE, 5) -> DATE');
  assert.equal(column('ADD_MONTHS(placed, 1)'), 'ADD_MONTHS(placed TIMESTAMP, 1) -> TIMESTAMP');
  assert.equal(column('LENGTH(name)'), 'LENGTH(name NVARCHAR(40)) -> INTEGER');
  assert.equal(column('MAX(order_date)'), 'MAX(order_date DATE) -> DATE');
  assert.equal(column('IFNULL(order_date, CURRENT_TIMESTAMP)'), 'IFNULL(order_date DATE, CURRENT_TIMESTAMP TIMESTAMP) -> TIMESTAMP');
  assert.equal(column('SUM(amount)'), 'SUM(amount DECIMAL(15, 2)) -> DECIMAL(18, 2)');
  assert.equal(column('AVG(id)'), 'AVG(id INTEGER) -> DECIMAL(16, 6)');
  assert.equal(column('MAX(DISTINCT order_date)'), 'MAX(DISTINCT order_date DATE) -> DATE');
  assert.equal(column('LAG(amount) OVER (ORDER BY id)'), 'LAG(amount DECIMAL(15, 2)) -> DECIMAL(15, 2)');
  assert.equal(
    call(body('DECLARE lv_day DATE;', 'DECLARE la NVARCHAR(3) ARRAY;', 'lv_day = A|DD_DAYS(:lv_day, CARDINALITY(:la));')),
    'ADD_DAYS(:lv_day DATE, CARDINALITY(:la) INTEGER) -> DATE'
  );
  assert.equal(call(body('DECLARE la NVARCHAR(3) ARRAY;', 'x = C|ARDINALITY(:la);')), 'CARDINALITY(:la NVARCHAR(3) ARRAY) -> INTEGER');
  assert.equal(call(`${TABLE}SELECT A|DD_DAYS(o.order_date, i.id) FROM orders o JOIN orders i ON i.id = o.id;`), 'ADD_DAYS(o.order_date DATE, i.id INTEGER) -> DATE');
  assert.equal(call(`${TABLE}CREATE VIEW v AS SELECT U|PPER(name) AS n FROM orders;`), 'UPPER(name NVARCHAR(40)) -> NVARCHAR');
});

test('call: a type that is not certain is left out', () => {
  assert.equal(column('MEDIAN(amount)'), 'MEDIAN(amount DECIMAL(15, 2)) -> DECIMAL(15, 2)');
  assert.equal(column('SUM(name)'), 'SUM(name NVARCHAR(40))', 'the guides give no result type for a string');
  assert.equal(column('IFNULL(amount, 0)'), 'IFNULL(amount DECIMAL(15, 2), 0) -> DECIMAL(15, 2)');
  assert.equal(column('LEFT(order_date, 4)'), 'LEFT(order_date DATE, 4)', 'the date is converted to a string');
  assert.equal(column('ADD_DAYS(order_date, id + 1)'), 'ADD_DAYS(order_date DATE, id + 1 INTEGER) -> DATE');
  assert.equal(column('ADD_DAYS(order_date, other)'), 'ADD_DAYS(order_date DATE, other) -> DATE');
  assert.equal(column('COALESCE(name, NULL)'), 'COALESCE(name NVARCHAR(40), NULL) -> NVARCHAR(40)');
});

test('call: nothing known, today\'s card', () => {
  for (const expression of ["ADD_DAYS('2024-01-31', 5)", "LENGTH('abc')", 'COUNT(*)', 'LENGTH(other)', 'geo.ST_X|()', 'ADD_DAYS(other, 1)', 'CURRENT_DATE']) {
    assert.equal(column(expression), '-', expression);
  }
  // two tables may have the column
  assert.equal(call(`${TABLE}SELECT A|DD_DAYS(order_date, 1) FROM orders o JOIN orders i ON i.id = o.id;`), '-');
  // not complete
  assert.equal(call(`${TABLE}SELECT A|DD_DAYS(order_date, 1 FROM orders; SELECT (1) FROM orders);`), '-');
  assert.equal(call(`${TABLE}SELECT id FROM orders a L|EFT JOIN orders b ON a.id = b.id;`), '-');
});

test('call: a variable without a certain declaration gives no block', () => {
  assert.equal(call(body('DECLARE v DATE;', 'DECLARE v INTEGER;', 'x = A|DD_DAYS(:v, 1);')), '-');
  assert.equal(call('CREATE PROCEDURE p AS BEGIN\nDECLARE v DATE;\n##IF a\nx = 1;\n##ENDIF\nx = A|DD_DAYS(:v, 1);\nEND;'), '-');
  // the other call does not read it
  assert.equal(call(body('DECLARE v DATE;', 'DECLARE v INTEGER;', 'DECLARE w DATE;', 'x = A|DD_DAYS(:w, 1);')), 'ADD_DAYS(:w DATE, 1) -> DATE');
});

test('call: clauses between the parentheses', () => {
  assert.equal(column('CAST(amount AS INTEGER)'), 'CAST(amount DECIMAL(15, 2) AS INTEGER) -> INTEGER');
  assert.equal(column('EXTRACT(YEAR FROM order_date)'), 'EXTRACT(YEAR FROM order_date DATE) -> INTEGER');
  assert.equal(column("TRIM(LEADING 'a' FROM name)"), "TRIM(LEADING 'a' FROM name NVARCHAR(40))");
  assert.equal(column('COUNT(DISTINCT name)'), 'COUNT(DISTINCT name NVARCHAR(40)) -> BIGINT');
  assert.equal(column("STRING_AGG(name, ',' ORDER BY id)"), "STRING_AGG(name NVARCHAR(40), ',' ORDER BY id) -> NVARCHAR(5000)");
  assert.equal(column("REPLACE_REGEXPR('a' IN name WITH 'b')"), "REPLACE_REGEXPR('a' IN name NVARCHAR(40) WITH 'b') -> NVARCHAR");
  // a type is no column of the same name
  const code = "CREATE TABLE t (doc NCLOB, date TIMESTAMP);\nSELECT J|SON_VALUE(doc, '$.a' RETURNING DATE) FROM t;";
  assert.equal(call(code), "JSON_VALUE(doc NCLOB, '$.a' RETURNING DATE)");
});

test('call: constructors, spatial methods, SYS and library members', () => {
  assert.equal(column('NEW ST_P|oint(id, id)'), 'NEW ST_Point(id INTEGER, id INTEGER) -> ST_POINT');
  assert.equal(column('geo.ST_D|istance(geo)'), 'ST_Distance(geo ST_POINT) -> DOUBLE');
  assert.equal(column('SYS.A|BS(id)'), 'ABS(id INTEGER) -> INTEGER');
  assert.equal(call(body('USING SQLSCRIPT_STRING AS s;', 'DECLARE v NVARCHAR(10);', "x = s:SPL|IT(:v, ',');")), "s:SPLIT(:v NVARCHAR(10), ',')");
});

test('call: layout of comments, long arguments and long calls', () => {
  assert.equal(column('ADD_DAYS ( order_date , -- text\n /* x */ 5 )'), 'ADD_DAYS(order_date DATE, 5) -> DATE');
  assert.equal(column(`UPPER(LPAD(name, 10, '${'x'.repeat(40)}'))`), `UPPER(LPAD(name, 10, '${'x'.repeat(23)}… NVARCHAR) -> NVARCHAR`);
  assert.equal(
    column('COALESCE(name, UPPER(name), LOWER(name), CASE WHEN id > 1 THEN name ELSE UPPER(name) END)'),
    ['COALESCE(', '  name NVARCHAR(40),', '  UPPER(name) NVARCHAR,', '  LOWER(name) NVARCHAR,', '  CASE WHEN id > 1 THEN name ELSE UPPER(n… NVARCHAR', ') -> NVARCHAR'].join('\n')
  );
  const many = column(`COALESCE(${Array<string>(12).fill('id').join(', ')})`).split('\n');
  assert.equal(many.length, 13);
  assert.deepEqual(many.slice(-3), ['  id INTEGER,', '  …', ') -> INTEGER']);
});

// ---- the workspace index -------------------------------------------------------------------------------------------

function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const FILES: Record<string, [string, string]> = {
  'src/bookings.hdbtable': ['hdbtable', 'COLUMN TABLE "bookings" (id INTEGER, booked DATE, price DECIMAL(15, 2))'],
  'src/net_price.hdbfunction': [
    'hdbfunction',
    'FUNCTION "app::net_price" (IN price DECIMAL(15, 2), IN rate DECIMAL(5, 2)) RETURNS net DECIMAL(15, 2) LANGUAGE SQLSCRIPT AS BEGIN net = :price * :rate; END',
  ],
  'src/np.hdbsynonym': ['hdbsynonym', '{ "app::np": { "target": { "object": "app::net_price" } } }'],
};

test('index: columns and functions of other files, also through a synonym', () => {
  const options = { schemaIndex: indexOf(FILES), schemaIndexFile: `${ROOT}/src/v.hdbview`, languageId: 'hdbview' };
  const view = (item: string): string => call(`VIEW "v" AS SELECT ${item} AS x FROM "bookings"`, options);
  assert.equal(view('A|DD_DAYS(booked, 1)'), 'ADD_DAYS(booked DATE, 1) -> DATE');
  assert.equal(view('"app::net|_price"(price, 0.8)'), '"app::net_price"(price DECIMAL(15, 2), 0.8) -> DECIMAL(15, 2)');
  assert.equal(view('"app::n|p"(price, rate => id)'), '"app::np"(price DECIMAL(15, 2), rate => id INTEGER) -> DECIMAL(15, 2)');
  assert.equal(view('"app::net|_price"(1, 0.8)'), '-', 'the card of the function has the type of the result');
  // the table is not a function, and a CALL has no block
  assert.equal(call('INSERT INTO "book|ings" (id) VALUES (1);', options), '-');
});

test('index: the document does not read its own objects there', () => {
  const file = `${ROOT}/src/bookings.hdbtable`;
  const text = 'SELECT ADD_DAYS(booked, 1) FROM "bookings"';
  const at = text.indexOf('ADD_DAYS') + 1;
  const card = (schemaIndexFile: string): string => getSqlHover(text, at, { schemaIndex: indexOf(FILES), schemaIndexFile })!.markdown;
  assert.match(card(`${ROOT}/other.sql`), BLOCK);
  assert.doesNotMatch(card(file), BLOCK);
});

test('the card and the type checks name the same type', () => {
  const text = body('DECLARE lv_time TIME = CURRENT_TIME;', 'DECLARE lv_stamp TIMESTAMP;', 'lv_stamp = ADD_NANO100(:lv_time, 10);');
  const [finding] = analyzeDocument({ languageId: 'hanasql', text }).filter((d) => d.ruleId === 'HANA-LINT-411');
  assert.match(finding.message, /this value is TIME:/);
  assert.equal(call(text.replace('ADD_NANO100', 'A|DD_NANO100')), 'ADD_NANO100(:lv_time TIME, 10) -> TIMESTAMP');
});

test('completion has no types of a call', () => {
  const text = `${TABLE}SELECT ADD_DAYS(order_date, 5) FROM orders;`;
  const item = getSqlCompletions(text, text.indexOf('ADD_DAYS(') + 8).find((c) => c.label === 'ADD_DAYS');
  assert.ok(item);
  assert.doesNotMatch(item.documentation, BLOCK);
});

test('samples: the block stands before the card that a call without types has', () => {
  let blocks = 0;
  for (const file of walkSamples({ includeBroken: true })) {
    const languageId = sampleLanguageId(file);
    const text = fs.readFileSync(file, 'utf8');
    if (!languageId || !SQL_INTELLISENSE_LANGUAGES.includes(languageId) || isDesignTimeConfigOrKvMode(languageId, text)) continue;
    for (const m of text.matchAll(/\b([A-Z][A-Z0-9_]+)\s*\(/gi)) {
      const card = getSqlHover(text, m.index + 1, { languageId })?.markdown;
      const block = card && BLOCK.exec(card);
      if (!block) continue;
      blocks++;
      assert.ok(block[1].toUpperCase().includes(`${m[1].toUpperCase()}(`), `${file}: ${block[1]}`);
      assert.doesNotMatch(block[1], /unknown|undefined|numeric|character/, file);
    }
  }
  assert.ok(blocks > 10, `${blocks} blocks`);
});
