/**
 * Table data checks of `.hdbtabledata` files (`docs/specs/diagnostics/tabledata-rules.md`): `HANA-LINT-501` – `507`,
 * the data files of the workspace index (`workspace-index.md` §2.13), and completion, hover and definition (§4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { csvFields, DATA_FILE_LANGUAGE, dataFileFacts, findDataFile, isDataFilePath } from '../src/analyzer/tabledata-source';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { indexNames, readsAny } from '../src/analyzer/workspace-analysis';
import { tableDataCompletions, tableDataDefinitions, tableDataHover } from '../src/sql/tabledata-intellisense';

const ROOT = 'mem://ws';
const OTHER = 'mem://other';
const FROM = `${ROOT}/db/src/load.hdbtabledata`;

const languageOf = (p: string): string => (isDataFilePath(p) ? DATA_FILE_LANGUAGE : p.slice(p.lastIndexOf('.') + 1));

function add(index: SchemaIndex, p: string, text: string, root = ROOT): void {
  const file = `${root}/${p}`;
  index.set(file, extractSchemaContent({ text, languageId: languageOf(p), file, root, path: p }));
}

const FILES: Record<string, string> = {
  'db/src/ORDERS.hdbtable': 'COLUMN TABLE "shop::ORDERS" (ORDER_ID INTEGER PRIMARY KEY, AMOUNT DECIMAL(15, 2), ORIGIN NVARCHAR(10))',
  'db/src/PARTIAL.hdbtable': 'COLUMN TABLE "shop::PARTIAL" LIKE "shop::ORDERS"',
  'db/src/TEXTS.hdbtable': 'COLUMN TABLE "shop::TEXTS" (OBJECT NVARCHAR(20), LANGUAGE NVARCHAR(5), KEY NVARCHAR(40), VALUE NVARCHAR(200))',
  'db/src/V.hdbview': 'VIEW "shop::V" AS SELECT ORDER_ID FROM "shop::ORDERS"',
  'db/src/T.hdbtabletype': 'TYPE "shop::TT" AS TABLE (A INTEGER)',
  'db/src/syn.hdbsynonym': '{ "shop::SYN": { "target": { "object": "shop::ORDERS" } }, "shop::FAR": { "target": { "object": "ELSEWHERE", "schema": "EXT" } } }',
  'db/src/po.hdbcds': 'namespace shop; context PurchaseOrder { entity Header { key PURCHASEORDERID : Integer; NOTE : String(10); }; entity Item { key POHeader : Association to Header; key ITEM : Integer; }; };',
  'db/src/data/orders.csv': 'order_id,net_amount,origin\n1,2.5,web\n',
  'db/src/data/semi.csv': '"order_id";"net ""amount""";origin\n',
  'db/src/data/plain.csv': '1,2,3\n',
  'db/src/data/empty.csv': '',
  'db/src/data/Mixed.csv': 'A\n',
  'db/src/i18n/texts_en.properties': 'KEY_1=First\n',
  'db/src/i18n/multi_en.properties': '#!tabledata\n#{ "multi_key_separator": "." }\na.b=c\n',
  'db/src/twice/a/dup.csv': 'X\n',
  'db/src/twice/b/dup.csv': 'Y\n',
  'db/src/shop/data/ns.csv': 'ORDER_ID\n',
  'db/src/other/ns.csv': 'NOPE\n',
};

function makeIndex(complete = true): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, text] of Object.entries(FILES)) add(index, p, text);
  // the same name as a view in another workspace folder: the table of this one counts (§2.2)
  add(index, 'src/ORDERS2.hdbview', 'VIEW "shop::ORDERS" AS SELECT 1 AS ONE FROM DUMMY', OTHER);
  add(index, 'src/far.csv', 'A\n', OTHER);
  if (complete) index.markComplete();
  return index;
}

const INDEX = makeIndex();

interface Import {
  target?: string;
  source?: Record<string, unknown>;
  mappings?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  extra?: Record<string, unknown>;
}

/** An `.hdbtabledata` text with one import per entry, one key per line. */
function tableData(...imports: Import[]): string {
  const items = imports.map((i) => {
    const entries = [
      ...(i.target !== undefined ? [`"target_table": ${JSON.stringify(i.target)}`] : []),
      ...(i.source ? [`"source_data": ${JSON.stringify(i.source)}`] : []),
      ...(i.settings ? [`"import_settings": ${JSON.stringify(i.settings)}`] : []),
      ...(i.mappings ? [`"column_mappings": ${JSON.stringify(i.mappings)}`] : []),
      ...Object.entries(i.extra ?? {}).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`),
    ];
    return `    {\n      ${entries.join(',\n      ')}\n    }`;
  });
  return `{\n  "format_version": 1,\n  "imports": [\n${items.join(',\n')}\n  ]\n}\n`;
}

const csv = (file: string, more: Record<string, unknown> = {}): Record<string, unknown> => ({ data_type: 'CSV', file_name: file, ...more });

/** `null`: without an index. */
function diagnostics(text: string, index: SchemaIndex | null = INDEX, from = FROM): AnalyzerDiagnostic[] {
  const options = index ? { schemaIndex: index, schemaIndexFile: from } : {};
  return analyzeDocument({ languageId: 'hdbtabledata', text, options })
    .filter((d) => /^HANA-LINT-50\d$/.test(d.ruleId))
    .sort((a, b) => a.start - b.start);
}

/** `<rule> <span>: <message>` of every finding. */
const findings = (text: string, index: SchemaIndex | null = INDEX, from = FROM): string[] =>
  diagnostics(text, index, from).map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}: ${d.message}`);

const rule = (id: string, text: string, index: SchemaIndex | null = INDEX): string[] =>
  findings(text, index).filter((f) => f.startsWith(id)).map((f) => f.slice(id.length + 1));

/** The text after the preferred QuickFix of every finding of `id` that has QuickFixes; there is one at least. */
function fixed(id: string, text: string, index: SchemaIndex = INDEX): string {
  const edits = diagnostics(text, index).filter((d) => d.ruleId === id && d.fixes.length > 0).flatMap((d) => {
    const fix = d.fixes.find((f) => f.isPreferred);
    assert.ok(fix, d.message);
    return [...fix.edits];
  });
  assert.ok(edits.length > 0, 'no QuickFix');
  return applyTextEdits(text, edits);
}

// ---------------------------------------------------------------------------
// HANA-LINT-501: target table

test('HANA-LINT-501: a table of the container is silent, other kinds and schemas are reported', () => {
  const t = (target: string): string[] => rule('HANA-LINT-501', tableData({ target, source: csv('orders.csv'), mappings: { ORDER_ID: 1 } }));
  assert.deepEqual(t('shop::ORDERS'), []);
  assert.deepEqual(t('shop::V'), ['"shop::V": "shop::V" is a view, not a table. Table data goes into a table of the container.']);
  assert.deepEqual(t('shop::TT'), ['"shop::TT": "shop::TT" is a table type, not a table. Table data goes into a table of the container.']);
  assert.deepEqual(t('shop::SYN'), ['"shop::SYN": "shop::SYN" is a synonym of "shop::ORDERS". Table data needs the table of the container itself.']);
  assert.deepEqual(t('shop::FAR'), ['"shop::FAR": "shop::FAR" is a synonym. Table data needs the table of the container itself.']);
  assert.deepEqual(t('"SALES"."shop::ORDERS"'), ['"\\"SALES\\".\\"shop::ORDERS\\"": Table data goes into a table of its own container: ""SALES"."shop::ORDERS"" names the schema "SALES".']);
  assert.deepEqual(t('"SALES".orders'), ['"\\"SALES\\".orders": Table data goes into a table of its own container: ""SALES".orders" names the schema "SALES".']);
});

test('HANA-LINT-501: unknown names, #BIMC_DESCRIPTIONS and a missing index stay silent', () => {
  for (const target of ['shop::NOWHERE', '#BIMC_DESCRIPTIONS', '', 'shop::PurchaseOrder.Item', '"shop::ORDERS"']) {
    assert.deepEqual(rule('HANA-LINT-501', tableData({ target, source: csv('orders.csv') })), [], target);
  }
  assert.deepEqual(rule('HANA-LINT-501', tableData({ target: 'shop::V', source: csv('orders.csv') }), new SchemaIndex()), []);
  assert.deepEqual(diagnostics(tableData({ target: 'shop::V', source: csv('nowhere.csv') }), null), []);
});

test('HANA-LINT-501: a view of the same name in another workspace folder does not count', () => {
  const index = new SchemaIndex();
  add(index, 'src/ORDERS2.hdbview', 'VIEW "shop::ORDERS" AS SELECT 1 AS ONE FROM DUMMY', OTHER);
  add(index, 'db/src/x.hdbtable', 'COLUMN TABLE "shop::X" (A INTEGER)');
  // the workspace folder has no object of the name: all matches count
  assert.deepEqual(rule('HANA-LINT-501', tableData({ target: 'shop::ORDERS', source: csv('orders.csv') }), index), [
    '"shop::ORDERS": "shop::ORDERS" is a view, not a table. Table data goes into a table of the container.',
  ]);
  assert.deepEqual(rule('HANA-LINT-501', tableData({ target: 'shop::ORDERS', source: csv('orders.csv') })), []);
});

test('HANA-LINT-501: the QuickFix writes the table that the synonym names', () => {
  const text = tableData({ target: 'shop::SYN', source: csv('orders.csv') });
  assert.equal(fixed('HANA-LINT-501', text), text.replace('"shop::SYN"', '"shop::ORDERS"'));
});

// ---------------------------------------------------------------------------
// HANA-LINT-502: data file

test('HANA-LINT-502: a data file of the workspace folder is found by its path', () => {
  for (const file of ['orders.csv', 'data/orders.csv', 'shop.data::orders.csv', 'other.ns::orders.csv', 'dup.csv', 'a/dup.csv', 'ns.csv', 'texts_en.properties']) {
    assert.deepEqual(rule('HANA-LINT-502', tableData({ target: 'shop::ORDERS', source: csv(file) })), [], file);
  }
});

test('HANA-LINT-502: a missing file, a file of another folder and another letter case are reported', () => {
  const t = (file: string): string[] => rule('HANA-LINT-502', tableData({ target: 'shop::ORDERS', source: csv(file) }));
  assert.deepEqual(t('missing.csv'), ['"missing.csv": No data file "missing.csv" in the workspace folder. The file must be deployed with the container.']);
  assert.deepEqual(t('shop::far.csv'), ['"shop::far.csv": No data file "far.csv" in the workspace folder. The file must be deployed with the container.']);
  assert.deepEqual(t('src/orders.csv'), ['"src/orders.csv": No data file "src/orders.csv" in the workspace folder. The file must be deployed with the container.']);
  assert.deepEqual(t('mixed.csv'), ['"mixed.csv": No data file "mixed.csv" in the workspace folder; "data/Mixed.csv" differs in letter case.']);
  const text = tableData({ target: 'shop::ORDERS', source: csv('app.data::mixed.csv') });
  assert.equal(fixed('HANA-LINT-502', text), text.replace('app.data::mixed.csv', 'app.data::Mixed.csv'));
});

test('HANA-LINT-502: silent before the index has read every file, and outside the indexed workspace folders', () => {
  const text = tableData({ target: 'shop::ORDERS', source: csv('missing.csv') });
  // a file that the index has not read yet
  assert.deepEqual(rule('HANA-LINT-502', text, makeIndex(false)), []);
  assert.deepEqual(findings(text, INDEX, 'mem://elsewhere/load.hdbtabledata').filter((f) => f.startsWith('HANA-LINT-502')), []);
  const empty = new SchemaIndex();
  empty.markComplete();
  assert.deepEqual(rule('HANA-LINT-502', text, empty), []);
  // a data file type the checks do not read
  assert.deepEqual(rule('HANA-LINT-502', tableData({ target: 'shop::ORDERS', source: { data_type: 'XLSX', file_name: 'missing.csv' } })), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-503: columns

test('HANA-LINT-503: mappings, import columns and filter keys that are no columns', () => {
  const text = tableData({
    target: 'shop::ORDERS',
    source: csv('orders.csv', { has_header: true }),
    settings: { import_columns: ['ORDER_ID', 'AMOUNTS'], include_filter: [{ ORIGN: 'X' }], exclude_filter: [{ order_id: '1' }] },
    mappings: { ORDER_ID: 1, NOTE: 2 },
  });
  assert.deepEqual(rule('HANA-LINT-503', text), [
    '"AMOUNTS": Table "shop::ORDERS" has no column "AMOUNTS". Did you mean "AMOUNT"?',
    '"ORIGN": Table "shop::ORDERS" has no column "ORIGN". Did you mean "ORIGIN"?',
    '"order_id": Table "shop::ORDERS" has no column "order_id". Did you mean "ORDER_ID"?',
    '"NOTE": Table "shop::ORDERS" has no column "NOTE".',
  ]);
  const after = fixed('HANA-LINT-503', text.replace(',"NOTE":2', ''));
  assert.deepEqual(rule('HANA-LINT-503', after), []);
  assert.ok(after.includes('"AMOUNT"]') && after.includes('{"ORIGIN":"X"}') && after.includes('{"ORDER_ID":"1"}'), after);
});

test('HANA-LINT-503: CDS entities, tables known in part, unknown targets and collections', () => {
  assert.deepEqual(rule('HANA-LINT-503', tableData({ target: 'shop::PurchaseOrder.Item', source: csv('plain.csv'), mappings: { 'POHeader.PURCHASEORDERID': 1, ITEM: 2, POHeader: 3 } })), [
    '"POHeader": Table "shop::PurchaseOrder.Item" has no column "POHeader".',
  ]);
  for (const target of ['shop::PARTIAL', 'shop::NOWHERE', 'shop::V']) {
    assert.deepEqual(rule('HANA-LINT-503', tableData({ target, source: csv('plain.csv'), mappings: { NOPE: 1 } })), [], target);
  }
  assert.deepEqual(rule('HANA-LINT-503', tableData({ target: 'shop::ORDERS', source: csv('plain.csv', { dialect: 'HANA-JSON' }), mappings: { ORDERS: 1 }, extra: { is_collection_table: true } })), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-504 / 505: mappings by header name and by number

test('HANA-LINT-504: a header name without a header, and one that the header lacks', () => {
  const t = (source: Record<string, unknown>, mappings: Record<string, unknown>): string[] => rule('HANA-LINT-504', tableData({ target: 'shop::ORDERS', source, mappings }));
  assert.deepEqual(t(csv('orders.csv'), { AMOUNT: 'net_amount' }), [
    '"net_amount": "net_amount" maps a column by its header name, but the data file has no header. Set "has_header": true or map by column number.',
  ]);
  assert.deepEqual(t(csv('orders.csv', { has_header: true }), { ORDER_ID: 'order_id', AMOUNT: 'net_amout', ORIGIN: ' origin ' }), [
    '"net_amout": The header of "data/orders.csv" has no column "net_amout". Did you mean "net_amount"?',
  ]);
  // quoted fields and another delimiter
  assert.deepEqual(t(csv('semi.csv', { has_header: true, type_config: { delimiter: ';' } }), { ORDER_ID: 'order_id', AMOUNT: 'net "amount"', ORIGIN: 'origin' }), []);
  assert.deepEqual(t(csv('semi.csv', { has_header: true, type_config: { delimiter: ';' } }), { ORIGIN: 'source' }), ['"source": The header of "data/semi.csv" has no column "source".']);
  // a function mapping by column_name
  assert.deepEqual(t(csv('orders.csv', { has_header: true }), { ORIGIN: { type: 'function', name: 'decodeBase64', parameters: { column_name: 'origen' } } }), [
    '"origen": The header of "data/orders.csv" has no column "origen". Did you mean "origin"?',
  ]);
  // a properties file has no header
  assert.deepEqual(rule('HANA-LINT-504', tableData({ target: 'shop::TEXTS', source: { data_type: 'PROPERTIES', file_name: 'texts_en.properties' }, mappings: { KEY: 'key' } })), [
    '"key": "key" maps a column by its header name, but a properties file has no header. Map by column number: 1 is the key, 2 the value.',
  ]);
});

test('HANA-LINT-504: silent when the header is not known', () => {
  const t = (source: Record<string, unknown>): string[] => rule('HANA-LINT-504', tableData({ target: 'shop::ORDERS', source, mappings: { ORIGIN: 'nothing' } }));
  // two candidates, a line terminator of its own, a quote that is the delimiter, no data file
  assert.deepEqual(t(csv('dup.csv', { has_header: true })), []);
  assert.deepEqual(t(csv('orders.csv', { has_header: true, type_config: { line_terminator: ';' } })), []);
  assert.deepEqual(t(csv('orders.csv', { has_header: true, type_config: { delimiter: '"' } })), []);
  assert.deepEqual(t(csv('nowhere.csv', { has_header: true })), []);
  // without an index
  assert.deepEqual(rule('HANA-LINT-504', tableData({ target: 'shop::ORDERS', source: csv('orders.csv'), mappings: { ORIGIN: 'nothing' } }), null), []);
});

test('HANA-LINT-505: column numbers below 1, fractions and numbers past the last column', () => {
  const t = (source: Record<string, unknown>, mappings: Record<string, unknown>, target = 'shop::ORDERS'): string[] => rule('HANA-LINT-505', tableData({ target, source, mappings }));
  assert.deepEqual(t(csv('orders.csv', { has_header: true }), { ORDER_ID: 0, AMOUNT: 1.5, ORIGIN: 4 }), [
    '0: Column numbers of a data file start at 1.',
    '1.5: Column numbers of a data file start at 1.',
    '4: Column 4 is past the last column of "data/orders.csv", which has 3 columns.',
  ]);
  assert.deepEqual(t(csv('plain.csv'), { ORDER_ID: 3 }), []);
  assert.deepEqual(t(csv('Mixed.csv'), { ORDER_ID: { type: 'function', name: 'decodeBase16', parameters: { column_number: 2 } } }), [
    '2: Column 2 is past the last column of "data/Mixed.csv", which has 1 column.',
  ]);
  // an empty file and an unknown file say nothing
  assert.deepEqual(t(csv('empty.csv'), { ORDER_ID: 9 }), []);
  assert.deepEqual(t(csv('nowhere.csv'), { ORDER_ID: 9 }), []);
  // properties: key and value, unless a multi key separator splits the key
  const props = (file: string, more: Record<string, unknown> = {}): string[] =>
    rule('HANA-LINT-505', tableData({ target: 'shop::TEXTS', source: { data_type: 'PROPERTIES', file_name: file }, mappings: { KEY: 1, VALUE: 3 }, extra: more }));
  assert.deepEqual(props('texts_en.properties'), ['3: Column 3 is past the last column of "i18n/texts_en.properties", which has 2 columns.']);
  assert.deepEqual(props('multi_en.properties'), []);
  assert.deepEqual(props('texts_en.properties', { multi_key_separator: '.' }), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-506: no column_mappings

test('HANA-LINT-506: an import without column_mappings needs a header of column names', () => {
  const t = (source: Record<string, unknown>, target = 'shop::ORDERS'): string[] => rule('HANA-LINT-506', tableData({ target, source }));
  assert.deepEqual(t(csv('orders.csv')), [
    '"source_data": Without column_mappings, the data file needs a header whose names are columns of the table. Set "has_header": true or add column_mappings.',
  ]);
  assert.deepEqual(t(csv('orders.csv', { has_header: false })), [
    '"has_header":false: Without column_mappings, the data file needs a header whose names are columns of the table. Set "has_header": true or add column_mappings.',
  ]);
  assert.deepEqual(t(csv('orders.csv', { has_header: true })), [
    '"has_header":true: Without column_mappings, every header field must be a column of "shop::ORDERS": "order_id", "net_amount", "origin" are not.',
  ]);
  assert.deepEqual(t(csv('ns.csv', { has_header: true })), []);
  assert.deepEqual(t(csv('Mixed.csv', { has_header: true }), 'shop::NOWHERE'), []);
  assert.deepEqual(t({ data_type: 'PROPERTIES', file_name: 'texts_en.properties' }, 'shop::TEXTS'), ['"source_data": A properties file has no header: add column_mappings.']);
});

test('HANA-LINT-506: at most five names are listed', () => {
  const index = makeIndex();
  add(index, 'db/src/data/wide.csv', 'a,b,c,d,e,f,g\n');
  assert.deepEqual(rule('HANA-LINT-506', tableData({ target: 'shop::ORDERS', source: csv('wide.csv', { has_header: true }) }), index), [
    '"has_header":true: Without column_mappings, every header field must be a column of "shop::ORDERS": "a", "b", "c", "d", "e" and 2 more are not.',
  ]);
});

// ---------------------------------------------------------------------------
// HANA-LINT-507: import_settings and import_columns

test('HANA-LINT-507: import_settings without import_columns, and import_columns outside it', () => {
  const missing = tableData({ target: 'T', source: csv('x.csv'), settings: { include_filter: [] } });
  assert.deepEqual(rule('HANA-LINT-507', missing), ['"import_settings": import_settings needs import_columns: the columns of the target table that the import fills.']);
  // the file alone: without an index
  assert.equal(diagnostics(missing, null).length, 1);
  // off with hanasql.analyze.syntax
  assert.deepEqual(analyzeDocument({ languageId: 'hdbtabledata', text: missing, options: { syntax: false, schemaIndex: INDEX, schemaIndexFile: FROM } }).filter((d) => d.ruleId.startsWith('HANA-LINT-50')), []);
  const outside = tableData({ target: 'T', source: csv('x.csv'), extra: { import_columns: ['A', 'B'] } });
  assert.deepEqual(rule('HANA-LINT-507', outside), ['"import_columns": import_columns belongs inside import_settings.']);
  const wrapped = fixed('HANA-LINT-507', outside);
  assert.ok(wrapped.includes('"import_settings": { "import_columns": ["A","B"] }'), wrapped);
  assert.deepEqual(rule('HANA-LINT-507', wrapped), []);
  const both = tableData({ target: 'T', source: csv('x.csv'), settings: { include_filter: [] }, extra: { import_columns: ['A'] } });
  assert.equal(rule('HANA-LINT-507', both).length, 2);
  const moved = fixed('HANA-LINT-507', both.replace('"import_settings": {"include_filter":[]}', '"import_settings": {\n        "include_filter": []\n      }'));
  assert.deepEqual(rule('HANA-LINT-507', moved), [], moved);
  assert.deepEqual(JSON.parse(moved).imports[0].import_settings, { include_filter: [], import_columns: ['A'] });
  assert.deepEqual(rule('HANA-LINT-507', tableData({ target: 'T', source: csv('x.csv'), settings: { import_columns: ['A'] } })), []);
});

test('broken JSON, other roots and imports that are no objects do not throw', () => {
  for (const text of ['', '[]', '{ "imports": 1 }', '{ "imports": [1, "x", null] }', '{ "imports": [{ "target_table": 1, "source_data": [], "column_mappings": [] }] }', '{ "imports": [{ "target_table": "shop::V"']) {
    assert.doesNotThrow(() => diagnostics(text), text);
  }
});

// ---------------------------------------------------------------------------
// Data files of the index (workspace-index.md §2.13)

test('data files: the first line, a byte order mark, line ends, long lines, multi_key_separator', () => {
  assert.deepEqual(dataFileFacts('a,b\r\nc'), { firstLine: 'a,b' });
  assert.deepEqual(dataFileFacts('\uFEFFa,b\rc'), { firstLine: 'a,b' });
  assert.deepEqual(dataFileFacts('a,b'), { firstLine: 'a,b' });
  assert.deepEqual(dataFileFacts(''), { firstLine: '' });
  assert.deepEqual(dataFileFacts('x'.repeat(70000)), {});
  assert.deepEqual(dataFileFacts(`${'x'.repeat(70000)}\n`), {});
  assert.deepEqual(dataFileFacts('#!tabledata\n# "multi_key_separator": "."\nk=v\n'), { firstLine: '#!tabledata', multiKey: true });
  assert.deepEqual(dataFileFacts('k=multi_key_separator\n'), { firstLine: 'k=multi_key_separator' });
  for (const p of ['a.csv', 'b/C.CSV', 'x.properties', 'y.Tags']) assert.ok(isDataFilePath(p), p);
  for (const p of ['a.csv.bak', 'a.txt', 'csv']) assert.ok(!isDataFilePath(p), p);
});

test('CSV fields of a first line', () => {
  assert.deepEqual(csvFields('a,b,c'), ['a', 'b', 'c']);
  assert.deepEqual(csvFields(''), []);
  assert.deepEqual(csvFields('a,,c'), ['a', '', 'c']);
  assert.deepEqual(csvFields('"a,1","b""c"'), ['a,1', 'b"c']);
  assert.deepEqual(csvFields("'a;1';b", { delimiter: ';', quoteCharacter: "'" }), ['a;1', 'b']);
  assert.deepEqual(csvFields('"a,1",b', { doQuote: false }), ['"a', '1"', 'b']);
  assert.equal(csvFields('"open,b'), undefined);
  assert.equal(csvFields('a', { delimiter: '::' }), undefined);
  assert.equal(csvFields('a', { lineTerminator: '|' }), undefined);
  assert.deepEqual(csvFields('a', { lineTerminator: '\r\n' }), ['a']);
});

test('the file of a name', () => {
  const file = (name: string, from = FROM): string | undefined => findDataFile(INDEX, from, name).file?.path;
  assert.equal(file('orders.csv'), 'db/src/data/orders.csv');
  assert.equal(file('ns.csv'), undefined);
  assert.equal(file('shop.data::ns.csv'), 'db/src/shop/data/ns.csv');
  assert.equal(file('x.other::ns.csv'), 'db/src/other/ns.csv');
  assert.equal(file('ns.csv', `${ROOT}/db/src/other/load.hdbtabledata`), 'db/src/other/ns.csv');
  assert.equal(file('a/dup.csv'), 'db/src/twice/a/dup.csv');
  assert.equal(file('dup.csv'), undefined);
  assert.equal(findDataFile(INDEX, FROM, 'dup.csv').candidates.length, 2);
});

test('data files announce their name, and the index its completeness', () => {
  const content = (text: string) => extractSchemaContent({ text, languageId: DATA_FILE_LANGUAGE, file: `${ROOT}/d/a.csv`, root: ROOT, path: 'd/a.csv' });
  assert.deepEqual([...changedSignatureNames(undefined, content('A\n'))], ['a.csv']);
  assert.deepEqual([...changedSignatureNames(content('A\n1'), content('A\n2'))], []);
  assert.deepEqual([...changedSignatureNames(content('A\n'), content('B\n'))], ['a.csv']);
  assert.deepEqual([...changedSignatureNames(content('A\n'), undefined)], ['a.csv']);
  assert.deepEqual(content('A').objects, []);
  const index = new SchemaIndex();
  assert.equal(index.complete, false);
  index.markComplete();
  index.set('k', content('A'));
  assert.equal(index.complete, true);
  assert.deepEqual(index.dataFiles().map((d) => d.path), ['d/a.csv']);
  index.clear();
  assert.equal(index.complete, false);
});

test('an .hdbtabledata document reads its targets, data files and completeness', () => {
  const text = tableData({ target: 'shop::ORDERS', source: csv('shop.data::data/orders.csv') }, { target: 'PurchaseOrder.Item', source: csv('i.csv') });
  assert.deepEqual([...(indexNames(text, 'hdbtabledata') ?? [])].sort(), ['*', 'ORDERS', 'PurchaseOrder.Item', 'i.csv', 'orders.csv']);
  assert.ok(readsAny(indexNames(text, 'hdbtabledata'), new Set(['orders.csv'])));
  assert.ok(readsAny(indexNames(text, 'hdbtabledata'), new Set(['*'])));
  assert.ok(!readsAny(indexNames(text, 'hdbtabledata'), new Set(['CUSTOMERS'])));
});

// ---------------------------------------------------------------------------
// IntelliSense (§4)

const IMPORT = tableData({
  target: 'shop::ORDERS',
  source: csv('orders.csv', { has_header: true }),
  settings: { import_columns: ['ORDER_ID', ''], include_filter: [{ '': 'X' }] },
  mappings: { ORDER_ID: 1, '': 2 },
});

test('completion: the columns of the target in each place, without those already named', () => {
  const at = (marker: string, nth = 0): number => {
    let i = -1;
    for (let n = 0; n <= nth; n++) i = IMPORT.indexOf(marker, i + 1);
    return i + 1;
  };
  const labels = (offset: number, text = IMPORT): string[] => tableDataCompletions(text, offset, INDEX, FROM).map((c) => c.label);
  // import_columns, the filter key, the mapping key
  assert.deepEqual(labels(at('""', 0)), ['AMOUNT', 'ORIGIN']);
  assert.deepEqual(labels(at('""', 1)), ['ORDER_ID', 'AMOUNT', 'ORIGIN']);
  assert.deepEqual(labels(at('""', 2)), ['AMOUNT', 'ORIGIN']);
  // a key without its value, and an open string
  const typing = IMPORT.replace('"":2', '"AM"');
  const items = tableDataCompletions(typing, typing.indexOf('"AM"') + 3, INDEX, FROM);
  assert.deepEqual(items.map((c) => c.label), ['AMOUNT', 'ORIGIN']);
  assert.equal(typing.slice(items[0].replaceStart, items[0].replaceEnd), 'AM');
  assert.equal(items[0].detail, 'DECIMAL(15, 2)');
  const open = IMPORT.replace('"":2', '"AM\n');
  assert.deepEqual(labels(open.indexOf('"AM\n') + 3, open), ['AMOUNT', 'ORIGIN']);
  // the target: the tables of the index, this workspace folder first
  const target = tableDataCompletions(IMPORT, IMPORT.indexOf('shop::ORDERS') + 1, INDEX, FROM);
  assert.ok(target.some((c) => c.label === 'shop::ORDERS' && c.sortText === '0'));
  assert.ok(target.every((c) => c.kind === 'table') && !target.some((c) => c.label === 'shop::V'));
  // through a synonym
  const syn = IMPORT.replace('shop::ORDERS', 'shop::SYN');
  assert.deepEqual(labels(syn.indexOf('""') + 1, syn), ['AMOUNT', 'ORIGIN']);
  // no place: a value of a mapping, the format version, outside strings
  assert.deepEqual(labels(IMPORT.indexOf('orders.csv') + 1), []);
  assert.deepEqual(labels(IMPORT.indexOf('format_version') + 1), []);
  assert.deepEqual(labels(IMPORT.indexOf(':1,') + 1), []);
  assert.deepEqual(tableDataCompletions(IMPORT, at('""', 0), new SchemaIndex(), FROM), []);
});

test('hover and definition of the target and its columns', () => {
  const target = tableDataHover(IMPORT, IMPORT.indexOf('shop::ORDERS') + 2, INDEX, FROM);
  assert.ok(target?.markdown.includes('TABLE "shop::ORDERS"'), target?.markdown);
  assert.equal(IMPORT.slice(target!.start, target!.end), '"shop::ORDERS"');
  const column = tableDataHover(IMPORT, IMPORT.indexOf('"ORDER_ID":1') + 2, INDEX, FROM);
  assert.ok(column?.markdown.includes('ORDER_ID INTEGER') && column.markdown.includes('Column of "shop::ORDERS"'), column?.markdown);
  assert.equal(tableDataHover(IMPORT, IMPORT.indexOf('orders.csv') + 2, INDEX, FROM), null);

  const table = FILES['db/src/ORDERS.hdbtable'];
  const [def] = tableDataDefinitions(IMPORT, IMPORT.indexOf('shop::ORDERS') + 2, INDEX, FROM);
  assert.equal(def.file, `${ROOT}/db/src/ORDERS.hdbtable`);
  assert.equal(table.slice(def.start, def.end), '"shop::ORDERS"');
  const [col] = tableDataDefinitions(IMPORT, IMPORT.indexOf('"ORDER_ID",""') + 2, INDEX, FROM);
  assert.equal(table.slice(col.start, col.end), 'ORDER_ID');
  // a view as target: hover shows it, definition opens it
  const view = IMPORT.replace('shop::ORDERS', 'shop::V');
  assert.ok(tableDataHover(view, view.indexOf('shop::V') + 2, INDEX, FROM)?.markdown.includes('VIEW "shop::V"'));
  assert.deepEqual(tableDataDefinitions(view, view.indexOf('shop::V') + 2, INDEX, FROM).map((l) => l.file), [`${ROOT}/db/src/V.hdbview`]);
  assert.deepEqual(tableDataDefinitions(IMPORT, IMPORT.indexOf('orders.csv') + 2, INDEX, FROM), []);
});

// ---------------------------------------------------------------------------
// Samples

test('the .hdbtabledata samples have no findings with the index of their folder', () => {
  const dir = path.join(__dirname, '..', '..', 'samples', 'hdi');
  const index = new SchemaIndex();
  const walk = (rel: string): void => {
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(p);
      else add(index, p, fs.readFileSync(path.join(dir, p), 'utf8'));
    }
  };
  walk('');
  index.markComplete();
  const samples = index.keys().filter((k) => k.endsWith('.hdbtabledata'));
  assert.ok(samples.length >= 2, String(samples.length));
  for (const key of samples) {
    const text = fs.readFileSync(path.join(dir, key.slice(ROOT.length + 1)), 'utf8');
    assert.deepEqual(findings(text, index, key), [], key);
  }
});
