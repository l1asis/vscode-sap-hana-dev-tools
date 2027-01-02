/**
 * What a calculation view takes from other files (docs/specs/diagnostics/workspace-index.md §2.11): the types of its
 * columns from the data sources, and the columns of the shared dimensions of a star join.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, type FileSchemaContent } from '../src/analyzer/schema-index';
import { systemViewReader } from '../src/sql/object-intellisense';
import { findWorkspaceDefinitions, getWorkspaceCompletions, getWorkspaceHover, workspaceDocumentSymbols } from '../src/sql/workspace-intellisense';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';

type Files = Readonly<Record<string, string>>;

const ROOT = 'mem://ws';
/** A path that starts with `mem://` names its own workspace folder. */
function read(key: string, text: string): [string, FileSchemaContent] {
  const [, root, path] = /^(mem:\/\/\w+)\/(.*)$/.exec(key) ?? ['', ROOT, key];
  const languageId = path.endsWith('.sql') ? 'hanasql' : path.split('.').pop()!;
  return [`${root}/${path}`, extractSchemaContent({ text, languageId, file: `${root}/${path}`, root, path })];
}
function indexOf(files: Files): SchemaIndex {
  const index = new SchemaIndex();
  index.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
  for (const [key, text] of Object.entries(files)) index.set(...read(key, text));
  return index;
}

// ---- the XML ---------------------------------------------------------------------------------------------------------

/** `ID`, or `ID attribute="value" ...`. */
const element = (tag: string, text: string, inner = ''): string => {
  const [id, ...attributes] = text.split(' ');
  return `<${tag} id="${id}"${attributes.length ? ` ${attributes.join(' ')}` : ''}>${inner}</${tag}>`;
};
/** `X=Y`: target and source; `X:=v`: a constant; `X:=`: null. */
const mapping = (m: string): string => {
  const constant = /^(\w+):=(.*)$/.exec(m);
  if (constant) return `<mapping xsi:type="Calculation:ConstantAttributeMapping" target="${constant[1]}" ${constant[2] ? `value="${constant[2]}"` : 'null="true" value=""'}/>`;
  const [target, source] = m.split('=');
  return `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${source ?? target}"/>`;
};
/** `inputs`: `A X=Y Z`, the input `A` with its mappings. */
const node = (id: string, type: string, columns: readonly string[], inputs: readonly string[], rest = ''): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}"><viewAttributes>${columns.map((c) => element('viewAttribute', c)).join('')}</viewAttributes>${inputs
    .map((text) => {
      const [name, ...mappings] = text.split(' ');
      return `<input node="#${name}">${mappings.map(mapping).join('')}</input>`;
    })
    .join('')}${rest}</calculationView>`;

/** `app::X`, or `S|X` for a `<columnObject>`. */
const source = (id: string, name: string): string => {
  const [schema, object] = name.split('|');
  return `<DataSource id="${id}">${object ? `<columnObject schemaName="${schema}" columnObjectName="${object}"/>` : `<resourceUri>${name}</resourceUri>`}</DataSource>`;
};
interface Scenario {
  readonly id?: string;
  readonly sources?: Readonly<Record<string, string>>;
  readonly nodes: readonly string[];
  /** The columns of the semantics node, each from the column of its name in the node `OUT`. */
  readonly attributes?: readonly string[];
  readonly measures?: readonly string[];
  readonly model?: string;
}
const SOURCES = { A: 'app::A', B: 'app::B' };
function scenario({ id = 'app::CV', sources = SOURCES, nodes, attributes = [], measures = [], model = '' }: Scenario): string {
  const mapped = (tag: string, text: string): string => `columnObjectName="OUT" columnName="${text.split(' ')[0]}"/>`.replace(/^/, `<${tag} `);
  return `<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" id="${id}"><dataSources>${Object.entries(sources)
    .map(([k, v]) => source(k, v))
    .join('')}</dataSources><calculationViews>${nodes.join('')}</calculationViews><logicalModel id="OUT"><attributes>${attributes
    .map((a) => element('attribute', a, mapped('keyMapping', a)))
    .join('')}</attributes><baseMeasures>${measures.map((m) => element('measure', m, mapped('measureMapping', m))).join('')}</baseMeasures>${model}</logicalModel></Calculation:scenario>`;
}

const TABLES: Files = {
  'db/A.hdbtable': 'COLUMN TABLE "app::A" (ID INTEGER PRIMARY KEY, NAME NVARCHAR(40), NET DECIMAL(15, 2), QTY SMALLINT, DAY DATE, CODE NVARCHAR(5))',
  'db/B.hdbtable': 'COLUMN TABLE "app::B" (ID INTEGER PRIMARY KEY, TITLE nvarchar (40), NET decimal(15,2), CODE NVARCHAR(9))',
};
const show = (index: SchemaIndex, name = 'app::CV'): string[] | undefined => index.lookup({ name })[0]?.columns?.map((c) => `${c.name} ${c.type || '?'}`);
const typesOf = (view: Scenario, more: Files = {}): string[] | undefined => show(indexOf({ 'db/CV.hdbcalculationview': scenario(view), ...TABLES, ...more }));
const projection = (columns: readonly string[], from = 'A'): Scenario => ({ nodes: [node('OUT', 'ProjectionView', columns, [from])], attributes: columns.map((c) => c.split(' ')[0]) });

// ---- the path to the sources -----------------------------------------------------------------------------------------

test('projection: the type of the source column, with, without and through a renaming mapping', () => {
  assert.deepEqual(typesOf(projection(['ID', 'NAME', 'NOPE'])), ['ID INTEGER', 'NAME NVARCHAR(40)', 'NOPE ?']);
  const chain = [node('P1', 'ProjectionView', ['KEY', 'L'], ['A KEY=ID L=NAME']), node('OUT', 'ProjectionView', ['K', 'LABEL'], ['P1 K=KEY LABEL=L'])];
  assert.deepEqual(typesOf({ nodes: chain, attributes: ['K', 'LABEL'] }), ['K INTEGER', 'LABEL NVARCHAR(40)']);
});

test('join: a column of one input, and a join column with equal and different types', () => {
  const join = node('OUT', 'JoinView', ['ID', 'NAME', 'CODE', 'TITLE', 'NOWHERE'], ['A ID NAME CODE', 'B ID TITLE CODE']);
  assert.deepEqual(typesOf({ nodes: [join], attributes: ['ID', 'NAME', 'CODE', 'TITLE', 'NOWHERE'] }), [
    'ID INTEGER', 'NAME NVARCHAR(40)', 'CODE ?', 'TITLE nvarchar (40)', 'NOWHERE ?',
  ]);
});

test('union: a type that all inputs give, however they write it', () => {
  const names = ['ID', 'TEXT', 'NET', 'CODE', 'MIXED'];
  const union = node('OUT', 'UnionView', names, ['A ID TEXT=NAME NET CODE MIXED=ID', 'B ID TEXT=TITLE NET CODE MIXED=TITLE']);
  assert.deepEqual(typesOf({ nodes: [union], attributes: names }), ['ID INTEGER', 'TEXT NVARCHAR(40)', 'NET DECIMAL(15, 2)', 'CODE ?', 'MIXED ?']);
});

test('union: a null constant leaves the type to the other inputs, a value and a missing mapping do not', () => {
  const names = ['N', 'V', 'M', 'ALL', 'S datatype="VARCHAR" length="3"'];
  const union = node('OUT', 'UnionView', names, ['A N=NAME V=NAME M=NAME ALL:= S:=x', 'B N:= V:=x ALL:= S:=y']);
  assert.deepEqual(typesOf({ nodes: [union], attributes: ['N', 'V', 'M', 'ALL', 'S'] }), ['N NVARCHAR(40)', 'V ?', 'M ?', 'ALL ?', 'S VARCHAR(3)']);
});

test('a stated type wins, in the semantics node and in a node below', () => {
  const calculated = '<calculatedViewAttributes><calculatedViewAttribute id="FULL" datatype="NVARCHAR" length="80"><formula>"NAME"</formula></calculatedViewAttribute><calculatedViewAttribute id="RAW"><formula>"NAME"</formula></calculatedViewAttribute></calculatedViewAttributes>';
  const nodes = [node('P1', 'ProjectionView', ['ID', 'NAME'], ['A'], calculated), node('OUT', 'ProjectionView', ['ID', 'FULL', 'RAW'], ['P1'])];
  assert.deepEqual(typesOf({ nodes, attributes: ['ID datatype="BIGINT"', 'FULL', 'RAW'] }), ['ID BIGINT', 'FULL NVARCHAR(80)', 'RAW ?']);
});

test('a stated type has a length and a scale only where SQL writes them', () => {
  const stated = ['ID datatype="INTEGER" length="5"', 'NAME datatype="DATE" length="0"', 'CODE datatype="DOUBLE" length="8" scale="2"', 'NET datatype="DECIMAL" length="13" scale="3"', 'TITLE datatype="NVARCHAR" length="7"'];
  assert.deepEqual(typesOf({ nodes: [node('OUT', 'ProjectionView', ['ID', 'NAME', 'CODE', 'NET', 'TITLE'], ['A'])], attributes: stated }), ['ID INTEGER', 'NAME DATE', 'CODE DOUBLE', 'NET DECIMAL(13, 3)', 'TITLE NVARCHAR(7)']);
});

test('calculated and rank columns have no type of their own, a restricted one that of its base', () => {
  const restricted = '<restrictedViewAttributes><restrictedViewAttribute id="R" baseViewAttribute="NET"/></restrictedViewAttributes>';
  const nodes = [node('OUT', 'AggregationView', ['ID', 'NET aggregationType="sum"'], ['A'], restricted)];
  const model =
    '<calculatedMeasures><measure id="C"><formula>"NET"</formula></measure></calculatedMeasures><restrictedMeasures><measure id="RM" aggregationType="sum" baseMeasure="NET"/></restrictedMeasures>';
  assert.deepEqual(typesOf({ nodes, measures: ['NET aggregationType="sum"', 'R aggregationType="sum"'], model }), ['NET DECIMAL(15, 2)', 'R DECIMAL(15, 2)', 'C ?', 'RM DECIMAL(15, 2)']);
  const rank = node('OUT', 'RankView', ['ID'], ['A'], '<rankingFilter><rankViewAttributeName>POS</rankViewAttributeName><order byViewAttributeName="ID"/></rankingFilter>');
  assert.deepEqual(typesOf({ nodes: [rank], attributes: ['ID', 'POS'] }), ['ID INTEGER', 'POS ?']);
});

test('aggregation: which ones keep the type', () => {
  const measured = (column: string, aggregation: string): string => {
    const nodes = [node('OUT', 'AggregationView', [column], ['A'])];
    return typesOf({ nodes, measures: [`${column} ${aggregation}`] })![0].slice(column.length + 1);
  };
  for (const a of ['none', 'min', 'max', 'MAX']) for (const [c, type] of [['QTY', 'SMALLINT'], ['DAY', 'DATE'], ['NET', 'DECIMAL(15, 2)']]) assert.equal(measured(c, `aggregationType="${a}"`), type, a);
  assert.deepEqual(['ID', 'NET', 'QTY', 'NAME'].map((c) => measured(c, 'aggregationType="sum"')), ['INTEGER', 'DECIMAL(15, 2)', '?', '?']);
  for (const a of ['count', 'avg', 'median', 'var', 'stddev', 'other']) assert.equal(measured('ID', `aggregationType="${a}"`), '?', a);
  assert.equal(measured('ID', 'aggregationType="sum" engineAggregation="count"'), '?');
  assert.equal(measured('ID', 'aggregationType="none" engineAggregation="max"'), 'INTEGER');
  // in a node below, and a stated type above it
  const nodes = [node('AGG', 'AggregationView', ['ID aggregationType="count"', 'QTY aggregationType="sum"'], ['A']), node('OUT', 'ProjectionView', ['ID', 'QTY'], ['AGG'])];
  assert.deepEqual(typesOf({ nodes, measures: ['ID', 'QTY datatype="INTEGER"'] }), ['ID ?', 'QTY INTEGER']);
});

test('a cycle of nodes, a missing node and a script node give no type', () => {
  const cycle = [node('P1', 'ProjectionView', ['ID'], ['OUT']), node('OUT', 'ProjectionView', ['ID'], ['P1'])];
  assert.deepEqual(typesOf({ nodes: cycle, attributes: ['ID'] }), ['ID ?']);
  assert.deepEqual(typesOf(projection(['ID'], 'GONE')), ['ID ?']);
  assert.deepEqual(typesOf({ nodes: [node('OUT', 'ScriptView', ['ID'], [])], attributes: ['ID'] }), ['ID ?']);
});

// ---- the sources -----------------------------------------------------------------------------------------------------

test('sources: a CDS entity, a SQL view, a table function, and a missing object', () => {
  const from = (name: string, columns: string[], more: Files): string[] | undefined => typesOf({ ...projection(columns), sources: { A: name } }, more);
  assert.deepEqual(from('app::M.E', ['id', 'text'], { 'db/M.hdbcds': 'namespace app;\ncontext M { entity E { key id : Integer; text : String(20); }; };' }), ['id INTEGER', 'text NVARCHAR(20)']);
  assert.deepEqual(from('app::V', ['N', 'X'], { 'db/V.hdbview': 'VIEW "app::V" AS SELECT NAME AS N, ID + 1 AS X FROM "app::A"' }), ['N NVARCHAR(40)', 'X INTEGER']);
  assert.deepEqual(from('app::F', ['K'], { 'db/F.hdbfunction': 'FUNCTION "app::F" () RETURNS TABLE (K BIGINT) AS BEGIN RETURN SELECT 1 AS K FROM DUMMY; END' }), ['K BIGINT']);
  assert.deepEqual(from('app::GONE', ['K'], {}), ['K ?']);
});

test('sources: a view over a view, whatever file comes first, and views that read each other', () => {
  const below = scenario({ ...projection(['ID', 'NAME']), id: 'app::LOW' });
  const above = scenario({ ...projection(['NAME']), id: 'app::HIGH', sources: { A: 'app::LOW' } });
  for (const files of [{ 'a.hdbcalculationview': below, 'b.hdbcalculationview': above }, { 'a.hdbcalculationview': above, 'b.hdbcalculationview': below }]) {
    assert.deepEqual(show(indexOf({ ...files, ...TABLES }), 'app::HIGH'), ['NAME NVARCHAR(40)']);
  }
  const loop = (id: string, other: string): string => scenario({ id, sources: { A: other }, nodes: [node('OUT', 'ProjectionView', ['X', 'S'], ['A'])], attributes: ['X', `S${id === 'app::ONE' ? ' datatype="DATE"' : ''}`] });
  const index = indexOf({ 'a.hdbcalculationview': loop('app::ONE', 'app::TWO'), 'b.hdbcalculationview': loop('app::TWO', 'app::ONE') });
  assert.deepEqual([show(index, 'app::ONE'), show(index, 'app::TWO')], [['X ?', 'S DATE'], ['X ?', 'S DATE']]);
});

test('sources: a schema, a synonym and a view of the repository', () => {
  const from = (name: string, more: Files): string[] | undefined => typesOf({ ...projection(['ID']), sources: { A: name } }, more);
  const synonym = (target: object): Files => ({ 'db/S.hdbsynonym': JSON.stringify({ 'app::S': { target } }) });
  assert.deepEqual(from('app::S', synonym({ object: 'app::A' })), ['ID INTEGER']);
  assert.deepEqual(from('app::S', synonym({ object: 'app::A', database: 'OTHER' })), ['ID ?']);
  const script = { 'x.sql': 'CREATE TABLE ERP.ORDERS (ID BIGINT);' };
  assert.deepEqual([from('ERP|ORDERS', script), from('CRM|ORDERS', script)], [['ID BIGINT'], ['ID ?']]);
  const repository = { 'acme/base/CV_LOW.calculationview': scenario({ ...projection(['ID']), id: 'CV_LOW' }) };
  assert.deepEqual(from('/acme.base/calculationviews/CV_LOW', repository), ['ID INTEGER']);
  assert.deepEqual(from('/acme.other/calculationviews/CV_LOW', repository), ['ID ?']);
});

test('sources: a system view counts with its schema or through a synonym, not by a bare name', () => {
  const from = (name: string, more: Files = {}): string => typesOf({ ...projection(['TABLE_NAME']), sources: { A: name } }, more)![0];
  assert.match(from('SYS|M_TABLES'), /^TABLE_NAME N?VARCHAR\(\d+\)$/);
  assert.equal(from('app::S', { 'db/S.hdbsynonym': '{ "app::S": { "target": { "schema": "SYS", "object": "M_TABLES" } } }' }), from('SYS|M_TABLES'));
  assert.equal(from('M_TABLES'), 'TABLE_NAME ?');
});

test('sources: two objects of one name; the one of the workspace folder comes first', () => {
  const other = (type: string): string => `COLUMN TABLE "app::A" (ID ${type}, NAME NVARCHAR(40), NET DECIMAL(15, 2), QTY SMALLINT, DAY DATE, CODE NVARCHAR(5))`;
  assert.deepEqual(typesOf(projection(['ID', 'NAME']), { 'more/A.hdbtable': other('INTEGER') }), ['ID INTEGER', 'NAME NVARCHAR(40)']);
  assert.deepEqual(typesOf(projection(['ID', 'NAME']), { 'more/A.hdbtable': other('BIGINT') }), ['ID ?', 'NAME ?']);
  assert.deepEqual(typesOf(projection(['ID']), { 'mem://other/A.hdbtable': other('BIGINT') }), ['ID INTEGER']);
});

test('two calculation views of one name that differ only in types still give their columns', () => {
  const view = scenario(projection(['ID', 'NAME']));
  const files = {
    'mem://one/CV.hdbcalculationview': view,
    'mem://one/A.hdbtable': 'COLUMN TABLE "app::A" (ID INTEGER, NAME NVARCHAR(40))',
    'mem://two/CV.hdbcalculationview': view,
    'mem://two/A.hdbtable': 'COLUMN TABLE "app::A" (ID BIGINT, NAME NVARCHAR(40))',
    'db/V.hdbview': 'VIEW "app::V" AS SELECT * FROM "app::CV"',
  };
  assert.deepEqual(show(indexOf(files), 'app::V'), ['ID ?', 'NAME NVARCHAR(40)']);
});

// ---- updates and features --------------------------------------------------------------------------------------------

test('a change of a table updates the view, and announces no name of the view', () => {
  const index = indexOf({ 'db/CV.hdbcalculationview': scenario(projection(['ID'])), ...TABLES });
  const set = (text: string): void => index.set(...read('db/A.hdbtable', text));
  assert.deepEqual(show(index), ['ID INTEGER']);
  const before = index.cdsTypes();
  set('COLUMN TABLE "app::A" (ID BIGINT)');
  assert.deepEqual(show(index), ['ID BIGINT']);
  assert.deepEqual([...index.dependentsOf(new Set(['A']), before)], ['A']);
  set('COLUMN TABLE "app::A" (OTHER BIGINT)');
  assert.deepEqual(show(index), ['ID ?']);
  index.delete(`${ROOT}/db/A.hdbtable`);
  assert.deepEqual(show(index), ['ID ?']);
  set(TABLES['db/A.hdbtable']);
  assert.deepEqual(show(index), ['ID INTEGER']);
  // an edit of a mapping changes no signature
  const mapped = (from: string): FileSchemaContent => read('db/CV.hdbcalculationview', scenario({ nodes: [node('OUT', 'ProjectionView', ['X'], [`A X=${from}`])], attributes: ['X'] }))[1];
  assert.deepEqual([...changedSignatureNames(mapped('ID'), mapped('NAME'))], []);
});

// ---- shared dimensions of a star join --------------------------------------------------------------------------------

interface Dimension {
  readonly uri?: string;
  /** `OWN=THEIRS`: the join columns. */
  readonly on?: string;
  /** `NAME=ALIAS`; `NAME!`: hidden. */
  readonly named?: readonly string[];
}
const sharedDimensions = (dimensions: readonly Dimension[]): string =>
  `<sharedDimensions>${dimensions
    .map(({ uri, on = 'ID=ID', named = [] }) => {
      const [own, theirs] = on.split('=');
      const features = named.map((text) => {
        const [name, alias] = text.replace('!', '').split('=');
        return `<attributeReference${alias ? ` alias="${alias}"` : ''} attributeName="${name}"${text.endsWith('!') ? ' hidden="true"' : ''}/>`;
      });
      return `<logicalJoin${uri === undefined ? '' : ` associatedObjectUri="${uri}"`}><attributes><attributeRef>${own}$local</attributeRef></attributes><associatedAttributeNames><attributeName>${theirs}</attributeName></associatedAttributeNames><properties joinType="referential" joinOperator="Equal"/><associatedAttributeFeatures>${features.join('')}</associatedAttributeFeatures></logicalJoin>`;
    })
    .join('')}</sharedDimensions>`;
/** A star join over the table `app::A` with the columns `NET` and the join column `ID`. */
const star = (dimensions: readonly Dimension[], attributes: readonly string[] = ['NET', 'ID$local'], id?: string): string =>
  scenario({ ...(id ? { id } : {}), nodes: [node('OUT', 'ProjectionView', ['ID', 'NET'], ['A'])], attributes, model: sharedDimensions(dimensions) });
const dimension = (id: string, columns: readonly string[], more: Partial<Scenario> = {}): string =>
  scenario({ id, sources: { A: id.replace('CV_', 'T_') }, nodes: [node('OUT', 'ProjectionView', columns, ['A'])], attributes: columns, ...more });
const DIMENSIONS: Files = {
  'db/T_DEPOT.hdbtable': 'COLUMN TABLE "app::T_DEPOT" (ID INTEGER, CITY NVARCHAR(30), NAME NVARCHAR(60))',
  'db/T_DAY.hdbtable': 'COLUMN TABLE "app::T_DAY" (DAY DATE, YEAR VARCHAR(4), NAME NVARCHAR(10))',
  'db/CV_DEPOT.hdbcalculationview': dimension('app::CV_DEPOT', ['ID', 'CITY', 'NAME']),
  'db/CV_DAY.hdbcalculationview': dimension('app::CV_DAY', ['DAY', 'YEAR', 'NAME']),
  ...TABLES,
};
const DEPOT = 'app::CV_DEPOT';
const DAY = 'app::CV_DAY';
/** The columns of the star join `app::CV`, with `...` when the list is in part. */
const starColumns = (index: SchemaIndex, name = 'app::CV'): string[] => [...show(index, name)!, ...(index.knowsEveryColumn(index.lookup({ name })[0]) ? [] : ['...'])];
const starOf = (dimensions: readonly Dimension[], more: Files = {}, attributes?: readonly string[]): string[] =>
  starColumns(indexOf({ ...DIMENSIONS, 'db/CV.hdbcalculationview': star(dimensions, attributes), ...more }));

test('star join: the columns of two dimensions, under the names that the file gives them', () => {
  assert.deepEqual(starOf([{ uri: DEPOT }, { uri: DAY, on: 'DAY=DAY', named: ['NAME=DAY_NAME'] }]), [
    'NET DECIMAL(15, 2)', 'ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)', 'DAY DATE', 'YEAR VARCHAR(4)', 'DAY_NAME NVARCHAR(10)',
  ]);
  // an alias of a column that the dimension does not have adds nothing, and one that is empty renames nothing
  assert.deepEqual(starOf([{ uri: DEPOT, named: ['GONE=X', 'CITY='] }]), ['NET DECIMAL(15, 2)', 'ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)']);
  // no dimension: the columns of the file alone
  assert.deepEqual(starOf([], {}, ['NET']), ['NET DECIMAL(15, 2)']);
});

test('star join: one name twice is listed once, with the type that both have', () => {
  assert.deepEqual(starOf([{ uri: DEPOT }, { uri: DAY }]), ['NET DECIMAL(15, 2)', 'ID INTEGER', 'CITY NVARCHAR(30)', 'NAME ?', 'DAY DATE', 'YEAR VARCHAR(4)']);
  // also one of the view itself
  assert.deepEqual(starOf([{ uri: DEPOT }], {}, ['ID', 'NET']), ['ID INTEGER', 'NET DECIMAL(15, 2)', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)']);
  // one view as two dimensions
  assert.deepEqual(starOf([{ uri: DEPOT }, { uri: DEPOT, named: ['ID=TO_ID', 'CITY=TO_CITY', 'NAME=TO_NAME'] }]), [
    'NET DECIMAL(15, 2)', 'ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)', 'TO_ID INTEGER', 'TO_CITY NVARCHAR(30)', 'TO_NAME NVARCHAR(60)',
  ]);
});

test("star join: the modeler's copy of a join column is no column, another one with such a name is", () => {
  const depot = [{ uri: DEPOT }];
  assert.ok(!starOf(depot).some((c) => c.includes('$local')));
  assert.ok(starOf(depot, {}, ['NET', 'ID$local', 'NAME$local']).includes('NAME$local ?'));
  assert.ok(starOf([], {}, ['ID$local']).includes('ID$local ?'), 'no join names it');
});

test('star join: the list is in part when a column or a dimension is not known', () => {
  const own = 'NET DECIMAL(15, 2)';
  const depot = ['ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)'];
  assert.deepEqual(starOf([{ uri: 'app::GONE' }, { uri: DEPOT }]), [own, ...depot, '...']);
  for (const uri of [undefined, '', '/other/path']) assert.deepEqual(starOf([{ uri }]), [own, '...'], String(uri));
  assert.deepEqual(starOf([{ uri: DEPOT, named: ['CITY!'] }]), [own, 'ID INTEGER', 'NAME NVARCHAR(60)', '...']);
  // the dimension hides a column
  const hiding = { 'db/CV_DEPOT.hdbcalculationview': dimension(DEPOT, ['ID', 'CITY'], { attributes: ['ID', 'CITY hidden="true"'] }) };
  assert.deepEqual(starOf([{ uri: DEPOT }], hiding), [own, 'ID INTEGER', '...']);
  // two views of the name with different columns, and with the same ones
  assert.deepEqual(starOf([{ uri: DEPOT }], { 'more/X.hdbcalculationview': dimension(DEPOT, ['ID']) }), [own, '...']);
  assert.deepEqual(starOf([{ uri: DEPOT }], { 'more/X.hdbcalculationview': DIMENSIONS['db/CV_DEPOT.hdbcalculationview'] }), [own, ...depot]);
  // a dimension without nodes, whose semantics node reads the data source, is known in full; another one is not
  const direct = (id: string): Files => ({ 'db/CV_DEPOT.hdbcalculationview': dimension(DEPOT, ['ID', 'CITY', 'NAME'], { sources: { [id]: 'app::T_DEPOT' }, nodes: [] }) });
  assert.deepEqual(starOf([{ uri: DEPOT }], direct('OUT')), [own, ...depot]);
  assert.deepEqual(starOf([{ uri: DEPOT }], direct('T')).at(-1), '...');
  // a star join node, whose file does not name the dimensions
  const starNode = scenario({ nodes: [node('OUT', 'StarJoinView', ['NET'], ['A NET'])], attributes: ['NET'] });
  assert.deepEqual(starColumns(indexOf({ ...TABLES, 'db/CV.hdbcalculationview': starNode })), [own, '...']);
  const named = starNode.replace('</logicalModel>', `${sharedDimensions([{ uri: DEPOT }])}</logicalModel>`);
  assert.deepEqual(starColumns(indexOf({ ...DIMENSIONS, 'db/CV.hdbcalculationview': named })), [own, ...depot]);
});

test('star join: a dimension by a synonym, as a repository path, and one that is a star join itself', () => {
  const depot = ['ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)'];
  assert.deepEqual(starOf([{ uri: 'app::S' }], { 'db/S.hdbsynonym': `{ "app::S": { "target": { "object": "${DEPOT}" } } }` }), ['NET DECIMAL(15, 2)', ...depot]);
  assert.deepEqual(starOf([{ uri: 'app::S' }], { 'db/S.hdbsynonym': '{ "app::S": { "target": { "object": "app::GONE" } } }' }), ['NET DECIMAL(15, 2)', '...']);

  const view = star([{ uri: '/acme.base/calculationviews/CV_DEPOT' }], undefined, 'CV_STAR');
  const depotView = dimension('CV_DEPOT', ['ID', 'CITY', 'NAME'], { sources: { A: 'app::T_DEPOT' } });
  const index = indexOf({ ...TABLES, 'db/T_DEPOT.hdbtable': DIMENSIONS['db/T_DEPOT.hdbtable'], 'acme/top/CV_STAR.calculationview': view, 'acme/base/CV_DEPOT.calculationview': depotView });
  const [repository] = index.lookup({ schema: '_SYS_BIC', name: 'acme.top/CV_STAR' });
  assert.deepEqual(repository.columns!.map((c) => `${c.name} ${c.type}`), ['NET DECIMAL(15, 2)', ...depot]);

  // in both orders of the files
  const files = Object.entries({ ...DIMENSIONS, 'db/CV.hdbcalculationview': star([{ uri: 'app::MID' }]), 'db/MID.hdbcalculationview': star([{ uri: DEPOT }], ['ID$local'], 'app::MID') });
  for (const list of [files, [...files].reverse()]) assert.deepEqual(starColumns(indexOf(Object.fromEntries(list))), ['NET DECIMAL(15, 2)', ...depot]);
});

test('star join: views that are dimensions of each other keep what their files declare', () => {
  const index = indexOf({ ...TABLES, 'db/CV.hdbcalculationview': star([{ uri: 'app::OTHER' }]), 'db/O.hdbcalculationview': star([{ uri: 'app::CV' }], ['ID'], 'app::OTHER') });
  assert.deepEqual(starColumns(index), ['NET DECIMAL(15, 2)', 'ID INTEGER', '...']);
  assert.deepEqual(starColumns(index, 'app::OTHER').at(-1), '...');
  assert.deepEqual(starOf([{ uri: 'app::CV' }]), ['NET DECIMAL(15, 2)', '...'], 'itself');
});

test('star join: follows its dimensions, and announces no name for that', () => {
  const index = indexOf({ ...DIMENSIONS, 'db/CV.hdbcalculationview': star([{ uri: DEPOT }]) });
  const own = 'NET DECIMAL(15, 2)';
  const before = index.cdsTypes();
  index.set(...read('db/CV_DEPOT.hdbcalculationview', dimension(DEPOT, ['ID', 'NAME'])));
  assert.deepEqual(starColumns(index), [own, 'ID INTEGER', 'NAME NVARCHAR(60)']);
  assert.deepEqual([...index.dependentsOf(new Set(['CV_DEPOT']), before)], ['CV_DEPOT']);
  index.delete(`${ROOT}/db/CV_DEPOT.hdbcalculationview`);
  assert.deepEqual(starColumns(index), [own, '...']);
  index.set(...read('db/CV_DEPOT.hdbcalculationview', DIMENSIONS['db/CV_DEPOT.hdbcalculationview']));
  assert.deepEqual(starColumns(index), [own, 'ID INTEGER', 'CITY NVARCHAR(30)', 'NAME NVARCHAR(60)']);
  // no other file reads the dimensions of a view
  const content = (dimensions: readonly Dimension[]): FileSchemaContent => read('db/CV.hdbcalculationview', star(dimensions))[1];
  assert.deepEqual([...changedSignatureNames(content([{ uri: DEPOT }]), content([{ uri: DAY, named: ['NAME=X'] }]))], []);
});

test('star join: completion, hover, definition, the outline and a SQL view over it', () => {
  const view = star([{ uri: DEPOT, named: ['NAME=DEPOT_NAME'] }]);
  const index = indexOf({ ...DIMENSIONS, 'db/CV.hdbcalculationview': view, 'db/V.hdbview': 'VIEW "app::V" AS SELECT * FROM "app::CV"' });
  const at = (text: string): [string, number] => [text.replace('|', ''), text.indexOf('|')];
  assert.deepEqual(getWorkspaceCompletions(...at('SELECT v.| FROM "app::CV" AS v'), index, false)!.map((c) => c.label), ['NET', 'ID', 'CITY', 'DEPOT_NAME']);
  assert.match(getWorkspaceHover(...at('SELECT v.DEPOT|_NAME FROM "app::CV" AS v'), index)!.markdown, /^```hanasql\nDEPOT_NAME NVARCHAR\(60\)\n```/);
  // the name is not in the file: its definition is the view
  const [definition] = findWorkspaceDefinitions(...at('SELECT v.CI|TY FROM "app::CV" AS v'), index);
  assert.deepEqual([definition.file, view.slice(definition.start, definition.end)], [`${ROOT}/db/CV.hdbcalculationview`, 'app::CV']);
  assert.deepEqual(show(index, 'app::V'), ['NET DECIMAL(15, 2)', 'ID INTEGER', 'CITY NVARCHAR(30)', 'DEPOT_NAME NVARCHAR(60)']);
  assert.doesNotThrow(() => workspaceDocumentSymbols(index.objectsOf(`${ROOT}/db/CV.hdbcalculationview`)));
  // no check relies on the list
  const text = 'SELECT nope FROM "app::CV";';
  assert.deepEqual(analyzeDocument({ languageId: 'hanasql', text, options: { schemaIndex: index, schemaIndexFile: `${ROOT}/q.sql` } }).filter((d) => d.ruleId.startsWith('HANA-LINT-4')), []);
});

test('completion, hover, the outline and a SQL view over the view show the types', () => {
  const view = scenario({ nodes: [node('OUT', 'AggregationView', ['NAME', 'NET aggregationType="sum"'], ['A'])], attributes: ['NAME'], measures: ['NET aggregationType="sum"'] });
  const files = { 'db/CV.hdbcalculationview': view, 'db/V.hdbview': 'VIEW "app::V" AS SELECT NAME AS N FROM "app::CV"', ...TABLES };
  const index = indexOf(files);
  const at = (text: string): [string, number] => [text.replace('|', ''), text.indexOf('|')];
  assert.deepEqual(getWorkspaceCompletions(...at('SELECT v.| FROM "app::CV" AS v'), index, false)!.map((c) => [c.label, c.detail]), [
    ['NAME', 'NVARCHAR(40) · "app::CV"'],
    ['NET', 'DECIMAL(15, 2) · "app::CV"'],
  ]);
  const hover = (text: string): string => getWorkspaceHover(...at(text), index)!.markdown;
  assert.match(hover('SELECT NAME FROM "app::C|V"'), /^```hanasql\nVIEW "app::CV" \(\n {2}NAME NVARCHAR\(40\),\n {2}NET DECIMAL\(15, 2\)\n\)\n```/);
  assert.match(hover('SELECT v.NE|T FROM "app::CV" AS v'), /^```hanasql\nNET DECIMAL\(15, 2\)\n```/);
  assert.deepEqual(show(index, 'app::V'), ['N NVARCHAR(40)']);
  const file = `${ROOT}/db/CV.hdbcalculationview`;
  const outline = (o: SchemaIndex, content?: FileSchemaContent): unknown => workspaceDocumentSymbols(o.objectsOf(file, content))[0].children.map((c) => [c.name, c.detail]);
  const expected = [['NAME', 'NVARCHAR(40)'], ['NET', 'DECIMAL(15, 2)']];
  assert.deepEqual(outline(index), expected);
  // the text of an open document that the index does not hold yet
  assert.deepEqual(outline(indexOf(TABLES), read('db/CV.hdbcalculationview', view)[1]), expected);
});

test('no check reads the types', () => {
  const names = ['MADE', 'LABEL'];
  const index = indexOf({
    'db/T.hdbtable': 'COLUMN TABLE "app::T" (MADE TIME, LABEL NVARCHAR(5))',
    'db/CV.hdbcalculationview': scenario({ ...projection(names), sources: { A: 'app::T' } }),
    'db/V.hdbview': 'VIEW "app::V" AS SELECT MADE, LABEL FROM "app::CV"',
    'db/U.hdbview': 'VIEW "app::U" AS SELECT MADE, LABEL FROM "app::CV" UNION ALL SELECT MADE, LABEL FROM "app::T"',
    'db/S.hdbsynonym': '{ "app::S": { "target": { "object": "app::CV" } } }',
  });
  for (const name of ['app::CV', 'app::V', 'app::U']) assert.deepEqual(show(index, name), ['MADE TIME', 'LABEL NVARCHAR(5)'], name);
  const findings = (name: string): string[] => {
    const text = [
      'PROCEDURE "app::p" (OUT ev_stamp TIMESTAMP) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS BEGIN',
      `DECLARE lt_like TABLE LIKE "${name}";`,
      `DECLARE lv_label LIKE "${name}".LABEL;`,
      "lv_label = 'longer than five';",
      'ev_stamp = ADD_NANO100(:lt_like.MADE[1], 1);',
      `SELECT ADD_NANO100(MADE, 1) INTO ev_stamp DEFAULT NULL FROM "${name}";`,
      `lt_rows = SELECT MADE FROM "${name}" UNION ALL SELECT MADE FROM "${name}";`,
      'SELECT ADD_NANO100(MADE, 1) INTO ev_stamp DEFAULT NULL FROM :lt_rows;',
      'END',
    ].join('\n');
    const run = (options: object): string[] => analyzeDocument({ languageId: 'hdbprocedure', text, options }).map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);
    const alone = run({});
    return run({ schemaIndex: index, schemaIndexFile: `${ROOT}/db/p.hdbprocedure` }).filter((d) => !alone.includes(d));
  };
  for (const name of ['app::CV', 'app::V', 'app::U', 'app::S']) assert.deepEqual(findings(name), [], name);
  // over the table, the same text has findings
  assert.deepEqual([...new Set(findings('app::T').map((d) => d.split(' ')[0]))].sort(), ['HANA-LINT-408', 'HANA-LINT-411']);
});

test('XML cut at every offset gives no exception', () => {
  const text = scenario({
    nodes: [node('U', 'UnionView', ['ID', 'N'], ['A ID N=NAME', 'B ID N:=']), node('OUT', 'AggregationView', ['ID', 'N aggregationType="max"'], ['U'])],
    attributes: ['ID', 'N'],
    model: sharedDimensions([{ uri: DEPOT, named: ['ID=DEPOT_ID', 'NAME!'] }]),
  });
  assert.deepEqual(show(indexOf({ 'a.hdbcalculationview': text, ...DIMENSIONS })), ['ID INTEGER', 'N NVARCHAR(40)', 'DEPOT_ID INTEGER', 'CITY NVARCHAR(30)']);
  const index = indexOf(DIMENSIONS);
  for (let end = 0; end < text.length; end++) {
    assert.doesNotThrow(() => {
      index.set(...read('a.hdbcalculationview', text.slice(0, end)));
      index.objects();
    }, `cut at ${end}`);
  }
});
