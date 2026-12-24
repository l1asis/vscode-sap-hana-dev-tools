/**
 * The compiled webview script of the calculation view graph, on a small stand-in for its page: what it draws, the marks
 * of findings, clicks, drags, keys, the cursor of the text editor, a faded graph, the view across updates, the details
 * panel and the lineage. Spec: docs/specs/diagnostics/calculation-view-graph.md §5 – §10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import type { GraphPart } from '../src/diagram/calculation-view-graph';
import type { FromGraphView, ToGraphView } from '../src/diagram/graph-protocol';
import type { LayoutInput, LayoutResult } from '../src/diagram/layout';
import { corners, fittedView, legsPath, nearestBox, zoomedView } from '../src/diagram/drawing';
import { traceColumn } from '../src/diagram/lineage';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement } from './helpers/fake-page';

const SCRIPT = path.join(REPO_ROOT, 'out/src/diagram/webview/graph-view.js');

type GraphMessage = Extract<ToGraphView, { type: 'graph' }>;
const part = (id: string, kind: GraphPart['kind'], detail: string): GraphPart => ({ id, kind, label: id, detail, title: `${id}\n${detail}`, start: 0, end: 1 });

/** `S` is read by `P`, `P` by `J` with a missing input `X`, and `J` by the semantics node. */
const MESSAGE: GraphMessage = {
  type: 'graph',
  file: 1,
  graph: {
    parts: [part('S', 'source', 'table'), part('P', 'rows', 'projection'), part('J', 'combine', 'join'), part('X', 'missing', 'not in the file'), part('semantics', 'semantics', 'output')],
    lines: [
      { id: 'l1', from: 'S', to: 'P', title: 'P reads S', start: 0, end: 1 },
      { id: 'l2', from: 'P', to: 'J', title: 'J reads P', start: 0, end: 1 },
      { id: 'l3', from: 'X', to: 'J', title: 'J reads X', uncertain: true, start: 0, end: 1 },
      { id: 'l4', from: 'J', to: 'semantics', title: 'Semantics reads J', start: 0, end: 1 },
    ],
  },
  details: { parts: {}, columns: {} },
  findings: {},
  stale: false,
};
/** The centers that the layout of the tests gives: 600 by 400 in a panel of 800 by 600. */
const CENTERS: Record<string, { x: number; y: number }> = { semantics: { x: 300, y: 20 }, J: { x: 300, y: 120 }, P: { x: 200, y: 220 }, X: { x: 400, y: 220 }, S: { x: 200, y: 320 } };

interface Page {
  readonly byId: (id: string) => FakeElement;
  readonly box: (id: string) => FakeElement;
  readonly line: (id: string) => FakeElement;
  readonly posted: FromGraphView[];
  readonly inputs: LayoutInput[];
  /** Sends a message and waits until its layout is drawn. */
  readonly send: (m: ToGraphView) => Promise<void>;
  /** The box that has the focus. */
  readonly focused: () => string | null | undefined;
  /** The entry of the details panel that has the focus. */
  readonly focusedEntry: () => string | null | undefined;
  /** What the page has saved. */
  readonly state: () => unknown;
  readonly transform: () => string | null;
  readonly key: (key: string, init?: Record<string, unknown>) => boolean;
  readonly resize: (width: number, height: number) => void;
}

async function openPage(options: { state?: unknown; bundle?: boolean } = {}): Promise<Page> {
  const elements = new Map<string, FakeElement>();
  let active: FakeElement | null = null;
  const create = (_: string, tag: string): FakeElement => {
    const e = new FakeElement(tag);
    e.focus = () => {
      active = e;
      e.send('focusin');
    };
    return e;
  };
  const byId = (id: string): FakeElement => {
    let e = elements.get(id);
    if (!e) {
      elements.set(id, (e = create('', 'div')));
      e.setAttribute('id', id);
    }
    return e;
  };
  for (const [id, parent] of [['svg', 'canvas'], ['viewport', 'svg'], ['edges', 'viewport'], ['nodes', 'viewport'], ['details', 'side'], ['lineage', 'side'], ['lineage-close', 'lineage'], ['lineage-directions', 'lineage'], ['lineage-down', 'lineage-directions'], ['lineage-up', 'lineage-directions'], ['lineage-path', 'lineage']]) byId(parent).appendChild(byId(id));
  const inputs: LayoutInput[] = [];
  const layout = (input: LayoutInput): LayoutResult => {
    inputs.push(input);
    return {
      seq: input.seq, left: 0, top: 0, width: 600, height: 400, groups: {},
      nodes: Object.fromEntries(input.nodes.map((n) => [n.id, CENTERS[n.id] ?? { x: 0, y: 0 }])),
      edges: Object.fromEntries(input.edges.map((e) => [e.id, { points: [CENTERS[e.from], CENTERS[e.to]].map((p) => p ?? { x: 0, y: 0 }) }])),
    };
  };
  const posted: FromGraphView[] = [];
  let state = options.state;
  let resized = (): void => undefined;
  const window = new FakeElement();
  const document = {
    body: new FakeElement(),
    getElementById: byId,
    createElement: (tag: string) => create('', tag),
    createElementNS: create,
    get activeElement(): FakeElement | null {
      return active;
    },
  };
  vm.runInNewContext(
    fs.readFileSync(SCRIPT, 'utf8'),
    {
      exports: {},
      ...(options.bundle === false ? {} : { databaseDiagramLayout: { layout, corners, legsPath, fittedView, zoomedView, nearestBox, traceColumn } }),
      acquireVsCodeApi: () => ({ postMessage: (m: FromGraphView) => posted.push(m), getState: () => state, setState: (s: unknown) => void (state = s) }),
      // no worker: the script lays the graph out on the page
      fetch: () => Promise.reject(new Error('offline')),
      getComputedStyle: () => ({ fontStyle: '', fontWeight: '', fontSize: '', fontFamily: '' }),
      ResizeObserver: class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(): void {}
      },
      CSS: { escape: (s: string) => s },
      document,
      window,
    },
    { filename: SCRIPT }
  );
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  };
  return {
    byId,
    box: (id) => byId('nodes').querySelector(`[data-id="${id}"]`)!,
    line: (id) => byId('edges').querySelector(`[data-line="${id}"]`)!,
    posted,
    inputs,
    send: async (m) => {
      window.send('message', { data: m });
      await settle();
    },
    focused: () => active?.getAttribute('data-id'),
    focusedEntry: () => active?.getAttribute('data-entry'),
    state: () => state,
    transform: () => byId('viewport').getAttribute('transform'),
    key: (key, init = {}) => (active ?? byId('canvas')).send('keydown', { key, ...init }).defaultPrevented,
    resize: (width, height) => {
      Object.assign(byId('canvas'), { clientWidth: width, clientHeight: height });
      resized();
    },
  };
}

/** A page with the graph of `MESSAGE` drawn. */
async function drawn(change: Partial<GraphMessage> = {}): Promise<Page> {
  const page = await openPage();
  await page.send({ ...MESSAGE, ...change });
  return page;
}
const textsOf = (e: FakeElement): string[] => e.querySelectorAll('*').filter((x) => x.tagName === 'text').map((x) => x.textContent);
const tooltipOf = (e: FakeElement): string => e.children.find((c) => c.tagName === 'title')!.textContent;
/** The values of the script's realm as plain ones. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test('graph view: asks for the graph, and draws a box per part and a line per edge', async () => {
  const page = await openPage();
  assert.deepEqual(plain(page.posted), [{ type: 'ready' }]);
  await page.send(MESSAGE);
  assert.deepEqual(page.byId('nodes').children.map((c) => [c.getAttribute('data-id'), c.getAttribute('class'), ...textsOf(c)]), [
    ['S', 'node kind-source', 'S', 'table'],
    ['P', 'node kind-rows', 'P', 'projection'],
    ['J', 'node kind-combine', 'J', 'join'],
    ['X', 'node kind-missing', 'X', 'not in the file'],
    ['semantics', 'node kind-semantics', 'semantics', 'output'],
  ]);
  assert.deepEqual(page.byId('edges').children.map((c) => [c.getAttribute('data-line'), c.getAttribute('class'), tooltipOf(c)]), [
    ['l1', 'edge rel-read', 'P reads S'],
    ['l2', 'edge rel-read', 'J reads P'],
    ['l3', 'edge rel-read uncertain', 'J reads X'],
    ['l4', 'edge rel-read', 'Semantics reads J'],
  ]);
  assert.equal(page.line('l1').querySelector('.edge-line')!.getAttribute('marker-end'), 'url(#end-read)');
  assert.equal(page.box('J').getAttribute('aria-label'), 'J, join, reads P, X');
  assert.equal(page.byId('status').textContent, '2 nodes, 1 data source');
});

test('graph view: asks for a layout upward, with the saved places when there are any', async () => {
  const page = await drawn();
  const [input] = page.inputs;
  assert.equal(input.direction, 'BT');
  assert.equal(input.positions, undefined);
  assert.deepEqual(plain(input.edges.map((e) => [e.from, e.to])), [['S', 'P'], ['P', 'J'], ['X', 'J'], ['J', 'semantics']]);
  await page.send({ ...MESSAGE, graph: { ...MESSAGE.graph, parts: MESSAGE.graph.parts.map((p) => (p.id === 'J' ? { ...p, place: { x: 5, y: 7 } } : p)) } });
  assert.deepEqual(plain(page.inputs[1].positions), { J: { x: 5, y: 7 } });
});

test('graph view: a long text is cut, and the tooltip has all of it', async () => {
  const long = 'a_name_that_is_much_too_long_for_a_box_of_a_graph_that_should_stay_readable';
  const page = await drawn({ graph: { parts: [{ ...part('S', 'source', 'table'), label: long, title: long }], lines: [] } });
  const [label] = textsOf(page.box('S'));
  assert.match(label, /^a_name_.*\u2026$/);
  assert.equal(page.inputs[0].nodes[0].width, 320);
  assert.equal(tooltipOf(page.box('S')), long);
});

test('graph view: a box shows its findings by the most severe one, and the status line counts them', async () => {
  const page = await drawn({
    findings: {
      J: [{ severity: 'warning', text: 'HANA-PERF-101: slow' }, { severity: 'error', text: 'HANA-LINT-102: missing' }],
      P: [{ severity: 'information', text: 'HANA-PERF-108: note' }],
      '': [{ severity: 'warning', text: 'HANA-LINT-104: no output' }],
    },
  });
  const mark = page.box('J').querySelector('.finding')!;
  assert.equal(mark.getAttribute('class'), 'finding error');
  assert.deepEqual(textsOf(mark), ['\u00d7 2']);
  assert.equal(tooltipOf(page.box('J')), 'J\njoin\n! HANA-PERF-101: slow\n\u00d7 HANA-LINT-102: missing');
  assert.match(page.box('J').getAttribute('aria-label')!, /warning: HANA-PERF-101: slow, error: HANA-LINT-102: missing$/);
  assert.deepEqual(textsOf(page.box('P').querySelector('.finding')!), ['i 1']);
  assert.equal(page.box('S').querySelector('.finding'), null);
  assert.equal(page.byId('status').textContent, '2 nodes, 1 data source \u00b7 1 error, 2 warnings, 1 note');
  // no box has the finding of the file
  assert.equal(page.byId('status').title, 'HANA-LINT-104: no output');
});

test('graph view: a shared dimension has a line of its own style, and does not count as a node', async () => {
  const { parts, lines } = MESSAGE.graph;
  // it takes the place of the missing part in the layout of the tests
  const graph = {
    parts: [...parts.filter((p) => p.id !== 'X'), part('X', 'dimension', 'shared dimension')],
    lines: [...lines.filter((l) => l.id !== 'l3'), { id: 'l5', from: 'X', to: 'semantics', title: 'Semantics joins X', dimension: true as const, start: 0, end: 1 }],
  };
  const page = await drawn({ graph, findings: { X: [{ severity: 'warning', text: 'HANA-PERF-101: no cardinality' }] } });
  assert.equal(page.byId('status').textContent, '2 nodes, 1 data source \u00b7 1 warning');
  assert.equal(page.line('l5').getAttribute('class'), 'edge rel-dimension');
  assert.equal(page.line('l5').querySelector('.edge-line')?.getAttribute('marker-end'), 'url(#end-dimension)');
  assert.equal(page.line('l4').getAttribute('class'), 'edge rel-read');
  assert.equal(page.box('semantics').getAttribute('aria-label'), 'semantics, output, reads J, joins X');
  assert.equal(page.box('X').getAttribute('aria-label'), 'X, shared dimension, warning: HANA-PERF-101: no cardinality');
});

test('graph view: a click shows the element of a box or a line, a double-click opens it once', async () => {
  const page = await drawn();
  page.posted.length = 0;
  page.box('J').querySelector('.node-title')!.send('click', { detail: 1 });
  page.line('l3').querySelector('.edge-hit')!.send('click', { detail: 1 });
  page.byId('svg').send('click', { detail: 1 });
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'J', preview: true }, { type: 'open', id: 'l3', preview: true }]);
  page.posted.length = 0;
  const title = page.box('P').querySelector('.node-title')!;
  title.send('click', { detail: 1 });
  title.send('click', { detail: 2 });
  title.send('dblclick', { detail: 2 });
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'P', preview: true }, { type: 'open', id: 'P', preview: false }]);
});

test('graph view: a drag pans and opens nothing; a press that hardly moves is a click', async () => {
  const page = await drawn();
  const before = page.transform();
  page.posted.length = 0;
  const title = page.box('J').querySelector('.node-title')!;
  const press = (dx: number): void => {
    title.send('pointerdown', { clientX: 100, clientY: 100 });
    title.send('mousedown', { detail: 1 });
    title.send('pointermove', { clientX: 100 + dx, clientY: 100 });
    title.send('pointerup', { clientX: 100 + dx, clientY: 100 });
    title.send('click', { detail: 1 });
  };
  press(40);
  assert.deepEqual(plain(page.posted), []);
  assert.notEqual(page.transform(), before);
  press(2);
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'J', preview: true }]);
});

test('graph view: the keys move between boxes, show, open, zoom and fit', async () => {
  const page = await drawn();
  page.posted.length = 0;
  // the first arrow goes to the semantics node
  assert.ok(page.key('ArrowDown'));
  assert.equal(page.focused(), 'semantics');
  page.key('ArrowDown');
  assert.equal(page.focused(), 'J');
  page.key('ArrowDown');
  assert.ok(['P', 'X'].includes(page.focused()!));
  page.key('ArrowLeft');
  assert.equal(page.focused(), 'P');
  page.key(' ');
  page.key('Enter');
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'P', preview: true }, { type: 'open', id: 'P', preview: false }]);
  const fitted = page.transform();
  page.key('+');
  assert.notEqual(page.transform(), fitted);
  page.key('0');
  assert.equal(page.transform(), fitted);
  // the shortcuts of VS Code and other keys stay with it
  assert.equal(page.key('ArrowDown', { ctrlKey: true }), false);
  assert.equal(page.key('x'), false);
});

test('graph view: marks the part at the cursor, starts the keys there, and pans to it only when it is outside', async () => {
  const page = await drawn();
  const before = page.transform();
  await page.send({ type: 'current', id: 'P' });
  assert.equal(page.box('P').getAttribute('aria-current'), 'true');
  assert.ok(page.box('P').classList.contains('current'));
  assert.equal(page.transform(), before);
  page.key('ArrowUp');
  assert.equal(page.focused(), 'P');
  await page.send({ type: 'current', id: 'J' });
  assert.equal(page.byId('nodes').querySelectorAll('.current').length, 1);

  // zoomed in on the top left corner, the data source is outside
  for (let i = 0; i < 12; i++) page.byId('canvas').send('wheel', { deltaY: -200, clientX: 0, clientY: 0 });
  const zoomed = page.transform();
  await page.send({ type: 'current', id: 'S' });
  assert.notEqual(page.transform(), zoomed);

  await page.send({ type: 'current' });
  assert.equal(page.byId('nodes').querySelectorAll('.current').length, 0);
  assert.equal(page.box('S').getAttribute('aria-current'), null);
});

test('graph view: an update keeps the mark and the focus, and fits the graph until the user moves it', async () => {
  const page = await drawn();
  await page.send({ type: 'current', id: 'P' });
  page.key('ArrowUp');
  const fitted = page.transform();
  page.resize(400, 300);
  assert.notEqual(page.transform(), fitted, 'a smaller panel fits the graph again');
  page.resize(800, 600);
  await page.send(MESSAGE);
  assert.equal(page.transform(), fitted);
  assert.equal(page.focused(), 'P');
  assert.ok(page.box('P').classList.contains('current'));

  page.byId('zoom-in').send('click');
  const zoomed = page.transform();
  await page.send(MESSAGE);
  page.resize(500, 400);
  assert.equal(page.transform(), zoomed);
  page.resize(800, 600);
  page.byId('fit').send('click');
  assert.equal(page.transform(), fitted);
});

test('graph view: a page that is shown again has the view the user left', async () => {
  const page = await openPage({ state: { file: 1, view: { x: 7, y: 8, k: 2 }, moved: true } });
  await page.send(MESSAGE);
  assert.equal(page.transform(), 'translate(7,8) scale(2)');
});

test('graph view: another file starts afresh, in the same page and in one that is shown again', async () => {
  const page = await drawn({ details: DETAILS });
  const fitted = page.transform();
  /** Zooms, selects a part and follows a column up, in the file that shows. */
  const use = async (p: Page): Promise<void> => {
    p.byId('zoom-in').send('click');
    await p.send({ type: 'current', id: 'J' });
    click(entry(p, 'J/C'));
    p.byId('lineage-up').send('click');
    assert.notEqual(p.transform(), fitted);
    assert.equal(allTexts(p.byId('details'))[0], 'J');
    assert.equal(p.byId('lineage').hidden, false);
  };
  const fresh = (p: Page): void => {
    assert.equal(p.transform(), fitted);
    assert.equal(allTexts(p.byId('details'))[0], 'semantics');
    assert.equal(p.byId('lineage').hidden, true);
    assert.deepEqual([classed(p, 'traced'), classed(p, 'current')], [[], []]);
  };
  await use(page);
  const left = page.state();
  await page.send({ ...MESSAGE, details: DETAILS, file: 2 });
  fresh(page);
  // the cursor can be in the part of the same name
  await page.send({ type: 'current', id: 'J' });
  assert.deepEqual(classed(page, 'current'), ['J']);
  assert.equal(allTexts(page.byId('details'))[0], 'J');
  click(entry(page, 'J/C'));
  assert.equal(page.byId('lineage-title').textContent, 'Uses of C', 'the direction is a choice for the panel');

  const again = await openPage({ state: left });
  await again.send({ ...MESSAGE, details: DETAILS, file: 2 });
  fresh(again);
});

test('graph view: the focus of a box goes to the graph when another file shows', async () => {
  const page = await drawn();
  page.box('P').focus();
  await page.send(MESSAGE);
  assert.equal(page.focused(), 'P', 'an update keeps it');
  await page.send({ ...MESSAGE, file: 2 });
  assert.equal(page.focused(), null);
  // the arrow keys start at the semantics node again
  page.key('ArrowDown');
  assert.equal(page.focused(), 'semantics');
});

test('graph view: the last graph before an XML error is faded, with the reason in the status line', async () => {
  const page = await drawn({ stale: true, note: 'XML error in line 4: this is the last graph before it' });
  assert.ok(page.byId('svg').classList.contains('stale'));
  assert.equal(page.byId('status').textContent, 'XML error in line 4: this is the last graph before it \u00b7 2 nodes, 1 data source');
  await page.send(MESSAGE);
  assert.equal(page.byId('svg').classList.contains('stale'), false);
  await page.send({ type: 'graph', file: 1, graph: { parts: [], lines: [] }, details: { parts: {}, columns: {} }, findings: {}, stale: false, note: 'Nothing to show' });
  assert.equal(page.byId('nodes').children.length, 0);
  assert.equal(page.byId('status').textContent, 'Nothing to show');
});

test('graph view: says so when the layout script did not load', async () => {
  const page = await openPage({ bundle: false });
  await page.send(MESSAGE);
  assert.equal(page.byId('status').textContent, 'The layout script did not load.');
});

// ---------------------------------------------------------------------------
// the details panel and the lineage (§9, §10)
// ---------------------------------------------------------------------------

const range = { start: 0, end: 1 };
/** `J.X` reads `P.X`, which reads `S.K` and ends once without a source; `J.C` is calculated from `J.X`. */
const DETAILS: GraphMessage['details'] = {
  parts: {
    S: [{ title: 'Columns that the view reads', entries: [{ id: 'S/K', label: 'K', detail: 'read by P', ...range }] }],
    P: [
      { title: 'Filter', entries: [{ id: 'P/filter', label: '', code: '"X" > 0', ...range }] },
      { title: 'Columns', entries: [{ id: 'P/X', label: 'X', problem: 'no mapping\nno expression', ...range }] },
      { title: 'Input S', note: '1 column has no mapping: the same name in the input', entries: [] },
    ],
    J: [{ title: 'Columns', entries: [{ id: 'J/X', label: 'X', ...range }, { id: 'J/C', label: 'C', detail: 'calculated', code: '"X" + 1', ...range }] }],
    X: [],
    semantics: [{ title: 'Attributes', entries: [{ id: 'semantics/A', label: 'A', detail: 'from C', ...range }] }],
  },
  columns: {
    'S/K': { part: 'S', name: 'K', reads: [], ends: [], uses: [] },
    'P/X': { part: 'P', name: 'X', reads: [{ column: 'S/K', lines: ['l1'] }], ends: [{ text: 'no mapping', problem: true, lines: [] }], uses: [] },
    'J/X': { part: 'J', name: 'X', reads: [{ column: 'P/X', lines: ['l2'] }], ends: [], uses: [] },
    'J/C': { part: 'J', name: 'C', code: '"X" + 1', reads: [{ column: 'J/X', lines: [] }], ends: [{ text: "'v' for the input X", lines: [] }], uses: [] },
    'semantics/A': { part: 'semantics', name: 'A', reads: [{ column: 'J/C', lines: ['l4'] }], ends: [], uses: [] },
  },
};
/** The texts of an element and of what is in it, from the top down. */
const allTexts = (e: FakeElement): string[] => [e, ...e.querySelectorAll('*')].map((x) => x.textContent).filter(Boolean);
const entry = (page: Page, id: string, within = 'details'): FakeElement => page.byId(within).querySelector(`[data-entry="${id}"]`)!;
const click = (e: FakeElement): void => {
  e.focus();
  e.send('click', { detail: 1 });
};
const classed = (page: Page, cls: string): string[] =>
  [...page.byId('nodes').children, ...page.byId('edges').children].filter((e) => e.classList.contains(cls)).map((e) => (e.getAttribute('data-id') ?? e.getAttribute('data-line'))!);

test('details panel: starts with the semantics node and shows the part that is clicked, or that the cursor is in', async () => {
  const page = await drawn({ details: DETAILS });
  const panel = page.byId('details');
  assert.deepEqual(allTexts(panel), ['semantics', 'output', 'Attributes (1)', 'A', 'from C']);
  page.box('P').querySelector('.node-title')!.send('click', { detail: 1 });
  assert.deepEqual(allTexts(panel), [
    'P', 'projection', 'Filter (1)', '"X" > 0', 'Columns (1)', '!', 'X', 'no mapping', 'no expression', 'Input S', '1 column has no mapping: the same name in the input',
  ]);
  assert.equal(entry(page, 'P/X').getAttribute('aria-label'), 'X, warning: no mapping, warning: no expression');
  await page.send({ type: 'current', id: 'J' });
  assert.equal(allTexts(panel)[0], 'J');
  // a cursor outside every part, and one in a part that the graph does not have, change nothing
  await page.send({ type: 'current' });
  await page.send({ type: 'current', id: 'NEW' });
  assert.equal(allTexts(panel)[0], 'J');
  page.box('X').querySelector('.node-title')!.send('click', { detail: 1 });
  assert.deepEqual(allTexts(panel), ['X', 'not in the file', 'The file states nothing more about it.']);
});

test('details panel: a click on an entry shows its element, a double-click goes there, whatever is below the second click', async () => {
  const page = await drawn({ details: DETAILS });
  page.box('P').querySelector('.node-title')!.send('click', { detail: 1 });
  page.posted.length = 0;
  click(entry(page, 'P/filter'));
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'P/filter', preview: true }]);
  assert.equal(page.byId('lineage').hidden, true, 'a filter has no lineage');
  page.posted.length = 0;
  entry(page, 'P/X').send('click', { detail: 1 });
  entry(page, 'P/filter').send('click', { detail: 2 });
  entry(page, 'P/filter').send('dblclick', { detail: 2 });
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'P/X', preview: true }, { type: 'open', id: 'P/X', preview: false }]);
  // a click between the entries is none
  page.posted.length = 0;
  page.byId('details').send('click', { detail: 1 });
  page.byId('details').send('dblclick', { detail: 2 });
  assert.deepEqual(plain(page.posted), []);
});

test('lineage: a column shows its path in the graph and in the panel', async () => {
  const page = await drawn({ details: DETAILS });
  assert.deepEqual([classed(page, 'traced'), page.byId('svg').classList.contains('tracing')], [[], false]);
  click(entry(page, 'semantics/A'));
  assert.deepEqual(classed(page, 'traced'), ['S', 'P', 'J', 'semantics', 'l1', 'l2', 'l4']);
  assert.ok(page.byId('svg').classList.contains('tracing'));
  // the columns take the place of the detail; a box beside the path keeps its own
  assert.deepEqual(textsOf(page.box('J')), ['J', 'C, X']);
  assert.deepEqual(textsOf(page.box('X')), ['X', 'not in the file']);
  assert.match(page.box('J').getAttribute('aria-label')!, /, Lineage of A: C, X$/);
  assert.match(tooltipOf(page.box('J')), /\nLineage of A: C, X$/);

  assert.equal(page.byId('lineage').hidden, false);
  assert.equal(page.byId('lineage-title').textContent, 'Lineage of A');
  assert.equal(page.byId('lineage-summary').textContent, 'From 1 column of 1 data source');
  assert.deepEqual(allTexts(page.byId('lineage-path')), ['semantics', 'A', 'J', 'C', '"X" + 1', "'v' for the input X", 'X', 'P', 'X', '! no mapping', 'S', 'K']);
  assert.equal(entry(page, 'semantics/A').getAttribute('aria-current'), 'true');

  // an entry of the lineage shows its element, and the lineage stays when the details follow
  page.posted.length = 0;
  click(entry(page, 'P/X', 'lineage'));
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'P/X', preview: true }]);
  await page.send({ type: 'current', id: 'P' });
  assert.equal(allTexts(page.byId('details'))[0], 'P');
  assert.ok(entry(page, 'P/X').classList.contains('traced'));
  assert.equal(page.byId('lineage-title').textContent, 'Lineage of A');

  page.byId('lineage-close').send('click');
  assert.equal(page.byId('lineage').hidden, true);
  assert.deepEqual(classed(page, 'traced'), []);
  assert.deepEqual(textsOf(page.box('J')), ['J', 'join']);
});

test('lineage: a column without a source, whose path comes back to itself, says so', async () => {
  const page = await drawn({ details: DETAILS });
  const columns = { ...DETAILS.columns, 'semantics/A': { part: 'semantics', name: 'A', reads: [{ column: 'semantics/A', lines: [] }], ends: [], uses: [] } };
  await page.send({ ...MESSAGE, details: { ...DETAILS, columns } });
  await page.send({ type: 'current', id: 'semantics' });
  click(entry(page, 'semantics/A'));
  assert.equal(page.byId('lineage-summary').textContent, 'From no column of a data source');
  assert.equal(allTexts(page.byId('lineage-path')).at(-1), '! The path comes back to itself.');
});

test('lineage: a column that the object of its data source does not have is an end, and not counted', async () => {
  const none = 'Table "app::S" has no column "K"';
  const missing: GraphMessage['details']['columns'] = { ...DETAILS.columns, 'S/K': { part: 'S', name: 'K', reads: [], ends: [{ text: none, problem: true, lines: [] }], uses: [] } };
  const page = await drawn({ details: { ...DETAILS, columns: missing } });
  click(entry(page, 'semantics/A'));
  assert.equal(page.byId('lineage-summary').textContent, 'From no column of a data source');
  assert.deepEqual(allTexts(page.byId('lineage-path')).slice(-3), ['S', 'K', `! ${none}`]);
  assert.ok(classed(page, 'traced').includes('S'), 'the path still leads to the data source');
  // beside a column that the object has
  const columns = { ...missing, 'S/L': { part: 'S', name: 'L', reads: [], ends: [], uses: [] }, 'P/X': { ...missing['P/X'], reads: ['S/K', 'S/L'].map((column) => ({ column, lines: ['l1'] })) } };
  await page.send({ ...MESSAGE, details: { ...DETAILS, columns } });
  assert.equal(page.byId('lineage-summary').textContent, 'From 1 column of 1 data source');
});

test('lineage up: a column of a data source shows what is made from it, without the switch', async () => {
  const page = await drawn({ details: DETAILS });
  await page.send({ type: 'current', id: 'S' });
  page.posted.length = 0;
  click(entry(page, 'S/K'));
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'S/K', preview: true }]);
  assert.deepEqual(classed(page, 'traced'), ['S', 'P', 'J', 'semantics', 'l1', 'l2', 'l4']);
  assert.equal(page.byId('lineage-title').textContent, 'Uses of K');
  assert.equal(page.byId('lineage-summary').textContent, '1 of 1 output column is made from it');
  assert.deepEqual(allTexts(page.byId('lineage-path')), ['S', 'K', 'P', 'X', 'J', 'X', 'C', '"X" + 1', 'semantics', 'A'], 'the ends of the way down are not in it');
  assert.equal(page.byId('lineage-directions').hidden, true);
  assert.match(page.box('J').getAttribute('aria-label')!, /, Uses of K: X, C$/);
  // the next column of a node goes down again
  await page.send({ type: 'current', id: 'J' });
  click(entry(page, 'J/X'));
  assert.equal(page.byId('lineage-title').textContent, 'Lineage of X');
  assert.equal(page.byId('lineage-directions').hidden, false);
});

test('lineage up: the buttons switch the direction, which stays for the next column and a page that is shown again', async () => {
  const page = await drawn({ details: DETAILS });
  const pressed = (p: Page): (string | null)[] => ['lineage-down', 'lineage-up'].map((id) => p.byId(id).getAttribute('aria-pressed'));
  await page.send({ type: 'current', id: 'P' });
  click(entry(page, 'P/X'));
  assert.deepEqual([classed(page, 'traced'), pressed(page)], [['S', 'P', 'l1'], ['true', 'false']]);
  page.posted.length = 0;
  page.byId('lineage-up').send('click');
  assert.deepEqual([classed(page, 'traced'), pressed(page)], [['P', 'J', 'semantics', 'l2', 'l4'], ['false', 'true']]);
  assert.equal(page.byId('lineage-title').textContent, 'Uses of X');
  assert.equal(entry(page, 'P/X').getAttribute('aria-current'), 'true');
  assert.deepEqual(plain(page.posted), [], 'the text editor stays where it is');

  await page.send({ type: 'current', id: 'J' });
  click(entry(page, 'J/C'));
  assert.equal(page.byId('lineage-title').textContent, 'Uses of C');
  await page.send({ ...MESSAGE, details: DETAILS });
  assert.deepEqual(classed(page, 'traced'), ['J', 'semantics', 'l4'], 'an update keeps the direction');
  const again = await openPage({ state: page.state() });
  await again.send({ ...MESSAGE, details: DETAILS });
  assert.deepEqual([again.byId('lineage-title').textContent, pressed(again)], ['Uses of C', ['false', 'true']]);
  again.byId('lineage-down').send('click');
  assert.deepEqual([classed(again, 'traced'), pressed(again)], [['S', 'P', 'J', 'l1', 'l2'], ['true', 'false']]);
});

test('lineage up: says how many output columns are made from a column, and what else uses it', async () => {
  const use = (id: string, label: string, lines: readonly string[] = []) => ({ id, label, lines, ...range });
  const columns: GraphMessage['details']['columns'] = {
    ...DETAILS.columns,
    'S/STATUS': { part: 'S', name: 'STATUS', reads: [], ends: [], uses: [{ ...use('S/STATUS/use', 'Filter', ['l1']), detail: 'in P', code: '"STATUS" = 1' }] },
    'S/K': { ...DETAILS.columns['S/K'], uses: [use('S/K/use', 'Filter', ['l1'])] },
    'P/X': { ...DETAILS.columns['P/X'], uses: [use('P/X/use', 'Join column'), use('P/X/use2', 'Filter')] },
    'semantics/B': { part: 'semantics', name: 'B', reads: [{ column: 'semantics/A', lines: [] }], ends: [], uses: [] },
    'semantics/D': { part: 'semantics', name: 'D', reads: [{ column: 'semantics/A', lines: [] }], ends: [], uses: [] },
  };
  const parts = {
    ...DETAILS.parts,
    S: [{ title: 'Columns that the view reads', entries: ['K', 'STATUS'].map((label) => ({ id: `S/${label}`, label, ...range })) }],
    semantics: [{ title: 'Attributes', entries: ['A', 'B', 'D'].map((label) => ({ id: `semantics/${label}`, label, ...range })) }],
  };
  const page = await drawn({ details: { parts, columns } });
  const summary = (): string => page.byId('lineage-summary').textContent;
  await page.send({ type: 'current', id: 'S' });
  click(entry(page, 'S/K'));
  assert.equal(summary(), '3 of 3 output columns are made from it \u00b7 3 other uses');
  // a column that only a filter uses does not look unused, and the way to the filter is marked
  click(entry(page, 'S/STATUS'));
  assert.equal(summary(), 'No output column is made from it \u00b7 1 other use');
  assert.deepEqual(allTexts(page.byId('lineage-path')), ['S', 'STATUS', 'Filter', 'in P', '"STATUS" = 1']);
  assert.deepEqual(classed(page, 'traced'), ['S', 'P', 'l1']);
  assert.deepEqual(textsOf(page.box('P')), ['P', 'projection'], 'no column of it is on the path');
  // a use is an entry of its own
  page.posted.length = 0;
  click(entry(page, 'S/STATUS/use', 'lineage'));
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'S/STATUS/use', preview: true }]);
  assert.equal(page.byId('lineage-title').textContent, 'Uses of STATUS');
  page.key('ArrowUp');
  assert.equal(page.focusedEntry(), 'S/STATUS');

  await page.send({ type: 'current', id: 'semantics' });
  click(entry(page, 'semantics/A'));
  page.byId('lineage-up').send('click');
  assert.equal(summary(), '2 other output columns are made from it');
  click(entry(page, 'semantics/B'));
  assert.equal(summary(), 'No other output column is made from it');
  // the way down has no other uses
  await page.send({ type: 'current', id: 'P' });
  click(entry(page, 'P/X'));
  page.byId('lineage-down').send('click');
  assert.deepEqual(allTexts(page.byId('lineage-path')), ['P', 'X', '! no mapping', 'S', 'K']);
});

test('details panel: an update keeps the part, the lineage and the focus until they are gone', async () => {
  const page = await drawn({ details: DETAILS });
  await page.send({ type: 'current', id: 'J' });
  click(entry(page, 'J/C'));
  await page.send({ ...MESSAGE, details: DETAILS });
  assert.equal(allTexts(page.byId('details'))[0], 'J');
  assert.equal(page.byId('lineage-title').textContent, 'Lineage of C');
  assert.deepEqual(classed(page, 'traced'), ['S', 'P', 'J', 'l1', 'l2']);
  assert.equal(page.focusedEntry(), 'J/C');

  const { 'J/C': _, 'semantics/A': __, ...columns } = DETAILS.columns;
  await page.send({ ...MESSAGE, details: { parts: { ...DETAILS.parts, J: [] }, columns } });
  assert.equal(page.byId('lineage').hidden, true);
  assert.deepEqual(classed(page, 'traced'), []);
  await page.send({ ...MESSAGE, stale: true, graph: { ...MESSAGE.graph, parts: MESSAGE.graph.parts.filter((p) => p.id !== 'J'), lines: [] }, details: DETAILS });
  assert.equal(allTexts(page.byId('details'))[0], 'semantics');
  assert.ok(page.byId('side').classList.contains('stale'));
});

test('details panel: the keys go into it, through its entries, and back to the box', async () => {
  const page = await drawn({ details: DETAILS });
  page.key('ArrowDown');
  page.key('ArrowDown');
  assert.equal(page.focused(), 'J');
  assert.ok(page.key('d'));
  assert.equal(page.focusedEntry(), 'J/X');
  assert.ok(page.key('ArrowDown'));
  assert.equal(page.focusedEntry(), 'J/C');
  page.key('ArrowDown');
  assert.equal(page.focusedEntry(), 'J/C', 'the last entry');
  // one entry is a stop of the Tab key
  const stops = (): string[] => page.byId('side').querySelectorAll('.entry').filter((e) => e.getAttribute('tabindex') === '0').map((e) => e.getAttribute('data-entry')!);
  assert.deepEqual(stops(), ['J/C']);
  page.posted.length = 0;
  page.key(' ');
  page.key('Enter');
  assert.deepEqual(plain(page.posted), [{ type: 'open', id: 'J/C', preview: true }, { type: 'open', id: 'J/C', preview: false }]);
  page.key('End');
  assert.equal(page.focusedEntry(), 'S/K', 'on into the lineage');
  page.key('Home');
  assert.equal(page.focusedEntry(), 'J/X');
  assert.equal(page.key('ArrowDown', { ctrlKey: true }), false);

  // the lineage closes first, also when it has the focus
  page.key('End');
  page.key('Escape');
  assert.equal(page.byId('lineage').hidden, true);
  assert.equal(page.focusedEntry(), 'J/X');
  page.key('Escape');
  assert.equal(page.focused(), 'J');
  // from a box, Escape closes a lineage too
  page.key('d');
  page.key(' ');
  page.box('P').focus();
  page.key('Escape');
  assert.equal(page.byId('lineage').hidden, true);
  assert.equal(page.focused(), 'P');
});

test('details panel: can be hidden, and a page that is shown again has the part, the lineage and the hidden panel', async () => {
  const page = await drawn({ details: DETAILS });
  assert.equal(page.byId('side').hidden, false);
  await page.send({ type: 'current', id: 'J' });
  click(entry(page, 'J/C'));
  page.byId('toggle-details').send('click');
  assert.equal(page.byId('side').hidden, true);
  assert.equal(page.byId('toggle-details').getAttribute('aria-pressed'), 'false');

  const again = await openPage({ state: page.state() });
  await again.send({ ...MESSAGE, details: DETAILS });
  assert.equal(again.byId('side').hidden, true);
  assert.equal(allTexts(again.byId('details'))[0], 'J');
  assert.equal(again.byId('lineage-title').textContent, 'Lineage of C');
  // the key shows the panel
  again.key('d');
  assert.equal(again.byId('side').hidden, false);
  assert.equal(again.focusedEntry(), 'J/X');
});
