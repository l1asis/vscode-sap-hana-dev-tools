/**
 * The tree of a plan in the view SAP HANA Results, and the details of the selected operator
 * (docs/specs/connectivity/query-plan.md §4). Runs in the webview before the script of the view, which shows it: it
 * imports types only, and the page defines `exports` for the module marker that the compiler writes.
 */
import type { PlanNodeView, PlanView } from '../results-protocol';

export interface PlanPage {
  show(plan: PlanView): void;
}

(() => {
  /** What the user did with a plan: another tab and back keeps it. */
  interface Kept {
    active: number;
    /** The operators that are closed, by index. */
    readonly closed: Set<number>;
  }

  /** The indent of a level, and the most of all levels, in pixels. Deeper plans have smaller steps, so that their operators stay in sight. */
  const INDENT = 14;
  const MAX_INDENT = 420;
  const $ = (id: string): HTMLElement => document.getElementById(id)!;
  const create = (tag: string, className = '', text = ''): HTMLElement => {
    const element = document.createElement(tag);
    if (className) element.setAttribute('class', className);
    element.textContent = text;
    return element;
  };

  const open = (copy: () => void): PlanPage => {
    const tree = $('plan-tree');
    const body = $('plan-rows');
    const details = $('plan-details');
    const kept = new Map<PlanView, Kept>();
    let plan: PlanView | undefined;
    let state: Kept = { active: 0, closed: new Set() };
    let indent = INDENT;
    /** The rows in sight of the tree, by the index of their operator. */
    let rows = new Map<number, HTMLElement>();

    const hasInputs = (nodes: readonly PlanNodeView[], at: number): boolean => (nodes[at + 1]?.depth ?? 0) > nodes[at].depth;

    /** The operators that no closed one hides. */
    function visible(nodes: readonly PlanNodeView[]): number[] {
      const found: number[] = [];
      let limit = Infinity;
      nodes.forEach(({ depth }, i) => {
        if (depth > limit) return;
        limit = state.closed.has(i) ? depth : Infinity;
        found.push(i);
      });
      return found;
    }

    function rowOf(nodes: readonly PlanNodeView[], at: number): HTMLElement {
      const { depth, name, object, engine, rows: size, cost, share, percent, cross, large } = nodes[at];
      const row = create('tr', cross ? 'cross' : '');
      row.setAttribute('id', `plan-row-${at}`);
      row.setAttribute('role', 'row');
      row.setAttribute('aria-level', String(depth + 1));
      const isOpen = !state.closed.has(at);
      const cells = [create('td', 'operator'), create('td', 'object', object), create('td', large ? 'number large' : 'number', size), create('td', 'number', cost), create('td', 'share'), create('td', '', engine)];
      const [operator, , , , own] = cells;
      operator.style.paddingLeft = `${8 + depth * indent}px`;
      const twisty = create('span', hasInputs(nodes, at) ? `twisty codicon codicon-chevron-${isOpen ? 'down' : 'right'}` : 'twisty');
      if (hasInputs(nodes, at)) {
        row.setAttribute('aria-expanded', String(isOpen));
        twisty.addEventListener('click', () => toggle(at));
      }
      operator.appendChild(twisty);
      operator.appendChild(create('span', '', name));
      if (cross) {
        const sign = create('span', 'sign', 'Cross product');
        sign.title = 'Every row of one input is joined with every row of the other';
        operator.appendChild(sign);
      }
      if (share) {
        const bar = create('span', 'bar');
        bar.style.width = `${percent}%`;
        const track = create('span', 'track');
        track.appendChild(bar);
        own.appendChild(create('span', 'percent', share));
        own.appendChild(track);
      }
      for (const cell of cells) {
        cell.setAttribute('role', 'gridcell');
        row.appendChild(cell);
      }
      row.addEventListener('click', () => select(at));
      row.addEventListener('dblclick', () => toggle(at));
      return row;
    }

    function draw(): void {
      if (!plan) return;
      const { nodes } = plan;
      const shown = visible(nodes);
      rows = new Map(shown.map((at) => [at, rowOf(nodes, at)]));
      body.replaceChildren(...rows.values());
      select(state.active);
    }

    function toggle(at: number): void {
      if (!plan || !hasInputs(plan.nodes, at)) return;
      if (!state.closed.delete(at)) state.closed.add(at);
      // a selected operator that is hidden now gives way to the one that hides it
      state.active = visible(plan.nodes).includes(state.active) ? state.active : at;
      draw();
    }

    function select(at: number): void {
      const node = plan?.nodes[at];
      if (!node) return;
      const before = rows.get(state.active);
      before?.classList.remove('selected');
      before?.setAttribute('aria-selected', 'false');
      state.active = at;
      const row = rows.get(at);
      row?.classList.add('selected');
      row?.setAttribute('aria-selected', 'true');
      row?.scrollIntoView({ block: 'nearest' });
      tree.setAttribute('aria-activedescendant', `plan-row-${at}`);
      details.replaceChildren(
        create('h3', '', node.name),
        ...node.facts.map(([name, value]) => {
          const fact = create('div', name === 'Details' || name === 'Properties' ? 'fact long' : 'fact');
          fact.appendChild(create('dt', '', name));
          fact.appendChild(create('dd', '', value));
          return fact;
        }),
      );
      details.scrollTop = 0;
    }

    /** The operator that `at` gives its rows to. */
    const above = (nodes: readonly PlanNodeView[], at: number): number => {
      for (let i = at - 1; i >= 0; i--) if (nodes[i].depth < nodes[at].depth) return i;
      return at;
    };

    tree.addEventListener('keydown', (event) => {
      if (!plan || event.altKey) return;
      const { nodes } = plan;
      const { active, closed } = state;
      const control = event.ctrlKey || event.metaKey;
      const shown = visible(nodes);
      const at = shown.indexOf(active);
      const { key } = event;
      if (control) {
        if (key.toLowerCase() !== 'c') return;
        copy();
      } else if (key === 'ArrowDown') select(shown[Math.min(at + 1, shown.length - 1)]);
      else if (key === 'ArrowUp') select(shown[Math.max(at - 1, 0)]);
      else if (key === 'Home') select(shown[0]);
      else if (key === 'End') select(shown[shown.length - 1]);
      else if (key === 'ArrowLeft') {
        if (hasInputs(nodes, active) && !closed.has(active)) toggle(active);
        else select(above(nodes, active));
      } else if (key === 'ArrowRight') {
        if (closed.has(active)) toggle(active);
        else if (hasInputs(nodes, active)) select(active + 1);
      } else if (key === 'Enter' || key === ' ') toggle(active);
      else return;
      event.preventDefault();
    });
    $('copy-plan').addEventListener('click', copy);

    return {
      show: (next) => {
        if (plan === next) return;
        plan = next;
        indent = Math.min(INDENT, MAX_INDENT / next.nodes.reduce((most, { depth }) => Math.max(most, depth), 1));
        state = kept.get(next) ?? { active: 0, closed: new Set() };
        kept.set(next, state);
        $('plan-summary').textContent = next.summary;
        tree.setAttribute('aria-label', next.title);
        draw();
      },
    };
  };
  Object.assign(globalThis, { openPlan: open });
})();
