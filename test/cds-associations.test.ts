/**
 * The foreign key columns of managed CDS associations in the workspace schema index
 * (`docs/specs/diagnostics/workspace-index.md` §2.4, §3.7): the columns and their types, the entities whose list stays in
 * part, the names that a change of a target announces, and the findings of `HANA-LINT-408`, `411` and `412` over such
 * columns, none of which relies on the order of the columns of an entity.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type FileSchemaContent, type IndexedObject } from '../src/analyzer/schema-index';
import { findWorkspaceDefinitions, getWorkspaceCompletions, getWorkspaceHover, workspaceDocumentSymbols } from '../src/sql/workspace-intellisense';

const ROOT = 'mem://ws';
const read = (p: string, text: string): FileSchemaContent =>
  extractSchemaContent({ text, languageId: p.slice(p.lastIndexOf('.') + 1), file: `${ROOT}/${p}`, root: ROOT, path: p });

function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, text] of Object.entries(files)) index.set(`${ROOT}/${p}`, read(p, text));
  return index;
}
const objectOf = (index: SchemaIndex, name: string): IndexedObject => {
  const [o] = index.lookup({ name });
  assert.ok(o, `${name} is not in the index`);
  return o;
};
/** The columns of an object, with `...` when the index misses some. */
const show = (index: SchemaIndex, name: string): string[] => {
  const o = objectOf(index, name);
  return [...(o.columns ?? []).map((c) => `${c.name}: ${c.sqlType ?? '?'}`), ...(index.hasAllColumns(o) ? [] : ['...'])];
};
const context = (body: string): string => `namespace app; context c { ${body} };`;
/** The columns of the entity `E` with `elements`, beside the definitions `defs`. */
const columns = (elements: string, defs = ''): string[] => show(indexOf({ 'src/c.hdbcds': context(`${defs} entity E { ${elements} };`) }), 'app::c.E');

const GEO = `
  type Part { name : String(80); no : Integer; };
  entity Country { key code : String(3); name : String(40); };
  entity Region { key no : Integer; key toCountry : Association[1] to Country; title : String(20); };
  entity Address { key id : Integer64; street : Part; zip : String(5); region : Association to Region; s { f : Boolean; g : LocalDate; }; };`;

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

test('columns: without a list, the key of the target, at the place of the association', () => {
  assert.deepEqual(columns('key id : Integer; home : Association to Address; n : String(5);', GEO), ['id: INTEGER', 'home.id: BIGINT', 'n: NVARCHAR(5)']);
  assert.deepEqual(columns('key id : Integer; parent : Association[0..1] to E; parts : Composition[*] to Country;', GEO), ['id: INTEGER', 'parent.id: INTEGER', 'parts.code: NVARCHAR(3)']);
  // An unmanaged association has no column.
  assert.deepEqual(columns('key id : Integer; back : Association[*] to E on back.id = id;'), ['id: INTEGER']);
});

test('columns: a composite key, and a key element that is an association or a structure', () => {
  assert.deepEqual(columns('r : Association to Region;', GEO), ['r.no: INTEGER', 'r.toCountry.code: NVARCHAR(3)']);
  const deep = `${GEO} entity City { key region : Association to Region; key part : Part; key s { a : Integer; }; };`;
  assert.deepEqual(columns('c : Association to City;', deep), [
    'c.region.no: INTEGER', 'c.region.toCountry.code: NVARCHAR(3)', 'c.part.name: NVARCHAR(80)', 'c.part.no: INTEGER', 'c.s.a: INTEGER',
  ]);
});

test('columns: the listed elements, with aliases, structures, associations and paths', () => {
  const of = (list: string): string[] => columns(`a : Association to Address { ${list} };`, GEO);
  assert.deepEqual(of('id'), ['a.id: BIGINT']);
  assert.deepEqual(of('zip, id as ident'), ['a.zip: NVARCHAR(5)', 'a.ident: BIGINT']);
  assert.deepEqual(of('street'), ['a.street.name: NVARCHAR(80)', 'a.street.no: INTEGER']);
  assert.deepEqual(of('street as st, s'), ['a.st.name: NVARCHAR(80)', 'a.st.no: INTEGER', 'a.s.f: BOOLEAN', 'a.s.g: DATE']);
  assert.deepEqual(of('street.name as streetName, s.g as day'), ['a.streetName: NVARCHAR(80)', 'a.day: DATE']);
  assert.deepEqual(of('region'), ['a.region.no: INTEGER', 'a.region.toCountry.code: NVARCHAR(3)']);
  assert.deepEqual(of('region.toCountry.code as c, region.toCountry as t'), ['a.c: NVARCHAR(3)', 'a.t.code: NVARCHAR(3)']);
  // The guides do not give the name of the column for a path without an alias.
  assert.deepEqual(of('street.name'), ['...']);
  assert.deepEqual(of('id, region.no'), ['a.id: BIGINT', '...']);
  // An element that the target does not have; the others keep their columns.
  assert.deepEqual(of('none, zip'), ['a.zip: NVARCHAR(5)', '...']);
});

test('columns: key holds for the foreign key, and the modifiers and the type text are not those of the target', () => {
  const index = indexOf({ 'src/c.hdbcds': context(`type Code : String(4); entity T { key id : Code; m : Integer not null; }; entity E { key t : Association to T; u : Association to T { id, m }; };`) });
  assert.deepEqual(objectOf(index, 'app::c.E').columns?.map((c) => [c.name, c.type, c.key, c.notNull]), [
    ['t.id', 'Code', true, true], ['u.id', 'Code', false, false], ['u.m', 'Integer', false, false],
  ]);
});

test('columns: an association in an inline structure and in a structured type', () => {
  assert.deepEqual(columns('s { r : Association to Region; n : Integer; };', GEO), ['s.r.no: INTEGER', 's.r.toCountry.code: NVARCHAR(3)', 's.n: INTEGER']);
  const defs = `${GEO} table type Stop { at : Association to Country; n : Integer; };`;
  assert.deepEqual(columns('x : Stop;', defs), ['x.at.code: NVARCHAR(3)', 'x.n: INTEGER']);
  // A table type has the order of its elements, but not with a foreign key.
  const index = indexOf({ 'src/c.hdbcds': context(`${defs} table type Nest { s : Stop; }; table type Plain { n : Integer; p : Part; };`) });
  assert.deepEqual(show(index, 'app::c.Stop'), ['at.code: NVARCHAR(3)', 'n: INTEGER']);
  for (const [name, ordered] of [['Stop', false], ['Nest', false], ['Plain', undefined], ['Country', false]] as const) assert.equal(objectOf(index, `app::c.${name}`).columnsOrdered, ordered, name);
});

test('columns: type of a column of a foreign key', () => {
  assert.deepEqual(columns('r : Association to Region; a : type of r.no; b : type of Address.region.toCountry.code;', GEO).slice(2), ['a: INTEGER', 'b: NVARCHAR(3)']);
  // The guides do not describe the type of an association.
  assert.deepEqual(columns('r : Association to Country; a : type of r;', GEO), ['r.code: NVARCHAR(3)', 'a: ?']);
});

test('columns: a target in another file, whichever file arrives first', () => {
  const geo = context(GEO);
  const shop = 'namespace shop; using app::c.Region; using app::c as geo; entity Site { key id : Integer; r : Association to Region; a : Association to geo.Address { zip }; };';
  const want = ['id: INTEGER', 'r.no: INTEGER', 'r.toCountry.code: NVARCHAR(3)', 'a.zip: NVARCHAR(5)'];
  for (const files of [{ 'a.hdbcds': geo, 'b.hdbcds': shop }, { 'b.hdbcds': shop, 'a.hdbcds': geo }] as Record<string, string>[]) {
    const index = indexOf(files);
    assert.deepEqual(show(index, 'shop::Site'), want);
    assert.ok(index.knowsEveryColumn(objectOf(index, 'shop::Site')));
    index.delete(`${ROOT}/a.hdbcds`);
    assert.deepEqual(show(index, 'shop::Site'), ['id: INTEGER', '...']);
  }
  // XS Classic, with a schema in each file.
  const classic = indexOf({
    'old/T.hdbdd': "namespace old; @Schema: 'A' entity T { key id : String(3); };",
    'old/S.hdbdd': "namespace old; using old::T; @Schema: 'B' entity S { key t : Association to T; };",
  });
  assert.deepEqual(show(classic, 'old::S'), ['t.id: NVARCHAR(3)']);
});

// ---------------------------------------------------------------------------
// In part
// ---------------------------------------------------------------------------

test('in part: a target that is missing, not an entity, or without a key', () => {
  assert.deepEqual(columns('n : Integer; a : Association to None;'), ['n: INTEGER', '...']);
  assert.deepEqual(columns('n : Integer; a : Association to T;', 'type T { id : Integer; };'), ['n: INTEGER', '...']);
  assert.deepEqual(columns('n : Integer; a : Association to V;', 'view V as select from E { n };'), ['n: INTEGER', '...']);
  assert.deepEqual(columns('n : Integer; a : Association to T;', '@nokey entity T { id : Integer; };'), ['n: INTEGER', '...']);
  assert.deepEqual(columns('n : Integer; a : Association to T { id };', '@nokey entity T { id : Integer; };'), ['n: INTEGER', 'a.id: INTEGER']);
  // A table of SQL is no CDS entity.
  const index = indexOf({ 'T.hdbtable': 'COLUMN TABLE "app::T" ("id" INTEGER PRIMARY KEY)', 'E.hdbcds': 'namespace app; using app::T; entity E { n : Integer; a : Association to T; };' });
  assert.deepEqual(show(index, 'app::E'), ['n: INTEGER', '...']);
});

test('in part: a key element of a type that is not known', () => {
  const index = indexOf({ 'src/c.hdbcds': context('entity T { key id : Missing; key n : Integer; }; entity E { a : Association to T; b : Association to T { id, n }; };') });
  assert.deepEqual(show(index, 'app::c.E'), ['a.id: ?', 'a.n: INTEGER', 'b.id: ?', 'b.n: INTEGER']);
  assert.ok(!index.knowsEveryColumn(objectOf(index, 'app::c.E')));
});

test('in part: keys that lead to a cycle, whichever entity is read first', () => {
  const cycle = ['entity A { key b : Association to B; n : Integer; };', 'entity B { key a : Association to A; key m : Integer; };', 'entity U { key id : Integer; a : Association to A; own : Association to U; };'];
  for (const defs of [cycle, [...cycle].reverse()]) {
    const index = indexOf({ 'src/c.hdbcds': context(defs.join(' ')) });
    assert.deepEqual(show(index, 'app::c.A'), ['n: INTEGER', '...']);
    assert.deepEqual(show(index, 'app::c.B'), ['m: INTEGER', '...']);
    assert.deepEqual(show(index, 'app::c.U'), ['id: INTEGER', 'own.id: INTEGER', '...']);
  }
  assert.deepEqual(columns('key id : Integer; key p : Association to E;'), ['id: INTEGER', '...']);
  // Two entities that point to each other outside their keys form no cycle.
  assert.deepEqual(columns('key id : Integer; f : Association to F;', 'entity F { key no : Integer; e : Association to E; };'), ['id: INTEGER', 'f.no: INTEGER']);
});

test('in part: several targets of one name that differ in their key', () => {
  const user = 'namespace app; using app::T; entity E { n : Integer; a : Association to T; };';
  const two = (a: string, b: string): string[] => show(indexOf({ 'x/E.hdbcds': user, 'x/T.hdbcds': `namespace app; entity T { ${a} };`, 'y/T.hdbcds': `namespace app; entity T { ${b} };` }), 'app::E');
  assert.deepEqual(two('key id : Integer; a : Integer;', 'key id : Integer; b : Integer;'), ['n: INTEGER', 'a.id: INTEGER']);
  assert.deepEqual(two('key id : Integer;', 'key id : String(3);'), ['n: INTEGER', '...']);
  assert.deepEqual(two('key id : Integer;', 'key id : Integer; key no : Integer;'), ['n: INTEGER', '...']);
});

test('in part: an extended target may have another key element, but not another listed one', () => {
  const index = indexOf({
    'src/c.hdbcds': context(`${GEO} entity E { a : Association to Country; b : Association to Region; }; entity F { a : Association to Country { code }; };`),
    'ext/x.hdbcds': 'namespace x; in package x; using app::c.Country; extend entity Country with { iso : String(2); };',
  });
  assert.deepEqual(show(index, 'app::c.E'), ['a.code: NVARCHAR(3)', 'b.no: INTEGER', 'b.toCountry.code: NVARCHAR(3)', '...']);
  assert.deepEqual(show(index, 'app::c.F'), ['a.code: NVARCHAR(3)']);
});

test('an association that is being typed does not throw', () => {
  for (const text of ['a : Association', 'a : Association to', 'a : Association to ;', 'a : Association to E {', 'a : Association to E { };', 'a : Association[ to E;', 'a : Association to E { x. };', 'a : Association to E { x as };']) {
    assert.doesNotThrow(() => indexOf({ 'a.hdbcds': `namespace app; entity E { key id : Integer; ${text}` }).objects(), text);
  }
});

// ---------------------------------------------------------------------------
// Relations and announced names
// ---------------------------------------------------------------------------

test('relations: the source columns are columns of the entity', () => {
  const index = indexOf({
    'src/c.hdbcds': context(`${GEO}
      entity City { key region : Association to Region; key id : Integer; };
      entity Site { key id : Integer; a : Association to Address; b : Association to City; c : Association to Address { street, region as r, zip as z }; key d : Association to Region; };
      entity Last { key site : Association to Site; };`),
  });
  const relations = index.relations();
  assert.equal(relations.length, 8);
  for (const r of relations) {
    const names = new Set(r.source?.columns?.map((c) => c.name));
    const targets = new Set(r.target?.columns?.map((c) => c.name));
    assert.ok(r.sourceColumns?.length, r.relation.name);
    for (const c of r.sourceColumns ?? []) assert.ok(names.has(c), `${r.source?.name} has no column ${c}`);
    for (const c of r.targetColumns ?? []) assert.ok(targets.has(c), `${r.target?.name} has no column ${c}`);
  }
  // Each key column once, in the order of the elements.
  assert.deepEqual(relations.find((r) => r.relation.name === 'site')?.sourceColumns, ['site.id', 'site.d.no', 'site.d.toCountry.code']);
});

test('announced names: the entities whose columns change with a target, and no others', () => {
  const geo = context(GEO);
  const shop = `namespace shop; using app::c.Country; using app::c.Region; using app::c.Address;
    context s { entity ToRegion { key id : Integer; r : Association to Region; }; entity ToZip { a : Association to Address { zip }; }; entity Via { t : Association to ToRegion { r }; }; entity Apart { n : Integer; }; };`;
  const names = (from: string, to: string): string[] => {
    const index = indexOf({ 'geo.hdbcds': geo, 'shop.hdbcds': shop, 'k.hdbsynonym': '{ "VIA": { "target": { "object": "shop::s.Via" } } }' });
    const key = `${ROOT}/geo.hdbcds`;
    const [before, types] = [index.contentOf(key), index.cdsTypes()];
    assert.ok(geo.includes(from));
    index.set(key, read('geo.hdbcds', geo.replace(from, to)));
    return [...index.dependentsOf(changedSignatureNames(before, index.contentOf(key)), types)].sort();
  };
  // The type of a key element, and a key that gains an element or loses one.
  assert.deepEqual(names('key code : String(3)', 'key code : String(2)'), ['VIA', 'c.Address', 'c.Country', 'c.Region', 's.ToRegion', 's.Via']);
  assert.deepEqual(names('name : String(40)', 'key name : String(40)'), ['VIA', 'c.Address', 'c.Country', 'c.Region', 's.ToRegion', 's.Via']);
  assert.deepEqual(names('key no : Integer', 'no : Integer'), ['VIA', 'c.Address', 'c.Region', 's.ToRegion', 's.Via']);
  // A listed element.
  assert.deepEqual(names('zip : String(5)', 'zip : String(8)'), ['c.Address', 's.ToZip']);
  // Another element changes its own entity only.
  assert.deepEqual(names('title : String(20)', 'title : String(30)'), ['c.Region']);
  assert.deepEqual(names('entity Country {', 'entity\n Country   {'), []);
  // The association itself.
  const aliased = (list: string): FileSchemaContent => read('e.hdbcds', `using app::c.Region; entity E { r : Association to Region${list}; };`);
  assert.deepEqual([...changedSignatureNames(aliased(''), aliased(' { no }'))], ['E']);
  assert.deepEqual([...changedSignatureNames(aliased(' { no }'), aliased(' { no as n }'))], ['E']);
});

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

const SHOP = context(`entity Customer { key id : Integer; name : String(40); };
  type Code : String(4);
  entity Depot { key code : Code; key opens : LocalTime; };
  entity Invoice { key id : Integer; customer : Association to Customer; depot : Association to Depot; total : Decimal(15, 2); made : LocalDate; };
  entity Open { key id : Integer; customer : Association to Missing; };
  entity Plain { key id : Integer; code : Code; made : LocalDate; };
  table type Line { n : Integer; made : LocalDate; };
  table type Mixed { n : Integer; made : LocalDate; depot : Association to Depot; };`);

test('completion, hover, definition and outline show the columns of the foreign key', () => {
  const index = indexOf({ 'src/shop.hdbcds': SHOP });
  const sql = 'SELECT i."customer.id" FROM "app::c.Invoice" AS i WHERE i.';
  assert.deepEqual(getWorkspaceCompletions(sql, sql.length, index, false)?.map((c) => `${c.insertText} ${c.detail.split(' · ')[0]}`), [
    '"id" Integer', '"customer.id" Integer', '"depot.code" Code', '"depot.opens" LocalTime', '"total" Decimal(15, 2)', '"made" LocalDate',
  ]);
  const onColumn = sql.indexOf('"customer.id"') + 3;
  assert.match(getWorkspaceHover(sql, onColumn, index)?.markdown ?? '', /"customer\.id" Integer\n/);
  assert.doesNotMatch(getWorkspaceHover(sql, sql.indexOf('Invoice"'), index)?.markdown ?? '', /more columns not listed/);
  assert.equal(findWorkspaceDefinitions(sql, onColumn, index)[0].start, SHOP.indexOf('customer : Association to Customer'));
  const outline = workspaceDocumentSymbols(index.objectsOf(`${ROOT}/src/shop.hdbcds`)).find((s) => s.name === 'app::c.Invoice');
  assert.deepEqual(outline?.children.map((c) => c.name), ['id', 'customer.id', 'depot.code', 'depot.opens', 'total', 'made']);
});

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

const findings = (body: string[], rule: string, params = 'OUT ev_stamp TIMESTAMP'): string[] => {
  const text = [`PROCEDURE "app::p" (${params})`, 'LANGUAGE SQLSCRIPT AS BEGIN', ...body, 'END'].join('\n');
  const options = { schemaIndex: indexOf({ 'src/shop.hdbcds': SHOP }), schemaIndexFile: `${ROOT}/src/p.hdbprocedure` };
  return analyzeDocument({ languageId: 'hdbprocedure', text, options })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
};
const at = (found: string[]): string[] => found.map((f) => f.slice(0, f.indexOf(': ')));

test('HANA-LINT-408 and 411: the types of the columns of a foreign key', () => {
  const body = [
    'DECLARE lv_code LIKE "app::c.Invoice"."depot.code";',
    'DECLARE lt TABLE LIKE "app::c.Invoice";',
    "lv_code = 'NORTH';",
    'ev_stamp = ADD_NANO100(:lt."depot.opens"[1], 1);',
    'SELECT ADD_NANO100("depot.opens", 1) INTO ev_stamp FROM "app::c.Invoice";',
    'SELECT ADD_NANO100("customer.id", 1) INTO ev_stamp FROM "app::c.Open";',
  ];
  assert.deepEqual(at(findings(body, 'HANA-LINT-408')), ["'NORTH'"]);
  assert.deepEqual(at(findings(body, 'HANA-LINT-411')), [':lt."depot.opens"[1]', '"depot.opens"']);
});

test('HANA-LINT-412: the number and the names of the columns of an entity with associations', () => {
  const body = (type: string): string[] => [`DECLARE lt ${type};`, 'INSERT INTO :lt VALUES (1, 2);', 'INSERT INTO :lt ("id", "customer") VALUES (1, 2);', 'INSERT INTO :lt ("id", "customer.id") VALUES (1, 2);'];
  assert.deepEqual(findings(body('TABLE LIKE "app::c.Invoice"'), 'HANA-LINT-412'), [
    "(1, 2): Table variable 'lt' has 6 columns, and this insert gives 2 values.",
    `"customer": Table variable 'lt' has no column "customer".`,
  ]);
  assert.deepEqual(findings(body('TABLE LIKE "app::c.Open"'), 'HANA-LINT-412'), []);
});

test('no finding relies on the order of the columns of an entity, with or without an association', () => {
  // Each value fits no column at its place in the file, and each column that a list names has the same misfit.
  const time = 'DECLARE lv_time TIME = CURRENT_TIME;';
  const rows = (type: string, count: number): string[] => {
    const values = Array.from({ length: count }, (_, i) => (i === 1 ? "'no such code'" : ':lv_time')).join(', ');
    return [`DECLARE lt ${type};`, time, `INSERT INTO :lt VALUES (${values});`, `:lt.INSERT((${values}));`];
  };
  for (const [type, count] of [['TABLE LIKE "app::c.Plain"', 3], ['TABLE LIKE "app::c.Invoice"', 6], ['"app::c.Mixed"', 4]] as const) {
    for (const rule of ['HANA-LINT-408', 'HANA-LINT-409', 'HANA-LINT-412']) assert.deepEqual(findings(rows(type, count), rule), [], `${type} ${rule}`);
  }
  // By name, the column is certain; and a table type has the order of its elements.
  const named = ['DECLARE lt TABLE LIKE "app::c.Plain";', time, `INSERT INTO :lt ("code", "made") VALUES ('no such code', :lv_time);`];
  assert.deepEqual(at(findings(named, 'HANA-LINT-408')), ["'no such code'"]);
  assert.deepEqual(at(findings(named, 'HANA-LINT-412')), [':lv_time']);
  assert.deepEqual(at(findings(['DECLARE lt "app::c.Line";', time, 'INSERT INTO :lt VALUES (1, :lv_time);'], 'HANA-LINT-412')), [':lv_time']);
});
