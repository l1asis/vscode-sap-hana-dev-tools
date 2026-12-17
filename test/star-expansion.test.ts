/**
 * Expand `*` into columns (`docs/specs/diagnostics/sql-intellisense.md` §12). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { format } from '../src/formatter/formatter';
import { resolveOptions, type PartialFormatterOptions } from '../src/formatter/options';
import { expandStarRefactor, STAR_EXPANSION_TITLE, starExpansionOptions, type StarExpansionOptions } from '../src/sql/star-expansion';

const CALCULATION_VIEW = `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="app::CV_SALES">
  <calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="N1"><viewAttributes><viewAttribute id="REGION"/></viewAttributes></calculationView></calculationViews>
  <logicalModel id="N1">
    <attributes><attribute id="REGION"><keyMapping columnObjectName="N1" columnName="REGION"/></attribute></attributes>
  </logicalModel>
</Calculation:scenario>`;

const FILES: Record<string, string> = {
  'orders.hdbtable': 'COLUMN TABLE orders (id BIGINT PRIMARY KEY, customer_id INTEGER, amount DECIMAL(15, 2))',
  'customers.hdbtable': 'COLUMN TABLE customers (id INTEGER PRIMARY KEY, name NVARCHAR(60), note NVARCHAR(10) HIDDEN)',
  'odd.hdbtable': 'COLUMN TABLE odd ("order" INTEGER, "ORDER" INTEGER, "Mixed Case" INTEGER, plain INTEGER)',
  'shop.hdbtable': 'COLUMN TABLE "shop::Stock" (item INTEGER, qty INTEGER)',
  'tt.hdbtabletype': 'TYPE tt AS TABLE (a INTEGER, b NVARCHAR(10))',
  'tf.hdbfunction': 'FUNCTION open_days (x INT) RETURNS TABLE (day DATE, n INTEGER) AS BEGIN RETURN SELECT CURRENT_DATE AS day, 1 AS n FROM dummy; END',
  'v.hdbview': 'VIEW named AS SELECT c.id, c.name AS label FROM customers AS c',
  'part.hdbview': 'VIEW part AS SELECT p.*, 1 AS flag FROM missing AS p',
  'model.hdbcds': 'namespace app;\ncontext model {\n  entity Item {\n    key id : Integer;\n    label : String(20);\n  };\n};',
  'CV_SALES.hdbcalculationview': CALCULATION_VIEW,
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

/** Inline layout: no `select` in `oneItemPerLine`, no line limit. */
const INLINE: StarExpansionOptions = {
  indentUnit: '    ',
  tabSize: 4,
  eol: '\n',
  spaceAfterComma: true,
  commaPosition: 'trailing',
  oneItemPerLine: false,
  maxLineLength: 0,
  embeddedQueryLayout: 'hanging',
};
/** The defaults of `hanasql.format`. */
const DEFAULTS: StarExpansionOptions = { ...INLINE, oneItemPerLine: true, maxLineLength: 120 };

/** The text after the action at `|` (a cursor) or `[...]` (a selection), or `null` when it is not offered. */
function expand(code: string, options: StarExpansionOptions = INLINE, index: SchemaIndex = INDEX): string | null {
  let text = code;
  let start: number;
  let end: number;
  if (code.includes('|')) {
    start = end = code.indexOf('|');
    text = code.replace('|', '');
  } else {
    start = code.indexOf('[');
    end = code.indexOf(']') - 1;
    text = code.replace('[', '').replace(']', '');
  }
  const refactor = expandStarRefactor(text, start, end, index, options);
  if (!refactor) return null;
  assert.equal(refactor.title, STAR_EXPANSION_TITLE);
  let out = text;
  for (const e of [...refactor.edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.newText + out.slice(e.end);
  return out;
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

test('one reference: bare names, also after DISTINCT and TOP', () => {
  assert.equal(expand('SELECT | * FROM orders'), null);
  assert.equal(expand('SELECT |* FROM orders'), 'SELECT ID, CUSTOMER_ID, AMOUNT FROM orders');
  assert.equal(expand('SELECT *| FROM orders'), 'SELECT ID, CUSTOMER_ID, AMOUNT FROM orders');
  assert.equal(expand('SELECT [*] FROM orders o'), 'SELECT ID, CUSTOMER_ID, AMOUNT FROM orders o');
  assert.equal(expand('SELECT DISTINCT |* FROM customers'), 'SELECT DISTINCT ID, NAME FROM customers');
  assert.equal(expand('SELECT TOP 5 |* FROM customers'), 'SELECT TOP 5 ID, NAME FROM customers');
  assert.equal(expand('SELECT id + 1 AS n, |* FROM customers'), 'SELECT id + 1 AS n, ID, NAME FROM customers');
});

test('one reference: qualified when the statement qualifies a column of it', () => {
  assert.equal(expand('SELECT |* FROM orders o WHERE o.amount > 0'), 'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o WHERE o.amount > 0');
  assert.equal(expand('SELECT |* FROM orders WHERE orders.amount > 0'), 'SELECT orders.ID, orders.CUSTOMER_ID, orders.AMOUNT FROM orders WHERE orders.amount > 0');
  // another name does not count
  assert.equal(expand('SELECT |* FROM orders o WHERE x.amount > 0'), 'SELECT ID, CUSTOMER_ID, AMOUNT FROM orders o WHERE x.amount > 0');
});

test('<qualifier>.*: the qualifier as written', () => {
  assert.equal(expand('SELECT o.|* FROM orders o'), 'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o');
  assert.equal(expand('SELECT |o.* FROM orders o'), 'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o');
  assert.equal(expand('SELECT [o.*] FROM orders o'), 'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o');
  assert.equal(
    expand('SELECT c.name, o.|* FROM orders o JOIN customers c ON c.id = o.customer_id'),
    'SELECT c.name, o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o JOIN customers c ON c.id = o.customer_id'
  );
  assert.equal(expand('SELECT Orders.|* FROM orders'), 'SELECT Orders.ID, Orders.CUSTOMER_ID, Orders.AMOUNT FROM orders');
});

test('several references: every column qualified with the alias or name of its reference', () => {
  assert.equal(
    expand('SELECT |* FROM orders o JOIN customers c ON c.id = o.customer_id'),
    'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT, c.ID, c.NAME FROM orders o JOIN customers c ON c.id = o.customer_id'
  );
  assert.equal(expand('SELECT |* FROM orders, customers'), 'SELECT orders.ID, orders.CUSTOMER_ID, orders.AMOUNT, customers.ID, customers.NAME FROM orders, customers');
  assert.equal(
    expand('SELECT |* FROM (orders o JOIN customers c ON c.id = o.customer_id)'),
    'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT, c.ID, c.NAME FROM (orders o JOIN customers c ON c.id = o.customer_id)'
  );
  assert.equal(expand('SELECT |* FROM "shop::Stock", customers'), 'SELECT "shop::Stock".ITEM, "shop::Stock".QTY, customers.ID, customers.NAME FROM "shop::Stock", customers');
});

test('table variables and table parameters', () => {
  assert.equal(
    expand('CREATE PROCEDURE p (IN it tt) AS BEGIN lt = SELECT |* FROM :it; END'),
    'CREATE PROCEDURE p (IN it tt) AS BEGIN lt = SELECT A, B FROM :it; END'
  );
  assert.equal(
    expand('CREATE PROCEDURE p (IN it TABLE (k INTEGER, v NVARCHAR(5))) AS BEGIN lt = SELECT |* FROM :it; END', INLINE, new SchemaIndex()),
    'CREATE PROCEDURE p (IN it TABLE (k INTEGER, v NVARCHAR(5))) AS BEGIN lt = SELECT K, V FROM :it; END'
  );
  assert.equal(
    expand('DO BEGIN lt = SELECT id, name FROM customers; SELECT |* FROM :lt; END'),
    'DO BEGIN lt = SELECT id, name FROM customers; SELECT ID, NAME FROM :lt; END'
  );
  assert.equal(
    expand('DO BEGIN DECLARE lt tt; SELECT |* FROM :lt, orders; END'),
    'DO BEGIN DECLARE lt tt; SELECT :lt.A, :lt.B, orders.ID, orders.CUSTOMER_ID, orders.AMOUNT FROM :lt, orders; END'
  );
  assert.equal(expand('DO BEGIN DECLARE lt tt; SELECT |* FROM :lt x, orders; END'), 'DO BEGIN DECLARE lt tt; SELECT x.A, x.B, orders.ID, orders.CUSTOMER_ID, orders.AMOUNT FROM :lt x, orders; END');
});

test('WITH queries, derived tables, table functions, views and CDS entities', () => {
  assert.equal(expand('WITH w AS (SELECT id, amount FROM orders) SELECT |* FROM w'), 'WITH w AS (SELECT id, amount FROM orders) SELECT ID, AMOUNT FROM w');
  assert.equal(expand('SELECT |* FROM (SELECT id, amount * 2 AS twice FROM orders) d'), 'SELECT ID, TWICE FROM (SELECT id, amount * 2 AS twice FROM orders) d');
  assert.equal(expand('SELECT |* FROM (SELECT * FROM customers) AS d (a, b)'), 'SELECT A, B FROM (SELECT * FROM customers) AS d (a, b)');
  assert.equal(expand('SELECT |* FROM open_days(1)'), 'SELECT DAY, N FROM open_days(1)');
  assert.equal(expand('SELECT |* FROM named'), 'SELECT ID, LABEL FROM named');
  assert.equal(expand('SELECT |* FROM "app::model.Item"'), 'SELECT "id", "label" FROM "app::model.Item"');
  // the `*` of a subquery
  assert.equal(expand('SELECT id FROM orders WHERE customer_id IN (SELECT |* FROM customers)'), 'SELECT id FROM orders WHERE customer_id IN (SELECT ID, NAME FROM customers)');
});

test('hidden columns are left out', () => {
  assert.equal(expand('SELECT c.|* FROM customers c'), 'SELECT c.ID, c.NAME FROM customers c');
});

// ---------------------------------------------------------------------------
// Quoting
// ---------------------------------------------------------------------------

test('quoting: names that need quotes, reserved words, statements that quote their names', () => {
  assert.equal(expand('SELECT |* FROM odd'), 'SELECT "order", "ORDER", "Mixed Case", PLAIN FROM odd');
  assert.equal(expand('SELECT |* FROM "ORDERS"'), 'SELECT "ID", "CUSTOMER_ID", "AMOUNT" FROM "ORDERS"');
  assert.equal(expand('SELECT |* FROM orders WHERE "AMOUNT" > 0'), 'SELECT "ID", "CUSTOMER_ID", "AMOUNT" FROM orders WHERE "AMOUNT" > 0');
  // quotes that the name needs do not count
  assert.equal(expand('SELECT |* FROM "shop::Stock"'), 'SELECT ITEM, QTY FROM "shop::Stock"');
  // another statement does not count
  assert.equal(expand('SELECT "ID" FROM orders; SELECT |* FROM customers'), 'SELECT "ID" FROM orders; SELECT ID, NAME FROM customers');
  // nor does the header of the routine
  assert.equal(
    expand('CREATE PROCEDURE "P" AS BEGIN lt = SELECT |* FROM customers; END'),
    'CREATE PROCEDURE "P" AS BEGIN lt = SELECT ID, NAME FROM customers; END'
  );
  assert.equal(
    expand('SELECT |* FROM "ORDERS" o JOIN "CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID"'),
    'SELECT o."ID", o."CUSTOMER_ID", o."AMOUNT", c."ID", c."NAME" FROM "ORDERS" o JOIN "CUSTOMERS" c ON c."ID" = o."CUSTOMER_ID"'
  );
});

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

test('layout: one column per line by default, the clause after it on its own line', () => {
  assert.equal(
    expand('SELECT |* FROM orders o JOIN customers c ON c.id = o.customer_id;', DEFAULTS),
    'SELECT\n    o.ID,\n    o.CUSTOMER_ID,\n    o.AMOUNT,\n    c.ID,\n    c.NAME\nFROM orders o JOIN customers c ON c.id = o.customer_id;'
  );
  assert.equal(expand('SELECT DISTINCT |* FROM customers', DEFAULTS), 'SELECT DISTINCT\n    ID,\n    NAME\nFROM customers');
  // one column stays inline
  assert.equal(expand('SELECT |* FROM (SELECT id FROM orders) d', DEFAULTS), 'SELECT ID FROM (SELECT id FROM orders) d');
  // the item starts its line
  assert.equal(expand('SELECT\n    |*\nFROM customers', DEFAULTS), 'SELECT\n    ID,\n    NAME\nFROM customers');
  assert.equal(expand('SELECT\n    id,\n    c.|*\nFROM customers c', DEFAULTS), 'SELECT\n    id,\n    c.ID,\n    c.NAME\nFROM customers c');
  assert.equal(expand('SELECT\n    |*, 1 AS one\nFROM customers', DEFAULTS), 'SELECT\n    ID,\n    NAME, 1 AS one\nFROM customers');
  // on one line, a query after `lt =` and `RETURN` takes the indent of `embeddedQueryLayout`
  assert.equal(
    expand('DO BEGIN\n    lt = SELECT |* FROM customers;\nEND', DEFAULTS),
    'DO BEGIN\n    lt = SELECT\n            ID,\n            NAME\n        FROM customers;\nEND'
  );
  assert.equal(
    expand('DO BEGIN\n    lt = SELECT |* FROM customers;\nEND', { ...DEFAULTS, embeddedQueryLayout: 'aligned' }),
    'DO BEGIN\n    lt = SELECT\n             ID,\n             NAME\n         FROM customers;\nEND'
  );
  assert.equal(
    expand('BEGIN\n    RETURN SELECT |* FROM customers;\nEND', { ...DEFAULTS, embeddedQueryLayout: 'aligned', maxLineLength: 16 }),
    'BEGIN\n    RETURN SELECT\n            ID,\n            NAME\n        FROM customers;\nEND'
  );
  assert.equal(
    expand('DO BEGIN\n    lt = SELECT |* FROM customers;\nEND', { ...DEFAULTS, embeddedQueryLayout: 'aligned', indentUnit: '\t' }),
    'DO BEGIN\n    lt = SELECT\n    \t\tID,\n    \t\tNAME\n    \tFROM customers;\nEND'
  );
  // a query laid out already: the clause after the list gives the column
  assert.equal(
    expand('DO BEGIN\n    lt = SELECT |*\n      FROM customers;\nEND', DEFAULTS),
    'DO BEGIN\n    lt = SELECT\n          ID,\n          NAME\n      FROM customers;\nEND'
  );
  // a subquery in parentheses is one level deeper than its line
  assert.equal(
    expand('SELECT id FROM orders WHERE customer_id IN (SELECT |* FROM customers)', DEFAULTS),
    'SELECT id FROM orders WHERE customer_id IN (SELECT\n        ID,\n        NAME\n    FROM customers)'
  );
  assert.equal(expand('SELECT id FROM orders WHERE customer_id IN (SELECT |*)', DEFAULTS), null);
});

test('layout: line length, commas, tabs and line breaks', () => {
  const long = { ...INLINE, maxLineLength: 40 };
  assert.equal(expand('SELECT |* FROM customers', long), 'SELECT ID, NAME FROM customers');
  assert.equal(
    expand('SELECT |* FROM orders o JOIN customers c ON c.id = o.customer_id', long),
    'SELECT\n    o.ID,\n    o.CUSTOMER_ID,\n    o.AMOUNT,\n    c.ID,\n    c.NAME\nFROM orders o JOIN customers c ON c.id = o.customer_id'
  );
  assert.equal(expand('SELECT |* FROM customers', { ...INLINE, spaceAfterComma: false }), 'SELECT ID,NAME FROM customers');
  assert.equal(expand('SELECT |* FROM customers', { ...DEFAULTS, commaPosition: 'leading' }), 'SELECT\n    ID\n  , NAME\nFROM customers');
  assert.equal(expand('SELECT\n    id\n  , |*\nFROM customers', { ...DEFAULTS, commaPosition: 'leading' }), 'SELECT\n    id\n  , ID\n  , NAME\nFROM customers');
  assert.equal(expand('SELECT |* FROM customers', { ...DEFAULTS, indentUnit: '\t' }), 'SELECT\n\tID,\n\tNAME\nFROM customers');
  assert.equal(expand('SELECT |* FROM customers', { ...DEFAULTS, indentUnit: '\t', commaPosition: 'leading' }), 'SELECT\n\tID\n\t, NAME\nFROM customers');
  assert.equal(expand('SELECT |* FROM customers', { ...DEFAULTS, eol: '\r\n' }), 'SELECT\r\n    ID,\r\n    NAME\r\nFROM customers');
  // a comment before the item stays
  assert.equal(expand('SELECT /* all */ |* FROM customers', DEFAULTS), 'SELECT /* all */\n    ID,\n    NAME\nFROM customers');
  // a tab counts as the tab size
  assert.equal(expand('\t\t\tSELECT |* FROM customers', { ...INLINE, maxLineLength: 40, tabSize: 8 }), '\t\t\tSELECT\n\t\t\t    ID,\n\t\t\t    NAME\n\t\t\tFROM customers');
});

// ---------------------------------------------------------------------------
// Not offered
// ---------------------------------------------------------------------------

test('not offered: references whose columns are not all known', () => {
  for (const code of [
    'SELECT |* FROM missing',
    'SELECT |* FROM part',
    'SELECT |* FROM orders, missing',
    'SELECT |* FROM "app::CV_SALES"',
    'SELECT |* FROM SYS.M_TABLES',
    'SELECT |* FROM (SELECT id + 1 FROM orders) d',
    'SELECT |* FROM (SELECT o.id, c.id FROM orders o, customers c) d',
    'SELECT |* FROM orders, sales.orders',
    'SELECT x.|* FROM orders o',
    'DO BEGIN SELECT |* FROM :lt; END',
  ]) {
    assert.equal(expand(code), null, code);
  }
  // the other reference of a join is known
  assert.equal(expand('SELECT o.|* FROM orders o, missing m'), 'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT FROM orders o, missing m');
});

test('not offered: a * that is no item of a select list, or away from the cursor', () => {
  for (const code of [
    'SELECT COUNT(|*) FROM orders',
    'SELECT id |* 2 FROM orders',
    'SELECT id * |2 FROM orders',
    'SELECT id FROM orders WHERE amount |* 2 > 1',
    'SELECT * FROM orders| WHERE amount > 1',
    '|SELECT * FROM orders',
    'SELECT [* FROM] orders',
    'SELECT * FROM orders -- |*',
    "SELECT '|*' FROM orders",
  ]) {
    assert.equal(expand(code), null, code);
  }
});

// ---------------------------------------------------------------------------
// The formatter's layout
// ---------------------------------------------------------------------------

/** Statements as the formatter would lay them out, and the `*` to expand: its number among the `*` of the text. */
const FORMATTED: readonly [string, number][] = [
  ['SELECT * FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.amount > 0;', 0],
  ['SELECT DISTINCT TOP 5 * FROM orders;', 0],
  ['SELECT id, o.* FROM orders o;', 0],
  ['DO BEGIN lt = SELECT * FROM orders WHERE id > 1; END;', 0],
  ['DO BEGIN lt = SELECT id, * FROM orders; END;', 0],
  ['DO BEGIN lt = SELECT * FROM orders UNION ALL SELECT * FROM orders; END;', 1],
  ['CREATE FUNCTION f RETURNS TABLE (a INT) AS BEGIN RETURN SELECT * FROM orders; END;', 0],
  ['INSERT INTO x SELECT * FROM orders;', 0],
  ['SELECT id FROM customers WHERE id IN (SELECT * FROM orders);', 0],
  ['SELECT * FROM (SELECT * FROM orders) d;', 1],
  ['SELECT * FROM (SELECT * FROM orders) d;', 0],
  ['WITH w AS (SELECT * FROM orders) SELECT * FROM w;', 0],
  ['DO BEGIN lt = WITH w AS (SELECT * FROM orders) SELECT * FROM w; END;', 1],
];

/** The formatted text with the `*` number `nth` expanded under the formatter options `user`. */
function expandFormatted(source: string, nth: number, user: PartialFormatterOptions): { formatted: string; expanded: string } {
  const o = resolveOptions(user);
  const formatted = format(source, o);
  let at = -1;
  for (let n = 0; n <= nth; n++) at = formatted.indexOf('*', at + 1);
  const refactor = expandStarRefactor(formatted, at, at, INDEX, starExpansionOptions(o));
  assert.ok(refactor, `${source} #${nth}`);
  const [e] = refactor.edits;
  return { formatted, expanded: formatted.slice(0, e.start) + e.newText + formatted.slice(e.end) };
}

test('layout: on formatted code, the expanded list is laid out as the formatter lays it out', () => {
  for (const embeddedQueryLayout of ['hanging', 'aligned', 'newLine'] as const) {
    for (const commaPosition of ['trailing', 'leading'] as const) {
      for (const indent of [{}, { indentSize: 2 }, { indentStyle: 'tabs' as const }]) {
        const user: PartialFormatterOptions = { embeddedQueryLayout, commaPosition, ...indent };
        for (const [source, nth] of FORMATTED) {
          const { formatted, expanded } = expandFormatted(source, nth, user);
          assert.notEqual(expanded, formatted);
          assert.equal(format(expanded, resolveOptions(user)), expanded, `${JSON.stringify(user)}\n${expanded}`);
        }
      }
    }
  }
});

test('layout: inline lists on formatted code stay as the formatter keeps them', () => {
  const user: PartialFormatterOptions = { oneItemPerLine: [] };
  for (const [source, nth] of FORMATTED) {
    const { expanded } = expandFormatted(source, nth, user);
    assert.equal(format(expanded, resolveOptions(user)), expanded, expanded);
  }
  assert.equal(expandFormatted('SELECT * FROM orders;', 0, user).expanded, 'SELECT ID, CUSTOMER_ID, AMOUNT\nFROM orders;\n');
});
