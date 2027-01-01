/**
 * The script of the view SAP HANA Results (docs/specs/connectivity/run-sql.md §3, §4) and of a data preview
 * (docs/specs/connectivity/data-preview.md §4): the messages, the forms for values and conditions, and a grid that draws
 * only the cells in sight. An export of a table or view has only its form (docs/specs/connectivity/data-export.md §2).
 * Runs in the webview, not in Node.js: it imports types only, and the page defines `exports` for the module marker that the compiler writes.
 */
import type { CellView, ExportView, FieldView, FilterOperator, FilterView, FormView, FromResults, PlanView, PreviewView, ResultsRequest, ResultView, SortView, StatementView, ToResults } from '../results-protocol';
import type { ExportOptions } from '../export-formats';
import type { CellRange, CopyForm } from '../sql-run';
import type { PlanPage } from './plan-view';

(() => {
  type VsCode = { postMessage(message: FromResults): void };
  interface Cell {
    readonly row: number;
    readonly column: number;
  }
  interface Shown {
    view: ResultView;
    readonly rows: (readonly CellView[])[];
    readonly widths: number[];
    /** The selection goes from here to `active`. */
    anchor: Cell;
    active: Cell;
    /** The next rows are on their way. */
    asked: boolean;
    top: number;
    left: number;
  }
  /** A number is the one of a result, or of a plan: a run has either. */
  type Tab = 'messages' | number;

  const ROW = 22;
  const MIN_WIDTH = 60;
  const MAX_WIDTH = 360;
  /** What the arrow for the sort order needs in a header, in pixels. */
  const ARROW_WIDTH = 20;
  /** What the mark for masks needs there. */
  const MASK_WIDTH = 20;
  /** Rows that are drawn above and below those in sight. */
  const MARGIN = 5;
  /** The next page is read when fewer rows are left below, or less than a fifth of all: wide rows come in small pages. */
  const AHEAD = 200;
  /** From here to the right edge of a header, the pointer changes the width of the column. */
  const EDGE = 5;
  /** The rows whose texts give the first width of a column. */
  const MEASURED = 50;

  const vscode = (globalThis as unknown as { acquireVsCodeApi(): VsCode }).acquireVsCodeApi();
  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const grid = $('grid');
  const space = $('space');
  const columnsRow = $('columns');
  const rowsBox = $('rows');
  const tabs = $('tabs');
  const status = $('status');
  const clock = $('clock');
  const form = $<HTMLFormElement>('form');
  const exportForm = $<HTMLFormElement>('export-form');
  const filterForm = $<HTMLFormElement>('filter-form');
  /** The page of a data preview: one result, without tabs and messages. */
  const isPreview = $('head').getAttribute('data-kind') === 'preview';
  /** The page of an export: only the forms for the input parameters and the options. */
  const isExport = $('head').getAttribute('data-kind') === 'export';

  let run = 0;
  let running = false;
  let open = false;
  let statements: readonly StatementView[] = [];
  let results: Shown[] = [];
  let plans: PlanView[] = [];
  /** The run asks for plans. */
  let explains = false;
  let tab: Tab = isPreview ? 0 : 'messages';
  let preview: PreviewView | undefined;
  /** The columns with masks instead of values. */
  let masks: ReadonlySet<string> = new Set();
  /** The rows before, whose columns can be the same. */
  let before: Shown | undefined;
  /** The user chose a tab during the run. */
  let chosen = false;
  let asksValues = false;
  /** The form had the focus: the results get it. */
  let focusNext = false;
  /** When the statement that runs started. */
  let since = 0;
  let current = -1;
  /** The width of the column with the numbers of the rows. */
  let gutter = 40;

  const post = (request: ResultsRequest): void => vscode.postMessage({ ...request, run });
  const create = (tag: string, className = '', text = ''): HTMLElement => {
    const element = document.createElement(tag);
    if (className) element.setAttribute('class', className);
    element.textContent = text;
    return element;
  };
  const count = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
  const duration = (ms: number): string => {
    if (ms < 1000) return `${Math.round(ms)} ms`;
    const seconds = ms / 1000;
    return seconds < 60 ? `${seconds.toFixed(seconds < 10 ? 2 : 1)} s` : `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`;
  };
  const shown = (): Shown | undefined => (typeof tab === 'number' ? results[tab] : undefined);
  const shownPlan = (): PlanView | undefined => (typeof tab === 'number' ? plans[tab] : undefined);
  const planPage = (globalThis as unknown as { openPlan(copy: () => void): PlanPage }).openPlan(() => post({ type: 'copyPlan', plan: tab as number }));

  // ---- header and messages ------------------------------------------------------------------------------------------

  const tick = (): void => {
    const time = Date.now() - since;
    // a fast statement has none, so that nothing flickers
    clock.textContent = running && !asksValues && time >= 1000 ? `${Math.floor(time / 1000)} s` : '';
  };

  function showStatus(): void {
    if (isPreview) return showPreviewStatus();
    const at = statements.findIndex(({ state }) => state === 'running');
    const total = statements.reduce((sum, { time = 0 }) => sum + time, 0);
    const failed = statements.find(({ state }) => state === 'failed');
    const cancelled = statements.some(({ state }) => state === 'cancelled');
    const skipped = statements.some(({ state }) => state === 'skipped');
    const which = statements.length > 1 ? `statement ${at + 1} of ${statements.length}` : 'the statement';
    status.textContent = running
      ? asksValues
        ? `Waiting for the values of ${which}`
        : `${explains ? 'Explaining' : 'Running'} ${which}`
      : failed
        ? `Error in line ${failed.line}`
        : cancelled
          ? 'Cancelled'
          : skipped
            ? 'Stopped'
            : `Done in ${duration(total)}`;
    $('busy').hidden = !running || asksValues;
    // the form has a button of its own
    $('cancel').hidden = !running || asksValues;
    tick();
  }

  function outcome({ state, affected, error }: StatementView, index: number): string {
    const own = results.filter(({ view }) => view.statement === index);
    if (error) return error.code === undefined ? error.message : `${error.message} (${error.code})`;
    if (state === 'waiting') return 'Waiting';
    if (state === 'running') return explains ? 'Explaining' : 'Running';
    if (state === 'cancelled') return 'Cancelled';
    if (state === 'skipped') return explains ? 'Not explained' : 'Not run';
    const plan = plans.find((one) => one.statement === index);
    if (plan) return `Plan with ${count(plan.nodes.length, 'operator')}`;
    if (affected !== undefined) return `${count(affected, 'row')} affected`;
    if (own.length === 1) return `${own[0].view.more || own[0].view.waiting ? 'First ' : ''}${count(own[0].rows.length, 'row')}`;
    return own.length ? count(own.length, 'result') : 'Done';
  }

  function showMessages(): void {
    $('statements').replaceChildren(
      ...statements.map((statement, i) => {
        const row = create('tr', `state-${statement.state}`);
        const title = create('button', 'link', statement.title);
        title.title = 'Show the statement in the editor';
        title.addEventListener('click', () => post({ type: 'reveal', statement: i }));
        const cell = create('td');
        cell.appendChild(title);
        row.appendChild(create('td', 'number', String(statement.line)));
        row.appendChild(cell);
        row.appendChild(create('td', 'outcome', outcome(statement, i)));
        row.appendChild(create('td', 'number', statement.time === undefined ? '' : duration(statement.time)));
        return row;
      }),
    );
  }

  // ---- tabs -----------------------------------------------------------------------------------------------------------

  const tabId = (which: Tab): string => (which === 'messages' ? 'tab-messages' : `tab-${which}`);

  function showTabs(): void {
    const all: [Tab, string][] = [['messages', 'Messages'], ...[...results.map(({ view }) => view), ...plans].map(({ title }, i): [Tab, string] => [i, title])];
    tabs.replaceChildren(
      ...all.map(([which, title]) => {
        const element = create('button', 'tab', title);
        element.setAttribute('id', tabId(which));
        element.setAttribute('role', 'tab');
        element.setAttribute('aria-controls', which === 'messages' ? 'messages' : plans.length ? 'plan' : 'result');
        element.setAttribute('aria-selected', String(which === tab));
        element.setAttribute('tabindex', which === tab ? '0' : '-1');
        element.addEventListener('click', () => choose(which));
        return element;
      }),
    );
  }

  function choose(which: Tab): void {
    chosen = true;
    show(which);
    $(tabId(which)).focus();
  }

  function show(which: Tab): void {
    tab = which;
    const result = shown();
    const plan = shownPlan();
    $('messages').hidden = isPreview || result !== undefined || plan !== undefined;
    $('result').hidden = result === undefined;
    $('plan').hidden = plan === undefined;
    showTabs();
    if (plan) return planPage.show(plan);
    if (!result) return;
    grid.setAttribute('aria-label', preview?.object ?? result.view.title);
    layOut();
    grid.scrollTop = result.top;
    grid.scrollLeft = result.left;
    draw();
  }

  tabs.addEventListener('keydown', (event) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const all: Tab[] = ['messages', ...results.keys(), ...plans.keys()];
    choose(all[(all.indexOf(tab) + step + all.length) % all.length]);
  });

  // ---- grid -----------------------------------------------------------------------------------------------------------

  const measure = document.createElement('canvas').getContext('2d')!;
  const textOf = (cell: CellView | undefined): string => (typeof cell === 'object' && cell !== null ? `${cell[0]}\u2026` : cell ?? (cell === null ? 'NULL' : ''));
  /** A cell has one line. */
  const oneLine = (text: string): string => text.replace(/\r\n|\r|\n/g, '\u21b5');

  function firstWidths({ columns }: ResultView, rows: readonly (readonly CellView[])[]): number[] {
    const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(grid);
    measure.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    const widthOf = (text: string): number => measure.measureText(text).width;
    return columns.map(({ name, sortable }, i) => {
      const texts = rows.slice(0, MEASURED).map((row) => oneLine(textOf(row[i])).slice(0, 100));
      // the arrow stands next to the name
      const widest = Math.max(widthOf(name) + (sortable ? ARROW_WIDTH : 0) + (masks.has(name) ? MASK_WIDTH : 0), ...texts.map(widthOf));
      return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.ceil(widest) + 20));
    });
  }

  const rangeOf = ({ anchor, active }: Shown): CellRange => ({
    top: Math.min(anchor.row, active.row),
    bottom: Math.max(anchor.row, active.row),
    left: Math.min(anchor.column, active.column),
    right: Math.max(anchor.column, active.column),
  });

  /** Names the selection in the form of the export. */
  function showSelection(result: Shown): void {
    const { top, bottom, left, right } = rangeOf(result);
    const text = `Selected cells (${count(bottom - top + 1, 'row')}, ${count(right - left + 1, 'column')})`;
    const selected = $<HTMLOptionElement>('export-selected');
    if (selected.textContent !== text) selected.textContent = text;
    selected.disabled = !result.rows.length;
  }

  /** The size of the whole result, for the scroll bars. */
  function layOut(): void {
    const result = shown();
    if (!result) return;
    gutter = 24 + 8 * String(result.rows.length).length;
    const width = result.widths.reduce((sum, w) => sum + w, gutter);
    space.style.width = `${width}px`;
    space.style.height = `${(result.rows.length + 1) * ROW}px`;
    grid.setAttribute('aria-rowcount', String(result.view.more || result.view.waiting ? -1 : result.rows.length + 1));
    grid.setAttribute('aria-colcount', String(result.view.columns.length));
    const { rows, view } = result;
    const isLimited = preview !== undefined && !view.more && !view.waiting && rows.length >= preview.limit;
    $('limit').hidden = !isLimited;
    const known = `${view.more || view.waiting || isLimited ? 'First ' : ''}${count(rows.length, 'row')}`;
    $('count').textContent = view.waiting
      ? known
      : view.problem
        ? `${known}. The next rows could not be read: ${view.problem}`
        : view.more && view.full
          ? `${known}: the view takes no more. The export gets all rows.`
          : view.more && !open
            ? `${known}. The result is closed: ${isPreview ? 'refresh the preview' : 'run the statement again'} for the rest.`
            : known;
  }

  /** The columns in sight, with the left edge of each. */
  function columnsInSight({ widths }: Shown): { index: number; left: number }[] {
    const from = grid.scrollLeft;
    const to = from + grid.clientWidth;
    let left = gutter;
    return widths.flatMap((width, index) => {
      const at = left;
      left += width;
      return at + width >= from && at <= to ? [{ index, left: at }] : [];
    });
  }

  function place(element: HTMLElement, left: number, width: number): HTMLElement {
    element.style.left = `${left}px`;
    element.style.width = `${width}px`;
    return element;
  }

  function draw(): void {
    const result = shown();
    if (!result) return;
    const { rows, view, widths, active } = result;
    const range = rangeOf(result);
    showSelection(result);
    const columns = columnsInSight(result);
    const number = (text: string, role: string): HTMLElement => {
      const element = create('div', 'row-number', text);
      element.setAttribute('role', role);
      element.style.width = `${gutter}px`;
      return element;
    };
    columnsRow.replaceChildren(
      number('', 'presentation'),
      ...columns.map(({ index, left }) => {
        const { name, type, numeric, sortable } = view.columns[index];
        const isMasked = masks.has(name);
        const header = place(create('div', numeric ? 'header numeric' : 'header', isMasked ? '' : name), left, widths[index]);
        if (isMasked) {
          header.appendChild(create('span', 'codicon codicon-eye-closed'));
          header.appendChild(create('span', '', name));
        }
        if (sortable) addSort(header, name);
        header.setAttribute('role', 'columnheader');
        header.setAttribute('aria-colindex', String(index + 1));
        header.title = `${name}\n${type}${isMasked ? '\nMasks instead of the real values' : ''}${sortable ? '\nS sorts by the column of the active cell' : ''}`;
        return header;
      }),
    );
    const first = Math.max(0, Math.floor(grid.scrollTop / ROW) - MARGIN);
    const last = Math.min(rows.length, Math.ceil((grid.scrollTop + grid.clientHeight) / ROW) + MARGIN);
    const drawn: HTMLElement[] = [];
    for (let at = first; at < last; at++) {
      const row = create('div', at % 2 ? 'row odd' : 'row');
      row.setAttribute('role', 'row');
      row.setAttribute('aria-rowindex', String(at + 2));
      row.style.top = `${at * ROW}px`;
      row.appendChild(number(String(at + 1), 'rowheader'));
      for (const { index, left } of columns) {
        const value = rows[at][index];
        const isSelected = at >= range.top && at <= range.bottom && index >= range.left && index <= range.right;
        const isActive = at === active.row && index === active.column;
        const classes = ['cell', ...(view.columns[index].numeric ? ['numeric'] : []), ...(value === null ? ['null'] : []), ...(isSelected ? ['selected'] : []), ...(isActive ? ['active'] : [])];
        const cell = place(create('div', classes.join(' '), oneLine(textOf(value))), left, widths[index]);
        cell.setAttribute('role', 'gridcell');
        cell.setAttribute('aria-colindex', String(index + 1));
        cell.setAttribute('aria-selected', String(isSelected));
        if (value === null) cell.setAttribute('aria-label', 'null value');
        else if (value === '') cell.setAttribute('aria-label', 'empty text');
        if (isActive) cell.setAttribute('id', 'active');
        row.appendChild(cell);
      }
      drawn.push(row);
    }
    rowsBox.replaceChildren(...drawn);
    if (rows.length) grid.setAttribute('aria-activedescendant', 'active');
    else grid.removeAttribute('aria-activedescendant');
    // the first page comes on its own
    if (rows.length && last > rows.length - Math.min(AHEAD, rows.length / 5)) askMore(result);
  }

  function askMore(result: Shown): void {
    const { more, waiting, full } = result.view;
    if (typeof tab !== 'number' || result.asked || !(waiting || (more && !full && open && !running))) return;
    result.asked = true;
    post({ type: 'more', result: tab });
  }

  let frame = 0;
  const drawSoon = (): void => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), draw()));
  };
  grid.addEventListener('scroll', () => {
    const result = shown();
    if (!result) return;
    result.top = grid.scrollTop;
    result.left = grid.scrollLeft;
    drawSoon();
  });
  addEventListener('resize', drawSoon);

  /** Scrolls as little as possible to show the active cell. */
  function reveal({ active, widths }: Shown): void {
    const top = active.row * ROW;
    if (top < grid.scrollTop) grid.scrollTop = top;
    // the header covers one row
    else if (top + 2 * ROW > grid.scrollTop + grid.clientHeight) grid.scrollTop = top + 2 * ROW - grid.clientHeight;
    const left = widths.slice(0, active.column).reduce((sum, w) => sum + w, 0);
    const width = Math.min(widths[active.column], grid.clientWidth - gutter);
    if (left < grid.scrollLeft) grid.scrollLeft = left;
    else if (left + width + gutter > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = left + width + gutter - grid.clientWidth;
  }

  /** Makes `to` the active cell. `extend`: the selection reaches from its anchor to there. */
  function goTo(result: Shown, to: Cell, extend = false): void {
    if (!result.rows.length) return;
    const within = (value: number, size: number): number => Math.max(0, Math.min(size - 1, value));
    result.active = { row: within(to.row, result.rows.length), column: within(to.column, result.widths.length) };
    if (!extend) result.anchor = result.active;
    reveal(result);
    draw();
  }

  function select(result: Shown, anchor: Cell, active: Cell): void {
    if (!result.rows.length) return;
    Object.assign(result, { anchor, active });
    draw();
  }

  const copy = (as: CopyForm): void => {
    const result = shown();
    if (result?.rows.length) post({ type: 'copy', result: tab as number, range: rangeOf(result), form: as });
  };
  const openValue = ({ active, rows }: Shown): void => {
    if (rows.length) post({ type: 'open', result: tab as number, ...active });
  };

  grid.addEventListener('keydown', (event) => {
    const result = shown();
    if (!result || event.altKey) return;
    const { key, shiftKey } = event;
    const control = event.ctrlKey || event.metaKey;
    const { row, column } = result.active;
    const [lastRow, lastColumn] = [result.rows.length - 1, result.widths.length - 1];
    const page = Math.max(1, Math.floor(grid.clientHeight / ROW) - 2);
    const moves: Record<string, Cell> = {
      ArrowUp: { row: control ? 0 : row - 1, column },
      ArrowDown: { row: control ? lastRow : row + 1, column },
      ArrowLeft: { row, column: control ? 0 : column - 1 },
      ArrowRight: { row, column: control ? lastColumn : column + 1 },
      Home: { row: control ? 0 : row, column: 0 },
      End: { row: control ? lastRow : row, column: lastColumn },
      PageUp: { row: row - page, column },
      PageDown: { row: row + page, column },
    };
    if (moves[key]) goTo(result, moves[key], shiftKey);
    else if (control && key.toLowerCase() === 'a') select(result, { row: 0, column: 0 }, { row: lastRow, column: lastColumn });
    else if (control && key.toLowerCase() === 'c') copy('cells');
    else if (key === 'Enter' && !control) openValue(result);
    else if (isPreview && !control && key.toLowerCase() === 's') sortBy(result.view.columns[column]?.name, shiftKey);
    else if (isPreview && !control && key.toLowerCase() === 'f') openFilter();
    else return;
    event.preventDefault();
  });

  // ---- pointer --------------------------------------------------------------------------------------------------------

  /** The cell at a point of the window; the row -1 is the header, the column -1 the numbers of the rows. */
  function cellAt(result: Shown, { clientX, clientY }: { readonly clientX: number; readonly clientY: number }): Cell & { readonly edge?: number } {
    const { left, top } = grid.getBoundingClientRect();
    const x = clientX - left;
    const y = clientY - top;
    const row = y < ROW ? -1 : Math.floor((y + grid.scrollTop) / ROW) - 1;
    if (x < gutter) return { row, column: -1 };
    let right = gutter;
    let column = result.widths.findIndex((width) => (right += width) > x + grid.scrollLeft);
    if (column < 0) column = result.widths.length;
    // the edge of a column belongs to it on both sides
    const edge = column < result.widths.length && right - (x + grid.scrollLeft) <= EDGE ? column : column > 0 && x + grid.scrollLeft - (right - (result.widths[column] ?? 0)) < EDGE ? column - 1 : undefined;
    return { row, column, ...(row < 0 && edge !== undefined ? { edge } : {}) };
  }

  /** What a pressed button does while the pointer moves. */
  let drag: ((event: PointerEvent) => void) | undefined;
  grid.addEventListener('pointerdown', (event) => {
    const result = shown();
    if (!result) return;
    const box = grid.getBoundingClientRect();
    // its click sorts
    if ((event.target as HTMLElement).closest('.sort')) return;
    // the scroll bars
    if (event.clientX - box.left >= grid.clientWidth || event.clientY - box.top >= grid.clientHeight) return;
    const at = cellAt(result, event);
    const [rowCount, columnCount] = [result.rows.length, result.widths.length];
    if (event.button === 2) {
      const { top, bottom, left, right } = rangeOf(result);
      const isSelected = at.row >= top && at.row <= bottom && at.column >= left && at.column <= right;
      if (!isSelected && at.row >= 0 && at.column >= 0 && at.row < rowCount && at.column < columnCount) goTo(result, at);
      return;
    }
    if (event.button !== 0) return;
    if (at.edge !== undefined) {
      const { edge } = at;
      const start = event.clientX - result.widths[edge];
      drag = (move) => {
        result.widths[edge] = Math.max(30, move.clientX - start);
        layOut();
        draw();
      };
    } else if (at.row < 0 && at.column < 0) {
      select(result, { row: 0, column: 0 }, { row: rowCount - 1, column: columnCount - 1 });
    } else if (at.column >= columnCount || at.row >= rowCount) {
      return;
    } else if (at.row < 0) {
      select(result, { row: 0, column: event.shiftKey ? result.anchor.column : at.column }, { row: rowCount - 1, column: at.column });
    } else if (at.column < 0) {
      select(result, { row: event.shiftKey ? result.anchor.row : at.row, column: 0 }, { row: at.row, column: columnCount - 1 });
    } else {
      goTo(result, at, event.shiftKey);
      drag = (move) => {
        const to = cellAt(result, move);
        const above = move.clientY < grid.getBoundingClientRect().top + ROW;
        goTo(result, { row: above ? Math.floor(grid.scrollTop / ROW) - 1 : to.row, column: to.column }, true);
      };
    }
    if (drag) grid.setPointerCapture(event.pointerId);
  });
  grid.addEventListener('pointermove', (event) => {
    if (drag) return drag(event);
    const result = shown();
    grid.classList.toggle('resizing', result !== undefined && cellAt(result, event).edge !== undefined);
  });
  for (const end of ['pointerup', 'pointercancel']) grid.addEventListener(end, () => (drag = undefined));
  // the first press draws the cells again, so the browser sees no double-click on one of them
  grid.addEventListener('mousedown', (event) => {
    const result = shown();
    if (!result || event.button !== 0 || event.detail !== 2) return;
    const { row, column } = cellAt(result, event);
    if (row >= 0 && column >= 0 && row < result.rows.length && column < result.widths.length) openValue(result);
  });

  $('copy').addEventListener('click', () => copy('cells'));
  $('copy-headers').addEventListener('click', () => copy('headers'));
  for (const id of ['cancel', 'dismiss']) $(id).addEventListener('click', () => post({ type: 'cancel' }));

  // ---- form of the export (§4.3) ----------------------------------------------------------------------------------------

  const choice = (id: string): HTMLSelectElement => $<HTMLSelectElement>(`export-${id}`);
  const box = (id: string): HTMLInputElement => $<HTMLInputElement>(`export-${id}`);

  function showExport(isOpen: boolean): void {
    exportForm.hidden = !isOpen;
    $('export').setAttribute('aria-expanded', String(isOpen));
    // the grid has another height
    draw();
  }
  const showCsvOptions = (): void => void ($('export-csv').hidden = !choice('format').value.startsWith('csv'));

  function takeOptions({ format, delimiter, nullText, header, mark }: ExportOptions): void {
    choice('format').value = format;
    choice('delimiter').value = delimiter;
    box('null').value = nullText;
    box('header').checked = header;
    box('mark').checked = mark;
    showCsvOptions();
  }

  $('export').addEventListener('click', () => {
    if (!exportForm.hidden) return showExport(false);
    // a selection that was forgotten must not leave rows out
    choice('cells').value = 'all';
    showExport(true);
    choice('format').focus();
  });
  choice('format').addEventListener('change', showCsvOptions);
  const leaveExport = (): void => {
    showExport(false);
    grid.focus();
  };
  const dismissExport = (): void => (isExport ? post({ type: 'cancel' }) : leaveExport());
  $('export-dismiss').addEventListener('click', dismissExport);
  exportForm.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    dismissExport();
  });
  for (const list of [choice('format'), choice('delimiter')]) {
    list.addEventListener('keydown', (event) => {
      if (!isExport || event.key !== 'Enter') return;
      // the list would open. An open one gets its keys itself
      event.preventDefault();
      submitExport();
    });
  }
  const submitExport = (): void => {
    const options = { format: choice('format').value, delimiter: choice('delimiter').value, nullText: box('null').value, header: box('header').checked, mark: box('mark').checked } as ExportOptions;
    if (isExport) return post({ type: 'exportData', options, values: typedValues() });
    const result = shown();
    if (!result) return;
    post({ type: 'export', result: tab as number, options, ...(choice('cells').value === 'selected' ? { range: rangeOf(result) } : {}) });
    leaveExport();
  };
  exportForm.addEventListener('submit', (event) => {
    event.preventDefault();
    submitExport();
  });

  // ---- form for the values of `?` (§3) --------------------------------------------------------------------------------

  let fields: { readonly input: HTMLTextAreaElement; readonly isNull: HTMLInputElement }[] = [];
  /** The field to start with: the first one with a problem, or the first one. */
  let firstField: HTMLTextAreaElement | undefined;

  function showForm(view: FormView | undefined): void {
    asksValues = view !== undefined;
    // the time to fill in the form is not the one of the statement
    since = Date.now();
    form.hidden = !asksValues;
    for (const id of ['tabs', 'messages', 'result', 'plan']) $(id).hidden = asksValues;
    if (!view) {
      show(tab);
      tabs.hidden = isPreview;
      return;
    }
    $('form-title').textContent = isPreview ? `Input parameters of ${view.object}` : `Values for the statement in line ${view.line}`;
    $('form-statement').hidden = view.statement === undefined;
    $('form-statement').textContent = view.statement ?? '';
    if (isPreview) {
      $('submit').textContent = 'Show Rows';
      $('form-hint').textContent = 'Enter shows the rows, Shift+Enter starts a new line.';
      showFilter(false);
    }
    showFields(view.fields);
    firstField?.focus();
  }

  function showFields(views: readonly FieldView[]): void {
    fields = [];
    $('fields').replaceChildren(
      ...views.map(({ name, type, value, problem, box, note }, i) => {
        const field = create('div', problem ? 'field wrong' : 'field');
        const label = create('label', '', name);
        label.setAttribute('for', `value-${i}`);
        label.appendChild(create('span', 'type', type));
        const input = create('textarea') as HTMLTextAreaElement;
        input.setAttribute('id', `value-${i}`);
        input.setAttribute('rows', String(Math.min(6, (value ?? '').split('\n').length)));
        input.setAttribute('spellcheck', 'false');
        input.value = value ?? '';
        const isNull = create('input') as HTMLInputElement;
        isNull.setAttribute('type', 'checkbox');
        isNull.checked = value === null;
        input.disabled = isNull.checked;
        isNull.addEventListener('change', () => (input.disabled = isNull.checked));
        const nullLabel = create('label', 'null-box');
        nullLabel.appendChild(isNull);
        nullLabel.appendChild(create('span', '', box === 'default' ? 'Default' : 'NULL'));
        nullLabel.title = box === 'default' ? `Use the default of ${name}` : `Send NULL for ${name}`;
        field.appendChild(label);
        field.appendChild(input);
        if (box !== 'none') field.appendChild(nullLabel);
        if (note) field.appendChild(create('div', 'note', note));
        if (problem) {
          const text = create('div', 'problem', problem);
          text.setAttribute('id', `problem-${i}`);
          text.setAttribute('role', 'alert');
          input.setAttribute('aria-invalid', 'true');
          input.setAttribute('aria-describedby', `problem-${i}`);
          field.appendChild(text);
        }
        fields.push({ input, isNull });
        return field;
      }),
    );
    firstField = fields[Math.max(0, views.findIndex(({ problem }) => problem))]?.input;
  }

  const typedValues = (): (string | null)[] => fields.map(({ input, isNull }) => (isNull.checked ? null : input.value));

  const isUnfocused = (): boolean => !document.activeElement || document.activeElement === document.body;

  // A browser ignores a call of focus() while the focus is outside of this page: the field or grid gets it together with the page.
  addEventListener('focus', () => {
    if (!isUnfocused()) return;
    if (isExport) startExport();
    else if (asksValues) firstField?.focus();
    else if (isPreview && shown()) grid.focus();
  });

  const submit = (): void => {
    if (isExport) return submitExport();
    focusNext = true;
    post({ type: 'values', values: typedValues() });
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submit();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') post({ type: 'cancel' });
    // the buttons and boxes have an Enter of their own
    else if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && fields.some(({ input }) => input === event.target)) submit();
    else return;
    event.preventDefault();
  });

  // ---- export of a table or view (data-export.md §2) ---------------------------------------------------------------------

  /** A default can have disabled the first field. */
  const startExport = (): void => (firstField && !firstField.disabled ? firstField : choice('format')).focus();

  function takeExport({ object, options, fields: views, ...message }: ExportView): void {
    showConnection(message);
    $('form-title').textContent = `Export all rows of ${object}`;
    for (const id of ['form-statement', 'form-buttons', 'empty']) $(id).hidden = true;
    form.hidden = false;
    exportForm.hidden = false;
    showFields(views);
    takeOptions(options);
    startExport();
  }

  // ---- data preview (data-preview.md §4) --------------------------------------------------------------------------------

  const OPERATORS: Readonly<Record<FilterOperator, string>> = {
    '=': 'equals',
    '<>': 'does not equal',
    '<': 'is less than',
    '<=': 'is at most',
    '>': 'is greater than',
    '>=': 'is at least',
    contains: 'contains',
    starts: 'starts with',
    null: 'is NULL',
    notNull: 'is not NULL',
  };
  const ALL = Object.keys(OPERATORS) as FilterOperator[];
  const needsValue = (operator: string): boolean => operator !== 'null' && operator !== 'notNull';

  interface Condition {
    readonly row: HTMLElement;
    readonly column: HTMLSelectElement;
    readonly operator: HTMLSelectElement;
    readonly input: HTMLInputElement;
    readonly problem: HTMLElement;
  }
  /** The rows of the form, also those that are not applied yet. */
  let conditions: Condition[] = [];

  const typed = (): FilterView[] => conditions.map(({ column, operator, input }) => ({ column: column.value, operator: operator.value as FilterOperator, value: needsValue(operator.value) ? input.value : '' }));
  const isSameList = (a: readonly unknown[], b: readonly unknown[]): boolean => JSON.stringify(a) === JSON.stringify(b);

  function showPreviewStatus(): void {
    if (!preview) return;
    const { state, time } = preview;
    status.textContent = asksValues
      ? 'Waiting for the input parameters'
      : running
        ? 'Reading the rows'
        : state === 'failed'
          ? 'The query failed'
          : state === 'cancelled'
            ? 'Cancelled'
            : state === 'done'
              ? `Done in ${duration(time ?? 0)}`
              : '';
    $('busy').hidden = !running;
    $('cancel').hidden = !running;
    const hasColumns = shown() !== undefined || before !== undefined;
    $<HTMLButtonElement>('refresh').disabled = running || asksValues;
    $<HTMLButtonElement>('parameters').disabled = running || asksValues;
    $<HTMLButtonElement>('filter').disabled = asksValues || !hasColumns;
    for (const id of ['filter-apply', 'filter-clear']) $<HTMLButtonElement>(id).disabled = running;
    tick();
  }

  function takePreview(message: PreviewView): void {
    const last = preview;
    preview = message;
    const isRunning = message.state === 'running';
    if (isRunning && !running) since = Date.now();
    running = isRunning;
    showConnection(message);
    $('object').textContent = message.object;
    $('empty').hidden = true;
    $('tools').hidden = false;
    $('parameters').hidden = !message.parameters;
    const { filters, problem } = message;
    const hasRows = shown() !== undefined || before !== undefined;
    $('problem').hidden = problem === undefined;
    $('problem').textContent = problem === undefined ? '' : `${problem}${hasRows ? '\nThe rows below are those of the query before.' : ''}`;
    $('filter').classList.toggle('active', filters.length > 0);
    $('filter').children[1].textContent = filters.length ? `Filter (${filters.length})` : 'Filter';
    // what the user is typing stays
    if (!last || !isSameList(last.filters, filters)) {
      if (!isSameList(typed(), filters)) showConditions(filters);
      else showProblems([]);
    }
    showPreviewStatus();
    if (!last) layOut();
    if (!isSameList(last?.order ?? [], message.order)) drawSoon();
  }

  function takeMasks({ user, columns }: Extract<ToResults, { type: 'masks' }>): void {
    const result = shown();
    // the mark needs a place next to the name
    result?.view.columns.forEach(({ name }, i) => {
      if (result.widths.length && columns.includes(name) && !masks.has(name)) result.widths[i] += MASK_WIDTH;
    });
    masks = new Set(columns);
    $('masked').hidden = !columns.length;
    $('masked').textContent = `The user ${user} gets masks instead of the real values${isExport ? ', also in the file' : ''}: ${columns.join(', ')}`;
    if (!result) return;
    layOut();
    draw();
  }

  /** Reads the rows again, with the conditions as they are in the form. */
  function query(order: readonly SortView[] = preview?.order ?? []): void {
    if (running || asksValues) return;
    showProblems([]);
    post({ type: 'query', filters: typed(), order });
  }

  // ---- sorting

  function addSort(header: HTMLElement, column: string): void {
    const order = preview?.order ?? [];
    const at = order.findIndex((by) => by.column === column);
    const descending = order[at]?.descending;
    const sort = create('span', 'sort');
    sort.appendChild(create('span', `codicon codicon-${at < 0 ? 'arrow-up' : descending ? 'arrow-down' : 'arrow-up'}`));
    if (at >= 0 && order.length > 1) sort.appendChild(create('span', 'place', String(at + 1)));
    sort.title = at < 0 ? 'Sort ascending. With Shift, in addition to the other columns' : descending ? 'Do not sort by this column' : 'Sort descending';
    sort.addEventListener('click', (event) => sortBy(column, event.shiftKey));
    header.classList.add(at < 0 ? 'sortable' : 'sorted');
    header.setAttribute('aria-sort', at < 0 ? 'none' : descending ? 'descending' : 'ascending');
    header.appendChild(sort);
  }

  /** The next order of a column: ascending, descending, none. `also`: the other columns keep theirs. */
  function sortBy(column: string | undefined, also: boolean): void {
    const result = shown();
    if (column === undefined || !result?.view.columns.find(({ name }) => name === column)?.sortable) return;
    const order = preview?.order ?? [];
    const own = order.find((by) => by.column === column);
    const next = !own ? { column, descending: false } : own.descending ? undefined : { column, descending: true };
    if (!also) return query(next ? [next] : []);
    query(own ? order.flatMap((by) => (by !== own ? [by] : next ? [next] : [])) : [...order, next!]);
  }

  // ---- conditions

  function showFilter(isOpen: boolean): void {
    filterForm.hidden = !isOpen;
    $('filter').setAttribute('aria-expanded', String(isOpen));
    // the grid has another height
    draw();
  }

  const fill = (select: HTMLSelectElement, options: readonly (readonly [string, string])[], value: string): void => {
    select.replaceChildren(
      ...options.map(([id, text]) => {
        const option = create('option', '', text) as HTMLOptionElement;
        option.value = id;
        return option;
      }),
    );
    select.value = value;
  };

  const columnsNow = (): ResultView['columns'] => (shown() ?? before)?.view.columns ?? [];
  const operatorsOf = (column: string): readonly FilterOperator[] => columnsNow().find(({ name }) => name === column)?.operators ?? ALL;

  function addCondition({ column: name, operator, value }: FilterView): Condition {
    const number = conditions.length + 1;
    const row = create('div', 'condition');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', `Condition ${number}`);
    const column = create('select') as HTMLSelectElement;
    const names = columnsNow().map((c) => c.name);
    // a column that the object does not have any more
    fill(column, (names.includes(name) ? names : [name, ...names]).map((n) => [n, n]), name);
    column.setAttribute('aria-label', 'Column');
    const operators = create('select') as HTMLSelectElement;
    operators.setAttribute('aria-label', 'Comparison');
    const input = create('input') as HTMLInputElement;
    input.setAttribute('type', 'text');
    input.setAttribute('spellcheck', 'false');
    input.setAttribute('aria-label', 'Value');
    input.value = value;
    const problem = create('div', 'problem');
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    const choose = (wanted: string): void => {
      const possible = operatorsOf(column.value);
      fill(operators, possible.map((one) => [one, OPERATORS[one]]), possible.some((one) => one === wanted) ? wanted : possible[0]);
      input.hidden = !needsValue(operators.value);
    };
    choose(operator);
    column.addEventListener('change', () => choose(operators.value));
    operators.addEventListener('change', () => void (input.hidden = !needsValue(operators.value)));
    const remove = create('button', 'remove');
    remove.setAttribute('type', 'button');
    remove.setAttribute('aria-label', `Remove condition ${number}`);
    remove.title = 'Remove this condition';
    remove.appendChild(create('span', 'codicon codicon-close'));
    const condition: Condition = { row, column, operator: operators, input, problem };
    remove.addEventListener('click', () => {
      showConditions(typed().filter((_, i) => conditions[i] !== condition));
      (conditions[0]?.input ?? $('filter-add')).focus();
    });
    for (const part of [column, operators, input, remove, problem]) row.appendChild(part);
    conditions.push(condition);
    $('conditions').appendChild(row);
    return condition;
  }

  function showConditions(filters: readonly FilterView[]): void {
    conditions = [];
    $('conditions').replaceChildren();
    for (const filter of filters) addCondition(filter);
  }

  function showProblems(problems: readonly (string | null)[]): void {
    conditions.forEach(({ row, input, problem }, i) => {
      const text = problems[i] ?? null;
      row.classList.toggle('wrong', text !== null);
      problem.hidden = text === null;
      problem.textContent = text ?? '';
      if (text === null) input.removeAttribute('aria-invalid');
      else input.setAttribute('aria-invalid', 'true');
    });
    const first = problems.findIndex((problem) => problem !== null);
    if (first < 0) return;
    showFilter(true);
    conditions[first]?.input.focus();
  }

  /** A condition that the active cell fits. */
  function fromCell(): FilterView {
    const result = shown();
    const index = result?.active.column ?? 0;
    const column = columnsNow()[index]?.name ?? '';
    const operators = operatorsOf(column);
    const cell = result?.rows[result.active.row]?.[index];
    if (cell === null) return { column, operator: 'null', value: '' };
    if (cell === undefined) return { column, operator: operators[0], value: '' };
    const [line] = (typeof cell === 'string' ? cell : cell[0]).split(/\r\n|\r|\n/);
    if (line === cell && operators.includes('=')) return { column, operator: '=', value: line };
    if (line && operators.includes('starts')) return { column, operator: 'starts', value: line };
    // a part of a number or of bytes would find other rows, or none
    return { column, operator: 'notNull', value: '' };
  }

  function openFilter(): void {
    if ($<HTMLButtonElement>('filter').disabled) return;
    const condition = conditions[0] ?? addCondition(fromCell());
    showFilter(true);
    (condition.input.hidden ? condition.operator : condition.input).focus();
    condition.input.select();
  }

  function closeFilter(): void {
    showConditions(preview?.filters ?? []);
    showFilter(false);
    grid.focus();
  }

  $('refresh').addEventListener('click', () => query());
  $('filter').addEventListener('click', () => (filterForm.hidden ? openFilter() : closeFilter()));
  $('parameters').addEventListener('click', () => post({ type: 'parameters' }));
  $('open-query').addEventListener('click', () => post({ type: 'openQuery' }));
  $('limit').addEventListener('click', () => post({ type: 'limit' }));
  $('filter-add').addEventListener('click', () => {
    const { input } = addCondition(fromCell());
    input.focus();
    input.select();
  });
  $('filter-clear').addEventListener('click', () => {
    showConditions([]);
    query();
  });
  $('filter-dismiss').addEventListener('click', closeFilter);
  filterForm.addEventListener('submit', (event) => {
    event.preventDefault();
    query();
  });
  filterForm.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    closeFilter();
  });

  // ---- messages of the extension --------------------------------------------------------------------------------------

  const roles = { development: 'Development', test: 'Test', productive: 'Productive' } as const;

  function showConnection({ connection, role }: Pick<ExportView, 'connection' | 'role'>): void {
    $('connection').textContent = connection;
    $('role').textContent = roles[role];
    $('role').setAttribute('class', `role-${role}`);
    $('head').hidden = false;
  }

  function startRun(message: Extract<ToResults, { type: 'run' }>): void {
    ({ run } = message);
    if (isPreview) {
      // the rows before stay until the next ones are there
      before = shown() ?? before;
      [running, open, results, tab] = [false, true, [], 0];
      takeOptions(message.options);
      return;
    }
    [running, open, chosen, asksValues, statements, results, plans, explains, tab] = [true, true, false, false, [], [], [], message.explains === true, 'messages'];
    showConnection(message);
    $('connection').title = message.file;
    $('empty').hidden = true;
    takeOptions(message.options);
    showExport(false);
    showForm(undefined);
    showMessages();
  }

  function takeState(message: Extract<ToResults, { type: 'state' }>): void {
    const ended = running && !message.running;
    const at = message.statements.findIndex(({ state }) => state === 'running');
    if (at !== current) since = Date.now();
    current = at;
    ({ open, statements } = message);
    // a preview says so itself: the next query runs while the rows before are shown
    if (!isPreview) ({ running } = message);
    message.results.forEach((view, i) => {
      if (results[i]) Object.assign(results[i], { view, asked: false });
      else {
        const isSame = before !== undefined && JSON.stringify(before.view.columns) === JSON.stringify(view.columns);
        const active = { row: 0, column: isSame ? before!.active.column : 0 };
        results.push({ view, rows: [], widths: isSame ? before!.widths : [], anchor: active, active, asked: false, top: 0, left: isSame ? before!.left : 0 });
      }
    });
    if (isPreview) {
      // the first rows come right after this
      if (shown()?.rows.length) show(tab);
      return;
    }
    showStatus();
    showMessages();
    if (asksValues) return;
    const failed = statements.some(({ state }) => state === 'failed');
    if (ended && !chosen) show((results.length || plans.length) && !failed ? 0 : 'messages');
    else show(tab);
    if (ended && focusNext) (shown() ? grid : $(tabId(tab))).focus();
    if (ended) focusNext = false;
  }

  function takeRows({ result: index, from, rows }: Extract<ToResults, { type: 'rows' }>): void {
    const result = results[index];
    if (!result) return;
    result.rows.splice(from, Infinity, ...rows);
    if (isPreview && from === 0) {
      if (!result.widths.length) result.widths.push(...firstWidths(result.view, result.rows));
      if (asksValues) return;
      // now there are columns to filter
      showPreviewStatus();
      show(0);
      // the tab has opened for these rows, or the button that was pressed is disabled while they are read
      if (focusNext || isUnfocused()) grid.focus();
      focusNext = false;
      return;
    }
    if (!result.widths.length) result.widths.push(...firstWidths(result.view, result.rows));
    showMessages();
    if (index !== tab) return;
    layOut();
    draw();
  }

  addEventListener('message', ({ data }: MessageEvent<ToResults>) => {
    if (data.type === 'run') startRun(data);
    else if (data.type === 'state') takeState(data);
    else if (data.type === 'rows') takeRows(data);
    else if (data.type === 'plan') plans.push(data);
    else if (data.type === 'copy') copy(data.form);
    else if (data.type === 'preview') takePreview(data);
    else if (data.type === 'export') takeExport(data);
    else if (data.type === 'masks') takeMasks(data);
    else if (data.type === 'problems') showProblems(data.problems);
    else {
      showForm(data.form);
      showStatus();
    }
  });
  setInterval(tick, 1000);
  vscode.postMessage({ type: 'ready' });
})();
