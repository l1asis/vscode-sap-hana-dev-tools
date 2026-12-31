/**
 * The page of the view SAP HANA Results (docs/specs/connectivity/run-sql.md §4), with the head and the toolbar styles
 * of the database diagram. Pure: the view passes the webview's URIs.
 */
import { icon, pageHead, type PageOptions } from '../diagram/page';

export const RESULTS_VIEW_PATH = 'out/src/connectivity/webview/results-view.js';
export const RESULTS_STYLES = ['resources/diagram/diagram.css', 'resources/results/results.css'] as const;

const button = (id: string, name: string, words: string, title: string, attrs = ''): string =>
  `<button id="${id}" title="${title}"${attrs}>${icon(name)}<span class="label">${words}</span></button>`;

export function resultsPage(options: PageOptions): string {
  const { nonce: n, resource } = options;
  return `<!DOCTYPE html>
<html lang="en">
${pageHead(options, 'SAP HANA Results', RESULTS_STYLES)}
<body>
<header id="head" class="toolbar" hidden>
  <div class="group"><span id="connection"></span><span id="role"></span></div>
  <span id="busy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" hidden></span>
  <div id="status" role="status" aria-live="polite"></div><span id="clock" aria-hidden="true"></span>
  ${button('cancel', 'debug-stop', 'Cancel', 'End the session: the statement that runs is rolled back', ' hidden')}
</header>
<p id="empty">Run a statement of a SQL file with Ctrl+Alt+Enter (Cmd+Alt+Enter on macOS). Its results show here.</p>
<form id="form" aria-labelledby="form-title" hidden>
  <h2 id="form-title"></h2>
  <pre id="form-statement"></pre>
  <div id="fields"></div>
  <div class="toolbar">
    <button id="submit" type="submit">Run</button>
    <button id="dismiss" type="button">Cancel</button>
    <span class="hint">Enter runs the statement, Shift+Enter starts a new line.</span>
  </div>
</form>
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
    ${button('export', 'export', 'Export to CSV&#8230;', 'Write all rows of the result to a file')}
    <span id="count" aria-live="polite"></span>
  </div>
  <div id="grid" role="grid" tabindex="0" aria-label="Rows" aria-multiselectable="true" aria-describedby="help" data-vscode-context='{"webviewSection":"grid","preventDefaultContextMenuItems":true}'>
    <div id="space" role="presentation"><div id="columns" role="row" aria-rowindex="1"></div><div id="rows" role="presentation"></div></div>
  </div>
</section>
<p id="help" class="visually-hidden">Arrow keys, Home, End, Page Up and Page Down move between the cells, with Control to the first or last cell, and with Shift to select more of them. Control A selects all cells. Enter opens the value in an editor.</p>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${resource(RESULTS_VIEW_PATH)}"></script>
</body>
</html>`;
}
