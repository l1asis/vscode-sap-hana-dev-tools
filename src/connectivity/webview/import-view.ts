/**
 * The script of the form for an import (docs/specs/connectivity/data-import.md §5). Runs in the webview, not in Node.js:
 * it imports types only, and the page defines `exports` for the module marker that the compiler writes.
 */
import type { ImportOptions, Matches } from '../data-import';
import type { FromImport, ImportRequest, ImportView, ToImport } from '../import-protocol';

(() => {
  const vscode = (globalThis as unknown as { acquireVsCodeApi(): { postMessage(message: FromImport): void } }).acquireVsCodeApi();
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const select = (id: string): HTMLSelectElement => $<HTMLSelectElement>(id);
  const input = (id: string): HTMLInputElement => $<HTMLInputElement>(id);
  const form = $<HTMLFormElement>('import-form');
  const ROLES = { development: 'Development', test: 'Test', productive: 'Productive' } as const;
  /** The value of a list for a column that gets nothing. */
  const NOTHING = '';

  let view: ImportView | undefined;
  /** The lists with the columns of the file, one for each column of the table. */
  let lists: HTMLSelectElement[] = [];

  const post = (request: ImportRequest): void => vscode.postMessage(request);
  const create = <T extends HTMLElement>(tag: string, className = '', text = ''): T => {
    const element = document.createElement(tag) as T;
    if (className) element.setAttribute('class', className);
    element.textContent = text;
    return element;
  };
  const cell = (child: HTMLElement | string, className = ''): HTMLElement => {
    const element = create('td', className, typeof child === 'string' ? child : '');
    if (typeof child !== 'string') element.appendChild(child);
    return element;
  };
  const count = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

  const matches = (): Matches => lists.map(({ value }) => (value === NOTHING ? null : Number(value)));
  const options = (): ImportOptions => ({
    delimiter: select('delimiter').value as ImportOptions['delimiter'],
    encoding: select('encoding').value as ImportOptions['encoding'],
    header: input('header').checked,
    nullText: input('null').value,
    mode: select('mode').value as ImportOptions['mode'],
  });

  // ---- columns ----------------------------------------------------------------------------------------------------------

  /** A value of the file in a cell: what stands for `NULL` looks different from a text. */
  function valueCell(value: string | null | undefined): HTMLElement {
    const element = cell(value === null ? 'NULL' : (value ?? '').replace(/\r\n|\r|\n/g, '\u21b5'), value === null ? 'value null' : 'value');
    if (value) element.title = value;
    return element;
  }

  /** Names the columns of the file that no column of the table takes, and the masked columns that get values. */
  function showUnused({ sources, columns, user }: ImportView): void {
    const used = new Set(matches());
    const masked = columns.filter((column, i) => column.masked && lists[i].value !== NOTHING).map(({ name }) => name);
    $('masked').hidden = !masked.length;
    $('masked').textContent = `The user ${user} gets masks instead of the real values: ${masked.join(', ')}. If the file has masks too, leave these columns out.`;
    const unused = sources.filter((_, i) => !used.has(i));
    $('unused').hidden = !unused.length;
    $('unused').textContent = `Not imported from the file: ${unused.join(', ')}`;
  }

  function showColumns(shown: ImportView): void {
    const { columns, sources, rows, matches: chosen } = shown;
    const before = lists.findIndex((list) => list === document.activeElement);
    lists = [];
    $('matches').replaceChildren(
      ...columns.map(({ name, type, key, needed, masked }, i) => {
        const row = create('tr');
        const label = create<HTMLLabelElement>('label', '', name);
        label.setAttribute('for', `match-${i}`);
        const names = cell(label);
        if (key) names.appendChild(create('span', 'mark', 'key'));
        if (masked) names.appendChild(create('span', 'mark', 'masked'));
        const list = create<HTMLSelectElement>('select');
        list.setAttribute('id', `match-${i}`);
        const offer = (...places: (number | typeof NOTHING)[]): void => {
          const { value } = list;
          list.replaceChildren(
            ...places.map((at) => {
              const option = create<HTMLOptionElement>('option', '', at === NOTHING ? '(leave out)' : sources[at]);
              option.value = String(at);
              return option;
            }),
          );
          list.value = value;
        };
        // all lists with all columns would be a million entries for a table with 1,000 columns
        offer(chosen[i] ?? NOTHING);
        list.value = String(chosen[i] ?? NOTHING);
        list.addEventListener('focus', () => list.children.length <= 1 && offer(NOTHING, ...sources.keys()));
        lists.push(list);
        const from = cell(list);
        const note = create('div', 'problem', 'Needs a value');
        from.appendChild(note);
        row.appendChild(names);
        row.appendChild(cell(type, 'type'));
        row.appendChild(from);
        /** What the choice gives: the first values, or that one is missing. */
        const showChoice = (): void => {
          const isOut = list.value === NOTHING;
          note.hidden = !needed || !isOut;
          row.replaceChildren(...[...row.children].slice(0, 3), ...[0, 1, 2].map((at) => (isOut || !rows[at] ? cell('', 'value') : valueCell(rows[at][Number(list.value)]))));
        };
        showChoice();
        list.addEventListener('change', () => {
          showChoice();
          showUnused(shown);
        });
        return row;
      }),
    );
    showUnused(shown);
    if (before >= 0) lists[before]?.focus();
  }

  // ---- state ------------------------------------------------------------------------------------------------------------

  function showState({ state, problem, problems }: ImportView): void {
    const isReady = state === 'ready';
    $('busy').hidden = isReady;
    $('status').textContent = state === 'checking' ? 'Checking the file' : state === 'sending' ? 'Importing' : '';
    for (const id of ['delimiter', 'encoding', 'header', 'null', 'mode', 'submit']) input(id).disabled = !isReady;
    for (const list of lists) list.disabled = !isReady;
    $('problem').hidden = problem === undefined;
    $('problem').textContent = problem ?? '';
    $('problems').hidden = !problems.length;
    $('problem-rows').replaceChildren(
      ...problems.map(({ line, column, value, problem: why }) => {
        const row = create('tr');
        for (const one of [cell(String(line), 'number'), cell(column ?? ''), cell(value ?? '', 'value'), cell(why)]) row.appendChild(one);
        return row;
      }),
    );
  }

  function show(message: ImportView): void {
    const isFirst = view === undefined;
    view = message;
    const { connection, role, file, object, others, options: shown, canReplace } = message;
    $('connection').textContent = connection;
    $('role').textContent = ROLES[role];
    $('role').setAttribute('class', `role-${role}`);
    $('title').textContent = `Import ${file} into ${object}`;
    select('delimiter').value = shown.delimiter;
    select('encoding').value = shown.encoding;
    input('header').checked = shown.header;
    input('null').value = shown.nullText;
    select('mode').value = shown.mode;
    (select('mode').children[1] as HTMLOptionElement).disabled = !canReplace;
    $('others').hidden = !others.length;
    $('others').textContent = `Not filled by an import: ${others.join(', ')}`;
    const wasBusy = $('busy').hidden === false;
    showColumns(message);
    showState(message);
    $('head').hidden = false;
    form.hidden = false;
    if (isFirst) select('delimiter').focus();
    // a disabled button loses the focus
    else if (wasBusy && message.state === 'ready') $('submit').focus();
    else if (message.state !== 'ready') $('cancel').focus();
  }

  // ---- what the user does -------------------------------------------------------------------------------------------------

  const submit = (): void => {
    if (view?.state === 'ready') post({ type: 'submit', options: options(), matches: matches() });
  };
  for (const id of ['delimiter', 'encoding', 'header', 'null']) $(id).addEventListener('change', () => post({ type: 'options', options: options(), matches: matches() }));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') post({ type: 'cancel' });
    // a list would open. An open one gets its keys itself
    else if (event.key === 'Enter' && (event.target as HTMLElement).tagName.toLowerCase() === 'select') submit();
    else return;
    event.preventDefault();
  });
  $('cancel').addEventListener('click', () => post({ type: 'cancel' }));
  // a browser ignores a call of focus() while the focus is outside of this page
  addEventListener('focus', () => {
    if (!document.activeElement || document.activeElement === document.body) (view?.state === 'ready' ? select('delimiter') : $('cancel')).focus();
  });

  addEventListener('message', ({ data }: MessageEvent<ToImport>) => {
    if (data.type === 'import') show(data);
    else if (view?.state !== 'ready') $('status').textContent = `${view?.state === 'checking' ? 'Checked' : 'Sent'} ${count(data.rows, 'row')}`;
  });
  vscode.postMessage({ type: 'ready' });
})();
