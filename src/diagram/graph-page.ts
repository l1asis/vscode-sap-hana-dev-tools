/**
 * The page of the calculation view graph (docs/specs/diagnostics/calculation-view-graph.md §5), with the head, the
 * layout script and the styles of the database diagram. Pure: the panel passes the webview's URIs.
 */
import { LAYOUT_PATH, icon, iconButton, pageHead, type PageOptions } from './page';

export const GRAPH_VIEW_PATH = 'out/src/diagram/webview/graph-view.js';
/** The tab icon of the graph, by theme kind: the file icon of a calculation view. */
export const GRAPH_ICON = { light: 'images/icons/hdbcalculationview.svg', dark: 'images/icons/dark/hdbcalculationview.svg' } as const;

export function graphPage(options: PageOptions): string {
  const { nonce: n, resource } = options;
  const layout = resource(LAYOUT_PATH);
  return `<!DOCTYPE html>
<html lang="en">
${pageHead(options, 'Calculation View Graph', ['resources/diagram/diagram.css', 'resources/diagram/calculation-view-graph.css'])}
<body data-layout="${layout}">
<header class="toolbar" role="toolbar" aria-label="Calculation view graph">
  <div class="group">
    ${iconButton('fit', 'screen-full', 'Fit', 'Fit the graph to the window (0)')}
    ${iconButton('zoom-in', 'zoom-in', 'Zoom in', 'Zoom in (+)')}
    ${iconButton('zoom-out', 'zoom-out', 'Zoom out', 'Zoom out (-)')}
  </div>
  <div class="group">
    <button id="toggle-details" class="icon mode" aria-label="Details" title="Show what the selected node contains" aria-pressed="true">${icon('layout-sidebar-right')}</button>
  </div>
  <div id="status" role="status" aria-live="polite">Reading the calculation view&#8230;</div>
</header>
<div id="main">
<div id="canvas" tabindex="0" role="application" aria-label="Calculation view graph" aria-describedby="help">
  <svg id="svg">
    <defs>
      <marker id="end-read" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-read" d="M1,1 L9,5 L1,9"/></marker>
      <marker id="end-dimension" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-dimension" d="M1,1 L9,5 L1,9"/></marker>
    </defs>
    <g id="viewport"><g id="edges"></g><g id="nodes"></g></g>
  </svg>
</div>
<aside id="side" aria-label="Details">
  <div id="details" class="scroll" tabindex="-1"></div>
  <section id="lineage" class="scroll" aria-labelledby="lineage-title" hidden>
    <div class="toolbar lineage-head">
      <h2 id="lineage-title"></h2>
      ${iconButton('lineage-close', 'close', 'Close the lineage', 'Close the lineage (Escape)')}
    </div>
    <div id="lineage-directions" class="toolbar" role="group" aria-label="Direction">
      <button id="lineage-down" class="mode" aria-pressed="true" title="Show the columns that this column is made from">Comes from</button>
      <button id="lineage-up" class="mode" aria-pressed="false" title="Show the columns that are made from this column, and what else uses it">Used by</button>
    </div>
    <p id="lineage-summary" class="about" aria-live="polite"></p>
    <div id="lineage-path"></div>
  </section>
</aside>
</div>
<p id="help" class="visually-hidden">Data runs from the data sources at the bottom up to the semantics node. Arrow keys move between nodes. Space selects the XML element of a node in the text editor and leaves the focus here, Enter selects it and moves the focus there. D goes to the details of a node, where the arrow keys move between the entries, and Space or Enter on a column also shows its lineage: the columns that it comes from, or, with the button Used by and for a column of a data source, the columns that are made from it. Escape closes the lineage and then goes back to the graph. Plus and minus zoom, 0 fits the graph.</p>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${layout}"></script>
<script nonce="${n}" src="${resource(GRAPH_VIEW_PATH)}"></script>
</body>
</html>`;
}
