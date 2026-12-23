/** The node and edge model of calculation views (docs/specs/artifacts/calculationview-schema.md §8). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readCalculationView, type CalculationViewModel } from '../src/analyzer/calculationview-model';

const scenario = (sources: string, nodes: string, rest = ''): string =>
  `<Calculation:scenario id="app::CV"><dataSources>${sources}</dataSources><calculationViews>${nodes}</calculationViews>${rest}</Calculation:scenario>`;
const source = (id: string): string => `<DataSource id="${id}"><resourceUri>app::${id}</resourceUri></DataSource>`;
const node = (id: string, type: string, ...inputs: string[]): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}">${inputs.map((i) => `<input node="#${i}"/>`).join('')}</calculationView>`;

/** `J (Calculation:JoinView) <- A:dataSource, P:node, X:-`: an input with what its `id` names. */
const graph = (view: CalculationViewModel): string[] =>
  view.nodes.map((n) => `${n.id} (${n.type}) <- ${n.inputs.map((i) => `${i.targetId}:${i.targets.map((t) => t.kind).join('+') || '-'}`).join(', ')}`);

test('every node type of the spec is a node with its edges', () => {
  const inputs: Readonly<Record<string, readonly string[]>> = {
    ProjectionView: ['A'],
    AggregationView: ['A'],
    RankView: ['A'],
    AnonymizationView: ['A'],
    JoinView: ['A', 'B', 'C'],
    NonEquiJoinView: ['A', 'B'],
    UnionView: ['A', 'B', 'C'],
    IntersectView: ['A', 'B'],
    MinusView: ['B', 'A'],
    StarJoinView: ['A', 'B'],
    HierarchyView: ['A'],
    TableFunctionView: ['A', 'B'],
    GraphView: [],
    ScriptView: [],
  };
  for (const [type, ids] of Object.entries(inputs)) {
    const text = scenario(source('A') + source('B') + source('C'), node('N', type, ...ids));
    const view = readCalculationView(text);
    assert.deepEqual(graph(view), [`N (Calculation:${type}) <- ${ids.map((i) => `${i}:dataSource`).join(', ')}`]);
    const [{ element }] = view.nodes;
    assert.equal(text.slice(element.start, element.end), node('N', type, ...ids));
  }
});

test('a node with an unknown type or none is a node too', () => {
  const view = readCalculationView(scenario('', `${node('N', 'NewView')}<calculationView id="M"/><calculationView/>`));
  assert.deepEqual(graph(view), ['N (Calculation:NewView) <- ', 'M () <- ', ' () <- ']);
});

test('edges: to nodes and data sources, to nothing, without a node, and in the forms of the name', () => {
  const text = scenario(source('A'), node('P', 'ProjectionView', 'A') + node('J', 'JoinView', 'P', 'A', 'GONE'));
  const view = readCalculationView(text);
  assert.deepEqual(graph(view), ['P (Calculation:ProjectionView) <- A:dataSource', 'J (Calculation:JoinView) <- P:node, A:dataSource, GONE:-']);
  assert.equal(view.nodes[1].inputs[0].targets[0], view.nodes[0]);
  assert.equal(view.nodes[1].inputs[1].targets[0], view.dataSources[0]);
  const { element } = view.nodes[1].inputs[2];
  assert.equal(text.slice(element.start, element.end), '<input node="#GONE"/>');

  const forms = '<calculationView id="N"><input/><input node=""/><input node="#"/><input node="A"/><input node=" #A "/><mapping><input node="#A"/></mapping></calculationView>';
  // a node without an `id` is no target of an input that names nothing
  assert.deepEqual(graph(readCalculationView(scenario(source('A'), `${forms}<calculationView/>`))), ['N () <- :-, :-, :-, A:dataSource, A:dataSource', ' () <- ']);
});

test('cycles stay as written', () => {
  const view = readCalculationView(scenario('', node('A', 'ProjectionView', 'B') + node('B', 'ProjectionView', 'A') + node('S', 'ProjectionView', 'S')));
  assert.deepEqual(graph(view).map((g) => g.replace(/ \(.*\)/, '')), ['A <- B:node', 'B <- A:node', 'S <- S:node']);
  assert.equal(view.nodes[0].inputs[0].targets[0], view.nodes[1]);
  assert.equal(view.nodes[1].inputs[0].targets[0], view.nodes[0]);
  assert.equal(view.nodes[2].inputs[0].targets[0], view.nodes[2]);
});

test('an id that is not unique: an input has every part with it, data sources first', () => {
  const nodes = node('D', 'ProjectionView', 'A') + node('D', 'RankView', 'A') + node('A', 'ProjectionView') + node('U', 'UnionView', 'D', 'A');
  const view = readCalculationView(scenario(source('A'), nodes, '<logicalModel id="D"/>'));
  const [d, a] = view.nodes[3].inputs;
  assert.deepEqual(d.targets, [view.nodes[0], view.nodes[1]]);
  assert.deepEqual(a.targets, [view.dataSources[0], view.nodes[2]]);
  assert.equal(view.output, view.nodes[0]);
});

test('the semantics node and the output node', () => {
  const nodes = node('P', 'ProjectionView') + node('Q', 'ProjectionView');
  const read = (rest: string): [string | undefined, string | undefined] => {
    const view = readCalculationView(scenario(source('A'), nodes, rest));
    return [view.semantics?.id, view.output?.id];
  };
  assert.deepEqual(read('<logicalModel id="Q"/>'), ['Q', 'Q']);
  assert.deepEqual(read('<logicalModel id="Q"/><logicalModel id="P"/>'), ['Q', 'Q']);
  assert.deepEqual(read('<logicalModel id="GONE"/>'), ['GONE', undefined]);
  // a data source is no output node
  assert.deepEqual(read('<logicalModel id="A"/>'), ['A', undefined]);
  assert.deepEqual(read(''), [undefined, undefined]);
  const without = readCalculationView(scenario('', '<calculationView/>', '<logicalModel/>'));
  assert.deepEqual([without.semantics?.id, without.output], ['', undefined]);
});

test('a script-based view has one node and no edges', () => {
  const script = '<calculationView xsi:type="Calculation:ScriptView" id="Script_View"><viewAttributes><viewAttribute id="ID"/></viewAttributes><definition><![CDATA[BEGIN var_out = SELECT id FROM "S"."T"; END]]></definition></calculationView>';
  const view = readCalculationView(`<Calculation:scenario id="CV" calculationScenarioType="SCRIPT_BASED"><dataSources/><calculationViews>${script}</calculationViews><logicalModel id="Script_View"/></Calculation:scenario>`);
  assert.deepEqual(graph(view), ['Script_View (Calculation:ScriptView) <- ']);
  assert.deepEqual([view.dataSources, view.objectNames, view.output], [[], [], view.nodes[0]]);
});

test('data sources: the object each one names, and the range of the name', () => {
  const sources = [
    '<DataSource id="A"><resourceUri>\n  app::A&amp;B\n</resourceUri></DataSource>',
    '<DataSource id="B"><resourceUri>/acme.base/calculationviews/CV_DAYS</resourceUri></DataSource>',
    '<DataSource id="C"><columnObject schemaName="ERP" columnObjectName="RATES"/></DataSource>',
    '<Calculation:DataSource id="D"><columnObject schemaName="" columnObjectName="a&lt;b"/></Calculation:DataSource>',
    '<DataSource id="E"><resourceUri>/other/path</resourceUri></DataSource>',
    '<DataSource id="F"><resourceUri/><resourceUri> </resourceUri><columnObject columnObjectName=""/><columnObject schemaName="S"/></DataSource>',
    '<DataSource id="G"><columnObject columnObjectName="T"/><resourceUri>app::T</resourceUri></DataSource>',
  ].join('');
  const text = scenario(sources, '');
  const view = readCalculationView(text);
  assert.deepEqual(
    view.dataSources.map((d) => [d.id, ...d.objects.map((o) => [o.kind, o.name, o.target, text.slice(o.start, o.end)])]),
    [
      ['A', ['resourceUri', 'app::A&B', { name: 'app::A&B' }, 'app::A&amp;B']],
      ['B', ['resourceUri', '/acme.base/calculationviews/CV_DAYS', { schema: '_SYS_BIC', name: 'acme.base/CV_DAYS' }, '/acme.base/calculationviews/CV_DAYS']],
      ['C', ['columnObject', 'RATES', { schema: 'ERP', name: 'RATES' }, 'RATES']],
      ['D', ['columnObject', 'a<b', { name: 'a<b' }, 'a&lt;b']],
      ['E', ['resourceUri', '/other/path', undefined, '/other/path']],
      ['F'],
      ['G', ['columnObject', 'T', { name: 'T' }, 'T'], ['resourceUri', 'app::T', { name: 'app::T' }, 'app::T']],
    ]
  );
  assert.deepEqual(view.objectNames, view.dataSources.flatMap((d) => d.objects));
});

test('the object that a parameter is derived from is an object name, but no data source', () => {
  const rule = (inner: string): string => `<localVariables><variable id="P" parameter="true"><variableProperties><derivationRule>${inner}</derivationRule></variableProperties></variable></localVariables>`;
  const view = readCalculationView(scenario(source('A'), '', rule('<resourceUri>app::latest</resourceUri>') + rule('<resultColumn schemaName="S" columnObjectName="T"/>')));
  assert.deepEqual(view.objectNames.map((o) => o.name), ['app::A', 'app::latest']);
  assert.deepEqual(view.dataSources.map((d) => d.objects.map((o) => o.name)), [['app::A']]);
});

test('passed parameters: the view that each one names, also in a path with its whole name', () => {
  const uris = ['app::CV_R&amp;D', ' /acme.base/calculationviews/CV_DAYS ', '/undefined/calculationviews/app::CV', '/other/path', ''];
  const mapping = (inner: string): string => `<mapping dataSource="A">${inner}</mapping>`;
  const text = scenario(source('A'), '', `<variableMappings>${uris.map((uri) => mapping(`<targetVariable name="P" resourceUri="${uri}"/>`)).join('')}${mapping('<targetVariable name="P"/>')}</variableMappings>`);
  const view = readCalculationView(text);
  assert.deepEqual(view.objectNames.slice(1).map((o) => [o.kind, o.name, o.target, text.slice(o.start, o.end)]), [
    ['targetVariable', 'app::CV_R&D', { name: 'app::CV_R&D' }, 'app::CV_R&amp;D'],
    ['targetVariable', '/acme.base/calculationviews/CV_DAYS', { schema: '_SYS_BIC', name: 'acme.base/CV_DAYS' }, '/acme.base/calculationviews/CV_DAYS'],
    ['targetVariable', '/undefined/calculationviews/app::CV', { name: 'app::CV' }, '/undefined/calculationviews/app::CV'],
    ['targetVariable', '/other/path', undefined, '/other/path'],
  ]);
  const open = readCalculationView('<Calculation:scenario id="CV"><dataSources><DataSource id="A"><targetVariable resourceUri="app::D"/>');
  assert.deepEqual([open.dataSources[0].objects, open.objectNames.map((o) => o.name)], [[], ['app::D']]);
});

test('the SQL of the file: snapshot queries and the script of a node', () => {
  const sqlOf = (text: string): string[] => readCalculationView(text).sqlTexts.map(({ start, end }) => text.slice(start, end));
  const queries = '<snapshotViews><query id="Q"><queryString> SELECT &quot;A&quot; FROM T\n</queryString></query><query id="R" queryString="SELECT 1 FROM U"/><query id="S"/><query id="E"><queryString/></query></snapshotViews>';
  assert.deepEqual(sqlOf(scenario('', '', queries)), ['SELECT &quot;A&quot; FROM T', 'SELECT 1 FROM U']);
  assert.deepEqual(sqlOf(scenario('', '<calculationView id="S"><definition>BEGIN var_out = SELECT 1 FROM T; END</definition></calculationView>')), ['BEGIN var_out = SELECT 1 FROM T; END']);
  // elsewhere the elements hold no SQL
  assert.deepEqual(sqlOf(scenario('', '', '<definition>SELECT 1 FROM T</definition><queryString>SELECT 1 FROM T</queryString><other queryString="SELECT 1 FROM T"/>')), []);
});

test('shared dimensions: the view, the join columns in pairs, and the columns that the file names', () => {
  const list = (group: string, tag: string, names: readonly string[]): string => `<${group}>${names.map((n) => `<${tag}>${n}</${tag}>`).join('')}</${group}>`;
  const join = (uri: string, own: readonly string[], theirs: readonly string[], features = ''): string =>
    `<logicalJoin${uri}>${list('attributes', 'attributeRef', own)}${list('associatedAttributeNames', 'attributeName', theirs)}<associatedAttributeFeatures>${features}</associatedAttributeFeatures></logicalJoin>`;
  const read = (model: string): CalculationViewModel => readCalculationView(scenario(source('A'), node('P', 'ProjectionView', 'A'), `<logicalModel id="P">${model}</logicalModel>`));
  const view = read(
    `<sharedDimensions>${[
      join(' associatedObjectUri="app::CV_R&amp;D"', ['ID$local'], ['ID'], '<attributeReference alias="CITY_1" attributeName="CITY"/><attributeReference attributeName="CODE" hidden="true"/><attributeReference alias="X"/>'),
      join(' associatedObjectUri="/acme.base/calculationviews/CV_DAYS"', ['#DAY$local', ' R&amp;D '], ['DATE_SQL', 'KEY']),
      join(' associatedObjectUri="app::CV_R&amp;D"', ['A', 'B'], ['C']),
      join('', [], ['D']),
      join(' associatedObjectUri="/other/path"', [], []),
    ].join('')}</sharedDimensions>`
  );
  assert.deepEqual(
    view.semantics?.sharedDimensions.map((d) => [d.uri, d.target, d.joins.map((j) => `${j.column}=${j.dimensionColumn}`), d.columns.map(({ element, ...c }) => [c, element.tagName])]),
    [
      ['app::CV_R&D', { name: 'app::CV_R&D' }, ['ID=ID'], [[{ name: 'CITY', alias: 'CITY_1' }, 'attributeReference'], [{ name: 'CODE', hidden: true }, 'attributeReference']]],
      ['/acme.base/calculationviews/CV_DAYS', { schema: '_SYS_BIC', name: 'acme.base/CV_DAYS' }, ['DAY=DATE_SQL', 'R&D=KEY'], []],
      ['app::CV_R&D', { name: 'app::CV_R&D' }, ['A=C', 'B='], []],
      ['', undefined, ['=D'], []],
      ['/other/path', undefined, [], []],
    ]
  );
  assert.deepEqual(read('<sharedDimensions/>').semantics?.sharedDimensions, []);
  // elsewhere the element is no shared dimension
  assert.deepEqual(read(join(' associatedObjectUri="app::X"', [], [])).semantics?.sharedDimensions, []);
});

test('the dimension views of a star join are object names, each with the range of the name', () => {
  const uris = ['app::CV_R&amp;D', ' /acme.base/calculationviews/CV_DAYS ', '/other/path', '', '  '];
  const joins = `${uris.map((uri) => `<logicalJoin associatedObjectUri="${uri}"/>`).join('')}<logicalJoin/>`;
  const text = scenario(source('A'), node('P', 'ProjectionView', 'A'), `<logicalModel id="P"><sharedDimensions>${joins}</sharedDimensions></logicalModel>`);
  assert.deepEqual(readCalculationView(text).objectNames.map((o) => [o.kind, o.name, o.target, text.slice(o.start, o.end)]), [
    ['resourceUri', 'app::A', { name: 'app::A' }, 'app::A'],
    ['logicalJoin', 'app::CV_R&D', { name: 'app::CV_R&D' }, 'app::CV_R&amp;D'],
    ['logicalJoin', '/acme.base/calculationviews/CV_DAYS', { schema: '_SYS_BIC', name: 'acme.base/CV_DAYS' }, '/acme.base/calculationviews/CV_DAYS'],
    ['logicalJoin', '/other/path', undefined, '/other/path'],
  ]);
  // a data source left open holds the elements after it, but the dimension is not its object
  const open = readCalculationView('<Calculation:scenario id="CV"><dataSources><DataSource id="A"><logicalJoin associatedObjectUri="app::D"/>');
  assert.deepEqual([open.dataSources[0].objects, open.objectNames.map((o) => o.name)], [[], ['app::D']]);
});

test('damaged XML gives what it holds', () => {
  // elements left open hold those after them
  const open = '<Calculation:scenario id="CV"><dataSources><DataSource id="A"><resourceUri>app::A</resourceUri><DataSource id="B"><resourceUri>app::B</resourceUri></DataSource></dataSources>'
    + '<calculationViews><calculationView id="P"><input node="#A"/><calculationView id="Q"><input node="#P"/><input node="#B"/></calculationView></calculationViews><logicalModel id="Q"/></Calculation:scenario>';
  const view = readCalculationView(open);
  assert.ok(view.errors.length > 0);
  assert.deepEqual(view.dataSources.map((d) => [d.id, d.objects.map((o) => o.name)]), [['A', ['app::A']], ['B', ['app::B']]]);
  assert.deepEqual(graph(view), ['P () <- A:dataSource', 'Q () <- P:node, B:dataSource']);
  assert.equal(view.output?.id, 'Q');

  const text = scenario(source('A') + source('B'), node('P', 'ProjectionView', 'A') + node('J', 'JoinView', 'P', 'B'), '<logicalModel id="J"/>');
  const parts = (end: number): number => {
    const cut = readCalculationView(text.slice(0, end));
    return cut.dataSources.length + cut.nodes.length + cut.nodes.flatMap((n) => n.inputs).length + (cut.semantics ? 1 : 0);
  };
  // each whole tag more never holds less; a cut inside a tag only must not throw
  let before = 0;
  for (let end = 0; end <= text.length; end++) {
    const count = parts(end);
    if (text[end - 1] !== '>') continue;
    assert.ok(count >= before, text.slice(0, end));
    before = count;
  }
  assert.equal(before, 8);
});

test('a text that is no calculation view has no root and no parts', () => {
  for (const text of ['', '{}', '<a/>', '<Dimension:dimension id="A"><DataSource id="B"/><calculationView id="C"/><logicalModel id="C"/></Dimension:dimension>']) {
    const view = readCalculationView(text);
    assert.deepEqual([view.root, view.dataSources, view.nodes, view.semantics, view.output], [undefined, [], [], undefined, undefined], text);
  }
  // its object names are still read: the references do not ask for a root
  assert.deepEqual(readCalculationView('<a><columnObject columnObjectName="T"/></a>').objectNames.map((o) => o.name), ['T']);
});

test('saved places: of nodes, data sources and the output, not of the tables in a join editor', () => {
  const shape = (name: string, namespace: string, corner: string): string =>
    `<shape expanded="true" modelObjectName="${name}" modelObjectNameSpace="${namespace}">${corner}<rectangleSize height="-1" width="-1"/></shape>`;
  const corner = (x: string, y: string): string => `<upperLeftCorner x="${x}" y="${y}"/>`;
  const view = readCalculationView(
    scenario(
      source('A') + source('B'),
      ['J', 'P', 'Q', 'R', 'S', 'T'].map((id) => node(id, 'JoinView', 'A', 'B')).join(''),
      '<logicalModel id="J"/><layout><shapes>'
        + shape('A', 'J', corner('1', '1'))
        + shape('J', 'CalculationView', corner('40', '-7.25'))
        + shape('J', 'CalculationView', corner('9', '9'))
        + shape('A', 'DataSource', corner('5', '300'))
        + shape('P', 'CalculationView', corner('', '3'))
        + shape('Q', 'CalculationView', corner('left', '3'))
        + shape('R', 'CalculationView', '<upperLeftCorner x="3"/>')
        + shape('S', 'CalculationView', '')
        + shape('Output', 'MeasureGroup', corner('40', '-90'))
        + '</shapes></layout>'
    )
  );
  assert.deepEqual(view.nodes.map((n) => [n.id, n.place]), [['J', { x: 40, y: -7.25 }], ['P', undefined], ['Q', undefined], ['R', undefined], ['S', undefined], ['T', undefined]]);
  assert.deepEqual(view.dataSources.map((d) => d.place), [{ x: 5, y: 300 }, undefined]);
  assert.deepEqual(view.semantics?.place, { x: 40, y: -90 });
  assert.equal(readCalculationView(scenario(source('A'), node('P', 'ProjectionView', 'A'))).nodes[0].place, undefined);
});
