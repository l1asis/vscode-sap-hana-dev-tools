/**
 * The artifacts that the workspace schema index reads besides the basic ones (`docs/specs/diagnostics/workspace-index.md`
 * §2.1 migration, drop-create and virtual tables and projection views, §2.10 scripts, §2.11 calculation views, §2.12
 * sequences): what each file contributes, the features, and what the diagnostics rely on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, fullNameOf, referenceText, SchemaIndex, type FileSchemaContent, type IndexedObject, type IndexedRelation } from '../src/analyzer/schema-index';
import { indexNames } from '../src/analyzer/workspace-analysis';
import { findWorkspaceDefinitions, getWorkspaceCompletions, getWorkspaceHover, workspaceDocumentSymbols } from '../src/sql/workspace-intellisense';

type Files = Readonly<Record<string, string>>;

const languageOf = (path: string): string => (path.endsWith('.sql') ? 'hanasql' : path.split('.').pop()!);
const contentOf = (path: string, text: string): FileSchemaContent => extractSchemaContent({ text, languageId: languageOf(path), file: path, root: '', path });

function indexOf(files: Files): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, contentOf(path, text));
  return index;
}

/** The one object of a file. */
function only(path: string, text: string): IndexedObject {
  const { objects } = contentOf(path, text);
  assert.equal(objects.length, 1, text);
  return objects[0];
}
const names = (c: FileSchemaContent): string[] => c.objects.map((o) => `${o.kind} ${o.schema !== null ? `${o.schema}.` : ''}${fullNameOf(o)}`);
const columns = (o: IndexedObject | undefined): string[] | undefined => o?.columns?.map((c) => `${c.name} ${c.type}`.trim());
/** The rules that `text` breaks with the index, and not without it. */
function gained(text: string, files: Files): string[] {
  const run = (options: object): string[] => analyzeDocument({ languageId: 'hanasql', text, options }).map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);
  const before = run({});
  return run({ schemaIndex: indexOf(files), schemaIndexFile: 'me.sql' }).filter((d) => !before.includes(d));
}
/** `text` without its `|`, and the offset of it. */
const at = (text: string): [string, number] => [text.replace('|', ''), text.indexOf('|')];

// ---------------------------------------------------------------------------
// Migration, drop-create and virtual tables, projection views (§2.1)
// ---------------------------------------------------------------------------

test('migration table: the table of the current version, at its place in the file', () => {
  const text =
    '== version = 3\nCOLUMN TABLE "app::STOCK" (\n  ID INTEGER PRIMARY KEY,\n  QTY DECIMAL(9, 2)\n)\n\n' +
    '== dev-version = 2\nCOLUMN TABLE "app::STOCK" (OLD INTEGER)\n\n== migration = 3\nALTER TABLE "app::STOCK" ADD (QTY DECIMAL(9, 2));\n';
  const o = only('db/STOCK.hdbmigrationtable', text);
  assert.deepEqual([o.kind, fullNameOf(o), o.columnsComplete, columns(o)], ['table', 'app::STOCK', true, ['ID INTEGER', 'QTY DECIMAL(9, 2)']]);
  assert.equal(text.slice(o.nameStart, o.nameEnd), '"app::STOCK"');
  assert.equal(text.slice(o.start, o.end), text.slice(text.indexOf('COLUMN'), text.indexOf(')\n\n') + 1));
  assert.equal(text.slice(o.columns![1].nameStart, o.columns![1].nameEnd), 'QTY');
  // no current version, and no version at all
  assert.deepEqual(contentOf('a.hdbmigrationtable', '== migration = 2\nALTER TABLE t ADD (a INTEGER);').objects, []);
  assert.deepEqual(contentOf('a.hdbmigrationtable', 'COLUMN TABLE t (a INTEGER)').objects, []);
});

test('drop-create table: the table, also of a global temporary type and behind a DROP', () => {
  assert.deepEqual(columns(only('a.hdbdropcreatetable', 'GLOBAL TEMPORARY COLUMN TABLE "app::TMP" (ID INTEGER, TXT NVARCHAR(20))')), ['ID INTEGER', 'TXT NVARCHAR(20)']);
  const text = 'DROP TABLE t;\nCOLUMN TABLE t (id INTEGER)';
  const o = only('a.hdbdropcreatetable', text);
  assert.deepEqual([columns(o), text.slice(o.start, o.end)], [['ID INTEGER'], 'COLUMN TABLE t (id INTEGER)']);
  assert.deepEqual(contentOf('a.hdbdropcreatetable', 'VIEW v AS SELECT 1 AS a FROM dummy').objects, []);
});

test('virtual table: without columns, unless the file lists them', () => {
  const remote = 'VIRTUAL TABLE "app::RT" AT "SRC"."<NULL>"."ERP"."ITEMS"';
  const o = only('a.hdbvirtualtable', remote);
  assert.deepEqual([o.kind, fullNameOf(o), o.columns], ['table', 'app::RT', undefined]);
  assert.deepEqual(columns(only('b.hdbvirtualtable', 'CREATE VIRTUAL TABLE rt (id INTEGER) AT "SRC"."DB"."ERP"."ITEMS" WITH REMOTE')), ['ID INTEGER']);
  // the columns are not known, so no query of them is checked
  assert.deepEqual(gained('SELECT nothing FROM "app::RT";', { 'a.hdbvirtualtable': remote }), []);
});

const ITEMS = 'COLUMN TABLE "app::ITEMS" (ID INTEGER PRIMARY KEY, TITLE NVARCHAR(40))';

test('projection view: its columns, with the types of the table it reads', () => {
  const index = indexOf({
    'ITEMS.hdbtable': ITEMS,
    'a.hdbprojectionview': 'PROJECTION VIEW "app::A" AS SELECT ID, TITLE AS NAME FROM "app::ITEMS"',
    'b.hdbprojectionview': 'PROJECTION VIEW "app::B" (NO, TXT) AS SELECT * FROM "app::ITEMS" WITH DDL ONLY',
  });
  const view = (name: string): IndexedObject => index.lookup({ name })[0];
  assert.deepEqual([view('app::A').kind, columns(view('app::A'))], ['view', ['ID INTEGER', 'NAME NVARCHAR(40)']]);
  assert.deepEqual(columns(view('app::B')), ['NO INTEGER', 'TXT NVARCHAR(40)']);
  assert.equal(index.relations().filter((r) => r.relation.kind === 'view-source' && r.target?.name === 'ITEMS').length, 2);
});

test('projection view: a configuration replaces the table after FROM', () => {
  const files = {
    'ITEMS.hdbtable': ITEMS,
    'PARTS.hdbtable': 'COLUMN TABLE "app::PARTS" (ID BIGINT PRIMARY KEY, NO INTEGER)',
    'a.hdbprojectionview': 'PROJECTION VIEW "app::A" AS SELECT * FROM "app::ITEMS"',
  };
  const read = (config: string): [string[] | undefined, boolean, string | undefined] => {
    const index = indexOf({ ...files, 'a.hdbprojectionviewconfig': config });
    const view = index.lookup({ name: 'app::A' })[0];
    return [columns(view), index.hasAllColumns(view), index.relations()[0].target?.name];
  };
  assert.deepEqual(read('{}'), [['ID INTEGER', 'TITLE NVARCHAR(40)'], true, 'ITEMS']);
  assert.deepEqual(read('{ "app::A": { "target": { "object": "app::PARTS" } } }'), [['ID BIGINT', 'NO INTEGER'], true, 'PARTS']);
  // a target that the files do not give
  assert.deepEqual(read('{ "app::A": { "target": { "object": "app::ITEMS", "logical_schema": "ERP" } } }'), [[], false, undefined]);
  const before = contentOf('c.hdbprojectionviewconfig', '{ "app::A": { "target": { "object": "app::ITEMS" } } }');
  const after = contentOf('c.hdbprojectionviewconfig', '{ "app::A": { "target": { "object": "app::PARTS" } } }');
  assert.deepEqual([...changedSignatureNames(before, after)], ['A']);
});

test('views: a comment before the column list; an unclosed column list of a table', () => {
  assert.deepEqual(columns(only('v.hdbview', "VIEW v COMMENT 'all (of them)' (a, b) AS SELECT x, y FROM t")), ['A', 'B']);
  assert.deepEqual(columns(only('v.hdbview', "VIEW v COMMENT 'all' AS SELECT x, y FROM t")), ['X', 'Y']);
  assert.equal(only('t.hdbtable', 'COLUMN TABLE t (a INTEGER, b INTEGER').columnsComplete, false);
  assert.equal(only('t.hdbtabletype', 'TYPE t AS TABLE (a INTEGER, b INTEGER').columnsComplete, false);
});

// ---------------------------------------------------------------------------
// Scripts (§2.10)
// ---------------------------------------------------------------------------

test('script: each kind of object that a top-level statement creates', () => {
  const text = `-- CREATE TABLE in_comment (a INTEGER);
CREATE COLUMN TABLE "S"."app::ORDERS" (id INTEGER PRIMARY KEY, note NVARCHAR(10) DEFAULT 'a;b', cust INTEGER REFERENCES customers (id));
CREATE OR REPLACE VIEW v_orders AS SELECT id, note FROM "app::ORDERS" ORDER BY id;
CREATE TYPE tt AS TABLE (id INTEGER);
CREATE PROCEDURE p (IN iv_id INTEGER, OUT et tt) LANGUAGE SQLSCRIPT AS
BEGIN
  IF :iv_id > 0 THEN et = SELECT CASE WHEN 1 = 1 THEN 1 END AS id FROM dummy; END IF;
END;
CREATE FUNCTION f (x INTEGER) RETURNS INTEGER AS BEGIN RETURN :x; END;
CREATE LIBRARY lib AS BEGIN PUBLIC PROCEDURE m (IN a INTEGER) AS BEGIN END; END;
CREATE SYNONYM s FOR "S"."app::ORDERS";
CREATE SEQUENCE seq START WITH 1 RESET BY SELECT MAX(id) FROM "app::ORDERS";
CREATE VIRTUAL TABLE vt AT "SRC"."DB"."ERP"."T";
CREATE PROJECTION VIEW pv AS SELECT id FROM "app::ORDERS";
CREATE GLOBAL TEMPORARY TABLE gt (a INTEGER)`;
  const content = contentOf('a.sql', text);
  assert.deepEqual(names(content), [
    'table S.app::ORDERS',
    'view V_ORDERS',
    'tableType TT',
    'procedure P',
    'function F',
    'library LIB',
    'synonym S',
    'sequence SEQ',
    'table VT',
    'view PV',
    'table GT',
  ]);
  // every offset is one of the whole text
  for (const o of content.objects) {
    assert.match(text.slice(o.start, o.end), /^CREATE [\s\S]*(?:[;)]|END)$/, fullNameOf(o));
    assert.equal(text.slice(o.start, o.nameStart).includes(';'), false);
    assert.ok(text.slice(o.nameStart, o.nameEnd).toUpperCase().includes(o.name), fullNameOf(o));
    for (const c of [...(o.columns ?? []), ...(o.parameters ?? [])]) assert.equal(text.slice(c.nameStart, c.nameEnd).toUpperCase(), c.name);
    for (const r of o.relations ?? []) assert.ok(text.slice(r.start, r.end).includes(r.written), fullNameOf(o));
  }
  const [orders, view, , procedure, , library, synonym] = content.objects;
  assert.deepEqual([columns(orders), orders.relations?.[0].kind], [['ID INTEGER', 'NOTE NVARCHAR(10)', 'CUST INTEGER'], 'foreign-key']);
  assert.deepEqual(view.order, { items: 'id' });
  assert.deepEqual(procedure.parameters?.map((p) => `${p.mode} ${p.name}`), ['IN IV_ID', 'OUT ET']);
  assert.deepEqual(library.members?.map((m) => text.slice(m.nameStart, m.nameEnd)), ['m']);
  assert.deepEqual(synonym.target, { object: 'app::ORDERS', schema: 'S' });
});

test('script: statements that create no object of the index', () => {
  const none = [
    'CREATE LOCAL TEMPORARY TABLE #t (a INTEGER);',
    'CREATE FULLTEXT INDEX i ON t (a);',
    'CREATE SCHEMA s;',
    'CREATE SCHEMA SYNONYM s FOR t;',
    'CREATE TRIGGER tr AFTER INSERT ON t BEGIN CREATE TABLE x (a INTEGER); END;',
    "DO BEGIN EXEC 'CREATE TABLE x (a INTEGER)'; CREATE TABLE y (a INTEGER); END;",
    'SELECT 1 FROM dummy;',
    'CREATE',
    'CREATE TABLE',
    'CREATE TABLE IF NOT EXISTS',
    'CREATE SYNONYM a FOR',
    'ALTER TABLE',
    'RENAME COLUMN a TO',
    'DROP',
  ];
  for (const text of none) assert.deepEqual(contentOf('a.sql', text), { objects: [] }, text);
  // a unique index of a script is no key of the table, but its keys are no longer certain (§3.9)
  assert.deepEqual(contentOf('a.sql', 'CREATE UNIQUE INDEX i ON t (a);'), { objects: [], keyed: ['T'] });
  // a routine body without a `;` after it does not hide the next statement
  assert.deepEqual(names(contentOf('a.sql', 'CREATE PROCEDURE p AS BEGIN CREATE TABLE x (a INTEGER); END CREATE TABLE t (a INTEGER);')), ['procedure P', 'table T']);
});

test('script: SET SCHEMA gives the schema of the names without one, PUBLIC that of a public synonym', () => {
  const content = contentOf(
    'a.sql',
    'CREATE TABLE a (x INTEGER); SET SCHEMA app; CREATE TABLE b (x INTEGER); CREATE TABLE "Own".c (x INTEGER); CREATE PUBLIC SYNONYM b FOR b; CREATE SYNONYM d FOR hq.erp.t;'
  );
  assert.deepEqual(names(content), ['table A', 'table APP.B', 'table Own.C', 'synonym PUBLIC.B', 'synonym APP.D']);
  assert.deepEqual(content.objects.slice(3).map((o) => o.target), [{ object: 'B', schema: 'APP' }, { object: 'T', schema: 'ERP', database: 'HQ' }]);
  // the public synonym and the table of one name are the same object
  const index = indexOf({ 'a.sql': 'SET SCHEMA app; CREATE TABLE b (x INTEGER); CREATE PUBLIC SYNONYM b FOR b;' });
  assert.deepEqual(index.resolveAll({ name: 'B' }).map((o) => o.kind), ['table']);
});

test('script: an object that another statement may drop or change is uncertain', () => {
  const certain = (text: string): string[] => contentOf('a.sql', text).objects.filter((o) => o.certain !== false).map((o) => o.name);
  assert.deepEqual(certain('DROP TABLE a; CREATE TABLE a (x INTEGER);'), ['A']);
  assert.deepEqual(certain('CREATE TABLE a (x INTEGER); CREATE TABLE b (x INTEGER); DROP TABLE a CASCADE;'), ['B']);
  assert.deepEqual(certain('CREATE TABLE a (x INTEGER); DROP TABLE a; CREATE TABLE a (x INTEGER, y INTEGER);'), ['A']);
  assert.deepEqual(certain('CREATE VIEW a AS SELECT 1 AS x FROM dummy; CREATE TYPE b AS TABLE (x INTEGER); DROP SCHEMA s CASCADE; CREATE TABLE c (x INTEGER);'), ['C']);
  assert.deepEqual(certain('CREATE TABLE IF NOT EXISTS a (x INTEGER);'), []);

  const changed = (text: string): readonly string[] => contentOf('a.sql', text).changed ?? [];
  assert.deepEqual(changed('ALTER TABLE s.a ADD (x INTEGER); ALTER TABLE b DROP (x); ALTER TABLE c ALTER (x BIGINT); ALTER TABLE d DROP PRIMARY KEY;'), ['A', 'B', 'C', 'D']);
  assert.deepEqual(changed('RENAME COLUMN s.a.x TO y; RENAME COLUMN b.x TO y; RENAME TABLE c TO d; ALTER VIEW e AS SELECT 1 AS x FROM dummy;'), ['A', 'B', 'C', 'D', 'E']);
  assert.deepEqual(changed('ALTER PROCEDURE a (IN x INTEGER) AS BEGIN END; ALTER FUNCTION "app::b" RETURNS INTEGER AS BEGIN RETURN 1; END;'), ['A', 'app::b']);
  assert.deepEqual(changed("ALTER TABLE a ADD CONSTRAINT c UNIQUE (x); ALTER TABLE a ADD PRIMARY KEY (x); ALTER TABLE a ADD FOREIGN KEY (x) REFERENCES b; ALTER TABLE a MOVE TO LOCATION 'h:1';"), []);
  assert.deepEqual(changed('ALTER PROCEDURE a RECOMPILE; ALTER VIEW b ADD CACHE RETENTION 10; ALTER SEQUENCE c RESTART WITH 1;'), []);
});

const CREATE_STOCK = 'CREATE COLUMN TABLE stock (id INTEGER PRIMARY KEY, qty INTEGER);';

test('script: the diagnostics of another file read what a script creates', () => {
  assert.deepEqual(gained('SELECT quantity FROM stock;', { 'a.sql': CREATE_STOCK }), ['HANA-LINT-415 quantity']);
  assert.deepEqual(gained('SELECT quantity FROM app.stock;', { 'a.sql': `SET SCHEMA app; ${CREATE_STOCK}` }), ['HANA-LINT-415 quantity']);
  assert.deepEqual(gained('SELECT quantity FROM v;', { 'a.sql': CREATE_STOCK, 'b.sql': 'CREATE VIEW v AS SELECT * FROM stock;' }), ['HANA-LINT-415 quantity']);
  const call = 'DO BEGIN CALL p_load (1, 2); END;';
  assert.deepEqual(gained(call, { 'a.sql': 'CREATE PROCEDURE p_load (IN a INTEGER) AS BEGIN END;' }).map((d) => d.slice(0, 13)), ['HANA-LINT-410']);
});

test('script: the diagnostics rely on no uncertain object, the features show it', () => {
  const query = 'SELECT quantity FROM stock;';
  const cases: Files[] = [
    { 'a.sql': `${CREATE_STOCK} DROP TABLE stock;` },
    { 'a.sql': CREATE_STOCK, 'b.sql': 'ALTER TABLE stock ADD (quantity INTEGER);' },
    { 'a.sql': CREATE_STOCK, 'b.sql': 'RENAME COLUMN stock.qty TO quantity;' },
    { 'a.sql': CREATE_STOCK, 'b.sql': 'RENAME TABLE stock_new TO stock;' },
    { 'a.sql': 'CREATE TABLE IF NOT EXISTS stock (id INTEGER);' },
    // two scripts with different definitions
    { 'a.sql': CREATE_STOCK, 'b.sql': 'CREATE TABLE stock (quantity INTEGER);' },
  ];
  for (const files of cases) assert.deepEqual(gained(query, files), [], JSON.stringify(files));
  // a view and a synonym over an uncertain table
  assert.deepEqual(gained('SELECT quantity FROM v;', { ...cases[1], 'c.sql': 'CREATE VIEW v AS SELECT * FROM stock;' }), []);
  assert.deepEqual(gained('SELECT quantity FROM s;', { ...cases[1], 'c.sql': 'CREATE SYNONYM s FOR stock;' }), []);
  const files = { 'a.sql': 'CREATE PROCEDURE p_load (IN a INTEGER) AS BEGIN END;', 'b.sql': 'ALTER PROCEDURE p_load (IN a INTEGER, IN b INTEGER) AS BEGIN END;' };
  assert.deepEqual(gained('DO BEGIN CALL p_load (1, 2); END;', files), []);

  const hover = (f: Files): string => getWorkspaceHover(...at('SELECT * FROM sto|ck'), indexOf(f))!.markdown;
  assert.match(hover(cases[0]), /QTY INTEGER\n\)/);
  assert.match(hover(cases[1]), /QTY INTEGER,\n {2}-- more columns not listed\n\)/);
});

test('script: the changes of one script apply to its table in their order', () => {
  const steps = [
    'CREATE COLUMN TABLE stock (id INTEGER, qty INTEGER, note NVARCHAR(10));',
    'ALTER TABLE stock ADD (place NVARCHAR(20) NOT NULL);',
    'ALTER TABLE stock ALTER (qty DECIMAL(9, 2));',
    'ALTER TABLE stock DROP (note);',
    'ALTER TABLE stock ADD PRIMARY KEY (id);',
    'RENAME COLUMN stock.place TO shelf;',
    'RENAME TABLE stock TO goods;',
    'ALTER TABLE goods PRELOAD ALL;',
  ].join('\n');
  const content = contentOf('a.sql', steps);
  const [goods] = content.objects;
  assert.deepEqual(names(content), ['table GOODS']);
  assert.deepEqual(columns(goods), ['ID INTEGER', 'QTY DECIMAL(9, 2)', 'SHELF NVARCHAR(20)']);
  assert.deepEqual(goods.columns?.map((c) => [c.key, c.notNull]), [[true, true], [false, false], [false, true]]);
  assert.deepEqual([goods.primaryKey, goods.certain, content.changed], [['ID'], undefined, undefined]);
  // the names are those of the statements that gave them
  assert.equal(steps.slice(goods.nameStart, goods.nameEnd), 'goods');
  assert.equal(steps.slice(goods.columns![2].nameStart, goods.columns![2].nameEnd), 'shelf');
  assert.equal(goods.start, 0);

  const one = (text: string): IndexedObject => only('a.sql', `${CREATE_STOCK} ${text}`);
  assert.deepEqual([one('ALTER TABLE stock DROP PRIMARY KEY;').primaryKey, columns(one('ALTER TABLE stock DROP PRIMARY KEY;'))], [undefined, ['ID INTEGER', 'QTY INTEGER']]);
  assert.deepEqual(one('ALTER TABLE stock ADD CONSTRAINT u UNIQUE BTREE (qty, id);').uniqueKeys, [['QTY', 'ID']]);
  assert.deepEqual(one('RENAME TABLE stock TO archive.goods;').schema, 'ARCHIVE');
  // another schema than that of the CREATE
  assert.deepEqual(contentOf('a.sql', `${CREATE_STOCK} SET SCHEMA app; ALTER TABLE stock ADD (x INTEGER);`).changed, ['STOCK']);
  const inSchema = contentOf('a.sql', `SET SCHEMA app; ${CREATE_STOCK} ALTER TABLE app.stock ADD (x INTEGER); RENAME COLUMN app.stock.x TO y;`).objects[0];
  assert.deepEqual([inSchema.schema, inSchema.certain, columns(inSchema)], ['APP', undefined, ['ID INTEGER', 'QTY INTEGER', 'Y INTEGER']]);
  // a table of the same name in another schema keeps its name and its own changes
  const two = contentOf('a.sql', 'CREATE TABLE a.t (x INTEGER); CREATE TABLE b.t (y INTEGER); RENAME TABLE a.t TO u; ALTER TABLE b.t ADD (z INTEGER);');
  assert.deepEqual([two.objects.map((o) => `${o.schema}.${o.name} ${columns(o)!.join()}`), two.changed], [['A.U X INTEGER', 'B.T Y INTEGER,Z INTEGER'], undefined]);
  // keys and foreign keys follow a renamed column
  const keyed = only('a.sql', 'CREATE TABLE t (a INTEGER, b INTEGER, UNIQUE (b), FOREIGN KEY (b) REFERENCES u (id)); RENAME COLUMN t.b TO c; ALTER TABLE t ADD (d INTEGER REFERENCES v (id));');
  assert.deepEqual([keyed.uniqueKeys, keyed.relations?.map((r) => r.sourceColumns)], [[['C']], [['C'], ['D']]]);
});

test('script: a change that does not read in full or does not fit leaves the table uncertain', () => {
  const uncertain = [
    'ALTER TABLE stock ADD (note);',
    'ALTER TABLE stock ADD (note INTEGER) CASCADE;',
    'ALTER TABLE stock ADD (CONSTRAINT c CHECK (qty > 0));',
    'ALTER TABLE stock ALTER (qty INTEGER PRIMARY KEY);',
    'ALTER TABLE stock DROP PARTITION 1;',
    'ALTER TABLE stock ADD (qty INTEGER);',
    'ALTER TABLE stock ALTER (note INTEGER);',
    'ALTER TABLE stock DROP (note);',
    'ALTER TABLE stock DROP (id);',
    'ALTER TABLE stock DROP (id, qty);',
    'ALTER TABLE stock ADD PRIMARY KEY (qty);',
    'ALTER TABLE stock DROP PRIMARY KEY; ALTER TABLE stock DROP PRIMARY KEY;',
    'RENAME COLUMN stock.qty TO id;',
    'RENAME COLUMN stock.note TO memo;',
    'ALTER TABLE other.stock ADD (note INTEGER);',
    'CREATE TABLE goods (id INTEGER); RENAME TABLE stock TO goods;',
    // an insert may add columns
    'ALTER TABLE stock ENABLE SCHEMA FLEXIBILITY;',
    'ALTER TABLE stock ALTER SCHEMA FLEXIBILITY WITH RECLAIM;',
  ];
  const stockOf = (text: string): IndexedObject => indexOf({ 'a.sql': text }).lookup({ name: 'STOCK' })[0];
  for (const text of uncertain) {
    const index = indexOf({ 'a.sql': `${CREATE_STOCK} ${text}` });
    const [stock] = index.lookup({ name: 'STOCK' });
    assert.deepEqual([stock.certain, index.hasAllColumns(stock)], [false, false], text);
  }
  // a table without a column list, and one with an association
  for (const text of [
    'CREATE TABLE stock AS (SELECT * FROM other); ALTER TABLE stock ADD (x INTEGER);',
    'CREATE TABLE stock (id INTEGER, x INTEGER) WITH ASSOCIATIONS (MANY TO ONE JOIN other AS o ON o.id = x); RENAME COLUMN stock.x TO y;',
  ]) {
    assert.deepEqual([contentOf('a.sql', text).changed, stockOf(text).certain], [['STOCK'], false], text);
  }
  // a key that is not read, or not of a table of the script, changes nothing
  for (const text of ['ALTER TABLE stock ADD PRIMARY KEY USING INDEX i;', 'ALTER TABLE stock ADD CONSTRAINT f FOREIGN KEY (qty) REFERENCES other (id);', 'ALTER TABLE other ADD PRIMARY KEY (id);']) {
    const content = contentOf('a.sql', `${CREATE_STOCK} ${text}`);
    assert.deepEqual([content.changed, content.objects[0].primaryKey, content.objects[0].columns?.[0].key], [undefined, undefined, true], text);
  }
  // a view created in between read the columns of then
  const view = contentOf('a.sql', `${CREATE_STOCK} CREATE VIEW v AS SELECT * FROM stock; CREATE VIEW w AS SELECT 1 AS x FROM dummy; ALTER TABLE stock ADD (note INTEGER);`);
  assert.deepEqual(view.objects.map((o) => `${o.name} ${o.certain !== false}`), ['STOCK true', 'V false', 'W true']);
});

test('script: the diagnostics of another file read the table after the changes of its script', () => {
  const steps = `${CREATE_STOCK} ALTER TABLE stock ADD (note NVARCHAR(40)); RENAME COLUMN stock.qty TO quantity;`;
  assert.deepEqual(gained('SELECT nte, note, qty, quantity FROM stock;', { 'a.sql': steps }), ['HANA-LINT-415 nte', 'HANA-LINT-415 qty']);
  assert.deepEqual(gained('SELECT nte FROM v;', { 'a.sql': steps, 'b.sql': 'CREATE VIEW v AS SELECT * FROM stock;' }), ['HANA-LINT-415 nte']);
  // an ALTER in another script, and one before the CREATE
  assert.deepEqual(gained('SELECT nte FROM stock;', { 'a.sql': steps, 'b.sql': 'ALTER TABLE stock ADD (nte INTEGER);' }), []);
  assert.deepEqual(gained('SELECT nte FROM stock;', { 'a.sql': `ALTER TABLE stock ADD (x INTEGER); ${steps}` }), []);
  const hover = getWorkspaceHover(...at('SELECT * FROM sto|ck'), indexOf({ 'a.sql': steps }))!.markdown;
  assert.match(hover, /QUANTITY INTEGER,\n {2}NOTE NVARCHAR\(40\)\n\)/);
});

test('script: an artifact of the same name comes first', () => {
  const files = { 'a.sql': 'CREATE TABLE stock (old_id INTEGER);', 'stock.hdbtable': 'COLUMN TABLE stock (id INTEGER)' };
  const index = indexOf(files);
  assert.deepEqual(index.lookup({ name: 'STOCK' }).map((o) => o.file), ['stock.hdbtable']);
  assert.deepEqual(index.objects().map((o) => o.file), ['stock.hdbtable', 'a.sql']);
  assert.deepEqual(gained('SELECT id, old_id FROM stock;', files), ['HANA-LINT-415 old_id']);
  // a script says nothing about the table of an artifact
  const altered = indexOf({ ...files, 'b.sql': 'ALTER TABLE stock ADD (x INTEGER);' });
  assert.equal(altered.hasAllColumns(altered.lookup({ name: 'STOCK' })[0]), true);
  // a schema that only the script gives
  const inSchema = indexOf({ ...files, 'a.sql': 'CREATE TABLE app.stock (old_id INTEGER);' });
  assert.deepEqual(inSchema.lookup({ schema: 'APP', name: 'STOCK' }).map((o) => o.file), ['a.sql']);
});

test('script: the names that a change announces', () => {
  const changes = (before: string, after: string): string[] => [...changedSignatureNames(contentOf('a.sql', before), contentOf('a.sql', after))].sort();
  assert.deepEqual(changes(CREATE_STOCK, `-- moved\n${CREATE_STOCK}`), []);
  assert.deepEqual(changes(CREATE_STOCK, CREATE_STOCK.replace('qty', 'amount')), ['STOCK']);
  assert.deepEqual(changes(CREATE_STOCK, `${CREATE_STOCK} DROP TABLE stock;`), ['STOCK']);
  assert.deepEqual(changes('', 'ALTER TABLE "app::T" ADD (x INTEGER);'), ['T']);
  assert.deepEqual(changes(CREATE_STOCK, `${CREATE_STOCK} ALTER TABLE stock ADD (x INTEGER);`), ['STOCK']);
  assert.deepEqual(changes(CREATE_STOCK, `${CREATE_STOCK} ALTER TABLE stock ADD UNIQUE (qty);`), ['STOCK']);
  assert.deepEqual(changes(CREATE_STOCK, `${CREATE_STOCK} RENAME TABLE stock TO goods;`), ['GOODS', 'STOCK']);
});

// ---------------------------------------------------------------------------
// Calculation views (§2.11)
// ---------------------------------------------------------------------------

const scenario = (id: string, type = 'AggregationView', model = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}">
  <dataSources>
    <DataSource id="D1" type="DATA_BASE_TABLE"><resourceUri>app.data::SALES</resourceUri></DataSource>
    <DataSource id="D2" type="DATA_BASE_TABLE"><columnObject schemaName="ERP" columnObjectName="RATES"/></DataSource>
    <DataSource id="D3" type="CALCULATION_VIEW"><resourceUri>/acme.base/calculationviews/CV_DAYS</resourceUri></DataSource>
    <DataSource id="D4" type="DATA_BASE_TABLE"><resourceUri/></DataSource>
  </dataSources>
  <calculationViews><calculationView xsi:type="Calculation:${type}" id="N1"><viewAttributes><viewAttribute id="INNER"/></viewAttributes></calculationView></calculationViews>
  <logicalModel id="N1">
    <descriptions defaultDescription="x"/>
    <attributes><attribute id="Region"><keyMapping columnObjectName="N1" columnName="Region"/></attribute></attributes>
    <calculatedAttributes><calculatedAttribute id="LABEL"><keyCalculation datatype="NVARCHAR" length="20"><formula>1</formula></keyCalculation></calculatedAttribute></calculatedAttributes>
    <baseMeasures><measure id="NET" aggregationType="sum" datatype="DECIMAL" length="15" scale="2"/></baseMeasures>
    <calculatedMeasures><measure id="PER_DAY" datatype="DOUBLE"/></calculatedMeasures>${model}
  </logicalModel>
</Calculation:scenario>`;

test('star join: each dimension view is a source of the view, once, after the data sources', () => {
  const join = (uri?: string): string => `<logicalJoin${uri === undefined ? '' : ` associatedObjectUri="${uri}"`}><properties joinType="referential" cardinality="CN_1"/></logicalJoin>`;
  const star = (joins: string): string => scenario('app::CV', 'ProjectionView', `<sharedDimensions>${joins}</sharedDimensions>`);
  const relationsOf = (text: string): IndexedRelation[] => [...(only('db/CV.hdbcalculationview', text).relations ?? [])];
  const text = star(join('app::CV_R&amp;D') + join('CV_SHOPS') + join('/acme.base/calculationviews/CV_TEAMS') + join('app::CV_R&amp;D') + join() + join('') + join('/other/path') + join('/acme.base/calculationviews/CV_DAYS'));
  const dimensions = relationsOf(text).slice(3);
  // not the second use of a view, no name, a path without a view, or the view of a data source
  assert.deepEqual(dimensions.map(({ start, end, ...r }) => [r, text.slice(start, end)]), [
    [{ kind: 'view-source', target: { name: 'app::CV_R&D' }, written: 'app::CV_R&D' }, join('app::CV_R&amp;D')],
    [{ kind: 'view-source', target: { name: 'CV_SHOPS' }, written: 'CV_SHOPS' }, join('CV_SHOPS')],
    [{ kind: 'view-source', target: { schema: '_SYS_BIC', name: 'acme.base/CV_TEAMS' }, written: '/acme.base/calculationviews/CV_TEAMS' }, join('/acme.base/calculationviews/CV_TEAMS')],
  ]);
  assert.equal(relationsOf(star('')).length, 3);
  assert.equal(relationsOf(scenario('app::CV', 'ProjectionView', join('app::D'))).length, 3, 'outside <sharedDimensions>');
});

test('star join: its dimensions resolve through synonyms, and no query is offered a join over them', () => {
  const view = (id: string, uris: readonly string[]): string => `<Calculation:scenario id="${id}"><logicalModel id="P"><attributes><attribute id="ID"/></attributes><sharedDimensions>${uris.map((uri) => `<logicalJoin associatedObjectUri="${uri}"/>`).join('')}</sharedDimensions></logicalModel></Calculation:scenario>`;
  const index = indexOf({
    'db/CV.hdbcalculationview': view('app::CV', ['app::D', 'app::S1', 'app::S2', 'app::GONE']),
    'db/D.hdbcalculationview': view('app::D', []),
    'db/S.hdbsynonym': '{ "app::S1": { "target": { "object": "app::D" } }, "app::S2": { "target": { "object": "app::D" } } }',
  });
  assert.deepEqual(index.relations().map((r) => [r.relation.written, r.target && fullNameOf(r.target), r.via.map((s) => s.name)]), [
    ['app::D', 'app::D', []],
    ['app::S1', 'app::D', ['S1']],
    ['app::S2', 'app::D', ['S2']],
    ['app::GONE', undefined, []],
  ]);
  assert.deepEqual(index.relationsOf(index.lookup({ name: 'app::D' })[0]), []);
});

test('calculation view of HDI: its name, output columns and sources', () => {
  const text = scenario('app.views::CV_SALES');
  const o = only('db/CV_SALES.hdbcalculationview', text);
  assert.deepEqual([o.kind, o.schema, fullNameOf(o), o.columnsComplete], ['view', null, 'app.views::CV_SALES', true]);
  assert.deepEqual(columns(o), ['Region', 'LABEL NVARCHAR(20)', 'NET DECIMAL(15, 2)', 'PER_DAY DOUBLE']);
  assert.equal(text.slice(o.nameStart, o.nameEnd), 'app.views::CV_SALES');
  assert.equal(text.slice(o.columns![0].nameStart, o.columns![0].nameEnd), 'Region');
  assert.deepEqual(o.relations?.map((r) => [r.kind, r.target]), [
    ['view-source', { name: 'app.data::SALES' }],
    ['view-source', { schema: 'ERP', name: 'RATES' }],
    ['view-source', { schema: '_SYS_BIC', name: 'acme.base/CV_DAYS' }],
  ]);
  // a `.calculationview` of an HDI container
  assert.equal(fullNameOf(only('db/CV_SALES.calculationview', text)), 'app.views::CV_SALES');
});

test('calculation view: the entities of a source are decoded, so the index finds it', () => {
  const text = scenario('app::CV').replace('app.data::SALES', 'app.data::R&amp;D').replace('/acme.base/calculationviews/CV_DAYS', '/acme.base/calculationviews/CV_P&amp;L').replace('"RATES"', '"P&amp;L"');
  assert.deepEqual(only('db/CV.hdbcalculationview', text).relations?.map((r) => [r.target, r.kind === 'view-source' && r.written]), [
    [{ name: 'app.data::R&D' }, 'app.data::R&D'],
    [{ schema: 'ERP', name: 'P&L' }, 'ERP.P&L'],
    [{ schema: '_SYS_BIC', name: 'acme.base/CV_P&L' }, '/acme.base/calculationviews/CV_P&L'],
  ]);
  const index = indexOf({ 'db/CV.hdbcalculationview': text, 'db/T.hdbtable': 'COLUMN TABLE "app.data::R&D" (ID INTEGER)' });
  assert.deepEqual(index.relations(new Set(['view-source'])).map((r) => [r.source?.name, r.target?.name]), [['CV', 'R&D'], ['CV', undefined], ['CV', undefined]]);
});

test('calculation view: the list is in part for a star join, a hidden column and a missing model', () => {
  assert.equal(only('a.hdbcalculationview', scenario('CV', 'StarJoinView')).columnsComplete, false);
  const hidden = only('a.hdbcalculationview', scenario('CV', 'ProjectionView', '<restrictedMeasures><measure id="SECRET" hidden="true"/></restrictedMeasures>'));
  assert.deepEqual([hidden.columnsComplete, columns(hidden)?.some((c) => c.startsWith('SECRET'))], [false, false]);
  assert.equal(only('a.hdbcalculationview', '<Calculation:scenario id="CV"></Calculation:scenario>').columns, undefined);
  for (const text of ['', '<Calculation:scenario>', '<Calculation:scenario id="">', '<Dimension:dimension id="A"/>', '{}']) {
    assert.deepEqual(contentOf('a.hdbcalculationview', text).objects, [], text);
  }
  // an element left open holds those after it: what is not in its place is left out
  const open = (tag: string, before: string): IndexedObject => only('a.hdbcalculationview', scenario('CV').replace(before, tag + before));
  const kept = open('<calculationView id="N1"><logicalModel id="GONE">', '<viewAttributes>');
  assert.deepEqual([kept.columnsComplete, columns(kept)?.length], [true, 4]);
  const nested = open('<DataSource id="D0"><resourceUri>app::X</resourceUri>', '<DataSource id="D1"');
  assert.deepEqual(nested.relations?.map((r) => r.target.name), ['app::X']);
  // damaged XML is read as far as it goes
  const cut = scenario('CV');
  for (let end = 0; end < cut.length; end += 7) assert.doesNotThrow(() => contentOf('a.hdbcalculationview', cut.slice(0, end)));
});

test('calculation view of the repository: _SYS_BIC and the package path', () => {
  const path = 'repo/acme/sales/CV_SALES.calculationview';
  const index = indexOf({ [path]: scenario('CV_SALES') });
  const [view] = index.lookup({ schema: '_SYS_BIC', name: 'acme.sales/CV_SALES' });
  assert.deepEqual([view.kind, view.schema, view.namespace, view.name], ['view', '_SYS_BIC', null, 'CV_SALES']);
  assert.equal(index.lookup({ schema: '_SYS_BIC', name: 'acme.other/CV_SALES' }).length, 0);
  assert.equal(index.lookup({ schema: '_SYS_BIC', name: 'CV_SALES' }).length, 0);
  assert.equal(index.lookup({ name: 'acme.sales/CV_SALES' }).length, 0);
  assert.equal(index.lookup({ schema: 'S', name: 'acme.sales/CV_SALES' }).length, 0);
  assert.equal(referenceText(index, view), '_SYS_BIC."repo.acme.sales/CV_SALES"');

  const complete = (text: string): string[] => getWorkspaceCompletions(...at(text), index, false)!.map((c) => c.insertText);
  assert.deepEqual(complete('SELECT * FROM cv|'), ['_SYS_BIC."repo.acme.sales/CV_SALES"']);
  assert.deepEqual(complete('SELECT * FROM _SYS_BIC.|'), ['"repo.acme.sales/CV_SALES"']);
  assert.deepEqual(complete('SELECT v.| FROM "_SYS_BIC"."acme.sales/CV_SALES" AS v'), ['"Region"', 'LABEL', 'NET', 'PER_DAY']);
  const query = 'SELECT "Region" FROM "_SYS_BIC"."acme.sales/CV_SA|LES"';
  assert.match(getWorkspaceHover(...at(query), index)!.markdown, /^```hanasql\nVIEW _SYS_BIC\."repo\.acme\.sales\/CV_SALES" \(/);
  const [definition] = findWorkspaceDefinitions(...at(query), index);
  assert.equal(scenario('CV_SALES').slice(definition.start, definition.end), 'CV_SALES');
  // a reader of the view is analyzed again when it changes
  assert.equal(indexNames('SELECT * FROM "_SYS_BIC"."acme.sales/CV_SALES";', 'hanasql')!.has('CV_SALES'), true);
});

test('calculation view: the diagnostics rely on neither the types nor the list of its columns', () => {
  const files = { 'a.hdbcalculationview': scenario('app::CV') };
  assert.deepEqual(gained('SELECT "row.count" FROM "app::CV";', files), []);
  assert.deepEqual(gained('SELECT "row.count" FROM v;', { ...files, 'v.hdbview': 'VIEW v AS SELECT * FROM "app::CV"' }), []);
  assert.deepEqual(gained('DO BEGIN DECLARE t TIME = CURRENT_TIME; SELECT * FROM "app::CV" WHERE net = :t; END;', files), []);
});

// ---------------------------------------------------------------------------
// Sequences (§2.12)
// ---------------------------------------------------------------------------

const SEQUENCES = {
  'db/NO.hdbsequence': 'SEQUENCE "app::ORDER_NO" START WITH 100 RESET BY SELECT IFNULL(MAX(ID), 0) + 1 FROM "app::ORDERS"',
  'repo/acme/ITEM_NO.hdbsequence': 'schema = "LEGACY";\nstart_with = 1;\n',
  'a.sql': 'CREATE SEQUENCE stock_no; CREATE PUBLIC SYNONYM next_no FOR stock_no; CREATE TABLE stock (id INTEGER);',
};

test('sequence: DDL, Classic and script definitions', () => {
  assert.deepEqual(names(contentOf('db/NO.hdbsequence', SEQUENCES['db/NO.hdbsequence'])), ['sequence app::ORDER_NO']);
  const classic = only('repo/acme/ITEM_NO.hdbsequence', SEQUENCES['repo/acme/ITEM_NO.hdbsequence']);
  assert.deepEqual([classic.kind, classic.schema, classic.namespace, classic.name], ['sequence', 'LEGACY', null, 'ITEM_NO']);
  assert.deepEqual(contentOf('a.hdbsequence', 'VIEW v AS SELECT 1 AS a FROM dummy').objects, []);
  assert.equal(workspaceDocumentSymbols(contentOf('a.sql', SEQUENCES['a.sql']).objects)[0].detail, 'sequence');
});

test('sequence: hover and definition of the name before NEXTVAL and CURRVAL', () => {
  const index = indexOf(SEQUENCES);
  const card = (text: string): string | undefined => getWorkspaceHover(...at(text), index)?.markdown.split('\n')[1];
  assert.equal(card('SELECT "app::ORD|ER_NO".NEXTVAL FROM dummy'), 'SEQUENCE "app::ORDER_NO"');
  assert.equal(card('INSERT INTO stock VALUES (stock|_no.nextval)'), 'SEQUENCE STOCK_NO');
  assert.equal(card('SELECT LEGACY."acme::ITEM|_NO".CURRVAL FROM dummy'), 'SEQUENCE "repo.acme::ITEM_NO"');
  assert.equal(card('SELECT next|_no.NEXTVAL FROM dummy'), 'SYNONYM NEXT_NO FOR STOCK_NO');
  assert.equal(card('SELECT stock|_no.other FROM dummy'), undefined);
  assert.equal(card('SELECT sto|ck.NEXTVAL FROM dummy'), undefined, 'a table');
  assert.deepEqual(findWorkspaceDefinitions(...at('SELECT stock|_no.NEXTVAL FROM dummy'), index), [{ file: 'a.sql', start: 16, end: 24 }]);
});

test('sequence: NEXTVAL and CURRVAL after its name; no sequence where a table stands', () => {
  const index = indexOf(SEQUENCES);
  const complete = (text: string, cased?: (k: string) => string): string[] | undefined => getWorkspaceCompletions(...at(text), index, false, cased)?.map((c) => c.insertText);
  assert.deepEqual(complete('INSERT INTO stock VALUES (stock_no.|)'), ['NEXTVAL', 'CURRVAL']);
  assert.deepEqual(complete('SELECT "app::ORDER_NO".ne| FROM dummy', (k) => k.toLowerCase()), ['nextval']);
  assert.deepEqual(complete('SELECT LEGACY."acme::ITEM_NO".c| FROM dummy'), ['CURRVAL']);
  assert.deepEqual(complete('SELECT * FROM sto|'), ['STOCK']);
  assert.deepEqual(gained('SELECT stock_no.NEXTVAL, "app::ORDER_NO".CURRVAL FROM stock;', SEQUENCES), []);
});
