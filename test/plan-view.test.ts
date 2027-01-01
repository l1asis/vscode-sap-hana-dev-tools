/** The compiled script that draws a plan, on a small stand-in for its page. Spec: docs/specs/connectivity/query-plan.md §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { PLAN_VIEW_PATH } from '../src/connectivity/results-page';
import type { PlanNodeView, PlanView } from '../src/connectivity/results-protocol';
import type { PlanPage } from '../src/connectivity/webview/plan-view';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement } from './helpers/fake-page';

const node = (depth: number, name: string, own: Partial<PlanNodeView> = {}): PlanNodeView => ({
  depth, name, object: '', engine: 'HEX', rows: '1', cost: '1', share: '', percent: 0, cross: false, large: false, facts: [['Engine', 'HEX']], ...own,
});
/** `TOP` over a join of `A`, which has an input of its own, and `B`. */
const PLAN: PlanView = {
  title: 'Plan', statement: 0, summary: 'Estimated cost 1',
  nodes: [
    node(0, 'TOP'),
    node(1, 'JOIN', { cross: true, large: true, rows: '4,000,000', share: '25%', percent: 25 }),
    node(2, 'A'),
    node(3, 'SCAN', { object: 'T', facts: [['Object', 'S.T'], ['Details', 'FILTER: T.ID > 1']] }),
    node(2, 'B'),
  ],
};

interface Opened {
  readonly page: PlanPage;
  readonly byId: (id: string) => FakeElement;
  /** The rows in sight, with `>` for the selected one and `+` for those that are closed. */
  readonly rows: () => string[];
  /** Presses the keys one after another. */
  readonly press: (...keys: string[]) => string[];
  copied: number;
}

function open(): Opened {
  const elements = new Map(['plan-tree', 'plan-rows', 'plan-details', 'plan-summary', 'copy-plan'].map((id) => [id, new FakeElement()]));
  const byId = (id: string): FakeElement => elements.get(id) ?? assert.fail(`the page has no ${id}`);
  byId('plan-tree').appendChild(byId('plan-rows'));
  const context = vm.createContext({ exports: {}, document: { getElementById: byId, createElement: (tag: string) => new FakeElement(tag) } });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, PLAN_VIEW_PATH), 'utf8'), context);
  const rows = (): string[] =>
    byId('plan-rows').children.map((row) => `${row.getAttribute('aria-selected') === 'true' ? '>' : ''}${row.getAttribute('aria-expanded') === 'false' ? '+' : ''}${row.children[0].children[1].textContent}`);
  const own: Opened = {
    page: (context as { openPlan(copy: () => void): PlanPage }).openPlan(() => void own.copied++),
    byId,
    rows,
    press: (...keys) => {
      for (const key of keys) assert.equal(byId('plan-tree').send('keydown', { key }).defaultPrevented, true, key);
      return rows();
    },
    copied: 0,
  };
  return own;
}

test('tree: every operator at its level, with its estimates, and a sign for a cross product', () => {
  const { page, byId, rows } = open();
  page.show(PLAN);
  assert.deepEqual(rows(), ['>TOP', 'JOIN', 'A', 'SCAN', 'B']);
  assert.equal(byId('plan-summary').textContent, 'Estimated cost 1');
  const drawn = byId('plan-rows').children;
  assert.deepEqual(drawn.map((row) => row.getAttribute('aria-level')), ['1', '2', '3', '4', '3']);
  assert.deepEqual(drawn.map((row) => row.getAttribute('aria-expanded')), ['true', 'true', 'true', null, null]);
  const [operator, , size, , own, engine] = drawn[1].children;
  assert.deepEqual([drawn[1].classList.contains('cross'), operator.children[2].textContent, size.textContent, size.classList.contains('large'), engine.textContent], [true, 'Cross product', '4,000,000', true, 'HEX']);
  assert.deepEqual([own.children[1].children[0].style.width, own.children[0].textContent], ['25%', '25%']);
  // an operator without a cost of its own has no bar
  assert.deepEqual([drawn[0].children[0].children.length, drawn[0].children[4].children.length], [2, 0]);
});

test('tree: a deep plan has smaller steps, so that its last operator stays in sight', () => {
  const { page, byId } = open();
  const indents = (levels: number): string[] => {
    page.show({ ...PLAN, nodes: Array.from({ length: levels }, (_, depth) => node(depth, `OP ${depth}`)) });
    return byId('plan-rows').children.map(({ children: [operator] }) => operator.style.paddingLeft);
  };
  assert.deepEqual(indents(3), ['8px', '22px', '36px']);
  assert.equal(indents(31).at(-1), '428px');
  const deep = indents(601);
  assert.deepEqual([deep[1], deep.at(-1)], ['8.7px', '428px']);
});

test('tree: keys select, close and open', () => {
  const { page, press, byId } = open();
  page.show(PLAN);
  assert.deepEqual(press('ArrowDown', 'ArrowDown'), ['TOP', 'JOIN', '>A', 'SCAN', 'B']);
  assert.deepEqual(press('ArrowLeft'), ['TOP', 'JOIN', '>+A', 'B']);
  // the next one in sight
  assert.deepEqual(press('ArrowDown'), ['TOP', 'JOIN', '+A', '>B']);
  assert.deepEqual(press('ArrowLeft'), ['TOP', '>JOIN', '+A', 'B']);
  assert.deepEqual(press('Enter'), ['TOP', '>+JOIN']);
  // what was closed below stays closed
  assert.deepEqual(press('ArrowRight', 'ArrowRight'), ['TOP', 'JOIN', '>+A', 'B']);
  assert.deepEqual(press('ArrowRight', 'ArrowRight'), ['TOP', 'JOIN', 'A', '>SCAN', 'B']);
  assert.deepEqual(press('ArrowRight', 'End', 'ArrowDown'), ['TOP', 'JOIN', 'A', 'SCAN', '>B']);
  assert.deepEqual(press('Home', 'ArrowUp'), ['>TOP', 'JOIN', 'A', 'SCAN', 'B']);
  assert.equal(byId('plan-tree').getAttribute('aria-activedescendant'), 'plan-row-0');
  // other keys go on to the editor
  for (const init of [{ key: 'a' }, { key: 'ArrowDown', altKey: true }, { key: 'x', ctrlKey: true }]) assert.equal(byId('plan-tree').send('keydown', init).defaultPrevented, false);
});

test('tree: the pointer selects, and closes at the arrow or with a double click', () => {
  const { page, byId, rows } = open();
  page.show(PLAN);
  const click = (row: number, type = 'click', target = byId('plan-rows').children[row]): void => void target.send(type);
  click(3);
  assert.deepEqual(rows(), ['TOP', 'JOIN', 'A', '>SCAN', 'B']);
  assert.deepEqual(byId('plan-details').children.map((e) => (e.children.length ? e.children.map(({ textContent }) => textContent) : e.textContent)), ['SCAN', ['Object', 'S.T'], ['Details', 'FILTER: T.ID > 1']]);
  // the selected one is hidden now, so the one that hides it is selected
  click(2, 'dblclick');
  assert.deepEqual(rows(), ['TOP', 'JOIN', '>+A', 'B']);
  click(1, 'click', byId('plan-rows').children[1].children[0].children[0]);
  assert.deepEqual(rows(), ['TOP', '>+JOIN']);
  click(1, 'dblclick');
  // one without inputs has nothing to close
  click(3, 'dblclick');
  assert.deepEqual(rows(), ['TOP', '>JOIN', '+A', 'B']);
});

test('plans: each keeps its selection and what is closed', () => {
  const { page, press, rows } = open();
  const other: PlanView = { ...PLAN, title: 'Plan 2', nodes: [node(0, 'OTHER')] };
  page.show(PLAN);
  press('ArrowDown', 'ArrowDown', 'ArrowLeft');
  page.show(other);
  assert.deepEqual(rows(), ['>OTHER']);
  page.show(PLAN);
  assert.deepEqual(rows(), ['TOP', 'JOIN', '>+A', 'B']);
});

test('copy: with the button and with Ctrl+C', () => {
  const own = open();
  own.page.show(PLAN);
  own.byId('copy-plan').send('click');
  for (const init of [{ ctrlKey: true }, { metaKey: true }]) assert.equal(own.byId('plan-tree').send('keydown', { key: 'c', ...init }).defaultPrevented, true);
  assert.equal(own.copied, 3);
});
