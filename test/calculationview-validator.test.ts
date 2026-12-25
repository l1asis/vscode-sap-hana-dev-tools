import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { TargetPlatforms } from '../src/analyzer/target-platforms';
import { applyTextEdits } from '../src/analyzer/types';

const ROOT = path.resolve(__dirname, '..', '..');

test('HANA-LINT-101..107: valid sample CV_SALES_PROJECTION.hdbcalculationview passes with zero diagnostics', () => {
  const samplePath = path.join(ROOT, 'samples', 'hdi', 'CV_SALES_PROJECTION.hdbcalculationview');
  const xml = fs.readFileSync(samplePath, 'utf8');
  const diags = analyzeDocument({ text: xml, languageId: 'hdbcalculationview', filePath: samplePath });
  assert.deepEqual(diags, []);
});

test('HANA-LINT-101: malformed XML and missing scenario root id', () => {
  const unclosedXml = `<Calculation:scenario id="pkg::Broken">
  <calculationViews>
    <calculationView xsi:type="Calculation:ProjectionView" id="Proj_1">
      <input node="#MISSING"/>
  </calculationViews>
</Calculation:scenario>`;
  const diags = analyzeDocument({ text: unclosedXml, languageId: 'hdbcalculationview' });
  assert.ok(diags.some((d) => d.ruleId === 'HANA-LINT-101'));

  const missingRootId = `<Calculation:scenario xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore">
  <dataSources/>
  <calculationViews/>
  <logicalModel id="X"/>
</Calculation:scenario>`;
  const missingIdDiags = analyzeDocument({ text: missingRootId, languageId: 'hdbcalculationview' });
  assert.ok(missingIdDiags.some((d) => d.ruleId === 'HANA-LINT-101'));
});

test('HANA-LINT-102 / 103 / 104 / 105: unresolved input, cyclic graph, bad arity, CUBE/DIMENSION measures, duplicate ID', () => {
  const brokenCv = `<Calculation:scenario id="app::BROKEN_CV" dataCategory="DIMENSION" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE">
  <dataSources>
    <DataSource id="DS_1" type="DATA_BASE_TABLE"><resourceUri>ORDERS</resourceUri></DataSource>
    <DataSource id="DS_1" type="DATA_BASE_TABLE"><resourceUri>DUP</resourceUri></DataSource>
  </dataSources>
  <calculationViews>
    <calculationView xsi:type="Calculation:JoinView" id="Join_1">
      <input node="#Proj_A"/>
    </calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="Proj_A">
      <input node="#Join_1"/>
    </calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="Proj_Unresolved">
      <input node="#NO_SUCH_SOURCE"/>
    </calculationView>
  </calculationViews>
  <logicalModel id="Unknown_Node">
    <attributes>
      <attribute id="C1"><keyMapping columnObjectName="NoSuchObj" columnName="C1"/></attribute>
    </attributes>
    <baseMeasures>
      <measure id="AMT" aggregationType="sum"><measureMapping columnObjectName="DS_1" columnName="AMT"/></measure>
    </baseMeasures>
  </logicalModel>
</Calculation:scenario>`;

  const diags = analyzeDocument({ text: brokenCv, languageId: 'hdbcalculationview' });
  const ids = new Set(diags.map((d) => d.ruleId));
  for (const expected of ['HANA-LINT-102', 'HANA-LINT-103', 'HANA-LINT-104', 'HANA-LINT-105']) {
    assert.ok(ids.has(expected), `Expected ${expected} in broken calc view`);
  }

  // CUBE without any measures triggers HANA-LINT-104 warning
  const cubeNoMeasures = `<Calculation:scenario id="app::EMPTY_CUBE" dataCategory="CUBE" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE">
  <dataSources><DataSource id="DS_1" type="DATA_BASE_TABLE"><resourceUri>T</resourceUri></DataSource></dataSources>
  <calculationViews>
    <calculationView xsi:type="Calculation:ProjectionView" id="Proj_1"><input node="#DS_1"/></calculationView>
  </calculationViews>
  <logicalModel id="Proj_1"><attributes><attribute id="ID"/></attributes></logicalModel>
</Calculation:scenario>`;
  assert.ok(analyzeDocument({ text: cubeNoMeasures, languageId: 'hdbcalculationview' }).some((d) => d.ruleId === 'HANA-LINT-104'));
});

test('HANA-LINT-106 / 107: legacy privilege setting, XSC schemaName/defaultSchema, ScriptView, and QuickFixes', () => {
  const legacyCv = `<Calculation:scenario
    id="app::LEGACY_CV"
    dataCategory="CUBE"
    defaultSchema="MYSCHEMA"
    applyPrivilegeType="ANALYTIC_PRIVILEGE">
  <dataSources>
    <DataSource id="DS_1" type="DATA_BASE_TABLE">
      <columnObject schemaName="MYSCHEMA" columnObjectName="ORDERS"/>
    </DataSource>
  </dataSources>
  <calculationViews>
    <calculationView xsi:type="Calculation:ScriptView" id="Script_1"/>
  </calculationViews>
  <logicalModel id="Script_1">
    <baseMeasures><measure id="AMT" aggregationType="sum"/></baseMeasures>
  </logicalModel>
</Calculation:scenario>`;

  const diags = analyzeDocument({ text: legacyCv, languageId: 'hdbcalculationview' });
  const lint106 = diags.find((d) => d.ruleId === 'HANA-LINT-106');
  const lint107 = diags.filter((d) => d.ruleId === 'HANA-LINT-107');

  assert.ok(lint106, 'Expected HANA-LINT-106 for ANALYTIC_PRIVILEGE');
  assert.equal(lint107.length, 3, 'Expected defaultSchema, schemaName, and ScriptView diagnostics');

  const fixedPriv = applyTextEdits(legacyCv, lint106.fixes[0].edits);
  assert.match(fixedPriv, /applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"/);

  const schemaFix = lint107.find((d) => d.fixes.length > 0 && d.message.includes('defaultSchema'))!;
  const fixedDefSchema = applyTextEdits(legacyCv, schemaFix.fixes[0].edits);
  assert.equal(/defaultSchema=/.test(fixedDefSchema), false);
});

/** A calculation view with the given root attributes and nodes, plus a minimal logical model on `outputId`. */
function scenario(rootAttrs: string, dataSources: string, nodes: string, outputId: string): string {
  return `<Calculation:scenario id="CV_TEST" ${rootAttrs} applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE">
  <dataSources>${dataSources}</dataSources>
  <calculationViews>${nodes}</calculationViews>
  <logicalModel id="${outputId}"><attributes><attribute id="K"/></attributes></logicalModel>
</Calculation:scenario>`;
}

const THREE_TABLES = ['DEPOTS', 'BINS', 'PALLETS']
  .map((t) => `<DataSource id="${t}" type="DATA_BASE_TABLE"><columnObject columnObjectName="${t}"/></DataSource>`)
  .join('');

test('samples/xs-classic/CV_ORDER_STAR.calculationview: XSC CUBE star join over a join of two inputs passes with zero diagnostics', () => {
  const samplePath = path.join(ROOT, 'samples', 'xs-classic', 'CV_ORDER_STAR.calculationview');
  const xml = fs.readFileSync(samplePath, 'utf8');
  const diags = analyzeDocument({ text: xml, languageId: 'calculationview', filePath: samplePath });
  // HANA-MIG-013 (rename to .hdbcalculationview) is the only other hint an XSC file gets
  assert.deepEqual(diags.filter((d) => d.category === 'calculationview'), []);
  assert.deepEqual(diags.map((d) => d.ruleId), ['HANA-MIG-013']);
});

test('HANA-LINT-103: an anonymization node takes exactly one input', () => {
  const anonymize = (inputs: string[]): string =>
    scenario(
      '',
      THREE_TABLES,
      `<calculationView xsi:type="Calculation:AnonymizeView" id="hidden_depots" method="kAnonymity">${inputs.map((i) => `<input node="${i}"/>`).join('')}</calculationView>`,
      'hidden_depots'
    );
  const arity = (inputs: string[]): string[] =>
    analyzeDocument({ text: anonymize(inputs), languageId: 'hdbcalculationview' }).filter((d) => d.ruleId === 'HANA-LINT-103').map((d) => d.message);
  assert.deepEqual(arity(['DEPOTS']), []);
  assert.deepEqual(arity(['DEPOTS', 'BINS']), ["Node 'hidden_depots' of type 'Calculation:AnonymizeView' requires exactly 1 <input> elements (found 2)."]);
  assert.equal(arity([]).length, 1);
});

test('HANA-LINT-103: a union node takes one input or more', () => {
  const union = (inputs: string[]): string[] =>
    analyzeDocument({
      text: scenario('', THREE_TABLES, `<calculationView xsi:type="Calculation:UnionView" id="all_depots">${inputs.map((i) => `<input node="#${i}"/>`).join('')}</calculationView>`, 'all_depots'),
      languageId: 'hdbcalculationview',
    })
      .filter((d) => d.ruleId === 'HANA-LINT-103')
      .map((d) => d.message);
  assert.deepEqual(union(['DEPOTS']), []);
  assert.deepEqual(union(['DEPOTS', 'BINS', 'PALLETS']), []);
  assert.deepEqual(union([]), ["Node 'all_depots' of type 'Calculation:UnionView' requires at least 1 <input> elements (found 0)."]);
});

test('HANA-LINT-105: what a mapping of the logical model names', () => {
  const mapped = (name: string, nodes = ''): string[] =>
    analyzeDocument({
      text: `<Calculation:scenario id="CV_BINS" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE">
  <dataSources>
    <DataSource id="bins"><resourceUri>app.db::Depot.Bins</resourceUri></DataSource>
    <DataSource id="app.db::PALLETS"><columnObject columnObjectName="PALLET_TABLE"/></DataSource>
  </dataSources>
  <calculationViews>${nodes}</calculationViews>
  <logicalModel id="bins"><attributes><attribute id="K"><keyMapping columnObjectName="${name}" columnName="K"/></attribute></attributes></logicalModel>
</Calculation:scenario>`,
      languageId: 'hdbcalculationview',
    })
      .filter((d) => d.ruleId === 'HANA-LINT-105')
      .map((d) => d.message);
  for (const name of ['bins', 'app.db::Depot.Bins', 'Depot.Bins', 'PALLETS', 'app.db::PALLETS', 'PALLET_TABLE', 'CV_BINS']) assert.deepEqual(mapped(name), [], name);
  assert.deepEqual(mapped('Bins'), ["This mapping reads from 'Bins', but the view has no node or data source of that name."]);
  // with nodes, the mapping names a node
  const node = '<calculationView xsi:type="Calculation:ProjectionView" id="Proj"><input node="#bins"/></calculationView>';
  assert.deepEqual(mapped('Proj', node), []);
  assert.equal(mapped('Depot.Bins', node).length, 1);
});

test('HANA-LINT-106: a view without privilege check is information, and the fix is not preferred', () => {
  const found = (rootAttrs: string) =>
    analyzeDocument({ text: `<Calculation:scenario id="CV" ${rootAttrs}><logicalModel id="CV"/></Calculation:scenario>`, languageId: 'hdbcalculationview' })
      .filter((d) => d.ruleId === 'HANA-LINT-106')
      .map((d) => [d.severity, d.fixes[0].isPreferred, /all rows/.test(d.message)]);
  assert.deepEqual(found('dataCategory="CUBE" applyPrivilegeType="NONE"'), [['information', false, true]]);
  assert.deepEqual(found('dataCategory="DIMENSION" applyPrivilegeType="NONE"'), [['information', false, true]]);
  assert.deepEqual(found('dataCategory="DIMENSION" applyPrivilegeType="ANALYTIC_PRIVILEGE"'), [['warning', true, false]]);
  assert.deepEqual(found('dataCategory="DIMENSION" checkAnalyticPrivileges="true"'), [['warning', true, false]]);
  assert.deepEqual(found('dataCategory="DEFAULT" applyPrivilegeType="NONE"'), []);
  assert.deepEqual(found('dataCategory="CUBE" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE"'), []);
});

test('HANA-LINT-103 [XSC]: a join node of a .calculationview takes exactly two inputs; HDI allows a multi join', () => {
  const join = (inputs: string[]) =>
    scenario(
      '',
      THREE_TABLES,
      `<calculationView xsi:type="Calculation:JoinView" id="jn">${inputs.map((i) => `<input node="#${i}"/>`).join('')}</calculationView>`,
      'jn'
    );
  const arity = (text: string, languageId: string) =>
    analyzeDocument({ text, languageId }).filter((d) => d.ruleId === 'HANA-LINT-103');

  const xscThree = arity(join(['DEPOTS', 'BINS', 'PALLETS']), 'calculationview');
  assert.equal(xscThree.length, 1);
  assert.match(xscThree[0].message, /requires exactly 2 <input> elements \(found 3\)/);
  assert.equal(xscThree[0].severity, 'error');

  assert.deepEqual(arity(join(['DEPOTS', 'BINS']), 'calculationview'), []);
  assert.match(arity(join(['DEPOTS']), 'calculationview')[0].message, /exactly 2 .*found 1/);
  // [XSA] [HDI]: the multi join of the Web IDE modeler is valid
  assert.deepEqual(arity(join(['DEPOTS', 'BINS', 'PALLETS']), 'hdbcalculationview'), []);
  // the target platform set ["hdi"] treats a .calculationview as an HDI artifact
  assert.deepEqual(
    analyzeDocument({
      text: join(['DEPOTS', 'BINS', 'PALLETS']),
      languageId: 'calculationview',
      options: { targetPlatforms: ['hdi'] },
    }).filter((d) => d.ruleId === 'HANA-LINT-103'),
    []
  );
});

/** The `HANA-LINT-104` findings on the data category of a star join or a script view. */
const categoryDiags = (text: string, languageId: string, targetPlatforms?: TargetPlatforms) =>
  analyzeDocument({ text, languageId, ...(targetPlatforms ? { options: { targetPlatforms } } : {}) }).filter(
    (d) => d.ruleId === 'HANA-LINT-104' && /star join|script-based/.test(d.message)
  );

const LOGICAL_JOIN = `<logicalJoin associatedObjectUri="CV_YARD">
  <attributes><attributeRef>#K$local</attributeRef></attributes>
  <associatedAttributeNames><attributeName>K</attributeName></associatedAttributeNames>
  <properties joinOperator="Equal" joinType="referential" cardinality="CN_1"/>
</logicalJoin>`;
const PROJECTION = '<calculationView xsi:type="Calculation:ProjectionView" id="out"><input node="#DEPOTS"/></calculationView>';
const STAR_NODE = '<calculationView xsi:type="Calculation:StarJoinView" id="out"><input node="#DEPOTS"/></calculationView>';
/** A view with `node` as its output node and `extra` at the end of its logical model; `null`: no data category. */
const categoryView = (category: string | null, node: string, extra = ''): string =>
  scenario(category === null ? '' : `dataCategory="${category}"`, THREE_TABLES, node, 'out').replace('</logicalModel>', () => `${extra}</logicalModel>`);

const STAR_JOINS: Readonly<Record<string, (category: string | null) => string>> = {
  'shared dimensions': (category) => categoryView(category, PROJECTION, `<sharedDimensions>${LOGICAL_JOIN}</sharedDimensions>`),
  'two shared dimensions': (category) => categoryView(category, PROJECTION, `<sharedDimensions>${LOGICAL_JOIN}${LOGICAL_JOIN}</sharedDimensions>`),
  'a star join node': (category) => categoryView(category, STAR_NODE),
  'both forms': (category) => categoryView(category, STAR_NODE, `<sharedDimensions>${LOGICAL_JOIN}</sharedDimensions>`),
};

for (const [form, star] of Object.entries(STAR_JOINS)) {
  test(`HANA-LINT-104: data categories of a star join, written with ${form}`, () => {
    const check = (category: string, languageId: string, message: string, targetPlatforms?: TargetPlatforms): void => {
      const text = star(category);
      assert.deepEqual(
        categoryDiags(text, languageId, targetPlatforms).map((d) => [d.severity, text.slice(d.start, d.end), d.message]),
        [['error', `"${category}"`, `LogicalModel validation error: ${message}.`]]
      );
    };
    // [XSC]: only in a CUBE view
    for (const category of ['DIMENSION', 'DEFAULT', 'SQL_ACCESS_ONLY', '']) {
      check(category, 'calculationview', `a star join requires dataCategory="CUBE" in an XS Classic calculation view (found '${category}')`);
    }
    assert.deepEqual(categoryDiags(star('CUBE'), 'calculationview'), []);

    // [XSA] [HDI]: not in a DIMENSION view
    const hdiMessage = 'a star join cannot be used in a view with dataCategory="DIMENSION"';
    check('DIMENSION', 'hdbcalculationview', hdiMessage);
    for (const category of ['CUBE', 'DEFAULT', 'SQL_ACCESS_ONLY', '']) assert.deepEqual(categoryDiags(star(category), 'hdbcalculationview'), [], category);
    // a .calculationview without XS Classic among the target platforms
    check('DIMENSION', 'calculationview', hdiMessage, ['hdi']);
    assert.deepEqual(categoryDiags(star('DEFAULT'), 'calculationview', ['hdi']), []);

    // a view without a dataCategory attribute is not checked
    for (const languageId of ['calculationview', 'hdbcalculationview']) assert.deepEqual(categoryDiags(star(null), languageId), [], languageId);
  });
}

test('HANA-LINT-104: a view without a joined dimension is no star join', () => {
  const extras = {
    'no <sharedDimensions>': '',
    'an empty element': '<sharedDimensions/>',
    'an empty pair of tags': '<sharedDimensions>\n</sharedDimensions>',
    'another child': '<sharedDimensions><descriptions/></sharedDimensions>',
    'a join outside of <sharedDimensions>': LOGICAL_JOIN,
    'a misplaced <sharedDimensions>': `<localDimensions><sharedDimensions>${LOGICAL_JOIN}</sharedDimensions></localDimensions>`,
    'a comment': `<sharedDimensions><!-- ${LOGICAL_JOIN} --></sharedDimensions>`,
  };
  for (const [what, extra] of Object.entries(extras)) {
    for (const languageId of ['calculationview', 'hdbcalculationview']) {
      for (const category of ['DIMENSION', 'DEFAULT', 'CUBE']) {
        assert.deepEqual(categoryDiags(categoryView(category, PROJECTION, extra), languageId), [], `${what}, ${languageId}, ${category}`);
      }
    }
  }
});

test('HANA-LINT-104: data categories of a script-based view', () => {
  const script = (category: string) =>
    scenario(`dataCategory="${category}"`, '', '<calculationView xsi:type="Calculation:ScriptView" id="script"/>', 'script');
  // [XSC]: a script-based view is CUBE or has no data category
  const scriptDim = categoryDiags(script('DIMENSION'), 'calculationview');
  assert.equal(scriptDim.length, 1);
  assert.match(scriptDim[0].message, /script-based/);
  assert.deepEqual(categoryDiags(script('CUBE'), 'calculationview'), []);
  assert.deepEqual(categoryDiags(script(''), 'calculationview'), []);
});

// ---------------------------------------------------------------------------
// calculation view performance rules HANA-PERF-101 .. 108 (performance-rules.md §6)
// ---------------------------------------------------------------------------

const cv = (nodes: string, extra = ''): string => `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore"
    id="app::CV_PERF" dataCategory="CUBE" applyPrivilegeType="SQL_ANALYTIC_PRIVILEGE" schemaVersion="3.0">
  <dataSources>
    <DataSource id="A" type="DATA_BASE_TABLE"><resourceUri>app::A</resourceUri></DataSource>
    <DataSource id="B" type="DATA_BASE_TABLE"><resourceUri>app::B</resourceUri></DataSource>
  </dataSources>
  <calculationViews>
${nodes}
  </calculationViews>
  <logicalModel id="out">
    <baseMeasures><measure id="M" aggregationType="sum"><measureMapping columnObjectName="out" columnName="M"/></measure></baseMeasures>
${extra}
  </logicalModel>
</Calculation:scenario>`;
const join = (attrs: string, joinAttr = 'K', body = ''): string => `    <calculationView xsi:type="Calculation:JoinView" id="jn" ${attrs}>
${body}      <input node="A"/>
      <input node="B"/>
      <joinAttribute name="${joinAttr}"/>
    </calculationView>`;
const out = (input: string): string =>
  `    <calculationView xsi:type="Calculation:AggregationView" id="out"><input node="${input}"/></calculationView>`;
const perf = (xml: string, ruleId: string, languageId = 'hdbcalculationview') =>
  analyzeDocument({ text: xml, languageId }).filter((d) => d.ruleId === ruleId);

test('HANA-PERF-101: join and star join without cardinality', () => {
  const noCard = cv(join('joinType="inner"') + '\n' + out('jn'));
  assert.equal(perf(noCard, 'HANA-PERF-101').length, 1);
  assert.equal(perf(noCard, 'HANA-PERF-101', 'calculationview').length, 1, '[XSC] too');
  assert.equal(perf(cv(join('joinType="inner" cardinality="CN_N"') + '\n' + out('jn')), 'HANA-PERF-101').length, 0);
  const star = (props: string): string =>
    `<sharedDimensions><logicalJoin associatedObjectUri="app::CV_DIM"><properties ${props} joinType="leftOuter" joinOperator="Equal"/></logicalJoin></sharedDimensions>`;
  assert.equal(perf(cv(out('A'), star('')), 'HANA-PERF-101').length, 1);
  assert.equal(perf(cv(out('A'), star('cardinality="CN_1"')), 'HANA-PERF-101').length, 0);
  // performance off silences the calculation view performance rules
  const off = analyzeDocument({ text: noCard, languageId: 'hdbcalculationview', options: { performance: false } });
  assert.equal(off.some((d) => d.ruleId.startsWith('HANA-PERF')), false);
});

test('HANA-PERF-102: prunable join without Optimize Join Columns; QuickFix sets or inserts the attribute', () => {
  const cases: ReadonlyArray<readonly [string, number]> = [
    ['joinType="leftOuter" cardinality="CN_1"', 1],
    ['joinType="rightOuter" cardinality="C1_N"', 1],
    ['joinType="referential" cardinality="C1_1"', 1],
    ['joinType="leftOuter" cardinality="CN_N"', 0],
    ['joinType="inner" cardinality="CN_1"', 0],
    ['joinType="leftOuter" cardinality="CN_1" optimizeJoinColumns="true"', 0],
  ];
  for (const [attrs, expected] of cases) {
    assert.equal(perf(cv(join(attrs) + '\n' + out('jn')), 'HANA-PERF-102').length, expected, attrs);
  }
  for (const attrs of ['joinType="leftOuter" cardinality="CN_1"', 'joinType="leftOuter" cardinality="CN_1" optimizeJoinColumns="false"']) {
    const xml = cv(join(attrs) + '\n' + out('jn'));
    const [d] = perf(xml, 'HANA-PERF-102');
    assert.equal(d.severity, 'hint');
    assert.notEqual(d.fixes[0].isPreferred, true);
    const fixed = applyTextEdits(xml, d.fixes[0].edits);
    assert.match(fixed, /cardinality="CN_1" optimizeJoinColumns="true">/);
    assert.equal(perf(fixed, 'HANA-PERF-102').length, 0);
  }
});

test('HANA-PERF-103: join on a calculated attribute or on a measure of an input node', () => {
  const calcInJoin = join(
    'joinType="inner" cardinality="CN_1"',
    'CK',
    '      <calculatedViewAttributes><calculatedViewAttribute id="CK" datatype="INTEGER"><formula>1</formula></calculatedViewAttribute></calculatedViewAttributes>\n'
  );
  assert.equal(perf(cv(calcInJoin + '\n' + out('jn')), 'HANA-PERF-103').length, 1);

  const measureBelow = `    <calculationView xsi:type="Calculation:AggregationView" id="agg">
      <viewAttributes><viewAttribute id="K"/><viewAttribute id="QTY" aggregationType="sum"/></viewAttributes>
      <input node="B"/>
    </calculationView>
    <calculationView xsi:type="Calculation:JoinView" id="jn" joinType="inner" cardinality="CN_1">
      <input node="A"/>
      <input node="agg"><mapping xsi:type="Calculation:AttributeMapping" target="JQ" source="QTY"/></input>
      <joinAttribute name="JQ"/>
    </calculationView>
${out('jn')}`;
  const [d] = perf(cv(measureBelow), 'HANA-PERF-103');
  assert.match(d.message, /measure 'JQ'/);
  assert.equal(perf(cv(join('joinType="inner" cardinality="CN_1"') + '\n' + out('jn')), 'HANA-PERF-103').length, 0);
});

test('HANA-PERF-104 / 105: node filters on calculated columns, measures and converted columns', () => {
  const node = (filter: string): string => `    <calculationView xsi:type="Calculation:ProjectionView" id="prj" filterExpressionLanguage="SQL">
      <viewAttributes><viewAttribute id="K"/><viewAttribute id="AMT" aggregationType="sum"/></viewAttributes>
      <calculatedViewAttributes><calculatedViewAttribute id="C1" datatype="INTEGER" expressionLanguage="SQL"><formula>&quot;K&quot; + 1</formula></calculatedViewAttribute></calculatedViewAttributes>
      <input node="A"/>
      <filter>${filter}</filter>
    </calculationView>
${out('prj')}`;
  assert.equal(perf(cv(node('&quot;C1&quot; &gt; 3 AND &quot;C1&quot; &lt; 9')), 'HANA-PERF-104').length, 1, 'one per column');
  assert.match(perf(cv(node('&quot;AMT&quot; &gt; 0')), 'HANA-PERF-104')[0].message, /measure 'AMT'/);
  assert.equal(perf(cv(node('&quot;K&quot; = 3')), 'HANA-PERF-104').length, 0);
  assert.equal(perf(cv(node('TO_INTEGER(&quot;K&quot;) = 3')), 'HANA-PERF-105').length, 1);
  assert.equal(perf(cv(node("&quot;K&quot; = TO_INTEGER('3')")), 'HANA-PERF-105').length, 0);
});

test('HANA-PERF-106 / 107: filter push-down blockers in HDI views only', () => {
  const rank = (opt: string): string => `    <calculationView xsi:type="Calculation:RankView" id="rnk" ${opt}><input node="A"/></calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="mid"><input node="rnk"/></calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="flt"><input node="mid"/><filter>&quot;K&quot; = 1</filter></calculationView>
${out('flt')}`;
  assert.equal(perf(cv(rank('')), 'HANA-PERF-106').length, 1, 'filter two levels above');
  assert.equal(perf(cv(rank('allowFilterPushdown="true"')), 'HANA-PERF-106').length, 0);
  assert.equal(perf(cv(rank('')), 'HANA-PERF-106', 'calculationview').length, 0, 'not checked in [XSC]');
  const noFilter = `    <calculationView xsi:type="Calculation:RankView" id="rnk"><input node="A"/></calculationView>\n${out('rnk')}`;
  assert.equal(perf(cv(noFilter), 'HANA-PERF-106').length, 0, 'no filter above');

  const window = (opt: string, filter = '<filter>&quot;K&quot; = 1</filter>'): string => `    <calculationView xsi:type="Calculation:WindowFunctionView" id="win" ${opt}><input node="A"/></calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="flt"><input node="win"/>${filter}</calculationView>
${out('flt')}`;
  assert.deepEqual(perf(cv(window('')), 'HANA-PERF-106').map((d) => d.message), [
    "Window function node 'win' does not pass the filter of node 'flt' down (Allow Filter Push Down is not set); the window function reads all rows below it.",
  ]);
  assert.equal(perf(cv(window('allowFilterPushdown="false"')), 'HANA-PERF-106').length, 1);
  assert.equal(perf(cv(window('allowFilterPushdown="true"')), 'HANA-PERF-106').length, 0);
  assert.equal(perf(cv(window('', '')), 'HANA-PERF-106').length, 0, 'no filter above');
  assert.match(perf(cv(rank('')), 'HANA-PERF-106')[0].message, /^Rank node 'rnk' .*; the rank reads/);

  const shared = (opt: string, filter: string): string => `    <calculationView xsi:type="Calculation:ProjectionView" id="src" ${opt}><input node="A"/></calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="p1"><input node="src"/>${filter}</calculationView>
    <calculationView xsi:type="Calculation:ProjectionView" id="p2"><input node="src"/></calculationView>
    <calculationView xsi:type="Calculation:UnionView" id="un"><input node="p1"/><input node="p2"/></calculationView>
${out('un')}`;
  assert.equal(perf(cv(shared('', '<filter>&quot;K&quot; = 1</filter>')), 'HANA-PERF-107').length, 1);
  assert.equal(perf(cv(shared('ignoreMultipleOutputsForFilter="true"', '<filter>&quot;K&quot; = 1</filter>')), 'HANA-PERF-107').length, 0);
  assert.equal(perf(cv(shared('', '')), 'HANA-PERF-107').length, 0);
});

test('HANA-PERF-108: column engine expressions in HDI views', () => {
  const calc = (lang: string): string => `    <calculationView xsi:type="Calculation:ProjectionView" id="prj">
      <calculatedViewAttributes><calculatedViewAttribute id="C1" datatype="INTEGER" expressionLanguage="${lang}"><formula>1</formula></calculatedViewAttribute></calculatedViewAttributes>
      <input node="A"/>
    </calculationView>
${out('prj')}`;
  assert.equal(perf(cv(calc('COLUMN_ENGINE')), 'HANA-PERF-108').length, 1);
  assert.equal(perf(cv(calc('SQL')), 'HANA-PERF-108').length, 0);
  assert.equal(perf(cv(calc('COLUMN_ENGINE')), 'HANA-PERF-108', 'calculationview').length, 0);

  const filter = (lang: string, text: string): string => `    <calculationView xsi:type="Calculation:ProjectionView" id="prj" filterExpressionLanguage="${lang}"><input node="A"/>${text}</calculationView>
${out('prj')}`;
  const written = '<filter>&quot;K&quot;==1</filter>';
  const text = cv(filter('COLUMN_ENGINE', written));
  const [found, ...more] = perf(text, 'HANA-PERF-108');
  assert.match(found.message, /^Filter of node 'prj' uses the column engine/);
  assert.equal(text.slice(found.start, found.end), '"COLUMN_ENGINE"');
  assert.equal(more.length, 0);
  assert.equal(perf(cv(filter('SQL', written)), 'HANA-PERF-108').length, 0);
  for (const none of ['', '<filter/>', '<filter> </filter>']) assert.equal(perf(cv(filter('COLUMN_ENGINE', none)), 'HANA-PERF-108').length, 0, `no filter: ${none}`);
  assert.equal(perf(text, 'HANA-PERF-108', 'calculationview').length, 0);
});
