/**
 * The reference edits of files and folders that are renamed or moved in VS Code
 * (`docs/specs/diagnostics/sql-intellisense.md` §8.10, files renamed or moved in VS Code).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { FILE_MOVE_MESSAGES, FileMoves, hasSomeOf, type FileMove, type FilePlace } from '../src/sql/file-moves';
import { mentions, ObjectReferences } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`. */
type Files = Record<string, string>;

const place = (path: string, root = ROOT): FilePlace => ({ file: `${root}/${path}`, root, path });

interface Moved {
  /** The changed files by their old path. */
  readonly files: Files;
  /** `<path>:<line> <label>` of the edits to confirm. */
  readonly confirm: string[];
  /** The warning, or `''`. */
  readonly warning: string;
}

/** The edits when the files or folders `from` are renamed or moved to `to`: `[from, to]` paths. */
function move(files: Files, ...renames: [string, string, string?][]): Moved {
  const index = new SchemaIndex();
  const all = Object.entries(files).map(([path, text]): SiteFile => {
    const suffix = path.slice(path.lastIndexOf('.') + 1);
    return { ...place(path), languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
  });
  for (const f of all) index.set(f.file, extractSchemaContent(f));
  const moves = renames.flatMap(([from, to, root]): FileMove[] =>
    all.filter((f) => f.path === from || f.path.startsWith(`${from}/`)).map((f) => ({ ...place(f.path), to: place(`${to}${f.path.slice(from.length)}`, root) }))
  );
  assert.ok(moves.length > 0, 'a file is moved');
  const fileMoves = new FileMoves(index, new ObjectReferences(index), moves);
  const { names, objects } = fileMoves.search;
  const { edits, kept } = fileMoves.edits(all.filter((f) => mentions(f.text, names) && (objects || ['hdbrole', 'xsodata'].includes(f.languageId))));
  const changed: Files = {};
  const confirm: string[] = [];
  for (const { file, path, text } of all) {
    const own = edits.filter((e) => e.file === file);
    if (own.length === 0) continue;
    let out = '';
    let last = 0;
    for (const e of own) {
      assert.ok(e.start >= last, 'the edits are in order and do not overlap');
      out += text.slice(last, e.start) + e.newText;
      last = e.end;
      if (e.confirmation !== undefined) confirm.push(`${path}:${text.slice(0, e.start).split('\n').length} ${e.confirmation}`);
    }
    changed[path] = out + text.slice(last);
  }
  return { files: changed, confirm, warning: kept.length > 0 ? FILE_MOVE_MESSAGES.kept(kept) : '' };
}

const TABLE = 'table.schemaName = "S";\ntable.columns = [ { name = "ID"; sqlType = INTEGER; } ];';
const VIEW = 'schema = "S";\nquery = "SELECT 1 AS A FROM DUMMY";';
const ORDERS = 'src/demo/sales/ORDERS.hdbtable';

/** What `text` at `path` becomes when `ORDERS.hdbtable` of `src/demo/sales` moves to `to`, without anything to confirm. */
function reader(path: string, text: string, to: string): string | undefined {
  const { files, confirm, warning } = move({ [ORDERS]: TABLE, [path]: text }, [ORDERS, to]);
  assert.deepEqual([confirm, warning], [[], '']);
  assert.deepEqual(Object.keys(files).filter((p) => p !== path), []);
  return files[path];
}
const SALES = 'src/demo/sales/SALES.hdbtable';
const ARCHIVE = 'src/demo/archive/ORDERS.hdbtable';
const BOTH = 'src/demo/archive/SALES.hdbtable';

// ---------------------------------------------------------------------------
// one file
// ---------------------------------------------------------------------------

test('SQL: a new name, a new package and both, with the schema and the quotes of each place', () => {
  const sql = 'SELECT "demo.sales::ORDERS".ID FROM "S"."demo.sales::ORDERS"; DROP TABLE "demo.sales::ORDERS";';
  assert.equal(reader('a.sql', sql, SALES), sql.replaceAll('ORDERS', 'SALES'));
  assert.equal(reader('a.sql', sql, ARCHIVE), sql.replaceAll('demo.sales', 'demo.archive'));
  assert.equal(reader('a.sql', sql, BOTH), sql.replaceAll('demo.sales::ORDERS', 'demo.archive::SALES'));
});

test('SQL: names of other objects, schemas and packages, and strings that only look like the name, stay', () => {
  const sql = [
    'SELECT * FROM "T"."demo.sales::ORDERS";',
    'SELECT * FROM "demo.other::ORDERS", "demo.sales::ORDERS_2", ORDERS, "ORDERS";',
    "-- demo.sales::ORDERS",
    "SELECT 'demo.sales::ORDERS' FROM DUMMY;",
  ].join('\n');
  assert.equal(reader('a.sql', sql, BOTH), undefined);
});

test('a name in dynamic SQL and the copy of a script need confirmation', () => {
  const { files, confirm } = move(
    {
      [ORDERS]: TABLE,
      'a.hdbprocedure': `PROCEDURE "demo.sales::P" AS BEGIN\n  EXEC 'SELECT * FROM "demo.sales::ORDERS"';\nEND`,
      'b.sql': 'CREATE TABLE "S"."demo.sales::ORDERS" (ID INT);\nSELECT * FROM "S"."demo.sales::ORDERS";',
    },
    [ORDERS, ARCHIVE]
  );
  assert.equal(files['a.hdbprocedure'], `PROCEDURE "demo.sales::P" AS BEGIN\n  EXEC 'SELECT * FROM "demo.archive::ORDERS"';\nEND`);
  assert.equal(files['b.sql'], 'CREATE TABLE "S"."demo.archive::ORDERS" (ID INT);\nSELECT * FROM "S"."demo.archive::ORDERS";');
  assert.deepEqual(confirm, ['a.hdbprocedure:2 Dynamic SQL string', "b.sql:1 This script creates its own 'ORDERS'", "b.sql:2 This script creates its own 'ORDERS'"]);
});

test('Classic files: query, depends_on and table imports keep their escapes', () => {
  const view = 'schema = "S";\nquery = "SELECT ID FROM \\"S\\".\\"demo.sales::ORDERS\\"";\ndepends_on_table = ["demo.sales::ORDERS"];';
  assert.equal(reader('src/demo/sales/V.hdbview', view, BOTH), view.replaceAll('demo.sales::ORDERS', 'demo.archive::SALES'));
  const table = 'import = [ { table = "demo.sales::ORDERS"; schema = "S"; file = "demo.sales:o.csv"; }, { hdbtable = "demo.sales::ORDERS"; } ];';
  assert.equal(reader('src/demo/sales/i.hdbti', table, BOTH), table.replaceAll('demo.sales::ORDERS', 'demo.archive::SALES'));
});

test('CDS: the namespace and the name are edited where they are written, an alias stays', () => {
  const cds = 'namespace demo.sales;\nusing demo.sales::ORDERS;\ncontext c { view v as select from ORDERS { ORDERS.ID }; };';
  assert.equal(reader('src/demo/sales/c.hdbdd', cds, ARCHIVE), cds.replace('using demo.sales', 'using demo.archive'));
  assert.equal(
    reader('src/demo/sales/c.hdbdd', cds, BOTH),
    'namespace demo.sales;\nusing demo.archive::SALES;\ncontext c { view v as select from SALES { SALES.ID }; };'
  );
  const alias = 'namespace demo.sales;\nusing demo.sales::ORDERS as O;\ncontext c { view v as select from O { O.ID }; };';
  assert.equal(reader('src/demo/sales/c.hdbdd', alias, BOTH), alias.replace('demo.sales::ORDERS', 'demo.archive::SALES'));
  // a folder that is no CDS name
  assert.equal(reader('src/demo/sales/c.hdbdd', alias, 'src/demo/old-1/ORDERS.hdbtable'), alias.replace('demo.sales::', 'demo."old-1"::'));
});

test('XSJS: SQL strings keep the quotes of their literal', () => {
  const js = `var q = 'SELECT * FROM "S"."demo.sales::ORDERS"', r = "SELECT * FROM \\"demo.sales::ORDERS\\"";`;
  const { files } = move({ [ORDERS]: TABLE, 'a.xsjs': js }, [ORDERS, BOTH]);
  assert.equal(files['a.xsjs'], js.replaceAll('demo.sales::ORDERS', 'demo.archive::SALES'));
});

test('OData: an entity set without `as` keeps its name when the base name changes, and needs none for a new package', () => {
  const service = 'service {\n  "demo.sales::ORDERS";\n  "S"."demo.sales::ORDERS" as "O";\n  "demo.sales/ORDERS.hdbtable";\n  "demo.sales/ORDERS.hdbtable" as "F";\n}';
  assert.equal(reader('a.xsodata', service, ARCHIVE), service.replaceAll('demo.sales', 'demo.archive'));
  assert.equal(
    reader('a.xsodata', service, BOTH),
    'service {\n  "demo.archive::SALES" as "ORDERS";\n  "S"."demo.archive::SALES" as "O";\n  "demo.archive/SALES.hdbtable" as "ORDERS";\n  "demo.archive/SALES.hdbtable" as "F";\n}'
  );
});

test('Classic roles: an entry follows any file that it names, also into another suffix', () => {
  const role = 'role demo.sales::R {\n  sql object demo.sales:P.hdbprocedure: EXECUTE;\n  sql object demo.sales:P2.hdbprocedure: EXECUTE;\n  catalog sql object "S"."demo.sales::P": EXECUTE;\n}';
  const files = { 'src/demo/sales/P.hdbprocedure': 'PROCEDURE "S"."demo.sales::P" AS BEGIN END', 'src/demo/sales/R.hdbrole': role, 'a.sql': 'CALL "demo.sales::P"();' };
  // the name of the procedure is written in the file: its callers keep it
  assert.deepEqual(move(files, ['src/demo/sales/P.hdbprocedure', 'src/demo/jobs/Q.hdbprocedure']), {
    files: { 'src/demo/sales/R.hdbrole': role.replace('demo.sales:P.', 'demo.jobs:Q.') },
    confirm: [],
    warning: '',
  });
  const table = 'role demo.sales::R { sql object demo.sales:ORDERS.hdbtable: SELECT; }';
  assert.equal(reader('src/demo/sales/R.hdbrole', table, 'src/demo/sales/ORDERS.hdbstructure'), table.replace('.hdbtable', '.hdbstructure'));
});

test('an object keeps its name when its file becomes another kind of artifact', () => {
  assert.equal(reader('a.sql', 'SELECT * FROM "demo.sales::ORDERS"', 'src/demo/sales/SALES.hdbdd'), undefined);
  assert.equal(reader('a.sql', 'SELECT * FROM "demo.sales::ORDERS"', 'src/demo/sales/SALES.hdbview'), 'SELECT * FROM "demo.sales::SALES"');
});

test('an artifact that writes its name and a view of a modeler keep their references', () => {
  const files = {
    'src/app/ORDERS.hdbtable': 'COLUMN TABLE "app::ORDERS" (ID INT)',
    'src/app/CV.calculationview': '<Calculation:scenario xmlns:Calculation="x" id="CV"/>',
    'src/app/AT.attributeview': '<Dimension:dimension xmlns:Dimension="x" id="AT"/>',
    'src/app/AN.analyticview': '<Cube:cube xmlns:Cube="x" id="AN"/>',
    'a.sql': 'SELECT * FROM "app::ORDERS", "_SYS_BIC"."app/CV", "_SYS_BIC"."app/AT", "_SYS_BIC"."app/AN";',
  };
  const none = { files: {}, confirm: [], warning: '' };
  assert.deepEqual(move(files, ['src/app/ORDERS.hdbtable', 'src/lib/SALES.hdbtable']), none);
  assert.deepEqual(move(files, ['src/app/CV.calculationview', 'src/lib/CV2.calculationview']), none);
  assert.deepEqual(move(files, ['src/app/AT.attributeview', 'src/lib/AT2.attributeview']), none);
  assert.deepEqual(move(files, ['src/app/AN.analyticview', 'src/lib/AN2.analyticview']), none);
});

test('another letter case of the name is another name', () => {
  assert.equal(reader('a.sql', 'SELECT * FROM "demo.sales::ORDERS"', 'src/demo/sales/orders.hdbtable'), 'SELECT * FROM "demo.sales::orders"');
});

// ---------------------------------------------------------------------------
// the new package
// ---------------------------------------------------------------------------

test('the new package starts at the root of the written one', () => {
  const sql = 'SELECT * FROM "demo.sales::ORDERS"';
  assert.equal(reader('a.sql', sql, 'src/demo/sales/old/ORDERS.hdbtable'), 'SELECT * FROM "demo.sales.old::ORDERS"');
  assert.equal(reader('a.sql', sql, 'src/demo/ORDERS.hdbtable'), 'SELECT * FROM "demo::ORDERS"');
  assert.equal(reader('a.sql', sql, 'src/lib/ORDERS.hdbtable'), 'SELECT * FROM "lib::ORDERS"');
  // the folders above the packages have another name
  assert.equal(reader('a.sql', sql, 'db/src/demo/sales/ORDERS.hdbtable'), undefined);
  assert.equal(reader('a.sql', sql, 'db/src/demo/sales/SALES.hdbtable'), 'SELECT * FROM "demo.sales::SALES"');
});

test('outside the root of the written package, the package of the folder needs confirmation', () => {
  const files = { [ORDERS]: TABLE, 'a.sql': 'SELECT * FROM "demo.sales::ORDERS"' };
  assert.deepEqual(move(files, [ORDERS, 'db/lib/ORDERS.hdbtable']), {
    files: { 'a.sql': 'SELECT * FROM "db.lib::ORDERS"' },
    confirm: ['a.sql:1 The package of the new folder is not certain'],
    warning: '',
  });
  // a file that declares its package shows the root of the other folder
  const declared = { ...files, 'db/lib/P.hdbprocedure': 'PROCEDURE "lib::P" AS BEGIN END' };
  assert.equal(move(declared, [ORDERS, 'db/lib/ORDERS.hdbtable']).files['a.sql'], 'SELECT * FROM "lib::ORDERS"');
  // another workspace folder
  assert.deepEqual(move(files, [ORDERS, 'src/lib/ORDERS.hdbtable', 'mem://other']).confirm, ['a.sql:1 The package of the new folder is not certain']);
});

test('a folder that is no package leaves the references and says so', () => {
  const files = { [ORDERS]: TABLE, 'a.sql': 'SELECT * FROM "demo.sales::ORDERS"' };
  for (const to of ['src/demo/v1.0/ORDERS.hdbtable', 'ORDERS.hdbtable']) {
    assert.deepEqual(move(files, [ORDERS, to]), { files: {}, confirm: [], warning: `References to 'demo.sales::ORDERS' keep the old name. The folder of ${to} is not a package.` });
  }
  // nothing to say without a reference
  assert.equal(move({ [ORDERS]: TABLE }, [ORDERS, 'ORDERS.hdbtable']).warning, '');
});

test('a name with `::` or of another object leaves the references and says so', () => {
  const files = { [ORDERS]: TABLE, 'src/demo/sales/SALES.hdbview': VIEW, 'a.sql': 'SELECT * FROM "demo.sales::ORDERS"' };
  assert.deepEqual(move(files, [ORDERS, SALES]), {
    files: {},
    confirm: [],
    warning: "References to 'demo.sales::ORDERS' keep the old name. 'SALES' is already defined in src/demo/sales/SALES.hdbview.",
  });
  assert.equal(move(files, [ORDERS, 'src/demo/sales/A::B.hdbtable']).warning, "References to 'demo.sales::ORDERS' keep the old name. 'A::B' can't contain '::'.");
  // the file at the new place is replaced, one of another schema is another object
  assert.equal(move({ ...files, [SALES]: TABLE, 'src/demo/sales/SALES.hdbview': '' }, [ORDERS, SALES]).warning, '');
  assert.equal(move({ ...files, 'src/demo/sales/SALES.hdbview': VIEW.replace('"S"', '"T"') }, [ORDERS, SALES]).warning, '');
});

// ---------------------------------------------------------------------------
// several files
// ---------------------------------------------------------------------------

test('a renamed folder changes the package of every file below it in one edit, also in the files that move', () => {
  const files = {
    [ORDERS]: TABLE,
    'src/demo/sales/sub/ITEMS.hdbtable': TABLE,
    'src/demo/sales/V.hdbview': 'schema = "S";\nquery = "SELECT * FROM \\"demo.sales::ORDERS\\"";',
    'src/demo/other/ORDERS.hdbtable': TABLE,
    'src/demo/R.hdbrole': 'role demo::R { sql object demo.sales:V.hdbview, demo.sales.sub:ITEMS.hdbtable: SELECT; }',
    'a.sql': 'SELECT * FROM "demo.sales::ORDERS", "demo.sales.sub::ITEMS", "demo.sales::V", "demo.other::ORDERS", "demo.sales::GONE"',
  };
  assert.deepEqual(move(files, ['src/demo/sales', 'src/demo/shop']), {
    files: {
      'src/demo/sales/V.hdbview': 'schema = "S";\nquery = "SELECT * FROM \\"demo.shop::ORDERS\\"";',
      'src/demo/R.hdbrole': 'role demo::R { sql object demo.shop:V.hdbview, demo.shop.sub:ITEMS.hdbtable: SELECT; }',
      'a.sql': 'SELECT * FROM "demo.shop::ORDERS", "demo.shop.sub::ITEMS", "demo.shop::V", "demo.other::ORDERS", "demo.sales::GONE"',
    },
    confirm: [],
    warning: '',
  });
  // a folder above the packages gives no name
  assert.deepEqual(move(files, ['src', 'source']), { files: {}, confirm: [], warning: '' });
});

test('a name that a moved file and one that stays share needs confirmation', () => {
  const files = {
    'x/demo/T.hdbtable': TABLE,
    'y/demo/T.hdbtable': TABLE,
    'a.sql': 'SELECT * FROM "demo::T"',
    'a.xsodata': 'service { "demo/T.hdbtable" as "T"; }',
  };
  const several = ['a.sql:1 Another object of the workspace has this name', 'a.xsodata:1 Another object of the workspace has this name'];
  assert.deepEqual(move(files, ['x/demo/T.hdbtable', 'x/demo/U.hdbtable']), {
    files: { 'a.sql': 'SELECT * FROM "demo::U"', 'a.xsodata': 'service { "demo/U.hdbtable" as "T"; }' },
    confirm: several,
    warning: '',
  });
  // both move: to one name, and to two
  assert.deepEqual(move(files, ['x/demo', 'x/shop'], ['y/demo', 'y/shop']).confirm, []);
  const two = move(files, ['x/demo', 'x/shop'], ['y/demo', 'y/store']);
  assert.equal(two.files['a.sql'], 'SELECT * FROM "shop::T"');
  assert.deepEqual(two.confirm, several);
});

test('two moved files that get one name leave their references; two that had one name keep one', () => {
  const files = { 'src/a/T.hdbtable': TABLE, 'src/b/T.hdbview': VIEW, 'a.sql': 'SELECT * FROM "a::T", "b::T"' };
  const moved = move(files, ['src/a/T.hdbtable', 'src/c/T.hdbtable'], ['src/b/T.hdbview', 'src/c/T.hdbview']);
  assert.deepEqual(moved.files, {});
  assert.equal(moved.warning, "References to 'a::T', 'b::T' keep the old names. 'T' is already defined in src/c/T.hdbview.");
  const same = { 'src/a/T.hdbtable': TABLE, 'src/a/T.hdbview': VIEW, 'a.sql': 'SELECT * FROM "a::T"' };
  assert.deepEqual(move(same, ['src/a', 'src/c']), { files: { 'a.sql': 'SELECT * FROM "c::T"' }, confirm: [], warning: '' });
});

test('the warning names three objects and counts the others', () => {
  const kept = ['A', 'B', 'C', 'D', 'E'].map((name) => ({ name: `demo::${name}`, reason: 'Why.' }));
  assert.equal(FILE_MOVE_MESSAGES.kept(kept), "References to 'demo::A', 'demo::B', 'demo::C' and 2 more keep the old names. Why.");
});

test('a text has some of the edits of a rename only when nothing else changed', () => {
  const before = 'FROM a, a;\r\n-- a';
  const edits = [5, 8, 15].map((start) => ({ start, end: start + 1, newText: 'ab' }));
  for (const after of ['FROM ab, ab;\r\n-- ab', 'FROM a, ab;\r\n-- a', 'FROM ab, a;\n-- a']) assert.equal(hasSomeOf(before, edits, after), true, after);
  for (const after of [before, 'FROM a, a;\n-- a', 'FROM a, a;\r\n-- a note', 'FROM ab, ab;\r\n-- ab note', 'FROM b, a;\r\n-- a', '']) assert.equal(hasSomeOf(before, edits, after), false, after);
  assert.equal(hasSomeOf(before, [], before), false);
});
