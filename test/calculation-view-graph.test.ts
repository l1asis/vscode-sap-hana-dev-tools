/**
 * The graph of a calculation view, its layout and its page, without VS Code.
 * Spec: docs/specs/diagnostics/calculation-view-graph.md §2 – §6.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { readCalculationView } from '../src/analyzer/calculationview-model';
import { calculationViewGraph, findingsByPart, partAt, type CalculationViewGraph } from '../src/diagram/calculation-view-graph';
import { corners, fittedView, legsPath, nearestBox, zoomedView } from '../src/diagram/drawing';
import { GRAPH_ICON, GRAPH_VIEW_PATH, graphPage } from '../src/diagram/graph-page';
import { computeLayout, type EngineMetrics, type LayeredEngine, type LayoutInput, type LayoutModule, type LayoutResult } from '../src/diagram/layout';
import { CODICONS_PATH, LAYOUT_PATH } from '../src/diagram/page';
import { stretchPlaces } from '../src/diagram/upward';
import { REPO_ROOT } from './helpers/conformance';

const FIXTURES = path.join(REPO_ROOT, 'test/fixtures/calculation-view-graph');
const fixture = (name: string): string => fs.readFileSync(path.join(FIXTURES, name), 'utf8');
const graphOf = (text: string): CalculationViewGraph => calculationViewGraph(readCalculationView(text));

const scenario = (sources: string, nodes: string, rest = ''): string =>
  `<Calculation:scenario id="app::CV"><dataSources>${sources}</dataSources><calculationViews>${nodes}</calculationViews>${rest}</Calculation:scenario>`;
const source = (id: string): string => `<DataSource id="${id}"><resourceUri>app::${id}</resourceUri></DataSource>`;
const node = (id: string, type: string, ...inputs: string[]): string =>
  `<calculationView xsi:type="Calculation:${type}" id="${id}">${inputs.map((i) => `<input node="#${i}"/>`).join('')}</calculationView>`;
const output = (id: string): string => `<logicalModel id="${id}"/>`;

const parts = (g: CalculationViewGraph): string[] => g.parts.map((p) => `${p.id} [${p.kind}] ${p.label} | ${p.detail}`);
const lines = (g: CalculationViewGraph): string[] => g.lines.map((l) => `${l.from} -> ${l.to}${l.uncertain ? ' ?' : ''}`);

// ---------------------------------------------------------------------------
// parts and lines (§2)
// ---------------------------------------------------------------------------

test('graph: every node type and data source type of the fixture, with its kind and words', () => {
  assert.deepEqual(parts(graphOf(fixture('EVERY_NODE.hdbcalculationview'))), [
    'source:TRIPS [source] TRIPS | table · fleet::TRIPS',
    'source:VEHICLES [source] VEHICLES | calculation view · fleet::CV_VEHICLES',
    'source:DRIVERS [source] DRIVERS | table function · fleet::TF_DRIVERS',
    'source:DEPOTS [source] DEPOTS | analytic view · fleet::AN_DEPOTS',
    'node:trips_done [rows] trips_done | projection',
    'node:trips_per_day [rows] trips_per_day | aggregation',
    'node:longest_trips [rows] longest_trips | rank',
    'node:running_total [rows] running_total | window function',
    'node:masked_drivers [rows] masked_drivers | anonymization',
    'node:trips_with_driver [combine] trips_with_driver | join',
    'node:trips_in_shift [combine] trips_in_shift | non-equi join',
    'node:all_places [combine] all_places | union',
    'node:used_places [combine] used_places | intersect',
    'node:idle_places [combine] idle_places | minus',
    'node:depot_tree [rows] depot_tree | hierarchy',
    'node:roads [code] roads | graph',
    'node:costs [code] costs | table function',
    'node:surcharges [code] surcharges | script',
    'node:old_rates [code] old_rates | script',
    'node:rates [combine] rates | union',
    'node:fleet_star [combine] fleet_star | star join',
    'semantics [semantics] Semantics | output · CUBE',
  ]);
});

test('graph: a line runs from what is read up to its reader, with the range of the input', () => {
  const text = scenario(source('A') + source('B'), node('J', 'JoinView', 'A', 'B'), output('J'));
  const g = graphOf(text);
  assert.deepEqual(lines(g), ['source:A -> node:J', 'source:B -> node:J', 'node:J -> semantics']);
  assert.deepEqual(g.lines.map((l) => text.slice(l.start, l.end)), ['<input node="#A"/>', '<input node="#B"/>', '<logicalModel id="J"/>']);
  assert.deepEqual(g.lines.map((l) => l.title), ['J reads A', 'J reads B', 'Semantics reads J']);
  assert.equal(new Set(g.lines.map((l) => l.id)).size, 3);
  for (const p of g.parts) assert.match(text.slice(p.start, p.end), /^<(DataSource|calculationView|logicalModel)\b/);
});

test('graph: other types, missing names and the object of a data source', () => {
  const g = graphOf(
    `<Calculation:scenario id="CV"><dataSources><DataSource id="A" type="NEW_TYPE"><columnObject schemaName="ERP" columnObjectName="A"/></DataSource><DataSource/></dataSources>`
      + `<calculationViews>${node('N', 'NewView')}<calculationView id="M"/><calculationView id="constructor" xsi:type="Calculation:constructor"/><calculationView/></calculationViews></Calculation:scenario>`
  );
  assert.deepEqual(parts(g), [
    'source:A [source] A | data source',
    'source: [source] (no id) | data source',
    'node:N [rows] N | NewView',
    'node:M [rows] M | node without a type',
    'node:constructor [rows] constructor | constructor',
    'node: [rows] (no id) | node without a type',
  ]);
  assert.equal(g.parts[0].title, 'A\ndata source\nERP.A');
});

test('graph: an input that the file does not have reads one missing part, one without a name draws no line', () => {
  const text = scenario('', `${node('P', 'ProjectionView', 'GONE')}${node('Q', 'ProjectionView', 'GONE')}<calculationView id="R"><input/><input node="#"/></calculationView>`, output('NO_NODE'));
  const g = graphOf(text);
  assert.deepEqual(parts(g).filter((p) => p.includes('missing')), ['missing:GONE [missing] GONE | not in the file', 'missing:NO_NODE [missing] NO_NODE | not in the file']);
  assert.deepEqual(lines(g), ['missing:GONE -> node:P', 'missing:GONE -> node:Q', 'missing:NO_NODE -> semantics']);
  const gone = g.parts.find((p) => p.id === 'missing:GONE')!;
  assert.equal(text.slice(gone.start, gone.end), '<input node="#GONE"/>');
});

test('graph: a repeated id gives parts of their own and an uncertain line from each', () => {
  const g = graphOf(scenario(source('A') + source('A'), node('A', 'ProjectionView') + node('P', 'ProjectionView', 'A')));
  assert.deepEqual(g.parts.map((p) => p.id), ['source:A', 'source:A#2', 'node:A', 'node:P']);
  assert.deepEqual(lines(g), ['source:A -> node:P ?', 'source:A#2 -> node:P ?', 'node:A -> node:P ?']);
  assert.match(g.lines[0].title, /^P reads A\nSeveral parts/);
});

test('graph: cycles and a node that reads itself are lines; the broken sample has them and a missing input', () => {
  assert.deepEqual(lines(graphOf(scenario('', node('P', 'ProjectionView', 'P')))), ['node:P -> node:P']);
  const g = graphOf(fs.readFileSync(path.join(REPO_ROOT, 'samples/broken/calculationview/broken-graph.hdbcalculationview'), 'utf8'));
  assert.deepEqual(lines(g), ['node:Proj_Loop -> node:Join_Orders', 'node:Join_Orders -> node:Proj_Loop', 'missing:NOT_DEFINED -> node:Proj_Missing', 'missing:No_Such_Node -> semantics']);
});

test('graph: the semantics node of a view without nodes reads its data source', () => {
  assert.deepEqual(lines(graphOf(scenario(source('A'), '', output('A')))), ['source:A -> semantics']);
});

const logicalJoin = (uri: string | undefined, content = ''): string => `<logicalJoin${uri === undefined ? '' : ` associatedObjectUri="${uri}"`}>${content}</logicalJoin>`;
const star = (joins: string, rest = ''): string => scenario(source('A'), node('S', 'ProjectionView', 'A'), `<logicalModel id="S"><sharedDimensions>${joins}</sharedDimensions></logicalModel>${rest}`);

test('graph: each shared dimension of a star join is a part with a line to the semantics node', () => {
  const text = fixture('STAR.hdbcalculationview');
  const g = graphOf(text);
  assert.deepEqual(parts(g), [
    'source:PICKS [source] PICKS | table · orchard::PICKS',
    'node:picks_weighed [rows] picks_weighed | projection',
    'semantics [semantics] Semantics | output · CUBE',
    'dimension:orchard::CV_TREES [dimension] CV_TREES | shared dimension',
    'dimension:orchard::CV_DAYS [dimension] CV_DAYS | shared dimension',
    'dimension:orchard::CV_DAYS#2 [dimension] CV_DAYS | shared dimension',
  ]);
  assert.deepEqual(lines(g), [
    'source:PICKS -> node:picks_weighed',
    'node:picks_weighed -> semantics',
    'dimension:orchard::CV_TREES -> semantics',
    'dimension:orchard::CV_DAYS -> semantics',
    'dimension:orchard::CV_DAYS#2 -> semantics',
  ]);
  const joins = g.lines.filter((l) => l.dimension);
  assert.deepEqual(joins.map((l) => l.title), [
    'Semantics joins CV_TREES\nreferential, n..1\nTREE = CV_TREES.TREE',
    'Semantics joins CV_DAYS\nleft outer, cardinality not set\nPICKED_ON = CV_DAYS.DAY',
    'Semantics joins CV_DAYS\nleft outer, n..1\nSOLD_ON = CV_DAYS.DAY',
  ]);
  const dimensions = g.parts.filter((p) => p.kind === 'dimension');
  assert.equal(dimensions[0].title, 'CV_TREES\nshared dimension\norchard::CV_TREES');
  for (const p of [...dimensions, ...joins]) assert.match(text.slice(p.start, p.end), /^<logicalJoin [\s\S]*<\/logicalJoin>$/);
  // the shape of the star join editor is no place
  assert.ok(dimensions.every((p) => p.place === undefined));
});

test('graph: shared dimensions by a repository path, without a namespace, without a view and with an incomplete join', () => {
  const g = graphOf(
    star(logicalJoin('/orchard.days/calculationviews/CV_DAYS') + logicalJoin('CV_SHOPS', '<attributes><attributeRef>#SHOP</attributeRef></attributes>') + logicalJoin(undefined) + logicalJoin('orchard::'))
  );
  assert.deepEqual(parts(g).slice(3), [
    'dimension:/orchard.days/calculationviews/CV_DAYS [dimension] CV_DAYS | shared dimension',
    'dimension:CV_SHOPS [dimension] CV_SHOPS | shared dimension',
    'dimension: [dimension] (no view) | shared dimension',
    'dimension:orchard:: [dimension] orchard:: | shared dimension',
  ]);
  assert.deepEqual(g.lines.slice(2).map((l) => l.title.split('\n').slice(1)), [['cardinality not set'], ['cardinality not set', 'SHOP = ?'], ['cardinality not set'], ['cardinality not set']]);
  assert.equal(g.parts[5].title, '(no view)\nshared dimension');
  // elsewhere the element is no shared dimension
  assert.deepEqual(graphOf(scenario(logicalJoin('X'), '', `<logicalModel id="S">${logicalJoin('X')}</logicalModel>`)).parts.map((p) => p.kind), ['semantics', 'missing']);
});

test('graph: the identities stay while the text around the parts changes', () => {
  const one = graphOf(scenario(source('A'), node('P', 'ProjectionView', 'A'), output('P')));
  const two = graphOf(scenario(source('NEW') + source('A'), `<!-- more -->${node('Q', 'ProjectionView', 'NEW')}${node('P', 'RankView', 'A')}`, output('P')));
  const ids = new Set([...two.parts, ...two.lines].map((p) => p.id));
  for (const p of [...one.parts, ...one.lines]) assert.ok(ids.has(p.id), p.id);
});

test('graph: text that is no calculation view gives no part', () => {
  for (const text of ['', '<a/>', '{}', '<Calculation:scenario id="CV"/>']) assert.deepEqual(graphOf(text), { parts: [], lines: [] }, text);
});

test('graph: XML cut anywhere gives lines between its own parts', () => {
  const text = star(logicalJoin('app::D', '<attributes><attributeRef>#X</attributeRef></attributes><properties joinType="leftOuter"/>') + logicalJoin('app::D'));
  for (let end = 0; end <= text.length; end++) {
    const g = graphOf(text.slice(0, end));
    const ids = new Set(g.parts.map((p) => p.id));
    assert.equal(ids.size, g.parts.length);
    for (const l of g.lines) assert.ok(ids.has(l.from) && ids.has(l.to), text.slice(0, end));
  }
});

// ---------------------------------------------------------------------------
// offsets and findings (§3)
// ---------------------------------------------------------------------------

test('partAt: the part whose element holds the offset, never a missing one', () => {
  const text = scenario(source('A'), node('P', 'ProjectionView', 'GONE'), output('P'));
  const g = graphOf(text);
  const at = (needle: string, add = 0): string | undefined => partAt(g, text.indexOf(needle) + add)?.id;
  assert.equal(at('app::A'), 'source:A');
  assert.equal(at('<DataSource'), 'source:A');
  assert.equal(at('#GONE'), 'node:P');
  assert.equal(at('<logicalModel'), 'semantics');
  assert.equal(at('</DataSource>', '</DataSource>'.length), undefined);
  assert.equal(at('<Calculation:scenario'), undefined);
});

test('partAt: the innermost part when an element is left open', () => {
  const text = '<Calculation:scenario id="CV"><calculationViews><calculationView id="P"><input node="#A"/><calculationView id="Q"><input node="#P"/></calculationView></calculationViews></Calculation:scenario>';
  const g = graphOf(text);
  assert.equal(partAt(g, text.indexOf('"#P"'))?.id, 'node:Q');
  assert.equal(partAt(g, text.indexOf('"#A"'))?.id, 'node:P');
});

test('partAt and findingsByPart: a shared dimension within the semantics node', () => {
  const text = star(logicalJoin('app::D', '<properties joinType="leftOuter"/>') + logicalJoin('app::E'));
  const g = graphOf(text);
  assert.equal(partAt(g, text.indexOf('<properties'))?.id, 'dimension:app::D');
  assert.equal(partAt(g, text.indexOf('app::E'))?.id, 'dimension:app::E');
  assert.equal(partAt(g, text.indexOf('<sharedDimensions'))?.id, 'semantics');
  const finding = (needle: string): { severity: 'warning'; text: string; start: number } => ({ severity: 'warning', text: needle, start: text.indexOf(needle) });
  assert.deepEqual(Object.keys(findingsByPart(g, ['<properties', '<logicalModel'].map(finding))), ['dimension:app::D', 'semantics']);
});

test('findingsByPart: at their part, else at the semantics node, else under no part', () => {
  const text = scenario(source('A'), node('P', 'ProjectionView', 'GONE'), output('P'));
  const finding = (start: number, n: string): { severity: 'warning'; text: string; start: number } => ({ severity: 'warning', text: n, start });
  const found = [finding(text.indexOf('#GONE'), 'input'), finding(0, 'root'), finding(text.indexOf('<calculationView '), 'node')];
  assert.deepEqual(findingsByPart(graphOf(text), found), {
    'node:P': [{ severity: 'warning', text: 'input' }, { severity: 'warning', text: 'node' }],
    semantics: [{ severity: 'warning', text: 'root' }],
  });
  assert.deepEqual(Object.keys(findingsByPart(graphOf(scenario(source('A'), '')), [finding(0, 'root')])), ['']);
});

// ---------------------------------------------------------------------------
// layout (§4)
// ---------------------------------------------------------------------------

const HEIGHT = 42;
const inputOf = (g: CalculationViewGraph, width = 160): LayoutInput => ({
  seq: 1,
  direction: 'BT',
  routing: 'stepped',
  rankGap: 64,
  headRoom: 10,
  endRoom: { portPitch: 18, trackMargin: 20 },
  nodes: g.parts.map((p) => ({ id: p.id, width, height: HEIGHT })),
  edges: g.lines.map((l) => ({ id: l.id, from: l.from, to: l.to, width: 0, height: 0 })),
  ...(g.parts.some((p) => p.place) ? { positions: Object.fromEntries(g.parts.flatMap((p) => (p.place ? [[p.id, p.place] as const] : []))) } : {}),
  beside: Object.fromEntries(g.parts.flatMap((p) => (p.beside ? [[p.id, p.beside] as const] : []))),
});
const layoutOf = async (input: LayoutInput): Promise<LayoutResult> => {
  const core = await import('@mermaid-js/core/layout');
  return computeLayout(core.layered as unknown as LayeredEngine, input, core.pxProfile.engine as unknown as EngineMetrics);
};

interface Rect {
  readonly id: string;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}
const rectsOf = (input: LayoutInput, r: LayoutResult): Rect[] =>
  input.nodes.map((n) => {
    const c = r.nodes[n.id];
    return { id: n.id, x0: c.x - n.width / 2, y0: c.y - n.height / 2, x1: c.x + n.width / 2, y1: c.y + n.height / 2 };
  });

/** No box over another, inside the frame of the layout; every line from the side of its source to that of its reader, through no other box. */
function checkLayout(input: LayoutInput, r: LayoutResult): void {
  const rects = rectsOf(input, r);
  for (const a of rects) {
    assert.ok(a.x0 >= r.left && a.y0 >= r.top && a.x1 <= r.left + r.width && a.y1 <= r.top + r.height, `${a.id} is inside`);
    for (const b of rects) if (a.id < b.id) assert.ok(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, `${a.id} is over ${b.id}`);
  }
  const at = new Map(rects.map((q) => [q.id, q]));
  const touches = (q: Rect, p: { x: number; y: number }): boolean => p.x >= q.x0 - 1 && p.x <= q.x1 + 1 && p.y >= q.y0 - 1 && p.y <= q.y1 + 1;
  for (const e of input.edges) {
    const points = r.edges[e.id].points;
    assert.ok(touches(at.get(e.from)!, points[0]), `${e.id} starts at its source`);
    assert.ok(touches(at.get(e.to)!, points[points.length - 1]), `${e.id} ends at its reader`);
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1], points[i]];
      for (const b of rects) {
        if (b.id === e.from || b.id === e.to) continue;
        const through = Math.min(p.x, q.x) < b.x1 - 1 && Math.max(p.x, q.x) > b.x0 + 1 && Math.min(p.y, q.y) < b.y1 - 1 && Math.max(p.y, q.y) > b.y0 + 1;
        assert.ok(!through, `${e.id} runs through ${b.id}`);
      }
    }
  }
}
/** Every reader is above what it reads. */
function checkUpward(input: LayoutInput, r: LayoutResult): void {
  for (const e of input.edges) assert.ok(r.nodes[e.to].y + HEIGHT / 2 < r.nodes[e.from].y - HEIGHT / 2, `${e.to} is above ${e.from}`);
}

test('layout: without saved places in layers from the bottom to the top, the semantics node over all', async () => {
  const input = inputOf(graphOf(fixture('EVERY_NODE.hdbcalculationview')));
  assert.equal(input.positions, undefined);
  const r = await layoutOf(input);
  checkLayout(input, r);
  checkUpward(input, r);
  for (const [id, c] of Object.entries(r.nodes)) if (id !== 'semantics') assert.ok(r.nodes.semantics.y < c.y, id);
  assert.deepEqual(await layoutOf(input), r, 'the same graph gives the same layout');
});

test('layout: saved places keep their shape, stretched to give the boxes room, with the data sources below', async () => {
  const g = graphOf(fixture('PLACED.hdbcalculationview'));
  assert.deepEqual(
    g.parts.map((p) => [p.id, p.place]),
    [
      ['source:SHIPS', undefined],
      ['source:STAYS', undefined],
      ['source:FEES', undefined],
      ['node:ships_in_port', { x: -130, y: 320 }],
      ['node:stays_open', { x: 70, y: 320 }],
      ['node:berths', { x: -12.5, y: 215 }],
      ['node:fees_per_ship', { x: -12.5, y: 130 }],
      ['semantics', { x: -12.5, y: 40 }],
    ]
  );
  for (const width of [120, 160, 320]) {
    const input = inputOf(g, width);
    const r = await layoutOf(input);
    checkLayout(input, r);
    checkUpward(input, r);
    // the column of the places and the order of a row
    assert.equal(r.nodes.semantics.x, r.nodes['node:berths'].x);
    assert.equal(r.nodes['node:fees_per_ship'].x, r.nodes['node:berths'].x);
    assert.equal(r.nodes['node:ships_in_port'].y, r.nodes['node:stays_open'].y);
    assert.ok(r.nodes['node:ships_in_port'].x < r.nodes['node:stays_open'].x);
    // one factor for each axis
    const down = (r.nodes['node:berths'].y - r.nodes.semantics.y) / (215 - 40);
    assert.ok(Math.abs((r.nodes['node:stays_open'].y - r.nodes.semantics.y) / (320 - 40) - down) < 0.02);
  }
});

test('layout: saved places of the data sources count too', async () => {
  const g = graphOf(fixture('PLACED_SOURCES.calculationview'));
  assert.ok(g.parts.every((p) => p.place));
  const input = inputOf(g);
  const r = await layoutOf(input);
  checkLayout(input, r);
  checkUpward(input, r);
  assert.ok(r.nodes['source:HIVES'].x < r.nodes['source:QUEENS'].x);
  assert.equal(r.nodes['source:HIVES'].y, r.nodes['source:QUEENS'].y);
});

const shape = (name: string, namespace: string, x: number, y: number): string =>
  `<shape modelObjectName="${name}" modelObjectNameSpace="${namespace}"><upperLeftCorner x="${x}" y="${y}"/></shape>`;
const placed = (...shapes: string[]): string => `<layout><shapes>${shapes.join('')}</shapes></layout>`;

test('layout: shared dimensions stand beside the output node, with and without saved places', async () => {
  const saved = fixture('STAR.hdbcalculationview');
  for (const text of [saved, saved.replace(/<layout>[\s\S]*<\/layout>/, ''), star(logicalJoin('app::D')), star(['D', 'E', 'F', 'G', 'H'].map((d) => logicalJoin(`app::${d}`)).join(''))]) {
    const g = graphOf(text);
    for (const width of [120, 160, 320]) {
      const input = inputOf(g, width);
      const r = await layoutOf(input);
      checkLayout(input, r);
      checkUpward(input, r);
      const out = r.nodes[g.lines[1].from];
      for (const p of g.parts.filter((q) => q.kind === 'dimension')) assert.equal(r.nodes[p.id].y, out.y, p.id);
      // with places, to the right: the output node stays below the semantics node
      if (input.positions) for (const p of g.parts.filter((q) => q.kind === 'dimension')) assert.ok(r.nodes[p.id].x > out.x, p.id);
    }
  }
});

test('layout: shared dimensions pass the boxes in the row of the output node, and need a place below the semantics node', async () => {
  const dimensions = `<sharedDimensions>${logicalJoin('app::D')}${logicalJoin('app::E')}</sharedDimensions>`;
  const text = (y: number): string =>
    scenario(
      source('A'),
      node('S', 'ProjectionView', 'N') + node('N', 'ProjectionView', 'A'),
      `<logicalModel id="S">${dimensions}</logicalModel>${placed(shape('Output', 'MeasureGroup', 0, 100), shape('S', 'CalculationView', 0, y), shape('N', 'CalculationView', 250, y + 10))}`
    );
  const input = inputOf(graphOf(text(200)));
  const r = await layoutOf(input);
  checkLayout(input, r);
  const row = ['node:S', 'node:N', 'dimension:app::D', 'dimension:app::E'].map((id) => r.nodes[id].x);
  assert.deepEqual(row, [...row].sort((a, b) => a - b));
  assert.equal(r.nodes['dimension:app::E'].y, r.nodes['node:S'].y);
  // an output node above the semantics node
  const above = inputOf(graphOf(text(0)));
  const turned = await layoutOf(above);
  checkLayout(above, turned);
  for (const id of ['dimension:app::D', 'dimension:app::E']) assert.ok(turned.nodes[id].y > turned.nodes.semantics.y, id);
});

test('layout: a place of the output alone is none', () => {
  const g = graphOf(scenario(source('A'), '', output('A') + placed(shape('Output', 'MeasureGroup', 10, 20))));
  assert.ok(g.parts.every((p) => p.place === undefined));
});

test('layout: places that leave the boxes no room give the automatic layout', async () => {
  const nodes = node('P', 'ProjectionView', 'A') + node('Q', 'ProjectionView', 'A') + node('J', 'JoinView', 'P', 'Q');
  const g = graphOf(scenario(source('A'), nodes, output('J') + placed(shape('P', 'CalculationView', 50, 50), shape('Q', 'CalculationView', 50, 50), shape('J', 'CalculationView', 50, 0))));
  const input = inputOf(g);
  const { positions, ...automatic } = input;
  assert.equal(stretchPlaces(input.nodes, input.edges, positions!), undefined);
  const r = await layoutOf(input);
  assert.deepEqual(r, await layoutOf(automatic));
  checkLayout(input, r);
});

test('stretchPlaces: places with room stay as they are, and boxes below a node count for its row', () => {
  const box = (id: string, width = 100): { id: string; width: number; height: number } => ({ id, width, height: HEIGHT });
  const edge = (from: string, to: string): LayoutInput['edges'][number] => ({ id: `${from}-${to}`, from, to, width: 0, height: 0 });
  assert.deepEqual(stretchPlaces([box('A'), box('B')], [edge('B', 'A')], { A: { x: 10, y: 0 }, B: { x: 10, y: 200 } }), { A: { x: 10, y: 0 }, B: { x: 10, y: 200 } });
  const row = { A: { x: 0, y: 0 }, B: { x: 128, y: 0 } };
  assert.deepEqual(stretchPlaces([box('A'), box('B')], [], row), row);
  const wide = [box('A'), box('B'), box('S', 228)];
  assert.deepEqual(stretchPlaces(wide, [edge('S', 'A')], row), { A: { x: 0, y: 0 }, B: { x: 256, y: 0 } });
  // the room of the boxes below is dropped when it would tear the row apart
  assert.deepEqual(stretchPlaces([box('A'), box('B'), box('S', 900)], [edge('S', 'A')], row), row);
});

test('layout: cycles, a node that reads itself, missing parts and a node without lines', async () => {
  const text = scenario(source('A') + source('LONELY'), node('P', 'ProjectionView', 'Q') + node('Q', 'JoinView', 'P', 'A', 'GONE') + node('R', 'ProjectionView', 'R'), output('Q'));
  const input = inputOf(graphOf(text));
  const r = await layoutOf(input);
  checkLayout(input, r);
  const inPlaces = inputOf(graphOf(text.replace('</Calculation:scenario>', `${placed(shape('Q', 'CalculationView', 0, 100), shape('P', 'CalculationView', 0, 200))}</Calculation:scenario>`)));
  assert.equal(Object.keys(inPlaces.positions ?? {}).length, 2);
  checkLayout(inPlaces, await layoutOf(inPlaces));
});

test('layout: data sources that nothing reads stand in rows under the rest', async () => {
  const unread = Array.from({ length: 9 }, (_, i) => `U${i}`);
  const text = scenario(['A', ...unread].map(source).join(''), node('P', 'ProjectionView', 'A'), output('P'));
  for (const places of ['', placed(shape('P', 'CalculationView', 0, 100))]) {
    const input = inputOf(graphOf(text.replace('</Calculation:scenario>', `${places}</Calculation:scenario>`)));
    const r = await layoutOf(input);
    checkLayout(input, r);
    checkUpward(input, r);
    const rows = new Set(unread.map((id) => r.nodes[`source:${id}`].y));
    assert.equal(rows.size, 3);
    for (const y of rows) assert.ok(y > r.nodes['source:A'].y);
  }
  // with no line at all, every part is packed
  const loose = inputOf(graphOf(scenario(source('A') + source('B'), '')));
  checkLayout(loose, await layoutOf(loose));
});

test('layout: the shipped bundle lays the graph out upward and has the drawing functions', async () => {
  const bundle: { databaseDiagramLayout?: LayoutModule } = {};
  const vm = await import('node:vm');
  vm.runInNewContext(fs.readFileSync(path.join(REPO_ROOT, LAYOUT_PATH), 'utf8'), Object.assign(bundle, { globalThis: bundle }));
  const module = bundle.databaseDiagramLayout!;
  const input = inputOf(graphOf(fixture('PLACED.hdbcalculationview')));
  assert.deepEqual(JSON.parse(JSON.stringify(module.layout(input))), JSON.parse(JSON.stringify(await layoutOf(input))));
  for (const name of ['corners', 'legsPath', 'fittedView', 'zoomedView', 'nearestBox'] as const) assert.equal(typeof module[name], 'function', name);
});

// ---------------------------------------------------------------------------
// drawing (§6.3, §7.3; database-diagram.md §4.4 – §4.6)
// ---------------------------------------------------------------------------

test('drawing: corners drops repeats and points on a straight run, legsPath rounds the bends', () => {
  const p = (x: number, y: number): { x: number; y: number } => ({ x, y });
  assert.deepEqual(corners([p(0, 0), p(0, 0), p(0, 10), p(0, 30), p(20, 30)]), [p(0, 0), p(0, 30), p(20, 30)]);
  assert.equal(legsPath([]), '');
  assert.equal(legsPath([p(0, 0), p(0, 30), p(20, 30)]), 'M0,0 L0,25 Q0,30 5,30 L20,30');
});

test('drawing: fittedView shows the whole graph in the middle, zoomedView keeps the point under the pointer', () => {
  const panel = { width: 800, height: 600 };
  assert.deepEqual(fittedView({ left: -100, top: 0, width: 1600, height: 600 }, panel), { k: 0.5, x: 50, y: 150 });
  assert.equal(fittedView({ left: 0, top: 0, width: 10, height: 10 }, panel).k, 1.25);
  assert.deepEqual(fittedView(undefined, panel), { x: 0, y: 0, k: 1 });
  const view = zoomedView({ x: 10, y: 20, k: 1 }, 2, { x: 110, y: 120 });
  assert.deepEqual(view, { k: 2, x: -90, y: -80 });
  assert.equal(zoomedView(view, 100, { x: 0, y: 0 }).k, 4);
  assert.equal(zoomedView(view, 0.0001, { x: 0, y: 0 }).k, 0.05);
});

test('drawing: nearestBox prefers the box straight ahead', () => {
  const boxes = { A: { x: 0, y: 0 }, B: { x: 100, y: 90 }, C: { x: 0, y: 150 } };
  assert.equal(nearestBox(boxes, 'A', 0, 1), 'C');
  assert.equal(nearestBox(boxes, 'A', 1, 0), 'B');
  assert.equal(nearestBox(boxes, 'A', 0, -1), undefined);
  assert.equal(nearestBox(boxes, 'GONE', 0, 1), undefined);
});

// ---------------------------------------------------------------------------
// page and package (§1, §5)
// ---------------------------------------------------------------------------

test('page: a strict policy, its styles and scripts in order, and every file it loads in the package', () => {
  const loaded: string[] = [];
  const html = graphPage({ cspSource: 'https://ext.example', nonce: 'N0NCE', resource: (p) => (loaded.push(p), `https://ext.example/${p}`) });
  assert.match(html, /content="default-src 'none'; style-src https:\/\/ext\.example; font-src https:\/\/ext\.example; img-src https:\/\/ext\.example data:; script-src 'nonce-N0NCE'; connect-src https:\/\/ext\.example; worker-src blob:;"/);
  assert.deepEqual([...html.matchAll(/<link rel="stylesheet" href="https:\/\/ext\.example\/([^"]*)">/g)].map((m) => m[1]), [
    CODICONS_PATH, 'resources/diagram/diagram.css', 'resources/diagram/calculation-view-graph.css',
  ]);
  assert.deepEqual([...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]), [
    ' nonce="N0NCE"',
    ` nonce="N0NCE" src="https://ext.example/${LAYOUT_PATH}"`,
    ` nonce="N0NCE" src="https://ext.example/${GRAPH_VIEW_PATH}"`,
  ]);
  assert.doesNotMatch(html, / style=| on\w+=/);
  // the details panel is after the graph, for the Tab key, and starts without a lineage
  assert.ok(html.indexOf('<div id="canvas"') < html.indexOf('<aside id="side"'));
  assert.match(html, /<section id="lineage"[^>]* hidden>/);
  assert.match(html, /<button id="lineage-down"[^>]* aria-pressed="true"[^>]*>Comes from<\/button>\s*<button id="lineage-up"[^>]* aria-pressed="false"[^>]*>Used by<\/button>/);
  // a button with an icon alone has its name in the label, another one in its words
  for (const button of html.matchAll(/<button ([^>]*)>(\w[^<]*)?/g)) assert.match(button[1], button[2] ? / title="[^"]+"/ : /aria-label="[^"]+" title="[^"]+"/);

  const allow = fs.readFileSync(path.join(REPO_ROOT, '.vscodeignore'), 'utf8').split(/\r?\n/);
  assert.ok(allow.includes('!resources/**') && allow.includes('!out/src/**/*.js'));
  for (const p of [...loaded, ...Object.values(GRAPH_ICON)]) assert.ok(fs.existsSync(path.join(REPO_ROOT, p)), p);
  const script = fs.readFileSync(path.join(REPO_ROOT, GRAPH_VIEW_PATH), 'utf8');
  assert.doesNotMatch(script, /\brequire\(/);
});

test('page: the style sheet uses theme colors, and styles every kind and severity', () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, 'resources/diagram/calculation-view-graph.css'), 'utf8');
  for (const kind of ['source', 'rows', 'combine', 'code', 'semantics', 'dimension', 'missing']) assert.ok(css.includes(`.kind-${kind} .node-stripe`), kind);
  assert.ok(css.includes('.rel-dimension .edge-line'));
  for (const severity of ['error', 'warning', 'information', 'hint']) assert.ok(css.includes(`.finding.${severity} rect`), severity);
  // a color of its own is only the fallback of a theme color
  assert.doesNotMatch(css.replace(/var\(--vscode-[\w-]+, #[0-9a-f]+\)/g, ''), /#[0-9a-f]{6}\b|rgb/);
});

test('package.json: the command has an icon and shows for calculation views alone', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { commands: { command: string; title: string; icon?: string }[]; menus: Record<string, { command: string; when?: string }[]> };
  };
  const id = 'hanasql.openCalculationViewGraph';
  assert.deepEqual(contributes.commands.find((c) => c.command === id), { command: id, title: 'SAP HANA: Open Calculation View Graph', icon: '$(type-hierarchy)' });
  for (const menu of ['commandPalette', 'editor/title', 'editor/context', 'explorer/context']) {
    const when = contributes.menus[menu].find((m) => m.command === id)?.when;
    assert.match(when ?? '', /LangId =~ \/\^\(calculationview\|hdbcalculationview\)\$\//, menu);
  }
});

test('package.json: the lock has an icon in the title bar of the graph, and shows for the graph alone', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { commands: { command: string; title: string; icon?: string }[]; menus: Record<string, { command: string; when?: string; group?: string }[]> };
  };
  const command = 'hanasql.toggleCalculationViewGraphLock';
  const when = "activeWebviewPanelId == 'hanasql.calculationViewGraph'";
  assert.deepEqual(contributes.commands.find((c) => c.command === command), { command, title: 'SAP HANA: Lock or Unlock Calculation View Graph', icon: '$(lock)' });
  const menus = Object.entries(contributes.menus).flatMap(([menu, items]) => items.filter((m) => m.command === command).map((m) => [menu, m]));
  assert.deepEqual(menus, [['commandPalette', { command, when }], ['editor/title', { command, when, group: 'navigation@90' }]]);
});
