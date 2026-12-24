/**
 * The columns of a calculation view (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`), of
 * each node and of the semantics node, and the path from each one to the columns of the data sources
 * (docs/specs/artifacts/calculationview-schema.md §9). Pure TypeScript, no VS Code dependency.
 */
import type { CalculationViewDataSource, CalculationViewInput, CalculationViewModel, CalculationViewNode } from './calculationview-model';
import { normalizeNamePart } from './schema-index';
import { codeTokens } from './schema-tokens';
import { decodeXmlEntities, type XmlElementNode } from './xml-parser';

/** Why a path ends without a source (§9.5). `cycle` is only in the origins. */
export type UnknownColumnReason = 'unmapped' | 'missing-input' | 'missing-column' | 'ambiguous' | 'code' | 'cycle';

/** What a column reads one step below (§9.2). `element` states it: a mapping, an expression, or the column itself. */
export type CalculationViewRead =
  | { readonly kind: 'column'; readonly column: CalculationViewColumn; readonly element: XmlElementNode }
  | { readonly kind: 'source'; readonly dataSource: CalculationViewDataSource; readonly name: string; readonly element: XmlElementNode }
  /** `null` for a null value. */
  | { readonly kind: 'constant'; readonly value: string | null; readonly element: XmlElementNode }
  /** `name`: the column that was looked for. */
  | { readonly kind: 'unknown'; readonly reason: UnknownColumnReason; readonly name?: string; readonly element: XmlElementNode };

export interface CalculationViewColumn {
  readonly name: string;
  readonly kind: 'mapped' | 'calculated' | 'restricted';
  readonly element: XmlElementNode;
  /** Absent for a column of the semantics node. */
  readonly node?: CalculationViewNode;
  /** The `aggregationType` as written. */
  readonly aggregation?: string;
  readonly reads: readonly CalculationViewRead[];
}

export interface CalculationViewColumns {
  readonly nodes: ReadonlyMap<CalculationViewNode, readonly CalculationViewColumn[]>;
  /** The columns of the semantics node: those of the view. */
  readonly output: readonly CalculationViewColumn[];
}

/** An end of the paths of a column. `calculated`: a calculated column is on the path. */
export type CalculationViewOrigin = Exclude<CalculationViewRead, { kind: 'column' }> & { readonly calculated: boolean };

/** The parts of `<logicalModel>` whose children are output columns. */
export const OUTPUT_GROUPS: ReadonlyMap<string, CalculationViewColumn['kind']> = new Map([
  ['attributes', 'mapped'],
  ['baseMeasures', 'mapped'],
  ['measures', 'mapped'],
  ['calculatedAttributes', 'calculated'],
  ['calculatedMeasures', 'calculated'],
  ['restrictedMeasures', 'restricted'],
]);

/** Node types whose columns come from code: a script or a table function. */
export const CODE_NODES: ReadonlySet<string> = new Set(['Calculation:ScriptView', 'Calculation:SqlScriptView', 'Calculation:TableFunctionView']);
/** Node types where a column without a mapping has the name of the input column. */
export const SAME_NAME_NODES: ReadonlySet<string> = new Set(['Calculation:ProjectionView', 'Calculation:AggregationView', 'Calculation:RankView']);
/** Node types that put the rows of their inputs into one set of columns. */
const SET_NODES: ReadonlySet<string> = new Set(['Calculation:UnionView', 'Calculation:IntersectView', 'Calculation:MinusView']);

type Part = CalculationViewDataSource | CalculationViewNode;
type DraftColumn = CalculationViewColumn & { readonly reads: CalculationViewRead[] };
type Scope = ReadonlyMap<string, readonly DraftColumn[]>;

const valueOf = (element: XmlElementNode | undefined, name: string): string => element?.attrMap.get(name)?.value ?? '';
const childrenOf = (element: XmlElementNode, tagName: string): XmlElementNode[] => element.children.filter((c) => c.tagName === tagName);
const childrenIn = (element: XmlElementNode, group: string, tagName: string): XmlElementNode[] => childrenOf(element, group).flatMap((g) => childrenOf(g, tagName));

/** The text of an element without comments and child tags, decoded. */
export function contentOf(text: string, element: XmlElementNode): string {
  const parts = text.slice(element.openTagEnd, element.end).matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[^>]*>|([^<]+)/g);
  return [...parts].map((p) => p[1] ?? decodeXmlEntities(p[2] ?? '')).join('').trim();
}

/** The columns that an expression names, each once: the names in double quotes that are no function (§9.4). */
export function columnsOfExpression(expression: string): string[] {
  const code = codeTokens(expression);
  const names = code.filter((t, i) => t.type === 'qident' && code[i - 1]?.text !== '.' && code[i + 1]?.text !== '.' && code[i + 1]?.text !== '(');
  return [...new Set(names.map((t) => normalizeNamePart(t.text)))];
}

function groupBy<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

/** Reads the columns of `view`, the model of the XML `text`. */
export function readCalculationViewColumns(text: string, view: CalculationViewModel): CalculationViewColumns {
  const scopes = new Map<CalculationViewNode, Scope>();
  const unknown = (reason: UnknownColumnReason, element: XmlElementNode, name?: string): CalculationViewRead => ({ kind: 'unknown', reason, ...(name ? { name } : {}), element });

  /** The column `name` of the first scope that has it. */
  const columnIn = (name: string, element: XmlElementNode, ...from: (Scope | undefined)[]): CalculationViewRead => {
    if (!name) return unknown('unmapped', element);
    const found = from.map((scope) => scope?.get(name)).find((columns) => columns) ?? [];
    if (found.length === 0) return unknown('missing-column', element, name);
    return found.length === 1 ? { kind: 'column', column: found[0], element } : unknown('ambiguous', element, name);
  };
  /** The column `name` of the part that an `id` names. */
  const columnOf = (parts: readonly Part[], name: string, element: XmlElementNode): CalculationViewRead => {
    if (parts.length !== 1) return unknown(parts.length === 0 ? 'missing-input' : 'ambiguous', element, name);
    if (!name) return unknown('unmapped', element);
    const [part] = parts;
    if (part.kind === 'dataSource') return { kind: 'source', dataSource: part, name, element };
    // the file does not list the columns of a table function
    return CODE_NODES.has(part.type) && !scopes.get(part)?.has(name) ? unknown('code', element, name) : columnIn(name, element, scopes.get(part));
  };
  const expressionReads = (expression: XmlElementNode, ...from: (Scope | undefined)[]): CalculationViewRead[] =>
    columnsOfExpression(contentOf(text, expression)).map((name) => columnIn(name, expression, ...from));
  /** The reads of a column with a `<formula>`, which a counter has beside the columns that it counts. */
  const formulaReads = (column: XmlElementNode, ...from: (Scope | undefined)[]): CalculationViewRead[] => {
    const formula = childrenOf(childrenOf(column, 'keyCalculation')[0] ?? column, 'formula')[0];
    if (!formula || !contentOf(text, formula)) return [unknown('unmapped', column)];
    const counted = childrenIn(column, 'exceptionAggregation', 'attribute').map((a) => columnIn(valueOf(a, 'attributeName'), a, ...from));
    return [...expressionReads(formula, ...from), ...counted];
  };

  // ---- the columns, without what they read: a column can read one that comes after it

  const pending: (() => void)[] = [];
  const add = (
    columns: DraftColumn[],
    name: string,
    kind: CalculationViewColumn['kind'],
    element: XmlElementNode,
    node: CalculationViewNode | undefined,
    readsOf: (column: DraftColumn) => CalculationViewRead[]
  ): void => {
    if (!name) return;
    const aggregation = valueOf(element, 'aggregationType');
    const column: DraftColumn = { name, kind, element, ...(node ? { node } : {}), ...(aggregation ? { aggregation } : {}), reads: [] };
    columns.push(column);
    pending.push(() => column.reads.push(...readsOf(column)));
  };

  const mappingsOf = (input: CalculationViewInput): ReadonlyMap<string, readonly XmlElementNode[]> =>
    groupBy(childrenOf(input.element, 'mapping'), (m) => valueOf(m, 'target'));
  const mappingRead = (input: CalculationViewInput, mapping: XmlElementNode): CalculationViewRead => {
    if (valueOf(mapping, 'xsi:type') !== 'Calculation:ConstantAttributeMapping') return columnOf(input.targets, valueOf(mapping, 'source'), mapping);
    const value = mapping.attrMap.get('value')?.value;
    return { kind: 'constant', value: valueOf(mapping, 'null') === 'true' ? null : value ?? null, element: mapping };
  };

  const columnsOfNode = (node: CalculationViewNode): DraftColumn[] => {
    const columns: DraftColumn[] = [];
    const { element, type, inputs } = node;
    const own = (): Scope | undefined => scopes.get(node);
    const named = (el: XmlElementNode, name: string): CalculationViewRead => columnIn(name, el, own());
    const mappings = inputs.map(mappingsOf);

    for (const el of childrenIn(element, 'viewAttributes', 'viewAttribute')) {
      add(columns, valueOf(el, 'id'), 'mapped', el, node, ({ name }) => {
        if (CODE_NODES.has(type)) return [unknown('code', el)];
        const reads = inputs.flatMap((input, i) => {
          const found = (mappings[i].get(name) ?? []).map((m) => mappingRead(input, m));
          return found.length === 0 && SET_NODES.has(type) ? [unknown('unmapped', input.element)] : found;
        });
        if (reads.length > 0) return reads;
        return [SAME_NAME_NODES.has(type) && inputs.length === 1 ? columnOf(inputs[0].targets, name, el) : unknown('unmapped', el)];
      });
    }
    for (const el of childrenIn(element, 'calculatedViewAttributes', 'calculatedViewAttribute')) {
      add(columns, valueOf(el, 'id'), 'calculated', el, node, () => formulaReads(el, own()));
    }
    for (const el of childrenIn(element, 'restrictedViewAttributes', 'restrictedViewAttribute')) {
      add(columns, valueOf(el, 'id'), 'restricted', el, node, () => [named(el, valueOf(el, 'baseViewAttribute'))]);
    }
    for (const filter of childrenOf(element, 'rankingFilter')) {
      for (const el of childrenOf(filter, 'rankViewAttributeName')) {
        add(columns, contentOf(text, el), 'calculated', el, node, () => [
          ...childrenOf(filter, 'partitionViewAttributeName').map((p) => named(p, valueOf(p, 'id'))),
          ...childrenOf(filter, 'order').map((o) => named(o, valueOf(o, 'byViewAttributeName'))),
        ]);
      }
    }
    const addFunction = (el: XmlElementNode, args: readonly XmlElementNode[]): void =>
      add(columns, contentOf(text, el), 'calculated', el, node, () => [
        ...args.flatMap((a) => expressionReads(a, own())),
        ...childrenIn(element, 'partitionAttributes', 'partitionAttribute').map((p) => named(p, contentOf(text, p))),
        ...childrenIn(element, 'orderAttributes', 'orderAttribute').map((o) => named(o, contentOf(text, o))),
      ]);
    for (const fn of childrenIn(element, 'functions', 'function')) {
      for (const el of childrenOf(fn, 'resultColumn')) addFunction(el, childrenIn(fn, 'arguments', 'argument'));
    }
    for (const el of childrenOf(element, 'windowFunctionResultColumn')) addFunction(el, childrenIn(element, 'function', 'functionArgument'));
    return columns;
  };

  const nodes = new Map<CalculationViewNode, DraftColumn[]>();
  for (const node of view.nodes) {
    const columns = columnsOfNode(node);
    nodes.set(node, columns);
    scopes.set(node, groupBy(columns, (c) => c.name));
  }

  const output: DraftColumn[] = [];
  const parts = groupBy<Part>([...view.dataSources, ...view.nodes].filter((p) => p.id), (p) => p.id);
  const semantics = (): (Scope | undefined)[] => [outputScope, view.output && scopes.get(view.output)];
  for (const group of view.semantics?.element.children ?? []) {
    const kind = OUTPUT_GROUPS.get(group.tagName);
    if (!kind) continue;
    for (const el of group.children) {
      add(output, valueOf(el, 'id'), kind, el, undefined, () => {
        if (kind === 'calculated') return formulaReads(el, ...semantics());
        if (kind === 'restricted') return [columnIn(valueOf(el, 'baseMeasure'), el, ...semantics())];
        const mapping = el.children.find((c) => c.tagName === 'keyMapping' || c.tagName === 'measureMapping');
        return [mapping ? columnOf(parts.get(valueOf(mapping, 'columnObjectName')) ?? [], valueOf(mapping, 'columnName'), mapping) : unknown('unmapped', el)];
      });
    }
  }
  const outputScope: Scope = groupBy(output, (c) => c.name);

  for (const read of pending) read();
  return { nodes, output };
}

/** Where a column comes from: the ends of its paths, each once, in the order of the file (§9.5). */
export function originsOf(column: CalculationViewColumn): CalculationViewOrigin[] {
  const origins = new Map<string, CalculationViewOrigin>();
  // the columns that were followed, with and without a calculated column on the path to them
  const states = [new Map<CalculationViewColumn, 'open' | 'done'>(), new Map<CalculationViewColumn, 'open' | 'done'>()];

  const end = (read: Exclude<CalculationViewRead, { kind: 'column' }>, calculated: boolean): void => {
    const what = read.kind === 'source' ? [read.dataSource.element.start, read.name] : read.kind === 'constant' ? [read.value] : [read.reason, read.element.start];
    const key = JSON.stringify([read.kind, calculated, ...what]);
    if (!origins.has(key)) origins.set(key, { ...read, calculated });
  };
  const follow = (from: CalculationViewColumn, above: boolean): void => {
    const calculated = above || from.kind === 'calculated';
    const state = states[calculated ? 1 : 0];
    state.set(from, 'open');
    for (const read of from.reads) {
      if (read.kind !== 'column') {
        end(read, calculated);
        continue;
      }
      const next = states[calculated || read.column.kind === 'calculated' ? 1 : 0].get(read.column);
      if (next === 'open') end({ kind: 'unknown', reason: 'cycle', element: read.element }, calculated);
      else if (!next) follow(read.column, calculated);
    }
    state.set(from, 'done');
  };
  follow(column, false);
  return [...origins.values()];
}
