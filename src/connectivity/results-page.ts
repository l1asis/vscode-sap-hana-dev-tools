/**
 * The page of the view SAP HANA Results (docs/specs/connectivity/run-sql.md §4), of a data preview
 * (docs/specs/connectivity/data-preview.md §4) and of the form for an export (docs/specs/connectivity/data-export.md §2),
 * with the tree of a plan (docs/specs/connectivity/query-plan.md §4), and with the head and the toolbar styles of the
 * database diagram. Pure: the view passes the webview's URIs.
 */
import { icon, iconButton, pageHead, type PageOptions } from '../diagram/page';
import { FORMATS } from './export-formats';

export const RESULTS_VIEW_PATH = 'out/src/connectivity/webview/results-view.js';
/** The tree of a plan. The script of the view uses it. */
export const PLAN_VIEW_PATH = 'out/src/connectivity/webview/plan-view.js';
export const RESULTS_STYLES = ['resources/diagram/diagram.css', 'resources/results/results.css'] as const;

/** What shows the page: the view for the runs of SQL, the tab of a preview, or the tab for an export. */
export type ResultsKind = 'results' | 'preview' | 'export';

const TITLES: Readonly<Record<ResultsKind, string>> = { results: 'SAP HANA Results', preview: 'Data Preview', export: 'Export Data' };

const button = (id: string, name: string, words: string, title: string, attrs = ''): string =>
  `<button id="${id}" title="${title}"${attrs}>${icon(name)}<span class="label">${words}</span></button>`;

const option = (value: string, text: string, attrs = ''): string => `<option value="${value}"${attrs}>${text}</option>`;

const DELIMITER_NAMES = [option(',', 'Comma'), option(';', 'Semicolon'), option('&#9;', 'Tab'), option('|', 'Vertical bar')];

/** An export of a table or view has all rows. */
const exportForm = (kind: ResultsKind): string => `<form id="export-form" class="toolbar" aria-label="Export" hidden>
    <label${kind === 'export' ? ' hidden' : ''}>Cells <select id="export-cells">${option('all', 'All rows')}${option('selected', 'Selected cells', ' id="export-selected"')}</select></label>
    <label>Format <select id="export-format">${Object.entries(FORMATS).map(([value, name]) => option(value, name)).join('')}</select></label>
    <div id="export-csv" class="group">
      <label>Delimiter <select id="export-delimiter">${DELIMITER_NAMES.join('')}</select></label>
      <label>NULL as <input id="export-null" type="text" placeholder="nothing" spellcheck="false"></label>
      <label><input id="export-header" type="checkbox">Header</label>
      <label title="Lets Excel read the file as UTF-8"><input id="export-mark" type="checkbox">Byte order mark</label>
    </div>
    <div class="group"><button id="export-submit" type="submit">Export&#8230;</button><button id="export-dismiss" type="button">Cancel</button></div>${kind === 'export' ? '\n    <span class="hint">Enter exports, Escape closes the form.</span>' : ''}
  </form>`;

const PREVIEW_TOOLS = `<div id="tools" class="group" role="toolbar" aria-label="Data preview" hidden>
    ${iconButton('refresh', 'refresh', 'Refresh', 'Read the rows again')}
    ${button('filter', 'filter', 'Filter', 'Show only the rows that fit conditions (F)', ' aria-expanded="false" aria-controls="filter-form"')}
    ${button('parameters', 'symbol-parameter', 'Parameters', 'Change the values of the input parameters')}
    ${button('open-query', 'terminal', 'Open Query', 'Open the query in an SQL console')}
  </div>`;

const FILTER_FORM = `<form id="filter-form" aria-label="Filter" hidden>
  <div id="conditions"></div>
  <div class="toolbar">
    <button id="filter-apply" type="submit">Apply</button>
    <button id="filter-add" type="button">Add Condition</button>
    <button id="filter-clear" type="button">Clear</button>
    <button id="filter-dismiss" type="button">Close</button>
    <span class="hint">A row has to fit all conditions.</span>
  </div>
</form>`;

export function resultsPage(options: PageOptions, kind: ResultsKind = 'results'): string {
  const { nonce: n, resource } = options;
  return `<!DOCTYPE html>
<html lang="en">
${pageHead(options, TITLES[kind], RESULTS_STYLES)}
<body>
<header id="head" class="toolbar" data-kind="${kind}" hidden>
  <div class="group"><span id="connection"></span><span id="role"></span><span id="object"></span></div>
  <span id="busy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" hidden></span>
  <div id="status" role="status" aria-live="polite"></div><span id="clock" aria-hidden="true"></span>
  ${button('cancel', 'debug-stop', 'Cancel', 'End the statement that runs', ' hidden')}
  ${PREVIEW_TOOLS}
</header>
${FILTER_FORM}
<p id="problem" role="alert" hidden></p>
<p id="masked" role="status" hidden></p>
<p id="empty">${kind !== 'results' ? '' : 'Run a statement of a SQL file with Ctrl+Alt+Enter (Cmd+Alt+Enter on macOS). Its results show here.'}</p>
<form id="form" aria-labelledby="form-title" hidden>
  <h2 id="form-title"></h2>
  <pre id="form-statement"></pre>
  <div id="fields"></div>
  <div id="form-buttons" class="toolbar">
    <button id="submit" type="submit">Run</button>
    <button id="dismiss" type="button">Cancel</button>
    <span class="hint" id="form-hint">Enter runs the statement, Shift+Enter starts a new line.</span>
  </div>
</form>
${kind === 'export' ? exportForm(kind) : ''}
<div id="tabs" role="tablist" aria-label="Results" hidden></div>
<section id="messages" role="tabpanel" aria-label="Messages" hidden>
  <table>
    <thead><tr><th scope="col">Line</th><th scope="col">Statement</th><th scope="col">Result</th><th scope="col">Time</th></tr></thead>
    <tbody id="statements"></tbody>
  </table>
</section>
<section id="result" role="tabpanel" aria-label="Result" hidden>
  <div class="toolbar">
    ${button('copy', 'copy', 'Copy', 'Copy the selected cells (Ctrl+C)')}
    ${button('copy-headers', 'copy', 'Copy with Headers', 'Copy the selected cells and the names of their columns')}
    ${button('export', 'export', 'Export&#8230;', 'Write all rows or the selected cells to a file', ' aria-expanded="false" aria-controls="export-form"')}
    <span id="count" aria-live="polite"></span>
    ${button('limit', 'settings-gear', 'Change the Limit', 'Open the setting hanasql.preview.rowLimit', ' hidden')}
  </div>
  ${kind === 'export' ? '' : exportForm(kind)}
  <div id="grid" role="grid" tabindex="0" aria-label="Rows" aria-multiselectable="true" aria-describedby="help" data-vscode-context='{"webviewSection":"grid","preventDefaultContextMenuItems":true}'>
    <div id="space" role="presentation"><div id="columns" role="row" aria-rowindex="1"></div><div id="rows" role="presentation"></div></div>
  </div>
</section>
<section id="plan" role="tabpanel" aria-label="Plan" hidden>
  <div class="toolbar">
    ${button('copy-plan', 'copy', 'Copy Plan', 'Copy the statement, the tree and the details as text (Ctrl+C)')}
    <span id="plan-summary"></span>
  </div>
  <div id="plan-body">
    <div id="plan-scroll">
      <table id="plan-tree" role="treegrid" tabindex="0" aria-describedby="plan-help">
        <thead><tr role="row"><th scope="col">Operator</th><th scope="col">Object</th><th scope="col" class="number" title="The estimated rows that the operator gives">Rows</th><th scope="col" class="number" title="The estimated cost of the operator with everything below it, without a unit">Cost</th><th scope="col" title="The part of the whole cost that the operator has itself">Own cost</th><th scope="col">Engine</th></tr></thead>
        <tbody id="plan-rows"></tbody>
      </table>
    </div>
    <dl id="plan-details" aria-label="Details of the operator" tabindex="0"></dl>
  </div>
</section>
<p id="plan-help" class="visually-hidden">Up, Down, Home and End select an operator, and its details are after the tree. Left and Right close and open it. Control C copies the plan.</p>
<p id="help" class="visually-hidden">Arrow keys, Home, End, Page Up and Page Down move between the cells, with Control to the first or last cell, and with Shift to select more of them. Control A selects all cells. Enter opens the value in an editor.${kind === 'preview' ? ' S sorts by the column of the cell, with Shift in addition to other columns. F filters by the value of the cell.' : ''}</p>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${resource(PLAN_VIEW_PATH)}"></script>
<script nonce="${n}" src="${resource(RESULTS_VIEW_PATH)}"></script>
</body>
</html>`;
}
