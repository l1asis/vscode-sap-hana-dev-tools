/** The compiled script of the form for an import, on a small stand-in for its page. Spec: docs/specs/connectivity/data-import.md §5. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vm from 'node:vm';
import { ENCODINGS } from '../src/connectivity/csv-file';
import { IMPORT_STYLES, IMPORT_VIEW_PATH, importPage } from '../src/connectivity/import-page';
import type { FromImport, ImportRequest, ImportView, ToImport } from '../src/connectivity/import-protocol';
import { REPO_ROOT } from './helpers/conformance';
import { FakeElement } from './helpers/fake-page';

const PAGE = importPage({ cspSource: 'https://csp.test', nonce: 'N0NCE', resource: (p) => `https://res.test/${p}` });
/** The elements of the page with an id: the tag, and whether each is hidden at the start. */
const IDS = [...PAGE.matchAll(/<(\w+)[^>]*\sid="([\w-]+)"[^>]*>/g)].map(([tag, name, id]) => ({ id, name, hidden: / hidden>/.test(tag) }));

interface Page {
  readonly byId: (id: string) => FakeElement;
  readonly requests: () => ImportRequest[];
  readonly posted: FromImport[];
  readonly send: (message: ToImport) => void;
  readonly focused: () => string | null | undefined;
  readonly enter: () => void;
  /** The texts of the table with the columns: the name, the type, and the first rows. */
  readonly table: () => string[][];
}

function openPage(): Page {
  let active: FakeElement | undefined;
  const create = (tag: string): FakeElement => {
    const element = new FakeElement(tag);
    element.focus = () => void (active = element);
    return element;
  };
  const elements = new Map(
    IDS.map(({ id, name, hidden }) => {
      const element = create(name);
      element.setAttribute('id', id);
      element.hidden = hidden;
      return [id, element];
    }),
  );
  const form = elements.get('import-form')!;
  for (const [id, element] of elements) if (!['import-form', 'head', 'connection', 'role', 'busy', 'status'].includes(id)) form.appendChild(element);
  for (let i = 0; i < 2; i++) elements.get('mode')!.appendChild(create('option'));
  const byId = (id: string): FakeElement => elements.get(id) ?? elements.get('matches')!.querySelector(`#${id}`) ?? assert.fail(`the page has no ${id}`);
  const posted: FromImport[] = [];
  const window = new FakeElement();
  vm.runInNewContext(fs.readFileSync(path.join(REPO_ROOT, IMPORT_VIEW_PATH), 'utf8'), {
    exports: {},
    acquireVsCodeApi: () => ({ postMessage: (m: FromImport) => posted.push(JSON.parse(JSON.stringify(m)) as FromImport) }),
    addEventListener: (type: string, listener: () => void) => window.addEventListener(type, listener),
    document: {
      getElementById: byId,
      createElement: create,
      get activeElement() {
        return active;
      },
    },
  });
  return {
    byId,
    posted,
    requests: () => posted.filter((m): m is ImportRequest => m.type !== 'ready'),
    send: (data) => void window.send('message', { data }),
    focused: () => active?.getAttribute('id'),
    enter: () => {
      active = undefined;
      window.send('focus');
    },
    table: () => byId('matches').children.map(({ children }) => [children[0].children[0].textContent, children[1].textContent, ...children.slice(3).map(({ textContent }) => textContent)]),
  };
}

const OPTIONS: ImportView['options'] = { encoding: 'utf-8', delimiter: ';', nullText: '', header: true, mode: 'insert' };
const VIEW: ImportView = {
  object: 'SHOP.ORDERS', connection: 'DEV', user: 'ANNA', role: 'productive', file: 'orders.csv', options: OPTIONS, others: ['TOTAL'], canReplace: true,
  columns: [{ name: 'ID', type: 'INTEGER', key: true, needed: true, masked: false }, { name: 'NAME', type: 'NVARCHAR(20)', key: false, needed: false, masked: false }],
  sources: ['ID', 'NAME', 'NOTE'], rows: [['1', null, 'x'], ['2', 'two\nlines', 'y']], matches: [0, 1], state: 'ready', problems: [],
};
const view = (own: Partial<ImportView> = {}): ToImport => ({ type: 'import', ...VIEW, ...own });

test('import page: only local scripts and styles, every file is there, and every encoding can be chosen', () => {
  assert.match(PAGE, /script-src 'nonce-N0NCE'/);
  assert.doesNotMatch(PAGE, /style="|\son\w+="/);
  for (const file of [IMPORT_VIEW_PATH, ...IMPORT_STYLES]) {
    assert.ok(PAGE.includes(`https://res.test/${file}`), file);
    assert.ok(fs.existsSync(path.join(REPO_ROOT, file)), file);
  }
  for (const encoding of Object.keys(ENCODINGS)) assert.ok(PAGE.includes(`<option value="${encoding}">`), encoding);
});

test('import form: shows the file, the columns and the first rows', () => {
  const page = openPage();
  assert.deepEqual(page.posted, [{ type: 'ready' }]);
  assert.equal(page.byId('import-form').hidden, true);
  page.send(view());
  assert.deepEqual(['connection', 'role', 'title', 'unused', 'others'].map((id) => page.byId(id).textContent), ['DEV', 'Productive', 'Import orders.csv into SHOP.ORDERS', 'Not imported from the file: NOTE', 'Not filled by an import: TOTAL']);
  assert.deepEqual(['head', 'import-form', 'busy', 'problem', 'problems'].map((id) => page.byId(id).hidden), [false, false, true, true, true]);
  assert.deepEqual(page.table(), [['ID', 'INTEGER', '1', '2', ''], ['NAME', 'NVARCHAR(20)', 'NULL', 'two\u21b5lines', '']]);
  // a list gets all columns only when somebody uses it
  assert.deepEqual(page.byId('match-1').children.map(({ textContent }) => textContent), ['NAME']);
  page.byId('match-1').send('focus');
  assert.equal(page.byId('match-1').value, '1');
  assert.deepEqual(page.byId('match-1').children.map(({ textContent }) => textContent), ['(leave out)', 'ID', 'NAME', 'NOTE']);
  assert.equal(page.focused(), 'delimiter');
  page.enter();
  assert.equal(page.focused(), 'delimiter');
  page.send(view({ canReplace: false, others: [] }));
  assert.deepEqual([page.byId('mode').children[1].disabled, page.byId('others').hidden], [true, true]);
});

test('import form: another match shows its values, and a column that needs one says so', () => {
  const page = openPage();
  page.send(view());
  const list = page.byId('match-0');
  const note = list.parent!.children[1];
  assert.equal(note.hidden, true);
  list.value = '';
  list.send('change');
  assert.deepEqual([note.hidden, page.table()[0].slice(2), page.byId('unused').textContent], [false, ['', '', ''], 'Not imported from the file: ID, NOTE']);
  list.value = '2';
  list.send('change');
  assert.deepEqual([note.hidden, page.table()[0].slice(2)], [true, ['x', 'y', '']]);
  page.byId('import-form').send('submit');
  assert.deepEqual(page.requests(), [{ type: 'submit', options: OPTIONS, matches: [2, 1] }]);
});

test('import form: a masked column has a mark, and a warning while it gets values', () => {
  const page = openPage();
  page.send(view());
  assert.equal(page.byId('masked').hidden, true);
  page.send(view({ columns: VIEW.columns.map((column) => ({ ...column, masked: column.name === 'NAME' })) }));
  const marks = (): string[][] => page.byId('matches').children.map(({ children }) => children[0].children.slice(1).map(({ textContent }) => textContent));
  assert.deepEqual(marks(), [['key'], ['masked']]);
  assert.deepEqual([page.byId('masked').hidden, page.byId('masked').textContent], [false, 'The user ANNA gets masks instead of the real values: NAME. If the file has masks too, leave these columns out.']);
  const list = page.byId('match-1');
  list.value = '';
  list.send('change');
  assert.equal(page.byId('masked').hidden, true);
  list.value = '2';
  list.send('change');
  assert.equal(page.byId('masked').hidden, false);
});

test('import form: an option reads the file again, and Enter and Escape end the form', () => {
  const page = openPage();
  page.send(view());
  page.byId('encoding').value = 'windows-1252';
  page.byId('encoding').send('change');
  page.byId('mode').value = 'upsert';
  // the browser sends the form for Enter in a text field, and opens a list
  assert.equal(page.byId('null').send('keydown', { key: 'Enter' }).defaultPrevented, false);
  assert.equal(page.byId('match-1').send('keydown', { key: 'Enter' }).defaultPrevented, true);
  page.byId('match-1').send('keydown', { key: 'Escape' });
  page.byId('cancel').send('click');
  const options = { ...OPTIONS, encoding: 'windows-1252' };
  assert.deepEqual(page.requests(), [{ type: 'options', options, matches: [0, 1] }, { type: 'submit', options: { ...options, mode: 'upsert' }, matches: [0, 1] }, { type: 'cancel' }, { type: 'cancel' }]);
});

test('import form: while it runs only Cancel works, and then the problems are listed', () => {
  const page = openPage();
  page.send(view());
  page.send(view({ state: 'checking' }));
  assert.deepEqual([page.byId('status').textContent, page.byId('busy').hidden, page.focused()], ['Checking the file', false, 'cancel']);
  for (const id of ['delimiter', 'encoding', 'header', 'null', 'mode', 'submit', 'match-0']) assert.equal(page.byId(id).disabled, true, id);
  page.byId('import-form').send('submit');
  assert.deepEqual(page.requests(), []);
  page.send({ type: 'progress', rows: 12_000 });
  assert.equal(page.byId('status').textContent, 'Checked 12,000 rows');
  page.send(view({ state: 'sending' }));
  page.send({ type: 'progress', rows: 1 });
  assert.equal(page.byId('status').textContent, 'Sent 1 row');
  page.send(view({ problem: '2 problems in the file. Nothing was sent.', problems: [{ line: 3, column: 'ID', value: 'x', problem: 'Enter a whole number for INTEGER.' }, { line: 4, problem: 'The row has 2 values instead of 3.' }] }));
  assert.deepEqual([page.byId('status').textContent, page.byId('busy').hidden, page.byId('submit').disabled, page.byId('match-0').disabled, page.focused()], ['', true, false, false, 'submit']);
  assert.equal(page.byId('problem').textContent, '2 problems in the file. Nothing was sent.');
  assert.deepEqual(page.byId('problem-rows').children.map(({ children }) => children.map(({ textContent }) => textContent)), [['3', 'ID', 'x', 'Enter a whole number for INTEGER.'], ['4', '', '', 'The row has 2 values instead of 3.']]);
  page.send({ type: 'progress', rows: 5 });
  assert.equal(page.byId('status').textContent, '', 'a late one');
});
