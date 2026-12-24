/**
 * The calculation view graph webview (docs/specs/diagnostics/calculation-view-graph.md §5 – §10): lays the graph out in
 * a worker with the layout script of the database diagram, draws it as SVG, lists what a part
 * contains and the lineage of a column beside it, and posts what the user opens to the extension. Runs in the webview, not in Node.js: it imports types only, and the page defines `exports` for the module
 * marker that the compiler writes.
 */
import type { CalculationViewDetails, DetailEntry } from '../calculation-view-details';
import type { CalculationViewGraph, GraphFinding, GraphLine, GraphPart } from '../calculation-view-graph';
import type { FromGraphView, ToGraphView } from '../graph-protocol';
import type { LayoutInput, LayoutModule, LayoutResult, Point, ViewTransform } from '../layout';
import type { Lineage, LineageDirection } from '../lineage';

(() => {
  /** What survives the webview being hidden and shown again. */
  interface SavedState {
    /** The file that the rest is of (§5). */
    readonly file?: number;
    readonly view?: ViewTransform;
    /** The user zoomed or panned: an update keeps the view instead of fitting the graph again (§6.3). */
    readonly moved?: boolean;
    /** The details panel is hidden. */
    readonly hidden?: boolean;
    /** The part in the details, and the column whose lineage shows. */
    readonly shown?: string;
    readonly traced?: string;
    /** The lineage goes up: what uses the column (§10.4). */
    readonly up?: boolean;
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
  const side = $<HTMLElement>('side');
  const toggle = $<HTMLButtonElement>('toggle-details');
  const detailsBox = $<HTMLDivElement>('details');
  const lineageBox = $<HTMLElement>('lineage');
  const lineageTitle = $<HTMLElement>('lineage-title');
  const lineageSummary = $<HTMLElement>('lineage-summary');
  const lineagePath = $<HTMLDivElement>('lineage-path');
  const directions = $<HTMLElement>('lineage-directions');

  const saved = vscode.getState() ?? {};
  let file = saved.file;
  let view: ViewTransform = saved.view ?? { x: 0, y: 0, k: 1 };
  let moved = saved.moved ?? false;
  let graph: CalculationViewGraph | undefined;
  let details: CalculationViewDetails = { parts: {}, columns: {} };
  let boxes = new Map<string, Box>();
  let layout: LayoutResult | undefined;
  let seq = 0;
  let focusedId: string | undefined;
  /** The part at the cursor of the text editor. */
  let currentId: string | undefined;
  let panelOpen = !saved.hidden;
  /** The part that the details panel shows (§9.1). */
  let shownId = saved.shown;
  /** The column whose lineage shows, and its path (§10). */
  let tracedId = saved.traced;
  let lineage: Lineage | undefined;
  /** The direction that the user chose. */
  let chosen: LineageDirection = saved.up ? 'up' : 'down';
  /** The box to bring into view after the next layout. */
  let revealNext: string | undefined;

  const saveState = (): void =>
    vscode.setState({ ...(file !== undefined ? { file } : {}), view, moved, ...(panelOpen ? {} : { hidden: true }), ...(shownId !== undefined ? { shown: shownId } : {}), ...(tracedId !== undefined ? { traced: tracedId } : {}), ...(chosen === 'up' ? { up: true } : {}) });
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

  /** Forgets what belongs to the file before: the view, the selected part and the lineage (§1.1). */
  function startAfresh(): void {
    if (focusedId !== undefined && document.activeElement?.getAttribute('data-id') === focusedId) focus(canvas);
    moved = false;
    focusedId = currentId = shownId = tracedId = revealNext = undefined;
  }

  function show(m: Extract<ToGraphView, { type: 'graph' }>): void {
    if (m.file !== file) startAfresh();
    file = m.file;
    graph = m.graph;
    boxes = new Map(m.graph.parts.map((p) => [p.id, boxOf(p, m.findings[p.id] ?? [])]));
    details = m.details;
    svg.classList.toggle('stale', m.stale);
    side.classList.toggle('stale', m.stale);
    showDetails();
    follow(tracedId);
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
      beside: Object.fromEntries(m.graph.parts.flatMap((p) => (p.beside ? [[p.id, p.beside] as const] : []))),
    });
  }

  /** The status line: the note, the size of the graph, and its findings by severity (§6.4). */
  function summary({ graph: g, findings, note }: Extract<ToGraphView, { type: 'graph' }>): string {
    const all = Object.values(findings).flat();
    const count = (s: GraphFinding['severity'], word: string): string[] => {
      const n = all.filter((f) => f.severity === s).length;
      return n > 0 ? [plural(n, word)] : [];
    };
    const sources = g.parts.filter((p) => p.kind === 'source').length;
    const nodes = g.parts.filter((p) => p.kind === 'rows' || p.kind === 'combine' || p.kind === 'code').length;
    const size = g.parts.length > 0 ? [`${plural(nodes, 'node')}, ${plural(sources, 'data source')}`] : [];
    const found = [...count('error', 'error'), ...count('warning', 'warning'), ...count('information', 'note'), ...count('hint', 'hint')];
    return [...(note ? [note] : []), ...size, ...(found.length > 0 ? [found.join(', ')] : [])].join(' \u00b7 ');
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
    const g = el('g', { class: `edge ${line.dimension ? 'rel-dimension' : 'rel-read'}${line.uncertain ? ' uncertain' : ''}${lineage?.lines.includes(line.id) ? ' traced' : ''}`, 'data-line': line.id }, edgeLayer);
    el('title', {}, g).textContent = line.title;
    const d = legsPath(points);
    el('path', { class: 'edge-hit', d }, g);
    el('path', { class: 'edge-line', d, 'marker-end': `url(#${line.dimension ? 'end-dimension' : 'end-read'})` }, g);
  }

  const partKind = (id: string): GraphPart['kind'] | undefined => graph?.parts.find((p) => p.id === id)?.kind;
  /** The direction that shows: a column of a data source comes from nothing in the file. */
  const directionOf = (id: string): LineageDirection => (partKind(details.columns[id]?.part) === 'source' ? 'up' : chosen);
  const lineageName = (id: string): string => `${directionOf(id) === 'up' ? 'Uses' : 'Lineage'} of ${details.columns[id].name}`;

  /** The parts that the path of the lineage touches: also one that it ends in without a column (§10.1). */
  const onPath = (): ReadonlySet<string> => new Set([...(lineage?.parts.map((p) => p.part) ?? []), ...(graph?.lines.filter((l) => lineage?.lines.includes(l.id)).flatMap((l) => [l.from, l.to]) ?? [])]);

  function drawBox({ part, width, findings, mark }: Box, center: Point, traced: boolean): void {
    // the columns of the path take the place of the detail
    const columns = lineage?.parts.find((p) => p.part === part.id)?.columns.map((c) => details.columns[c].name).join(', ');
    const path = columns && `${lineageName(tracedId!)}: ${columns}`;
    const g = el(
      'g',
      { class: `node kind-${part.kind}${traced ? ' traced' : ''}`, transform: `translate(${center.x - width / 2},${center.y - HEIGHT / 2})`, tabindex: 0, role: 'group', 'data-id': part.id },
      nodeLayer
    );
    /** `reads A, B`, and `joins C` for the shared dimensions. */
    const below = (verb: string, dimension: boolean): string[] => {
      const names = graph!.lines.filter((l) => l.to === part.id && !!l.dimension === dimension).map((l) => boxes.get(l.from)?.part.label ?? '');
      return names.length > 0 ? [`${verb} ${names.join(', ')}`] : [];
    };
    g.setAttribute('aria-label', [part.label, part.detail, ...below('reads', false), ...below('joins', true), ...(path ? [path] : []), ...findings.map((f) => `${f.severity}: ${f.text}`)].join(', '));
    // the messages show on the whole box
    el('title', {}, g).textContent = [part.title, ...(path ? [path] : []), ...findings.map((f) => `${SIGNS[f.severity]} ${f.text}`)].join('\n');
    el('rect', { class: 'node-body', width, height: HEIGHT, rx: 4 }, g);
    el('path', { class: 'node-stripe', d: `M0,4 a4,4 0 0 1 4,-4 h${width - 8} a4,4 0 0 1 4,4 v0 h-${width} z` }, g);
    const header = el('g', { class: 'node-header' }, g);
    el('rect', { class: 'hit', width, height: HEIGHT }, header);
    const room = width - 2 * PAD;
    text(cut(part.label, fonts.title, room - (mark ? mark.width + 8 : 0)), { class: 'node-title', x: PAD, y: 20 }, header);
    text(cut(columns || part.detail, fonts.detail, room), { class: columns ? 'node-detail node-columns' : 'node-detail', x: PAD, y: 35 }, header);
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
    drawGraph();
    applyView();
    if (revealNext) reveal(revealNext);
    revealNext = undefined;
  }
  function drawGraph(): void {
    if (!layout || !graph) return;
    const refocus = focusedId !== undefined && document.activeElement?.getAttribute('data-id') === focusedId;
    edgeLayer.replaceChildren();
    nodeLayer.replaceChildren();
    svg.classList.toggle('tracing', lineage !== undefined);
    for (const line of graph.lines) {
      const route = layout.edges[line.id];
      if (route) drawLine(line, route.points);
    }
    const path = onPath();
    for (const [id, box] of boxes) if (layout.nodes[id]) drawBox(box, layout.nodes[id], path.has(id));
    showCurrent();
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
  // the details of a part, and the lineage of a column (§9, §10)
  // -------------------------------------------------------------------------

  const html = (tag: string, cls: string, parent: Element, content?: string): HTMLElement => {
    const e = document.createElement(tag);
    if (cls) e.setAttribute('class', cls);
    if (content !== undefined) e.textContent = content;
    parent.appendChild(e);
    return e;
  };
  const rows = (): Element[] => [...side.querySelectorAll('.entry')];
  const focusedRow = (within: string): Element | undefined => {
    const e = document.activeElement;
    return e?.closest(within) ? e : undefined;
  };
  const focus = (e: Element | null | undefined): void => (e as HTMLElement | null | undefined)?.focus({ preventScroll: true });

  function drawEntry({ id, label, detail, code, problem }: Pick<DetailEntry, 'id' | 'label' | 'detail' | 'code' | 'problem'>, parent: Element, cls = 'entry'): void {
    const row = html('button', cls, html('li', '', parent));
    row.setAttribute('type', 'button');
    row.setAttribute('data-entry', id);
    row.setAttribute('tabindex', '-1');
    const reasons = problem?.split('\n') ?? [];
    row.setAttribute('aria-label', [label, detail, code, ...reasons.map((r) => `warning: ${r}`)].filter(Boolean).join(', '));
    if (label || detail) {
      const head = html('span', 'entry-head', row);
      if (problem) html('span', 'entry-mark', head, '!');
      if (label) html('span', 'entry-label', head, label);
      if (detail) html('span', 'entry-detail', head, detail);
    }
    if (code !== undefined) html('code', 'entry-code', row, code);
    for (const r of reasons) html('span', 'entry-problem', row, r);
  }

  /** One entry of the panel is a stop of the Tab key: `at`, or the first one. */
  function setStop(at?: Element): void {
    const all = rows();
    const stop = at ?? all.find((r) => r.getAttribute('tabindex') === '0') ?? all[0];
    for (const r of all) r.setAttribute('tabindex', r === stop ? '0' : '-1');
  }

  /** Marks the selected column and the others of its path where the details list them. */
  function markEntries(): void {
    const path = new Set(lineage?.parts.flatMap((p) => p.columns));
    for (const row of detailsBox.querySelectorAll('.entry')) {
      const id = row.getAttribute('data-entry')!;
      row.classList.toggle('traced', path.has(id));
      if (id === tracedId) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    }
  }

  /** Fills the panel with the part `shownId`; without it with the semantics node, or the first part (§9.1). */
  function showDetails(): void {
    const part = graph?.parts.find((p) => p.id === shownId) ?? graph?.parts.find((p) => p.kind === 'semantics') ?? graph?.parts[0];
    const focused = focusedRow('#details')?.getAttribute('data-entry');
    const top = part?.id === shownId ? detailsBox.scrollTop : 0;
    shownId = part?.id;
    detailsBox.replaceChildren();
    if (part) {
      html('h2', '', detailsBox, part.label);
      html('p', 'about', detailsBox, part.detail);
      const sections = details.parts[part.id] ?? [];
      for (const { title, entries, note } of sections) {
        html('h3', '', detailsBox, entries.length > 0 ? `${title} (${entries.length})` : title);
        if (note) html('p', 'note', detailsBox, note);
        const list = html('ul', '', detailsBox);
        for (const e of entries) drawEntry(e, list);
      }
      if (sections.length === 0) html('p', 'note', detailsBox, 'The file states nothing more about it.');
    }
    detailsBox.scrollTop = top;
    markEntries();
    setStop();
    // the entry that had the focus may be one of another part
    if (focused) focus(rowOf(focused) ?? rows()[0] ?? canvas);
  }
  const rowOf = (id: string): Element | null => detailsBox.querySelector(`[data-entry="${CSS.escape(id)}"]`);

  function showPart(id: string): void {
    if (id === shownId || !boxes.has(id)) return;
    shownId = id;
    detailsBox.scrollTop = 0;
    showDetails();
    saveState();
  }

  /** How many columns of data sources a path down ends in (§10.4). */
  function sourcesOf({ parts }: Lineage): string {
    // a column that the object of its data source does not have is an end (§9.4)
    const found = parts.filter((p) => partKind(p.part) === 'source').map((p) => p.columns.filter((c) => details.columns[c].ends.length === 0).length);
    const columns = found.reduce((n, m) => n + m, 0);
    return columns > 0 ? `From ${plural(columns, 'column')} of ${plural(found.filter((n) => n > 0).length, 'data source')}` : 'From no column of a data source';
  }
  /** How many output columns a path up from `id` leads to, and the other uses on it (§10.4). */
  function usesOf({ parts }: Lineage, id: string): string {
    const isOutput = (c: string): boolean => partKind(details.columns[c].part) === 'semantics';
    const made = parts.flatMap((p) => p.columns).filter((c) => c !== id && isOutput(c)).length;
    const all = Object.keys(details.columns).filter(isOutput).length;
    const others = parts.flatMap((p) => p.columns).reduce((n, c) => n + details.columns[c].uses.length, 0);
    const which = isOutput(id) ? `${made || 'No'} other output column${made > 1 ? 's' : ''}` : made > 0 ? `${made} of ${plural(all, 'output column')}` : 'No output column';
    return `${which} ${made > 1 ? 'are' : 'is'} made from it${others > 0 ? ` \u00b7 ${plural(others, 'other use')}` : ''}`;
  }

  /** Follows the column `id` in the direction that shows for it, or closes the lineage (§10). The caller draws the graph again. */
  function follow(id: string | undefined): void {
    const closing = focusedRow('#lineage');
    const up = id !== undefined && directionOf(id) === 'up';
    lineage = id === undefined ? undefined : layoutModule?.traceColumn(details.columns, id, up ? 'up' : 'down');
    tracedId = lineage && id;
    lineageBox.hidden = !lineage;
    lineagePath.replaceChildren();
    if (lineage && id !== undefined) {
      directions.hidden = partKind(details.columns[id].part) === 'source';
      $('lineage-down').setAttribute('aria-pressed', String(!up));
      $('lineage-up').setAttribute('aria-pressed', String(up));
      lineageTitle.textContent = lineageName(id);
      lineageSummary.textContent = up ? usesOf(lineage, id) : sourcesOf(lineage);
      for (const { part, columns: ids } of lineage.parts) {
        html('h3', '', lineagePath, graph?.parts.find((p) => p.id === part)?.label);
        const list = html('ul', '', lineagePath);
        for (const c of ids) {
          const { name, code, ends, uses } = details.columns[c];
          drawEntry({ id: c, label: name, ...(code !== undefined ? { code } : {}) }, list);
          if (up) for (const use of uses) drawEntry(use, list, 'entry use');
          else for (const { text: reason, problem } of ends) html('li', problem ? 'end entry-problem' : 'end', list, problem ? `! ${reason}` : reason);
        }
      }
      if (lineage.cycle) html('p', 'end entry-problem', lineagePath, '! The path comes back to itself.');
    }
    markEntries();
    setStop();
    if (closing && !lineage) focus(rows()[0] ?? canvas);
    saveState();
  }
  function trace(id: string | undefined): void {
    if (id === tracedId) return;
    follow(id);
    if (layout?.seq === seq) drawGraph();
    // the lineage takes room from the details
    if (id !== undefined) rowOf(id)?.scrollIntoView({ block: 'nearest' });
  }
  /** Shows the lineage in the other direction, also for the columns that are selected next. */
  function turn(to: LineageDirection): void {
    if (to === chosen) return;
    chosen = to;
    follow(tracedId);
    lineageBox.scrollTop = 0;
    if (layout?.seq === seq) drawGraph();
  }
  $('lineage-down').addEventListener('click', () => turn('down'));
  $('lineage-up').addEventListener('click', () => turn('up'));

  /** Selects the element of an entry; one of the details that is a column also shows its lineage. */
  function openEntry(row: Element, preview: boolean): void {
    const id = row.getAttribute('data-entry')!;
    if (Object.hasOwn(details.columns, id) && row.closest('#details')) trace(id);
    post({ type: 'open', id, preview });
  }

  function showPanel(open: boolean): void {
    panelOpen = open;
    side.hidden = !open;
    toggle.setAttribute('aria-pressed', String(open));
    saveState();
  }
  toggle.addEventListener('click', () => showPanel(!panelOpen));
  $('lineage-close').addEventListener('click', () => trace(undefined));

  /** The entry of the first click: the second one of a double-click can meet another entry, as the panel has changed. */
  let clicked: string | undefined;
  side.addEventListener('click', (e) => {
    if (e.detail > 1) return;
    const row = (e.target as Element).closest('.entry');
    clicked = row?.getAttribute('data-entry') ?? undefined;
    if (row) openEntry(row, true);
  });
  side.addEventListener('dblclick', () => {
    if (clicked !== undefined) post({ type: 'open', id: clicked, preview: false });
  });
  side.addEventListener('focusin', (e) => {
    const row = (e.target as Element).closest('.entry');
    if (row) setStop(row);
  });
  side.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const row = (e.target as Element).closest('.entry');
    const all = rows();
    const at = row ? all.indexOf(row) : -1;
    const moves: Record<string, number> = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 };
    if (row && Object.hasOwn(moves, e.key)) {
      const next = all[moves[e.key]];
      focus(next);
      next?.scrollIntoView({ block: 'nearest' });
    } else if (row && (e.key === 'Enter' || e.key === ' ')) openEntry(row, e.key === ' ');
    else if (e.key === 'Escape') leave();
    else return;
    e.preventDefault();
  });
  /** `Escape`: closes the lineage, and then goes back from the panel to the graph (§10.3). */
  function leave(): void {
    if (tracedId !== undefined) trace(undefined);
    else if (document.activeElement?.closest('#side')) focus((shownId !== undefined && nodeElement(shownId)) || canvas);
  }

  // -------------------------------------------------------------------------
  // zoom, pan, fit (§6.3)
  // -------------------------------------------------------------------------

  const panelSize = (): { width: number; height: number } => ({ width: canvas.clientWidth, height: canvas.clientHeight });
  function applyView(): void {
    viewport.setAttribute('transform', `translate(${view.x},${view.y}) scale(${view.k})`);
    saveState();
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
    const box = target.closest('.node')?.getAttribute('data-id');
    const id = box ?? target.closest('.edge')?.getAttribute('data-line');
    if (!id || dragged) return;
    if (box) showPart(box);
    post({ type: 'open', id, preview });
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
    } else if ((e.key === 'Enter' || e.key === ' ') && id) {
      showPart(id);
      post({ type: 'open', id, preview: e.key === ' ' });
    } else if (e.key === 'd' || e.key === 'D') {
      showPanel(true);
      if (id) showPart(id);
      focus(detailsBox.querySelector('.entry') ?? detailsBox);
    } else if (e.key === 'Escape') leave();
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
    if (m.id !== undefined) showPart(m.id);
    // a box that is not drawn yet comes into view with its layout
    if (m.id !== undefined && layout?.seq === seq) reveal(m.id);
    else revealNext = m.id;
  });

  showPanel(panelOpen);
  post({ type: 'ready' });
})();
