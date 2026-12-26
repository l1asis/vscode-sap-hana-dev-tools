/**
 * The view of a calculation view file (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`)
 * for the workspace schema index (docs/specs/diagnostics/workspace-index.md §2.11). Pure TypeScript, no VS Code
 * dependency.
 */
import { OUTPUT_GROUPS, readCalculationViewColumns, type CalculationViewColumn, type CalculationViewRead } from './calculationview-columns';
import {
  LOCAL_COPY,
  readCalculationView,
  sharedDimensionsOf,
  xmlTextOf,
  type CalculationViewDataSource,
  type CalculationViewModel,
  type CalculationViewSharedDimension,
} from './calculationview-model';
import { commentField, commentText } from './schema-comments';
import {
  baseNameOf,
  REPOSITORY_SCHEMA,
  splitFullName,
  type ColumnTypeSource,
  type IndexedColumn,
  type IndexedInputParameter,
  type IndexedObject,
  type IndexedRelation,
  type ObjectReference,
} from './schema-index';
import { decodeXmlEntities, type XmlElementNode } from './xml-parser';

const child = (node: XmlElementNode, tagName: string): XmlElementNode | undefined => node.children.find((c) => c.tagName === tagName);

const textOf = (text: string, node: XmlElementNode | undefined): string => (node ? xmlTextOf(text, node).text : '');

/** The types that take a length: the modelers also write one for the others, `datatype="INTEGER" length="5"`. */
const TAKES_LENGTH = /^(?:DEC|DECIMAL|N?CHAR|N?VARCHAR|ALPHANUM|SHORTTEXT|BINARY|VARBINARY)$/i;

/** `NVARCHAR(10)`, `DECIMAL(15, 2)`; `''` when the element states no type. The modelers also write `length="0"` and `scale="NaN"`. */
export function typeOf(node: XmlElementNode): string {
  const typed = node.attrMap.has('datatype') ? node : child(node, 'keyCalculation');
  const value = (name: string): string => typed?.attrMap.get(name)?.value ?? '';
  const type = value('datatype');
  if (!TAKES_LENGTH.test(type) || !/^[1-9]\d*$/.test(value('length'))) return type;
  return `${type}(${value('length')}${type === 'DECIMAL' && /^\d+$/.test(value('scale')) ? `, ${value('scale')}` : ''})`;
}

/** `{ comment }` from the `<descriptions>` of the view or column `name` (§2.17). */
export const describedBy = (node: XmlElementNode, name: string): { readonly comment?: string } =>
  commentField(commentText(child(node, 'descriptions')?.attrMap.get('defaultDescription')?.value, name));

/** The `<variable>` elements below `node`; one whose tag is not closed holds those after it. */
export const variablesIn = (node: XmlElementNode): XmlElementNode[] => node.children.flatMap((c) => [...(c.tagName === 'variable' ? [c] : []), ...variablesIn(c)]);

/** The default value of an input parameter: a constant comes before an expression (calculationview-schema.md §7.2). */
function defaultOf(text: string, properties: XmlElementNode): IndexedInputParameter['defaultValue'] {
  const constant = properties.attrMap.get('defaultValue')?.value || child(properties, 'defaultRange')?.attrMap.get('lowValue')?.value;
  if (constant) return { text: constant };
  const expression = decodeXmlEntities(textOf(text, child(properties, 'defaultExpression')));
  return expression ? { text: expression, expression: properties.attrMap.get('defaultExpressionLanguage')?.value ?? '' } : undefined;
}

/** The object that an input parameter takes its value from, as written. */
function derivationOf(text: string, properties: XmlElementNode): string | undefined {
  const rule = child(properties, 'derivationRule');
  const table = rule && child(rule, 'resultColumn')?.attrMap;
  const name = table?.get('columnObjectName')?.value;
  if (name) return [table!.get('schemaName')?.value, name].filter(Boolean).join('.');
  return (rule && decodeXmlEntities(textOf(text, child(rule, 'resourceUri')))) || undefined;
}

/** What a `<variable>` states; `undefined` for one without an `id`. */
export function inputParameterOf(text: string, node: XmlElementNode): IndexedInputParameter | undefined {
  const id = node.attrMap.get('id');
  if (!id?.value) return undefined;
  const properties = child(node, 'variableProperties');
  const defaultValue = properties && defaultOf(text, properties);
  const derivedFrom = properties && derivationOf(text, properties);
  return {
    name: id.value,
    type: properties ? typeOf(properties) : '',
    mandatory: properties?.attrMap.get('mandatory')?.value === 'true',
    ...(properties && child(properties, 'selection')?.attrMap.get('multiLine')?.value === 'true' ? { multiple: true } : {}),
    ...(defaultValue ? { defaultValue } : {}),
    ...(derivedFrom ? { derivedFrom } : {}),
    nameStart: id.valueStart + 1,
    nameEnd: id.valueEnd - 1,
  };
}

/** The input parameters of the view, without its other variables, which the engine does not know. */
export function inputParametersOf(text: string, root: XmlElementNode): IndexedInputParameter[] {
  const seen = new Set<string>();
  return root.children
    .filter((c) => c.tagName === 'localVariables')
    .flatMap(variablesIn)
    .flatMap((node): IndexedInputParameter[] => {
      const parameter = node.attrMap.get('parameter')?.value === 'true' ? inputParameterOf(text, node) : undefined;
      if (!parameter || seen.has(parameter.name)) return [];
      seen.add(parameter.name);
      return [parameter];
    });
}

/** The object that a data source reads, and the text that names it: a `<columnObject>` comes before a `<resourceUri>`. */
export function sourceOf({ element, objects }: CalculationViewDataSource): { target: ObjectReference; written: string } | undefined {
  const named = objects.filter((o) => o.element.parent === element);
  const object = named.find((o) => o.kind === 'columnObject');
  if (object?.target) return { target: object.target, written: [object.target.schema, object.name].filter(Boolean).join('.') };
  const uri = named.find((o) => o.kind === 'resourceUri');
  return uri?.target && { target: uri.target, written: uri.name };
}

/** The aggregations that keep the type of a column, `sum` that of some types only (§2.11). */
const TYPE_KEEPING: ReadonlySet<string> = new Set(['', 'none', 'min', 'max', 'sum']);

/** Whether a column sums what it reads; `undefined` when its aggregation gives another type. */
export function keptType(column: XmlElementNode): { readonly summed?: true } | undefined {
  const aggregations = ['aggregationType', 'engineAggregation'].map((name) => (column.attrMap.get(name)?.value ?? '').toLowerCase());
  if (!aggregations.every((a) => TYPE_KEEPING.has(a))) return undefined;
  return aggregations.includes('sum') ? { summed: true } : {};
}

/** The object that a data source names, when the index takes it. */
type TargetReader = (dataSource: CalculationViewDataSource) => ObjectReference | undefined;

/**
 * Gives what the type of a column comes from (§2.11): stated types and columns of data sources, which must all agree.
 * `undefined` when a path of the column ends elsewhere or changes the type.
 */
function typeSourceReader(targetOf: TargetReader): (column: CalculationViewColumn) => readonly ColumnTypeSource[] | undefined {
  // `undefined` also while the sources of the column are read: a cycle has no type
  const known = new Map<CalculationViewColumn, readonly ColumnTypeSource[] | undefined>();
  const sourcesOf = (column: CalculationViewColumn): readonly ColumnTypeSource[] | undefined => {
    if (!known.has(column)) {
      known.set(column, undefined);
      known.set(column, read(column));
    }
    return known.get(column);
  };
  const below = (r: CalculationViewRead): readonly ColumnTypeSource[] | undefined => {
    if (r.kind === 'column') return sourcesOf(r.column);
    if (r.kind === 'constant') return r.value === null ? [] : undefined;
    const object = r.kind === 'source' ? targetOf(r.dataSource) : undefined;
    return object && r.kind === 'source' ? [{ object, column: r.name }] : undefined;
  };
  const read = (column: CalculationViewColumn): readonly ColumnTypeSource[] | undefined => {
    const type = typeOf(column.element);
    if (type) return [{ type }];
    const kept = keptType(column.element);
    if (column.kind === 'calculated' || !kept) return undefined;
    const found = new Map<string, ColumnTypeSource>();
    for (const r of column.reads) {
      const sources = below(r);
      if (!sources) return undefined;
      for (const s of sources) {
        const source = { ...s, ...kept };
        found.set(JSON.stringify(source), source);
      }
    }
    return [...found.values()];
  };
  return sourcesOf;
}

/** The type sources of the columns of the view that state no type, by the element of the column. */
function typeSourcesOf(text: string, view: CalculationViewModel, targetOf: TargetReader): ReadonlyMap<XmlElementNode, readonly ColumnTypeSource[]> {
  const sourcesOf = typeSourceReader(targetOf);
  const out = new Map<XmlElementNode, readonly ColumnTypeSource[]>();
  for (const column of readCalculationViewColumns(text, view).output) {
    const sources = typeOf(column.element) ? undefined : sourcesOf(column);
    if (sources?.length) out.set(column.element, sources);
  }
  return out;
}

/** An object that a view reads, as its file writes it. */
interface ViewSource {
  /** Absent when the name is no object of the index: it gives no relation. */
  readonly target?: ObjectReference;
  readonly written: string;
  readonly element: XmlElementNode;
}

/** A `view-source` per object of `sources`, for the first place that names it. `known`: relations that the view has already. */
export function sourceRelations(sources: readonly ViewSource[], known: readonly IndexedRelation[] = []): IndexedRelation[] {
  const keyOf = ({ schema, name }: ObjectReference): string => JSON.stringify([schema, name]);
  const read = new Set(known.map((r) => keyOf(r.target)));
  return sources.flatMap(({ target, written, element }): IndexedRelation[] => {
    if (!target || read.has(keyOf(target))) return [];
    read.add(keyOf(target));
    return [{ kind: 'view-source', target, written, start: element.start, end: element.end }];
  });
}

/** `sharedDimensions` of the object of a view with `dimensions`; nothing without one. */
export function dimensionFields(dimensions: readonly CalculationViewSharedDimension[]): Pick<IndexedObject, 'sharedDimensions'> {
  if (dimensions.length === 0) return {};
  return {
    sharedDimensions: dimensions.map(({ target, columns: named }) => ({
      ...(target ? { target } : {}),
      columns: named.map(({ element: _, ...column }) => column),
    })),
  };
}

/** The view that the XML `text` defines, or `undefined` when it is no calculation view. */
export function calculationView(text: string, base: Pick<IndexedObject, 'file' | 'root' | 'path' | 'language'>): IndexedObject | undefined {
  const view = readCalculationView(text);
  const { root } = view;
  const id = root?.attrMap.get('id');
  if (!root || !id?.value) return undefined;
  // a `.calculationview` of an HDI container writes its whole name, as a `.hdbcalculationview` does
  const repository = base.language === 'calculationview' && !id.value.includes('::');
  // only what is in its place: an element left open holds those after it (calculationview-schema.md §8.4)
  const inPlace = ({ element }: { readonly element: XmlElementNode }, group: string): boolean => !!element.parent && element.parent === child(root, group);
  const model = child(root, 'logicalModel');
  const modelId = model?.attrMap.get('id')?.value;
  const output = modelId ? view.nodes.find((n) => n.id === modelId && inPlace(n, 'calculationViews')) : undefined;

  const targets = new Map(view.dataSources.map((d) => [d, inPlace(d, 'dataSources') ? sourceOf(d) : undefined]));
  const typeSources = typeSourcesOf(text, view, (d) => targets.get(d)?.target);

  const dimensions = model ? sharedDimensionsOf(text, model) : [];
  const joined = new Set(dimensions.flatMap((d) => d.joins.map((j) => j.column)));
  const columns: IndexedColumn[] = [];
  // a view without nodes reads its data source
  const reads = output ?? (modelId && view.nodes.length === 0 ? view.dataSources.find((d) => d.id === modelId && inPlace(d, 'dataSources')) : undefined);
  // the index adds the columns of the shared dimensions, which are in other files
  let complete = !!reads && (output?.type !== 'Calculation:StarJoinView' || dimensions.length > 0);
  for (const node of (model?.children ?? []).filter((c) => OUTPUT_GROUPS.has(c.tagName)).flatMap((c) => c.children)) {
    const name = node.attrMap.get('id');
    // the modeler's copy of a join column: the dimension gives the column
    if (name && LOCAL_COPY.test(name.value) && joined.has(name.value.replace(LOCAL_COPY, ''))) continue;
    if (!name?.value || node.attrMap.get('hidden')?.value === 'true') complete = false;
    else {
      const sources = typeSources.get(node);
      columns.push({
        name: name.value,
        type: typeOf(node),
        certainType: '',
        ...(sources ? { typeSources: sources } : {}),
        key: false,
        notNull: false,
        ...describedBy(node, name.value),
        nameStart: name.valueStart + 1,
        nameEnd: name.valueEnd - 1,
      });
    }
  }
  const relations = view.dataSources.flatMap((dataSource): IndexedRelation[] => {
    const source = targets.get(dataSource);
    return source ? [{ kind: 'view-source', ...source, start: dataSource.element.start, end: dataSource.element.end }] : [];
  });
  // a dimension that the view reads already gives no second relation
  relations.push(...sourceRelations(dimensions.map(({ target, uri, element }) => ({ target, written: uri, element })), relations));
  const inputParameters = inputParametersOf(text, root);
  const names = repository ? { namespace: null, name: baseNameOf(base.path), schema: REPOSITORY_SCHEMA } : { ...splitFullName(id.value), schema: null };
  return {
    ...base,
    kind: 'view',
    ...names,
    ...describedBy(root, names.name),
    ...(model ? { columns, columnsComplete: complete, columnsOrdered: false, columnsRevisable: true } : {}),
    ...dimensionFields(dimensions),
    ...(inputParameters.length > 0 ? { inputParameters } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    start: root.start,
    end: root.end,
    nameStart: id.valueStart + 1,
    nameEnd: id.valueEnd - 1,
  };
}
