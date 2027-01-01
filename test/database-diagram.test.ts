/**
 * The database diagram without VS Code: the graph of the workspace schema index, the part a diagram shows, its
 * layout and its Mermaid text, on the projects of test/fixtures/database-diagram/.
 * Spec: docs/specs/diagnostics/database-diagram.md §2, §3, §4.2, §4.8, §5, §9.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS, type TargetPlatforms } from '../src/analyzer/target-platforms';
import { systemViewReader } from '../src/sql/object-intellisense';
import {
  cardinalityText,
  diagramFolders,
  diagramToMermaid,
  endText,
  exportFormat,
  kindsForFocus,
  NODE_KINDS,
  nodesOfFile,
  pngSize,
  PNG_MAX_PIXELS,
  PNG_MAX_SIDE,
  schemaGraph,
  selectDiagram,
  type Diagram,
  type DiagramNode,
  type SchemaGraph,
} from '../src/diagram/database-diagram';
import { lineColumns, type LineColumns } from '../src/diagram/line-columns';
import { routineColumns } from '../src/sql/routine-columns';
import * as vm from 'node:vm';
import { ANCHOR_MARGIN, anchoredView, columnPort, computeLayout, type BoxRows, type EngineGraph, type EngineMetrics, type Frame, type LayeredEngine, type LayoutInput, type LayoutModule, type LayoutResult, type MarkPlace, type Point, type Routing } from '../src/diagram/layout';
import { CODICONS_PATH, DIAGRAM_ICON, LAYOUT_PATH, diagramPage } from '../src/diagram/page';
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
    // the code comes after the data model
    'reads shop::OpenLines -> shop::Orders',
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

/** The graph of `files` with the system views of `platforms` (§2.6), as the index of VS Code has them. */
const withSystemViews = (
  files: string | Record<string, [string, string]>,
  platforms: TargetPlatforms = ALL_PLATFORMS,
  mode: 'all' | 'qualified' = 'all'
): SchemaGraph => {
  const index = indexOf(files);
  index.useSystemViews(systemViewReader(platforms, mode));
  return schemaGraph(index);
};

/** Views that read the system view `SYS.ADAPTERS` by every name it has, and views of other catalog objects. */
const READERS: Record<string, [string, string]> = {
  'v/Schema.hdbview': ['hdbview', 'VIEW "p::BySchema" AS SELECT * FROM SYS.ADAPTERS'],
  'v/Bare.hdbview': ['hdbview', 'VIEW "p::Bare" AS SELECT ADAPTER_NAME FROM ADAPTERS'],
  'v/Public.hdbview': ['hdbview', 'VIEW "p::ByPublic" AS SELECT * FROM PUBLIC.ADAPTERS'],
  'v/Adapters.hdbsynonym': ['hdbsynonym', '{ "p::Adapters": { "target": { "object": "ADAPTERS", "schema": "SYS" } } }'],
  'v/Synonym.hdbview': ['hdbview', 'VIEW "p::BySynonym" AS SELECT * FROM "p::Adapters"'],
  'v/NoColumns.hdbview': ['hdbview', 'VIEW "p::NoColumns" AS SELECT * FROM SYS.COLUMNS'],
  'v/CloudOnly.hdbview': ['hdbview', 'VIEW "p::CloudOnly" AS SELECT * FROM SYS.M_SYSTEM_STATISTICS'],
  'v/Repository.hdbview': ['hdbview', 'VIEW "p::Repository" AS SELECT * FROM "_SYS_BIC"."pkg/CV_ADAPTERS"'],
};

test('graph: a system view of the platforms is a system view node with its columns', () => {
  const tables = node(withSystemViews('hdi'), 'SYS.TABLES');
  assert.equal(tables.kind, 'systemView');
  assert.equal(tables.id, 'system:SYS.TABLES');
  assert.deepEqual([tables.label, tables.schema, tables.detail], ['TABLES', 'SYS', 'system view']);
  assert.equal(tables.columnsComplete, true);
  assert.ok(tables.columns.length > 20);
  assert.deepEqual(tables.columns.slice(0, 2), [
    { name: 'SCHEMA_NAME', type: 'NVARCHAR(256)' },
    { name: 'TABLE_NAME', type: 'NVARCHAR(256)' },
  ]);
  assert.equal(tables.title, `SYS.TABLES\nsystem view\n${tables.columns.length} columns\nA view of the database catalog.`);
  assert.equal(tables.file, undefined);
  // without the catalog lookup of the index the name is an object outside the workspace
  assert.equal(node(HDI, 'SYS.TABLES').kind, 'external');
});

test('graph: one system view node for every name of the view: schema, bare, PUBLIC and a synonym', () => {
  const g = withSystemViews(READERS);
  assert.deepEqual(edgesOf(g).slice(0, 4), [
    'view-source p::BySchema -> SYS.ADAPTERS',
    'view-source p::Bare -> SYS.ADAPTERS',
    'view-source p::ByPublic -> SYS.ADAPTERS',
    'view-source p::BySynonym -> SYS.ADAPTERS',
  ]);
  assert.equal(g.nodes.filter((n) => n.kind === 'systemView' && n.label === 'ADAPTERS').length, 1);
  // the synonym is no node: the line names it
  assert.ok(!names(g).includes('p::Adapters'));
  const bySynonym = g.edges.find((e) => e.from === node(g, 'p::BySynonym').id)!;
  assert.equal(bySynonym.title, 'p::BySynonym reads SYS.ADAPTERS\nThrough the synonym Adapters');
  // all platforms: the Platform list, then what only SAP HANA Cloud has
  assert.deepEqual(columns(node(g, 'SYS.ADAPTERS')), [
    'ADAPTER_NAME NVARCHAR(64)',
    'PROPERTIES NVARCHAR(1000)',
    'CONFIGURATION NCLOB',
    'IS_SYSTEM_ADAPTER VARCHAR(5)',
    'IS_ESS_DEFINITION_SUPPORTED VARCHAR(5)',
    'OWNER_NAME NVARCHAR(256)',
    'HAS_OBJECT_PRIVILEGE NVARCHAR(5)',
  ]);
  // _SYS_BIC stays a repository view, outside the workspace
  const repository = node(g, '_SYS_BIC.pkg/CV_ADAPTERS');
  assert.deepEqual([repository.kind, repository.detail], ['external', 'repository view']);
});

test('graph: the columns of a system view follow the target platform set', () => {
  const hdi = withSystemViews(READERS, ['hdi']);
  const cloud = withSystemViews(READERS, ['cloud']);
  assert.deepEqual(columns(node(hdi, 'SYS.ADAPTERS')), [
    'ADAPTER_NAME NVARCHAR(64)',
    'PROPERTIES NVARCHAR(1000)',
    'CONFIGURATION NCLOB',
    'IS_SYSTEM_ADAPTER VARCHAR(5)',
    'IS_ESS_DEFINITION_SUPPORTED VARCHAR(5)',
  ]);
  assert.equal(node(cloud, 'SYS.ADAPTERS').columns.length, 7);
  assert.equal(node(cloud, 'SYS.ADAPTERS').columns[3].type, 'NVARCHAR(5)');
  // a view that only SAP HANA Cloud has: its columns are not known for XS Classic and HDI
  const onlyCloud = node(hdi, 'SYS.M_SYSTEM_STATISTICS');
  assert.deepEqual([onlyCloud.kind, onlyCloud.columns.length, onlyCloud.columnsComplete], ['systemView', 0, false]);
  assert.match(onlyCloud.title, /\nThe columns are not known\.\n/);
  assert.equal(node(cloud, 'SYS.M_SYSTEM_STATISTICS').columns.length, 5);
});

test('graph: a system view that the catalog lists without columns, a bare name in qualified mode, a workspace object first', () => {
  const g = withSystemViews(READERS);
  const noColumns = node(g, 'SYS.COLUMNS');
  assert.deepEqual([noColumns.kind, noColumns.columns, noColumns.columnsComplete], ['systemView', [], false]);
  assert.equal(noColumns.title, 'SYS.COLUMNS\nsystem view\nThe columns are not known.\nA view of the database catalog.');
  // hanasql.sql.systemObjects = qualified: a bare name names no system view
  const qualified = withSystemViews(READERS, ALL_PLATFORMS, 'qualified');
  assert.deepEqual(edgesOf(qualified).slice(0, 2), ['view-source p::BySchema -> SYS.ADAPTERS', 'view-source p::Bare -> ADAPTERS']);
  assert.equal(node(qualified, 'ADAPTERS').kind, 'external');
  // a table of the workspace that has the name comes first
  const own = withSystemViews({ ...READERS, 'v/A.hdbtable': ['hdbtable', 'COLUMN TABLE ADAPTERS (ID INTEGER)'] });
  assert.ok(edgesOf(own).includes('view-source p::Bare -> ADAPTERS'));
  assert.equal(node(own, 'ADAPTERS').kind, 'table');
});

test('graph: a star join has one line per name of a dimension view, also one through a synonym and one to an external view', () => {
  const view = (id: string, uris: readonly string[]): [string, string] => [
    'hdbcalculationview',
    `<Calculation:scenario id="${id}"><dataSources><DataSource id="F"><resourceUri>p::F</resourceUri></DataSource></dataSources><logicalModel id="F"><sharedDimensions>${uris.map((uri) => `<logicalJoin associatedObjectUri="${uri}"><properties joinType="leftOuter" cardinality="CN_1"/></logicalJoin>`).join('')}</sharedDimensions></logicalModel></Calculation:scenario>`,
  ];
  const files = {
    'CV.hdbcalculationview': view('p::CV', ['p::D', 'p::D', 'p::S', '/q/calculationviews/D']),
    'D.hdbcalculationview': view('p::D', []),
    'F.hdbtable': ['hdbtable', 'COLUMN TABLE "p::F" (ID INTEGER)'] as [string, string],
    'S.hdbsynonym': ['hdbsynonym', '{ "p::S": { "target": { "object": "p::D" } } }'] as [string, string],
  };
  const g = schemaGraph(indexOf(files));
  const edges = g.edges.filter((e) => e.file.endsWith('/CV.hdbcalculationview'));
  assert.deepEqual(edgesOf({ ...g, edges }), ['view-source p::CV -> p::F', 'view-source p::CV -> p::D', 'view-source p::CV -> p::D', 'view-source p::CV -> _SYS_BIC.q/D']);
  assert.deepEqual(edges.map((e) => e.title), ['p::CV reads p::F', 'p::CV reads p::D', 'p::CV reads p::D\nThrough the synonym S', 'p::CV reads _SYS_BIC.q/D']);
  assert.deepEqual(edges.slice(1).map((e) => files['CV.hdbcalculationview'][1].slice(e.start, e.end).match(/^<logicalJoin associatedObjectUri="(.*?)".*<\/logicalJoin>$/)?.[1]), ['p::D', 'p::S', '/q/calculationviews/D']);
  assert.ok(edges.every((e) => e.ends === undefined && e.cardinality === undefined && e.sourceColumns === undefined));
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

  assert.deepEqual(schemaGraph(new SchemaIndex()), { nodes: [], edges: [], usedNames: new Map() });
});

test('graph: the cardinality at both ends of each kind of relation, and identifying relations', () => {
  const g = schemaGraph(
    indexOf({
      'p.hdbtable': ['hdbtable', 'COLUMN TABLE P (ID INTEGER PRIMARY KEY, CODE NVARCHAR(4) UNIQUE)'],
      'c.hdbtable': ['hdbtable', 'COLUMN TABLE C (ID INTEGER PRIMARY KEY, P_OPT INTEGER REFERENCES P, P_REQ INTEGER NOT NULL REFERENCES P, P_ONE INTEGER UNIQUE REFERENCES P)'],
      'l.hdbtable': ['hdbtable', 'COLUMN TABLE L (P_ID INTEGER, POS INTEGER, PRIMARY KEY (P_ID, POS), FOREIGN KEY (P_ID) REFERENCES P)'],
      'x.hdbtable': ['hdbtable', 'COLUMN TABLE X (ID INTEGER PRIMARY KEY, FOREIGN KEY (ID) REFERENCES P)'],
      'a.hdbtable': ['hdbtable', 'COLUMN TABLE A (ID INTEGER) WITH ASSOCIATIONS (JOIN P AS plain ON plain.ID = ID, ONE TO MANY JOIN P AS many ON many.ID = ID, MANY TO ONE JOIN P AS single ON single.ID = ID)'],
      'v.hdbview': ['hdbview', 'VIEW V AS SELECT * FROM P WITH ASSOCIATIONS (JOIN P AS plain ON plain.ID = ID, MANY TO MANY JOIN P AS many ON many.ID = ID)'],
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
    // SQL declares no minimum, and is MANY TO ONE without ONE / MANY
    'A PLAIN: * / 1',
    'A MANY: 1 / *',
    'A SINGLE: * / 1',
    'V view-source: - / -',
    'V PLAIN: * / 1',
    'V MANY: * / *',
    // CDS: no brackets is [0..1], a key element is never null
    'n::M.S dflt: - / 0..1',
    'n::M.S req: - / 1',
    'n::M.S k: - / 1 identifying',
    'n::M.S many: * / 0..*',
  ]);
  assert.match(g.edges[4].title, /\nCardinality: 0\.\.1 to 1\nIdentifying: its columns are part of the key\.$/);
  // the default is no declaration: no brackets after the name
  assert.equal(g.edges[5].cardinality, undefined);
  assert.equal(g.edges[5].title, 'Unmanaged association PLAIN\nA → P ON plain.ID = ID\nCardinality: * to 1');
  assert.match(g.edges[7].title, /^Unmanaged association SINGLE \[\*, 1\]\n[^]*\nCardinality: \* to 1$/);
  assert.match(g.edges[11].title, /\nCardinality: not declared to 0\.\.1$/);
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
  // the data model: every relation but the one of the table function
  assert.deepEqual(d.edges, HDI.edges.filter((e) => e.kind !== 'reads'));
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

test('selection: system views come with the objects that read them, under a filter of their own', () => {
  const g = withSystemViews(READERS);
  const at = (name: string): string => node(g, name).id;
  // the workspace: every system view next to a shown object, none counted as a hidden neighbour or as context
  const all = selectDiagram(g, { name: 'p::B' });
  assert.deepEqual(shown(all), ['p::BySchema', 'p::Bare', 'p::ByPublic', 'p::BySynonym', 'SYS.ADAPTERS']);
  assert.equal(all.edges.length, 4);
  // the limit counts the objects of the workspace only
  assert.equal(selectDiagram(g, { name: 'p::B' }, 4).tooMany, undefined);
  // System views unchecked: not shown, also as neighbours, and their lines are gone
  const off = selectDiagram(g, { name: 'p::B', kinds: ['table', 'view', 'tableType', 'function', 'external'] });
  assert.deepEqual(shown(off), ['p::BySchema', 'p::Bare', 'p::ByPublic', 'p::BySynonym']);
  assert.deepEqual(off.edges, []);
  // System views alone: a system view is never shown for itself
  assert.deepEqual(shown(selectDiagram(g, { kinds: ['systemView'] })), []);
  // one reader shown: the system view counts the others as hidden, and expanding it brings them as context
  assert.deepEqual(shown(selectDiagram(g, { name: 'BySchema' })), ['p::BySchema', 'SYS.ADAPTERS +3']);
  assert.deepEqual(shown(selectDiagram(g, { name: 'BySchema', expanded: [at('SYS.ADAPTERS')] })), [
    'p::BySchema',
    'p::Bare context',
    'p::ByPublic context',
    'p::BySynonym context',
    'SYS.ADAPTERS',
  ]);
  // unchecked, the system view expands to nothing
  assert.deepEqual(shown(selectDiagram(g, { name: 'BySchema', kinds: ['view'], expanded: [at('SYS.ADAPTERS')] })), ['p::BySchema']);
  // focus: the object, the system view it reads, and what the filter leaves of them
  assert.deepEqual(shown(selectDiagram(g, { focus: [at('p::BySchema')] })), ['p::BySchema focus', 'SYS.ADAPTERS +3']);
  assert.deepEqual(shown(selectDiagram(g, { focus: [at('p::BySchema')], kinds: ['view'] })), ['p::BySchema focus']);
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

/** A layout input of boxes of varied sizes, `B0` … and the relations `[from, to]` between them by number. */
function boxes(count: number, relations: readonly (readonly [number, number])[] = [], groups: LayoutInput['groups'] = undefined): LayoutInput {
  return {
    seq: 3,
    routing: 'stepped',
    nodes: Array.from({ length: count }, (_, i) => ({ id: `B${i}`, width: 150 + ((i * 37) % 120), height: 60 + ((i * 53) % 7) * 18 })),
    edges: relations.map(([a, b], i) => ({ id: `r${i}`, from: `B${a}`, to: `B${b}`, width: 0, height: 0 })),
    ...(groups ? { groups } : {}),
  };
}

/** Every box placed apart and inside the drawing, and every line routed. */
function assertBoxesPlaced(input: LayoutInput, result: LayoutResult): void {
  const d = { nodes: [], edges: input.edges.map((e) => ({ id: e.id })) } as unknown as Diagram;
  assertPlaced(d, input, result);
}

/** The extent of the boxes and lines of each part, by the part's first box. */
function partExtents(input: LayoutInput, result: LayoutResult, parts: readonly (readonly number[])[]): { x0: number; x1: number; y0: number; y1: number }[] {
  return parts.map((ids) => {
    const r = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    const add = (x: number, y: number): void => {
      [r.x0, r.x1, r.y0, r.y1] = [Math.min(r.x0, x), Math.max(r.x1, x), Math.min(r.y0, y), Math.max(r.y1, y)];
    };
    for (const i of ids) {
      const n = input.nodes.find((x) => x.id === `B${i}`)!;
      const c = result.nodes[n.id];
      add(c.x - n.width / 2, c.y - n.height / 2);
      add(c.x + n.width / 2, c.y + n.height / 2);
    }
    for (const e of input.edges) if (ids.includes(Number(e.from.slice(1)))) for (const p of result.edges[e.id].points) add(p.x, p.y);
    return r;
  });
}

/** Two extents at least `gap` apart, side by side or one above the other. */
const apart = (a: { x0: number; x1: number; y0: number; y1: number }, b: typeof a, gap: number): boolean =>
  a.x1 + gap <= b.x0 + 0.5 || b.x1 + gap <= a.x0 + 0.5 || a.y1 + gap <= b.y0 + 0.5 || b.y1 + gap <= a.y0 + 0.5;

test('layout: boxes without relations fill rows about as wide as tall, not one column', async () => {
  const input = boxes(30);
  const result = computeLayout(await engine(), input);
  assertBoxesPlaced(input, result);
  const columns = new Set(input.nodes.map((n) => Math.round(result.nodes[n.id].x - n.width / 2)));
  const rows = new Set(input.nodes.map((n) => Math.round(result.nodes[n.id].y - n.height / 2)));
  assert.ok(columns.size >= 4 && rows.size >= 3, `${columns.size} columns, ${rows.size} rows`);
  assert.ok(result.width / result.height > 0.8 && result.width / result.height < 2.5, `${result.width} x ${result.height}`);
  // 48 pixels between neighbours: the margin of both
  const parts = input.nodes.map((_, i) => [i]);
  const extents = partExtents(input, result, parts);
  for (const a of extents) for (const b of extents) if (a !== b) assert.ok(apart(a, b, 48), 'boxes 48 pixels apart');
});

test('layout: unrelated parts sit side by side, apart, each with its lines', async () => {
  const run = await engine();
  // three chains, a cycle with a self-reference, and two single boxes
  const relations = [[0, 1], [1, 2], [3, 4], [5, 6], [6, 7], [7, 5], [7, 7]] as const;
  const parts = [[0, 1, 2], [3, 4], [5, 6, 7], [8], [9]];
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = { ...boxes(10, relations), routing };
    const result = computeLayout(run, input);
    assertBoxesPlaced(input, result);
    for (const [a, b] of relations) if (a !== b) assert.ok(result.nodes[`B${a}`].x < result.nodes[`B${b}`].x || [5, 6, 7].includes(a), `B${a} left of B${b}`);
    const extents = partExtents(input, result, parts);
    for (const a of extents) for (const b of extents) if (a !== b) assert.ok(apart(a, b, 48), `${routing}: parts apart`);
    // side by side: the parts do not all share one column
    assert.ok(new Set(extents.map((r) => Math.round(r.x0))).size > 1, `${routing}: one column`);
  }
});

test('layout: a group and the boxes related to its boxes stay one part, inside the frame', async () => {
  const run = await engine();
  // B0 and B1 are grouped without a relation; B2 is related to B1; B3 – B5 are single boxes
  const input = boxes(6, [[1, 2]], [{ name: 'Sales', members: ['B0', 'B1'], titleWidth: 40 }]);
  const calls: EngineGraph[] = [];
  const result = computeLayout((g) => (calls.push(g), run(g)), input);
  assertBoxesPlaced(input, result);
  // the engine lays out the one part with a relation or a group; the single boxes need no engine
  assert.deepEqual(calls.map((g) => g.nodes.map((n) => n.id).sort()), [['B0', 'B1', 'B2']]);
  assert.deepEqual(calls[0].groups.map((g) => g.id), ['group:Sales']);
  const frame = result.groups.Sales;
  for (const id of ['B0', 'B1']) {
    const n = input.nodes.find((x) => x.id === id)!;
    const c = result.nodes[id];
    assert.ok(c.x - n.width / 2 >= frame.x && c.x + n.width / 2 <= frame.x + frame.width && c.y - n.height / 2 >= frame.y && c.y + n.height / 2 <= frame.y + frame.height, `${id} in its frame`);
  }
  for (const id of ['B3', 'B4', 'B5']) {
    const n = input.nodes.find((x) => x.id === id)!;
    const c = result.nodes[id];
    const box = { x0: c.x - n.width / 2, x1: c.x + n.width / 2, y0: c.y - n.height / 2, y1: c.y + n.height / 2 };
    assert.ok(apart(box, { x0: frame.x, x1: frame.x + frame.width, y0: frame.y, y1: frame.y + frame.height }, 0), `${id} outside the frame`);
  }
  // a single grouped box is laid out by the engine, for its frame
  const one = boxes(3, [], [{ name: 'Solo', members: ['B2'], titleWidth: 30 }]);
  calls.length = 0;
  const framed = computeLayout((g) => (calls.push(g), run(g)), one);
  assertBoxesPlaced(one, framed);
  assert.deepEqual(calls.map((g) => g.nodes.map((n) => n.id)), [['B2']]);
});

test('layout: a diagram of one part gets the engine\'s layout unchanged, and the same input the same layout', async () => {
  const run = await engine();
  const input = boxes(8, [[0, 1], [1, 2], [2, 3], [0, 4], [4, 5], [5, 6], [6, 7], [3, 7]]);
  let model: ReturnType<LayeredEngine> | undefined;
  const result = computeLayout((g) => {
    assert.equal(model, undefined, 'one engine run');
    return (model = run(g));
  }, input);
  assert.equal(result.width, model!.width);
  assert.equal(result.height, model!.height);
  for (const n of input.nodes) assert.deepEqual(result.nodes[n.id], { x: model!.nodes.get(n.id)!.x, y: model!.nodes.get(n.id)!.y });
  for (const e of input.edges) assert.equal(result.edges[e.id].points.length >= 2, true);
  // packed parts: the same input, the same layout
  const packed = boxes(40, [[0, 1], [2, 3], [3, 4], [5, 5], [6, 7], [7, 8], [8, 9], [9, 6]]);
  assert.deepEqual(computeLayout(run, packed), computeLayout(run, packed));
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

// ---------------------------------------------------------------------------
// line ends at the columns (§4.4)
// ---------------------------------------------------------------------------

/** The rows a box shows (§4.3): the first 10 of a long list and no column of a system view until opened, else all. */
function rowsOf(n: DiagramNode, choice?: 'all' | 'none'): BoxRows {
  const all = n.columns.map((c) => c.name);
  if (choice === 'none') return { shown: [], more: false, headerOnly: all.length > 0 };
  const foldable = all.length > 12 || (n.kind === 'systemView' && all.length > 0);
  if (choice === 'all' || !foldable) return { shown: all, more: false, headerOnly: false };
  return { shown: all.slice(0, n.kind === 'systemView' ? 0 : 10), more: true, headerOnly: false };
}

/** The layout input of a diagram whose lines end at their columns, with boxes as tall as the webview draws them. */
function columnInput(d: Diagram, routing: Routing): LayoutInput {
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const port = (id: string, columns: readonly string[] | undefined): number | undefined => {
    const n = byId.get(id)!;
    return columnPort(rowsOf(n), (columns ?? []).filter((c) => n.columns.some((x) => x.name === c)));
  };
  return {
    seq: 9,
    routing,
    headRoom: 22,
    endRoom: { portPitch: 20, trackMargin: 30 },
    nodes: d.nodes.map((n) => {
      const r = rowsOf(n);
      const rows = r.shown.length + (r.more ? 1 : 0) + (n.kind !== 'external' && !n.columnsComplete ? 1 : 0);
      return { id: n.id, width: 160 + n.label.length * 4, height: 42 + (rows > 0 ? rows * 18 + 8 : 0) };
    }),
    edges: d.edges.map((e) => {
      // a view's source and a condition of more than equal columns meet the box
      const columns = e.kind !== 'view-source' && e.pairsComplete !== false;
      const source = columns ? port(e.from, e.sourceColumns) : undefined;
      const target = columns ? port(e.to, e.targetColumns) : undefined;
      return {
        id: e.id,
        from: e.from,
        to: e.to,
        width: e.label ? 60 : 0,
        height: e.label ? 16 : 0,
        ...(e.kind !== 'view-source' ? { bothHeads: true as const } : {}),
        ...(source !== undefined || target !== undefined ? { ports: { ...(source !== undefined ? { source } : {}), ...(target !== undefined ? { target } : {}) } } : {}),
        ...(e.composition ? { startMarker: 16 } : {}),
      };
    }),
  };
}

test('line ends: the place of an end at a column, a composite key, a hidden column and a box that shows its header alone', () => {
  const rows = { shown: ['ID', 'NAME', 'REGION'], more: false, headerOnly: false };
  // the middle of the column's row: 4 pixels under the 42 of the header, 18 a row
  assert.deepEqual([columnPort(rows, ['ID']), columnPort(rows, ['NAME']), columnPort(rows, ['REGION'])], [55, 73, 91]);
  // a composite key meets the row of its first column that the box shows
  assert.equal(columnPort(rows, ['REGION', 'ID']), 91);
  assert.equal(columnPort(rows, ['GONE', 'NAME']), 73);
  // a column that a long list hides meets its `▸` row
  const long = rowsOf({ ...node(HDI, 'shop::Orders'), columns: Array.from({ length: 14 }, (_, i) => ({ name: `C${i}`, type: 'INTEGER' })) });
  assert.deepEqual(long, { shown: ['C0', 'C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9'], more: true, headerOnly: false });
  assert.equal(columnPort(long, ['C3']), 46 + 3 * 18 + 9);
  assert.equal(columnPort(long, ['C12']), 46 + 10 * 18 + 9);
  assert.equal(columnPort(long, ['C12', 'C1']), 46 + 18 + 9, 'a shown column of the key first');
  // a system view shows the `▸` row alone until it is opened
  assert.equal(columnPort({ shown: [], more: true, headerOnly: false }, ['TABLE_NAME']), 55);
  // a box that shows its header alone: the middle of the header
  assert.equal(columnPort({ shown: [], more: false, headerOnly: true }, ['ID']), 21);
  // no column, or none the box has: the end meets the box
  assert.equal(columnPort(rows, []), undefined);
  assert.equal(columnPort(rows, ['GONE']), undefined);
  assert.equal(columnPort({ shown: ['ID'], more: false, headerOnly: false }, ['ID2']), undefined);
});

test('line ends: an end of each relation kind meets its column\'s row at the source and the target, on the side that faces the other box', async () => {
  const run = await engine();
  const base = await metrics();
  const header = node(BOTH, 'shop::sales.Header').id;
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = columnInput(BOTH, routing);
    const graphs: EngineGraph[] = [];
    const result = computeLayout((g) => (graphs.push(g), run(g)), input, base);
    assertPlaced(BOTH, input, result);
    // the engine gets a port on the facing side for each end at a column, and a track margin grown by the trunk
    const ports = graphs.flatMap((g) => g.edges).filter((e) => e.ports);
    assert.ok(ports.length > 0 && ports.every((e) => [e.ports!.source, e.ports!.target].every((p) => !p || p.side === 'facing')), routing);
    assert.ok(graphs.every((g) => !g.edges.some((e) => e.ports) || g.metrics!.trackMargin === Math.max(base.trackMargin, 30) + 20), `${routing}: track margin`);
    const kinds = new Set<string>();
    for (const e of BOTH.edges) {
      const i = input.edges.find((x) => x.id === e.id)!;
      const p = result.edges[e.id].points;
      for (const [end, offset, id, at, other] of [['source', i.ports?.source, e.from, p[0], e.to], ['target', i.ports?.target, e.to, p[p.length - 1], e.from]] as const) {
        if (offset === undefined) continue;
        const n = input.nodes.find((x) => x.id === id)!;
        const c = result.nodes[id];
        assert.ok(Math.abs(at.y - (c.y - n.height / 2 + offset)) < 0.5, `${routing}: ${e.id} at its row of ${id}`);
        const side = result.nodes[other].x >= c.x ? c.x + n.width / 2 : c.x - n.width / 2;
        assert.ok(Math.abs(at.x - side) < 0.5, `${routing}: ${e.id} on the side of ${id} that faces the other box`);
        kinds.add(`${e.kind} ${end}`);
      }
    }
    assert.deepEqual([...kinds].sort(), ['foreign-key source', 'foreign-key target', 'managed-association source', 'managed-association target', 'unmanaged-association source', 'unmanaged-association target'], routing);
    // a managed association meets the row of the column it generates
    const partner = BOTH.edges.find((e) => e.kind === 'managed-association' && e.from === header)!;
    assert.equal(input.edges.find((x) => x.id === partner.id)!.ports!.source, 46 + 18 + 9);
  }
  // a view's source and an external node have no columns: those ends meet the box
  const input = columnInput(BOTH, 'stepped');
  for (const e of BOTH.edges.filter((x) => x.kind === 'view-source')) assert.equal(input.edges.find((x) => x.id === e.id)!.ports, undefined, e.id);
  const toWarehouse = BOTH.edges.find((e) => e.to === node(BOTH, 'stock::Warehouses').id)!;
  assert.equal(node(BOTH, 'stock::Warehouses').kind, 'external');
  assert.deepEqual(input.edges.find((x) => x.id === toWarehouse.id)!.ports, { source: columnPort(rowsOf(node(BOTH, 'shop::Orders')), ['WAREHOUSE']) });
});

test('line ends: an unmanaged association whose condition is more than pairs of equal columns meets the boxes', () => {
  const g = schemaGraph(
    indexOf({
      'a.hdbtable': ['hdbtable', "COLUMN TABLE A (ID INTEGER PRIMARY KEY, B_ID INTEGER, KIND NVARCHAR(1)) WITH ASSOCIATIONS (JOIN B AS whole ON whole.ID = B_ID, JOIN B AS part ON part.ID = B_ID AND part.KIND = 'X')"],
      'b.hdbtable': ['hdbtable', 'COLUMN TABLE B (ID INTEGER PRIMARY KEY, KIND NVARCHAR(1))'],
    })
  );
  const [whole, part] = g.edges;
  assert.deepEqual([whole.name, whole.pairsComplete, part.name, part.pairsComplete], ['WHOLE', undefined, 'PART', false]);
  const input = columnInput(selectDiagram(g), 'stepped');
  assert.deepEqual(input.edges.find((e) => e.id === whole.id)!.ports, { source: 73, target: 55 });
  assert.equal(input.edges.find((e) => e.id === part.id)!.ports, undefined);
});

/** Tables `T0` … referencing column row `0` of `C`, and `C` referencing `X`: the lines of a shared end. */
function sharedInput(routing: Routing, rows: readonly number[], text = false): LayoutInput {
  const box = (id: string, n: number): LayoutInput['nodes'][number] => ({ id, width: 160, height: 42 + n * 18 + 8 });
  const row = (i: number): number => 46 + i * 18 + 9;
  return {
    seq: 11,
    routing,
    headRoom: text ? 10 : 22,
    endRoom: text ? { portPitch: 24, trackMargin: 34 } : { portPitch: 20, trackMargin: 30 },
    nodes: [box('C', 4), ...rows.map((_, i) => box(`T${i}`, 6)), box('X', 3)],
    edges: [
      ...rows.map((r, i) => ({
        id: `t${i}`,
        from: `T${i}`,
        to: 'C',
        width: 0,
        height: 0,
        ports: { source: row(r), target: row(0) },
        ...(text ? { startLabel: { width: 30, height: 14 }, endLabel: { width: 20, height: 14 } } : { bothHeads: true as const }),
      })),
      // the same columns again, with a label: a second line between the same rows
      { id: 'again', from: 'T0', to: 'C', width: 60, height: 16, ports: { source: row(rows[0]), target: row(0) }, ...(text ? {} : { bothHeads: true as const }) },
      { id: 'x', from: 'C', to: 'X', width: 0, height: 0, ports: { source: row(3), target: row(0) }, ...(text ? {} : { bothHeads: true as const }) },
    ],
  };
}

/** The distance from a point to a polyline. */
function gapTo(p: Point, points: readonly Point[]): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const l = dx * dx + dy * dy;
    const k = l > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - dx * k, p.y - a.y - dy * k));
  }
  return best;
}

/** The least distance between the middle lines of two marks, 22 pixels along their lines, sampled. */
function markGap(a: MarkPlace, b: MarkPlace): number {
  const line = (m: MarkPlace): ((k: number) => Point) => {
    const d = Math.hypot(m.toward.x - m.at.x, m.toward.y - m.at.y);
    return (k) => ({ x: m.at.x + ((m.toward.x - m.at.x) / d) * 22 * k, y: m.at.y + ((m.toward.y - m.at.y) / d) * 22 * k });
  };
  const [p, q] = [line(a), line(b)];
  let best = Infinity;
  for (let i = 0; i <= 44; i++) for (let j = 0; j <= 44; j++) best = Math.min(best, Math.hypot(p(i / 44).x - q(j / 44).x, p(i / 44).y - q(j / 44).y));
  return best;
}

const pathLength = (points: readonly Point[]): number => points.slice(1).reduce((l, p, i) => l + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0);

/**
 * The trunk of `ids` at the end `place` of their routes (the first or the last point): drawn once, at least `trunk`
 * long, and each line's branch leaves it with its mark apart from the others' and clear of their lines.
 */
function assertTrunk(result: LayoutResult, ids: readonly string[], end: 'start' | 'end', trunk: number, what: string): void {
  const found = result.trunks?.find((t) => ids.every((id) => t.edges.includes(id)) && t.edges.length === ids.length);
  assert.ok(found, `${what}: a trunk of ${ids.join(', ')}`);
  const at = (id: string): Point => {
    const p = result.edges[id].points;
    return end === 'start' ? p[0] : p[p.length - 1];
  };
  // one place, and the trunk from it
  for (const id of ids) assert.deepEqual(at(id), at(ids[0]), `${what}: ${id} at the shared place`);
  for (const path of found.paths) {
    assert.deepEqual(path[0], at(ids[0]), `${what}: the trunk leaves the place`);
    assert.ok(pathLength(path) >= trunk - 0.5, `${what}: a trunk of ${pathLength(path)}`);
  }
  const marks = ids.map((id): MarkPlace => {
    const m = end === 'start' ? result.edges[id].startMark : result.edges[id].endMark;
    assert.ok(m, `${what}: the mark of ${id}`);
    return m;
  });
  ids.forEach((id, i) => {
    const route = result.edges[id];
    // the branch is the line's own part, from where it leaves the trunk
    assert.ok(route.branch && route.branch.length >= 2 && pathLength(route.branch) > 0, `${what}: the branch of ${id}`);
    assert.ok(gapTo(marks[i].at, route.points) < 0.5, `${what}: the mark of ${id} on its line`);
    assert.ok(Math.hypot(marks[i].at.x - at(id).x, marks[i].at.y - at(id).y) >= trunk - 0.5, `${what}: the mark of ${id} past the trunk`);
    // apart from the other marks, and clear of the other lines by half the mark's width
    for (let j = 0; j < ids.length; j++) {
      if (j === i) continue;
      // two marks 12 pixels wide: their middle lines, 22 pixels along the line, at least 12 pixels apart
      assert.ok(markGap(marks[i], marks[j]) >= 12 - 0.5, `${what}: the marks of ${id} and ${ids[j]} apart`);
      assert.ok(gapTo(marks[i].at, result.edges[ids[j]].points) >= 6, `${what}: the mark of ${id} clear of ${ids[j]}`);
    }
  });
}

test('line ends: three relations at one column share one trunk and branch with their own marks, with each routing', async () => {
  const run = await engine();
  const base = await metrics();
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = sharedInput(routing, [2, 1, 4]);
    const result = computeLayout(run, input, base);
    assertPlaced({ nodes: [], edges: input.edges.map((e) => ({ id: e.id, ...(e.width > 0 ? { label: e.id } : {}) })) } as unknown as Diagram, input, result);
    // the four lines at row 0 of C, and the two lines between the same rows at their start
    assertTrunk(result, ['t0', 't1', 't2', 'again'], 'end', 20, routing);
    assertTrunk(result, ['t0', 'again'], 'start', 20, `${routing} again`);
    assert.equal(result.trunks!.length, 2, routing);
    // two relations between the same columns take two routes
    assert.notDeepEqual(result.edges.t0.branch, result.edges.again.branch, routing);
    // a line that shares neither end has its marks at the box
    assert.equal(result.edges.x.branch, undefined);
    assert.equal(result.edges.x.startMark ?? result.edges.x.endMark, undefined);
    // the label stays on the line
    assert.ok(result.edges.again.label, routing);
  }
});

test('line ends: a mark takes the first place along its branch that is clear, with each routing', async () => {
  const run = await engine();
  const base = await metrics();
  /** The point at `d` along a route. */
  const pointAt = (points: readonly Point[], d: number): Point => {
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]];
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (d <= l || i === points.length - 1) return { x: a.x + ((b.x - a.x) * Math.min(d, l)) / l, y: a.y + ((b.y - a.y) * Math.min(d, l)) / l };
      d -= l;
    }
    return points[0];
  };
  /** The distance along a route of a point on it. */
  const distanceOf = (points: readonly Point[], p: Point): number => {
    for (let i = 1, d = 0; i < points.length; i++) {
      if (gapTo(p, points.slice(i - 1, i + 1)) < 1e-6) return d + Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y);
      d += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    }
    return NaN;
  };
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    // forty lines at one column: tall layers, with routes of thousands of pixels
    const input = sharedInput(routing, Array.from({ length: 40 }, (_, i) => i % 6));
    const result = computeLayout(run, input, base);
    const trunk = result.trunks!.find((t) => t.edges.includes('t39'))!;
    const routes = trunk.edges.map((id) => [...result.edges[id].points].reverse());
    let passed = 0;
    trunk.edges.forEach((id, i) => {
      const split = pathLength(trunk.paths[i]);
      const start = distanceOf(routes[i], result.edges[id].endMark!.at);
      assert.ok(start >= split - 1e-6, `${routing}: ${id} after its split`);
      const others = routes.filter((_, j) => j !== i);
      // every place before it, in steps of 2 pixels, bends, or comes too close to another line or an earlier mark
      for (let d = split; d < start - 1e-6; d += 2) {
        const [a, b] = [pointAt(routes[i], d), pointAt(routes[i], d + 22)];
        const samples = Array.from({ length: 53 }, (_, k): Point => ({ x: a.x + ((b.x - a.x) * (k - 4)) / 44, y: a.y + ((b.y - a.y) * (k - 4)) / 44 }));
        const marks = trunk.edges.slice(0, i).map((o) => result.edges[o].endMark!);
        const taken =
          Math.hypot(b.x - a.x, b.y - a.y) < 22 - 1e-6 ||
          samples.some((p) => others.some((o) => gapTo(p, o) < 8.1)) ||
          marks.some((m) => markGap({ at: a, toward: b }, m) < 14.1);
        assert.ok(taken, `${routing}: ${id} passes a clear place at ${d}, its mark is at ${start}`);
        passed++;
      }
    });
    assert.ok(passed > 0, `${routing}: some mark is not where its branch leaves the trunk`);
  }
});

test('line ends: the texts of a shared end sit beside its branches, apart', async () => {
  const run = await engine();
  const base = await metrics();
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = sharedInput(routing, [2, 1, 4], true);
    const result = computeLayout(run, input, base);
    const texts: { id: string; r: { x0: number; x1: number; y0: number; y1: number } }[] = [];
    for (const e of input.edges) {
      const route = result.edges[e.id];
      if (e.endLabel) {
        const at = route.endLabel!;
        // beside the branch, near where its mark would start: not at the box behind the trunk
        assert.ok(Math.hypot(at.x - route.endMark!.at.x, at.y - route.endMark!.at.y) < 40, `${routing}: the text of ${e.id} beside its branch`);
        texts.push({ id: e.id, r: { x0: at.x - 10, x1: at.x + 10, y0: at.y - 7, y1: at.y + 7 } });
      }
    }
    for (const t of texts) for (const o of texts) if (o !== t) assert.ok(!(t.r.x0 < o.r.x1 && o.r.x0 < t.r.x1 && t.r.y0 < o.r.y1 && o.r.y0 < t.r.y1), `${routing}: the texts of ${t.id} and ${o.id}`);
  }
});

/**
 * `count` lines into the left side of `E`, a box 60 pixels tall like one without columns: from `S0` … , every third a
 * foreign key with marks at both ends, the others view sources with an arrowhead at `E`.
 */
function crowdedInput(routing: Routing, count: number, columns: boolean): LayoutInput {
  return {
    seq: 13,
    routing,
    headRoom: 22,
    endRoom: { portPitch: 20, trackMargin: 30 },
    nodes: [{ id: 'E', width: 180, height: 60 }, ...Array.from({ length: count }, (_, i) => ({ id: `S${i}`, width: 180, height: 42 + 2 * 18 + 8 }))],
    edges: Array.from({ length: count }, (_, i) => ({
      id: `e${i}`,
      from: `S${i}`,
      to: 'E',
      width: 0,
      height: 0,
      ...(i % 3 === 0 ? { bothHeads: true as const } : {}),
      // with line ends at the columns, a foreign key leaves the row of its column; E has none to meet
      ...(columns && i % 3 === 0 ? { ports: { source: 46 + 18 + 9 } } : {}),
    })),
  };
}

test('line ends: the lines that crowd one side of a box share its place through a trunk, in both line-end styles', async () => {
  const run = await engine();
  const base = await metrics();
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    for (const columns of [false, true]) {
      const what = `${routing}${columns ? ', column ends' : ''}`;
      // six lines do not fit the end room apart on a side 60 pixels long: the engine gives them one place
      const input = crowdedInput(routing, 6, columns);
      const result = computeLayout(run, input, base);
      assertPlaced({ nodes: [], edges: input.edges.map((e) => ({ id: e.id })) } as unknown as Diagram, input, result);
      const ids = input.edges.map((e) => e.id);
      assertTrunk(result, ids, 'end', 20, what);
      // the arrowheads of the view sources are placed on their branches too
      for (const e of input.edges.filter((x) => !x.bothHeads)) assert.ok(result.edges[e.id].endMark, `${what}: the arrowhead of ${e.id}`);
      // three lines fit: their own places, no trunk
      const few = computeLayout(run, crowdedInput(routing, 3, columns), base);
      const ends = Object.values(few.edges).map((r) => r.points[r.points.length - 1]);
      assert.equal(new Set(ends.map((p) => `${p.x},${p.y}`)).size, 3, what);
      assert.equal(few.trunks, undefined, what);
    }
  }
});

test('line ends: a self-reference keeps its loop, and without ends at columns the layout is what it was', async () => {
  const run = await engine();
  const base = await metrics();
  const g = schemaGraph(
    indexOf({
      'e.hdbtable': ['hdbtable', 'COLUMN TABLE E (ID INTEGER PRIMARY KEY, BOSS INTEGER REFERENCES E (ID), D INTEGER REFERENCES D)'],
      'd.hdbtable': ['hdbtable', 'COLUMN TABLE D (ID INTEGER PRIMARY KEY)'],
    })
  );
  const d = selectDiagram(g);
  for (const routing of ['stepped', 'curved', 'straight'] as const) {
    const input = columnInput(d, routing);
    const self = d.edges.find((e) => e.from === e.to)!;
    assert.ok(input.edges.find((e) => e.id === self.id)!.ports, 'the webview gives a self-reference its columns');
    const graphs: EngineGraph[] = [];
    const result = computeLayout((x) => (graphs.push(x), run(x)), input, base);
    assertPlaced(d, input, result);
    // the engine gets no port for the loop, and no trunk holds it
    assert.equal(graphs[0].edges.find((e) => e.id === self.id)!.ports, undefined);
    assert.ok(graphs[0].edges.some((e) => e.ports));
    assert.ok(!(result.trunks ?? []).some((t) => t.edges.includes(self.id)));
    // box ends: no port, no trunk, no branch and no mark place, and the engine's metrics of the end room
    const box = { ...input, edges: input.edges.map(({ ports: _ports, ...e }) => e) };
    const boxGraphs: EngineGraph[] = [];
    const boxed = computeLayout((x) => (boxGraphs.push(x), run(x)), box, base);
    assert.ok(boxGraphs[0].edges.every((e) => e.ports === undefined));
    assert.equal(boxGraphs[0].metrics!.trackMargin, Math.max(base.trackMargin, 30));
    assert.equal(boxed.trunks, undefined);
    for (const r of Object.values(boxed.edges)) assert.deepEqual(Object.keys(r).filter((k) => ['branch', 'startMark', 'endMark'].includes(k)), []);
    // empty ports are box ends too
    assert.deepEqual(computeLayout(run, { ...box, edges: box.edges.map((e) => ({ ...e, ports: {} })) }, base), boxed);
  }
});

test('layout: the shipped bundle carries the engine\'s license, lays a diagram out on its own and picks its boxes', () => {
  const text = fs.readFileSync(path.join(REPO_ROOT, LAYOUT_PATH), 'utf8');
  assert.match(text, /^\/\*!\n \* The layered layout engine of @mermaid-js\/core 13\.0\.0\.\n \*\n \* The MIT License \(MIT\)\n \*\n \* Copyright \(c\) /);
  assert.doesNotMatch(text, /\brequire\(|^\s*(?:import|export)\s/m);
  // a classic script: run it in a context of its own, as the worker does
  const context: { databaseDiagramLayout?: LayoutModule } = {};
  vm.runInNewContext(text, context);
  const d = selectDiagram(HDI);
  const input = layoutInput(d);
  const module = context.databaseDiagramLayout!;
  const result = module.layout(input);
  assertPlaced(d, input, result);
  // the selection rectangle and Select All of the webview (database-diagram-file.md §4.1)
  const frames = module.boxFrames(input.nodes, result);
  assert.deepEqual([...module.pickBoxes(frames, [], { all: true })], input.nodes.map((n) => n.id));
  assert.equal(module.pickBoxes(frames, [], { from: { x: result.left, y: result.top }, to: { x: result.left + result.width, y: result.top + result.height }, add: false }).length, input.nodes.length);
  // the view after a column toggle (§4.5)
  assert.deepEqual({ ...module.anchoredView({ x: 0, y: 0, k: 1 }, { x: 10, y: 20, width: 100, height: 50 }, { x: 110, y: 220 }, { width: 800, height: 600 }) }, { k: 1, x: 100, y: 200 });
  // the place of a line end at a column (§4.4)
  assert.equal(module.columnPort({ shown: ['ID', 'NAME'], more: false, headerOnly: false }, ['NAME']), 73);
});

test('layout: a box whose columns open or close stays where it was on the screen, and shows as much as the panel holds', () => {
  const panel = { width: 1000, height: 600 };
  /** The box's corner and far corner on the panel under `v`. */
  const onPanel = (v: { x: number; y: number; k: number }, b: Frame): number[] => [b.x * v.k + v.x, b.y * v.k + v.y, (b.x + b.width) * v.k + v.x, (b.y + b.height) * v.k + v.y];
  // the layout moved the box: its corner goes back to its point, at the same zoom
  const moved = { x: 400, y: 300, width: 200, height: 100 };
  const v = anchoredView({ x: -50, y: 10, k: 0.5 }, moved, { x: 120, y: 80 }, panel);
  assert.equal(v.k, 0.5);
  assert.deepEqual(onPanel(v, moved), [120, 80, 220, 130]);
  // an opened list taller than the room below: the view pans up by what it lacks
  const tall = { x: 0, y: 0, width: 200, height: 400 };
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, tall, { x: 50, y: 300 }, panel), tall), [50, 200, 250, 600]);
  // taller than the panel: the corner stops 8 pixels from the top, the header stays in view
  const longer = { x: 0, y: 0, width: 200, height: 900 };
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, longer, { x: 50, y: 300 }, panel), longer).slice(0, 2), [50, ANCHOR_MARGIN]);
  // wider than the room on the right: left by what it lacks, at most to the margin
  const wide = { x: 0, y: 0, width: 460, height: 50 };
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, wide, { x: 700, y: 100 }, panel), wide).slice(0, 2), [540, 100]);
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 3 }, wide, { x: 300, y: 100 }, panel), wide).slice(0, 2), [ANCHOR_MARGIN, 100]);
  // a box that fits but whose corner is outside the panel comes wholly into view: a list closed far below its header
  const closed = { x: 0, y: 0, width: 200, height: 86 };
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, closed, { x: 50, y: -392 }, panel), closed), [50, ANCHOR_MARGIN, 250, ANCHOR_MARGIN + 86]);
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, closed, { x: -30, y: 560 }, panel), closed), [ANCHOR_MARGIN, 514, 208, 600]);
  // a box that does not fit, whose corner is outside or nearer than the margin: that corner moves no further
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, longer, { x: 50, y: -40 }, panel), longer).slice(0, 2), [50, -40]);
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, longer, { x: 50, y: 3 }, panel), longer).slice(0, 2), [50, 3]);
  // a box that fits stays exactly where it was
  const small = { x: 5, y: 5, width: 150, height: 60 };
  assert.deepEqual(onPanel(anchoredView({ x: 0, y: 0, k: 1 }, small, { x: 400, y: 200 }, panel), small).slice(0, 2), [400, 200]);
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
  // the icon font's style sheet first: the extension's own may refine it
  assert.deepEqual(
    [...html.matchAll(/<link rel="stylesheet" href="([^"]*)">/g)].map((m) => m[1]),
    [`https://ext.example/${CODICONS_PATH}`, 'https://ext.example/resources/diagram/diagram.css']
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
  assert.match(html, /<select id="line-ends" aria-label="Line ends"><option value="box">Box<\/option><option value="column">Column<\/option><\/select>/);
  // View and Arrange, View first; Auto Layout says what it drops
  assert.match(html, /<button id="mode-view" class="mode" aria-pressed="true"[^>]*><span class="codicon codicon-inspect" aria-hidden="true"><\/span><span class="label">View<\/span><\/button>\s*<button id="mode-arrange" class="mode" aria-pressed="false"[^>]*><span class="codicon codicon-move" aria-hidden="true"><\/span><span class="label">Arrange<\/span><\/button>/);
  assert.match(html, /<button id="auto-layout" class="icon" aria-label="Auto Layout" title="[^"]*positions you gave the boxes are dropped; Undo brings them back[^"]*">/);
  // a checkbox per node and relation kind
  for (const kind of ['table', 'view', 'tableType', 'function', 'systemView', 'external', 'foreign-key', 'managed-association', 'unmanaged-association', 'view-source']) {
    assert.match(html, new RegExp(`<input type="checkbox" value="${kind}" checked>`));
  }
  // the object kinds in the order of the filter, each with a swatch drawn by the classes of its boxes
  const kindBoxes = [...html.matchAll(/<label><input type="checkbox" value="(\w+)" checked><svg class="swatch kind-(\w+)"[^>]*>(.*?)<\/svg>([^<]*)<\/label>/g)];
  assert.deepEqual(
    kindBoxes.map((m) => `${m[1]} ${m[2]} ${m[4]}`),
    ['table table Tables', 'view view Views', 'tableType tableType Table types', 'function function Table functions', 'systemView systemView System views', 'external external External']
  );
  for (const m of kindBoxes) assert.match(m[3], /^<rect class="node-body"[^>]*\/><path class="node-stripe"[^>]*\/>$/);
  // routines alone are unchecked, between the table functions and the system views; the relations of the code wait for them
  const inputs = [...html.matchAll(/<input type="checkbox" value="([\w-]+)"([^>]*)>/g)].map((m) => `${m[1]}${m[2]}`);
  assert.deepEqual(inputs, [
    'table checked', 'view checked', 'tableType checked', 'function checked', 'routine', 'systemView checked', 'external checked',
    'foreign-key checked', 'managed-association checked', 'unmanaged-association checked', 'view-source checked',
    ...['reads', 'writes', 'calls', 'parameter-type'].map((k) => `${k} checked class="code" disabled`),
  ]);
  assert.match(html, /<svg class="swatch kind-routine"[^>]*>.*?<\/svg>Routines<\/label>/);
  for (const label of ['Reads', 'Writes', 'Calls', 'Parameter types']) assert.ok(html.includes(`</svg>${label}</label>`), label);
  // system views: a stripe and a border of their own, solid, on the editor background
  const styles = fs.readFileSync(path.join(REPO_ROOT, 'resources/diagram/diagram.css'), 'utf8');
  const rule = (selector: string): string => {
    const m = new RegExp(`(?:^|\\n)${selector.replace(/[.*]/g, '\\$&')} \\{([^}]*)\\}`).exec(styles);
    assert.ok(m, selector);
    return m[1];
  };
  assert.match(rule('.kind-systemView .node-stripe'), /fill: var\(--kind-systemView\)/);
  assert.match(rule('.kind-systemView .node-body'), /stroke: var\(--system-border\)/);
  assert.doesNotMatch(rule('.kind-systemView .node-body'), /dasharray/);
  assert.match(styles, /--kind-systemView: var\(--vscode-descriptionForeground[^)]*\)/);
  // each relation of the code has a line, a swatch and an arrowhead of its own; what a routine writes is solid and wide
  const patterns = ['reads', 'writes', 'calls', 'parameter-type'].map((k) => {
    assert.match(html, new RegExp(`<marker id="end-${k}"[^>]*><path class="marker-${k}"`), k);
    assert.match(rule(`.swatch .rel-${k}`), new RegExp(`stroke: var\\(--rel-${k}\\)`), k);
    return /stroke-dasharray: ([\d ]+);/.exec(rule(`.rel-${k} .edge-line`))?.[1] ?? 'solid';
  });
  assert.deepEqual(patterns, ['12 4', 'solid', '4 4', '1 3']);
  assert.match(rule('.rel-writes .edge-line'), /stroke-width: var\(--writes-width\)/);
  // every file the page loads exists, and the package allow list ships it
  const allow = fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/);
  const assertShipped = (p: string): void => {
    assert.ok(fs.existsSync(path.join(REPO_ROOT, p)), p);
    const shipped = p.startsWith('out/src/') ? '!out/src/**/*.js' : p.startsWith('resources/') ? '!resources/**' : `!${p}`;
    assert.ok(allow.includes(shipped), `${p} is not in .vscodeignore`);
  };
  for (const p of new Set(loaded)) assertShipped(p);
  // the font that the icon style sheet loads, the licenses of the icons and of the style sheet, the package's version
  const codicons = path.posix.dirname(path.posix.dirname(CODICONS_PATH));
  const css = fs.readFileSync(path.join(REPO_ROOT, CODICONS_PATH), 'utf8');
  assert.match(css, /src: url\("\.\/codicon\.ttf\?[0-9a-f]+"\) format\("truetype"\)/);
  for (const p of ['dist/codicon.ttf', 'LICENSE', 'LICENSE-CODE', 'package.json']) assertShipped(`${codicons}/${p}`);
  assert.match(fs.readFileSync(path.join(REPO_ROOT, codicons, 'LICENSE'), 'utf8'), /Attribution 4\.0 International/);
  const pinned = (JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }).dependencies['@vscode/codicons'];
  assert.match(pinned, /^\d+\.\d+\.\d+(?:-[\w.]+)?$/, 'an exact version');
  assert.equal((JSON.parse(fs.readFileSync(path.join(REPO_ROOT, codicons, 'package.json'), 'utf8')) as { version: string }).version, pinned);
  // the tab icons: the dark one is the light one with the dark colors of the file icons
  for (const p of Object.values(DIAGRAM_ICON)) assertShipped(p);
  const icons = require(path.join(REPO_ROOT, 'scripts', 'build-icons.js')) as { toDark(svg: string, name?: string): string };
  const light = fs.readFileSync(path.join(REPO_ROOT, DIAGRAM_ICON.light), 'utf8');
  assert.equal(fs.readFileSync(path.join(REPO_ROOT, DIAGRAM_ICON.dark), 'utf8'), icons.toDark(light, DIAGRAM_ICON.light));
});

test('webview: the page of a connected database has its own first status, Refresh, and no folder filter', () => {
  const page = (connection?: string): string => diagramPage({ cspSource: 'x', nonce: 'n', resource: (p) => p, connection });
  const hidden = (html: string, id: string): boolean => / hidden(?:>| )/.test(new RegExp(`<(?:button|input) id="${id}"[^>]*>`).exec(html)![0]);
  const [workspace, database] = [page(), page('A & <B>')];
  assert.match(workspace, />Reading the workspace…</);
  assert.match(database, />Reading the catalog of A &#38; &#60;B&#62;…</);
  assert.deepEqual([hidden(workspace, 'folder'), hidden(workspace, 'refresh')], [false, true]);
  assert.deepEqual([hidden(database, 'folder'), hidden(database, 'refresh')], [true, false]);
});

test('webview: every toolbar button has an icon; an icon button has an aria-label and a tooltip, a word button its words', () => {
  const html = diagramPage({ cspSource: 'x', nonce: 'n', resource: (p) => p });
  const toolbar = /<header class="toolbar"[\s\S]*?<\/header>/.exec(html)?.[0] ?? '';
  const buttons = [...toolbar.matchAll(/<button ([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, body]) => ({
    id: /id="([^"]*)"/.exec(attrs)?.[1] ?? '',
    attrs,
    body,
    icon: /^<span class="codicon codicon-([a-z-]+)" aria-hidden="true"><\/span>/.exec(body)?.[1],
  }));
  const ids = (list: typeof buttons): string[] => list.map((b) => b.id);
  const iconOnly = buttons.filter((b) => /\bclass="icon"/.test(b.attrs));
  assert.deepEqual(ids(iconOnly), ['refresh', 'fit', 'zoom-in', 'zoom-out', 'export', 'undo', 'redo', 'save', 'auto-layout', 'hide']);
  assert.deepEqual(ids(buttons.filter((b) => !iconOnly.includes(b))), [
    'workspace', 'reset', 'mode-view', 'mode-arrange', 'show-hidden', 'remove-missing', 'columns', 'group', 'ungroup',
  ]);
  // the icons of the spec's table
  assert.deepEqual(Object.fromEntries(buttons.map((b) => [b.id, b.icon])), {
    workspace: 'root-folder', reset: 'collapse-all', refresh: 'refresh', fit: 'screen-full', 'zoom-in': 'zoom-in', 'zoom-out': 'zoom-out',
    export: 'export', 'mode-view': 'inspect', 'mode-arrange': 'move', undo: 'discard', redo: 'redo', save: 'save',
    'auto-layout': 'type-hierarchy-sub', 'show-hidden': 'eye', 'remove-missing': 'clear-all', hide: 'eye-closed',
    columns: 'fold', group: 'group-by-ref-type', ungroup: 'ungroup-by-ref-type',
  });
  // every icon is one the pinned font has
  const css = fs.readFileSync(path.join(REPO_ROOT, CODICONS_PATH), 'utf8');
  for (const b of buttons) assert.match(css, new RegExp(`\\.codicon-${b.icon}:before`), `${b.id}: codicon-${b.icon}`);
  for (const b of iconOnly) {
    assert.match(b.attrs, /aria-label="[^"]+"/, `${b.id} has an aria-label`);
    assert.match(b.attrs, /title="[^"]+"/, `${b.id} has a tooltip`);
    assert.equal(b.body.replace(/<span class="codicon[^"]*" aria-hidden="true"><\/span>/, ''), '', `${b.id} shows no words`);
  }
  // the actions of the "too many" message, under the toolbar (§3.4): hidden until a diagram is over its limit
  const actions = /<div class="group" id="limit-actions" hidden>([\s\S]*?)<\/div>/.exec(html)?.[1] ?? '';
  assert.deepEqual(
    [...actions.matchAll(/<button id="([^"]*)" title="[^"]+"><span class="codicon codicon-([a-z-]+)" aria-hidden="true"><\/span><span class="label">([^<]*)<\/span><\/button>/g)].map((m) => m.slice(1)),
    [['show-all', 'expand-all', 'Show All'], ['change-limit', 'settings-gear', 'Change the Limit']]
  );
  assert.match(html, /<span id="busy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" hidden><\/span>/);
  for (const name of ['expand-all', 'settings-gear', 'loading']) assert.match(css, new RegExp(`\\.codicon-${name}:before`), name);
  // the tooltips name the keys
  const title = (id: string): string | undefined => /title="([^"]*)"/.exec(buttons.find((b) => b.id === id)!.attrs)?.[1];
  assert.equal(title('fit'), 'Fit the diagram to the window (0)');
  assert.equal(title('zoom-in'), 'Zoom in (+)');
  assert.equal(title('zoom-out'), 'Zoom out (-)');
  assert.equal(title('undo'), 'Undo (Ctrl+Z)');
  assert.equal(title('redo'), 'Redo (Ctrl+Shift+Z)');
  assert.equal(title('hide'), 'Hide the selected objects (Delete)');
  for (const b of buttons.filter((x) => !iconOnly.includes(x))) {
    assert.doesNotMatch(b.attrs, /aria-label=/, `${b.id}: its words name it`);
    assert.match(b.body, /<span class="label">[^<]+<\/span>$/, `${b.id} shows its words`);
  }
  // one Export button
  assert.doesNotMatch(toolbar, /Export SVG|Export Mermaid/);
});

test('webview: the toolbar and each of its groups wrap, so that nothing leaves a narrow panel', () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, 'resources/diagram/diagram.css'), 'utf8');
  for (const selector of ['.toolbar', '.toolbar .group']) {
    const rule = new RegExp(`^${selector.replaceAll('.', '\\.')} \\{([^}]*)\\}`, 'm').exec(css)?.[1] ?? '';
    assert.match(rule, /display: flex;/, selector);
    assert.match(rule, /flex-wrap: wrap;/, selector);
  }
});

test('webview: the compiled scripts load no module', () => {
  for (const file of ['out/src/diagram/webview/diagram-view.js', 'out/src/diagram/webview/graph-view.js']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, file), 'utf8');
    assert.doesNotMatch(text, /\brequire\(/, file);
  }
});

// ---------------------------------------------------------------------------
// the code: procedures, functions and libraries (§2, §3.2)
// ---------------------------------------------------------------------------

/** A project with every kind of routine, a view that reads one of its table functions, and a script with a copy. */
const CODE_FILES: Record<string, [string, string]> = {
  'src/CUSTOMERS.hdbtable': ['hdbtable', 'COLUMN TABLE CUSTOMERS (ID INTEGER PRIMARY KEY, NAME NVARCHAR(80))'],
  'src/OPEN_TOTALS.hdbview': ['hdbview', 'VIEW OPEN_TOTALS AS SELECT SUM(AMOUNT) AS TOTAL FROM OPEN_ORDERS()'],
  'src/ORDERS.hdbtable': ['hdbtable', 'COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, CUSTOMER_ID INTEGER REFERENCES CUSTOMERS (ID), AMOUNT INTEGER)'],
  'src/S_CUSTOMERS.hdbsynonym': ['hdbsynonym', '{ "S_CUSTOMERS": { "target": { "object": "CUSTOMERS" } } }'],
  'src/TT_IDS.hdbtabletype': ['hdbtabletype', 'TYPE TT_IDS AS TABLE (ID INTEGER)'],
  'src/ORDER_IDS.hdbsequence': ['hdbsequence', 'SEQUENCE ORDER_IDS'],
  'src/code/CLOSE_ORDERS.hdbprocedure': [
    'hdbprocedure',
    `PROCEDURE CLOSE_ORDERS (IN IT_IDS TT_IDS, IN IV_LOG REMOTE_TYPE, INOUT CV_COUNT INTEGER, OUT ET_OPEN TABLE (ID INTEGER, AMOUNT DECIMAL(15, 2)))
LANGUAGE SQLSCRIPT AS BEGIN
  SELECT COUNT(*) INTO CV_COUNT FROM ORDERS AS O JOIN S_CUSTOMERS AS C ON C.ID = O.CUSTOMER_ID;
  SELECT NAME INTO LV_NAME FROM CUSTOMERS;
  UPDATE ORDERS SET AMOUNT = RATE_OF('EUR') WHERE ID IN (SELECT ID FROM :IT_IDS);
  INSERT INTO ARCHIVE SELECT ORDER_IDS.NEXTVAL, ID FROM OLD_ORDERS();
  SELECT TABLE_NAME INTO LV_NAME FROM SYS.TABLES;
  CALL SEND_MAIL(:CV_COUNT);
  LOG_TOOLS:WRITE_LINE('done');
  EXEC 'DROP TABLE ITEMS_' || :CV_COUNT;
END`,
  ],
  'src/code/LOG_TOOLS.hdblibrary': [
    'hdblibrary',
    `LIBRARY LOG_TOOLS LANGUAGE SQLSCRIPT AS BEGIN
  PUBLIC PROCEDURE WRITE_LINE(IN IV_TEXT NVARCHAR(100)) AS BEGIN INSERT INTO LOG_LINES VALUES (:IV_TEXT); END;
  PRIVATE FUNCTION PREFIX() RETURNS P NVARCHAR(10) AS BEGIN P = 'x'; END;
  PUBLIC FUNCTION LAST_LINE() RETURNS L NVARCHAR(100) AS BEGIN SELECT MAX(TEXT) INTO L FROM LOG_LINES; END;
END`,
  ],
  'src/code/OLD_ORDERS.hdbtablefunction': ['hdbtablefunction', 'FUNCTION OLD_ORDERS () RETURNS TT_IDS LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT ID FROM ORDERS; END'],
  'src/code/OPEN_ORDERS.hdbfunction': ['hdbfunction', 'FUNCTION OPEN_ORDERS () RETURNS TABLE (AMOUNT INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT AMOUNT FROM ORDERS; END'],
  'src/code/RATE_OF.hdbscalarfunction': ['hdbscalarfunction', 'FUNCTION RATE_OF (IV_CURRENCY NVARCHAR(3) DEFAULT \'EUR\') RETURNS RATE INTEGER LANGUAGE SQLSCRIPT AS BEGIN RATE = 1; END'],
  'zz.sql': [
    'hanasql',
    `CREATE COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, CUSTOMER_ID INTEGER REFERENCES CUSTOMERS (ID));
CREATE PROCEDURE CLOSE_ORDERS () AS BEGIN DELETE FROM CUSTOMERS; END;
CREATE PROCEDURE CLEAN_UP () AS BEGIN DELETE FROM CUSTOMERS; END;`,
  ],
};
const codeIndex = new SchemaIndex();
codeIndex.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
const CODE = schemaGraph(indexOf(CODE_FILES, codeIndex));
const ALL_CODE = { kinds: NODE_KINDS };
const codeId = (fullName: string): string => node(CODE, fullName).id;

test('code: the nodes of procedures, functions and libraries, after those of the data model', () => {
  assert.deepEqual(CODE.nodes.map((n) => `${n.kind} ${n.fullName} | ${n.detail}${n.codeOnly ? ' | code only' : ''}`), [
    'table CUSTOMERS | table',
    'view OPEN_TOTALS | view',
    'table ORDERS | table',
    'tableType TT_IDS | table type',
    'function OPEN_ORDERS | table function',
    'routine CLOSE_ORDERS | procedure',
    'routine LOG_TOOLS | library',
    'function OLD_ORDERS | table function | code only',
    'routine RATE_OF | scalar function',
    // the script's copies of ORDERS and CLOSE_ORDERS are no nodes, and their relations no edges
    'routine CLEAN_UP | procedure',
    'external REMOTE_TYPE | not in the workspace',
    'external ARCHIVE | not in the workspace',
    'systemView SYS.TABLES | system view',
    'external SEND_MAIL | not in the workspace',
    'external LOG_LINES | not in the workspace',
  ]);
  assert.equal(node(CODE, 'CLOSE_ORDERS').file, 'mem://ws/src/code/CLOSE_ORDERS.hdbprocedure');
  // a function whose file does not say what it returns
  const unknown = schemaGraph(indexOf({ 'F.hdbfunction': ['hdbfunction', 'FUNCTION F (A INTEGER) AS BEGIN END'] }));
  assert.deepEqual(unknown.nodes.map((n) => `${n.kind} ${n.detail}`), ['routine function']);
});

test('code: parameters and public members are the rows, and SQL built at run time is marked', () => {
  const rows = (name: string): string[] => node(CODE, name).columns.map((c) => [c.name, c.mode, c.type].filter((p) => p).join(' '));
  const close = node(CODE, 'CLOSE_ORDERS');
  assert.equal(close.rows, 'parameter');
  assert.deepEqual(rows('CLOSE_ORDERS'), [
    'IT_IDS IN TT_IDS',
    'IV_LOG IN REMOTE_TYPE',
    'CV_COUNT INOUT INTEGER',
    'ET_OPEN OUT TABLE (ID INTEGER, AMOUNT DECIMAL(15, 2))',
  ]);
  const text = CODE_FILES['src/code/CLOSE_ORDERS.hdbprocedure'][1];
  assert.equal(text.slice(close.columns[2].nameStart, close.columns[2].nameEnd), 'CV_COUNT');
  assert.equal(close.dynamicSql, true);
  assert.equal(close.title, 'CLOSE_ORDERS\nprocedure\nsrc/code/CLOSE_ORDERS.hdbprocedure\nBuilds SQL at run time: the objects it uses are not all known.');

  const library = node(CODE, 'LOG_TOOLS');
  assert.deepEqual([library.rows, library.dynamicSql], ['member', undefined]);
  assert.deepEqual(rows('LOG_TOOLS'), ['WRITE_LINE procedure', 'LAST_LINE function']);
  assert.deepEqual(rows('RATE_OF'), ['IV_CURRENCY IN NVARCHAR(3)']);
  // a table function has the columns of what it returns
  assert.deepEqual([node(CODE, 'OLD_ORDERS').rows, rows('OLD_ORDERS')], [undefined, ['ID INTEGER']]);

  const cut = node(schemaGraph(indexOf({ 'P.hdbprocedure': ['hdbprocedure', 'PROCEDURE P (IN A INTEGER, IN A INTEGER) AS BEGIN END'] })), 'P');
  assert.equal(cut.columnsComplete, false);
  assert.match(cut.title, /\nThe list misses parameters of the object\.$/);
});

test('code: one edge per kind of relation, with its label, place and tooltip', () => {
  const codeEdges = CODE.edges.filter((e) => ['reads', 'writes', 'calls', 'parameter-type'].includes(e.kind));
  // the data model comes first
  assert.deepEqual(CODE.edges.slice(0, CODE.edges.length - codeEdges.length).map((e) => e.kind), ['view-source', 'foreign-key']);
  assert.deepEqual(edgesOf({ nodes: CODE.nodes, edges: codeEdges }), [
    'parameter-type CLOSE_ORDERS -> TT_IDS',
    'parameter-type CLOSE_ORDERS -> REMOTE_TYPE',
    'reads CLOSE_ORDERS -> ORDERS',
    // through S_CUSTOMERS, and then by its own name: one edge; the sequence has none
    'reads CLOSE_ORDERS -> CUSTOMERS',
    'writes CLOSE_ORDERS -> ORDERS',
    'calls CLOSE_ORDERS -> RATE_OF',
    'writes CLOSE_ORDERS -> ARCHIVE',
    'reads CLOSE_ORDERS -> OLD_ORDERS',
    'calls CLOSE_ORDERS -> OLD_ORDERS',
    'reads CLOSE_ORDERS -> SYS.TABLES',
    'calls CLOSE_ORDERS -> SEND_MAIL',
    'calls CLOSE_ORDERS -> LOG_TOOLS',
    'writes LOG_TOOLS -> LOG_LINES',
    'reads LOG_TOOLS -> LOG_LINES',
    'parameter-type OLD_ORDERS -> TT_IDS',
    'reads OLD_ORDERS -> ORDERS',
    'reads OPEN_ORDERS -> ORDERS',
    'writes CLEAN_UP -> CUSTOMERS',
  ]);
  const edge = (kind: string, to: string) => codeEdges.find((e) => e.kind === kind && e.from === codeId('CLOSE_ORDERS') && e.to === codeId(to))!;
  assert.deepEqual(
    [edge('reads', 'ORDERS'), edge('writes', 'ORDERS'), edge('calls', 'RATE_OF'), edge('parameter-type', 'TT_IDS')].map((e) => `${e.label}: ${e.title}`),
    [
      'reads: CLOSE_ORDERS reads ORDERS',
      'writes: CLOSE_ORDERS writes ORDERS',
      'calls: CLOSE_ORDERS calls RATE_OF',
      'parameter type: CLOSE_ORDERS uses TT_IDS as the type of a parameter or result',
    ]
  );
  assert.equal(edge('reads', 'CUSTOMERS').title, 'CLOSE_ORDERS reads CUSTOMERS\nThrough the synonym S_CUSTOMERS');
  const writes = edge('writes', 'ORDERS');
  const text = CODE_FILES['src/code/CLOSE_ORDERS.hdbprocedure'][1];
  assert.equal(writes.file, 'mem://ws/src/code/CLOSE_ORDERS.hdbprocedure');
  assert.equal(text.slice(writes.start - 'UPDATE '.length, writes.end), 'UPDATE ORDERS');
  assert.ok(codeEdges.every((e) => !e.ends && !e.identifying && !e.sourceColumns));
  // what the workspace does not define, by what the routine does with it
  assert.match(node(CODE, 'ARCHIVE').title, /The workspace defines no table or view ARCHIVE\.$/);
  assert.match(node(CODE, 'SEND_MAIL').title, /The workspace defines no procedure or function SEND_MAIL\.$/);
  assert.match(node(CODE, 'REMOTE_TYPE').title, /The workspace defines no table type or table REMOTE_TYPE\.$/);
  // a system view with arguments is read, not called; a procedure of the repository is no view
  const other = new SchemaIndex();
  other.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
  const g = schemaGraph(
    indexOf({ 'P.hdbprocedure': ['hdbprocedure', 'PROCEDURE P () AS BEGIN SELECT * FROM SYS.TABLES(1); CALL "_SYS_BIC"."app/LOAD"(); END'] }, other)
  );
  assert.deepEqual(edgesOf(g), ['reads P -> SYS.TABLES', 'calls P -> _SYS_BIC.app/LOAD']);
  assert.match(node(g, '_SYS_BIC.app/LOAD').title, /not in the workspace\nThe workspace defines no procedure or function/);
});

test('code: without Routines a diagram is the data model alone', () => {
  const d = selectDiagram(CODE);
  assert.deepEqual(shown(d), ['CUSTOMERS', 'OPEN_TOTALS', 'ORDERS', 'TT_IDS', 'OPEN_ORDERS']);
  assert.deepEqual(edgesOf(d), ['view-source OPEN_TOTALS -> OPEN_ORDERS', 'foreign-key ORDERS -> CUSTOMERS']);
  // the relation filters change nothing about that
  assert.deepEqual(selectDiagram(CODE, { relations: ['reads', 'writes', 'calls', 'parameter-type'] }).edges, []);
  // expanding a table: routines join it only with their kind
  const orders = { name: 'ORDERS', folder: 'src/ORDERS.hdbtable', expanded: [codeId('ORDERS')] };
  assert.deepEqual(shown(selectDiagram(CODE, orders)), ['CUSTOMERS context', 'ORDERS']);
  assert.deepEqual(shown(selectDiagram(CODE, { ...orders, ...ALL_CODE })), [
    'CUSTOMERS context +1',
    'ORDERS',
    'OPEN_ORDERS context +1',
    'CLOSE_ORDERS context +3',
    'OLD_ORDERS context +1',
    'REMOTE_TYPE',
    'ARCHIVE',
    'SYS.TABLES',
    'SEND_MAIL',
  ]);
  // a table function of the code needs both kinds
  assert.ok(!names(selectDiagram(CODE, { kinds: NODE_KINDS.filter((k) => k !== 'function') })).includes('OLD_ORDERS'));
  assert.ok(names(selectDiagram(CODE, ALL_CODE)).includes('OLD_ORDERS'));
});

test('code: one line for all that a routine does with an object', () => {
  const line = (relations?: readonly ('reads' | 'writes' | 'calls')[], to = 'ORDERS') =>
    selectDiagram(CODE, { ...ALL_CODE, ...(relations ? { relations } : {}) }).edges.filter((e) => e.from === codeId('CLOSE_ORDERS') && e.to === codeId(to));
  const [both, ...rest] = line();
  assert.equal(rest.length, 0);
  assert.deepEqual([both.kind, both.label, both.title], ['writes', 'reads, writes', 'CLOSE_ORDERS reads ORDERS\nCLOSE_ORDERS writes ORDERS']);
  // it shows the place of the write
  const writes = CODE.edges.find((e) => e.kind === 'writes' && e.to === codeId('ORDERS'))!;
  assert.deepEqual([both.id, both.start], [writes.id, writes.start]);
  assert.deepEqual(line(['reads']).map((e) => `${e.kind} ${e.label}`), ['reads reads']);
  assert.deepEqual(line(['writes']).map((e) => `${e.kind} ${e.label}`), ['writes writes']);
  // a table function after FROM is read and called
  assert.deepEqual(line(undefined, 'OLD_ORDERS').map((e) => `${e.kind} ${e.label}`), ['reads reads, calls']);
});

/** The columns of the line from the procedure `P` with the statements `body` to `to`; its label stands before its tooltip. */
function columnsOfLine(body: string, to: string, relations?: readonly ('reads' | 'writes')[]): LineColumns & { readonly label?: string } {
  const text = `PROCEDURE P () AS BEGIN\n${body}\nEND`;
  const wide = Array.from({ length: 14 }, (_, i) => `C${i + 1} INTEGER`);
  const index = indexOf({
    'ORDERS.hdbtable': ['hdbtable', 'COLUMN TABLE ORDERS (ID INTEGER, STATUS INTEGER, AMOUNT INTEGER)'],
    'WIDE.hdbtable': ['hdbtable', `COLUMN TABLE WIDE (${wide.join(', ')})`],
    'S_ORDERS.hdbsynonym': ['hdbsynonym', '{ "S_ORDERS": { "target": { "object": "ORDERS" } } }'],
    'P.hdbprocedure': ['hdbprocedure', text],
  });
  const graph = schemaGraph(index);
  const d = selectDiagram(graph, { ...ALL_CODE, ...(relations ? { relations } : {}) });
  const routine = node(d, 'P');
  const edge = d.edges.find((e) => e.from === routine.id && e.to === node(d, to).id);
  assert.ok(edge, `a line to ${to}`);
  return { ...lineColumns(edge, graph, routineColumns(text, routine.start!, routine.end!, index)), label: edge.label };
}

test('code: the tooltip of a line names the columns that the routine reads and writes', () => {
  const columns = (body: string, to = 'ORDERS', relations?: readonly ('reads' | 'writes')[]): string[] => columnsOfLine(body, to, relations).title.split('\n');
  assert.deepEqual(columns('SELECT ID INTO a FROM ORDERS;'), ['P reads ORDERS', 'Reads the column ID']);
  assert.deepEqual(columns('SELECT ID INTO a FROM ORDERS WHERE STATUS = 1;'), ['P reads ORDERS', 'Reads the columns ID, STATUS']);
  assert.deepEqual(columns('SELECT * INTO a FROM ORDERS;'), ['P reads ORDERS', 'Reads every column (*)']);
  assert.deepEqual(columns('SELECT COUNT(*) INTO a FROM ORDERS;'), ['P reads ORDERS', 'Reads rows, and no column by its name']);
  // the names of a synonym belong to its table
  assert.deepEqual(columns('SELECT ID INTO a FROM ORDERS; SELECT STATUS INTO a FROM S_ORDERS;'), ['P reads ORDERS', 'Reads the columns ID, STATUS']);

  // a line that only writes names what its WHERE reads
  assert.deepEqual(columns('UPDATE ORDERS SET STATUS = 1;'), ['P writes ORDERS', 'Writes the column STATUS']);
  assert.deepEqual(columns('UPDATE ORDERS SET STATUS = 1 WHERE ID = 2;'), ['P writes ORDERS', 'Reads the column ID', 'Writes the column STATUS']);
  assert.deepEqual(columns('INSERT INTO ORDERS VALUES (1, 2, 3);'), ['P writes ORDERS', 'Writes every column (rows without a column list)']);
  assert.deepEqual(columns('DELETE FROM ORDERS;'), ['P writes ORDERS', 'Deletes rows, and writes no column by its name']);
  const both = 'SELECT AMOUNT INTO a FROM ORDERS; INSERT INTO ORDERS (ID, STATUS) VALUES (1, 2);';
  assert.deepEqual(columns(both), ['P reads ORDERS', 'P writes ORDERS', 'Reads the column AMOUNT', 'Writes the columns ID, STATUS']);
  assert.equal(columnsOfLine(both, 'ORDERS').label, 'reads, writes');
  // with Writes unchecked the line says what is read alone
  const reading = columnsOfLine(both, 'ORDERS', ['reads']);
  assert.deepEqual([reading.title, reading.reads, reading.writes], ['P reads ORDERS\nReads the column AMOUNT', ['AMOUNT'], []]);
});

test('code: the tooltip of a line cuts a long list of columns, and the marks have them all', () => {
  const select = (n: number): LineColumns => columnsOfLine(`SELECT ${Array.from({ length: n }, (_, i) => `C${i + 1}`).join(', ')} INTO a FROM WIDE;`, 'WIDE');
  const names = 'C1, C2, C3, C4, C5, C6, C7, C8, C9, C10, C11, C12';
  assert.equal(select(13).title, `P reads WIDE\nReads the columns ${names}, C13`);
  const long = select(14);
  assert.equal(long.title, `P reads WIDE\nReads the columns ${names} and 2 more`);
  assert.equal(long.reads.length, 14);
});

test('code: the tooltip of a line says that columns may be missing', () => {
  const unmatched = 'Columns may be missing: some names could not be matched to an object.';
  // the workspace does not define ELSEWHERE, which alone may have WHAT
  const join = 'SELECT ID, WHAT INTO a, b FROM ORDERS JOIN ELSEWHERE AS e ON e.X = 1;';
  assert.deepEqual(columnsOfLine(join, 'ORDERS').title.split('\n'), ['P reads ORDERS', 'Reads the column ID']);
  assert.deepEqual(columnsOfLine(join, 'ELSEWHERE').title.split('\n'), ['P reads ELSEWHERE', 'Reads the column X', unmatched]);
  // no column is known, so the line does not say that there is none
  assert.deepEqual(columnsOfLine('SELECT ID INTO a FROM ORDERS JOIN ORDERS AS o ON 1 = 1;', 'ORDERS').title.split('\n'), ['P reads ORDERS', unmatched]);
  assert.deepEqual(columnsOfLine("SELECT ID INTO a FROM ORDERS; EXEC 'DROP TABLE X' || a;", 'ORDERS').title.split('\n'), [
    'P reads ORDERS',
    'Reads the column ID',
    'Columns may be missing: the routine also builds SQL at run time.',
  ]);
});

test('code: routines count in the limit, and Show in Database Diagram on one checks its kind', () => {
  assert.equal(selectDiagram(CODE, {}, 5).tooMany, undefined);
  assert.deepEqual(selectDiagram(CODE, ALL_CODE, 9).tooMany, { count: 10, limit: 9 });
  const inScript = nodesOfFile(CODE, 'mem://ws/zz.sql');
  assert.deepEqual(inScript.map((n) => n.label), ['CLEAN_UP']);
  const model = NODE_KINDS.filter((k) => k !== 'routine');
  assert.deepEqual(kindsForFocus(model, inScript), NODE_KINDS);
  assert.deepEqual(kindsForFocus(model, [node(CODE, 'ORDERS')]), model);
  // a table function: its own kind, and the code for what it reads
  assert.deepEqual(kindsForFocus(['table'], [node(CODE, 'OPEN_ORDERS')]), ['table', 'function', 'routine']);
  // what the workspace does not define comes with the procedure that uses it (§3.3)
  const d = selectDiagram(CODE, { focus: [codeId('LOG_TOOLS')], kinds: kindsForFocus(model, [node(CODE, 'LOG_TOOLS')]) });
  assert.deepEqual(shown(d), ['CLOSE_ORDERS +5', 'LOG_TOOLS focus', 'REMOTE_TYPE', 'ARCHIVE', 'SYS.TABLES', 'SEND_MAIL', 'LOG_LINES']);
});

test('code: the nodes of a script in the order of the file, tables and routines together', () => {
  const g = schemaGraph(indexOf({ 's.sql': ['hanasql', 'CREATE PROCEDURE P () AS BEGIN DELETE FROM T; END;\nCREATE TABLE T (ID INTEGER);'] }));
  assert.deepEqual(nodesOfFile(g, 'mem://ws/s.sql').map((n) => n.label), ['P', 'T']);
});

// ---------------------------------------------------------------------------
// Mermaid (§5.2)
// ---------------------------------------------------------------------------

test('Mermaid: a routine with its parameters or members, and the lines of the code with their labels', () => {
  const d = selectDiagram(CODE, { ...ALL_CODE, focus: [codeId('LOG_TOOLS'), codeId('CLOSE_ORDERS')] });
  const text = diagramToMermaid(d);
  assert.ok(
    text.includes(
      [
        '    CLOSE_ORDERS {',
        '        TT_IDS IT_IDS "IN"',
        '        REMOTE_TYPE IV_LOG "IN"',
        '        INTEGER CV_COUNT "INOUT"',
        '        TABLE(IDINTEGER_AMOUNTDECIMAL(15_2)) ET_OPEN "TABLE (ID INTEGER, AMOUNT DECIMAL(15, 2)); OUT"',
        '    }',
        '    LOG_TOOLS {',
        '        procedure WRITE_LINE',
        '        function LAST_LINE',
        '    }',
      ].join('\n')
    ),
    text
  );
  assert.ok(text.includes('    CLOSE_ORDERS }o..o{ ORDERS : "reads, writes"\n'));
  assert.ok(text.includes('    CLOSE_ORDERS }o..o{ TT_IDS : "parameter type"\n'));
  assert.ok(text.includes('    CLOSE_ORDERS }o..o{ LOG_TOOLS : "calls"\n'));
});

test('Mermaid: a system view writes its columns only when its box shows them all', () => {
  const g = withSystemViews(READERS, ['hdi']);
  const d = selectDiagram(g, { name: 'BySchema' });
  const view = node(g, 'SYS.ADAPTERS').id;
  /** The lines of the system view's entity, without its closing brace. */
  const entity = (text: string): string => {
    const lines = text.split('\n');
    const start = lines.findIndex((l) => l.startsWith('    SYS_ADAPTERS'));
    const end = lines[start].endsWith('{') ? lines.indexOf('    }', start) : start + 1;
    return lines.slice(start, end).join('\n');
  };
  // the box starts with its header and the ▸ row: the entity is bare
  assert.equal(entity(diagramToMermaid(d)), '    SYS_ADAPTERS["SYS.ADAPTERS"]');
  assert.equal(entity(diagramToMermaid(d, { [view]: 'none' })), '    SYS_ADAPTERS["SYS.ADAPTERS"]');
  assert.equal(
    entity(diagramToMermaid(d, { [view]: 'all' })),
    [
      '    SYS_ADAPTERS["SYS.ADAPTERS"] {',
      '        NVARCHAR(64) ADAPTER_NAME',
      '        NVARCHAR(1000) PROPERTIES',
      '        NCLOB CONFIGURATION',
      '        VARCHAR(5) IS_SYSTEM_ADAPTER',
      '        VARCHAR(5) IS_ESS_DEFINITION_SUPPORTED',
    ].join('\n')
  );
  // the view that reads it keeps its columns, as any other box
  assert.match(diagramToMermaid(d), /^ {4}p__BySchema\["p::BySchema"\] \{$/m);
});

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
      'k.hdbtable': ['hdbtable', 'COLUMN TABLE K (ID INTEGER PRIMARY KEY, A INTEGER REFERENCES L, B INTEGER NOT NULL REFERENCES L) WITH ASSOCIATIONS (JOIN L ON L.ID = A, MANY TO MANY JOIN L AS M ON M.ID = B)'],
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
    // SQL without a cardinality is MANY TO ONE
    'K }o..o| L : "L"',
    'K }o..o{ L : "M"',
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

// ---------------------------------------------------------------------------
// Export (§5)
// ---------------------------------------------------------------------------

test('export: the extension of the chosen file picks the format, in any letter case', () => {
  assert.deepEqual(exportFormat('/w/database-diagram.svg'), { format: 'svg', path: '/w/database-diagram.svg' });
  assert.deepEqual(exportFormat('/w/Diagram.SVG'), { format: 'svg', path: '/w/Diagram.SVG' });
  assert.deepEqual(exportFormat('/w/database-diagram.png'), { format: 'png', path: '/w/database-diagram.png' });
  assert.deepEqual(exportFormat('/w/Diagram.PNG'), { format: 'png', path: '/w/Diagram.PNG' });
  assert.deepEqual(exportFormat('/w/orders.mmd'), { format: 'mermaid', path: '/w/orders.mmd' });
  assert.deepEqual(exportFormat('/w/orders.MMD'), { format: 'mermaid', path: '/w/orders.MMD' });
  assert.deepEqual(exportFormat('/w/README.md'), { format: 'markdown', path: '/w/README.md' });
  assert.deepEqual(exportFormat('/w/notes.Markdown'), { format: 'markdown', path: '/w/notes.Markdown' });
  // a dialog without file types: no extension, or another one, gets the SVG
  assert.deepEqual(exportFormat('/w/diagram'), { format: 'svg', path: '/w/diagram.svg' });
  assert.deepEqual(exportFormat('/w/diagram.txt'), { format: 'svg', path: '/w/diagram.txt.svg' });
  assert.deepEqual(exportFormat('/w/v1.2/diagram'), { format: 'svg', path: '/w/v1.2/diagram.svg' });
});

/** A PNG size within the limits of §5.3. */
const assertWithinLimits = (size: { width: number; height: number }): void => {
  assert.ok(size.width <= PNG_MAX_SIDE && size.height <= PNG_MAX_SIDE, `${size.width} x ${size.height}: a side too long`);
  assert.ok(size.width * size.height <= PNG_MAX_PIXELS, `${size.width} x ${size.height}: too many pixels`);
};

test('export: a PNG is twice the size of the SVG, or the largest image within the limits of a canvas', () => {
  assert.deepEqual(pngSize(640, 480), { scale: 2, width: 1280, height: 960 });
  // fractions round down
  assert.deepEqual(pngSize(100.7, 50.2), { scale: 2, width: 201, height: 100 });
  // wide and tall: the long side fits
  const wide = pngSize(20000, 300);
  assert.equal(wide.width, PNG_MAX_SIDE);
  assert.ok(wide.scale < 1);
  assertWithinLimits(wide);
  const tall = pngSize(400, 9000);
  assert.equal(tall.height, PNG_MAX_SIDE);
  assert.ok(tall.scale > 1 && tall.scale < 2);
  assertWithinLimits(tall);
  // large: the pixels fit, nearly all of them used
  for (const [w, h] of [[5000, 4000], [12000, 9000], [7777, 3333]] as const) {
    const large = pngSize(w, h);
    assertWithinLimits(large);
    assert.ok(large.width * large.height > PNG_MAX_PIXELS * 0.999, `${w} x ${h}: ${large.width} x ${large.height}`);
    assert.ok(Math.abs(large.width / large.height - w / h) < 0.01, 'the same proportions');
  }
  // an empty diagram: one pixel
  assert.deepEqual({ width: pngSize(0, 0).width, height: pngSize(0, 0).height }, { width: 1, height: 1 });
});

test('export: the PNG of a diagram of 300 related objects stays within the limits of a canvas', async () => {
  const run = await engine();
  // 30 parts of 10 related boxes, packed side by side: drawn larger than the SVG, its texts stay readable
  const parts: [number, number][] = [];
  for (let c = 0; c < 30; c++) for (let j = 1; j < 10; j++) parts.push([c * 10 + j, c * 10 + (j % 3 === 0 ? 0 : j - 1)]);
  const packed = boxes(300, parts);
  const packedLayout = computeLayout(run, packed);
  assertBoxesPlaced(packed, packedLayout);
  const packedSize = pngSize(packedLayout.width, packedLayout.height);
  assertWithinLimits(packedSize);
  assert.ok(packedSize.scale >= 1, `${packedLayout.width} x ${packedLayout.height} at ${packedSize.scale}`);
  // a tree whose last layer holds 200 boxes: one tall layer, drawn smaller than the SVG to fit
  const tree = boxes(300, Array.from({ length: 299 }, (_, i): [number, number] => [i + 1, Math.floor((i + 1) / 3)]));
  const treeLayout = computeLayout(run, tree);
  assertBoxesPlaced(tree, treeLayout);
  const treeSize = pngSize(treeLayout.width, treeLayout.height);
  assertWithinLimits(treeSize);
  assert.ok(treeSize.scale < 1 && treeSize.height === PNG_MAX_SIDE, `${treeLayout.width} x ${treeLayout.height} at ${treeSize.scale}`);
});
