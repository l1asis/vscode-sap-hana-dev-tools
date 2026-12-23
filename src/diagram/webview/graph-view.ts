/**
 * The calculation view graph webview (docs/specs/diagnostics/calculation-view-graph.md §5 – §7): lays the graph out in
 * a worker with the layout script of the database diagram, draws it as SVG, and posts what the user opens to the
 * extension. Runs in the webview, not in Node.js: it imports types only, and the page defines `exports` for the module
 * marker that the compiler writes.
 */
import type { CalculationViewGraph, GraphFinding, GraphLine, GraphPart } from '../calculation-view-graph';
import type { FromGraphView, ToGraphView } from '../graph-protocol';
import type { LayoutInput, LayoutModule, LayoutResult, Point, ViewTransform } from '../layout';

(() => {
  /** What survives the webview being hidden and shown again. */
  interface SavedState {
    readonly view?: ViewTransform;
    /** The user zoomed or panned: an update keeps the view instead of fitting the graph again (§6.3). */
    readonly moved?: boolean;
  }
  interface Box {
    readonly part: GraphPart;
    readonly width: number;
    readonly findings: readonly GraphFinding[];
    /** The sign and number of its findings, in the class of the most severe one. */
    readonly mark?: { readonly text: string; readonly severity: GraphFinding['severity']; readonly width: number };
  }
  type VsCode = { postMessage(message: FromGraphView): void; getState(): SavedState | undefined; setState(state: SavedState): void };
  const vscode = (globalThis as unknown as { acquireVsCodeApi(): VsCode }).acquireVsCodeApi();
  // set by the layout script, which the page loads before this one
  const layoutModule = (globalThis as unknown as { databaseDiagramLayout?: LayoutModule }).databaseDiagramLayout;
  const { legsPath, fittedView, zoomedView, nearestBox } = layoutModule ?? ({} as LayoutModule);

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const HEIGHT = 42;
  const PAD = 10;
  const MIN_WIDTH = 120;
  const MAX_WIDTH = 320;
  /** The room between a box and the edge of the panel when the view pans to it. */
  const MARGIN = 12;
  const SEVERITIES = ['error', 'warning', 'information', 'hint'] as const;
  /** The sign of a severity: it is told apart by more than its color (§6.2). */
  const SIGNS: Readonly<Record<GraphFinding['severity'], string>> = { error: '\u00d7', warning: '!', information: 'i', hint: '?' };

  const $ = <T extends Element>(id: string): T => document.getElementById(id) as unknown as T;
  const canvas = $<HTMLDivElement>('canvas');
  const svg = $<SVGSVGElement>('svg');
  const viewport = $<SVGGElement>('viewport');
  const edgeLayer = $<SVGGElement>('edges');
  const nodeLayer = $<SVGGElement>('nodes');
  const status = $<HTMLDivElement>('status');

  const saved = vscode.getState() ?? {};
  let view: ViewTransform = saved.view ?? { x: 0, y: 0, k: 1 };
  let moved = saved.moved ?? false;
  let graph: CalculationViewGraph | undefined;
  let boxes = new Map<string, Box>();
  let layout: LayoutResult | undefined;
  let seq = 0;
  let focusedId: string | undefined;
  /** The part at the cursor of the text editor. */
  let currentId: string | undefined;
  /** The box to bring into view after the next layout. */
  let revealNext: string | undefined;

  const post = (m: FromGraphView): void => vscode.postMessage(m);
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

  // -------------------------------------------------------------------------
  // layout, off the UI thread when a worker can start (§4)
  // -------------------------------------------------------------------------

  let lastInput: LayoutInput | undefined;
  const layoutHere = (input: LayoutInput): void => {
    if (layoutModule) placed(layoutModule.layout(input));
    else showStatus('The layout script did not load.');
  };
  let worker = (async (): Promise<Worker | undefined> => {
    try {
      const source = await (await fetch(document.body.dataset.layout ?? '')).text();
      const w = new Worker(URL.createObjectURL(new Blob([source, '\n;globalThis.databaseDiagramLayout.startWorker();\n'], { type: 'text/javascript' })));
      w.onmessage = (e: MessageEvent<LayoutResult & { error?: string }>) => {
        if (e.data.seq !== seq) return;
        if (e.data.error) showStatus(`The layout failed: ${e.data.error}`);
        else placed(e.data);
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
  })();
  const runLayout = async (input: LayoutInput): Promise<void> => {
    lastInput = input;
    const w = await worker;
    if (lastInput !== input) return;
    if (w) w.postMessage(input);
    else layoutHere(input);
  };

  // -------------------------------------------------------------------------
  // boxes (§6.1)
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
  const fonts = { title: fontOf('node-title'), detail: fontOf('node-detail') };
  const widthOf = (text: string, font: string): number => {
    measure.font = font;
    return measure.measureText(text).width;
  };
  /** `text`, cut with an ellipsis to `room`; the tooltip has all of it. */
  const cut = (text: string, font: string, room: number): string => {
    if (widthOf(text, font) <= room) return text;
    let end = text.length - 1;
    while (end > 1 && widthOf(`${text.slice(0, end)}\u2026`, font) > room) end--;
    return `${text.slice(0, end)}\u2026`;
  };

  function boxOf(part: GraphPart, findings: readonly GraphFinding[]): Box {
    const severity = SEVERITIES.find((s) => findings.some((f) => f.severity === s));
    const words = severity && `${SIGNS[severity]} ${findings.length}`;
    const mark = severity && words ? { text: words, severity, width: Math.ceil(widthOf(words, fonts.title)) + 10 } : undefined;
    const width = Math.max(widthOf(part.label, fonts.title) + (mark ? mark.width + 8 : 0), widthOf(part.detail, fonts.detail));
    return { part, findings, width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.ceil(width) + 2 * PAD)), ...(mark ? { mark } : {}) };
  }

  function show(m: Extract<ToGraphView, { type: 'graph' }>): void {
    graph = m.graph;
    boxes = new Map(m.graph.parts.map((p) => [p.id, boxOf(p, m.findings[p.id] ?? [])]));
    svg.classList.toggle('stale', m.stale);
    showStatus(summary(m), (m.findings[''] ?? []).map((f) => f.text).join('\n'));
    void runLayout({
      seq: ++seq,
      direction: 'BT',
      routing: 'stepped',
      rankGap: 64,
      headRoom: 10,
      endRoom: { portPitch: 18, trackMargin: 20 },
      nodes: [...boxes.values()].map((b) => ({ id: b.part.id, width: b.width, height: HEIGHT })),
      edges: m.graph.lines.map((l) => ({ id: l.id, from: l.from, to: l.to, width: 0, height: 0 })),
      ...(m.graph.parts.some((p) => p.place) ? { positions: Object.fromEntries(m.graph.parts.flatMap((p) => (p.place ? [[p.id, p.place] as const] : []))) } : {}),
    });
  }

  /** The status line: the note, the size of the graph, what it leaves out, and its findings by severity (§6.4). */
  function summary({ graph: g, findings, note }: Extract<ToGraphView, { type: 'graph' }>): string {
    const all = Object.values(findings).flat();
    const count = (s: GraphFinding['severity'], word: string): string[] => {
      const n = all.filter((f) => f.severity === s).length;
      return n > 0 ? [plural(n, word)] : [];
    };
    const sources = g.parts.filter((p) => p.kind === 'source').length;
    const nodes = g.parts.filter((p) => p.kind !== 'source' && p.kind !== 'missing' && p.kind !== 'semantics').length;
    const size = g.parts.length > 0 ? [`${plural(nodes, 'node')}, ${plural(sources, 'data source')}`] : [];
    const left = g.sharedDimensions > 0 ? [`${plural(g.sharedDimensions, 'shared dimension')} not shown`] : [];
    const found = [...count('error', 'error'), ...count('warning', 'warning'), ...count('information', 'note'), ...count('hint', 'hint')];
    return [...(note ? [note] : []), ...size, ...left, ...(found.length > 0 ? [found.join(', ')] : [])].join(' \u00b7 ');
  }
  function showStatus(message: string, title = ''): void {
    if (status.textContent !== message) status.textContent = message;
    status.title = title;
  }

  // -------------------------------------------------------------------------
  // drawing (§6)
  // -------------------------------------------------------------------------

  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent: Element): SVGElementTagNameMap[K] => {
    const e = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    parent.appendChild(e);
    return e;
  };
  const text = (content: string, attrs: Record<string, string | number>, parent: Element): void => {
    el('text', attrs, parent).textContent = content;
  };

  function drawLine(line: GraphLine, points: readonly Point[]): void {
    const g = el('g', { class: `edge rel-read${line.uncertain ? ' uncertain' : ''}`, 'data-line': line.id }, edgeLayer);
    el('title', {}, g).textContent = line.title;
    const d = legsPath(points);
    el('path', { class: 'edge-hit', d }, g);
    el('path', { class: 'edge-line', d, 'marker-end': 'url(#end-read)' }, g);
  }

  function drawBox({ part, width, findings, mark }: Box, center: Point): void {
    const g = el(
      'g',
      { class: `node kind-${part.kind}`, transform: `translate(${center.x - width / 2},${center.y - HEIGHT / 2})`, tabindex: 0, role: 'group', 'data-id': part.id },
      nodeLayer
    );
    const reads = graph!.lines.filter((l) => l.to === part.id).map((l) => boxes.get(l.from)?.part.label ?? '');
    g.setAttribute('aria-label', [part.label, part.detail, ...(reads.length > 0 ? [`reads ${reads.join(', ')}`] : []), ...findings.map((f) => `${f.severity}: ${f.text}`)].join(', '));
    // the messages show on the whole box
    el('title', {}, g).textContent = [part.title, ...findings.map((f) => `${SIGNS[f.severity]} ${f.text}`)].join('\n');
    el('rect', { class: 'node-body', width, height: HEIGHT, rx: 4 }, g);
    el('path', { class: 'node-stripe', d: `M0,4 a4,4 0 0 1 4,-4 h${width - 8} a4,4 0 0 1 4,4 v0 h-${width} z` }, g);
    const header = el('g', { class: 'node-header' }, g);
    el('rect', { class: 'hit', width, height: HEIGHT }, header);
    const room = width - 2 * PAD;
    text(cut(part.label, fonts.title, room - (mark ? mark.width + 8 : 0)), { class: 'node-title', x: PAD, y: 20 }, header);
    text(cut(part.detail, fonts.detail, room), { class: 'node-detail', x: PAD, y: 35 }, header);
    if (mark) {
      const badge = el('g', { class: `finding ${mark.severity}`, transform: `translate(${width - mark.width - 6},8)` }, header);
      el('rect', { width: mark.width, height: 16, rx: 3 }, badge);
      text(mark.text, { x: mark.width / 2, y: 12, 'text-anchor': 'middle' }, badge);
    }
  }

  const nodeElement = (id: string): SVGGElement | null => nodeLayer.querySelector(`[data-id="${CSS.escape(id)}"]`);

  function placed(result: LayoutResult): void {
    if (result.seq !== seq || !graph) return;
    layout = result;
    if (!moved) view = fittedView(layout, panelSize());
    const refocus = focusedId !== undefined && document.activeElement?.getAttribute('data-id') === focusedId;
    edgeLayer.replaceChildren();
    nodeLayer.replaceChildren();
    for (const line of graph.lines) {
      const route = result.edges[line.id];
      if (route) drawLine(line, route.points);
    }
    for (const [id, box] of boxes) if (result.nodes[id]) drawBox(box, result.nodes[id]);
    showCurrent();
    applyView();
    if (revealNext) reveal(revealNext);
    revealNext = undefined;
    if (refocus) (nodeElement(focusedId!) ?? canvas).focus({ preventScroll: true });
  }

  /** Marks the part at the cursor of the text editor (§7.2). */
  function showCurrent(): void {
    for (const g of nodeLayer.querySelectorAll('.node')) {
      const on = g.getAttribute('data-id') === currentId;
      g.classList.toggle('current', on);
      if (on) g.setAttribute('aria-current', 'true');
      else g.removeAttribute('aria-current');
    }
  }

  // -------------------------------------------------------------------------
  // zoom, pan, fit (§6.3)
  // -------------------------------------------------------------------------

  const panelSize = (): { width: number; height: number } => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  function applyView(): void {
    viewport.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
    vscode.setState({ view, moved });
  }
  function fit(): void {
    moved = false;
    if (layout) view = fittedView(layout, panelSize());
    applyView();
  }
  function zoomBy(factor: number, at: Point = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 }): void {
    if (!layoutModule) return;
    moved = true;
    view = zoomedView(view, factor, at);
    applyView();
  }
  /** Pans no further than it takes to show the box of `id`. */
  function reveal(id: string): void {
    const box = boxes.get(id);
    const p = layout?.nodes[id];
    if (!box || !p) return;
    /** How far to move a stretch of the panel's axis into it; its start wins when it does not fit. */
    const shift = (from: number, to: number, size: number): number => (from < MARGIN || to - from > size - 2 * MARGIN ? MARGIN - from : Math.min(0, size - MARGIN - to));
    const [w, h] = [(box.width / 2) * view.k, (HEIGHT / 2) * view.k];
    const [x, y] = [p.x * view.k + view.x, p.y * view.k + view.y];
    const dx = shift(x - w, x + w, canvas.clientWidth);
    const dy = shift(y - h, y + h, canvas.clientHeight);
    if (dx === 0 && dy === 0) return;
    view = { k: view.k, x: view.x + dx, y: view.y + dy };
    applyView();
  }
  // a graph that the user did not zoom or pan stays fitted
  new ResizeObserver(() => {
    if (!moved && layout) fit();
  }).observe(canvas);

  $('fit').addEventListener('click', fit);
  $('zoom-in').addEventListener('click', () => zoomBy(1.2));
  $('zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0015), { x: e.clientX - r.left, y: e.clientY - r.top });
    },
    { passive: false }
  );

  // -------------------------------------------------------------------------
  // mouse: a click shows the XML element, a double-click goes there, a drag pans (§7.1)
  // -------------------------------------------------------------------------

  let drag: { readonly x: number; readonly y: number; readonly from: ViewTransform; moved: boolean } | undefined;
  /** The clicks that end a pan open nothing. */
  let dragged = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, from: view, moved: false };
  });
  canvas.addEventListener('mousedown', (e) => {
    if (e.detail <= 1) dragged = false;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    if (!drag.moved) canvas.setPointerCapture(e.pointerId);
    drag.moved = true;
    dragged = true;
    moved = true;
    canvas.classList.add('panning');
    view = { k: drag.from.k, x: drag.from.x + dx, y: drag.from.y + dy };
    applyView();
  });
  const endDrag = (e: PointerEvent): void => {
    if (drag?.moved) canvas.releasePointerCapture(e.pointerId);
    drag = undefined;
    canvas.classList.remove('panning');
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('dragstart', (e) => e.preventDefault());

  const openAt = (e: Event, preview: boolean): void => {
    const target = e.target as Element;
    const id = target.closest('.node')?.getAttribute('data-id') ?? target.closest('.edge')?.getAttribute('data-line');
    if (id && !dragged) post({ type: 'open', id, preview });
  };
  canvas.addEventListener('click', (e) => {
    // the second click of a double-click, which opens, shows nothing again
    if (e.detail < 2) openAt(e, true);
  });
  canvas.addEventListener('dblclick', (e) => openAt(e, false));

  // -------------------------------------------------------------------------
  // keyboard (§7.3)
  // -------------------------------------------------------------------------

  canvas.addEventListener('focusin', (e) => {
    const id = (e.target as Element).getAttribute('data-id');
    if (!id || !boxes.has(id)) return;
    focusedId = id;
    reveal(id);
  });
  canvas.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const own = (e.target as Element).getAttribute('data-id');
    const id = own && boxes.has(own) ? own : undefined;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (Object.hasOwn(arrows, e.key)) {
      const first = currentId !== undefined && boxes.has(currentId) ? currentId : (graph?.parts.find((p) => p.kind === 'semantics') ?? graph?.parts[0])?.id;
      const next = id ? nearestBox(layout?.nodes ?? {}, id, ...arrows[e.key]) : first;
      if (next) nodeElement(next)?.focus({ preventScroll: true });
    } else if ((e.key === 'Enter' || e.key === ' ') && id) post({ type: 'open', id, preview: e.key === ' ' });
    else if (e.key === '+' || e.key === '=') zoomBy(1.2);
    else if (e.key === '-') zoomBy(1 / 1.2);
    else if (e.key === '0') fit();
    else return;
    e.preventDefault();
  });

  // -------------------------------------------------------------------------
  // messages from the extension
  // -------------------------------------------------------------------------

  window.addEventListener('message', (e: MessageEvent<ToGraphView>) => {
    const m = e.data;
    if (m.type === 'graph') {
      show(m);
      return;
    }
    if (m.id === currentId) return;
    currentId = m.id;
    showCurrent();
    // a box that is not drawn yet comes into view with its layout
    if (m.id !== undefined && layout?.seq === seq) reveal(m.id);
    else revealNext = m.id;
  });

  post({ type: 'ready' });
})();
