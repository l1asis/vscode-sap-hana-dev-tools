/**
 * Find All References and Rename for database objects and for parameters with their callers, over the files of a
 * workspace (`docs/specs/diagnostics/sql-intellisense.md` §8.10).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { mentions, ObjectReferences, type FileNaming, type WorkspaceRename } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`. */
type Files = Record<string, string>;

class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];

  constructor(files: Files) {
    this.files = Object.entries(files).map(([path, text]) => {
      const suffix = path.slice(path.lastIndexOf('.') + 1);
      return { file: `${ROOT}/${path}`, root: ROOT, path, languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
    });
    for (const f of this.files) this.index.set(f.file, extractSchemaContent(f));
  }

  /** The file and the offset of the cursor: `<path>: <text with |>`, where the text without the `|` is in the file. */
  private at(cursor: string): { file: SiteFile; offset: number } {
    const [, path, marked] = /^(\S+): ([^]*)$/.exec(cursor)!;
    const file = this.files.find((f) => f.path === path);
    assert.ok(file, path);
    const start = file.text.indexOf(marked.replace('|', ''));
    assert.ok(start >= 0, cursor);
    return { file, offset: start + marked.indexOf('|') };
  }

  /** `<path>:<line> <text>` of each reference. */
  references(cursor: string, includeDeclaration = true): string[] {
    const { file, offset } = this.at(cursor);
    const references = new ObjectReferences(this.index);
    const target = references.targetAt(file, offset);
    assert.ok(target && !('error' in target), JSON.stringify(target));
    const names = references.namesOf(target);
    const read = this.files.filter((f) => references.filesOf(target).includes(f.file) || mentions(f.text, names));
    return references.references(target, read, includeDeclaration).map((r) => {
      const { path, text } = this.files.find((f) => f.file === r.file)!;
      return `${path}:${text.slice(0, r.start).split('\n').length} ${text.slice(r.start, r.end)}`;
    });
  }

  /** The placeholder of the rename at `cursor`, or the message that refuses it. `indexed: false`: the index is off. */
  prepare(cursor: string, indexed = true): string {
    const { file, offset } = this.at(cursor);
    const references = new ObjectReferences(indexed ? this.index : new SchemaIndex());
    const target = indexed ? references.targetAt(file, offset) : null;
    if (!target) return references.refusalAt(file, offset, indexed);
    if ('error' in target) return target.error;
    const refusal = references.refusal(target);
    if (refusal !== undefined) return refusal;
    const written = file.text.slice(target.range.start, target.range.end);
    assert.equal(written.toUpperCase(), target.placeholder.toUpperCase());
    return target.placeholder;
  }

  private run(cursor: string, name: string, naming?: FileNaming): WorkspaceRename | { readonly error: string } {
    const { file, offset } = this.at(cursor);
    const references = new ObjectReferences(this.index);
    const target = references.targetAt(file, offset);
    assert.ok(target && !('error' in target), JSON.stringify(target));
    const names = references.namesOf(target);
    return references.rename(
      target,
      this.files.filter((f) => references.filesOf(target).includes(f.file) || mentions(f.text, names)),
      name,
      naming
    );
  }

  /** The notification of the flowgraphs that keep the old name, or `undefined`. */
  flowgraphNote(cursor: string): string | undefined {
    const { file, offset } = this.at(cursor);
    const references = new ObjectReferences(this.index);
    const target = references.targetAt(file, offset);
    assert.ok(target && 'objects' in target);
    const names = references.namesOf(target);
    return references.flowgraphNote(
      target.objects.map((object) => ({ object })),
      this.files.filter((f) => mentions(f.text, names))
    );
  }

  refused(cursor: string, name: string, naming?: FileNaming): string {
    const result = this.run(cursor, name, naming);
    assert.ok('error' in result, JSON.stringify(result));
    return result.error;
  }

  /** The changed files after the rename, by their new path, and `<path>:<line> <label>` of the edits to confirm. */
  rename(cursor: string, name: string, naming?: FileNaming): { files: Files; confirm: string[] } {
    const result = this.run(cursor, name, naming);
    assert.ok('edits' in result, JSON.stringify(result));
    const files: Files = {};
    const confirm: string[] = [];
    for (const { file, path, text } of this.files) {
      const edits = result.edits.filter((e) => e.file === file).sort((a, b) => b.start - a.start);
      const moved = result.files.find((r) => r.file === file);
      if (edits.length === 0 && !moved) continue;
      let out = text;
      edits.forEach((e, i) => {
        assert.ok(i === 0 || e.end <= edits[i - 1].start, 'the edits do not overlap');
        out = out.slice(0, e.start) + e.newText + out.slice(e.end);
        if (e.confirmation !== undefined) confirm.unshift(`${path}:${text.slice(0, e.start).split('\n').length} ${e.confirmation}`);
      });
      files[moved ? path.replace(/[^/]*(\.[^.]*)$/, `${moved.base}$1`) : path] = out;
    }
    return { files, confirm };
  }
}

/** The file `path` after the rename of the object that `definition` defines in `def.<suffix>`, without confirmations. */
function renamedIn(definition: [string, string], cursor: string, name: string, path: string, text: string): string | undefined {
  const { files, confirm } = new Workspace({ [definition[0]]: definition[1], [path]: text }).rename(`${definition[0]}: ${cursor}`, name);
  assert.deepEqual(confirm, []);
  return files[path];
}

const ORDERS: [string, string] = ['src/def.hdbtable', 'COLUMN TABLE orders (id INTEGER, status NVARCHAR(10))'];
const orders = (path: string, text: string): string | undefined => renamedIn(ORDERS, 'TABLE ord|ers', 'sales', path, text);

// ---------------------------------------------------------------------------
// SQL
// ---------------------------------------------------------------------------

test('a table: the definition, its references in every position, and nothing else', () => {
  assert.equal(
    orders(
      'a.sql',
      [
        'SELECT orders.id, o.orders, orders.* FROM orders, customers o JOIN "ORDERS" AS x ON orders.id = x.id WHERE orders.status = 1;',
        'INSERT INTO orders (id) VALUES (1); UPDATE Orders SET id = 2; DELETE FROM orders WHERE orders.id = 1; UPSERT orders VALUES (1) WITH PRIMARY KEY;',
        'MERGE INTO orders USING s ON orders.id = s.id WHEN MATCHED THEN UPDATE SET orders.id = 1;',
        'DROP TABLE orders; DROP TABLE IF EXISTS orders; ALTER TABLE orders ADD (a INT); TRUNCATE TABLE orders; RENAME TABLE orders TO b;',
        "COMMENT ON TABLE orders IS 'x'; COMMENT ON COLUMN orders.id IS 'x'; GRANT SELECT ON orders TO u; CREATE INDEX i ON orders (id);",
        'SELECT orders FROM t orders WHERE orders.id = 1; SELECT status AS orders FROM t; -- orders',
      ].join('\n')
    ),
    [
      'SELECT sales.id, o.orders, sales.* FROM sales, customers o JOIN "SALES" AS x ON sales.id = x.id WHERE sales.status = 1;',
      'INSERT INTO sales (id) VALUES (1); UPDATE sales SET id = 2; DELETE FROM sales WHERE sales.id = 1; UPSERT sales VALUES (1) WITH PRIMARY KEY;',
      'MERGE INTO sales USING s ON sales.id = s.id WHEN MATCHED THEN UPDATE SET sales.id = 1;',
      'DROP TABLE sales; DROP TABLE IF EXISTS sales; ALTER TABLE sales ADD (a INT); TRUNCATE TABLE sales; RENAME TABLE sales TO b;',
      "COMMENT ON TABLE sales IS 'x'; COMMENT ON COLUMN sales.id IS 'x'; GRANT SELECT ON sales TO u; CREATE INDEX i ON sales (id);",
      'SELECT orders FROM t orders WHERE orders.id = 1; SELECT status AS orders FROM t; -- orders',
    ].join('\n')
  );
});

test('HDI artifacts name a table in their own clauses', () => {
  const cases: Files = {
    'i.hdbindex': 'INDEX i ON orders (id)',
    'f.hdbfulltextindex': 'FULLTEXT INDEX f ON orders (status) ASYNC',
    'c.hdbconstraint': 'CONSTRAINT c ON items FOREIGN KEY (o) REFERENCES orders (id)',
    't.hdbtrigger': 'TRIGGER t AFTER INSERT ON orders REFERENCING NEW ROW n FOR EACH ROW BEGIN INSERT INTO log VALUES (:n.id); END',
    'v.hdbview': 'VIEW v AS SELECT orders.id FROM orders WITH ASSOCIATIONS (JOIN items AS i ON orders.id = i.o)',
    't.hdbtable': 'COLUMN TABLE t (id INTEGER) WITH ASSOCIATIONS (MANY TO ONE JOIN items AS i ON i.o = id, MANY TO ONE JOIN orders AS o ON o.id = id)',
    's.hdbstructuredprivilege': 'STRUCTURED PRIVILEGE s FOR SELECT ON orders WHERE id = 1',
    'h.hdbsystemversioning': 'SYSTEM VERSIONING h ON orders (a, b) HISTORY TABLE orders NOT VALIDATED',
    'p.hdbprojectionview': 'PROJECTION VIEW p AS SELECT id FROM orders',
  };
  for (const [path, text] of Object.entries(cases)) assert.equal(orders(path, text), text.replace(/orders/g, 'sales'), path);
});

test('a cardinality of an association list is no reference to a table of that name', () => {
  const ws = new Workspace({
    'db/many.hdbtable': 'COLUMN TABLE many (id INTEGER)',
    'db/t.hdbtable': 'COLUMN TABLE t (id INTEGER) WITH ASSOCIATIONS (\n  MANY TO ONE JOIN items AS i ON i.o = id,\n  MANY TO ONE JOIN many AS m ON m.id = id,\n  MANY TO ONE JOIN items AS j ON j.p = id\n)',
  });
  assert.deepEqual(ws.references('db/many.hdbtable: TABLE ma|ny', false), ['db/t.hdbtable:3 many']);
});

test('a routine body: statements, types of variables, and no local symbol of the same name', () => {
  const text = (name: string): string =>
    [
      `PROCEDURE p (IN it ${name}, OUT et TABLE LIKE ${name}) AS BEGIN`,
      `  DECLARE a LIKE ${name}.status;`,
      `  DECLARE lt TABLE LIKE ${name};`,
      `  lt = SELECT * FROM ${name} WHERE ${name}.id = 1;`,
      `  et = SELECT * FROM :lt;`,
      'END',
    ].join('\n');
  assert.equal(orders('p.hdbprocedure', text('orders')), text('sales'));
  // a table variable of the name
  const local = 'PROCEDURE p AS BEGIN\n  orders = SELECT * FROM orders;\n  SELECT * FROM :orders;\nEND';
  assert.equal(orders('p.hdbprocedure', local), 'PROCEDURE p AS BEGIN\n  orders = SELECT * FROM sales;\n  SELECT * FROM :orders;\nEND');
});

test('a `WITH` query of the name is no reference, the table in its own query is one', () => {
  assert.equal(
    orders('a.sql', 'WITH orders AS (SELECT * FROM orders) SELECT * FROM orders'),
    'WITH orders AS (SELECT * FROM sales) SELECT * FROM orders'
  );
});

test('quoted, namespaced and schema-qualified names keep their form', () => {
  const ws = new Workspace({
    'src/def.hdbtable': 'COLUMN TABLE "app.db::Orders" (id INTEGER)',
    'src/q.sql': 'SELECT "app.db::Orders"."ID" FROM "app.db::Orders"; SELECT * FROM "other::Orders"; SELECT * FROM "Orders"; SELECT * FROM "S"."app.db::Orders"',
  });
  assert.deepEqual(ws.rename('src/def.hdbtable: "app.db::Ord|ers"', 'Sales "x"').files, {
    'src/def.hdbtable': 'COLUMN TABLE "app.db::Sales ""x""" (id INTEGER)',
    'src/q.sql':
      'SELECT "app.db::Sales ""x"""."ID" FROM "app.db::Sales ""x"""; SELECT * FROM "other::Orders"; SELECT * FROM "Orders"; SELECT * FROM "S"."app.db::Orders"',
  });
  const xsc = new Workspace({
    'src/P_LOAD.hdbprocedure': 'PROCEDURE "SALES"."app::P_LOAD" () AS BEGIN END',
    'src/q.sql': 'CALL "SALES"."app::P_LOAD"(); CALL "app::P_LOAD"(); CALL "HR"."app::P_LOAD"(); GRANT EXECUTE ON "SALES"."app::P_LOAD" TO u; DROP PROCEDURE "SALES"."app::P_LOAD"',
  });
  assert.deepEqual(xsc.rename('src/q.sql: CALL "SALES"."app::P_|LOAD"', 'P_RUN').files, {
    'src/P_RUN.hdbprocedure': 'PROCEDURE "SALES"."app::P_RUN" () AS BEGIN END',
    'src/q.sql': 'CALL "SALES"."app::P_RUN"(); CALL "app::P_RUN"(); CALL "HR"."app::P_LOAD"(); GRANT EXECUTE ON "SALES"."app::P_RUN" TO u; DROP PROCEDURE "SALES"."app::P_RUN"',
  });
});

test('the new name is read as the name under the cursor is written', () => {
  const files = { 'src/def.hdbtable': 'COLUMN TABLE "ORDERS" (id INTEGER)', 'src/q.sql': 'SELECT orders.id FROM orders' };
  // undelimited: upper-cased in quotes, as typed elsewhere
  assert.deepEqual(new Workspace(files).rename('src/q.sql: FROM ord|ers', 'order_head').files, {
    'src/def.hdbtable': 'COLUMN TABLE "ORDER_HEAD" (id INTEGER)',
    'src/q.sql': 'SELECT order_head.id FROM order_head',
  });
  // delimited: the name as it stands
  assert.deepEqual(new Workspace(files).rename('src/def.hdbtable: "ORD|ERS"', 'order_head').files, {
    'src/def.hdbtable': 'COLUMN TABLE "order_head" (id INTEGER)',
    'src/q.sql': 'SELECT "order_head".id FROM "order_head"',
  });
  assert.equal(new Workspace(files).rename('src/q.sql: FROM ord|ers', '"Order Head"').files['src/q.sql'], 'SELECT "Order Head".id FROM "Order Head"');
  // a reserved word needs quotes
  assert.equal(new Workspace(files).rename('src/def.hdbtable: "ORD|ERS"', 'ORDER').files['src/q.sql'], 'SELECT "ORDER".id FROM "ORDER"');
  assert.match(new Workspace(files).refused('src/q.sql: FROM ord|ers', 'order'), /is not a valid SQLScript identifier/);
  assert.match(new Workspace(files).refused('src/q.sql: FROM ord|ers', 'a b'), /is not a valid SQLScript identifier/);
});

test('an undelimited name with a namespace', () => {
  const files = { 'src/def.hdbtable': 'COLUMN TABLE app::orders (id INTEGER)', 'src/q.sql': 'SELECT * FROM app::orders; SELECT * FROM "APP::ORDERS"' };
  assert.deepEqual(new Workspace(files).rename('src/q.sql: FROM app::ord|ers', 'sales').files, {
    'src/def.hdbtable': 'COLUMN TABLE app::sales (id INTEGER)',
    'src/q.sql': 'SELECT * FROM app::sales; SELECT * FROM "APP::SALES"',
  });
  assert.equal(new Workspace(files).rename('src/q.sql: FROM app::ord|ers', '"Sales"').files['src/def.hdbtable'], 'COLUMN TABLE "APP::Sales" (id INTEGER)');
});

test('routines, table functions, libraries, sequences and table types', () => {
  const f = (name: string): Files => ({
    'def.hdbfunction': `FUNCTION ${name} (IN a INT) RETURNS r INT AS BEGIN r = :a; END`,
    'q.hdbprocedure': `PROCEDURE q AS BEGIN\n  DECLARE v INT = ${name}(1);\n  v = ${name}(:v) + s.${name}(2);\n  SELECT ${name}(a), net FROM t WHERE ${name}(a) > 1;\nEND`,
  });
  const fixed = f('net');
  const want = f('gross');
  want['q.hdbprocedure'] = want['q.hdbprocedure'].replace('s.gross', 's.net');
  assert.deepEqual(new Workspace(fixed).rename('def.hdbfunction: FUNCTION ne|t', 'gross').files, want);

  const tf = (name: string): Files => ({
    'def.hdbtablefunction': `FUNCTION "a::${name}" () RETURNS TABLE (x INT) AS BEGIN RETURN SELECT 1 AS x FROM dummy; END`,
    'q.sql': `SELECT * FROM "a::${name}"() AS t`,
  });
  assert.deepEqual(new Workspace(tf('tf')).rename('q.sql: "a::t|f"', 'tg').files, tf('tg'));

  const lib = (name: string): Files => ({
    'def.hdblibrary': `LIBRARY "a::${name}" AS BEGIN PUBLIC PROCEDURE run (IN n INT) AS BEGIN END; END`,
    'q.hdbprocedure': `PROCEDURE q AS BEGIN\n  USING "a::${name}" AS util;\n  CALL util:run(1);\n  CALL "a::${name}":run(1);\nEND`,
  });
  assert.deepEqual(new Workspace(lib('util')).rename('def.hdblibrary: "a::ut|il"', 'tools').files, lib('tools'));

  const seq = (name: string): Files => ({ 'def.hdbsequence': `SEQUENCE ${name}`, 'q.sql': `SELECT ${name}.NEXTVAL FROM dummy; DROP SEQUENCE ${name}` });
  assert.deepEqual(new Workspace(seq('sq')).rename('q.sql: SELECT s|q', 'sr').files, seq('sr'));

  const tt = (name: string): Files => ({
    'def.hdbtabletype': `TYPE "a::${name}" AS TABLE (x INT)`,
    'q.hdbfunction': `FUNCTION q (IN a "a::${name}") RETURNS "a::${name}" AS BEGIN RETURN SELECT * FROM :a; END`,
    'r.hdbprocedure': `PROCEDURE r (IN a "a::${name}") LANGUAGE RLANG AS BEGIN x <- 1 END`,
  });
  assert.deepEqual(new Workspace(tt('tt')).rename('def.hdbtabletype: "a::t|t"', 'tu').files, tt('tu'));
});

// ---------------------------------------------------------------------------
// Classic, CDS, JSON and XML files
// ---------------------------------------------------------------------------

test('a Classic object named by its file: the file name and the references', () => {
  const ws = new Workspace({
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
    'demo/sales/V.hdbview': 'schema = "S";\nquery = "SELECT \\"demo.sales::ORDERS\\".\\"ID\\" FROM \\"S\\".\\"demo.sales::ORDERS\\"";\ndepends_on = ["demo.sales::ORDERS", "demo.hr::ORDERS"];',
    'demo/sales/SEQ.hdbsequence': 'schema = "S";\nreset_by = "SELECT MAX(ID) FROM \\"demo.sales::ORDERS\\"";\ndepends_on_table = "demo.sales::ORDERS";',
    'demo/R.hdbrole':
      'role demo::R {\n  catalog sql object "S"."demo.sales::ORDERS": SELECT;\n  sql object demo.sales:ORDERS.hdbtable, demo.hr:ORDERS.hdbtable, demo.sales:ORDERS.hdbview: SELECT;\n}',
  });
  const { files, confirm } = ws.rename('demo/sales/V.hdbview: FROM \\"S\\".\\"demo.sales::OR|DERS', 'SALES');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files, {
    'demo/sales/SALES.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
    'demo/sales/V.hdbview': 'schema = "S";\nquery = "SELECT \\"demo.sales::SALES\\".\\"ID\\" FROM \\"S\\".\\"demo.sales::SALES\\"";\ndepends_on = ["demo.sales::SALES", "demo.hr::ORDERS"];',
    'demo/sales/SEQ.hdbsequence': 'schema = "S";\nreset_by = "SELECT MAX(ID) FROM \\"demo.sales::SALES\\"";\ndepends_on_table = "demo.sales::SALES";',
    'demo/R.hdbrole':
      'role demo::R {\n  catalog sql object "S"."demo.sales::SALES": SELECT;\n  sql object demo.sales:SALES.hdbtable, demo.hr:ORDERS.hdbtable, demo.sales:ORDERS.hdbview: SELECT;\n}',
  });
  // a name that needs escapes in the value
  assert.match(ws.rename('demo/sales/V.hdbview: FROM \\"S\\".\\"demo.sales::OR|DERS', 'a b').files['demo/sales/V.hdbview'], /depends_on = \["demo\.sales::a b"/);
  assert.equal(ws.references('demo/sales/V.hdbview: ["demo.sales::OR|DERS"')[0], 'demo/sales/ORDERS.hdbtable:1 ');
});

const CDS = [
  'namespace app;',
  'context db {',
  '  type Amount : Decimal(10, 2);',
  '  entity Order { key id : Integer; item : Association to Item; total : Amount; };',
  '  entity Item { key id : Integer; order : Association[1] to db.Order { id }; again : type of Order.id; };',
  '  view Open as select from Order { Order.id, Order.item.id as i } where Order.id > 1;',
  '  view Renamed as select from Order as o join Item on o.id = Item.id { o.id };',
  '};',
].join('\n');

test('a CDS entity: the last step in CDS files, and in SQL', () => {
  const ws = new Workspace({
    'src/model.hdbcds': CDS,
    'src/use.hdbcds': 'namespace app;\nusing app::db.Order;\nusing app::db as d;\nusing app::db.Order as Renamed;\nview V as select from Order { Order.id };\nview W as select from d.Order { id };\nview X as select from Renamed { Renamed.id };',
    'src/q.sql': 'SELECT "app::db.Order"."id" FROM "app::db.Order"; SELECT * FROM "app::db.Item"',
  });
  const { files, confirm } = ws.rename('src/model.hdbcds: entity Or|der', 'Head');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files, {
    'src/model.hdbcds': CDS.replace(/\bOrder\b/g, 'Head'),
    'src/use.hdbcds': 'namespace app;\nusing app::db.Head;\nusing app::db as d;\nusing app::db.Head as Renamed;\nview V as select from Head { Head.id };\nview W as select from d.Head { id };\nview X as select from Renamed { Renamed.id };',
    'src/q.sql': 'SELECT "app::db.Head"."id" FROM "app::db.Head"; SELECT * FROM "app::db.Item"',
  });
  // from SQL the same; a name that is no CDS identifier takes quotes
  assert.equal(ws.prepare('src/q.sql: FROM "app::db.Or|der"'), 'Order');
  assert.match(ws.rename('src/q.sql: FROM "app::db.Or|der"', 'Order Head').files['src/use.hdbcds'], /using app::db\."Order Head";/);
  assert.equal(ws.refused('src/q.sql: FROM "app::db.Or|der"', 'a.b'), "'a.b' can't contain '.'.");
  // an alias of `using` stays: it is a reference without an edit
  assert.ok(ws.references('src/model.hdbcds: entity Or|der').includes('src/use.hdbcds:7 Renamed'));
});

test('a CDS file is renamed with its outermost definition; a SQL table in CDS', () => {
  const ws = new Workspace({ 'src/Order.hdbdd': 'namespace app;\n@Schema: \'S\'\nentity Order { key id : Integer; };', 'q.sql': 'SELECT * FROM "S"."app::Order"' });
  assert.deepEqual(Object.keys(ws.rename('q.sql: "app::Or|der"', 'Head').files), ['src/Head.hdbdd', 'q.sql']);
  assert.equal(
    renamedIn(['def.hdbtable', 'COLUMN TABLE "app::ORDERS" (id INTEGER)'], '"app::ORD|ERS"', 'SALES', 'v.hdbcds', 'namespace x;\nusing app::ORDERS as o;\nusing app::ORDERS;\nview V as select from ORDERS { ORDERS.id };'),
    'namespace x;\nusing app::SALES as o;\nusing app::SALES;\nview V as select from SALES { SALES.id };'
  );
});

test('synonyms, their configurations and targets', () => {
  const ws = new Workspace({
    'def.hdbtable': 'COLUMN TABLE "a::T" (id INTEGER)',
    's.hdbsynonym': '{ "a::S": { "target": { "object": "a::T" } }, "a::R": { "target": { "object": "a::T", "database": "D" } } }',
    's.hdbsynonymconfig': '{ "a::S": { "target": { "object": "a::T" } } }',
    'p.hdbpublicsynonym': '{ "a::P": { "target": { "object": "a::T" } } }',
    'q.sql': 'SELECT * FROM "a::S"',
  });
  assert.deepEqual(ws.rename('def.hdbtable: "a::|T"', 'U\\V').files, {
    'def.hdbtable': 'COLUMN TABLE "a::U\\V" (id INTEGER)',
    's.hdbsynonym': '{ "a::S": { "target": { "object": "a::U\\\\V" } }, "a::R": { "target": { "object": "a::T", "database": "D" } } }',
    's.hdbsynonymconfig': '{ "a::S": { "target": { "object": "a::U\\\\V" } } }',
    'p.hdbpublicsynonym': '{ "a::P": { "target": { "object": "a::U\\\\V" } } }',
  });
  // the synonym itself: not its target
  assert.deepEqual(ws.rename('q.sql: "a::|S"', 'N').files, {
    's.hdbsynonym': '{ "a::N": { "target": { "object": "a::T" } }, "a::R": { "target": { "object": "a::T", "database": "D" } } }',
    's.hdbsynonymconfig': '{ "a::N": { "target": { "object": "a::T" } } }',
    'q.sql': 'SELECT * FROM "a::N"',
  });
});

test('keys of virtual table and projection view configurations', () => {
  assert.equal(renamedIn(['def.hdbvirtualtable', 'VIRTUAL TABLE "a::VT" AT "R"."D"."S"."T"'], '"a::V|T"', 'W', 'c.hdbvirtualtableconfig', '{ "a::VT": { "target": { "remote": "R", "object": "a::VT" } } }'), '{ "a::W": { "target": { "remote": "R", "object": "a::VT" } } }');
  assert.equal(renamedIn(['def.hdbprojectionview', 'PROJECTION VIEW "a::PV" AS SELECT id FROM t'], '"a::P|V"', 'W', 'c.hdbprojectionviewconfig', '{ "a::PV": { "target": { "object": "T" } } }'), '{ "a::W": { "target": { "object": "T" } } }');
});

test('roles and grants', () => {
  assert.equal(
    orders('r.hdbrole', '{ "role": { "name": "ORDERS", "object_privileges": [{ "name": "ORDERS", "type": "TABLE" }, { "name": "ORDERS", "pattern_mode": "include" }], "schema_privileges": [{ "reference": "ORDERS" }] } }'),
    '{ "role": { "name": "ORDERS", "object_privileges": [{ "name": "SALES", "type": "TABLE" }, { "name": "ORDERS", "pattern_mode": "include" }], "schema_privileges": [{ "reference": "ORDERS" }] } }'
  );
  const grants = '{ "g": { "object_owner": { "object_privileges": [{ "name": "T" }, { "schema": "S", "name": "T" }, { "schema": "X", "name": "T" }] } } }';
  const ws = new Workspace({ 'def.sql': 'CREATE TABLE "S"."T" (id INT);', 'g.hdbgrants': grants });
  const { files, confirm } = ws.rename('def.sql: "S"."|T"', 'U');
  assert.equal(files['g.hdbgrants'], '{ "g": { "object_owner": { "object_privileges": [{ "name": "U" }, { "schema": "S", "name": "U" }, { "schema": "X", "name": "T" }] } } }');
  assert.deepEqual(confirm, ['g.hdbgrants:1 The schema comes from the grantor service']);
});

test('calculation views: their data sources change', () => {
  const view = (name: string): string =>
    `<Calculation:scenario id="a::CV"><dataSources><DataSource id="T"><resourceUri>a::${name}</resourceUri></DataSource><DataSource id="O"><columnObject columnObjectName="a::${name}"/></DataSource></dataSources></Calculation:scenario>`;
  const ws = new Workspace({ 'def.hdbtable': 'COLUMN TABLE "a::T" (id INTEGER)', 'CV.hdbcalculationview': view('T'), 'q.sql': 'SELECT * FROM "a::CV"' });
  assert.equal(ws.rename('def.hdbtable: "a::|T"', 'U&V').files['CV.hdbcalculationview'], view('U&amp;V'));
  assert.equal(ws.prepare('q.sql: "a::C|V"'), 'CV');
  assert.deepEqual(ws.references('q.sql: "a::C|V"', false), ['q.sql:1 "a::CV"']);
});

/** A star join `a::CV` over the dimension views `uris`, whose join columns have the names of objects too. */
const starJoin = (...uris: readonly string[]): string =>
  `<Calculation:scenario id="a::CV"><logicalModel id="P">\n<sharedDimensions>${uris
    .map((uri) => `\n<logicalJoin associatedObjectUri=${uri}><attributes><attributeRef>S$local</attributeRef></attributes><associatedAttributeNames><attributeName>S</attributeName></associatedAttributeNames><associatedAttributeFeatures><attributeReference alias="S" attributeName="D"/></associatedAttributeFeatures></logicalJoin>`)
    .join('')}</sharedDimensions></logicalModel></Calculation:scenario>`;

test('star joins: the references of a dimension view, and the rename of a synonym that names one', () => {
  const dimension = (id: string): string => `<Calculation:scenario id="${id}"><dataSources/></Calculation:scenario>`;
  const synonym = (name: string): string => `{ "a::${name}": { "target": { "object": "a::D" } } }`;
  const uses = (name: string): string => starJoin('"a::D"', `"a::${name}"`, `' a::${name} '`, '"b::S"', '"a::S1"', '"/a/calculationviews/S"', '"a::D"');
  const ws = new Workspace({ 'D.hdbcalculationview': dimension('a::D'), 'def.hdbsynonym': synonym('S'), 'CV.hdbcalculationview': uses('S') });
  assert.deepEqual(ws.references('D.hdbcalculationview: "a::|D"'), ['D.hdbcalculationview:1 a::D', 'def.hdbsynonym:1 "a::D"', 'CV.hdbcalculationview:3 a::D', 'CV.hdbcalculationview:9 a::D']);
  assert.deepEqual(ws.references('CV.hdbcalculationview: "a::|S"', false), ['CV.hdbcalculationview:4 a::S', 'CV.hdbcalculationview:5 a::S']);
  // the namespace, the quotes, the spaces and the columns of the element stay
  for (const cursor of ['def.hdbsynonym: "a::|S"', 'CV.hdbcalculationview: "a::|S"']) {
    const { files, confirm } = ws.rename(cursor, 'U&V');
    assert.deepEqual(files, { 'def.hdbsynonym': synonym('U&V'), 'CV.hdbcalculationview': uses('U&amp;V') });
    assert.deepEqual(confirm, []);
  }
  assert.deepEqual(ws.rename('CV.hdbcalculationview: "a::|D"', 'E').files, {
    'E.hdbcalculationview': dimension('a::E'),
    'def.hdbsynonym': '{ "a::S": { "target": { "object": "a::E" } } }',
    'CV.hdbcalculationview': uses('S').replace(/a::D/g, 'a::E'),
  });
  assert.equal(ws.prepare('CV.hdbcalculationview: "b::|S"'), "No file of the workspace defines 'S'.");
});

// ---------------------------------------------------------------------------
// References that only may be the object
// ---------------------------------------------------------------------------

test('a name that another object has, too, needs confirmation', () => {
  const ws = new Workspace({
    'a/ORDERS.hdbtable': 'COLUMN TABLE orders (id INTEGER, parent INTEGER, FOREIGN KEY (parent) REFERENCES orders (id))',
    'b/ORDERS.hdbtable': 'COLUMN TABLE orders (id INTEGER)',
    'q.sql': 'SELECT * FROM orders',
  });
  const { files, confirm } = ws.rename('a/ORDERS.hdbtable: TABLE ord|ers', 'sales');
  assert.deepEqual(files, {
    'a/SALES.hdbtable': 'COLUMN TABLE sales (id INTEGER, parent INTEGER, FOREIGN KEY (parent) REFERENCES sales (id))',
    'q.sql': 'SELECT * FROM sales',
  });
  assert.deepEqual(confirm, ['q.sql:1 Another object of the workspace has this name']);
  assert.equal(ws.prepare('q.sql: FROM ord|ers'), "'ORDERS' may be one of several objects: a/ORDERS.hdbtable, b/ORDERS.hdbtable. Rename it where it is defined.");
  assert.deepEqual(ws.references('q.sql: FROM ord|ers'), ['a/ORDERS.hdbtable:1 orders', 'a/ORDERS.hdbtable:1 orders', 'b/ORDERS.hdbtable:1 orders', 'q.sql:1 orders']);
});

test('a script with a copy of the object', () => {
  const ws = new Workspace({
    'def.hdbtable': 'COLUMN TABLE orders (id INTEGER)',
    'copy.sql': 'CREATE TABLE orders (id INT);\nINSERT INTO orders VALUES (1);',
    'use.sql': 'SELECT * FROM orders',
  });
  assert.deepEqual(ws.rename('def.hdbtable: TABLE ord|ers', 'sales').confirm, [
    "copy.sql:1 This script creates its own 'ORDERS'",
    "copy.sql:2 This script creates its own 'ORDERS'",
  ]);
  // the object of the script is meant only there
  const own = ws.rename('copy.sql: INTO ord|ers', 'sales');
  assert.deepEqual(own, { files: { 'copy.sql': 'CREATE TABLE sales (id INT);\nINSERT INTO sales VALUES (1);' }, confirm: [] });
});

test('dynamic SQL', () => {
  const ws = new Workspace({
    'def.hdbtable': 'COLUMN TABLE "a::ORDERS" (id INTEGER)',
    'p.hdbprocedure': [
      'PROCEDURE p AS BEGIN',
      `  EXEC 'SELECT ''x'' FROM "a::ORDERS"';`,
      `  EXECUTE IMMEDIATE 'DELETE ' || 'FROM "a::OR' || 'DERS" WHERE id = ' || :x;`,
      `  lv = 'INSERT INTO "a::ORDERS" VALUES (1)';`,
      `  lv = 'a::ORDERS';`,
      `  lv = 'taken from orders';`,
      'END',
    ].join('\n'),
  });
  const { files, confirm } = ws.rename('def.hdbtable: "a::ORD|ERS"', "It's");
  assert.deepEqual(confirm, ['p.hdbprocedure:2 Dynamic SQL string', 'p.hdbprocedure:3 Dynamic SQL string', 'p.hdbprocedure:4 Dynamic SQL string']);
  assert.deepEqual(files['p.hdbprocedure'].split('\n').slice(1, 6), [
    `  EXEC 'SELECT ''x'' FROM "a::It''s"';`,
    `  EXECUTE IMMEDIATE 'DELETE ' || 'FROM "a::It''s" WHERE id = ' || :x;`,
    `  lv = 'INSERT INTO "a::It''s" VALUES (1)';`,
    `  lv = 'a::ORDERS';`,
    `  lv = 'taken from orders';`,
  ]);
  assert.equal(ws.references('def.hdbtable: "a::ORD|ERS"', false).length, 3);
});

test('a name in a position that is not certain is edited with confirmation, and is no reference', () => {
  const ws = new Workspace({ 'def.hdbtable': 'COLUMN TABLE orders (id INTEGER)', 'q.sql': 'LOAD orders ALL;' });
  assert.deepEqual(ws.rename('def.hdbtable: TABLE ord|ers', 'sales'), {
    files: { 'def.hdbtable': 'COLUMN TABLE sales (id INTEGER)', 'q.sql': 'LOAD sales ALL;' },
    confirm: ['q.sql:1 May be another element with the same name'],
  });
  assert.deepEqual(ws.references('def.hdbtable: TABLE ord|ers', false), []);
});

// ---------------------------------------------------------------------------
// Refusals and file names
// ---------------------------------------------------------------------------

test('names without an object, and new names that are refused', () => {
  const ws = new Workspace({
    'src/ORDERS.hdbtable': 'COLUMN TABLE "a::ORDERS" (id INTEGER)',
    'src/ITEMS.hdbtable': 'COLUMN TABLE "a::ITEMS" (id INTEGER)',
    'q.sql': 'SELECT x.id FROM "a::ORDERS" x; SELECT * FROM missing;',
  });
  const at = 'q.sql: "a::ORD|ERS"';
  assert.equal(ws.prepare('q.sql: FROM mis|sing'), "No file of the workspace defines 'MISSING'.");
  assert.equal(ws.prepare('q.sql: SEL|ECT'), "This element can't be renamed.");
  assert.equal(ws.prepare('q.sql: x.i|d'), 'id');
  assert.equal(ws.refused(at, 'b::X'), "'b::X' can't contain '::'.");
  assert.equal(ws.refused(at, ' '), 'The new name is empty.');
  assert.equal(ws.refused(at, 'ITEMS'), "'ITEMS' is already defined in src/ITEMS.hdbtable.");
  assert.equal(ws.refused(at, 'a/b'), "'a/b' can't be a file name, and src/ORDERS.hdbtable is named after the object.");
  assert.deepEqual(ws.rename(at, 'ORDERS'), { files: ws.rename(at, 'ORDERS').files, confirm: [] });
});

const ELEMENT = "This element can't be renamed.";

test('a Classic table opens the rename on its columns and refuses it on its properties [XSC]', () => {
  const ws = new Workspace({
    'db/ORDERS.hdbtable': [
      'table.schemaName = "APP";',
      'table.tableType = COLUMNSTORE; // the store',
      'table.columns = [',
      '    {name = "ORDER_ID"; sqlType = VARCHAR; nullable = false; length = 20;},',
      '    {name = "LINE_NO"; sqlType = INTEGER; nullable = false;}];',
      'table.primaryKey.pkcolumns = ["ORDER_ID", "LINE_NO"];',
      'table.indexes = [{name = "IDX_LINE"; unique = false; indexColumns = ["LINE_NO"];}];',
    ].join('\n'),
    'q.sql': 'SELECT ORDER_ID FROM "db::ORDERS";',
  });
  for (const at of ['"ORDER|_ID"; sqlType', '"|LINE_NO"; sqlType', '["ORDER_ID", "LINE_NO|"]', 'pkcolumns = ["ORD|ER_ID"', 'indexColumns = ["LINE|_NO"]']) {
    assert.match(ws.prepare(`db/ORDERS.hdbtable: ${at}`), /^(?:ORDER_ID|LINE_NO)$/, at);
  }
  for (const at of ['null|able = false; length', 'sqlType = VAR|CHAR', 'COLUMN|STORE', 'table.col|umns', 'pkcol|umns', '"IDX|_LINE"', 'the st|ore', 'length = 2|0']) {
    assert.equal(ws.prepare(`db/ORDERS.hdbtable: ${at}`), ELEMENT, at);
  }
  // the table, which its file names, still opens the box
  assert.equal(ws.prepare('q.sql: "db::ORD|ERS"'), 'ORDERS');
  assert.equal(ws.prepare('q.sql: SELECT ORDER|_ID'), 'ORDER_ID');
});

test('an HDI table, a view and a CDS entity open the rename on their columns and refuse it on keywords', () => {
  const ws = new Workspace({
    'ITEMS.hdbtable': 'COLUMN TABLE ITEMS (ITEM_ID INTEGER, "Qty" DECIMAL(10, 2), PRIMARY KEY (ITEM_ID))',
    'V_ITEMS.hdbview': 'VIEW V_ITEMS (ID, QUANTITY) AS SELECT ITEM_ID, i."Qty" FROM ITEMS i WHERE "Qty" > 0 -- open items',
    'Orders.hdbcds': 'namespace app;\ncontext ctx {\n  entity Orders {\n    key id : String(20);\n    total : Decimal(10, 2);\n  };\n};',
  });
  const columns: [string, string][] = [
    ['ITEMS.hdbtable: (ITEM|_ID INTEGER', 'ITEM_ID'],
    ['ITEMS.hdbtable: "Q|ty" DECIMAL', 'Qty'],
    ['ITEMS.hdbtable: KEY (ITEM_ID|)', 'ITEM_ID'],
    ['V_ITEMS.hdbview: (I|D, QUANTITY)', 'ID'],
    ['V_ITEMS.hdbview: SELECT ITEM|_ID', 'ITEM_ID'],
    ['V_ITEMS.hdbview: i."Q|ty"', 'Qty'],
    ['V_ITEMS.hdbview: WHERE "Q|ty"', 'Qty'],
    ['Orders.hdbcds: key i|d', 'id'],
    ['Orders.hdbcds: to|tal', 'total'],
  ];
  for (const [at, placeholder] of columns) assert.equal(ws.prepare(at), placeholder, at);
  for (const at of ['ITEMS.hdbtable: COL|UMN TABLE', 'ITEMS.hdbtable: INT|EGER', 'ITEMS.hdbtable: DECIMAL(1|0', 'V_ITEMS.hdbview: WH|ERE', 'V_ITEMS.hdbview: > |0', 'V_ITEMS.hdbview: open it|ems', 'Orders.hdbcds: Str|ing', 'Orders.hdbcds: ent|ity']) {
    assert.equal(ws.prepare(at), ELEMENT, at);
  }
  // the objects still open the box
  assert.equal(ws.prepare('ITEMS.hdbtable: TABLE IT|EMS'), 'ITEMS');
  assert.equal(ws.prepare('V_ITEMS.hdbview: VIEW V_IT|EMS'), 'V_ITEMS');
  assert.equal(ws.prepare('V_ITEMS.hdbview: FROM IT|EMS'), 'ITEMS');
  assert.equal(ws.prepare('Orders.hdbcds: entity Ord|ers'), 'Orders');
});

test('a statement outside a routine body opens the rename on a column and refuses it on a keyword', () => {
  const ws = new Workspace({
    'ORDERS.hdbtable': 'COLUMN TABLE ORDERS (ORDER_ID INTEGER, STATUS NVARCHAR(10))',
    'q.sql': "CREATE PROCEDURE p AS BEGIN SELECT 1 FROM dummy; END;\nUPDATE ORDERS SET STATUS = 'done' WHERE ORDER_ID = 1 AND NOTE IS NULL;",
  });
  assert.equal(ws.prepare('q.sql: SET STA|TUS'), 'STATUS');
  assert.equal(ws.prepare('q.sql: WHERE ORDER|_ID'), 'ORDER_ID');
  assert.equal(ws.prepare('q.sql: UPD|ATE'), ELEMENT);
  assert.equal(ws.prepare("q.sql: 'do|ne'"), ELEMENT);
  // a name that matches no column of the table
  assert.equal(ws.prepare('q.sql: NO|TE IS'), ELEMENT);
  assert.equal(ws.prepare('q.sql: UPDATE ORD|ERS'), 'ORDERS');
});

test('without the index, an object name and a column ask for it, and a keyword is refused', () => {
  const ws = new Workspace({
    'ITEMS.hdbtable': 'COLUMN TABLE ITEMS (ITEM_ID INTEGER)',
    'db/CARTS.hdbtable': 'table.columns = [{name = "CART_ID"; sqlType = INTEGER;}];',
    'q.sql': 'SELECT ITEM_ID FROM ITEMS;',
  });
  const index = 'Renaming database objects needs the workspace index.';
  assert.equal(ws.prepare('ITEMS.hdbtable: TABLE IT|EMS', false), index);
  assert.equal(ws.prepare('q.sql: FROM IT|EMS', false), index);
  const columns = 'Renaming columns needs the workspace index.';
  assert.equal(ws.prepare('ITEMS.hdbtable: (ITEM|_ID', false), columns);
  assert.equal(ws.prepare('db/CARTS.hdbtable: "CART|_ID"', false), columns);
  assert.equal(ws.prepare('db/CARTS.hdbtable: sql|Type', false), ELEMENT);
  assert.equal(ws.prepare('q.sql: SEL|ECT', false), ELEMENT);
});

test('a rename that changes what a name reads is refused', () => {
  const refused = (text: string): string => new Workspace({ [ORDERS[0]]: ORDERS[1], 'q.sql': text }).refused('src/def.hdbtable: TABLE ord|ers', 'sales');
  // a `WITH` query has the new name
  assert.equal(refused('SELECT 1 FROM dummy;\nWITH sales AS (SELECT 1 AS a FROM dummy) SELECT * FROM sales, orders'), "'sales'".toUpperCase() + ' would change how line 2 of q.sql is read.');
  // an alias has it, and a qualifier of the table would read the alias
  assert.equal(refused('SELECT orders.id FROM orders, t sales'), "'SALES' would change how line 1 of q.sql is read.");
});

test('the file is renamed with the object that it is named after', () => {
  const moved = (path: string, text: string, cursor: string, name = 'sales'): string => Object.keys(new Workspace({ [path]: text }).rename(`${path}: ${cursor}`, name).files)[0];
  assert.equal(moved('ORDERS.hdbtable', 'COLUMN TABLE orders (id INT)', 'ord|ers'), 'SALES.hdbtable');
  assert.equal(moved('orders.hdbtable', 'COLUMN TABLE orders (id INT)', 'ord|ers'), 'sales.hdbtable');
  assert.equal(moved('Orders.hdbtable', 'COLUMN TABLE "a::Orders" (id INT)', 'Ord|ers', 'Sales'), 'Sales.hdbtable');
  // another name, a script, several synonyms, an entity in a context
  assert.equal(moved('t.hdbtable', 'COLUMN TABLE orders (id INT)', 'ord|ers'), 't.hdbtable');
  assert.equal(moved('ORDERS.sql', 'CREATE TABLE orders (id INT)', 'ord|ers'), 'ORDERS.sql');
  assert.equal(moved('S.hdbsynonym', '{ "S": {}, "R": {} }', '"|S"', 'T'), 'S.hdbsynonym');
  assert.equal(moved('S.hdbsynonym', '{ "S": {} }', '"|S"', 'T'), 'T.hdbsynonym');
  assert.equal(moved('Order.hdbcds', 'context c { entity Order { key id : Integer; }; };', 'entity Or|der', 'Head'), 'Order.hdbcds');
});

// ---------------------------------------------------------------------------
// Parameters
// ---------------------------------------------------------------------------

const PARAMETERS: Files = {
  'p.hdbprocedure': 'PROCEDURE "a::p" (IN iv_id INT, OUT ov INT) AS BEGIN\n  ov = :iv_id;\n  IF :iv_id > 0 THEN CALL "a::p"(iv_id => 0, ov => ov); END IF;\nEND',
  's.hdbsynonym': '{ "a::syn": { "target": { "object": "a::p" } } }',
  'q.sql': [
    'CALL "a::p"(iv_id => 1, ov => ?);',
    'DO BEGIN\n  DECLARE iv_id INT;\n  CALL "a::p"("IV_ID" => :iv_id, ov => iv_id);\nEND;',
    'CALL "a::syn"(iv_id => 1, ov => ?);',
    'CALL "a::other"(iv_id => 1);',
    `DO BEGIN EXEC 'CALL "a::p"(iv_id => 1)'; END;`,
  ].join('\n'),
};

test('a parameter: its body, and the callers that pass it by name', () => {
  const ws = new Workspace(PARAMETERS);
  const want = {
    files: {
      'p.hdbprocedure': 'PROCEDURE "a::p" (IN iv_key INT, OUT ov INT) AS BEGIN\n  ov = :iv_key;\n  IF :iv_key > 0 THEN CALL "a::p"(iv_key => 0, ov => ov); END IF;\nEND',
      'q.sql': [
        'CALL "a::p"(iv_key => 1, ov => ?);',
        'DO BEGIN\n  DECLARE iv_id INT;\n  CALL "a::p"("IV_KEY" => :iv_id, ov => iv_id);\nEND;',
        'CALL "a::syn"(iv_key => 1, ov => ?);',
        'CALL "a::other"(iv_id => 1);',
        `DO BEGIN EXEC 'CALL "a::p"(iv_key => 1)'; END;`,
      ].join('\n'),
    },
    confirm: ['q.sql:8 Dynamic SQL string'],
  };
  for (const cursor of ['p.hdbprocedure: IN iv|_id', 'p.hdbprocedure: ov = :iv|_id', 'q.sql: CALL "a::p"(iv|_id', 'q.sql: CALL "a::syn"(iv|_id']) {
    assert.deepEqual(ws.rename(cursor, 'iv_key'), want, cursor);
  }
  assert.deepEqual(ws.references('q.sql: CALL "a::p"(iv|_id'), [
    'p.hdbprocedure:1 iv_id', 'p.hdbprocedure:2 iv_id', 'p.hdbprocedure:3 iv_id', 'p.hdbprocedure:3 iv_id',
    'q.sql:1 iv_id', 'q.sql:4 "IV_ID"', 'q.sql:6 iv_id', 'q.sql:8 iv_id',
  ]);
  assert.equal(ws.refused('p.hdbprocedure: IN iv|_id', 'ov'), "'ov' is already declared in this block.");
});

test('a parameter of a function and of a library member', () => {
  const ws = new Workspace({
    'f.hdbfunction': 'FUNCTION f (IN a INT) RETURNS r INT AS BEGIN r = :a; END',
    'l.hdblibrary': 'LIBRARY l AS BEGIN\n  PUBLIC PROCEDURE run (IN a INT) AS BEGIN END;\n  PUBLIC PROCEDURE twice (IN a INT) AS BEGIN CALL run(a => :a); END;\nEND',
    'q.hdbprocedure': 'PROCEDURE q AS BEGIN\n  USING l AS u;\n  DECLARE v INT = f(a => 1);\n  CALL u:run(a => 1);\n  CALL l:run(a => 1);\n  CALL u:twice(a => 1);\nEND',
  });
  assert.deepEqual(ws.rename('f.hdbfunction: IN |a', 'b').files, {
    'f.hdbfunction': 'FUNCTION f (IN b INT) RETURNS r INT AS BEGIN r = :b; END',
    'q.hdbprocedure': 'PROCEDURE q AS BEGIN\n  USING l AS u;\n  DECLARE v INT = f(b => 1);\n  CALL u:run(a => 1);\n  CALL l:run(a => 1);\n  CALL u:twice(a => 1);\nEND',
  });
  assert.deepEqual(ws.rename('l.hdblibrary: run (IN |a', 'b').files, {
    'l.hdblibrary': 'LIBRARY l AS BEGIN\n  PUBLIC PROCEDURE run (IN b INT) AS BEGIN END;\n  PUBLIC PROCEDURE twice (IN a INT) AS BEGIN CALL run(b => :a); END;\nEND',
    'q.hdbprocedure': 'PROCEDURE q AS BEGIN\n  USING l AS u;\n  DECLARE v INT = f(a => 1);\n  CALL u:run(b => 1);\n  CALL l:run(b => 1);\n  CALL u:twice(a => 1);\nEND',
  });
});

// ---------------------------------------------------------------------------
// Library members
// ---------------------------------------------------------------------------

/** A library with a variable, a private procedure, functions that call each other and a call before its member. */
const LIBRARY = (bound = 'bound', maxval = 'maxval', note = 'note'): string =>
  [
    'LIBRARY "app::lib" AS BEGIN',
    `  PUBLIC VARIABLE ${maxval} INT = 10;`,
    `  PRIVATE PROCEDURE ${note} (IN m INT) AS BEGIN END;`,
    `  PUBLIC FUNCTION early (IN i INT) RETURNS r INT AS BEGIN r = bound(:i); END;`,
    `  PUBLIC FUNCTION ${bound} (IN i INT) RETURNS r INT AS BEGIN r = :${maxval}; CALL ${note}(:i); END;`,
    `  PUBLIC PROCEDURE run (OUT o INT) AS BEGIN o = ${bound}(1) + "app::lib":${maxval}; CALL ${note}(m => 1); CALL helper(); END;`,
    'END',
  ].join('\n');

const USER = (bound = 'bound', maxval = 'maxval'): string =>
  [
    'PROCEDURE q (OUT o INT) AS BEGIN',
    '  USING "app::lib" AS u;',
    `  DECLARE maxval INT = u:${maxval};`,
    `  o = u:${bound}(:maxval) + "app::lib":${bound}(1) + other:bound(1) + syn:${bound}(1);`,
    `  u:${maxval} = 3;`,
    `  EXEC 'SELECT "app::lib":${bound}(1) FROM dummy';`,
    'END',
  ].join('\n');

const MEMBERS: Files = {
  'l.hdblibrary': LIBRARY(),
  'q.hdbprocedure': USER(),
  'other.hdblibrary': 'LIBRARY other AS BEGIN PUBLIC FUNCTION bound (IN i INT) RETURNS r INT AS BEGIN r = :i; END; END',
  'bound.hdbfunction': 'FUNCTION bound (IN i INT) RETURNS r INT AS BEGIN r = :i; END',
  'syn.hdbsynonym': '{ "SYN": { "target": { "object": "app::lib" } } }',
};

test('library members: references from the header, a qualified name, an alias, a synonym and a call in the library', () => {
  const ws = new Workspace(MEMBERS);
  const bound = ['l.hdblibrary:5 bound', 'l.hdblibrary:6 bound', 'q.hdbprocedure:4 bound', 'q.hdbprocedure:4 bound', 'q.hdbprocedure:4 bound', 'q.hdbprocedure:6 bound'];
  for (const cursor of ['l.hdblibrary: FUNCTION bo|und', 'l.hdblibrary: o = bo|und', 'q.hdbprocedure: u:bo|und', 'q.hdbprocedure: "app::lib":bo|und(1) +', 'q.hdbprocedure: syn:b|ound']) {
    assert.deepEqual(ws.references(cursor), bound, cursor);
  }
  assert.deepEqual(ws.references('q.hdbprocedure: u:bo|und', false), bound.slice(1));
  // the call before the member and the member of another library are other functions
  assert.deepEqual(ws.references('bound.hdbfunction: FUNCTION bo|und'), ['l.hdblibrary:4 bound', 'bound.hdbfunction:1 bound']);
  assert.deepEqual(ws.references('q.hdbprocedure: other:bo|und'), ['q.hdbprocedure:4 bound', 'other.hdblibrary:1 bound']);
  assert.deepEqual(ws.rename('bound.hdbfunction: FUNCTION bo|und', 'total').files, {
    'l.hdblibrary': LIBRARY().replace('r = bound(:i)', 'r = total(:i)'),
    'total.hdbfunction': 'FUNCTION total (IN i INT) RETURNS r INT AS BEGIN r = :i; END',
  });
  // a private member: its calls in the library
  assert.deepEqual(ws.references('l.hdblibrary: PROCEDURE n|ote'), ['l.hdblibrary:3 note', 'l.hdblibrary:5 note', 'l.hdblibrary:6 note']);
  assert.equal(ws.prepare('q.hdbprocedure: u:bo|und'), 'bound');
  assert.equal(ws.prepare('l.hdblibrary: FUNCTION bo|und'), 'bound');
});

test('library members: blanks around the colon', () => {
  for (const colon of [': ', ' :', ' : ', '\n:\n', ' /* c */ : ']) {
    const spaced = (text: string): string => text.replace(/(\bu|"app::lib"|\bsyn|\bother):(?=\w)/g, (_, library: string) => library + colon);
    const files = (bound?: string, maxval?: string): Files => ({ ...MEMBERS, 'l.hdblibrary': spaced(LIBRARY(bound, maxval)), 'q.hdbprocedure': spaced(USER(bound, maxval)) });
    const ws = new Workspace(files());
    assert.equal(ws.references('l.hdblibrary: FUNCTION bo|und').length, 6, colon);
    assert.equal(ws.references('l.hdblibrary: VARIABLE max|val').length, 5, colon);
    for (const [cursor, name] of [['l.hdblibrary: FUNCTION bo|und', 'clamp'], ['l.hdblibrary: VARIABLE max|val', 'cap']] as const) {
      const want = name === 'clamp' ? files(name) : files('bound', name);
      const got = ws.rename(cursor, name).files;
      assert.deepEqual([got['l.hdblibrary'], got['q.hdbprocedure']], [want['l.hdblibrary'], want['q.hdbprocedure']], colon);
    }
  }
});

test('library members: rename of a function updates the header, the calls and the qualified names', () => {
  const ws = new Workspace(MEMBERS);
  const want = { 'l.hdblibrary': LIBRARY('clamp'), 'q.hdbprocedure': USER('clamp') };
  for (const cursor of ['l.hdblibrary: FUNCTION bo|und', 'q.hdbprocedure: u:bo|und']) {
    const { files, confirm } = ws.rename(cursor, 'clamp');
    assert.deepEqual(files, want, cursor);
    assert.deepEqual(confirm, ['q.hdbprocedure:6 Dynamic SQL string']);
  }
  assert.deepEqual(ws.rename('l.hdblibrary: PROCEDURE n|ote', 'trace').files, { 'l.hdblibrary': LIBRARY('bound', 'maxval', 'trace') });
  // a quoted new name, and a new name in another letter case
  assert.match(ws.rename('q.hdbprocedure: u:bo|und', '"Clamp"').files['q.hdbprocedure'], /u:"Clamp"\(:maxval\) \+ "app::lib":"Clamp"\(1\)/);
  assert.match(ws.rename('q.hdbprocedure: u:bo|und', 'BOUND').files['l.hdblibrary'], /FUNCTION BOUND \(/);
});

test('library members: rename of a variable updates the library and the qualified names, and no local symbol', () => {
  const ws = new Workspace(MEMBERS);
  const want = { 'l.hdblibrary': LIBRARY('bound', 'cap'), 'q.hdbprocedure': USER('bound', 'cap') };
  for (const cursor of ['l.hdblibrary: VARIABLE max|val', 'l.hdblibrary: r = :max|val', 'l.hdblibrary: "app::lib":max|val', 'q.hdbprocedure: u:max|val;']) {
    assert.deepEqual(ws.rename(cursor, 'cap'), { files: want, confirm: [] }, cursor);
  }
  assert.deepEqual(ws.references('q.hdbprocedure: u:max|val;'), [
    'l.hdblibrary:2 maxval', 'l.hdblibrary:5 maxval', 'l.hdblibrary:6 maxval', 'q.hdbprocedure:3 maxval', 'q.hdbprocedure:5 maxval',
  ]);
  assert.equal(ws.prepare('q.hdbprocedure: u:max|val;'), 'maxval');
  // the variable is renamed in its library by the rules of local symbols
  const hidden = new Workspace({ ...MEMBERS, 'l.hdblibrary': LIBRARY().replace('AS BEGIN r = :maxval', 'AS BEGIN DECLARE cap INT; r = :maxval') });
  assert.equal(hidden.refused('q.hdbprocedure: u:max|val;', 'cap'), "'cap' is declared in an inner block and would hide the renamed symbol at line 5.");
});

test('library members: refusals', () => {
  const ws = new Workspace(MEMBERS);
  assert.equal(ws.refused('q.hdbprocedure: u:bo|und', 'run'), "The library already has a member 'run'.");
  assert.equal(ws.refused('q.hdbprocedure: u:bo|und', 'MaxVal'), "The library already has a member 'MaxVal'.");
  assert.equal(ws.refused('l.hdblibrary: VARIABLE max|val', 'note'), "The library already has a member 'note'.");
  assert.equal(ws.refused('q.hdbprocedure: u:bo|und', 'a b'), "'a b' is not a valid SQLScript identifier. Put it in double quotes.");
  // a later member calls `helper` of the schema; once a member before it has the name, the call finds the member
  assert.equal(ws.refused('l.hdblibrary: PROCEDURE n|ote', 'helper'), "'helper' would change how line 6 of l.hdblibrary is read.");
  assert.equal(ws.refused('l.hdblibrary: FUNCTION bo|und', 'helper'), "'helper' would change how line 6 of l.hdblibrary is read.");
  // `run` is the last member: no member calls it without the library's name
  assert.deepEqual(ws.rename('l.hdblibrary: PROCEDURE r|un', 'helper').files, { 'l.hdblibrary': LIBRARY().replace('PROCEDURE run', 'PROCEDURE helper') });
  // a member that the library does not have, and a library that several files define
  const unknown = new Workspace({ ...MEMBERS, 'z.sql': 'DO BEGIN DECLARE v INT = "app::lib":nothing() + nolib:bound(); END;' });
  assert.equal(unknown.prepare('z.sql: :noth|ing'), "This element can't be renamed.");
  assert.equal(unknown.prepare('z.sql: nolib:bo|und'), "This element can't be renamed.");
  const twice = new Workspace({ ...MEMBERS, 'm.hdblibrary': 'LIBRARY "app::lib" AS BEGIN PUBLIC FUNCTION bound () RETURNS r INT AS BEGIN r = 1; END; END' });
  assert.equal(twice.prepare('q.hdbprocedure: u:bo|und'), "'lib' may be one of several objects: l.hdblibrary, m.hdblibrary. Rename it where it is defined.");
});

test('library members: quoted, schema-qualified and script libraries', () => {
  const script = (member: string): string =>
    [
      'CREATE LIBRARY s."Lib" AS BEGIN PUBLIC FUNCTION "Get" () RETURNS r INT AS BEGIN r = 1; END; PUBLIC FUNCTION ' + member + ' () RETURNS r INT AS BEGIN r = "Get"(); END; END;',
      `DO BEGIN DECLARE v INT = s."Lib":${member}() + s."Lib":"Get"(); END;`,
    ].join('\n');
  const ws = new Workspace({ 'a.sql': script('f') });
  assert.deepEqual(ws.references('a.sql: s."Lib":|f()'), ['a.sql:1 f', 'a.sql:2 f']);
  assert.deepEqual(ws.rename('a.sql: s."Lib":|f()', 'g').files, { 'a.sql': script('g') });
  assert.deepEqual(ws.references('a.sql: s."Lib":"G|et"'), ['a.sql:1 "Get"', 'a.sql:1 "Get"', 'a.sql:2 "Get"']);
  assert.equal(ws.prepare('a.sql: s."Lib":"G|et"'), 'Get');
  assert.equal(ws.rename('a.sql: s."Lib":"G|et"', 'fetch').files['a.sql'], script('f').replace(/"Get"/g, '"FETCH"'));
});

test('library members: without the index, a member is an object name', () => {
  const ws = new Workspace(MEMBERS);
  assert.equal(ws.prepare('q.hdbprocedure: u:bo|und', false), 'Renaming database objects needs the workspace index.');
  assert.equal(ws.prepare('l.hdblibrary: o = bo|und', false), 'Renaming database objects needs the workspace index.');
});

test('a procedure and a library member named like a built-in function', () => {
  const ws = new Workspace({
    'log.hdbprocedure': 'PROCEDURE log (IN a INT) AS BEGIN END',
    'l.hdblibrary': 'LIBRARY l AS BEGIN\n  PRIVATE PROCEDURE upper (IN a INT) AS BEGIN END;\n  PUBLIC PROCEDURE run () AS BEGIN CALL upper(1); CALL l:upper(a => 2); END;\nEND',
    'q.sql': "DO BEGIN\n  DECLARE x DOUBLE = log(2, 8);\n  CALL log(1);\n  CALL log(a => :x);\n  x = upper('a');\nEND;",
  });
  assert.deepEqual(ws.references('q.sql: CALL l|og(1)'), ['log.hdbprocedure:1 log', 'q.sql:3 log', 'q.sql:4 log']);
  assert.deepEqual(ws.rename('log.hdbprocedure: PROCEDURE l|og', 'note').files, {
    'note.hdbprocedure': 'PROCEDURE note (IN a INT) AS BEGIN END',
    'q.sql': "DO BEGIN\n  DECLARE x DOUBLE = log(2, 8);\n  CALL note(1);\n  CALL note(a => :x);\n  x = upper('a');\nEND;",
  });
  assert.deepEqual(ws.rename('q.sql: CALL log(|a', 'b').files['q.sql'], "DO BEGIN\n  DECLARE x DOUBLE = log(2, 8);\n  CALL log(1);\n  CALL log(b => :x);\n  x = upper('a');\nEND;");
  assert.deepEqual(ws.references('l.hdblibrary: PROCEDURE up|per'), ['l.hdblibrary:2 upper', 'l.hdblibrary:3 upper', 'l.hdblibrary:3 upper']);
  assert.deepEqual(ws.rename('l.hdblibrary: PROCEDURE up|per', 'shout').files, {
    'l.hdblibrary': 'LIBRARY l AS BEGIN\n  PRIVATE PROCEDURE shout (IN a INT) AS BEGIN END;\n  PUBLIC PROCEDURE run () AS BEGIN CALL shout(1); CALL l:shout(a => 2); END;\nEND',
  });
  // the built-in function is no object
  assert.equal(ws.prepare('q.sql: = l|og(2, 8)'), "This element can't be renamed.");
});

test('incomplete files give what they hold and do not throw', () => {
  const ws = new Workspace({ [ORDERS[0]]: ORDERS[1] });
  const texts: Files = {
    'a.sql': 'SELECT * FROM orders WHERE (orders.', 'b.hdbcds': 'namespace ; using ; context { entity orders { x : Association to', 'c.hdbsynonym': '{ "ORDERS": { "target": ',
    'd.hdbrole': 'role orders { catalog sql object "S"."ORDERS', 'e.hdbgrants': '{ "object_privileges": [ { "name": ', 'f.hdbcalculationview': '<a><columnObject columnObjectName="ORDERS',
    'g.hdbview': 'query = "SELECT * FROM orders', 'h.hdbprocedure': "PROCEDURE p AS BEGIN EXEC 'SELECT * FROM orders", 'i.hdbsynonymconfig': '[]', 'j.sql': '',
    'k.xsodata': 'service { "ORDERS" as "O" create using "ORDERS" events (before "ORDERS"); "S"."ORDERS"; association "A" principal "O"("ID") multiplicity "1" dependent "O"("ID") multiplicity "*" over "ORDERS" principal ("ID") dependent ("ID"); }',
    'l.hdbtabledata': '{ "imports": [ { "target_table": "\\"ORDERS\\"" }, { "target_table": "ORDERS" } ] }',
    'm.hdbti': 'import = [ { table = "ORDERS"; schema = "S"; }, { hdbtable = "ORDERS"; } ];',
    'n.hdbanalyticprivilege': '<a><securedModels><modelUri>ORDERS</modelUri></securedModels></a>',
    'r.hdbflowgraph': '<a><nodes catalogObjectName="ORDERS" type="X"/><nodes procedureName="ORDERS" lookupTableName="ORDERS"></nodes></a>',
    'p.analyticprivilege': '<a><securedModels><modelUri>/p/calculationviews/ORDERS</modelUri></securedModels><whereSql>A IN (SELECT A FROM &quot;ORDERS&quot;)</whereSql></a>',
    'o.hdbcalculationview': '<a><sharedDimensions><logicalJoin associatedObjectUri="ORDERS"/></sharedDimensions></a>',
  };
  for (const [path, text] of Object.entries(texts)) {
    for (let end = 0; end <= text.length; end++) {
      const all = new Workspace({ [ORDERS[0]]: ORDERS[1], [path]: text.slice(0, end) });
      all.rename('src/def.hdbtable: TABLE ord|ers', 'sales');
    }
  }
  assert.deepEqual(ws.references('src/def.hdbtable: TABLE ord|ers'), ['src/def.hdbtable:1 orders']);
});

test('an object that its file names keeps its name when the file can only get it in another letter case', () => {
  const ws = new Workspace({
    'db/CARTS.hdbtable': 'table.schemaName = "APP";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n',
    'db/BOXES.hdbtable': 'COLUMN TABLE BOXES (ID INTEGER)',
    'q.sql': 'SELECT * FROM "db::CARTS"; SELECT * FROM boxes;',
  });
  const keeps =
    (...names: string[]): FileNaming =>
    (base) =>
      names.find((n) => n.toLowerCase() === base.toLowerCase()) ?? base;
  const carts = 'q.sql: "db::CAR|TS"';
  assert.equal(ws.refused(carts, 'carts', keeps('CARTS')), "The file system doesn't tell 'carts' from 'CARTS', and db/CARTS.hdbtable is named after the object.");
  // a name that the file had before
  assert.equal(ws.refused(carts, 'bags', keeps('CARTS', 'BAGS')), "The file system doesn't tell 'bags' from 'BAGS', and db/CARTS.hdbtable is named after the object.");
  assert.deepEqual(Object.keys(ws.rename(carts, 'BAGS', keeps('CARTS', 'BAGS')).files), ['db/BAGS.hdbtable', 'q.sql']);
  assert.deepEqual(Object.keys(ws.rename(carts, 'carts').files), ['db/carts.hdbtable', 'q.sql']);

  // the file defines the name itself: only the file keeps its letter case
  const boxes = 'db/BOXES.hdbtable: TABLE BO|XES';
  assert.deepEqual(ws.rename(boxes, '"Boxes"', keeps('BOXES')).files, {
    'db/BOXES.hdbtable': 'COLUMN TABLE "Boxes" (ID INTEGER)',
    'q.sql': 'SELECT * FROM "db::CARTS"; SELECT * FROM "Boxes";',
  });
  assert.deepEqual(Object.keys(ws.rename(boxes, '"Bins"', keeps('BOXES', 'BINS')).files), ['db/BINS.hdbtable', 'q.sql']);
});

test('a definition in a copy of a file stands for the object of the workspace', () => {
  const ws = new Workspace({ [ORDERS[0]]: ORDERS[1], 'q.sql': 'SELECT * FROM orders;' });
  // the old side of a diff
  const copy: SiteFile = { file: 'git:/src/def.hdbtable', root: '', path: 'def.hdbtable', languageId: 'hdbtable', text: ORDERS[1] };
  const references = new ObjectReferences(ws.index);
  const target = references.targetAt(copy, ORDERS[1].indexOf('orders') + 1);
  assert.ok(target && 'objects' in target);
  assert.deepEqual(target.objects.map((o) => o.path), [ORDERS[0]]);
  assert.equal(references.references(target, ws.files, true).length, 2);
});

// ---------------------------------------------------------------------------
// XSJS code (xsjs-language-service.md §9.6)
// ---------------------------------------------------------------------------

const XSJS_TABLE: [string, string] = ['db/src/def.hdbtable', 'COLUMN TABLE "acme.shop::ORDERS" (ID INTEGER)'];
const XSJS_SQL = [
  `var a = conn.prepareStatement('SELECT "ID" FROM "acme.shop::ORDERS"');`,
  `var b = conn.executeQuery("SELECT \\"ID\\" FROM \\"acme.shop::ORDERS\\" WHERE ID = ?", id);`,
  `var c = 'DELETE FROM "acme.shop::OR' + 'DERS" WHERE ID = ' + ids[0] + ' AND 1 = 1';`,
  'var d = `SELECT * FROM "acme.shop::ORDERS"`;',
  'var e = `SELECT * FROM "acme.shop::ORDERS" WHERE ID = ${id} OR ID = ${`${id}`}`;',
  `var f = 'No order ' + id + ' in the ORDERS table of acme.shop';`,
  `var g = "acme.shop::ORDERS";`,
  `sql += ' FROM "acme.shop::ORDERS"';`,
].join('\n');

test('XSJS: the SQL strings change with confirmation and keep the quotes and escapes of their literals', () => {
  const ws = new Workspace({ [XSJS_TABLE[0]]: XSJS_TABLE[1], 'web/orders.xsjs': XSJS_SQL });
  const { files, confirm } = ws.rename('db/src/def.hdbtable: "acme.shop::ORD|ERS"', `It's "Head"`);
  assert.deepEqual(
    confirm,
    [1, 2, 3, 4, 5, 8].map((line) => `web/orders.xsjs:${line} Dynamic SQL string`)
  );
  assert.deepEqual(files['web/orders.xsjs'].split('\n'), [
    `var a = conn.prepareStatement('SELECT "ID" FROM "acme.shop::It\\'s ""Head"""');`,
    `var b = conn.executeQuery("SELECT \\"ID\\" FROM \\"acme.shop::It's \\"\\"Head\\"\\"\\" WHERE ID = ?", id);`,
    `var c = 'DELETE FROM "acme.shop::It\\'s ""Head""" WHERE ID = ' + ids[0] + ' AND 1 = 1';`,
    'var d = `SELECT * FROM "acme.shop::It\'s ""Head"""`;',
    'var e = `SELECT * FROM "acme.shop::It\'s ""Head""" WHERE ID = ${id} OR ID = ${`${id}`}`;',
    `var f = 'No order ' + id + ' in the ORDERS table of acme.shop';`,
    `var g = "acme.shop::ORDERS";`,
    `sql += ' FROM "acme.shop::It\\'s ""Head"""';`,
  ]);
  assert.deepEqual(
    ws.references('db/src/def.hdbtable: "acme.shop::ORD|ERS"', false).map((r) => r.replace(/ .*/, '')),
    [1, 2, 3, 4, 5, 8].map((line) => `web/orders.xsjs:${line}`)
  );
  // a template literal escapes its own quote and `${`
  const template = new Workspace({ [XSJS_TABLE[0]]: XSJS_TABLE[1], 'web/t.xsjs': 'var d = `SELECT * FROM "acme.shop::ORDERS"`;' });
  assert.equal(template.rename('db/src/def.hdbtable: "acme.shop::ORD|ERS"', 'A`${B}').files['web/t.xsjs'], 'var d = `SELECT * FROM "acme.shop::A\\`\\${B}"`;');
});

test('XSJS: an undelimited name in a SQL string, and a method that runs SQL', () => {
  const ws = new Workspace({
    'db/src/def.hdbtable': 'COLUMN TABLE orders (id INTEGER)',
    'web/a.xsjs': [`conn.executeUpdate("DELETE FROM orders WHERE id = ?", id);`, `conn.prepareCall('CALL p(?)');`, `log('see the orders');`].join('\n'),
  });
  const { files, confirm } = ws.rename('db/src/def.hdbtable: TABLE ord|ers', 'sales');
  assert.deepEqual(confirm, ['web/a.xsjs:1 Dynamic SQL string']);
  assert.equal(files['web/a.xsjs'].split('\n')[0], `conn.executeUpdate("DELETE FROM sales WHERE id = ?", id);`);
  assert.equal(ws.rename('db/src/def.hdbtable: TABLE ord|ers', '"Order Items"').files['web/a.xsjs'].split('\n')[0], `conn.executeUpdate("DELETE FROM \\"Order Items\\" WHERE id = ?", id);`);
});

test('XSJS: Find All References and Rename start on a name in a SQL string', () => {
  const ws = new Workspace({ [XSJS_TABLE[0]]: XSJS_TABLE[1], 'web/orders.xsjs': XSJS_SQL, 'db/src/v.hdbview': 'VIEW "acme.shop::V" AS SELECT * FROM "acme.shop::ORDERS"' });
  assert.equal(ws.prepare(`web/orders.xsjs: FROM \\"acme.shop::ORD|ERS\\"`), 'ORDERS');
  assert.equal(ws.prepare('web/orders.xsjs: var d = `SELECT * FROM "acme.shop::ORD|ERS"'), 'ORDERS');
  const { files, confirm } = ws.rename(`web/orders.xsjs: 'SELECT "ID" FROM "acme.shop::ORD|ERS"'`, 'HEAD');
  assert.equal(files['db/src/def.hdbtable'], 'COLUMN TABLE "acme.shop::HEAD" (ID INTEGER)');
  assert.equal(files['db/src/v.hdbview'], 'VIEW "acme.shop::V" AS SELECT * FROM "acme.shop::HEAD"');
  assert.equal(confirm.length, 6);
  const found = ws.references(`web/orders.xsjs: 'SELECT "ID" FROM "acme.shop::ORD|ERS"'`);
  for (const r of ['db/src/def.hdbtable:1 "acme.shop::ORDERS"', 'db/src/v.hdbview:1 "acme.shop::ORDERS"', 'web/orders.xsjs:8 "acme.shop::ORDERS"']) assert.ok(found.includes(r), r);
  assert.equal(found.length, 8);
  // a name that no object has; JavaScript, prose and a string that is no SQL name nothing
  const unknown = new Workspace({ 'web/x.xsjs': `conn.executeQuery('SELECT * FROM "acme.shop::CARTS"'); var id = 1; var f = 'acme.shop::ORDERS';` });
  assert.equal(unknown.prepare(`web/x.xsjs: "acme.shop::CA|RTS"`), "No file of the workspace defines 'CARTS'.");
  for (const cursor of ['web/orders.xsjs: var |a', 'web/orders.xsjs: conn.prepare|Statement', 'web/orders.xsjs: in the ORD|ERS table', 'web/orders.xsjs: var g = "acme.shop::ORD|ERS"']) {
    assert.equal(ws.prepare(cursor), "This element can't be renamed.", cursor);
  }
});

test('XSJS: the strings of $importEntity and $defineEntity are definite', () => {
  const model = 'namespace acme.shop;\ncontext Sales {\n  entity Order { key ID : Integer; };\n};';
  const code = [
    `var Order = XSDS.$importEntity("acme.shop", "Sales.Order");`,
    `var Again = XSDS.$importEntity('acme.shop', 'Sales.' + 'Order', {}, {});`,
    `var Other = XSDS.$importEntity("acme.shop", "Sales.OrderItem");`,
    `var T = XSDS.$defineEntity("Order", "\\"acme.shop::Sales.Order\\"");`,
  ].join('\n');
  const ws = new Workspace({ 'db/src/Sales.hdbcds': model, 'web/x.xsjs': code });
  const { files, confirm } = ws.rename('db/src/Sales.hdbcds: entity Or|der', 'Head');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files['web/x.xsjs'].split('\n'), [
    `var Order = XSDS.$importEntity("acme.shop", "Sales.Head");`,
    `var Again = XSDS.$importEntity('acme.shop', 'Sales.' + 'Head', {}, {});`,
    `var Other = XSDS.$importEntity("acme.shop", "Sales.OrderItem");`,
    `var T = XSDS.$defineEntity("Order", "\\"acme.shop::Sales.Head\\"");`,
  ]);
  // from XSJS: the last step; the first argument of $defineEntity is a free name
  assert.equal(ws.prepare('web/x.xsjs: "Sales.Or|der"'), 'Order');
  assert.equal(ws.prepare('web/x.xsjs: $defineEntity("Or|der"'), "This element can't be renamed.");
  assert.equal(ws.refused('web/x.xsjs: "Sales.Or|der"', 'A.B'), "'A.B' can't contain '.'.");
  assert.equal(ws.rename('web/x.xsjs: "Sales.Or|der"', `O"K`).files['web/x.xsjs'].split('\n')[0], `var Order = XSDS.$importEntity("acme.shop", "Sales.O\\"K");`);
  assert.deepEqual(ws.references('web/x.xsjs: "Sales.Or|der"', false), [
    'web/x.xsjs:1 Sales.Order',
    `web/x.xsjs:2 Sales.' + 'Order`,
    'web/x.xsjs:4 \\"acme.shop::Sales.Order\\"',
  ]);

  const table = new Workspace({ 'db/src/def.hdbtable': 'COLUMN TABLE orders (id INTEGER)', 'web/t.xsjs': `var T = XSDS.$defineEntity('T', 'orders');` });
  assert.equal(table.rename('db/src/def.hdbtable: TABLE ord|ers', 'sales').files['web/t.xsjs'], `var T = XSDS.$defineEntity('T', 'sales');`);
});

test('XSJS: the entity names of $getEntity, $entity and $viaEntity, and $viaTable, are definite', () => {
  const model = 'namespace acme.shop;\ncontext Sales {\n  entity Order { key ID : Integer; };\n  entity Item { key ID : Integer; };\n};';
  const code = [
    `var Order = XSDS.$getEntity("acme.shop::Sales.Order");`,
    `var Item = XSDS.$importEntity("acme.shop", "Sales.Item", { order: { $association: { $entity: 'acme.shop::Sales.' + 'Order' } } });`,
    `var Link = { $viaEntity: "acme.shop::Sales.Order", $entity: "\\"acme.shop::Sales.Order\\"" };`,
    `var Log = XSDS.$defineEntity("my.Log", "LOG", { a: { $association: { $entity: "my.Log", $viaTable: "orders" } } }); XSDS.$getEntity("my.Log");`,
  ].join('\n');
  const ws = new Workspace({ 'db/src/Sales.hdbcds': model, 'db/src/orders.hdbtable': 'COLUMN TABLE orders (id INTEGER)', 'web/x.xsjs': code });
  const { files, confirm } = ws.rename('db/src/Sales.hdbcds: entity Or|der', 'Head');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files['web/x.xsjs'].split('\n'), [
    `var Order = XSDS.$getEntity("acme.shop::Sales.Head");`,
    `var Item = XSDS.$importEntity("acme.shop", "Sales.Item", { order: { $association: { $entity: 'acme.shop::Sales.' + 'Head' } } });`,
    `var Link = { $viaEntity: "acme.shop::Sales.Head", $entity: "\\"acme.shop::Sales.Head\\"" };`,
    code.split('\n')[3],
  ]);
  assert.equal(ws.prepare('web/x.xsjs: $getEntity("acme.shop::Sales.Or|der")'), 'Order');
  assert.deepEqual(ws.references('web/x.xsjs: $viaEntity: "acme.shop::Sales.Or|der"', false), [
    'web/x.xsjs:1 acme.shop::Sales.Order',
    `web/x.xsjs:2 acme.shop::Sales.' + 'Order`,
    'web/x.xsjs:3 acme.shop::Sales.Order',
    'web/x.xsjs:3 \\"acme.shop::Sales.Order\\"',
  ]);
  // a free entity name is no place; $viaTable is a table
  assert.equal(ws.prepare('web/x.xsjs: $getEntity("my.L|og")'), "This element can't be renamed.");
  assert.equal(ws.rename('db/src/orders.hdbtable: TABLE ord|ers', 'sales').files['web/x.xsjs'].split('\n')[3], code.split('\n')[3].replace('"orders"', '"sales"'));
});

// ---------------------------------------------------------------------------
// OData services, table data, table imports, analytic privileges
// ---------------------------------------------------------------------------

test('OData: names before, in and after the clauses that the guides do not describe', () => {
  const service = (orders: string, check: string, column: string): string =>
    [
      'service {',
      '  scopes (create ("a.C"), read ("a.R"), update ("a.U"), delete ("a.D"));',
      `  metadata using "shop::${check}";`,
      `  "shop::${orders}" as "Orders" concurrencytoken ("${column}") retain order expand via global temporary table create using "shop::${check}" scopes (read ("ORDERS"));`,
      `  "shop::${orders}" as "Sums" key generate local "G" aggregates always (COUNT of "${column}") admindata add created by;`,
      '}',
      'settings { admindata skip modified at; limits max_body_size = 5mb; }',
    ].join('\n');
  const ws = new Workspace({
    'src/t.hdbtable': 'COLUMN TABLE "shop::ORDERS" ("STATUS" INTEGER)',
    'src/p.hdbprocedure': 'PROCEDURE "shop::P_CHECK" () AS BEGIN END',
    'src/shop.xsodata': service('ORDERS', 'P_CHECK', 'STATUS'),
  });
  assert.equal(ws.rename('src/t.hdbtable: "shop::OR|DERS"', 'SALES').files['src/shop.xsodata'], service('SALES', 'P_CHECK', 'STATUS'));
  assert.equal(ws.rename('src/p.hdbprocedure: "shop::P_CH|ECK"', 'P_OK').files['src/shop.xsodata'], service('ORDERS', 'P_OK', 'STATUS'));
  assert.equal(ws.rename('src/t.hdbtable: "STA|TUS"', 'STATE').files['src/shop.xsodata'], service('ORDERS', 'P_CHECK', 'STATE'));
});

test('OData: entity sets, link tables and procedures; an entity set without `as` keeps its name', () => {
  const service = (orders: string, check: string, links: string): string =>
    [
      'service namespace "acme.shop" {',
      `  "acme.shop::${orders}";`,
      `  entity "acme.shop::${orders}" as "Orders"`,
      `    create using "acme.shop::${check}"`,
      `    update events (before "acme.shop::${check}", after "acme.shop:exits.xsjslib::${check}");`,
      '  "acme.other::ORDERS" as "Other";',
      '  // "acme.shop::ORDERS";',
      `  association "Links" principal "Orders"("ID") multiplicity "*" dependent "Orders"("ID") multiplicity "*" over "acme.shop::${links}" principal ("A") dependent ("B");`,
      '}',
      'settings { support null; }',
    ].join('\n');
  const ws = new Workspace({
    'src/tables.hdbtable': 'COLUMN TABLE "acme.shop::ORDERS" (ID INTEGER)',
    'src/links.hdbtable': 'COLUMN TABLE "acme.shop::LINKS" (A INTEGER, B INTEGER)',
    'src/procs.hdbprocedure': 'PROCEDURE "acme.shop::P_CHECK" () AS BEGIN END',
    'src/shop.xsodata': service('ORDERS', 'P_CHECK', 'LINKS'),
  });
  const kept = (name: string): string => service(`${name}" as "ORDERS`, 'P_CHECK', 'LINKS').replace(`entity "acme.shop::${name}" as "ORDERS" as "Orders"`, `entity "acme.shop::${name}" as "Orders"`);
  const { files, confirm } = ws.rename('src/tables.hdbtable: "acme.shop::OR|DERS"', 'SALES');
  assert.deepEqual(confirm, []);
  assert.equal(files['src/shop.xsodata'], kept('SALES'));
  // the procedures of `using` and `events`, not the XSJS exit; the link table, which has no entity set of its own
  assert.equal(ws.rename('src/procs.hdbprocedure: "acme.shop::P_CH|ECK"', 'P_VALIDATE').files['src/shop.xsodata'], service('ORDERS', 'P_VALIDATE', 'LINKS').replace('xsjslib::P_VALIDATE', 'xsjslib::P_CHECK'));
  assert.equal(ws.rename('src/links.hdbtable: "acme.shop::LI|NKS"', 'PAIRS').files['src/shop.xsodata'], service('ORDERS', 'P_CHECK', 'PAIRS'));
  // both features start in the service; the names of entity sets, associations and exits are no objects
  assert.deepEqual(ws.references('src/shop.xsodata: "acme.shop::OR|DERS";', false), ['src/shop.xsodata:2 "acme.shop::ORDERS"', 'src/shop.xsodata:3 "acme.shop::ORDERS"']);
  assert.equal(ws.rename('src/shop.xsodata: entity "acme.shop::OR|DERS"', 'SALES').files['src/shop.xsodata'], kept('SALES'));
  assert.equal(ws.prepare('src/shop.xsodata: entity "acme.shop::OR|DERS"'), 'ORDERS');
  assert.equal(ws.prepare('src/shop.xsodata: as "Ord|ers"'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/shop.xsodata: association "Li|nks"'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/shop.xsodata: exits.xsjslib::P_CH|ECK'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/shop.xsodata: "acme.other::OR|DERS"'), "No file of the workspace defines 'ORDERS'.");
  assert.equal(ws.prepare('src/shop.xsodata: entity "acme.shop::OR|DERS"', false), 'Renaming database objects needs the workspace index.');
  // the escapes of a string; an entity set name with a quote
  const escaped = new Workspace({ 'def.hdbtable': 'COLUMN TABLE "acme.shop::A\\B" (ID INTEGER)', 's.xsodata': 'service { "acme.shop::A\\\\B"; }' });
  assert.equal(escaped.rename('s.xsodata: "acme.shop::A|', 'C"D').files['s.xsodata'], 'service { "acme.shop::C\\"D" as "A\\\\B"; }');
  assert.equal(escaped.rename('s.xsodata: "acme.shop::A|', 'C"D').files['def.hdbtable'], 'COLUMN TABLE "acme.shop::C""D" (ID INTEGER)');
});

test('OData [XSC]: catalog names with a schema, and files of the repository', () => {
  const ws = new Workspace({
    'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];',
    'demo/sales/svc.xsodata': [
      'service {',
      '  "demo.sales/ORDERS.hdbtable";',
      '  "demo.sales/ORDERS.hdbtable" as "Orders" keys generate local "GEN_ID";',
      '  "demo.hr/ORDERS.hdbtable" as "HrOrders";',
      '  "demo.sales/ORDERS.hdbview" as "View";',
      '  "S"."demo.sales::ORDERS" as "Catalog";',
      '  "X"."demo.sales::ORDERS" as "Elsewhere";',
      '  "demo.sales/ORDERS" as "NoSuffix";',
      '}',
    ].join('\n'),
  });
  const { files, confirm } = ws.rename('demo/sales/svc.xsodata: "S"."demo.sales::OR|DERS"', 'SALES');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files['demo/sales/svc.xsodata'].split('\n'), [
    'service {',
    '  "demo.sales/SALES.hdbtable" as "ORDERS";',
    '  "demo.sales/SALES.hdbtable" as "Orders" keys generate local "GEN_ID";',
    '  "demo.hr/ORDERS.hdbtable" as "HrOrders";',
    '  "demo.sales/ORDERS.hdbview" as "View";',
    '  "S"."demo.sales::SALES" as "Catalog";',
    '  "X"."demo.sales::ORDERS" as "Elsewhere";',
    '  "demo.sales/ORDERS" as "NoSuffix";',
    '}',
  ]);
  assert.ok('demo/sales/SALES.hdbtable' in files);
  // an entry that names the file is a reference, and starts both features
  assert.deepEqual(ws.references('demo/sales/svc.xsodata: "demo.sales/OR|DERS.hdbtable";', false), [
    'demo/sales/svc.xsodata:2 ORDERS',
    'demo/sales/svc.xsodata:3 ORDERS',
    'demo/sales/svc.xsodata:6 "demo.sales::ORDERS"',
  ]);
  assert.equal(ws.prepare('demo/sales/svc.xsodata: "demo.sales/OR|DERS.hdbtable";'), 'ORDERS');
  assert.equal(ws.rename('demo/sales/svc.xsodata: "demo.sales/OR|DERS.hdbtable";', 'SALES').files['demo/sales/svc.xsodata'], files['demo/sales/svc.xsodata']);
  assert.equal(ws.prepare('demo/sales/svc.xsodata: "demo.sales/OR|DERS.hdbview"'), "No file of the workspace defines 'ORDERS'.");
  assert.equal(ws.prepare('demo/sales/svc.xsodata: "demo.sales/OR|DERS" as'), "This element can't be renamed.");
  // a Classic role names the file too
  const role = new Workspace({ 'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";', 'demo/R.hdbrole': 'role demo::R {\n  sql object demo.sales:ORDERS.hdbtable: SELECT;\n}' });
  assert.deepEqual(role.references('demo/R.hdbrole: demo.sales:OR|DERS', false), ['demo/R.hdbrole:2 ORDERS']);
});

test('table data: target_table as a name and as a SQL name', () => {
  const data = (name: string, quoted: string, plain = `acme.shop::${name}`): string =>
    JSON.stringify({
      format_version: 1,
      imports: [
        { target_table: plain, source_data: { data_type: 'CSV', file_name: 'acme.shop::ORDERS.csv' } },
        { target_table: `"acme.shop::${quoted}"` },
        { target_table: '"S"."acme.shop::ORDERS"' },
        { target_table: 'acme.other::ORDERS' },
        { target_table: '#ORDERS' },
        { target_table: 1 },
        { target_table: 'acme.shop::Sales.ORDERS' },
      ],
    });
  const ws = new Workspace({
    'db/src/tables.hdbtable': 'COLUMN TABLE "acme.shop::ORDERS" (ID INTEGER)',
    'db/src/data.hdbtabledata': data('ORDERS', 'ORDERS'),
    'db/src/model.hdbcds': 'namespace acme.shop;\ncontext Sales {\n  entity ORDERS { key ID : Integer; };\n};',
  });
  const { files, confirm } = ws.rename('db/src/tables.hdbtable: "acme.shop::OR|DERS"', 'SALES');
  assert.deepEqual(confirm, []);
  assert.equal(files['db/src/data.hdbtabledata'], data('SALES', 'SALES'));
  assert.equal(ws.rename('db/src/tables.hdbtable: "acme.shop::OR|DERS"', 'A"B').files['db/src/data.hdbtabledata'], data('A"B', 'A""B', '"acme.shop::A""B"'));
  assert.equal(ws.prepare('db/src/data.hdbtabledata: "target_table":"acme.shop::OR|DERS"'), 'ORDERS');
  assert.equal(ws.prepare('db/src/data.hdbtabledata: "#ORD|ERS"'), "This element can't be renamed.");
  assert.equal(ws.prepare('db/src/data.hdbtabledata: "acme.shop::OR|DERS.csv"'), "This element can't be renamed.");
  // a CDS entity by its run-time name
  assert.match(ws.rename('db/src/model.hdbcds: entity OR|DERS', 'LINES').files['db/src/data.hdbtabledata'], /"target_table":"acme\.shop::Sales\.LINES"/);
});

test('table imports [XSC]: table with its schema, hdbtable and cdstable', () => {
  const load = (name: string): string =>
    [
      'import = [',
      `  { table = "demo.sales::${name}"; schema = "S"; file = "demo.sales:orders.csv"; header = false; },`,
      `  { hdbtable = "demo.sales::${name}"; file = "demo.sales:orders.csv"; },`,
      `  { cdstable = "demo.sales::${name}"; file = "demo.sales:orders.csv"; },`,
      '  { table = "demo.sales::ORDERS"; schema = "X"; file = "demo.sales:orders.csv"; },',
      '  { hdbtable = "demo.hr::ORDERS"; file = "demo.sales:orders.csv"; }',
      '];',
    ].join('\n');
  const ws = new Workspace({ 'demo/sales/ORDERS.hdbtable': 'table.schemaName = "S";', 'demo/sales/load.hdbti': load('ORDERS') });
  const { files, confirm } = ws.rename('demo/sales/load.hdbti: hdbtable = "demo.sales::OR|DERS"', 'SALES');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files, { 'demo/sales/SALES.hdbtable': 'table.schemaName = "S";', 'demo/sales/load.hdbti': load('SALES') });
  assert.equal(ws.prepare('demo/sales/load.hdbti: file = "demo.sales:or|ders.csv"'), "This element can't be renamed.");
  assert.equal(ws.prepare('demo/sales/load.hdbti: "demo.hr::OR|DERS"'), "No file of the workspace defines 'ORDERS'.");
});

test('analytic privileges: secured models without wildcards', () => {
  const view = '<Calculation:scenario id="a::CV"><dataSources/></Calculation:scenario>';
  const privilege = [
    '<Privilege:analyticPrivilege id="a::AP" privilegeType="SQL_ANALYTIC_PRIVILEGE">',
    '  <securedModels>',
    '    <modelUri>a::CV</modelUri>',
    '    <modelUri useWildCards="true" including="true">a::CV</modelUri>',
    '    <modelUri>a::OTHER</modelUri>',
    '  </securedModels>',
    '</Privilege:analyticPrivilege>',
  ].join('\n');
  const ws = new Workspace({ 'src/CV.hdbcalculationview': view, 'src/AP.hdbanalyticprivilege': privilege });
  assert.deepEqual(ws.references('src/CV.hdbcalculationview: "a::C|V"', false), ['src/AP.hdbanalyticprivilege:3 a::CV']);
  assert.equal(ws.prepare('src/AP.hdbanalyticprivilege: <modelUri>a::C|V'), 'CV');
  assert.deepEqual(ws.rename('src/AP.hdbanalyticprivilege: <modelUri>a::C|V', 'NEW').files, {
    'src/NEW.hdbcalculationview': view.replace('a::CV', 'a::NEW'),
    'src/AP.hdbanalyticprivilege': privilege.replace('<modelUri>a::CV', '<modelUri>a::NEW'),
  });
  assert.equal(ws.prepare('src/AP.hdbanalyticprivilege: "true">a::C|V'), "This element can't be renamed.");
});

test('analytic privileges: the SQL of the condition', () => {
  const privilege = (table: string): string =>
    [
      '<Privilege:analyticPrivilege id="a::AP" privilegeType="SQL_ANALYTIC_PRIVILEGE">',
      '  <securedModels><modelUri useWildCards="true">%AREA%</modelUri></securedModels>',
      `  <whereSql>"AREA" &lt;&gt; 'x' AND AREA IN (SELECT AREA FROM &quot;a::${table}&quot; WHERE UPPER(AREA) = SESSION_USER)</whereSql>`,
      '</Privilege:analyticPrivilege>',
    ].join('\n');
  const table = 'COLUMN TABLE "a::AREAS" (AREA NVARCHAR(10))';
  const ws = new Workspace({ 'src/AREAS.hdbtable': table, 'src/AP.hdbanalyticprivilege': privilege('AREAS') });
  assert.deepEqual(ws.references('src/AREAS.hdbtable: "a::AR|EAS"', false), ['src/AP.hdbanalyticprivilege:3 &quot;a::AREAS&quot;']);
  const { files, confirm } = ws.rename('src/AP.hdbanalyticprivilege: a::AR|EAS', 'REGIONS');
  assert.deepEqual([files, confirm], [{ 'src/REGIONS.hdbtable': table.replace('AREAS', 'REGIONS'), 'src/AP.hdbanalyticprivilege': privilege('REGIONS') }, []]);
});

/** An analytic privilege of the repository that names the calculation view `view` in each of its places. */
const classicPrivilege = (view: string): string =>
  [
    '<Privilege:analyticPrivilege id="CV" schemaVersion="1.1">',
    '  <descriptions defaultDescription="CV"/>',
    '  <securedModels allInformationModels="false">',
    `    <modelUri>/demo.sales/calculationviews/${view}</modelUri>`,
    '    <modelUri>/demo.other/calculationviews/CV</modelUri>',
    '    <modelUri>/demo.sales/calculationviews/CV2</modelUri>',
    '    <modelUri> /demo.sales/attributeviews/AT </modelUri>',
    '  </securedModels>',
    '  <restriction logicalOperator="AND">',
    '    <filter attributeName="CV"/>',
    '    <attributeName>CV</attributeName>',
    `    <originInformationModelUri>/demo.sales/calculationviews/${view}</originInformationModelUri>`,
    '  </restriction>',
    '  <restriction><filter attributeName="A"/><dimensionUri>/demo.sales/attributeviews/AT</dimensionUri></restriction>',
    `  <whereSql>CV IN (SELECT CV FROM &quot;_SYS_BIC&quot;.&quot;demo.sales/${view}&quot;)</whereSql>`,
    '</Privilege:analyticPrivilege>',
  ].join('\n');

test('analytic privileges of the repository: the views of their paths and conditions [XSC]', () => {
  const view = (id: string): string => `<Calculation:scenario id="${id}"></Calculation:scenario>`;
  const privilege = 'demo/roles/AP.analyticprivilege';
  const ws = new Workspace({
    'demo/sales/CV.calculationview': view('CV'),
    'demo/other/CV.calculationview': view('CV'),
    'demo/sales/AT.attributeview': '<Dimension:dimension id="AT"/>',
    [privilege]: classicPrivilege('CV'),
    // a view of the same name in another package, and none of the name
    'demo/roles/OTHER.analyticprivilege': '<Privilege:analyticPrivilege id="CV"><securedModels><modelUri>/demo.other/calculationviews/CV</modelUri></securedModels></Privilege:analyticPrivilege>',
    'demo/roles/ALL.analyticprivilege': '<Privilege:analyticPrivilege id="ALL"><securedModels allInformationModels="true"/></Privilege:analyticPrivilege>',
  });
  assert.deepEqual(ws.references('demo/sales/CV.calculationview: "C|V"', false), [
    `${privilege}:4 /demo.sales/calculationviews/CV`,
    `${privilege}:12 /demo.sales/calculationviews/CV`,
    `${privilege}:15 &quot;demo.sales/CV&quot;`,
  ]);
  assert.deepEqual(ws.references(`${privilege}: <dimensionUri>/demo.sales/attributeviews/A|T`, false), [`${privilege}:7 /demo.sales/attributeviews/AT`, `${privilege}:14 /demo.sales/attributeviews/AT`]);
  for (const cursor of ['demo/sales/CV.calculationview: "C|V"', `${privilege}: <modelUri>/demo.sales/calculationviews/C|V`, `${privilege}: <originInformationModelUri>/demo.sales/calculationviews/C|V`]) {
    assert.equal(ws.prepare(cursor), 'CV', cursor);
    const { files, confirm } = ws.rename(cursor, 'CV_NEW');
    assert.deepEqual([files, confirm], [{ 'demo/sales/CV_NEW.calculationview': view('CV_NEW'), [privilege]: classicPrivilege('CV_NEW') }, []], cursor);
  }
  assert.equal(ws.prepare(`${privilege}: /demo.sales/attributeviews/A|T`), "Attribute views can't be renamed yet.");
  assert.equal(ws.prepare(`${privilege}: <attributeName>C|V`), "Row fields, and columns that no file of the workspace defines, can't be renamed.");
  assert.equal(ws.prepare(`${privilege}: /demo.sales/calculationviews/CV|2`), "No file of the workspace defines 'demo.sales/CV2'.");
});

// ---------------------------------------------------------------------------
// Flowgraphs
// ---------------------------------------------------------------------------

/** A flowgraph of `nodes`: the attributes of each, and what is in it. */
const flowgraph = (...nodes: [attributes: string, body?: string][]): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<flowgraph:ContainerNode xmi:id="c" name="ORDERS">',
    ...nodes.map(([attributes, body = '']) => `  <nodes xmi:id="n" ${attributes}>${body}</nodes>`),
    '</flowgraph:ContainerNode>',
  ].join('\n');

test('flowgraphs: the objects of data nodes, not the names of the editor', () => {
  const table = 'COLUMN TABLE "a::ORDERS" (ORDERS INTEGER)';
  const load = (name: string): string =>
    flowgraph(
      [`name="ORDERS" xsi:type="flowgraph:DataNode" catalogObjectName="${name}" type="DATABASE_TABLE"`, '<annotations key="sap.afm.displayName" value="ORDERS"/><annotations key="columns" value="[{&quot;name&quot;:&quot;ORDERS&quot;}]"/><outputs name="ORDERS"><attributes name="ORDERS"/></outputs>'],
      ['name="other" xsi:type="flowgraph:DataNode" catalogObjectName="b::ORDERS" type="DATABASE_TABLE"'],
      ['name="longer" xsi:type="flowgraph:DataNode" catalogObjectName="a::ORDERS2" type="TEMPLATE_TABLE"']
    );
  const ws = new Workspace({ 'src/ORDERS.hdbtable': table, 'src/load.hdbflowgraph': load('a::ORDERS') });
  assert.deepEqual(ws.references('src/ORDERS.hdbtable: "a::OR|DERS"', false), ['src/load.hdbflowgraph:3 a::ORDERS']);
  for (const cursor of ['src/ORDERS.hdbtable: "a::OR|DERS"', 'src/load.hdbflowgraph: a::OR|DERS']) {
    assert.equal(ws.prepare(cursor), 'ORDERS');
    const { files, confirm } = ws.rename(cursor, 'A&B');
    assert.deepEqual([files, confirm], [{ 'src/A&B.hdbtable': table.replace('a::ORDERS', 'a::A&B'), 'src/load.hdbflowgraph': load('a::A&amp;B') }, []]);
    assert.equal(ws.flowgraphNote(cursor), undefined);
  }
  assert.equal(ws.prepare('src/load.hdbflowgraph: <outputs name="OR|DERS'), "This element can't be renamed.");
});

test('flowgraphs: a CDS entity, a virtual table and a view', () => {
  const load = (entity: string, virtual: string, view: string): string =>
    flowgraph([`catalogObjectName="app::ctx.${entity}" type="DATABASE_TABLE"`], [`catalogObjectName="${virtual}" type="VIRTUAL_TABLE"`], [`catalogObjectName="app::${view}" type="DATABASE_VIEW"`]);
  const ws = new Workspace({
    'src/ctx.hdbcds': 'namespace app;\ncontext ctx { entity Item { key id : Integer; }; };',
    'src/VT.hdbvirtualtable': 'VIRTUAL TABLE "VT" AT "R"."D"."S"."T"',
    'src/CV.hdbcalculationview': '<Calculation:scenario id="app::CV"></Calculation:scenario>',
    'src/load.hdbflowgraph': load('Item', 'VT', 'CV'),
  });
  assert.equal(ws.rename('src/ctx.hdbcds: entity It|em', 'Line').files['src/load.hdbflowgraph'], load('Line', 'VT', 'CV'));
  assert.equal(ws.rename('src/VT.hdbvirtualtable: "V|T"', 'VT_NEW').files['src/load.hdbflowgraph'], load('Item', 'VT_NEW', 'CV'));
  assert.equal(ws.rename('src/CV.hdbcalculationview: "app::C|V"', 'CV_NEW').files['src/load.hdbflowgraph'], load('Item', 'VT', 'CV_NEW'));
});

test('flowgraphs: the procedure of a procedure node needs confirmation', () => {
  const load = (name: string): string => flowgraph([`name="P" xsi:type="flowgraph:ProcedureNode" procedureName="${name}"`]);
  const ws = new Workspace({ 'src/P.hdbprocedure': 'PROCEDURE "P" AS BEGIN END', 'src/load.hdbflowgraph': load('P') });
  assert.deepEqual(ws.references('src/P.hdbprocedure: "|P"', false), ['src/load.hdbflowgraph:3 P']);
  const { files, confirm } = ws.rename('src/P.hdbprocedure: "|P"', 'Q');
  assert.equal(files['src/load.hdbflowgraph'], load('Q'));
  assert.deepEqual(confirm, ['src/load.hdbflowgraph:3 The form of a procedure name in a flowgraph is not certain']);
});

test('flowgraphs: a notification names those that keep the old name', () => {
  const table = { 'src/ORDERS.hdbtable': 'COLUMN TABLE "ORDERS" (ID INTEGER)' };
  const cursor = 'src/ORDERS.hdbtable: "OR|DERS"';
  const reader = flowgraph(['name="ORDERS" catalogObjectName="ORDERS" type="VIRTUAL_TABLE"', '<annotations key="__DP_READER_OPTIONS__" value="&lt;PropertyGroup name=&quot;ORDERS&quot;/&gt;"/>']);
  const lookup = flowgraph(['name="Lookup" lookupTableName="ORDERS" lookupCondition="&quot;ORDERS&quot;.&quot;ID&quot; = &quot;Lookup_IN&quot;.&quot;ID&quot;"']);
  const schema = flowgraph(['name="N" authoringSchemaName="S" catalogObjectName="ORDERS"']);
  // read, in another letter case, a part of a word, a name of the editor
  const others = { 'src/a.hdbflowgraph': flowgraph(['catalogObjectName="ORDERS"']), 'src/b.hdbflowgraph': flowgraph(['name="ORDERS" lookupTableName="orders"'], ['lookupTableName="ORDERS_OLD"']), 'src/q.sql': 'SELECT * FROM orders;' };
  assert.equal(new Workspace({ ...table, ...others }).flowgraphNote(cursor), undefined);
  assert.equal(new Workspace({ ...table, ...others, 'src/c.hdbflowgraph': reader }).flowgraphNote(cursor), "'ORDERS' still appears in 1 flowgraph, in a place that the rename doesn't change: src/c.hdbflowgraph.");
  const many = new Workspace({ ...table, ...others, 'src/c.hdbflowgraph': reader, 'src/d.hdbflowgraph': lookup, 'src/e.hdbflowgraph': schema, 'src/f.hdbflowgraph': lookup });
  assert.equal(many.flowgraphNote(cursor), "'ORDERS' still appears in 4 flowgraphs, in places that the rename doesn't change: src/c.hdbflowgraph, src/d.hdbflowgraph, src/e.hdbflowgraph, and 1 more.");
  // what is not read stays
  assert.equal(many.rename(cursor, 'NEW').files['src/e.hdbflowgraph'], undefined);
  assert.equal(many.rename(cursor, 'NEW').files['src/c.hdbflowgraph'], reader.replace('catalogObjectName="ORDERS"', 'catalogObjectName="NEW"'));
});

// ---------------------------------------------------------------------------
// Calculation views
// ---------------------------------------------------------------------------

const cv = (id: string, body = ''): string => `<Calculation:scenario id="${id}">\n${body}</Calculation:scenario>`;
/** A data source that reads `uri` and has the `id` that the modelers give it, with the places that refer to it. */
const readsView = (uri: string): string =>
  [
    `<descriptions defaultDescription="CV"/><variableMappings><mapping dataSource="CV"><targetVariable name="P" resourceUri="${uri}"/><targetVariable name="Q" resourceUri="undefined::CV"/></mapping></variableMappings>`,
    `<dataSources><DataSource id="CV"><resourceUri>${uri}</resourceUri></DataSource></dataSources>`,
    '<calculationViews><calculationView id="N"><input node="CV"/></calculationView></calculationViews>\n',
  ].join('\n');

test('a calculation view of a container is renamed with its file and every reference', () => {
  const files = (name: string): Files => ({
    [`src/${name}.hdbcalculationview`]: cv(`a.b::${name}`, '<descriptions defaultDescription="CV"/>'),
    'src/TOP.hdbcalculationview': cv('a.b::TOP', readsView(`a.b::${name}`)),
    'src/p.hdbprocedure': `PROCEDURE "a.b::p" AS BEGIN x = SELECT "CV".id FROM "a.b::${name}"('PLACEHOLDER' = ('$$P$$', '1')) AS "CV"; END`,
    'src/s.hdbsynonym': `{ "a.b::S": { "target": { "object": "a.b::${name}" } } }`,
    'src/r.hdbrole': `{ "role": { "name": "a.b::R", "object_privileges": [{ "name": "a.b::${name}", "privileges": ["SELECT"] }] } }`,
    'cfg/g.hdbgrants': `{ "g": { "object_owner": { "object_privileges": [{ "name": "a.b::${name}", "privileges": ["SELECT"] }] } } }`,
    'src/ap.hdbanalyticprivilege': `<Privilege:analyticPrivilege id="a.b::AP"><securedModels><modelUri>a.b::${name}</modelUri></securedModels></Privilege:analyticPrivilege>`,
    'src/dyn.hdbprocedure': `PROCEDURE "a.b::dyn" AS BEGIN EXEC 'SELECT * FROM "a.b::${name}"'; END`,
    'js/x.xsjs': `conn.executeQuery('SELECT * FROM "a.b::${name}"');`,
    'js/named.xsodata': `service { "a.b::${name}" as "Views"; }`,
  });
  const others: Files = {
    'js/bare.xsodata': 'service { "a.b::CV" key ("ID"); }',
    'lib/CV.hdbcalculationview': cv('a.c::CV'),
    'lib/q.sql': 'SELECT * FROM "a.c::CV", "CV", "a.b::CV2"',
  };
  const ws = new Workspace({ ...files('CV'), ...others });
  for (const cursor of ['src/CV.hdbcalculationview: "a.b::|CV"', 'src/p.hdbprocedure: FROM "a.b::C|V"', 'src/TOP.hdbcalculationview: <resourceUri>a.b::C|V', 'src/TOP.hdbcalculationview: resourceUri="a.b::C|V']) {
    assert.equal(ws.prepare(cursor), 'CV', cursor);
    const { files: changed, confirm } = ws.rename(cursor, 'CV_NEW 2-x');
    // the entity set keeps its name, the ids inside a view stay, and so do the names of the other package
    assert.deepEqual(changed, { ...files('CV_NEW 2-x'), 'js/bare.xsodata': 'service { "a.b::CV_NEW 2-x" as "CV" key ("ID"); }' });
    assert.deepEqual(confirm.sort(), ['cfg/g.hdbgrants:1 The schema comes from the grantor service', 'js/x.xsjs:1 Dynamic SQL string', 'src/dyn.hdbprocedure:1 Dynamic SQL string']);
  }
});

test('a calculation view of the repository takes its name from its file', () => {
  const files = (name: string, id = name): Files => ({
    [`demo/sales/${name}.calculationview`]: cv(id),
    'demo/sales/TOP.calculationview': cv('TOP', readsView(`/demo.sales/calculationviews/${name}`)),
    'demo/roles/r.hdbrole': `role demo.roles::r { sql object demo.sales:${name}.calculationview: SELECT; catalog sql object "_SYS_BIC"."demo.sales/${name}": SELECT; }`,
    'demo/q.sql': `SELECT * FROM "_SYS_BIC"."demo.sales/${name}"`,
  });
  const others: Files = {
    'demo/svc.xsodata': 'service { "demo.sales/CV.calculationview"; "_SYS_BIC"."demo.sales/CV" as "V"; }',
    'demo/other/CV.calculationview': cv('CV'),
    'demo/other.sql': 'SELECT * FROM "_SYS_BIC"."demo.other/CV", "X"."demo.sales/CV", "_SYS_BIC"."demo.sales/CV2"',
  };
  const service = 'service { "demo.sales/N.V.calculationview" as "CV"; "_SYS_BIC"."demo.sales/N.V" as "V"; }';
  const ws = new Workspace({ ...files('CV'), ...others });
  for (const cursor of ['demo/sales/CV.calculationview: "C|V"', 'demo/q.sql: demo.sales/|CV', 'demo/roles/r.hdbrole: demo.sales:C|V.calc', 'demo/sales/TOP.calculationview: <resourceUri>/demo.sales/calculationviews/C|V']) {
    assert.equal(ws.prepare(cursor), 'CV', cursor);
    const { files: changed, confirm } = ws.rename(cursor, 'N.V');
    assert.deepEqual(changed, { ...files('N.V'), 'demo/svc.xsodata': service });
    assert.deepEqual(confirm, []);
  }
  // an id that is not the name of the file: the file names the view, and the id follows
  const stale = new Workspace(files('CV', 'OLD_COPY'));
  assert.deepEqual(stale.rename('demo/sales/CV.calculationview: "OLD|_COPY"', 'NEW').files, files('NEW'));
  // a path with the whole name of a view of a container
  const passed = (name: string): string => cv('a::TOP', `<mapping><targetVariable name="P" resourceUri="/undefined/calculationviews/a::${name}"/></mapping>`);
  const container = new Workspace({ 'src/CV.hdbcalculationview': cv('a::CV'), 'src/TOP.hdbcalculationview': passed('CV') });
  assert.equal(container.rename('src/CV.hdbcalculationview: "a::C|V"', 'N').files['src/TOP.hdbcalculationview'], passed('N'));
  // a view of a container in a file with the Classic suffix
  const hdi = new Workspace({ 'src/CV.calculationview': cv('a::CV'), 'q.sql': 'SELECT * FROM "a::CV"' });
  assert.deepEqual(hdi.rename('q.sql: "a::C|V"', 'N').files, { 'src/N.calculationview': cv('a::N'), 'q.sql': 'SELECT * FROM "a::N"' });
});

test('a calculation view: its snapshot queries and the scripts that read it', () => {
  const snapshot = (name: string): string =>
    [
      '<snapshotViews>',
      `<query id="Q1" generatedSnapshotView="I_CV_Q1"><queryString>SELECT &quot;CV&quot;, SUM(&quot;M&quot;) AS &quot;M&quot;\nFROM  &quot;${name}&quot;\n(placeholder.&quot;$$P$$&quot;=&gt;'x')&#10;WHERE &quot;M&quot; &lt; 1 GROUP BY &quot;CV&quot;</queryString></query>`,
      `<query id="Q2" queryString="SELECT &quot;CV&quot;&#xA;FROM &quot;${name}&quot;"/>`,
      '</snapshotViews>',
    ].join('\n');
  const ws = new Workspace({ 'CV.hdbcalculationview': cv('CV', snapshot('CV')) });
  assert.deepEqual(ws.references('CV.hdbcalculationview: id="C|V"'), ['CV.hdbcalculationview:1 CV', 'CV.hdbcalculationview:4 &quot;CV&quot;', 'CV.hdbcalculationview:6 &quot;CV&quot;']);
  const { files, confirm } = ws.rename('CV.hdbcalculationview: id="C|V"', 'NEW');
  assert.deepEqual([files, confirm], [{ 'NEW.hdbcalculationview': cv('NEW', snapshot('NEW')) }, []]);

  const script = (view: string, table: string): string =>
    cv('S', `<calculationViews><calculationView id="Script_View"><definition> /* begin */ BEGIN var_out = select CV from &quot;_SYS_BIC&quot;.&quot;demo.sales/${view}&quot; where CV &lt; 11; t = SELECT * FROM &quot;demo.sales::${table}&quot;; END</definition></calculationView></calculationViews>`);
  const classic = new Workspace({ 'demo/sales/CV.calculationview': cv('CV'), 'demo/sales/T.hdbtable': 'table.schemaName = "S";', 'demo/sales/S.calculationview': script('CV', 'T') });
  assert.equal(classic.rename('demo/sales/CV.calculationview: id="C|V"', 'NEW').files['demo/sales/S.calculationview'], script('NEW', 'T'));
  assert.equal(classic.rename('demo/sales/S.calculationview: demo.sales::|T', 'U').files['demo/sales/S.calculationview'], script('CV', 'U'));
});

test('the further objects of a calculation view follow its name', () => {
  const sql = (name: string): string =>
    `SELECT * FROM "a::${name}/REGION/hier/REGION"; CALL "a::${name}/Q1/SNAP/SNAPSHOT/INSERT"(); SELECT * FROM "_SYS_BIC"."demo.sales/${name}/REGION/hier/REGION"; SELECT * FROM "a::CV2/R/hier/R", "a::T/CV", "a::CV/OWN";`;
  const files = {
    'src/CV.hdbcalculationview': cv('a::CV'),
    'src/T.hdbtable': 'COLUMN TABLE "a::T" (id INTEGER)',
    'src/OWN.hdbsynonym': '{ "a::CV/OWN": { "target": { "object": "a::T" } } }',
    'q.sql': sql('CV'),
    'r.hdbrole': '{ "role": { "name": "R", "object_privileges": [{ "name": "a::CV/Q1/SNAP/SNAPSHOT" }] } }',
  };
  const ws = new Workspace(files);
  assert.deepEqual(ws.references('src/CV.hdbcalculationview: "a::C|V"', false), ['q.sql:1 "a::CV/REGION/hier/REGION"', 'q.sql:1 "a::CV/Q1/SNAP/SNAPSHOT/INSERT"', 'r.hdbrole:1 "a::CV/Q1/SNAP/SNAPSHOT"']);
  assert.equal(ws.prepare('q.sql: "a::C|V/REGION'), 'CV');
  assert.equal(ws.prepare('q.sql: "a::CV/REGION/hi|er'), "No file of the workspace defines 'CV/REGION/hier/REGION'.");
  const { files: changed, confirm } = ws.rename('q.sql: "a::C|V/REGION', 'NEW');
  assert.deepEqual(changed, {
    'src/NEW.hdbcalculationview': cv('a::NEW'),
    'q.sql': sql('CV').replace('a::CV/REGION', 'a::NEW/REGION').replace('a::CV/Q1', 'a::NEW/Q1'),
    'r.hdbrole': files['r.hdbrole'].replace('CV', 'NEW'),
  });
  assert.deepEqual(confirm, []);
  // of the repository, after the package
  const classic = new Workspace({ 'demo/sales/CV.calculationview': cv('CV'), 'q.sql': sql('CV'), 'x.xsjs': `conn.prepareStatement("${'SELECT * FROM \\"_SYS_BIC\\".\\"demo.sales/CV/R/hier/R\\"'}");` });
  const renamed = classic.rename('demo/sales/CV.calculationview: id="C|V"', 'NEW');
  assert.equal(renamed.files['q.sql'], sql('CV').replace('demo.sales/CV/', 'demo.sales/NEW/'));
  assert.equal(renamed.files['x.xsjs'], `conn.prepareStatement("${'SELECT * FROM \\"_SYS_BIC\\".\\"demo.sales/NEW/R/hier/R\\"'}");`);
  assert.deepEqual(renamed.confirm, ['x.xsjs:1 Dynamic SQL string']);
});

test('new names that a calculation view is refused', () => {
  const ws = new Workspace({
    'src/CV.hdbcalculationview': cv('a::CV'),
    'src/OTHER.hdbcalculationview': cv('a::OTHER'),
    'demo/sales/CV.calculationview': cv('CV'),
    'demo/sales/AT.attributeview': '<Dimension:dimension id="AT"/>',
  });
  const hdi = 'src/CV.hdbcalculationview: "a::C|V"';
  for (const name of ['A.B', 'A&B', 'A/B', 'A"B', 'A$']) assert.equal(ws.refused(hdi, name), `'${name}' can't name a calculation view: only letters, digits, '_', '-' and spaces are allowed.`);
  assert.equal(ws.refused(hdi, 'b::CV'), "'b::CV' can't contain '::'.");
  assert.equal(ws.refused(hdi, ' '), 'The new name is empty.');
  assert.equal(ws.refused(hdi, 'OTHER'), "'OTHER' is already defined in src/OTHER.hdbcalculationview.");
  const classic = 'demo/sales/CV.calculationview: id="C|V"';
  assert.equal(ws.refused(classic, 'AT'), "'AT' is already defined in demo/sales/AT.attributeview.");
  assert.equal(ws.refused(classic, 'A/B'), "'A/B' can't be a file name, and demo/sales/CV.calculationview is named after the object.");
  assert.equal(ws.refused(classic, 'cv', () => 'CV'), "The file system doesn't tell 'cv' from 'CV', and demo/sales/CV.calculationview is named after the object.");
  // the name of the other package is free
  assert.ok(ws.rename(classic, 'OTHER').files['demo/sales/OTHER.calculationview']);
});

test('a calculation view with another file name, two of one name, and damaged XML', () => {
  const other = new Workspace({ 'src/view.hdbcalculationview': cv('a::CV'), 'q.sql': 'SELECT * FROM "a::CV"' });
  assert.deepEqual(Object.keys(other.rename('q.sql: "a::C|V"', 'N').files), ['src/view.hdbcalculationview', 'q.sql']);
  const two = new Workspace({ 'x/CV.hdbcalculationview': cv('a::CV'), 'y/CV.hdbcalculationview': cv('a::CV'), 'q.sql': 'SELECT * FROM "a::CV"' });
  assert.equal(two.prepare('q.sql: "a::C|V"'), "'CV' may be one of several objects: x/CV.hdbcalculationview, y/CV.hdbcalculationview. Rename it where it is defined.");
  const { files, confirm } = two.rename('x/CV.hdbcalculationview: "a::C|V"', 'N');
  assert.deepEqual([Object.keys(files), confirm], [['x/N.hdbcalculationview', 'q.sql'], ['q.sql:1 Another object of the workspace has this name']]);

  const open = (name: string): string => `<Calculation:scenario id="a::${name}"><dataSources><DataSource id="T"><resourceUri>a::T</resourceUri>`;
  const reader = (name: string): string => `<Calculation:scenario id="a::R"><dataSources><DataSource id="CV"><resourceUri>a::${name}</resourceUri></dataSources><query><queryString>SELECT * FROM &quot;a::${name}&quot;`;
  const damaged = new Workspace({ 'CV.hdbcalculationview': open('CV'), 'R.hdbcalculationview': `${reader('CV')}</queryString>` });
  assert.deepEqual(damaged.rename('CV.hdbcalculationview: "a::C|V"', 'N').files, { 'N.hdbcalculationview': open('N'), 'R.hdbcalculationview': `${reader('N')}</queryString>` });
});
