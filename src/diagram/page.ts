/**
 * The page of the database diagram webview (docs/specs/diagnostics/database-diagram.md §4.1): the toolbar, the SVG
 * with its line markers, and the scripts. Pure: the panel passes the webview's URIs, the tests a page of their own.
 */
import { DEFAULT_NODE_KINDS, NODE_KINDS, RELATION_KINDS, isCodeRelation, type DiagramNodeKind, type DiagramRelationKind } from './database-diagram';

/** The bundled layout script (`scripts/build-diagram-layout.js`), in the extension. */
export const LAYOUT_PATH = 'out/src/diagram/webview/layout-bundle.js';
/** The style sheet of VS Code's icon font, which loads the font next to it (§4.8). */
export const CODICONS_PATH = 'node_modules/@vscode/codicons/dist/codicon.css';
/** The tab icon of the diagram's panel and file editor (§1), by theme kind. */
export const DIAGRAM_ICON = { light: 'resources/diagram/database-diagram.svg', dark: 'resources/diagram/database-diagram-dark.svg' } as const;

/** An icon of the toolbar (§4.8): decoration only, the button carries the name. */
export const icon = (name: string): string => `<span class="codicon codicon-${name}" aria-hidden="true"></span>`;
/** A button that an icon names without doubt: the icon alone, its name in `aria-label`, what it does in the tooltip. */
export const iconButton = (id: string, name: string, label: string, title: string, attrs = ''): string =>
  `<button id="${id}" class="icon" aria-label="${label}" title="${title}"${attrs}>${icon(name)}</button>`;
/** A button with an icon and its words, which are its name; the webview may change the words. */
const wordButton = (id: string, name: string, words: string, attrs = ''): string =>
  `<button id="${id}"${attrs}>${icon(name)}<span class="label">${words}</span></button>`;

const KIND_LABELS: Readonly<Record<DiagramNodeKind, string>> = {
  table: 'Tables',
  view: 'Views',
  tableType: 'Table types',
  function: 'Table functions',
  routine: 'Routines',
  systemView: 'System views',
  external: 'External',
};
/** A small box with the stripe and border of the boxes of a kind (§3.2), drawn by the classes of the boxes. */
const kindSwatch = (k: DiagramNodeKind): string =>
  `<svg class="swatch kind-${k}" width="16" height="12" aria-hidden="true"><rect class="node-body" x="0.5" y="0.5" width="15" height="11" rx="2"/><path class="node-stripe" d="M0.5,2.5 a2,2 0 0 1 2,-2 h11 a2,2 0 0 1 2,2 v1 h-15 z"/></svg>`;
const RELATION_LABELS: Readonly<Record<DiagramRelationKind, string>> = {
  'foreign-key': 'Foreign keys',
  'managed-association': 'Managed associations',
  'unmanaged-association': 'Unmanaged associations',
  'view-source': 'View sources',
  reads: 'Reads',
  writes: 'Writes',
  calls: 'Calls',
  'parameter-type': 'Parameter types',
};

export interface PageOptions {
  /** The webview's `cspSource`: where its resources come from. */
  readonly cspSource: string;
  /** The nonce of the page's scripts. */
  readonly nonce: string;
  /** The URI of a file of the extension, by its `/` separated path. */
  readonly resource: (path: string) => string;
  /** The name of the connection whose database the diagram shows, in place of the workspace (`docs/specs/connectivity/catalog-diagram.md` §4). */
  readonly connection?: string;
}

/** What the status line says before the first drawing. */
export const readingText = (connection?: string): string => (connection === undefined ? 'Reading the workspace…' : `Reading the catalog of ${connection}…`);

const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

/** A nonce for the scripts of one page. */
export function pageNonce(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < 32; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

/** The head of a diagram page (§4.1): its Content Security Policy, the icon font and the style sheets, in order. */
export function pageHead({ cspSource, nonce: n, resource }: PageOptions, title: string, styles: readonly string[]): string {
  const sheets = [CODICONS_PATH, ...styles].map((p) => `<link rel="stylesheet" href="${resource(p)}">`).join('\n');
  return `<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${cspSource}; font-src ${cspSource}; img-src ${cspSource} data:; script-src 'nonce-${n}'; connect-src ${cspSource}; worker-src blob:;">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${sheets}
<title>${title}</title>
</head>`;
}

/** The page of the webview (§4.1): a strict CSP, local scripts with a nonce, a worker from a `blob:` URL. */
export function diagramPage(options: PageOptions): string {
  const { nonce: n, resource } = options;
  const layout = resource(LAYOUT_PATH);
  // the first drawing may take long, or fail
  const isCatalog = options.connection !== undefined;
  const kinds = NODE_KINDS.map((k) => `<label><input type="checkbox" value="${k}"${DEFAULT_NODE_KINDS.includes(k) ? ' checked' : ''}>${kindSwatch(k)}${KIND_LABELS[k]}</label>`).join('');
  const relations = RELATION_KINDS.map(
    (k) =>
      `<label><input type="checkbox" value="${k}" checked${isCodeRelation(k) ? ' class="code" disabled' : ''}><svg class="swatch" width="22" height="8" aria-hidden="true"><line class="rel-${k}" x1="1" y1="4" x2="21" y2="4"/></svg>${RELATION_LABELS[k]}</label>`
  ).join('');
  return `<!DOCTYPE html>
<html lang="en">
${pageHead(options, 'Database Diagram', ['resources/diagram/diagram.css'])}
<body data-layout="${layout}">
<header class="toolbar" role="toolbar" aria-label="Database diagram">
  <div class="group"><input id="search" type="search" placeholder="Find (/)" aria-label="Find an object by name"><span id="search-count" aria-live="polite"></span></div>
  <div class="group" id="scope-filters">
    <input id="name" type="text" placeholder="Filter by name" aria-label="Filter by name">
    <input id="folder" type="text" list="folders" placeholder="Filter by folder" aria-label="Filter by folder"${isCatalog ? ' hidden' : ''}><datalist id="folders"></datalist>
  </div>
  <fieldset class="group" id="kinds"><legend>Objects</legend>${kinds}</fieldset>
  <fieldset class="group" id="relations"><legend>Relations</legend>${relations}</fieldset>
  <div class="group">
    <label>Lines <select id="lines" aria-label="Lines"><option value="stepped">Stepped</option><option value="curved">Curved</option><option value="straight">Straight</option></select></label>
    <label>Cardinality <select id="cardinality" aria-label="Cardinality"><option value="symbols">Symbols</option><option value="text">Text</option></select></label>
    <label>Line ends <select id="line-ends" aria-label="Line ends"><option value="box">Box</option><option value="column">Column</option></select></label>
  </div>
  <div class="group">
    ${wordButton('workspace', 'root-folder', 'Whole Workspace', ' hidden')}
    ${wordButton('reset', 'collapse-all', 'Reset Expansion', ' hidden')}
    ${iconButton('refresh', 'refresh', 'Refresh', 'Read the catalog of the database again', isCatalog ? '' : ' hidden')}
    ${iconButton('fit', 'screen-full', 'Fit', 'Fit the diagram to the window (0)')}
    ${iconButton('zoom-in', 'zoom-in', 'Zoom in', 'Zoom in (+)')}
    ${iconButton('zoom-out', 'zoom-out', 'Zoom out', 'Zoom out (-)')}
    ${iconButton('export', 'export', 'Export&#8230;', 'Export the diagram as SVG, PNG, Mermaid or Markdown')}
  </div>
  <div class="group" id="modes" role="group" aria-label="Mode" hidden>
    ${wordButton('mode-view', 'inspect', 'View', ' class="mode" aria-pressed="true" title="Look at the diagram: a click shows an object in a preview editor and keeps the focus here, a double-click opens it, a drag pans"')}
    ${wordButton('mode-arrange', 'move', 'Arrange', ' class="mode" aria-pressed="false" title="Arrange the diagram: a click selects a box, a drag moves it, a double-click opens it; a click on a line shows its declaration"')}
  </div>
  <div class="group" id="history-tools" hidden>
    ${iconButton('undo', 'discard', 'Undo', 'Undo (Ctrl+Z)')}
    ${iconButton('redo', 'redo', 'Redo', 'Redo (Ctrl+Shift+Z)')}
    ${iconButton('save', 'save', 'Save Diagram&#8230;', 'Save the diagram in a file of the workspace', ' hidden')}
  </div>
  <div class="group" id="arrange-tools" hidden>
    ${iconButton('auto-layout', 'type-hierarchy-sub', 'Auto Layout', 'Lay the diagram out automatically again. The positions you gave the boxes are dropped; Undo brings them back.')}
    ${wordButton('show-hidden', 'eye', 'Show Hidden', ' hidden')}
    ${wordButton('remove-missing', 'clear-all', 'Remove Missing', ' title="Remove the saved objects that the workspace no longer has" hidden')}
  </div>
  <div class="group" id="selection-tools" hidden>
    <span id="selection-count" aria-live="polite"></span>
    ${iconButton('hide', 'eye-closed', 'Hide', 'Hide the selected objects (Delete)')}
    ${wordButton('columns', 'fold', 'Columns', ' title="Collapse or show the columns (C)"')}
    ${wordButton('group', 'group-by-ref-type', 'Group&#8230;', ' title="Put the selected objects in a group (G)"')}
    ${wordButton('ungroup', 'ungroup-by-ref-type', 'Ungroup', ' title="Take the selected objects out of their groups (Shift+G)" hidden')}
  </div>
</header>
<div class="toolbar status-line">
  <span id="busy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true" hidden></span>
  <div id="status" role="status" aria-live="polite">${escapeHtml(readingText(options.connection))}</div>
  <div class="group" id="limit-actions" hidden>
    ${wordButton('show-all', 'expand-all', 'Show All', ' title="Show every matching object in this diagram until it is closed. A large diagram takes longer to lay out and draw."')}
    ${wordButton('change-limit', 'settings-gear', 'Change the Limit', ' title="Open the setting hanasql.diagram.maxNodes"')}
  </div>
</div>
<div id="canvas" tabindex="0" role="application" aria-label="Diagram" aria-describedby="help">
  <svg id="svg">
    <defs>
      <marker id="end-fk" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="10" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-fk" d="M0,0 L10,5 L0,10 z"/></marker>
      <marker id="end-managed" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-managed" d="M1,1 L11,6 L1,11"/></marker>
      <marker id="end-unmanaged" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-unmanaged" d="M1,1 L11,6 L1,11 z"/></marker>
      <marker id="end-view" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-view" d="M1,1 L9,5 L1,9"/></marker>
      <marker id="end-reads" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-reads" d="M1,1 L9,5 L1,9"/></marker>
      <marker id="end-writes" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-writes" d="M1,1 L11,6 L1,11 z"/></marker>
      <marker id="end-calls" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-calls" d="M1,1 L9,5 L1,9"/></marker>
      <marker id="end-parameter-type" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-parameter-type" d="M1,1 L9,5 L1,9"/></marker>
      <marker id="start-composition" viewBox="0 0 16 10" refX="1" refY="5" markerWidth="16" markerHeight="10" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-composition" d="M1,5 L8,1 L15,5 L8,9 z"/></marker>
    </defs>
    <g id="viewport"><g id="groups"></g><g id="edges"></g><g id="nodes"></g></g>
  </svg>
</div>
<p id="help" class="visually-hidden">Arrow keys move between objects. Enter opens the definition in an editor and moves the focus there; a click shows it in a preview editor and leaves the focus here, a double-click opens it. Space shows all columns, E shows the related objects that are hidden. In Arrange mode a click selects the object instead and the arrow keys also select it, Control Space adds it to the selection, Control A selects all objects, Shift with a drag on the background selects the objects inside a rectangle and Control Shift with a drag adds them, Escape during that drag cancels it, Alt with an arrow key moves the selection, C collapses the columns, Delete hides, G puts the selection in a group and Shift G takes it out. Plus and minus zoom, 0 fits the diagram, slash finds an object.</p>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${layout}"></script>
<script nonce="${n}" src="${resource('out/src/diagram/webview/diagram-view.js')}"></script>
</body>
</html>`;
}
