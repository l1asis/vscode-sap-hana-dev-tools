/**
 * Checks of the columns that OData services name (`docs/specs/diagnostics/odata-rules.md`): `HANA-LINT-701` – `706`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { analyzeWorkspaceFile, indexNames, readsAny } from '../src/analyzer/workspace-analysis';
import { XSA_CLAUSE_FORMS, XSA_SETTING_FORMS } from './helpers/odata-block-forms';

const ROOT = 'mem://ws';
const OTHER = 'mem://other';
const FROM = `${ROOT}/srv/shop.xsodata`;

const FILES: Record<string, string> = {
  'shop/ORDERS.hdbtable': 'COLUMN TABLE "shop::ORDERS" (ORDER_ID INTEGER PRIMARY KEY, AMOUNT DECIMAL(15, 2), "Note" NVARCHAR(10), "a""b" INTEGER)',
  'shop/ITEMS.hdbtable': 'COLUMN TABLE "shop::ITEMS" (ORDER_ID INTEGER, ITEM_NO INTEGER, PRICE DECIMAL(15, 2), PRIMARY KEY (ORDER_ID, ITEM_NO))',
  'shop/LINKS.hdbtable': 'COLUMN TABLE "shop::LINKS" (PARENT_ID INTEGER, CHILD_ID INTEGER)',
  'shop/PARTIAL.hdbtable': 'COLUMN TABLE "shop::PARTIAL" LIKE "ext::UNKNOWN"',
  'shop/V.hdbview': 'VIEW "shop::V" AS SELECT ORDER_ID, AMOUNT AS TOTAL FROM "shop::ORDERS"',
  'shop/STAR.hdbview': 'VIEW "shop::STAR" AS SELECT * FROM "ext::UNKNOWN"',
  'shop/syn.hdbsynonym': '{ "shop::SYN": { "target": { "object": "shop::ORDERS" } }, "shop::FAR": { "target": { "object": "ELSEWHERE", "schema": "EXT" } } }',
  'shop/po.hdbcds': 'namespace shop; context Purchase { entity Header { key ID : Integer; NOTE : String(10); }; entity Item { key POHeader : Association to Header; key ITEM : Integer; }; };',
  'classic/CLIENTS.hdbtable': 'table.schemaName = "CRM"; table.tableType = COLUMNSTORE; table.columns = [ {name = "ID"; sqlType = INTEGER; nullable = false;}, {name = "CITY"; sqlType = NVARCHAR; length = 20;} ]; table.primaryKey.pkcolumns = ["ID"];',
  'one/TWICE.hdbtable': 'COLUMN TABLE TWICE (A INTEGER)',
  'two/TWICE.hdbtable': 'COLUMN TABLE TWICE (B INTEGER)',
  'scripts/create.sql': 'CREATE TABLE STEADY (A INTEGER);\nCREATE TABLE SHAKY (A INTEGER);',
  'scripts/change.sql': 'ALTER TABLE SHAKY ADD (B INTEGER);',
  'models/CV.hdbcalculationview':
    '<?xml version="1.0" encoding="UTF-8"?><Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="shop::CV"><logicalModel id="P"><attributes><attribute id="A"><keyMapping columnObjectName="P" columnName="A"/></attribute></attributes></logicalModel></Calculation:scenario>',
};

const languageOf = (p: string): string => (p.endsWith('.sql') ? 'hanasql' : p.slice(p.lastIndexOf('.') + 1));

function add(index: SchemaIndex, p: string, text: string, root = ROOT): void {
  const file = `${root}/${p}`;
  index.set(file, extractSchemaContent({ text, languageId: languageOf(p), file, root, path: p }));
}

function makeIndex(files = FILES): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, text] of Object.entries(files)) add(index, p, text);
  // the same name in another workspace folder: the table of this one counts
  add(index, 'src/ORDERS.hdbtable', 'COLUMN TABLE "shop::ORDERS" (X INTEGER)', OTHER);
  return index;
}

const INDEX = makeIndex();

function analyze(text: string, options: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: FROM }): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId: 'xsodata', options }).filter((d) => d.ruleId.startsWith('HANA-LINT-7'));
}

const service = (body: string): string => `service {\n${body}\n}`;
/** The findings of the entries `body` as `<rule number> <text of the span>`. */
const found = (body: string, options?: Partial<AnalyzerOptions>): string[] => {
  const text = service(body);
  return analyze(text, options).map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
};
const messages = (body: string): string[] => analyze(service(body)).map((d) => d.message);
/** `body` after the one QuickFix of its one finding. */
function fixed(body: string): string {
  const text = service(body);
  const [d, ...more] = analyze(text);
  assert.deepEqual([more.length, d.fixes.length, d.fixes[0].isPreferred], [0, 1, true]);
  const out = applyTextEdits(text, d.fixes[0].edits);
  return `${d.fixes[0].title}: ${out.slice(10, -2)}`;
}

// ---------------------------------------------------------------------------
// HANA-LINT-701 (§3.1)

test('HANA-LINT-701: each place of an entity set', () => {
  for (const [clause, bad] of [
    ['with ("ORDER_ID", "AMOUNT")', 'with ("ORDER_ID", "QTY")'],
    ['without ("AMOUNT")', 'without ("QTY")'],
    ['key ("ORDER_ID")', 'key ("QTY")'],
    ['keys ("ORDER_ID", "AMOUNT")', 'KEYS ("ORDER_ID", "QTY")'],
    ['concurrencytoken ("AMOUNT")', 'concurrencytoken ("QTY")'],
    ['etag ("AMOUNT")', 'etag ("QTY")'],
    ['keys generate local "GEN" aggregates always (SUM of "AMOUNT")', 'keys generate local "GEN" aggregates always (SUM of "AMOUNT", MAX of "QTY")'],
  ]) {
    assert.deepEqual(found(`"shop::ORDERS" as "O" ${clause};`), [], clause);
    assert.deepEqual(found(`entity "shop::ORDERS" ${bad} create forbidden;`), ['701 "QTY"'], bad);
  }
  const [d] = analyze(service('"shop::ORDERS" keys ("QTY");'));
  assert.deepEqual([d.ruleId, d.severity, d.category, d.message, d.fixes], ['HANA-LINT-701', 'error', 'lint', 'Table "shop::ORDERS" has no column "QTY".', []]);
});

test('HANA-LINT-701: the ends of an association and the link table', () => {
  const sets = '"shop::ORDERS" as "O"; "shop::ITEMS";';
  const over = 'over "shop::LINKS" principal ("PARENT_ID") dependent ("CHILD_ID")';
  assert.deepEqual(found(`${sets} association "A" principal "O"("ORDER_ID") multiplicity "1" dependent "ITEMS"("ORDER_ID") multiplicity "*" ${over};`), []);
  // the association may come before its entity sets
  assert.deepEqual(found(`association "A" with referential constraint principal "O"("PRICE") multiplicity "1" dependent "ITEMS"("AMOUNT") multiplicity "*"; ${sets}`), ['701 "PRICE"', '701 "AMOUNT"']);
  assert.deepEqual(found(`${sets} association "A" principal "O"("ORDER_ID") multiplicity "*" dependent "ITEMS"("ORDER_ID") multiplicity "*" over "shop::LINKS" principal ("ORDER_ID") dependent ("ITEM_NO");`), [
    '701 "ORDER_ID"',
    '701 "ITEM_NO"',
  ]);
  // an entity set that the service does not have, or has twice; the name without `as` is not the one with it
  assert.deepEqual(found(`${sets} association "A" principal "Other"("X") multiplicity "1" dependent "ORDERS"("X") multiplicity "*";`), []);
  assert.deepEqual(found('"shop::ORDERS" as "O"; "shop::ITEMS" as "O"; association "A" principal "O"("X") multiplicity "1" dependent "O"("X") multiplicity "*";'), []);
});

test('HANA-LINT-701: letter case, quoted names and the QuickFix', () => {
  assert.deepEqual(messages('"shop::ORDERS" etag ("note");'), ['Table "shop::ORDERS" has no column "note". Did you mean "Note"?']);
  assert.equal(fixed('"shop::ORDERS" etag ("note");'), 'Change to "Note": "shop::ORDERS" etag ("Note");');
  assert.equal(fixed('"shop::ORDERS" etag ("AMOUNTS");'), 'Change to "AMOUNT": "shop::ORDERS" etag ("AMOUNT");');
  // a column name with a quote is escaped in the service
  assert.deepEqual(found('"shop::ORDERS" etag ("a\\"b");'), []);
  assert.equal(fixed('"shop::ORDERS" etag ("A\\"B");'), 'Change to "a"b": "shop::ORDERS" etag ("a\\"b");');
});

test('HANA-LINT-701: the generated key column is no column of the object, and not reported', () => {
  assert.deepEqual(found('"shop::V" as "V" with ("GEN", "TOTAL") keys generate local "GEN";'), []);
  assert.deepEqual(found('"shop::V" as "V" keys generate local "GEN"; association "A" principal "V"("GEN") multiplicity "1" dependent "V"("NOPE") multiplicity "*";'), ['701 "NOPE"']);
});

test('HANA-LINT-701: the object of the name, by schema, file and synonym', () => {
  assert.deepEqual(messages('"shop::V" keys ("AMOUNT");'), ['View "shop::V" has no column "AMOUNT".']);
  assert.deepEqual(messages('"shop::SYN" etag ("QTY");'), ['Table "shop::ORDERS" has no column "QTY".']);
  assert.deepEqual(found('"shop::Purchase.Item" keys ("POHeader.ID", "ITEM") etag ("POHeader");'), ['701 "POHeader"']);
  assert.deepEqual(found('"CRM"."classic::CLIENTS" etag ("CITY", "TOWN"); "classic/CLIENTS.hdbtable" as "C" etag ("CITY", "TOWN");'), ['701 "TOWN"', '701 "TOWN"']);
  assert.deepEqual(found('"STEADY" keys ("A", "QTY");'), ['701 "QTY"']);
});

test('HANA-LINT-701: a synonym with the name of its table', () => {
  const synonym = '{ "shop::ORDERS": { "target": { "object": "shop::ORDERS" } } }';
  for (const files of [{ 'core/syn.hdbsynonym': synonym, ...FILES }, { ...FILES, 'web/syn.hdbsynonym': synonym }]) {
    assert.deepEqual(found('"shop::ORDERS" keys ("QTY");', { schemaIndex: makeIndex(files), schemaIndexFile: FROM }), ['701 "QTY"']);
  }
});

test('HANA-LINT-701: an object that is not certain, or whose columns are not, is not reported', () => {
  for (const name of ['"shop::NOPE"', '"OTHER"."classic::CLIENTS"', '"other/CLIENTS.hdbtable"', '"shop/ORDERS"', '"TWICE"', '"shop::PARTIAL"', '"shop::STAR"', '"shop::FAR"', '"SHAKY"', '"shop::CV"']) {
    assert.deepEqual(found(`${name} as "S" keys ("QTY"); association "A" principal "S"("QTY") multiplicity "1" dependent "S"("QTY") multiplicity "*" over ${name} principal ("QTY") dependent ("QTY");`), [], name);
  }
  // the calculation view is in the index: its columns are what the database may change
  assert.equal(INDEX.lookup({ name: 'shop::CV' })[0]?.columnsRevisable, true);
  assert.deepEqual(found('"shop::ORDERS" keys ("QTY");', {}), []);
  assert.deepEqual(found('"shop::ORDERS" keys ("QTY");', { schemaIndex: new SchemaIndex(), schemaIndexFile: FROM }), []);
  // a service of the other folder reads the table there
  assert.deepEqual(found('"shop::ORDERS" etag ("X");', { schemaIndex: INDEX, schemaIndexFile: `${OTHER}/src/a.xsodata` }), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-702 (§3.2)

test('HANA-LINT-702: the lists of an association, without an index', () => {
  const ends = (p: string, d: string, over = ''): string => `association "A" principal "P"${p} multiplicity "1" dependent "D"${d} multiplicity "*"${over};`;
  assert.deepEqual(found(ends('("A", "B")', '("C", "D")', ' over "L" principal ("E", "F") dependent ("G", "H")'), {}), []);
  assert.deepEqual(found(ends('("A", "B")', '("C")'), {}), ['702 ("C")']);
  assert.deepEqual(found(ends('("A")', '("C")', ' over "L" principal ("E", "F") dependent ("G")'), {}), ['702 ("E", "F")']);
  assert.deepEqual(found(ends('("A")', '("C")', ' over "L" principal ("E") dependent ("G", "H")'), {}), ['702 ("G", "H")']);
  assert.deepEqual(found(ends('("A", "B")', '', ' storage on principal'), {}), []);
  assert.deepEqual(messages(ends('("A", "B")', '("C")')), ['The dependent end lists 1 column, the principal end 2. The columns are joined in pairs.']);
  assert.deepEqual(messages(ends('("A")', '("C")', ' over "L" principal ("E", "F") dependent ("G")')), ['The link table lists 2 columns for the principal end, which has 1. The columns are joined in pairs.']);
});

// ---------------------------------------------------------------------------
// HANA-LINT-703 (§3.3)

test('HANA-LINT-703: a key column that without removes', () => {
  // the key that the service lists needs no index
  assert.deepEqual(found('"X" without ("B", "A") keys ("A");', {}), ['703 "A"']);
  assert.deepEqual(found('"X" keys ("A") without ("B");', {}), []);
  const [d] = analyze(service('"shop::ORDERS" without ("AMOUNT", "ORDER_ID");'));
  assert.deepEqual([d.severity, d.message], ['warning', '"ORDER_ID" is a key column: the entity set needs its property.']);
  assert.equal(fixed('"shop::ORDERS" without ("AMOUNT", "ORDER_ID");'), 'Remove "ORDER_ID" from without: "shop::ORDERS" without ("AMOUNT");');
  assert.equal(fixed('"shop::ORDERS" without ("ORDER_ID", "AMOUNT");'), 'Remove "ORDER_ID" from without: "shop::ORDERS" without ("AMOUNT");');
  for (const list of ['("ORDER_ID")', '("ORDER_ID", /* why */ "AMOUNT")']) assert.deepEqual(analyze(service(`"shop::ORDERS" without ${list};`)).map((f) => f.fixes), [[]], list);
});

test('HANA-LINT-703: a key column that with leaves out', () => {
  assert.deepEqual(messages('"shop::ORDERS" with ("AMOUNT");'), ['with leaves out the key column "ORDER_ID".']);
  assert.equal(fixed('"shop::ORDERS" with ("AMOUNT");'), 'Add "ORDER_ID" to with: "shop::ORDERS" with ("AMOUNT", "ORDER_ID");');
  assert.deepEqual(messages('"shop::ITEMS" with ("PRICE");'), ['with leaves out the key columns "ORDER_ID", "ITEM_NO".']);
  assert.equal(fixed('"shop::ITEMS" with ("PRICE");'), 'Add the key columns to with: "shop::ITEMS" with ("PRICE", "ORDER_ID", "ITEM_NO");');
  assert.deepEqual(found('"shop::V" with ("TOTAL") keys ("ORDER_ID");'), ['703 with']);
  assert.deepEqual(found('"shop::V" with ("TOTAL"); "shop::ORDERS" with ("AMOUNT") keys generate local "GEN";'), []);
  // the misspelled name may be the key; a key that is no column is reported as such
  assert.deepEqual(found('"shop::ORDERS" with ("ORDER_IDD", "AMOUNT");'), ['701 "ORDER_IDD"']);
  assert.deepEqual(found('"shop::ORDERS" with ("AMOUNT") keys ("QTY");'), ['701 "QTY"']);
});

// ---------------------------------------------------------------------------
// HANA-LINT-704 (§3.4)

test('HANA-LINT-704: a second property list', () => {
  assert.deepEqual(found('"X" with ("A") without ("B");', {}), ['704 without']);
  assert.deepEqual(found('"X" without ("A") without ("B");', {}), ['704 without']);
  assert.deepEqual(messages('"X" with ("A") without ("B");'), ['An entity set takes one property list: with or without.']);
  assert.deepEqual(found('"X" with ("A"); "Y" without ("B"); association "A" with referential constraint principal "X"("A") multiplicity "1" dependent "Y"("B") multiplicity "*";', {}), []);
});

// ---------------------------------------------------------------------------
// HANA-LINT-705 (§3.5)

test('HANA-LINT-705: a clause or setting of XS Advanced in a service for XS Classic', () => {
  for (const { form, at } of [...XSA_SETTING_FORMS, ...XSA_CLAUSE_FORMS]) {
    const word = /^\w+/.exec(form.slice(at))![0];
    for (const targetPlatforms of [['xsc'], ['xsc', 'cloud']] as const) {
      const all = analyze(form, { targetPlatforms });
      assert.deepEqual(all.map((d) => [d.ruleId, d.severity, d.start, d.end, d.fixes.length]), [['HANA-LINT-705', 'error', at, at + word.length, 0]], form);
      assert.equal(all[0].message, `'${word}' is available in XS Advanced only. XS Classic rejects the service.`);
    }
    // the service can be one of XS Advanced
    for (const targetPlatforms of [undefined, [], ['hdi'], ['cloud'], ['xsc', 'hdi'], ['xsc', 'hdi', 'cloud']] as const) assert.deepEqual(analyze(form, { targetPlatforms }), [], form);
    assert.deepEqual(analyze(form, { targetPlatforms: ['xsc'], syntax: false }), []);
    assert.deepEqual(analyze(form, { targetPlatforms: ['xsc'], rules: { 'HANA-LINT-705': 'off' } }), []);
  }
  const both = 'service { }\nsettings {\n  /* a */ Hints null; // b\n  limits max_records = 5;\n}';
  assert.deepEqual(analyze(both, { targetPlatforms: ['xsc'] }).map((d) => both.slice(d.start, d.end)), ['Hints', 'limits']);
  for (const valid of [
    'service { "a::hints" as "limits"; } settings { support null; }',
    'service { } /* { hints null; */ settings { support null; } // ; limits\n',
    'service { } settings { content cache-control "no-store"; metadata cache-control "no-store"; }',
    'service { metadata using "x::expand"; "a::scopes" as "COUNT" concurrencytoken retain order; } // admindata\n',
  ]) assert.deepEqual(analyze(valid, { targetPlatforms: ['xsc'] }), [], valid);
});

// ---------------------------------------------------------------------------
// HANA-LINT-706 (§3.6)

test('HANA-LINT-706: concurrencytoken on an entity set that the target platforms reject', () => {
  const index = { schemaIndex: INDEX, schemaIndexFile: FROM };
  const at = (body: string, targetPlatforms?: AnalyzerOptions['targetPlatforms']): string[] => found(body, { ...index, targetPlatforms });
  const T = '706 "concurrencytoken"'.replace(/"/g, '');
  // [entity set, findings for XS Classic, findings for XS Advanced]
  const cases: readonly (readonly [string, readonly string[], readonly string[]])[] = [
    ['"shop::V" as "V" key generate local "G" concurrencytoken;', [T], []],
    ['"shop::V" as "V" keys generate local "G" concurrencytoken ("TOTAL");', [T], []],
    ['"X" key generate local "G" concurrencytoken ("G", "A");', [T], ['706 "G"']],
    ['"X" key ("A") concurrencytoken ("A");', [], ['706 "A"']],
    ['"X" key ("A", "B") concurrencytoken ("C", "B", "A");', [], ['706 "B"', '706 "A"']],
    ['"X" key ("A") concurrencytoken aggregates always;', [], [T]],
    ['"X" key ("A") concurrencytoken ("A") aggregates always (SUM of "B");', [], [T, '706 "A"']],
    ['"X" key generate local "G" concurrencytoken aggregates always (SUM of "B");', [T], [T]],
    // the primary key of a table comes from the index
    ['"shop::ORDERS" concurrencytoken ("ORDER_ID", "AMOUNT");', [], ['706 "ORDER_ID"']],
    ['"shop::V" as "V" key ("TOTAL") concurrencytoken;', [], []],
    ['"shop::ORDERS" concurrencytoken;', [], []],
    ['"shop::ORDERS" concurrencytoken ("AMOUNT") retain order;', [], []],
    ['"X" key generate local "G" retain order;', [], []],
    ['"X" key generate local "G"; "Y" concurrencytoken;', [], []],
    // lists that are not whole
    ['"X" key ("A" "B") concurrencytoken ("A");', [], []],
    ['"X" key ("A") concurrencytoken ("A",);', [], []],
  ];
  for (const [body, xsc, xsa] of cases) {
    assert.deepEqual(at(body, ['xsc']), xsc, `XS Classic: ${body}`);
    assert.deepEqual(at(body, ['xsc', 'cloud']), xsc, body);
    assert.deepEqual(at(body, ['hdi']), xsa, `XS Advanced: ${body}`);
    // with both, only what both of them reject
    const both = xsc.length > 0 && xsa.length > 0 ? [...xsc, ...xsa] : [];
    for (const platforms of [undefined, [], ['xsc', 'hdi'], ['xsc', 'hdi', 'cloud']] as const) assert.deepEqual(at(body, platforms), both, body);
    assert.deepEqual(at(body, ['cloud']), [], body);
  }
  // no index: nothing is known about the key of the table
  assert.deepEqual(found('"shop::ORDERS" concurrencytoken ("ORDER_ID");', { targetPlatforms: ['hdi'] }), []);
  assert.deepEqual(found('"X" key generate local "G" concurrencytoken;', { targetPlatforms: ['xsc'], syntax: false }), []);
});

test('HANA-LINT-706: the messages and the QuickFix', () => {
  const read = (body: string, targetPlatforms: AnalyzerOptions['targetPlatforms']): AnalyzerDiagnostic[] => analyze(service(body), { targetPlatforms });
  const [generated] = read('"X" key generate local "G" concurrencytoken;', ['xsc']);
  assert.deepEqual([generated.severity, generated.message, generated.fixes], ['error', 'XS Classic does not take concurrencytoken with a generated key.', []]);
  const [aggregates] = read('"X" key ("A") concurrencytoken aggregates always;', ['hdi']);
  assert.deepEqual([aggregates.message, aggregates.fixes], ['XS Advanced does not take concurrencytoken with aggregates.', []]);
  const body = '"X" key ("A") concurrencytoken ("B", "A");';
  const [key] = read(body, ['hdi']);
  assert.equal(key.message, '"A" is a key column: XS Advanced does not take it in concurrencytoken.');
  assert.equal(key.fixes[0].title, 'Remove "A" from concurrencytoken');
  assert.equal(applyTextEdits(service(body), key.fixes[0].edits), service('"X" key ("A") concurrencytoken ("B");'));
  // without the only name, the list would be empty
  assert.deepEqual(read('"X" key ("A") concurrencytoken ("A");', ['hdi'])[0].fixes, []);
});

// ---------------------------------------------------------------------------
// Damaged files (§2.3)

test('damaged files: lists that are not whole, and entries whose end is missing', () => {
  for (const body of [
    '"shop::ORDERS" with ("QTY";',
    '"shop::ORDERS" with ("QTY" "AMOUNT");',
    '"shop::ORDERS" with ("QTY",);',
    '"shop::ORDERS" with ("QTY", "");',
    '"shop::ORDERS" with ();',
    '"shop::ORDERS" with ("QTY\n");',
    '"shop::ORDERS" aggregates always (SUM "QTY");',
    '"shop::ORDERS" keys',
    '"shop::ORDERS as "O" keys ("QTY");',
    '"X" with ("A") without ("B";',
    'association "A" principal "P"("A", "B" multiplicity "1" dependent "D"("C") multiplicity "*";',
    'association "A" principal',
    'association "A" over',
  ]) {
    assert.deepEqual(found(body), [], body);
  }
  // the columns after a missing `;` are not those of the entry before it
  assert.deepEqual(found('"shop::ORDERS" as "O" "shop::ITEMS" as "I" with ("PRICE");'), []);
  assert.deepEqual(found('"shop::ORDERS" as "O" entity "CRM"."X" as "I" with ("PRICE");'), []);
  assert.deepEqual(found('"shop::ORDERS" as "O" "CRM"."X" as "I" with ("PRICE");'), []);
  assert.deepEqual(found('"X" with ("A") association "A" with ("B");', {}), []);
  // parameters name an entity set in the middle of an entry
  assert.deepEqual(found('"shop::ORDERS" parameters via key and entity "P" results property "R" create using "shop::proc" etag ("QTY");'), ['701 "QTY"']);
  assert.deepEqual(analyze(''), []);
  assert.deepEqual(analyze('service'), []);
  assert.deepEqual(analyze('service { "shop::ORDERS" keys ("QTY")').length, 1);
});

// ---------------------------------------------------------------------------
// Settings, re-analysis (§1, §4)

test('settings and suppression', () => {
  const body = '"shop::ORDERS" keys ("QTY");';
  const index = { schemaIndex: INDEX, schemaIndexFile: FROM };
  assert.deepEqual(found(body, { ...index, syntax: false }), []);
  assert.deepEqual(found(body, { ...index, migration: false }), ['701 "QTY"']);
  assert.deepEqual(found(body, { ...index, rules: { 'HANA-LINT-701': 'off' } }), []);
  assert.deepEqual(found(`// hanasql-analyze-disable-next-line HANA-LINT-701\n${body}`), []);
});

test('a service reads the names of its objects, and is analyzed with the index in workspace analysis', () => {
  const text = service('"shop::ORDERS"; "S"."LOG"; "_SYS_BIC"."pkg/CV" as "C"; "app/CLIENTS.hdbtable"; association "A" principal "C"("X") multiplicity "1" dependent "LOG"("X") multiplicity "*" over "shop::LINKS" principal ("X") dependent ("X");');
  assert.deepEqual([...(indexNames(text, 'xsodata') ?? [])].sort(), ['CLIENTS', 'CV', 'LINKS', 'LOG', 'ORDERS']);
  assert.ok(readsAny(indexNames(text, 'xsodata'), new Set(['LINKS'])));
  assert.ok(!readsAny(indexNames(text, 'xsodata'), new Set(['PALLETS'])));
  const result = analyzeWorkspaceFile({ text: service('"shop::ORDERS" keys ("QTY");'), languageId: 'xsodata', options: { ...DEFAULT_ANALYZER_OPTIONS }, index: INDEX, file: FROM });
  assert.ok(result.diagnostics.some((d) => d.ruleId === 'HANA-LINT-701'));
  assert.ok(result.reads?.has('ORDERS'));
});
