/**
 * The compiled script of the view SAP HANA Results, on a small stand-in for its page: the messages, the tabs, the grid
 * with its keys and clicks, and the form for the values. Spec: docs/specs/connectivity/run-sql.md §3, §4.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { resultsPage, RESULTS_STYLES, RESULTS_VIEW_PATH } from '../src/connectivity/results-page';
import { readOptions } from '../src/connectivity/export-formats';
import type { CellView, FromResults, ResultView, StatementView, ToResults } from '../src/connectivity/results-protocol';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement } from './helpers/fake-page';

const PAGE = resultsPage({ cspSource: 'https://csp.test', nonce: 'N0NCE', resource: (p) => `https://res.test/${p}` });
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

function openPage(): Page {
  let active: FakeElement | undefined;
  const create = (tag: string): FakeElement => {
    const element = new FakeElement(tag);
    element.focus = () => void (active = element);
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
  const find = (id: string): FakeElement | null => ['tabs', 'fields'].map((parent) => elements.get(parent)!.querySelector(`#${id}`)).find((e) => e) ?? null;
  byId('form').appendChild(byId('fields'));
  Object.assign(byId('grid'), { clientWidth: 400, clientHeight: ROW * 5 });
  const posted: FromResults[] = [];
  const window = new FakeElement();
  vm.runInNewContext(fs.readFileSync(path.join(REPO_ROOT, RESULTS_VIEW_PATH), 'utf8'), {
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
  for (const file of [RESULTS_VIEW_PATH, ...RESULTS_STYLES]) {
    assert.ok(PAGE.includes(`https://res.test/${file}`), file);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, file)), file);
  }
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
