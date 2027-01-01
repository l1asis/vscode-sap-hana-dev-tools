/**
 * The compiled script of the view SAP HANA Results, on a small stand-in for its page: the messages, the tabs, the grid
 * with its keys and clicks, and the form for the values. Spec: docs/specs/connectivity/run-sql.md §3, §4. The same script
 * shows a data preview (docs/specs/connectivity/data-preview.md §3.1, §4) and the form for the export of a table or view
 * (docs/specs/connectivity/data-export.md §2).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { PLAN_VIEW_PATH, resultsPage, RESULTS_STYLES, RESULTS_VIEW_PATH, type ResultsKind } from '../src/connectivity/results-page';
import { readOptions } from '../src/connectivity/export-formats';
import type { CellView, ExportView, FilterView, FromResults, PlanView, PreviewView, ResultView, StatementView, ToResults } from '../src/connectivity/results-protocol';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement } from './helpers/fake-page';

const OPTIONS = { cspSource: 'https://csp.test', nonce: 'N0NCE', resource: (p: string) => `https://res.test/${p}` };
const PAGE = resultsPage(OPTIONS);
/** The elements of the page with an id, and whether each is hidden at the start. */
const IDS = new Map([...PAGE.matchAll(/<[^>]*\sid="([\w-]+)"[^>]*>/g)].map(([tag, id]) => [id, / hidden>/.test(tag)]));
const ROW = 22;

interface Page {
  readonly byId: (id: string) => FakeElement;
  readonly posted: FromResults[];
  readonly send: (message: ToResults) => void;
  readonly focused: () => string | null | undefined;
  /** The page gets the focus, which none of its elements has: the browser ignored their calls until now. */
  readonly enter: () => void;
  /** The drawn cells, row by row, as `<text>` with `*` for a selected and `!` for the active one. */
  readonly cells: () => string[][];
  readonly key: (key: string, init?: Record<string, unknown>) => boolean;
  /** Presses and releases a button at a cell: 0 is the first one after the numbers of the rows, or the first row. */
  readonly press: (row: number, x: number, init?: Record<string, unknown>) => void;
}

function openPage(kind: ResultsKind = 'results'): Page {
  let active: FakeElement | undefined;
  const create = (tag: string): FakeElement => {
    const element = new FakeElement(tag);
    element.focus = () => void (active = element);
    Object.assign(element, { select: () => undefined });
    return element;
  };
  const elements = new Map(
    [...IDS].map(([id, hidden]) => {
      const element = create('div');
      element.setAttribute('id', id);
      element.hidden = hidden;
      return [id, element];
    }),
  );
  const byId = (id: string): FakeElement => elements.get(id) ?? find(id) ?? assert.fail(`the page has no ${id}`);
  byId('head').setAttribute('data-kind', kind);
  for (let i = 0; i < 2; i++) byId('filter').appendChild(create('span'));
  const find = (id: string): FakeElement | null => ['tabs', 'fields'].map((parent) => elements.get(parent)!.querySelector(`#${id}`)).find((e) => e) ?? null;
  byId('form').appendChild(byId('fields'));
  Object.assign(byId('grid'), { clientWidth: 400, clientHeight: ROW * 5 });
  const posted: FromResults[] = [];
  const window = new FakeElement();
  const context = vm.createContext({
    exports: {},
    acquireVsCodeApi: () => ({ postMessage: (m: FromResults) => posted.push(JSON.parse(JSON.stringify(m)) as FromResults) }),
    addEventListener: (type: string, listener: () => void) => window.addEventListener(type, listener),
    requestAnimationFrame: (draw: () => void) => (draw(), 0),
    setInterval: () => 0,
    getComputedStyle: () => ({ fontStyle: '', fontWeight: '', fontSize: '', fontFamily: '' }),
    document: {
      getElementById: byId,
      createElement: create,
      get activeElement() {
        return active;
      },
    },
  });
  for (const script of [PLAN_VIEW_PATH, RESULTS_VIEW_PATH]) vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, script), 'utf8'), context);
  const grid = byId('grid');
  return {
    byId,
    posted,
    send: (data) => void window.send('message', { data }),
    focused: () => active?.getAttribute('id'),
    enter: () => {
      active = undefined;
      window.send('focus');
    },
    cells: () => byId('rows').children.map((row) => row.children.filter((c) => c.classList.contains('cell')).map((c) => `${c.textContent}${c.classList.contains('selected') ? '*' : ''}${c.classList.contains('active') ? '!' : ''}`)),
    key: (key, init = {}) => grid.send('keydown', { key, ...init }).defaultPrevented,
    press: (row, x, init = {}) => {
      const at = { clientX: 40 + x, clientY: (row + 1) * ROW + 5, detail: 1, ...init };
      grid.send('pointerdown', at);
      grid.send('mousedown', at);
      grid.send('pointerup', at);
    },
  };
}

const RUN: ToResults = { type: 'run', run: 4, connection: 'DEV', role: 'development', file: 'a.sql', options: readOptions({ format: 'json', delimiter: ';', nullText: '-', mark: false }) };
const statement = (own: Partial<StatementView> = {}): StatementView => ({ title: 'SELECT * FROM T', line: 3, state: 'done', time: 12, ...own });
const view = (own: Partial<ResultView> = {}): ResultView => ({
  title: 'Result 1', statement: 0, columns: [{ name: 'ID', type: 'INTEGER', numeric: true }, { name: 'NAME', type: 'NVARCHAR(20)', numeric: false }], more: false, waiting: false, full: false, ...own,
});
const state = (own: Partial<Extract<ToResults, { type: 'state' }>> = {}): ToResults => ({ type: 'state', running: false, open: false, statements: [statement()], results: [view()], ...own });
const ROWS: CellView[][] = [['1', 'a'], ['2', null], ['3', ''], ['4', ['long']], ['5', 'two\nlines']];

/** A page after a run with one result. */
function shown(rows: CellView[][] = ROWS, own: Partial<Extract<ToResults, { type: 'state' }>> = {}): Page {
  const page = openPage();
  page.send(RUN);
  page.send(state({ running: true, open: true, statements: [statement({ state: 'running', time: undefined })], results: [] }));
  page.send(state(own));
  page.send({ type: 'rows', result: 0, from: 0, rows });
  return page;
}
const requests = (page: Page): FromResults[] => page.posted.filter(({ type }) => type !== 'ready');

test('results page: only local scripts and styles, and every file is there', () => {
  assert.match(PAGE, /default-src 'none'; style-src https:\/\/csp\.test;/);
  assert.match(PAGE, /script-src 'nonce-N0NCE'/);
  assert.doesNotMatch(PAGE, /style="|\son\w+="/);
  for (const file of [PLAN_VIEW_PATH, RESULTS_VIEW_PATH, ...RESULTS_STYLES]) {
    assert.ok(PAGE.includes(`https://res.test/${file}`), file);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, file)), file);
  }
  // the view uses the tree of a plan as soon as it starts
  assert.ok(PAGE.indexOf(PLAN_VIEW_PATH) < PAGE.indexOf(RESULTS_VIEW_PATH));
});

test('results view: asks for the run, and shows its state and messages', () => {
  const page = openPage();
  assert.deepEqual(page.posted, [{ type: 'ready' }]);
  page.send({ ...RUN, role: 'productive' });
  page.send(state({ running: true, open: true, statements: [statement({ affected: 1234 }), statement({ state: 'running', time: undefined }), statement({ state: 'waiting', time: undefined })], results: [] }));
  assert.deepEqual([page.byId('connection').textContent, page.byId('role').textContent, page.byId('role').getAttribute('class')], ['DEV', 'Productive', 'role-productive']);
  assert.deepEqual([page.byId('status').textContent, page.byId('cancel').hidden, page.byId('empty').hidden, page.byId('messages').hidden], ['Running statement 2 of 3', false, true, false]);
  page.send(state({
    statements: [statement({ affected: 1 }), statement({ time: 2345 }), statement({ state: 'failed', line: 9, time: undefined, error: { message: 'wrong', code: 257 } }), statement({ state: 'skipped', time: undefined })],
    results: [view({ statement: 1, more: true })],
  }));
  assert.deepEqual(page.byId('statements').children.map((row) => [2, 3].map((i) => row.children[i].textContent)), [['1 row affected', '12 ms'], ['First 0 rows', '2.35 s'], ['wrong (257)', ''], ['Not run', '']]);
  // an error comes first, not the result before it
  assert.deepEqual([page.byId('status').textContent, page.byId('cancel').hidden, page.byId('messages').hidden, page.byId('result').hidden], ['Error in line 9', true, false, true]);
  page.byId('statements').children[1].children[1].children[0].send('click');
  page.byId('cancel').send('click');
  assert.deepEqual(requests(page), [{ type: 'reveal', statement: 1, run: 4 }, { type: 'cancel', run: 4 }]);
});

test('results view: a run without an error ends on its first result, unless the user chose a tab', () => {
  const page = shown();
  assert.deepEqual([page.byId('result').hidden, page.byId('tab-0').getAttribute('aria-selected'), page.byId('status').textContent], [false, 'true', 'Done in 12 ms']);
  const other = openPage();
  other.send(RUN);
  other.send(state({ running: true, open: true, results: [view(), view({ title: 'Result 2' })] }));
  other.byId('tab-1').send('click');
  other.send(state({ results: [view(), view({ title: 'Result 2' })] }));
  assert.equal(other.byId('tab-1').getAttribute('aria-selected'), 'true');
  other.byId('tabs').send('keydown', { key: 'ArrowRight' });
  assert.deepEqual([other.focused(), other.byId('messages').hidden], ['tab-messages', false]);
});

test('grid: NULL is no empty string, also for a screen reader, and a longer value says so', () => {
  const page = shown();
  assert.deepEqual(page.cells(), [['1*!', 'a'], ['2', 'NULL'], ['3', ''], ['4', 'long\u2026'], ['5', 'two\u21b5lines']]);
  const second = page.byId('rows').children.map((row) => row.children[2]);
  assert.deepEqual(second.map((c) => [c.classList.contains('null'), c.getAttribute('aria-label')]).slice(0, 3), [[false, null], [true, 'null value'], [false, 'empty text']]);
  const text = shown([['1', 'NULL']]);
  assert.equal(text.byId('rows').children[0].children[2].classList.contains('null'), false);
  assert.equal(page.byId('columns').children[2].title, 'NAME\nNVARCHAR(20)');
});

test('grid: draws only the rows and columns in sight', () => {
  const page = openPage();
  page.send(RUN);
  const columns = Array.from({ length: 100 }, (_, i) => ({ name: `C${i}`, type: 'INTEGER', numeric: true }));
  page.send(state({ results: [view({ columns })] }));
  page.send({ type: 'rows', result: 0, from: 0, rows: Array.from({ length: 1000 }, (_, row) => columns.map((_c, i) => `${row}/${i}`)) });
  const cells = page.cells();
  assert.ok(cells.length <= 10 && cells[0].length <= 8, `${cells.length} rows, ${cells[0].length} columns`);
  const grid = page.byId('grid');
  Object.assign(grid, { scrollTop: 500 * ROW, scrollLeft: 60 * 50 });
  grid.send('scroll');
  assert.ok(page.cells().flat().includes('500/50'));
  assert.equal(page.byId('space').style.height, `${1001 * ROW}px`);
});

test('grid: keys move the active cell, select, copy and open', () => {
  const page = shown();
  const active = (): string => page.cells().flat().find((c) => c.endsWith('!'))!;
  for (const [key, init, at] of [['ArrowDown', {}, '2*!'], ['ArrowRight', {}, 'NULL*!'], ['ArrowRight', {}, 'NULL*!'], ['Home', {}, '2*!'], ['End', { ctrlKey: true }, 'two\u21b5lines*!'], ['ArrowUp', { ctrlKey: true }, 'a*!'], ['PageDown', {}, '4*!'], ['Home', { ctrlKey: true }, '1*!']] as const) {
    assert.equal(page.key(key, init), true, key);
    if (key !== 'PageDown') assert.equal(active(), at, key);
  }
  page.key('ArrowDown', { shiftKey: true });
  page.key('ArrowRight', { shiftKey: true });
  assert.deepEqual(page.cells().slice(0, 3), [['1*', 'a*'], ['2*', 'NULL*!'], ['3', '']]);
  page.key('c', { ctrlKey: true });
  page.key('a', { ctrlKey: true });
  page.byId('copy-headers').send('click');
  page.send({ type: 'copy', form: 'markdown' });
  page.key('Home', { ctrlKey: true });
  page.key('Enter');
  const whole = { top: 0, bottom: 4, left: 0, right: 1 };
  assert.deepEqual(requests(page), [
    { type: 'copy', result: 0, range: { top: 0, bottom: 1, left: 0, right: 1 }, form: 'cells', run: 4 },
    { type: 'copy', result: 0, range: whole, form: 'headers', run: 4 },
    { type: 'copy', result: 0, range: whole, form: 'markdown', run: 4 },
    { type: 'open', result: 0, row: 0, column: 0, run: 4 },
  ]);
  assert.equal(page.key('Tab'), false);
});

test('grid: the pointer selects cells, rows and columns, changes a width and opens a value', () => {
  const page = shown();
  // the first column is 60 wide, and the numbers of the rows take 32
  const [first, second] = [10, 70];
  page.press(1, second);
  assert.equal(page.cells()[1][1], 'NULL*!');
  page.press(3, first, { shiftKey: true });
  assert.deepEqual(page.cells().flat().filter((c) => c.includes('*')).length, 6);
  // a click with the right button inside keeps the selection
  page.press(2, second, { button: 2 });
  assert.deepEqual(page.cells().flat().filter((c) => c.includes('*')).length, 6);
  page.press(0, first, { button: 2 });
  assert.deepEqual(page.cells().flat().filter((c) => c.includes('*')), ['1*!']);
  page.press(-1, second);
  assert.deepEqual(page.cells().map((row) => row[1].includes('*')), [true, true, true, true, true]);
  page.press(2, -30);
  assert.deepEqual(page.cells()[2], ['3*', '*!']);
  page.press(-1, -30);
  assert.equal(page.cells().flat().every((c) => c.includes('*')), true);
  const grid = page.byId('grid');
  grid.send('pointerdown', { clientX: 32 + 58, clientY: 5 });
  grid.send('pointermove', { clientX: 32 + 98, clientY: 5 });
  grid.send('pointerup');
  assert.equal(page.byId('columns').children[1].style.width, '100px');
  page.press(1, first, { detail: 2 });
  assert.deepEqual(requests(page), [{ type: 'open', result: 0, row: 1, column: 0, run: 4 }]);
});

test('grid: the end of the rows asks for more, once, and says why there are none', () => {
  const page = shown(Array.from({ length: 1000 }, (_, i) => [String(i), 'x']), { open: true, results: [view({ more: true })] });
  assert.deepEqual([requests(page), page.byId('count').textContent], [[], 'First 1,000 rows']);
  page.key('End', { ctrlKey: true });
  page.key('ArrowUp');
  assert.deepEqual(requests(page), [{ type: 'more', result: 0, run: 4 }]);
  page.send(state({ open: true, results: [view({ more: true })] }));
  page.send({ type: 'rows', result: 0, from: 1000, rows: [['1000', 'y']] });
  assert.equal(page.byId('count').textContent, 'First 1,001 rows');
  const texts: [Partial<Extract<ToResults, { type: 'state' }>>, RegExp][] = [
    [{ open: true, results: [view({ more: true, full: true })] }, /takes no more\. The export gets all rows/],
    [{ open: false, results: [view({ more: true })] }, /result is closed/],
    [{ open: false, results: [view({ problem: 'gone' })] }, /could not be read: gone/],
    [{ open: false }, /^1,001 rows$/],
  ];
  const before = requests(page).length;
  for (const [own, text] of texts) {
    page.send(state(own));
    page.key('End', { ctrlKey: true });
    assert.match(page.byId('count').textContent, text);
  }
  assert.equal(requests(page).length, before);
});

test('grid: asks for rows that the extension has, also when the result is closed or the grid is full', () => {
  const page = shown(Array.from({ length: 50 }, (_, i) => [String(i), 'x']), { open: false, results: [view({ more: true, waiting: true, full: true })] });
  // small pages come early enough, but not all at once
  assert.deepEqual([requests(page), page.byId('count').textContent], [[], 'First 50 rows']);
  page.key('End', { ctrlKey: true });
  assert.deepEqual(requests(page), [{ type: 'more', result: 0, run: 4 }]);
  page.send({ type: 'rows', result: 0, from: 50, rows: [['50', 'y']] });
  page.send(state({ results: [view({ more: true, full: true })] }));
  assert.match(page.byId('count').textContent, /^First 51 rows: the view takes no more/);
  assert.equal(requests(page).length, 1);
});

test('export: a form with the last options, for all rows or the selected cells', () => {
  const page = shown();
  const at = (id: string): FakeElement => page.byId(`export-${id}`);
  const click = (id: string): unknown => page.byId(id).send('click');
  assert.deepEqual([at('form').hidden, page.byId('export').getAttribute('aria-expanded')], [true, 'false']);
  at('cells').value = 'selected';
  click('export');
  // the last options, but not the last choice of cells
  assert.deepEqual([at('form').hidden, page.byId('export').getAttribute('aria-expanded'), page.focused(), at('cells').value, at('format').value, at('csv').hidden], [false, 'true', 'export-format', 'all', 'json', true]);
  assert.deepEqual([at('delimiter').value, at('null').value, at('header').checked, at('mark').checked], [';', '-', true, false]);
  at('form').send('submit');
  assert.deepEqual([at('form').hidden, page.focused()], [true, 'grid']);
  page.key('ArrowDown', { shiftKey: true });
  click('export');
  assert.equal(at('selected').textContent, 'Selected cells (2 rows, 1 column)');
  Object.assign(at('format'), { value: 'csv.gz' }).send('change');
  assert.equal(at('csv').hidden, false);
  at('cells').value = 'selected';
  at('form').send('submit');
  click('export');
  assert.equal(at('form').send('keydown', { key: 'Escape' }).defaultPrevented, true);
  click('export');
  click('export-dismiss');
  assert.equal(at('form').hidden, true);
  const options = { format: 'json', delimiter: ';', mark: false, header: true, nullText: '-' };
  assert.deepEqual(requests(page), [
    { type: 'export', result: 0, options, run: 4 },
    { type: 'export', result: 0, options: { ...options, format: 'csv.gz' }, range: { top: 0, bottom: 1, left: 0, right: 0 }, run: 4 },
  ]);
});

test('form: sends the values with NULL apart from an empty text, and shows the problems', () => {
  const page = openPage();
  page.send(RUN);
  page.send(state({ running: true, open: true, statements: [statement({ state: 'running' })], results: [] }));
  const fields = [{ name: 'ID', type: 'INTEGER', value: '' }, { name: 'NAME', type: 'NVARCHAR(20)', value: null }];
  page.send({ type: 'form', form: { statement: 'INSERT', line: 3, fields } });
  assert.deepEqual([page.byId('form').hidden, page.byId('messages').hidden, page.byId('cancel').hidden, page.byId('status').textContent, page.focused()], [false, true, true, 'Waiting for the values of the statement', 'value-0']);
  const boxes = page.byId('fields').children.map((field) => field.children[2].children[0]);
  assert.deepEqual(boxes.map((b) => b.checked), [false, true]);
  assert.equal(page.byId('value-1').disabled, true);
  // a new line in a text
  assert.equal(page.byId('value-0').send('keydown', { key: 'Enter', shiftKey: true }).defaultPrevented, false);
  page.byId('value-0').value = 'x';
  assert.equal(page.byId('value-0').send('keydown', { key: 'Enter' }).defaultPrevented, true);
  page.send({ type: 'form', form: { statement: 'INSERT', line: 3, fields: [fields[0], { ...fields[1], value: 'long', problem: 'too long' }] } });
  assert.deepEqual([page.focused(), page.byId('value-1').getAttribute('aria-describedby'), page.byId('fields').children[1].children[3].textContent], ['value-1', 'problem-1', 'too long']);
  page.enter();
  assert.equal(page.focused(), 'value-1');
  page.byId('form').send('submit');
  page.byId('value-0').send('keydown', { key: 'Escape' });
  assert.deepEqual(requests(page), [{ type: 'values', values: ['x', null], run: 4 }, { type: 'values', values: ['', 'long'], run: 4 }, { type: 'cancel', run: 4 }]);
  page.send({ type: 'form' });
  page.send(state());
  page.send({ type: 'rows', result: 0, from: 0, rows: ROWS });
  assert.deepEqual([page.byId('form').hidden, page.byId('result').hidden, page.focused()], [true, false, 'grid']);
});

// ---- data preview (data-preview.md) --------------------------------------------------------------------------------------

const preview = (own: Partial<PreviewView> = {}): ToResults => ({ type: 'preview', object: 'SHOP.ORDERS', connection: 'DEV', role: 'test', state: 'done', time: 5, filters: [], order: [], limit: 100, parameters: false, ...own });
const PREVIEWED = view({
  columns: [
    { name: 'ID', type: 'INTEGER', numeric: true, operators: ['=', '<>', '<', '<=', '>', '>=', 'null', 'notNull'], sortable: true },
    { name: 'NAME', type: 'NVARCHAR(20)', numeric: false, operators: ['=', '<>', 'contains', 'starts', 'null', 'notNull'], sortable: true },
    { name: 'NOTE', type: 'NCLOB', numeric: false, operators: ['contains', 'starts', 'null', 'notNull'], sortable: false },
  ],
});
const PREVIEW_ROWS: CellView[][] = [['1', 'a', ['long']], ['2', null, 'x'], ['3', '', 'two\nlines']];

/** The messages of one query, as a tab sends them. */
function reads(page: Page, run: number, own: Partial<PreviewView> = {}, rows = PREVIEW_ROWS, result = PREVIEWED): void {
  page.send(preview({ ...own, state: 'running', time: undefined }));
  page.send(preview(own));
  page.send({ ...RUN, run } as ToResults);
  page.send(state({ results: [result] }));
  page.send({ type: 'rows', result: 0, from: 0, rows });
}
function previewed(own: Partial<PreviewView> = {}): Page {
  const page = openPage('preview');
  page.send(preview({ ...own, state: 'waiting', time: undefined }));
  reads(page, 1, own);
  return page;
}
/** The texts of the conditions in the form, as `<column> <operator> <value>`. */
const conditionsOf = (page: Page): string[] => page.byId('conditions').children.map((row) => row.children.slice(0, 3).filter(({ hidden }) => !hidden).map(({ value }) => value).join(' '));
const headers = (page: Page): (string | null)[] => page.byId('columns').children.slice(1).map((header) => header.getAttribute('aria-sort'));

const plan = (own: Partial<PlanView> = {}): ToResults => ({
  type: 'plan', title: 'Plan', statement: 0, summary: 'Estimated cost 1',
  nodes: [{ depth: 0, name: 'PROJECT', object: '', engine: 'HEX', rows: '1', cost: '1', share: '100%', percent: 100, cross: false, large: false, facts: [] }], ...own,
});

test('plan: has a tab instead of a grid, and the messages say what was explained', () => {
  const page = openPage();
  page.send({ ...RUN, explains: true });
  page.send(state({ running: true, open: true, statements: [statement({ state: 'running', time: undefined }), statement({ state: 'waiting', time: undefined })], results: [] }));
  assert.equal(page.byId('status').textContent, 'Explaining statement 1 of 2');
  assert.equal(page.byId('statements').children[0].children[2].textContent, 'Explaining');
  page.send(plan({ title: 'Plan 1' }));
  page.send(plan({ title: 'Plan 2', statement: 1, summary: 'Estimated cost 2' }));
  page.send(state({ statements: [statement(), statement()], results: [] }));
  assert.deepEqual(page.byId('tabs').children.map(({ textContent }) => textContent), ['Messages', 'Plan 1', 'Plan 2']);
  assert.deepEqual(page.byId('statements').children.map((row) => row.children[2].textContent), ['Plan with 1 operator', 'Plan with 1 operator']);
  assert.deepEqual(['plan', 'result', 'messages'].map((id) => page.byId(id).hidden), [false, true, true]);
  page.byId('tabs').send('keydown', { key: 'ArrowRight' });
  assert.equal(page.byId('plan-summary').textContent, 'Estimated cost 2');
  page.byId('copy-plan').send('click');
  assert.deepEqual(requests(page), [{ type: 'copyPlan', run: 4, plan: 1 }]);
  // the next run has results again
  page.send({ ...RUN, run: 5 });
  page.send(state());
  assert.deepEqual([page.byId('tabs').children.map(({ textContent }) => textContent), page.byId('plan').hidden, page.byId('result').hidden], [['Messages', 'Result 1'], true, false]);
});

test('plan: an error comes first, and the plans before it stay', () => {
  const page = openPage();
  page.send({ ...RUN, explains: true });
  page.send(plan({ title: 'Plan 1' }));
  page.send(state({ statements: [statement(), statement({ state: 'failed', line: 5, error: { message: 'wrong', code: 260 } }), statement({ state: 'skipped', time: undefined })], results: [] }));
  assert.deepEqual([page.byId('messages').hidden, page.byId('plan').hidden, page.byId('status').textContent], [false, true, 'Error in line 5']);
  assert.deepEqual(page.byId('statements').children.map((row) => row.children[2].textContent), ['Plan with 1 operator', 'wrong (260)', 'Not explained']);
  page.byId('tab-0').send('click');
  assert.equal(page.byId('plan').hidden, false);
});

test('data preview: its page has the parts of the results, and words of its own', () => {
  const page = resultsPage(OPTIONS, 'preview');
  assert.deepEqual([...page.matchAll(/\sid="([\w-]+)"/g)].map(([, id]) => id), [...IDS.keys()]);
  assert.match(page, /<title>Data Preview<\/title>/);
  assert.doesNotMatch(page, /Run a statement of a SQL file/);
});

test('data preview: the object, its rows and the limit are shown, without tabs and messages', () => {
  const page = previewed();
  assert.deepEqual([page.byId('object').textContent, page.byId('connection').textContent, page.byId('role').textContent, page.byId('status').textContent], ['SHOP.ORDERS', 'DEV', 'Test', 'Done in 5 ms']);
  assert.deepEqual(['tabs', 'messages', 'problem', 'parameters', 'filter-form', 'limit', 'tools', 'result'].map((id) => page.byId(id).hidden), [true, true, true, true, true, true, false, false]);
  assert.deepEqual([page.cells().map((row) => row[0]), page.byId('count').textContent, page.byId('grid').getAttribute('aria-label')], [['1*!', '2', '3'], '3 rows', 'SHOP.ORDERS']);
  // the keys of the grid work without a click
  assert.equal(page.focused(), 'grid');
  page.enter();
  assert.equal(page.focused(), 'grid');
  reads(page, 2, { limit: 3 });
  assert.deepEqual([page.byId('count').textContent, page.byId('limit').hidden], ['First 3 rows', false]);
  page.byId('limit').send('click');
  page.byId('open-query').send('click');
  page.byId('refresh').send('click');
  assert.deepEqual(requests(page), [{ type: 'limit', run: 2 }, { type: 'openQuery', run: 2 }, { type: 'query', filters: [], order: [], run: 2 }]);
});

test('data preview: the rows stay while the next query runs, and when it fails', () => {
  const page = previewed();
  page.key('ArrowRight');
  page.send(preview({ state: 'running', time: undefined }));
  assert.deepEqual([page.byId('status').textContent, page.byId('cancel').hidden, page.byId('refresh').disabled, page.byId('result').hidden, page.cells().length], ['Reading the rows', false, true, false, 3]);
  // no second query
  page.key('s');
  page.byId('cancel').send('click');
  assert.deepEqual(requests(page), [{ type: 'cancel', run: 1 }]);
  page.send(preview({ state: 'failed', problem: 'invalid (7)' }));
  assert.deepEqual([page.byId('status').textContent, page.byId('problem').hidden, page.byId('problem').textContent, page.cells().length], ['The query failed', false, 'invalid (7)\nThe rows below are those of the query before.', 3]);
  reads(page, 2);
  assert.deepEqual([page.byId('problem').hidden, page.cells()[0][1]], [true, 'a*!'], 'the active cell keeps its column');

  const first = openPage('preview');
  first.send(preview({ state: 'failed', problem: 'The user TESTER of DEV has no SELECT privilege on SHOP.ORDERS.' }));
  assert.deepEqual([first.byId('problem').textContent, first.byId('filter').disabled, first.byId('refresh').disabled], ['The user TESTER of DEV has no SELECT privilege on SHOP.ORDERS.', true, false]);
});

test('data preview: a header sorts ascending, descending and not at all, with Shift in addition to the others', () => {
  const page = previewed();
  assert.deepEqual(headers(page), ['none', 'none', null]);
  const sort = (column: number, init = {}): void => void page.byId('columns').children[column + 1].querySelector('.sort')!.send('click', init);
  const sent = (): unknown => {
    const last = requests(page).at(-1)!;
    return last.type === 'query' && last.order.map(({ column, descending }) => `${column}${descending ? ' DESC' : ''}`).join(', ');
  };
  sort(0);
  assert.equal(sent(), 'ID');
  reads(page, 2, { order: [{ column: 'ID', descending: false }] });
  assert.deepEqual(headers(page), ['ascending', 'none', null]);
  sort(1, { shiftKey: true });
  assert.equal(sent(), 'ID, NAME');
  sort(1);
  assert.equal(sent(), 'NAME');
  // the key does it for the column of the active cell
  page.key('s');
  assert.equal(sent(), 'ID DESC');
  reads(page, 3, { order: [{ column: 'ID', descending: true }, { column: 'NAME', descending: false }] });
  assert.deepEqual([headers(page), page.byId('columns').children[2].querySelector('.place')!.textContent], [['descending', 'ascending', null], '2']);
  page.key('S', { shiftKey: true });
  assert.equal(sent(), 'NAME');
  page.key('s');
  assert.equal(sent(), '');
  // a large object cannot be sorted
  const count = requests(page).length;
  page.key('End');
  page.key('s');
  assert.equal(requests(page).length, count);
});

test('data preview: a condition starts with the active cell, and applies with Enter', () => {
  const page = previewed();
  const open = (...keys: string[]): string[] => {
    for (const key of keys) page.key(key);
    page.key('f');
    const shownNow = conditionsOf(page);
    page.byId('filter-form').send('keydown', { key: 'Escape' });
    return shownNow;
  };
  assert.deepEqual(open(), ['ID = 1']);
  assert.deepEqual([page.byId('filter-form').hidden, conditionsOf(page), page.focused()], [true, [], 'grid'], 'Escape drops what was not applied');
  assert.deepEqual(open('ArrowRight', 'ArrowDown'), ['NAME null']);
  assert.deepEqual(open('ArrowDown'), ['NAME = ']);
  // no equals for a large object, and only the first line of a longer value
  assert.deepEqual(open('ArrowRight'), ['NOTE starts two']);

  page.key('Home');
  page.byId('filter').send('click');
  assert.equal(page.byId('filter').getAttribute('aria-expanded'), 'true');
  const [row] = page.byId('conditions').children;
  const [column, operator, value] = row.children;
  // another column offers other comparisons
  column.value = 'NOTE';
  column.send('change');
  assert.deepEqual([operator.value, operator.children.map((option) => option.textContent)], ['contains', ['contains', 'starts with', 'is NULL', 'is not NULL']]);
  operator.value = 'notNull';
  operator.send('change');
  assert.equal(value.hidden, true);
  page.byId('filter-add').send('click');
  page.byId('filter-form').send('submit');
  const filters: FilterView[] = [{ column: 'NOTE', operator: 'notNull', value: '' }, { column: 'ID', operator: '=', value: '3' }];
  assert.deepEqual(requests(page).at(-1), { type: 'query', filters, order: [], run: 1 });
  reads(page, 2, { filters }, []);
  assert.deepEqual([page.byId('filter').children[1].textContent, conditionsOf(page), page.byId('count').textContent], ['Filter (2)', ['NOTE notNull', 'ID = 3'], '0 rows']);
  // the sort order takes what is typed along
  page.byId('conditions').children[0].querySelector('.remove')!.send('click');
  page.key('s');
  assert.deepEqual(requests(page).at(-1), { type: 'query', filters: [filters[1]], order: [{ column: 'ID', descending: false }], run: 2 });
  page.byId('filter-clear').send('click');
  assert.deepEqual(requests(page).at(-1), { type: 'query', filters: [], order: [], run: 2 });
});

test('data preview: a condition fits the row of the active cell, also when its value cannot be compared', () => {
  const ordered = ['=', '<>', '<', '<=', '>', '>=', 'null', 'notNull'] as const;
  const column = (name: string, type: string, operators: ResultView['columns'][number]['operators']): ResultView['columns'][number] => ({ name, type, numeric: false, operators, sortable: true });
  const columns = [
    column('X', 'DOUBLE', ordered),
    column('BYTES', 'VARBINARY(5000)', ordered),
    column('PICTURE', 'BLOB', ['null', 'notNull']),
    column('NOTE', 'NCLOB', ['contains', 'starts', 'null', 'notNull']),
    column('NAME', 'NVARCHAR(5000)', [...ordered, 'contains', 'starts']),
  ];
  const digits = '1'.padEnd(300, '0');
  const rows: CellView[][] = [
    // the view has only the beginning of a list
    [[digits], ['AB'.repeat(150)], '00FF', '', '\nafter'],
    ['1.5', '', null, 'text', ['x'.repeat(300)]],
  ];
  const startsIn = (of: CellView[][], row: number): (string | undefined)[] =>
    columns.map((_, i) => {
      const page = openPage('preview');
      page.send(preview({ state: 'waiting', time: undefined }));
      reads(page, 1, {}, of, view({ columns }));
      for (let n = 0; n < i; n++) page.key('ArrowRight');
      for (let n = 0; n < row; n++) page.key('ArrowDown');
      page.key('f');
      return conditionsOf(page)[0];
    });
  assert.deepEqual(startsIn(rows, 0), ['X notNull', 'BYTES notNull', 'PICTURE notNull', 'NOTE notNull', 'NAME notNull']);
  assert.deepEqual(startsIn(rows, 1), ['X = 1.5', 'BYTES = ', 'PICTURE null', 'NOTE starts text', `NAME starts ${'x'.repeat(300)}`]);
  assert.equal(startsIn([], 0)[0], 'X = ', 'without a row');
});

test('data preview: a wrong value is marked in its condition', () => {
  const page = previewed();
  page.byId('filter').send('click');
  page.byId('filter-add').send('click');
  page.send({ type: 'problems', problems: [null, 'Enter a whole number for INTEGER.'] });
  const [first, second] = page.byId('conditions').children;
  assert.deepEqual([first.classList.contains('wrong'), second.classList.contains('wrong'), second.querySelector('.problem')!.textContent, second.children[2].getAttribute('aria-invalid')], [false, true, 'Enter a whole number for INTEGER.', 'true']);
  page.byId('filter-form').send('submit');
  assert.equal(second.classList.contains('wrong'), false);
});

test('data preview: the input parameters are asked for before the rows, and a default can stay', () => {
  const page = openPage('preview');
  page.send(preview({ state: 'waiting', time: undefined, parameters: true }));
  const form: ToResults = {
    type: 'form',
    form: {
      object: 'SHOP.CV',
      fields: [
        { name: 'P', type: 'INTEGER', value: '4' },
        { name: 'Q', type: 'DATE', value: null, box: 'default' },
        { name: 'R', type: 'NVARCHAR(9)', value: 'oak\nelm', box: 'none', note: 'One value on each line' },
      ],
    },
  };
  page.send(form);
  assert.deepEqual([page.byId('form-title').textContent, page.byId('form-statement').hidden, page.byId('submit').textContent, page.byId('status').textContent, page.byId('filter').disabled], ['Input parameters of SHOP.CV', true, 'Show Rows', 'Waiting for the input parameters', true]);
  const fields = page.byId('fields').children;
  assert.deepEqual(fields.map((field) => field.querySelector('.null-box')?.children[1].textContent), ['NULL', 'Default', undefined]);
  assert.deepEqual([page.byId('value-1').disabled, page.byId('value-2').getAttribute('rows'), fields[2].querySelector('.note')!.textContent], [true, '2', 'One value on each line']);
  page.byId('form').send('submit');
  assert.deepEqual(requests(page), [{ type: 'values', values: ['4', null, 'oak\nelm'], run: 0 }]);
  page.send({ type: 'form' });
  reads(page, 1, { parameters: true });
  assert.deepEqual([page.byId('form').hidden, page.byId('result').hidden, page.byId('parameters').hidden, page.cells().length], [true, false, false, 3]);

  // back to the rows without a change
  page.byId('parameters').send('click');
  page.send(form);
  assert.equal(page.byId('result').hidden, true);
  page.byId('form').send('keydown', { key: 'Escape' });
  page.send({ type: 'form' });
  page.send(preview({ parameters: true }));
  assert.deepEqual([requests(page).slice(1), page.byId('result').hidden, page.byId('status').textContent], [[{ type: 'parameters', run: 1 }, { type: 'cancel', run: 1 }], false, 'Done in 5 ms']);
});

// ---- export of a table or view (data-export.md) ----------------------------------------------------------------------------

const exported = (own: Partial<ExportView> = {}): ToResults => ({ type: 'export', object: 'SHOP.ORDERS', connection: 'DEV', role: 'productive', options: readOptions({ format: 'jsonl', delimiter: ';' }), fields: [], ...own });
const TYPED_OPTIONS = { format: 'jsonl', delimiter: ';', mark: true, header: true, nullText: '' };

test('data export: its page has the same parts, with the options after the input parameters', () => {
  const page = resultsPage(OPTIONS, 'export');
  const ids = [...page.matchAll(/\sid="([\w-]+)"/g)].map(([, id]) => id);
  assert.deepEqual([...ids].sort(), [...IDS.keys()].sort());
  assert.ok(ids.indexOf('fields') < ids.indexOf('export-form') && ids.indexOf('export-form') < ids.indexOf('result'));
  assert.match(page, /<title>Export Data<\/title>/);
  assert.match(page, /<label hidden>Cells /);
  assert.doesNotMatch(PAGE, /<label hidden>Cells /);
});

test('data export: a table has only the options, and Enter and Escape end the form', () => {
  const page = openPage('export');
  page.send(exported());
  assert.deepEqual(['connection', 'role', 'form-title'].map((id) => page.byId(id).textContent), ['DEV', 'Productive', 'Export all rows of SHOP.ORDERS']);
  assert.deepEqual(['head', 'form', 'export-form'].map((id) => page.byId(id).hidden), [false, false, false]);
  assert.deepEqual(['form-buttons', 'form-statement', 'result', 'messages', 'tools', 'cancel', 'export-csv'].map((id) => page.byId(id).hidden), Array(7).fill(true));
  assert.deepEqual([page.focused(), page.byId('export-format').value], ['export-format', 'jsonl']);
  page.enter();
  assert.equal(page.focused(), 'export-format');
  page.byId('export-form').send('submit');
  assert.equal(page.byId('export-format').send('keydown', { key: 'Enter' }).defaultPrevented, true);
  assert.equal(page.byId('export-null').send('keydown', { key: 'Enter' }).defaultPrevented, false, 'the browser does it');
  page.byId('export-form').send('keydown', { key: 'Escape' });
  page.byId('export-dismiss').send('click');
  const request = { type: 'exportData' as const, options: TYPED_OPTIONS, values: [], run: 0 };
  assert.deepEqual(requests(page), [request, request, { type: 'cancel', run: 0 }, { type: 'cancel', run: 0 }]);
});

test('data export: the input parameters go with the options, and a wrong one is marked', () => {
  const page = openPage('export');
  const fields = [{ name: 'Q', type: 'DATE', value: null, box: 'default' as const }, { name: 'P', type: 'INTEGER', value: '4' }];
  page.send(exported({ fields }));
  assert.equal(page.focused(), 'export-format', 'the first field is off');
  page.byId('value-1').value = 'x';
  assert.equal(page.byId('value-1').send('keydown', { key: 'Enter', shiftKey: true }).defaultPrevented, false);
  assert.equal(page.byId('value-1').send('keydown', { key: 'Enter' }).defaultPrevented, true);
  page.send(exported({ options: readOptions({ format: 'csv' }), fields: [fields[0], { ...fields[1], value: 'x', problem: 'Enter a whole number.' }] }));
  assert.deepEqual([page.focused(), page.byId('value-1').value, page.byId('value-1').getAttribute('aria-describedby'), page.byId('export-csv').hidden], ['value-1', 'x', 'problem-1', false]);
  page.enter();
  assert.equal(page.focused(), 'value-1');
  page.byId('value-1').send('keydown', { key: 'Escape' });
  assert.deepEqual(requests(page), [{ type: 'exportData', options: TYPED_OPTIONS, values: [null, 'x'], run: 0 }, { type: 'cancel', run: 0 }]);
});

// ---- masks (catalog.md §6) ------------------------------------------------------------------------------------------------

test('data preview: the columns with masks are named and marked, also when they are known after the rows', () => {
  const page = openPage('preview');
  page.send({ type: 'preview', object: 'HR.PEOPLE', connection: 'DEV', role: 'development', state: 'done', time: 5, filters: [], order: [], limit: 1000, parameters: false });
  page.send({ ...RUN, run: 1 } as ToResults);
  page.send(state({ open: true }));
  page.send({ type: 'rows', result: 0, from: 0, rows: ROWS });
  const headers = (): string[] => page.byId('columns').children.slice(1).map(({ children, textContent, title }) => `${children.some((c) => c.classList.contains('codicon-eye-closed')) ? '*' : ''}${textContent}${children.map((c) => c.textContent).join('')}|${title.split('\n').slice(1).join('|')}`);
  const width = (): number => parseInt(page.byId('columns').children[2].style.width, 10);
  assert.deepEqual([page.byId('masked').hidden, headers()], [true, ['ID|INTEGER', 'NAME|NVARCHAR(20)']]);
  const before = width();
  const masks = (...columns: string[]): void => page.send({ type: 'masks', user: 'ANNA', columns });
  masks('NAME');
  assert.deepEqual([page.byId('masked').hidden, page.byId('masked').textContent, headers()], [false, 'The user ANNA gets masks instead of the real values: NAME', ['ID|INTEGER', '*NAME|NVARCHAR(20)|Masks instead of the real values']]);
  // the mark has a place, once
  masks('NAME');
  assert.equal(width(), before + 20);
  masks();
  assert.deepEqual([page.byId('masked').hidden, headers()], [true, ['ID|INTEGER', 'NAME|NVARCHAR(20)']]);
});

test('data export: the masks are named, and what the user typed stays', () => {
  const page = openPage('export');
  page.send(exported({ fields: [{ name: 'P', type: 'DATE', value: '' }] }));
  const field = page.byId('value-0');
  field.value = '2026-01-31';
  page.send({ type: 'masks', user: 'ANNA', columns: ['TAX_NO', 'IBAN'] });
  assert.deepEqual([page.byId('masked').hidden, page.byId('masked').textContent, page.byId('value-0').value], [false, 'The user ANNA gets masks instead of the real values, also in the file: TAX_NO, IBAN', '2026-01-31']);
});
