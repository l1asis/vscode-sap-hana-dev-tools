/**
 * Go to Definition, hover and completion of the database objects that artifact files name
 * (`docs/specs/diagnostics/workspace-index.md` §6.12).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { artifactCompletions, artifactDefinitions, artifactHover } from '../src/sql/artifact-objects';
import type { SiteFile } from '../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`. */
type Files = Record<string, string>;

const fileOf = (path: string, text: string, root = ROOT): SiteFile => {
  const suffix = path.slice(path.lastIndexOf('.') + 1);
  return { file: `${root}/${path}`, root, path, languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
};

class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];

  constructor(files: Files, others: Files = {}) {
    this.files = [...Object.entries(files).map(([path, text]) => fileOf(path, text)), ...Object.entries(others).map(([path, text]) => fileOf(path, text, 'mem://other'))];
    for (const f of this.files) this.index.set(f.file, extractSchemaContent(f));
  }

  /** The file and the offset of the cursor: `<path>: <text with |>`, where the text without the `|` is in the file. */
  at(cursor: string): { file: SiteFile; offset: number } {
    const [, path, marked] = /^(\S+): ([^]*)$/.exec(cursor)!;
    const file = this.files.find((f) => f.path === path);
    assert.ok(file, path);
    const start = file.text.indexOf(marked.replace('|', ''));
    assert.ok(start >= 0, cursor);
    return { file, offset: start + marked.indexOf('|') };
  }

  /** `<path>:<line> <text>` of each location. */
  definitions(cursor: string): string[] {
    const { file, offset } = this.at(cursor);
    return artifactDefinitions(file, offset, this.index).map((l) => {
      const { path, text } = this.files.find((f) => f.file === (l.file ?? file.file))!;
      return `${path}:${text.slice(0, l.start).split('\n').length} ${text.slice(l.start, l.end)}`;
    });
  }

  /** The markdown of the hover, and the text it covers. */
  hover(cursor: string): { markdown: string; covers: string } | null {
    const { file, offset } = this.at(cursor);
    const hover = artifactHover(file, offset, this.index);
    return hover && { markdown: hover.markdown, covers: file.text.slice(hover.start, hover.end) };
  }
}

/**
 * Completion at the `|` of the file `path` of `files`, which the index holds without the `|`. `labels`: those offered,
 * sorted; `apply`: the text after the item of the label.
 */
function complete(files: Files, path: string, others: Files = {}): { labels: string[]; apply: (label: string) => string; items: ReturnType<typeof artifactCompletions> } {
  const marked = files[path];
  const offset = marked.indexOf('|');
  assert.ok(offset >= 0, 'the file has a cursor');
  const text = marked.slice(0, offset) + marked.slice(offset + 1);
  const ws = new Workspace({ ...files, [path]: text }, others);
  const file = ws.files.find((f) => f.path === path)!;
  const items = artifactCompletions(file, offset, ws.index);
  return {
    items,
    labels: items.map((i) => i.label).sort(),
    apply: (label) => {
      const item = items.find((i) => i.label === label);
      assert.ok(item, `${label} is offered: ${items.map((i) => i.label).join(', ')}`);
      assert.ok(item.replaceStart <= offset && offset <= item.replaceEnd, 'the item replaces the name around the cursor');
      return text.slice(0, item.replaceStart) + item.insertText + text.slice(item.replaceEnd);
    },
  };
}

const TABLES: Files = {
  'db/T.hdbtable': 'COLUMN TABLE "a::T" (ID INTEGER, STATUS NVARCHAR(10))',
  'db/V.hdbview': 'VIEW "a::V" AS SELECT ID FROM "a::T"',
  'db/P.hdbprocedure': 'PROCEDURE "a::P" () AS BEGIN END',
  'db/TT.hdbtabletype': 'TYPE "a::TT" AS TABLE (ID INTEGER)',
  'db/SEQ.hdbsequence': 'SEQUENCE "a::SEQ"',
  'db/catalog.sql': 'CREATE TABLE "S"."ORDERS" (ID INT); CREATE PROCEDURE "S"."LOAD" () AS BEGIN END;',
};

// ---------------------------------------------------------------------------
// Go to Definition and hover
// ---------------------------------------------------------------------------

test('CDS: using, association targets, view sources and the paths of contexts', () => {
  const ws = new Workspace({
    'db/model.hdbcds': [
      'namespace app;',
      'context db {',
      '  entity Order { key id : Integer; customer : association to Customer { id }; };',
      '  entity Customer { key id : Integer; name : String(10); };',
      '  entity Item { key id : Integer; head : association to Order; };',
      '};',
    ].join('\n'),
    'db/use.hdbcds': [
      'namespace app;',
      'using app::db.Order;',
      'using app::db as d;',
      'context use {',
      '  entity Line { key id : Integer; head : association to Order; item : association to d.Item; missing : association to Nowhere; };',
      '  view V as select from Order { Order.id };',
      '};',
    ].join('\n'),
  });
  assert.deepEqual(ws.definitions('db/use.hdbcds: using app::db.Or|der'), ['db/model.hdbcds:3 Order']);
  assert.deepEqual(ws.definitions('db/use.hdbcds: association to Or|der'), ['db/model.hdbcds:3 Order']);
  assert.deepEqual(ws.definitions('db/use.hdbcds: d.It|em'), ['db/model.hdbcds:5 Item']);
  assert.deepEqual(ws.definitions('db/use.hdbcds: select from Or|der'), ['db/model.hdbcds:3 Order']);
  assert.deepEqual(ws.definitions('db/use.hdbcds: { Or|der.id }'), ['db/model.hdbcds:3 Order']);
  // the name of the file itself, and the object in its own definition
  assert.deepEqual(ws.definitions('db/model.hdbcds: association to Cust|omer'), ['db/model.hdbcds:4 Customer']);
  assert.deepEqual(ws.definitions('db/model.hdbcds: entity Cust|omer'), ['db/model.hdbcds:4 Customer']);
  // unknown names and the names of no object
  assert.deepEqual(ws.definitions('db/use.hdbcds: to Now|here'), []);
  // an element in its own definition
  assert.deepEqual(ws.definitions('db/use.hdbcds: key i|d : Integer; head'), ['db/use.hdbcds:5 id']);
  assert.deepEqual(ws.definitions('db/use.hdbcds: Int|eger; head'), []);

  const hover = ws.hover('db/use.hdbcds: association to Or|der');
  assert.ok(hover);
  assert.equal(hover.covers, 'Order');
  assert.match(hover.markdown, /^```hanasql\nTABLE "app::db\.Order" \(\n {2}"id" Integer NOT NULL,  -- key\n {2}"customer\.id" Integer\n\)/);
  assert.match(hover.markdown, /_Workspace table_ · `db\/model\.hdbcds`/);
  assert.equal(ws.hover('db/use.hdbcds: to Now|here'), null);
});

test('CDS: the columns that column rename reads go to the element and show its card', () => {
  const ws = new Workspace({
    'db/model.hdbcds': [
      'namespace app;',
      'context db {',
      '  entity Customer { key id : Integer; name : String(10); };',
      '  entity Order { key id : Integer; customer : association to Customer { id }; label : type of Customer.name; };',
      '};',
    ].join('\n'),
  });
  assert.deepEqual(ws.definitions('db/model.hdbcds: Customer { i|d }'), ['db/model.hdbcds:3 id']);
  assert.deepEqual(ws.definitions('db/model.hdbcds: Customer.na|me;'), ['db/model.hdbcds:3 name']);
  const hover = ws.hover('db/model.hdbcds: Customer { i|d }');
  assert.ok(hover);
  assert.match(hover.markdown, /^```hanasql\n"id" Integer\n```\n\nkey, not null · _Column of "app::db\.Customer"_/);
});

test('calculation views: resourceUri and columnObjectName with its schema', () => {
  const view = [
    '<Calculation:scenario id="a::CV"><dataSources>',
    '<DataSource id="T"><resourceUri>a::T</resourceUri></DataSource>',
    '<DataSource id="O"><columnObject schemaName="S" columnObjectName="ORDERS"/></DataSource>',
    '<DataSource id="X"><columnObject schemaName="X" columnObjectName="ORDERS"/></DataSource>',
    '<DataSource id="U"><resourceUri>a::UNKNOWN</resourceUri></DataSource>',
    '</dataSources></Calculation:scenario>',
  ].join('\n');
  const ws = new Workspace({ ...TABLES, 'db/CV.hdbcalculationview': view });
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: <resourceUri>a::|T'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: schemaName="S" columnObjectName="ORD|ERS"'), ['db/catalog.sql:1 "ORDERS"']);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: schemaName="X" columnObjectName="ORD|ERS"'), []);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: a::UNK|NOWN'), []);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: <DataSource id="|T">'), []);
  assert.match(ws.hover('db/CV.hdbcalculationview: <resourceUri>a::|T')!.markdown, /^```hanasql\nTABLE "a::T" \(/);
});

test('calculation views of the repository [XSC]: the path of a view of _SYS_BIC', () => {
  const view = (id: string, uri: string): string => `<Calculation:scenario id="${id}"><dataSources><DataSource id="D"><resourceUri>${uri}</resourceUri></DataSource></dataSources></Calculation:scenario>`;
  const ws = new Workspace({
    'demo/sales/CV_BASE.calculationview': view('CV_BASE', '/demo.sales/calculationviews/OTHER'),
    'demo/sales/CV_TOP.calculationview': view('CV_TOP', '/demo.sales/calculationviews/CV_BASE'),
  });
  assert.deepEqual(ws.definitions('demo/sales/CV_TOP.calculationview: calculationviews/CV_B|ASE'), ['demo/sales/CV_BASE.calculationview:1 CV_BASE']);
  assert.match(ws.hover('demo/sales/CV_TOP.calculationview: calculationviews/CV_B|ASE')!.markdown, /VIEW _SYS_BIC\."demo\.sales\/CV_BASE"/);
  assert.deepEqual(ws.definitions('demo/sales/CV_BASE.calculationview: calculationviews/OT|HER'), []);
});

/** A star join `id` over the dimension views `uris`. */
const starJoin = (id: string, ...uris: readonly string[]): string =>
  `<Calculation:scenario id="${id}"><logicalModel id="P"><sharedDimensions>${uris.map((uri) => `<logicalJoin associatedObjectUri="${uri}"><properties joinType="inner"/></logicalJoin>`).join('')}</sharedDimensions></logicalModel></Calculation:scenario>`;

test('star joins: the dimension views, by name, by a synonym and by the path of the repository [XSC]', () => {
  const ws = new Workspace({
    'db/D.hdbcalculationview': starJoin('a::D'),
    'db/R.hdbcalculationview': starJoin('a::R&amp;D'),
    'db/PLAIN.hdbcalculationview': starJoin('PLAIN'),
    'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::D" } } }',
    'db/CV.hdbcalculationview': starJoin('a::CV', 'a::D', 'a::R&amp;D', 'PLAIN', 'a::S', 'a::GONE'),
  });
  const at = (name: string): string => `db/CV.hdbcalculationview: associatedObjectUri="${name}"`;
  assert.deepEqual(ws.definitions(at('a::|D')), ['db/D.hdbcalculationview:1 a::D']);
  assert.deepEqual(ws.definitions(at('a::R&amp;|D')), ['db/R.hdbcalculationview:1 a::R&amp;D']);
  assert.deepEqual(ws.definitions(at('PLA|IN')), ['db/PLAIN.hdbcalculationview:1 PLAIN']);
  assert.deepEqual(ws.definitions(at('a::|S')), ['db/S.hdbsynonym:1 "a::S"', 'db/D.hdbcalculationview:1 a::D']);
  assert.deepEqual(ws.definitions(at('a::GO|NE')), []);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: <logical|Join associatedObjectUri="a::D"'), []);
  const hover = ws.hover(at('a::|D'))!;
  assert.match(hover.markdown, /VIEW "a::D"/);
  assert.equal(hover.covers, 'D');
  const classic = new Workspace({
    'demo/sales/CV_BASE.calculationview': starJoin('CV_BASE'),
    'demo/sales/CV_TOP.calculationview': starJoin('CV_TOP', '/demo.sales/calculationviews/CV_BASE', '/demo.hr/calculationviews/CV_BASE', '/other/CV_BASE'),
  });
  assert.deepEqual(classic.definitions('demo/sales/CV_TOP.calculationview: /demo.sales/calculationviews/CV_B|ASE'), ['demo/sales/CV_BASE.calculationview:1 CV_BASE']);
  assert.deepEqual(classic.definitions('demo/sales/CV_TOP.calculationview: /demo.hr/calculationviews/CV_B|ASE'), []);
  assert.deepEqual(classic.definitions('demo/sales/CV_TOP.calculationview: /other/CV_B|ASE'), []);
});

test('synonyms and configurations: targets, keys, a synonym and its target', () => {
  const ws = new Workspace({
    ...TABLES,
    'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } }, "a::R": { "target": { "object": "a::T", "database": "D" } }, "a::Q": { "target": { "schema": "S", "object": "ORDERS" } } }',
    'cfg/S.hdbsynonymconfig': '{ "a::S": { "target": { "object": "a::V" } } }',
    'cfg/VT.hdbvirtualtableconfig': '{ "a::VT": { "target": { "remote": "R", "object": "a::T" } } }',
    'db/VT.hdbvirtualtable': 'VIRTUAL TABLE "a::VT" AT "R"."D"."S"."T"',
  });
  assert.deepEqual(ws.definitions('db/S.hdbsynonym: "object": "a::|T" } }, "a::R"'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/S.hdbsynonym: "object": "a::|T", "database"'), []);
  assert.deepEqual(ws.definitions('db/S.hdbsynonym: "object": "ORD|ERS"'), ['db/catalog.sql:1 "ORDERS"']);
  // a key names the synonym, whose target follows it: the configuration gives it
  assert.deepEqual(ws.definitions('cfg/S.hdbsynonymconfig: "a::|S"'), ['db/S.hdbsynonym:1 "a::S"', 'db/V.hdbview:1 "a::V"']);
  assert.deepEqual(ws.definitions('cfg/S.hdbsynonymconfig: "object": "a::|V"'), ['db/V.hdbview:1 "a::V"']);
  assert.deepEqual(ws.definitions('cfg/VT.hdbvirtualtableconfig: "a::V|T"'), ['db/VT.hdbvirtualtable:1 "a::VT"']);
  // the target of a remote source is no object of the index
  assert.deepEqual(ws.definitions('cfg/VT.hdbvirtualtableconfig: "object": "a::|T"'), []);
  // the hover of a synonym shows its target
  const hover = ws.hover('cfg/S.hdbsynonymconfig: "a::|S"');
  assert.ok(hover);
  assert.equal(hover.covers, 'S');
  assert.match(hover.markdown, /^```hanasql\nSYNONYM "a::S" FOR "a::V"\n```[^]*VIEW "a::V"/);
});

test('roles and grants: object privileges with and without a schema, and a Classic role [XSC]', () => {
  const ws = new Workspace({
    ...TABLES,
    'db/r.hdbrole': '{ "role": { "name": "a::r", "object_privileges": [{ "name": "a::T", "type": "TABLE", "privileges": ["SELECT"] }, { "name": "a::T", "pattern_mode": "include" }] } }',
    'cfg/g.hdbgrants': '{ "g": { "object_owner": { "object_privileges": [{ "schema": "S", "name": "ORDERS" }, { "schema": "X", "name": "ORDERS" }] } } }',
    'demo/R.hdbrole': 'role demo::R {\n  catalog sql object "S"."ORDERS": SELECT;\n  catalog sql object S.LOAD: EXECUTE;\n  sql object demo.sales:ORDERS.hdbtable: SELECT;\n}',
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
  });
  assert.deepEqual(ws.definitions('db/r.hdbrole: { "name": "a::|T", "type"'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/r.hdbrole: { "name": "a::|T", "pattern_mode"'), []);
  assert.deepEqual(ws.definitions('db/r.hdbrole: "SEL|ECT"'), []);
  assert.deepEqual(ws.definitions('cfg/g.hdbgrants: "schema": "S", "name": "ORD|ERS"'), ['db/catalog.sql:1 "ORDERS"']);
  assert.deepEqual(ws.definitions('cfg/g.hdbgrants: "schema": "X", "name": "ORD|ERS"'), []);
  // the Classic table is named `demo.sales::ORDERS`
  assert.deepEqual(ws.definitions('demo/R.hdbrole: "S"."ORD|ERS"'), ['db/catalog.sql:1 "ORDERS"']);
  assert.deepEqual(ws.definitions('demo/R.hdbrole: S.LO|AD'), ['db/catalog.sql:1 "LOAD"']);
  // an entry that names a file goes to the object that the file is named after, at the start of its file
  assert.deepEqual(ws.definitions('demo/R.hdbrole: demo.sales:ORD|ERS.hdbtable'), ['demo/sales/ORDERS.hdbtable:1 ']);
  assert.match(ws.hover('demo/R.hdbrole: demo.sales:ORD|ERS.hdbtable')!.markdown, /TABLE "demo\.sales::ORDERS" \(\n {2}ID INTEGER\n\)/);
});

test('OData services: entity sets, link tables, procedures, schemas and files of the repository', () => {
  const service = [
    'service namespace "a" {',
    '  "a::T" as "Orders" keys ("ID") navigates ("Lines" as "lines");',
    '  "a::V";',
    '  "S"."ORDERS" as "Catalog" create using "a::P";',
    '  "X"."ORDERS" as "Elsewhere";',
    '  "a::T" as "Checked" update using "a::P" events (before "a::P", after "a:exits.xsjslib::P");',
    '  association "Lines" principal "Orders"("ID") multiplicity "1" dependent "Orders"("ID") multiplicity "*" over "a::T" principal ("ID") dependent ("STATUS");',
    '}',
  ].join('\n');
  const ws = new Workspace({ ...TABLES, 'db/svc.xsodata': service });
  assert.deepEqual(ws.definitions('db/svc.xsodata: "a::|T" as "Orders"'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: "a::|V";'), ['db/V.hdbview:1 "a::V"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: "S"."ORD|ERS" as "Catalog"'), ['db/catalog.sql:1 "ORDERS"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: "X"."ORD|ERS"'), []);
  assert.deepEqual(ws.definitions('db/svc.xsodata: create using "a::|P"'), ['db/P.hdbprocedure:1 "a::P"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: update using "a::|P"'), ['db/P.hdbprocedure:1 "a::P"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: before "a::|P"'), ['db/P.hdbprocedure:1 "a::P"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: xsjslib::|P'), []);
  assert.deepEqual(ws.definitions('db/svc.xsodata: over "a::|T"'), ['db/T.hdbtable:1 "a::T"']);
  // the names of entity sets and associations are no objects
  assert.deepEqual(ws.definitions('db/svc.xsodata: as "Ord|ers"'), []);
  assert.deepEqual(ws.definitions('db/svc.xsodata: association "Li|nes"'), []);
  // columns: the keys of an entity set and the ends of a link table
  assert.deepEqual(ws.definitions('db/svc.xsodata: keys ("I|D")'), ['db/T.hdbtable:1 ID']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: dependent ("STA|TUS")'), ['db/T.hdbtable:1 STATUS']);
  assert.match(ws.hover('db/svc.xsodata: dependent ("STA|TUS")')!.markdown, /^```hanasql\nSTATUS NVARCHAR\(10\)\n```\n\n_Column of "a::T"_/);

  const repository = new Workspace({
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
    'demo/sales/svc.xsodata': 'service {\n  "demo.sales/ORDERS.hdbtable" as "Orders";\n  "demo.sales/ORDERS.hdbview" as "View";\n}',
  });
  assert.deepEqual(repository.definitions('demo/sales/svc.xsodata: "demo.sales/ORD|ERS.hdbtable"'), ['demo/sales/ORDERS.hdbtable:1 ']);
  assert.deepEqual(repository.definitions('demo/sales/svc.xsodata: "demo.sales/ORD|ERS.hdbview"'), []);
});

test('table imports [XSC] and analytic privileges', () => {
  const ws = new Workspace({
    ...TABLES,
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
    'demo/sales/load.hdbti': [
      'import = [',
      '  { table = "ORDERS"; schema = "S"; file = "demo.sales:orders.csv"; keys = [ "ID" : "1" ]; },',
      '  { hdbtable = "demo.sales::ORDERS"; file = "demo.sales:orders.csv"; },',
      '  { hdbtable = "demo.hr::ORDERS"; file = "demo.sales:orders.csv"; }',
      '];',
    ].join('\n'),
    'db/CV.hdbcalculationview': '<Calculation:scenario id="a::CV"><dataSources/></Calculation:scenario>',
    'db/AP.hdbanalyticprivilege': '<Privilege:analyticPrivilege id="a::AP"><securedModels><modelUri>a::CV</modelUri><modelUri useWildCards="true">a::CV</modelUri></securedModels></Privilege:analyticPrivilege>',
  });
  assert.deepEqual(ws.definitions('demo/sales/load.hdbti: table = "ORD|ERS"'), ['db/catalog.sql:1 "ORDERS"']);
  assert.deepEqual(ws.definitions('demo/sales/load.hdbti: hdbtable = "demo.sales::ORD|ERS"'), ['demo/sales/ORDERS.hdbtable:1 ']);
  assert.deepEqual(ws.definitions('demo/sales/load.hdbti: "demo.hr::ORD|ERS"'), []);
  assert.deepEqual(ws.definitions('demo/sales/load.hdbti: file = "demo.sales:or|ders.csv"'), []);
  assert.deepEqual(ws.definitions('demo/sales/load.hdbti: keys = [ "I|D"'), ['db/catalog.sql:1 ID']);
  assert.deepEqual(ws.definitions('db/AP.hdbanalyticprivilege: <modelUri>a::C|V</modelUri><modelUri use'), ['db/CV.hdbcalculationview:1 a::CV']);
  assert.deepEqual(ws.definitions('db/AP.hdbanalyticprivilege: "true">a::C|V'), []);
});

test('a name that several objects have goes to each and shows each card', () => {
  const ws = new Workspace({
    'db/T.hdbtable': 'COLUMN TABLE "a::T" (ID INTEGER)',
    'other/T.hdbtable': 'COLUMN TABLE "a::T" (ID INTEGER, NAME NVARCHAR(10))',
    'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } } }',
  });
  assert.deepEqual(ws.definitions('db/S.hdbsynonym: "object": "a::|T"'), ['db/T.hdbtable:1 "a::T"', 'other/T.hdbtable:1 "a::T"']);
  const hover = ws.hover('db/S.hdbsynonym: "object": "a::|T"');
  assert.ok(hover);
  assert.equal(hover.markdown.split('\n\n---\n\n').length, 2);
});

test('hover: the name of an object in its own file has the card of the index, once', () => {
  const ws = new Workspace({
    'db/T.hdbtable': 'COLUMN TABLE "a::T" (ID INTEGER, NAME NVARCHAR(10))',
    'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } } }',
    'db/m.hdbcds': 'namespace a; context m { type Unit : String(3); entity E { key id : Unit; name : String(10); qty : Integer; }; };',
  });
  const synonym = ws.hover('db/S.hdbsynonym: "a::|S"')!.markdown;
  assert.equal(synonym.split('SYNONYM "a::S" FOR').length, 2, synonym);
  assert.match(synonym, /TABLE "a::T" \(/);
  // a user-defined type says its SQL type in the list, a primitive one only on the card of the column
  const entity = ws.hover('db/m.hdbcds: entity |E')!.markdown;
  assert.match(entity, /"id" Unit NOT NULL,  -- key, NVARCHAR\(3\)\n  "name" String\(10\),\n  "qty" Integer\n/);
});

test('hover: objects with the same definition in several files are one card with every path', () => {
  const table = 'COLUMN TABLE "a::T" (ID INTEGER)';
  const synonym = { 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } } }' };
  const cursor = 'db/S.hdbsynonym: "object": "a::|T"';
  const copies = (n: number): Record<string, string> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`c${i}/T.hdbtable`, table]));
  assert.match(new Workspace({ ...synonym, ...copies(2) }).hover(cursor)!.markdown, /_Workspace table_ · `c0\/T\.hdbtable`, `c1\/T\.hdbtable`$/);
  assert.match(new Workspace({ ...synonym, ...copies(5) }).hover(cursor)!.markdown, /, `c4\/T\.hdbtable`$/);
  assert.match(new Workspace({ ...synonym, ...copies(7) }).hover(cursor)!.markdown, /, `c4\/T\.hdbtable` and 2 more$/);
  // another definition keeps its own card
  const mixed = new Workspace({ ...synonym, ...copies(2), 'x/T.hdbtable': 'COLUMN TABLE "a::T" (ID BIGINT)' }).hover(cursor)!.markdown;
  assert.equal(mixed.split('\n\n---\n\n').length, 2);
});

test('damaged files, other languages and an empty index give nothing and do not throw', () => {
  const ws = new Workspace({
    ...TABLES,
    'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T", "schema": ',
    'db/svc.xsodata': 'service { "a::T" as ',
    'db/CV.hdbcalculationview': '<Calculation:scenario id="a::CV"><dataSources><DataSource id="T"><resourceUri>a::T',
    'db/m.hdbcds': 'namespace a; entity E { x : association to ',
    'db/d.hdbtabledata': '{ "format_version": 1, "imports": [{ "target_table": "a::T" }] }',
  });
  // a file that ends early gives what it holds
  assert.deepEqual(ws.definitions('db/S.hdbsynonym: "a::|T"'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/svc.xsodata: "a::|T"'), ['db/T.hdbtable:1 "a::T"']);
  assert.deepEqual(ws.definitions('db/CV.hdbcalculationview: a::|T'), []);
  assert.deepEqual(ws.definitions('db/m.hdbcds: association |to'), []);
  // table data has its own features (tabledata-rules.md §4)
  assert.deepEqual(ws.definitions('db/d.hdbtabledata: "a::|T"'), []);
  const empty = { file: fileOf('db/S.hdbsynonym', '{ "a::S": { "target": { "object": "a::T" } } }'), offset: 40 };
  assert.deepEqual(artifactDefinitions(empty.file, empty.offset, new SchemaIndex()), []);
  assert.equal(artifactHover(empty.file, empty.offset, new SchemaIndex()), null);
  assert.deepEqual(artifactCompletions(empty.file, empty.offset, new SchemaIndex()), []);
});

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

test('completion: the target of a synonym offers the objects that a synonym may name, in the escapes of JSON', () => {
  const files = { ...TABLES, 'db/U.hdbtable': 'COLUMN TABLE "a::U\\V" (ID INTEGER)' };
  const { labels, apply, items } = complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "|" } } }' }, 'db/S.hdbsynonym');
  // not the table type
  assert.deepEqual(labels, ['LOAD', 'ORDERS', 'a::P', 'a::S', 'a::SEQ', 'a::T', 'a::U\\V', 'a::V']);
  assert.equal(apply('a::T'), '{ "a::S": { "target": { "object": "a::T" } } }');
  assert.equal(apply('a::U\\V'), '{ "a::S": { "target": { "object": "a::U\\\\V" } } }');
  const t = items.find((i) => i.label === 'a::T')!;
  assert.equal(t.kind, 'view');
  assert.equal(t.detail, 'table · 2 columns · db/T.hdbtable');
  assert.match(t.documentation, /^```hanasql\nTABLE "a::T"/);
  assert.equal(items.find((i) => i.label === 'a::P')!.kind, 'function');
  // a typed prefix and the cursor inside a name: the whole name is replaced
  assert.equal(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::|" } } }' }, 'db/S.hdbsynonym').apply('a::V'), '{ "a::S": { "target": { "object": "a::V" } } }');
  assert.equal(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::|Tx" } } }' }, 'db/S.hdbsynonym').apply('a::V'), '{ "a::S": { "target": { "object": "a::V" } } }');
  // the schema of the target
  assert.deepEqual(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "schema": "S", "object": "|" } } }' }, 'db/S.hdbsynonym').labels, ['LOAD', 'ORDERS']);
  // an object of another database, and the places that name no object
  assert.deepEqual(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "|", "database": "D" } } }' }, 'db/S.hdbsynonym').labels, []);
  assert.deepEqual(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "|": "a::T" } } }' }, 'db/S.hdbsynonym').labels, []);
  assert.deepEqual(complete({ ...files, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } } }|' }, 'db/S.hdbsynonym').labels, []);
});

test('completion: the key of a configuration offers the objects of the configured language', () => {
  const files = { ...TABLES, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } } }', 'db/VT.hdbvirtualtable': 'VIRTUAL TABLE "a::VT" AT "R"."D"."S"."T"' };
  assert.deepEqual(complete({ ...files, 'cfg/S.hdbsynonymconfig': '{ "|": {} }' }, 'cfg/S.hdbsynonymconfig').labels, ['a::S']);
  assert.deepEqual(complete({ ...files, 'cfg/VT.hdbvirtualtableconfig': '{ "a::|": {} }' }, 'cfg/VT.hdbvirtualtableconfig').labels, ['a::VT']);
});

test('completion: object privileges of roles and grants, and a Classic role in SQL names [XSC]', () => {
  const role = complete({ ...TABLES, 'db/r.hdbrole': '{ "role": { "name": "a::r", "object_privileges": [{ "name": "|", "type": "TABLE" }] } }' }, 'db/r.hdbrole');
  assert.ok(role.labels.includes('a::T') && role.labels.includes('a::P') && !role.labels.includes('a::TT'), role.labels.join());
  assert.deepEqual(complete({ ...TABLES, 'db/r.hdbrole': '{ "role": { "name": "a::r", "object_privileges": [{ "name": "|", "pattern_mode": "include" }] } }' }, 'db/r.hdbrole').labels, []);
  assert.deepEqual(complete({ ...TABLES, 'db/r.hdbrole': '{ "role": { "name": "|" } }' }, 'db/r.hdbrole').labels, []);
  assert.deepEqual(complete({ ...TABLES, 'g.hdbgrants': '{ "g": { "object_owner": { "object_privileges": [{ "schema": "S", "name": "|" }] } } }' }, 'g.hdbgrants').labels, ['LOAD', 'ORDERS']);
  const classic = complete({ ...TABLES, 'demo/R.hdbrole': 'role demo::R {\n  catalog sql object "S"."|": SELECT;\n}' }, 'demo/R.hdbrole');
  assert.deepEqual(classic.labels, ['LOAD', 'ORDERS']);
  assert.equal(classic.apply('ORDERS'), 'role demo::R {\n  catalog sql object "S"."ORDERS": SELECT;\n}');
  // an undelimited name gets quotes when it needs them
  assert.equal(complete({ ...TABLES, 'demo/R.hdbrole': 'role demo::R {\n  catalog sql object a|: SELECT;\n}' }, 'demo/R.hdbrole').apply('a::T'), 'role demo::R {\n  catalog sql object "a::T": SELECT;\n}');
});

test('completion: calculation views, in XML escapes, and the repository views of a Classic calculation view [XSC]', () => {
  const view = (source: string): string => `<Calculation:scenario id="a::CV"><dataSources><DataSource id="D">${source}</DataSource></dataSources></Calculation:scenario>`;
  const files = { ...TABLES, 'db/A.hdbtable': 'COLUMN TABLE "a::A&B" (ID INTEGER)' };
  const hdi = complete({ ...files, 'db/CV.hdbcalculationview': view('<resourceUri>|</resourceUri>') }, 'db/CV.hdbcalculationview');
  // no procedure, sequence or table type
  assert.deepEqual(hdi.labels, ['ORDERS', 'a::A&B', 'a::CV', 'a::T', 'a::V']);
  assert.equal(hdi.apply('a::A&B'), view('<resourceUri>a::A&amp;B</resourceUri>'));
  assert.deepEqual(complete({ ...files, 'db/CV.hdbcalculationview': view('<columnObject schemaName="S" columnObjectName="|"/>') }, 'db/CV.hdbcalculationview').labels, ['ORDERS']);
  const classic = (uri: string): Files => ({
    'demo/sales/CV_BASE.calculationview': '<Calculation:scenario id="CV_BASE"><dataSources/></Calculation:scenario>',
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";',
    'demo/sales/CV_TOP.calculationview': `<Calculation:scenario id="CV_TOP"><dataSources><DataSource id="D"><resourceUri>${uri}</resourceUri></DataSource></dataSources></Calculation:scenario>`,
  });
  const xsc = complete(classic('/demo.sales/calculationviews/CV_B|'), 'demo/sales/CV_TOP.calculationview');
  assert.deepEqual(xsc.labels, ['/demo.sales/calculationviews/CV_BASE', '/demo.sales/calculationviews/CV_TOP']);
  assert.match(xsc.apply('/demo.sales/calculationviews/CV_BASE'), /<resourceUri>\/demo\.sales\/calculationviews\/CV_BASE<\/resourceUri>/);
  assert.deepEqual(complete(classic('|'), 'demo/sales/CV_TOP.calculationview').labels, ['/demo.sales/calculationviews/CV_BASE', '/demo.sales/calculationviews/CV_TOP']);
});

test('completion: the dimensions of a star join are calculation views and synonyms, and repository views in a Classic one [XSC]', () => {
  const files = { ...TABLES, 'db/D.hdbcalculationview': starJoin('a::R&amp;D'), 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "a::R&D" } } }' };
  for (const typed of ['|', 'a::|', 'a::|Tx']) {
    const hdi = complete({ ...files, 'db/CV.hdbcalculationview': starJoin('a::CV', typed) }, 'db/CV.hdbcalculationview');
    // no table, SQL view, function or procedure
    assert.deepEqual(hdi.labels, ['a::CV', 'a::R&D', 'a::S'], typed);
    assert.equal(hdi.apply('a::R&D'), starJoin('a::CV', 'a::R&amp;D'), typed);
  }
  const base = { 'demo/sales/CV_BASE.calculationview': starJoin('CV_BASE') };
  for (const typed of ['|', '/demo.sales/calculationviews/CV_B|']) {
    const xsc = complete({ ...base, 'demo/sales/CV_TOP.calculationview': starJoin('CV_TOP', typed) }, 'demo/sales/CV_TOP.calculationview');
    assert.deepEqual(xsc.labels, ['/demo.sales/calculationviews/CV_BASE', '/demo.sales/calculationviews/CV_TOP'], typed);
    assert.equal(xsc.apply('/demo.sales/calculationviews/CV_BASE'), starJoin('CV_TOP', '/demo.sales/calculationviews/CV_BASE'), typed);
  }
  // the other attributes and texts of the join name no object
  const other = starJoin('a::CV', 'a::S').replace('joinType="inner"', 'joinType="|"');
  assert.deepEqual(complete({ ...files, 'db/CV.hdbcalculationview': other }, 'db/CV.hdbcalculationview').labels, []);
});

test('completion: OData entity sets, link tables and procedures; an entity set keeps its text', () => {
  const service = (entry: string): Files => ({ ...TABLES, 'db/svc.xsodata': `service {\n  ${entry}\n}` });
  assert.deepEqual(complete(service('"|";'), 'db/svc.xsodata').labels, ['ORDERS', 'a::T', 'a::V']);
  assert.equal(complete(service('"a::|";'), 'db/svc.xsodata').apply('a::V'), 'service {\n  "a::V";\n}');
  assert.deepEqual(complete(service('"S"."|" as "O";'), 'db/svc.xsodata').labels, ['ORDERS']);
  assert.deepEqual(complete(service('"a::T" as "O" create using "|";'), 'db/svc.xsodata').labels, ['LOAD', 'a::P']);
  assert.deepEqual(complete(service('"a::T" as "O" navigates ("L" as "l");\n  association "L" principal "O"("ID") multiplicity "1" dependent "O"("ID") multiplicity "*" over "|" principal ("ID") dependent ("ID");'), 'db/svc.xsodata').labels, ['ORDERS', 'a::T', 'a::V']);
  assert.deepEqual(complete(service('"a::T" as "|";'), 'db/svc.xsodata').labels, []);
  assert.deepEqual(complete(service('"a::T" as "O" create using "a:exits.xsjslib::|";'), 'db/svc.xsodata').labels, []);
});

test('completion: the tables of a table import [XSC]', () => {
  const files: Files = {
    ...TABLES,
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";',
    'demo/model.hdbdd': 'namespace demo;\n@Schema: \'S\'\ncontext m { entity Lines { key id : Integer; }; };',
  };
  const load = (entry: string): Files => ({ ...files, 'demo/sales/load.hdbti': `import = [ { ${entry} file = "demo.sales:x.csv"; } ];` });
  assert.deepEqual(complete(load('table = "|"; schema = "S";'), 'demo/sales/load.hdbti').labels, ['ORDERS', 'demo.sales::ORDERS', 'demo::m.Lines']);
  assert.deepEqual(complete(load('hdbtable = "|";'), 'demo/sales/load.hdbti').labels, ['demo.sales::ORDERS']);
  assert.deepEqual(complete(load('cdstable = "|";'), 'demo/sales/load.hdbti').labels, ['demo::m.Lines']);
  assert.equal(complete(load('cdstable = "de|";'), 'demo/sales/load.hdbti').apply('demo::m.Lines'), 'import = [ { cdstable = "demo::m.Lines"; file = "demo.sales:x.csv"; } ];');
  assert.deepEqual(complete(load('file = "|";'), 'demo/sales/load.hdbti').labels, []);
});

test('completion: the secured models of an analytic privilege are calculation views', () => {
  const files: Files = { ...TABLES, 'db/CV.hdbcalculationview': '<Calculation:scenario id="a::CV"><dataSources/></Calculation:scenario>' };
  const privilege = (models: string): Files => ({ ...files, 'db/AP.hdbanalyticprivilege': `<Privilege:analyticPrivilege id="a::AP"><securedModels>${models}</securedModels></Privilege:analyticPrivilege>` });
  assert.deepEqual(complete(privilege('<modelUri>|</modelUri>'), 'db/AP.hdbanalyticprivilege').labels, ['a::CV']);
  assert.deepEqual(complete(privilege('<modelUri useWildCards="true">|</modelUri>'), 'db/AP.hdbanalyticprivilege').labels, []);
});

test('analytic privileges of the repository: definition, hover and completion of their views [XSC]', () => {
  const files: Files = {
    ...TABLES,
    'demo/sales/CV.calculationview': '<Calculation:scenario id="CV"><dataSources/></Calculation:scenario>',
    'demo/sales/AT.attributeview': '<Dimension:dimension id="AT"/>',
    'demo/sales/AN.analyticview': '<Cube:cube id="AN"/>',
    'db/HDI.hdbcalculationview': '<Calculation:scenario id="a::HDI"><dataSources/></Calculation:scenario>',
  };
  const path = 'demo/AP.analyticprivilege';
  const privilege = (body: string): Files => ({ ...files, [path]: `<Privilege:analyticPrivilege id="AP">${body}</Privilege:analyticPrivilege>` });
  const every = ['/demo.sales/analyticviews/AN', '/demo.sales/attributeviews/AT', '/demo.sales/calculationviews/CV'];
  const model = complete(privilege('<securedModels><modelUri>|</modelUri></securedModels>'), path);
  assert.deepEqual(model.labels, every);
  assert.equal(model.apply(every[2]), privilege(`<securedModels><modelUri>${every[2]}</modelUri></securedModels>`)[path]);
  assert.deepEqual(complete(privilege('<restriction><originInformationModelUri>|</originInformationModelUri></restriction>'), path).labels, every);
  assert.deepEqual(complete(privilege('<restriction><dimensionUri>|</dimensionUri></restriction>'), path).labels, [every[1]]);
  assert.deepEqual(complete(privilege('<restriction><attributeName>|</attributeName></restriction>'), path).labels, []);

  const ws = new Workspace(privilege(`<securedModels><modelUri>${every[2]}</modelUri></securedModels><restriction><dimensionUri>${every[1]}</dimensionUri></restriction>`));
  assert.deepEqual(ws.definitions(`${path}: /demo.sales/calculationviews/C|V`), ['demo/sales/CV.calculationview:1 CV']);
  assert.deepEqual(ws.definitions(`${path}: /demo.sales/attributeviews/A|T`), ['demo/sales/AT.attributeview:1 AT']);
  assert.equal(ws.hover(`${path}: /demo.sales/calculationviews/C|V`)?.covers, 'CV');
});

test('flowgraphs: definition, hover and completion of the objects of their nodes', () => {
  const path = 'db/load.hdbflowgraph';
  const load = (attributes: string): Files => ({ ...TABLES, [path]: `<c><nodes name="N" ${attributes}/></c>` });
  assert.deepEqual(complete(load('catalogObjectName="|"'), path).labels, ['ORDERS', 'a::T', 'a::V']);
  assert.equal(complete(load('catalogObjectName="a::|"'), path).apply('a::V'), load('catalogObjectName="a::V"')[path]);
  assert.deepEqual(complete(load('procedureName="|"'), path).labels, ['LOAD', 'a::P']);
  assert.deepEqual(complete(load('authoringSchemaName="S" catalogObjectName="|"'), path).labels, []);
  assert.deepEqual(complete(load('lookupTableName="|"'), path).labels, []);
  const ws = new Workspace(load('catalogObjectName="a::T"'));
  assert.equal(ws.definitions(`${path}: a::|T`).length, 1);
  assert.equal(ws.hover(`${path}: a::|T`)?.covers, 'T');
});

test('completion: CDS offers the names of the file and of using; the full name only after using', () => {
  const files: Files = {
    'db/model.hdbcds': 'namespace app;\ncontext db {\n  entity Order { key id : Integer; };\n  entity "Order Line" { key id : Integer; };\n  view Open as select from Order { id };\n  type Amount : Decimal(10, 2);\n};',
    'db/T.hdbtable': 'COLUMN TABLE "app::T" (ID INTEGER)',
  };
  const use = (body: string): Files => ({ ...files, 'db/use.hdbcds': `namespace app;\nusing app::db.Order;\nusing app::db as d;\ncontext use {\n  entity Line { key id : Integer; };\n  ${body}\n};` });
  const target = complete(use('entity Head { key id : Integer; line : association to |; };'), 'db/use.hdbcds');
  assert.deepEqual(target.labels, ['Order', 'd."Order Line"', 'd.Open', 'd.Order', 'use.Head', 'use.Line']);
  assert.equal(target.items.find((i) => i.label === 'Order')!.detail, 'table · 1 columns · db/model.hdbcds');
  const typed = complete(use('entity Head { key id : Integer; line : association to d.O|; };'), 'db/use.hdbcds');
  assert.match(typed.apply('d."Order Line"'), /association to d\."Order Line";/);
  assert.match(complete(use('view W as select from |'), 'db/use.hdbcds').apply('use.Line'), /select from use\.Line\n/);
  const using = complete({ ...files, 'db/use.hdbcds': 'namespace app;\nusing app::|;\ncontext use { entity Line { key id : Integer; }; };' }, 'db/use.hdbcds');
  assert.deepEqual(using.labels, ['app::db."Order Line"', 'app::db.Open', 'app::db.Order']);
  assert.equal(using.apply('app::db.Open'), 'namespace app;\nusing app::db.Open;\ncontext use { entity Line { key id : Integer; }; };');
  // the elements of a view are no place of completion
  assert.deepEqual(complete(use('view W as select from Order { | };'), 'db/use.hdbcds').labels, []);
});

test('completion: the type of a CDS element offers the types of the file and of using', () => {
  const files: Files = {
    'db/model.hdbcds': 'namespace app;\ncontext db {\n  entity Order { key id : Integer; };\n  type Amount : Decimal(10, 2);\n  type Address { street : String(9); };\n  context deep { type Code : String(3); };\n};\n',
    'db/other.hdbcds': 'namespace app;\ntype Hidden : Integer;\n',
    'db/T.hdbtabletype': 'TYPE "app::TT" AS TABLE (ID INTEGER)',
  };
  const use = (body: string, header = 'using app::db as d;\nusing app::db.Amount as Price;\n'): Files => ({ ...files, 'db/use.hdbcds': `namespace app;\n${header}context use {\n  type Own : String(1);\n  ${body}\n};` });
  const names = (body: string, header?: string): string[] => complete(use(body, header), 'db/use.hdbcds').labels;
  const all = ['Price', 'd.Address', 'd.Amount', 'd.deep.Code', 'use.Own'];
  for (const body of ['entity E { key id : |; };', 'entity E { key id : | };', 'type T { a : |; };', 'type T : |;', 'view V with parameters p : | as select from E { id };'])
    assert.deepEqual(names(body), all, body);
  // only what a `using` brings in
  assert.deepEqual(names('entity E { key id : |; };', ''), ['use.Own']);
  const typed = complete(use('entity E { key id : d.A|; };'), 'db/use.hdbcds');
  assert.match(typed.apply('d.Amount'), /key id : d\.Amount; \};/);
  // a new name, an association target, and after the type
  for (const body of ['entity E { key | };', 'entity E { key id : Integer |; };', 'entity |']) assert.deepEqual(names(body), [], body);
  assert.deepEqual(names('entity E { key id : Integer; a : Association to |; };'), ['d.Order', 'use.E']);
});

test('completion: the objects of a CDS file are read once, however many types it has', () => {
  const reads = (types: number): number => {
    const own = Array.from({ length: types }, (_, k) => `type T${k} : Integer; table type R${k} { id : Integer; };`).join('\n  ');
    const text = `namespace app;\ncontext c {\n  ${own}\n  entity E { key id : ; };\n};`;
    const ws = new Workspace({ 'db/c.hdbcds': text });
    let count = 0;
    const objectsOf = ws.index.objectsOf.bind(ws.index);
    ws.index.objectsOf = (...args) => (count++, objectsOf(...args));
    const items = artifactCompletions(ws.files[0], text.indexOf('key id : ') + 'key id : '.length, ws.index);
    assert.equal(items.length, 2 * types);
    // a table type has the card of its object, any other type the one of its definition
    assert.match(items.find((i) => i.label === 'c.R1')!.detail, /^table type · 1 columns · db\/c\.hdbcds$/);
    return count;
  };
  assert.equal(reads(40), reads(2));
});

test('completion: objects of the workspace folder of the file come first, and a name is offered once', () => {
  const { items } = complete({ ...TABLES, 'db/S.hdbsynonym': '{ "a::S": { "target": { "object": "|" } } }' }, 'db/S.hdbsynonym', { 'x/T.hdbtable': 'COLUMN TABLE "a::T" (ID INTEGER)', 'x/W.hdbview': 'VIEW "a::W" AS SELECT 1 AS X FROM DUMMY' });
  assert.equal(items.filter((i) => i.label === 'a::T').length, 1);
  assert.equal(items.find((i) => i.label === 'a::T')!.sortText, '0');
  assert.equal(items.find((i) => i.label === 'a::W')!.sortText, '1');
});
