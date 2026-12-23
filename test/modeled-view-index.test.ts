/**
 * Attribute and analytic views `[XSC]` in the workspace index (`docs/specs/diagnostics/workspace-index.md` §2.16), and in
 * the features that read it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { fullNameOf, SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';
import { schemaGraph } from '../src/diagram/database-diagram';
import { artifactCompletions, artifactDefinitions, artifactHover } from '../src/sql/artifact-objects';
import { getSqlCompletions, getSqlHover } from '../src/sql/intellisense-core';
import { systemViewReader } from '../src/sql/object-intellisense';
import { ObjectHierarchy } from '../src/sql/object-hierarchy';
import { mentions, ObjectReferences } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';
import { findWorkspaceDefinitions, workspaceSymbols } from '../src/sql/workspace-intellisense';
import { REPO_ROOT } from './helpers/conformance';

const ROOT = 'mem://ws';
type Files = Readonly<Record<string, string>>;

const fileOf = (key: string, text: string): SiteFile => {
  const suffix = key.slice(key.lastIndexOf('.') + 1);
  return { file: `${ROOT}/${key}`, root: ROOT, path: key, languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
};

class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];

  constructor(files: Files) {
    this.index.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
    this.files = Object.entries(files).map(([key, text]) => fileOf(key, text));
    for (const f of this.files) this.index.set(f.file, extractSchemaContent(f));
  }

  /** The file and offset of `<path>: <text with |>`. */
  at(cursor: string): { file: SiteFile; offset: number } {
    const [, key, marked] = /^(\S+): ([^]*)$/.exec(cursor)!;
    const file = this.files.find((f) => f.path === key);
    assert.ok(file, key);
    const start = file.text.indexOf(marked.replace('|', ''));
    assert.ok(start >= 0, cursor);
    return { file, offset: start + marked.indexOf('|') };
  }

  view(name: string): IndexedObject {
    const found = this.index.objects().filter((o) => o.name === name);
    assert.equal(found.length, 1, name);
    return found[0];
  }

  /** `<name>[ <type>]` of each column. */
  columns(name: string): string[] {
    return this.view(name).columns!.map((c) => (c.type ? `${c.name} ${c.type}` : c.name));
  }
}

// ---- the XML ---------------------------------------------------------------------------------------------------------

/** `ID=COLUMN attribute="value"`: a column that reads `COLUMN` (else `ID`) of the table `table`, `S.T` or `S.T~ALIAS`. */
const mapped = (tag: 'attribute' | 'measure', table: string, text: string): string => {
  const [names, ...attributes] = text.split(' ');
  const [id, column = id] = names.split('=');
  return `<${tag} id="${id}" ${attributes.join(' ')}><${tag === 'attribute' ? 'key' : 'measure'}Mapping ${tableOf(table)} columnName="${column}"/></${tag}>`;
};
const tableOf = (table: string): string => {
  const [, schema, name, alias] = /^(\w+)\.([^~]+)(?:~(\w+))?$/.exec(table)!;
  return `schemaName="${schema}" columnObjectName="${name}"${alias ? ` alias="${alias}"` : ''}`;
};
const foundation = (tables: readonly string[]): string =>
  `<privateDataFoundation><tableProxies>${tables.map((t) => `<tableProxy><table ${tableOf(t)}/></tableProxy>`).join('')}</tableProxies><joins/></privateDataFoundation>`;

/** An attribute view with the columns `attributes` of the first of `tables`. */
const attributeView = (id: string, tables: readonly string[], attributes: readonly string[], rest = ''): string =>
  `<Dimension:dimension xmlns:Dimension="http://www.sap.com/ndb/BiModelDimension.ecore" id="${id}"><attributes>${attributes.map((a) => mapped('attribute', tables[0], a)).join('')}</attributes>${rest}${foundation(tables)}</Dimension:dimension>`;

interface Analytic {
  readonly tables?: readonly string[];
  readonly attributes?: readonly string[];
  readonly measures?: readonly string[];
  readonly rest?: string;
  readonly variables?: string;
  /** The URI of an attribute view, and its columns: `NAME=ALIAS attribute="value"`. */
  readonly joins?: readonly (readonly [string, ...string[]])[];
}
const analyticView = (id: string, { tables = ['SHOP.ORDERS'], attributes = [], measures = [], rest = '', variables = '', joins = [] }: Analytic): string =>
  `<Cube:cube xmlns:Cube="http://www.sap.com/ndb/BiModelCube.ecore" id="${id}"><localVariables>${variables}</localVariables><privateMeasureGroup id="MeasureGroup"><attributes>${attributes
    .map((a) => mapped('attribute', tables[0], a))
    .join('')}</attributes>${foundation(tables)}<baseMeasures>${measures.map((m) => mapped('measure', tables[0], m)).join('')}</baseMeasures>${rest}<sharedDimensions>${joins
    .map(
      ([uri, ...columns]) =>
        `<logicalJoin associatedObjectUri="${uri}"><attributes><attributeRef>#CITY_ID</attributeRef></attributes><associatedAttributeNames><attributeName>CITY_ID</attributeName></associatedAttributeNames><associatedAttributeFeatures>${columns
          .map((c) => {
            const [names, ...attributes] = c.split(' ');
            const [name, alias] = names.split('=');
            return `<attributeReference${alias ? ` alias="${alias}"` : ''} attributeName="${name}" ${attributes.join(' ')}/>`;
          })
          .join('')}</associatedAttributeFeatures></logicalJoin>`
    )
    .join('')}</sharedDimensions></privateMeasureGroup></Cube:cube>`;

const TABLES = `CREATE COLUMN TABLE "SHOP"."ORDERS" (ID INTEGER, CITY_ID INTEGER, AMOUNT DECIMAL(15, 2), PIECES TINYINT, NOTE NVARCHAR(40));
CREATE COLUMN TABLE "SHOP"."CITIES" (CITY_ID INTEGER, NAME NVARCHAR(60), REGION NVARCHAR(20));`;
const CITY = '/acme.shop/attributeviews/AT_CITY';
const FILES: Files = {
  'acme/data/tables.sql': TABLES,
  'acme/shop/AT_CITY.attributeview': attributeView('AT_CITY', ['SHOP.CITIES'], ['CITY_ID key="true"', 'CITY=NAME', 'REGION']),
  'acme/shop/AN_ORDERS.analyticview': analyticView('AN_ORDERS', {
    attributes: ['ID', 'ORDER_CITY=CITY_ID hidden="true"'],
    measures: ['AMOUNT aggregationType="sum"'],
    joins: [[CITY, 'REGION=CITY_REGION']],
  }),
};

// ---- extraction ------------------------------------------------------------------------------------------------------

test('both views: name, columns, sources, and what is not relied on', () => {
  const ws = new Workspace(FILES);
  for (const name of ['AT_CITY', 'AN_ORDERS']) {
    const o = ws.view(name);
    assert.deepEqual([o.kind, o.schema, o.namespace, fullNameOf(o, ws.index.namespaceOf(o))], ['view', '_SYS_BIC', null, `acme.shop/${name}`]);
    assert.deepEqual([o.columnsComplete, o.columnsOrdered, o.columnsRevisable], [true, false, true]);
    assert.ok(o.columns!.every((c) => c.certainType === '' && !c.key));
    const text = ws.files.find((f) => f.file === o.file)!.text;
    assert.equal(text.slice(o.nameStart, o.nameEnd), name);
    assert.equal(text.slice(o.columns![0].nameStart, o.columns![0].nameEnd), o.columns![0].name);
  }
  assert.deepEqual(ws.columns('AT_CITY'), ['CITY_ID INTEGER', 'CITY NVARCHAR(60)', 'REGION NVARCHAR(20)']);
  assert.deepEqual(ws.columns('AN_ORDERS'), ['ID INTEGER', 'AMOUNT DECIMAL(15, 2)', 'CITY_ID INTEGER', 'CITY NVARCHAR(60)', 'CITY_REGION NVARCHAR(20)']);
  const text = FILES['acme/shop/AN_ORDERS.analyticview'];
  assert.deepEqual(ws.view('AN_ORDERS').relations!.map(({ start, end, ...r }) => [r, text.slice(start, end).slice(0, 12)]), [
    [{ kind: 'view-source', target: { schema: 'SHOP', name: 'ORDERS' }, written: 'SHOP.ORDERS' }, '<table schem'],
    [{ kind: 'view-source', target: { schema: '_SYS_BIC', name: 'acme.shop/AT_CITY' }, written: CITY }, '<logicalJoin'],
  ]);
  assert.deepEqual(ws.index.relations().map((r) => [r.source?.name, r.target?.name]), [['AT_CITY', 'CITIES'], ['AN_ORDERS', 'ORDERS'], ['AN_ORDERS', 'AT_CITY']]);
});

test('the name in the catalog finds the view, in its package only', () => {
  const { index } = new Workspace(FILES);
  const find = (schema: string | undefined, name: string): string[] => index.lookup({ ...(schema ? { schema } : {}), name }).map((o) => o.name);
  assert.deepEqual(find('_SYS_BIC', 'acme.shop/AN_ORDERS'), ['AN_ORDERS']);
  assert.deepEqual(find('_SYS_BIC', 'shop/AT_CITY'), ['AT_CITY']);
  assert.deepEqual(find('_SYS_BIC', 'acme.data/AN_ORDERS'), []);
  assert.deepEqual(find('SHOP', 'acme.shop/AN_ORDERS'), []);
  // the calculation view that the repository may create on top
  assert.deepEqual(find('_SYS_BIC', 'acme.shop/AN_ORDERS/olap'), []);
});

test('types: stated, of the column that is read, by the aggregation, and of the base measure', () => {
  const measures = '<calculatedMeasures><measure id="NET" datatype="DECIMAL" length="13" scale="2" aggregationType="sum"/><measure id="OPEN"/></calculatedMeasures>'
    + '<restrictedMeasures><measure id="ULM" baseMeasure="#AMOUNT"/><measure id="ULM_NET" baseMeasure="#NET"/><measure id="ULM_COUNT" baseMeasure="#LINES"/><measure id="LOST" baseMeasure="#GONE"/><measure id="LOOP" baseMeasure="#LOOP"/></restrictedMeasures>'
    + '<calculatedAttributes><calculatedAttribute id="YEAR"><keyCalculation datatype="INTEGER" length="5" scale="2"/></calculatedAttribute><calculatedAttribute id="DAY"><keyCalculation datatype="DATE" length="0"/></calculatedAttribute></calculatedAttributes>';
  const converted = mapped('measure', 'SHOP.ORDERS', 'EUR=AMOUNT aggregationType="sum"').replace('</measure>', '<currencyConversion/></measure>');
  const text = analyticView('AN', {
    attributes: ['NOTE', 'NO_COLUMN'],
    measures: ['AMOUNT aggregationType="sum"', 'HIGHEST=PIECES aggregationType="max"', 'PIECES aggregationType="sum"', 'LINES=ID aggregationType="count"', 'MEAN=ID aggregationType="sum" engineAggregation="avg"'],
    rest: measures,
  }).replace('</baseMeasures>', `${converted}</baseMeasures>`);
  assert.deepEqual(new Workspace({ 't.sql': TABLES, 'p/AN.analyticview': text }).columns('AN'), [
    'NOTE NVARCHAR(40)', 'NO_COLUMN', 'AMOUNT DECIMAL(15, 2)', 'HIGHEST TINYINT', 'PIECES', 'LINES', 'MEAN', 'EUR',
    'NET DECIMAL(13, 2)', 'OPEN', 'ULM DECIMAL(15, 2)', 'ULM_NET DECIMAL(13, 2)', 'ULM_COUNT', 'LOST', 'LOOP', 'YEAR INTEGER', 'DAY DATE',
  ]);
});

test('hidden columns: left out of a complete list of an analytic view, in part for an attribute view', () => {
  const facts = (files: Files, name: string): unknown[] => {
    const ws = new Workspace(files);
    return [ws.view(name).columnsComplete, ws.columns(name)];
  };
  const city = attributeView('AT_CITY', ['SHOP.CITIES'], ['CITY_ID', 'REGION hidden="true"']);
  assert.deepEqual(facts({ 'acme/shop/AT_CITY.attributeview': city }, 'AT_CITY'), [false, ['CITY_ID']]);
  const orders = (joins: Analytic['joins']): Files => ({
    'acme/shop/AT_CITY.attributeview': attributeView('AT_CITY', ['SHOP.CITIES'], ['CITY_ID', 'REGION']),
    'acme/shop/AN.analyticview': analyticView('AN', { attributes: ['ID', 'CITY_ID hidden="true"'], measures: ['AMOUNT hidden="true"'], joins }),
  });
  // the visible column of the attribute view has the name of the hidden join column
  assert.deepEqual(facts(orders([[CITY]]), 'AN'), [true, ['ID', 'CITY_ID', 'REGION']]);
  assert.deepEqual(facts(orders([[CITY, 'REGION hidden="true"']]), 'AN'), [true, ['ID', 'CITY_ID']]);
  assert.deepEqual(facts({ ...orders([[CITY]]), 'acme/shop/AT_CITY.attributeview': city }, 'AN'), [false, ['ID', 'CITY_ID']]);
});

test('joined attribute views: a missing one, one name on both sides, one that is joined twice', () => {
  const orders = (joins: Analytic['joins'], attributes = ['ID']): Workspace =>
    new Workspace({ ...FILES, 'acme/shop/AN_ORDERS.analyticview': analyticView('AN_ORDERS', { attributes, joins }) });
  const missing = orders([['/acme.shop/attributeviews/AT_GONE'], ['/acme/AT_CITY'], ['']]);
  assert.deepEqual([missing.view('AN_ORDERS').columnsComplete, missing.columns('AN_ORDERS')], [false, ['ID INTEGER']]);
  assert.deepEqual(missing.view('AN_ORDERS').relations!.map((r) => r.written), ['SHOP.ORDERS', '/acme.shop/attributeviews/AT_GONE']);
  // both columns have the same type, or not
  assert.deepEqual(orders([[CITY]], ['CITY_ID', 'REGION=ID']).columns('AN_ORDERS'), ['CITY_ID INTEGER', 'REGION', 'CITY NVARCHAR(60)']);
  const twice = orders([[CITY, 'CITY_ID=A', 'CITY=B', 'REGION=C'], [CITY]]);
  assert.deepEqual(twice.columns('AN_ORDERS').map((c) => c.split(' ')[0]), ['ID', 'A', 'B', 'C', 'CITY_ID', 'CITY', 'REGION']);
  assert.equal(twice.view('AN_ORDERS').relations!.length, 2);
});

test('a table with two aliases is one source', () => {
  const ws = new Workspace({ 't.sql': TABLES, 'p/AT.attributeview': attributeView('AT', ['SHOP.CITIES', 'SHOP.CITIES~HOME', 'SHOP.ORDERS~O'], ['CITY_ID']) });
  assert.deepEqual(ws.view('AT').relations!.map((r) => r.written), ['SHOP.CITIES', 'SHOP.ORDERS']);
});

test('in part or no view: no attributes, no measure group, no id, the root of another file, damaged XML', () => {
  const read = (key: string, text: string): readonly IndexedObject[] => extractSchemaContent({ ...fileOf(key, text) }).objects;
  assert.equal(read('A.attributeview', '<Dimension:dimension id="A"/>')[0].columnsComplete, false);
  assert.equal(read('A.attributeview', '<Dimension:dimension id="A"><attributes><attribute/></attributes></Dimension:dimension>')[0].columnsComplete, false);
  assert.equal(read('A.analyticview', '<Cube:cube id="A"/>')[0].columns, undefined);
  // the file gives the name
  assert.equal(read('p/FILE.attributeview', '<Dimension:dimension id="OTHER"/>')[0].name, 'FILE');
  for (const text of ['', '{}', '<Dimension:dimension/>', '<Dimension:dimension id="">', '<Cube:cube id="A"/>', '<Calculation:scenario id="A"/>']) {
    assert.deepEqual(read('A.attributeview', text), [], text);
  }
  assert.deepEqual(read('A.analyticview', FILES['acme/shop/AT_CITY.attributeview']), []);
  const cut = FILES['acme/shop/AN_ORDERS.analyticview'];
  for (let end = 0; end < cut.length; end++) assert.doesNotThrow(() => read('A.analyticview', cut.slice(0, end)));
});

test('the samples: their columns, sources and parameter', () => {
  const sample = (name: string): string => fs.readFileSync(path.join(REPO_ROOT, 'samples/xs-classic', name), 'utf8');
  const ws = new Workspace({
    'app/shop/models/AT_SHOP.attributeview': sample('AT_SHOP.attributeview'),
    'app/shop/models/AN_ORDER_LINES.analyticview': sample('AN_ORDER_LINES.analyticview'),
  });
  assert.deepEqual(ws.columns('AT_SHOP'), ['SHOP_ID', 'SHOP_NAME', 'CITY', 'LABEL NVARCHAR(120)']);
  const lines = ws.view('AN_ORDER_LINES');
  assert.deepEqual(ws.columns('AN_ORDER_LINES'), ['LINE_ID', 'NET_PRICE', 'COUNTED_PRICE DECIMAL(15, 2)', 'NET_PRICE_ULM', 'SHOP_ID', 'SHOP_NAME', 'SHOP_CITY', 'LABEL NVARCHAR(120)']);
  assert.equal(lines.columnsComplete, true);
  assert.deepEqual(lines.inputParameters?.map((p) => [p.name, p.type, p.defaultValue]), [['IP_MIN_PRICE', 'DECIMAL(15, 2)', { text: '0' }]]);
  for (const name of ['AT_SHOP.attributeview', 'AN_ORDER_LINES.analyticview']) {
    assert.deepEqual(analyzeDocument({ text: sample(name), languageId: name.split('.')[1] }), [], name);
  }
});

// ---- SQL -------------------------------------------------------------------------------------------------------------

test('SQL: completion, hover and definition of the view, its columns and its parameters', () => {
  const variables = '<variable id="IP_YEAR" parameter="true"><variableProperties datatype="NVARCHAR" length="4" mandatory="true"/></variable>';
  const { index } = new Workspace({ ...FILES, 'acme/shop/AN_ORDERS.analyticview': FILES['acme/shop/AN_ORDERS.analyticview'].replace('<localVariables>', `<localVariables>${variables}`) });
  const labels = (marked: string): string[] => getSqlCompletions(marked.replace('|', ''), marked.indexOf('|'), { schemaIndex: index }).map((c) => c.label);
  const objects = labels('SELECT * FROM |');
  for (const name of ['AN_ORDERS', 'AT_CITY']) assert.ok(objects.some((l) => l.includes(name)), name);
  const columns = labels('SELECT v.| FROM _SYS_BIC."acme.shop/AN_ORDERS" AS v');
  for (const name of ['ID', 'AMOUNT', 'CITY_REGION']) assert.ok(columns.includes(name), `${name}: ${columns.join()}`);
  assert.ok(!columns.includes('ORDER_CITY') && !columns.includes('REGION'), columns.join());
  assert.ok(labels('SELECT ID FROM _SYS_BIC."acme.shop/AN_ORDERS" (|)').some((l) => l.includes('IP_YEAR')));

  const sql = 'SELECT CITY_REGION FROM "_SYS_BIC"."acme.shop/AN_ORDERS"';
  assert.match(getSqlHover(sql, sql.indexOf('AN_ORDERS'), { schemaIndex: index })!.markdown, /VIEW _SYS_BIC\."acme\.shop\/AN_ORDERS"[^]*AMOUNT[^]*IP_YEAR/);
  assert.match(getSqlHover(sql, sql.indexOf('CITY_REGION'), { schemaIndex: index })!.markdown, /CITY_REGION"? NVARCHAR\(20\)/);
  assert.deepEqual(findWorkspaceDefinitions(sql, sql.indexOf('AN_ORDERS'), index).map((l) => l.file), [`${ROOT}/acme/shop/AN_ORDERS.analyticview`]);
});

test('no diagnostic relies on the columns, in SQL and in a calculation view', () => {
  const { index } = new Workspace(FILES);
  const options = { schemaIndex: index };
  const sql = 'SELECT GONE, "row.count" FROM "_SYS_BIC"."acme.shop/AN_ORDERS";\nSELECT GONE FROM "_SYS_BIC"."acme.shop/AT_CITY";';
  const found = analyzeDocument({ text: sql, languageId: 'hanasql', options });
  assert.deepEqual(found.filter((d) => /GONE|row\.count/.test(d.message)), []);
  const text = '<Calculation:scenario xmlns:Calculation="x" id="CV"><dataSources><DataSource id="D" type="ANALYTIC_VIEW"><resourceUri>/acme.shop/analyticviews/AN_ORDERS</resourceUri></DataSource></dataSources><calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="P"><viewAttributes><viewAttribute id="X"/></viewAttributes><input node="#D"><mapping target="X" source="GONE"/></input></calculationView></calculationViews><logicalModel id="P"/></Calculation:scenario>';
  assert.deepEqual(analyzeDocument({ text, languageId: 'calculationview', options }).filter((d) => d.ruleId === 'HANA-LINT-108'), []);
});

// ---- the other features ----------------------------------------------------------------------------------------------

const calculationView = (id: string, uri: string): string =>
  `<Calculation:scenario id="${id}"><dataSources><DataSource id="D"><resourceUri>${uri}</resourceUri></DataSource></dataSources><logicalModel id="D"><attributes/><sharedDimensions/></logicalModel></Calculation:scenario>`;

test('Go to Symbol names the view and says which kind it is', () => {
  const { index } = new Workspace({ ...FILES, 'acme/shop/CV.calculationview': calculationView('CV', '') });
  assert.deepEqual(workspaceSymbols(index, '_SYS_BIC').map((s) => [s.name, s.container]).sort(), [
    ['_SYS_BIC.acme.shop/AN_ORDERS', 'analytic view'],
    ['_SYS_BIC.acme.shop/AT_CITY', 'attribute view'],
    ['_SYS_BIC.acme.shop/CV', 'calculation view'],
  ]);
});

test('the call hierarchy goes from a table over both views to the calculation view, and back', () => {
  const ws = new Workspace({ ...FILES, 'acme/shop/CV.calculationview': calculationView('CV', '/acme.shop/analyticviews/AN_ORDERS') });
  const hierarchy = new ObjectHierarchy(ws.index);
  const nodeAt = (cursor: string): Parameters<typeof hierarchy.incoming>[0] => {
    const { file, offset } = ws.at(cursor);
    const [node] = hierarchy.nodesAt(file, offset);
    assert.ok(node, cursor);
    return node;
  };
  const users = (cursor: string): string[] => {
    const node = nodeAt(cursor);
    const read = ws.files.filter((f) => (node.type === 'object' && f.file === node.object.file) || mentions(f.text, hierarchy.namesOf(node)));
    return hierarchy.incoming(node, read).map((c) => `${hierarchy.itemOf(c.node).name} (${hierarchy.itemOf(c.node).detail}) ${c.ranges.length}`);
  };
  // the table in its foundation and in the mapping of each of three columns
  assert.deepEqual(users('acme/data/tables.sql: "CIT|IES"'), ['_SYS_BIC.acme.shop/AT_CITY (attribute view · acme/shop/AT_CITY.attributeview) 4']);
  assert.deepEqual(users('acme/shop/AT_CITY.attributeview: id="AT_|CITY"'), ['_SYS_BIC.acme.shop/AN_ORDERS (analytic view · acme/shop/AN_ORDERS.analyticview) 1']);
  assert.deepEqual(users('acme/shop/AN_ORDERS.analyticview: id="AN_|ORDERS"'), ['_SYS_BIC.acme.shop/CV (calculation view · acme/shop/CV.calculationview) 1']);
  const { file } = ws.at('acme/shop/AN_ORDERS.analyticview: id="AN_|ORDERS"');
  assert.deepEqual(hierarchy.outgoing(nodeAt('acme/shop/AN_ORDERS.analyticview: id="AN_|ORDERS"'), file).map((c) => hierarchy.itemOf(c.node).name).sort(), ['SHOP.ORDERS', '_SYS_BIC.acme.shop/AT_CITY']);
});

test('the database diagram shows both views and what they read', () => {
  const { index } = new Workspace(FILES);
  const graph = schemaGraph(index);
  const label = new Map(graph.nodes.map((n) => [n.id, n.label]));
  assert.deepEqual(graph.nodes.map((n) => [n.label, n.detail]).sort(), [['AN_ORDERS', 'analytic view'], ['AT_CITY', 'attribute view'], ['CITIES', 'table of a script'], ['ORDERS', 'table of a script']]);
  assert.deepEqual(graph.edges.map((e) => `${label.get(e.from)} > ${label.get(e.to)}`).sort(), ['AN_ORDERS > AT_CITY', 'AN_ORDERS > ORDERS', 'AT_CITY > CITIES']);
});

test('files: Go to Definition and hover of a table and of an attribute view', () => {
  const ws = new Workspace(FILES);
  const definitions = (cursor: string): string[] => {
    const { file, offset } = ws.at(cursor);
    return artifactDefinitions(file, offset, ws.index).map((l) => (l.file ?? file.file).slice(ROOT.length + 1));
  };
  assert.deepEqual(definitions(`acme/shop/AN_ORDERS.analyticview: associatedObjectUri="/acme.shop/attributeviews/AT_|CITY"`), ['acme/shop/AT_CITY.attributeview']);
  assert.deepEqual(definitions('acme/shop/AT_CITY.attributeview: <keyMapping schemaName="SHOP" columnObjectName="CIT|IES"'), ['acme/data/tables.sql']);
  assert.deepEqual(definitions('acme/shop/AT_CITY.attributeview: columnName="NA|ME"'), []);
  const { file, offset } = ws.at('acme/shop/AT_CITY.attributeview: <table schemaName="SHOP" columnObjectName="CIT|IES"');
  assert.match(artifactHover(file, offset, ws.index)!.markdown, /TABLE CITIES \([^]*NVARCHAR\(60\)/);
});

test('completion: the path of each kind of view where a file may name it', () => {
  const labels = (key: string, marked: string): string[] => {
    const ws = new Workspace({ ...FILES, 'acme/shop/CV_BASE.calculationview': calculationView('CV_BASE', ''), [key]: marked.replace('|', '') });
    return artifactCompletions(ws.files.find((f) => f.path === key)!, marked.indexOf('|'), ws.index).map((i) => i.label).sort();
  };
  const [an, at] = ['/acme.shop/analyticviews/AN_ORDERS', CITY];
  for (const typed of ['|', '/acme.shop/analyticviews/AN|']) {
    assert.deepEqual(labels('acme/shop/CV.calculationview', calculationView('CV', typed)), [an, at, '/acme.shop/calculationviews/CV', '/acme.shop/calculationviews/CV_BASE'], typed);
  }
  // a star join takes calculation views alone, an analytic view attribute views
  const star = calculationView('CV', '').replace('<sharedDimensions/>', '<sharedDimensions><logicalJoin associatedObjectUri="|"/></sharedDimensions>');
  assert.deepEqual(labels('acme/shop/CV.calculationview', star), ['/acme.shop/calculationviews/CV', '/acme.shop/calculationviews/CV_BASE']);
  for (const typed of ['|', '/acme.shop/attributeviews/AT_|']) {
    assert.deepEqual(labels('acme/shop/AN.analyticview', analyticView('AN', { joins: [[typed]] })), [at], typed);
  }
  assert.deepEqual(labels('acme/shop/AN.analyticview', analyticView('AN', { rest: '<restriction><dimensionUri>|</dimensionUri></restriction>' })), [at]);
  // the tables of the schema, and no view of the repository
  assert.deepEqual(labels('acme/shop/AT.attributeview', attributeView('AT', ['SHOP.CITIES'], []).replace('"CITIES"', '"|"')), ['CITIES', 'ORDERS']);
  assert.deepEqual(labels('acme/shop/AN.analyticview', analyticView('AN', { variables: '<resourceUri>|</resourceUri>' })), []);
});

test('references and rename: the table changes in every mapping, the views and their columns do not', () => {
  const ws = new Workspace({ ...FILES, 'q.sql': 'SELECT CITY FROM "_SYS_BIC"."acme.shop/AT_CITY"' });
  const references = new ObjectReferences(ws.index);
  const targetAt = (cursor: string): Exclude<ReturnType<typeof references.targetAt>, null | { error: string }> => {
    const { file, offset } = ws.at(cursor);
    const target = references.targetAt(file, offset);
    assert.ok(target && !('error' in target), JSON.stringify(target));
    return target;
  };
  const read = (target: ReturnType<typeof targetAt>): SiteFile[] => ws.files.filter((f) => references.filesOf(target).includes(f.file) || mentions(f.text, references.namesOf(target)));
  const table = targetAt('acme/data/tables.sql: "CIT|IES"');
  const renamed = references.rename(table, read(table), 'TOWNS & CO');
  assert.ok('edits' in renamed, JSON.stringify(renamed));
  const file = ws.files.find((f) => f.path === 'acme/shop/AT_CITY.attributeview')!;
  let text = file.text;
  for (const e of renamed.edits.filter((x) => x.file === file.file).sort((a, b) => b.start - a.start)) {
    assert.equal(e.confirmation, undefined);
    text = text.slice(0, e.start) + e.newText + text.slice(e.end);
  }
  assert.equal(text, file.text.replaceAll('columnObjectName="CITIES"', 'columnObjectName="TOWNS &amp; CO"'));

  const view = targetAt('q.sql: "acme.shop/AT_|CITY"');
  assert.deepEqual(references.references(view, read(view), false).map((r) => r.file.slice(ROOT.length + 1)).sort(), ['acme/shop/AN_ORDERS.analyticview', 'q.sql']);
  assert.equal(references.refusal(view), "Attribute views can't be renamed yet.");
  assert.equal(references.refusal(targetAt('acme/shop/AN_ORDERS.analyticview: id="AN_|ORDERS"')), "Analytic views can't be renamed yet.");
  assert.equal(references.refusal(targetAt('q.sql: SELECT CI|TY')), "Columns of attribute views can't be renamed yet.");
});
