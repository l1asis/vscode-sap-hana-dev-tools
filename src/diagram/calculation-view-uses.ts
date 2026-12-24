/**
 * The uses of the columns of a calculation view that are no reads of a column: filters, joins, rank orders,
 * restrictions, and what the semantics node says about its columns. Taken from the names of the columns in the file.
 * Pure: imports no `vscode` API. Spec: docs/specs/diagnostics/calculation-view-graph.md §10.3.
 */
import { contentOf, type CalculationViewColumn, type CalculationViewColumns } from '../analyzer/calculationview-columns';
import type { CalculationViewModel, CalculationViewNode } from '../analyzer/calculationview-model';
import { expressionOf, settingsOf } from '../analyzer/calculationview-settings';
import type { XmlElementNode } from '../analyzer/xml-parser';
import { readCalculationViewNames, type ColumnOwner } from '../sql/calculationview-names';

/** A place of the file that uses a column without making another one from it. */
export interface ColumnUse {
  /** Whose column `name` is. */
  readonly owner: ColumnOwner;
  readonly name: string;
  /** `Join column`, `Restriction of NET`. */
  readonly label: string;
  /** The condition of a filter of the column alone. */
  readonly detail?: string;
  /** The expression that names the column. */
  readonly code?: string;
  /** The node that uses it; none for the semantics node, and what stands beside it. */
  readonly node?: CalculationViewNode;
  /** The element that states the use. */
  readonly element: XmlElementNode;
}

type Words = Pick<ColumnUse, 'label' | 'code'> & { readonly at?: XmlElementNode };

const OUTPUT: ColumnOwner = { kind: 'output' };
const valueOf = (element: XmlElementNode | undefined, name: string): string => element?.attrMap.get(name)?.value ?? '';

/** The nearest of `element` and what is around it that has one of `tags`. */
function around(element: XmlElementNode, ...tags: readonly string[]): XmlElementNode | undefined {
  let e: XmlElementNode | undefined = element;
  while (e && !tags.includes(e.tagName)) e = e.parent;
  return e;
}

/** The label of what names a column by itself, by the tag of the element. */
const LABELS: Readonly<Record<string, string>> = {
  joinAttribute: 'Join column',
  partitionViewAttributeName: 'Rank partition',
  order: 'Rank order',
  semanticAttributeMapping: 'Filter mapping',
  columnBasedPruningAttribute: 'Column pruning',
  qidColumn: 'Anonymization',
  qidColumnHierarchy: 'Anonymization',
  seqColumn: 'Anonymization',
  noisedColumn: 'Anonymization',
  sortAttribute: 'Sort order',
  mdsCubeDimension: 'Cube',
  mdsCubeMeasure: 'Cube',
  // the element of the node itself has only one attribute that names a column
  calculationView: 'Language column',
};
/** What is around a name in the semantics node, or beside it, and gives the use its label. */
const HIERARCHIES = ['hierarchy', 'inlineHierarchy'] as const;
const AGGREGATIONS = ['exceptionAggregation', 'exceptionAggregationMetadata'] as const;
const CURRENCIES = ['unitCurrencyAttribute', 'currencyConversion', 'unitConversion'] as const;

/** Reads the uses of the columns of `view`, the model of the XML `text`, in the order of the file. */
export function columnUsesOf(text: string, view: CalculationViewModel, { nodes, output }: CalculationViewColumns): ColumnUse[] {
  const columns = [...[...nodes.values()].flat(), ...output];
  const byElement = new Map<XmlElementNode, CalculationViewColumn>(columns.map((c) => [c.element, c]));
  /** The elements that a read of a column states: the path has them. */
  const reads = new Set(columns.flatMap((c) => c.reads.map((r) => r.element)));
  const byNodeElement = new Map(view.nodes.map((n) => [n.element, n]));
  const nodeAround = (element: XmlElementNode): CalculationViewNode | undefined => {
    for (let e: XmlElementNode | undefined = element; e; e = e.parent) {
      const node = byNodeElement.get(e);
      if (node) return node;
    }
    return undefined;
  };
  /** The column whose element holds `element`. */
  const columnAround = (element: XmlElementNode): CalculationViewColumn | undefined => {
    for (let e: XmlElementNode | undefined = element; e; e = e.parent) {
      const column = byElement.get(e);
      if (column) return column;
    }
    return undefined;
  };

  const wordsOf = (element: XmlElementNode): Words => {
    const { tagName } = element;
    const column = columnAround(element);
    const of = column ? ` of ${column.name}` : '';
    const restriction = around(element, 'restriction', 'restrictionExpression');
    if (restriction) {
      const code = column && expressionOf(text, column);
      return { label: `Restriction${of}`, ...(code ? { code } : {}), at: restriction };
    }
    if (tagName === 'filter' || tagName === 'joinExpression' || tagName === 'maskingExpression') {
      return { label: tagName === 'filter' ? 'Filter' : tagName === 'joinExpression' ? 'Join condition' : `Masking${of}`, code: contentOf(text, element) };
    }
    if (tagName === 'mapping') return { label: `Mapping to ${valueOf(element, 'target') || '(no name)'}` };
    const dimension = view.semantics?.sharedDimensions.find((d) => d.element === around(element, 'logicalJoin'));
    if (dimension) return { label: `Join with ${dimension.target?.name.replace(/^.*(?:::|\/)/, '') ?? 'a shared dimension'}` };
    const hierarchy = around(element, ...HIERARCHIES);
    if (hierarchy) return { label: `Hierarchy ${valueOf(hierarchy, 'id')}`.trimEnd() };
    // a hierarchy can be in a dimension of the view
    const local = around(element, 'localDimension');
    if (local) return { label: `Dimension ${valueOf(local, 'id')}`.trimEnd() };
    const variable = around(element, 'variable');
    if (variable) return { label: `Variable ${valueOf(variable, 'id')}`.trimEnd() };
    if (around(element, ...AGGREGATIONS)) return { label: `Exception aggregation${of}` };
    if (around(element, ...CURRENCIES)) return { label: `Unit or currency${of}` };
    if (column?.element === element && element.attrMap.has('descriptionColumnName')) return { label: `Label${of}` };
    // `attribute` alone would say nothing
    return { label: LABELS[tagName] ?? `Named in ${(tagName === 'attribute' && element.parent?.tagName) || tagName}` };
  };

  const uses: ColumnUse[] = [];
  const known = new Set<string>();
  const add = (use: ColumnUse): void => {
    // an expression can name a column twice, and so can a restriction
    const { owner, name, element, label } = use;
    const whose = owner.kind === 'node' ? owner.node.element.start : owner.kind === 'source' ? owner.dataSource.element.start : owner.kind;
    const key = JSON.stringify([whose, name, element.start, label]);
    if (known.has(key)) return;
    known.add(key);
    uses.push(use);
  };

  for (const { name, owners, element, written, definition, unmapped, dimension } of readCalculationViewNames(text, view).names) {
    const [owner] = owners;
    if (definition || unmapped || dimension || owners.length !== 1 || owner.kind === 'object') continue;
    // what is written in a data source describes its object
    if (around(element, 'DataSource')) continue;
    const target = element.tagName === 'mapping' ? element.attrMap.get('target') : undefined;
    if (target && written.start >= target.valueStart && written.start < target.valueEnd) continue;
    // a rank decides on the rows too, whether or not a column has its result
    const ranks = element.parent?.tagName === 'rankingFilter';
    if (reads.has(element) && !ranks) continue;
    const node = nodeAround(element);
    const { at, ...words } = wordsOf(element);
    add({ owner, name, ...words, ...(node ? { node } : {}), element: at ?? element });
  }
  // the filter of a single column and the variable of an attribute do not write its name
  for (const node of nodes.keys()) {
    for (const f of settingsOf(text, node.element).filters) {
      const element = f.column === undefined ? undefined : elementAt(node.element, f.start);
      if (element) add({ owner: { kind: 'node', node }, name: f.column!, label: 'Filter', detail: f.text, node, element });
    }
  }
  for (const column of output) {
    for (const element of column.element.children) {
      if (element.tagName === 'localVariable') add({ owner: OUTPUT, name: column.name, label: `Variable ${contentOf(text, element).replace(/^#/, '')}`.trimEnd(), element });
    }
  }
  return uses.sort((a, b) => a.element.start - b.element.start);
}

/** The element below `within` that starts at `offset`. */
function elementAt(within: XmlElementNode, offset: number): XmlElementNode | undefined {
  let e: XmlElementNode | undefined = within;
  while (e && e.start !== offset) e = e.children.find((c) => c.start <= offset && offset < c.end);
  return e;
}
