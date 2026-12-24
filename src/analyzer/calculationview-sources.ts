/**
 * The columns that a calculation view (`.calculationview` `[XSC]`, `.hdbcalculationview` `[XSA]` `[HDI]` `[CLOUD]`) reads
 * from its data sources, against the workspace schema index: `HANA-LINT-108`, and the lookup that the graph marks
 * columns by (docs/specs/artifacts/calculationview-schema.md §5.1). Pure TypeScript, no VS Code dependency.
 */
import { readCalculationViewColumns, type CalculationViewColumn, type CalculationViewRead } from './calculationview-columns';
import { readCalculationView, type CalculationViewDataSource, type CalculationViewModel } from './calculationview-model';
import { sourceOf } from './schema-calculationview';
import { fullNameOf, nearest, NOT_READ, splitFullName, type IndexedObject, type ObjectReference, type SchemaIndex } from './schema-index';
import { closeName } from './tabledata';
import { rootOf } from './tabledata-source';
import type { AnalyzerDiagnostic, CodeFixSuggestion } from './types';
import type { XmlElementNode } from './xml-parser';

/** The object of a data source whose columns are certain. */
export interface CertainSource {
  /** As messages name it: `Table "app::ORDERS"`. */
  readonly shown: string;
  readonly columns: ReadonlySet<string>;
}

/** The object of a data source; `undefined` when it or its columns are not certain. */
export type CertainSourceReader = (dataSource: CalculationViewDataSource) => CertainSource | undefined;

/** `Table "app::ORDERS" has no column "NOTE"`. */
export const noColumn = ({ shown }: CertainSource, name: string): string => `${shown} has no column "${name}"`;

/** The synonyms that a reference may pass, as in the index (workspace-index.md §3.3). */
const MAX_SYNONYMS = 4;
const KIND_WORDS: Partial<Record<IndexedObject['kind'], string>> = { table: 'Table', view: 'View', function: 'Table function' };

/** The objects that `ref` may stand for in a file of `at`, after synonyms; `undefined` when one of them is not certain. */
function objectsOf(index: SchemaIndex, ref: ObjectReference, at: { readonly file: string; readonly root: string }): readonly IndexedObject[] | undefined {
  const out = new Set<IndexedObject>();
  const add = (reference: ObjectReference | undefined, synonyms: number): boolean => {
    const found = reference ? nearest(index.lookup(reference).filter((o) => !NOT_READ.has(o.kind)), at) : [];
    return (
      found.length > 0 &&
      found.every((o) => {
        if (o.certain === false) return false;
        if (o.kind === 'synonym') return synonyms < MAX_SYNONYMS && add(index.localTarget(o), synonyms + 1);
        out.add(o);
        return true;
      })
    );
  };
  return add(ref, 0) ? [...out] : undefined;
}

/** The names of all columns that `o` certainly has. */
function columnsOf(index: SchemaIndex, o: IndexedObject): ReadonlySet<string> | undefined {
  const result = index.resultOf(o);
  return result?.complete && !result.revisable ? new Set(result.columns.map((c) => c.name)) : undefined;
}

const sameNames = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((name) => b.has(name));

/** Reads the objects of the data sources of `view` from `index`; none in damaged XML. `file`: the key of the view in the index. */
export function certainSources(view: CalculationViewModel, index: SchemaIndex | undefined, file = ''): CertainSourceReader {
  if (!index || view.errors.length > 0) return () => undefined;
  const at = { file, root: rootOf(index, file) ?? '' };
  const read = (dataSource: CalculationViewDataSource): CertainSource | undefined => {
    const ref = sourceOf(dataSource)?.target;
    const objects = ref && objectsOf(index, ref, at);
    if (!objects) return undefined;
    const columns = objects.map((o) => columnsOf(index, o));
    const [first] = columns;
    if (!first || !columns.every((c) => c && sameNames(c, first))) return undefined;
    const [o] = objects;
    return { shown: `${KIND_WORDS[o.kind]} "${fullNameOf(o, index.namespaceOf(o))}"`, columns: first };
  };
  const known = new Map<CalculationViewDataSource, CertainSource | undefined>();
  return (dataSource) => {
    if (!known.has(dataSource)) known.set(dataSource, read(dataSource));
    return known.get(dataSource);
  };
}

/** The names that a calculation view reads from the index: the last part of the name of each data source. */
export function calculationViewNames(text: string): ReadonlySet<string> {
  return new Set(
    readCalculationView(text).dataSources.flatMap((dataSource) => {
      const target = sourceOf(dataSource)?.target;
      if (!target) return [];
      // `<package>/<view>` in `_SYS_BIC`
      return [target.name.includes('::') ? splitFullName(target.name).name : target.name.slice(target.name.indexOf('/') + 1)];
    })
  );
}

// ---- HANA-LINT-108 (§5.1) ------------------------------------------------------------------------------------------

export const attributeText = (value: string): string => `"${value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')}"`;

/** The mapping that gives the column `target` of a node the column `source` of its input. */
export const mappingText = (target: string, source: string): string =>
  `<mapping xsi:type="Calculation:AttributeMapping" target=${attributeText(target)} source=${attributeText(source)}/>`;

/** The edit that gives the column `target` a mapping from `source` in its input, on a line of its own where the input has lines. */
export const addMapping = (text: string, input: XmlElementNode, target: string, source: string): CodeFixSuggestion['edits'][number] => addMappings(text, input, [mappingText(target, source)]);

/** The edit that adds `mappings` to the input, each on a line of its own where the input has lines. */
export function addMappings(text: string, input: XmlElementNode, mappings: readonly string[]): CodeFixSuggestion['edits'][number] {
  if (!input.selfClosing) {
    const [before] = /^\s*/.exec(text.slice(input.openTagEnd))!;
    const [first] = input.children;
    // in front of the first mapping, with the space that this one has
    return first && input.openTagEnd + before.length === first.start
      ? { start: first.start, end: first.start, newText: mappings.map((m) => `${m}${before}`).join('') }
      : { start: input.openTagEnd, end: input.openTagEnd, newText: mappings.join('') };
  }
  const slash = text.lastIndexOf('/', input.end);
  const [lineBreak] = /\r?\n[ \t]*$/.exec(text.slice(0, input.start)) ?? [''];
  const start = text.slice(0, slash).trimEnd().length;
  return { start, end: input.end, newText: `>${mappings.map((m) => `${lineBreak && `${lineBreak}  `}${m}`).join('')}${lineBreak}</input>` };
}

type SourceRead = Extract<CalculationViewRead, { kind: 'source' }>;

/** `HANA-LINT-108` at the place that names the column of the read `read` of `column`. */
function missingColumn(text: string, { node, name }: CalculationViewColumn, read: SourceRead, source: CertainSource): AnalyzerDiagnostic {
  const { element } = read;
  // a mapping of a node, one of the semantics node, or the column itself
  const written = element.attrMap.get(element.tagName === 'mapping' ? 'source' : 'columnName');
  const span = written ?? element.attrMap.get('id')!;
  const close = closeName(read.name, [...source.columns]);
  const fixes: CodeFixSuggestion[] = [];
  if (close && written) {
    fixes.push({ title: `Change to "${close}"`, kind: 'quickfix', isPreferred: true, edits: [{ start: span.valueStart, end: span.valueEnd, newText: attributeText(close) }] });
  } else if (close && node) {
    // other columns read this one by its name, so it keeps it
    fixes.push({ title: `Map "${name}" to "${close}"`, kind: 'quickfix', isPreferred: true, edits: [addMapping(text, node.inputs[0].element, name, close)] });
  }
  return {
    ruleId: 'HANA-LINT-108',
    category: 'calculationview',
    severity: 'error',
    message: `${noColumn(source, read.name)}.${close ? ` Did you mean "${close}"?` : ''}`,
    start: span.valueStart,
    end: span.valueEnd,
    fixes,
  };
}

/** The columns that a node or the semantics node of `view` reads from a data source and that its object does not have. */
export function analyzeSourceColumns(text: string, view: CalculationViewModel, index: SchemaIndex | undefined, file: string | undefined): AnalyzerDiagnostic[] {
  const sources = certainSources(view, index, file);
  // most files have no object of the index: their columns need no reading
  if (!view.dataSources.some((d) => sources(d))) return [];
  const { nodes, output } = readCalculationViewColumns(text, view);
  const out = new Map<XmlElementNode, AnalyzerDiagnostic>();
  for (const column of [...[...nodes.values()].flat(), ...output]) {
    for (const read of column.reads) {
      const source = read.kind === 'source' ? sources(read.dataSource) : undefined;
      if (read.kind !== 'source' || !source || source.columns.has(read.name) || out.has(read.element)) continue;
      out.set(read.element, missingColumn(text, column, read, source));
    }
  }
  return [...out.values()].sort((a, b) => a.start - b.start);
}
