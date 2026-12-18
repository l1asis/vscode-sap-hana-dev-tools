/**
 * Go to Symbol in Workspace over the objects of the workspace schema index (`docs/specs/diagnostics/workspace-index.md`
 * §6.11): names, symbol kinds, containers, offsets and the queries that find them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { workspaceSymbols, type WorkspaceObjectSymbol } from '../src/sql/workspace-intellisense';

type Files = Readonly<Record<string, string>>;

const languageOf = (path: string): string => (path.endsWith('.sql') ? 'hanasql' : path.split('.').pop()!);

function indexOf(files: Files): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, extractSchemaContent({ text, languageId: languageOf(path), file: path, root: '', path }));
  return index;
}

const row = (s: WorkspaceObjectSymbol): string => `${s.name} | ${s.kind} | ${s.container} | ${s.file}`;
/** The names `query` finds, sorted. */
const found = (index: SchemaIndex, query: string): string[] => workspaceSymbols(index, query).map((s) => s.name).sort();

const FILES: Files = {
  'db/ORDERS.hdbtable': 'COLUMN TABLE "acme.sales::ORDERS" (ID INTEGER PRIMARY KEY, STATUS NVARCHAR(10))',
  'db/V_OPEN.hdbview': 'VIEW "acme.sales::V_OPEN" AS SELECT ID FROM "acme.sales::ORDERS"',
  'db/TT_IDS.hdbtabletype': 'TYPE "acme.sales::TT_IDS" AS TABLE (ID INTEGER)',
  'db/P_BOOK.hdbprocedure': 'PROCEDURE "acme.sales::P_BOOK" (IN id INTEGER) AS BEGIN END',
  'db/F_RATE.hdbfunction': 'FUNCTION "acme.sales::F_RATE" () RETURNS r INTEGER AS BEGIN r = 1; END',
  'db/UTILS.hdblibrary':
    'LIBRARY "acme.sales::UTILS" AS BEGIN PUBLIC PROCEDURE log_line (IN msg NVARCHAR(100)) AS BEGIN END; ' +
    'PRIVATE FUNCTION twice (IN x INTEGER) RETURNS y INTEGER AS BEGIN y = :x * 2; END; END',
  'db/syn.hdbsynonym': '{ "acme.sales::CUSTOMERS": { "target": { "object": "CUSTOMERS", "schema": "CRM" } } }',
  'db/SEQ.hdbsequence': 'SEQUENCE "acme.sales::SEQ_INVOICE" START WITH 1',
  'db/CV_SALES.hdbcalculationview': '<Calculation:scenario id="acme.sales::CV_SALES"></Calculation:scenario>',
  'db/Model.hdbcds':
    'namespace acme.sales;\ncontext Model {\n  entity Clients { key id : Integer; name : String(40); };\n' +
    '  view ClientNames as select from Clients { id, name };\n  table type Ids { id : Integer; };\n' +
    '  type Code : String(3);\n  type Address { street : String(60); };\n' +
    '  context Inner { entity Lines { key id : Integer; }; };\n};\n',
  'setup.sql': 'SET SCHEMA SALES;\nCREATE TABLE YEARLY (ID INTEGER);\nCREATE TABLE "acme.sales::ORDERS" (ID INTEGER);\nCREATE TABLE GONE (ID INTEGER);\nDROP TABLE GONE;\n',
};
const WS = indexOf(FILES);

test('workspace symbols: each kind with its name, symbol kind, container and file', () => {
  assert.deepEqual(workspaceSymbols(WS, '').map(row).sort(), [
    'SALES.GONE | class | table | setup.sql',
    'SALES.YEARLY | class | table | setup.sql',
    'SALES.acme.sales::ORDERS | class | table | setup.sql',
    'acme.sales::CUSTOMERS | interface | synonym | db/syn.hdbsynonym',
    'acme.sales::CV_SALES | class | calculation view | db/CV_SALES.hdbcalculationview',
    'acme.sales::F_RATE | function | function | db/F_RATE.hdbfunction',
    'acme.sales::Model.Address | struct | CDS type | db/Model.hdbcds',
    'acme.sales::Model.ClientNames | class | CDS view | db/Model.hdbcds',
    'acme.sales::Model.Clients | class | CDS entity | db/Model.hdbcds',
    'acme.sales::Model.Code | struct | CDS type | db/Model.hdbcds',
    'acme.sales::Model.Ids | struct | CDS table type | db/Model.hdbcds',
    'acme.sales::Model.Inner.Lines | class | CDS entity | db/Model.hdbcds',
    'acme.sales::ORDERS | class | table | db/ORDERS.hdbtable',
    'acme.sales::P_BOOK | function | procedure | db/P_BOOK.hdbprocedure',
    'acme.sales::SEQ_INVOICE | variable | sequence | db/SEQ.hdbsequence',
    'acme.sales::TT_IDS | struct | table type | db/TT_IDS.hdbtabletype',
    'acme.sales::UTILS | module | library | db/UTILS.hdblibrary',
    'acme.sales::UTILS:LOG_LINE | method | library procedure | db/UTILS.hdblibrary',
    'acme.sales::UTILS:TWICE | method | library function | db/UTILS.hdblibrary',
    'acme.sales::V_OPEN | class | view | db/V_OPEN.hdbview',
  ]);
});

test('workspace symbols: the offsets are those of the name as written', () => {
  const written = workspaceSymbols(WS, '').map((s) => `${s.name} = ${FILES[s.file].slice(s.nameStart, s.nameEnd)}`);
  for (const expected of [
    'acme.sales::ORDERS = "acme.sales::ORDERS"',
    'SALES.YEARLY = YEARLY',
    'acme.sales::UTILS:LOG_LINE = log_line',
    'acme.sales::Model.Inner.Lines = Lines',
    'acme.sales::Model.Code = Code',
    'acme.sales::Model.Address = Address',
    'acme.sales::Model.Ids = Ids',
    'acme.sales::CV_SALES = acme.sales::CV_SALES',
  ]) {
    assert.ok(written.includes(expected), expected);
  }
});

test('workspace symbols: CDS types carry the offsets of their definition and name', () => {
  const text = FILES['db/Model.hdbcds'];
  const types = extractSchemaContent({ text, languageId: 'hdbcds', file: 'm', root: '', path: 'm' }).types ?? [];
  assert.deepEqual(
    types.map((t) => [t.name, text.slice(t.start, t.end), text.slice(t.nameStart, t.nameEnd)]),
    [
      ['Model.Ids', 'table type Ids { id : Integer; };', 'Ids'],
      ['Model.Code', 'type Code : String(3);', 'Code'],
      ['Model.Address', 'type Address { street : String(60); };', 'Address'],
    ]
  );
});

test('workspace symbols: queries with and without schema, namespace and package, in any letter case', () => {
  assert.deepEqual(found(WS, 'YEARLY'), ['SALES.YEARLY']);
  assert.deepEqual(found(WS, 'sales.yearly'), ['SALES.YEARLY']);
  assert.deepEqual(found(WS, 'yrly'), ['SALES.YEARLY']);
  // the artifact and the script that an artifact hides, also by their namespace
  assert.deepEqual(found(WS, 'acme.sales::ORDERS'), ['SALES.acme.sales::ORDERS', 'acme.sales::ORDERS']);
  assert.ok(found(WS, 'ordr').includes('acme.sales::ORDERS'));
  // a table of a script that a later statement drops stays in the list
  assert.deepEqual(found(WS, 'GONE'), ['SALES.GONE']);
  // CDS names in nested contexts, by the last step and by the path
  // `Lines` is a subsequence of `ClientNames` too: VS Code ranks the whole word first
  assert.deepEqual(found(WS, 'Lines'), ['acme.sales::Model.ClientNames', 'acme.sales::Model.Inner.Lines']);
  assert.deepEqual(found(WS, 'Model.Inner.Lines'), ['acme.sales::Model.Inner.Lines']);
  assert.deepEqual(found(WS, 'Address'), ['acme.sales::Model.Address']);
  // members by their own name and with the library's
  assert.deepEqual(found(WS, 'log_line'), ['acme.sales::UTILS:LOG_LINE']);
  assert.deepEqual(found(WS, 'UTILS:TWICE'), ['acme.sales::UTILS:TWICE']);
  // the words after the first are VS Code's to match against the container and the path
  assert.deepEqual(found(WS, '  YEARLY  view'), ['SALES.YEARLY']);
  assert.deepEqual(found(WS, 'no_such_object'), []);
  assert.equal(workspaceSymbols(WS, '').length, workspaceSymbols(WS, '   ').length);
});

test('workspace symbols: Classic objects named by their file, a calculation view of the repository, @Schema of CDS', () => {
  const index = indexOf({
    'retail/model/Shops.hdbtable': 'table.schemaName = "RETAIL"; table.columns = [{name = "ShopId"; sqlType = NVARCHAR; length = 8;}];',
    'retail/model/Ticket.hdbsequence': 'schema = "RETAIL"; start_with = 1;',
    'acme/views/CV_DAYS.calculationview': '<Calculation:scenario id="CV_DAYS"></Calculation:scenario>',
    'old/Money.hdbdd': "namespace old; @Schema: 'S1' context Ctx { entity Bill { key id : Integer; }; type Money { amount : Decimal(15, 2); }; type Rate : Integer; };",
  });
  assert.deepEqual(workspaceSymbols(index, '').map(row).sort(), [
    'RETAIL.retail.model::Shops | class | table | retail/model/Shops.hdbtable',
    'RETAIL.retail.model::Ticket | variable | sequence | retail/model/Ticket.hdbsequence',
    'S1.old::Ctx.Bill | class | CDS entity | old/Money.hdbdd',
    // a Classic structured type creates a table type: one item
    'S1.old::Ctx.Money | struct | CDS table type | old/Money.hdbdd',
    '_SYS_BIC.acme.views/CV_DAYS | class | calculation view | acme/views/CV_DAYS.calculationview',
    'old::Ctx.Rate | struct | CDS type | old/Money.hdbdd',
  ]);
  assert.deepEqual(found(index, 'retail.model::Shops'), ['RETAIL.retail.model::Shops']);
  assert.deepEqual(found(index, 'shops'), ['RETAIL.retail.model::Shops']);
  assert.deepEqual(found(index, 'acme.views/CV_DAYS'), ['_SYS_BIC.acme.views/CV_DAYS']);
  // an object named by its file opens at the start of the file
  const shops = workspaceSymbols(index, 'Shops')[0];
  assert.deepEqual([shops.nameStart, shops.nameEnd], [0, 0]);
});

test('workspace symbols: an empty index, broken files and a cancelled request give none', () => {
  assert.deepEqual(workspaceSymbols(new SchemaIndex(), ''), []);
  assert.deepEqual(workspaceSymbols(indexOf({ 'a.hdbtable': 'SELECT 1 FROM dummy', 'b.hdbcds': 'context {' }), ''), []);
  assert.deepEqual(workspaceSymbols(WS, '', () => true), []);
  // a request cancelled while the list is built
  const many = indexOf(Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`t${i}.hdbtable`, `COLUMN TABLE T${i} (ID INTEGER)`])));
  let asked = 0;
  assert.deepEqual(workspaceSymbols(many, '', () => ++asked > 1), []);
  assert.equal(asked, 2);
  assert.equal(workspaceSymbols(many, 'T1').length, 195);
});
