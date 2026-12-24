/**
 * Columns that a calculation view reads from its data sources, against the workspace schema index: `HANA-LINT-108`
 * (docs/specs/artifacts/calculationview-schema.md §5.1).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { analyzeWorkspaceFile, indexNames, readsAny } from '../src/analyzer/workspace-analysis';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';
import { systemViewReader } from '../src/sql/object-intellisense';

const ROOT = 'mem://ws';
const OTHER = 'mem://other';
const FROM = `${ROOT}/db/CV.hdbcalculationview`;

const FILES: Record<string, string> = {
  'db/ORDERS.hdbtable': 'COLUMN TABLE "app::ORDERS" (ORDER_ID INTEGER PRIMARY KEY, AMOUNT DECIMAL(15, 2), "Note" NVARCHAR(10), "R&D" INTEGER, SECRET INTEGER HIDDEN)',
  'db/ITEMS.hdbtable': 'COLUMN TABLE "app::ITEMS" (ORDER_ID INTEGER, PRICE DECIMAL(15, 2))',
  'db/FLEXIBLE.hdbtable': 'COLUMN TABLE "app::FLEXIBLE" (A INTEGER) WITH SCHEMA FLEXIBILITY',
  'db/REMOTE.hdbvirtualtable': 'VIRTUAL TABLE "app::REMOTE" AT "SRC"."DB"."S"."T"',
  'db/V.hdbview': 'VIEW "app::V" AS SELECT ORDER_ID, AMOUNT AS TOTAL FROM "app::ORDERS"',
  'db/STAR.hdbview': 'VIEW "app::STAR" AS SELECT * FROM "ext::UNKNOWN"',
  'db/OVER_CV.hdbview': 'VIEW "app::OVER_CV" AS SELECT * FROM "app::BASE"',
  'db/SYSTEM.hdbview': 'VIEW "app::SYSTEM" AS SELECT * FROM SYS.M_TABLES',
  'db/F.hdbfunction': 'FUNCTION "app::F" (IN a INTEGER) RETURNS TABLE (ID INTEGER, TITLE NVARCHAR(10)) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS ID, \'\' AS TITLE FROM DUMMY; END',
  'db/TT.hdbtabletype': 'TYPE "app::TT" AS TABLE (ID INTEGER)',
  'db/G.hdbfunction': 'FUNCTION "app::G" () RETURNS "app::TT" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS ID FROM DUMMY; END',
  'db/syn.hdbsynonym':
    '{ "app::SYN": { "target": { "object": "app::ORDERS" } }, "app::SYN2": { "target": { "object": "app::SYN" } }, "app::FAR": { "target": { "object": "ELSEWHERE", "schema": "EXT" } }, "app::SYN_SPLIT": { "target": { "object": "SPLIT" } }, "app::SYS_SYN": { "target": { "object": "M_TABLES", "schema": "SYS" } }, "app::LOOP": { "target": { "object": "app::LOOP" } } }',
  'db/md.hdbcds':
    'namespace app; context MD { type HistoryT { CREATEDBY : String(10); CREATEDAT : LocalDate; }; entity Partner { key ID : Integer; HISTORY : HistoryT; }; entity Loose { key ID : Integer; PLACE : ext.Unknown; }; };',
  'db/BASE.hdbcalculationview':
    '<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="app::BASE"><calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="P"/></calculationViews><logicalModel id="P"><attributes><attribute id="A"><keyMapping columnObjectName="P" columnName="A"/></attribute></attributes></logicalModel></Calculation:scenario>',
  'one/SPLIT.hdbtable': 'COLUMN TABLE SPLIT (A INTEGER)',
  'two/SPLIT.hdbtable': 'COLUMN TABLE SPLIT (B INTEGER)',
  'one/SAME.hdbtable': 'COLUMN TABLE SAME (A INTEGER, B INTEGER)',
  'two/SAME.hdbtable': 'COLUMN TABLE SAME (B NVARCHAR(5), A INTEGER)',
  'classic/CLIENTS.hdbtable': 'table.schemaName = "CRM"; table.tableType = COLUMNSTORE; table.columns = [ {name = "ID"; sqlType = INTEGER; nullable = false;}, {name = "CITY"; sqlType = NVARCHAR; length = 20;} ];',
  'scripts/create.sql': 'CREATE TABLE STEADY (A INTEGER);\nCREATE TABLE SHAKY (A INTEGER);',
  'scripts/change.sql': 'ALTER TABLE SHAKY ADD (B INTEGER);',
};

const languageOf = (p: string): string => (p.endsWith('.sql') ? 'hanasql' : p.slice(p.lastIndexOf('.') + 1));
const contentOf = (p: string, text: string, root = ROOT): ReturnType<typeof extractSchemaContent> => extractSchemaContent({ text, languageId: languageOf(p), file: `${root}/${p}`, root, path: p });

function makeIndex(files = FILES): SchemaIndex {
  const index = new SchemaIndex();
  index.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
  for (const [p, text] of Object.entries(files)) index.set(`${ROOT}/${p}`, contentOf(p, text));
  // the same name in another workspace folder: the table of this one counts
  index.set(`${OTHER}/db/ORDERS.hdbtable`, contentOf('db/ORDERS.hdbtable', 'COLUMN TABLE "app::ORDERS" (X INTEGER)', OTHER));
  return index;
}
const INDEX = makeIndex();

// ---- the XML ---------------------------------------------------------------------------------------------------------

/** `app::X`, or `S|X` for a `<columnObject>`. */
const source = (id: string, name: string): string => {
  const [schema, object] = name.split('|');
  return `<DataSource id="${id}">${object ? `<columnObject schemaName="${schema}" columnObjectName="${object}"/>` : `<resourceUri>${name}</resourceUri>`}</DataSource>`;
};
/** `A X=Y Z`: the input `A` with its mappings. */
const input = (text: string): string => {
  const [id, ...mappings] = text.split(' ');
  return `<input node="#${id}">${mappings.map((m) => m.split('=')).map(([target, from]) => `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${from ?? target}"/>`).join('')}</input>`;
};
const node = (id: string, type: string, columns: string, ...inputs: string[]): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}"><viewAttributes>${columns.split(' ').filter(Boolean).map((c) => `<viewAttribute id="${c}"/>`).join('')}</viewAttributes>${inputs.map(input).join('')}</calculationView>`;
/** `sources`: the name of `A`, then that of `B`. */
const scenario = (sources: readonly string[], body: string, model = '<logicalModel id="OUT"/>'): string =>
  `<Calculation:scenario id="app::CV" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"><dataSources>${sources.map((s, i) => source('AB'[i], s)).join('')}</dataSources><calculationViews>${body}</calculationViews>${model}</Calculation:scenario>`;
/** A projection that reads `columns` of the object `name` without a mapping. */
const reads = (name: string, columns: string): string => scenario([name], node('OUT', 'ProjectionView', columns, 'A'));

function analyze(text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hdbcalculationview'): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId, options: { schemaIndex: INDEX, schemaIndexFile: FROM, ...options } }).filter((d) => d.ruleId === 'HANA-LINT-108');
}
const messages = (text: string): string[] => analyze(text).map((d) => d.message);
/** The text around the finding: `source="AMOUNTS"`. */
const places = (text: string): string[] => analyze(text).map((d) => text.slice(text.lastIndexOf(' ', d.start) + 1, d.end));

// ---- the places ------------------------------------------------------------------------------------------------------

test('HANA-LINT-108: a mapping, and a column without a mapping', () => {
  const text = scenario(['app::ORDERS'], node('OUT', 'ProjectionView', 'ORDER_ID TOTAL QTY', 'A TOTAL=SUM_ALL'));
  const found = analyze(text);
  assert.deepEqual(found.map((d) => [d.severity, d.category, d.message, d.fixes]), [
    ['error', 'calculationview', 'Table "app::ORDERS" has no column "QTY".', []],
    ['error', 'calculationview', 'Table "app::ORDERS" has no column "SUM_ALL".', []],
  ]);
  assert.deepEqual(places(text), ['id="QTY"', 'source="SUM_ALL"']);
  assert.deepEqual(messages(scenario(['app::ORDERS'], node('OUT', 'ProjectionView', 'ORDER_ID TOTAL SECRET', 'A TOTAL=AMOUNT'))), []);
});

test('HANA-LINT-108: joins, unions, constants, nodes over nodes, and calculated columns', () => {
  const both = ['app::ORDERS', 'app::ITEMS'];
  assert.deepEqual(places(scenario(both, node('OUT', 'JoinView', 'ORDER_ID PRICE', 'A ORDER_ID', 'B ORDER_ID PRICE=COST'))), ['source="COST"']);
  // each input has its own table: PRICE is a column of B alone
  assert.deepEqual(messages(scenario(both, node('OUT', 'UnionView', 'PRICE', 'A PRICE', 'B PRICE'))), ['Table "app::ORDERS" has no column "PRICE".']);
  // a node that reads another node reads no data source
  assert.deepEqual(messages(scenario(both, node('P', 'ProjectionView', 'ORDER_ID', 'A') + node('OUT', 'ProjectionView', 'GONE', 'P'))), []);
  const constant = '<input node="#A"><mapping xsi:type="Calculation:ConstantAttributeMapping" target="X" value="1"/></input>';
  assert.deepEqual(messages(scenario(both, node('OUT', 'UnionView', 'X', 'B X=PRICE').replace('</calculationView>', `${constant}</calculationView>`))), []);
  // the columns of a table function node come from its code, and its mappings fill a parameter
  assert.deepEqual(messages(scenario(both, node('OUT', 'TableFunctionView', 'X', 'A X=GONE'))), []);
  // one data source read twice: each place
  assert.deepEqual(places(scenario(both, node('P', 'ProjectionView', 'X', 'A X=GONE') + node('OUT', 'ProjectionView', 'GONE', 'A'))), ['source="GONE"', 'id="GONE"']);
});

test('HANA-LINT-108: the semantics node of a view without nodes', () => {
  const text = scenario(
    ['app::ORDERS'],
    '',
    '<logicalModel id="A"><attributes><attribute id="ID"><keyMapping columnObjectName="A" columnName="ORDER_NO"/></attribute></attributes><baseMeasures><measure id="SUM"><measureMapping columnObjectName="A" columnName="AMOUNT"/></measure><measure id="M"><measureMapping columnObjectName="A" columnName="M"/></measure></baseMeasures></logicalModel>'
  );
  assert.deepEqual(places(text), ['columnName="ORDER_NO"', 'columnName="M"']);
});

// ---- the objects -----------------------------------------------------------------------------------------------------

test('HANA-LINT-108: views, CDS entities with structured elements, table functions, and repository tables', () => {
  assert.deepEqual(messages(reads('app::V', 'ORDER_ID TOTAL AMOUNT')), ['View "app::V" has no column "AMOUNT".']);
  assert.deepEqual(messages(reads('app::MD.Partner', 'ID HISTORY.CREATEDBY HISTORY.CREATEDAT')), []);
  assert.deepEqual(messages(reads('app::MD.Partner', 'HISTORY HISTORY.GONE')), [
    'Table "app::MD.Partner" has no column "HISTORY".',
    'Table "app::MD.Partner" has no column "HISTORY.GONE".',
  ]);
  assert.deepEqual(messages(reads('app::F', 'ID TITLE NAME')), ['Table function "app::F" has no column "NAME".']);
  assert.deepEqual(messages(reads('app::G', 'ID NAME')), ['Table function "app::G" has no column "NAME".']);
  // [XSC]: a table of the catalog by its schema
  const classic = reads('CRM|classic::CLIENTS', 'ID STREET');
  assert.deepEqual(analyze(classic, {}, 'calculationview').map((d) => d.message), ['Table "classic::CLIENTS" has no column "STREET".']);
  assert.deepEqual(messages(reads('HR|classic::CLIENTS', 'STREET')), []);
});

test('HANA-LINT-108: synonyms, and the table of the workspace folder', () => {
  assert.deepEqual(messages(reads('app::SYN', 'ORDER_ID GONE')), ['Table "app::ORDERS" has no column "GONE".']);
  assert.deepEqual(messages(reads('app::SYN2', 'ORDER_ID GONE')), ['Table "app::ORDERS" has no column "GONE".']);
  assert.deepEqual(analyze(reads('app::ORDERS', 'ORDER_ID'), { schemaIndexFile: `${OTHER}/db/CV.hdbcalculationview` }).map((d) => d.message), ['Table "app::ORDERS" has no column "ORDER_ID".']);
});

test('HANA-LINT-108: a synonym with the name of its table', () => {
  const synonym = '{ "app::ORDERS": { "target": { "object": "app::ORDERS" } } }';
  for (const files of [{ 'core/syn.hdbsynonym': synonym, ...FILES }, { ...FILES, 'web/syn.hdbsynonym': synonym }]) {
    assert.deepEqual(analyze(reads('app::ORDERS', 'ORDER_ID GONE'), { schemaIndex: makeIndex(files) }).map((d) => d.message), ['Table "app::ORDERS" has no column "GONE".']);
  }
});

test('HANA-LINT-108: silent when the object or its columns are not certain', () => {
  for (const name of [
    'app::NOWHERE',
    // an insert adds columns, and the columns are in the other system
    'app::FLEXIBLE',
    'app::REMOTE',
    'app::STAR',
    'app::BASE',
    'app::OVER_CV',
    'app::SYSTEM',
    'app::MD.Loose',
    'app::FAR',
    'app::SYS_SYN',
    'app::LOOP',
    'app::TT',
    'SYS|M_TABLES',
    '_SYS_BIC|app/BASE',
    'SHAKY',
    // two tables with other columns, by name and behind a synonym
    'SPLIT',
    'app::SYN_SPLIT',
  ]) {
    assert.deepEqual(messages(reads(name, 'GONE')), [], name);
  }
  assert.deepEqual(messages(reads('STEADY', 'A GONE')), ['Table "STEADY" has no column "GONE".']);
  // two tables with the same column names, in any order and with other types
  assert.deepEqual(messages(reads('SAME', 'A B GONE')).map((m) => m.replace(/"[\w.:]*SAME"/, 'SAME')), ['Table SAME has no column "GONE".']);
  // without an index, without an object, and with two data sources of one id
  assert.deepEqual(analyze(reads('app::ORDERS', 'GONE'), { schemaIndex: undefined }), []);
  assert.deepEqual(messages(reads('app::ORDERS', 'GONE').replace(/<resourceUri>.*<\/resourceUri>/, '')), []);
  assert.deepEqual(messages(reads('app::ORDERS', 'GONE').replace('</dataSources>', `${source('A', 'app::ITEMS')}</dataSources>`)), []);
});

// ---- letter case and the QuickFixes ----------------------------------------------------------------------------------

/** The text after the one QuickFix of the one finding, which then has none. */
function fixed(text: string): { title: string; text: string } {
  const [d, ...more] = analyze(text);
  assert.deepEqual([more.length, d.fixes.length, d.fixes[0].isPreferred], [0, 1, true]);
  const out = applyTextEdits(text, d.fixes[0].edits);
  assert.deepEqual(messages(out), []);
  return { title: d.fixes[0].title, text: out };
}

test('HANA-LINT-108: letter case counts, and a close name is offered', () => {
  const text = scenario(['app::ORDERS'], node('OUT', 'ProjectionView', 'X', 'A X=note'));
  assert.deepEqual(messages(text), ['Table "app::ORDERS" has no column "note". Did you mean "Note"?']);
  assert.deepEqual(fixed(text), { title: 'Change to "Note"', text: text.replace('source="note"', 'source="Note"') });
  const escaped = scenario(['app::ORDERS'], node('OUT', 'ProjectionView', 'X', 'A X=r&amp;d'));
  assert.deepEqual(fixed(escaped), { title: 'Change to "R&D"', text: escaped.replace('r&amp;d', 'R&amp;D') });
  const single = text.replace('source="note"', "source='note'");
  assert.equal(fixed(single).text, text.replace('source="note"', 'source="Note"'));
});

test('HANA-LINT-108: a column without a mapping keeps its name and gets one', () => {
  const added = '<mapping xsi:type="Calculation:AttributeMapping" target="AMOUNTS" source="AMOUNT"/>';
  const make = (inputText: string): string => reads('app::ORDERS', 'ORDER_ID AMOUNTS').replace('<input node="#A"></input>', inputText);
  const inputOf = (text: string): string => /<input[\s\S]*<\/input>/.exec(text)![0];
  assert.equal(fixed(make('<input node="#A"></input>')).title, 'Map "AMOUNTS" to "AMOUNT"');
  assert.equal(inputOf(fixed(make('<input node="#A"></input>')).text), `<input node="#A">${added}</input>`);
  assert.equal(inputOf(fixed(make('<input node="#A"/>')).text), `<input node="#A">${added}</input>`);
  assert.equal(inputOf(fixed(make('\n  <input node="#A" />')).text), `<input node="#A">\n    ${added}\n  </input>`);
  const other = '<mapping xsi:type="Calculation:AttributeMapping" target="ORDER_ID" source="ORDER_ID"/>';
  assert.equal(inputOf(fixed(make(`\n  <input node="#A">\n    ${other}\n  </input>`)).text), `<input node="#A">\n    ${added}\n    ${other}\n  </input>`);
});

// ---- settings, damaged XML, re-analysis ------------------------------------------------------------------------------

test('HANA-LINT-108: settings and suppression', () => {
  const text = reads('app::ORDERS', 'GONE');
  assert.equal(analyze(text).length, 1);
  assert.deepEqual(analyze(text, { calculationView: false }), []);
  assert.deepEqual(analyze(text, { rules: { 'HANA-LINT-108': 'off' } }), []);
  assert.equal(analyze(text, { rules: { 'HANA-LINT-108': 'warning' } })[0].severity, 'warning');
  assert.deepEqual(messages(`<!-- hanasql-analyze-disable-file HANA-LINT-108 -->\n${text}`), []);
});

test('HANA-LINT-108: no finding in XML that is cut at any offset', () => {
  const text = scenario(['app::ORDERS', 'app::ITEMS'], node('OUT', 'JoinView', 'ORDER_ID PRICE', 'A ORDER_ID', 'B ORDER_ID PRICE'));
  for (let end = 0; end <= text.length; end++) assert.deepEqual(messages(text.slice(0, end)), [], String(end));
});

test('HANA-LINT-108: a view reads the names of its data sources, and follows a changed table', () => {
  const text = scenario(['app::ORDERS', 'CRM|classic::CLIENTS'], node('OUT', 'ProjectionView', 'AMOUNT', 'A'));
  for (const languageId of ['calculationview', 'hdbcalculationview']) assert.deepEqual([...(indexNames(text, languageId) ?? [])], ['ORDERS', 'CLIENTS', 'CV']);
  assert.deepEqual([...(indexNames(reads('_SYS_BIC|app.sales/BASE', 'A'), 'calculationview') ?? [])], ['BASE', 'CV']);
  assert.deepEqual([...(indexNames(reads('/app.sales/calculationviews/BASE', 'A'), 'calculationview') ?? [])], ['BASE', 'CV']);
  assert.deepEqual([...(indexNames('', 'hdbcalculationview') ?? [])], []);

  const run = (index: SchemaIndex): string[] =>
    analyzeWorkspaceFile({ text, languageId: 'hdbcalculationview', options: { ...DEFAULT_ANALYZER_OPTIONS }, index, file: FROM }).diagnostics.filter((d) => d.ruleId === 'HANA-LINT-108').map((d) => d.message);
  const index = makeIndex();
  assert.deepEqual(run(index), []);
  const table = 'db/ORDERS.hdbtable';
  const before = index.contentOf(`${ROOT}/${table}`);
  const after = contentOf(table, FILES[table].replace('AMOUNT', 'NET'));
  assert.ok(readsAny(indexNames(text, 'hdbcalculationview'), changedSignatureNames(before, after)));
  index.set(`${ROOT}/${table}`, after);
  assert.deepEqual(run(index), ['Table "app::ORDERS" has no column "AMOUNT".']);
  index.set(`${ROOT}/${table}`, before!);
  assert.deepEqual(run(index), []);
});
