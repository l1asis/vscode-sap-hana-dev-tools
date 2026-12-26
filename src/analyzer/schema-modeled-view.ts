/**
 * The view of an attribute view or analytic view file (`.attributeview`, `.analyticview`) `[XSC]` for the workspace
 * schema index (docs/specs/diagnostics/workspace-index.md §2.16). Pure TypeScript, no VS Code dependency.
 */
import { OUTPUT_GROUPS } from './calculationview-columns';
import { columnObjectNameOf } from './calculationview-model';
import { readModeledView } from './modeled-view-model';
import { describedBy, dimensionFields, inputParametersOf, keptType, sourceRelations, typeOf } from './schema-calculationview';
import { baseNameOf, REPOSITORY_SCHEMA, type ColumnTypeSource, type IndexedColumn, type IndexedObject, type ObjectReference } from './schema-index';
import type { XmlElementNode } from './xml-parser';

/** The result of a conversion may have another type than the column that the measure reads. */
const isConversion = ({ tagName }: XmlElementNode): boolean => tagName === 'currencyConversion';

/** Gives what the type of a column comes from; `undefined` when it is not known. `measures`: those a restricted one may name. */
function typeSourceReader(measures: ReadonlyMap<string, XmlElementNode>): (column: XmlElementNode) => ColumnTypeSource | undefined {
  // the columns of a table share its reference
  const tables = new Map<string, ObjectReference>();
  const read = (column: XmlElementNode): ColumnTypeSource | undefined => {
    const type = typeOf(column);
    if (type) return { type };
    const kept = keptType(column);
    const mapping = column.children.find((c) => c.tagName === 'keyMapping' || c.tagName === 'measureMapping');
    const target = mapping && columnObjectNameOf(mapping)?.target;
    const name = mapping?.attrMap.get('columnName')?.value;
    if (!target || !name || !kept || column.children.some(isConversion)) return undefined;
    const key = JSON.stringify([target.schema, target.name]);
    if (!tables.has(key)) tables.set(key, target);
    return { object: tables.get(key)!, column: name, ...kept };
  };
  return (column) => {
    const base = column.attrMap.get('baseMeasure')?.value.replace(/^#/, '');
    if (base === undefined) return read(column);
    const measure = measures.get(base);
    return measure && read(measure);
  };
}

/** The view that the XML `text` defines, or `undefined` when it is no attribute or analytic view of its language. */
export function modeledView(text: string, base: Pick<IndexedObject, 'file' | 'root' | 'path' | 'language'>): IndexedObject | undefined {
  const { root, body, tables, sharedDimensions } = readModeledView(text, base.language);
  const id = root?.attrMap.get('id');
  if (!root || !id?.value) return undefined;

  const groups = (body?.children ?? []).filter((c) => OUTPUT_GROUPS.has(c.tagName));
  const measures = groups.filter((g) => g.tagName === 'baseMeasures' || g.tagName === 'calculatedMeasures').flatMap((g) => g.children);
  const typeSourceOf = typeSourceReader(new Map(measures.map((m) => [m.attrMap.get('id')?.value ?? '', m])));
  const columns: IndexedColumn[] = [];
  let complete = groups.some((g) => g.tagName === 'attributes');
  for (const node of groups.flatMap((g) => g.children)) {
    const name = node.attrMap.get('id');
    if (!name?.value) complete = false;
    // nothing that reads an analytic view can use a hidden column; the guides do not say so for an attribute view
    else if (node.attrMap.get('hidden')?.value === 'true') complete &&= base.language === 'analyticview';
    else {
      const type = typeOf(node);
      const source = type ? undefined : typeSourceOf(node);
      columns.push({
        name: name.value,
        type,
        certainType: '',
        ...(source ? { typeSources: [source] } : {}),
        key: false,
        notNull: false,
        ...describedBy(node, name.value),
        nameStart: name.valueStart + 1,
        nameEnd: name.valueEnd - 1,
      });
    }
  }
  const inputParameters = inputParametersOf(text, root);
  const relations = sourceRelations([
    ...tables.map(({ target, name, element }) => ({ target, written: [target?.schema, name].filter(Boolean).join('.'), element })),
    ...sharedDimensions.map(({ target, uri, element }) => ({ target, written: uri, element })),
  ]);
  return {
    ...base,
    kind: 'view',
    namespace: null,
    name: baseNameOf(base.path),
    schema: REPOSITORY_SCHEMA,
    ...describedBy(root, baseNameOf(base.path)),
    ...(body ? { columns, columnsComplete: complete, columnsOrdered: false, columnsRevisable: true } : {}),
    ...dimensionFields(sharedDimensions),
    ...(inputParameters.length > 0 ? { inputParameters } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    start: root.start,
    end: root.end,
    nameStart: id.valueStart + 1,
    nameEnd: id.valueEnd - 1,
  };
}
