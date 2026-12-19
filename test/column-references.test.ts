/**
 * Find All References and Rename for the columns of tables, views and table types and the elements of CDS entities
 * and views, over the files of a workspace (`docs/specs/diagnostics/sql-intellisense.md` §8.10, columns).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { DATA_FILE_LANGUAGE, isDataFilePath } from '../src/analyzer/tabledata-source';
import { COLUMN_MESSAGES, IMPORTER_LANGUAGES } from '../src/sql/column-references';
import { mentions, ObjectReferences, type WorkspaceRename } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`; a data file has the language of data files. */
type Files = Record<string, string>;

class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];

  constructor(files: Files) {
    this.files = Object.entries(files).map(([path, text]) => {
      const suffix = path.slice(path.lastIndexOf('.') + 1);
      const languageId = isDataFilePath(path) ? DATA_FILE_LANGUAGE : suffix === 'sql' ? 'hanasql' : suffix;
      return { file: `${ROOT}/${path}`, root: ROOT, path, languageId, text };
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
    const importers = references.columns.importerNames(target);
    // as the VS Code side reads them: the files that mention a name, the importers of the object, then their data files
    const read = this.files.filter(
      (f) => f.languageId !== DATA_FILE_LANGUAGE && (references.filesOf(target).includes(f.file) || mentions(f.text, names) || (IMPORTER_LANGUAGES.includes(f.languageId) && mentions(f.text, importers)))
    );
    const data = references.columns.dataFilesOf(target, read);
    return { target, files: [...read, ...this.files.filter((f) => data.includes(f.file))] };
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

  /** The message of the OData services whose property the rename at `cursor` to `name` changes, if any. */
  property(cursor: string, name: string): string | undefined {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor, name);
    return references.columns.propertyNote(target, files, name);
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
    'src/CV.hdbcalculationview': '<Calculation:scenario id="CV"><attribute id="STATUS"/></Calculation:scenario>',
    'src/AP.hdbanalyticprivilege': '<Privilege:analyticPrivilege id="AP"><attribute id="STATUS"/></Privilege:analyticPrivilege>',
    'src/load.hdbflowgraph': '<flowgraph><node name="STATUS"/></flowgraph>',
    'src/old.analyticprivilege': '<privilege><attribute id="STATUS"/></privilege>',
    // another letter case, part of a longer name: not counted
    'src/lower.hdbcalculationview': '<Calculation:scenario id="L"><attribute id="status"/></Calculation:scenario>',
    'src/long.hdbflowgraph': '<flowgraph><node name="ORDER_STATUS"/></flowgraph>',
    // read now: not counted
    'src/shop.xsodata': 'service { "ORDERS" concurrencytoken ("STATUS"); }',
    'src/a.hdbti': 'import = [ { table = "ORDERS"; keys = [ "STATUS" : "A" ]; } ];',
  });
  assert.equal(
    ws.unread('src/orders.hdbtable: sta|tus NVARCHAR'),
    "'STATUS' stays in 4 files that the rename doesn't read: src/CV.hdbcalculationview, src/AP.hdbanalyticprivilege, src/load.hdbflowgraph, and 1 more."
  );
  const one = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/load.hdbflowgraph': '<flowgraph><node name="STATUS"/></flowgraph>' });
  assert.equal(one.unread('src/orders.hdbtable: sta|tus NVARCHAR'), "'STATUS' stays in 1 file that the rename doesn't read: src/load.hdbflowgraph.");
  assert.equal(new Workspace({ 'src/orders.hdbtable': TABLE, 'src/q.sql': 'SELECT status FROM orders;' }).unread('src/orders.hdbtable: sta|tus NVARCHAR'), undefined);
});

// ---------------------------------------------------------------------------
// Table data, table imports, OData services
// ---------------------------------------------------------------------------

const ITEMS = 'COLUMN TABLE items (id INTEGER, status NVARCHAR(10))';

/** An `.hdbtabledata` text with one import per line, from line 2. */
const tableData = (...imports: string[]): string => `{"format_version": 1, "imports": [\n${imports.join(',\n')}\n]}`;

test('columns: references and rename in table data: mappings, import columns and filters', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': ITEMS,
    'src/load.hdbtabledata': tableData(
      '{"target_table": "ORDERS", "source_data": {"data_type": "CSV", "file_name": "o.csv"}, "column_mappings": {"ID": 1, "STATUS": 2}, "import_settings": {"import_columns": ["ID", "STATUS"], "include_filter": [{"STATUS": "A"}], "exclude_filter": [{"ID": "1", "STATUS": "X"}]}}',
      // another table with a column of the name
      '{"target_table": "ITEMS", "source_data": {"data_type": "CSV", "file_name": "i.csv"}, "column_mappings": {"STATUS": 2}}',
      // a collection table: its mapping names the collection
      '{"target_table": "ORDERS", "is_collection_table": true, "column_mappings": {"STATUS": 1}}',
      // the value of a filter is no column
      '{"target_table": "ORDERS", "import_settings": {"import_columns": ["ID"], "include_filter": [{"ID": "STATUS"}]}}'
    ),
    // damaged: not read, no failure
    'src/broken.hdbtabledata': '{"imports": [{"target_table": "ORDERS", "column_mappings": {"STATUS": ',
  });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  assert.deepEqual(ws.references(status), ['src/orders.hdbtable:1 status', ...Array(4).fill('src/load.hdbtabledata:2 "STATUS"')]);
  assert.deepEqual(ws.references('src/load.hdbtabledata: "column_mappings": {"ID": 1, "STA|TUS"', false), Array(4).fill('src/load.hdbtabledata:2 "STATUS"'));
  assert.deepEqual(ws.references('src/load.hdbtabledata: "ITEMS", "source_data": {"data_type": "CSV", "file_name": "i.csv"}, "column_mappings": {"STA|TUS"'), [
    'src/items.hdbtable:1 status',
    'src/load.hdbtabledata:3 "STATUS"',
  ]);
  const { files, confirm } = ws.rename(status, 'state');
  assert.equal(files['src/orders.hdbtable'], 'COLUMN TABLE orders (id INTEGER, state NVARCHAR(10), PRIMARY KEY (id))');
  const lines = files['src/load.hdbtabledata'].split('\n');
  assert.equal(lines[1].match(/"STATE"/g)?.length, 4);
  assert.ok(!lines[1].includes('"STATUS"'));
  assert.deepEqual(lines.slice(2), ws.files.find((f) => f.path === 'src/load.hdbtabledata')!.text.split('\n').slice(2));
  assert.deepEqual(confirm, []);
  assert.equal(files['src/broken.hdbtabledata'], undefined);
});

test('columns: a rename that starts in table data takes the name as it stands and keeps the escapes of JSON', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/load.hdbtabledata': tableData('{"target_table": "ORDERS", "import_settings": {"import_columns": ["ID", "STATUS"]}}'),
    'src/q.sql': 'SELECT status FROM orders;',
  });
  const at = 'src/load.hdbtabledata: "ID", "STAT|US"';
  assert.equal(ws.prepare(at), 'STATUS');
  const { files } = ws.rename(at, 'State');
  assert.equal(files['src/orders.hdbtable'], 'COLUMN TABLE orders (id INTEGER, "State" NVARCHAR(10), PRIMARY KEY (id))');
  assert.equal(files['src/q.sql'], 'SELECT "State" FROM orders;');
  assert.ok(files['src/load.hdbtabledata'].includes('["ID", "State"]'));
  assert.ok(ws.rename(at, 'It"s\\').files['src/load.hdbtabledata'].includes('["ID", "It\\"s\\\\"]'));
  assert.equal(ws.rename(at, 'It"s').files['src/orders.hdbtable'], 'COLUMN TABLE orders (id INTEGER, "It""s" NVARCHAR(10), PRIMARY KEY (id))');
});

test('columns: a column name of table data, a table import or an OData service whose table is not known is refused', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/load.hdbtabledata': tableData('{"target_table": "NOPE", "column_mappings": {"STATUS": 1}}', '{"target_table": "ORDERS", "column_mappings": {"NOTE": 1}}'),
    'src/load.hdbti': 'import = [ { table = "NOPE"; keys = [ "STATUS" : "A" ]; } ];',
    'src/shop.xsodata': 'service { "NOPE" keys ("STATUS"); }',
  });
  const unknown = "Row fields, and columns that no file of the workspace defines, can't be renamed.";
  assert.equal(ws.prepare('src/load.hdbtabledata: {"STA|TUS": 1}'), unknown);
  assert.equal(ws.prepare('src/load.hdbtabledata: {"NO|TE": 1}'), unknown);
  assert.equal(ws.prepare('src/load.hdbti: [ "STA|TUS"'), unknown);
  assert.equal(ws.prepare('src/shop.xsodata: ("STA|TUS")'), unknown);
  for (const at of ['src/load.hdbtabledata: {"STA|TUS": 1}', 'src/load.hdbti: [ "STA|TUS"', 'src/shop.xsodata: ("STA|TUS")']) {
    assert.equal(ws.prepare(at, false), COLUMN_MESSAGES.index);
  }
  // the value of a key, a property
  assert.equal(ws.prepare('src/load.hdbti: : "|A"'), "This element can't be renamed.");
  assert.equal(ws.prepare('src/load.hdbtabledata: "column_ma|ppings": {"STATUS"'), "This element can't be renamed.");
});

test('columns: references and rename in table imports: the keys of each entry, for its table', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': ITEMS,
    'src/load.hdbti': [
      'import = [',
      '  { table = "ORDERS"; file = "a:o.csv"; keys = [ "STATUS" : "STATUS", "ID" : "1", "STATUS" : "B" ]; },',
      '  { hdbtable = "ITEMS"; file = "a:i.csv"; keys = [ "STATUS" : "A" ]; },',
      '  /* "STATUS" */ { cdstable = "ORDERS"; keys = [ "STA\\"TUS" : "A" ]; },',
      '  { table = "ORDERS"; keys = [ "STATUS" : "C"',
    ].join('\n'),
  });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  assert.deepEqual(ws.references(status), ['src/orders.hdbtable:1 status', 'src/load.hdbti:2 "STATUS"', 'src/load.hdbti:2 "STATUS"', 'src/load.hdbti:5 "STATUS"']);
  assert.deepEqual(ws.references('src/load.hdbti: { hdbtable = "ITEMS"; file = "a:i.csv"; keys = [ "STA|TUS"'), ['src/items.hdbtable:1 status', 'src/load.hdbti:3 "STATUS"']);
  const lines = ws.rename(status, 'state').files['src/load.hdbti'].split('\n');
  assert.equal(lines[1], '  { table = "ORDERS"; file = "a:o.csv"; keys = [ "STATE" : "STATUS", "ID" : "1", "STATE" : "B" ]; },');
  assert.equal(lines[2], '  { hdbtable = "ITEMS"; file = "a:i.csv"; keys = [ "STATUS" : "A" ]; },');
  assert.equal(lines[4], '  { table = "ORDERS"; keys = [ "STATE" : "C"');
  // the escapes of a Classic value
  const quoted = new Workspace({ 'src/orders.hdbtable': 'COLUMN TABLE orders ("STA""TUS" INT)', 'src/load.hdbti': 'import = [ { table = "ORDERS"; keys = [ "STA\\"TUS" : "A" ]; } ];' });
  assert.deepEqual(quoted.references('src/load.hdbti: [ "ST|A'), ['src/orders.hdbtable:1 "STA""TUS"', 'src/load.hdbti:1 "STA\\"TUS"']);
  assert.equal(quoted.rename('src/load.hdbti: [ "ST|A', 'A"B').files['src/load.hdbti'], 'import = [ { table = "ORDERS"; keys = [ "A\\"B" : "A" ]; } ];');
});

const SHOP = [
  'service {',
  '  "ORDERS" as "Orders" with ("ID", "STATUS") keys ("ID") concurrencytoken ("STATUS") aggregates always (SUM of "STATUS");',
  '  "ITEMS" keys generate local "STATUS" navigates ("Items" as "Lines" from principal);',
  '  association "Items" principal "Orders"("STATUS") multiplicity "1" dependent "ITEMS"("STATUS") multiplicity "*";',
  '  association "Links" principal "Orders"("ID") multiplicity "*" dependent "ITEMS"("ID") multiplicity "*" over "LINKS" principal ("STATUS") dependent ("ITEM_ID");',
  '}',
].join('\n');

test('columns: references and rename in OData services: entity sets, association ends and link tables', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/items.hdbtable': ITEMS,
    'src/links.hdbtable': 'COLUMN TABLE links (status NVARCHAR(10), item_id INTEGER)',
    'src/shop.xsodata': SHOP,
  });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  assert.deepEqual(ws.references(status), ['src/orders.hdbtable:1 status', ...Array(3).fill('src/shop.xsodata:2 "STATUS"'), 'src/shop.xsodata:4 "STATUS"']);
  // `generate local` adds a column of its own
  assert.deepEqual(ws.references('src/items.hdbtable: sta|tus'), ['src/items.hdbtable:1 status', 'src/shop.xsodata:4 "STATUS"']);
  assert.deepEqual(ws.references('src/links.hdbtable: sta|tus'), ['src/links.hdbtable:1 status', 'src/shop.xsodata:5 "STATUS"']);
  assert.deepEqual(ws.references('src/shop.xsodata: over "LINKS" principal ("ST|ATUS")', false), ['src/shop.xsodata:5 "STATUS"']);
  const lines = ws.rename(status, 'state').files['src/shop.xsodata'].split('\n');
  assert.equal(lines[1], '  "ORDERS" as "Orders" with ("ID", "STATE") keys ("ID") concurrencytoken ("STATE") aggregates always (SUM of "STATE");');
  assert.equal(lines[2], '  "ITEMS" keys generate local "STATUS" navigates ("Items" as "Lines" from principal);');
  assert.equal(lines[3], '  association "Items" principal "Orders"("STATE") multiplicity "1" dependent "ITEMS"("STATUS") multiplicity "*";');
  assert.equal(lines[4], SHOP.split('\n')[4]);
  // from the service, an entity set without `as`
  assert.equal(ws.rename('src/shop.xsodata: dependent "ITEMS"("STA|TUS")', 'STATE').files['src/items.hdbtable'], 'COLUMN TABLE items (id INTEGER, STATE NVARCHAR(10))');
});

test('columns: OData services name their objects by catalog name, schema and file', () => {
  const ws = new Workspace({
    'app/ORDERS.hdbtable': TABLE,
    'src/a.xsodata': 'service { "app/ORDERS.hdbtable" keys ("ID") etag ("STATUS"); }',
    'src/b.xsodata': 'service { "ORDERS" as "O" concurrencytoken ("STA\\"TUS", "STATUS"); }',
    // another package, another schema
    'src/c.xsodata': 'service { "other/ORDERS.hdbtable" etag ("STATUS"); "S"."ORDERS" etag ("STATUS"); }',
    'src/s.sql': 'CREATE COLUMN TABLE s.orders (status INT);',
  });
  assert.deepEqual(ws.references('app/ORDERS.hdbtable: sta|tus', false), ['src/a.xsodata:1 "STATUS"', 'src/b.xsodata:1 "STATUS"']);
  assert.equal(ws.rename('app/ORDERS.hdbtable: sta|tus', 'state').files['src/b.xsodata'], 'service { "ORDERS" as "O" concurrencytoken ("STA\\"TUS", "STATE"); }');
  assert.deepEqual(ws.references('src/s.sql: (sta|tus', false), ['src/c.xsodata:1 "STATUS"']);
  assert.equal(ws.rename('src/s.sql: (sta|tus', 'state').files['src/c.xsodata'], 'service { "other/ORDERS.hdbtable" etag ("STATUS"); "S"."ORDERS" etag ("STATE"); }');
});

test('columns: a rename says when an OData service exposes the column as a property', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/a.xsodata': 'service { "ORDERS"; }',
    'src/b.xsodata': 'service { "ORDERS" as "O" with ("ID", "STATUS"); }',
    'src/c.xsodata': 'service { "ORDERS" as "P" with ("ID"); "ORDERS" as "Q" without ("STATUS"); }',
    'src/d.xsodata': 'service { "ITEMS"; }',
  });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  assert.equal(ws.property(status, 'state'), "'STATUS' is a property of 2 OData services: src/a.xsodata, src/b.xsodata. Their clients read 'STATE' after the rename.");
  assert.equal(ws.property(status, 'status'), undefined);
  const one = new Workspace({ 'src/orders.hdbtable': TABLE, 'src/a.xsodata': 'service { "ORDERS" keys ("ID"); }' });
  assert.equal(one.property(status, '"Status"'), "'STATUS' is a property of the OData service src/a.xsodata. Its clients read 'Status' after the rename.");
  const many = new Workspace({ 'src/orders.hdbtable': TABLE, ...Object.fromEntries(['a', 'b', 'c', 'd'].map((n) => [`src/${n}.xsodata`, 'service { "ORDERS"; }'])) });
  assert.equal(many.property(status, 'state'), "'STATUS' is a property of 4 OData services: src/a.xsodata, src/b.xsodata, src/c.xsodata, and 1 more. Their clients read 'STATE' after the rename.");
  assert.equal(new Workspace({ 'src/orders.hdbtable': TABLE, 'src/d.xsodata': 'service { "ITEMS"; }' }).property(status, 'state'), undefined);
});

// ---------------------------------------------------------------------------
// The header of a data file
// ---------------------------------------------------------------------------

/** An import of ORDERS from `file` by its header. */
const byHeader = (file: string, config = ''): string =>
  `{"target_table": "ORDERS", "source_data": {"data_type": "CSV", "file_name": "${file}", "has_header": true${config ? `, "type_config": ${config}` : ''}}}`;

test('columns: an import by header names the column in the header of its data file', () => {
  const ws = new Workspace({
    'src/orders.hdbtable': TABLE,
    'src/load.hdbtabledata': tableData(byHeader('data/orders.csv', '{"delimiter": ";"}')),
    'src/data/orders.csv': 'ID;" STATUS ";NOTE\n1;A;x\n',
    // another import of the file maps its header by name
    'src/other.hdbtabledata': tableData(
      '{"target_table": "ARCHIVE", "source_data": {"data_type": "CSV", "file_name": "data/orders.csv", "has_header": true}, "column_mappings": {"STATE": "STATUS", "ID": {"type": "function", "name": "decodeBase64", "parameters": {"column_name": " STATUS"}}, "NOTE": "NOTE"}}'
    ),
  });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  assert.deepEqual(ws.references(status), ['src/orders.hdbtable:1 status', 'src/data/orders.csv:1 STATUS']);
  const { files, confirm } = ws.rename(status, 'state');
  assert.equal(files['src/data/orders.csv'], 'ID;" STATE ";NOTE\n1;A;x\n');
  assert.ok(files['src/other.hdbtabledata'].includes('{"STATE": "STATE", "ID": {"type": "function", "name": "decodeBase64", "parameters": {"column_name": "STATE"}}, "NOTE": "NOTE"}'));
  assert.equal(files['src/load.hdbtabledata'], undefined);
  assert.deepEqual(confirm, ['src/other.hdbtabledata:2 Header name of a data file', 'src/other.hdbtabledata:2 Header name of a data file', 'src/data/orders.csv:1 Header of a data file']);
});

test('columns: the header of a data file keeps its form, and gets quotes when the new name needs them', () => {
  const ws = (csv: string, config = ''): Workspace =>
    new Workspace({ 'src/orders.hdbtable': TABLE, 'src/load.hdbtabledata': tableData(byHeader('orders.csv', config)), 'src/orders.csv': csv });
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  const csv = (w: Workspace, name: string): string => w.rename(status, name).files['src/orders.csv'];
  assert.equal(csv(ws('ID, STATUS ,NOTE\r\n1,A,x'), 'state'), 'ID, STATE ,NOTE\r\n1,A,x');
  assert.equal(csv(ws('\uFEFFSTATUS,ID\n'), 'state'), '\uFEFFSTATE,ID\n');
  assert.equal(csv(ws('ID,"STATUS"\n'), '"A""B"'), 'ID,"A""B"\n');
  assert.equal(csv(ws('ID,STATUS\n'), '"A,B"'), 'ID,"A,B"\n');
  assert.equal(csv(ws('ID|STATUS\n', '{"delimiter": "|", "quote_character": "\'"}'), `"It's"`), "ID|'It''s'\n");
  assert.equal(csv(ws('ID;STATUS\n', '{"delimiter": ";"}'), '"A,B"'), 'ID;A,B\n');
  assert.equal(ws('ID;STATUS\n', '{"delimiter": ";", "do_quote": false}').refused(status, '"A;B"'), "'A;B' can't be written in the header of src/orders.csv, whose fields have no quotes.");
  // a field with text after its quote, another column, a line that is not known: no edit
  for (const text of ['ID,"STATUS"x\n', 'ID,NOTE\n', 'ID,"STATUS\n']) assert.equal(csv(ws(text), 'state'), undefined, text);
});

test('columns: the header of a data file is read only for an import that maps by header', () => {
  const status = 'src/orders.hdbtable: sta|tus NVARCHAR';
  const csv = { 'src/orders.hdbtable': TABLE, 'src/orders.csv': 'ID,STATUS\n' };
  const without = (source: string): Workspace => new Workspace({ ...csv, 'src/load.hdbtabledata': tableData(`{"target_table": "ORDERS", "source_data": ${source}}`) });
  for (const source of [
    '{"data_type": "CSV", "file_name": "orders.csv"}',
    '{"data_type": "PROPERTIES", "file_name": "orders.csv", "has_header": true}',
    '{"data_type": "CSV", "file_name": "missing.csv", "has_header": true}',
  ]) {
    assert.deepEqual(without(source).references(status), ['src/orders.hdbtable:1 status'], source);
  }
  const mapped = new Workspace({ ...csv, 'src/load.hdbtabledata': tableData('{"target_table": "ORDERS", "source_data": {"data_type": "CSV", "file_name": "orders.csv", "has_header": true}, "column_mappings": {"ID": 1}}') });
  assert.equal(mapped.rename(status, 'state').files['src/orders.csv'], undefined);
  const other = new Workspace({ ...csv, 'src/items.hdbtable': ITEMS, 'src/load.hdbtabledata': tableData(byHeader('orders.csv').replace('ORDERS', 'ITEMS')) });
  assert.equal(other.rename(status, 'state').files['src/orders.csv'], undefined);
  assert.deepEqual(other.references('src/items.hdbtable: sta|tus'), ['src/items.hdbtable:1 status', 'src/orders.csv:1 STATUS']);
});
