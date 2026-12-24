/**
 * Find All References and Rename for the columns that calculation views and analytic privileges name, and for the
 * columns of the nodes of a calculation view (`docs/specs/diagnostics/sql-intellisense.md` §8.10, columns;
 * `docs/specs/artifacts/calculationview-schema.md` §13).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { originsOf, readCalculationViewColumns } from '../src/analyzer/calculationview-columns';
import { readCalculationView } from '../src/analyzer/calculationview-model';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { artifactDefinitions, artifactHover } from '../src/sql/artifact-objects';
import { ObjectReferences } from '../src/sql/object-references';
import { Workspace } from './helpers/column-workspace';

// ---- parts of a view -------------------------------------------------------------------------------------------------

const source = (id: string, uri = `app::${id}`): string => `<DataSource id="${id}"><resourceUri>${uri}</resourceUri></DataSource>`;
const columns = (...ids: string[]): string => `<viewAttributes>${ids.map((id) => `<viewAttribute id="${id}"/>`).join('')}</viewAttributes>`;
const map = (target: string, from = target): string => `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${from}"/>`;
const input = (node: string, ...mappings: string[]): string => `<input node="#${node}">${mappings.join('')}</input>`;
const node = (type: string, id: string, ...content: string[]): string => `<calculationView xsi:type="Calculation:${type}" id="${id}">\n${content.join('\n')}\n</calculationView>`;
const output = (id: string, from: string, column = id, rest = ''): string => `<attribute id="${id}"><keyMapping columnObjectName="${from}" columnName="${column}"/>${rest}</attribute>`;
const semantics = (id: string, attributes: string[], ...rest: string[]): string => `<logicalModel id="${id}">\n<attributes>\n${attributes.join('\n')}\n</attributes>\n${rest.join('\n')}\n</logicalModel>`;
const view = (id: string, sources: string[], nodes: string[], ...rest: string[]): string =>
  `<Calculation:scenario id="${id}">\n<dataSources>${sources.join('')}</dataSources>\n<calculationViews>\n${nodes.join('\n')}\n</calculationViews>\n${rest.join('\n')}\n</Calculation:scenario>`;

const ORDERS = 'COLUMN TABLE "app::ORDERS" ("ID" INTEGER, "STATUS" NVARCHAR(10), "AMOUNT" DECIMAL(15, 2))';
const ITEMS = 'COLUMN TABLE "app::ITEMS" ("ID" INTEGER, "STATUS" NVARCHAR(10), "QTY" INTEGER)';
const T = 'src/ORDERS.hdbtable';
const CV = 'src/CV.hdbcalculationview';
const STATUS = `${T}: "STA|TUS" NVARCHAR`;

/** `<output column>: <source>.<column>, ...` of each output column. */
function origins(text: string): string[] {
  const read = readCalculationView(text);
  assert.deepEqual(read.errors, []);
  return readCalculationViewColumns(text, read).output.map(
    (c) => `${c.name}: ${originsOf(c).map((o) => (o.kind === 'source' ? `${o.dataSource.id}.${o.name}` : o.kind === 'unknown' ? `?${o.reason}` : 'constant')).join(', ')}`
  );
}

/** The changed text of the view after the rename, without edits that need confirmation. */
function renamed(ws: Workspace, cursor: string, name: string, path = CV): string {
  const { files, confirm } = ws.rename(cursor, name);
  assert.deepEqual(confirm, []);
  return files[path];
}

// ---------------------------------------------------------------------------
// A renamed column of a data source
// ---------------------------------------------------------------------------

test('a mapping reads the new name, and the view keeps its columns', () => {
  const text = view('app::CV', [source('ORDERS'), source('ITEMS')], [
    node('JoinView', 'J', columns('STATE', 'QTY', 'KEY'), input('ORDERS', map('STATE', 'STATUS'), map('KEY', 'ID')), input('ITEMS', map('QTY'), map('KEY', 'ID')), '<joinAttribute name="KEY"/>'),
  ], semantics('J', [output('STATE', 'J'), output('QTY', 'J')]));
  const ws = new Workspace({ [T]: ORDERS, 'src/ITEMS.hdbtable': ITEMS, [CV]: text, 'src/r.sql': 'SELECT "STATE" FROM "app::CV";' });
  assert.deepEqual(ws.references(STATUS), [`${CV}:6 STATUS`, `${T}:1 "STATUS"`].reverse());
  const after = renamed(ws, STATUS, 'ORDER_STATUS');
  assert.equal(after, text.replace('source="STATUS"', 'source="ORDER_STATUS"'));
  assert.deepEqual(origins(after), ['STATE: ORDERS.ORDER_STATUS', 'QTY: ITEMS.QTY']);
  // from the mapping, too; a join column of both inputs changes in the input of its table only
  assert.equal(ws.prepare(`${CV}: source="STA|TUS"`), 'STATUS');
  assert.deepEqual(ws.references(`${CV}: source="STA|TUS"`, false), [`${CV}:6 STATUS`]);
  assert.equal(renamed(ws, 'src/ITEMS.hdbtable: "I|D"', 'ITEM_ID'), text.replace(`${map('QTY')}${map('KEY', 'ID')}`, `${map('QTY')}${map('KEY', 'ITEM_ID')}`));
});

test('a column without a mapping gets one', () => {
  const text = view('app::CV', [source('ORDERS')], [node('ProjectionView', 'P', columns('ID', 'STATUS'), '<input node="#ORDERS"/>'), node('AggregationView', 'A', columns('ID', 'STATUS'), input('P'))], semantics('A', [output('ID', 'A'), output('STATUS', 'A')]));
  const ws = new Workspace({ [T]: ORDERS, [CV]: text });
  // the id of the node's column is where the view reads the table's
  assert.deepEqual(ws.references(STATUS, false), [`${CV}:5 STATUS`]);
  const after = renamed(ws, STATUS, 'ORDER_STATUS');
  assert.equal(after, text.replace('<input node="#ORDERS"/>', `<input node="#ORDERS">\n  ${map('STATUS', 'ORDER_STATUS')}\n</input>`));
  assert.deepEqual(origins(after), ['ID: ORDERS.ID', 'STATUS: ORDERS.ORDER_STATUS']);
  // the name that it has already changes nothing
  for (const cursor of [STATUS, `${CV}: <viewAttribute id="STA|TUS"`]) assert.equal(ws.rename(cursor, 'STATUS').files[CV], undefined);
  // beside other mappings, on a line of its own; no second one for a node type that needs a mapping
  const mapped = text.replace('<input node="#ORDERS"/>', `<input node="#ORDERS">\n  ${map('ID')}\n</input>`);
  assert.equal(
    renamed(new Workspace({ [T]: ORDERS, [CV]: mapped }), STATUS, 'ORDER_STATUS'),
    mapped.replace(map('ID'), `${map('STATUS', 'ORDER_STATUS')}\n  ${map('ID')}`)
  );
  assert.deepEqual(new Workspace({ [T]: ORDERS, [CV]: text.replace('ProjectionView', 'UnionView') }).references(STATUS, false), []);
});

test('unions, join conditions, text joins, and a view without nodes', () => {
  const union = view('app::CV', [source('ORDERS'), source('ITEMS')], [node('UnionView', 'U', columns('S'), input('ORDERS', map('S', 'STATUS')), input('ITEMS', map('S', 'STATUS')))], semantics('U', [output('S', 'U')]));
  const files = { [T]: ORDERS, 'src/ITEMS.hdbtable': ITEMS };
  const after = renamed(new Workspace({ ...files, [CV]: union }), STATUS, 'ORDER_STATUS');
  assert.deepEqual(origins(after), ['S: ORDERS.ORDER_STATUS, ITEMS.STATUS']);

  // the condition names a column that the node does not map
  const condition = node('NonEquiJoinView', 'N', columns('QTY'), input('ORDERS'), input('ITEMS', map('QTY')), '<joinExpression>&quot;ORDERS&quot;.&quot;STATUS&quot; &gt; LEFT("ITEMS"."STATUS", 2)</joinExpression>');
  const join = view('app::CV', [source('ORDERS'), source('ITEMS')], [condition], semantics('N', [output('QTY', 'N')]));
  assert.equal(renamed(new Workspace({ ...files, [CV]: join }), STATUS, 'ORDER_STATUS'), join.replace('&quot;STATUS&quot;', '&quot;ORDER_STATUS&quot;'));
  assert.equal(renamed(new Workspace({ ...files, [CV]: join }), 'src/ITEMS.hdbtable: "STA|TUS"', 'S'), join.replace('"ITEMS"."STATUS"', '"ITEMS"."S"'));

  // the language column is that of the right input
  const texts = view('app::CV', [source('ORDERS'), source('ITEMS')], [node('JoinView', 'J" joinType="text" languageColumn="STATUS', columns('ID'), input('ORDERS', map('ID')), input('ITEMS', map('ID')))], semantics('J', [output('ID', 'J')]));
  assert.deepEqual(new Workspace({ ...files, [CV]: texts }).references(STATUS, false), []);
  assert.deepEqual(new Workspace({ ...files, [CV]: texts }).references('src/ITEMS.hdbtable: "STA|TUS"', false), [`${CV}:4 STATUS`]);

  const plain = view('app::CV', [source('ORDERS')], [], semantics('ORDERS', [output('S', 'ORDERS', 'STATUS')], '<filter>"STATUS" = \'A\'</filter>'));
  const direct = renamed(new Workspace({ [T]: ORDERS, [CV]: plain }), STATUS, 'ORDER_STATUS');
  assert.equal(direct, plain.replace('columnName="STATUS"', 'columnName="ORDER_STATUS"').replace('"STATUS" =', '"ORDER_STATUS" ='));
});

test('a source by a synonym, a CDS entity, a SQL view, and a table of the repository', () => {
  const over = (uri: string, column = 'STATUS'): string => view('app::CV', [source('S', uri)], [node('ProjectionView', 'P', columns('C'), input('S', map('C', column)))], semantics('P', [output('C', 'P')]));
  const synonym = new Workspace({ [T]: ORDERS, 'src/s.hdbsynonym': '{"app::SYN": {"target": {"object": "app::ORDERS"}}}', [CV]: over('app::SYN') });
  assert.equal(renamed(synonym, STATUS, 'NEW'), over('app::SYN', 'NEW'));
  const cds = new Workspace({ 'src/m.hdbcds': 'namespace app;\ncontext m {\n  entity Orders { key id : Integer; status : String(10); };\n};', [CV]: over('app::m.Orders', 'status') });
  assert.equal(renamed(cds, 'src/m.hdbcds: sta|tus : String', 'state'), over('app::m.Orders', 'state'));
  // the view keeps its column when that of the table is renamed, so the calculation view stays
  const sql = new Workspace({ [T]: ORDERS, 'src/V.hdbview': 'VIEW "app::V" AS SELECT "STATUS" FROM "app::ORDERS"', [CV]: over('app::V') });
  assert.deepEqual(Object.keys(sql.rename(STATUS, 'NEW').files), [T, 'src/V.hdbview']);
  assert.equal(renamed(sql, 'src/V.hdbview: "STA|TUS"', 'NEW'), over('app::V', 'NEW'));
  // through a `*` with confirmation
  const star = new Workspace({ [T]: ORDERS, 'src/V.hdbview': 'VIEW "app::V" AS SELECT * FROM "app::ORDERS"', [CV]: over('app::V') });
  assert.deepEqual(star.rename(STATUS, 'NEW').confirm, [`${CV}:6 Reads the column through the '*' of V`]);
  const classic = over('').replace('<resourceUri></resourceUri>', '<columnObject schemaName="S" columnObjectName="ORDERS"/>');
  const table = new Workspace({ 'a/o.sql': 'CREATE COLUMN TABLE "S"."ORDERS" ("STATUS" INTEGER);\nCREATE COLUMN TABLE "X"."ORDERS" ("STATUS" INTEGER);', 'a/CV.calculationview': classic });
  assert.equal(renamed(table, 'a/o.sql: "S"."ORDERS" ("STA|TUS"', 'NEW', 'a/CV.calculationview'), classic.replace('source="STATUS"', 'source="NEW"'));
  assert.equal(table.rename('a/o.sql: "X"."ORDERS" ("STA|TUS"', 'NEW').files['a/CV.calculationview'], undefined);
});

test('a column of the same name of another source stays, and a shared id needs confirmation', () => {
  const nodes = [node('ProjectionView', 'P', columns('STATUS'), input('ITEMS'))];
  const other = view('app::CV', [source('ITEMS')], nodes, semantics('P', [output('STATUS', 'P')]));
  const ws = new Workspace({ [T]: ORDERS, 'src/ITEMS.hdbtable': ITEMS, [CV]: other });
  assert.deepEqual(ws.references(STATUS, false), []);
  assert.deepEqual(Object.keys(ws.rename(STATUS, 'NEW').files), [T]);
  assert.equal(ws.unread(STATUS), undefined);
  const twice = view('app::CV', [source('S', 'app::ORDERS'), source('S', 'app::ITEMS')], [node('ProjectionView', 'P', columns('C'), input('S', map('C', 'STATUS')))], semantics('P', [output('C', 'P')]));
  const shared = new Workspace({ [T]: ORDERS, 'src/ITEMS.hdbtable': ITEMS, [CV]: twice }).rename(STATUS, 'NEW');
  assert.deepEqual(shared.confirm, [`${CV}:6 Several parts of the view have this id`]);
  assert.equal(shared.files[CV], twice.replace('source="STATUS"', 'source="NEW"'));
});

// ---------------------------------------------------------------------------
// A renamed output column
// ---------------------------------------------------------------------------

/** A view whose output column `region` has a place of each kind in the semantics node, the variables and the cubes. */
const everywhere = (region: string): string => {
  const model = semantics(
    'A',
    [
      output(region, 'A', 'REGION'),
      `<attribute id="CODE" descriptionColumnName="${region}"><descriptions defaultDescription="REGION"/><keyMapping columnObjectName="A" columnName="CODE"/><unitCurrencyAttribute attributeName="#${region}"/></attribute>`,
      `<attribute id="MASKED"><keyMapping columnObjectName="A" columnName="CODE"/><maskingExpression>LEFT("${region}", 1)</maskingExpression></attribute>`,
    ],
    `<calculatedAttributes><calculatedAttribute id="UP"><keyCalculation datatype="NVARCHAR"><formula>UPPER("${region}") || '"REGION"' || "CODE" /* "REGION" */</formula></keyCalculation></calculatedAttribute></calculatedAttributes>`,
    `<baseMeasures><measure id="AMOUNT"><measureMapping columnObjectName="A" columnName="AMOUNT"/></measure></baseMeasures>`,
    `<calculatedMeasures><measure id="N" calculatedMeasureType="counter"><formula>1</formula><exceptionAggregation><attribute attributeName="${region}"/></exceptionAggregation></measure></calculatedMeasures>`,
    `<restrictedMeasures><measure id="R" baseMeasure="AMOUNT"><restriction><filter attributeName="${region}"/><attributeName>${region}</attributeName></restriction></measure><measure id="E" baseMeasure="AMOUNT"><restrictionExpression>"${region}" = 'X'</restrictionExpression></measure></restrictedMeasures>`,
    `<filter>"${region}" = '$$P$$'</filter>`,
    `<sortAttributes><sortAttribute id="${region}"/></sortAttributes>`,
    `<localDimensions><localDimension><attributeRef>#${region}</attributeRef><hierarchies><hierarchy><levels><level levelAttribute="#${region}" orderAttribute="${region}"/></levels><attributeParentPair attribute="${region}" parentAttribute="#${region}"/><timeProperties><validFromElement>${region}</validFromElement><validToElement>#${region}</validToElement></timeProperties></hierarchy></hierarchies></localDimension></localDimensions>`
  );
  return view(
    'app::CV',
    [source('T')],
    [node('AggregationView', 'A', columns('REGION', 'CODE', 'AMOUNT'), input('T'), '<filter>"REGION" = 1</filter>')],
    `<localVariables><variable id="V"><variableProperties><valueDomain><attribute name="${region}"/></valueDomain></variableProperties></variable></localVariables>`,
    model,
    `<mdsCubes><mdsCube id="M"><mdsCubeDimensions><mdsCubeDimension id="${region}"/></mdsCubeDimensions></mdsCube></mdsCubes>`
  );
};

test('an output column: every place of the semantics node, the variables and the cubes, and its readers', () => {
  const reader = (column: string): string => view('app::R', [source('CV')], [node('ProjectionView', 'P', columns('C'), input('CV', map('C', column)))], semantics('P', [output('C', 'P')]));
  const ws = new Workspace({
    [CV]: everywhere('REGION'),
    'src/R.hdbcalculationview': reader('REGION'),
    'src/q.sql': 'SELECT "REGION" FROM "app::CV" WHERE "CODE" = 1;',
    'src/V.hdbview': 'VIEW "app::V" AS SELECT "REGION" FROM "app::CV"',
    'src/s.xsodata': 'service { "app::CV" as "CV" with ("REGION"); }',
  });
  const after = { [CV]: everywhere('AREA'), 'src/R.hdbcalculationview': reader('AREA'), 'src/q.sql': 'SELECT "AREA" FROM "app::CV" WHERE "CODE" = 1;', 'src/V.hdbview': 'VIEW "app::V" AS SELECT "AREA" AS "REGION" FROM "app::CV"', 'src/s.xsodata': 'service { "app::CV" as "CV" with ("AREA"); }' };
  for (const cursor of [`${CV}: <attribute id="REG|ION"`, `${CV}: levelAttribute="#REG|ION"`, `${CV}: UPPER("REG|ION")`, 'src/R.hdbcalculationview: source="REG|ION"', 'src/q.sql: "REG|ION"']) {
    assert.equal(ws.prepare(cursor), 'REGION', cursor);
    assert.deepEqual(ws.rename(cursor, cursor.includes('hdbcalc') ? 'AREA' : '"AREA"'), { files: after, confirm: [] }, cursor);
  }
  // 20 places in the view, 1 in each reader; without the definition one less
  assert.equal(ws.references(`${CV}: <attribute id="REG|ION"`).length, 24);
  assert.equal(ws.references(`${CV}: <attribute id="REG|ION"`, false).length, 23);
  assert.equal(ws.property(`${CV}: <attribute id="REG|ION"`, 'AREA'), "'REGION' is a property of the OData service src/s.xsodata. Its clients read 'AREA' after the rename.");
});

test('an output column: measures, hidden columns, and new names that are refused', () => {
  const model = semantics(
    'A',
    [output('REGION', 'A'), output('SECRET', 'A').replace('id="SECRET"', 'id="SECRET" hidden="true"')],
    '<baseMeasures><measure id="AMOUNT"><measureMapping columnObjectName="A" columnName="AMOUNT"/></measure></baseMeasures>',
    '<restrictedMeasures><measure id="R" baseMeasure="AMOUNT"/></restrictedMeasures>',
    '<calculatedMeasures><measure id="C"><formula>"AMOUNT" * "RATE" + "SECRET"</formula></measure></calculatedMeasures>'
  );
  const text = view('app::CV', [source('T')], [node('AggregationView', 'A', columns('REGION', 'SECRET', 'AMOUNT', 'RATE'), input('T'))], model);
  const ws = new Workspace({ [CV]: text, 'src/q.sql': 'SELECT "AMOUNT" FROM "app::CV";' });
  assert.deepEqual(ws.references(`${CV}: baseMeasure="AMO|UNT"`), [`${CV}:14 AMOUNT`, `${CV}:15 AMOUNT`, `${CV}:16 "AMOUNT"`, 'src/q.sql:1 "AMOUNT"']);
  const path = `in ${CV}.`;
  assert.equal(ws.refused(`${CV}: <measure id="AMO|UNT"`, 'REGION'), `'REGION' is already a column of CV ${path}`);
  assert.equal(ws.refused(`${CV}: <measure id="AMO|UNT"`, 'SECRET'), `'SECRET' is already a column of CV ${path}`);
  // the formula reads the column RATE of the node: an output column of that name would take its place
  assert.equal(ws.refused(`${CV}: <measure id="AMO|UNT"`, 'RATE'), `'RATE' would change how line 16 of ${CV} is read.`);
  assert.equal(ws.refused(`${CV}: <measure id="AMO|UNT"`, ' '), 'The new name is empty.');
  assert.equal(renamed(ws, `${CV}: <attribute id="SEC|RET"`, 'S'), text.replace('id="SECRET" hidden', 'id="S" hidden').replace('+ "SECRET"', '+ "S"'));
  assert.equal(ws.prepare(`${CV}: + "SEC|RET"`), 'SECRET');
  assert.equal(ws.prepare(`${CV}: <attribute id="REG|ION"`, false), 'Renaming columns needs the workspace index.');
});

test('names with the characters that XML and SQL escape, CDATA, comments, and single quotes', () => {
  const text = (attribute: string, single: string, sql: string, raw: string): string =>
    view(
      'app::CV',
      [source('T')],
      [node('ProjectionView', 'A', columns('X'), input('T'))],
      semantics(
        'A',
        [output(attribute, 'A', 'X')],
        `<calculatedAttributes><calculatedAttribute id="C"><keyCalculation><formula><!-- "OLD" -->&quot;${sql}&quot; || <![CDATA["${raw}" || '<']]></formula></keyCalculation></calculatedAttribute></calculatedAttributes>`,
        `<sortAttributes><sortAttribute id='${single}'/></sortAttributes>`
      )
    );
  const ws = new Workspace({ [CV]: text('OLD', 'OLD', 'OLD', 'OLD') });
  assert.equal(renamed(ws, `${CV}: <attribute id="O|LD"`, `A&B's "C"`), text("A&amp;B's &quot;C&quot;", 'A&amp;B&apos;s &quot;C&quot;', "A&amp;B's &quot;&quot;C&quot;&quot;", `A&B's ""C""`));
  const escaped = new Workspace({ [CV]: text('A&amp;B', 'A&amp;B', 'A&amp;B', 'A&B') });
  assert.equal(escaped.prepare(`${CV}: <attribute id="A&am|p;B"`), 'A&amp;B');
  assert.equal(renamed(escaped, `${CV}: <attribute id="A&am|p;B"`, 'OLD'), text('OLD', 'OLD', 'OLD', 'OLD'));
});

// ---------------------------------------------------------------------------
// The columns of a node
// ---------------------------------------------------------------------------

test('a column of a node: its places, the nodes above it, and its own input', () => {
  const text = view(
    'app::CV',
    [source('ORDERS')],
    [
      node('ProjectionView', 'P', columns('ID', 'STATUS'), input('ORDERS'), '<calculatedViewAttributes><calculatedViewAttribute id="F"><formula>"STATUS" || "ID"</formula></calculatedViewAttribute></calculatedViewAttributes>', '<filter>"STATUS" = 1</filter>'),
      node('AggregationView', 'A', columns('STATUS', 'F'), input('P')),
    ],
    semantics('A', [output('STATUS', 'A'), output('F', 'A')])
  );
  const ws = new Workspace({ [T]: ORDERS, [CV]: text, 'src/q.sql': 'SELECT "STATUS" FROM "app::CV";' });
  const cursor = `${CV}: <viewAttribute id="STA|TUS"/></viewAttributes>\n<input node="#ORDERS"`;
  assert.equal(ws.prepare(cursor), 'STATUS');
  // the column of the node above, which reads it without a mapping, included
  assert.deepEqual(ws.references(cursor), [`${CV}:5 STATUS`, `${CV}:7 "STATUS"`, `${CV}:8 "STATUS"`, `${CV}:11 STATUS`]);
  assert.deepEqual(ws.references(cursor, false).length, 3);
  const { files, confirm } = ws.rename(cursor, 'STATE');
  assert.deepEqual([Object.keys(files), confirm], [[CV], []]);
  assert.equal(
    files[CV],
    text
      .replace('<viewAttribute id="STATUS"/>', '<viewAttribute id="STATE"/>')
      .replace('<input node="#ORDERS">', `<input node="#ORDERS">${map('STATE', 'STATUS')}`)
      .replace('"STATUS" ||', '"STATE" ||')
      .replace('"STATUS" = 1', '"STATE" = 1')
      .replace('<input node="#P">', `<input node="#P">${map('STATUS', 'STATE')}`)
  );
  assert.deepEqual(origins(files[CV]), origins(text));
  assert.equal(ws.refused(cursor, 'F'), "'F' is already a column of the node 'P'.");
  assert.equal(ws.refused(cursor, ''), 'The new name is empty.');
  // the column of the output node: only its mapping in the semantics node changes there
  const top = renamed(ws, `${CV}: columnName="STA|TUS"`, 'STATE');
  assert.ok(top.includes(output('STATUS', 'A', 'STATE')) && top.includes(`<input node="#P">${map('STATE', 'STATUS')}`), top);
});

test('a column of a node: ranks, windows, restrictions, joins, anonymization', () => {
  const at = (c: string): string =>
    view(
      'app::CV',
      [source('T')],
      [
        node('ProjectionView', 'P', columns(c), input('T', map(c, 'X')), `<restrictedViewAttributes><restrictedViewAttribute id="R" baseViewAttribute="${c}"><restriction><filter attributeName="${c}"/><attributeName>${c}</attributeName></restriction></restrictedViewAttribute></restrictedViewAttributes>`),
        node('RankView', 'K', columns('C'), input('P', map('C', c)), '<rankingFilter><partitionViewAttributeName id="C"/><order byViewAttributeName="C"/><rankViewAttributeName>RANK</rankViewAttributeName></rankingFilter>'),
        node('WindowFunctionView', 'W', columns('C'), input('P', map('C', c)), '<partitionAttributes><partitionAttribute>C</partitionAttribute></partitionAttributes><orderAttributes><orderAttribute>C</orderAttribute></orderAttributes><functions><function><arguments><argument>"C"</argument></arguments><resultColumn>W1</resultColumn></function></functions>'),
        node('JoinView', 'J', columns('C'), input('K', map('C')), input('W', map('C')), '<joinAttribute name="C"/>', '<joinExpression>"K"."RANK" = "W"."W1"</joinExpression>', '<semanticAttributeMapping attribute1="C" attribute2="C"/><columnBasedPruningAttributes><columnBasedPruningAttribute id="C"/></columnBasedPruningAttributes>'),
        node('AnonymizeView', 'N', columns('C'), input('J', map('C')), '<anonymizeParameterization><qidColumn id="C"/><qidColumnHierarchy id="C"/><seqColumn>C</seqColumn><noisedColumn>C</noisedColumn></anonymizeParameterization>'),
      ],
      semantics('N', [output('C', 'N')])
    );
  const ws = new Workspace({ [CV]: at('OLD') });
  assert.equal(renamed(ws, `${CV}: baseViewAttribute="OL|D"`, 'NEW'), at('NEW'));
  const count = (cursor: string): number => ws.references(`${CV}: ${cursor}`).length;
  assert.deepEqual(
    [count('<partitionViewAttributeName id="|C"'), count('<partitionAttribute>|C'), count('<joinAttribute name="|C"'), count('<qidColumn id="|C"'), count('<rankViewAttributeName>RA|NK'), count('<resultColumn>W|1')],
    // the definition, the mapping of the node, its own places, and the mapping of the node above
    [5, 6, 8, 7, 2, 2]
  );
});

test('a column of a node: the code of a script or a function, and a name that nothing has', () => {
  const text = view('app::CV', [source('F')], [node('TableFunctionView', 'TF', columns('A'), input('F')), node('ProjectionView', 'P', columns('A', 'B'), input('TF', map('A'), map('B', 'GONE')))], semantics('P', [output('A', 'P')], '<filter>"NONE" = 1</filter>'));
  const ws = new Workspace({ [CV]: text });
  assert.equal(ws.prepare(`${CV}: source="|A"`), "'A' comes from the code of the node 'TF'. Rename it there first.");
  assert.equal(ws.references(`${CV}: source="|A"`).length, 2);
  assert.equal(ws.refused(`${CV}: source="|A"`, 'X'), "'A' comes from the code of the node 'TF'. Rename it there first.");
  for (const cursor of ['source="GO|NE"', '"NO|NE" = 1']) assert.equal(ws.prepare(`${CV}: ${cursor}`), "Row fields, and columns that no file of the workspace defines, can't be renamed.", cursor);
  assert.equal(ws.prepare(`${CV}: <viewAttri|butes>`), "This element can't be renamed.");
});

// ---------------------------------------------------------------------------
// Star joins
// ---------------------------------------------------------------------------

const DIM = 'src/DIM.hdbcalculationview';
const dimension = (key: string, name: string): string => view('app::DIM', [source('T')], [node('ProjectionView', 'P', columns('K', 'N'), input('T'))], semantics('P', [output(key, 'P', 'K'), output(name, 'P', 'N')]));
const star = (key: string, features: string): string =>
  view(
    'app::CV',
    [source('T')],
    [node('ProjectionView', 'P', columns('K'), input('T'))],
    semantics(
      'P',
      [output('K$local', 'P', 'K')],
      '<calculatedAttributes><calculatedAttribute id="U"><keyCalculation><formula>UPPER("NAME")</formula></keyCalculation></calculatedAttribute></calculatedAttributes>',
      `<sharedDimensions>\n<logicalJoin associatedObjectUri="app::DIM">\n<attributes><attributeRef>#K$local</attributeRef></attributes>\n<associatedAttributeNames><attributeName>${key}</attributeName></associatedAttributeNames>\n<properties joinType="referential"/>${features}\n</logicalJoin>\n</sharedDimensions>`
    )
  );
const reference = (name: string, alias?: string): string => `<attributeReference attributeName="${name}"${alias === undefined ? '' : ` alias="${alias}"`}/>`;
const features = (...references: string[]): string => `\n<associatedAttributeFeatures>${references.join('')}</associatedAttributeFeatures>`;

test('a column of a dimension: the star join keeps its own by an alias', () => {
  const files = { [DIM]: dimension('K', 'NAME'), 'src/q.sql': 'SELECT "NAME", "K" FROM "app::CV";' };
  const cursor = `${DIM}: <attribute id="NA|ME"`;
  // it has an alias already
  const aliased = new Workspace({ ...files, [CV]: star('K', features(reference('NAME', 'NAME'))) });
  assert.equal(renamed(aliased, cursor, 'TITLE'), star('K', features(reference('TITLE', 'NAME'))));
  // it is written without one, or not at all: beside others, and as the first
  assert.equal(renamed(new Workspace({ ...files, [CV]: star('K', features(reference('NAME'))) }), cursor, 'TITLE'), star('K', features(reference('TITLE', 'NAME'))));
  const other = new Workspace({ ...files, [CV]: star('K', features(reference('K', 'KEY'))) });
  assert.equal(renamed(other, cursor, 'TITLE'), star('K', features(reference('K', 'KEY'), reference('TITLE', 'NAME'))));
  const added = star('K', `\n<associatedAttributeFeatures>\n  ${reference('TITLE', 'NAME')}\n</associatedAttributeFeatures>`);
  for (const none of ['', '\n<associatedAttributeFeatures/>']) {
    const ws = new Workspace({ ...files, [CV]: star('K', none) });
    assert.equal(renamed(ws, cursor, 'TITLE'), added);
    // the star join does not write the name: it is no reference
    assert.deepEqual(ws.references(cursor), [`${DIM}:12 NAME`]);
    // the readers of the star join read its own column, which stays
    assert.deepEqual(Object.keys(ws.rename(cursor, 'TITLE').files).sort(), [CV, DIM]);
  }
  // the join column
  const key = new Workspace({ ...files, [CV]: star('K', features(reference('K', 'KEY'))) });
  assert.equal(renamed(key, `${CV}: <attributeName>|K`, 'ID'), star('ID', features(reference('ID', 'KEY'))));
});

test('a column that a star join takes from a dimension gets an alias', () => {
  const run = (text: string, name = 'NAME'): string => {
    const ws = new Workspace({ [DIM]: dimension('K', name), 'src/q.sql': 'SELECT "NAME" FROM "app::CV";', [CV]: text });
    assert.equal(ws.prepare('src/q.sql: "NA|ME"'), 'NAME');
    const { files, confirm } = ws.rename('src/q.sql: "NA|ME"', 'TITLE');
    assert.deepEqual([Object.keys(files).sort(), files['src/q.sql'], confirm], [[CV, 'src/q.sql'], 'SELECT "TITLE" FROM "app::CV";', []]);
    return files[CV];
  };
  const after = (f: string): string => star('K', f).replace('UPPER("NAME")', 'UPPER("TITLE")');
  assert.equal(run(star('K', features(reference('N', 'NAME'))), 'N'), after(features(reference('N', 'TITLE'))));
  assert.equal(run(star('K', features(reference('NAME')))), after(features(reference('NAME', 'TITLE'))));
  assert.equal(run(star('K', '')), after(`\n<associatedAttributeFeatures>\n  ${reference('NAME', 'TITLE')}\n</associatedAttributeFeatures>`));
  // the name that the dimension gives, without an alias, is the dimension's
  const ws = new Workspace({ [DIM]: dimension('K', 'NAME'), [CV]: star('K', features(reference('NAME'))) });
  assert.deepEqual(ws.references(`${CV}: attributeName="NA|ME"`), [`${DIM}:12 NAME`, `${CV}:19 NAME`]);
  assert.deepEqual(ws.references(`${CV}: UPPER("NA|ME")`), [`${CV}:13 "NAME"`]);
  // beside the copy `K$local` of the join column, `K` is the dimension's, not that of the node
  const own = new Workspace({ [DIM]: dimension('K', 'NAME'), [CV]: star('K', '').replace('UPPER("NAME")', 'UPPER("K")') });
  assert.ok(renamed(own, `${CV}: <viewAttribute id="|K"`, 'X').includes('UPPER("K")'));
  // the copy of the join column is no column of the view
  assert.equal(ws.prepare(`${CV}: id="K$lo|cal"`), "Row fields, and columns that no file of the workspace defines, can't be renamed.");
});

// ---------------------------------------------------------------------------
// Variables, the SQL of a view, damaged files
// ---------------------------------------------------------------------------

test('the objects that variables and parameters take their values from', () => {
  const at = (c: string, own = 'STATUS'): string =>
    view(
      'app::CV',
      [source('T')],
      [node('ProjectionView', 'P', columns('STATUS'), input('T'))],
      `<localVariables><variable id="V"><variableProperties><valueDomain><attribute name="${own}"/><externalLikeStructureName>app::ORDERS</externalLikeStructureName><externalLikeElementName>${c}</externalLikeElementName></valueDomain></variableProperties></variable><variable id="P" parameter="true"><variableProperties><derivationRule><resultColumn schemaName="" columnObjectName="app::ORDERS" columnName="${c}"/><columnFilter columnName="${c}"/></derivationRule></variableProperties></variable><variable id="Q" parameter="true"><variableProperties><derivationRule><resultElementName>${c}</resultElementName><resourceUri>app::ORDERS</resourceUri></derivationRule></variableProperties></variable></localVariables>`,
      semantics('P', [output(own, 'P', 'STATUS')])
    );
  const ws = new Workspace({ [T]: ORDERS, [CV]: at('STATUS') });
  assert.equal(renamed(ws, STATUS, 'NEW'), at('NEW'));
  assert.equal(renamed(ws, `${CV}: <attribute name="STA|TUS"`, 'NEW'), at('STATUS', 'NEW'));
});

test('snapshot queries, and the script of a view with confirmation', () => {
  const query = view('app::CV', [source('T')], [node('ProjectionView', 'P', columns('C'), input('T'))], '<snapshots><query queryString="SELECT &quot;STATUS&quot; FROM &quot;app::ORDERS&quot; WHERE STATUS = 1"/></snapshots>', semantics('P', [output('C', 'P')]));
  const ws = new Workspace({ [T]: ORDERS, [CV]: query });
  assert.equal(renamed(ws, STATUS, 'NEW'), query.replace('&quot;STATUS&quot;', '&quot;NEW&quot;').replace('WHERE STATUS', 'WHERE NEW'));
  assert.equal(ws.prepare(`${CV}: WHERE STA|TUS`), 'STATUS');
  const script = '<Calculation:scenario id="S"><calculationViews><calculationView xsi:type="Calculation:SqlScriptView" id="Script_View"><viewAttributes><viewAttribute id="STATUS"/></viewAttributes><definition>BEGIN var_out = SELECT STATUS FROM "app::ORDERS"; END</definition></calculationView></calculationViews></Calculation:scenario>';
  const classic = new Workspace({ [T]: ORDERS, 'a/S.calculationview': script }).rename(STATUS, 'NEW');
  assert.deepEqual(classic.confirm, ['a/S.calculationview:1 Script of a calculation view']);
  assert.equal(classic.files['a/S.calculationview'], script.replace('SELECT STATUS', 'SELECT NEW'));
});

test('damaged XML: the names that are still found, and never a wrong edit', () => {
  const text = view('app::CV', [source('ORDERS')], [node('ProjectionView', 'P', columns('C', 'STATUS'), input('ORDERS', map('C', 'STATUS')))], semantics('P', [output('C', 'P')], '<filter>"C" = 1</filter>'));
  const cut = text.replace('</logicalModel>', '').replace('</calculationView>', '');
  assert.ok(new Workspace({ [T]: ORDERS, [CV]: cut }).references(STATUS, false).length > 0);
  for (let end = 0; end <= text.length; end++) {
    const part = text.slice(0, end);
    const { files } = new Workspace({ [T]: ORDERS, [CV]: part }).rename(STATUS, 'NEW');
    const after = files[CV] ?? part;
    // only the reads of the table change: the source of the mapping, and a new mapping of the column without one
    assert.equal(after.replace(map('STATUS', 'NEW'), '').replace('source="NEW"', 'source="STATUS"'), part, String(end));
  }
});

// ---------------------------------------------------------------------------
// Analytic privileges
// ---------------------------------------------------------------------------

const small = (id: string, column = 'REGION'): string => view(id, [source('T')], [node('ProjectionView', 'P', columns('REGION', 'CODE'), input('T'))], semantics('P', [output(column, 'P', 'REGION'), output('CODE', 'P')]));
const AP = 'src/AP.hdbanalyticprivilege';
const privilege = (models: string[], rest: string): string => `<Privilege:analyticPrivilege id="app::AP">\n<securedModels>${models.join('')}</securedModels>\n${rest}\n</Privilege:analyticPrivilege>`;
const model = (name: string, attributes = ''): string => `<modelUri${attributes}>${name}</modelUri>`;
const restriction = (column: string, rest = ''): string => `<restriction logicalOperator="AND"><filter xsi:type="Privilege:AttributeFilter" attributeName="${column}"/>${rest}</restriction>`;

test('analytic privileges: the restricted columns of the secured views', () => {
  const cursor = `${CV}: <attribute id="REG|ION"`;
  const one = new Workspace({ [CV]: small('app::CV'), [AP]: privilege([model('app::CV')], restriction('REGION') + restriction('CODE')) });
  assert.deepEqual(one.references(cursor, false), [`${AP}:3 REGION`]);
  assert.equal(renamed(one, cursor, 'AREA', AP), privilege([model('app::CV')], restriction('AREA') + restriction('CODE')));
  assert.equal(one.prepare(`${AP}: attributeName="REG|ION"`), 'REGION');
  assert.equal(renamed(one, `${AP}: attributeName="REG|ION"`, 'AREA'), small('app::CV', 'AREA'));
  assert.equal(one.unread(cursor), undefined);

  const two = new Workspace({ [CV]: small('app::CV'), 'src/B.hdbcalculationview': small('app::B'), [AP]: privilege([model('app::CV'), model('app::B')], restriction('REGION')) });
  assert.deepEqual(two.rename(cursor, 'AREA').confirm, [`${AP}:3 The privilege also secures other views`]);
  assert.equal(two.prepare(`${AP}: attributeName="REG|ION"`), `'REGION' may be a column of several objects: ${CV}, src/B.hdbcalculationview. Rename it where it is defined.`);

  const wild = (...models: string[]): string[] => new Workspace({ [CV]: small('app::CV'), [AP]: privilege(models, restriction('REGION')) }).rename(cursor, 'AREA').confirm;
  const like = ' useWildCards="true" including="true"';
  assert.deepEqual(wild(model('app::C%', like)), [`${AP}:3 The privilege secures the views that match a pattern`]);
  assert.deepEqual(wild(model('app::_V', like)), [`${AP}:3 The privilege secures the views that match a pattern`]);
  assert.deepEqual(wild(model('app::X%', like)), []);
  assert.deepEqual(wild(model('app::%', like), model('app::CV', ' useWildCards="true" including="false"')), []);
});

test('analytic privileges: the condition, and the Classic form [XSC]', () => {
  const where = (region: string, other = 'REGION'): string => privilege([model('app::CV')], `<whereSql>&quot;${region}&quot; IN (SELECT &quot;${other}&quot; FROM &quot;app::REGIONS&quot;) AND code = 'REGION'</whereSql>`);
  const ws = new Workspace({ [CV]: small('app::CV'), 'src/REGIONS.hdbtable': 'COLUMN TABLE "app::REGIONS" ("REGION" INTEGER)', [AP]: where('REGION') });
  assert.equal(renamed(ws, `${CV}: <attribute id="REG|ION"`, 'AREA', AP), where('AREA'));
  assert.equal(renamed(ws, 'src/REGIONS.hdbtable: "REG|ION"', 'AREA', AP), where('REGION', 'AREA'));
  assert.equal(renamed(ws, `${CV}: <attribute id="CO|DE"`, 'KEY', AP), where('REGION').replace('AND code', 'AND KEY'));
  assert.equal(ws.prepare(`${AP}: AND co|de`), 'code');

  const classic = 'demo/roles/AP.analyticprivilege';
  const at = (column: string, uri: string): string => privilege([model('/demo.sales/calculationviews/CV'), model('/demo.sales/calculationviews/B')], restriction(column, `<attributeName>${column}</attributeName><originInformationModelUri>${uri}</originInformationModelUri>`));
  const cv = 'demo/sales/CV.calculationview';
  const files = { [cv]: small('CV'), 'demo/sales/B.calculationview': small('B') };
  // the view that the attribute is from decides
  const own = new Workspace({ ...files, [classic]: at('REGION', '/demo.sales/calculationviews/CV') });
  assert.equal(renamed(own, `${cv}: <attribute id="REG|ION"`, 'AREA', classic), at('AREA', '/demo.sales/calculationviews/CV'));
  const other = new Workspace({ ...files, [classic]: at('REGION', '/demo.sales/calculationviews/B') });
  assert.equal(other.rename(`${cv}: <attribute id="REG|ION"`, 'AREA').files[classic], undefined);
});

// ---------------------------------------------------------------------------
// Go to Definition and hover
// ---------------------------------------------------------------------------

test('Go to Definition and hover of the column names of a view', () => {
  const text = view('app::CV', [source('ORDERS')], [node('ProjectionView', 'P', columns('C'), input('ORDERS', map('C', 'STATUS')), '<filter>"C" = 1</filter>')], semantics('P', [output('O', 'P', 'C')], '<filter>"O" = 1</filter>'));
  const ws = new Workspace({ [T]: ORDERS, [CV]: text });
  const file = ws.files.find((f) => f.path === CV)!;
  const at = (marked: string): string[] => {
    const offset = text.indexOf(marked.replace('|', '')) + marked.indexOf('|');
    return artifactDefinitions(file, offset, ws.index).map((l) => {
      const target = ws.files.find((f) => f.file === l.file)!;
      return `${target.path}:${target.text.slice(0, l.start).split('\n').length} ${target.text.slice(l.start, l.end)}`;
    });
  };
  assert.deepEqual(at('source="STA|TUS"'), [`${T}:1 "STATUS"`]);
  assert.deepEqual(at('"|C" = 1'), [`${CV}:5 C`]);
  assert.deepEqual(at('"|O" = 1'), [`${CV}:12 O`]);
  assert.match(artifactHover(file, text.indexOf('source="STATUS"') + 9, ws.index)!.markdown, /STATUS NVARCHAR\(10\)/);
  assert.equal(artifactHover(file, text.indexOf('"C" = 1') + 1, ws.index), null);
  // without the index the columns of the nodes are still those of the file
  assert.equal(new ObjectReferences(new SchemaIndex()).targetAt(file, text.indexOf('"C" = 1') + 1)?.constructor, Object);
});
