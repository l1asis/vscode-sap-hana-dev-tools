/**
 * What a calculation view (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`) states beside its
 * columns and inputs: the join, the filters, the order of a rank or window node, the expressions of columns, and the
 * variables, each as written and with its range (docs/specs/artifacts/calculationview-schema.md §11). For display: no
 * rule reads it. Pure TypeScript, no VS Code dependency.
 */
import { contentOf, type CalculationViewColumn } from './calculationview-columns';
import { inputParameterOf, variablesIn } from './schema-calculationview';
import type { IndexedInputParameter } from './schema-index';
import type { XmlElementNode } from './xml-parser';

/** A value of the file, and the attribute or the element that states it. */
export interface StatedValue {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** A filter over the columns of a node, or of its `column` alone, whose `text` then has no column: `= 2026`. */
export interface CalculationViewFilter extends StatedValue {
  readonly column?: string;
}

/** The settings of a node; `<logicalModel>` has filters alone (§11.1). */
export interface CalculationViewSettings {
  readonly joinType?: StatedValue;
  readonly cardinality?: StatedValue;
  readonly languageColumn?: StatedValue;
  readonly optimizeJoinColumns?: StatedValue;
  readonly dynamic?: StatedValue;
  readonly joinAttributes: readonly StatedValue[];
  readonly joinExpression?: StatedValue;
  readonly filters: readonly CalculationViewFilter[];
  readonly partitionBy: readonly StatedValue[];
  readonly orderBy: readonly (StatedValue & { readonly descending: boolean })[];
  /** How many rows of each partition a rank node keeps; `all` for every one. */
  readonly threshold?: StatedValue;
}

/** A `<variable>` of the view (§7.1). */
export interface CalculationViewVariable {
  readonly kind: 'parameter' | 'variable' | 'session';
  /** What the file states about it, for each kind. */
  readonly facts: IndexedInputParameter;
  /** The attributes of the view that a `variable` filters. */
  readonly filters: readonly string[];
  readonly element: XmlElementNode;
}

const childrenOf = (element: XmlElementNode, ...path: string[]): XmlElementNode[] =>
  path.reduce<XmlElementNode[]>((from, tagName) => from.flatMap((e) => e.children.filter((c) => c.tagName === tagName)), [element]);
const valueOf = (element: XmlElementNode, name: string): string => element.attrMap.get(name)?.value ?? '';

const attributeOf = (element: XmlElementNode, name: string): StatedValue | undefined => {
  const attribute = element.attrMap.get(name);
  return attribute?.value ? { text: attribute.value, start: attribute.attrStart, end: attribute.attrEnd } : undefined;
};
/** An element with the `text` that it states; nothing for an empty one. */
const stated = (element: XmlElementNode, text: string): StatedValue[] => (text ? [{ text, start: element.start, end: element.end }] : []);

/** `= 2026`, `<> 2026`; another type than a single value with its attributes, as written. */
function valueFilterOf(filter: XmlElementNode): string {
  const type = valueOf(filter, 'xsi:type').replace(/^.*:/, '');
  if ((type === 'SingleValueFilter' || !type) && filter.attrMap.has('value')) return `${valueOf(filter, 'including') === 'false' ? '<>' : '='} ${valueOf(filter, 'value')}`;
  const rest = filter.attrs.filter((a) => a.name !== 'xsi:type').map((a) => `${a.name}=${a.value}`);
  return [type, ...rest].filter(Boolean).join(' ');
}

/** The settings of a `<calculationView>` or of `<logicalModel>` (§11.1). */
export function settingsOf(text: string, element: XmlElementNode): CalculationViewSettings {
  const textsOf = (...path: string[]): StatedValue[] => childrenOf(element, ...path).flatMap((e) => stated(e, contentOf(text, e)));
  const named = (attribute: string, ...path: string[]): StatedValue[] => childrenOf(element, ...path).flatMap((e) => stated(e, valueOf(e, attribute)));
  const ordered = (e: XmlElementNode, column: string): CalculationViewSettings['orderBy'] => stated(e, column).map((s) => ({ ...s, descending: valueOf(e, 'direction') === 'DESC' }));
  const own = (['joinType', 'cardinality', 'languageColumn', 'optimizeJoinColumns', 'dynamic'] as const).flatMap((name) => {
    const value = attributeOf(element, name);
    return value ? [[name, value] as const] : [];
  });
  const [joinExpression] = textsOf('joinExpression');
  const [threshold] = childrenOf(element, 'rankingFilter', 'rankThreshold').flatMap((e) =>
    stated(e, valueOf(e, 'allValues') === 'true' ? 'all' : childrenOf(e, 'value').map((v) => contentOf(text, v)).join(''))
  );
  return {
    ...Object.fromEntries(own),
    joinAttributes: named('name', 'joinAttribute'),
    ...(joinExpression ? { joinExpression } : {}),
    filters: [
      ...textsOf('filter'),
      ...childrenOf(element, 'viewAttributes', 'viewAttribute').flatMap((column) =>
        childrenOf(column, 'filter').flatMap((f) => stated(f, valueFilterOf(f)).map((s) => ({ ...s, column: valueOf(column, 'id') })))
      ),
    ],
    partitionBy: [...named('id', 'rankingFilter', 'partitionViewAttributeName'), ...textsOf('partitionAttributes', 'partitionAttribute')],
    orderBy: [
      ...childrenOf(element, 'rankingFilter', 'order').flatMap((e) => ordered(e, valueOf(e, 'byViewAttributeName'))),
      ...childrenOf(element, 'orderAttributes', 'orderAttribute').flatMap((e) => ordered(e, contentOf(text, e))),
    ],
    ...(threshold ? { threshold } : {}),
  };
}

/** The columns that a counter counts; `undefined` for another column. */
export function countedBy({ element }: CalculationViewColumn): string[] | undefined {
  if (valueOf(element, 'calculatedMeasureType') !== 'counter') return undefined;
  return childrenOf(element, 'exceptionAggregation', 'attribute').map((a) => valueOf(a, 'attributeName')).filter(Boolean);
}

/** The text behind a calculated or restricted column (§11.2); `undefined` when the file has none. */
export function expressionOf(text: string, column: CalculationViewColumn): string | undefined {
  const { element, kind } = column;
  const first = (...path: string[]): string | undefined => childrenOf(element, ...path).map((e) => contentOf(text, e)).find(Boolean);
  if (kind === 'mapped' || countedBy(column)) return undefined;
  if (kind === 'restricted') {
    const byFilter = childrenOf(element, 'restriction').flatMap((r) => {
      const conditions = childrenOf(r, 'filter').flatMap((f) => childrenOf(f, 'valueFilter').map((v) => `"${valueOf(f, 'attributeName')}" ${valueFilterOf(v)}`));
      return conditions.length > 0 ? [conditions.join(` ${valueOf(r, 'logicalOperator') || 'AND'} `)] : [];
    });
    return first('restrictionExpression') ?? (byFilter.join(' AND ') || undefined);
  }
  if (element.tagName === 'resultColumn' || element.tagName === 'windowFunctionResultColumn') {
    const fn = element.tagName === 'resultColumn' ? element.parent : element.parent && childrenOf(element.parent, 'function')[0];
    const name = fn && valueOf(fn, 'name');
    return fn && name ? `${name}(${[...childrenOf(fn, 'arguments', 'argument'), ...childrenOf(fn, 'functionArgument')].map((a) => contentOf(text, a)).join(', ')})` : undefined;
  }
  return first('keyCalculation', 'formula') ?? first('formula');
}

/** The variables of the view, in file order (§11.3). */
export function variablesOf(text: string, root: XmlElementNode): CalculationViewVariable[] {
  const filtered = new Map<string, string[]>();
  for (const attribute of childrenOf(root, 'logicalModel', 'attributes', 'attribute')) {
    for (const variable of childrenOf(attribute, 'localVariable')) {
      const id = contentOf(text, variable).replace(/^#/, '');
      filtered.set(id, [...(filtered.get(id) ?? []), valueOf(attribute, 'id')]);
    }
  }
  return childrenOf(root, 'localVariables')
    .flatMap(variablesIn)
    .flatMap((element) => {
      const facts = inputParameterOf(text, element);
      if (!facts) return [];
      const kind = valueOf(element, 'parameter') === 'true' ? 'parameter' : valueOf(element, 'type') === 'session' ? 'session' : 'variable';
      return [{ kind, facts, filters: kind === 'variable' ? (filtered.get(facts.name) ?? []) : [], element }];
    });
}
