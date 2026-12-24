/**
 * Calculation view performance rules `HANA-PERF-101` – `108` (`docs/specs/diagnostics/performance-rules.md` §6).
 *
 * XML attribute names: §6.1 (SAP sample repositories; the SAP guides name only the modeler options).
 * `101` – `105` read XML shared by `.calculationview` `[XSC]` and `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`;
 * `106` – `108` read options only the XS Advanced modelers offer and run on HDI artifacts only.
 */
import type { CalculationViewInput, CalculationViewNode } from './calculationview-model';
import type { AnalyzerDiagnostic } from './types';
import { CONVERSION_FUNCTIONS } from './keyword-sets';
import { contentOf } from './calculationview-columns';
import type { XmlElementNode } from './xml-parser';

/** `joinType` → cardinalities that leave a join partner prunable (§`HANA-PERF-102`). */
const PRUNABLE_CARDINALITIES: Readonly<Record<string, readonly string[]>> = {
  leftOuter: ['CN_1', 'C1_1'],
  rightOuter: ['C1_N', 'C1_1'],
  referential: ['CN_1', 'C1_N', 'C1_1'],
};

/** Node types that never push a filter down by default (§`HANA-PERF-106`): the node and its function, for the message. */
const FILTER_BLOCKERS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['Calculation:RankView', ['Rank node', 'rank']],
  ['Calculation:WindowFunctionView', ['Window function node', 'window function']], // [CLOUD]
]);

function decodeXml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** Raw text content between the start and end tag of an element. */
function elementText(text: string, el: XmlElementNode): string {
  if (el.selfClosing) return '';
  const close = text.lastIndexOf('</', el.end);
  return close > el.openTagEnd ? text.slice(el.openTagEnd, close) : '';
}

const childrenNamed = (el: XmlElementNode, name: string): XmlElementNode[] => el.children.filter((c) => c.tagName === name);
const grandChildren = (el: XmlElementNode, group: string, name: string): XmlElementNode[] =>
  childrenNamed(el, group).flatMap((g) => childrenNamed(g, name));

function collect(node: XmlElementNode, name: string, out: XmlElementNode[]): XmlElementNode[] {
  if (node.tagName === name) out.push(node);
  for (const c of node.children) collect(c, name, out);
  return out;
}

interface NodeInfo {
  readonly el: XmlElementNode;
  readonly id: string;
  readonly type: string;
  readonly calculated: ReadonlySet<string>;
  readonly measures: ReadonlySet<string>;
  readonly filters: readonly XmlElementNode[];
  readonly inputs: readonly CalculationViewInput[];
}

function nodeInfo({ element: el, id, type, inputs }: CalculationViewNode): NodeInfo {
  const ids = (els: XmlElementNode[]): Set<string> =>
    new Set(els.map((e) => e.attrMap.get('id')?.value ?? '').filter((v) => v !== ''));
  return {
    el,
    id,
    type,
    calculated: ids(grandChildren(el, 'calculatedViewAttributes', 'calculatedViewAttribute')),
    measures: ids(grandChildren(el, 'viewAttributes', 'viewAttribute').filter((v) => v.attrMap.has('aggregationType'))),
    filters: childrenNamed(el, 'filter'),
    inputs,
  };
}

function idSpan(el: XmlElementNode): { start: number; end: number } {
  const id = el.attrMap.get('id');
  return id ? { start: id.valueStart, end: id.valueEnd } : { start: el.start, end: el.openTagEnd };
}

function info(ruleId: string, severity: AnalyzerDiagnostic['severity'], message: string, span: { start: number; end: number }): AnalyzerDiagnostic {
  return { ruleId, category: 'performance', severity, message, start: span.start, end: span.end, fixes: [] };
}

export function analyzeCalculationViewPerformance(
  text: string,
  root: XmlElementNode,
  viewNodes: readonly CalculationViewNode[],
  isHdiArtifact: boolean,
  out: AnalyzerDiagnostic[]
): void {
  const nodes = viewNodes.map(nodeInfo);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  for (const n of nodes) {
    if (n.type !== 'Calculation:JoinView') continue;
    const cardinality = n.el.attrMap.get('cardinality')?.value ?? '';
    const joinType = n.el.attrMap.get('joinType')?.value ?? '';

    // HANA-PERF-101
    if (!cardinality.trim()) {
      out.push(info('HANA-PERF-101', 'information',
        `Join node '${n.id}' has no cardinality. Set the cardinality that the data guarantees so the optimizer can prune the join.`,
        idSpan(n.el)));
    }

    // HANA-PERF-102
    const optimize = n.el.attrMap.get('optimizeJoinColumns');
    if (PRUNABLE_CARDINALITIES[joinType]?.includes(cardinality) && optimize?.value !== 'true') {
      const insertAt = text[n.el.openTagEnd - 2] === '/' ? n.el.openTagEnd - 2 : n.el.openTagEnd - 1;
      const edit = optimize
        ? { start: optimize.valueStart, end: optimize.valueEnd, newText: '"true"' }
        : { start: insertAt, end: insertAt, newText: ' optimizeJoinColumns="true"' };
      out.push({
        ...info('HANA-PERF-102', 'hint',
          `Join node '${n.id}' (${joinType}, ${cardinality}) could prune its join columns, but Optimize Join Columns is not set.`,
          idSpan(n.el)),
        fixes: [{ title: 'Set optimizeJoinColumns="true"', kind: 'quickfix', edits: [edit] }],
      });
    }

    // HANA-PERF-103
    for (const ja of childrenNamed(n.el, 'joinAttribute')) {
      const nameAttr = ja.attrMap.get('name');
      if (!nameAttr) continue;
      const c = nameAttr.value;
      let kind: string | null = n.calculated.has(c) ? 'calculated attribute' : n.measures.has(c) ? 'measure' : null;
      for (const inp of n.inputs) {
        if (kind) break;
        const src = byId.get(inp.targetId);
        if (!src) continue;
        for (const m of childrenNamed(inp.element, 'mapping')) {
          if (m.attrMap.get('target')?.value !== c) continue;
          const s = m.attrMap.get('source')?.value ?? '';
          kind = src.calculated.has(s) ? 'calculated attribute' : src.measures.has(s) ? 'measure' : null;
          if (kind) break;
        }
      }
      if (kind) {
        out.push(info('HANA-PERF-103', 'information',
          `Join node '${n.id}' joins on ${kind} '${c}'. This blocks join optimizations; join on stored attribute columns.`,
          { start: nameAttr.valueStart, end: nameAttr.valueEnd }));
      }
    }
  }

  // HANA-PERF-101: star join to a shared dimension
  for (const lj of collect(root, 'logicalJoin', [])) {
    for (const props of childrenNamed(lj, 'properties')) {
      if ((props.attrMap.get('cardinality')?.value ?? '').trim()) continue;
      out.push(info('HANA-PERF-101', 'information',
        `Star join to '${lj.attrMap.get('associatedObjectUri')?.value ?? '?'}' has no cardinality. Set the cardinality that the data guarantees so the optimizer can prune the join.`,
        { start: props.start, end: props.openTagEnd }));
    }
  }

  // HANA-PERF-104 / 105: node filters
  const conversion = new RegExp(`\\b(${[...CONVERSION_FUNCTIONS].join('|')})\\s*\\(\\s*"([^"]+)"`, 'gi');
  for (const n of nodes) {
    for (const f of n.filters) {
      const expr = decodeXml(elementText(text, f));
      const span = { start: f.start, end: f.end };
      const reported = new Set<string>();
      for (const m of expr.matchAll(/"([^"]+)"/g)) {
        const c = m[1];
        if (reported.has(c)) continue;
        const kind = n.calculated.has(c) ? 'calculated attribute' : n.measures.has(c) ? 'measure' : null;
        if (!kind) continue;
        reported.add(c);
        out.push(info('HANA-PERF-104', 'information',
          `Filter of node '${n.id}' uses ${kind} '${c}', which keeps the filter from being pushed down.`, span));
      }
      for (const m of expr.matchAll(conversion)) {
        out.push(info('HANA-PERF-105', 'information',
          `Filter of node '${n.id}' converts column '${m[2]}' with ${m[1].toUpperCase()}. Convert the compared value instead of the column.`,
          span));
      }
    }
  }

  if (!isHdiArtifact) return;

  // Consumers of each node (direct)
  const consumers = new Map<string, NodeInfo[]>();
  for (const n of nodes) {
    for (const inp of n.inputs) {
      const list = consumers.get(inp.targetId) ?? [];
      if (!list.includes(n)) list.push(n);
      consumers.set(inp.targetId, list);
    }
  }

  // HANA-PERF-106
  for (const n of nodes) {
    const blocker = FILTER_BLOCKERS.get(n.type);
    if (!blocker || n.el.attrMap.get('allowFilterPushdown')?.value === 'true') continue;
    const seen = new Set<string>();
    const queue = [...(consumers.get(n.id) ?? [])];
    let filtered: NodeInfo | undefined;
    while (queue.length > 0 && !filtered) {
      const c = queue.shift()!;
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      if (c.filters.length > 0) filtered = c;
      else queue.push(...(consumers.get(c.id) ?? []));
    }
    if (filtered) {
      out.push(info('HANA-PERF-106', 'information',
        `${blocker[0]} '${n.id}' does not pass the filter of node '${filtered.id}' down (Allow Filter Push Down is not set); the ${blocker[1]} reads all rows below it.`,
        idSpan(n.el)));
    }
  }

  // HANA-PERF-107
  for (const n of nodes) {
    const users = consumers.get(n.id) ?? [];
    if (users.length < 2 || n.el.attrMap.get('ignoreMultipleOutputsForFilter')?.value === 'true') continue;
    const filtered = users.find((u) => u.filters.length > 0);
    if (!filtered) continue;
    out.push(info('HANA-PERF-107', 'information',
      `Node '${n.id}' feeds ${users.length} nodes, so the filter of node '${filtered.id}' stays above it (Ignore Multiple Outputs for Filter is not set).`,
      idSpan(n.el)));
  }

  // HANA-PERF-108
  const walk = (el: XmlElementNode): void => {
    const lang = el.attrMap.get('expressionLanguage');
    if (lang?.value === 'COLUMN_ENGINE') {
      out.push(info('HANA-PERF-108', 'information',
        `'${el.attrMap.get('id')?.value ?? el.tagName}' uses the column engine expression language. SQL expressions (expressionLanguage="SQL") are optimized better and are the SAP HANA Cloud default.`,
        { start: lang.valueStart, end: lang.valueEnd }));
    }
    el.children.forEach(walk);
  };
  walk(root);
  for (const n of nodes) {
    const lang = n.el.attrMap.get('filterExpressionLanguage');
    // the language can stay on a node without a filter
    if (lang?.value !== 'COLUMN_ENGINE' || !n.filters.some((f) => contentOf(text, f))) continue;
    out.push(info('HANA-PERF-108', 'information',
      `Filter of node '${n.id}' uses the column engine expression language. SQL expressions (filterExpressionLanguage="SQL") are optimized better and are the SAP HANA Cloud default.`,
      { start: lang.valueStart, end: lang.valueEnd }));
  }
}
