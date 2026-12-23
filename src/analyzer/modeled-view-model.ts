/**
 * The tables, joined attribute views and object names of an attribute view (`.attributeview`) or analytic view
 * (`.analyticview`) `[XSC]`, read once for the workspace index and the references
 * (docs/specs/artifacts/xsc-modeled-views.md §2.3). Pure TypeScript, no VS Code dependency.
 */
import { columnObjectNameOf, sharedDimensionsOf, uriNameOf, type CalculationViewObjectName, type CalculationViewSharedDimension } from './calculationview-model';
import { parseXmlTree, type XmlElementNode } from './xml-parser';

export interface ModeledViewModel {
  /** `<Dimension:dimension>` or `<Cube:cube>`, as the language says. The parts below are empty or absent without it. */
  readonly root?: XmlElementNode;
  /** The element that holds the columns and the data foundation: the root, in an analytic view `<privateMeasureGroup>`. */
  readonly body?: XmlElementNode;
  /** The tables of the data foundation: one per `<tableProxy>`, so a table with two aliases is there twice. */
  readonly tables: readonly CalculationViewObjectName[];
  /** The attribute views that an analytic view joins to its fact data. */
  readonly sharedDimensions: readonly CalculationViewSharedDimension[];
  /** Every object name of the file, in file order. */
  readonly objectNames: readonly CalculationViewObjectName[];
}

/** The languages of this model, and the root element of each. */
const ROOTS: Readonly<Record<string, string>> = { attributeview: 'Dimension:dimension', analyticview: 'Cube:cube' };

export const isModeledViewLanguage = (language: string): boolean => Object.hasOwn(ROOTS, language);

/** The elements that name a table by `schemaName` and `columnObjectName`. */
const TABLE_ELEMENTS: ReadonlySet<string> = new Set(['table', 'leftTable', 'rightTable', 'keyMapping', 'measureMapping']);

/** The children of `elements` with the tag `tagName`. */
const children = (elements: readonly XmlElementNode[], tagName: string): XmlElementNode[] => elements.flatMap((e) => e.children.filter((c) => c.tagName === tagName));

function objectNameOf(text: string, element: XmlElementNode): CalculationViewObjectName | undefined {
  if (TABLE_ELEMENTS.has(element.tagName)) return columnObjectNameOf(element);
  return uriNameOf(text, element);
}

/** Reads the XML `text` of a file of `language`. Damaged XML gives what the parser recovers. */
export function readModeledView(text: string, language: string): ModeledViewModel {
  const { roots } = parseXmlTree(text);
  const tag = ROOTS[language];
  const root = roots.find((r) => r.tagName === tag || r.tagName === tag?.slice(tag.indexOf(':') + 1));
  const body = root && (language === 'analyticview' ? children([root], 'privateMeasureGroup')[0] : root);

  const objectNames: CalculationViewObjectName[] = [];
  const walk = (element: XmlElementNode): void => {
    const name = objectNameOf(text, element);
    if (name) objectNames.push(name);
    element.children.forEach(walk);
  };
  roots.forEach(walk);

  const proxies = body ? children(children(children([body], 'privateDataFoundation'), 'tableProxies'), 'tableProxy') : [];
  return {
    ...(root ? { root } : {}),
    ...(body ? { body } : {}),
    tables: children(proxies, 'table').flatMap((t) => columnObjectNameOf(t) ?? []),
    sharedDimensions: body && language === 'analyticview' ? sharedDimensionsOf(text, body) : [],
    objectNames,
  };
}
