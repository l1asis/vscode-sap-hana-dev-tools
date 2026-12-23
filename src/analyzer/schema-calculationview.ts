/**
 * The view of a calculation view file (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`)
 * for the workspace schema index (docs/specs/diagnostics/workspace-index.md §2.11). Pure TypeScript, no VS Code
 * dependency.
 */
import { objectOfUri, readCalculationView, xmlTextOf, type CalculationViewDataSource } from './calculationview-model';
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
import { decodeXmlEntities, type XmlElementNode } from './xml-parser';

/** The parts of `<logicalModel>` whose children are output columns. */
const OUTPUT = /^(?:attributes|calculatedAttributes|measures|baseMeasures|calculatedMeasures|restrictedMeasures)$/;

const child = (node: XmlElementNode, tagName: string): XmlElementNode | undefined => node.children.find((c) => c.tagName === tagName);

const textOf = (text: string, node: XmlElementNode | undefined): string => (node ? xmlTextOf(text, node).text : '');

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

/** The object that a data source reads, and the text that names it: a `<columnObject>` comes before a `<resourceUri>`. */
function sourceOf(text: string, { element, objects }: CalculationViewDataSource): { target: ObjectReference; written: string } | undefined {
  const named = objects.filter((o) => o.element.parent === element);
  const object = named.find((o) => o.kind === 'columnObject');
  if (object?.target) return { target: object.target, written: [object.target.schema, object.name].filter(Boolean).join('.') };
  const uri = named.find((o) => o.kind === 'resourceUri');
  if (!uri) return undefined;
  // the text as the file writes it, with its entities
  const written = text.slice(uri.start, uri.end);
  const target = objectOfUri(written);
  return target && { target, written };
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

  const columns: IndexedColumn[] = [];
  // a star join also gives the columns of its dimensions
  let complete = !!model && !!output && output.type !== 'Calculation:StarJoinView';
  for (const node of (model?.children ?? []).filter((c) => OUTPUT.test(c.tagName)).flatMap((c) => c.children)) {
    const name = node.attrMap.get('id');
    if (!name?.value || node.attrMap.get('hidden')?.value === 'true') complete = false;
    else columns.push({ name: name.value, type: typeOf(node), certainType: '', key: false, notNull: false, nameStart: name.valueStart + 1, nameEnd: name.valueEnd - 1 });
  }
  const relations = view.dataSources.flatMap((dataSource): IndexedRelation[] => {
    const source = inPlace(dataSource, 'dataSources') ? sourceOf(text, dataSource) : undefined;
    return source ? [{ kind: 'view-source', ...source, start: dataSource.element.start, end: dataSource.element.end }] : [];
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
