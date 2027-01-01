/** The page with the form for an import (docs/specs/connectivity/data-import.md §5). Pure: the tab passes the webview's URIs. */
import { pageHead, type PageOptions } from '../diagram/page';
import { ENCODINGS } from './csv-file';
import { RESULTS_STYLES } from './results-page';

export const IMPORT_VIEW_PATH = 'out/src/connectivity/webview/import-view.js';
export const IMPORT_STYLES = [...RESULTS_STYLES, 'resources/results/import.css'] as const;

const option = (value: string, text: string): string => `<option value="${value}">${text}</option>`;
const DELIMITERS = [option(',', 'Comma'), option(';', 'Semicolon'), option('&#9;', 'Tab'), option('|', 'Vertical bar')];

export function importPage(options: PageOptions): string {
  const { nonce: n, resource } = options;
  return `<!DOCTYPE html>
<html lang="en">
${pageHead(options, 'Import Data', IMPORT_STYLES)}
<body>
<header id="head" class="toolbar" data-kind="import" hidden>
  <div class="group"><span id="connection"></span><span id="role"></span></div>
  <span id="busy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" hidden></span>
  <div id="status" role="status" aria-live="polite"></div>
</header>
<form id="import-form" aria-labelledby="title" hidden>
  <h2 id="title"></h2>
  <div class="toolbar">
    <label>Delimiter <select id="delimiter">${DELIMITERS.join('')}</select></label>
    <label>Encoding <select id="encoding">${Object.entries(ENCODINGS).map(([value, name]) => option(value, name)).join('')}</select></label>
    <label title="The first row has the names of the columns"><input id="header" type="checkbox">Header</label>
    <label title="A value without quotes that stands for NULL">NULL as <input id="null" type="text" placeholder="nothing" spellcheck="false"></label>
    <label>Rows <select id="mode">${option('insert', 'Add all')}${option('upsert', 'Replace those with the same key')}</select></label>
  </div>
  <div id="match-box">
    <table id="match-table">
      <thead><tr><th scope="col">Column</th><th scope="col">Type</th><th scope="col">From the file</th><th scope="col" colspan="3">First rows</th></tr></thead>
      <tbody id="matches"></tbody>
    </table>
  </div>
  <p id="unused" class="hint"></p>
  <p id="others" class="hint"></p>
  <p id="masked" role="status" hidden></p>
  <p id="problem" role="alert" hidden></p>
  <div class="toolbar buttons">
    <button id="submit" type="submit">Import</button><button id="cancel" type="button">Cancel</button>
    <span class="hint">All values are checked before the first row is sent.</span>
  </div>
  <table id="problems" aria-label="Values that do not fit" hidden>
    <thead><tr><th scope="col">Line</th><th scope="col">Column</th><th scope="col">Value</th><th scope="col">Problem</th></tr></thead>
    <tbody id="problem-rows"></tbody>
  </table>
</form>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${resource(IMPORT_VIEW_PATH)}"></script>
</body>
</html>`;
}
