/**
 * The compiled webview script of the database diagram, on a small stand-in for its page: what a press, a drag, a
 * cancelled pointer and Select All do, and when Auto Layout is disabled. Spec:
 * docs/specs/diagnostics/database-diagram.md §4.6, docs/specs/diagnostics/database-diagram-file.md §4.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import type { DiagramArrangement, DiagramEdit, FromWebview, ToWebview } from '../src/diagram/protocol';
import { anchoredView, boxFrames, columnPort, pickBoxes, type LayoutInput, type LayoutResult } from '../src/diagram/layout';
import { REPO_ROOT } from './helpers/conformance';

const SCRIPT = path.join(REPO_ROOT, 'out/src/diagram/webview/diagram-view.js');

interface FakeEvent {
  readonly type: string;
  target: FakeElement;
  defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
  readonly [key: string]: unknown;
}
type Listener = (e: FakeEvent) => void;

/** The part of an element that the script uses. Selectors: `.class`, `[attribute="value"]` and lists of them. */
class FakeElement {
  readonly attributes = new Map<string, string>();
  readonly listeners = new Map<string, Listener[]>();
  children: FakeElement[] = [];
  parent: FakeElement | undefined;
  readonly dataset: Record<string, string> = {};
  readonly clientWidth = 800;
  readonly clientHeight = 600;
  hidden = false;
  disabled = false;
  title = '';
  value = '';
  textContent = '';

  readonly classList = {
    list: (): string[] => (this.getAttribute('class') ?? '').split(' ').filter((c) => c),
    contains: (c: string): boolean => this.classList.list().includes(c),
    add: (...names: string[]): void => this.setAttribute('class', [...new Set([...this.classList.list(), ...names])].join(' ')),
    remove: (...names: string[]): void => this.setAttribute('class', this.classList.list().filter((c) => !names.includes(c)).join(' ')),
    toggle: (c: string, on: boolean): void => (on ? this.classList.add(c) : this.classList.remove(c)),
  };

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }
  replaceChildren(...next: FakeElement[]): void {
    this.children = [];
    for (const c of next) this.appendChild(c);
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      const s = part.trim();
      const attribute = /^\[([\w-]+)="(.*)"\]$/.exec(s);
      if (attribute) return this.getAttribute(attribute[1]) === attribute[2];
      return /^(?:\.[\w-]+)+$/.test(s) && s.slice(1).split('.').every((c) => this.classList.contains(c));
    });
  }
  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.children.flatMap((c) => [...(c.matches(selector) ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  getBoundingClientRect(): { left: number; top: number } {
    return { left: 0, top: 0 };
  }
  getContext(): unknown {
    return { font: '', measureText: (t: string) => ({ width: t.length * 6 }) };
  }
  focus(): void {}
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  hasPointerCapture(): boolean {
    return false;
  }

  /** Sends an event to this element's listeners, then to its ancestors'. A disabled one gets no click. */
  send(type: string, init: Record<string, unknown> = {}, target: FakeElement = this): FakeEvent {
    // the browser sends no click to a disabled button
    let stopped = type === 'click' && target.disabled;
    const event: FakeEvent = {
      button: 0, clientX: 0, clientY: 0, pointerId: 1, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false,
      ...init,
      type,
      target,
      defaultPrevented: false,
      preventDefault: () => (event.defaultPrevented = true),
      stopPropagation: () => (stopped = true),
    };
    for (let e: FakeElement | undefined = target; e && !stopped; e = e.parent) for (const l of e.listeners.get(type) ?? []) l(event);
    return event;
  }
}

/** Three boxes, `A` alone in group `G`, drawn by the script; the view starts at 0, 0 at 100 %. */
async function openPage(): Promise<{
  byId: (id: string) => FakeElement;
  box: (id: string) => FakeElement;
  group: () => FakeElement;
  edits: () => DiagramEdit[];
  cleared: () => number;
  /** Sends the diagram again, arranged as the extension has it after an edit, an undo or a redo. */
  arrange: (change: Partial<DiagramArrangement>) => void;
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
  for (const id of ['groups', 'edges', 'nodes']) {
    byId(id).replaceChildren();
    byId('canvas').appendChild(byId(id));
  }
  const corners: Record<string, { x: number; y: number }> = { A: { x: 0, y: 0 }, B: { x: 300, y: 0 }, C: { x: 0, y: 200 } };
  const layout = (input: LayoutInput): LayoutResult => ({
    seq: input.seq, left: 0, top: 0, width: 600, height: 400, edges: {},
    groups: { G: { x: -10, y: -30, width: 200, height: 120 } },
    nodes: Object.fromEntries(input.nodes.map((n) => [n.id, { x: (corners[n.id]?.x ?? 300) + n.width / 2, y: (corners[n.id]?.y ?? 200) + n.height / 2 }])),
  });
  const posted: FromWebview[] = [];
  let cleared = 0;
  const page = new FakeElement();
  const context: Record<string, unknown> = {
    exports: {},
    databaseDiagramLayout: { layout, boxFrames, pickBoxes, anchoredView, columnPort },
    acquireVsCodeApi: () => ({
      postMessage: (m: FromWebview) => posted.push(m),
      getState: () => ({ view: { x: 0, y: 0, k: 1 } }),
      setState: () => undefined,
    }),
    // no worker: the script lays the diagram out on the page
    fetch: () => Promise.reject(new Error('offline')),
    getComputedStyle: () => ({ fontStyle: '', fontWeight: '', fontSize: '', fontFamily: '' }),
    CSS: { escape: (s: string) => s },
    document: Object.assign(new FakeElement(), {
      body: new FakeElement(),
      activeElement: null,
      getElementById: byId,
      createElement: () => new FakeElement(),
      createElementNS: () => new FakeElement(),
    }),
    window: Object.assign(page, {
      getSelection: () => ({ removeAllRanges: () => void cleared++ }),
      setTimeout: () => 0,
      clearTimeout: () => undefined,
    }),
  };
  byId('auto-layout').title = 'Lay out again';
  vm.runInNewContext(fs.readFileSync(SCRIPT, 'utf8'), context, { filename: SCRIPT });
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
  page.send('message', { data: message });
  for (let i = 0; i < 100 && byId('nodes').children.length === 0; i++) await new Promise((r) => setImmediate(r));
  assert.equal(byId('nodes').children.length, 3, 'the diagram is drawn');
  return {
    byId,
    box: (id) => byId('nodes').querySelector(`[data-id="${id}"]`)!,
    group: () => byId('groups').querySelector('.diagram-group')!,
    edits: () => posted.flatMap((m) => (m.type === 'edit' ? [m.edit] : [])),
    cleared: () => cleared,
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
  const { byId } = await openPage();
  const canvas = byId('canvas');
  const selected = (): number => byId('nodes').querySelectorAll('.selected').length;
  for (const mod of ['ctrlKey', 'metaKey']) {
    assert.equal(canvas.send('keydown', { key: 'a', [mod]: true }).defaultPrevented, true, `View, ${mod}`);
    assert.equal(selected(), 0);
  }
  assert.equal(canvas.send('keydown', { key: 'a' }).defaultPrevented, false, 'the letter alone');
  assert.equal(canvas.send('keydown', { key: 'a', ctrlKey: true, altKey: true }).defaultPrevented, false, 'another shortcut');
  byId('mode-arrange').send('click');
  assert.equal(canvas.send('keydown', { key: 'a', ctrlKey: true }).defaultPrevented, true, 'Arrange');
  assert.equal(selected(), 3);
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
