/**
 * The database diagram webview (docs/specs/diagnostics/database-diagram.md §4, database-diagram-file.md §4): lays
 * the diagram out in a worker with the bundled layout script, draws it as SVG, lets the user arrange it, and posts
 * what the user does to the extension. Runs in the webview, not in Node.js: it imports types only, and the page
 * defines `exports` for the module marker that the compiler writes.
 */
import type { Diagram, DiagramEdge, DiagramNodeKind, DiagramRelationKind, RelationEnd, ShownNode } from '../database-diagram';
import type { BoxPick, Frame, LayoutInput, LayoutModule, LayoutResult, LayoutTrunk, Point, Size } from '../layout';
import type { LineColumns } from '../line-columns';
import type { BoxAnchor, ColumnsChoice, DiagramArrangement, DiagramEdit, DiagramFilter, DiagramMode, DiagramStyle, FromWebview, ToWebview } from '../protocol';

interface VsCodeApi {
  postMessage(message: FromWebview): void;
  getState(): SavedState | undefined;
  setState(state: SavedState): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

/** What survives the webview being hidden and shown again. */
interface SavedState {
  readonly view?: View;
  /** The style chosen in the toolbar, and the style of the settings it was chosen over. */
  readonly style?: DiagramStyle;
  readonly settingsStyle?: DiagramStyle;
  /** View or Arrange (`database-diagram-file.md` §4.1). */
  readonly interaction?: Interaction;
}

/** What the mouse and the keys do: look and open (View), or move, select and change (Arrange). */
type Interaction = 'view' | 'arrange';

interface View {
  x: number;
  y: number;
  k: number;
}

/** How the view moves after the next layout. */
type ViewMove = Extract<ToWebview, { type: 'diagram' }>['view'];

interface Box {
  readonly node: ShownNode;
  readonly width: number;
  readonly height: number;
  readonly rows: number;
  /** A long list that shows its first columns, or a system view or routine that shows none (§4.3). */
  readonly collapsed: boolean;
  readonly markers: number;
  /** The columns the user chose to show. */
  readonly choice?: ColumnsChoice;
  /** The box of an object of the file that the index does not hold. */
  readonly missing?: true;
}

/** A box as it is drawn: its top left corner, and its column rows while they are drawn (§4.3). */
interface DrawnBox {
  readonly g: SVGGElement;
  readonly id: string;
  readonly box: Box;
  x: number;
  y: number;
  rows?: SVGGElement;
}

(() => {
  // set by the layout script, which the page loads before this one
  const layoutModule = (globalThis as unknown as { databaseDiagramLayout?: LayoutModule }).databaseDiagramLayout;
  // the geometry it shares with the calculation view graph; nothing is drawn without the script
  const { corners, legsPath, fittedView, zoomedView, nearestBox } = layoutModule ?? ({} as LayoutModule);
  const vscode = acquireVsCodeApi();
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HEADER_HEIGHT = 42;
  const ROW_HEIGHT = 18;
  const PAD = 10;
  /** The gap after the markers of a row. */
  const MARKER_GAP = 6;
  const MIN_WIDTH = 150;
  const MAX_WIDTH = 460;
  /** A box with more columns shows this many until it is opened (§4.3). */
  const COLLAPSED_ROWS = 10;
  const COLLAPSE_OVER = 12;
  /** The room the crow's foot of an end takes along its line (§4.4). */
  const SYMBOL_ROOM = 22;
  /** The room a composition's diamond takes in front of the mark of its source end (§4.4). */
  const COMPOSITION_ROOM = 16;
  /** Room between line ends on a side, and before the first bend, for the crow's feet and for the texts (§4.2). */
  const SYMBOL_END_ROOM = { portPitch: 20, trackMargin: 30 };
  const TEXT_END_ROOM = { portPitch: 24, trackMargin: 34 };
  /** A diagram with more objects shows a busy state while it is laid out and drawn (§4.2). */
  const LARGE_DIAGRAM = 1000;
  /** Below this zoom, column rows and the patterns of the lines are too small to tell apart, and not drawn (§4.3, §4.4). */
  const DETAIL_ZOOM = 0.3;
  /** Rows are drawn for the boxes up to so many panels outside the panel, and stay up to so many (§4.3). */
  const ROWS_AHEAD = 0.5;
  const ROWS_KEPT = 1.5;
  /** How far Alt+Arrow moves a box, and Alt+Shift+Arrow. */
  const NUDGE = 10;
  const FINE_NUDGE = 1;
  /** A click on the header of a routine waits so long for the second click of a double-click (§4.6). */
  const DOUBLE_CLICK_MS = 300;
  /** The mark of a routine that builds SQL at run time (§4.3), and that of an object of a database which the workspace has, too. */
  const BUILT_SQL = { class: 'built-sql', text: 'dynamic SQL', title: 'Builds SQL at run time: the objects it uses are not all known.', spoken: 'builds SQL at run time' };
  const IN_WORKSPACE = { class: 'in-workspace', text: 'workspace', title: 'Defined in the workspace by ', spoken: 'defined in the workspace' };
  /** The height of a mark, the room at its sides and the one between two. */
  const MARK_HEIGHT = 14;
  const MARK_PAD = 5;
  const MARK_GAP = 4;

  const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
  const canvas = $<HTMLDivElement>('canvas');
  const svg = document.getElementById('svg') as unknown as SVGSVGElement;
  const viewport = document.getElementById('viewport') as unknown as SVGGElement;
  const groupLayer = document.getElementById('groups') as unknown as SVGGElement;
  const edgeLayer = document.getElementById('edges') as unknown as SVGGElement;
  const nodeLayer = document.getElementById('nodes') as unknown as SVGGElement;
  const status = $<HTMLDivElement>('status');
  const search = $<HTMLInputElement>('search');
  const searchCount = $<HTMLSpanElement>('search-count');
  const nameInput = $<HTMLInputElement>('name');
  const folderInput = $<HTMLInputElement>('folder');
  const folderList = $<HTMLDataListElement>('folders');
  const layoutUri = document.body.dataset.layout ?? '';

  const saved = vscode.getState() ?? {};
  let view: View = saved.view ? { ...saved.view } : { x: 0, y: 0, k: 1 };
  let diagram: Diagram | undefined;
  let filter: DiagramFilter | undefined;
  let arrangement: DiagramArrangement = { positions: {}, columns: {}, groups: [], hidden: 0, missing: [], missingCount: 0 };
  let host: DiagramMode = 'panel';
  let readOnly = false;
  let layout: LayoutResult | undefined;
  // a webview shown again keeps the view it had; a new one fits the diagram
  let pendingView: ViewMove = saved.view ? { keep: true } : { fit: true };
  let seq = 0;
  let boxes = new Map<string, Box>();
  /** The boxes of the last drawing: `boxes` is already that of the next one while its layout runs. */
  const drawn = new Map<string, DrawnBox>();
  /** The lines of the last drawing. */
  const drawnEdges = new Map<string, SVGGElement>();
  /** The columns of the lines from a routine, which the extension works out when they are looked at, and the lines asked for (§2.7). */
  const lineColumns = new Map<string, LineColumns>();
  const asked = new Set<string>();
  /** The line under the pointer, or the column row with its box. */
  let pointed: { readonly edge: string } | { readonly box: string; readonly column: string } | undefined;
  /** What takes the marks of the columns away again. */
  let unmark: (() => void)[] = [];
  /** The box under the pointer, which has its rows at every zoom (§4.3). */
  let hovered: string | undefined;
  let matches: string[] = [];
  let matchAt = -1;
  let focusedId: string | undefined;
  /** The boxes the user selected, and the group whose title was clicked (`database-diagram-file.md` §4.1). */
  const selected = new Set<string>();
  let selectedGroup: string | undefined;

  /** The style of the settings, and the one the toolbar chose over it (§4.4). */
  let settingsStyle: DiagramStyle | undefined = saved.settingsStyle;
  let chosenStyle: DiagramStyle | undefined = saved.style;
  /** A style saved before line ends were a choice meets the boxes, as it did then. */
  const style = (): DiagramStyle => ({ lineEnds: 'box', ...(chosenStyle ?? settingsStyle ?? { lines: 'stepped', cardinality: 'symbols' }) });
  let interaction: Interaction = saved.interaction === 'arrange' ? 'arrange' : 'view';
  const save = (): void =>
    vscode.setState({ view, interaction, ...(chosenStyle ? { style: chosenStyle } : {}), ...(settingsStyle ? { settingsStyle } : {}) });
  const post = (m: FromWebview): void => vscode.postMessage(m);

  /** The top left corners the layout gave the boxes that have no saved position (§4.2). */
  function placedPositions(): Record<string, Point> {
    const out: Record<string, Point> = {};
    if (!layout) return out;
    for (const [id, b] of boxes) {
      const c = layout.nodes[id];
      if (b.missing || arrangement.positions[id] || !c) continue;
      out[id] = { x: Math.round(c.x - b.width / 2), y: Math.round(c.y - b.height / 2) };
    }
    return out;
  }
  /** Sends an edit; `anchor`: the box it should leave where it is on the screen (§4.5). */
  const edit = (e: DiagramEdit, anchor?: BoxAnchor): void => post({ type: 'edit', edit: e, placed: placedPositions(), ...(anchor ? { anchor } : {}) });

  // -------------------------------------------------------------------------
  // layout, off the UI thread when a worker can start (§4.2)
  // -------------------------------------------------------------------------

  /** The layout on the page: when no worker starts, or the worker fails. */
  const layoutHere = (input: LayoutInput): void => {
    if (!layoutModule) {
      showStatus('The layout script did not load.');
      return;
    }
    placed(layoutModule.layout(input));
  };

  /** The last request, and the one that the worker has not answered yet. */
  let lastInput: LayoutInput | undefined;
  let running: LayoutInput | undefined;
  /** The script of the worker: the one of the page, which then answers requests. */
  const workerScript = (async () => {
    const source = await (await fetch(layoutUri)).text();
    return URL.createObjectURL(new Blob([source, '\n;globalThis.databaseDiagramLayout.startWorker();\n'], { type: 'text/javascript' }));
  })();
  const startWorker = async (): Promise<Worker | undefined> => {
    try {
      const script = await workerScript;
      const w = new Worker(script);
      w.onmessage = (e: MessageEvent<LayoutResult & { error?: string }>) => {
        if (e.data.seq !== seq) return;
        if (e.data.error) {
          running = undefined;
          settledStatus = `The layout failed: ${e.data.error}`;
          setBusy(false);
          showStatus(settledStatus);
        } else placed(e.data);
      };
      w.onerror = (e) => {
        e.preventDefault();
        w.terminate();
        worker = Promise.resolve(undefined);
        if (lastInput) layoutHere(lastInput);
      };
      return w;
    } catch {
      return undefined;
    }
  };
  let worker = startWorker();

  const runLayout = async (input: LayoutInput): Promise<void> => {
    // the layout of a large diagram takes seconds: a newer request does not wait for it
    if (running && running.nodes.length > LARGE_DIAGRAM) {
      void worker.then((w) => w?.terminate());
      worker = startWorker();
    }
    lastInput = running = input;
    const w = await worker;
    if (lastInput !== input) return;
    if (w) w.postMessage(input);
    else layoutHere(input);
  };

  // -------------------------------------------------------------------------
  // text sizes
  // -------------------------------------------------------------------------

  const measure = document.createElement('canvas').getContext('2d')!;
  const fontOf = (cls: string): string => {
    const probe = document.createElementNS(SVG_NS, 'text');
    probe.setAttribute('class', cls);
    nodeLayer.appendChild(probe);
    const s = getComputedStyle(probe);
    const font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    probe.remove();
    return font;
  };
  const fonts = {
    title: fontOf('node-title'),
    detail: fontOf('node-detail'),
    marker: fontOf('col-marker'),
    name: fontOf('col-name'),
    type: fontOf('col-type'),
    end: fontOf('end-label'),
    group: fontOf('group-name'),
  };
  const widthOf = (text: string, font: string): number => {
    measure.font = font;
    return measure.measureText(text).width;
  };

  const detailText = (n: ShownNode): string => [n.detail, n.schema, n.namespace].filter((p) => !!p).join(' · ');
  const markerText = (c: ShownNode['columns'][number]): string =>
    [c.mode ?? '', c.key ? 'PK' : '', c.foreignKey ? 'FK' : '', c.notNull && !c.key ? 'NN' : ''].filter((m) => m).join(' ');

  /** A box for an object of the file that the index does not hold (`database-diagram-file.md` §3.3). */
  const missingNode = (id: string, key: string): ShownNode => ({
    id,
    kind: 'external',
    label: key,
    fullName: key,
    detail: 'not in the workspace',
    columns: [],
    columnsComplete: true,
    title: `${key}\nnot in the workspace\nThe workspace schema index has no object of this name. Hide it to remove it from the diagram file.`,
    hidden: 0,
  });

  /** A box that starts with its header and a `▸` row, and that its header opens and closes (§4.3, §4.6). */
  const startsClosed = (n: ShownNode): boolean => n.kind === 'systemView' || n.kind === 'routine';
  /** A box whose columns open and close (§4.3): a long list, or a system view or routine with rows. */
  const foldable = (n: ShownNode): boolean => n.columns.length > COLLAPSE_OVER || (startsClosed(n) && n.columns.length > 0);
  /** The columns a closed box shows: the first of a long list, none of a system view or routine. */
  const firstRows = (n: ShownNode): number => (startsClosed(n) ? 0 : COLLAPSED_ROWS);
  /** What the rows of a box are. */
  const rowWord = (n: ShownNode): string => n.rows ?? 'column';
  /** The marks at the right of the detail line, from the left. */
  const marksOf = (n: ShownNode): (typeof BUILT_SQL)[] => [...(n.dynamicSql ? [BUILT_SQL] : []), ...(n.workspace !== undefined ? [{ ...IN_WORKSPACE, title: `${IN_WORKSPACE.title}${n.workspace}` }] : [])];
  const markWidth = (mark: string): number => widthOf(mark, fonts.marker) + 2 * MARK_PAD;
  /** The room that the marks of a box take. */
  const marksWidth = (n: ShownNode): number => marksOf(n).reduce((sum, mark) => sum + markWidth(mark.text) + MARK_GAP, 0);
  /** The type of a row as the box shows it (§4.3): a routine's without a column list, and its end when it is wider than `room`. */
  const typeText = (n: ShownNode, type: string, room = Infinity): string => {
    if (!n.rows) return type;
    const short = type.replace(/^TABLE\s*\(.*$/is, 'TABLE (…)');
    if (widthOf(short, fonts.type) <= room) return short;
    let from = 1;
    while (from < short.length && widthOf(`…${short.slice(from)}`, fonts.type) > room) from++;
    return `…${short.slice(from)}`;
  };
  /** A line without a cardinality, with an arrowhead at the object it leads to: a view source or a relation of the code (§4.4). */
  const isDependency = (e: DiagramEdge): boolean => e.kind !== 'foreign-key' && e.kind !== 'managed-association' && e.kind !== 'unmanaged-association';
  const arrowOf = (e: DiagramEdge): string => `url(#end-${e.kind === 'view-source' ? 'view' : e.kind})`;

  /** The columns a box shows (§4.3): all, none, or its first ones. */
  const shownColumns = (n: ShownNode, choice: ColumnsChoice | undefined): ShownNode['columns'] =>
    choice === 'none' ? [] : choice === 'all' || !foldable(n) ? n.columns : n.columns.slice(0, firstRows(n));

  /** The size of each box, from its texts and the rows it shows (§4.3). */
  function sizeBoxes(d: Diagram): void {
    boxes = new Map();
    const add = (n: ShownNode, missing: boolean): void => {
      const choice = arrangement.columns[n.id];
      const shown = shownColumns(n, choice);
      let width = Math.max(widthOf(n.label, fonts.title) + (n.hidden > 0 ? 44 : 0), widthOf(detailText(n), fonts.detail) + (marksOf(n).length > 0 ? marksWidth(n) + 10 - MARK_GAP : 0));
      // the marker column is as wide as the widest markers of the box
      const markers = Math.max(0, ...shown.map((c) => (markerText(c) ? widthOf(markerText(c), fonts.marker) + MARKER_GAP : 0)));
      for (const c of shown) width = Math.max(width, markers + widthOf(c.name, fonts.name) + 18 + widthOf(typeText(n, c.type), fonts.type));
      const open = choice !== 'none';
      const extra = (open && foldable(n) ? 1 : 0) + (open && n.kind !== 'external' && !n.columnsComplete ? 1 : 0);
      const rows = shown.length + extra;
      boxes.set(n.id, {
        node: n,
        width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil(width) + 2 * PAD)),
        height: HEADER_HEIGHT + (rows > 0 ? rows * ROW_HEIGHT + 8 : 0),
        rows,
        collapsed: choice === undefined && foldable(n),
        markers,
        ...(choice ? { choice } : {}),
        ...(missing ? { missing: true as const } : {}),
      });
    };
    for (const n of d.nodes) add(n, false);
    for (const m of arrangement.missing) add(missingNode(m.id, m.key), true);
  }

  function relayout(): void {
    if (!diagram) return;
    sizeBoxes(diagram);
    setBusy(boxes.size > LARGE_DIAGRAM);
    showStatus(busy ? `Laying out ${diagram.nodes.length} objects…` : settledStatus);
    const { lines, cardinality, lineEnds } = style();
    /** Where an end meets its box at a column (§4.4): the row of its first shown column, the `▸` row or the header. */
    const portOf = (id: string, columns: readonly string[] | undefined): number | undefined => {
      const box = boxes.get(id);
      if (lineEnds !== 'column' || !layoutModule || !box || box.missing || !columns) return undefined;
      const own = columns.filter((c) => box.node.columns.some((x) => x.name === c));
      const shown = shownColumns(box.node, box.choice).map((c) => c.name);
      return layoutModule.columnPort({ shown, more: box.collapsed, headerOnly: box.choice === 'none' }, own);
    };
    const endSize = (end: RelationEnd | undefined): { width: number; height: number } | undefined =>
      cardinality === 'text' && end ? { width: widthOf(end.text, fonts.end) + 6, height: 14 } : undefined;
    const positions: Record<string, Point> = {};
    for (const id of boxes.keys()) if (arrangement.positions[id]) positions[id] = arrangement.positions[id];
    for (const m of arrangement.missing) positions[m.id] = { x: m.x, y: m.y };
    const input: LayoutInput = {
      seq: ++seq,
      routing: lines,
      headRoom: cardinality === 'symbols' ? SYMBOL_ROOM : 10,
      endRoom: cardinality === 'symbols' ? SYMBOL_END_ROOM : TEXT_END_ROOM,
      nodes: [...boxes.values()].map((b) => ({ id: b.node.id, width: b.width, height: b.height })),
      edges: diagram.edges.map((e) => {
        const w = e.label ? widthOf(e.label, fonts.detail) + 10 : 0;
        const start = endSize(e.ends?.source);
        const end = endSize(e.ends?.target);
        // a dependency and a condition of more than equal columns meet the box
        const columns = !isDependency(e) && e.pairsComplete !== false;
        const source = columns ? portOf(e.from, e.sourceColumns) : undefined;
        const target = columns ? portOf(e.to, e.targetColumns) : undefined;
        return {
          id: e.id,
          from: e.from,
          to: e.to,
          width: w,
          height: e.label ? 16 : 0,
          ...(start ? { startLabel: start } : {}),
          ...(end ? { endLabel: end } : {}),
          ...(cardinality === 'symbols' && !isDependency(e) ? { bothHeads: true as const } : {}),
          ...(source !== undefined || target !== undefined
            ? { ports: { ...(source !== undefined ? { source } : {}), ...(target !== undefined ? { target } : {}) } }
            : {}),
          ...(e.composition ? { startMarker: COMPOSITION_ROOM } : {}),
        };
      }),
      ...(Object.keys(positions).length > 0 ? { positions } : {}),
      groups: arrangement.groups.map((g) => ({ name: g.name, members: g.members, titleWidth: Math.ceil(widthOf(g.name, fonts.group)) })),
    };
    void runLayout(input);
  }

  // -------------------------------------------------------------------------
  // drawing (§4.3, §4.4)
  // -------------------------------------------------------------------------

  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, parent?: Element): SVGElementTagNameMap[K] => {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    parent?.appendChild(e);
    return e;
  };
  const text = (content: string, attrs: Record<string, string | number>, parent: Element): SVGTextElement => {
    const t = el('text', attrs, parent);
    t.textContent = content;
    return t;
  };
  const tooltip = (content: string, parent: Element): void => {
    el('title', {}, parent).textContent = content;
  };

  /** A path through the points, rounded at the bends: curved lines. */
  function pathOf(points: readonly Point[]): string {
    if (points.length === 0) return '';
    let d = `M${points[0].x},${points[0].y}`;
    for (let i = 1; i < points.length - 1; i++) {
      const p = points[i];
      const next = points[i + 1];
      d += ` Q${p.x},${p.y} ${(p.x + next.x) / 2},${(p.y + next.y) / 2}`;
    }
    const last = points[points.length - 1];
    return `${d} L${last.x},${last.y}`;
  }

  /**
   * The crow's foot of one end (§4.4): a foot for many, a bar for one, a circle for zero, nothing for a bound that is
   * not declared. `at` is the end on the box, `next` the next point of the line; `from` moves the mark along it.
   */
  function drawSymbol(end: RelationEnd | undefined, at: Point, next: Point, from: number, parent: Element): void {
    if (!end) return;
    const len = Math.hypot(next.x - at.x, next.y - at.y) || 1;
    const dx = (next.x - at.x) / len;
    const dy = (next.y - at.y) / len;
    const p = (along: number, across: number): string => `${at.x + dx * (from + along) - dy * across},${at.y + dy * (from + along) + dx * across}`;
    const many = end.max === '*' || end.max > 1;
    let d = '';
    if (many) d += `M${p(0, -6)} L${p(11, 0)} L${p(0, 6)} M${p(0, 0)} L${p(11, 0)}`;
    const bar = (along: number): void => void (d += ` M${p(along, -5)} L${p(along, 5)}`);
    if (!many) bar(8);
    if (end.min !== undefined && end.min >= 1) bar(many ? 15 : 12);
    const g = el('g', { class: 'end-symbol' }, parent);
    el('path', { d }, g);
    if (end.min === 0) {
      const [cx, cy] = p(many ? 18 : 15, 0).split(',');
      el('circle', { cx, cy, r: 3.5 }, g);
    }
  }

  function drawEdge(e: DiagramEdge, route: LayoutResult['edges'][string]): void {
    const g = el('g', { class: `edge rel-${e.kind}${e.uncertain ? ' uncertain' : ''}`, 'data-id': e.id, 'data-from': e.from, 'data-to': e.to }, edgeLayer);
    tooltip(lineColumns.get(e.id)?.title ?? e.title, g);
    drawnEdges.set(e.id, g);
    const { lines, cardinality } = style();
    const draw = (points: readonly Point[]): string => (lines === 'curved' ? pathOf(points) : legsPath(points));
    // the hover area covers the whole route; the line is drawn from where it leaves the trunk of a shared end (§4.4)
    el('path', { class: 'edge-hit', d: draw(route.points) }, g);
    const line = el('path', { class: 'edge-line', d: draw(route.branch ?? route.points) }, g);
    // a view reads its source: a dependency, with an arrow; the relations of ER show their cardinality instead
    if (isDependency(e) && route.endMark) {
      // at a shared end the arrowhead sits where the mark of the branch starts, pointing to the box
      const { at, toward } = route.endMark;
      el('path', { class: 'mark-anchor', d: `M${toward.x},${toward.y} L${at.x},${at.y}`, 'marker-end': arrowOf(e) }, g);
    } else if (isDependency(e)) line.setAttribute('marker-end', arrowOf(e));
    if (e.composition && route.startMark) {
      // at a shared end the diamond sits where the mark of the branch starts
      const { at, toward } = route.startMark;
      el('path', { class: 'mark-anchor', d: `M${at.x},${at.y} L${toward.x},${toward.y}`, 'marker-start': 'url(#start-composition)' }, g);
    } else if (e.composition) line.setAttribute('marker-start', 'url(#start-composition)');
    const p = corners(route.points);
    if (!isDependency(e) && cardinality === 'symbols' && p.length >= 2) {
      const [start, end] = [route.startMark, route.endMark];
      drawSymbol(e.ends?.source, start?.at ?? p[0], start?.toward ?? p[1], e.composition ? COMPOSITION_ROOM : 0, g);
      drawSymbol(e.ends?.target, end?.at ?? p[p.length - 1], end?.toward ?? p[p.length - 2], 0, g);
    }
    if (!isDependency(e) && cardinality === 'text') {
      for (const [end, at] of [[e.ends?.source, route.startLabel], [e.ends?.target, route.endLabel]] as const) {
        if (end && at) text(end.text, { class: 'end-label', x: at.x, y: at.y + 4, 'text-anchor': 'middle' }, g);
      }
    }
    if (e.label && route.label) {
      const w = widthOf(e.label, fonts.detail) + 8;
      const lg = el('g', { class: 'edge-label', transform: `translate(${route.label.x - w / 2},${route.label.y - 8})` }, g);
      el('rect', { width: w, height: 16, rx: 3 }, lg);
      text(e.label, { x: 4, y: 12 }, lg);
    }
    // a click shows (§4.6); the second click of a double-click, which opens, shows nothing again
    g.addEventListener('click', (ev) => {
      if (ev.detail < 2) post({ type: 'openEdge', id: e.id, preview: true });
    });
  }

  /**
   * The trunk of an end that several lines share (§4.4): in the color and pattern of their kind when they have one, else
   * a neutral line; faded when every line of it is uncertain.
   */
  function drawTrunk(trunk: LayoutTrunk): void {
    const lines = trunk.edges.map((id) => diagram?.edges.find((e) => e.id === id)).filter((e) => e !== undefined);
    const kinds = new Set(lines.map((e) => e.kind));
    const kind = kinds.size === 1 ? `rel-${[...kinds][0]}` : 'mixed';
    const uncertain = lines.length > 0 && lines.every((e) => e.uncertain);
    const g = el('g', { class: `trunk ${kind}${uncertain ? ' uncertain' : ''}` }, edgeLayer);
    for (const points of trunk.paths) el('path', { class: 'edge-line', d: style().lines === 'curved' ? pathOf(points) : legsPath(points) }, g);
  }

  /** The frame of a group with its name (`database-diagram-file.md` §6.4). */
  function drawGroup(name: string, frame: LayoutResult['groups'][string]): void {
    const g = el('g', { class: `diagram-group${selectedGroup === name ? ' selected' : ''}`, 'data-group': name }, groupLayer);
    el('rect', { class: 'group-frame', x: frame.x, y: frame.y, width: frame.width, height: frame.height, rx: 6 }, g);
    const title = el('g', { class: 'group-title', tabindex: 0, role: 'button', 'data-group': name }, g);
    title.setAttribute('aria-label', `Group ${name}`);
    tooltip(`Group ${name}: drag to move its objects, click to select them, double-click to rename it (F2)`, title);
    el('rect', { class: 'hit', x: frame.x, y: frame.y, width: Math.max(frame.width, 0), height: 24, rx: 6 }, title);
    text(name, { class: 'group-name', x: frame.x + 12, y: frame.y + 17 }, title);
  }

  /** The click on a header that waits for the second click of a double-click. */
  let opening: number | undefined;

  function drawNode(id: string, at: Point): void {
    const box = boxes.get(id)!;
    const n = box.node;
    const x = at.x - box.width / 2;
    const y = at.y - box.height / 2;
    const classes = ['node', `kind-${n.kind}`];
    if (box.missing) classes.push('missing');
    if (n.context) classes.push('context');
    if (n.focus) classes.push('focus');
    if (n.uncertain) classes.push('uncertain');
    if (matches.includes(id)) classes.push('match');
    if (selected.has(id)) classes.push('selected');
    const g = el('g', { class: classes.join(' '), transform: `translate(${x},${y})`, tabindex: 0, role: 'group', 'data-id': id }, nodeLayer);
    g.setAttribute(
      'aria-label',
      box.missing
        ? `${n.fullName}, not in the workspace`
        : `${n.fullName}, ${detailText(n)}, ${n.columns.length} ${rowWord(n)}s${box.choice === 'none' ? ' collapsed' : ''}${marksOf(n).map((mark) => `, ${mark.spoken}`).join('')}${n.hidden > 0 ? `, ${n.hidden} related objects not shown` : ''}`
    );
    el('rect', { class: 'node-body', width: box.width, height: box.height, rx: 4 }, g);
    el('path', { class: 'node-stripe', d: `M0,4 a4,4 0 0 1 4,-4 h${box.width - 8} a4,4 0 0 1 4,4 v0 h-${box.width} z` }, g);
    const header = el('g', { class: 'node-header' }, g);
    tooltip(n.title, header);
    el('rect', { class: 'hit', width: box.width, height: HEADER_HEIGHT }, header);
    text(n.label, { class: 'node-title', x: PAD, y: 20 }, header);
    text(detailText(n), { class: 'node-detail', x: PAD, y: 35 }, header);
    let markX = box.width - 6 - marksWidth(n) + MARK_GAP;
    for (const { class: name, text: label, title } of marksOf(n)) {
      const w = markWidth(label);
      const mark = el('g', { class: name, transform: `translate(${markX},24)` }, header);
      tooltip(title, mark);
      el('rect', { width: w, height: MARK_HEIGHT, rx: 3 }, mark);
      text(label, { class: 'col-marker', x: MARK_PAD, y: 10 }, mark);
      markX += w + MARK_GAP;
    }
    header.addEventListener('click', (ev) => {
      window.clearTimeout(opening);
      if (ev.detail >= 2) return;
      if (!startsClosed(n) || !foldable(n)) post({ type: 'open', id, preview: true });
      // a system view has no file to show: its header opens and closes its columns (§4.6)
      else if (!n.file) toggleAllColumns(id);
      // a double-click opens the file of a routine, and changes no rows
      else opening = window.setTimeout(() => toggleAllColumns(id), DOUBLE_CLICK_MS);
    });

    if (n.hidden > 0) {
      const label = `+${n.hidden}`;
      const w = widthOf(label, fonts.detail) + 12;
      const badge = el('g', { class: 'expand', transform: `translate(${box.width - w - 6},7)`, role: 'button' }, g);
      tooltip(`Show ${n.hidden} more related object${n.hidden > 1 ? 's' : ''} (E)`, badge);
      el('rect', { width: w, height: 16, rx: 8 }, badge);
      text(label, { x: w / 2, y: 12, 'text-anchor': 'middle' }, badge);
      badge.addEventListener('click', (ev) => {
        ev.stopPropagation();
        edit({ kind: 'expand', id });
      });
    }

    if (box.rows > 0) el('line', { class: 'node-rule', x1: 0, x2: box.width, y1: HEADER_HEIGHT, y2: HEADER_HEIGHT }, g);
    drawn.set(id, { g, id, box, x, y });
  }

  /** The column rows of a box, with their tooltips and clicks (§4.3). */
  function drawRows({ g: node, id, box }: DrawnBox): SVGGElement {
    const n = box.node;
    const g = el('g', { class: 'rows' }, node);
    const shown = shownColumns(n, box.choice);
    let rowY = HEADER_HEIGHT + 4;
    for (const c of shown) {
      const row = el('g', { class: 'row', transform: `translate(0,${rowY})`, 'data-column': c.name }, g);
      tooltip(`${c.name} ${c.mode ? `${c.mode} ` : ''}${c.type}${c.key ? ', primary key' : ''}${c.foreignKey ? ', foreign key' : ''}${c.notNull && !c.key ? ', NOT NULL' : ''}`, row);
      el('rect', { class: 'hit', width: box.width, height: ROW_HEIGHT }, row);
      text(markerText(c), { class: 'col-marker', x: PAD, y: 13 }, row);
      text(c.name, { class: `col-name${c.key ? ' key' : ''}`, x: PAD + box.markers, y: 13 }, row);
      const room = n.rows ? box.width - 2 * PAD - box.markers - widthOf(c.name, fonts.name) - 18 : undefined;
      text(typeText(n, c.type, room), { class: 'col-type', x: box.width - PAD, y: 13, 'text-anchor': 'end' }, row);
      row.addEventListener('click', (ev) => {
        if (ev.detail < 2) post({ type: 'open', id, column: c.name, preview: true });
      });
      rowY += ROW_HEIGHT;
    }
    if (foldable(n)) {
      const more = el('g', { class: 'row more', transform: `translate(0,${rowY})`, role: 'button' }, g);
      el('rect', { class: 'hit', width: box.width, height: ROW_HEIGHT }, more);
      const rest = n.columns.length - firstRows(n);
      text(box.collapsed ? `▸ ${rest} ${firstRows(n) > 0 ? 'more ' : ''}${rowWord(n)}${rest === 1 ? '' : 's'}` : `▴ fewer ${rowWord(n)}s`, { x: PAD, y: 13 }, more);
      more.addEventListener('click', (ev) => {
        ev.stopPropagation();
        toggleAllColumns(id, true);
      });
      rowY += ROW_HEIGHT;
    }
    if (n.kind !== 'external' && !n.columnsComplete) {
      const row = el('g', { class: 'row incomplete', transform: `translate(0,${rowY})` }, g);
      text(`${n.columns.length > 0 ? '… ' : ''}${rowWord(n)}s not known`, { x: PAD, y: 13 }, row);
    }
    return g;
  }

  const panelSize = (): Size => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  /**
   * Draws the column rows of the boxes in or near the panel at a zoom that makes them readable, and of the box under the
   * pointer, and takes away the others (§4.3). `panel` is read before the page is changed: later it costs a layout.
   */
  function showRows(panel: Size): void {
    const readable = view.k >= DETAIL_ZOOM;
    const near = (d: DrawnBox, panels: number): boolean => {
      const [x, y] = [d.x * view.k + view.x, d.y * view.k + view.y];
      const [mx, my] = [panel.width * panels, panel.height * panels];
      return x < panel.width + mx && x + d.box.width * view.k > -mx && y < panel.height + my && y + d.box.height * view.k > -my;
    };
    let changed = false;
    for (const d of drawn.values()) {
      if (d.box.rows === 0) continue;
      const wanted = d.id === hovered || (readable && near(d, d.rows ? ROWS_KEPT : ROWS_AHEAD));
      if (wanted === !!d.rows) continue;
      changed = true;
      d.rows?.remove();
      d.rows = wanted ? drawRows(d) : undefined;
    }
    if (changed && pointed) markColumns();
  }

  /** Marks one row as read, at its right edge, or as written, at its left one, in the color and pattern of the line (§4.4). */
  function markRow(row: Element, box: Box, kind: 'reads' | 'writes'): void {
    const x = kind === 'writes' ? 2.5 : box.width - 2.5;
    const mark = el('line', { class: `use use-${kind}`, x1: x, x2: x, y1: 1, y2: ROW_HEIGHT - 1 }, row);
    row.classList.add('used');
    unmark.push(() => {
      mark.remove();
      row.classList.remove('used');
    });
  }

  /** Marks the lines of the routines that use the column under the pointer, or the rows of the columns that the line under it uses (§4.4). */
  function markColumns(): void {
    for (const undo of unmark) undo();
    unmark = [];
    if (!pointed || !diagram) return;
    if ('edge' in pointed) {
      const id = pointed.edge;
      const used = lineColumns.get(id);
      const target = drawn.get(diagram.edges.find((e) => e.id === id)?.to ?? '');
      if (!used || !target?.rows) return;
      const { node, choice } = target.box;
      const shown = new Set(shownColumns(node, choice).map((c) => c.name));
      const behind = new Set(node.columns.filter((c) => !shown.has(c.name)).map((c) => c.name));
      for (const kind of ['reads', 'writes'] as const) {
        const names = new Set(used[kind]);
        for (const row of target.rows.querySelectorAll('.row')) {
          const column = row.getAttribute('data-column');
          // the `▸` row stands for the columns that it hides
          const hit = column !== null ? names.has(column) : row.classList.contains('more') && used[kind].some((c) => behind.has(c));
          if (hit) markRow(row, target.box, kind);
        }
      }
      return;
    }
    const { box, column } = pointed;
    for (const e of diagram.edges) {
      const used = e.to === box ? lineColumns.get(e.id) : undefined;
      const g = drawnEdges.get(e.id);
      const writes = used?.writes.includes(column);
      if (!g || !used || !(writes || used.reads.includes(column))) continue;
      // a line that writes other columns, and only reads this one, is drawn as one that reads
      const as = !writes && e.kind === 'writes' ? ['uses', 'as-reads'] : ['uses'];
      const arrows = as.length > 1 ? [...g.querySelectorAll('.edge-line, .mark-anchor')].filter((p) => p.getAttribute('marker-end')) : [];
      g.classList.add(...as);
      for (const p of arrows) p.setAttribute('marker-end', 'url(#end-reads)');
      unmark.push(() => {
        g.classList.remove(...as);
        for (const p of arrows) p.setAttribute('marker-end', arrowOf(e));
      });
    }
  }

  /** The pointer is on `target`: asks for the columns that are not known yet, and marks those that are (§4.4). */
  function pointAt(target: Element | undefined): void {
    const edge = target?.closest('.edge')?.getAttribute('data-id') ?? undefined;
    const column = target?.closest('.row')?.getAttribute('data-column') ?? undefined;
    const box = target?.closest('.node')?.getAttribute('data-id') ?? undefined;
    const now = edge !== undefined ? { edge } : box !== undefined && column !== undefined ? { box, column } : undefined;
    if (JSON.stringify(now) === JSON.stringify(pointed)) return;
    pointed = now;
    markColumns();
    const ids = (diagram?.edges ?? []).filter((e) => (e.kind === 'reads' || e.kind === 'writes') && (edge !== undefined ? e.id === edge : now && e.to === box) && !asked.has(e.id)).map((e) => e.id);
    if (ids.length === 0) return;
    for (const id of ids) asked.add(id);
    post({ type: 'columns', ids });
  }
  const hover = (id: string | undefined): void => {
    if (id === hovered) return;
    hovered = id;
    showRows(panelSize());
  };
  canvas.addEventListener('pointerover', (e) => {
    const target = e.target as Element;
    hover(target.closest('.node')?.getAttribute('data-id') ?? undefined);
    pointAt(target);
  });
  canvas.addEventListener('pointerleave', () => {
    pointAt(undefined);
    hover(undefined);
  });
  // a larger panel shows more boxes
  new ResizeObserver(() => showRows(panelSize())).observe(canvas);

  /** Draws a box at another place while it is dragged. */
  function moveBox(id: string, x: number, y: number): void {
    const d = drawn.get(id);
    if (!d) return;
    [d.x, d.y] = [x, y];
    d.g.setAttribute('transform', `translate(${x},${y})`);
  }

  function placed(result: LayoutResult): void {
    if (result.seq !== seq || !diagram) return;
    running = undefined;
    layout = result;
    // the view first: the size of the panel costs a layout of the page once the boxes are drawn
    const pending = pendingView;
    pendingView = { keep: true };
    if ('fit' in pending) fit();
    else if ('center' in pending) center(pending.center);
    else if ('anchor' in pending) keepInPlace(pending.anchor);
    const panel = panelSize();
    groupLayer.replaceChildren();
    edgeLayer.replaceChildren();
    nodeLayer.replaceChildren();
    drawn.clear();
    drawnEdges.clear();
    unmark = [];
    pointed = undefined;
    svg.classList.remove('dragging');
    for (const [name, frame] of Object.entries(result.groups)) drawGroup(name, frame);
    for (const trunk of result.trunks ?? []) drawTrunk(trunk);
    for (const e of diagram.edges) {
      const route = result.edges[e.id];
      if (route) drawEdge(e, route);
    }
    for (const id of boxes.keys()) if (result.nodes[id]) drawNode(id, result.nodes[id]);
    applyView(panel);
    if (focusedId) (nodeLayer.querySelector(`[data-id="${CSS.escape(focusedId)}"]`) as SVGGElement | null)?.focus({ preventScroll: true });
    if (busy) {
      setBusy(false);
      showStatus(settledStatus);
    }
    showTools();
  }

  /** All rows of a long list, a system view or a routine, or its first ones again (§4.3). */
  function toggleAllColumns(id: string, fromRow = false): void {
    focusedId = id;
    const box = boxes.get(id);
    const closing = box?.choice === 'all';
    let anchor = anchorOf([id]);
    // `▴ fewer columns` closes the list: the `▸` row of the closed box takes the place of the clicked row (§4.5)
    if (anchor && box && closing && fromRow) {
      const rowsAbove = box.node.columns.length - firstRows(box.node);
      anchor = { ...anchor, y: anchor.y + rowsAbove * ROW_HEIGHT * view.k };
    }
    edit({ kind: 'columns', ids: [id], value: closing ? undefined : 'all' }, anchor);
  }

  /**
   * Where the box that a column edit of `ids` keeps in place is on the panel now (§4.5): the focused box when it is
   * one of them, else the first.
   */
  function anchorOf(ids: readonly string[]): BoxAnchor | undefined {
    const id = focusedId !== undefined && ids.includes(focusedId) ? focusedId : ids[0];
    const corner = id !== undefined ? cornerOf(id) : undefined;
    return corner ? { id: id!, x: corner.x * view.k + view.x, y: corner.y * view.k + view.y } : undefined;
  }

  /** Pans so that the corner of the box of `a` is at its point, and as much of the box shows as fits (§4.5). */
  function keepInPlace(a: BoxAnchor): void {
    const corner = cornerOf(a.id);
    const box = boxes.get(a.id);
    if (!corner || !box || !layoutModule) return;
    const frame = { ...corner, width: box.width, height: box.height };
    view = layoutModule.anchoredView(view, frame, a, { width: canvas.clientWidth, height: canvas.clientHeight });
  }

  // -------------------------------------------------------------------------
  // zoom, pan, fit (§4.5)
  // -------------------------------------------------------------------------

  function applyView(panel = panelSize()): void {
    // the patterns of the lines go with the rows (§4.4)
    svg.classList.toggle('far', view.k < DETAIL_ZOOM);
    viewport.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
    showRows(panel);
    save();
  }

  function fit(): void {
    view = fittedView(layout, panelSize());
  }

  function center(id: string): void {
    const p = layout?.nodes[id];
    if (!p) return;
    view = { k: view.k, x: canvas.clientWidth / 2 - p.x * view.k, y: canvas.clientHeight / 2 - p.y * view.k };
  }

  function zoomBy(factor: number, cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2): void {
    view = zoomedView(view, factor, { x: cx, y: cy });
    applyView();
  }

  /** Pans so that the box of `id` is in view. */
  function reveal(id: string): void {
    const box = boxes.get(id);
    const p = layout?.nodes[id];
    if (!box || !p) return;
    const left = (p.x - box.width / 2) * view.k + view.x;
    const right = (p.x + box.width / 2) * view.k + view.x;
    const top = (p.y - box.height / 2) * view.k + view.y;
    const bottom = (p.y + box.height / 2) * view.k + view.y;
    if (left < 0 || top < 0 || right > canvas.clientWidth || bottom > canvas.clientHeight) {
      center(id);
      applyView();
    }
  }

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    },
    { passive: false }
  );

  // -------------------------------------------------------------------------
  // selection, panning and moving boxes (database-diagram-file.md §4.1)
  // -------------------------------------------------------------------------

  /** The top left corner of a box as drawn. */
  const cornerOf = (id: string): Point | undefined => {
    const c = layout?.nodes[id];
    const b = boxes.get(id);
    return c && b ? { x: c.x - b.width / 2, y: c.y - b.height / 2 } : undefined;
  };
  const membersOf = (name: string): string[] => arrangement.groups.find((g) => g.name === name)?.members.filter((id) => boxes.has(id)) ?? [];
  /** Whether the user arranges the diagram now: Arrange mode, in a diagram that can change. */
  const arranging = (): boolean => interaction === 'arrange' && !readOnly;
  /** What a selection action applies to: the selected boxes, else the box that has the keyboard focus. */
  const targets = (): string[] => {
    if (selected.size > 0) return [...selected].filter((id) => boxes.has(id));
    const id = (document.activeElement as Element | null)?.closest?.('.node')?.getAttribute('data-id');
    return id && boxes.has(id) ? [id] : [];
  };

  function showSelection(): void {
    for (const g of nodeLayer.querySelectorAll('.node')) g.classList.toggle('selected', selected.has(g.getAttribute('data-id')!));
    for (const g of groupLayer.querySelectorAll('.diagram-group')) g.classList.toggle('selected', g.getAttribute('data-group') === selectedGroup);
    showTools();
  }
  function select(ids: readonly string[], add: boolean, group?: string): void {
    if (!add) selected.clear();
    for (const id of ids) {
      if (add && selected.has(id) && ids.length === 1) selected.delete(id);
      else selected.add(id);
    }
    selectedGroup = group;
    showSelection();
  }
  function clearSelection(): void {
    selected.clear();
    selectedGroup = undefined;
    showSelection();
  }

  /** The drawn frame of every shown box, the missing ones among them. */
  const drawnFrames = (): Record<string, Frame> =>
    layout && layoutModule ? layoutModule.boxFrames([...boxes.values()].map((b) => ({ id: b.node.id, width: b.width, height: b.height })), layout) : {};
  /** The boxes of a selection rectangle or of Select All, with no group (`database-diagram-file.md` §4.1). */
  function pick(within: Record<string, Frame>, how: BoxPick): void {
    if (!layoutModule) return;
    const ids = layoutModule.pickBoxes(within, selected, how);
    selected.clear();
    for (const id of ids) selected.add(id);
    selectedGroup = undefined;
    showSelection();
  }
  /** A point of the panel in the coordinates of the diagram. */
  const diagramPoint = (clientX: number, clientY: number): Point => {
    const r = canvas.getBoundingClientRect();
    return { x: (clientX - r.left - view.x) / view.k, y: (clientY - r.top - view.y) / view.k };
  };

  type Drag =
    | { kind: 'pan'; x: number; y: number; vx: number; vy: number; moved: boolean }
    | { kind: 'move'; x: number; y: number; ids: string[]; from: Map<string, Point>; groups: string[]; moved: boolean }
    | { kind: 'rectangle'; x: number; y: number; add: boolean; frames: Record<string, Frame>; pointer: number; moved: boolean };
  let drag: Drag | undefined;
  /** The click that ends a pan or a move shows nothing. */
  let dragged = false;
  canvas.addEventListener(
    'click',
    (e) => {
      if (dragged) {
        dragged = false;
        e.stopPropagation();
        return;
      }
      // View: a click shows what it is on, in a preview editor, and the diagram keeps the focus
      if (!arranging()) return;
      const target = e.target as Element;
      // the controls of a box work in both modes
      if (target.closest('.expand, .row.more')) return;
      const title = target.closest('.group-title');
      const node = target.closest('.node');
      const add = e.ctrlKey || e.metaKey;
      // Arrange: a click selects the box alone, Ctrl or Cmd adds it or takes it away; a line shows its declaration
      if (title) {
        const name = title.getAttribute('data-group')!;
        select(membersOf(name), add, name);
        e.stopPropagation();
      } else if (node) {
        select([node.getAttribute('data-id')!], add);
        e.stopPropagation();
      } else if (!target.closest('.edge')) clearSelection();
    },
    { capture: true }
  );
  /** A press of the clicks in a row, as the browser counts them for a double-click, was a drag. */
  let draggedInClicks = false;
  canvas.addEventListener('mousedown', (e) => {
    if (e.detail <= 1) draggedInClicks = false;
  });
  canvas.addEventListener('dblclick', (e) => {
    if (draggedInClicks) return;
    const target = e.target as Element;
    const title = target.closest('.group-title');
    const node = target.closest('.node');
    const edge = target.closest('.edge');
    // a double-click opens an object, its column or a relation's declaration in a kept editor with the focus;
    // in Arrange it renames a group
    if (title) {
      if (arranging()) edit({ kind: 'renameGroup', name: title.getAttribute('data-group')! });
    } else if (node && !target.closest('.expand, .row.more')) {
      const column = target.closest('.row')?.getAttribute('data-column') ?? undefined;
      post({ type: 'open', id: node.getAttribute('data-id')!, ...(column !== undefined ? { column } : {}), preview: false });
    } else if (edge) post({ type: 'openEdge', id: edge.getAttribute('data-id')!, preview: false });
  });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    // a press on selected text would start the browser's drag of that text, which cancels the pointer (§4.6)
    window.getSelection()?.removeAllRanges();
    dragged = false;
    const target = e.target as Element;
    const title = target.closest('.group-title');
    const node = target.closest('.node');
    if (arranging() && (title || node)) {
      const group = title?.getAttribute('data-group') ?? undefined;
      const id = node?.getAttribute('data-id') ?? undefined;
      const ids = group !== undefined ? membersOf(group) : id && selected.has(id) ? targets() : id ? [id] : [];
      const from = new Map<string, Point>();
      for (const i of ids) {
        const p = cornerOf(i);
        if (p) from.set(i, p);
      }
      // the frames of the groups whose boxes all move go with them
      const moving = new Set(from.keys());
      const groups = arrangement.groups.filter((g) => g.members.every((m) => moving.has(m) || !boxes.has(m))).map((g) => g.name);
      drag = { kind: 'move', x: e.clientX, y: e.clientY, ids: [...from.keys()], from, groups, moved: false };
      return;
    }
    // Shift with a drag on the background draws a selection rectangle; Ctrl or Cmd adds its boxes
    if (arranging() && e.shiftKey && layoutModule) {
      drag = { kind: 'rectangle', x: e.clientX, y: e.clientY, add: e.ctrlKey || e.metaKey, frames: drawnFrames(), pointer: e.pointerId, moved: false };
      return;
    }
    drag = { kind: 'pan', x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false };
  });

  canvas.addEventListener('dragstart', (e) => e.preventDefault());

  /** The rectangle being drawn, in the coordinates of the panel. */
  let marquee: SVGRectElement | undefined;
  /** Draws the rectangle from the press to the pointer and marks the boxes it holds. */
  function drawRectangle(d: Extract<Drag, { kind: 'rectangle' }>, e: PointerEvent): void {
    const r = canvas.getBoundingClientRect();
    marquee ??= el('rect', { class: 'marquee' }, svg);
    marquee.setAttribute('x', String(Math.min(d.x, e.clientX) - r.left));
    marquee.setAttribute('y', String(Math.min(d.y, e.clientY) - r.top));
    marquee.setAttribute('width', String(Math.abs(e.clientX - d.x)));
    marquee.setAttribute('height', String(Math.abs(e.clientY - d.y)));
    const inside = new Set(layoutModule!.pickBoxes(d.frames, [], { from: diagramPoint(d.x, d.y), to: diagramPoint(e.clientX, e.clientY), add: false }));
    for (const g of nodeLayer.querySelectorAll('.node')) g.classList.toggle('picked', inside.has(g.getAttribute('data-id')!));
  }
  function removeRectangle(): void {
    marquee?.remove();
    marquee = undefined;
    for (const g of nodeLayer.querySelectorAll('.picked')) g.classList.remove('picked');
    canvas.classList.remove('selecting');
  }
  // Escape during the drag drops the rectangle and keeps the selection; the click that ends the press does nothing
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || drag?.kind !== 'rectangle') return;
      e.preventDefault();
      e.stopPropagation();
      if (canvas.hasPointerCapture(drag.pointer)) canvas.releasePointerCapture(drag.pointer);
      drag = undefined;
      dragged = true;
      draggedInClicks = true;
      removeRectangle();
    },
    { capture: true }
  );

  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) canvas.setPointerCapture(e.pointerId);
    drag.moved = true;
    if (drag.kind === 'rectangle') {
      canvas.classList.add('selecting');
      drawRectangle(drag, e);
      return;
    }
    if (drag.kind === 'pan') {
      canvas.classList.add('panning');
      view = { k: view.k, x: drag.vx + dx, y: drag.vy + dy };
      applyView();
      return;
    }
    canvas.classList.add('moving');
    svg.classList.add('dragging');
    const ddx = dx / view.k;
    const ddy = dy / view.k;
    const panel = panelSize();
    for (const [id, p] of drag.from) moveBox(id, p.x + ddx, p.y + ddy);
    showRows(panel);
    for (const name of drag.groups) groupLayer.querySelector(`[data-group="${CSS.escape(name)}"]`)?.setAttribute('transform', `translate(${ddx},${ddy})`);
  });
  const endDrag = (e: PointerEvent): void => {
    const d = drag;
    drag = undefined;
    canvas.classList.remove('panning', 'moving');
    if (!d?.moved) return;
    canvas.releasePointerCapture(e.pointerId);
    dragged = true;
    draggedInClicks = true;
    if (d.kind === 'rectangle') {
      removeRectangle();
      // a cancelled pointer selects nothing
      if (e.type === 'pointerup') pick(d.frames, { from: diagramPoint(d.x, d.y), to: diagramPoint(e.clientX, e.clientY), add: d.add });
      return;
    }
    if (d.kind === 'move') {
      // a cancelled pointer has no position: everything goes back to where it was
      if (e.type !== 'pointerup') {
        svg.classList.remove('dragging');
        for (const [id, p] of d.from) {
          const at = cornerOf(id) ?? p;
          moveBox(id, at.x, at.y);
        }
        showRows(panelSize());
        for (const name of d.groups) groupLayer.querySelector(`[data-group="${CSS.escape(name)}"]`)?.removeAttribute('transform');
        return;
      }
      const positions: Record<string, Point> = {};
      for (const [id, p] of d.from) positions[id] = { x: Math.round(p.x + (e.clientX - d.x) / view.k), y: Math.round(p.y + (e.clientY - d.y) / view.k) };
      edit({ kind: 'move', positions });
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  /** Moves the selection, else the focused box, with the keyboard. */
  function nudge(dx: number, dy: number): void {
    const positions: Record<string, Point> = {};
    for (const id of targets()) {
      const p = cornerOf(id);
      if (p) positions[id] = { x: Math.round(p.x + dx), y: Math.round(p.y + dy) };
    }
    if (Object.keys(positions).length > 0) edit({ kind: 'move', positions });
  }

  function hideTargets(): void {
    const ids = targets();
    if (ids.length === 0) return;
    selected.clear();
    if (focusedId && ids.includes(focusedId)) focusedId = undefined;
    edit({ kind: 'hide', ids });
  }
  /** Collapses the columns of the targets, or shows them again when all are collapsed. */
  function toggleCollapsed(): void {
    const ids = targets();
    if (ids.length === 0) return;
    const collapsed = ids.every((id) => boxes.get(id)?.choice === 'none');
    edit({ kind: 'columns', ids, ...(collapsed ? {} : { value: 'none' as const }) }, anchorOf(ids));
  }
  const groupTargets = (): void => {
    const ids = targets();
    if (ids.length > 0) edit({ kind: 'group', ids });
  };
  const ungroupTargets = (): void => {
    const ids = targets();
    if (ids.length > 0) edit({ kind: 'ungroup', ids });
  };

  // -------------------------------------------------------------------------
  // keyboard (§4.6)
  // -------------------------------------------------------------------------

  const nodeElement = (id: string): SVGGElement | null => nodeLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);

  function focusNode(id: string): void {
    focusedId = id;
    reveal(id);
    nodeElement(id)?.focus({ preventScroll: true });
    showTools();
  }

  canvas.addEventListener('focusin', (e) => {
    const id = (e.target as Element).getAttribute?.('data-id');
    if (id && boxes.has(id)) {
      focusedId = id;
      showTools();
    }
  });

  // the selection tools follow the box that has the focus
  canvas.addEventListener('focusout', () => window.setTimeout(showTools, 0));

  /** Ctrl or Cmd with A; by its key code too, as VS Code finds the shortcut in a layout without Latin letters. */
  const isSelectAll = (e: KeyboardEvent): boolean =>
    (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'a' || e.keyCode === 65);

  canvas.addEventListener('keydown', (e) => {
    // Select All: every shown box in Arrange mode, nothing in View mode; the listener of the document ends the event (§4.6)
    if (isSelectAll(e)) {
      if (arranging()) pick(drawnFrames(), { all: true });
      return;
    }
    const target = e.target as Element;
    const id = target.getAttribute('data-id') && boxes.has(target.getAttribute('data-id')!) ? target.getAttribute('data-id')! : undefined;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key in arrows) {
      e.preventDefault();
      if (e.altKey) {
        if (!arranging()) return;
        const step = e.shiftKey ? FINE_NUDGE : NUDGE;
        nudge(arrows[e.key][0] * step, arrows[e.key][1] * step);
        return;
      }
      const next = id ? nearestBox(layout?.nodes ?? {}, id, ...arrows[e.key]) : diagram?.nodes[0]?.id;
      if (!next) return;
      focusNode(next);
      // in Arrange mode the selection follows the focus, as in a list
      if (arranging()) select([next], false);
      return;
    }
    const arrange = arranging();
    const groupTitle = target.closest('.group-title');
    switch (e.key) {
      case 'Enter':
        if (id) post({ type: 'open', id, preview: false });
        else if (groupTitle) select(membersOf(groupTitle.getAttribute('data-group')!), false, groupTitle.getAttribute('data-group')!);
        break;
      case ' ':
        // Ctrl or Cmd with Space adds the focused box to the selection or takes it away
        if (id && arrange && (e.ctrlKey || e.metaKey)) select([id], true);
        else if (id && foldable(boxes.get(id)!.node) && boxes.get(id)!.choice !== 'none') toggleAllColumns(id);
        break;
      case 'e':
      case 'E':
        if (id && boxes.get(id)!.node.hidden > 0) edit({ kind: 'expand', id });
        break;
      case 'Delete':
      case 'h':
      case 'H':
        if (!arrange) return;
        hideTargets();
        break;
      case 'c':
      case 'C':
        if (!arrange) return;
        toggleCollapsed();
        break;
      case 'g':
        if (!arrange) return;
        groupTargets();
        break;
      case 'G':
        if (!arrange) return;
        ungroupTargets();
        break;
      case 'F2': {
        const name = groupTitle?.getAttribute('data-group') ?? selectedGroup;
        if (!arrange || name === undefined) return;
        edit({ kind: 'renameGroup', name });
        break;
      }
      case 'Escape':
        clearSelection();
        break;
      case '+':
      case '=':
        zoomBy(1.2);
        break;
      case '-':
        zoomBy(1 / 1.2);
        break;
      case '0':
        fit();
        applyView();
        break;
      default:
        return;
    }
    e.preventDefault();
  });

  document.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    // Select All selects text in a text field alone (§4.6). VS Code listens on the window and runs its own Select All on
    // the whole page, also for a cancelled event: it must not get this one
    if (isSelectAll(e) && !(active?.tagName === 'INPUT' && (active as HTMLInputElement).type !== 'checkbox')) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const inInput = document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'SELECT';
    if (e.key === '/' && !inInput) {
      e.preventDefault();
      search.focus();
      search.select();
      return;
    }
    // a panel keeps its own history; in a file's editor VS Code undoes the text document (§4.4)
    if (host === 'file' || inInput || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === 'z') post({ type: e.shiftKey ? 'redo' : 'undo' });
    else if (key === 'y' && !e.shiftKey) post({ type: 'redo' });
  });

  // -------------------------------------------------------------------------
  // search (§4.6)
  // -------------------------------------------------------------------------

  function runSearch(step: number): void {
    const q = search.value.trim().toLowerCase();
    matches = q && diagram ? diagram.nodes.filter((n) => n.fullName.toLowerCase().includes(q)).map((n) => n.id) : [];
    for (const g of nodeLayer.querySelectorAll('.node')) g.classList.toggle('match', matches.includes(g.getAttribute('data-id')!));
    if (matches.length === 0) {
      matchAt = -1;
      searchCount.textContent = q ? 'No match' : '';
      return;
    }
    matchAt = step === 0 ? 0 : (Math.max(matchAt, 0) + step + matches.length) % matches.length;
    searchCount.textContent = `${matchAt + 1} of ${matches.length}`;
    center(matches[matchAt]);
    applyView();
  }
  search.addEventListener('input', () => runSearch(0));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (e.altKey && matches[matchAt]) {
        focusNode(matches[matchAt]);
        return;
      }
      runSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      search.value = '';
      runSearch(0);
    }
  });

  // -------------------------------------------------------------------------
  // toolbar (§3.2, §5; database-diagram-file.md §4.1)
  // -------------------------------------------------------------------------

  const checked = <T extends string>(container: string): T[] =>
    [...document.querySelectorAll<HTMLInputElement>(`#${container} input[type=checkbox]`)].filter((c) => c.checked).map((c) => c.value as T);

  const sendFilter = (): void => {
    edit({
      kind: 'filter',
      filter: {
        folder: folderInput.value.trim(),
        name: nameInput.value.trim(),
        kinds: checked<DiagramNodeKind>('kinds'),
        relations: checked<DiagramRelationKind>('relations'),
      },
    });
  };
  let typing: number | undefined;
  for (const input of [nameInput, folderInput]) {
    input.addEventListener('input', () => {
      window.clearTimeout(typing);
      typing = window.setTimeout(sendFilter, 300);
    });
  }
  /** The relations of the code show only with the routines (§3.2): their checkboxes keep their state meanwhile. */
  const showCodeRelations = (): void => {
    const code = checked<DiagramNodeKind>('kinds').includes('routine');
    for (const c of document.querySelectorAll<HTMLInputElement>('#relations input.code')) {
      c.disabled = !code;
      c.parentElement!.title = code ? '' : 'Shown while Routines is checked';
    }
  };
  for (const box of document.querySelectorAll<HTMLInputElement>('#kinds input, #relations input')) box.addEventListener('change', sendFilter);

  // the buttons go when the diagram is drawn: the diagram takes the focus
  $('show-all').addEventListener('click', () => {
    canvas.focus();
    post({ type: 'showAll' });
  });
  $('change-limit').addEventListener('click', () => post({ type: 'changeLimit' }));
  $('fit').addEventListener('click', () => {
    fit();
    applyView();
  });
  $('zoom-in').addEventListener('click', () => zoomBy(1.2));
  $('zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
  $('workspace').addEventListener('click', () => edit({ kind: 'showWorkspace' }));
  $('refresh').addEventListener('click', () => post({ type: 'refresh' }));
  $('reset').addEventListener('click', () => edit({ kind: 'resetExpansion' }));
  $('export').addEventListener('click', () => post({ type: 'export', ...exportSvg() }));
  $('undo').addEventListener('click', () => post({ type: 'undo' }));
  $('redo').addEventListener('click', () => post({ type: 'redo' }));
  const autoLayout = $<HTMLButtonElement>('auto-layout');
  /** What Auto Layout does, from the page: its tooltip while it can act. */
  const autoLayoutTitle = autoLayout.title;
  autoLayout.addEventListener('click', () => edit({ kind: 'autoLayout' }));
  /** Switches between View and Arrange; View drops the selection. */
  function setInteraction(next: Interaction): void {
    interaction = next;
    if (next === 'view') clearSelection();
    save();
    showTools();
  }
  $('mode-view').addEventListener('click', () => setInteraction('view'));
  $('mode-arrange').addEventListener('click', () => setInteraction('arrange'));
  $('show-hidden').addEventListener('click', () => edit({ kind: 'showHidden' }));
  $('remove-missing').addEventListener('click', () => edit({ kind: 'removeMissing' }));
  $('save').addEventListener('click', () => post({ type: 'save', placed: placedPositions() }));
  $('hide').addEventListener('click', hideTargets);
  $('columns').addEventListener('click', toggleCollapsed);
  $('group').addEventListener('click', groupTargets);
  $('ungroup').addEventListener('click', ungroupTargets);
  const linesSelect = $<HTMLSelectElement>('lines');
  const cardinalitySelect = $<HTMLSelectElement>('cardinality');
  const lineEndsSelect = $<HTMLSelectElement>('line-ends');
  const showStyle = (): void => {
    linesSelect.value = style().lines;
    cardinalitySelect.value = style().cardinality;
    lineEndsSelect.value = style().lineEnds;
  };
  for (const select of [linesSelect, cardinalitySelect, lineEndsSelect]) {
    select.addEventListener('change', () => {
      chosenStyle = {
        lines: linesSelect.value as DiagramStyle['lines'],
        cardinality: cardinalitySelect.value as DiagramStyle['cardinality'],
        lineEnds: lineEndsSelect.value as DiagramStyle['lineEnds'],
      };
      save();
      relayout();
    });
  }
  showStyle();

  /** The buttons that apply now: the arranging ones, and those of a selection (`database-diagram-file.md` §4.1). */
  function showTools(): void {
    const arrange = arranging();
    canvas.classList.toggle('arranging', arrange);
    $('modes').hidden = readOnly || !diagram;
    $('mode-view').setAttribute('aria-pressed', String(!arrange));
    $('mode-arrange').setAttribute('aria-pressed', String(arrange));
    $('history-tools').hidden = readOnly || !diagram;
    $('save').hidden = host !== 'panel';
    $('arrange-tools').hidden = !arrange || !diagram;
    $('limit-actions').hidden = !diagram?.tooMany;
    if (diagram?.tooMany) $('show-all').querySelector('.label')!.textContent = `Show All ${diagram.tooMany.count}`;
    // without a position the layered layout already places every box: an edit would change nothing
    autoLayout.disabled = Object.keys(arrangement.positions).length === 0 && arrangement.missing.length === 0;
    autoLayout.title = autoLayout.disabled ? 'No box has a position: the automatic layout already places them all.' : autoLayoutTitle;
    // the words change, the icon stays (§4.8)
    const hidden = $('show-hidden');
    hidden.hidden = arrangement.hidden === 0;
    hidden.querySelector('.label')!.textContent = `Show Hidden (${arrangement.hidden})`;
    const missing = $('remove-missing');
    missing.hidden = arrangement.missingCount === 0;
    missing.querySelector('.label')!.textContent = `Remove Missing (${arrangement.missingCount})`;
    const ids = targets();
    $('selection-tools').hidden = !arrange || ids.length === 0;
    $('selection-count').textContent = `${ids.length} selected`;
    $('ungroup').hidden = !ids.some((id) => arrangement.groups.some((g) => g.members.includes(id)));
  }

  /** The diagram as a standalone SVG document, with the colors of the current theme written into it (§5.1), and its size. */
  function exportSvg(): { svg: string; width: number; height: number } {
    const left = Math.floor(layout?.left ?? 0);
    const top = Math.floor(layout?.top ?? 0);
    const width = Math.ceil(layout?.width ?? 0);
    const height = Math.ceil(layout?.height ?? 0);
    const marked = [...nodeLayer.querySelectorAll('.match, .selected'), ...groupLayer.querySelectorAll('.selected')];
    const marks = marked.map((m) => [m, m.getAttribute('class')] as const);
    for (const m of marked) m.classList.remove('match', 'selected');
    // every row and every pattern, whatever the zoom and pan; nothing of it is painted
    const under = pointed;
    pointed = undefined;
    markColumns();
    const far = svg.classList.contains('far');
    svg.classList.remove('far');
    const added = [...drawn.values()].filter((d) => !d.rows && d.box.rows > 0).map(drawRows);
    const copy = svg.cloneNode(true) as SVGSVGElement;
    const from = [svg, ...svg.querySelectorAll('*')];
    const to = [copy, ...copy.querySelectorAll('*')];
    const properties = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style'];
    // hit areas and expand badges are controls, not part of the drawing
    const controls: Element[] = [];
    // only what differs from the element the property is inherited from (opacity is not inherited)
    const computed = new Map<Element, CSSStyleDeclaration>();
    const styleOf = (e: Element): CSSStyleDeclaration => {
      let c = computed.get(e);
      if (!c) computed.set(e, (c = getComputedStyle(e)));
      return c;
    };
    from.forEach((source, i) => {
      const target = to[i];
      if (source.matches('.hit, .edge-hit, .expand')) controls.push(target);
      for (const a of ['tabindex', 'role', 'aria-label', 'class', 'data-id', 'data-from', 'data-to', 'data-group']) target.removeAttribute(a);
      // a tooltip draws nothing
      if (source.tagName === 'title') return;
      // presentation attributes, not a style attribute: the page's CSP allows no inline style
      const own = styleOf(source);
      const parent = source === svg ? undefined : source.parentElement && styleOf(source.parentElement);
      for (const p of properties) {
        const value = own.getPropertyValue(p);
        const inherited = p === 'opacity' ? '1' : parent?.getPropertyValue(p);
        if (value !== inherited) target.setAttribute(p, value);
      }
    });
    for (const [m, cls] of marks) if (cls !== null) m.setAttribute('class', cls);
    for (const rows of added) rows.remove();
    svg.classList.toggle('far', far);
    pointed = under;
    markColumns();
    for (const c of controls) c.remove();
    copy.querySelector('#viewport')?.removeAttribute('transform');
    copy.removeAttribute('id');
    copy.setAttribute('xmlns', SVG_NS);
    copy.setAttribute('width', String(width));
    copy.setAttribute('height', String(height));
    copy.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
    const background = el('rect', { x: left, y: top, width, height, fill: getComputedStyle(document.body).backgroundColor });
    copy.insertBefore(background, copy.firstChild);
    return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(copy)}\n`, width, height };
  }

  /**
   * The PNG of an SVG of Export…, `width` by `height` pixels, on the editor background (§5.3), as Base64; `undefined`
   * when the image does not load or the canvas cannot hold it. An SVG without `foreignObject` from a `data:` URL
   * leaves the canvas readable.
   */
  async function drawPng(source: string, width: number, height: number): Promise<string | undefined> {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await image.decode();
    const picture = document.createElement('canvas');
    picture.width = width;
    picture.height = height;
    const context = picture.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => picture.toBlob(resolve, 'image/png'));
    if (!blob) return undefined;
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    return url.slice(url.indexOf(',') + 1);
  }

  // -------------------------------------------------------------------------
  // messages from the extension
  // -------------------------------------------------------------------------

  function showStatus(message: string): void {
    if (status.textContent !== message) status.textContent = message;
  }
  /** What the status line says once the diagram is drawn. */
  let settledStatus = '';
  /** The layout of a large diagram runs, or its drawing (§4.2). */
  let busy = false;
  function setBusy(on: boolean): void {
    busy = on;
    $('busy').hidden = !on;
    canvas.setAttribute('aria-busy', String(on));
  }

  function setFilter(f: DiagramFilter, folders: readonly string[], focus: boolean, expanded: boolean): void {
    filter = f;
    if (document.activeElement !== nameInput) nameInput.value = f.name;
    if (document.activeElement !== folderInput) folderInput.value = f.folder;
    folderList.replaceChildren(
      ...folders.map((p) => {
        const o = document.createElement('option');
        o.value = p;
        return o;
      })
    );
    for (const c of document.querySelectorAll<HTMLInputElement>('#kinds input')) c.checked = f.kinds.includes(c.value as DiagramNodeKind);
    for (const c of document.querySelectorAll<HTMLInputElement>('#relations input')) c.checked = f.relations.includes(c.value as DiagramRelationKind);
    showCodeRelations();
    const catalog = host === 'catalog';
    $('scope-filters').hidden = focus;
    // an object of a database has no folder
    folderInput.hidden = catalog;
    $('workspace').hidden = !focus;
    $('workspace').querySelector('.label')!.textContent = catalog ? 'Whole Schema' : 'Whole Workspace';
    $('refresh').hidden = !catalog;
    $('reset').hidden = !expanded;
  }

  window.addEventListener('message', (e: MessageEvent<ToWebview>) => {
    const m = e.data;
    if (m.type === 'status') {
      settledStatus = m.text;
      if (m.clear) {
        seq++;
        setBusy(false);
        diagram = undefined;
        layout = undefined;
        groupLayer.replaceChildren();
        edgeLayer.replaceChildren();
        nodeLayer.replaceChildren();
        drawn.clear();
        drawnEdges.clear();
        unmark = [];
        pointed = undefined;
        showTools();
      }
      if (!busy) showStatus(m.text);
      return;
    }
    if (m.type === 'history') {
      // the keys still post their message; the extension ignores it (database-diagram-file.md §4.4)
      $<HTMLButtonElement>('undo').disabled = !m.undo;
      $<HTMLButtonElement>('redo').disabled = !m.redo;
      return;
    }
    if (m.type === 'collect') {
      post({ type: 'save', placed: placedPositions() });
      return;
    }
    if (m.type === 'png') {
      drawPng(m.svg, m.width, m.height).then(
        (data) => post({ type: 'png', ...(data !== undefined ? { data } : {}) }),
        () => post({ type: 'png' })
      );
      return;
    }
    if (m.type === 'columns') {
      lineColumns.set(m.id, m.columns);
      const title = drawnEdges.get(m.id)?.querySelector('title');
      if (title) title.textContent = m.columns.title;
      if (pointed) markColumns();
      return;
    }
    // another state of the index may have other columns
    lineColumns.clear();
    asked.clear();
    diagram = m.diagram;
    arrangement = m.arrangement;
    host = m.mode;
    readOnly = m.readOnly;
    // boxes that are gone leave the selection
    const ids = new Set([...m.diagram.nodes.map((n) => n.id), ...m.arrangement.missing.map((x) => x.id)]);
    for (const id of [...selected]) if (!ids.has(id)) selected.delete(id);
    if (selectedGroup !== undefined && !m.arrangement.groups.some((g) => g.name === selectedGroup)) selectedGroup = undefined;
    // a change of the settings replaces the toolbar's choice
    if (
      settingsStyle &&
      (settingsStyle.lines !== m.style.lines || settingsStyle.cardinality !== m.style.cardinality || (settingsStyle.lineEnds ?? 'box') !== m.style.lineEnds)
    )
      chosenStyle = undefined;
    settingsStyle = m.style;
    save();
    showStyle();
    setFilter(m.filter, m.folders, m.focus, m.expanded);
    // a fit or center that waits for its layout stays when an update follows
    if (!('keep' in m.view)) pendingView = m.view;
    const n = m.diagram.nodes.length;
    const missing = m.arrangement.missingCount > 0 ? ` · ${m.arrangement.missingCount} saved object${m.arrangement.missingCount > 1 ? 's' : ''} not found` : '';
    if (m.diagram.tooMany) {
      settledStatus = `${m.diagram.tooMany.count} objects match, more than the ${m.diagram.tooMany.limit} that a diagram shows (hanasql.diagram.maxNodes). Narrow the diagram with ${host === 'catalog' ? '' : 'a folder, '}a name or the object kinds.`;
    } else if (n === 0) {
      settledStatus = `${host === 'catalog' && m.focus ? 'The catalog does not have the object any more, or you may not see it.' : filter && (filter.name || filter.folder) ? 'No object matches the filter.' : 'No table, view or table type to show.'}${missing}`;
    } else {
      settledStatus = `${n} object${n > 1 ? 's' : ''}, ${m.diagram.edges.length} relation${m.diagram.edges.length === 1 ? '' : 's'}${missing}`;
    }
    runSearchQuietly();
    showTools();
    relayout();
  });

  /** Keeps the search marks of a new diagram without moving the view. */
  function runSearchQuietly(): void {
    const q = search.value.trim().toLowerCase();
    matches = q && diagram ? diagram.nodes.filter((n) => n.fullName.toLowerCase().includes(q)).map((n) => n.id) : [];
    matchAt = matches.length > 0 ? Math.min(Math.max(matchAt, 0), matches.length - 1) : -1;
    searchCount.textContent = q ? (matches.length ? `${matchAt + 1} of ${matches.length}` : 'No match') : '';
  }

  post({ type: 'ready' });
})();
