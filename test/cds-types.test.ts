/**
 * The SQL types of CDS element types (`docs/specs/diagnostics/type-rules.md` §6.4 CDS, `workspace-index.md` §2.4,
 * `docs/specs/SPEC_RULES.md` §C.5 `cdsTypes`): the mapping, the columns of entities in the workspace schema index, and
 * the findings of `HANA-LINT-408`, `411` and `412` with the entity in another file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { cdsSqlType } from '../src/analyzer/cds-types';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { formatSqlType, parseSqlType } from '../src/analyzer/sqlscript-types';
import { CDS_TYPES } from '../src/analyzer/type-catalog';
import { getWorkspaceCompletions, getWorkspaceHover } from '../src/sql/workspace-intellisense';

// ---------------------------------------------------------------------------
// The mapping
// ---------------------------------------------------------------------------

const MAPPED: Record<string, string> = {
  'String(10)': 'NVARCHAR(10)',
  LargeString: 'NCLOB',
  'Binary(16)': 'VARBINARY(16)',
  LargeBinary: 'BLOB',
  Integer: 'INTEGER',
  Integer64: 'BIGINT',
  'Decimal(15, 2)': 'DECIMAL(15, 2)',
  DecimalFloat: 'DECIMAL',
  BinaryFloat: 'DOUBLE',
  LocalDate: 'DATE',
  LocalTime: 'TIME',
  UTCDateTime: 'SECONDDATE',
  UTCTimestamp: 'TIMESTAMP',
  Boolean: 'BOOLEAN',
  'hana.ALPHANUM(12)': 'ALPHANUM(12)',
  'hana.SMALLINT': 'SMALLINT',
  'hana.TINYINT': 'TINYINT',
  'hana.REAL': 'REAL',
  'hana.SMALLDECIMAL': 'SMALLDECIMAL',
  'hana.VARCHAR(20)': 'VARCHAR(20)',
  'hana.CLOB': 'CLOB',
  'hana.ST_POINT': 'ST_POINT',
  'hana.ST_GEOMETRY': 'ST_GEOMETRY',
};
const UNCERTAIN = ['Integer32', 'hana.BINARY', 'hana.CHAR', 'hana.NCHAR', 'hana.SHORTTEXT', 'hana.TEXT', 'hana.BINTEXT'];

test('CDS types: every primitive and hana.* type of the catalog maps to its SQL type, which the typer reads', () => {
  for (const [cds, sql] of Object.entries(MAPPED)) {
    assert.equal(cdsSqlType(cds), sql, cds);
    assert.equal(formatSqlType(parseSqlType(sql)), sql, cds);
  }
  for (const cds of UNCERTAIN) assert.equal(cdsSqlType(cds), '', cds);
  const names = [...Object.keys(MAPPED).map((t) => t.replace(/\(.*/, '')), ...UNCERTAIN];
  assert.deepEqual(names.sort(), CDS_TYPES.map((t) => t.name).sort());
});

test('CDS types: letter case, spaces, the sap.cds namespace and an SRID', () => {
  assert.equal(cdsSqlType('integer'), 'INTEGER');
  assert.equal(cdsSqlType('String ( 10 )'), 'NVARCHAR(10)');
  assert.equal(cdsSqlType('Decimal(15,2)'), 'DECIMAL(15, 2)');
  assert.equal(cdsSqlType('sap.cds::LocalDate'), 'DATE');
  assert.equal(cdsSqlType('sap.cds::hana.VARCHAR(5)'), 'VARCHAR(5)');
  assert.equal(cdsSqlType('hana.ST_POINT(4326)'), 'ST_POINT(4326)');
});

test('CDS types: String without a length is NVARCHAR without a length', () => {
  assert.equal(cdsSqlType('String'), 'NVARCHAR');
  assert.equal(parseSqlType('NVARCHAR').kind, 'scalar');
});

test('CDS types: arguments that are missing, too many, out of bounds or no numbers leave the SQL type open', () => {
  for (const t of [
    'String()', 'String(0)', 'String(5001)', 'String(10, 2)', 'String(MAX_LEN)', 'Binary', 'Binary(4001)',
    'Decimal', 'Decimal(10)', 'Decimal(35, 2)', 'Decimal(5, 6)', 'Integer(4)', 'hana.VARCHAR', 'hana.ALPHANUM(128)', 'hana.BINARY(8)', 'hana.CHAR(3)',
  ]) {
    assert.equal(cdsSqlType(t), '', t);
  }
});

test('CDS types: other types have no mapping, and a name of the file is no primitive type', () => {
  // VARCHAR and SMALLINT are SAP HANA types: CDS writes them with `hana.`.
  for (const t of ['', 'StateType', 'model.Address', 'type of label', 'array of Integer', 'VARCHAR(10)', 'SMALLINT', 'hana', 'hana.NVARCHAR(10)', 'hana.Integer', '"Integer"', 'String(1) enum { a = \'x\'; }', '{ a : Integer; }']) {
    assert.equal(cdsSqlType(t), undefined, t);
  }
  assert.equal(cdsSqlType('LocalDate', new Set(['LocalDate'])), undefined);
  assert.equal(cdsSqlType('hana.REAL', new Set(['hana'])), undefined);
  assert.equal(cdsSqlType('sap.cds::LocalDate', new Set(['LocalDate'])), 'DATE');
  assert.equal(cdsSqlType('LocalDate', new Set(['localdate'])), 'DATE');
});

test('CDS types: the catalog build rejects invalid entries', () => {
  const { validateTypeConversions } = require(path.join(REPO_ROOT, 'scripts/build-reference-catalogs.js')) as { validateTypeConversions(c: unknown): void };
  type Entry = Record<string, unknown>;
  const variant = (change: (types: Entry[]) => void): unknown => {
    const c = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/type-conversions.json'), 'utf8')) as { cdsTypes: Entry[] };
    change(c.cdsTypes);
    return c;
  };
  const rejects = (change: (types: Entry[]) => void, message: RegExp): void => assert.throws(() => validateTypeConversions(variant(change)), message);
  assert.doesNotThrow(() => validateTypeConversions(variant(() => undefined)));
  rejects((t) => t.push({ ...t[0], name: 'STRING' }), /listed twice/);
  rejects((t) => (t[0].name = 'hana.varchar'), /name must be/);
  rejects((t) => (t[0].length = 10), /unknown field length/);
  rejects((t) => (t[0].arguments = []), /bad arguments/);
  rejects((t) => (t[1].optionalArguments = true), /without arguments/);
  rejects((t) => (t[0].platforms = ['XSC', 'CLOUD']), /without CLOUD/);
  rejects((t) => delete t[0].source, /source/);
  // BINARY is a type of SAP HANA Cloud only, and CDS is none of its formats.
  rejects((t) => (t[1].sqlType = 'BINARY'), /BINARY is no type on XSC/);
  rejects((t) => delete t[1].sqlType, /needs a note/);
});

// ---------------------------------------------------------------------------
// The columns of an entity in the index
// ---------------------------------------------------------------------------

const content = (text: string, languageId = 'hdbcds', p = 'src/shop.hdbcds') => extractSchemaContent({ text, languageId, file: p, root: '', path: p });
const columns = (o: IndexedObject): string[] => (o.columns ?? []).map((c) => `${c.name}: ${c.sqlType ?? '?'}`);
const entity = (elements: string): IndexedObject => content(`namespace app; entity E { ${elements} };`).objects[0];

test('index: the elements of an entity have their SQL type, with modifiers, defaults and expressions after it', () => {
  for (const [languageId, p] of [['hdbcds', 'src/E.hdbcds'], ['hdbdd', 'app/E.hdbdd']]) {
    const [o] = content(
      `namespace app;
       entity E {
         key id    : Integer generated always as identity;
         label     : String(10) default 'none' not null;
         total     : Decimal(10,2) = price * 2;
         loc       : hana.ST_POINT(4326) null;
         raw       : Binary(8);
         @Comment: 'x'
         day       : sap.cds::LocalDate;
         free      : String default 'x';
         virtual v : Integer;
         items     : Association[*] to E on items.id = id;
       } technical configuration { column store; };`,
      languageId,
      p
    ).objects;
    assert.deepEqual(columns(o), ['id: INTEGER', 'label: NVARCHAR(10)', 'total: DECIMAL(10, 2)', 'loc: ST_POINT(4326)', 'raw: VARBINARY(8)', 'day: DATE', 'free: NVARCHAR']);
    assert.equal(o.columnsComplete, true);
    // The type as written stays the one that completion and hover show.
    assert.equal(o.columns?.[1].type, 'String(10)');
  }
});

test('index: a type that the file does not know, an enumeration and a structure after a colon have no SQL type', () => {
  const o = entity("id : Integer; state : StateType; copy : type of other; kind : String(1) enum { a = 'x'; }; addr : { city : String(5); };");
  assert.deepEqual(columns(o), ['id: INTEGER', 'state: ?', 'copy: ?', 'kind: ?', 'addr: ?']);
  assert.ok(o.columns?.every((c) => c.typeRef === undefined));
});

test('index: a managed association is one entry of what the file contributes', () => {
  for (const extra of ['owner : Association to E;', 'owner : Association[1] to E { id };', 'pos : Composition[*] to E;']) {
    const o = entity(`key id : Integer; ${extra} label : String(5);`);
    assert.deepEqual(columns(o).filter((c) => !c.endsWith('?')), ['id: INTEGER', 'label: NVARCHAR(5)'], extra);
    assert.deepEqual(o.columns?.map((c) => c.association?.target), [undefined, 'app::E', undefined], extra);
  }
  assert.deepEqual(columns(entity('key id : Integer; parent : Association to E on parent.id = id;')), ['id: INTEGER']);
  // One that could not be read.
  assert.equal(entity('key id : Integer; parent : Association E;').columnsComplete, false);
});

test('index: an inline structure is one column per nested element, at its place', () => {
  const o = entity('id : Integer; s { m : Integer not null; @A: 1 t { n : String(3); virtual v : Integer; }; }; label : String(5);');
  assert.deepEqual(columns(o), ['id: INTEGER', 's.m: INTEGER', 's.t.n: NVARCHAR(3)', 'label: NVARCHAR(5)']);
  assert.equal(o.columnsComplete, true);
  assert.deepEqual(o.columns?.map((c) => [c.key, c.notNull]), [[false, false], [false, true], [false, false], [false, false]]);
  // The structure's key and virtual hold for its elements.
  const keyed = entity('key s { m : Integer; n : Integer; }; virtual w { x : Integer; }; empty { }; label : String(5);');
  assert.deepEqual(keyed.columns?.map((c) => [c.name, c.key]), [['s.m', true], ['s.n', true], ['label', false]]);
  assert.equal(keyed.columnsComplete, true);
  // A type of the file and an association inside a structure.
  const open = entity('s { state : StateType; owner : Association to E; parts : Association[*] to E on parts.id = id; }; label : String(5);');
  assert.deepEqual(columns(open), ['s.state: ?', 's.owner: ?', 'label: NVARCHAR(5)']);
  assert.equal(open.columns?.[1].association?.target, 'app::E');
  assert.equal(entity('s { parts : Association[*] to E on parts.id = id; m : Integer; };').columnsComplete, true);
  // A structure that is not closed while it is typed does not throw.
  assert.doesNotThrow(() => entity('id : Integer; s { m : Integer;'));
});

// ---------------------------------------------------------------------------
// Extensions in another file
// ---------------------------------------------------------------------------

const BASE = 'namespace app; context crm { entity Customer { key id : Integer; name : String(40); }; view Names as select from Customer { id, name }; };';
const EXTENSION = 'namespace bank; in package bank; using app::crm; using app::crm.Customer; using app::crm.Names;';

/** An index of the base file and an extension file with `text` after the `using` declarations. */
function extendedIndex(text: string): SchemaIndex {
  return indexOf({ 'src/crm.hdbcds': ['hdbcds', BASE], 'src/bank/ext.hdbcds': ['hdbcds', `${EXTENSION} ${text}`] });
}
/** The names of the objects that the index misses columns of. */
const extendedBy = (text: string): string[] => {
  const index = extendedIndex(text);
  return index.objects().filter((o) => !index.hasAllColumns(o)).map((o) => o.name);
};

test('extension: an entity or view that another file adds columns to misses columns', () => {
  assert.deepEqual(extendedBy(''), []);
  for (const text of [
    'extend entity Customer with { rating : Integer; };',
    'extend entity crm.Customer with { rating : Integer; };',
    'extend entity app::crm.Customer with { rating : Integer; };',
    'extend Customer with { rating : Integer; }',
    'extend entity Customer with { account : crm.BankingAccount; };',
    'extend entity Customer with { s { m : Integer; }; };',
    'extend entity Customer with { owner : Association to Customer; };',
    '@A: 1 extend entity Customer with { @B: 2 extend name; rating : Integer; };',
  ]) {
    assert.deepEqual(extendedBy(text), ['crm.Customer'], text);
  }
  assert.deepEqual(extendedBy('extend view Names with { name as label };'), ['crm.Names']);
});

test('extension: one that adds no column, or extends something else, changes nothing', () => {
  for (const text of [
    '@A: 1 extend entity Customer;',
    'extend entity Customer with { @A: 45 extend name; };',
    'extend entity Customer with { virtual v : Integer; parts : Association[*] to Customer on parts.id = id; };',
    'extend entity Customer with { };',
    'extend entity Customer with technical configuration { partition by hash (id) partitions 2; };',
    'extend context crm with { type T : Integer; };',
    'extend type crm.Address with { email : String(60); };',
    'extend entity Other with { rating : Integer; };',
    'extend entity other::crm.Customer with { rating : Integer; };',
    'extend',
    'extend entity Customer with {',
  ]) {
    assert.deepEqual(extendedBy(text), [], text);
  }
});

test('extension: HANA-LINT-412 is silent for an extended entity, and the known columns keep their types', () => {
  const body = (values: string): string[] => ['DECLARE lt TABLE LIKE "app::crm.Customer";', 'DECLARE lv_id LIKE "app::crm.Customer"."name";', values, `lv_id = '${'x'.repeat(41)}';`];
  const count = body("INSERT INTO :lt VALUES (1, 'a', 5);");
  const named = body('INSERT INTO :lt ("id", "rating") VALUES (1, 5);');
  for (const [text, want] of [['', 1], ['extend entity Customer with { rating : Integer; };', 0]] as const) {
    const index = extendedIndex(text);
    assert.equal(findings(count, 'HANA-LINT-412', index).length, want, `${text} count`);
    assert.equal(findings(named, 'HANA-LINT-412', index).length, want, `${text} name`);
    assert.equal(findings(named, 'HANA-LINT-408', index).length, 1, `${text} type`);
  }
});

test('extension: hover and completion say that there are more columns, and the extended name is announced', () => {
  const sql = 'SELECT * FROM "app::crm.Customer"';
  const hover = (index: SchemaIndex): string => JSON.stringify(getWorkspaceHover(sql, sql.length - 3, index));
  assert.doesNotMatch(hover(extendedIndex('')), /more columns not listed/);
  const extended = extendedIndex('extend entity Customer with { rating : Integer; };');
  assert.match(hover(extended), /more columns not listed/);
  const from = 'SELECT * FROM ';
  const details = (index: SchemaIndex): string => JSON.stringify(getWorkspaceCompletions(from, from.length, index, false));
  assert.match(details(extendedIndex('')), / 2 columns · src\/crm\.hdbcds/);
  assert.match(details(extended), / 2\+ columns · src\/crm\.hdbcds/);
  const names = (before: string, after: string): string[] => [...changedSignatureNames(content(`${EXTENSION} ${before}`), content(`${EXTENSION} ${after}`))];
  assert.deepEqual(names('', 'extend entity Customer with { rating : Integer; };'), ['crm.Customer']);
  assert.deepEqual(names('extend entity Customer with { rating : Integer; };', ''), ['crm.Customer']);
  assert.deepEqual(names('', 'extend entity Customer with { @A: 1 extend name; };'), []);
  // The extension's file leaves the index, and the entity is whole again.
  extended.delete(`${ROOT}/src/bank/ext.hdbcds`);
  assert.doesNotMatch(hover(extended), /more columns not listed/);
});

test('index: a type, a context or an import of the file hides the primitive type of its name', () => {
  const text = (head: string): string => `namespace app; ${head} context c { entity E { d : LocalDate; n : Integer; }; };`;
  const read = (head: string): string[] => columns(content(text(head)).objects.find((o) => o.kind === 'table')!);
  assert.deepEqual(read(''), ['d: DATE', 'n: INTEGER']);
  assert.deepEqual(read('using app.base::LocalDate;'), ['d: ?', 'n: INTEGER']);
  assert.deepEqual(read('using app.base::Day as LocalDate;'), ['d: ?', 'n: INTEGER']);
  assert.deepEqual(read('type LocalDate : String(8);'), ['d: ?', 'n: INTEGER']);
  assert.deepEqual(read('context LocalDate { type T : Integer; };'), ['d: ?', 'n: INTEGER']);
  // Declared after the entity, too.
  assert.deepEqual(columns(content('context c { entity E { d : LocalDate; }; type LocalDate { y : Integer; }; };').objects[0]), ['d: ?']);
});

test('index: a file gives the columns of a CDS view and of other files without sqlType', () => {
  const view = content('namespace app; view V as select from E { id, label as name };').objects[0];
  assert.deepEqual(columns(view), ['id: ?', 'name: ?']);
  assert.deepEqual(columns(content('COLUMN TABLE T (A INTEGER)', 'hdbtable', 'src/T.hdbtable').objects[0]), ['A: ?']);
});

test('index: a change of an element type, of its SQL type and of the missed columns is announced', () => {
  const before = 'namespace app; entity E { d : LocalDate; };';
  const names = (after: string): string[] => [...changedSignatureNames(content(before), content(after))];
  assert.deepEqual(names(before.replace('LocalDate', 'LocalTime')), ['E']);
  assert.deepEqual(names(`${before} type LocalDate : String(8);`), ['E', 'LocalDate']);
  assert.deepEqual(names(before.replace('};', 'o : Association to E; };')), ['E']);
  assert.deepEqual(names(before.replace('d :', '\n  d :')), []);
  assert.deepEqual(names(before.replace('};', 's { m : Integer; }; };')), ['E']);
});

// ---------------------------------------------------------------------------
// Findings with the entity in another file
// ---------------------------------------------------------------------------

const ROOT = 'mem://ws';
const FILES: Record<string, [string, string]> = {
  // Every element is one column.
  'src/shop.hdbcds': [
    'hdbcds',
    `namespace app;
     context shop {
       entity Item {
         key id : Integer; label : String(10); made : LocalTime; due : LocalDate; digest : Binary(2); fixed : hana.BINARY(2);
         parts : Association[*] to Item on parts.id = id;
       };
       entity Lot { key id : Integer; label : String(10); made : LocalTime; state : StateType; };
       entity Bin { key id : Integer; made : LocalTime; item : Association to Missing; };
       view Labels as select from Item { id, label, made };
       view Loose as select from Item { id, made, parts.label as part, parts as all };
     };`,
  ],
  'old/stock.hdbdd': ['hdbdd', "namespace old;\n@Schema: 'STORE'\nentity stock { key ID : Integer; MADE : LocalTime; NOTE : String(4); };"],
};

function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}
const INDEX = indexOf(FILES);

function findings(body: string[], rule: string, schemaIndex: SchemaIndex | undefined = INDEX): string[] {
  const text = ['PROCEDURE "app::p_main" (OUT ev_stamp TIMESTAMP)', 'LANGUAGE SQLSCRIPT AS BEGIN', ...body.map((l) => `  ${l}`), 'END'].join('\n');
  return analyzeDocument({ languageId: 'hdbprocedure', text, options: { schemaIndex, schemaIndexFile: `${ROOT}/src/p_main.hdbprocedure` } })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}
const at = (found: string[]): string[] => found.map((f) => f.slice(0, f.indexOf(': ')));
/** No index at all: `undefined` would take the default. */
const NO_FILES = new SchemaIndex();

test('HANA-LINT-408: a literal that does not fit the column of an entity', () => {
  const body = [
    'DECLARE lv_label LIKE "app::shop.Item"."label";',
    'DECLARE lv_due LIKE "app::shop.Item"."due";',
    'DECLARE lv_digest LIKE "app::shop.Item"."digest";',
    'DECLARE lv_fixed LIKE "app::shop.Item"."fixed";',
    'DECLARE lr_lot ROW LIKE "app::shop.Lot";',
    "lv_label = 'a label too long';",
    "lv_due = '2024-02-31';",
    "lv_digest = X'0102030405';",
    "lv_fixed = X'0102030405';",
    'lr_lot."label" = \'another long label\';',
    'lr_lot."state" = \'long state\';',
    "lv_label = 'short';",
  ];
  const found = findings(body, 'HANA-LINT-408');
  // Binary(2) is VARBINARY(2); hana.BINARY(2) and a type that no file defines stay unknown.
  assert.deepEqual(at(found), ["'a label too long'", "'2024-02-31'", "X'0102030405'", "'another long label'"]);
  assert.match(found[0], /has 16 characters, and NVARCHAR\(10\) holds 10/);
  assert.match(found[2], /VARBINARY\(2\)/);
  assert.deepEqual(findings(body, 'HANA-LINT-408', NO_FILES), []);
});

test('HANA-LINT-411: a column of an entity, in full and in part, in a cell, a row field and a query', () => {
  const body = [
    'DECLARE lt_item TABLE LIKE "app::shop.Item";',
    'DECLARE lt_lot TABLE LIKE "app::shop.Lot";',
    'DECLARE lt_bin TABLE LIKE "app::shop.Bin";',
    'DECLARE lr_item ROW LIKE "app::shop.Item";',
    'ev_stamp = ADD_NANO100(:lt_item."made"[1], 1);',
    'ev_stamp = ADD_NANO100(:lt_lot."made"[1], 1);',
    'ev_stamp = ADD_NANO100(:lt_bin."made"[1], 1);',
    'ev_stamp = ADD_NANO100(:lr_item."made", 1);',
    'SELECT ADD_NANO100("made", 1) INTO ev_stamp FROM "app::shop.Bin";',
    'SELECT ADD_NANO100(i."made", 1) INTO ev_stamp FROM "app::shop.Item" AS i JOIN "app::shop.Lot" AS l ON i."id" = l."id";',
    'SELECT ADD_NANO100(MADE, 1) INTO ev_stamp FROM STORE."old::stock";',
  ];
  const found = findings(body, 'HANA-LINT-411');
  assert.deepEqual(at(found), [':lt_item."made"[1]', ':lt_lot."made"[1]', ':lt_bin."made"[1]', ':lr_item."made"', '"made"', 'i."made"', 'MADE']);
  for (const f of found) assert.match(f, /this value is TIME: SAP HANA converts TIME to TIMESTAMP only with CAST/);
  assert.deepEqual(findings(body, 'HANA-LINT-411', NO_FILES), []);
});

test('HANA-LINT-411: silent for another letter case, a path through an association, a type that no file defines and an association', () => {
  const body = [
    'DECLARE lt_item TABLE LIKE "app::shop.Item";',
    'DECLARE lt_loose TABLE LIKE "app::shop.Loose";',
    'ev_stamp = ADD_NANO100(:lt_item.made[1], 1);',
    'ev_stamp = ADD_NANO100(:lt_loose."part"[1], 1);',
    'SELECT ADD_NANO100(made, 1) INTO ev_stamp FROM "app::shop.Item";',
    'SELECT ADD_NANO100("part", 1) INTO ev_stamp FROM "app::shop.Loose";',
    'SELECT ADD_NANO100("state", 1) INTO ev_stamp FROM "app::shop.Lot";',
    'SELECT ADD_NANO100("item.id", 1) INTO ev_stamp FROM "app::shop.Bin";',
  ];
  assert.deepEqual(findings(body, 'HANA-LINT-411'), []);
});

test('HANA-LINT-412: an insert is checked when every column of the entity is known', () => {
  const insert = (name: string): string[] => [
    `DECLARE lt TABLE LIKE "${name}";`,
    'DECLARE lv_time TIME = CURRENT_TIME;',
    'INSERT INTO :lt VALUES (1);',
    'INSERT INTO :lt ("id", "none") VALUES (1, 2);',
    'INSERT INTO :lt ("id", "due") VALUES (1, :lv_time);',
  ];
  assert.deepEqual(findings(insert('app::shop.Item'), 'HANA-LINT-412'), [
    "(1): Table variable 'lt' has 6 columns, and this insert gives 1 value.",
    `"none": Table variable 'lt' has no column "none".`,
    `:lv_time: Cannot insert a TIME value into column "due" of 'lt', which is declared as DATE: SAP HANA does not convert TIME to DATE.`,
  ]);
  assert.deepEqual(findings(insert('app::shop.Labels'), 'HANA-LINT-412'), [
    "(1): Table variable 'lt' has 3 columns, and this insert gives 1 value.",
    `"none": Table variable 'lt' has no column "none".`,
    `"due": Table variable 'lt' has no column "due".`,
  ]);
  // A type and a target that no file defines, and a view that publishes an association: there may be other columns.
  for (const name of ['app::shop.Lot', 'app::shop.Bin', 'app::shop.Loose']) assert.deepEqual(findings(insert(name), 'HANA-LINT-412'), [], name);
});
