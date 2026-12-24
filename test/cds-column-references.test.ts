/**
 * Find All References and Rename for CDS elements: the paths through associations and structured types, and the columns
 * that CDS generates from an element (docs/specs/diagnostics/sql-intellisense.md §8.10).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Workspace } from './helpers/column-workspace';

/** A CDS file with the context `m` of the namespace `shop`. */
const model = (...definitions: string[]): string => ['namespace shop;', 'context m {', ...definitions.map((d) => `  ${d}`), '};'].join('\n');

const CUSTOMER = 'entity Customer { key id : Integer; name : String(80); };';
const ORDER = 'entity Order { key no : Integer; customer : association to Customer; };';

/** The lines of `src/m.hdbcds` that the rename at `cursor` changes, without the indentation. */
function changedLines(definitions: readonly string[], cursor: string, name: string): string[] {
  const text = model(...definitions);
  const { files, confirm } = new Workspace({ 'src/m.hdbcds': text }).rename(`src/m.hdbcds: ${cursor}`, name);
  assert.deepEqual(confirm, []);
  const old = text.split('\n');
  return (files['src/m.hdbcds'] ?? text)
    .split('\n')
    .filter((l, i) => l !== old[i])
    .map((l) => l.trim());
}

test('CDS columns: the foreign key of an association follows the key of its target in every reader', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, ORDER),
    'src/p.hdbprocedure':
      'PROCEDURE "p" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  UPDATE "shop::m.Order" SET "customer.id" = 1 WHERE "customer.id" = 2;\n  EXEC \'DELETE FROM "shop::m.Order" WHERE "customer.id" = 3\';\nEND;',
    'src/fk.hdbconstraint': 'CONSTRAINT "fk" ON "shop::m.Order" FOREIGN KEY ("customer.id") REFERENCES "shop::m.Customer" ("id")',
    'src/v.hdbview': 'VIEW "v" AS SELECT "no", "customer.id" FROM "shop::m.Order"',
    'src/load.hdbtabledata':
      '{ "format_version": 1, "imports": [ { "target_table": "shop::m.Order", "source_data": { "data_type": "CSV", "file_name": "orders.csv", "has_header": true }, "import_settings": { "import_columns": ["no", "customer.id"] } } ] }',
    'src/orders.csv': 'no,customer.id\n1,2\n',
    'src/s.xsodata': 'service {\n  "shop::m.Order" as "Orders" with ("no", "customer.id") key ("no");\n}',
    'src/app.xsjs': 'conn.executeQuery("SELECT \\"customer.id\\" FROM \\"shop::m.Order\\"");',
  });
  const { files, confirm } = ws.rename('src/m.hdbcds: Customer { key i|d', 'customerId');
  assert.deepEqual(files, {
    'src/m.hdbcds': model(CUSTOMER.replace('id', 'customerId'), ORDER),
    'src/p.hdbprocedure':
      'PROCEDURE "p" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  UPDATE "shop::m.Order" SET "customer.customerId" = 1 WHERE "customer.customerId" = 2;\n  EXEC \'DELETE FROM "shop::m.Order" WHERE "customer.customerId" = 3\';\nEND;',
    'src/fk.hdbconstraint': 'CONSTRAINT "fk" ON "shop::m.Order" FOREIGN KEY ("customer.customerId") REFERENCES "shop::m.Customer" ("customerId")',
    'src/v.hdbview': 'VIEW "v" AS SELECT "no", "customer.customerId" AS "customer.id" FROM "shop::m.Order"',
    'src/load.hdbtabledata':
      '{ "format_version": 1, "imports": [ { "target_table": "shop::m.Order", "source_data": { "data_type": "CSV", "file_name": "orders.csv", "has_header": true }, "import_settings": { "import_columns": ["no", "customer.customerId"] } } ] }',
    'src/orders.csv': 'no,customer.customerId\n1,2\n',
    'src/s.xsodata': 'service {\n  "shop::m.Order" as "Orders" with ("no", "customer.customerId") key ("no");\n}',
    'src/app.xsjs': 'conn.executeQuery("SELECT \\"customer.customerId\\" FROM \\"shop::m.Order\\"");',
  });
  assert.deepEqual(confirm.sort(), ['src/app.xsjs:1 Dynamic SQL string', 'src/orders.csv:1 Header of a data file', 'src/p.hdbprocedure:4 Dynamic SQL string']);
  assert.equal(
    ws.property('src/m.hdbcds: Customer { key i|d', 'customerId'),
    "'customer.id' is a property of the OData service src/s.xsodata. Its clients read 'customer.customerId' after the rename."
  );
});

test('CDS columns: Find All References lists the readers of the generated columns', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, ORDER, 'view V as select from Order { no, customer.id as c };'),
    'src/q.sql': 'SELECT "customer.id" FROM "shop::m.Order";\nSELECT "id" FROM "shop::m.Customer";',
  });
  assert.deepEqual(ws.references('src/m.hdbcds: Customer { key i|d'), ['src/m.hdbcds:3 id', 'src/m.hdbcds:5 id', 'src/q.sql:1 "customer.id"', 'src/q.sql:2 "id"']);
  // from the last step of a path
  assert.deepEqual(ws.references('src/m.hdbcds: customer.i|d as c', false), ['src/m.hdbcds:5 id', 'src/q.sql:1 "customer.id"', 'src/q.sql:2 "id"']);
  // the generated column on its own, and why it keeps its name
  assert.deepEqual(ws.references('src/q.sql: "customer.i|d"', false), ['src/q.sql:1 "customer.id"']);
  assert.equal(ws.prepare('src/q.sql: "customer.i|d"'), "'customer.id' stands for an element of a structure or an association. Rename the element where it is defined.");
});

test('CDS columns: nested associations, structured types and derived names, in several files', () => {
  const ws = new Workspace({
    'src/base.hdbcds': 'namespace shop;\ncontext base {\n  entity User { key id : Integer; };\n  type Stamp { by : association to User; at : UTCTimestamp; };\n};',
    'src/m.hdbcds':
      'namespace shop;\nusing shop::base.Stamp as Stamp;\nusing shop::base.User as User;\ncontext m {\n  entity Order { key owner : association to User; key no : Integer; created : Stamp; };\n  entity Line { key order : association to Order; key pos : Integer; u : type of User.id; };\n};',
    'src/q.sql': 'SELECT "owner.id", "created.by.id" FROM "shop::m.Order";\nSELECT "order.owner.id", "order.no", "u" FROM "shop::m.Line";',
  });
  assert.deepEqual(ws.rename('src/base.hdbcds: key i|d', 'uid').files, {
    'src/base.hdbcds': 'namespace shop;\ncontext base {\n  entity User { key uid : Integer; };\n  type Stamp { by : association to User; at : UTCTimestamp; };\n};',
    'src/m.hdbcds':
      'namespace shop;\nusing shop::base.Stamp as Stamp;\nusing shop::base.User as User;\ncontext m {\n  entity Order { key owner : association to User; key no : Integer; created : Stamp; };\n  entity Line { key order : association to Order; key pos : Integer; u : type of User.uid; };\n};',
    'src/q.sql': 'SELECT "owner.uid", "created.by.uid" FROM "shop::m.Order";\nSELECT "order.owner.uid", "order.no", "u" FROM "shop::m.Line";',
  });
});

test('CDS columns: a listed element gets an alias, so the generated column and its readers stay', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, 'entity Order { key no : Integer; a : association to Customer { id, name as n }; };', 'type Ref { b : association to Customer { id }; };'),
    'src/q.sql': 'SELECT "a.id", "a.n" FROM "shop::m.Order";',
  });
  assert.deepEqual(ws.rename('src/m.hdbcds: Customer { key i|d', 'cid').files, {
    'src/m.hdbcds': model(
      CUSTOMER.replace('id', 'cid'),
      'entity Order { key no : Integer; a : association to Customer { cid as id, name as n }; };',
      'type Ref { b : association to Customer { cid as id }; };'
    ),
  });
  assert.deepEqual(ws.rename('src/m.hdbcds: Integer; na|me', 'title').files, {
    'src/m.hdbcds': model(
      CUSTOMER.replace('name', 'title'),
      'entity Order { key no : Integer; a : association to Customer { id, title as n }; };',
      'type Ref { b : association to Customer { id }; };'
    ),
  });
});

test('CDS columns: a column of the same name that another entity gives stays', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, 'entity Agent { key id : Integer; };', 'entity Order { key no : Integer; customer : association to Agent; };', 'entity Inline { key no : Integer; customer { id : Integer; }; };'),
    'src/q.sql': 'SELECT "customer.id" FROM "shop::m.Order";\nSELECT "customer.id" FROM "shop::m.Inline";',
  });
  assert.deepEqual(ws.references('src/m.hdbcds: Customer { key i|d', false), []);
  assert.deepEqual(ws.references('src/m.hdbcds: Agent { key i|d', false), ['src/q.sql:1 "customer.id"']);
});

test('CDS columns: a * passes a generated column on, with confirmation', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, ORDER),
    'src/v.hdbview': 'VIEW "v" AS SELECT * FROM "shop::m.Order"',
    'src/q.sql': 'SELECT "customer.id" FROM "v";',
  });
  assert.deepEqual(ws.rename('src/m.hdbcds: Customer { key i|d', 'cid'), {
    files: { 'src/m.hdbcds': model(CUSTOMER.replace('id', 'cid'), ORDER), 'src/q.sql': 'SELECT "customer.cid" FROM "v";' },
    confirm: ["src/q.sql:1 Reads the column through the '*' of v"],
  });
});

test('CDS columns: two definitions of the target need confirmation, and a name that a reader has is refused', () => {
  const several = new Workspace({
    'a/m.hdbcds': model(CUSTOMER),
    'b/m.hdbcds': model(CUSTOMER),
    'src/o.hdbcds': 'namespace shop;\nusing shop::m.Customer as Customer;\nentity Order { key no : Integer; customer : association to Customer; };',
    'src/q.sql': 'SELECT "customer.id" FROM "shop::Order";',
  });
  // each of the two gives the column
  for (const file of ['a/m.hdbcds', 'b/m.hdbcds']) {
    assert.deepEqual(several.rename(`${file}: Customer { key i|d`, 'cid').confirm, ['src/q.sql:1 Another object of the workspace has this name']);
  }
  const taken = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, ORDER),
    'src/v.sql': 'CREATE TABLE t ("customer.cid" INT);\nSELECT "customer.id" FROM "shop::m.Order", t;',
  });
  assert.equal(taken.refused('src/m.hdbcds: Customer { key i|d', 'cid'), "'customer.cid' would change how line 2 of src/v.sql is read.");
  assert.equal(taken.refused('src/m.hdbcds: Customer { key i|d', 'name'), "'name' is already a column of m.Customer in src/m.hdbcds.");
});

test('CDS columns: a calculation view reads the new names, also of two columns without a mapping', () => {
  const view = (inputs: string): string =>
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="CV">',
      '  <dataSources><DataSource id="O"><resourceUri>shop::m.Order</resourceUri></DataSource></dataSources>',
      '  <calculationViews>',
      '    <calculationView xsi:type="Calculation:ProjectionView" id="P">',
      '      <viewAttributes><viewAttribute id="buyer.id"/><viewAttribute id="payer.id"/><viewAttribute id="C"/></viewAttributes>',
      inputs,
      '    </calculationView>',
      '  </calculationViews>',
      '  <logicalModel id="P"><attributes>',
      '    <attribute id="B"><keyMapping columnObjectName="P" columnName="buyer.id"/></attribute>',
      '    <attribute id="C"><keyMapping columnObjectName="P" columnName="C"/></attribute>',
      '  </attributes></logicalModel>',
      '</Calculation:scenario>',
    ].join('\n');
  const mapping = (target: string, source: string): string => `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${source}"/>`;
  const cds = (key: string): string => model(`entity Customer { key ${key} : Integer; };`, 'entity Order { key no : Integer; buyer : association to Customer; payer : association to Customer; };');
  const rename = (inputs: string): string => {
    const { files, confirm } = new Workspace({ 'src/m.hdbcds': cds('id'), 'src/CV.hdbcalculationview': view(inputs) }).rename('src/m.hdbcds: key i|d', 'cid');
    assert.deepEqual(confirm, []);
    return files['src/CV.hdbcalculationview'];
  };
  assert.equal(
    rename(`      <input node="#O">\n        ${mapping('C', 'buyer.id')}\n      </input>`),
    view(`      <input node="#O">\n        ${mapping('buyer.id', 'buyer.cid')}\n        ${mapping('payer.id', 'payer.cid')}\n        ${mapping('C', 'buyer.cid')}\n      </input>`)
  );
  assert.equal(rename('      <input node="#O"/>'), view(`      <input node="#O">\n        ${mapping('buyer.id', 'buyer.cid')}\n        ${mapping('payer.id', 'payer.cid')}\n      </input>`));
});

test('CDS paths: views read an element through associations and structures', () => {
  const region = 'entity Region { key code : String(3); name : String(80); };';
  const customer = 'entity Customer { key id : Integer; region : association to Region; home : Address; };';
  const address = 'type Address { street : String(80); land : association to Region; };';
  const definitions = [
    region,
    address,
    customer,
    ORDER,
    'view A as select from Order { customer.region.name, customer.home.land.name as land };',
    "view B as select from Order as o { o.customer.region.name as n } where o.customer.region.name = 'A';",
    // an element of the same name, of the customer and of a structure
    'view C as select from Region as r { r.code, name as x };',
  ];
  assert.deepEqual(changedLines(definitions, 'String(3); na|me', 'title'), [
    region.replace('name', 'title'),
    'view A as select from Order { customer.region.title as name, customer.home.land.title as land };',
    "view B as select from Order as o { o.customer.region.title as n } where o.customer.region.title = 'A';",
    'view C as select from Region as r { r.code, title as x };',
  ]);
});

test('CDS paths: filters, projections, mixins, and the associations that a view publishes', () => {
  const line = 'entity Line { key order : association to Order; key pos : Integer; quantity : Integer; };';
  const definitions = [
    CUSTOMER,
    ORDER,
    line,
    'view V as select from Order mixin { lines : association[*] to Line on lines.order.no = $projection.no; } into { no, customer as buyer, lines };',
    'view W as select from V { no, lines[quantity > 1 and order.no > 2].{ quantity, order.customer.id }, buyer.name };',
    'view X as select from V { lines[pos = 1].quantity as q, buyer.id as b };',
  ];
  assert.deepEqual(changedLines(definitions, 'Integer; quan|tity', 'amount'), [
    line.replace('quantity', 'amount'),
    'view W as select from V { no, lines[amount > 1 and order.no > 2].{ amount as quantity, order.customer.id }, buyer.name };',
    'view X as select from V { lines[pos = 1].amount as q, buyer.id as b };',
  ]);
  assert.deepEqual(changedLines(definitions, 'Customer { key i|d', 'cid'), [
    CUSTOMER.replace('id', 'cid'),
    'view W as select from V { no, lines[quantity > 1 and order.no > 2].{ quantity, order.customer.cid as id }, buyer.name };',
    'view X as select from V { lines[pos = 1].quantity as q, buyer.cid as b };',
  ]);
  // the view with the mixin keeps its column, so its own association still reads it
  assert.deepEqual(changedLines(definitions, 'Order { key n|o', 'number'), [
    ORDER.replace('no', 'number'),
    'view V as select from Order mixin { lines : association[*] to Line on lines.order.number = $projection.no; } into { number as no, customer as buyer, lines };',
    'view W as select from V { no, lines[quantity > 1 and order.number > 2].{ quantity, order.customer.id }, buyer.name };',
  ]);
  // the column of the view itself
  assert.deepEqual(changedLines(definitions, 'into { n|o', 'number'), [
    'view V as select from Order mixin { lines : association[*] to Line on lines.order.no = $projection.number; } into { no as number, customer as buyer, lines };',
    'view W as select from V { number as no, lines[quantity > 1 and order.no > 2].{ quantity, order.customer.id }, buyer.name };',
  ]);
});

test('CDS paths: conditions, lists, type of, indexes and partitions', () => {
  const definitions = [
    CUSTOMER,
    'type Key : type of Customer.id;',
    "@Catalog.index : [ { name : 'I', unique : true, elementNames : ['customer.id', 'no'] } ]",
    'entity Order { key no : Integer; customer : association to Customer; lines : association[*] to Line on lines.order.customer.id = customer.id; }',
    'technical configuration { index i on (customer.id, no); partition by hash (customer.id) partitions 2, range (no) (partition value = 1); };',
    'entity Line { key order : association to Order; first : association to Order { customer.id as c, no }; t : type of Order.customer.id; };',
  ];
  assert.deepEqual(changedLines(definitions, 'Customer { key i|d', 'cid'), definitions.map((d) => d.replace(/\b(key |customer\.|Customer\.)id\b/g, '$1cid')));
  assert.deepEqual(changedLines(definitions, 'Order { key n|o', 'number'), [
    definitions[2].replace("'no'", "'number'"),
    definitions[3].replace('key no', 'key number'),
    definitions[4].replace(', no)', ', number)').replace('(no)', '(number)'),
    definitions[5].replace(', no }', ', number as no }'),
  ]);
});

test('CDS paths: a path that leads to no element of an entity, and a cycle, are no references', () => {
  const definitions = [
    'type A : type of B;',
    'type B : A;',
    CUSTOMER,
    'entity Order { key no : Integer; a : A; gone : association to Missing; };',
    'view V as select from Order { a.id as x, gone.id as y, no.id as z };',
    'view W as select from X { w.id as i };',
    'view X as select from W { w.id as i, x as w };',
  ];
  assert.deepEqual(changedLines(definitions, 'Customer { key i|d', 'cid'), [CUSTOMER.replace('id', 'cid')]);
});

// ---- the queries of a view -----------------------------------------------------------------------------------------

const A = 'entity A { key id : Integer; a : Integer; };';
const B = 'entity B { key id : Integer; b : Integer; };';

test('CDS views: each query of a union reads its own sources', () => {
  const view = 'view U as select from A { id, a as x } where id > 0 union all select from B { id, b as x } where id > 1;';
  assert.deepEqual(changedLines([A, B, view], 'entity A { key i|d', 'aId'), [
    'entity A { key aId : Integer; a : Integer; };',
    'view U as select from A { aId as id, a as x } where aId > 0 union all select from B { id, b as x } where id > 1;',
  ]);
  assert.deepEqual(changedLines([A, B, view], 'entity B { key i|d', 'bId'), [
    'entity B { key bId : Integer; b : Integer; };',
    'view U as select from A { id, a as x } where id > 0 union all select from B { bId as id, b as x } where bId > 1;',
  ]);
});

test('CDS views: a subquery reads its own sources first, then those of the query around it', () => {
  const view = 'view S as select from A { id, a } where exists (select from B { id } where id = A.id and b = a);';
  assert.deepEqual(changedLines([A, B, view], 'entity A { key i|d', 'aId'), [
    'entity A { key aId : Integer; a : Integer; };',
    'view S as select from A { aId as id, a } where exists (select from B { id } where id = A.aId and b = a);',
  ]);
  assert.deepEqual(changedLines([A, B, view], 'key id : Integer; a| :', 'z'), [
    'entity A { key id : Integer; z : Integer; };',
    'view S as select from A { id, z as a } where exists (select from B { id } where id = A.id and b = z);',
  ]);
  const inner = changedLines([A, B, view], 'entity B { key i|d', 'bId');
  assert.equal(inner.length, 2);
  assert.match(inner[1], /^view S as select from A \{ id, a \} where exists \(select from B \{ bId(?: as id)? \} where bId = A\.id and b = a\);$/);
});

test('CDS views: the source of a query may be a path through an association', () => {
  const views = [
    'view P as select from Order.customer { id, name };',
    'view Q as select from Order[no > 1].customer as c { c.name as n };',
  ];
  assert.deepEqual(changedLines([CUSTOMER, ORDER, ...views], 'na|me : String', 'title'), [
    'entity Customer { key id : Integer; title : String(80); };',
    'view P as select from Order.customer { id, title as name };',
    'view Q as select from Order[no > 1].customer as c { c.title as n };',
  ]);
  assert.deepEqual(changedLines([CUSTOMER, ORDER, ...views], 'Integer; custo|mer :', 'buyer'), [
    'entity Order { key no : Integer; buyer : association to Customer; };',
    'view P as select from Order.buyer { id, name };',
    'view Q as select from Order[no > 1].buyer as c { c.name as n };',
  ]);
  assert.deepEqual(changedLines([CUSTOMER, ORDER, ...views], 'key n|o', 'nr'), [
    'entity Order { key nr : Integer; customer : association to Customer; };',
    'view Q as select from Order[nr > 1].customer as c { c.name as n };',
  ]);
});

test('CDS views: a parameter with the name of an element stays', () => {
  const view = 'view V with parameters a : Integer as select from A { id, :a as p, $parameters.a as q, a as r } where a = :a;';
  assert.deepEqual(changedLines([A, view], 'key id : Integer; a| :', 'z'), [
    'entity A { key id : Integer; z : Integer; };',
    'view V with parameters a : Integer as select from A { id, :a as p, $parameters.a as q, z as r } where z = :a;',
  ]);
});

// ---- associations, structures and the elements of types ------------------------------------------------------------

test('CDS associations: a rename changes the paths through it and the columns that it gives, in every reader', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(
      CUSTOMER,
      ORDER,
      'entity Line { key order : association to Order; key pos : Integer; ref : association to Order { customer.id as cid, no }; t : type of Order.customer.id; };',
      'view V as select from Order { customer.id, customer.name as n, customer } where customer.id > 0;',
      'view W as select from V { customer.name };'
    ),
    'src/p.hdbprocedure': 'PROCEDURE "p" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT "customer.id" FROM "shop::m.Order";\n  SELECT "ref.cid" FROM "shop::m.Line";\n  SELECT "customer" FROM "other";\nEND;',
  });
  const { files, confirm } = ws.rename('src/m.hdbcds: Integer; custo|mer :', 'buyer');
  assert.deepEqual(confirm, []);
  assert.equal(
    files['src/m.hdbcds'],
    model(
      CUSTOMER,
      'entity Order { key no : Integer; buyer : association to Customer; };',
      'entity Line { key order : association to Order; key pos : Integer; ref : association to Order { buyer.id as cid, no }; t : type of Order.buyer.id; };',
      'view V as select from Order { buyer.id, buyer.name as n, buyer as customer } where buyer.id > 0;',
      'view W as select from V { customer.name };'
    )
  );
  assert.equal(
    files['src/p.hdbprocedure'],
    'PROCEDURE "p" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT "buyer.id" FROM "shop::m.Order";\n  SELECT "ref.cid" FROM "shop::m.Line";\n  SELECT "customer" FROM "other";\nEND;'
  );
  assert.deepEqual(ws.references('src/m.hdbcds: Integer; custo|mer :'), [
    'src/m.hdbcds:4 customer',
    'src/m.hdbcds:5 customer',
    'src/m.hdbcds:5 customer',
    'src/m.hdbcds:6 customer',
    'src/m.hdbcds:6 customer',
    'src/m.hdbcds:6 customer',
    'src/m.hdbcds:6 customer',
    'src/p.hdbprocedure:3 "customer.id"',
  ]);
});

test('CDS associations: a step in the middle of a generated name changes, the others stay', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(CUSTOMER, 'entity Order { key customer : association to Customer; };', 'entity Line { key order : association to Order; key customer : association to Customer; };'),
    'src/v.hdbview': 'VIEW "v" AS SELECT "order.customer.id" AS a, "customer.id" AS b FROM "shop::m.Line"',
  });
  assert.equal(ws.rename('src/m.hdbcds: Order { key custo|mer', 'buyer').files['src/v.hdbview'], 'VIEW "v" AS SELECT "order.buyer.id" AS a, "customer.id" AS b FROM "shop::m.Line"');
  assert.equal(ws.rename('src/m.hdbcds: Line { key or|der', 'head').files['src/v.hdbview'], 'VIEW "v" AS SELECT "head.customer.id" AS a, "customer.id" AS b FROM "shop::m.Line"');
});

test('CDS associations: an unmanaged one gives no column, and a filter or a projection behind it stays with it', () => {
  const line = 'entity Line { key no : Integer; key pos : Integer; };';
  const order = 'entity Order { key no : Integer; lines : association[*] to Line on lines.no = no; };';
  const view = 'view V as select from Order { no, lines[pos > 1], lines[pos > 2].{ pos } };';
  assert.deepEqual(changedLines([line, order, view, 'view W as select from V { no };'], 'li|nes :', 'items'), [
    'entity Order { key no : Integer; items : association[*] to Line on items.no = no; };',
    'view V as select from Order { no, items[pos > 1] as lines, items[pos > 2].{ pos } };',
  ]);
});

const ADDRESS = 'type Address { zip : String(5); city : String(40); };';
const PERSON = 'type Person { name : String(80); home : Address; };';
const EMPLOYEE = 'entity Employee { key id : Integer; who : Person; office { floor : Integer; at : Address; }; };';
/** A procedure that reads `columns` of `table`. */
const reader = (columns: string, table = 'shop::m.Employee'): string => `PROCEDURE "p" () LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT ${columns} FROM "${table}";\nEND;`;
const COLUMNS = '"id", "who.name", "who.home.zip", "office.floor", "office.at.zip"';

test('CDS structures: a rename of an element of a type changes the columns of every entity with the type', () => {
  for (const suffix of ['hdbcds', 'hdbdd']) {
    const cds = `src/m.${suffix}`;
    const ws = new Workspace({ [cds]: model(ADDRESS, PERSON, EMPLOYEE, 'view V as select from Employee { who.home.zip, office.at.zip as z };'), 'src/p.hdbprocedure': reader(COLUMNS) });
    const zip = ws.rename(`${cds}: Address { zi|p`, 'postcode');
    assert.deepEqual(zip.confirm, []);
    assert.equal(zip.files['src/p.hdbprocedure'], reader('"id", "who.name", "who.home.postcode", "office.floor", "office.at.postcode"'), suffix);
    assert.equal(
      zip.files[cds],
      model('type Address { postcode : String(5); city : String(40); };', PERSON, EMPLOYEE, 'view V as select from Employee { who.home.postcode as zip, office.at.postcode as z };'),
      suffix
    );
    assert.equal(ws.rename(`${cds}: ho|me : Address`, 'private').files['src/p.hdbprocedure'], reader('"id", "who.name", "who.private.zip", "office.floor", "office.at.zip"'), suffix);
    assert.equal(ws.rename(`${cds}: Integer; wh|o :`, 'person').files['src/p.hdbprocedure'], reader('"id", "person.name", "person.home.zip", "office.floor", "office.at.zip"'), suffix);
  }
});

test('CDS structures: an inline structure and its elements', () => {
  const ws = new Workspace({ 'src/m.hdbcds': model(ADDRESS, PERSON, EMPLOYEE, 'view V as select from Employee { office.floor, office.at.city as c };'), 'src/p.hdbprocedure': reader(COLUMNS) });
  assert.equal(ws.prepare('src/m.hdbcds: { flo|or :'), 'floor');
  const floor = ws.rename('src/m.hdbcds: { flo|or :', 'level');
  assert.equal(floor.files['src/p.hdbprocedure'], reader('"id", "who.name", "who.home.zip", "office.level", "office.at.zip"'));
  assert.ok(floor.files['src/m.hdbcds'].includes('office { level : Integer; at : Address; }'));
  assert.ok(floor.files['src/m.hdbcds'].includes('{ office.level as floor, office.at.city as c }'));
  const office = ws.rename('src/m.hdbcds: Person; off|ice {', 'desk');
  assert.equal(office.files['src/p.hdbprocedure'], reader('"id", "who.name", "who.home.zip", "desk.floor", "desk.at.zip"'));
  assert.ok(office.files['src/m.hdbcds'].includes('{ desk.floor, desk.at.city as c }'));
  assert.deepEqual(ws.references('src/m.hdbcds: Person; off|ice {'), [
    'src/m.hdbcds:5 office',
    'src/m.hdbcds:6 office',
    'src/m.hdbcds:6 office',
    'src/p.hdbprocedure:3 "office.floor"',
    'src/p.hdbprocedure:3 "office.at.zip"',
  ]);
});

test('CDS structures: types in another file, derived types, type of and table types', () => {
  const ws = new Workspace({
    'src/t.hdbcds': ['namespace shop;', 'context t {', `  ${ADDRESS}`, '  type Site : Address;', '};'].join('\n'),
    'src/m.hdbcds': [
      'namespace shop;',
      'using shop::t.Address as Adr;',
      'using shop::t;',
      'context m {',
      '  table type Row { id : Integer; at : Adr; };',
      '  entity Shop { key id : Integer; at : t.Site; also : type of at; z : type of at.zip; };',
      '};',
    ].join('\n'),
    'src/p.hdbprocedure': 'PROCEDURE "p" (IN r "shop::m.Row") LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT "at.zip" FROM :r;\n  SELECT "at.zip", "also.zip", "z" FROM "shop::m.Shop";\nEND;',
  });
  const { files, confirm } = ws.rename('src/t.hdbcds: { zi|p', 'code');
  assert.deepEqual(confirm, []);
  assert.ok(files['src/m.hdbcds'].includes('z : type of at.code;'));
  assert.equal(files['src/p.hdbprocedure'], 'PROCEDURE "p" (IN r "shop::m.Row") LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT "at.code" FROM :r;\n  SELECT "at.code", "also.code", "z" FROM "shop::m.Shop";\nEND;');
});

test('CDS elements: the new name must be free, the same name elsewhere stays, and some elements have no rename', () => {
  const ws = new Workspace({
    'src/m.hdbcds': model(ADDRESS, PERSON, EMPLOYEE, CUSTOMER, ORDER, 'type List { rows : array of { zip : Integer; }; };', 'view M as select from Customer mixin { orders : association[*] to Order on orders.customer.id = $projection.id; } into { id, orders };'),
    'src/p.hdbprocedure': reader('"who.home.zip"'),
  });
  assert.match(ws.refused('src/m.hdbcds: Integer; custo|mer :', 'no'), /^'no' is already a column of m\.Order in /);
  assert.match(ws.refused('src/m.hdbcds: ho|me : Address', 'name'), /^'name' is already a column of m\.Person in /);
  assert.match(ws.refused('src/m.hdbcds: Integer; at| : Address', 'floor'), /^'office\.floor' is already a column of m\.Employee in /);
  assert.equal(ws.refused('src/m.hdbcds: { flo|or :', 'a.b'), "'a.b' can't contain '.'.");
  assert.match(ws.prepare('src/p.hdbprocedure: "who.home.zi|p"'), /^'who\.home\.zip' stands for an element/);
  assert.equal(ws.prepare('src/m.hdbcds: mixin { ord|ers'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/m.hdbcds: array of { zi|p'), "This element can't be renamed.");
});

test('CDS structures: two types of one name need confirmation', () => {
  const type = (path: string): Record<string, string> => ({ [path]: `namespace shop;\n${ADDRESS}` });
  const ws = new Workspace({
    ...type('a/Address.hdbcds'),
    ...type('b/Address.hdbcds'),
    'src/Shop.hdbcds': 'namespace shop;\nusing shop::Address;\nentity Shop { key id : Integer; at : Address; };',
    'src/p.hdbprocedure': reader('"at.zip"', 'shop::Shop'),
  });
  const { files, confirm } = ws.rename('a/Address.hdbcds: { zi|p', 'code');
  assert.equal(files['src/p.hdbprocedure'], reader('"at.code"', 'shop::Shop'));
  assert.deepEqual(confirm, ['src/p.hdbprocedure:3 Another object of the workspace has this name']);
});

test('CDS entities: calculated elements and series clauses name elements', () => {
  const entity = [
    'entity E { key a : Integer; b : Integer; t : UTCTimestamp; c : Integer = a + power(b, a);',
    'd : Integer generated always as a * 2; e : Integer = cast(b as Integer); n : Integer generated always as identity(start with 1); }',
    'series ( series key (a) period for series (t) not equidistant )',
    'technical configuration { partition by hash (a) partitions 2; };',
  ];
  assert.deepEqual(changedLines(entity, 'E { key a|', 'z'), [
    'entity E { key z : Integer; b : Integer; t : UTCTimestamp; c : Integer = z + power(b, z);',
    'd : Integer generated always as z * 2; e : Integer = cast(b as Integer); n : Integer generated always as identity(start with 1); }',
    'series ( series key (z) period for series (t) not equidistant )',
    'technical configuration { partition by hash (z) partitions 2; };',
  ]);
  assert.deepEqual(changedLines(['entity E { key a : Integer; t : UTCTimestamp; series ( series key (a) period for series (t) ); };'], 'Integer; t| :', 'at'), [
    'entity E { key a : Integer; at : UTCTimestamp; series ( series key (a) period for series (at) ); };',
  ]);
});
