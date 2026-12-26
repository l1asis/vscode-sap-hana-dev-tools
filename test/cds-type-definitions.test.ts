/**
 * User-defined CDS types in the workspace schema index (`docs/specs/diagnostics/workspace-index.md` §2.4, §3.6): the
 * columns of entities that use them, the table types they create, the names a changed type announces, and the findings
 * of `HANA-LINT-408`, `411`, `412` and `HANA-LINT-009` over such columns.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type FileSchemaContent, type IndexedObject } from '../src/analyzer/schema-index';
import { findWorkspaceDefinitions, getWorkspaceCompletions, getWorkspaceHover, workspaceDocumentSymbols } from '../src/sql/workspace-intellisense';

const ROOT = 'mem://ws';
const read = (p: string, text: string, root = ROOT): FileSchemaContent =>
  extractSchemaContent({ text, languageId: p.slice(p.lastIndexOf('.') + 1), file: `${root}/${p}`, root, path: p });

/** An index of `files`: path -> text; a path that starts with `mem://` names its own workspace folder. */
function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [key, text] of Object.entries(files)) {
    const other = /^(mem:\/\/\w+)\/(.*)$/.exec(key);
    const [root, p] = other ? [other[1], other[2]] : [ROOT, key];
    index.set(`${root}/${p}`, read(p, text, root));
  }
  return index;
}
const show = (o: IndexedObject | undefined): string[] => (o?.columns ?? []).map((c) => `${c.name}: ${c.sqlType ?? '?'}`);
const objectOf = (index: SchemaIndex, name: string): IndexedObject => {
  const [o, ...more] = index.lookup({ name });
  assert.ok(o, `${name} is not in the index`);
  assert.equal(more.length, 0, `${name} is in the index more than once`);
  return o;
};
/** The columns of the entity `E` with `elements`, in the context `c` with the definitions `defs`. */
const inFile = (elements: string, defs = ''): string[] =>
  show(objectOf(indexOf({ 'src/c.hdbcds': `namespace app; context c { ${defs} entity E { ${elements} }; };` }), 'app::c.E'));

const TYPES = `
  type Flag : String(1);
  type Mark : Flag;
  type Label : String(40);
  type Geo { lat : Decimal(9, 6); lon : Decimal(9, 6); };
  type Place { zip : String(5); city : Label not null; geo : Geo; };
  type Home : Place;`;

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

test('columns: a derived type gives the SQL type, also through a chain, and the written type stays', () => {
  assert.deepEqual(inFile("id : Integer; a : Flag; b : Mark default 'x' not null; c : Label null;", TYPES), [
    'id: INTEGER', 'a: NVARCHAR(1)', 'b: NVARCHAR(1)', 'c: NVARCHAR(40)',
  ]);
  const index = indexOf({ 'src/c.hdbcds': `namespace app; context c { ${TYPES} entity E { b : Mark not null; }; };` });
  assert.deepEqual(objectOf(index, 'app::c.E').columns?.map((c) => [c.type, c.notNull, c.typeRef]), [['Mark', true, undefined]]);
  // One column whose SQL type is not certain stays one.
  assert.deepEqual(inFile('a : Raw; b : type of a;', 'type Raw : hana.BINARY(4);'), ['a: ', 'b: ']);
});

test('columns: a structured type is one column per nested element, at its place and at any depth', () => {
  const want = ['id: INTEGER', 'at.zip: NVARCHAR(5)', 'at.city: NVARCHAR(40)', 'at.geo.lat: DECIMAL(9, 6)', 'at.geo.lon: DECIMAL(9, 6)', 'note: NVARCHAR(9)'];
  assert.deepEqual(inFile('id : Integer; at : Place; note : String(9);', TYPES), want);
  assert.deepEqual(inFile('id : Integer; at : Home; note : String(9);', TYPES), want);
  // In an inline structure, and an inline structure in a type.
  assert.deepEqual(inFile('s { g : Geo; n : Integer; };', TYPES), ['s.g.lat: DECIMAL(9, 6)', 's.g.lon: DECIMAL(9, 6)', 's.n: INTEGER']);
  assert.deepEqual(inFile('t : T;', `${TYPES} type T { s { f : Flag; }; n : Integer; };`), ['t.s.f: NVARCHAR(1)', 't.n: INTEGER']);
  // A type without elements gives no column.
  assert.deepEqual(inFile('a : Integer; s : Empty;', 'type Empty { };'), ['a: INTEGER']);
});

test('columns: key and not null of the element hold for each nested column', () => {
  const index = indexOf({ 'src/c.hdbcds': `namespace app; context c { ${TYPES} entity E { key at : Place; other : Place; must : Geo not null; }; };` });
  assert.deepEqual(
    objectOf(index, 'app::c.E').columns?.map((c) => `${c.name}${c.key ? ' key' : ''}${c.notNull ? ' not null' : ''}`),
    [
      'at.zip key not null', 'at.city key not null', 'at.geo.lat key not null', 'at.geo.lon key not null',
      'other.zip', 'other.city not null', 'other.geo.lat', 'other.geo.lon',
      'must.lat not null', 'must.lon not null',
    ]
  );
});

test('columns: type of an element of the same entity, of a structure, of a type, of an entity and of a nested context', () => {
  const defs = `${TYPES}
    context inner { type Row { b : String(7); g : Geo; }; };
    entity Order { key no : Integer; total : Decimal(15, 2); to : Place; s { m : Integer; n : Flag; }; parts : Association[*] to Order on parts.no = no; };
    type Copy : type of Order.total;`;
  const type = (t: string): string[] => inFile(`d : LocalDate; s { m : String(3); k : type of m; }; x : ${t};`, defs).slice(3);
  assert.deepEqual(type('type of d'), ['x: DATE']);
  assert.deepEqual(type('type of s.m'), ['x: NVARCHAR(3)']);
  assert.deepEqual(type('type of s.k'), ['x: NVARCHAR(3)']);
  assert.deepEqual(type('type of Place.city'), ['x: NVARCHAR(40)']);
  assert.deepEqual(type('type of Place.geo.lat'), ['x: DECIMAL(9, 6)']);
  assert.deepEqual(type('type of Home.geo.lat'), ['x: DECIMAL(9, 6)']);
  assert.deepEqual(type('type of Order.total'), ['x: DECIMAL(15, 2)']);
  assert.deepEqual(type('Copy'), ['x: DECIMAL(15, 2)']);
  assert.deepEqual(type('type of inner.Row.b'), ['x: NVARCHAR(7)']);
  assert.deepEqual(type('type of c.inner.Row.b'), ['x: NVARCHAR(7)']);
  // A structure, named by an element of a type, by an inline one, and by a step through a type.
  assert.deepEqual(type('type of Place.geo'), ['x.lat: DECIMAL(9, 6)', 'x.lon: DECIMAL(9, 6)']);
  assert.deepEqual(type('type of Order.s'), ['x.m: INTEGER', 'x.n: NVARCHAR(1)']);
  assert.deepEqual(type('type of Order.to.geo'), ['x.lat: DECIMAL(9, 6)', 'x.lon: DECIMAL(9, 6)']);
  assert.deepEqual(type('type of s'), ['x.m: NVARCHAR(3)', 'x.k: NVARCHAR(3)']);
  // No element that is a column: an association, a missing one, a step below a column; a whole entity or type.
  for (const t of ['type of Order.parts', 'type of Order.none', 'type of Place.zip.x', 'type of Order', 'type of Place', 'type of none', 'Order', 'Place.zip', 'inner']) {
    assert.deepEqual(type(t), ['x: ?'], t);
  }
  // The key and the not null of the element that is named do not carry over.
  const index = indexOf({ 'src/c.hdbcds': `namespace app; context c { ${defs} entity E { a : type of Order.no; key r { z : Integer; }; b : type of r; }; };` });
  assert.deepEqual(objectOf(index, 'app::c.E').columns?.map((c) => [c.name, c.key, c.notNull]), [
    ['a', false, false], ['r.z', true, true], ['b.z', false, false],
  ]);
});

test('columns: the innermost structure around an element is searched first', () => {
  assert.deepEqual(inFile('m : Integer; s { m : LocalDate; a : type of m; t { b : type of m; m2 : Integer; }; }; c : type of m;'), [
    'm: INTEGER', 's.m: DATE', 's.a: DATE', 's.t.b: DATE', 's.t.m2: INTEGER', 'c: INTEGER',
  ]);
});

test('names: an inner context hides an outer one, an element hides a type, and a type a primitive type', () => {
  const defs = 'type T : Integer; type U : LocalDate; context inner { type T : String(20); type Use : T; entity F { a : T; b : U; d : Later; o : c.T; }; type Later : Boolean; };';
  const index = indexOf({ 'src/c.hdbcds': `namespace app; context c { ${defs} entity E { a : T; b : inner.Use; x : Use; }; };` });
  assert.deepEqual(show(objectOf(index, 'app::c.inner.F')), ['a: NVARCHAR(20)', 'b: DATE', 'd: BOOLEAN', 'o: INTEGER']);
  assert.deepEqual(show(objectOf(index, 'app::c.E')), ['a: INTEGER', 'b: NVARCHAR(20)', 'x: ?']);
  assert.deepEqual(inFile('T : T; x : c.T;', 'type T : Integer;'), ['T: ?', 'x: INTEGER']);
  assert.deepEqual(inFile('d : LocalDate; e : sap.cds::LocalDate;', 'type LocalDate : String(8);'), ['d: NVARCHAR(8)', 'e: DATE']);
  // A type of another context is not in scope.
  assert.deepEqual(inFile('d : LocalDate;', 'context other { type LocalDate : String(8); };'), ['d: DATE']);
});

test('other files: a type is found through using, its alias, a context and an element', () => {
  const base = `namespace app; context base { ${TYPES} context deep { type Code : String(3); }; entity Shop { key id : Integer64; at : Place; }; };`;
  const entity = `namespace app.shop; using app::base.Flag; using app::base.Place as Addr; using app::base; using app::base.deep as d; using app::base.Shop;
    context sales { entity E { key id : type of Shop.id; f : Flag; a : Addr; c : d.Code; m : base.Mark; z : type of Addr.zip; g : type of Shop.at.geo; }; };`;
  const want = [
    'id: BIGINT', 'f: NVARCHAR(1)', 'a.zip: NVARCHAR(5)', 'a.city: NVARCHAR(40)', 'a.geo.lat: DECIMAL(9, 6)', 'a.geo.lon: DECIMAL(9, 6)',
    'c: NVARCHAR(3)', 'm: NVARCHAR(1)', 'z: NVARCHAR(5)', 'g.lat: DECIMAL(9, 6)', 'g.lon: DECIMAL(9, 6)',
  ];
  // The order in which the files arrive does not matter.
  const orders: Record<string, string>[] = [
    { 'src/base.hdbcds': base, 'src/sales.hdbcds': entity },
    { 'src/sales.hdbcds': entity, 'src/base.hdbcds': base },
  ];
  for (const files of orders) {
    const index = indexOf(files);
    const o = objectOf(index, 'app.shop::sales.E');
    assert.deepEqual(show(o), want);
    assert.ok(index.knowsEveryColumn(o));
    // Without the file of the types the elements are there, but unknown.
    index.delete(`${ROOT}/src/base.hdbcds`);
    const alone = objectOf(index, 'app.shop::sales.E');
    assert.deepEqual(show(alone), ['id: ?', 'f: ?', 'a: ?', 'c: ?', 'm: ?', 'z: ?', 'g: ?']);
    assert.ok(!index.knowsEveryColumn(alone));
  }
});

test('other files: XS Classic documents of one type each, with a schema', () => {
  const index = indexOf({
    'old/Money.hdbdd': "namespace old; @Schema: 'S1' type Money { amount : Decimal(15, 2); unit : String(3); };",
    'old/Rate.hdbdd': "namespace old; using old::Money; @Schema: 'S1' type Rate : type of Money.amount;",
    'old/Bill.hdbdd': "namespace old; using old::Money; using old::Rate; @Schema: 'S2' entity Bill { key id : Integer; due : Money; rate : Rate; };",
  });
  assert.deepEqual(show(objectOf(index, 'old::Bill')), ['id: INTEGER', 'due.amount: DECIMAL(15, 2)', 'due.unit: NVARCHAR(3)', 'rate: DECIMAL(15, 2)']);
});

test('other files: several definitions of one name', () => {
  const user = 'namespace app; using app::b.T; entity E { x : T; };';
  const def = (t: string): string => `namespace app; context b { type T ${t}; };`;
  const x = (files: Record<string, string>): string[] => show(objectOf(indexOf(files), 'app::E'));
  assert.deepEqual(x({ 'a/E.hdbcds': user, 'a/b.hdbcds': def(': Integer'), 'c/b.hdbcds': def(': Integer') }), ['x: INTEGER']);
  assert.deepEqual(x({ 'a/E.hdbcds': user, 'a/b.hdbcds': def(': Integer'), 'c/b.hdbcds': def(': String(2)') }), ['x: ?']);
  assert.deepEqual(x({ 'a/E.hdbcds': user, 'a/b.hdbcds': def('{ a : Integer; }'), 'c/b.hdbcds': def('{ a : Integer; b : Integer; }') }), ['x: ?']);
  // Its own workspace folder comes first, and its own file before that.
  assert.deepEqual(x({ 'mem://other/b.hdbcds': def(': String(2)'), 'a/E.hdbcds': user, 'a/b.hdbcds': def(': Integer') }), ['x: INTEGER']);
  assert.deepEqual(
    x({ 'c/b.hdbcds': def(': String(2)'), 'a/b.hdbcds': 'namespace app; context b { type T : Integer; }; entity E { x : b.T; };' }),
    ['x: INTEGER']
  );
  // Another namespace is another type.
  assert.deepEqual(x({ 'a/E.hdbcds': user, 'c/b.hdbcds': def(': Integer').replace('app', 'other') }), ['x: ?']);
});

test('unknown: cycles, an enumeration and a type of too many columns leave the element as it is', () => {
  assert.deepEqual(inFile('a : A; n : Integer;', 'type A : B; type B : A;'), ['a: ?', 'n: INTEGER']);
  assert.deepEqual(inFile('a : S; n : Integer;', 'type S { m : Integer; s : S; };'), ['a: ?', 'n: INTEGER']);
  // Every type that leads to the cycle is unknown, whichever is read first; a type beside it is not.
  const cycle = 'type S { m : Integer; t : T; }; type T { s : S; n : Good; }; type U { t : T; g : Good; }; type Good : Integer;';
  for (const order of ['s : S; t : T; u : U; g : Good;', 'u : U; t : T; s : S; g : Good;', 'g : Good; t : T; u : U; s : S;']) {
    assert.deepEqual(inFile(order, cycle).sort(), ['g: INTEGER', 's: ?', 't: ?', 'u: ?'], order);
  }
  assert.deepEqual(inFile('a : type of b; b : type of a; c : type of c; n : Integer;'), ['a: ?', 'b: ?', 'c: ?', 'n: INTEGER']);
  assert.deepEqual(inFile('a : Color; b : Tint;', "type Color : String(9) enum { red = 'r'; blue = 'b'; }; type Tint : String(9){ red = 'r'; };"), ['a: ?', 'b: ?']);
  // Each type doubles the columns of the one before it.
  const doubled = ['type T0 { a : Integer; b : Integer; };', ...Array.from({ length: 40 }, (_, i) => `type T${i + 1} { a : T${i}; b : T${i}; };`)].join(' ');
  const wide = inFile('y : T3; x : T40;', doubled);
  assert.ok(wide.length <= 64000);
  assert.equal(wide.filter((c) => c.startsWith('y.')).length, 16);
});

test('unknown: a type that is being typed does not throw', () => {
  const texts = [
    'type', 'type T', 'type T :', 'type T : ;', 'type T {', 'type T { a', 'type T { a : ', 'table type', 'table type T {', 'type T : type of',
    'context c { type T : String(1) }', 'entity E { a : type of ; b : type of x. ; }', '@GenerateTableType', '@GenerateTableType :',
  ];
  for (const text of texts) {
    for (const p of ['a.hdbcds', 'a.hdbdd']) {
      assert.doesNotThrow(() => indexOf({ [p]: `namespace app; ${text}` }).objects().map(show), text);
    }
  }
});

test('in part: an association without a known target in a type leaves the list of its users without columns', () => {
  const complete = (type: string): boolean | undefined =>
    objectOf(indexOf({ 'src/c.hdbcds': `namespace app; context c { type T { ${type} n : Integer; }; entity E { key id : Integer; t : T; }; };` }), 'app::c.E').columnsComplete;
  assert.equal(complete(''), true);
  assert.equal(complete('e : Association to E;'), true);
  assert.equal(complete('e : Association to None;'), false);
  assert.equal(complete('e : Association[*] to E on e.id = n;'), true);
});

test('relations: a structured key and a listed structure stand for their columns', () => {
  const index = indexOf({
    'src/c.hdbcds': `namespace app; context c { ${TYPES}
      entity Spot { key at : Geo; key no : Integer; to : Place; };
      entity Trip { key id : Integer; spot : Association to Spot; home : Association to Spot { to.geo as g, no }; };
    };`,
  });
  assert.deepEqual(
    index.relations().map((r) => [r.sourceColumns, r.targetColumns]),
    [
      [['spot.at.lat', 'spot.at.lon', 'spot.no'], ['at.lat', 'at.lon', 'no']],
      [['home.g.lat', 'home.g.lon', 'home.no'], ['to.geo.lat', 'to.geo.lon', 'no']],
    ]
  );
  // The type in another file, and a foreign key that leaves out the columns of the structured key.
  const apart = indexOf({
    'src/t.hdbcds': 'namespace app; type Place { plant : Integer; bin : Integer; };',
    'src/s.hdbcds':
      'namespace app; using app::Place; entity Stock { key place : Place; }; entity Move { key id : Integer; origin : Association to Stock; other : Association to Stock { place as p }; };',
    'src/log.hdbtable': 'COLUMN TABLE log (id INTEGER, plant INTEGER, bin INTEGER, FOREIGN KEY (plant, bin) REFERENCES "app::Stock")',
  });
  assert.deepEqual(
    apart.relations().map((r) => [r.sourceColumns, r.targetColumns]),
    [
      [['origin.place.plant', 'origin.place.bin'], ['place.plant', 'place.bin']],
      [['other.p.plant', 'other.p.bin'], ['place.plant', 'place.bin']],
      [['PLANT', 'BIN'], ['place.plant', 'place.bin']],
    ]
  );
  // The objects of a relation are those that a lookup gives.
  assert.equal(index.relations()[0].source, objectOf(index, 'app::c.Trip'));
  assert.equal(index.relations()[0].target, objectOf(index, 'app::c.Spot'));
  // A type hides the entity of the same name outside its context, and is no target.
  const hidden = indexOf({ 'src/c.hdbcds': 'namespace app; entity T { key id : Integer; }; context c { type T { id : Integer; }; entity E { t : Association to T; }; };' });
  assert.equal(hidden.relations()[0].target, undefined);
});

// ---------------------------------------------------------------------------
// Table types
// ---------------------------------------------------------------------------

test('table types: hdbdd creates one for each structured type, hdbcds only for table type', () => {
  const text = `namespace app; @Schema: 'S' context c {
    type Row { id : Integer; g : Geo; };
    type Geo { lat : Integer; };
    @Comment: 'x' @GenerateTableType : false type Hidden { a : Integer; };
    define type After { a : Integer; };
    type Empty { };
    type Derived : Row;
    type Copy : type of Row.g;
    table type Wide { row : Row; n : Integer; }
    entity E { key id : Integer; };
  };`;
  const types = (p: string): string[] => indexOf({ [p]: text }).objects().filter((o) => o.kind === 'tableType').map((o) => o.name);
  assert.deepEqual(types('c.hdbcds'), ['c.Wide']);
  assert.deepEqual(types('c.hdbdd'), ['c.Row', 'c.Geo', 'c.After', 'c.Wide']);
  const index = indexOf({ 'c.hdbdd': text });
  const row = objectOf(index, 'app::c.Row');
  assert.deepEqual(show(row), ['id: INTEGER', 'g.lat: INTEGER']);
  assert.equal(row.schema, 'S');
  assert.equal(text.slice(row.start, row.end), 'type Row { id : Integer; g : Geo; };');
  assert.equal(text.slice(row.nameStart, row.nameEnd), 'Row');
  assert.deepEqual(show(objectOf(index, 'app::c.Wide')), ['row.id: INTEGER', 'row.g.lat: INTEGER', 'n: INTEGER']);
  // The definition after a structured type without its `;` is read.
  assert.equal(objectOf(index, 'app::c.E').kind, 'table');
});

// ---------------------------------------------------------------------------
// Extensions and announced names
// ---------------------------------------------------------------------------

const CRM = `namespace app; context crm { ${TYPES} table type Line { n : Integer; }; entity Customer { key id : Integer; at : Place; }; entity Other { key id : Integer; zip : type of Place.zip; f : Flag; }; };`;

test('extend type: the objects that use the type miss columns, and so does its table type', () => {
  const missing = (text: string): string[] => {
    const index = indexOf({ 'src/crm.hdbcds': CRM, 'src/bank/ext.hdbcds': `namespace bank; in package bank; using app::crm; using app::crm.Place; ${text}` });
    return index.objects().filter((o) => !index.hasAllColumns(o)).map((o) => o.name);
  };
  assert.deepEqual(missing(''), []);
  for (const text of ['extend type Place with { mail : String(60); };', 'extend crm.Place with { mail : String(60); };', 'extend type app::crm.Geo with { alt : Integer; };']) {
    assert.deepEqual(missing(text), ['crm.Customer'], text);
  }
  assert.deepEqual(missing('extend type crm.Line with { m : Integer; };'), ['crm.Line']);
  for (const text of ['extend type Place with { virtual v : Integer; };', '@A: 1 extend type Place;', 'extend type Place with { @A: 1 extend zip; };', 'extend type crm.None with { a : Integer; };']) {
    assert.deepEqual(missing(text), [], text);
  }
});

test('announced names: a changed type announces the objects whose columns change with it, and their synonyms', () => {
  const synonym = '{ "app::KUNDE": { "target": { "object": "app::crm.Customer" } } }';
  const user = 'namespace app.x; using app::crm.Place; using app::crm.Customer as C; context far { entity Far { p : Place; }; entity Near { i : type of C.at.geo.lat; }; entity Apart { i : Integer; }; };';
  const names = (change: (text: string) => string): string[] => {
    const index = indexOf({ 'src/crm.hdbcds': CRM, 'src/far.hdbcds': user, 'src/k.hdbsynonym': synonym });
    const key = `${ROOT}/src/crm.hdbcds`;
    const [before, types] = [index.contentOf(key), index.cdsTypes()];
    const text = change(CRM);
    assert.notEqual(text, CRM);
    index.set(key, read('src/crm.hdbcds', text));
    return [...index.dependentsOf(changedSignatureNames(before, index.contentOf(key)), types)].sort();
  };
  assert.deepEqual(names((t) => t.replace('type Flag : String(1)', 'type Flag : String(2)')), ['crm.Flag', 'crm.Other']);
  assert.deepEqual(names((t) => t.replace('type Geo { lat', 'type Geo { alt : Integer; lat')), [
    'KUNDE', 'crm.Customer', 'crm.Geo', 'far.Far',
  ]);
  assert.deepEqual(names((t) => t.replace('table type Line { n : Integer;', 'table type Line { n : Integer64;')), ['crm.Line']);
  // Positions are no change; `not null` (HANA-LINT-427) and a type that goes away are.
  assert.deepEqual(names((t) => t.replace('type Geo {', '\n\n type  Geo  {')), []);
  assert.deepEqual(names((t) => t.replace('city : Label not null', 'city : Label')), ['KUNDE', 'crm.Customer', 'crm.Place', 'far.Far']);
  assert.deepEqual(names((t) => t.replace('type Home : Place;', '')), ['crm.Home']);
  // The alias leads to another type, and the text of the element stays.
  const aliased = (type: string): FileSchemaContent => read('a.hdbcds', `using app::crm.${type} as T; entity E { x : T; };`);
  assert.deepEqual([...changedSignatureNames(aliased('Flag'), aliased('Label'))], ['E']);
  // An extension of a type.
  const extension = (text: string): FileSchemaContent => read('e.hdbcds', `using app::crm.Place; ${text}`);
  const index = indexOf({ 'src/crm.hdbcds': CRM });
  const types = index.cdsTypes();
  index.set(`${ROOT}/e.hdbcds`, extension('extend type Place with { x : Integer; };'));
  const extended = changedSignatureNames(extension(''), index.contentOf(`${ROOT}/e.hdbcds`));
  assert.deepEqual([...index.dependentsOf(extended, types)], ['crm.Place', 'crm.Customer']);
});

test('store: the columns follow a changed type, and stay the same objects while only other files change', () => {
  const index = indexOf({ 'src/crm.hdbcds': CRM });
  const before = objectOf(index, 'app::crm.Other');
  index.set(`${ROOT}/src/t.hdbtable`, read('src/t.hdbtable', 'COLUMN TABLE "app::t" (a INTEGER)'));
  assert.equal(objectOf(index, 'app::crm.Other'), before);
  assert.equal(index.objectsOf(`${ROOT}/src/crm.hdbcds`).find((o) => o.name === 'crm.Other'), before);
  index.set(`${ROOT}/src/crm.hdbcds`, read('src/crm.hdbcds', CRM.replace('zip : String(5)', 'zip : String(10)')));
  assert.deepEqual(show(objectOf(index, 'app::crm.Other')), ['id: INTEGER', 'zip: NVARCHAR(10)', 'f: NVARCHAR(1)']);
  index.clear();
  assert.deepEqual(index.objects(), []);
});

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

test('completion, hover and definition: the nested columns, with the types as the files write them', () => {
  const index = indexOf({ 'src/crm.hdbcds': CRM });
  const sql = 'SELECT c."at.city" FROM "app::crm.Customer" AS c WHERE c.';
  assert.deepEqual(getWorkspaceCompletions(sql, sql.length, index, false)?.map((c) => [c.insertText, c.detail]), [
    ['"id"', 'Integer · "app::crm.Customer"'],
    ['"at.zip"', 'String(5) · "app::crm.Customer"'],
    ['"at.city"', 'Label · "app::crm.Customer"'],
    ['"at.geo.lat"', 'Decimal(9, 6) · "app::crm.Customer"'],
    ['"at.geo.lon"', 'Decimal(9, 6) · "app::crm.Customer"'],
  ]);
  const onColumn = sql.indexOf('"at.city"') + 3;
  assert.match(getWorkspaceHover(sql, onColumn, index)?.markdown ?? '', /"at\.city" Label  -- NVARCHAR\(40\)\n/);
  assert.match(getWorkspaceHover(sql, sql.indexOf('Customer"'), index)?.markdown ?? '', /"at\.zip" String\(5\),\n {2}"at\.city" Label NOT NULL,/);
  const [place] = findWorkspaceDefinitions(sql, onColumn, index);
  assert.equal(place.file, `${ROOT}/src/crm.hdbcds`);
  assert.equal(place.start, CRM.indexOf('at : Place'));
});

test('outline: the columns of a document that the index holds in an older state', () => {
  const index = indexOf({ 'src/base.hdbcds': 'namespace app; type Pair { a : Integer; b : Integer; };', 'src/E.hdbcds': 'namespace app; entity E { x : Integer; };' });
  const key = `${ROOT}/src/E.hdbcds`;
  const outline = (content?: FileSchemaContent): string[][] =>
    workspaceDocumentSymbols(index.objectsOf(key, content)).map((s) => [s.name, ...s.children.map((c) => `${c.name} ${c.detail}`)]);
  assert.deepEqual(outline(), [['app::E', 'x Integer']]);
  const typed = read('src/E.hdbcds', 'namespace app; using app::Pair; type Own : String(2); entity E { p : Pair; o : Own; }; table type T { o : Own; };');
  assert.deepEqual(outline(typed), [['app::E', 'p.a Integer', 'p.b Integer', 'o Own'], ['app::T', 'o Own']]);
  // Nothing of it goes into the index.
  assert.deepEqual(outline(), [['app::E', 'x Integer']]);
  assert.deepEqual(index.objectsOf(`${ROOT}/none.hdbcds`), []);
});

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

const SHOP: Record<string, string> = {
  'src/base.hdbcds': 'namespace app; context base { type Code : String(4); type Slot { day : LocalDate; hour : LocalTime; }; table type Line { id : Integer; slot : Slot; }; };',
  'src/shop.hdbcds': 'namespace app; using app::base.Code; using app::base.Slot; context shop { entity Run { key id : Integer; code : Code; start : Slot; }; entity Open { key id : Integer; code : Code; none : Missing; }; };',
  'old/Line.hdbdd': "namespace old; @Schema: 'S' type Line { id : Integer; code : String(4); };",
};

const procedure = (params: string, ...body: string[]): string =>
  [`PROCEDURE "app::p_main" (${params})`, 'LANGUAGE SQLSCRIPT AS BEGIN', ...body.map((l) => `  ${l}`), 'END'].join('\n');
const findings = (text: string, rule: string, schemaIndex = indexOf(SHOP)): string[] =>
  analyzeDocument({ languageId: 'hdbprocedure', text, options: { schemaIndex, schemaIndexFile: `${ROOT}/src/p_main.hdbprocedure` } })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
const at = (found: string[]): string[] => found.map((f) => f.slice(0, f.indexOf(': ')));

test('HANA-LINT-408: a literal for an element of a derived type and a nested column', () => {
  const text = procedure(
    '',
    'DECLARE lv_code LIKE "app::shop.Run"."code";',
    'DECLARE lv_day LIKE "app::shop.Run"."start.day";',
    "lv_code = 'EXPRESS';",
    "lv_day = '2024-02-31';",
    "lv_code = 'FAST';"
  );
  assert.deepEqual(at(findings(text, 'HANA-LINT-408')), ["'EXPRESS'", "'2024-02-31'"]);
  assert.deepEqual(findings(text, 'HANA-LINT-408', new SchemaIndex()), []);
});

test('HANA-LINT-411: a nested TIME column in a cell, a query and a parameter of a CDS table type', () => {
  const text = procedure(
    'IN it_line "app::base.Line", OUT ev_stamp TIMESTAMP',
    'DECLARE lt_run TABLE LIKE "app::shop.Run";',
    'ev_stamp = ADD_NANO100(:lt_run."start.hour"[1], 1);',
    'ev_stamp = ADD_NANO100(:it_line."slot.hour"[1], 1);',
    'SELECT ADD_NANO100("start.hour", 1) INTO ev_stamp FROM "app::shop.Run";',
    'SELECT ADD_NANO100("start.none", 1) INTO ev_stamp FROM "app::shop.Run";'
  );
  assert.deepEqual(at(findings(text, 'HANA-LINT-411')), [':lt_run."start.hour"[1]', ':it_line."slot.hour"[1]', '"start.hour"']);
});

test('HANA-LINT-412: inserts into a table variable like an entity, and of a CDS table type', () => {
  const body = (type: string): string => procedure('', `DECLARE lt ${type};`, "INSERT INTO :lt VALUES (1, 'x');", 'INSERT INTO :lt ("id", "start") VALUES (1, 2);');
  assert.deepEqual(findings(body('TABLE LIKE "app::shop.Run"'), 'HANA-LINT-412'), [
    "(1, 'x'): Table variable 'lt' has 4 columns, and this insert gives 2 values.",
    `"start": Table variable 'lt' has no column "start".`,
  ]);
  assert.equal(findings(body('"app::base.Line"'), 'HANA-LINT-412').length, 2);
  assert.deepEqual(at(findings(body('"S"."old::Line"'), 'HANA-LINT-412')), ['"start"']);
  // An element of a type that no file defines, and an extended type: there may be other columns.
  assert.deepEqual(findings(body('TABLE LIKE "app::shop.Open"'), 'HANA-LINT-412'), []);
  const extended = indexOf({ ...SHOP, 'src/x/ext.hdbcds': 'namespace x; in package x; using app::base.Slot; extend type Slot with { zone : String(3); };' });
  for (const type of ['TABLE LIKE "app::shop.Run"', '"app::base.Line"']) assert.deepEqual(findings(body(type), 'HANA-LINT-412', extended), [], type);
});

test('sorted results: the columns of a CDS table type name the order of a table function', () => {
  const source = 'FUNCTION "app::f_lines" () RETURNS "app::base.Line" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT a, b, c FROM t ORDER BY c; END;';
  const text = procedure('OUT et "app::base.Line"', 'et = SELECT TOP 5 * FROM "app::f_lines"();');
  const edits = (files: Record<string, string>): string[] => {
    const options = { schemaIndex: indexOf({ ...files, 'src/f.hdbfunction': source }), schemaIndexFile: `${ROOT}/src/p.hdbprocedure` };
    const found = analyzeDocument({ languageId: 'hdbprocedure', text, options }).filter((d) => d.ruleId === 'HANA-LINT-009');
    assert.equal(found.length, 1);
    return found.flatMap((d) => d.fixes.flatMap((f) => f.edits.map((e) => e.newText.trim())));
  };
  assert.deepEqual(edits(SHOP), ['ORDER BY "slot.hour"']);
  // Not when the type has an element that may be several columns.
  assert.deepEqual(edits({ ...SHOP, 'src/base.hdbcds': SHOP['src/base.hdbcds'].replace('day : LocalDate', 'day : Missing') }), []);
});
