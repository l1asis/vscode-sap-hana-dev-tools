/**
 * The database diagram without VS Code: the graph of the workspace schema index, the part a diagram shows, its
 * layout and its Mermaid text, on the projects of test/fixtures/database-diagram/.
 * Spec: docs/specs/diagnostics/database-diagram.md §2, §3, §4.2, §5.2, §9.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';
import { systemViewReader } from '../src/sql/object-intellisense';
import {
  cardinalityText,
  diagramFolders,
  diagramToMermaid,
  endText,
  nodesOfFile,
  schemaGraph,
  selectDiagram,
  type Diagram,
  type DiagramNode,
  type SchemaGraph,
} from '../src/diagram/database-diagram';
import * as vm from 'node:vm';
import { computeLayout, type EngineMetrics, type LayeredEngine, type LayoutInput, type LayoutModule, type LayoutResult, type Point } from '../src/diagram/layout';
import { LAYOUT_PATH, diagramPage } from '../src/diagram/page';
import { REPO_ROOT } from './helpers/conformance';

const FIXTURES = path.join(REPO_ROOT, 'test/fixtures/database-diagram');

const filesOf = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? filesOf(p) : [p];
  });

/** An index of a fixture project, or of `files` (path -> [language, text]). */
function indexOf(project: string | Record<string, [string, string]>, index = new SchemaIndex()): SchemaIndex {
  const root = `mem://${typeof project === 'string' ? project : 'ws'}`;
  const entries: [string, string, string][] =
    typeof project === 'string'
      ? filesOf(path.join(FIXTURES, project))
          .sort()
          .map((f) => {
            const rel = path.relative(path.join(FIXTURES, project), f).split(path.sep).join('/');
            const ext = path.extname(f).slice(1);
            return [rel, ext === 'sql' ? 'hanasql' : ext, fs.readFileSync(f, 'utf8')];
          })
      : Object.entries(project).map(([p, [languageId, text]]) => [p, languageId, text]);
  for (const [rel, languageId, text] of entries) {
    index.set(`${root}/${rel}`, extractSchemaContent({ text, languageId, file: `${root}/${rel}`, root, path: rel }));
  }
  return index;
}

const HDI = schemaGraph(indexOf('hdi'));
const XSC = schemaGraph(indexOf('xsc'));

const node = (g: SchemaGraph | Diagram, fullName: string): DiagramNode => {
  const n = g.nodes.find((x) => x.fullName === fullName);
  assert.ok(n, `no node ${fullName}`);
  return n;
};
const names = (g: SchemaGraph | Diagram): string[] => g.nodes.map((n) => n.fullName);
/** `<kind> <from> -> <to>` by full name. */
const edgesOf = (g: SchemaGraph | Diagram): string[] => {
  const byId = new Map(g.nodes.map((n) => [n.id, n.fullName]));
  return g.edges.map((e) => `${e.kind} ${byId.get(e.from)} -> ${byId.get(e.to)}`);
};
const columns = (n: DiagramNode): string[] =>
  n.columns.map((c) => [c.name, c.type, c.key ? 'PK' : '', c.foreignKey ? 'FK' : '', c.notNull ? 'NN' : ''].filter((p) => p).join(' '));

// ---------------------------------------------------------------------------
// graph (§2)
// ---------------------------------------------------------------------------

test('graph: the nodes of an HDI project with their kinds and details', () => {
  const kinds = HDI.nodes.map((n) => `${n.kind} ${n.fullName} | ${n.detail}`);
  assert.deepEqual(kinds, [
    'table shop::sales.Partner | CDS entity',
    'table shop::sales.Header | CDS entity',
    'table shop::sales.Item | CDS entity',
    'view shop::sales.HeaderView | CDS view',
    'view shop::CatalogTables | view',
    'table shop::Customers | table',
    'view shop::LegacySales | view',
    'view shop::OpenLineTotals | view',
    'view shop::OrderReport | view',
    'tableType shop::OrderRow | table type',
    'table shop::Orders | table',
    'table shop::Regions | table',
    'table IMPORT_BUFFER | table of a script',
    'external legacy::Accounts | not in the workspace',
    'external SYS.TABLES | not in the workspace',
    'external _SYS_BIC.legacy.models/CV_SALES | repository view',
    'function shop::OpenLines | table function',
    'external shop::Rates | synonym',
    'external stock::Warehouses | not in the workspace',
  ]);
  // the script's copy of an artifact is no second node
  assert.equal(HDI.nodes.filter((n) => n.fullName === 'shop::Regions').length, 1);
  assert.equal(node(HDI, 'shop::Regions').file, 'mem://hdi/db/src/Regions.hdbtable');
});

test('graph: labels, namespaces, schemas, locations and tooltips', () => {
  const header = node(HDI, 'shop::sales.Header');
  assert.equal(header.label, 'sales.Header');
  assert.equal(header.namespace, 'shop');
  assert.equal(header.cds, true);
  assert.equal(header.location, 'db/cds/Sales.hdbcds');
  assert.equal(header.id, 'mem://hdi/db/cds/Sales.hdbcds#shop::sales.Header');
  assert.equal(header.title, 'shop::sales.Header\nCDS entity\ndb/cds/Sales.hdbcds');

  const product = node(XSC, 'sales.data::Product');
  assert.equal(product.label, 'Product');
  assert.equal(product.schema, 'SALES');
  assert.equal(product.namespace, 'sales.data');
  assert.equal(product.title, 'SALES.sales.data::Product\ntable\nsales/data/Product.hdbtable');

  const legacy = node(HDI, 'shop::LegacySales');
  assert.equal(legacy.columnsComplete, false);
  // a `*` over a source the index does not hold: an empty list that misses columns
  assert.deepEqual(legacy.columns, []);
  assert.match(legacy.title, /The list misses columns of the object\.$/);

  const path = schemaGraph(indexOf('hdi'), { displayPath: (o) => `app/${o.path}` });
  assert.equal(node(path, 'shop::Orders').location, 'app/db/src/Orders.hdbtable');
});

test('graph: columns with types, keys, foreign keys and NOT NULL', () => {
  assert.deepEqual(columns(node(HDI, 'shop::Orders')), [
    'ID BIGINT PK NN',
    'CUSTOMER_ID INTEGER FK NN',
    'WAREHOUSE NVARCHAR(10) FK',
    'AMOUNT DECIMAL(15, 2)',
  ]);
  // the foreign key of a .hdbconstraint marks the column of the other file's table
  assert.deepEqual(columns(node(HDI, 'shop::Customers')), ['ID INTEGER PK NN', 'NAME NVARCHAR(100) NN', 'REGION NVARCHAR(4) FK']);
  // a managed association stores its foreign key; an unmanaged one stores nothing
  assert.deepEqual(columns(node(HDI, 'shop::sales.Header')), ['ID Integer PK NN', 'partner.ID Integer FK']);
  // a view's columns take the types of what it reads; a table function those it returns
  assert.deepEqual(columns(node(HDI, 'shop::OrderReport')), ['ID BIGINT', 'AMOUNT DECIMAL(15, 2)', 'NAME NVARCHAR(100)', 'RATE']);
  assert.deepEqual(columns(node(HDI, 'shop::OpenLines')), ['ID BIGINT', 'AMOUNT DECIMAL(15, 2)']);
  const orders = node(HDI, 'shop::Orders');
  assert.ok(orders.columns[1].nameStart! > 0 && orders.columns[1].nameEnd! > orders.columns[1].nameStart!);
  // a table function's own RETURNS TABLE list has positions; one that returns a table type has none
  assert.equal(typeof node(HDI, 'shop::OpenLines').columns[0].nameStart, 'number');
  const typed = schemaGraph(
    indexOf({
      't.hdbtabletype': ['hdbtabletype', 'TYPE "p::TT" AS TABLE (ID INTEGER)'],
      'f.hdbfunction': ['hdbfunction', 'FUNCTION "p::F" () RETURNS "p::TT" AS BEGIN RETURN SELECT 1 AS ID FROM DUMMY; END'],
      'v.hdbview': ['hdbview', 'VIEW "p::V" AS SELECT * FROM "p::F"()'],
    })
  );
  assert.deepEqual(columns(node(typed, 'p::F')), ['ID INTEGER']);
  assert.equal(node(typed, 'p::F').columns[0].nameStart, undefined);
  // Classic key-value columns: pkcolumns and nullable
  assert.deepEqual(columns(node(XSC, 'sales.data::Sale')), ['ID INTEGER PK NN', 'PRODUCT_ID INTEGER NN', 'QUANTITY INTEGER']);
});

test('graph: one edge per relation, of every kind', () => {
  assert.deepEqual(edgesOf(HDI), [
    'managed-association shop::sales.Header -> shop::sales.Partner',
    'unmanaged-association shop::sales.Header -> shop::sales.Item',
    'view-source shop::sales.HeaderView -> shop::sales.Header',
    'foreign-key legacy::Accounts -> shop::Customers',
    'view-source shop::CatalogTables -> SYS.TABLES',
    'foreign-key shop::Customers -> shop::Regions',
    'view-source shop::LegacySales -> _SYS_BIC.legacy.models/CV_SALES',
    'view-source shop::OpenLineTotals -> shop::OpenLines',
    'view-source shop::OrderReport -> shop::Orders',
    'view-source shop::OrderReport -> shop::Customers',
    'view-source shop::OrderReport -> shop::Rates',
    'foreign-key shop::Orders -> shop::Customers',
    'foreign-key shop::Orders -> stock::Warehouses',
    'unmanaged-association shop::Orders -> shop::Customers',
  ]);
  // XS Classic tables have no foreign key syntax; nothing is inferred from column names
  assert.deepEqual(edgesOf(XSC), [
    'managed-association sales.data::Model.Visit -> sales.data::Model.Shop',
    'view-source sales.data::SalesByProduct -> sales.data::Sale',
    'view-source sales.data::SalesByProduct -> sales.data::Product',
  ]);
});

test('graph: edge labels, columns, cardinality, declaration and tooltips', () => {
  const edge = (kind: string, from: string, to: string) => {
    const f = node(HDI, from).id;
    const t = node(HDI, to).id;
    const e = HDI.edges.find((x) => x.kind === kind && x.from === f && x.to === t);
    assert.ok(e, `${kind} ${from} -> ${to}`);
    return e;
  };
  const fk = edge('foreign-key', 'shop::Orders', 'shop::Customers');
  assert.equal(fk.label, undefined);
  assert.deepEqual([fk.sourceColumns, fk.targetColumns], [['CUSTOMER_ID'], ['ID']]);
  assert.equal(fk.title, 'Foreign key\nshop::Orders (CUSTOMER_ID) → shop::Customers (ID)\nON DELETE CASCADE\nCardinality: 0..* to 1');
  assert.deepEqual(fk.ends, { source: { min: 0, max: '*', text: '0..*' }, target: { min: 1, max: 1, text: '1' } });
  assert.equal(fk.identifying, undefined);
  assert.equal(fk.file, 'mem://hdi/db/src/Orders.hdbtable');

  const constraint = edge('foreign-key', 'shop::Customers', 'shop::Regions');
  assert.equal(constraint.file, 'mem://hdi/db/src/Customers_Region.hdbconstraint');
  assert.equal(constraint.title, 'Foreign key CUSTOMERS_REGION\nshop::Customers (REGION) → shop::Regions (CODE)\nCardinality: 0..* to 0..1');
  const text = fs.readFileSync(path.join(FIXTURES, 'hdi/db/src/Customers_Region.hdbconstraint'), 'utf8');
  assert.match(text.slice(constraint.start, constraint.end), /^CONSTRAINT CUSTOMERS_REGION/);

  const toCustomer = edge('unmanaged-association', 'shop::Orders', 'shop::Customers');
  // the name on the line; the cardinality is at the ends
  assert.equal(toCustomer.label, 'TOCUSTOMER');
  assert.deepEqual(toCustomer.ends, { source: { max: '*', text: '*' }, target: { max: 1, text: '1' } });
  assert.deepEqual(toCustomer.cardinality, { sourceMax: '*', targetMax: 1 });
  assert.equal(toCustomer.title, 'Unmanaged association TOCUSTOMER [*, 1]\nshop::Orders → shop::Customers ON toCustomer.ID = CUSTOMER_ID\nCardinality: * to 1');

  const partner = edge('managed-association', 'shop::sales.Header', 'shop::sales.Partner');
  assert.equal(partner.label, 'partner');
  assert.equal(partner.title, 'Managed association partner [0..1]\nshop::sales.Header (partner.ID) → shop::sales.Partner (ID)\nCardinality: not declared to 0..1');

  const items = edge('unmanaged-association', 'shop::sales.Header', 'shop::sales.Item');
  assert.equal(items.composition, true);
  assert.equal(items.label, 'items');
  assert.equal(items.title, 'Composition items [0..*]\nshop::sales.Header → shop::sales.Item ON items.HEADER_ID = ID\nCardinality: not declared to 0..*');

  const reads = edge('view-source', 'shop::OrderReport', 'shop::Orders');
  assert.equal(reads.label, undefined);
  assert.equal(reads.title, 'shop::OrderReport reads shop::Orders');
  assert.equal(reads.ends, undefined);
});

test('graph: external objects: another container, a constraint table, a synonym, a repository view', () => {
  const warehouses = node(HDI, 'stock::Warehouses');
  assert.deepEqual([warehouses.id, warehouses.label, warehouses.file, warehouses.columns.length], ['external:stock::Warehouses', 'Warehouses', undefined, 0]);
  assert.equal(warehouses.title, 'stock::Warehouses\nnot in the workspace\nThe workspace defines no table or view "stock::Warehouses".');
  assert.equal(node(HDI, 'legacy::Accounts').title, 'legacy::Accounts\nnot in the workspace\nThe workspace defines no table or view legacy::Accounts.');

  const rates = node(HDI, 'shop::Rates');
  assert.equal(rates.id, 'external:mem://hdi/db/src/Rates.hdbsynonym#shop::Rates');
  assert.equal(rates.file, 'mem://hdi/db/src/Rates.hdbsynonym');
  assert.equal(rates.title, 'shop::Rates\nsynonym\nIts target FINANCE.EXCHANGE_RATES is not in the workspace.');

  const bic = node(HDI, '_SYS_BIC.legacy.models/CV_SALES');
  assert.deepEqual([bic.label, bic.schema, bic.detail], ['legacy.models/CV_SALES', '_SYS_BIC', 'repository view']);
});

test('graph: a system view of the platforms is an external system view', () => {
  const index = indexOf('hdi');
  index.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
  const tables = node(schemaGraph(index), 'SYS.TABLES');
  assert.equal(tables.detail, 'system view');
  assert.equal(tables.title, 'SYS.TABLES\nsystem view\nA view of the database catalog.');
});

test('graph: relations through a synonym, to one of several different tables, and of an empty index', () => {
  const g = schemaGraph(
    indexOf({
      'a/T.hdbtable': ['hdbtable', 'COLUMN TABLE "p::T" (ID INTEGER PRIMARY KEY)'],
      'b/T.hdbtable': ['hdbtable', 'COLUMN TABLE "p::T" (ID INTEGER PRIMARY KEY, X INTEGER)'],
      'c/S.hdbsynonym': ['hdbsynonym', '{ "p::S": { "target": { "object": "p::T" } } }'],
      'c/C.hdbtable': ['hdbtable', 'COLUMN TABLE "p::C" (ID INTEGER PRIMARY KEY, T_ID INTEGER REFERENCES "p::T" (ID))'],
      'c/V.hdbview': ['hdbview', 'VIEW "p::V" AS SELECT * FROM "p::S"'],
    })
  );
  assert.deepEqual(edgesOf(g), ['foreign-key p::C -> p::T', 'view-source p::V -> p::T']);
  const [fk, view] = g.edges;
  assert.equal(fk.uncertain, true);
  assert.match(fk.title, /\nSeveral objects of the name have different columns; the line leads to the first\.$/);
  assert.equal(view.title, 'p::V reads p::T\nThrough the synonym S');
  // two tables of one name in two files are two nodes
  assert.deepEqual(names(g).filter((n) => n === 'p::T').length, 2);

  assert.deepEqual(schemaGraph(new SchemaIndex()), { nodes: [], edges: [] });
});

test('graph: the cardinality at both ends of each kind of relation, and identifying relations', () => {
  const g = schemaGraph(
    indexOf({
      'p.hdbtable': ['hdbtable', 'COLUMN TABLE P (ID INTEGER PRIMARY KEY, CODE NVARCHAR(4) UNIQUE)'],
      'c.hdbtable': ['hdbtable', 'COLUMN TABLE C (ID INTEGER PRIMARY KEY, P_OPT INTEGER REFERENCES P, P_REQ INTEGER NOT NULL REFERENCES P, P_ONE INTEGER UNIQUE REFERENCES P)'],
      'l.hdbtable': ['hdbtable', 'COLUMN TABLE L (P_ID INTEGER, POS INTEGER, PRIMARY KEY (P_ID, POS), FOREIGN KEY (P_ID) REFERENCES P)'],
      'x.hdbtable': ['hdbtable', 'COLUMN TABLE X (ID INTEGER PRIMARY KEY, FOREIGN KEY (ID) REFERENCES P)'],
      'a.hdbtable': ['hdbtable', 'COLUMN TABLE A (ID INTEGER) WITH ASSOCIATIONS (JOIN P AS plain ON plain.ID = ID, ONE TO MANY JOIN P AS many ON many.ID = ID)'],
      'v.hdbview': ['hdbview', 'VIEW V AS SELECT * FROM P'],
      'm.hdbcds': [
        'hdbcds',
        'namespace n; context M { entity T { key id : Integer; }; entity S { key id : Integer; dflt : Association to T; req : Association[1..1] to T; key k : Association to T; many : Association[*, 0..*] to T on many.id = id; }; };',
      ],
    })
  );
  const name = new Map(g.nodes.map((n) => [n.id, n.fullName]));
  const lines = g.edges.map((e) => `${name.get(e.from)} ${e.name ?? e.kind}: ${e.ends?.source?.text ?? '-'} / ${e.ends?.target?.text ?? '-'}${e.identifying ? ' identifying' : ''}`);
  assert.deepEqual(lines, [
    // a nullable column may reference no row; a NOT NULL one references one
    'C foreign-key: 0..* / 0..1',
    'C foreign-key: 0..* / 1',
    // the column is a unique key of its table: one row at most per target row
    'C foreign-key: 0..1 / 0..1',
    // the columns are part of the primary key: identifying
    'L foreign-key: 0..* / 1 identifying',
    'X foreign-key: 0..1 / 1 identifying',
    // SQL declares no minimum, and nothing without ONE / MANY
    'A PLAIN: - / -',
    'A MANY: 1 / *',
    'V view-source: - / -',
    // CDS: no brackets is [0..1], a key element is never null
    'n::M.S dflt: - / 0..1',
    'n::M.S req: - / 1',
    'n::M.S k: - / 1 identifying',
    'n::M.S many: * / 0..*',
  ]);
  assert.match(g.edges[4].title, /\nCardinality: 0\.\.1 to 1\nIdentifying: its columns are part of the key\.$/);
  assert.match(g.edges[5].title, /\nCardinality: not declared to not declared$/);
});

test('graph: the cardinality text', () => {
  assert.equal(endText(0, 1), '0..1');
  assert.equal(endText(1, 1), '1');
  assert.equal(endText(undefined, '*'), '*');
  assert.equal(endText(0, '*'), '0..*');
  assert.equal(endText(1, '*'), '1..*');
  assert.equal(cardinalityText({ targetMax: 1 }), '[1]');
  assert.equal(cardinalityText({ targetMin: 0, targetMax: '*' }), '[0..*]');
  assert.equal(cardinalityText({ sourceMax: '*', targetMin: 1, targetMax: 1 }), '[*, 1..1]');
});

test('graph: the folders and the nodes of a file', () => {
  assert.deepEqual(diagramFolders(HDI), ['db', 'db/cds', 'db/sql', 'db/src']);
  assert.deepEqual(
    nodesOfFile(HDI, 'mem://hdi/db/cds/Sales.hdbcds').map((n) => n.label),
    ['sales.Partner', 'sales.Header', 'sales.Item', 'sales.HeaderView']
  );
  // a synonym's external node is no object of its file
  assert.deepEqual(nodesOfFile(HDI, 'mem://hdi/db/src/Rates.hdbsynonym'), []);
});

// ---------------------------------------------------------------------------
// selection (§3)
// ---------------------------------------------------------------------------

const id = (fullName: string): string => node(HDI, fullName).id;
const shown = (d: Diagram): string[] =>
  d.nodes.map((n) => `${n.fullName}${n.focus ? ' focus' : ''}${n.context ? ' context' : ''}${n.hidden ? ` +${n.hidden}` : ''}`);

test('selection: the workspace with every filter at its default', () => {
  const d = selectDiagram(HDI);
  assert.equal(d.nodes.length, HDI.nodes.length);
  assert.equal(d.edges.length, HDI.edges.length);
  assert.ok(d.nodes.every((n) => n.hidden === 0 && !n.context && !n.focus));
});

test('selection: the folder filter takes the folder and below, never a folder that only starts alike', () => {
  const d = selectDiagram(HDI, { folder: 'db/cds' });
  assert.deepEqual(shown(d), ['shop::sales.Partner', 'shop::sales.Header', 'shop::sales.Item', 'shop::sales.HeaderView']);
  assert.equal(d.edges.length, 3);
  assert.deepEqual(names(selectDiagram(HDI, { folder: 'db/cd' })), []);
  assert.equal(selectDiagram(HDI, { folder: 'db/' }).nodes.length, HDI.nodes.length);
});

test('selection: the name filter, with neighbours not shown counted and external neighbours shown', () => {
  const d = selectDiagram(HDI, { name: 'orders' });
  // stock::Warehouses comes with shop::Orders; shop::Customers and the view are hidden neighbours
  assert.deepEqual(shown(d), ['shop::Orders +2', 'stock::Warehouses']);
  assert.deepEqual(edgesOf(d), ['foreign-key shop::Orders -> stock::Warehouses']);
});

test('selection: kind and relation filters', () => {
  const tables = selectDiagram(HDI, { kinds: ['table'] });
  assert.ok(tables.nodes.every((n) => n.kind === 'table'));
  assert.ok(tables.edges.every((e) => e.kind !== 'view-source'));
  assert.ok(!names(tables).includes('stock::Warehouses'));

  const keys = selectDiagram(HDI, { relations: ['foreign-key'] });
  assert.deepEqual(
    [...new Set(keys.edges.map((e) => e.kind))],
    ['foreign-key']
  );
  // without view sources the repository view is nobody's neighbour
  assert.ok(!names(keys).includes('_SYS_BIC.legacy.models/CV_SALES'));
});

test('selection: focus shows the object and its neighbours, whatever the folder and name filters say', () => {
  const d = selectDiagram(HDI, { focus: [id('shop::Orders')], folder: 'db/cds', name: 'zzz' });
  // the external neighbours of the neighbours come too; shop::Regions is the one hidden neighbour
  assert.deepEqual(shown(d), ['shop::Customers +1', 'shop::OrderReport', 'shop::Orders focus', 'legacy::Accounts', 'shop::Rates', 'stock::Warehouses']);
  assert.deepEqual(edgesOf(d), [
    'foreign-key legacy::Accounts -> shop::Customers',
    'view-source shop::OrderReport -> shop::Orders',
    'view-source shop::OrderReport -> shop::Customers',
    'view-source shop::OrderReport -> shop::Rates',
    'foreign-key shop::Orders -> shop::Customers',
    'foreign-key shop::Orders -> stock::Warehouses',
    'unmanaged-association shop::Orders -> shop::Customers',
  ]);
  // an unknown focus shows nothing
  assert.deepEqual(selectDiagram(HDI, { focus: ['nothing'] }).nodes, []);
});

test('selection: expansion, step by step, also of a node an expansion brought in', () => {
  const focus = [id('shop::Orders')];
  const once = selectDiagram(HDI, { focus, expanded: [id('shop::Customers')] });
  assert.deepEqual(shown(once), [
    'shop::Customers',
    'shop::OrderReport',
    'shop::Orders focus',
    'shop::Regions',
    'legacy::Accounts',
    'shop::Rates',
    'stock::Warehouses',
  ]);
  // a chain A -> B -> C -> D: C is expanded before B brings it in, and still shows D
  const chain = schemaGraph(
    indexOf({
      'a.hdbtable': ['hdbtable', 'COLUMN TABLE A (ID INTEGER, B_ID INTEGER REFERENCES B)'],
      'b.hdbtable': ['hdbtable', 'COLUMN TABLE B (ID INTEGER PRIMARY KEY, C_ID INTEGER REFERENCES C)'],
      'c.hdbtable': ['hdbtable', 'COLUMN TABLE C (ID INTEGER PRIMARY KEY, D_ID INTEGER REFERENCES D)'],
      'd.hdbtable': ['hdbtable', 'COLUMN TABLE D (ID INTEGER PRIMARY KEY)'],
    })
  );
  const at = (name: string): string => node(chain, name).id;
  assert.deepEqual(shown(selectDiagram(chain, { focus: [at('A')] })), ['A focus', 'B +1']);
  assert.deepEqual(shown(selectDiagram(chain, { focus: [at('A')], expanded: [at('C'), at('B')] })), ['A focus', 'B', 'C', 'D']);
  // an expanded node that is not shown adds nothing
  assert.deepEqual(shown(selectDiagram(chain, { focus: [at('A')], expanded: [at('C')] })), ['A focus', 'B +1']);
});

test('selection: an expansion in the workspace scope marks the neighbours outside the filter as context', () => {
  const d = selectDiagram(HDI, { name: 'orders', expanded: [id('shop::Orders')] });
  assert.deepEqual(shown(d), ['shop::Customers context +1', 'shop::OrderReport context', 'shop::Orders', 'legacy::Accounts', 'shop::Rates', 'stock::Warehouses']);
  // an expanded node that the filter no longer shows adds nothing
  assert.deepEqual(names(selectDiagram(HDI, { name: 'regions', expanded: [id('shop::Orders')] })), ['shop::Regions']);
});

test('selection: the limit counts objects, not external nodes', () => {
  assert.deepEqual(selectDiagram(HDI, {}, 5), { nodes: [], edges: [], tooMany: { count: 14, limit: 5 } });
  const d = selectDiagram(HDI, { name: 'orders' }, 1);
  assert.equal(d.tooMany, undefined);
  assert.deepEqual(names(d), ['shop::Orders', 'stock::Warehouses']);
});

// ---------------------------------------------------------------------------
// layout (§4.2)
// ---------------------------------------------------------------------------

/** The layered engine of `@mermaid-js/core`, an ES module. */
const engine = async (): Promise<LayeredEngine> => (await import('@mermaid-js/core/layout')).layered as unknown as LayeredEngine;

/** The layout input of a diagram, with box sizes from the texts' lengths. */
function layoutInput(d: Diagram, routing?: LayoutInput['routing']): LayoutInput {
  return {
    seq: 7,
    ...(routing ? { routing } : {}),
    nodes: d.nodes.map((n) => ({ id: n.id, width: 160 + n.label.length * 4, height: 42 + n.columns.length * 18 })),
    edges: d.edges.map((e) => ({ id: e.id, from: e.from, to: e.to, width: e.label ? 60 : 0, height: e.label ? 16 : 0 })),
  };
}

/** Every box inside the drawing and apart from the others, and every line routed, labelled where it has a label. */
function assertPlaced(d: Diagram, input: LayoutInput, result: LayoutResult): void {
  assert.equal(result.seq, input.seq);
  assert.ok(result.width > 0 && result.height > 0);
  const boxes = input.nodes.map((n) => {
    const p = result.nodes[n.id];
    return { id: n.id, left: p.x - n.width / 2, right: p.x + n.width / 2, top: p.y - n.height / 2, bottom: p.y + n.height / 2 };
  });
  for (const a of boxes) {
    assert.ok(a.left >= 0 && a.top >= 0 && a.right <= result.width && a.bottom <= result.height, `${a.id} inside`);
    for (const b of boxes) {
      if (a === b) continue;
      const overlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      assert.ok(!overlap, `${a.id} overlaps ${b.id}`);
    }
  }
  for (const e of d.edges) {
    const route = result.edges[e.id];
    assert.ok(route && route.points.length >= 2, e.id);
    assert.equal(route.label !== undefined, e.label !== undefined, e.id);
  }
}

test('layout: the layered engine places every box apart, a relation\'s source left of its target, and routes every line', async () => {
  const d = selectDiagram(HDI);
  const input = layoutInput(d);
  const result = computeLayout(await engine(), input);
  assertPlaced(d, input, result);
  for (const e of d.edges) if (e.from !== e.to) assert.ok(result.nodes[e.from].x < result.nodes[e.to].x, `${e.id} left to right`);
});

test('layout: a self-reference, two relations between the same objects, and each routing', async () => {
  const g = schemaGraph(
    indexOf({
      'e.hdbtable': [
        'hdbtable',
        'COLUMN TABLE E (ID INTEGER PRIMARY KEY, BOSS INTEGER REFERENCES E (ID), D INTEGER REFERENCES D, D2 INTEGER REFERENCES D) WITH ASSOCIATIONS (JOIN E AS manager ON manager.ID = BOSS)',
      ],
      'd.hdbtable': ['hdbtable', 'COLUMN TABLE D (ID INTEGER PRIMARY KEY)'],
    })
  );
  const d = selectDiagram(g);
  assert.deepEqual(edgesOf(d), ['foreign-key E -> E', 'foreign-key E -> D', 'foreign-key E -> D', 'unmanaged-association E -> E']);
  const run = await engine();
  for (const routing of ['curved', 'stepped', 'straight'] as const) {
    const input = layoutInput(d, routing);
    const result = computeLayout(run, input);
    assertPlaced(d, input, result);
    // two relations between the same objects take two routes
    const [, toD, toD2] = d.edges;
    assert.notDeepEqual(result.edges[toD.id].points, result.edges[toD2.id].points, routing);
    if (routing === 'stepped') {
      for (const e of d.edges) {
        const p = result.edges[e.id].points;
        for (let i = 1; i < p.length; i++) assert.ok(Math.abs(p[i].x - p[i - 1].x) < 0.5 || Math.abs(p[i].y - p[i - 1].y) < 0.5, `${e.id} square`);
      }
    }
  }
});

test('layout: texts at both ends sit outside the boxes, beside their end of the line', async () => {
  const d = selectDiagram(HDI, { relations: ['foreign-key', 'managed-association', 'unmanaged-association'] });
  const base = layoutInput(d, 'stepped');
  const input: LayoutInput = {
    ...base,
    edges: base.edges.map((e) => {
      const ends = d.edges.find((x) => x.id === e.id)!.ends;
      return {
        ...e,
        ...(ends?.source ? { startLabel: { width: 30, height: 14 } } : {}),
        ...(ends?.target ? { endLabel: { width: 30, height: 14 } } : {}),
      };
    }),
  };
  const result = computeLayout(await engine(), input);
  assertPlaced(d, input, result);
  for (const e of input.edges) {
    const route = result.edges[e.id];
    for (const [size, at, end] of [[e.startLabel, route.startLabel, route.points[0]], [e.endLabel, route.endLabel, route.points[route.points.length - 1]]] as const) {
      assert.equal(at !== undefined, size !== undefined, e.id);
      if (!at) continue;
      assert.ok(Math.hypot(at.x - end.x, at.y - end.y) < 60, `${e.id}: beside its end`);
      for (const n of input.nodes) {
        const c = result.nodes[n.id];
        const inside = Math.abs(at.x - c.x) < n.width / 2 && Math.abs(at.y - c.y) < n.height / 2;
        assert.ok(!inside, `${e.id}: label inside ${n.id}`);
      }
    }
  }
  // marks at both ends take room at the source end too
  const heads = computeLayout(await engine(), { ...base, headRoom: 22, edges: base.edges.map((e) => ({ ...e, bothHeads: true as const })) });
  assertPlaced(d, base, heads);
});

/** The engine's own metrics, which `endRoom` changes. */
const metrics = async (): Promise<EngineMetrics> => (await import('@mermaid-js/core/layout')).pxProfile.engine as unknown as EngineMetrics;

/** The diagram of both fixture projects, as one folder shows them. */
const BOTH = selectDiagram(schemaGraph(indexOf('xsc', indexOf('hdi'))));

/** The texts at both ends of the foreign keys and associations, with their sizes. */
function withEndTexts(d: Diagram, input: LayoutInput): LayoutInput {
  return {
    ...input,
    edges: input.edges.map((e) => {
      const ends = d.edges.find((x) => x.id === e.id)!.ends;
      return {
        ...e,
        ...(ends?.source ? { startLabel: { width: ends.source.text.length * 6.4 + 6, height: 14 } } : {}),
        ...(ends?.target ? { endLabel: { width: ends.target.text.length * 6.4 + 6, height: 14 } } : {}),
      };
    }),
  };
}

/** Whether the segment touches the box, sampled. */
const touches = (a: Point, b: Point, r: { x0: number; x1: number; y0: number; y1: number }): boolean => {
  for (let k = 0; k <= 40; k++) {
    const x = a.x + ((b.x - a.x) * k) / 40;
    const y = a.y + ((b.y - a.y) * k) / 40;
    if (x > r.x0 && x < r.x1 && y > r.y0 && y < r.y1) return true;
  }
  return false;
};

test('layout: the end texts touch no line, no box and no other text, with each routing', async () => {
  const run = await engine();
  const base = await metrics();
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = { ...withEndTexts(BOTH, layoutInput(BOTH, routing)), endRoom: { portPitch: 24, trackMargin: 34 } };
    const result = computeLayout(run, input, base);
    const texts: { id: string; r: { x0: number; x1: number; y0: number; y1: number } }[] = [];
    for (const e of input.edges) {
      for (const [size, at] of [[e.startLabel, result.edges[e.id].startLabel], [e.endLabel, result.edges[e.id].endLabel]] as const) {
        if (size && at) texts.push({ id: e.id, r: { x0: at.x - size.width / 2, x1: at.x + size.width / 2, y0: at.y - size.height / 2, y1: at.y + size.height / 2 } });
      }
    }
    assert.equal(texts.length, input.edges.reduce((n, e) => n + (e.startLabel ? 1 : 0) + (e.endLabel ? 1 : 0), 0));
    for (const t of texts) {
      for (const e of input.edges) {
        const p = result.edges[e.id].points;
        for (let i = 1; i < p.length; i++) assert.ok(!touches(p[i - 1], p[i], t.r), `${routing}: a text of ${t.id} on the line ${e.id}`);
      }
      for (const n of input.nodes) {
        const c = result.nodes[n.id];
        assert.ok(!(t.r.x0 < c.x + n.width / 2 && c.x - n.width / 2 < t.r.x1 && t.r.y0 < c.y + n.height / 2 && c.y - n.height / 2 < t.r.y1), `${routing}: a text of ${t.id} on ${n.id}`);
      }
      for (const o of texts) {
        if (o === t) continue;
        assert.ok(!(t.r.x0 < o.r.x1 && o.r.x0 < t.r.x1 && t.r.y0 < o.r.y1 && o.r.y0 < t.r.y1), `${routing}: two texts of ${t.id} and ${o.id}`);
      }
    }
  }
});

test('layout: the end room spreads the ends on a side, and a stepped line keeps no small step next to a box', async () => {
  const run = await engine();
  const base = await metrics();
  const customers = node(BOTH, 'shop::Customers').id;
  const input = { ...layoutInput(BOTH, 'stepped'), endRoom: { portPitch: 24, trackMargin: 34 } };
  const result = computeLayout(run, input, base);
  // the ends on the left side of Customers
  const c = result.nodes[customers];
  const size = input.nodes.find((n) => n.id === customers)!;
  const left = input.edges
    .flatMap((e) => {
      const p = result.edges[e.id].points;
      return [...(e.from === customers ? [p[0]] : []), ...(e.to === customers ? [p[p.length - 1]] : [])];
    })
    .filter((p) => Math.abs(p.x - (c.x - size.width / 2)) < 0.5)
    .map((p) => p.y)
    .sort((a, b) => a - b);
  assert.ok(left.length >= 3, 'lines meet the left side of Customers');
  for (let i = 1; i < left.length; i++) assert.ok(left[i] - left[i - 1] >= 24 - 0.5, `ends ${left[i - 1]} and ${left[i]} apart`);
  // no step of up to 10 pixels right after an end, and every end on the side of its box, clear of the corners
  for (const e of input.edges) {
    const p = result.edges[e.id].points;
    for (const [q, id] of [[p, e.from], [[...p].reverse(), e.to]] as const) {
      if (q.length >= 4) {
        const flat = (a: Point, b: Point, k: 'x' | 'y'): boolean => Math.abs(a[k] - b[k]) < 0.5;
        const step = Math.abs(q[2].y - q[1].y);
        assert.ok(!(flat(q[0], q[1], 'y') && flat(q[1], q[2], 'x') && flat(q[2], q[3], 'y') && step >= 0.5 && step <= 10), `${e.id}: a step of ${step}`);
      }
      const n = input.nodes.find((x) => x.id === id)!;
      const at = result.nodes[id];
      if (e.from !== e.to) assert.ok(Math.abs(q[0].y - at.y) <= n.height / 2 - 12 + 0.5 || Math.abs(q[0].x - at.x) < n.width / 2 - 0.5, `${e.id}: the end on ${id} clear of its corners`);
    }
  }
});

test('layout: the shipped bundle carries the engine\'s license and lays a diagram out on its own', () => {
  const text = fs.readFileSync(path.join(REPO_ROOT, LAYOUT_PATH), 'utf8');
  assert.match(text, /^\/\*!\n \* The layered layout engine of @mermaid-js\/core 13\.0\.0\.\n \*\n \* The MIT License \(MIT\)\n \*\n \* Copyright \(c\) /);
  assert.doesNotMatch(text, /\brequire\(|^\s*(?:import|export)\s/m);
  // a classic script: run it in a context of its own, as the worker does
  const context: { databaseDiagramLayout?: LayoutModule } = {};
  vm.runInNewContext(text, context);
  const d = selectDiagram(HDI);
  const input = layoutInput(d);
  assertPlaced(d, input, context.databaseDiagramLayout!.layout(input));
});

test('webview: the page has a strict CSP, loads its scripts in order with the nonce, and ships what it loads', () => {
  const loaded: string[] = [];
  const html = diagramPage({
    cspSource: 'https://ext.example',
    nonce: 'N0NCE',
    resource: (p) => {
      loaded.push(p);
      return `https://ext.example/${p}`;
    },
  });
  const csp = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
  assert.equal(
    csp,
    "default-src 'none'; style-src https://ext.example; font-src https://ext.example; img-src https://ext.example data:; script-src 'nonce-N0NCE'; connect-src https://ext.example; worker-src blob:;"
  );
  const scripts = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
  assert.deepEqual(scripts, [
    ' nonce="N0NCE"',
    ` nonce="N0NCE" src="https://ext.example/${LAYOUT_PATH}"`,
    ' nonce="N0NCE" src="https://ext.example/out/src/diagram/webview/diagram-view.js"',
  ]);
  assert.match(html, /<body data-layout="https:\/\/ext\.example\/out\/src\/diagram\/webview\/layout-bundle\.js">/);
  // the line style of the toolbar
  assert.match(html, /<select id="lines" aria-label="Lines"><option value="stepped">Stepped<\/option><option value="curved">Curved<\/option><option value="straight">Straight<\/option><\/select>/);
  assert.match(html, /<select id="cardinality" aria-label="Cardinality"><option value="symbols">Symbols<\/option><option value="text">Text<\/option><\/select>/);
  // View and Arrange, View first; Auto Layout says what it drops
  assert.match(html, /<button id="mode-view" class="mode" aria-pressed="true"[^>]*>View<\/button>\s*<button id="mode-arrange" class="mode" aria-pressed="false"[^>]*>Arrange<\/button>/);
  assert.match(html, /<button id="auto-layout" title="[^"]*positions you gave the boxes are dropped; Undo brings them back[^"]*">Auto Layout<\/button>/);
  // a checkbox per node and relation kind
  for (const kind of ['table', 'view', 'tableType', 'function', 'external', 'foreign-key', 'managed-association', 'unmanaged-association', 'view-source']) {
    assert.match(html, new RegExp(`<input type="checkbox" value="${kind}" checked>`));
  }
  // every file the page loads exists, and the package allow list ships it
  const allow = fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/);
  for (const p of new Set(loaded)) {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, p)), p);
    const shipped = p.startsWith('out/src/') ? '!out/src/**/*.js' : p.startsWith('resources/') ? '!resources/**' : `!${p}`;
    assert.ok(allow.includes(shipped), `${p} is not in .vscodeignore`);
  }
});

test('webview: the compiled scripts load no module', () => {
  for (const file of ['out/src/diagram/webview/diagram-view.js']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    assert.doesNotMatch(text, /\brequire\(/, file);
  }
});

// ---------------------------------------------------------------------------
// Mermaid (§5.2)
// ---------------------------------------------------------------------------

test('Mermaid: the text of a small diagram', () => {
  const d = selectDiagram(HDI, { focus: [id('shop::Orders')], relations: ['foreign-key', 'unmanaged-association'] });
  assert.equal(
    diagramToMermaid(d),
    [
      'erDiagram',
      '    shop__Customers["shop::Customers"] {',
      '        INTEGER ID PK',
      '        NVARCHAR(100) NAME "NOT NULL"',
      '        NVARCHAR(4) REGION FK',
      '    }',
      '    shop__Orders["shop::Orders"] {',
      '        BIGINT ID PK',
      '        INTEGER CUSTOMER_ID FK "NOT NULL"',
      '        NVARCHAR(10) WAREHOUSE FK',
      '        DECIMAL(15_2) AMOUNT "DECIMAL(15, 2)"',
      '    }',
      '    legacy__Accounts["legacy::Accounts"]',
      '    stock__Warehouses["stock::Warehouses"]',
      // a foreign key that is not identifying is dashed
      '    legacy__Accounts }o..o| shop__Customers : "ACCOUNTS_CUSTOMER"',
      '    shop__Orders }o..|| shop__Customers : "foreign key"',
      '    shop__Orders }o..o| stock__Warehouses : "ORDERS_WAREHOUSE"',
      '    shop__Orders }o..o| shop__Customers : "TOCUSTOMER"',
      '',
    ].join('\n')
  );
  assert.equal(diagramToMermaid({ nodes: [], edges: [] }), 'erDiagram\n');
});

test('Mermaid: ids, aliases and names that Mermaid does not read as they are', () => {
  const text = diagramToMermaid(selectDiagram(HDI));
  assert.match(text, /^ {4}E_SYS_BIC_legacy_models_CV_SALES\["_SYS_BIC\.legacy\.models\/CV_SALES"\]$/m);
  assert.match(text, /^ {4}IMPORT_BUFFER \{$/m);
  assert.match(text, /^ {8}Integer partner_ID FK "partner\.ID"$/m);
  assert.match(text, /^ {8}unknown RATE$/m);

  const g = schemaGraph(
    indexOf({
      'a/T.hdbtable': ['hdbtable', 'COLUMN TABLE "1st" ("a b" INTEGER PRIMARY KEY, "say ""hi""" NVARCHAR(10) NOT NULL)'],
      'b/T.hdbtable': ['hdbtable', 'COLUMN TABLE "1st" (X INTEGER)'],
      'c/T.hdbtable': ['hdbtable', 'COLUMN TABLE "1-st" (X INTEGER)'],
    })
  );
  assert.equal(
    diagramToMermaid(selectDiagram(g)),
    [
      'erDiagram',
      '    E_1st["1st"] {',
      `        INTEGER a_b PK "a b"`,
      `        NVARCHAR(10) say__hi_ "say 'hi'; NOT NULL"`,
      '    }',
      '    E_1st_2["1st"] {',
      '        INTEGER X',
      '    }',
      '    E_1_st["1-st"] {',
      '        INTEGER X',
      '    }',
      '',
    ].join('\n')
  );
});

test('Mermaid: the ends and lines of each relation kind', () => {
  const g = schemaGraph(
    indexOf({
      'm.hdbcds': [
        'hdbcds',
        `namespace n; context M {
          entity A { key id : Integer; };
          entity B { key id : Integer;
            one : Association[1] to A;
            many : Association[0..*] to A;
            req : Association[1..*] to A;
            exactly : Association[*, 1..1] to A;
            plain : Association to A;
            parts : Composition[*] to A on parts.id = id; };
          view V as select from B { id };
        };`,
      ],
      'k.hdbtable': ['hdbtable', 'COLUMN TABLE K (ID INTEGER PRIMARY KEY, A INTEGER REFERENCES L, B INTEGER NOT NULL REFERENCES L) WITH ASSOCIATIONS (JOIN L ON L.ID = A)'],
      'l.hdbtable': ['hdbtable', 'COLUMN TABLE L (ID INTEGER PRIMARY KEY)'],
    })
  );
  const relationships = diagramToMermaid(selectDiagram(g))
    .split('\n')
    .filter((l) => / : "/.test(l))
    .map((l) => l.trim());
  assert.deepEqual(relationships, [
    'n__M_B }o..o| n__M_A : "one"',
    'n__M_B }o..o{ n__M_A : "many"',
    'n__M_B }o..|{ n__M_A : "req"',
    'n__M_B }o..|| n__M_A : "exactly"',
    'n__M_B }o..o| n__M_A : "plain"',
    'n__M_B }o--o{ n__M_A : "parts"',
    'n__M_V }o..o{ n__M_B : "reads"',
    'K }o..o| L : "foreign key"',
    'K }o..|| L : "foreign key"',
    'K }o..o{ L : "L"',
  ]);
  // a source maximum of one; ONE TO ONE gives no minimum
  const one = schemaGraph(indexOf({ 'k.hdbtable': ['hdbtable', 'COLUMN TABLE K (ID INTEGER) WITH ASSOCIATIONS (ONE TO ONE JOIN K AS self ON self.ID = ID)'] }));
  assert.match(diagramToMermaid(selectDiagram(one)), /^ {4}K \|o\.\.o\| K : "SELF"$/m);
  // an identifying foreign key is solid; a key of the source makes it one to one
  const keyed = schemaGraph(
    indexOf({
      'p.hdbtable': ['hdbtable', 'COLUMN TABLE P (ID INTEGER PRIMARY KEY)'],
      'x.hdbtable': ['hdbtable', 'COLUMN TABLE X (ID INTEGER PRIMARY KEY, FOREIGN KEY (ID) REFERENCES P)'],
    })
  );
  assert.match(diagramToMermaid(selectDiagram(keyed)), /^ {4}X \|o--\|\| P : "foreign key"$/m);
});
