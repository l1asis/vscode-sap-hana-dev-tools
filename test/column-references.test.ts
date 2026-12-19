/**
 * Find All References and Rename for the columns of tables, views and table types and the elements of CDS entities
 * and views, over the files of a workspace (`docs/specs/diagnostics/sql-intellisense.md` §8.10, columns).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { COLUMN_MESSAGES } from '../src/sql/column-references';
import { mentions, ObjectReferences, type WorkspaceRename } from '../src/sql/object-references';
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

  private read(references: ObjectReferences, cursor: string, typed?: string) {
    const { file, offset } = this.at(cursor);
    const target = references.targetAt(file, offset);
    assert.ok(target && !('error' in target), JSON.stringify(target));
    assert.equal(target.type, 'column', JSON.stringify(target));
    const names = references.namesOf(target, typed);
    return { target, files: this.files.filter((f) => references.filesOf(target).includes(f.file) || mentions(f.text, names)) };
  }

  /** `<path>:<line> <text>` of each reference. */
  references(cursor: string, includeDeclaration = true): string[] {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor);
    return references.references(target, files, includeDeclaration).map((r) => {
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
    return target.placeholder;
  }

  private run(cursor: string, name: string): WorkspaceRename | { readonly error: string } {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor, name);
    return references.rename(target, files, name);
  }

  /** The message of the files that the rename at `cursor` does not read but that write the column's name, if any. */
  unread(cursor: string): string | undefined {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor);
    if (target.type !== 'column') return undefined;
    const paths = references.columns.unread(target, files);
    return paths.length > 0 ? COLUMN_MESSAGES.unread(target.column, paths) : undefined;
  }

  refused(cursor: string, name: string): string {
    const result = this.run(cursor, name);
    assert.ok('error' in result, JSON.stringify(result));
    return result.error;
  }

  /** The changed files after the rename, and `<path>:<line> <label>` of the edits to confirm. */
  rename(cursor: string, name: string): { files: Files; confirm: string[] } {
    const result = this.run(cursor, name);
    assert.ok('edits' in result, JSON.stringify(result));
    const files: Files = {};
    const confirm: string[] = [];
    for (const { file, path, text } of this.files) {
      const edits = result.edits.filter((e) => e.file === file).sort((a, b) => b.start - a.start);
      if (edits.length === 0) continue;
      let out = text;
      edits.forEach((e, i) => {
        assert.ok(i === 0 || e.end <= edits[i - 1].start, 'the edits do not overlap');
        out = out.slice(0, e.start) + e.newText + out.slice(e.end);
        if (e.confirmation !== undefined) confirm.unshift(`${path}:${text.slice(0, e.start).split('\n').length} ${e.confirmation}`);
      });
      files[path] = out;
    }
    return { files, confirm };
  }
}

const TABLE = 'COLUMN TABLE orders (id INTEGER, status NVARCHAR(10), PRIMARY KEY (id))';

// ---------------------------------------------------------------------------
// SQL tables
// ---------------------------------------------------------------------------

test('columns: references of a table column in SQL and SQLScript, qualified and unqualified', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/q.sql': "SELECT status, o.status FROM orders o WHERE orders_status = 1;\nUPDATE orders SET status = 'X' WHERE id = 1;\nINSERT INTO orders (id, status) VALUES (1, 'A');",
  });
  assert.deepEqual(ws.references('src/orders.hdbtable: sta|tus NVARCHAR'), [
    'src/orders.hdbtable:1 status',
    'src/q.sql:1 status',
    'src/q.sql:1 status',
    'src/q.sql:2 status',
    'src/q.sql:3 status',
  ]);
  assert.deepEqual(ws.references('src/q.sql: o.sta|tus', false), ['src/q.sql:1 status', 'src/q.sql:1 status', 'src/q.sql:2 status', 'src/q.sql:3 status']);
});

test('columns: rename of a table column edits keys, lists and the SQL that reads it', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/idx.hdbindex': 'INDEX orders_id ON orders (id DESC)',
    'src/p.hdbprocedure': 'PROCEDURE p AS BEGIN\n  SELECT o.id, id FROM orders AS o;\n  DELETE FROM orders WHERE id = 2;\nEND',
  });
  const { files, confirm } = ws.rename('src/orders.hdbtable: (i|d INTEGER', 'order_id');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files, {
    'src/orders.hdbtable': 'COLUMN TABLE orders (order_id INTEGER, status NVARCHAR(10), PRIMARY KEY (order_id))',
    'src/idx.hdbindex': 'INDEX orders_id ON orders (order_id DESC)',
    'src/p.hdbprocedure': 'PROCEDURE p AS BEGIN\n  SELECT o.order_id, order_id FROM orders AS o;\n  DELETE FROM orders WHERE order_id = 2;\nEND',
  });
});

test('columns: a view keeps its column with an alias, and its readers keep reading it', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/v.hdbview': 'VIEW v AS SELECT id, orders.status, status AS s FROM orders WHERE status IS NOT NULL',
    'src/r.sql': 'SELECT status FROM v;',
  });
  const { files, confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.deepEqual(confirm, []);
  assert.deepEqual(files, {
    'src/orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))',
    'src/v.hdbview': 'VIEW v AS SELECT id, orders.state AS status, state AS s FROM orders WHERE state IS NOT NULL',
  });
  // the view's own column
  assert.deepEqual(ws.references('src/r.sql: SELECT sta|tus'), ['src/v.hdbview:1 status', 'src/r.sql:1 status']);
  assert.deepEqual(ws.rename('src/r.sql: SELECT sta|tus', 'st').files, {
    'src/r.sql': 'SELECT st FROM v;',
    'src/v.hdbview': 'VIEW v AS SELECT id, orders.status AS st, status AS s FROM orders WHERE status IS NOT NULL',
  });
});

test('columns: WITH queries, derived tables and table variables pass the name on', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/p.hdbprocedure':
      'PROCEDURE p AS BEGIN\n  lt = SELECT status FROM orders;\n  SELECT status FROM :lt;\n  WITH q AS (SELECT status FROM orders) SELECT q.status FROM q;\n  SELECT d.status FROM (SELECT status FROM orders) AS d;\n  WITH r AS (SELECT status AS status FROM orders) SELECT status FROM r;\nEND',
  });
  const { files } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.equal(
    files['src/p.hdbprocedure'],
    'PROCEDURE p AS BEGIN\n  lt = SELECT state FROM orders;\n  SELECT state FROM :lt;\n  WITH q AS (SELECT state FROM orders) SELECT q.state FROM q;\n  SELECT d.state FROM (SELECT state FROM orders) AS d;\n  WITH r AS (SELECT state AS status FROM orders) SELECT status FROM r;\nEND'
  );
});

test('columns: names that may be another column or a variable need confirmation', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/p.hdbprocedure': 'PROCEDURE p (IN status INT) AS BEGIN\n  SELECT id FROM orders, unknown_table WHERE status = 1;\n  SELECT id FROM orders WHERE status = :status;\nEND',
  });
  const { confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.deepEqual(confirm, [
    'src/p.hdbprocedure:2 A table of the statement whose columns are not all known may have this column',
    "src/p.hdbprocedure:3 May be the SQLScript variable 'status'",
  ]);
});

test('columns: a name that several tables of the statement have is none of them', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': 'COLUMN TABLE items (id INTEGER, qty INTEGER)',
    'src/q.sql': 'SELECT o.id FROM orders o JOIN items i ON i.id = o.id WHERE id = 1;',
  });
  assert.deepEqual(ws.references('src/orders.hdbtable: (i|d INTEGER'), ['src/orders.hdbtable:1 id', 'src/orders.hdbtable:1 id', 'src/q.sql:1 id', 'src/q.sql:1 id']);
});

test('columns: refusals', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/v.hdbview': 'VIEW v AS SELECT * FROM orders',
    'src/q.sql': 'SELECT status FROM v;',
  });
  assert.equal(ws.refused('src/orders.hdbtable: sta|tus NVARCHAR', 'id'), "'ID' is already a column of ORDERS in src/orders.hdbtable.");
  assert.equal(ws.prepare('src/v.hdbview: SELECT |*'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/orders.hdbtable: sta|tus NVARCHAR', false), 'Renaming columns needs the workspace index.');
});

test('columns: a view whose * gives the column passes the rename to its readers, with confirmation', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/v.hdbview': 'VIEW v AS SELECT * FROM orders',
    'src/q.sql': 'SELECT status FROM v;',
  });
  const { files, confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.deepEqual(files['src/q.sql'], 'SELECT state FROM v;');
  assert.deepEqual(confirm, ["src/q.sql:1 Reads the column through the '*' of V"]);
});

test('columns: Classic tables and their pkcolumns and indexColumns', () => {
  const ws = new Workspace({
    'src/T.hdbtable':
      'table.schemaName = "S";\ntable.columns = [ { name = "ID"; sqlType = INTEGER; }, { name = "A"; sqlType = INTEGER; } ];\ntable.primaryKey.pkcolumns = ["ID"];\ntable.indexes = [ { name = "I"; unique = false; indexColumns = ["ID", "A"]; } ];',
    'src/q.sql': 'SELECT id FROM "S"."src::T";',
  });
  const { files } = ws.rename('src/T.hdbtable: name = "I|D"', 'KEY_ID');
  assert.deepEqual(files, {
    'src/T.hdbtable':
      'table.schemaName = "S";\ntable.columns = [ { name = "KEY_ID"; sqlType = INTEGER; }, { name = "A"; sqlType = INTEGER; } ];\ntable.primaryKey.pkcolumns = ["KEY_ID"];\ntable.indexes = [ { name = "I"; unique = false; indexColumns = ["KEY_ID", "A"]; } ];',
    'src/q.sql': 'SELECT KEY_ID FROM "S"."src::T";',
  });
});

test('columns: CDS elements, associations, type of and views', () => {
  const ws = new Workspace({
    'src/m.hdbcds':
      'namespace app;\ncontext m {\n  entity Head { key id : Integer; status : String(10); items : association to Item on items.head = id; };\n  entity Item { key id : Integer; head : Integer; s : type of Head.status; h : association to Head { id }; };\n  define view V as select from Head { id, status as st } where status = \'A\';\n};',
    'src/q.sql': 'SELECT "id" FROM "app::m.Head";',
  });
  const { files } = ws.rename('src/m.hdbcds: key i|d : Integer; status', 'hid');
  assert.deepEqual(files, {
    'src/m.hdbcds':
      'namespace app;\ncontext m {\n  entity Head { key hid : Integer; status : String(10); items : association to Item on items.head = hid; };\n  entity Item { key id : Integer; head : Integer; s : type of Head.status; h : association to Head { hid }; };\n  define view V as select from Head { hid as id, status as st } where status = \'A\';\n};',
    'src/q.sql': 'SELECT "hid" FROM "app::m.Head";',
  });
  assert.deepEqual(ws.rename('src/m.hdbcds: sta|tus : String', 'state').files['src/m.hdbcds'].includes('s : type of Head.state'), true);
});

test('columns: a script with keys, foreign keys, ALTER TABLE and COMMENT ON COLUMN', () => {
  const ws = new Workspace({
    'src/s.sql': [
      'CREATE COLUMN TABLE head (id INT, code NVARCHAR(5), PRIMARY KEY (id), CHECK (id > 0));',
      'CREATE COLUMN TABLE item (head_id INT REFERENCES head (id), id INT, FOREIGN KEY (head_id) REFERENCES head (id));',
      'ALTER TABLE head ADD CONSTRAINT u_code UNIQUE (code, id);',
      "COMMENT ON COLUMN head.id IS 'key';",
      'CREATE INDEX i_head ON head (id);',
    ].join('\n'),
  });
  const { files, confirm } = ws.rename('src/s.sql: head (i|d INT', 'head_key');
  assert.deepEqual(confirm, []);
  assert.equal(
    files['src/s.sql'],
    [
      'CREATE COLUMN TABLE head (head_key INT, code NVARCHAR(5), PRIMARY KEY (head_key), CHECK (head_key > 0));',
      'CREATE COLUMN TABLE item (head_id INT REFERENCES head (head_key), id INT, FOREIGN KEY (head_id) REFERENCES head (head_key));',
      'ALTER TABLE head ADD CONSTRAINT u_code UNIQUE (code, head_key);',
      "COMMENT ON COLUMN head.head_key IS 'key';",
      'CREATE INDEX i_head ON head (head_key);',
    ].join('\n')
  );
  // the column of the other table keeps its name
  assert.deepEqual(ws.references('src/s.sql: INT REFERENCES head (id), i|d INT', true), ['src/s.sql:2 id']);
});

test('columns: a table type, its table variables and parameters', () => {
  const ws = new Workspace({
    'src/tt.hdbtabletype': 'TYPE tt_order AS TABLE (id INT, amount DECIMAL(15, 2))',
    'src/p.hdbprocedure': 'PROCEDURE p (IN it tt_order) AS BEGIN\n  DECLARE lt tt_order;\n  lt = SELECT id, amount FROM :it;\n  SELECT :lt.amount[1] AS a FROM dummy;\nEND',
  });
  assert.deepEqual(ws.references('src/tt.hdbtabletype: amo|unt', false), ['src/p.hdbprocedure:3 amount', 'src/p.hdbprocedure:4 amount']);
});

test('columns: a rename that changes what a name reads is refused', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': 'COLUMN TABLE items (item_id INTEGER, qty INTEGER)',
    'src/q.sql': 'SELECT 1 FROM dummy;\nSELECT qty FROM orders, items;',
  });
  assert.equal(ws.refused('src/orders.hdbtable: sta|tus NVARCHAR', 'qty'), "'QTY' would change how line 2 of src/q.sql is read.");
  assert.equal(ws.refused('src/orders.hdbtable: sta|tus NVARCHAR', 'a.b'), "'a.b' is not a valid SQLScript identifier. Put it in double quotes.");
});

test('columns: another table with a column of the name is no reference', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': 'COLUMN TABLE items (id INTEGER, status INTEGER)',
    'src/q.sql': 'SELECT status FROM items;\nSELECT i.status, o.id FROM items i, orders o;\nUPDATE items SET status = 1;',
  });
  assert.deepEqual(ws.references('src/orders.hdbtable: sta|tus NVARCHAR'), ['src/orders.hdbtable:1 status']);
  assert.deepEqual(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state').files, {
    'src/orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))',
  });
});

test('columns: a quoted column and a new name that needs quotes', () => {
  const ws = new Workspace({
    'src/t.hdbtable': 'COLUMN TABLE t ("Amount" DECIMAL(15, 2), qty INT)',
    'src/q.sql': 'SELECT "Amount", qty FROM t;',
  });
  assert.deepEqual(ws.rename('src/q.sql: "Amo|unt"', 'Total Amount').files, {
    'src/t.hdbtable': 'COLUMN TABLE t ("Total Amount" DECIMAL(15, 2), qty INT)',
    'src/q.sql': 'SELECT "Total Amount", qty FROM t;',
  });
  assert.deepEqual(ws.rename('src/q.sql: q|ty FROM', '"Qty"').files, {
    'src/t.hdbtable': 'COLUMN TABLE t ("Amount" DECIMAL(15, 2), "Qty" INT)',
    'src/q.sql': 'SELECT "Amount", "Qty" FROM t;',
  });
});

test('columns: a parameterized view keeps its column, and a view with a column list renames the item', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/v.hdbview': 'VIEW v (IN p INT) AS SELECT status FROM orders WHERE id = :p',
    'src/w.hdbview': 'VIEW w (s) AS SELECT status FROM orders',
  });
  assert.deepEqual(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state').files, {
    'src/orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))',
    'src/v.hdbview': 'VIEW v (IN p INT) AS SELECT state AS status FROM orders WHERE id = :p',
    'src/w.hdbview': 'VIEW w (s) AS SELECT state FROM orders',
  });
});

test('columns: a CDS view with key items and a SQL view over a CDS entity', () => {
  const ws = new Workspace({
    'src/m.hdbcds': 'namespace app;\ncontext m {\n  entity Head { key id : Integer; status : String(10); };\n  define view V as select from Head as h { key h.id, status };\n};',
    'src/v.hdbview': 'VIEW sv AS SELECT "id" FROM "app::m.Head"',
  });
  assert.deepEqual(ws.rename('src/m.hdbcds: key i|d : Integer', 'hid').files, {
    'src/m.hdbcds': 'namespace app;\ncontext m {\n  entity Head { key hid : Integer; status : String(10); };\n  define view V as select from Head as h { key h.hid as id, status };\n};',
    'src/v.hdbview': 'VIEW sv AS SELECT "hid" AS "id" FROM "app::m.Head"',
  });
});

test('columns: a column of a view from a *, a structured column, and calculation views are refused', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/v.hdbview': 'VIEW v AS SELECT * FROM orders',
    'src/q.sql': 'SELECT status FROM v;',
  });
  assert.equal(ws.prepare('src/q.sql: SELECT sta|tus'), "'STATUS' comes from a '*' in src/v.hdbview. Rename the column where its source defines it.");
});

test('columns: the select items of a Classic view keep its columns [XSC]', () => {
  const ws = new Workspace({
    'src/T.hdbtable': 'table.schemaName = "S";\ntable.columns = [ { name = "ID"; sqlType = INTEGER; }, { name = "A"; sqlType = INTEGER; } ];\ntable.primaryKey = { pkcolumns = ["ID"]; };',
    'src/V.hdbview': 'schema = "S";\nquery = "SELECT ID, A AS X FROM \\"S\\".\\"src::T\\" WHERE ID > 0";',
  });
  assert.deepEqual(ws.rename('src/T.hdbtable: name = "I|D"', 'KEY_ID').files, {
    'src/T.hdbtable': 'table.schemaName = "S";\ntable.columns = [ { name = "KEY_ID"; sqlType = INTEGER; }, { name = "A"; sqlType = INTEGER; } ];\ntable.primaryKey = { pkcolumns = ["KEY_ID"]; };',
    'src/V.hdbview': 'schema = "S";\nquery = "SELECT KEY_ID AS ID, A AS X FROM \\"S\\".\\"src::T\\" WHERE KEY_ID > 0";',
  });
  // the column of the Classic view, by its alias in the query string
  assert.equal(ws.prepare('src/V.hdbview: AS |X FROM'), 'X');
});

test('columns: a column of another Classic table or CDS entity with the same name is no reference', () => {
  const ws = new Workspace({
    'src/T.hdbtable': 'table.columns = [ { name = "ID"; sqlType = INTEGER; } ];',
    'src/U.hdbtable': 'table.columns = [ { name = "ID"; sqlType = INTEGER; } ];\ntable.primaryKey.pkcolumns = ["ID"];',
    'src/m.hdbcds': 'namespace app;\ncontext m {\n  entity A { key id : Integer; };\n  entity B { key id : Integer; a : association to A { id }; c : type of id; };\n};',
    'src/q.sql': 'SELECT id FROM "src::U";',
  });
  assert.deepEqual(ws.references('src/T.hdbtable: "I|D"'), ['src/T.hdbtable:1 "ID"']);
  assert.deepEqual(ws.references('src/m.hdbcds: entity B { key i|d'), ['src/m.hdbcds:4 id', 'src/m.hdbcds:4 id']);
  assert.deepEqual(ws.references('src/m.hdbcds: entity A { key i|d', false), ['src/m.hdbcds:4 id']);
});

test('columns: a constraint of its own file and a foreign key between files', () => {
  const ws = new Workspace({
    'src/head.hdbtable': 'COLUMN TABLE head (id INTEGER PRIMARY KEY)',
    'src/item.hdbtable': 'COLUMN TABLE item (head_id INTEGER, line INTEGER)',
    'src/fk.hdbconstraint': 'CONSTRAINT fk_item_head ON item FOREIGN KEY (head_id) REFERENCES head (id)',
  });
  assert.deepEqual(ws.rename('src/head.hdbtable: (i|d INTEGER', 'head_key').files, {
    'src/head.hdbtable': 'COLUMN TABLE head (head_key INTEGER PRIMARY KEY)',
    'src/fk.hdbconstraint': 'CONSTRAINT fk_item_head ON item FOREIGN KEY (head_id) REFERENCES head (head_key)',
  });
  assert.deepEqual(ws.rename('src/item.hdbtable: (head|_id INTEGER', 'parent_id').files, {
    'src/item.hdbtable': 'COLUMN TABLE item (parent_id INTEGER, line INTEGER)',
    'src/fk.hdbconstraint': 'CONSTRAINT fk_item_head ON item FOREIGN KEY (parent_id) REFERENCES head (id)',
  });
});

test('columns: a table of the same name in two files, a CDS structure, and a calculation view are refused', () => {
  const ws = new Workspace({
    'a/orders.hdbtable': TABLE,
    'b/orders.hdbtable': TABLE,
    'src/q.sql': 'SELECT status FROM orders;',
    'src/m.hdbcds': 'namespace app;\ncontext m {\n  entity A { key id : Integer; };\n  entity B { key id : Integer; a : association to A; };\n};',
    'src/r.sql': 'SELECT "a.id" FROM "app::m.B";',
    'src/CV.hdbcalculationview':
      '<Calculation:scenario id="app::CV"><logicalModel id="N1"><attributes><attribute id="REGION"/></attributes></logicalModel></Calculation:scenario>',
    'src/c.sql': 'SELECT region FROM "app::CV";',
  });
  assert.equal(ws.prepare('src/q.sql: SELECT sta|tus'), "'STATUS' may be a column of several objects: a/orders.hdbtable, b/orders.hdbtable. Rename it where it is defined.");
  assert.deepEqual(ws.references('src/q.sql: SELECT sta|tus', false), ['src/q.sql:1 status']);
  assert.equal(ws.prepare('src/r.sql: "a.i|d"'), "'a.id' stands for an element of a structure or an association. Rename the element where it is defined.");
  assert.equal(ws.prepare('src/c.sql: SELECT reg|ion'), "Columns of calculation views can't be renamed yet.");
});

test('columns: a set operation passes the name on when every query reads the column', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': 'COLUMN TABLE items (id INTEGER, status NVARCHAR(10))',
    'src/q.sql': 'SELECT id FROM (SELECT id FROM orders UNION ALL SELECT id FROM orders) AS d;\nSELECT id FROM (SELECT id FROM orders UNION ALL SELECT id FROM items) AS e;',
  });
  // `PRIMARY KEY (id)` of the table, the three names of the first statement, and the one of the second that reads it
  assert.deepEqual(ws.references('src/orders.hdbtable: (i|d INTEGER', false), ['src/orders.hdbtable:1 id', 'src/q.sql:1 id', 'src/q.sql:1 id', 'src/q.sql:1 id', 'src/q.sql:2 id']);
  // the second derived table names its column after the renamed one, and its reader would lose it
  assert.equal(ws.refused('src/orders.hdbtable: (i|d INTEGER', 'order_id'), "'ORDER_ID' would change how line 2 of src/q.sql is read.");
});

test('columns: a name that two tables have would read one of them after the rename, and is refused', () => {
  const ws = new Workspace({
    'src/s.sql': 'CREATE TABLE x (a INT, b INT);\nCREATE TABLE y (a INT, b INT);\nSELECT * FROM x, y WHERE a = 1;',
  });
  assert.equal(ws.refused('src/s.sql: x (|a INT', 'c'), "'C' would change how line 3 of src/s.sql is read.");
});

test('columns: a SQL column with a dot in its quoted name', () => {
  const ws = new Workspace({ 'src/s.sql': 'CREATE TABLE "Prof" ("total.time" DOUBLE);\nSELECT "total.time" FROM "Prof";' });
  assert.deepEqual(ws.rename('src/s.sql: SELECT "total|.time"', 'total.secs').files, {
    'src/s.sql': 'CREATE TABLE "Prof" ("total.secs" DOUBLE);\nSELECT "total.secs" FROM "Prof";',
  });
});

// ---------------------------------------------------------------------------
// Strings: dynamic SQL and the SQL strings of XSJS code
// ---------------------------------------------------------------------------

const DYNAMIC = [
  'PROCEDURE p (IN tab NVARCHAR(20), IN cond NVARCHAR(100)) AS BEGIN',
  "  EXEC 'SELECT status FROM orders WHERE id = 1';",
  "  EXECUTE IMMEDIATE 'UPDATE orders SET status = ''X'' WHERE status = ''A''';",
  "  EXECUTE IMMEDIATE 'SELECT id FROM orders WHERE ' || 'status = 1';",
  "  EXEC 'SELECT status FROM orders WHERE ' || :cond || ' AND status = 2';",
  "  EXEC 'SELECT status FROM ' || :tab;",
  'END',
].join('\n');

test('columns: names in EXEC and EXECUTE IMMEDIATE strings need confirmation; fragments without their table are not read', () => {
  const ws = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/p.hdbprocedure': DYNAMIC });
  assert.deepEqual(ws.references('src/orders.hdbtable: sta|tus NVARCHAR', false), [
    'src/p.hdbprocedure:2 status',
    'src/p.hdbprocedure:3 status',
    'src/p.hdbprocedure:3 status',
    'src/p.hdbprocedure:4 status',
    'src/p.hdbprocedure:5 status',
  ]);
  const { files, confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.deepEqual(files['src/p.hdbprocedure'].split('\n'), [
    'PROCEDURE p (IN tab NVARCHAR(20), IN cond NVARCHAR(100)) AS BEGIN',
    "  EXEC 'SELECT state FROM orders WHERE id = 1';",
    "  EXECUTE IMMEDIATE 'UPDATE orders SET state = ''X'' WHERE state = ''A''';",
    // the joined literals read as one string, and the edit lands in the second
    "  EXECUTE IMMEDIATE 'SELECT id FROM orders WHERE ' || 'state = 1';",
    // `' AND status = 2'` and `'SELECT status FROM '` do not name the table of the column
    "  EXEC 'SELECT state FROM orders WHERE ' || :cond || ' AND status = 2';",
    "  EXEC 'SELECT status FROM ' || :tab;",
    'END',
  ]);
  assert.equal(files['src/orders.hdbtable'], 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))');
  assert.deepEqual(confirm, [2, 3, 3, 4, 5].map((line) => `src/p.hdbprocedure:${line} Dynamic SQL string`));
});

test('columns: a string that reads as SQL alone, and strings that do not', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/p.hdbprocedure': [
      'PROCEDURE p AS BEGIN',
      '  DECLARE v_sql NVARCHAR(200);',
      "  v_sql := 'SELECT status FROM orders';",
      "  SELECT 'status', 'Wrong status' FROM dummy;",
      "  EXEC 'EXEC ''SELECT status FROM orders''';",
      'END',
    ].join('\n'),
  });
  // a string in a string is not read: one level
  assert.deepEqual(ws.references('src/orders.hdbtable: sta|tus NVARCHAR', false), ['src/p.hdbprocedure:3 status']);
  assert.deepEqual(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state').confirm, ['src/p.hdbprocedure:3 Dynamic SQL string']);
});

test('columns: a column of another table with the same name in a string is none', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/customers.hdbtable': 'COLUMN TABLE customers (id INTEGER, status NVARCHAR(10))',
    'src/p.hdbprocedure': "PROCEDURE p AS BEGIN\n  EXEC 'SELECT status FROM customers';\n  EXEC 'SELECT c.status, o.status FROM customers c JOIN orders o ON o.id = c.id';\nEND",
  });
  assert.deepEqual(ws.references('src/orders.hdbtable: sta|tus NVARCHAR', false), ['src/p.hdbprocedure:3 status']);
  assert.deepEqual(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state').files['src/p.hdbprocedure'].split('\n')[2], "  EXEC 'SELECT c.status, o.state FROM customers c JOIN orders o ON o.id = c.id';");
});

test('columns: a new name in a string keeps the escapes of the literal', () => {
  const ws = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/p.hdbprocedure': "PROCEDURE p AS BEGIN\n  EXEC 'SELECT status, \"STATUS\" FROM orders';\nEND" });
  assert.equal(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', `"It's"`).files['src/p.hdbprocedure'].split('\n')[1], `  EXEC 'SELECT "It''s", "It''s" FROM orders';`);
});

test('columns: the misread check leaves strings out', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/customers.hdbtable': 'COLUMN TABLE customers (cid INTEGER, state NVARCHAR(10))',
    'src/p.hdbprocedure': "PROCEDURE p AS BEGIN\n  EXEC 'SELECT status FROM orders, customers';\nEND",
  });
  // after the rename `state` would be a name of both tables, and the string only asks for confirmation
  const { files, confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.equal(files['src/p.hdbprocedure'].split('\n')[1], "  EXEC 'SELECT state FROM orders, customers';");
  assert.deepEqual(confirm, ['src/p.hdbprocedure:2 Dynamic SQL string']);
});

test('columns: both features start on a name in a string', () => {
  const ws = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/p.hdbprocedure': DYNAMIC, 'web/o.xsjs': 'var s = "SELECT status FROM orders";' });
  assert.equal(ws.prepare("src/p.hdbprocedure: EXEC 'SELECT sta|tus FROM orders WHERE id"), 'status');
  assert.equal(ws.prepare('web/o.xsjs: "SELECT sta|tus'), 'status');
  assert.deepEqual(ws.references('web/o.xsjs: "SELECT sta|tus', true).slice(0, 2), ['src/orders.hdbtable:1 status', 'src/p.hdbprocedure:2 status']);
  assert.equal(ws.rename('web/o.xsjs: "SELECT sta|tus', 'state').files['src/orders.hdbtable'], 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))');
  // a fragment without its table names no column
  assert.equal(ws.prepare("src/p.hdbprocedure: ' AND sta|tus = 2'"), "This element can't be renamed.");
});

test('columns: the SQL strings of XSJS code, with each quote style, escapes and operands', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'web/o.xsjs': [
      'var a = "SELECT status FROM orders WHERE id = ?";',
      "var b = 'UPDATE orders SET status = \\'X\\'';",
      'var c = `SELECT status FROM orders`;',
      'var d = "SELECT \\"STATUS\\" FROM orders";',
      "conn.executeQuery('SELECT id FROM orders WHERE status = ' + s);",
      "var e = 'SELECT status FROM ' + table;",
      'var f = row.status + "status";',
    ].join('\n'),
  });
  const { files, confirm } = ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', 'state');
  assert.deepEqual(files['web/o.xsjs'].split('\n'), [
    'var a = "SELECT state FROM orders WHERE id = ?";',
    "var b = 'UPDATE orders SET state = \\'X\\'';",
    'var c = `SELECT state FROM orders`;',
    'var d = "SELECT \\"STATE\\" FROM orders";',
    "conn.executeQuery('SELECT id FROM orders WHERE state = ' + s);",
    "var e = 'SELECT status FROM ' + table;",
    'var f = row.status + "status";',
  ]);
  assert.deepEqual(confirm, [1, 2, 3, 4, 5].map((line) => `web/o.xsjs:${line} Dynamic SQL string`));
  // a name that needs quotes, in each quote style
  assert.deepEqual(ws.rename('src/orders.hdbtable: sta|tus NVARCHAR', `"It's"`).files['web/o.xsjs'].split('\n').slice(0, 4), [
    `var a = "SELECT \\"It's\\" FROM orders WHERE id = ?";`,
    `var b = 'UPDATE orders SET "It\\'s" = \\'X\\'';`,
    'var c = `SELECT "It\'s" FROM orders`;',
    `var d = "SELECT \\"It's\\" FROM orders";`,
  ]);
});

test('columns: a rename names the files that it does not read but that write the column name', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/q.sql': 'SELECT status FROM orders;',
    'src/orders.hdbtabledata': '{"format_version": 1, "imports": [{"target_table": "ORDERS", "source_data": {"data_type": "CSV", "file_name": "orders.csv"}, "import_settings": {"import_columns": ["ID", "STATUS"]}}]}',
    'src/shop.xsodata': 'service { "ORDERS" key ("ID") concurrencytoken ("STATUS"); }',
    'src/a.hdbti': 'import = [ { table = "ORDERS"; schema = "S"; file = "a:o.csv"; keys = [ "STATUS" : "A" ]; } ];',
    'src/CV.hdbcalculationview': '<Calculation:scenario id="CV"><attribute id="STATUS"/></Calculation:scenario>',
    // another letter case, part of a longer name: not counted
    'src/lower.xsodata': 'service { "ORDERS" key ("ID"); } // status',
    'src/long.hdbti': 'import = [ { table = "ORDERS"; schema = "S"; file = "a:o.csv"; keys = [ "ORDER_STATUS" : "A" ]; } ];',
  });
  assert.equal(
    ws.unread('src/orders.hdbtable: sta|tus NVARCHAR'),
    "'STATUS' stays in 4 files that the rename doesn't read: src/orders.hdbtabledata, src/shop.xsodata, src/a.hdbti, and 1 more."
  );
  const one = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/shop.xsodata': 'service { "ORDERS" concurrencytoken ("STATUS"); }' });
  assert.equal(one.unread('src/orders.hdbtable: sta|tus NVARCHAR'), "'STATUS' stays in 1 file that the rename doesn't read: src/shop.xsodata.");
  assert.equal(new Workspace({ 'src/orders.hdbtable': TABLE, 'src/q.sql': 'SELECT status FROM orders;' }).unread('src/orders.hdbtable: sta|tus NVARCHAR'), undefined);
});
