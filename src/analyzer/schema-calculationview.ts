/**
 * The view of a calculation view file (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`)
 * for the workspace schema index (docs/specs/diagnostics/workspace-index.md §2.11). Pure TypeScript, no VS Code
 * dependency.
 */
import {
  baseNameOf,
  REPOSITORY_SCHEMA,
  splitFullName,
  type IndexedColumn,
  type IndexedInputParameter,
  type IndexedObject,
  type IndexedRelation,
  type ObjectReference,
} from './schema-index';
import { decodeXmlEntities, parseXmlTree, type XmlElementNode } from './xml-parser';

/** The parts of `<logicalModel>` whose children are output columns. */
const OUTPUT = /^(?:attributes|calculatedAttributes|measures|baseMeasures|calculatedMeasures|restrictedMeasures)$/;

/** `/<package>/calculationviews/<view>`: a modeled view of the repository `[XSC]`. */
const REPOSITORY_URI = /^\/([^/]+)\/(?:calculationviews|attributeviews|analyticviews)\/([^/]+)$/;

const child = (node: XmlElementNode, tagName: string): XmlElementNode | undefined => node.children.find((c) => c.tagName === tagName);

/** The text of an element up to its first child, trimmed; as the file writes it. */
function textOf(text: string, node: XmlElementNode | undefined): string {
  if (!node || node.selfClosing) return '';
  const inner = text.slice(node.openTagEnd, node.end);
  return inner.slice(0, Math.max(inner.indexOf('<'), 0)).trim();
}

/** `NVARCHAR(10)`, `DECIMAL(15, 2)`; `''` when the element states no type. The modelers also write `length="0"` and `scale="NaN"`. */
function typeOf(node: XmlElementNode): string {
  const typed = node.attrMap.has('datatype') ? node : child(node, 'keyCalculation');
  const value = (name: string): string => typed?.attrMap.get(name)?.value ?? '';
  const type = value('datatype');
  if (!type || !/^[1-9]\d*$/.test(value('length'))) return type;
  return `${type}(${value('length')}${type === 'DECIMAL' && /^\d+$/.test(value('scale')) ? `, ${value('scale')}` : ''})`;
}

/** The `<variable>` elements below `node`; one whose tag is not closed holds those after it. */
const variablesIn = (node: XmlElementNode): XmlElementNode[] => node.children.flatMap((c) => [...(c.tagName === 'variable' ? [c] : []), ...variablesIn(c)]);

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

/** The input parameters of the view, without its other variables, which the engine does not know. */
function inputParametersOf(text: string, root: XmlElementNode): IndexedInputParameter[] {
  const seen = new Set<string>();
  return root.children
    .filter((c) => c.tagName === 'localVariables')
    .flatMap(variablesIn)
    .flatMap((node): IndexedInputParameter[] => {
      const id = node.attrMap.get('id');
      if (!id?.value || node.attrMap.get('parameter')?.value !== 'true' || seen.has(id.value)) return [];
      seen.add(id.value);
      const properties = child(node, 'variableProperties');
      const defaultValue = properties && defaultOf(text, properties);
      const derivedFrom = properties && derivationOf(text, properties);
      return [
        {
          name: id.value,
          type: properties ? typeOf(properties) : '',
          mandatory: properties?.attrMap.get('mandatory')?.value === 'true',
          ...(properties && child(properties, 'selection')?.attrMap.get('multiLine')?.value === 'true' ? { multiple: true } : {}),
          ...(defaultValue ? { defaultValue } : {}),
          ...(derivedFrom ? { derivedFrom } : {}),
          nameStart: id.valueStart + 1,
          nameEnd: id.valueEnd - 1,
        },
      ];
    });
}

/** The object that a `<DataSource>` reads, and the text that names it. */
function sourceOf(text: string, node: XmlElementNode): { target: ObjectReference; written: string } | undefined {
  const object = child(node, 'columnObject');
  const name = object?.attrMap.get('columnObjectName')?.value;
  if (name) {
    const schema = object!.attrMap.get('schemaName')?.value;
    return { target: { ...(schema ? { schema } : {}), name }, written: schema ? `${schema}.${name}` : name };
  }
  const written = textOf(text, child(node, 'resourceUri'));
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
  const inputParameters = inputParametersOf(text, root);
  return {
    ...base,
    kind: 'view',
    ...(repository ? { namespace: null, name: baseNameOf(base.path), schema: REPOSITORY_SCHEMA } : { ...splitFullName(id.value), schema: null }),
    ...(model ? { columns, columnsComplete: complete, columnsOrdered: false, columnsRevisable: true } : {}),
    ...(inputParameters.length > 0 ? { inputParameters } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    start: root.start,
    end: root.end,
    nameStart: id.valueStart + 1,
    nameEnd: id.valueEnd - 1,
  };
}
