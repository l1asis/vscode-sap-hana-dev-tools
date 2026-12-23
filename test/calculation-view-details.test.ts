/**
 * The details of the parts of a calculation view graph, and the lineage of its columns, without VS Code.
 * Spec: docs/specs/diagnostics/calculation-view-graph.md §9, §10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readCalculationView } from '../src/analyzer/calculationview-model';
import type { CertainSourceReader } from '../src/analyzer/calculationview-sources';
import { calculationViewDetails, type CalculationViewDetails, type DetailEntry } from '../src/diagram/calculation-view-details';
import { calculationViewGraph, type CalculationViewGraph } from '../src/diagram/calculation-view-graph';
import { traceColumn } from '../src/diagram/lineage';
import { REPO_ROOT } from './helpers/conformance';

const fixture = (name: string): string => fs.readFileSync(path.join(REPO_ROOT, 'test/fixtures/calculation-view-graph', name), 'utf8');
const LINEAGE = fixture('LINEAGE.hdbcalculationview');

interface Read {
  readonly text: string;
  readonly graph: CalculationViewGraph;
  readonly details: CalculationViewDetails;
}
const read = (text: string, certain?: CertainSourceReader): Read => {
  const view = readCalculationView(text);
  const graph = calculationViewGraph(view);
  return { text, graph, details: calculationViewDetails(text, view, graph, certain) };
};
const entries = ({ details }: Read, part: string): DetailEntry[] => details.parts[part].flatMap((s) => [...s.entries]);
/** `label | detail | code | !problem` of each entry, without the empty ones. */
const show = (e: DetailEntry): string => [e.label, e.detail, e.code, e.problem && `!${e.problem}`].filter(Boolean).join(' | ');
const sections = ({ details }: Read, part: string): Record<string, string[]> =>
  Object.fromEntries(details.parts[part].map((s) => [s.title, [...(s.note ? [`(${s.note})`] : []), ...s.entries.map(show)]]));
/** The path of a column: `part: A, B` from the top down. */
const pathOf = ({ details }: Read, id: string): string[] => traceColumn(details.columns, id)!.parts.map((p) => `${p.part}: ${p.columns.map((c) => details.columns[c].name).join(', ')}`);
const endsOf = ({ details }: Read, id: string): string[] =>
  traceColumn(details.columns, id)!.parts.flatMap((p) => p.columns.flatMap((c) => details.columns[c].ends.map((e) => (e.problem ? '!' : '') + e.text)));

const scenario = (nodes: string, output = '', sources = 'A B'): string =>
  `<Calculation:scenario id="app::CV"><dataSources>${sources
    .split(' ')
    .map((id) => `<DataSource id="${id}"><resourceUri>app::${id}</resourceUri></DataSource>`)
    .join('')}</dataSources><calculationViews>${nodes}</calculationViews>${output}</Calculation:scenario>`;
/** `A X=Y Z`: the input `A` with its mappings. */
const input = (text: string): string => {
  const [id, ...mappings] = text.split(' ');
  return `<input node="#${id}">${mappings.map((m) => m.split('=')).map(([target, from]) => `<mapping xsi:type="Calculation:AttributeMapping" target="${target}" source="${from ?? target}"/>`).join('')}</input>`;
};
const node = (id: string, type: string, columns: string, inputs: readonly string[], rest = ''): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}"><viewAttributes>${columns.split(' ').filter(Boolean).map((c) => `<viewAttribute id="${c}"/>`).join('')}</viewAttributes>${inputs.map(input).join('')}${rest}</calculationView>`;
const calculated = (id: string, formula: string): string =>
  `<calculatedViewAttributes><calculatedViewAttribute id="${id}"><formula>${formula.replaceAll('"', '&quot;')}</formula></calculatedViewAttribute></calculatedViewAttributes>`;
const output = (id: string, ...columns: string[]): string =>
  `<logicalModel id="${id}"><attributes>${columns.map((c) => `<attribute id="${c}"><keyMapping columnObjectName="${id}" columnName="${c}"/></attribute>`).join('')}</attributes></logicalModel>`;

// ---------------------------------------------------------------------------
// the sections (§9.2)
// ---------------------------------------------------------------------------

test('details: a data source with its object and the columns that the view reads', () => {
  assert.deepEqual(sections(read(LINEAGE), 'source:OLD_STAYS'), {
    Object: ['port::OLD_STAYS'],
    'Columns that the view reads': ['SHIP | read by all_stays', 'FEE | read by all_stays'],
  });
  const old = read('<Calculation:scenario id="V"><dataSources><DataSource id="T"><columnObject schemaName="S" columnObjectName="T1"/></DataSource></dataSources></Calculation:scenario>');
  assert.deepEqual(sections(old, 'source:T'), { Object: ['T1 | S'] });
});

test('details: the nodes with their filters, settings, columns and mappings', () => {
  const r = read(LINEAGE);
  assert.deepEqual(sections(r, 'node:stays_now'), {
    Filter: ['"HOURS" > 0', 'YEAR | = $$IP_YEAR$$'],
    Columns: ['SHIP_ID', 'PIER', 'HOURS', 'RATE', 'YEAR', 'FEE | DECIMAL(15, 2) \u00b7 calculated | "HOURS" * "RATE"'],
    'Input STAYS': ['(3 columns have no mapping: the same name in the input)', 'SHIP \u2192 SHIP_ID', 'HOURS_AT_BERTH \u2192 HOURS'],
  });
  assert.deepEqual(sections(r, 'node:all_stays'), {
    Columns: ['SHIP_ID', 'PIER | !the input OLD_STAYS does not map it', 'FEE', 'ORIGIN'],
    'Input stays_now': ['SHIP_ID \u2192 SHIP_ID', 'PIER \u2192 PIER', 'FEE \u2192 FEE', "'now' \u2192 ORIGIN"],
    'Input OLD_STAYS': ['SHIP \u2192 SHIP_ID', 'FEE \u2192 FEE', 'null \u2192 ORIGIN'],
  });
  assert.deepEqual(sections(r, 'node:stays_with_ship').Join, ['Type | left outer', 'Cardinality | n..1', 'Optimize join columns | no', 'SHIP_ID | all_stays.SHIP_ID = SHIPS.ID']);
  assert.deepEqual(sections(r, 'node:top_stays').Rank, ['Partition by | PIER', 'Order by | FEE descending', 'Threshold | 10']);
});

test('details: a join without a cardinality says so, a text join has its language column, a non-equi join its condition', () => {
  const join = (type: string, attributes: string, rest = ''): string[] =>
    sections(read(scenario(node('J', type, 'X', ['A X', 'B X'], rest).replace(' id="J"', ` id="J" ${attributes}`))), 'node:J').Join;
  assert.deepEqual(join('JoinView', 'joinType="inner"'), ['Type | inner', 'Cardinality | not set']);
  assert.deepEqual(join('JoinView', 'joinType="textTable" cardinality="C1_1" languageColumn="L"'), ['Type | text', 'Cardinality | 1..1', 'Language column | L']);
  assert.deepEqual(join('NonEquiJoinView', 'joinType="fullOuter"', '<joinExpression>&quot;A&quot;.&quot;X&quot; &lt; 1</joinExpression>'), ['Type | full outer', 'Condition | "A"."X" < 1']);
  assert.equal(sections(read(scenario(node('U', 'UnionView', 'X', ['A X', 'B X']))), 'node:U').Join, undefined);
});

test('details: the semantics node with attributes, measures, parameters and variables', () => {
  assert.deepEqual(sections(read(LINEAGE), 'semantics'), {
    Attributes: [
      'SHIP | from SHIP_ID',
      'PIER | !all_stays.PIER: the input OLD_STAYS does not map it',
      'ORIGIN',
      'PLACE | hidden | !all_stays.PIER: the input OLD_STAYS does not map it',
      'OWNER | !top_stays has no column "OWNER"',
    ],
    Measures: ['FEES | from FEE \u00b7 sum', 'FEES_WITH_TAX | DECIMAL(15, 2) \u00b7 sum \u00b7 calculated | "FEES" * 1.2', 'SHIP_COUNT | INTEGER \u00b7 counter of SHIP', 'FEES_NOW | sum \u00b7 restricted from FEES | "ORIGIN" = \'now\''],
    'Input parameters': ['IP_YEAR | NVARCHAR(4) \u00b7 mandatory, default 2026'],
    Variables: ['VAR_PIER | NVARCHAR(10) \u00b7 filters PIER \u00b7 multiple values'],
  });
});

test('details: a shared dimension with its view, its join and the columns that the file names', () => {
  const r = read(fixture('STAR.hdbcalculationview'));
  assert.deepEqual(sections(r, 'dimension:orchard::CV_TREES'), {
    Object: ['orchard::CV_TREES'],
    Join: ['Type | referential', 'Cardinality | n..1', 'TREE | = CV_TREES.TREE'],
    Columns: ['(The other columns of the view keep their name)', 'ROW_NO \u2192 TREE_ROW', 'PLANTED_BY | hidden'],
  });
  assert.deepEqual(sections(r, 'dimension:orchard::CV_DAYS'), {
    Object: ['orchard::CV_DAYS'],
    Join: ['Type | left outer', 'Cardinality | not set', 'PICKED_ON | = CV_DAYS.DAY'],
    Columns: ['(All columns of the view keep their name)'],
  });
  assert.deepEqual(sections(r, 'dimension:orchard::CV_DAYS#2').Columns.slice(1), ['DAY \u2192 SALE_DAY', 'WEEK \u2192 SALE_WEEK']);
  assert.deepEqual(
    entries(r, 'dimension:orchard::CV_TREES').map((e) => r.text.slice(e.start, e.end)),
    [
      'associatedObjectUri="orchard::CV_TREES"',
      'joinType="referential"',
      'cardinality="CN_1"',
      '<attributeRef>#TREE$local</attributeRef>',
      '<attributeReference attributeName="ROW_NO" alias="TREE_ROW"/>',
      '<attributeReference attributeName="PLANTED_BY" hidden="true"/>',
    ]
  );
  const [cardinality] = entries(r, 'dimension:orchard::CV_DAYS').filter((e) => e.label === 'Cardinality');
  assert.equal(r.text.slice(cardinality.start, cardinality.end), '<properties joinOperator="Equal" joinType="leftOuter"/>');
});

test('details: a repository path, and a shared dimension without anything', () => {
  const join = (attributes: string, content = ''): string => `<logicalJoin${attributes}>${content}</logicalJoin>`;
  const path = '/orchard.days/calculationviews/CV_DAYS';
  const r = read(scenario('', `<logicalModel id="A"><sharedDimensions>${join(` associatedObjectUri="${path}"`, '<attributes><attributeRef>D</attributeRef></attributes>')}${join('')}</sharedDimensions></logicalModel>`));
  assert.deepEqual(sections(r, `dimension:${path}`), {
    Object: ['orchard.days/CV_DAYS | _SYS_BIC'],
    Join: ['Cardinality | not set', 'D | = ?'],
    Columns: ['(All columns of the view keep their name)'],
  });
  assert.deepEqual(sections(r, 'dimension:'), { Join: ['Cardinality | not set'], Columns: ['(All columns of the view keep their name)'] });
});

test('lineage: the lines of shared dimensions are on no path', () => {
  const r = read(fixture('STAR.hdbcalculationview').replace('columnName="KILOS"', 'columnName="GONE"'));
  const lines = traceColumn(r.details.columns, 'semantics/column:KILOS')!.lines;
  assert.deepEqual(lines, r.graph.lines.filter((l) => l.to === 'semantics' && !l.dimension).map((l) => l.id));
});

test('details: a missing part lists who names it, and a node without anything has no section', () => {
  const r = read(scenario(node('P', 'ProjectionView', '', ['GONE']) + node('S', 'ScriptView', '', []), output('GONE')));
  assert.deepEqual(sections(r, 'missing:GONE'), { 'Named by': ['P', 'Semantics'] });
  assert.deepEqual(sections(r, 'node:S'), {});
});

// ---------------------------------------------------------------------------
// entries and the text (§9.3)
// ---------------------------------------------------------------------------

test('details: every entry selects the element or the attribute that states it', () => {
  const r = read(LINEAGE);
  const range = (part: string, label: string): string => {
    const e = entries(r, part).find((x) => x.label === label)!;
    return LINEAGE.slice(e.start, e.end);
  };
  assert.equal(range('node:stays_with_ship', 'Type'), 'joinType="leftOuter"');
  assert.equal(range('node:stays_with_ship', 'SHIP_ID'), '<joinAttribute name="SHIP_ID"/>');
  assert.match(range('node:stays_now', 'FEE'), /^<calculatedViewAttribute id="FEE"[\s\S]*<\/calculatedViewAttribute>$/);
  assert.equal(range('node:all_stays', "'now' \u2192 ORIGIN"), '<mapping xsi:type="Calculation:ConstantAttributeMapping" target="ORIGIN" null="false" value="now"/>');
  assert.match(range('semantics', 'IP_YEAR'), /^<variable id="IP_YEAR"/);
  // a column of a data source: the first element that names it, a mapping or a column of the same name
  assert.equal(range('source:STAYS', 'HOURS_AT_BERTH'), '<mapping xsi:type="Calculation:AttributeMapping" target="HOURS" source="HOURS_AT_BERTH"/>');
  assert.equal(range('source:STAYS', 'RATE'), '<viewAttribute id="RATE"/>');
});

test('details: identities are unique, also for repeated names, and do not depend on the text around them', () => {
  const twice = scenario(node('P', 'ProjectionView', 'X X', ['A X X']) + node('P', 'ProjectionView', 'X', ['A']), output('P', 'X'));
  const ids = (r: Read): string[] => Object.values(r.details.parts).flatMap((s) => s.flatMap((x) => x.entries.map((e) => e.id)));
  const r = read(twice);
  const all = [...ids(r), ...r.graph.parts.map((p) => p.id), ...r.graph.lines.map((l) => l.id)];
  assert.equal(new Set(all).size, all.length);
  assert.ok(all.includes('node:P/column:X') && all.includes('node:P/column:X#2') && all.includes('node:P#2/column:X'), all.join('\n'));
  assert.deepEqual(ids(read(LINEAGE.replaceAll('\n', '\n\n'))), ids(read(LINEAGE)));
});

test('details: every column has an entry, and every read and line exists, in XML that is cut at any offset', () => {
  for (const name of ['LINEAGE.hdbcalculationview', 'EVERY_NODE.hdbcalculationview']) {
    const text = fixture(name);
    for (let end = 0; end <= text.length; end += 11) {
      const r = read(text.slice(0, end));
      const ids = new Set(Object.values(r.details.parts).flatMap((s) => s.flatMap((x) => x.entries.map((e) => e.id))));
      const lines = new Set(r.graph.lines.map((l) => l.id));
      for (const [id, c] of Object.entries(r.details.columns)) {
        assert.ok(ids.has(id), `${name} ${end}: ${id}`);
        assert.ok(c.reads.every((x) => r.details.columns[x.column]));
        assert.ok([...c.reads, ...c.ends].every((x) => x.lines.every((l) => lines.has(l))));
        assert.ok(traceColumn(r.details.columns, id));
      }
    }
  }
});

// ---------------------------------------------------------------------------
// columns that end in nothing (§9.4)
// ---------------------------------------------------------------------------

test('details: the reasons why a column has no source', () => {
  const problem = (nodes: string, part = 'node:N', label = 'X'): string | undefined => entries(read(scenario(nodes)), part).find((e) => e.label === label)?.problem;
  assert.equal(problem(node('N', 'JoinView', 'X', ['A', 'B'])), 'no mapping');
  assert.equal(problem(node('N', 'ProjectionView', 'X', ['GONE X'])), 'nothing in the file has the id "GONE"');
  assert.equal(problem(node('N', 'ProjectionView', 'X', ['GONE'])), 'nothing in the file has the id "GONE"');
  assert.equal(problem(node('P', 'ProjectionView', 'Y', ['A']) + node('N', 'ProjectionView', 'X', ['P X=Z'])), 'P has no column "Z"');
  assert.equal(problem(node('N', 'ProjectionView', '', ['A'], calculated('X', '"U" + "V"'))), 'N has no column "U"\nN has no column "V"');
  assert.equal(problem(node('N', 'ProjectionView', '', ['A'], calculated('X', ''))), 'no expression');
  assert.equal(problem(node('N', 'ProjectionView', '', ['A'], '<restrictedViewAttributes><restrictedViewAttribute id="X"/></restrictedViewAttributes>')), 'no base column');
  assert.equal(problem(node('P', 'ProjectionView', 'X', ['A']) + node('P', 'ProjectionView', 'X', ['A']) + node('N', 'ProjectionView', 'X', ['P'])), '"P" is used more than once');
  assert.equal(problem(node('P', 'ProjectionView', 'X X', ['A']) + node('N', 'ProjectionView', 'X', ['P'])), '"X" is used more than once');
  assert.equal(problem(node('N', 'ProjectionView', '', ['A'], calculated('X', '"X" + 1'))), 'its path comes back to itself');
  // the columns that code makes, and those with a source, have no mark
  assert.equal(problem(node('S', 'ScriptView', 'X', []) + node('N', 'ProjectionView', 'X', ['S'])), undefined);
  assert.equal(problem(node('N', 'ProjectionView', 'X', ['A'])), undefined);
});

test('details: of several columns that one input leaves out, a column names the one of its own path', () => {
  const r = read(scenario(node('U', 'UnionView', 'X Y', ['A X Y', 'B']) + node('N', 'ProjectionView', 'X Y', ['U']), output('N', 'X', 'Z')));
  assert.deepEqual(entries(r, 'node:N').map(show), ['X | !U.X: the input B does not map it', 'Y | !U.Y: the input B does not map it']);
  assert.equal(entries(r, 'semantics')[0].problem, 'U.X: the input B does not map it');
  const calculatedOutput = '<logicalModel id="N"><calculatedAttributes><calculatedAttribute id="C"><keyCalculation><formula>&quot;Q&quot;</formula></keyCalculation></calculatedAttribute></calculatedAttributes></logicalModel>';
  assert.equal(entries(read(scenario(node('N', 'ProjectionView', 'X', ['A']), calculatedOutput)), 'semantics')[0].problem, 'the view has no column "Q"');
});

test('details: a column that the object of its data source does not have is marked, and every column above it', () => {
  // A is certain and has X and K, B is not certain
  const certain: CertainSourceReader = (d) => (d.id === 'A' ? { shown: 'Table "app::A"', columns: new Set(['X', 'K']) } : undefined);
  const text = scenario(
    node('P', 'ProjectionView', 'X OLD', ['A']) +
      node('Q', 'ProjectionView', 'OLD', ['A']) +
      node('J', 'JoinView', 'X N M B', ['P X N=OLD', 'Q M=OLD', 'B B=GONE'], calculated('C', '"N" + "M"')),
    output('J', 'X', 'C', 'B')
  );
  const r = read(text, certain);
  const none = 'Table "app::A" has no column "OLD"';
  assert.deepEqual(sections(r, 'source:A')['Columns that the view reads'], ['X | read by P', `OLD | read by P, Q | !${none}`]);
  assert.deepEqual(sections(r, 'source:B')['Columns that the view reads'], ['GONE | read by J']);
  assert.deepEqual(entries(r, 'node:P').map(show), ['X', `OLD | !${none}`]);
  assert.deepEqual(entries(r, 'node:J').filter((e) => 'XNMBC'.includes(e.label)).map(show), ['X', `N | !P.OLD: ${none}`, `M | !Q.OLD: ${none}`, 'B', `C | calculated | "N" + "M" | !P.OLD: ${none}\nQ.OLD: ${none}`]);
  assert.deepEqual(entries(r, 'semantics').map(show), ['X', `C | !P.OLD: ${none}\nQ.OLD: ${none}`, 'B']);
  // the lineage ends at the column of the data source, over the lines to it
  assert.deepEqual(endsOf(r, 'semantics/column:C'), [`!${none}`]);
  assert.deepEqual(pathOf(r, 'node:P/column:OLD'), ['node:P: OLD', 'source:A: OLD']);
  assert.equal(traceColumn(r.details.columns, 'node:P/column:OLD')!.lines.length, 1);
  // nothing else depends on the index
  const marks = /"problem":"[^"\\]*(?:\\.[^"\\]*)*",?|,"problem":"[^"\\]*(?:\\.[^"\\]*)*"/g;
  assert.equal(JSON.stringify(r.details.parts).replace(marks, ''), JSON.stringify(read(text).details.parts));
});

// ---------------------------------------------------------------------------
// lineage (§10.1)
// ---------------------------------------------------------------------------

test('lineage: a measure through calculated columns, a union and renames down to the data sources', () => {
  const r = read(LINEAGE);
  assert.deepEqual(pathOf(r, 'semantics/column:FEES_WITH_TAX'), [
    'semantics: FEES_WITH_TAX, FEES',
    'node:top_stays: FEE',
    'node:stays_with_ship: FEE',
    'node:all_stays: FEE',
    'source:OLD_STAYS: FEE',
    'node:stays_now: FEE, HOURS, RATE',
    'source:STAYS: HOURS_AT_BERTH, RATE',
  ]);
  // every line but the one of the data source that the join adds
  const { lines } = traceColumn(r.details.columns, 'semantics/column:FEES_WITH_TAX')!;
  assert.deepEqual(r.graph.lines.filter((l) => !lines.includes(l.id)).map((l) => `${l.from} -> ${l.to}`), ['source:SHIPS -> node:stays_with_ship']);
});

test('lineage: a join column has a path for each input, a restricted measure that of its base', () => {
  const r = read(LINEAGE);
  assert.deepEqual(pathOf(r, 'node:stays_with_ship/column:SHIP_ID').map((p) => p.split(':')[1].trim()), ['stays_with_ship', 'SHIPS', 'all_stays', 'OLD_STAYS', 'stays_now', 'STAYS']);
  assert.deepEqual(pathOf(r, 'semantics/column:FEES_NOW').slice(0, 2), ['semantics: FEES_NOW, FEES', 'node:top_stays: FEE']);
});

test('lineage: constants and missing mappings end a path without the line of their input', () => {
  const r = read(LINEAGE);
  assert.deepEqual(endsOf(r, 'semantics/column:ORIGIN'), ["'now' for the input stays_now", 'null for the input OLD_STAYS']);
  assert.deepEqual(pathOf(r, 'node:all_stays/column:ORIGIN'), ['node:all_stays: ORIGIN']);
  assert.deepEqual(traceColumn(r.details.columns, 'node:all_stays/column:ORIGIN')!.lines, []);
  assert.deepEqual(endsOf(r, 'node:all_stays/column:PIER'), ['!the input OLD_STAYS does not map it']);
  assert.deepEqual(pathOf(r, 'node:all_stays/column:PIER'), ['node:all_stays: PIER', 'node:stays_now: PIER', 'source:STAYS: PIER']);
});

test('lineage: the line of an input is on the path where it ends in code, in a missing part or in a node without the column', () => {
  const lastLine = (nodes: string, id = 'node:N/column:X'): string[] => {
    const r = read(scenario(nodes, output('N', 'X', 'GONE')));
    const { lines } = traceColumn(r.details.columns, id)!;
    return [...r.graph.lines.filter((l) => lines.includes(l.id)).map((l) => l.from), ...endsOf(r, id)];
  };
  assert.deepEqual(lastLine(node('S', 'ScriptView', '', []) + node('N', 'ProjectionView', 'X', ['S'])), ['node:S', 'made by the code of S']);
  assert.deepEqual(lastLine(node('S', 'ScriptView', 'X', []) + node('N', 'ProjectionView', 'X', ['S'])), ['node:S', 'made by the code of S']);
  assert.deepEqual(lastLine(node('N', 'JoinView', 'X', ['MISSING X', 'A'])), ['missing:MISSING', '!nothing in the file has the id "MISSING"']);
  assert.deepEqual(lastLine(node('P', 'ProjectionView', '', ['A']) + node('N', 'ProjectionView', 'X', ['P'])), ['node:P', '!P has no column "X"']);
  assert.deepEqual(lastLine(node('N', 'ProjectionView', 'X', ['A']), 'semantics/column:GONE'), ['node:N', '!N has no column "GONE"']);
  // two parts with the id: the line of each
  assert.deepEqual(lastLine(node('P', 'ProjectionView', 'X', ['A']) + node('P', 'ProjectionView', 'X', ['A']) + node('N', 'ProjectionView', 'X', ['P'])), ['node:P', 'node:P#2', '!"P" is used more than once']);
});

test('lineage: two inputs from the same part keep their own lines', () => {
  const r = read(scenario(node('J', 'JoinView', 'X Y', ['A X=K', 'A Y=K'])));
  const lines = (id: string): readonly string[] => traceColumn(r.details.columns, id)!.lines;
  assert.deepEqual([lines('node:J/column:X'), lines('node:J/column:Y')], [[r.graph.lines[0].id], [r.graph.lines[1].id]]);
});

test('lineage: a part comes after every part of the path that reads it, and a cycle ends', () => {
  // J reads A by itself and again below P
  const r = read(scenario(node('P', 'ProjectionView', 'X', ['A']) + node('J', 'JoinView', '', ['A X', 'P Y=X'], calculated('C', '"X" + "Y"')).replace('<viewAttributes></viewAttributes>', '<viewAttributes><viewAttribute id="X"/><viewAttribute id="Y"/></viewAttributes>')));
  assert.deepEqual(pathOf(r, 'node:J/column:C'), ['node:J: C, X, Y', 'node:P: X', 'source:A: X']);

  const round = read(scenario(node('P', 'ProjectionView', 'X', ['Q']) + node('Q', 'ProjectionView', 'X', ['P'])));
  assert.equal(traceColumn(round.details.columns, 'node:P/column:X')!.cycle, true);
  assert.deepEqual(pathOf(round, 'node:P/column:X'), ['node:P: X', 'node:Q: X']);
  assert.equal(traceColumn(r.details.columns, 'node:J/column:C')!.cycle, false);
  assert.equal(traceColumn(r.details.columns, 'node:J/column:NONE'), undefined);
  assert.equal(traceColumn(r.details.columns, 'toString'), undefined);
});

test('lineage: a path through thousands of columns needs no deep call stack', () => {
  const count = 15000;
  const columns = Object.fromEntries(Array.from({ length: count }, (_, i) => [`c${i}`, { part: `p${i}`, name: 'X', reads: i === 0 ? [] : [{ column: `c${i - 1}`, lines: [] }], ends: [] }]));
  assert.equal(traceColumn(columns, `c${count - 1}`)!.parts.length, count);
});
