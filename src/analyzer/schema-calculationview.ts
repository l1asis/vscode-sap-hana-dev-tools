/**
 * The view of a calculation view file (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`)
 * for the workspace schema index (docs/specs/diagnostics/workspace-index.md §2.11). Pure TypeScript, no VS Code
 * dependency.
 */
import { baseNameOf, REPOSITORY_SCHEMA, splitFullName, type IndexedColumn, type IndexedObject, type IndexedRelation, type ObjectReference } from './schema-index';
import { parseXmlTree, type XmlElementNode } from './xml-parser';

/** The parts of `<logicalModel>` whose children are output columns. */
const OUTPUT = /^(?:attributes|calculatedAttributes|measures|baseMeasures|calculatedMeasures|restrictedMeasures)$/;

/** `/<package>/calculationviews/<view>`: a modeled view of the repository `[XSC]`. */
const REPOSITORY_URI = /^\/([^/]+)\/(?:calculationviews|attributeviews|analyticviews)\/([^/]+)$/;

const child = (node: XmlElementNode, tagName: string): XmlElementNode | undefined => node.children.find((c) => c.tagName === tagName);

/** `NVARCHAR(10)`, `DECIMAL(15, 2)`; `''` when the element states no type. */
function typeOf(node: XmlElementNode): string {
  const typed = node.attrMap.has('datatype') ? node : child(node, 'keyCalculation');
  const value = (name: string): string | undefined => typed?.attrMap.get(name)?.value;
  const args = [value('length'), value('scale')].filter((a) => a !== undefined);
  return `${value('datatype') ?? ''}${value('datatype') && args.length > 0 ? `(${args.join(', ')})` : ''}`;
}

/** The object that a `<DataSource>` reads, and the text that names it. */
function sourceOf(text: string, node: XmlElementNode): { target: ObjectReference; written: string } | undefined {
  const object = child(node, 'columnObject');
  const name = object?.attrMap.get('columnObjectName')?.value;
  if (name) {
    const schema = object!.attrMap.get('schemaName')?.value;
    return { target: { ...(schema ? { schema } : {}), name }, written: schema ? `${schema}.${name}` : name };
  }
  const uri = child(node, 'resourceUri');
  if (!uri || uri.selfClosing) return undefined;
  const inner = text.slice(uri.openTagEnd, uri.end);
  const written = inner.slice(0, Math.max(inner.indexOf('<'), 0)).trim();
  const repository = REPOSITORY_URI.exec(written);
  if (repository) return { target: { schema: REPOSITORY_SCHEMA, name: `${repository[1]}/${repository[2]}` }, written };
  return written && !written.startsWith('/') ? { target: { name: written }, written } : undefined;
}

/** The view that the XML `text` defines, or `undefined` when it is no calculation view. */
export function calculationView(text: string, base: Pick<IndexedObject, 'file' | 'root' | 'path' | 'language'>): IndexedObject | undefined {
  const root = parseXmlTree(text).roots.find((r) => r.tagName === 'Calculation:scenario' || r.tagName === 'scenario');
  const id = root?.attrMap.get('id');
  if (!root || !id?.value) return undefined;
  // a `.calculationview` of an HDI container writes its whole name, as a `.hdbcalculationview` does
  const repository = base.language === 'calculationview' && !id.value.includes('::');
  const model = child(root, 'logicalModel');
  const nodes = child(root, 'calculationViews')?.children ?? [];
  const output = nodes.find((n) => n.attrMap.get('id')?.value === model?.attrMap.get('id')?.value);

  const columns: IndexedColumn[] = [];
  // a star join also gives the columns of its dimensions
  let complete = !!model && !!output && output.attrMap.get('xsi:type')?.value !== 'Calculation:StarJoinView';
  for (const node of (model?.children ?? []).filter((c) => OUTPUT.test(c.tagName)).flatMap((c) => c.children)) {
    const name = node.attrMap.get('id');
    if (!name?.value || node.attrMap.get('hidden')?.value === 'true') complete = false;
    else columns.push({ name: name.value, type: typeOf(node), certainType: '', key: false, notNull: false, nameStart: name.valueStart + 1, nameEnd: name.valueEnd - 1 });
  }
  const relations = (child(root, 'dataSources')?.children ?? []).flatMap((node): IndexedRelation[] => {
    const source = sourceOf(text, node);
    return source ? [{ kind: 'view-source', ...source, start: node.start, end: node.end }] : [];
  });
  return {
    ...base,
    kind: 'view',
    ...(repository ? { namespace: null, name: baseNameOf(base.path), schema: REPOSITORY_SCHEMA } : { ...splitFullName(id.value), schema: null }),
    ...(model ? { columns, columnsComplete: complete, columnsOrdered: false, columnsRevisable: true } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    start: root.start,
    end: root.end,
    nameStart: id.valueStart + 1,
    nameEnd: id.valueEnd - 1,
  };
}
