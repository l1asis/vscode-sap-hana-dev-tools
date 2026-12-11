/**
 * `HANA-LINT-413` (`docs/specs/diagnostics/type-rules.md` §14): a table type name of a parameter, variable or `RETURNS`,
 * or the name after `TABLE LIKE` / `ROW LIKE`, that the workspace schema index does not hold, close to a name it holds.
 * Positive and negative cases per position, the closeness rules, the QuickFix text, and silence without the index.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';
import { indexNames, readsAny } from '../src/analyzer/workspace-analysis';

const RULE = 'HANA-LINT-413';
const ROOT = 'mem://ws';
const CALLER = `${ROOT}/src/p_main.hdbprocedure`;

const FILES: Record<string, [string, string]> = {
  'src/tt_orders.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_orders" AS TABLE (id INTEGER, amount DECIMAL(15, 2))'],
  'src/tt_lines.hdbtabletype': ['hdbtabletype', 'TYPE "tt_lines" AS TABLE (id INTEGER)'],
  'src/tt_items.hdbtabletype': ['hdbtabletype', 'TYPE TT_ITEMS AS TABLE (id INTEGER)'],
  'src/tt_totals.hdbtabletype': ['hdbtabletype', 'TYPE "sales.core::tt_totals" AS TABLE (id INTEGER)'],
  'src/tt_order_a.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_order_a" AS TABLE (id INTEGER)'],
  'src/tt_order_b.hdbtabletype': ['hdbtabletype', 'TYPE "app::tt_order_b" AS TABLE (id INTEGER)'],
  'src/tt_schema.hdbtabletype': ['hdbtabletype', 'TYPE "S1"."app::tt_schema" AS TABLE (id INTEGER)'],
  'src/orders.hdbtable': ['hdbtable', 'COLUMN TABLE "app::orders" (id INTEGER PRIMARY KEY, amount DECIMAL(15, 2))'],
  'src/order_items.hdbtable': ['hdbtable', 'COLUMN TABLE order_items (id INTEGER)'],
  'src/open_orders.hdbview': ['hdbview', 'VIEW "app::open_orders" AS SELECT id FROM "app::orders"'],
  'src/syn.hdbsynonym': ['hdbsynonym', JSON.stringify({ 'app::tt_alias': { target: { object: 'app::tt_orders' } } })],
  'demo/sales/STRUCT_ORDERS.hdbstructure': ['hdbstructure', 'table.columns = [{name = "ID"; sqlType = INTEGER;}];'],
};

function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const INDEX = indexOf(FILES);
const withIndex = (file = CALLER): Partial<AnalyzerOptions> => ({ schemaIndex: INDEX, schemaIndexFile: file });

/** A procedure with `params` and `body` lines. */
function procedure(params: string[], ...body: string[]): string {
  return [`PROCEDURE "app::p_main" (${params.join(', ')})`, 'LANGUAGE SQLSCRIPT AS BEGIN', ...body.map((l) => `  ${l}`), 'END'].join('\n');
}

interface Finding {
  readonly at: string;
  readonly message: string;
  readonly fixes: string[];
  readonly severity: string;
}

function findings(text: string, options: Partial<AnalyzerOptions> = withIndex(), languageId = 'hdbprocedure'): Finding[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start)
    .map((d) => ({ at: text.slice(d.start, d.end), message: d.message, fixes: d.fixes.map((f) => f.title), severity: d.severity }));
}

/** The fixed text of the preferred QuickFix of the one finding. */
function fixed(text: string): string {
  const [d] = analyzeDocument({ languageId: 'hdbprocedure', text, options: withIndex() }).filter((x) => x.ruleId === RULE);
  const [edit] = d.fixes[0].edits;
  return text.slice(0, edit.start) + edit.newText + text.slice(edit.end);
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

test('a close table type name of a parameter is a warning with a QuickFix', () => {
  const text = procedure(['IN it_orders "app::tt_ordrs"', 'OUT ev_n INTEGER']);
  assert.deepEqual(findings(text), [
    {
      at: '"app::tt_ordrs"',
      message: 'No table type of the workspace is named "app::tt_ordrs". Did you mean "app::tt_orders"?',
      fixes: ['Replace \'"app::tt_ordrs"\' with \'"app::tt_orders"\''],
      severity: 'warning',
    },
  ]);
  assert.match(fixed(text), /IN it_orders "app::tt_orders",/);
});

test('DECLARE, a header declaration, SEARCH KEY and several names of one declaration', () => {
  const text = [
    'PROCEDURE "app::p_main" (IN iv_n INTEGER)',
    'LANGUAGE SQLSCRIPT AS',
    '  lt_head "app::tt_ordrs";',
    'BEGIN',
    '  DECLARE lt_a, lt_b "app::tt_ordrs";',
    '  DECLARE lt_k "app::tt_ordrs" SEARCH KEY (id);',
    '  DECLARE lt_n "app::tt_ordrs" NOT NULL;',
    'END',
  ].join('\n');
  assert.deepEqual(
    findings(text).map((f) => f.at),
    ['"app::tt_ordrs"', '"app::tt_ordrs"', '"app::tt_ordrs"', '"app::tt_ordrs"']
  );
});

test('RETURNS <table type> of a table function', () => {
  const text = 'FUNCTION "app::f_rows" (IN iv_n INTEGER)\nRETURNS "app::tt_ordrs"\nAS BEGIN\n  RETURN SELECT 1 AS id, 2 AS amount FROM dummy;\nEND';
  assert.deepEqual(
    findings(text, withIndex(), 'hdbfunction').map((f) => f.message),
    ['No table type of the workspace is named "app::tt_ordrs". Did you mean "app::tt_orders"?']
  );
  // A scalar return value and an inline table are no table type names.
  const scalar = 'FUNCTION "app::f_one" (IN iv_n INTEGER)\nRETURNS rv_ordrs INTEGER\nAS BEGIN\n  rv_ordrs = 1;\nEND';
  assert.deepEqual(findings(scalar, withIndex(), 'hdbfunction'), []);
});

test('parameters of a library member and of a DO block', () => {
  const library = 'LIBRARY "app::lib" AS BEGIN\n  PUBLIC PROCEDURE p_one (IN it_orders "app::tt_ordrs") AS BEGIN\n  END;\nEND';
  assert.deepEqual(findings(library, withIndex(), 'hdblibrary').map((f) => f.at), ['"app::tt_ordrs"']);
  const block = 'DO (IN it_orders "app::tt_ordrs" => orders_tab)\nBEGIN\nEND;';
  assert.deepEqual(findings(block, withIndex(`${ROOT}/src/run.sql`), 'sql').map((f) => f.at), ['"app::tt_ordrs"']);
});

test('TABLE LIKE and ROW LIKE suggest tables and views, not table types', () => {
  const text = procedure(
    ['IN iv_n INTEGER'],
    'DECLARE lt_t TABLE LIKE "app::ordrs";',
    'DECLARE lr_v ROW LIKE "app::open_ordrs";',
    'DECLARE lt_x TABLE LIKE "app::tt_ordrs";',
    'DECLARE lt_i TABLE LIKE order_itms;'
  );
  assert.deepEqual(findings(text).map((f) => f.message), [
    'No table or view of the workspace is named "app::ordrs". Did you mean "app::orders"?',
    'No table or view of the workspace is named "app::open_ordrs". Did you mean "app::open_orders"?',
    'No table or view of the workspace is named order_itms. Did you mean order_items?',
  ]);
});

// ---------------------------------------------------------------------------
// Close names
// ---------------------------------------------------------------------------

test('an exact match, a synonym and an object of another kind are no findings', () => {
  const text = procedure(['IN it_a "app::tt_orders"', 'IN it_b "app::tt_alias"', 'IN it_c "app::orders"', 'IN it_d tt_items']);
  assert.deepEqual(findings(text), []);
});

test('a name with nothing close, a short name and a missing namespace are no findings', () => {
  const text = procedure(['IN it_a "app::tt_customers"', 'IN it_b "app::tt"', 'IN it_c tt_orders', 'IN it_d "other::tt_orders"']);
  assert.deepEqual(findings(text), []);
});

test('only the letter case differs: the name is quoted as the index holds it', () => {
  const text = procedure(['IN it_a tt_lines', 'IN it_b "APP::TT_ORDERS"']);
  assert.deepEqual(findings(text).map((f) => [f.at, f.fixes[0]]), [
    ['tt_lines', 'Replace \'tt_lines\' with \'"tt_lines"\''],
    ['"APP::TT_ORDERS"', 'Replace \'"APP::TT_ORDERS"\' with \'"app::tt_orders"\''],
  ]);
});

test('an unquoted name keeps its letter case; a close namespace is suggested', () => {
  const text = procedure(['IN it_a tt_itms', 'IN it_b "sales.cor::tt_totals"']);
  assert.deepEqual(findings(text).map((f) => f.fixes[0]), [
    "Replace 'tt_itms' with 'tt_items'",
    'Replace \'"sales.cor::tt_totals"\' with \'"sales.core::tt_totals"\'',
  ]);
});

test('a name and a namespace that both differ are not close; two equally close names are a tie', () => {
  const text = procedure(['IN it_a "ap::tt_ordrs"', 'IN it_b "app::tt_order_c"']);
  assert.deepEqual(findings(text), []);
});

test('a schema limits the candidates to the objects of that schema', () => {
  const text = procedure(['IN it_a s1."app::tt_schma"', 'IN it_b other."app::tt_schma"', 'IN it_c other."app::tt_orders"']);
  assert.deepEqual(findings(text).map((f) => [f.at, f.message]), [
    ['"app::tt_schma"', 'No table type of the workspace is named s1."app::tt_schma". Did you mean "app::tt_schema"?'],
  ]);
});

test('an object named by its file is suggested with its package', () => {
  const text = procedure(['IN it_a "demo.sales::STRUCT_ORDRS"']);
  assert.deepEqual(findings(text).map((f) => f.fixes[0]), ['Replace \'"demo.sales::STRUCT_ORDRS"\' with \'"demo.sales::STRUCT_ORDERS"\'']);
});

// ---------------------------------------------------------------------------
// Not reported
// ---------------------------------------------------------------------------

test('built-in types, their misspellings and the other type forms are no table type names', () => {
  const text = procedure(
    ['IN iv_a INTEGER', 'IN iv_b NVARCHAR(10)', 'IN it_c TABLE (id INTEGER)', 'IN it_d TABLE (...)'],
    'DECLARE lv_e INTEGR;',
    'DECLARE la_f INTEGER ARRAY;',
    'DECLARE lv_g LIKE "app::ordrs".id;',
    'DECLARE lv_h AUTO = 1;',
    'DECLARE CURSOR c_rows (iv_ordrs INTEGER) FOR SELECT 1 AS id FROM dummy;'
  );
  assert.deepEqual(findings(text), []);
});

test('a table variable after LIKE and a name the script creates are no findings', () => {
  const like = procedure(['IN iv_n INTEGER'], 'DECLARE order_item TABLE (id INTEGER);', 'DECLARE lt_c TABLE LIKE order_item;', 'DECLARE lt_d TABLE LIKE :order_item;');
  assert.deepEqual(findings(like), []);
  const script = [
    'CREATE TYPE "app::tt_ordrs" AS TABLE (id INTEGER);',
    'CREATE PROCEDURE "app::p_main" (IN it_orders "app::tt_ordrs") AS BEGIN',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(script, withIndex(`${ROOT}/src/setup.sql`), 'sql'), []);
});

test('a candidate only in the analyzed file is no suggestion', () => {
  const text = procedure(['IN it_orders "app::tt_ordrs"']);
  assert.deepEqual(findings(text, withIndex(`${ROOT}/src/tt_orders.hdbtabletype`)), []);
});

test('without the index the rule is silent', () => {
  const text = procedure(['IN it_orders "app::tt_ordrs"'], 'DECLARE lt_t TABLE LIKE "app::ordrs";');
  assert.deepEqual(findings(text, {}), []);
});

// ---------------------------------------------------------------------------
// Updates (workspace-index.md §4.4): a close name announced elsewhere concerns the document
// ---------------------------------------------------------------------------

/**
 * Sets (or with `text` undefined, deletes) `path` in `index`, as the index does on a change, and tells whether the
 * names it announces concern `doc`.
 */
function change(index: SchemaIndex, doc: string, path: string, languageId: string, text: string | undefined): boolean {
  const key = `${ROOT}/${path}`;
  const before = index.contentOf(key);
  const after = text === undefined ? undefined : extractSchemaContent({ text, languageId, file: key, root: ROOT, path });
  if (after) index.set(key, after);
  else index.delete(key);
  return readsAny(indexNames(doc, 'hdbprocedure'), changedSignatureNames(before, after));
}

test('updates: a close object removed, added, or joined by an equally close one concerns the document', () => {
  const doc = procedure(['IN it_orders "app::tt_ordrs"']);
  const index = new SchemaIndex();
  const opts = { schemaIndex: index, schemaIndexFile: CALLER };
  const orders = 'TYPE "app::tt_orders" AS TABLE (id INTEGER)';
  assert.equal(change(index, doc, 'src/tt_orders.hdbtabletype', 'hdbtabletype', orders), true);
  assert.deepEqual(findings(doc, opts).map((f) => f.at), ['"app::tt_ordrs"']);
  // A second name as close: a tie, and no suggestion.
  assert.equal(change(index, doc, 'src/tt_ordrz.hdbtabletype', 'hdbtabletype', 'TYPE "app::tt_ordrz" AS TABLE (id INTEGER)'), true);
  assert.deepEqual(findings(doc, opts), []);
  assert.equal(change(index, doc, 'src/tt_ordrz.hdbtabletype', 'hdbtabletype', undefined), true);
  assert.equal(findings(doc, opts).length, 1);
  // The suggested object removed.
  assert.equal(change(index, doc, 'src/tt_orders.hdbtabletype', 'hdbtabletype', undefined), true);
  assert.deepEqual(findings(doc, opts), []);
});

test('updates: the same letters in another case concern the document; an unrelated or short name does not', () => {
  const doc = procedure(['IN it_lines tt_lines', 'IN it_x "app::tt"']);
  const index = new SchemaIndex();
  assert.equal(change(index, doc, 'src/tt_lines.hdbtabletype', 'hdbtabletype', 'TYPE "tt_lines" AS TABLE (id INTEGER)'), true);
  assert.equal(change(index, doc, 'src/tt_customers.hdbtabletype', 'hdbtabletype', 'TYPE "app::tt_customers" AS TABLE (id INTEGER)'), false);
  // "app::tt" has fewer than five characters: a name one edit away is not close.
  assert.equal(change(index, doc, 'src/tt_x.hdbtabletype', 'hdbtabletype', 'TYPE "app::tx" AS TABLE (id INTEGER)'), false);
});
