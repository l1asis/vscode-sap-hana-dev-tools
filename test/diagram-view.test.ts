/**
 * The compiled webview script of the database diagram, on a small stand-in for its page: what a press, a drag, a
 * cancelled pointer and Select All do, when Auto Layout is disabled, and when column rows and line patterns are drawn. Spec:
 * docs/specs/diagnostics/database-diagram.md §4.3, §4.4, §4.6, §5.1, docs/specs/diagnostics/database-diagram-file.md §4.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import type { DiagramArrangement, DiagramEdit, FromWebview, ToWebview } from '../src/diagram/protocol';
import { anchoredView, boxFrames, columnPort, pickBoxes, type LayoutInput, type LayoutResult } from '../src/diagram/layout';
import { corners as cornersOf, fittedView, legsPath, nearestBox, zoomedView } from '../src/diagram/drawing';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement, type FakeEvent } from './helpers/fake-page';

const SCRIPT = path.join(REPO_ROOT, 'out/src/diagram/webview/diagram-view.js');

/** A layout worker that answers when the test says so. */
class FakeWorker {
  static layout: (input: LayoutInput) => LayoutResult;
  static waiting: { worker: FakeWorker; input: LayoutInput }[] = [];
  static terminated = 0;
  onmessage: ((e: { data: unknown }) => void) | undefined;
  postMessage(input: LayoutInput): void {
    FakeWorker.waiting.push({ worker: this, input });
  }
  terminate(): void {
    FakeWorker.terminated++;
    FakeWorker.waiting = FakeWorker.waiting.filter((w) => w.worker !== this);
  }
  /** Answers the oldest request: with its layout, or with an error. */
  static answer(error?: string): void {
    const { worker, input } = FakeWorker.waiting.shift()!;
    worker.onmessage?.({ data: error === undefined ? FakeWorker.layout(input) : { seq: input.seq, error } });
  }
}

type DiagramMessage = Extract<ToWebview, { type: 'diagram' }>;

/** What the script exported last, as its serializer got it. */
let serialized: FakeElement | undefined;

/** Three boxes, `A` alone in group `G`, drawn by the script; the view starts at 0, 0 at 100 %. */
async function openPage(worker?: typeof FakeWorker): Promise<{
  byId: (id: string) => FakeElement;
  /** The document, between the canvas and the window. */
  document: FakeElement & { activeElement: FakeElement | null };
  /** How many key presses reached the window, where VS Code listens. */
  keysAtWindow: () => number;
  box: (id: string) => FakeElement;
  group: () => FakeElement;
  edits: () => DiagramEdit[];
  cleared: () => number;
  /** Sends the diagram again, arranged as the extension has it after an edit, an undo or a redo. */
  arrange: (change: Partial<DiagramArrangement>) => void;
  /** Everything the script posted. */
  posted: FromWebview[];
  /** Sends a message of the extension. */
  send: (m: ToWebview) => void;
  message: DiagramMessage;
  /** Gives the panel another size. */
  resize: (width: number, height: number) => void;
  /** Runs what waits for a time to pass. */
  elapse: () => void;
  /** The checkbox of an object or relation kind. */
  checkbox: (value: string) => FakeElement;
}> {
  const elements = new Map<string, FakeElement>();
  const byId = (id: string): FakeElement => {
    let e = elements.get(id);
    if (!e) {
      elements.set(id, (e = new FakeElement()));
      // the words of a button, which the script changes
      e.appendChild(new FakeElement()).setAttribute('class', 'label');
    }
    return e;
  };
  for (const [id, parent] of [['svg', 'canvas'], ['viewport', 'svg'], ['groups', 'viewport'], ['edges', 'viewport'], ['nodes', 'viewport']]) {
    byId(id).replaceChildren();
    byId(id).setAttribute('id', id);
    byId(parent).appendChild(byId(id));
  }
  const corners: Record<string, { x: number; y: number }> = { A: { x: 0, y: 0 }, B: { x: 300, y: 0 }, C: { x: 0, y: 200 } };
  const layout = (input: LayoutInput): LayoutResult => ({
    seq: input.seq, left: 0, top: 0, width: 600, height: 400,
    edges: Object.fromEntries(input.edges.map((e) => [e.id, { points: [{ x: 200, y: 20 }, { x: 300, y: 20 }] }])),
    groups: { G: { x: -10, y: -30, width: 200, height: 120 } },
    nodes: Object.fromEntries(input.nodes.map((n) => [n.id, { x: (input.positions?.[n.id]?.x ?? corners[n.id]?.x ?? 300) + n.width / 2, y: (input.positions?.[n.id]?.y ?? corners[n.id]?.y ?? 200) + n.height / 2 }])),
  });
  const posted: FromWebview[] = [];
  let cleared = 0;
  let resized: () => void = () => undefined;
  const page = new FakeElement();
  let keysAtWindow = 0;
  const document = Object.assign(new FakeElement(), {
    body: new FakeElement(),
    activeElement: null as FakeElement | null,
    getElementById: byId,
    createElement: () => new FakeElement(),
    createElementNS: (_: string, tag: string) => new FakeElement(tag),
  });
  // some checkboxes of the toolbar, each in its label
  const checkboxes = [['kinds', 'table'], ['kinds', 'routine'], ['relations', 'foreign-key'], ['relations', 'reads']].map(([container, value]) => {
    const input = new FakeElement('INPUT');
    input.value = value;
    new FakeElement('LABEL').appendChild(input);
    return { container, input };
  });
  document.querySelectorAll = (selector) =>
    checkboxes
      .filter((c) => selector.includes(`#${c.container} input`) && (!selector.includes('.code') || c.input.value === 'reads'))
      .map((c) => c.input);
  const timers = new Map<number, () => void>();
  let timer = 0;
  document.parent = page;
  byId('canvas').parent = document;
  const context: Record<string, unknown> = {
    exports: {},
    databaseDiagramLayout: { layout, boxFrames, pickBoxes, anchoredView, columnPort, corners: cornersOf, legsPath, fittedView, zoomedView, nearestBox },
    acquireVsCodeApi: () => ({
      postMessage: (m: FromWebview) => posted.push(m),
      getState: () => ({ view: { x: 0, y: 0, k: 1 } }),
      setState: () => undefined,
    }),
    // no worker: the script lays the diagram out on the page
    fetch: () => (worker ? Promise.resolve({ text: () => Promise.resolve('') }) : Promise.reject(new Error('offline'))),
    ...(worker ? { Worker: worker, Blob, URL: { createObjectURL: () => 'blob:layout' } } : {}),
    // the pattern of the lines, which the style sheet drops at a small zoom
    getComputedStyle: (e: FakeElement) => ({
      fontStyle: '', fontWeight: '', fontSize: '', fontFamily: '', backgroundColor: 'black',
      getPropertyValue: (p: string) => (p === 'opacity' ? '1' : p === 'stroke-dasharray' && e.matches('.edge-line') && !byId('svg').matches('.far') ? '9 3 2 3' : 'none'),
    }),
    ResizeObserver: class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe(): void {}
    },
    XMLSerializer: class {
      serializeToString(e: FakeElement): string {
        serialized = e;
        return '<svg/>';
      }
    },
    CSS: { escape: (s: string) => s },
    document,
    window: Object.assign(page, {
      getSelection: () => ({ removeAllRanges: () => void cleared++ }),
      setTimeout: (run: () => void) => (timers.set(++timer, run), timer),
      clearTimeout: (n: number) => void timers.delete(n),
    }),
  };
  byId('auto-layout').title = 'Lay out again';
  vm.runInNewContext(fs.readFileSync(SCRIPT, 'utf8'), context, { filename: SCRIPT });
  page.addEventListener('keydown', () => void keysAtWindow++);
  const message: Extract<ToWebview, { type: 'diagram' }> = {
    type: 'diagram',
    diagram: {
      nodes: ['A', 'B', 'C'].map((id) => ({ id, kind: 'table', label: id, fullName: id, detail: 'Table', columns: [], columnsComplete: true, title: id, hidden: 0 })),
      edges: [],
    },
    filter: { folder: '', name: '', kinds: ['table'], relations: [] },
    folders: [],
    focus: false,
    expanded: false,
    view: { keep: true },
    style: { lines: 'stepped', cardinality: 'symbols', lineEnds: 'box' },
    arrangement: { positions: corners, columns: {}, groups: [{ name: 'G', members: ['A'] }], hidden: 0, missing: [], missingCount: 0 },
    mode: 'file',
    readOnly: false,
  };
  if (worker) worker.layout = layout;
  page.send('message', { data: message });
  for (let i = 0; worker && worker.waiting.length === 0 && i < 100; i++) await new Promise((r) => setImmediate(r));
  worker?.answer();
  for (let i = 0; i < 100 && byId('nodes').children.length === 0; i++) await new Promise((r) => setImmediate(r));
  assert.equal(byId('nodes').children.length, 3, 'the diagram is drawn');
  return {
    byId,
    document,
    keysAtWindow: () => keysAtWindow,
    box: (id) => byId('nodes').querySelector(`[data-id="${id}"]`)!,
    group: () => byId('groups').querySelector('.diagram-group')!,
    edits: () => posted.flatMap((m) => (m.type === 'edit' ? [m.edit] : [])),
    cleared: () => cleared,
    posted,
    send: (m) => void page.send('message', { data: m }),
    message,
    resize: (width, height) => {
      Object.assign(byId('canvas'), { clientWidth: width, clientHeight: height });
      resized();
    },
    elapse: () => {
      const waiting = [...timers.values()];
      timers.clear();
      for (const run of waiting) run();
    },
    checkbox: (value) => checkboxes.find((c) => c.input.value === value)!.input,
    arrange: (change) => void page.send('message', { data: { ...message, arrangement: { ...message.arrangement, ...change } } }),
  };
}

/** The values of the script's own realm as plain ones of this realm, which `deepEqual` compares. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

test('text selection: a press of the main button clears it, and the drag of selected text is cancelled', async () => {
  const { byId, cleared } = await openPage();
  byId('canvas').send('pointerdown', { button: 2 });
  assert.equal(cleared(), 0, 'the secondary button keeps it');
  byId('canvas').send('pointerdown');
  assert.equal(cleared(), 1);
  assert.equal(byId('canvas').send('dragstart').defaultPrevented, true);
});

test('text selection: Ctrl/Cmd+A on the diagram never selects text, and selects the boxes in Arrange mode alone', async () => {
  const { byId, keysAtWindow } = await openPage();
  const canvas = byId('canvas');
  const selected = (): number => byId('nodes').querySelectorAll('.selected').length;
  for (const mod of ['ctrlKey', 'metaKey']) {
    assert.equal(canvas.send('keydown', { key: 'a', [mod]: true }).defaultPrevented, true, `View, ${mod}`);
    assert.equal(selected(), 0);
  }
  assert.equal(keysAtWindow(), 0, 'VS Code does not get it');
  assert.equal(canvas.send('keydown', { key: 'a' }).defaultPrevented, false, 'the letter alone');
  assert.equal(canvas.send('keydown', { key: 'a', ctrlKey: true, altKey: true }).defaultPrevented, false, 'another shortcut');
  assert.equal(keysAtWindow(), 2, 'VS Code gets other keys');
  byId('mode-arrange').send('click');
  assert.equal(canvas.send('keydown', { key: 'a', ctrlKey: true }).defaultPrevented, true, 'Arrange');
  assert.equal(selected(), 3);
  canvas.send('keydown', { key: 'Escape' });
  assert.equal(selected(), 0);
  assert.equal(canvas.send('keydown', { key: 'ф', keyCode: 65, ctrlKey: true }).defaultPrevented, true, 'a layout without Latin letters');
  assert.equal(selected(), 3);
  assert.equal(keysAtWindow(), 3, 'Escape alone');
});

test('text selection: Ctrl/Cmd+A in the toolbar is left to a text field alone', async () => {
  const { document, keysAtWindow } = await openPage();
  const press = (tag: string, type: string): boolean => {
    document.activeElement = Object.assign(new FakeElement(tag), { type });
    return document.send('keydown', { key: 'a', ctrlKey: true }).defaultPrevented;
  };
  for (const [tag, type] of [['BUTTON', 'submit'], ['INPUT', 'checkbox'], ['SELECT', 'select-one']]) assert.equal(press(tag, type), true, type);
  assert.equal(keysAtWindow(), 0);
  for (const type of ['text', 'search']) assert.equal(press('INPUT', type), false, type);
  assert.equal(keysAtWindow(), 2);
});

test('text selection: only the status line and the text fields of the page are selectable', () => {
  const styles = fs.readFileSync(path.join(REPO_ROOT, 'resources/diagram/diagram.css'), 'utf8');
  assert.match(styles, /\nbody \{[^}]*user-select: none;[^}]*\}/);
  assert.match(styles, /\n#status \{[^}]*user-select: text;[^}]*\}/);
  assert.match(styles, /\.toolbar input\[type='text'\],\s*\.toolbar input\[type='search'\] \{[^}]*user-select: text;[^}]*\}/);
});

test('drag: a cancelled pan stays where it got to', async () => {
  const { byId } = await openPage();
  byId('canvas').send('pointerdown', { clientX: 500, clientY: 300 });
  byId('canvas').send('pointermove', { clientX: 540, clientY: 320 });
  byId('canvas').send('pointercancel');
  assert.equal(byId('viewport').getAttribute('transform'), 'translate(40,20) scale(1)');
});

test('drag: a move posts the new corners; a cancelled one posts nothing and puts boxes and group frames back', async () => {
  const { byId, box, group, edits } = await openPage();
  byId('mode-arrange').send('click');
  const press = (end: string, at: { clientX: number; clientY: number }): void => {
    const canvas = byId('canvas');
    canvas.send('pointerdown', { clientX: 20, clientY: 10 }, box('A'));
    canvas.send('pointermove', { clientX: 60, clientY: 40 }, box('A'));
    assert.equal(box('A').getAttribute('transform'), 'translate(40,30)');
    assert.equal(group().getAttribute('transform'), 'translate(40,30)');
    assert.ok(byId('svg').classList.contains('dragging'));
    canvas.send(end, at, box('A'));
  };
  // the browser reports 0, 0 for a cancelled pointer
  press('pointercancel', { clientX: 0, clientY: 0 });
  assert.deepEqual(edits(), []);
  assert.equal(box('A').getAttribute('transform'), 'translate(0,0)');
  assert.equal(group().getAttribute('transform'), null);
  assert.ok(!byId('svg').classList.contains('dragging'));
  press('pointerup', { clientX: 60, clientY: 40 });
  assert.deepEqual(plain(edits()), [{ kind: 'move', positions: { A: { x: 40, y: 30 } } }]);
});

test('Auto Layout: disabled, with the reason as its tooltip, while no box has a position', async () => {
  const { byId, edits, arrange } = await openPage();
  byId('mode-arrange').send('click');
  const button = byId('auto-layout');
  const isOn = (on: boolean, when: string): void => {
    assert.equal(button.disabled, !on, when);
    if (on) assert.equal(button.title, 'Lay out again', when);
    else assert.match(button.title, /^No box has a position/, when);
    const before = edits().length;
    button.send('click');
    assert.deepEqual(plain(edits().slice(before)), on ? [{ kind: 'autoLayout' }] : [], when);
  };
  isOn(true, 'opened with positions');
  arrange({ positions: {} });
  isOn(false, 'nobody arranged it');
  arrange({ positions: { A: { x: 40, y: 30 } } });
  isOn(true, 'a box moved');
  arrange({ positions: {} });
  isOn(false, 'laid out again');
  arrange({ positions: { A: { x: 40, y: 30 } } });
  isOn(true, 'undone');
  arrange({ positions: {}, hidden: 1, missingCount: 1 });
  isOn(false, 'a hidden object and a missing one without a place');
});

test('Auto Layout: enabled when only missing boxes have a position', async () => {
  const { byId, arrange } = await openPage();
  arrange({ positions: {} });
  assert.equal(byId('auto-layout').disabled, true);
  arrange({ positions: {}, missing: [{ id: 'missing:OLD', key: 'OLD', x: 300, y: 200 }], missingCount: 1 });
  assert.equal(byId('auto-layout').disabled, false);
});

const TOO_MANY = '1400 objects match, more than the 300 that a diagram shows (hanasql.diagram.maxNodes). Narrow the diagram with a folder, a name or the object kinds.';

test('limit: the message has Show All and Change the Limit while the diagram is over its limit', async () => {
  const { byId, posted, send, message } = await openPage();
  assert.equal(byId('limit-actions').hidden, true, 'a drawn diagram');
  send({ ...message, diagram: { nodes: [], edges: [], tooMany: { count: 1400, limit: 300 } } });
  assert.equal(byId('limit-actions').hidden, false);
  assert.equal(byId('status').textContent, TOO_MANY);
  assert.equal(byId('show-all').querySelector('.label')!.textContent, 'Show All 1400');
  const before = posted.length;
  byId('show-all').send('click');
  byId('change-limit').send('click');
  assert.deepEqual(plain(posted.slice(before)), [{ type: 'showAll' }, { type: 'changeLimit' }]);
  send(message);
  assert.equal(byId('limit-actions').hidden, true, 'drawn again');
  assert.equal(byId('status').textContent, '3 objects, 0 relations');
  // the index turned off, or a file that cannot be read, leaves no diagram to act on
  send({ ...message, diagram: { nodes: [], edges: [], tooMany: { count: 1400, limit: 300 } } });
  send({ type: 'status', text: 'off', clear: true });
  assert.equal(byId('limit-actions').hidden, true, 'no diagram');
  assert.equal(byId('status').textContent, 'off');
});

/** The message of a diagram of `count` tables. */
const large = (message: DiagramMessage, count: number): DiagramMessage => ({
  ...message,
  diagram: { nodes: Array.from({ length: count }, (_, i) => ({ ...message.diagram.nodes[0], id: `T${i}`, label: `T${i}`, fullName: `T${i}` })), edges: [] },
});
/** Waits until the script has handed the worker a request. */
const requested = async (count = 1): Promise<void> => {
  for (let i = 0; i < 100 && FakeWorker.waiting.length < count; i++) await new Promise((r) => setImmediate(r));
  assert.equal(FakeWorker.waiting.length, count, 'requests of the worker');
};

test('busy: a diagram of more than 1,000 objects shows it until it is drawn, a smaller one does not', async () => {
  const { byId, send, message } = await openPage(FakeWorker);
  const state = (): unknown[] => [!byId('busy').hidden, byId('canvas').getAttribute('aria-busy'), byId('status').textContent];
  send(large(message, 1000));
  assert.deepEqual(state(), [false, 'false', '1000 objects, 0 relations']);
  await requested();
  FakeWorker.answer();
  send(large(message, 1001));
  assert.deepEqual(state(), [true, 'true', 'Laying out 1001 objects…']);
  // a message of the extension waits for the drawing
  send({ type: 'status', text: 'read-only' });
  assert.deepEqual(state(), [true, 'true', 'Laying out 1001 objects…']);
  await requested();
  FakeWorker.answer();
  assert.deepEqual(state(), [false, 'false', 'read-only']);
  assert.equal(byId('nodes').children.length, 1001);
  // a layout that fails ends it too
  send(large(message, 1001));
  await requested();
  FakeWorker.answer('out of room');
  assert.deepEqual(state(), [false, 'false', 'The layout failed: out of room']);
});

test('busy: a newer diagram does not wait for the layout of a large one', async () => {
  const { byId, send, message } = await openPage(FakeWorker);
  const before = FakeWorker.terminated;
  send(large(message, 1001));
  await requested();
  send(message);
  for (let i = 0; i < 100 && FakeWorker.terminated === before; i++) await new Promise((r) => setImmediate(r));
  assert.equal(FakeWorker.terminated, before + 1, 'the running layout stops');
  await requested();
  assert.equal(FakeWorker.waiting[0].input.nodes.length, 3);
  FakeWorker.answer();
  assert.equal(byId('nodes').children.length, 3);
  assert.equal(byId('status').textContent, '3 objects, 0 relations');
  // a small layout is left to end: starting a worker takes longer
  send(message);
  await requested();
  send(message);
  await requested(2);
  assert.equal(FakeWorker.terminated, before + 1);
  FakeWorker.answer();
  FakeWorker.answer();
});

/** The message with columns in every box, `A` a view that reads `B`; the boxes at `positions`. */
const withRows = (message: DiagramMessage, positions: Record<string, { x: number; y: number }> = {}): DiagramMessage => {
  const columns = ['ID', 'NAME'].map((name) => ({ name, type: 'INTEGER', ...(name === 'ID' ? { key: true as const } : {}), notNull: true as const }));
  const edge = { id: 'r', kind: 'view-source', from: 'A', to: 'B', title: 'A reads B', sourceColumns: [], targetColumns: [] };
  return {
    ...message,
    diagram: { nodes: message.diagram.nodes.map((n) => ({ ...n, columns })), edges: [edge as unknown as DiagramMessage['diagram']['edges'][number]] },
    arrangement: { ...message.arrangement, positions: { ...message.arrangement.positions, ...positions } },
  };
};
type Page = Awaited<ReturnType<typeof openPage>>;
/** Sends the message of `withRows` and waits for its drawing, which has a line. */
const drawRows = async (page: Page, positions?: Record<string, { x: number; y: number }>): Promise<void> => {
  page.send(withRows(page.message, positions));
  for (let i = 0; i < 100 && !page.byId('edges').querySelector('.edge'); i++) await new Promise((r) => setImmediate(r));
  assert.ok(page.byId('edges').querySelector('.edge'), 'the line is drawn');
};
/** The boxes that have their column rows. */
const boxesWithRows = ({ box }: Page): string => ['A', 'B', 'C'].filter((id) => box(id).querySelectorAll('.row').length > 0).join('');
/** Zooms to `k` around the top left corner of the panel. */
const zoomTo = ({ byId }: Page, k: number): void => {
  const now = Number(/scale\((.*)\)/.exec(byId('viewport').getAttribute('transform')!)![1]);
  byId('canvas').send('wheel', { deltaY: -Math.log(k / now) / 0.0015 });
};
const panBy = ({ byId }: Page, dx: number, dy: number): void => {
  byId('canvas').send('pointerdown', { clientX: 0, clientY: 0 });
  byId('canvas').send('pointermove', { clientX: dx, clientY: dy });
  byId('canvas').send('pointerup', { clientX: dx, clientY: dy });
};

test('rows: a box has its column rows while it is in or near the panel, at a zoom that makes them readable', async () => {
  const page = await openPage();
  // a panel of 800 by 600: B is 200 pixels right of it, C 4,200 pixels
  await drawRows(page, { B: { x: 1000, y: 0 }, C: { x: 5000, y: 0 } });
  assert.equal(boxesWithRows(page), 'AB', 'in the panel and near it');
  assert.deepEqual(page.box('B').querySelectorAll('.col-name').map((t) => t.textContent), ['ID', 'NAME']);
  assert.ok(page.box('C').querySelector('.node-title'), 'a box without its rows has its header');
  panBy(page, -4500, 0);
  assert.equal(boxesWithRows(page), 'C', 'the far ones lose theirs');
  panBy(page, 4500, 0);
  assert.equal(boxesWithRows(page), 'AB');
  // rows that are drawn stay longer than new ones come: a small pan back and forth draws nothing
  panBy(page, -1000, 0);
  assert.equal(boxesWithRows(page), 'AB');
  panBy(page, 1000, 0);
  zoomTo(page, 0.29);
  assert.equal(boxesWithRows(page), '', 'too small to read');
  zoomTo(page, 0.31);
  assert.equal(boxesWithRows(page), 'AB');
  zoomTo(page, 1);
  page.resize(3600, 600);
  assert.equal(boxesWithRows(page), 'ABC', 'a larger panel');
});

test('rows: the box under the pointer has its rows at every zoom, and a click on one shows its column', async () => {
  const page = await openPage();
  await drawRows(page);
  zoomTo(page, 0.1);
  assert.equal(boxesWithRows(page), '');
  page.byId('canvas').send('pointerover', {}, page.box('B').querySelector('.node-body')!);
  assert.equal(boxesWithRows(page), 'B');
  const row = page.box('B').querySelector('[data-column="NAME"]')!;
  assert.equal(row.children[0].textContent, 'NAME INTEGER, NOT NULL', 'its tooltip');
  page.byId('canvas').send('pointerover', {}, row);
  assert.equal(page.box('B').querySelector('[data-column="NAME"]'), row, 'the same row while the pointer is on the box');
  const before = page.posted.length;
  page.byId('canvas').send('click', { detail: 1 }, row);
  assert.deepEqual(plain(page.posted.slice(before)), [{ type: 'open', id: 'B', column: 'NAME', preview: true }]);
  page.byId('canvas').send('pointerover', {}, page.box('A'));
  assert.equal(boxesWithRows(page), 'A');
  page.byId('canvas').send('pointerleave');
  assert.equal(boxesWithRows(page), '');
});

test('rows: a box that is dragged into the panel from outside gets them', async () => {
  const page = await openPage();
  await drawRows(page, { C: { x: 5000, y: 0 } });
  page.byId('mode-arrange').send('click');
  page.byId('canvas').send('keydown', { key: 'a', ctrlKey: true });
  assert.equal(boxesWithRows(page), 'AB');
  page.byId('canvas').send('pointerdown', { clientX: 700, clientY: 10 }, page.box('A'));
  page.byId('canvas').send('pointermove', { clientX: -4000, clientY: 10 }, page.box('A'));
  assert.equal(boxesWithRows(page), 'C');
  page.byId('canvas').send('pointercancel', {}, page.box('A'));
  assert.equal(boxesWithRows(page), 'AB', 'everything back in its place');
});

test('patterns: the lines are solid below the zoom at which a pattern can be told apart, but not in high contrast', async () => {
  const page = await openPage();
  await drawRows(page);
  const far = (): boolean => page.byId('svg').classList.contains('far');
  assert.equal(far(), false);
  zoomTo(page, 0.29);
  assert.equal(far(), true);
  zoomTo(page, 0.31);
  assert.equal(far(), false, 'the patterns are back');
  const styles = fs.readFileSync(path.join(REPO_ROOT, 'resources/diagram/diagram.css'), 'utf8');
  assert.match(styles, /\nbody:not\(\.vscode-high-contrast, \.vscode-high-contrast-light\) #svg\.far \.edge-line \{\s*stroke-dasharray: none;\s*\}/);
});

test('export: the SVG has every row and pattern, whatever the zoom and pan, and leaves the drawing as it was', async () => {
  const page = await openPage();
  await drawRows(page, { C: { x: 5000, y: 0 } });
  const exported = (): FakeElement => {
    page.byId('export').send('click');
    return serialized!;
  };
  for (const [k, shown] of [[0.1, ''], [1, 'AB']] as const) {
    zoomTo(page, k);
    const svg = exported();
    assert.equal(svg.querySelectorAll('[data-column="NAME"]').length, 3, `rows at ${k}`);
    const patterns = svg.querySelectorAll('*').filter((e) => e.getAttribute('stroke-dasharray') === '9 3 2 3');
    assert.equal(patterns.length, 1, `the pattern of the line at ${k}`);
    assert.equal(boxesWithRows(page), shown, `the drawing at ${k}`);
    assert.equal(page.byId('svg').classList.contains('far'), k < 0.3);
  }
});

/** The message with `A` a procedure with parameters, `B` a library with one member, and lines of the code. */
const withRoutines = (message: DiagramMessage, change: Partial<DiagramArrangement> = {}): DiagramMessage => {
  const nodes = message.diagram.nodes.map((n) => {
    if (n.id === 'A') {
      const columns = [
        { name: 'IV_ID', type: 'INTEGER', mode: 'IN' as const },
        { name: 'ET_ROWS', type: 'TABLE (ID INTEGER, NAME NVARCHAR(10))', mode: 'OUT' as const },
        { name: 'IT_IDS', type: `"${'long.'.repeat(20)}types::TT_IDS"`, mode: 'IN' as const },
      ];
      return { ...n, kind: 'routine' as const, detail: 'procedure', file: 'mem://A', rows: 'parameter' as const, dynamicSql: true as const, columns };
    }
    if (n.id === 'B') return { ...n, kind: 'routine' as const, detail: 'library', file: 'mem://B', rows: 'member' as const, columns: [{ name: 'RUN', type: 'procedure' }] };
    return n;
  });
  const edge = (id: string, kind: 'reads' | 'writes', to: string, label: string) => ({ id, kind, from: 'A', to, label, title: `A ${kind} ${to}`, file: 'mem://A', start: 0, end: 1 });
  return {
    ...message,
    diagram: { nodes, edges: [edge('w', 'writes', 'C', 'reads, writes'), edge('r', 'reads', 'B', 'reads')] },
    filter: { folder: '', name: '', kinds: ['table', 'routine'], relations: ['reads'] },
    arrangement: { ...message.arrangement, ...change },
  };
};
const drawRoutines = async (page: Page, change?: Partial<DiagramArrangement>): Promise<void> => {
  page.send(withRoutines(page.message, change));
  for (let i = 0; i < 100 && !page.byId('nodes').querySelector('.kind-routine'); i++) await new Promise((r) => setImmediate(r));
};

test('routines: a box starts closed; its header opens it after the time of a double-click, which opens the file alone', async () => {
  const page = await openPage();
  await drawRoutines(page);
  const more = (id: string): string | undefined => page.box(id).querySelector('.more')?.children[1].textContent;
  assert.deepEqual([more('A'), more('B')], ['▸ 3 parameters', '▸ 1 member']);
  assert.equal(page.box('A').querySelectorAll('.col-name').length, 0);
  assert.match(page.box('A').getAttribute('aria-label')!, /3 parameters, builds SQL at run time/);
  const header = page.box('A').querySelector('.node-header')!;
  // one click
  page.byId('canvas').send('click', { detail: 1 }, header);
  assert.deepEqual(page.edits(), [], 'the click waits');
  page.elapse();
  assert.deepEqual(plain(page.edits()), [{ kind: 'columns', ids: ['A'], value: 'all' }]);
  // a double-click
  const before = page.posted.length;
  page.byId('canvas').send('click', { detail: 1 }, header);
  page.byId('canvas').send('click', { detail: 2 }, header);
  page.byId('canvas').send('dblclick', {}, header);
  page.elapse();
  assert.deepEqual(plain(page.posted.slice(before)), [{ type: 'open', id: 'A', preview: false }]);
});

test('routines: the rows show modes and short types, and SQL built at run time has a mark that an export keeps', async () => {
  const page = await openPage();
  await drawRoutines(page, { columns: { A: 'all' } });
  const texts = (cls: string): string[] => page.box('A').querySelectorAll(`.${cls}`).map((t) => t.textContent);
  assert.deepEqual(texts('col-marker'), ['dynamic SQL', 'IN', 'OUT', 'IN']);
  const [id, rows, long] = texts('col-type');
  assert.deepEqual([id, rows], ['INTEGER', 'TABLE (…)']);
  // a type that is too wide keeps its end, inside the box
  assert.match(long, /^….*types::TT_IDS"$/);
  assert.ok(long.length * 6 < 460);
  assert.equal(page.box('A').querySelector('[data-column="ET_ROWS"]')!.children[0].textContent, 'ET_ROWS OUT TABLE (ID INTEGER, NAME NVARCHAR(10))');
  assert.equal(page.box('A').querySelector('.more')!.children[1].textContent, '▴ fewer parameters');
  const mark = page.box('A').querySelector('.built-sql')!;
  assert.equal(mark.children[0].textContent, 'Builds SQL at run time: the objects it uses are not all known.');
  assert.equal(page.box('B').querySelector('.built-sql'), null);
  page.byId('export').send('click');
  assert.ok(serialized!.querySelectorAll('*').some((e) => e.textContent === 'dynamic SQL'));
});

test('routines: each line of the code has its label and arrowhead, and no cardinality', async () => {
  const page = await openPage();
  await drawRoutines(page);
  const line = (id: string): FakeElement => page.byId('edges').querySelector(`[data-id="${id}"]`)!;
  assert.ok(line('w').classList.contains('rel-writes'));
  assert.equal(line('w').querySelector('.edge-line')!.getAttribute('marker-end'), 'url(#end-writes)');
  assert.equal(line('r').querySelector('.edge-line')!.getAttribute('marker-end'), 'url(#end-reads)');
  assert.equal(line('w').querySelector('.end-symbol'), null);
});

/** Draws `A`, a routine that writes `C` and reads `B`; `C` has the columns C1 to C14, the first ten of them shown. */
const drawUses = async (page: Page, change: Partial<DiagramArrangement> = {}): Promise<void> => {
  const message = withRoutines(page.message, change);
  const columns = Array.from({ length: 14 }, (_, i) => ({ name: `C${i + 1}`, type: 'INTEGER' }));
  const nodes = message.diagram.nodes.map((n) => (n.id === 'C' ? { ...n, columns } : n));
  page.byId('nodes').replaceChildren();
  page.send({ ...message, diagram: { ...message.diagram, nodes } });
  for (let i = 0; i < 100 && !page.byId('nodes').querySelector('.kind-routine'); i++) await new Promise((r) => setImmediate(r));
};
const pointAt = (page: Page, target: FakeElement): void => void page.byId('canvas').send('pointerover', {}, target);
const lineOf = (page: Page, id: string): FakeElement => page.byId('edges').querySelector(`[data-id="${id}"]`)!;
/** The marks of the rows of a box, in their order: `C1 reads`; `▸` is the row of the hidden columns. */
const marksOf = (page: Page, id: string): string[] =>
  page.box(id).querySelectorAll('.use').map((mark) => `${mark.parentElement!.getAttribute('data-column') ?? '▸'} ${mark.classList.contains('use-writes') ? 'writes' : 'reads'}`);
const asked = (page: Page): unknown[] => plain(page.posted.filter((m) => m.type === 'columns')) as unknown[];

test('columns: a line of a routine asks for its columns once, and marks their rows and its tooltip with the answer', async () => {
  const page = await openPage();
  await drawUses(page);
  assert.deepEqual(asked(page), [], 'nothing until the pointer is on a line');
  pointAt(page, lineOf(page, 'w').querySelector('.edge-line')!);
  assert.deepEqual(asked(page), [{ type: 'columns', ids: ['w'] }]);
  assert.deepEqual(marksOf(page, 'C'), []);
  page.send({ type: 'columns', id: 'w', columns: { title: 'A writes C\nmore', reads: ['C1', 'C2'], writes: ['C2', 'C12'] } });
  assert.deepEqual(marksOf(page, 'C'), ['C1 reads', 'C2 reads', 'C2 writes', '▸ writes']);
  assert.equal(page.box('C').querySelectorAll('.used').length, 3);
  assert.equal(lineOf(page, 'w').querySelector('title')!.textContent, 'A writes C\nmore');
  // the marks tell reads and writes apart by their side, too
  const [read, , written] = page.box('C').querySelectorAll('.use').map((mark) => Number(mark.getAttribute('x1')));
  assert.ok(written < 10 && read > 100, `${written}, ${read}`);

  page.byId('canvas').send('pointerleave');
  assert.deepEqual([marksOf(page, 'C'), page.box('C').querySelectorAll('.used').length], [[], 0]);
  pointAt(page, lineOf(page, 'w'));
  assert.equal(marksOf(page, 'C').length, 4, 'known by now');
  assert.equal(asked(page).length, 1);
  pointAt(page, page.box('B'));
  assert.deepEqual(marksOf(page, 'C'), []);

  // another diagram may come from another state of the index
  await drawUses(page);
  assert.equal(lineOf(page, 'w').querySelector('title')!.textContent, 'A writes C');
  pointAt(page, lineOf(page, 'w'));
  assert.equal(asked(page).length, 2);
});

test('columns: rows that come after the answer get their marks, and a box without rows has none', async () => {
  const page = await openPage();
  await drawUses(page);
  zoomTo(page, 0.1);
  pointAt(page, lineOf(page, 'w'));
  page.send({ type: 'columns', id: 'w', columns: { title: 'A writes C', reads: [], writes: ['C3'] } });
  assert.deepEqual(marksOf(page, 'C'), []);
  zoomTo(page, 1);
  assert.deepEqual(marksOf(page, 'C'), ['C3 writes']);
});

test('columns: a column row marks the lines of the routines that use it, and a writing line that only reads it as a reading one', async () => {
  const page = await openPage();
  await drawUses(page);
  const row = (name: string): FakeElement => page.box('C').querySelector(`[data-column="${name}"]`)!;
  const end = (): string | null => lineOf(page, 'w').querySelector('.edge-line')!.getAttribute('marker-end');
  const look = (): string[] => ['uses', 'as-reads'].filter((c) => lineOf(page, 'w').classList.contains(c));
  pointAt(page, row('C1'));
  assert.deepEqual(asked(page), [{ type: 'columns', ids: ['w'] }], 'the lines of this box alone');
  page.send({ type: 'columns', id: 'w', columns: { title: 'A writes C', reads: ['C1'], writes: ['C2'] } });
  assert.deepEqual([look(), end()], [['uses', 'as-reads'], 'url(#end-reads)']);
  pointAt(page, row('C2'));
  assert.deepEqual([look(), end()], [['uses'], 'url(#end-writes)']);
  pointAt(page, row('C3'));
  assert.deepEqual([look(), end()], [[], 'url(#end-writes)']);
  assert.equal(asked(page).length, 1);
  // the parameters of a routine are no columns of a table
  await drawUses(page, { columns: { A: 'all' } });
  pointAt(page, page.box('A').querySelector('[data-column="IV_ID"]')!);
  assert.equal(asked(page).length, 1);
});

test('columns: an export has no marks, and the drawing keeps them', async () => {
  const page = await openPage();
  await drawUses(page);
  pointAt(page, lineOf(page, 'w'));
  page.send({ type: 'columns', id: 'w', columns: { title: 'A writes C', reads: ['C1'], writes: [] } });
  page.byId('export').send('click');
  assert.equal(serialized!.querySelectorAll('.use').length + serialized!.querySelectorAll('.used').length, 0);
  assert.deepEqual(marksOf(page, 'C'), ['C1 reads']);
});

test('routines: the checkboxes of their relations wait for Routines and keep their state', async () => {
  const page = await openPage();
  const [routines, reads] = [page.checkbox('routine'), page.checkbox('reads')];
  // the first diagram of the page shows tables alone
  assert.deepEqual([routines.checked, reads.disabled, reads.parentElement!.title], [false, true, 'Shown while Routines is checked']);
  await drawRoutines(page);
  assert.deepEqual([routines.checked, reads.disabled, reads.checked, reads.parentElement!.title], [true, false, true, '']);
  page.send({ ...withRoutines(page.message), filter: { folder: '', name: '', kinds: ['table'], relations: ['reads'] } });
  assert.deepEqual([reads.disabled, reads.checked], [true, true]);
  // a disabled checkbox is still a part of the filter
  page.checkbox('table').send('change');
  assert.deepEqual(plain(page.edits().at(-1)), { kind: 'filter', filter: { folder: '', name: '', kinds: ['table'], relations: ['reads'] } });
});

test('a connected database: its own buttons and messages, and no folder', async () => {
  const { byId, posted, send, message, document } = await openPage();
  assert.deepEqual([byId('refresh').hidden, byId('folder').hidden], [true, false], 'of the workspace');
  const catalog: DiagramMessage = { ...message, mode: 'catalog', focus: true };
  send(catalog);
  assert.deepEqual([byId('refresh').hidden, byId('folder').hidden, byId('save').hidden, byId('workspace').hidden], [false, true, true, false]);
  assert.equal(byId('workspace').querySelector('.label')!.textContent, 'Whole Schema');
  const before = posted.length;
  byId('refresh').send('click');
  document.send('keydown', { key: 'z', ctrlKey: true });
  assert.deepEqual(plain(posted.slice(before)), [{ type: 'refresh' }, { type: 'undo' }]);

  send({ ...catalog, diagram: { nodes: [], edges: [] } });
  assert.equal(byId('status').textContent, 'The catalog does not have the object any more, or you may not see it.');
  send({ ...catalog, focus: false, diagram: { nodes: [], edges: [], tooMany: { count: 1400, limit: 300 } } });
  assert.equal(byId('status').textContent, TOO_MANY.replace('a folder, ', ''));
  send(message);
  assert.equal(byId('workspace').querySelector('.label')!.textContent, 'Whole Workspace');
});

test('a connected database: an object of the workspace has a mark, next to the one of SQL built at run time', async () => {
  const { box, send, message } = await openPage();
  const [a, ...rest] = message.diagram.nodes;
  send({ ...message, mode: 'catalog', diagram: { nodes: [{ ...a, workspace: 'db/src/A.hdbprocedure', dynamicSql: true }, ...rest], edges: [] } });
  for (let i = 0; i < 100 && !box('A').querySelector('.in-workspace'); i++) await new Promise((r) => setImmediate(r));
  const mark = box('A').querySelector('.in-workspace')!;
  assert.deepEqual(mark.children.map((e) => e.textContent), ['Defined in the workspace by db/src/A.hdbprocedure', '', 'workspace']);
  const at = (cls: string): number => Number(/translate\(([\d.]+),/.exec(box('A').querySelector(cls)!.getAttribute('transform')!)![1]);
  const width = Number(mark.children[1].getAttribute('width'));
  const first = box('A').querySelector('.built-sql')!;
  assert.ok(at('.built-sql') + Number(first.children[1].getAttribute('width')) < at('.in-workspace'), 'side by side');
  assert.ok(at('.in-workspace') + width < Number(box('A').querySelector('rect')!.getAttribute('width')), 'inside the box');
  assert.match(box('A').getAttribute('aria-label')!, /, builds SQL at run time, defined in the workspace/);
  assert.equal(box('B').querySelector('.in-workspace'), null);
});
