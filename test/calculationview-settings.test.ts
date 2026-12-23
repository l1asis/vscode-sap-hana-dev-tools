/** The settings of nodes, filters and variables of calculation views (docs/specs/artifacts/calculationview-schema.md §11). */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readCalculationViewColumns } from '../src/analyzer/calculationview-columns';
import { readCalculationView } from '../src/analyzer/calculationview-model';
import { countedBy, expressionOf, settingsOf, variablesOf, type CalculationViewSettings } from '../src/analyzer/calculationview-settings';
import { REPO_ROOT } from './helpers/conformance';

const scenario = (nodes: string, rest = '', before = ''): string =>
  `<Calculation:scenario id="app::CV">${before}<dataSources><DataSource id="A"/></dataSources><calculationViews>${nodes}</calculationViews>${rest}</Calculation:scenario>`;
const node = (type: string, attributes: string, content: string): string => `<calculationView xsi:type="Calculation:${type}" id="N" ${attributes}>${content}</calculationView>`;
const settings = (text: string): CalculationViewSettings => settingsOf(text, readCalculationView(text).nodes[0].element);
/** What the ranges of values hold. */
const ranges = (text: string, values: readonly { start: number; end: number }[]): string[] => values.map((v) => text.slice(v.start, v.end));

test('a join: its attributes, columns and condition, each with its range', () => {
  const text = scenario(
    node('JoinView', 'joinType="leftOuter" cardinality="CN_1" optimizeJoinColumns="false" dynamic="true"', '<joinAttribute name="ID"/><joinAttribute name="YEAR"/>')
  );
  const s = settings(text);
  assert.deepEqual([s.joinType?.text, s.cardinality?.text, s.optimizeJoinColumns?.text, s.dynamic?.text], ['leftOuter', 'CN_1', 'false', 'true']);
  assert.deepEqual(ranges(text, [s.joinType!, s.cardinality!]), ['joinType="leftOuter"', 'cardinality="CN_1"']);
  assert.deepEqual(s.joinAttributes.map((a) => a.text), ['ID', 'YEAR']);
  assert.deepEqual(ranges(text, s.joinAttributes), ['<joinAttribute name="ID"/>', '<joinAttribute name="YEAR"/>']);
  assert.equal(s.languageColumn, undefined);

  assert.equal(settings(scenario(node('JoinView', 'joinType="textTable" languageColumn="LANGU"', ''))).languageColumn?.text, 'LANGU');
  assert.equal(settings(scenario(node('NonEquiJoinView', '', '<joinExpression>&quot;P&quot;.&quot;LOW&quot; &lt;= &quot;Q&quot;.&quot;V&quot;</joinExpression>'))).joinExpression?.text, '"P"."LOW" <= "Q"."V"');
});

test('nothing is stated by an empty attribute, an empty element or a node without settings', () => {
  const empty: CalculationViewSettings = { joinAttributes: [], filters: [], partitionBy: [], orderBy: [] };
  assert.deepEqual(settings(scenario(node('JoinView', 'joinType="" cardinality=""', '<joinAttribute/><joinExpression/><filter></filter><rankingFilter><rankThreshold/></rankingFilter>'))), empty);
  assert.deepEqual(settings(scenario(node('ProjectionView', '', ''))), empty);
});

test('filters: an expression, the value of a column, a value that is left out, and another type as written', () => {
  const column = (id: string, filter: string): string => `<viewAttribute id="${id}">${filter}</viewAttribute>`;
  const single = (rest: string): string => `<filter xsi:type="AccessControl:SingleValueFilter" ${rest}/>`;
  const text = scenario(
    node(
      'ProjectionView',
      '',
      `<viewAttributes>${column('Y', single('including="true" value="$$IP$$"'))}${column('Z', single('including="false" value="7"'))}${column('R', '<filter xsi:type="AccessControl:RangeValueFilter" lowValue="1" highValue="3"/>')}</viewAttributes><filter>&quot;A&quot; &gt; 0 <!-- note --></filter>`
    )
  );
  const { filters } = settings(text);
  assert.deepEqual(filters.map((f) => [f.column, f.text]), [
    [undefined, '"A" > 0'],
    ['Y', '= $$IP$$'],
    ['Z', '<> 7'],
    ['R', 'RangeValueFilter lowValue=1 highValue=3'],
  ]);
  assert.match(ranges(text, filters)[1], /^<filter xsi:type="AccessControl:SingleValueFilter".*\/>$/);

  const semantics = readCalculationView(scenario('', '<logicalModel id="A"><filter>&quot;B&quot; = 1</filter></logicalModel>'));
  assert.deepEqual(settingsOf(scenario('', '<logicalModel id="A"><filter>&quot;B&quot; = 1</filter></logicalModel>'), semantics.semantics!.element).filters.map((f) => f.text), ['"B" = 1']);
});

test('the partition, order and threshold of a rank node and of a window function node', () => {
  const rank = (threshold: string): CalculationViewSettings =>
    settings(scenario(node('RankView', '', `<rankingFilter><partitionViewAttributeName id="P"/><order byViewAttributeName="M" direction="DESC"/>${threshold}</rankingFilter>`)));
  const s = rank('<rankThreshold><value>10</value></rankThreshold>');
  assert.deepEqual([s.partitionBy.map((p) => p.text), s.orderBy.map((o) => [o.text, o.descending]), s.threshold?.text], [['P'], [['M', true]], '10']);
  assert.equal(rank('<rankThreshold allValues="true"/>').threshold?.text, 'all');
  assert.equal(rank('').threshold, undefined);

  const w = settings(scenario(node('WindowFunctionView', '', '<partitionAttributes><partitionAttribute>P</partitionAttribute></partitionAttributes><orderAttributes><orderAttribute direction="ASC">D</orderAttribute></orderAttributes>')));
  assert.deepEqual([w.partitionBy.map((p) => p.text), w.orderBy.map((o) => [o.text, o.descending])], [['P'], [['D', false]]]);
});

test('expressions: formulas, both forms of window functions, restrictions, and columns without one', () => {
  const nodeExpressions = (type: string, content: string): Record<string, string | undefined> => {
    const text = scenario(node(type, '', content));
    return Object.fromEntries([...readCalculationViewColumns(text, readCalculationView(text)).nodes.values()][0].map((c) => [c.name, expressionOf(text, c)]));
  };
  assert.deepEqual(
    nodeExpressions(
      'ProjectionView',
      '<viewAttributes><viewAttribute id="M"/></viewAttributes><calculatedViewAttributes><calculatedViewAttribute id="C"><formula>&quot;M&quot; &lt; 1</formula></calculatedViewAttribute><calculatedViewAttribute id="E"><formula/></calculatedViewAttribute></calculatedViewAttributes>' +
        '<restrictedViewAttributes><restrictedViewAttribute id="R" baseViewAttribute="M"><restrictionExpression>&quot;M&quot; = 2</restrictionExpression></restrictedViewAttribute></restrictedViewAttributes>'
    ),
    { M: undefined, C: '"M" < 1', E: undefined, R: '"M" = 2' }
  );
  assert.deepEqual(
    nodeExpressions(
      'WindowFunctionView',
      '<functions><function name="LAG"><arguments><argument>&quot;M&quot;</argument><argument>1</argument></arguments><resultColumn>L</resultColumn></function><function name="RANK"><arguments/><resultColumn>K</resultColumn></function></functions>'
    ),
    { L: 'LAG("M", 1)', K: 'RANK()' }
  );
  assert.deepEqual(nodeExpressions('WindowFunctionView', '<function name="SUM"><functionArgument>&quot;M&quot;</functionArgument></function><windowFunctionResultColumn>S</windowFunctionResultColumn>'), { S: 'SUM("M")' });
  assert.deepEqual(nodeExpressions('RankView', '<rankingFilter><rankViewAttributeName>K</rankViewAttributeName></rankingFilter>'), { K: undefined });
});

test('measures: a counter has the columns that it counts, and a restriction can be a filter', () => {
  const filter = (name: string, value: string): string => `<filter xsi:type="Privilege:AttributeFilter" attributeName="${name}"><valueFilter xsi:type="AccessControl:SingleValueFilter" including="true" value="${value}"/></filter>`;
  const text = scenario(
    '',
    `<logicalModel id="A"><calculatedMeasures><measure id="N" calculatedMeasureType="counter"><exceptionAggregation><attribute attributeName="X"/><attribute attributeName="Y"/></exceptionAggregation><formula>1</formula></measure></calculatedMeasures>
    <calculatedAttributes><calculatedAttribute id="K"><keyCalculation><formula>1 + 1</formula></keyCalculation></calculatedAttribute></calculatedAttributes>
    <restrictedMeasures><measure id="R" baseMeasure="M"><restriction logicalOperator="OR">${filter('X', 'a')}${filter('Y', 'b')}</restriction></measure></restrictedMeasures></logicalModel>`
  );
  const { output } = readCalculationViewColumns(text, readCalculationView(text));
  assert.deepEqual(output.map((c) => [c.name, countedBy(c), expressionOf(text, c)]), [
    ['N', ['X', 'Y'], undefined],
    ['K', undefined, '1 + 1'],
    ['R', undefined, '"X" = a OR "Y" = b'],
  ]);
});

test('variables: parameters, variables with the attributes that they filter, and session variables', () => {
  const text = scenario(
    '',
    '<logicalModel id="A"><attributes><attribute id="X"><localVariable>#V</localVariable></attribute><attribute id="Y"><localVariable>V</localVariable></attribute></attributes></logicalModel>',
    '<localVariables><variable id="P" parameter="true"><variableProperties datatype="INTEGER" mandatory="true"/></variable><variable id="V"/><variable id="S" type="session"/><variable/></localVariables>'
  );
  const found = variablesOf(text, readCalculationView(text).root!);
  assert.deepEqual(found.map((v) => [v.facts.name, v.kind, v.facts.type, v.facts.mandatory, v.filters]), [
    ['P', 'parameter', 'INTEGER', true, []],
    ['V', 'variable', '', false, ['X', 'Y']],
    ['S', 'session', '', false, []],
  ]);
  assert.match(ranges(text, found.map((v) => v.element))[0], /^<variable id="P".*<\/variable>$/);
});

test('XML that is cut at any offset is read without an error', () => {
  const text = fs.readFileSync(path.join(REPO_ROOT, 'test/fixtures/calculation-view-graph/LINEAGE.hdbcalculationview'), 'utf8');
  for (let end = 0; end < text.length; end += 7) {
    const cut = text.slice(0, end);
    const view = readCalculationView(cut);
    for (const n of view.nodes) settingsOf(cut, n.element);
    if (view.root) variablesOf(cut, view.root);
    const { nodes, output } = readCalculationViewColumns(cut, view);
    for (const c of [...nodes.values(), output].flat()) expressionOf(cut, c);
  }
});
