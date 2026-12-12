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

test('CDS types: arguments that are missing, too many, out of bounds or no numbers leave the SQL type open', () => {
  for (const t of [
    'String', 'String()', 'String(0)', 'String(5001)', 'String(10, 2)', 'String(MAX_LEN)', 'Binary', 'Binary(4001)',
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
    assert.deepEqual(columns(o), ['id: INTEGER', 'label: NVARCHAR(10)', 'total: DECIMAL(10, 2)', 'loc: ST_POINT(4326)', 'raw: VARBINARY(8)', 'day: DATE', 'free: ']);
    assert.equal(o.columnsComplete, true);
    // The type as written stays the one that completion and hover show.
    assert.equal(o.columns?.[1].type, 'String(10)');
  }
});

test('index: a user-defined type, type of, and a structure have no SQL type', () => {
  const o = entity('id : Integer; state : StateType; copy : type of id; addr : { city : String(5); };');
  assert.deepEqual(columns(o), ['id: INTEGER', 'state: ?', 'copy: ?', 'addr: ?']);
});

test('index: a managed association and an inline structure add columns that the list misses', () => {
  for (const extra of ['owner : Association to E;', 'owner : Association[1] to E { id };', 'pos : Composition[*] to E;', 's { m : Integer; n : Integer; };']) {
    const o = entity(`key id : Integer; ${extra} label : String(5);`);
    assert.deepEqual(columns(o), ['id: INTEGER', 'label: NVARCHAR(5)'], extra);
    assert.equal(o.columnsComplete, false, extra);
  }
  assert.equal(entity('key id : Integer; parent : Association to E on parent.id = id;').columnsComplete, true);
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

test('index: CDS view columns and the columns of other files have no sqlType', () => {
  const view = content('namespace app; view V as select from E { id, label as name };').objects[0];
  assert.deepEqual(columns(view), ['id: ?', 'name: ?']);
  assert.deepEqual(columns(content('COLUMN TABLE T (A INTEGER)', 'hdbtable', 'src/T.hdbtable').objects[0]), ['A: ?']);
});

test('index: a change of an element type, of its SQL type and of the missed columns is announced', () => {
  const before = 'namespace app; entity E { d : LocalDate; };';
  const names = (after: string): string[] => [...changedSignatureNames(content(before), content(after))];
  assert.deepEqual(names(before.replace('LocalDate', 'LocalTime')), ['E']);
  assert.deepEqual(names(`${before} type LocalDate : String(8);`), ['E']);
  assert.deepEqual(names(before.replace('};', 'o : Association to E; };')), ['E']);
  assert.deepEqual(names(before.replace('d :', '\n  d :')), []);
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
       type StateType : String(1);
       entity Lot { key id : Integer; label : String(10); made : LocalTime; state : StateType; };
       entity Bin { key id : Integer; made : LocalTime; item : Association to Item; };
       view Labels as select from Item { id, label, made };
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
  // Binary(2) is VARBINARY(2); hana.BINARY(2) and a user-defined type stay unknown.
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

test('HANA-LINT-411: silent for another letter case, a CDS view, a user-defined type and an association', () => {
  const body = [
    'DECLARE lt_item TABLE LIKE "app::shop.Item";',
    'DECLARE lt_label TABLE LIKE "app::shop.Labels";',
    'ev_stamp = ADD_NANO100(:lt_item.made[1], 1);',
    'ev_stamp = ADD_NANO100(:lt_label."made"[1], 1);',
    'SELECT ADD_NANO100(made, 1) INTO ev_stamp FROM "app::shop.Item";',
    'SELECT ADD_NANO100("made", 1) INTO ev_stamp FROM "app::shop.Labels";',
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
  // A user-defined type, a managed association and a view: there may be other columns.
  for (const name of ['app::shop.Lot', 'app::shop.Bin', 'app::shop.Labels']) assert.deepEqual(findings(insert(name), 'HANA-LINT-412'), [], name);
});
