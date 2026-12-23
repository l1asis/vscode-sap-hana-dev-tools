/**
 * The page of the calculation view graph (docs/specs/diagnostics/calculation-view-graph.md §5), with the head, the
 * layout script and the styles of the database diagram. Pure: the panel passes the webview's URIs.
 */
import { LAYOUT_PATH, iconButton, pageHead, type PageOptions } from './page';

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
  <div id="status" role="status" aria-live="polite">Reading the calculation view&#8230;</div>
</header>
<div id="canvas" tabindex="0" role="application" aria-label="Calculation view graph" aria-describedby="help">
  <svg id="svg">
    <defs>
      <marker id="end-read" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path class="marker-read" d="M1,1 L9,5 L1,9"/></marker>
    </defs>
    <g id="viewport"><g id="edges"></g><g id="nodes"></g></g>
  </svg>
</div>
<p id="help" class="visually-hidden">Data runs from the data sources at the bottom up to the semantics node. Arrow keys move between nodes. Space selects the XML element of a node in the text editor and leaves the focus here, Enter selects it and moves the focus there. Plus and minus zoom, 0 fits the graph.</p>
<script nonce="${n}">var exports = {};</script>
<script nonce="${n}" src="${layout}"></script>
<script nonce="${n}" src="${resource(GRAPH_VIEW_PATH)}"></script>
</body>
</html>`;
}
