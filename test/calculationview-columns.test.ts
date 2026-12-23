/** The column model of calculation views (docs/specs/artifacts/calculationview-schema.md §9). */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { columnsOfExpression, originsOf, readCalculationViewColumns, type CalculationViewColumn, type CalculationViewColumns } from '../src/analyzer/calculationview-columns';
import { readCalculationView } from '../src/analyzer/calculationview-model';
import { REPO_ROOT } from './helpers/conformance';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const source = (id: string): string => `<DataSource id="${id}"><resourceUri>app::${id}</resourceUri></DataSource>`;
const SOURCES = ['A', 'B', 'C'].map(source).join('');
const scenario = (nodes: string, output = ''): string =>
  `<Calculation:scenario id="app::CV"><dataSources>${SOURCES}</dataSources><calculationViews>${nodes}</calculationViews>${output}</Calculation:scenario>`;

/** `X=Y`: target and source; `X:=v`: a constant; `X:=`: null. */
const mapping = (m: string): string => {
  const constant = /^(\w+):=(.*)$/.exec(m);
  if (constant) return `<mapping xsi:type="Calculation:ConstantAttributeMapping" target="${constant[1]}" ${constant[2] ? `null="false" value="${constant[2]}"` : 'null="true" value=""'}/>`;
  const [target, from] = m.split('=');
  return `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${from ?? target}"/>`;
};
/** `A X=Y Z`: the input `A` with its mappings. */
const input = (text: string): string => {
  const [id, ...mappings] = text.split(' ');
  return `<input node="#${id}">${mappings.map(mapping).join('')}</input>`;
};
const calculated = (id: string, formula: string): string => `<calculatedViewAttribute id="${id}" datatype="INTEGER" expressionLanguage="SQL"><formula>${esc(formula)}</formula></calculatedViewAttribute>`;
const node = (id: string, type: string, columns: string, inputs: readonly string[], rest = ''): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}"><viewAttributes>${columns
    .split(' ')
    .filter(Boolean)
    .map((c) => `<viewAttribute id="${c}"/>`)
    .join('')}</viewAttributes>${inputs.map(input).join('')}${rest}</calculationView>`;
const calculations = (...columns: string[]): string => `<calculatedViewAttributes>${columns.join('')}</calculatedViewAttributes>`;

const read = (text: string): CalculationViewColumns => readCalculationViewColumns(text, readCalculationView(text));
const nodeColumns = (text: string, id: string): readonly CalculationViewColumn[] => [...read(text).nodes].find(([n]) => n.id === id)![1];

/** `A.X`, `'v'`, `null`, `?reason`; `*` before it when it is calculated. */
const origins = (column: CalculationViewColumn): string =>
  originsOf(column)
    .map((o) => (o.calculated ? '*' : '') + (o.kind === 'source' ? `${o.dataSource.id}.${o.name}` : o.kind === 'constant' ? (o.value === null ? 'null' : `'${o.value}'`) : `?${o.reason}`))
    .join(' ');
const trace = (columns: readonly CalculationViewColumn[]): Record<string, string> => Object.fromEntries(columns.map((c) => [c.name, origins(c)]));

test('a chain of nodes: a column is followed through its renames', () => {
  const text = scenario(
    node('P', 'ProjectionView', 'X K', ['A X=X0 K']) + node('G', 'AggregationView', 'Y', ['P Y=X']) + node('R', 'RankView', 'Z', ['G Z=Y']),
    '<logicalModel id="R"><attributes><attribute id="OUT"><keyMapping columnObjectName="R" columnName="Z"/></attribute></attributes></logicalModel>'
  );
  assert.deepEqual(trace(read(text).output), { OUT: 'A.X0' });
  assert.deepEqual(trace(nodeColumns(text, 'P')), { X: 'A.X0', K: 'A.K' });

  // each read has the mapping that states it
  const [out] = read(text).output;
  const steps: string[] = [];
  for (let column: CalculationViewColumn | undefined = out; column; ) {
    const [next]: CalculationViewColumn['reads'] = column.reads;
    steps.push(text.slice(next.element.start, next.element.openTagEnd).replace(/ xsi:type="[^"]*"/, ''));
    column = next.kind === 'column' ? next.column : undefined;
  }
  assert.deepEqual(steps, [
    '<keyMapping columnObjectName="R" columnName="Z"/>',
    '<mapping target="Z" source="Y"/>',
    '<mapping target="Y" source="X"/>',
    '<mapping target="X" source="X0"/>',
  ]);
});

test('a column without a mapping has the name of the input column, in the nodes that leave mappings out', () => {
  for (const type of ['ProjectionView', 'AggregationView', 'RankView']) {
    const text = scenario(node('P', type, 'X Y', ['A Y=Y0']) + node('Q', type, 'X Y GONE', ['P']));
    assert.deepEqual(trace(nodeColumns(text, 'P')), { X: 'A.X', Y: 'A.Y0' }, type);
    assert.deepEqual(trace(nodeColumns(text, 'Q')), { X: 'A.X', Y: 'A.Y0', GONE: '?missing-column' }, type);
    // which of two inputs would it be?
    assert.deepEqual(trace(nodeColumns(scenario(node('P', type, 'X', ['A', 'B'])), 'P')), { X: '?unmapped' }, type);
    assert.deepEqual(trace(nodeColumns(scenario(node('P', type, 'X', [])), 'P')), { X: '?unmapped' }, type);
  }
  for (const type of ['JoinView', 'NonEquiJoinView', 'StarJoinView', 'UnionView', 'IntersectView', 'MinusView', 'WindowFunctionView', 'HierarchyView', 'GraphView', 'AnonymizationView', 'NewView']) {
    const text = scenario(node('N', type, 'X Y', ['A Y']));
    assert.deepEqual(trace(nodeColumns(text, 'N')), { X: '?unmapped', Y: 'A.Y' }, type);
  }
  const untyped = scenario('<calculationView id="N"><viewAttributes><viewAttribute id="X"/></viewAttributes><input node="#A"><mapping target="X" source="S"/></input></calculationView>');
  assert.deepEqual(trace(nodeColumns(untyped, 'N')), { X: 'A.S' });
});

test('joins: the input that maps the column, and every input for a join column', () => {
  for (const type of ['JoinView', 'NonEquiJoinView', 'StarJoinView']) {
    const text = scenario(node('J', type, 'ID X Y Z', ['A ID=AID X', 'B ID=BID Y', 'C ID=CID Z=Y'], '<joinAttribute name="ID"/>'));
    assert.deepEqual(trace(nodeColumns(text, 'J')), { ID: 'A.AID B.BID C.CID', X: 'A.X', Y: 'B.Y', Z: 'C.Y' }, type);
  }
});

test('unions, intersections and differences: one source per input, constants, and an input that maps nothing', () => {
  for (const type of ['UnionView', 'IntersectView', 'MinusView']) {
    const text = scenario(node('U', type, 'X SRC N HALF', ['A X SRC:=OLD N:= HALF', 'B X=X1 SRC:=NEW N:=']));
    assert.deepEqual(trace(nodeColumns(text, 'U')), { X: 'A.X B.X1', SRC: "'OLD' 'NEW'", N: 'null', HALF: 'A.HALF ?unmapped' }, type);
  }
  const constant = (attributes: string): string =>
    scenario(`<calculationView xsi:type="Calculation:UnionView" id="U"><viewAttributes><viewAttribute id="X"/></viewAttributes><input node="#A"><mapping xsi:type="Calculation:ConstantAttributeMapping" target="X" ${attributes}/></input></calculationView>`);
  assert.deepEqual(['', 'value=""', 'null="false" value="a&amp;b"', 'null="true" value="1"'].map((a) => trace(nodeColumns(constant(a), 'U')).X), ['null', "''", "'a&b'", 'null']);
});

test('calculated columns: the columns of the expression, through other calculated columns', () => {
  const text = scenario(
    node('P', 'ProjectionView', 'X Y', ['A X=X0'], calculations(calculated('SUM', '"X" + "Y" + "X"'), calculated('TWICE', '"SUM" * 2'), calculated('TEXT', "'a' || 'b'"), calculated('BAD', '"GONE" + "Y"'))) +
      node('Q', 'ProjectionView', 'TWICE X', ['P'])
  );
  assert.deepEqual(trace(nodeColumns(text, 'P')), { X: 'A.X0', Y: 'A.Y', SUM: '*A.X0 *A.Y', TWICE: '*A.X0 *A.Y', TEXT: '', BAD: '*?missing-column *A.Y' });
  assert.deepEqual(trace(nodeColumns(text, 'Q')), { TWICE: '*A.X0 *A.Y', X: 'A.X0' });
  assert.deepEqual(nodeColumns(text, 'P').map((c) => c.kind), ['mapped', 'mapped', 'calculated', 'calculated', 'calculated', 'calculated']);

  const without = scenario(node('P', 'ProjectionView', '', ['A'], calculations('<calculatedViewAttribute id="N"/>', '<calculatedViewAttribute id="E"><formula> </formula></calculatedViewAttribute>')));
  assert.deepEqual(trace(nodeColumns(without, 'P')), { N: '*?unmapped', E: '*?unmapped' });
  const cdata = scenario(node('P', 'ProjectionView', 'X', ['A'], calculations('<calculatedViewAttribute id="N"><formula><!-- "Y" --><![CDATA["X" < 5 AND 1 = 1]]></formula></calculatedViewAttribute>')));
  assert.deepEqual(trace(nodeColumns(cdata, 'P')), { X: 'A.X', N: '*A.X' });
});

test('expressions: a column is a name in double quotes', () => {
  const cases: Readonly<Record<string, readonly string[]>> = {
    '"A"/"B"': ['A', 'B'],
    'CASE WHEN "a b" < 1 THEN "A" ELSE "a b" END': ['a b', 'A'],
    '"say ""hi"""': ['say "hi"'],
    [`'"NO"' || "YES" || 'it''s "NO"'`]: ['YES'],
    '"A" -- not "B"\n + "C" /* nor "D" */': ['A', 'C'],
    '"toCountry"("ID")': ['ID'],
    '"app::split"("A", "B").FIRST': ['A', 'B'],
    '"split" ("A")."FIRST"': ['A'],
    '"S"."toCountry"("ID")': ['ID'],
    [`"COUNTRY" = '$$IP_COUNTRY$$' OR "N" > $$IP_N$$`]: ['COUNTRY', 'N'],
    'if("STATUS" = \'N\' OR isnull("STATUS"), "NET", 0)': ['STATUS', 'NET'],
    'midstr(string("CREATED"),0,4)': ['CREATED'],
    'EXTRACT(YEAR FROM "D")': ['D'],
    '1': [],
    '': [],
  };
  for (const [expression, columns] of Object.entries(cases)) {
    assert.deepEqual(columnsOfExpression(expression), columns, expression);
  }
});

test('restricted columns read their base column, not the restriction', () => {
  const restricted = '<restrictedViewAttributes><restrictedViewAttribute id="R" baseViewAttribute="AMT"><restrictionExpression>&quot;YEAR&quot;=2020</restrictionExpression></restrictedViewAttribute><restrictedViewAttribute id="N"/></restrictedViewAttributes>';
  const text = scenario(node('G', 'AggregationView', 'YEAR AMT', ['A'], restricted));
  const columns = nodeColumns(text, 'G');
  assert.deepEqual(trace(columns), { YEAR: 'A.YEAR', AMT: 'A.AMT', R: 'A.AMT', N: '?unmapped' });
  assert.equal(columns[2].kind, 'restricted');
});

test('the rank column and window functions read their arguments, partition and order', () => {
  const filter = '<rankingFilter><partitionViewAttributeName id="K"/><order byViewAttributeName="AMT" direction="DESC"/><rankViewAttributeName>RNK</rankViewAttributeName></rankingFilter>';
  assert.deepEqual(trace(nodeColumns(scenario(node('R', 'RankView', 'K AMT', ['A K=K0'], filter)), 'R')), { K: 'A.K0', AMT: 'A.AMT', RNK: '*A.K0 *A.AMT' });

  const over = '<partitionAttributes><partitionAttribute>K</partitionAttribute></partitionAttributes><orderAttributes><orderAttribute direction="ASC">D</orderAttribute></orderAttributes>';
  const inputs = ['A K D AMT'];
  const single = '<function name="LAG"><functionArgument>&quot;AMT&quot;</functionArgument><functionArgument>$$IP$$</functionArgument></function><windowFunctionResultColumn datatype="DOUBLE">LAST</windowFunctionResultColumn>';
  assert.equal(trace(nodeColumns(scenario(node('W', 'WindowFunctionView', 'K D AMT', inputs, single + over)), 'W')).LAST, '*A.AMT *A.K *A.D');
  const fn = (name: string, argument: string, result: string): string => `<function name="${name}"><arguments>${argument && `<argument>&quot;${argument}&quot;</argument>`}</arguments><resultColumn datatype="DOUBLE">${result}</resultColumn></function>`;
  const several = `<functions>${fn('SUM', 'AMT', 'TOTAL')}${fn('RANK', '', 'POS')}</functions>`;
  const columns = trace(nodeColumns(scenario(node('W', 'WindowFunctionView', 'K D AMT', inputs, several + over)), 'W'));
  assert.deepEqual([columns.TOTAL, columns.POS], ['*A.AMT *A.K *A.D', '*A.K *A.D']);
});

test('the semantics node: attributes, measures, calculated and restricted ones, and counters', () => {
  const output = `<logicalModel id="G">
    <attributes><attribute id="K_1" hidden="true"><keyMapping columnObjectName="G" columnName="K"/></attribute><attribute id="LOST"/></attributes>
    <calculatedAttributes><calculatedAttribute id="LABEL"><keyCalculation datatype="NVARCHAR"><formula>"K_1" || "DEEP"</formula></keyCalculation></calculatedAttribute></calculatedAttributes>
    <baseMeasures><measure id="NET" aggregationType="sum"><measureMapping columnObjectName="G" columnName="AMT"/></measure></baseMeasures>
    <calculatedMeasures>
      <measure id="HALF" aggregationType="max"><formula>"NET" / 2</formula></measure>
      <measure id="COUNT" calculatedMeasureType="counter"><exceptionAggregation><attribute attributeName="K_1"/><attribute attributeName="LABEL"/></exceptionAggregation><formula>1</formula></measure>
    </calculatedMeasures>
    <restrictedMeasures><measure id="NET_20" aggregationType="sum" baseMeasure="NET"><restrictionExpression>"K_1" = 20</restrictionExpression></measure></restrictedMeasures>
  </logicalModel>`;
  const { output: columns } = read(scenario(node('G', 'AggregationView', 'K AMT DEEP', ['A AMT=AMOUNT']), output));
  assert.deepEqual(trace(columns), { K_1: 'A.K', LOST: '?unmapped', LABEL: '*A.K *A.DEEP', NET: 'A.AMOUNT', HALF: '*A.AMOUNT', COUNT: '*A.K *A.DEEP', NET_20: 'A.AMOUNT' });
  assert.deepEqual(columns.map((c) => [c.kind, c.aggregation]), [
    ['mapped', undefined],
    ['mapped', undefined],
    ['calculated', undefined],
    ['mapped', 'sum'],
    ['calculated', 'max'],
    ['calculated', undefined],
    ['restricted', 'sum'],
  ]);
  assert.ok(columns.every((c) => c.node === undefined));
});

test('a view without nodes maps its columns to the data source', () => {
  const output = '<logicalModel id="A"><attributes><attribute id="X"><keyMapping columnObjectName="A" columnName="X0"/></attribute><attribute id="Y"><keyMapping columnObjectName="GONE" columnName="Y"/></attribute></attributes></logicalModel>';
  assert.deepEqual(trace(read(scenario('', output)).output), { X: 'A.X0', Y: '?missing-input' });
  assert.deepEqual(read(scenario('')).output, []);
});

test('scripts and table functions end the path', () => {
  const map = (id: string): string => `<logicalModel id="${id}"><measures><measure id="M"><measureMapping columnObjectName="${id}" columnName="X"/></measure></measures></logicalModel>`;
  for (const type of ['ScriptView', 'SqlScriptView']) assert.deepEqual(trace(read(scenario(node('S', type, 'X', []), map('S'))).output), { M: '?code' }, type);
  // a table function node lists no columns; its mappings are those of the table parameter
  assert.deepEqual(trace(read(scenario(node('F', 'TableFunctionView', '', ['A X']), map('F'))).output), { M: '?code' });
  assert.deepEqual(trace(read(scenario(node('F', 'TableFunctionView', 'X', ['A X']), map('F'))).output), { M: '?code' });
});

test('missing inputs, missing columns and names that are not unique', () => {
  const text = scenario(node('P', 'ProjectionView', 'X', ['GONE']) + node('D', 'ProjectionView', 'X', ['A']) + node('D', 'ProjectionView', 'X', ['B']) + node('Q', 'ProjectionView', 'X', ['D']));
  assert.deepEqual(trace(nodeColumns(text, 'P')), { X: '?missing-input' });
  assert.deepEqual(trace(nodeColumns(text, 'Q')), { X: '?ambiguous' });
  const twice = scenario(node('P', 'ProjectionView', 'X X Y', ['A']) + node('Q', 'JoinView', 'X Y Z S', ['P X Y Z=GONE S=']));
  assert.deepEqual(trace(nodeColumns(twice, 'Q')), { X: '?ambiguous', Y: 'A.Y', Z: '?missing-column', S: '?unmapped' });
});

test('a cycle ends its own path, and the other origins stay', () => {
  const nodes = node('P', 'ProjectionView', 'X', ['Q']) + node('Q', 'UnionView', 'X', ['P X', 'A X']) + node('S', 'ProjectionView', 'X', ['S']);
  assert.deepEqual(trace(nodeColumns(scenario(nodes), 'P')), { X: '?cycle A.X' });
  assert.deepEqual(trace(nodeColumns(scenario(nodes), 'Q')), { X: '?cycle A.X' });
  assert.deepEqual(trace(nodeColumns(scenario(nodes), 'S')), { X: '?cycle' });
  const own = scenario(node('P', 'ProjectionView', 'X', ['A'], calculations(calculated('C', '"D" + "X"'), calculated('D', '"C"'), calculated('E', '"E"'))));
  assert.deepEqual(trace(nodeColumns(own, 'P')), { X: 'A.X', C: '*?cycle *A.X', D: '*?cycle *A.X', E: '*?cycle' });
});

test('paths that meet again are no cycle, and give each origin once', () => {
  const diamond = scenario(
    node('P', 'ProjectionView', 'X', ['A'], calculations(calculated('C', '"X" + 1'))) + node('L', 'ProjectionView', 'X', ['P']) + node('R', 'ProjectionView', 'X', ['P X=C']) + node('U', 'UnionView', 'X', ['L X', 'R X', 'L X'])
  );
  // once mapped, once calculated
  assert.deepEqual(trace(nodeColumns(diamond, 'U')), { X: 'A.X *A.X' });

  // 2^60 paths
  let nodes = node('N0', 'ProjectionView', 'X', ['A']);
  for (let i = 1; i <= 60; i++) nodes += node(`N${i}`, 'UnionView', 'X', [`N${i - 1} X`, `N${i - 1} X`]);
  assert.deepEqual(trace(nodeColumns(scenario(nodes), 'N60')), { X: 'A.X' });
});

test('damaged XML gives what it holds and never throws', () => {
  const text = scenario(
    node('P', 'ProjectionView', 'X Y', ['A X=X0'], calculations(calculated('C', '"X" + "Y"'))) + node('J', 'JoinView', 'X C', ['P X C', 'B X']),
    '<logicalModel id="J"><attributes><attribute id="X"><keyMapping columnObjectName="J" columnName="X"/></attribute></attributes><calculatedMeasures><measure id="M"><formula>"C"</formula></measure></calculatedMeasures></logicalModel>'
  );
  const all = ({ nodes, output }: CalculationViewColumns): CalculationViewColumn[] => [...[...nodes.values()].flat(), ...output];
  for (let end = 0; end <= text.length; end++) all(read(text.slice(0, end))).forEach(originsOf);
  assert.deepEqual(trace(read(text).output), { X: 'A.X0 B.X', M: '*A.X0 *A.Y' });

  // an attribute left open hides those that it holds: they are not guessed
  const open = text.replace('<viewAttribute id="X"/><viewAttribute id="Y"/>', '<viewAttribute id="X"><viewAttribute id="Y"/>');
  assert.deepEqual(trace(nodeColumns(open, 'P')), { X: 'A.X0', C: '*A.X0 *?missing-column' });
  for (const other of ['', '{}', '<a><calculationView id="P"/></a>']) assert.deepEqual(all(read(other)), []);
});

test('the sample views trace to their tables', () => {
  const sample = (file: string): Record<string, string> => trace(read(fs.readFileSync(path.join(REPO_ROOT, 'samples', file), 'utf8')).output);
  assert.deepEqual(sample('hdi/CV_SALES_PROJECTION.hdbcalculationview'), { CUST_ID: 'DS_ORDERS.CUST_ID', AMOUNT: 'DS_ORDERS.AMOUNT' });
  assert.deepEqual(sample('xs-classic/CV_ORDER_STAR.calculationview'), {
    LINE_ID: 'ORDER_LINES.LINE_ID RETURN_LINES.LINE_ID',
    'SHOP_ID$local': 'ORDER_LINES.SHOP_ID',
    NET_PRICE: 'ORDER_LINES.NET_PRICE',
    RETURNED_QTY: 'RETURN_LINES.QTY',
  });
});

test('an end without a source names the column that was looked for', () => {
  const text = scenario(node('P', 'ProjectionView', 'X Y', ['A']) + node('N', 'JoinView', 'X Y Z', ['P X=GONE', 'NOWHERE Y=K'], calculations(calculated('C', '"U" + "V"'))));
  const names = Object.fromEntries(nodeColumns(text, 'N').map((c) => [c.name, c.reads.map((r) => (r.kind === 'unknown' ? [r.reason, r.name] : [r.kind]))]));
  assert.deepEqual(names, {
    X: [['missing-column', 'GONE']],
    Y: [['missing-input', 'K']],
    Z: [['unmapped', undefined]],
    C: [['missing-column', 'U'], ['missing-column', 'V']],
  });
});
