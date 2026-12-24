/**
 * The data sources, view nodes and edges of a calculation view (`.calculationview` `[XSC]`, `.hdbcalculationview`
 * `[XSA]` `[HDI]` `[CLOUD]`), read once for the rules, the workspace index and the references
 * (docs/specs/artifacts/calculationview-schema.md §8). Pure TypeScript, no VS Code dependency.
 */
import { REPOSITORY_SCHEMA, type ObjectReference } from './schema-index';
import { decodeXmlEntities, parseXmlTree, type XmlElementNode, type XmlParseError } from './xml-parser';

/**
 * The name of a database object in a `<columnObject>`, a `<resourceUri>`, the `associatedObjectUri` of a `<logicalJoin>`
 * or the `resourceUri` of a `<targetVariable>` (§8.3), and in the elements of attribute and analytic views (xsc-modeled-views.md §2.3).
 */
export interface CalculationViewObjectName {
  /** `columnObject`: any element with `schemaName` and `columnObjectName`; `dimensionUri`: only in analytic views. */
  readonly kind: 'columnObject' | 'resourceUri' | 'logicalJoin' | 'targetVariable' | 'dimensionUri';
  readonly element: XmlElementNode;
  readonly name: string;
  /** Absent for a path that names no view of the repository. */
  readonly target?: ObjectReference;
  /** The name in the file, without quotes and surrounding spaces. */
  readonly start: number;
  readonly end: number;
}

/** The top left corner that the modeler saved for a part of the graph, in its pixels (§10). */
export interface CalculationViewPlace {
  readonly x: number;
  readonly y: number;
}

export interface CalculationViewDataSource {
  readonly kind: 'dataSource';
  /** `''` when the element has none. */
  readonly id: string;
  readonly element: XmlElementNode;
  readonly objects: readonly CalculationViewObjectName[];
  readonly place?: CalculationViewPlace;
}

export interface CalculationViewNode {
  readonly kind: 'node';
  /** `''` when the element has none. */
  readonly id: string;
  /** The `xsi:type` as written, `Calculation:JoinView`; `''` when the element has none. */
  readonly type: string;
  readonly element: XmlElementNode;
  readonly inputs: readonly CalculationViewInput[];
  readonly place?: CalculationViewPlace;
}

/** The edge from a node to one of its inputs. */
export interface CalculationViewInput {
  readonly element: XmlElementNode;
  /** The `id` that `node` names, without its `#`; `''` when it names none. */
  readonly targetId: string;
  /** What has this `id`: nothing for a missing input, several when the `id` is not unique. */
  readonly targets: readonly (CalculationViewDataSource | CalculationViewNode)[];
}

/** A dimension view that a star join joins to its fact data: a `<logicalJoin>` (§12). */
export interface CalculationViewSharedDimension {
  readonly element: XmlElementNode;
  /** The `associatedObjectUri`, entities decoded; `''` when the element has none. */
  readonly uri: string;
  /** Absent for a path that names no view of the repository. */
  readonly target?: ObjectReference;
  /** The join columns in pairs, in file order; `''` where one of the two lists is shorter. */
  readonly joins: readonly { readonly column: string; readonly dimensionColumn: string; readonly element: XmlElementNode }[];
  /** The columns of the dimension that the file names. The others keep their name. */
  readonly columns: readonly {
    readonly name: string;
    readonly alias?: string;
    readonly hidden?: true;
    readonly element: XmlElementNode;
  }[];
}

/** A text of SQL in the file. `script`: the script of a node, not a query. */
export interface CalculationViewSql {
  readonly start: number;
  readonly end: number;
  readonly script?: true;
}

export interface CalculationViewModel {
  readonly errors: readonly XmlParseError[];
  /** The top-level elements of the file. */
  readonly roots: readonly XmlElementNode[];
  /** `<Calculation:scenario>`. The parts below are empty or absent without it. */
  readonly root?: XmlElementNode;
  readonly dataSources: readonly CalculationViewDataSource[];
  readonly nodes: readonly CalculationViewNode[];
  /** The semantics node: `<logicalModel>`. */
  readonly semantics?: {
    readonly id: string;
    readonly element: XmlElementNode;
    readonly sharedDimensions: readonly CalculationViewSharedDimension[];
    readonly place?: CalculationViewPlace;
  };
  /** The node that the semantics node reads. */
  readonly output?: CalculationViewNode;
  /** Every object name of the file, also those outside the data sources. */
  readonly objectNames: readonly CalculationViewObjectName[];
  /** The SQL of the file, entities as written (§8.6): snapshot queries and the script of a script-based view. */
  readonly sqlTexts: readonly CalculationViewSql[];
}

/** `/<package>/calculationviews/<view>`: a modeled view of the repository `[XSC]`. */
const REPOSITORY_URI = /^\/([^/]+)\/(?:calculationviews|attributeviews|analyticviews)\/([^/]+)$/;

/** The end of the name that the modelers give the join column of the fact data in a star join (§12.1). */
export const LOCAL_COPY = /\$local$/;

/**
 * The object that the text of a `<resourceUri>` or a `<modelUri>` names: `<package>::<name>`, or a repository path
 * `[XSC]`. The modelers also write `/undefined/calculationviews/<package>::<name>`, whose end is the whole name.
 */
export function objectOfUri(uri: string): ObjectReference | undefined {
  const repository = REPOSITORY_URI.exec(uri);
  if (repository?.[2].includes('::')) return { name: repository[2] };
  if (repository) return { schema: REPOSITORY_SCHEMA, name: `${repository[1]}/${repository[2]}` };
  return uri && !uri.startsWith('/') ? { name: uri } : undefined;
}

/** The text of an element up to its first child, trimmed, as the file writes it. */
export function xmlTextOf(text: string, element: XmlElementNode): { readonly text: string; readonly start: number; readonly end: number } {
  const inner = element.selfClosing ? '' : text.slice(element.openTagEnd, element.end);
  const content = inner.slice(0, Math.max(inner.indexOf('<'), 0));
  const trimmed = content.trim();
  const start = element.openTagEnd + content.indexOf(trimmed);
  return { text: trimmed, start, end: start + trimmed.length };
}

/** The value of the attribute `name` of an element, trimmed, as the file writes it. */
function attributeTextOf(text: string, element: XmlElementNode, name: string): { readonly text: string; readonly start: number; readonly end: number } | undefined {
  const attribute = element.attrMap.get(name);
  if (!attribute) return undefined;
  const value = text.slice(attribute.valueStart + 1, attribute.valueEnd - 1);
  const trimmed = value.trim();
  const start = attribute.valueStart + 1 + value.indexOf(trimmed);
  return { text: trimmed, start, end: start + trimmed.length };
}

const idOf = (element: XmlElementNode): string => element.attrMap.get('id')?.value ?? '';

/** The object that `schemaName` and `columnObjectName` of `element` name. */
export function columnObjectNameOf(element: XmlElementNode): CalculationViewObjectName | undefined {
  const attribute = element.attrMap.get('columnObjectName');
  if (!attribute?.value) return undefined;
  const schema = element.attrMap.get('schemaName')?.value;
  const name = attribute.value;
  return { kind: 'columnObject', element, name, target: { ...(schema ? { schema } : {}), name }, start: attribute.valueStart + 1, end: attribute.valueEnd - 1 };
}

/** The attribute that names an object by a URI, by the tag of its element. */
const URI_ATTRIBUTES = { logicalJoin: 'associatedObjectUri', targetVariable: 'resourceUri' } as const;

/** The object that `element` names by a URI: in its text or, for a `<logicalJoin>` or `<targetVariable>`, in an attribute. */
export function uriNameOf(text: string, element: XmlElementNode): CalculationViewObjectName | undefined {
  const { tagName: kind } = element;
  if (kind !== 'resourceUri' && kind !== 'logicalJoin' && kind !== 'targetVariable' && kind !== 'dimensionUri') return undefined;
  const place = kind === 'logicalJoin' || kind === 'targetVariable' ? attributeTextOf(text, element, URI_ATTRIBUTES[kind]) : xmlTextOf(text, element);
  if (!place?.text) return undefined;
  const { text: written, start, end } = place;
  const name = decodeXmlEntities(written);
  const target = objectOfUri(name);
  return { kind, element, name, ...(target ? { target } : {}), start, end };
}

/** The object name of a calculation view in `element`. */
function objectNameOf(text: string, element: XmlElementNode): CalculationViewObjectName | undefined {
  if (element.tagName === 'columnObject') return columnObjectNameOf(element);
  return element.tagName === 'dimensionUri' ? undefined : uriNameOf(text, element);
}

/** The SQL that `element` holds (§8.6): the query of a snapshot, as an element or an attribute, or the script of a node. */
function sqlTextOf(text: string, element: XmlElementNode): CalculationViewSql | undefined {
  const { tagName, parent } = element;
  const place =
    tagName === 'query'
      ? attributeTextOf(text, element, 'queryString')
      : (tagName === 'queryString' && parent?.tagName === 'query') || (tagName === 'definition' && parent?.tagName === 'calculationView')
        ? xmlTextOf(text, element)
        : undefined;
  return place?.text ? { start: place.start, end: place.end, ...(tagName === 'definition' ? { script: true as const } : {}) } : undefined;
}

/** The children of `elements` with the tag `tagName`. */
const children = (elements: readonly XmlElementNode[], tagName: string): XmlElementNode[] =>
  elements.flatMap((e) => e.children.filter((c) => c.tagName === tagName));

/** The shared dimensions of the star join in a `<logicalModel>` (§12), or of an analytic view in its `<privateMeasureGroup>`. */
export function sharedDimensionsOf(text: string, model: XmlElementNode): CalculationViewSharedDimension[] {
  return children(children([model], 'sharedDimensions'), 'logicalJoin').map((element): CalculationViewSharedDimension => {
    const { name: uri = '', target } = uriNameOf(text, element) ?? {};
    const nameOf = (e: XmlElementNode | undefined): string => (e ? decodeXmlEntities(xmlTextOf(text, e).text) : '');
    const own = children(children([element], 'attributes'), 'attributeRef');
    const theirs = children(children([element], 'associatedAttributeNames'), 'attributeName');
    return {
      element,
      uri,
      ...(target ? { target } : {}),
      joins: Array.from({ length: Math.max(own.length, theirs.length) }, (_, i) => ({
        column: nameOf(own[i]).replace(/^#/, '').replace(LOCAL_COPY, ''),
        dimensionColumn: nameOf(theirs[i]),
        element: own[i] ?? theirs[i],
      })),
      columns: children(children([element], 'associatedAttributeFeatures'), 'attributeReference').flatMap((e) => {
        const name = e.attrMap.get('attributeName')?.value;
        const alias = e.attrMap.get('alias')?.value;
        return name ? [{ name, ...(alias ? { alias } : {}), ...(e.attrMap.get('hidden')?.value === 'true' ? { hidden: true as const } : {}), element: e }] : [];
      }),
    };
  });
}

/** The places of the `<layout>` block, by the namespace and the name of the shape (§10). */
function placesOf(root: XmlElementNode): (namespace: string, name: string) => { place?: CalculationViewPlace } {
  const places = new Map<string, CalculationViewPlace>();
  for (const shape of children(children(children([root], 'layout'), 'shapes'), 'shape')) {
    const corner = children([shape], 'upperLeftCorner')[0]?.attrMap;
    const at = (name: string): number => Number(corner?.get(name)?.value.trim() || NaN);
    const place = { x: at('x'), y: at('y') };
    const key = JSON.stringify([shape.attrMap.get('modelObjectNameSpace')?.value, shape.attrMap.get('modelObjectName')?.value]);
    if (Number.isFinite(place.x) && Number.isFinite(place.y) && !places.has(key)) places.set(key, place);
  }
  return (namespace, name) => {
    const place = places.get(JSON.stringify([namespace, name]));
    return place ? { place } : {};
  };
}

/** Reads the XML `text`. Damaged XML gives what the parser recovers (§8.4). */
export function readCalculationView(text: string): CalculationViewModel {
  const { roots, errors } = parseXmlTree(text);
  const root = roots.find((r) => r.tagName === 'Calculation:scenario' || r.tagName === 'scenario');

  const placeOf = root ? placesOf(root) : () => ({});

  const objectNames: CalculationViewObjectName[] = [];
  const sqlTexts: CalculationViewSql[] = [];
  const dataSources: (CalculationViewDataSource & { readonly objects: CalculationViewObjectName[] })[] = [];
  const nodeElements: XmlElementNode[] = [];
  let model: XmlElementNode | undefined;

  const walk = (element: XmlElementNode, inRoot: boolean, source: CalculationViewObjectName[] | undefined): void => {
    let objects = source;
    const name = objectNameOf(text, element);
    if (name) {
      objectNames.push(name);
      if (name.kind !== 'logicalJoin' && name.kind !== 'targetVariable') objects?.push(name);
    } else if (inRoot) {
      if (element.tagName === 'DataSource' || element.tagName === 'Calculation:DataSource') {
        objects = [];
        const id = idOf(element);
        dataSources.push({ kind: 'dataSource', id, element, objects, ...placeOf('DataSource', id) });
      } else if (element.tagName === 'calculationView') nodeElements.push(element);
      else if (element.tagName === 'logicalModel') model ??= element;
    }
    const sql = sqlTextOf(text, element);
    if (sql) sqlTexts.push(sql);
    for (const child of element.children) walk(child, inRoot, objects);
  };
  for (const r of roots) walk(r, r === root, undefined);

  // the edges need every part with an `id`: the lists are filled after the nodes exist
  const byId = new Map<string, (CalculationViewDataSource | CalculationViewNode)[]>();
  const nodes = nodeElements.map((element) => ({
    kind: 'node' as const,
    id: idOf(element),
    type: element.attrMap.get('xsi:type')?.value ?? '',
    element,
    inputs: [] as CalculationViewInput[],
    ...placeOf('CalculationView', idOf(element)),
  }));
  for (const part of [...dataSources, ...nodes]) {
    if (part.id) byId.set(part.id, [...(byId.get(part.id) ?? []), part]);
  }
  for (const node of nodes) {
    for (const element of node.element.children) {
      if (element.tagName !== 'input') continue;
      const targetId = (element.attrMap.get('node')?.value ?? '').trim().replace(/^#/, '');
      node.inputs.push({ element, targetId, targets: byId.get(targetId) ?? [] });
    }
  }

  const semantics = model && {
    id: idOf(model),
    element: model,
    sharedDimensions: sharedDimensionsOf(text, model),
    ...placeOf('MeasureGroup', 'Output'),
  };
  const output = semantics?.id ? nodes.find((n) => n.id === semantics.id) : undefined;
  return { errors, roots, ...(root ? { root } : {}), dataSources, nodes, ...(semantics ? { semantics } : {}), ...(output ? { output } : {}), objectNames, sqlTexts };
}
