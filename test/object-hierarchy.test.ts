/**
 * The Call Hierarchy of database objects: the items of a position, the owner of each use, and the incoming and
 * outgoing calls over several levels (`docs/specs/diagnostics/sql-intellisense.md` §14).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ObjectHierarchy, type HierarchyNode } from '../src/sql/object-hierarchy';
import { mentions } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`. */
type Files = Record<string, string>;

class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];
  readonly hierarchy: ObjectHierarchy;

  constructor(files: Files) {
    // the host reads the files in the order of their URIs
    this.files = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([path, text]) => {
      const suffix = path.slice(path.lastIndexOf('.') + 1);
      return { file: `${ROOT}/${path}`, root: ROOT, path, languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
    });
    for (const f of this.files) this.index.set(f.file, extractSchemaContent(f));
    this.hierarchy = new ObjectHierarchy(this.index);
  }

  private fileOf(file: string): SiteFile {
    const found = this.files.find((f) => f.file === file);
    assert.ok(found, file);
    return found;
  }

  /** The nodes at the cursor: `<path>: <text with |>`, where the text without the `|` is in the file. */
  nodes(cursor: string): HierarchyNode[] {
    const [, path, marked] = /^(\S+): ([^]*)$/.exec(cursor)!;
    const file = this.files.find((f) => f.path === path);
    assert.ok(file, path);
    const start = file.text.indexOf(marked.replace('|', ''));
    assert.ok(start >= 0, cursor);
    return this.hierarchy.nodesAt(file, start + marked.indexOf('|'));
  }

  /** `<name> (<detail>)` of each item at the cursor, with the text it selects. */
  start(cursor: string): string[] {
    return this.nodes(cursor).map((n) => {
      const item = this.hierarchy.itemOf(n);
      return `${item.name} (${item.detail}) "${this.fileOf(item.file).text.slice(item.selectionStart, item.selectionEnd)}"`;
    });
  }

  private calls(node: HierarchyNode, direction: 'in' | 'out'): { node: HierarchyNode; line: string }[] {
    const { hierarchy } = this;
    const calls =
      direction === 'out'
        ? hierarchy.outgoing(node, this.fileOf(hierarchy.itemOf(node).file))
        : hierarchy.incoming(
            node,
            this.files.filter((f) => (node.type === 'object' && f.file === node.object.file) || mentions(f.text, hierarchy.namesOf(node)))
          );
    return calls.map((call) => {
      const item = hierarchy.itemOf(call.node);
      // the ranges lie in the file of the caller
      const caller = this.fileOf(direction === 'out' ? hierarchy.itemOf(node).file : item.file);
      const uses = call.ranges.map((r) => caller.text.slice(r.start, r.end)).join(', ');
      return { node: call.node, line: `${item.name} (${item.detail}) [${uses}]` };
    });
  }

  /** The tree of the item at the cursor, `depth` levels deep, one line per item, two spaces per level. */
  tree(cursor: string, direction: 'in' | 'out', depth = 3): string[] {
    const nodes = this.nodes(cursor);
    assert.equal(nodes.length, 1, JSON.stringify(nodes.map((n) => this.hierarchy.itemOf(n).name)));
    const out: string[] = [];
    const walk = (node: HierarchyNode, level: number): void => {
      if (level >= depth) return;
      for (const call of this.calls(node, direction)) {
        out.push(`${'  '.repeat(level)}${call.line}`);
        walk(call.node, level + 1);
      }
    };
    walk(nodes[0], 0);
    return out;
  }
}

const ORDERS: Files = {
  'db/ORDERS.hdbtable': 'COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, AMOUNT DECIMAL(15, 2))',
  'db/V_ORDERS.hdbview': 'VIEW V_ORDERS AS SELECT ID, AMOUNT FROM ORDERS',
  'db/TOTAL.hdbprocedure': 'PROCEDURE TOTAL (OUT total DECIMAL(15, 2)) AS BEGIN SELECT SUM(AMOUNT) INTO total FROM V_ORDERS; END',
  'db/REPORT.hdbprocedure': 'PROCEDURE REPORT AS BEGIN DECLARE t DECIMAL(15, 2); CALL TOTAL(t); INSERT INTO ORDERS VALUES (1, :t); END',
};

test('incoming calls over several levels', () => {
  assert.deepEqual(new Workspace(ORDERS).tree('db/ORDERS.hdbtable: TABLE ORD|ERS', 'in'), [
    'REPORT (procedure · db/REPORT.hdbprocedure) [ORDERS]',
    'V_ORDERS (view · db/V_ORDERS.hdbview) [ORDERS]',
    '  TOTAL (procedure · db/TOTAL.hdbprocedure) [V_ORDERS]',
    '    REPORT (procedure · db/REPORT.hdbprocedure) [TOTAL]',
  ]);
});

test('outgoing calls over several levels', () => {
  assert.deepEqual(new Workspace(ORDERS).tree('db/REPORT.hdbprocedure: PROCEDURE REP|ORT', 'out'), [
    'TOTAL (procedure · db/TOTAL.hdbprocedure) [TOTAL]',
    '  V_ORDERS (view · db/V_ORDERS.hdbview) [V_ORDERS]',
    '    ORDERS (table · db/ORDERS.hdbtable) [ORDERS]',
    'ORDERS (table · db/ORDERS.hdbtable) [ORDERS]',
  ]);
});

test('the start: a definition, a use, a parameter, a body, several objects, nothing', () => {
  const ws = new Workspace(ORDERS);
  assert.deepEqual(ws.start('db/V_ORDERS.hdbview: VIEW V_|ORDERS'), ['V_ORDERS (view · db/V_ORDERS.hdbview) "V_ORDERS"']);
  assert.deepEqual(ws.start('db/V_ORDERS.hdbview: FROM ORD|ERS'), ['ORDERS (table · db/ORDERS.hdbtable) "ORDERS"']);
  assert.deepEqual(ws.start('db/TOTAL.hdbprocedure: INTO to|tal'), ['TOTAL (procedure · db/TOTAL.hdbprocedure) "TOTAL"']);
  assert.deepEqual(ws.start('db/REPORT.hdbprocedure: INSERT IN|TO'), ['REPORT (procedure · db/REPORT.hdbprocedure) "REPORT"']);
  assert.deepEqual(ws.start('db/REPORT.hdbprocedure: (1, :|t)'), ['REPORT (procedure · db/REPORT.hdbprocedure) "REPORT"']);

  const two = new Workspace({ 'a/T.hdbtable': 'COLUMN TABLE T (ID INT)', 'b/T.hdbtable': 'COLUMN TABLE T (ID INT)', 'q.sql': 'SELECT * FROM T;' });
  assert.deepEqual(two.start('q.sql: FROM |T'), ['T (table · a/T.hdbtable) "T"', 'T (table · b/T.hdbtable) "T"']);
  assert.deepEqual(two.start('q.sql: SEL|ECT'), []);
  assert.deepEqual(new Workspace({ 'x.hdbprocedure': '-- note\nPROCEDURE P AS BEGIN END' }).start('x.hdbprocedure: -- no|te'), []);
});

test('table types, sequences and functions', () => {
  const ws = new Workspace({
    'TT.hdbtabletype': 'TYPE TT AS TABLE (ID INT)',
    'SEQ.hdbsequence': 'SEQUENCE SEQ',
    'F.hdbfunction': 'FUNCTION F (IN x INT) RETURNS r INT AS BEGIN r = :x; END',
    'P.hdbprocedure': 'PROCEDURE P (OUT o TT) AS BEGIN DECLARE n INT = F(1); SELECT SEQ.NEXTVAL AS ID FROM DUMMY INTO o; END',
  });
  assert.deepEqual(ws.tree('P.hdbprocedure: PROCEDURE |P', 'out', 1), [
    'TT (table type · TT.hdbtabletype) [TT]',
    'F (function · F.hdbfunction) [F]',
    'SEQ (sequence · SEQ.hdbsequence) [SEQ]',
    'DUMMY (not in the workspace) [DUMMY]',
  ]);
  assert.deepEqual(ws.tree('TT.hdbtabletype: TYPE |TT', 'in'), ['P (procedure · P.hdbprocedure) [TT]']);
  assert.deepEqual(ws.tree('SEQ.hdbsequence: SEQUENCE |SEQ', 'in'), ['P (procedure · P.hdbprocedure) [SEQ]']);
});

test('libraries: a member call by name and by alias is a use of the library, a call between members none', () => {
  const ws = new Workspace({
    'L.hdblibrary': 'LIBRARY "a::L" AS BEGIN PUBLIC PROCEDURE run (IN n INT) AS BEGIN CALL check(:n); END; PUBLIC PROCEDURE check (IN n INT) AS BEGIN END; END',
    'P.hdbprocedure': 'PROCEDURE "a::P" AS BEGIN USING "a::L" AS lib; CALL lib:run(1); CALL "a::L":check(2); END',
  });
  assert.deepEqual(ws.tree('L.hdblibrary: "a::|L"', 'in'), ['a::P (procedure · P.hdbprocedure) ["a::L", lib, "a::L"]']);
  // a member that calls another one, and the name after LIBRARY, are no uses
  assert.deepEqual(ws.tree('L.hdblibrary: "a::|L"', 'out'), []);
  assert.deepEqual(ws.tree('P.hdbprocedure: "a::|P"', 'out', 1), ['a::L (library · L.hdblibrary) ["a::L", lib, "a::L"]']);
});

test('synonyms: a chain, a configured target, a target outside the index', () => {
  const ws = new Workspace({
    'T.hdbtable': 'COLUMN TABLE T (ID INT)',
    'S.hdbsynonym': '{ "S1": { "target": { "object": "T" } }, "S2": { "target": { "object": "S1" } }, "R": { "target": { "object": "T", "database": "D" } } }',
    'P.hdbprocedure': 'PROCEDURE P AS BEGIN SELECT * FROM S2; SELECT * FROM R; END',
  });
  assert.deepEqual(ws.tree('T.hdbtable: TABLE |T', 'in'), ['S1 (synonym · S.hdbsynonym) ["T"]', '  S2 (synonym · S.hdbsynonym) ["S1"]', '    P (procedure · P.hdbprocedure) [S2]']);
  assert.deepEqual(ws.tree('P.hdbprocedure: PROCEDURE |P', 'out'), [
    'S2 (synonym · S.hdbsynonym) [S2]',
    '  S1 (synonym · S.hdbsynonym) ["S1"]',
    '    T (table · T.hdbtable) ["T"]',
    'R (synonym · S.hdbsynonym) [R]',
  ]);

  const configured = new Workspace({
    'T.hdbtable': 'COLUMN TABLE T (ID INT)',
    'U.hdbtable': 'COLUMN TABLE U (ID INT)',
    'S.hdbsynonym': '{ "S": {}, "X": {} }',
    'cfg.hdbsynonymconfig': '{ "S": { "target": { "object": "T" } }, "X": { "target": { "object": "EXT", "schema": "OTHER" } } }',
  });
  assert.deepEqual(configured.tree('S.hdbsynonym: "|S"', 'out'), ['T (table · T.hdbtable) ["S"]']);
  assert.deepEqual(configured.tree('S.hdbsynonym: "|X"', 'out'), ['OTHER.EXT (not in the workspace) ["X"]']);
  // the configuration names the table: its file uses it
  assert.deepEqual(configured.tree('T.hdbtable: TABLE |T', 'in'), ['cfg.hdbsynonymconfig (cfg.hdbsynonymconfig) ["T"]']);
});

test('CDS: associations, sources and types; using is no use, extend is the file', () => {
  const ws = new Workspace({
    'db/model.hdbcds': [
      'namespace app;',
      'context model {',
      '  entity Customer { key id : Integer; }',
      '  entity Order { key id : Integer; customer : Association to Customer; }',
      '  view OrderView as select from Order { id };',
      '};',
    ].join('\n'),
    'db/more.hdbcds': ['namespace app;', 'using app::model.Order;', 'entity Item { key id : Integer; parent : Association to Order; };'].join('\n'),
    'db/ext.hdbcds': ['namespace app;', 'using app::model.Customer;', 'extend entity Customer with { name : String(10); };'].join('\n'),
  });
  assert.deepEqual(ws.tree('db/model.hdbcds: entity Cust|omer', 'in'), [
    'ext.hdbcds (db/ext.hdbcds) [Customer]',
    'app::model.Order (CDS entity · db/model.hdbcds) [Customer]',
    '  app::model.OrderView (CDS view · db/model.hdbcds) [Order]',
    '  app::Item (CDS entity · db/more.hdbcds) [Order]',
  ]);
  assert.deepEqual(ws.tree('db/more.hdbcds: entity It|em', 'out'), ['app::model.Order (CDS entity · db/model.hdbcds) [Order]', '  app::model.Customer (CDS entity · db/model.hdbcds) [Customer]']);
});

const calculationView = (id: string, sources: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}">
  <dataSources>${sources}</dataSources>
  <logicalModel id="P"><attributes><attribute id="ID"/></attributes></logicalModel>
</Calculation:scenario>`;

test('a calculation view does not call itself in its snapshot query, nor the view of a passed parameter twice', () => {
  const snapshot = calculationView('app::CV', '').replace('</Calculation:scenario>', '<query id="Q"><queryString>SELECT * FROM &quot;app::CV&quot;</queryString></query></Calculation:scenario>');
  const ws = new Workspace({ 'db/CV.hdbcalculationview': snapshot, 'db/T.hdbtable': 'COLUMN TABLE "app::T" (ID INTEGER)', 'db/S.calculationview': calculationView('app::S', '').replace('</Calculation:scenario>', '<calculationView id="N"><definition>BEGIN var_out = SELECT * FROM &quot;app::T&quot;; END</definition></calculationView></Calculation:scenario>') });
  assert.deepEqual(ws.tree('db/CV.hdbcalculationview: id="app::C|V"', 'in'), []);
  assert.deepEqual(ws.tree('db/CV.hdbcalculationview: id="app::C|V"', 'out'), []);
  // a script uses what it reads
  assert.deepEqual(ws.tree('db/T.hdbtable: "app::|T"', 'in'), ['app::S (calculation view · db/S.calculationview) [&quot;app::T&quot;]']);
  const passes = calculationView('app::TOP', '<DataSource id="B"><resourceUri>app::CV</resourceUri></DataSource>').replace('</Calculation:scenario>', '<mapping><targetVariable resourceUri="app::CV"/><targetVariable resourceUri="undefined::CV"/></mapping></Calculation:scenario>');
  assert.deepEqual(new Workspace({ 'CV.hdbcalculationview': snapshot, 'TOP.hdbcalculationview': passes }).tree('TOP.hdbcalculationview: id="app::T|OP"', 'out'), ['app::CV (calculation view · CV.hdbcalculationview) [app::CV]']);
});

test('calculation views: data sources, a view over another one, a view of the repository', () => {
  const ws = new Workspace({
    'db/SALES.hdbtable': 'COLUMN TABLE "app::SALES" (ID INT)',
    'db/CV_BASE.hdbcalculationview': calculationView('app::CV_BASE', '<DataSource id="S" type="DATA_BASE_TABLE"><resourceUri>app::SALES</resourceUri></DataSource>'),
    'db/CV_TOP.hdbcalculationview': calculationView('app::CV_TOP', '<DataSource id="B" type="CALCULATION_VIEW"><resourceUri>app::CV_BASE</resourceUri></DataSource>'),
    'db/Q.hdbprocedure': 'PROCEDURE "app::Q" AS BEGIN SELECT * FROM "app::CV_TOP"; END',
  });
  assert.deepEqual(ws.tree('db/SALES.hdbtable: "app::SA|LES"', 'in'), [
    'app::CV_BASE (calculation view · db/CV_BASE.hdbcalculationview) [app::SALES]',
    '  app::CV_TOP (calculation view · db/CV_TOP.hdbcalculationview) [app::CV_BASE]',
    '    app::Q (procedure · db/Q.hdbprocedure) ["app::CV_TOP"]',
  ]);
  assert.deepEqual(ws.tree('db/CV_TOP.hdbcalculationview: <DataSource id="B" type="CALC|ULATION_VIEW">', 'out'), [
    'app::CV_BASE (calculation view · db/CV_BASE.hdbcalculationview) [app::CV_BASE]',
    '  app::SALES (table · db/SALES.hdbtable) [app::SALES]',
  ]);

  const classic = new Workspace({
    'acme/base/CV_DAYS.calculationview': calculationView('CV_DAYS', ''),
    'acme/top/CV_TOP.calculationview': calculationView('CV_TOP', '<DataSource id="D" type="CALCULATION_VIEW"><resourceUri>/acme.base/calculationviews/CV_DAYS</resourceUri></DataSource>'),
  });
  assert.deepEqual(classic.tree('acme/base/CV_DAYS.calculationview: id="CV_|DAYS"', 'in'), [
    '_SYS_BIC.acme.top/CV_TOP (calculation view · acme/top/CV_TOP.calculationview) [/acme.base/calculationviews/CV_DAYS]',
  ]);
});

test('star joins: a dimension view is used by the star join, once with every place that names it', () => {
  const star = (id: string, uris: readonly string[]): string =>
    calculationView(id, '<DataSource id="F"><resourceUri>app::SALES</resourceUri></DataSource>').replace('</logicalModel>', `<sharedDimensions>${uris.map((uri) => `<logicalJoin associatedObjectUri="${uri}"/>`).join('')}</sharedDimensions></logicalModel>`);
  const ws = new Workspace({
    'db/CV_DAY.hdbcalculationview': calculationView('app::CV_DAY', ''),
    'db/CV_STAR.hdbcalculationview': star('app::CV_STAR', ['app::CV_DAY', 'app::DAY', 'app::CV_DAY', 'app::GONE']),
    'db/DAY.hdbsynonym': '{ "app::DAY": { "target": { "object": "app::CV_DAY" } } }',
    'db/SALES.hdbtable': 'COLUMN TABLE "app::SALES" (ID INT)',
  });
  assert.deepEqual(ws.tree('db/CV_DAY.hdbcalculationview: id="app::CV_|DAY"', 'in'), [
    'app::CV_STAR (calculation view · db/CV_STAR.hdbcalculationview) [app::CV_DAY, app::CV_DAY]',
    'app::DAY (synonym · db/DAY.hdbsynonym) ["app::CV_DAY"]',
    '  app::CV_STAR (calculation view · db/CV_STAR.hdbcalculationview) [app::DAY]',
  ]);
  assert.deepEqual(ws.tree('db/CV_STAR.hdbcalculationview: id="app::CV_|STAR"', 'out', 1), [
    'app::SALES (table · db/SALES.hdbtable) [app::SALES]',
    'app::CV_DAY (calculation view · db/CV_DAY.hdbcalculationview) [app::CV_DAY, app::CV_DAY]',
    'app::DAY (synonym · db/DAY.hdbsynonym) [app::DAY]',
    'app::GONE (not in the workspace) [app::GONE]',
  ]);
  const classic = new Workspace({
    'acme/base/CV_DAYS.calculationview': calculationView('CV_DAYS', ''),
    'acme/top/CV_TOP.calculationview': star('CV_TOP', ['/acme.base/calculationviews/CV_DAYS']),
  });
  assert.deepEqual(classic.tree('acme/base/CV_DAYS.calculationview: id="CV_|DAYS"', 'in'), [
    '_SYS_BIC.acme.top/CV_TOP (calculation view · acme/top/CV_TOP.calculationview) [/acme.base/calculationviews/CV_DAYS]',
  ]);
});

test('scripts: their objects, their top-level statements as the file, their own copy', () => {
  const ws = new Workspace({
    'T.hdbtable': 'COLUMN TABLE T (ID INT)',
    'setup.sql': 'CREATE COLUMN TABLE W (ID INT);\nCREATE VIEW VW AS SELECT * FROM W;\nINSERT INTO T VALUES (1);\nCALL P2();\n',
    'P2.hdbprocedure': 'PROCEDURE P2 AS BEGIN SELECT * FROM VW; END',
    'copy.sql': 'CREATE COLUMN TABLE T (ID INT);\nSELECT * FROM T;\n',
  });
  assert.deepEqual(ws.tree('setup.sql: CREATE COLUMN TABLE |W', 'in'), [
    'VW (view · setup.sql) [W]',
    '  P2 (procedure · P2.hdbprocedure) [VW]',
    '    setup.sql (setup.sql) [P2]',
  ]);
  assert.deepEqual(ws.tree('T.hdbtable: TABLE |T', 'in'), ['copy.sql (copy.sql) [T]', 'setup.sql (setup.sql) [T]']);
  assert.deepEqual(ws.tree('copy.sql: CREATE COLUMN TABLE |T', 'in'), ['copy.sql (copy.sql) [T]']);
});

test('recursion through other files, and a routine that calls itself', () => {
  const ws = new Workspace({
    'A.hdbprocedure': 'PROCEDURE A (IN n INT) AS BEGIN IF :n > 0 THEN CALL B(:n - 1); CALL A(:n - 1); END IF; END',
    'B.hdbprocedure': 'PROCEDURE B (IN n INT) AS BEGIN CALL A(:n); END',
  });
  assert.deepEqual(ws.tree('A.hdbprocedure: PROCEDURE |A', 'out', 3), [
    'B (procedure · B.hdbprocedure) [B]',
    '  A (procedure · A.hdbprocedure) [A]',
    '    B (procedure · B.hdbprocedure) [B]',
    '    A (procedure · A.hdbprocedure) [A]',
    'A (procedure · A.hdbprocedure) [A]',
    '  B (procedure · B.hdbprocedure) [B]',
    '    A (procedure · A.hdbprocedure) [A]',
    '  A (procedure · A.hdbprocedure) [A]',
    '    B (procedure · B.hdbprocedure) [B]',
    '    A (procedure · A.hdbprocedure) [A]',
  ]);
  assert.deepEqual(ws.tree('B.hdbprocedure: PROCEDURE |B', 'in', 2), ['A (procedure · A.hdbprocedure) [B]', '  A (procedure · A.hdbprocedure) [A]', '  B (procedure · B.hdbprocedure) [A]']);
});

test('names the index does not know', () => {
  const ws = new Workspace({
    'P.hdbprocedure': 'PROCEDURE P AS BEGIN SELECT * FROM EXT.LOG; SELECT * FROM EXT.LOG; EXEC \'SELECT * FROM OTHER\'; END',
    'Q.hdbprocedure': 'PROCEDURE Q AS BEGIN INSERT INTO EXT.LOG VALUES (1); SELECT * FROM LOG; END',
  });
  assert.deepEqual(ws.tree('P.hdbprocedure: PROCEDURE |P', 'out'), ['EXT.LOG (not in the workspace) [LOG, LOG]']);
  assert.deepEqual(ws.start('P.hdbprocedure: EXT.L|OG'), ['EXT.LOG (not in the workspace) "LOG"']);
  assert.deepEqual(ws.tree('P.hdbprocedure: EXT.L|OG', 'in'), ['P (procedure · P.hdbprocedure) [LOG, LOG]', 'Q (procedure · Q.hdbprocedure) [LOG]']);
  assert.deepEqual(ws.start('P.hdbprocedure: FROM OTH|ER'), []);
});

test('dynamic SQL: a literal gives a use, a built statement an item of its own', () => {
  const ws = new Workspace({
    'T.hdbtable': 'COLUMN TABLE T (ID INT)',
    'P.hdbprocedure': "PROCEDURE P (IN tab NVARCHAR(10)) AS BEGIN EXEC 'DELETE FROM T'; EXECUTE IMMEDIATE 'SELECT * FROM ' || :tab; EXEC :tab; END",
    'Q.hdbprocedure': "PROCEDURE Q AS BEGIN EXECUTE IMMEDIATE 'SELECT * ' || 'FROM T'; END",
  });
  assert.deepEqual(ws.tree('P.hdbprocedure: PROCEDURE |P', 'out'), ['T (table · T.hdbtable) [T]', 'dynamic SQL (built at run time: objects not known) [EXECUTE IMMEDIATE, EXEC]']);
  assert.deepEqual(ws.tree('Q.hdbprocedure: PROCEDURE |Q', 'out'), ['T (table · T.hdbtable) [T]']);
  assert.deepEqual(ws.tree('T.hdbtable: TABLE |T', 'in'), ['P (procedure · P.hdbprocedure) [T]', 'Q (procedure · Q.hdbprocedure) [T]']);
});

test('Classic artifacts: every name belongs to the object of the file', () => {
  const ws = new Workspace({
    'demo/ORDERS.hdbtable': 'table.schemaName = "S";\ntable.columns = [{name = "ID"; sqlType = INTEGER;}];\n',
    'demo/V.hdbview': 'schema = "S";\nquery = "SELECT * FROM \\"S\\".\\"demo::ORDERS\\"";\ndepends_on = ["demo::ORDERS"];\n',
    'demo/role.hdbrole': 'role demo::role {\n  catalog sql object "S"."demo::V": SELECT;\n}',
  });
  assert.deepEqual(ws.tree('demo/ORDERS.hdbtable: table.schema|Name', 'in'), [
    'S.demo::V (view · demo/V.hdbview) [\\"demo::ORDERS\\", "demo::ORDERS"]',
    '  role.hdbrole (demo/role.hdbrole) ["demo::V"]',
  ]);
});

test('OData services, table imports and the entries that name a file are files that use the object', () => {
  const ws = new Workspace({
    'demo/ORDERS.hdbtable': 'table.schemaName = "S";\n',
    'demo/svc.xsodata': 'service {\n  "demo/ORDERS.hdbtable" as "Orders";\n  "S"."demo::ORDERS" as "Catalog";\n}',
    'demo/load.hdbti': 'import = [ { hdbtable = "demo::ORDERS"; file = "demo:orders.csv"; } ];',
    'demo/role.hdbrole': 'role demo::role {\n  sql object demo:ORDERS.hdbtable: SELECT;\n}',
  });
  assert.deepEqual(ws.tree('demo/ORDERS.hdbtable: table.schema|Name', 'in'), [
    'load.hdbti (demo/load.hdbti) ["demo::ORDERS"]',
    'role.hdbrole (demo/role.hdbrole) [ORDERS]',
    'svc.xsodata (demo/svc.xsodata) [ORDERS, "demo::ORDERS"]',
  ]);
  assert.deepEqual(ws.start('demo/svc.xsodata: "demo/OR|DERS.hdbtable"'), ['S.demo::ORDERS (table · demo/ORDERS.hdbtable) ""']);
  assert.deepEqual(ws.start('demo/role.hdbrole: sql object demo:OR|DERS'), ['S.demo::ORDERS (table · demo/ORDERS.hdbtable) ""']);
});

test('an item whose object is gone has no calls', () => {
  const ws = new Workspace(ORDERS);
  const [node] = ws.nodes('db/V_ORDERS.hdbview: VIEW V_|ORDERS');
  ws.index.delete(`${ROOT}/db/V_ORDERS.hdbview`);
  const hierarchy = new ObjectHierarchy(ws.index);
  assert.deepEqual(hierarchy.incoming(node, ws.files), []);
  assert.deepEqual(hierarchy.outgoing(node, { ...ws.files[1], text: '' }), []);
});
