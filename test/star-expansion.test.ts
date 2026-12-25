/**
 * Expand `*` into columns (`docs/specs/diagnostics/sql-intellisense.md` §12). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { format } from '../src/formatter/formatter';
import { resolveOptions, type PartialFormatterOptions } from '../src/formatter/options';
import { analyzeDocument } from '../src/analyzer/dispatch';
import {
  expandAllStarsRefactor,
  expandStarRefactor,
  STAR_EXPANSION_ALL_TITLE,
  STAR_EXPANSION_TITLE,
  starExpansionActions,
  starExpansionOptions,
  type StarExpansionOptions,
} from '../src/sql/star-expansion';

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
    'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT,\n    c.ID, c.NAME\nFROM orders o JOIN customers c ON c.id = o.customer_id'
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
  assert.equal(expand('\t\t\tSELECT |* FROM customers', { ...INLINE, maxLineLength: 40, tabSize: 8 }), '\t\t\tSELECT ID, NAME\n\t\t\tFROM customers');
  assert.equal(expand('\t\t\tSELECT |* FROM orders', { ...INLINE, maxLineLength: 40, tabSize: 8 }), '\t\t\tSELECT ID,\n\t\t\t    CUSTOMER_ID,\n\t\t\t    AMOUNT\n\t\t\tFROM orders');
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

/** Lists with expressions, so that the formatter's break points other than commas count. */
const FILLED: readonly [string, number][] = [
  ...FORMATTED,
  ['SELECT o.amount * 2 + o.id AS doubled, o.* FROM orders o;', 1],
  ["SELECT 'order ' || o.id || ' of ' || o.customer_id AS label, c.*, o.amount FROM orders o, customers c;", 0],
  ['SELECT CASE WHEN o.amount BETWEEN 1 AND 100 OR o.id > 3 THEN 1 ELSE 0 END AS small, o.* FROM orders o;', 0],
  ['SELECT COALESCE(o.amount, 0) AS amount_or_zero, ROUND(o.amount, 2) AS rounded, o.* FROM orders o;', 0],
  ['DO BEGIN lt = SELECT o.id AS first_id, o.customer_id AS first_customer, c.* FROM orders o, customers c; END;', 0],
  ['DO BEGIN lt = SELECT DISTINCT TOP 10 o.*, c.name AS customer_name FROM orders o, customers c; END;', 0],
  ['SELECT o.*, CASE WHEN o.amount > 100 THEN 1 ELSE 0 END AS big FROM orders o;', 0],
  ['SELECT o.*, c.*, CASE WHEN o.amount > 100 THEN 1 ELSE 0 END AS big FROM orders o, customers c;', 1],
  ['SELECT id FROM customers WHERE id IN (SELECT o.customer_id AS cid, o.* FROM orders o);', 0],
  // breaks inside parentheses, and items after a CASE or a subquery that a wrap moved
  ['SELECT CONCAT(CONCAT(o.customer_id, o.amount), CONCAT(o.id, o.amount)) AS joined, o.* FROM orders o;', 0],
  ['SELECT o.id AS oid, COALESCE(o.amount, o.customer_id, CASE WHEN o.id > 3 THEN 1 ELSE 0 END) AS val, o.id AS again, o.* FROM orders o;', 0],
  ['SELECT o.id AS first_id, COALESCE(o.amount, (SELECT MAX(c.id) FROM customers c), o.customer_id) AS val, o.id AS again, o.* FROM orders o;', 0],
  ['DO BEGIN lt = SELECT GREATEST(o.id, o.amount, o.customer_id, o.id + o.amount) AS top_value, o.* FROM orders o; END;', 0],
  // breaks before the owner of a group, and a type that stays whole
  ['SELECT o.*, CAST(o.amount AS DECIMAL(15, 2)) AS rounded, RANK() OVER (PARTITION BY o.id ORDER BY o.amount) AS place FROM orders o;', 0],
  ['SELECT CAST(o.amount AS DECIMAL(15, 2)) AS rounded, RANK() OVER (PARTITION BY o.id ORDER BY o.amount) AS place, o.* FROM orders o;', 0],
  ['SELECT CASE WHEN o.id BETWEEN ABS(o.amount) AND ABS(o.customer_id) THEN 1 END AS a, o.* FROM orders o;', 0],
  // breaks before the words of a CASE
  ["SELECT o.id || CASE o.amount WHEN 1 THEN 'one' WHEN 2 THEN 'two' ELSE CASE WHEN o.id > 3 AND o.amount > 3 THEN 'many' END END || 'x' AS label, o.* FROM orders o;", 0],
];

test('layout: filled lines on formatted code are those that the formatter fills', () => {
  for (const maxLineLength of [30, 40, 50, 60, 80]) {
    for (const embeddedQueryLayout of ['hanging', 'aligned', 'newLine'] as const) {
      for (const extra of [{}, { indentSize: 2 }, { indentStyle: 'tabs' as const }, { caseLayout: 'inline' as const }]) {
        const user: PartialFormatterOptions = { oneItemPerLine: [], maxLineLength, embeddedQueryLayout, ...extra };
        for (const [source, nth] of FILLED) {
          const { formatted, expanded } = expandFormatted(source, nth, user);
          assert.notEqual(expanded, formatted);
          assert.equal(format(expanded, resolveOptions(user)), expanded, `${JSON.stringify(user)}\n${formatted}\n${expanded}`);
          // Expand all * into columns, on a list with several star items
          const all = expandAllStarsRefactor(formatted, formatted.indexOf('*'), INDEX, starExpansionOptions(resolveOptions(user)));
          if (!all) continue;
          const allExpanded = applyEdits(formatted, all.edits);
          assert.equal(format(allExpanded, resolveOptions(user)), allExpanded, `${JSON.stringify(user)}\n${allExpanded}`);
        }
      }
    }
  }
});

test('layout: filled lines', () => {
  const at = (max: number): StarExpansionOptions => ({ ...INLINE, maxLineLength: max });
  // the line of the END of a CASE is a line of its own, which continues one level deeper
  assert.equal(
    expand('SELECT CASE\n        WHEN o.id > 3 THEN 1\n    END AS small, o.|*\nFROM orders o', at(30)),
    'SELECT CASE\n        WHEN o.id > 3 THEN 1\n    END AS small, o.ID,\n        o.CUSTOMER_ID,\n        o.AMOUNT\nFROM orders o'
  );
  // items before the star item on earlier lines stay; the rest of the list fills on
  assert.equal(
    expand('SELECT o.id AS oid, o.customer_id AS cid,\n    o.amount AS amt, c.|*, o.id\nFROM orders o, customers c', at(38)),
    'SELECT o.id AS oid, o.customer_id AS cid,\n    o.amount AS amt, c.ID, c.NAME,\n    o.id\nFROM orders o, customers c'
  );
  // a break at the lowest depth: after the comma of the list, not inside the call
  assert.equal(
    expand('SELECT COALESCE(o.amount, 0) AS a, o.|* FROM orders o', at(44)),
    'SELECT COALESCE(o.amount, 0) AS a, o.ID,\n    o.CUSTOMER_ID, o.AMOUNT\nFROM orders o'
  );
  // a break that has to go inside the call: one level deeper for the parenthesis
  assert.equal(
    expand('SELECT COALESCE(o.amount, o.customer_id) AS a, o.|* FROM orders o', at(30)),
    'SELECT COALESCE(o.amount,\n        o.customer_id) AS a,\n    o.ID, o.CUSTOMER_ID,\n    o.AMOUNT\nFROM orders o'
  );
  // without a comma before the overflow, before a binary operator; the AND of BETWEEN is no break point
  assert.equal(
    expand('SELECT o.amount + o.customer_id + o.id AS total_of_three, o.|* FROM orders o', at(40)),
    'SELECT o.amount + o.customer_id\n    + o.id AS total_of_three, o.ID,\n    o.CUSTOMER_ID, o.AMOUNT\nFROM orders o'
  );
  assert.equal(
    expand('SELECT CASE WHEN o.amount BETWEEN 1 AND 100 OR o.id > 3 THEN 1 END AS s, o.|* FROM orders o', at(52)),
    'SELECT CASE WHEN o.amount BETWEEN 1 AND 100\n    OR o.id > 3 THEN 1 END AS s, o.ID,\n    o.CUSTOMER_ID, o.AMOUNT\nFROM orders o'
  );
  // without spaceAfterComma, a joined line break after a comma takes no space
  assert.equal(
    expand('SELECT o.id AS oid,o.customer_id AS cid,\n    c.|* FROM orders o, customers c', { ...at(40), spaceAfterComma: false }),
    'SELECT o.id AS oid,o.customer_id AS cid,\n    c.ID,c.NAME\nFROM orders o, customers c'
  );
  // the commas stay at the line ends with commaPosition leading
  assert.equal(
    expand('SELECT o.id AS oid, o.|* FROM orders o', { ...at(30), commaPosition: 'leading' }),
    'SELECT o.id AS oid, o.ID,\n    o.CUSTOMER_ID, o.AMOUNT\nFROM orders o'
  );
  // a CASE after the item: the part ends with the line of the item
  assert.equal(
    expand('SELECT o.|*, CASE WHEN o.amount > 100 THEN 1 END AS big,\n    o.id\nFROM orders o', at(30)),
    'SELECT o.ID, o.CUSTOMER_ID,\n    o.AMOUNT,\n    CASE WHEN o.amount > 100\n    THEN 1 END AS big,\n    o.id\nFROM orders o'
  );
  assert.equal(
    expand('SELECT o.|*, CASE WHEN o.amount > 100 THEN 1 END AS big,\n    o.id\nFROM orders o', at(50)),
    'SELECT o.ID, o.CUSTOMER_ID, o.AMOUNT,\n    CASE WHEN o.amount > 100 THEN 1 END AS big,\n    o.id\nFROM orders o'
  );
  // a comment in the line: one column per line
  assert.equal(
    expand('SELECT o.id /* key */, o.|* FROM orders o', at(30)),
    'SELECT o.id /* key */,\n    o.ID,\n    o.CUSTOMER_ID,\n    o.AMOUNT\nFROM orders o'
  );
});

// ---------------------------------------------------------------------------
// The QuickFix of HANA-PERF-004 (§12.2)
// ---------------------------------------------------------------------------

const BOTH = { quickfix: true, refactor: true } as const;

/** The `HANA-PERF-004` ranges that the analyzer reports in `text`. */
function selectStars(text: string, languageId = 'hdbprocedure'): { start: number; end: number }[] {
  return analyzeDocument({ text, languageId, options: { schemaIndex: INDEX } })
    .filter((d) => d.ruleId === 'HANA-PERF-004')
    .map(({ start, end }) => ({ start, end }));
}

const applyEdits = (text: string, edits: readonly { start: number; end: number; newText: string }[]): string =>
  [...edits].sort((a, b) => b.start - a.start).reduce((out, e) => out.slice(0, e.start) + e.newText + out.slice(e.end), text);

const PROCEDURE = 'PROCEDURE p (OUT et TABLE (id BIGINT)) AS\nBEGIN\n  lt = SELECT * FROM orders WHERE amount > 0;\n  et = SELECT id FROM :lt;\nEND';

test('QuickFix of HANA-PERF-004: offered from every position of the range, with the edits of the refactor', () => {
  const diagnosed = selectStars(PROCEDURE);
  assert.equal(diagnosed.length, 1);
  const [d] = diagnosed;
  assert.equal(PROCEDURE.slice(d.start, d.end), 'SELECT *');
  const star = d.end - 1;
  const refactor = expandStarRefactor(PROCEDURE, star, star, INDEX, DEFAULTS);
  assert.ok(refactor);
  for (let at = d.start; at <= d.end; at++) {
    const actions = starExpansionActions(PROCEDURE, at, at, diagnosed, BOTH, INDEX, DEFAULTS);
    assert.equal(actions.length, 1, `at ${at}`);
    const [fix] = actions;
    assert.equal(fix.kind, 'quickfix');
    assert.equal(fix.diagnostic, 0);
    assert.equal(fix.title, STAR_EXPANSION_TITLE);
    assert.equal(fix.star, star);
    assert.deepEqual(fix.edits, refactor.edits);
  }
  // a selection over the whole range
  const [fix] = starExpansionActions(PROCEDURE, d.start, d.end, diagnosed, BOTH, INDEX, DEFAULTS);
  assert.equal(fix.kind, 'quickfix');
});

test('QuickFix of HANA-PERF-004: the reported * of a qualified item when another star item cannot be expanded', () => {
  const text = 'PROCEDURE p AS\nBEGIN\n  lt = SELECT o.*, m.* FROM orders o JOIN missing m ON m.id = o.id;\nEND';
  const diagnosed = selectStars(text);
  assert.equal(diagnosed.length, 1);
  assert.equal(text.slice(diagnosed[0].start, diagnosed[0].end), 'SELECT o.*');
  // the cursor on `SELECT`: the QuickFix for `o.*` alone
  const atSelect = starExpansionActions(text, diagnosed[0].start, diagnosed[0].start, diagnosed, BOTH, INDEX, INLINE);
  assert.deepEqual(atSelect.map((a) => [a.kind, a.title]), [['quickfix', STAR_EXPANSION_TITLE]]);
  assert.match(applyEdits(text, atSelect[0].edits), /SELECT o\.ID, o\.CUSTOMER_ID, o\.AMOUNT, m\.\* FROM/);
  assert.equal(expandAllStarsRefactor(text, diagnosed[0].end - 1, INDEX, INLINE), null);
  // the cursor on `m.*`, which the warning does not report: the QuickFix for `o.*` comes only with its diagnostic
  const mStar = text.indexOf('m.*') + 2;
  assert.deepEqual(starExpansionActions(text, mStar, mStar, diagnosed, BOTH, INDEX, INLINE).map((a) => a.kind), ['quickfix']);
  assert.deepEqual(starExpansionActions(text, mStar, mStar, [], BOTH, INDEX, INLINE), []);
});

test('QuickFix of HANA-PERF-004: no refactor duplicate; the refactor for a * without the diagnostic', () => {
  const diagnosed = selectStars(PROCEDURE);
  const star = diagnosed[0].end - 1;
  // on the `*` itself: the QuickFix only
  assert.deepEqual(starExpansionActions(PROCEDURE, star, star, diagnosed, BOTH, INDEX, DEFAULTS).map((a) => a.kind), ['quickfix']);
  // without the diagnostic (the rule off or suppressed): the refactor
  assert.deepEqual(starExpansionActions(PROCEDURE, star, star, [], BOTH, INDEX, DEFAULTS).map((a) => a.kind), ['refactor']);
  // a suppressed warning, and a query that the rule leaves out (`EXISTS (SELECT * ...)`): the refactor
  for (const text of [
    'PROCEDURE p AS\nBEGIN\n  -- hanasql-analyze-disable-next-line HANA-PERF-004\n  lt = SELECT * FROM orders;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT id FROM customers c WHERE EXISTS (SELECT * FROM orders);\nEND',
  ]) {
    const none = selectStars(text);
    assert.deepEqual(none, [], text);
    const at = text.indexOf('*');
    assert.deepEqual(starExpansionActions(text, at, at, none, BOTH, INDEX, INLINE).map((a) => a.kind), ['refactor'], text);
  }
  // the second star item of a list
  const text = 'PROCEDURE p AS\nBEGIN\n  lt = SELECT *, * FROM orders;\nEND';
  const second = text.lastIndexOf('*');
  assert.deepEqual(
    starExpansionActions(text, second, second, selectStars(text), BOTH, INDEX, INLINE).map((a) => [a.kind, a.title]),
    [
      ['quickfix', STAR_EXPANSION_ALL_TITLE],
      ['refactor', STAR_EXPANSION_TITLE],
    ]
  );
});

test('QuickFix of HANA-PERF-004: the kinds that the request accepts', () => {
  const diagnosed = selectStars(PROCEDURE);
  const star = diagnosed[0].end - 1;
  const kinds = (quickfix: boolean, refactor: boolean): string[] =>
    starExpansionActions(PROCEDURE, star, star, diagnosed, { quickfix, refactor }, INDEX, DEFAULTS).map((a) => a.kind);
  assert.deepEqual(kinds(true, false), ['quickfix']);
  assert.deepEqual(kinds(false, true), ['refactor']);
  assert.deepEqual(kinds(false, false), []);
  // from `SELECT`, a request for refactors only finds no star item at the cursor
  const at = diagnosed[0].start;
  assert.deepEqual(starExpansionActions(PROCEDURE, at, at, diagnosed, { quickfix: false, refactor: true }, INDEX, DEFAULTS), []);
});

test('QuickFix of HANA-PERF-004: not offered when the refactor would not be, or for a stale range', () => {
  for (const text of [
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT * FROM missing;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT * FROM orders o JOIN missing m ON m.id = o.id;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT p.* FROM part p;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT * FROM "app::CV_SALES";\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT * FROM orders, (SELECT id + 1 FROM orders) d;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT * FROM orders, sales.orders;\nEND',
  ]) {
    const diagnosed = selectStars(text);
    assert.equal(diagnosed.length, 1, text);
    for (const at of [diagnosed[0].start, diagnosed[0].end - 1]) {
      assert.deepEqual(starExpansionActions(text, at, at, diagnosed, BOTH, INDEX, INLINE), [], text);
    }
  }
  // the range of an older analysis that no longer ends at the `*`
  const diagnosed = selectStars(PROCEDURE);
  const shifted = 'X' + PROCEDURE;
  assert.deepEqual(starExpansionActions(shifted, diagnosed[0].start, diagnosed[0].start, diagnosed, BOTH, INDEX, DEFAULTS), []);
});

/**
 * The text after expanding the `count` star items of the statement `lt = ...` one by one with `Expand * into columns`,
 * left to right: each time the first `*` that is left.
 */
function expandEach(text: string, count: number, options: StarExpansionOptions): string {
  let out = text;
  for (let n = 0; n < count; n++) {
    const at = out.indexOf('*', out.indexOf('lt ='));
    const one = expandStarRefactor(out, at, at, INDEX, options);
    assert.ok(one, `${out} @${at}`);
    out = applyEdits(out, one.edits);
  }
  return out;
}

const starsIn = (text: string, statement: string): number[] => {
  const at = text.indexOf(statement);
  return [...statement.matchAll(/\*/g)].map((m) => at + (m.index ?? 0));
};

test('Expand all * into columns: the QuickFix of a list with several star items, the single refactor beside it', () => {
  const text = 'PROCEDURE p AS\nBEGIN\n  lt = SELECT o.*, c.* FROM orders o JOIN customers c ON c.id = o.customer_id;\nEND';
  const diagnosed = selectStars(text);
  assert.equal(diagnosed.length, 1);
  const [oStar, cStar] = starsIn(text, 'o.*, c.*');
  // the cursor on `SELECT`: the QuickFix for the whole list
  const atSelect = starExpansionActions(text, diagnosed[0].start, diagnosed[0].start, diagnosed, BOTH, INDEX, INLINE);
  assert.deepEqual(atSelect.map((a) => [a.kind, a.title, a.diagnostic]), [['quickfix', STAR_EXPANSION_ALL_TITLE, 0]]);
  assert.equal(atSelect[0].star, oStar);
  assert.equal(atSelect[0].edits.length, 1);
  assert.match(applyEdits(text, atSelect[0].edits), /lt = SELECT o\.ID, o\.CUSTOMER_ID, o\.AMOUNT, c\.ID, c\.NAME FROM orders o/);
  // on `o.*`, the end of the warning: the QuickFix, and the refactor for `o.*` alone
  const atO = starExpansionActions(text, oStar, oStar, diagnosed, BOTH, INDEX, INLINE);
  assert.deepEqual(atO.map((a) => [a.kind, a.title]), [
    ['quickfix', STAR_EXPANSION_ALL_TITLE],
    ['refactor', STAR_EXPANSION_TITLE],
  ]);
  assert.match(applyEdits(text, atO[1].edits), /SELECT o\.ID, o\.CUSTOMER_ID, o\.AMOUNT, c\.\* FROM/);
  // on `c.*`, past the warning, the request holds no diagnostic: both refactors
  const atC = starExpansionActions(text, cStar, cStar, [], BOTH, INDEX, INLINE);
  assert.deepEqual(atC.map((a) => [a.kind, a.title]), [
    ['refactor', STAR_EXPANSION_TITLE],
    ['refactor', STAR_EXPANSION_ALL_TITLE],
  ]);
  assert.match(applyEdits(text, atC[0].edits), /SELECT o\.\*, c\.ID, c\.NAME FROM/);
  assert.deepEqual(applyEdits(text, atC[1].edits), applyEdits(text, atSelect[0].edits));
  // a request for refactors only on `o.*` gets both refactors; one for QuickFixes only, the QuickFix
  assert.deepEqual(starExpansionActions(text, oStar, oStar, diagnosed, { quickfix: false, refactor: true }, INDEX, INLINE).map((a) => [a.kind, a.title]), [
    ['refactor', STAR_EXPANSION_TITLE],
    ['refactor', STAR_EXPANSION_ALL_TITLE],
  ]);
  assert.deepEqual(starExpansionActions(text, oStar, oStar, diagnosed, { quickfix: true, refactor: false }, INDEX, INLINE).map((a) => a.title), [STAR_EXPANSION_ALL_TITLE]);
});

test('Expand all * into columns: the edit equals the single expansions applied from left to right', () => {
  for (const statement of [
    'SELECT o.*, c.* FROM orders o JOIN customers c ON c.id = o.customer_id',
    'SELECT o.id AS oid, o.*, 1 AS flag, c.* FROM orders o, customers c',
    'SELECT *, o.* FROM orders o',
    'SELECT DISTINCT c.*, o.* FROM orders o, customers c WHERE o.customer_id = c.id',
    'SELECT x.*, y.* FROM odd x, odd y',
  ]) {
    const text = `PROCEDURE p AS\nBEGIN\n  lt = ${statement};\nEND`;
    const stars = starsIn(text, statement);
    for (const options of [INLINE, DEFAULTS, { ...DEFAULTS, commaPosition: 'leading' as const }, { ...INLINE, maxLineLength: 40 }]) {
      for (const at of stars) {
        const all = expandAllStarsRefactor(text, at, INDEX, options);
        assert.ok(all, statement);
        assert.equal(all.title, STAR_EXPANSION_ALL_TITLE);
        assert.equal(all.star, stars[0]);
        assert.equal(applyEdits(text, all.edits), expandEach(text, stars.length, options), statement);
      }
    }
  }
  const expandAll = (text: string): string | null => {
    const all = expandAllStarsRefactor(text, text.indexOf('*'), INDEX, INLINE);
    return all && applyEdits(text, all.edits);
  };
  assert.equal(
    expandAll('SELECT o.id AS oid, o.*, 1 AS flag, c.* FROM orders o, customers c'),
    'SELECT o.id AS oid, o.ID, o.CUSTOMER_ID, o.AMOUNT, 1 AS flag, c.ID, c.NAME FROM orders o, customers c'
  );
  // a statement that quotes its names quotes the columns of every item
  assert.equal(
    expandAll('SELECT "O".*, "C".* FROM orders "O", customers "C"'),
    'SELECT "O"."ID", "O"."CUSTOMER_ID", "O"."AMOUNT", "C"."ID", "C"."NAME" FROM orders "O", customers "C"'
  );
});

test('Expand all * into columns: not offered for one star item or a star item that cannot be expanded; other lists stay', () => {
  assert.equal(expandAllStarsRefactor('SELECT * FROM orders', 7, INDEX, INLINE), null);
  assert.equal(expandAllStarsRefactor('SELECT o.*, m.* FROM orders o, missing m', 9, INDEX, INLINE), null);
  assert.equal(expandAllStarsRefactor('SELECT o.*, p.* FROM orders o, part p', 9, INDEX, INLINE), null);
  // `at` must be the `*` of a star item
  assert.equal(expandAllStarsRefactor('SELECT o.*, c.* FROM orders o, customers c', 7, INDEX, INLINE), null);
  assert.equal(expandAllStarsRefactor('SELECT COUNT(*), o.*, c.* FROM orders o, customers c GROUP BY o.id', 13, INDEX, INLINE), null);
  // star items of a subquery and of another branch belong to other lists
  for (const [text, expected] of [
    [
      'SELECT *, * FROM orders UNION ALL SELECT * FROM orders',
      'SELECT ID, CUSTOMER_ID, AMOUNT, ID, CUSTOMER_ID, AMOUNT FROM orders UNION ALL SELECT * FROM orders',
    ],
    [
      'SELECT d.*, c.* FROM (SELECT * FROM orders) d, customers c',
      'SELECT d.ID, d.CUSTOMER_ID, d.AMOUNT, c.ID, c.NAME FROM (SELECT * FROM orders) d, customers c',
    ],
  ] as const) {
    const all = expandAllStarsRefactor(text, text.indexOf('*'), INDEX, INLINE);
    assert.ok(all, text);
    assert.equal(applyEdits(text, all.edits), expected);
    assert.equal(expandAllStarsRefactor(text, text.lastIndexOf('*'), INDEX, INLINE), null, text);
  }
});

test('QuickFix of HANA-PERF-004: the result has no warning for that *, and formatting it changes nothing', () => {
  const sources = [
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT o.*, c.* FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.amount > 0;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT o.id AS oid, o.*, 1 AS flag, c.* FROM orders o, customers c WHERE o.customer_id = c.id;\nEND',
    'PROCEDURE p AS\nBEGIN\n  lt = SELECT DISTINCT *, * FROM orders;\nEND',
    PROCEDURE,
    'PROCEDURE p (OUT et TABLE (id BIGINT, name NVARCHAR(60))) AS\nBEGIN\n  et = SELECT c.* FROM customers c WHERE c.id > 0;\nEND',
    'FUNCTION f RETURNS TABLE (id BIGINT, customer_id INTEGER, amount DECIMAL(15, 2)) AS\nBEGIN\n  RETURN SELECT DISTINCT * FROM orders;\nEND',
  ];
  for (const embeddedQueryLayout of ['hanging', 'aligned', 'newLine'] as const) {
    for (const user of [{ commaPosition: 'trailing' }, { commaPosition: 'leading' }, { oneItemPerLine: [] }] as const) {
      const o = resolveOptions({ embeddedQueryLayout, ...user });
      for (const source of sources) {
        const languageId = source.startsWith('FUNCTION') ? 'hdbfunction' : 'hdbprocedure';
        const formatted = format(source, o);
        const diagnosed = selectStars(formatted, languageId);
        assert.equal(diagnosed.length, 1, formatted);
        const [fix] = starExpansionActions(formatted, diagnosed[0].start, diagnosed[0].start, diagnosed, BOTH, INDEX, starExpansionOptions(o));
        assert.equal(fix?.kind, 'quickfix', formatted);
        assert.equal(fix.title, (formatted.match(/\*/g) ?? []).length > 1 ? STAR_EXPANSION_ALL_TITLE : STAR_EXPANSION_TITLE);
        const fixed = applyEdits(formatted, fix.edits);
        assert.deepEqual(selectStars(fixed, languageId), [], fixed);
        assert.equal(format(fixed, o), fixed, `${embeddedQueryLayout} ${JSON.stringify(user)}\n${fixed}`);
      }
    }
  }
});
