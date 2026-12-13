/**
 * Database objects of the workspace index in XSDS entity calls, and the fields of the entities
 * (`docs/specs/diagnostics/xsjs-language-service.md` §9). Without VS Code; every object is defined in another file.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { findEntityCalls } from '../src/xsjs/entities';
import { entityCompletions, entityTargetAt, type EntityCompletion } from '../src/xsjs/entity-intellisense';
import { scanJsTokens } from '../src/xsjs/js-view';

const FILES: Record<string, string> = {
  'repo/acme/shop/Sales.hdbdd': `namespace acme.shop;
using acme.shop::Partners.Customer;
@Schema: 'SHOP'
context Sales {
  type Change { changedAt : UTCTimestamp; changedBy : String(12); };
  entity Order {
    key id   : Integer;
    net      : Decimal(15, 2);
    history  : Change;
    customer : Association to Customer;
    items    : Association[0..*] to Item on items.orderId = id;
    "gross total" : Decimal(15, 2);
  };
  entity Item { key orderId : Integer; key pos : Integer; product : String(40); };
  context Archive { entity Order { key id : Integer; }; };
  view OpenOrders as select from Order { id, net };
};`,
  'repo/acme/shop/Partners.hdbdd': `namespace acme.shop;
@Schema: 'SHOP'
context Partners { entity Customer { key id : Integer; name : String(80); city : String(40); }; };`,
  'db/src/stock.hdbcds': 'namespace acme.stock; entity Bin { key code : String(4); site : Association to Site; }; entity Site { key id : Integer; };',
  'db/src/nameless.hdbcds': 'entity Loose { key id : Integer; };',
  'db/src/LOG.hdbtable': 'COLUMN TABLE "LOG" ("ID" INTEGER NOT NULL PRIMARY KEY, "Text" NVARCHAR(100), "a.b" INTEGER, "free text" NCLOB)',
  'db/src/audit.hdbtable': 'COLUMN TABLE "AUDIT"."acme.shop::Trail" ("ID" INTEGER, "ACTION" NVARCHAR(20))',
  'db/src/trail.hdbsynonym': '{ "TRAIL": { "target": { "schema": "AUDIT", "object": "acme.shop::Trail" } } }',
  'db/src/V_LOG.hdbview': 'VIEW "V_LOG" AS SELECT "ID" FROM "LOG"',
  'db/src/P.hdbprocedure': 'PROCEDURE "P" () AS BEGIN END',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root: '', path }));

const IMPORT = 'var XSDS = $.import("sap.hana.xs.libs.dbutils", "xsds");\n';
const ENTITIES = `${IMPORT}var Order = XSDS.$importEntity("acme.shop", "Sales.Order");
var Log = XSDS.$defineEntity("my.Log", "\\"LOG\\"");
`;

/** The text without the cursor, which is the last `|`, and the offset of the cursor. */
function cursor(code: string): [string, number] {
  const at = code.lastIndexOf('|');
  return [code.slice(0, at) + code.slice(at + 1), at];
}
const complete = (code: string): EntityCompletion[] => entityCompletions(...cursor(code), INDEX);
const labels = (code: string): string[] => complete(code).map((c) => c.label).sort();
/** `code` after the item `label` at `|` is taken; `replace`: over the text after the cursor. */
function accepted(code: string, label: string, replace = false): string {
  const item = complete(code).find((c) => c.label === label);
  assert.ok(item, `${label} at ${code}: ${labels(code).join(', ')}`);
  const [text] = cursor(code);
  return text.slice(0, item.start) + item.insertText + text.slice(replace ? item.replaceEnd : item.insertEnd);
}
const targetAt = (code: string) => entityTargetAt(...cursor(code), INDEX);
/** The definitions at `|`: file and text. */
const definitions = (code: string): string[] => (targetAt(code)?.locations ?? []).map((l) => `${l.file}: ${FILES[l.file!].slice(l.start, l.end)}`);

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

test('calls: the strings of both functions, after any receiver', () => {
  const read = (code: string) => findEntityCalls(scanJsTokens(code)).map((c) => [c.kind, c.first.value, c.second.value]);
  assert.deepEqual(read('XSDS.$importEntity("a.b", \'C.E\')'), [['import', 'a.b', 'C.E']]);
  assert.deepEqual(read('$.import("sap.hana.xs.libs.dbutils", "xsds").$importEntity("a.b", "C.E", {}, {})'), [['import', 'a.b', 'C.E']]);
  assert.deepEqual(read('$.require("@sap/cds").xsjs(conn).$importEntity("a.b", "C.E")'), [['import', 'a.b', 'C.E']]);
  assert.deepEqual(read('x.$defineEntity("N", "\\"S\\"." +\n  "\\"a::T\\"", {})'), [['define', 'N', '"S"."a::T"']]);
  assert.deepEqual(read('x.$defineEntity("N", \'"\\x53"."T\\u0031"\')'), [['define', 'N', '"S"."T1"']]);
});

test('calls: other arguments, comments and strings are no entity calls', () => {
  for (const code of [
    'x.$importEntity(ns, "E")',
    'x.$importEntity("a", "E" + suffix)',
    'x.$importEntity("a", `E`)',
    'x.$importEntity("a")',
    'cds.$importEntity({ $entity: "a::E" }, done)',
    '// x.$importEntity("a", "E")',
    '\'x.$importEntity("a", "E")\'',
    'x.importEntity("a", "E")',
  ]) {
    assert.deepEqual(findEntityCalls(scanJsTokens(code)), [], code);
  }
});

// ---------------------------------------------------------------------------
// Completion in the strings
// ---------------------------------------------------------------------------

test('$importEntity: the namespaces of the CDS entities', () => {
  assert.deepEqual(labels('XSDS.$importEntity("|")'), ['acme.shop', 'acme.stock']);
  assert.deepEqual(labels("XSDS.$importEntity('acme.sh|', 'x')"), ['acme.shop']);
  assert.deepEqual(labels('XSDS.$importEntity("stock|'), ['acme.stock'], 'a part of the name, an open string');
  assert.deepEqual(labels('XSDS.$importEntity("zzz|")'), []);
  const [shop] = complete('XSDS.$importEntity("acme.sh|")');
  assert.equal(shop.kind, 'namespace');
  assert.equal(shop.detail, 'CDS namespace · 4 entities');
  assert.equal(accepted('XSDS.$importEntity("|")', 'acme.shop'), 'XSDS.$importEntity("acme.shop")');
});

test('$importEntity: the contexts and entities of the namespace', () => {
  const all = ['Partners', 'Partners.Customer', 'Sales', 'Sales.Archive', 'Sales.Archive.Order', 'Sales.Item', 'Sales.Order'];
  assert.deepEqual(labels('XSDS.$importEntity("acme.shop", "|")'), all, 'no view, no type');
  assert.deepEqual(labels('XSDS.$importEntity("acme." + "shop", "|'), all);
  assert.deepEqual(labels('XSDS.$importEntity("acme.shop", "sales.o|")'), ['Sales.Order']);
  assert.deepEqual(labels('XSDS.$importEntity("acme.shop", "order|")'), ['Sales.Archive.Order', 'Sales.Order']);
  assert.deepEqual(labels('XSDS.$importEntity("acme.shop", "Sales.|")'), ['Sales.Archive', 'Sales.Archive.Order', 'Sales.Item', 'Sales.Order'], 'not the context itself');
  assert.deepEqual(labels('XSDS.$importEntity("acme.stock", "|")'), ['Bin', 'Site']);
  for (const other of ['"acme"', '""', 'ns', '"acme.shop" + x']) assert.deepEqual(labels(`XSDS.$importEntity(${other}, "|")`), [], other);
  const order = complete('XSDS.$importEntity("acme.shop", "|")').find((c) => c.label === 'Sales.Order')!;
  assert.match(order.detail, /^table · .* columns · repo\/acme\/shop\/Sales\.hdbdd$/);
  assert.match(order.documentation, /TABLE "acme\.shop::Sales\.Order"/);
  assert.equal(accepted('XSDS.$importEntity("acme.shop", "Sa|")', 'Sales'), 'XSDS.$importEntity("acme.shop", "Sales.")');
});

test('a string is replaced up to the cursor, or whole in replace mode', () => {
  const code = 'XSDS.$importEntity("acme.shop", "Sales.|Item")';
  assert.equal(accepted(code, 'Sales.Order'), 'XSDS.$importEntity("acme.shop", "Sales.OrderItem")');
  assert.equal(accepted(code, 'Sales.Order', true), 'XSDS.$importEntity("acme.shop", "Sales.Order")');
  assert.equal(accepted('XSDS.$importEntity("acme.shop", "Sales.|);', 'Sales.Order', true), 'XSDS.$importEntity("acme.shop", "Sales.Order);', 'no closing quote');
});

test('$defineEntity: tables and views with their schema, quoted for the string', () => {
  assert.deepEqual(labels('XSDS.$defineEntity("N", "|")'), [
    'AUDIT.acme.shop::Trail', 'LOG', 'SHOP.acme.shop::Partners.Customer', 'SHOP.acme.shop::Sales.Archive.Order', 'SHOP.acme.shop::Sales.Item',
    'SHOP.acme.shop::Sales.OpenOrders', 'SHOP.acme.shop::Sales.Order', 'V_LOG', 'acme.stock::Bin', 'acme.stock::Site', 'Loose',
  ].sort());
  assert.equal(accepted('x.$defineEntity("N", "trail|")', 'AUDIT.acme.shop::Trail'), 'x.$defineEntity("N", "\\"AUDIT\\".\\"acme.shop::Trail\\"")');
  assert.equal(accepted("x.$defineEntity('N', '|')", 'AUDIT.acme.shop::Trail'), "x.$defineEntity('N', '\"AUDIT\".\"acme.shop::Trail\"')");
  assert.deepEqual(labels('x.$defineEntity("N", "\\"AUDIT\\".|")'), ['AUDIT.acme.shop::Trail']);
  assert.deepEqual(labels('x.$defineEntity("|", "")'), [], 'the entity name is free');
});

test('joined strings: only the rest of the name is inserted', () => {
  const code = 'x.$defineEntity("N", "\\"SHOP\\"." + "|")';
  assert.equal(labels(code).length, 5);
  assert.equal(accepted(code, 'SHOP.acme.shop::Sales.Item'), 'x.$defineEntity("N", "\\"SHOP\\"." + "\\"acme.shop::Sales.Item\\"")');
  assert.deepEqual(labels('x.$importEntity("acme.shop", "Sales." + "Arch|")'), ['Sales.Archive', 'Sales.Archive.Order']);
});

test('no names in other strings, after the string, in comments and in further arguments', () => {
  for (const code of ['x.$getEntity("|")', 'f("|")', 'x.$importEntity(|"acme.shop", "E")', 'x.$importEntity("acme.shop"|)', '// x.$importEntity("|")', 'x.$importEntity("acme.shop", "E", "|")', 'x.$importEntity(`|`)']) {
    assert.deepEqual(labels(code), [], code);
  }
});

// ---------------------------------------------------------------------------
// Hover and definition of the strings
// ---------------------------------------------------------------------------

test('hover and definition on both strings of $importEntity', () => {
  for (const code of ['x.$importEntity("acme.|shop", "Sales.Order")', 'x.$importEntity("acme.shop", "Sal|es.Order")', 'x.$importEntity("acme." + "shop", "Sales." + "|Order")']) {
    assert.match(targetAt(code)!.markdown, /TABLE "acme\.shop::Sales\.Order"[\s\S]*`repo\/acme\/shop\/Sales\.hdbdd`/, code);
    assert.deepEqual(definitions(code), ['repo/acme/shop/Sales.hdbdd: Order'], code);
  }
  const { start, end } = targetAt('x.$importEntity("acme.shop", "Sal|es.Order")')!;
  assert.equal('x.$importEntity("acme.shop", "Sales.Order")'.slice(start, end), 'Sales.Order');
  assert.deepEqual(definitions('x.$importEntity("acme.shop", "Sales.Open|Orders")'), ['repo/acme/shop/Sales.hdbdd: OpenOrders'], 'a view');
});

test('hover and definition on the table of $defineEntity, also through a synonym', () => {
  assert.deepEqual(definitions('x.$defineEntity("N", "\\"AUDIT\\".\\"acme.shop::Tr|ail\\"")'), ['db/src/audit.hdbtable: "acme.shop::Trail"']);
  assert.deepEqual(definitions('x.$defineEntity("N", "l|og")'), ['db/src/LOG.hdbtable: "LOG"'], 'a name without quotes');
  const synonym = targetAt('x.$defineEntity("N", "TR|AIL")')!;
  assert.match(synonym.markdown, /SYNONYM TRAIL FOR AUDIT\."acme\.shop::Trail"[\s\S]*TABLE "acme\.shop::Trail"/);
  assert.deepEqual(synonym.locations.map((l) => l.file), ['db/src/trail.hdbsynonym', 'db/src/audit.hdbtable']);
});

test('no card for a name that the workspace does not have', () => {
  for (const code of [
    'x.$importEntity("acme.shop", "Sales.Or|ders")',
    'x.$importEntity("acme.shop", "sales.or|der")',
    'x.$importEntity("acme.shop", "Tr|ail")',
    'x.$importEntity("", "Lo|ose")',
    'x.$defineEntity("LO|G", "LOG")',
    'x.$defineEntity("N", "\\"OTHER\\".\\"LO|G\\"")',
    'x.$defineEntity("N", "a.b.LO|G")',
  ]) {
    assert.equal(targetAt(code), undefined, code);
  }
});

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

const ORDER_FIELDS = ['customer', 'history', 'id', 'items', 'net'];

test('fields of the constructor and of every kind of instance', () => {
  for (const code of [
    'Order.|',
    'var o = Order.$get({ id: 1 }); o.|',
    'var o = Order.$find({ net: { $gt: 1 } });\nif (o) { o.| }',
    'var o = new Order({ id: 1 }); o.|',
    'var o = Order.$build({}); var copy = o.$clone(); copy.|',
    'var list = Order.$findAll(); for (var i = 0; i < list.length; i++) { list[i].| }',
    'Order.$get({ id: 1 }).|',
    'new Order({}).|',
    'var o;\no = Order.$get({ id: 1 }) || new Order({});\no.|',
    'var o = Order.$get({ id: 1 })\no.|\nfoo()',
  ]) {
    assert.deepEqual(labels(ENTITIES + code), ORDER_FIELDS, code);
  }
  assert.deepEqual(labels(`function net(id) { return Order.$get({ id: id }).n|; }\n${ENTITIES}`), ['net'], 'a function above the import');
  assert.deepEqual(labels('const Bin = await cds.$importEntity("acme.stock", "Bin"); Bin.|'), ['code', 'site']);
});

test('structures and associations lead on to their fields', () => {
  const order = `${ENTITIES}var o = Order.$get({ id: 1 }); `;
  assert.deepEqual(labels(`${order}o.history.|`), ['changedAt', 'changedBy']);
  assert.deepEqual(labels(`${order}o["history"].|`), ['changedAt', 'changedBy']);
  assert.deepEqual(labels(`${order}o.customer.|`), ['city', 'id', 'name'], 'an entity of another file');
  assert.deepEqual(labels(`${order}var c = o.customer; c.na|`), ['name']);
  assert.deepEqual(labels(`${order}o.items[0].|`), ['orderId', 'pos', 'product']);
  assert.deepEqual(labels(`${order}o.items.|`), [], 'an array');
  assert.deepEqual(labels(`${order}o.customer[0].|`), []);
  assert.deepEqual(labels(`${ENTITIES}Order.items.|`), ['orderId', 'pos', 'product'], 'a reference of a query');
  assert.deepEqual(labels(`${order}o.net.|`), []);
  assert.deepEqual(labels(`${order}o.unknown.|`), []);
});

test('fields of $defineEntity: the columns whose names are identifiers', () => {
  assert.deepEqual(labels(`${ENTITIES}Log.|`), ['ID', 'Text']);
  assert.deepEqual(labels('var T = x.$defineEntity("T", "TRAIL"); T.$get({ ID: 1 }).|'), ['ACTION', 'ID'], 'through a synonym');
});

test('no fields when the options change their names', () => {
  const define = (options: string): string[] => labels(`var L = x.$defineEntity("L", "LOG", {}, ${options}); L.|`);
  assert.deepEqual(define('{ $unmanaged: true }'), ['ID', 'Text']);
  for (const options of ['{ $renameColumns: XSDS.Rename.$lowercase }', '{ "$ignoreColumns": ["ID"] }', 'options']) assert.deepEqual(define(options), [], options);
  assert.deepEqual(labels('var O = x.$importEntity("acme.shop", "Sales.Order", {}, { $renameFields: f }); O.|'), []);
});

test('no fields for other values, methods, comments and strings', () => {
  for (const code of [
    'other.|',
    'Order.$query().|',
    'var all = Order.$findAll(); all.|',
    'var n = Order.$get({ id: 1 }) + 1; n.|',
    'var o = Order.$get({ id: 1 }); o = load(); o.|',
    'a.Order.|',
    '// Order.|',
    '"Order.|"',
    'Order. /* note */ |',
    'var a = b, b = a; a.|',
    'a = a; a.|',
  ]) {
    assert.deepEqual(labels(ENTITIES + code), [], code);
  }
});

test('hover and definition of a field', () => {
  const order = `${ENTITIES}var o = Order.$get({ id: 1 }); `;
  assert.match(targetAt(`${order}o.n|et = 1;`)!.markdown, /Decimal\(15, ?2\)[\s\S]*_Column of "acme\.shop::Sales\.Order"_/);
  assert.deepEqual(definitions(`${order}o.n|et = 1;`), ['repo/acme/shop/Sales.hdbdd: net']);
  assert.match(targetAt(`${order}o.customer.na|me`)!.markdown, /_Column of "acme\.shop::Partners\.Customer"_/);
  assert.deepEqual(definitions(`${order}o.customer.na|me`), ['repo/acme/shop/Partners.hdbdd: name']);
  const customer = targetAt(`${order}o.cust|omer.name`)!;
  assert.match(customer.markdown, /_Association of "acme\.shop::Sales\.Order"_[\s\S]*TABLE "acme\.shop::Partners\.Customer"/);
  assert.match(definitions(`${order}o.cust|omer`)[0], /^repo\/acme\/shop\/Sales\.hdbdd: customer/);
  assert.match(targetAt(`${order}o.hist|ory`)!.markdown, /"history\.changedAt"[\s\S]*_Structure of /);
  assert.equal(targetAt(`${order}o.no|ne`), undefined);
  assert.equal(targetAt(`${order}o.$sa|ve()`), undefined);
});

test('an empty index gives nothing and does not throw', () => {
  const empty = new SchemaIndex();
  for (const code of ['x.$importEntity("|', 'x.$importEntity("a", "|")', 'x.$defineEntity("a", "|")', `${ENTITIES}Order.|`, '(((x.$importEntity("a", "b").|', 'x.$importEntity(|']) {
    assert.deepEqual(entityCompletions(...cursor(code), empty), [], code);
    assert.equal(entityTargetAt(...cursor(code), empty), undefined, code);
  }
});
