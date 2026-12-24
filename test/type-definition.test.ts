/**
 * Go to Type Definition of SQLScript parameters, variables and `RETURNS`
 * (`docs/specs/diagnostics/sql-intellisense.md` §8.11). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { findTypeDefinitions } from '../src/sql/type-definition';

const FILES: Record<string, string> = {
  'tt.hdbtabletype': 'TYPE "app::tt_orders" AS TABLE (id INTEGER, amount DECIMAL(15, 2))',
  'plain.hdbtabletype': 'TYPE tt_plain AS TABLE (id INTEGER)',
  'orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, label NVARCHAR(20))',
  'open.hdbview': 'VIEW open_orders AS SELECT id AS no FROM orders',
  'syn.hdbsynonym':
    '{ "SY_TYPE": { "target": { "object": "app::tt_orders" } }, "SY_SY": { "target": { "object": "SY_TYPE" } }, "SY_AWAY": { "target": { "object": "TT_AWAY" } }, "SY_LOOP": { "target": { "object": "SY_LOOP" } }, "SY_ORDERS": { "target": { "object": "ORDERS" } } }',
  'load.hdbprocedure': 'PROCEDURE p_load (IN iv INTEGER) AS BEGIN END',
  'm.hdbcds': 'namespace app; context m { type Label : String(20); table type Line { no : Integer; }; };',
  's.sql': 'CREATE TYPE tt_script AS TABLE (id INTEGER);',
};
const INDEX = new SchemaIndex();
const add = (index: SchemaIndex, path: string, text: string): void =>
  index.set(path, extractSchemaContent({ text, languageId: path.endsWith('.sql') ? 'hanasql' : path.split('.')[1], file: path, root: '', path }));
for (const [path, text] of Object.entries(FILES)) add(INDEX, path, text);

/** `<file, or "here" and the line>: <text at the location>` for the `|` in `marked`. */
function types(marked: string, index: SchemaIndex = INDEX): string[] {
  const offset = marked.indexOf('|');
  assert.ok(offset >= 0, 'no | in the text');
  const text = marked.replace('|', '');
  return findTypeDefinitions(text, offset, index, 'p.sql').map((d) => {
    const line = text.slice(0, d.start).split('\n').length;
    return d.file === undefined ? `here ${line}: ${text.slice(d.start, d.end)}` : `${d.file}: ${FILES[d.file].slice(d.start, d.end)}`;
  });
}
/** The variable `x` with the declaration `type`, at its name. */
const declared = (type: string, before = ''): string[] => types(`PROCEDURE p () AS\nBEGIN\n${before}\nDECLARE |x ${type};\nEND`);

const TT = ['tt.hdbtabletype: "app::tt_orders"'];
const PLAIN = ['plain.hdbtabletype: tt_plain'];

test('parameters, variables and header declarations with a table type of the index', () => {
  for (const mode of ['IN', 'OUT', 'INOUT']) assert.deepEqual(types(`PROCEDURE p (${mode} it|_x "app::tt_orders") AS BEGIN END`), TT);
  assert.deepEqual(types('CREATE FUNCTION f (|it tt_plain) RETURNS INT AS BEGIN RETURN 1; END'), PLAIN);
  assert.deepEqual(types('PROCEDURE p () AS |lt tt_plain; BEGIN END'), PLAIN);
  assert.deepEqual(types('DO (IN |it tt_plain => ?) BEGIN END;'), PLAIN);
  assert.deepEqual(declared('"app::tt_orders"'), TT);
  assert.deepEqual(declared('tt_plain = SELECT id FROM orders'), PLAIN);
  assert.deepEqual(declared('tt_plain NOT NULL'), PLAIN);
  assert.deepEqual(declared('tt_plain SEARCH KEY (id)'), PLAIN);
  assert.deepEqual(declared('tt_script'), ['s.sql: tt_script']);
  assert.deepEqual(declared('orders'), ['orders.hdbtable: orders']);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE a, |b tt_plain; END'), PLAIN);
});

test('from a use, and from the type name', () => {
  const body = (s: string): string[] => types(`PROCEDURE p (IN it tt_plain, OUT et "app::tt_orders") AS BEGIN\nDECLARE lt tt_plain;\n${s}\nEND`);
  assert.deepEqual(body('et = SELECT * FROM :|it;'), PLAIN);
  assert.deepEqual(body('et = SELECT * FROM |:it;'), PLAIN);
  assert.deepEqual(body('|et = SELECT * FROM :it;'), TT);
  assert.deepEqual(body('CALL q(l|t);'), PLAIN);
  assert.deepEqual(types('PROCEDURE p (IN it tt_pl|ain) AS BEGIN END'), PLAIN);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE lt "app::tt|_orders"; END'), TT);
  // an inner declaration has a type of its own
  assert.deepEqual(body('BEGIN DECLARE lt "app::tt_orders"; |lt = SELECT * FROM :it; END;'), TT);
});

test('RETURNS: the word, the type name, and the names of a scalar function', () => {
  const f = (returns: string): string[] => types(`FUNCTION f () ${returns} LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS id FROM dummy; END`);
  assert.deepEqual(f('RET|URNS "app::tt_orders"'), TT);
  assert.deepEqual(f('RETURNS "app::|tt_orders"'), TT);
  assert.deepEqual(f('RETURNS tt_pla|in'), PLAIN);
  assert.deepEqual(f('RETURNS |lt tt_plain'), PLAIN);
  assert.deepEqual(f('|RETURNS TABLE (id INTEGER)'), []);
  assert.deepEqual(f('|RETURNS INTEGER'), []);
  assert.deepEqual(f('RETURNS |lv INTEGER'), []);
});

test('TABLE (...) and ROW (...): the declaration itself', () => {
  assert.deepEqual(declared('TABLE (id INTEGER)'), ['here 4: x']);
  assert.deepEqual(declared('ROW (id INTEGER)'), ['here 4: x']);
  assert.deepEqual(types('PROCEDURE p (IN it TABLE (id INTEGER), OUT et tt_plain) AS BEGIN\net = SELECT id FROM :i|t;\nEND'), ['here 1: it']);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE lt TABLE (i|d INTEGER); END'), []);
});

test('LIKE a table, view or column', () => {
  assert.deepEqual(declared('TABLE LIKE orders'), ['orders.hdbtable: orders']);
  assert.deepEqual(declared('ROW LIKE open_orders'), ['open.hdbview: open_orders']);
  assert.deepEqual(declared('LIKE orders.label'), ['orders.hdbtable: label']);
  assert.deepEqual(declared('LIKE sy_orders.label'), ['orders.hdbtable: label']);
  assert.deepEqual(declared('LIKE orders.missing'), ['orders.hdbtable: orders']);
  assert.deepEqual(declared('LIKE missing.label'), []);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE x TABLE LIKE ord|ers; END'), ['orders.hdbtable: orders']);
});

test('LIKE a variable: the type of the variable', () => {
  assert.deepEqual(declared('TABLE LIKE :lt', 'DECLARE lt tt_plain;'), PLAIN);
  assert.deepEqual(declared('TABLE LIKE :"Lt"', 'DECLARE "Lt" tt_plain;'), PLAIN);
  assert.deepEqual(declared('TABLE LIKE :l2', 'DECLARE l1 tt_plain; DECLARE l2 TABLE LIKE :l1;'), PLAIN);
  assert.deepEqual(declared('LIKE :lt.id', 'DECLARE lt tt_plain;'), PLAIN);
  assert.deepEqual(declared('TABLE LIKE :lt', 'DECLARE lt TABLE (id INTEGER);'), ['here 3: lt']);
  assert.deepEqual(declared('TABLE LIKE :lt', 'lt = SELECT id FROM orders;'), ['here 3: lt']);
  assert.deepEqual(declared('ROW LIKE :cur', 'DECLARE CURSOR cur FOR SELECT id FROM orders;'), ['here 3: cur']);
  assert.deepEqual(declared('TABLE LIKE :missing'), []);
  assert.deepEqual(declared('TABLE LIKE :x'), []);
});

test('a type that the text creates comes before the index, and needs none', () => {
  const script = 'CREATE TYPE tt_plain AS TABLE (id INTEGER, label NVARCHAR(5));\nCREATE PROCEDURE p (IN |it tt_plain) AS BEGIN END;';
  assert.deepEqual(types(script), ['here 1: tt_plain']);
  assert.deepEqual(types(script, new SchemaIndex()), ['here 1: tt_plain']);
  const like = 'CREATE TABLE t (id INTEGER, label NVARCHAR(5));\nDO BEGIN DECLARE |x LIKE t.label; END;';
  assert.deepEqual(types(like, new SchemaIndex()), ['here 1: label']);
  assert.deepEqual(types('CREATE SYNONYM s FOR orders;\nDO BEGIN DECLARE |x TABLE LIKE s; END;'), ['orders.hdbtable: orders']);
  // an older state of the file in the index has no say
  const index = new SchemaIndex();
  add(index, 'p.sql', 'CREATE TYPE tt_gone AS TABLE (id INTEGER);');
  assert.deepEqual(types('DO BEGIN DECLARE |x tt_gone; END;', index), []);
});

test('synonyms lead to their target, an unresolved one to itself', () => {
  assert.deepEqual(declared('sy_type'), TT);
  assert.deepEqual(declared('sy_sy'), TT);
  assert.deepEqual(declared('sy_away'), ['syn.hdbsynonym: "SY_AWAY"']);
  assert.deepEqual(declared('sy_loop'), ['syn.hdbsynonym: "SY_LOOP"']);
});

test('a synonym with the name of its target leads to it alone', () => {
  const index = new SchemaIndex();
  add(index, 'a.hdbsynonym', '{ "app::tt_orders": { "target": { "object": "app::tt_orders" } } }');
  add(index, 'tt.hdbtabletype', FILES['tt.hdbtabletype']);
  add(index, 'z.hdbsynonym', '{ "app::tt_orders": { "target": { "object": "app::tt_orders" } } }');
  assert.deepEqual(types('DO BEGIN DECLARE |x "app::tt_orders"; END;', index), TT);
});

test('CDS types, with and without a table type', () => {
  assert.deepEqual(declared('"app::m.Line"'), ['m.hdbcds: Line']);
  assert.deepEqual(declared('"app::m.Label"'), ['m.hdbcds: Label']);
  assert.deepEqual(declared('"other::m.Label"'), []);
});

test('several objects of one name are all targets', () => {
  const index = new SchemaIndex();
  add(index, 'tt.hdbtabletype', FILES['tt.hdbtabletype']);
  add(index, 'copy.hdbtabletype', FILES['tt.hdbtabletype']);
  const text = 'PROCEDURE p (IN it "app::tt_orders") AS BEGIN END';
  assert.deepEqual(findTypeDefinitions(text, text.indexOf('it'), index, 'p.sql').map((d) => d.file).sort(), ['copy.hdbtabletype', 'tt.hdbtabletype']);
});

test('nothing: built-in and unknown types, other objects, other names, no index', () => {
  for (const type of ['INTEGER', 'NVARCHAR(10)', 'DECIMAL(5, 2) = 1', 'INTEGER ARRAY', 'AUTO = 1', 'tt_missing', 'p_load', 'nowhere.tt_plain']) {
    assert.deepEqual(declared(type), [], type);
  }
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE x INT|EGER; END'), []);
  assert.deepEqual(types('PROCEDURE p (IN |it tt_plain) AS BEGIN END', new SchemaIndex()), []);
  // a bare name in a query may be a column; implicit variables, cursors and text outside a routine have no type
  assert.deepEqual(types('PROCEDURE p (IN it tt_plain) AS BEGIN SELECT * FROM orders WHERE id = i|t; END'), []);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN |lt = SELECT id FROM orders; END'), []);
  assert.deepEqual(types('PROCEDURE p () AS BEGIN DECLARE CURSOR c|ur FOR SELECT id FROM orders; END'), []);
  assert.deepEqual(types('SELECT * FROM ord|ers;'), []);
  assert.deepEqual(types('PROCEDURE p (IN it tt_plain) AS BEGIN /* i|t */ END'), []);
});
