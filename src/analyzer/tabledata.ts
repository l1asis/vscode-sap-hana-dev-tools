/**
 * Table data checks of `.hdbtabledata` files against the workspace index `[XSA]` `[HDI]` `[CLOUD]`
 * (docs/specs/diagnostics/tabledata-rules.md): `HANA-LINT-501` – `HANA-LINT-507`.
 */
import {
  buildJsonInsertPropertyEdit,
  findObjectProp,
  parseJsonAst,
  type JsonArrayNode,
  type JsonAstNode,
  type JsonObjectNode,
  type JsonObjectProperty,
  type JsonPrimitiveNode,
} from './json-parser';
import { fullNameOf, normalizeNamePart, splitFullName, type IndexedDataFile, type IndexedObject, type SchemaIndex } from './schema-index';
import { csvFields, findDataFile, parentOf, rootOf, type CsvDialect } from './tabledata-source';
import { namePartDistance } from './typo';
import type { AnalyzerContext, AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

// ---- reading the imports (§2.1) -------------------------------------------------------------------------------------

type StringNode = JsonPrimitiveNode & { readonly kind: 'string'; readonly value: string };
type NumberNode = JsonPrimitiveNode & { readonly kind: 'number'; readonly value: number };

const isString = (n: JsonAstNode | undefined): n is StringNode => n?.kind === 'string';
const isNumber = (n: JsonAstNode | undefined): n is NumberNode => n?.kind === 'number';
const isObject = (n: JsonAstNode | undefined): n is JsonObjectNode => n?.kind === 'object';
const isArray = (n: JsonAstNode | undefined): n is JsonArrayNode => n?.kind === 'array';

const prop = (obj: JsonObjectNode | undefined, key: string): JsonObjectProperty | undefined => (obj ? findObjectProp(obj, key) : undefined);
const value = (obj: JsonObjectNode | undefined, key: string): JsonAstNode | undefined => prop(obj, key)?.value;

/** One element of `imports`, as the rules read it. */
export interface TableDataImport {
  readonly node: JsonObjectNode;
  readonly target?: StringNode;
  readonly source?: JsonObjectProperty & { readonly value: JsonObjectNode };
  /** `CSV`, `PROPERTIES`, or `undefined` for another data type. */
  readonly dataType?: 'CSV' | 'PROPERTIES';
  readonly fileName?: StringNode;
  readonly hasHeader: boolean;
  readonly hasHeaderEntry?: JsonObjectProperty;
  readonly dialect: CsvDialect;
  readonly multiKey: boolean;
  readonly mappings?: JsonObjectNode;
  readonly settings?: JsonObjectProperty & { readonly value: JsonObjectNode };
  readonly importColumns?: JsonArrayNode;
  /** The objects of `include_filter` and `exclude_filter`. */
  readonly filters: readonly JsonObjectNode[];
  readonly collection: boolean;
}

/** The imports of an `.hdbtabledata` text (§2.1); none when its root is no object. */
export function readTableData(text: string): TableDataImport[] {
  const root = parseJsonAst(text) ?? undefined;
  const imports = isObject(root) ? value(root, 'imports') : undefined;
  if (!isArray(imports)) return [];
  return imports.items.filter(isObject).map(readImport);
}

const stringOf = (n: JsonAstNode | undefined): string | undefined => (isString(n) ? n.value : undefined);
const boolOf = (n: JsonAstNode | undefined): boolean | undefined => (n?.kind === 'boolean' ? (n.value as boolean) : undefined);

/** One import object (§2.1). */
export function readImport(node: JsonObjectNode): TableDataImport {
  const sourceProp = prop(node, 'source_data');
  const source = isObject(sourceProp?.value) ? (sourceProp as TableDataImport['source']) : undefined;
  const src = source?.value;
  const rawType = value(src, 'data_type');
  const typeName = rawType === undefined ? 'CSV' : stringOf(rawType)?.toUpperCase();
  const config = value(src, 'type_config');
  const cfg = isObject(config) ? config : undefined;
  const settingsProp = prop(node, 'import_settings');
  const settings = isObject(settingsProp?.value) ? (settingsProp as TableDataImport['settings']) : undefined;
  const importColumns = value(settings?.value, 'import_columns');
  const filters = ['include_filter', 'exclude_filter'].flatMap((key) => {
    const list = value(settings?.value, key);
    return isArray(list) ? list.items.filter(isObject) : [];
  });
  const target = value(node, 'target_table');
  const fileName = value(src, 'file_name');
  const mappings = value(node, 'column_mappings');
  const hasHeaderEntry = prop(src, 'has_header');
  return {
    node,
    ...(isString(target) ? { target } : {}),
    ...(source ? { source } : {}),
    ...(typeName === 'CSV' || typeName === 'PROPERTIES' ? { dataType: typeName } : {}),
    ...(isString(fileName) ? { fileName } : {}),
    hasHeader: boolOf(hasHeaderEntry?.value) === true,
    ...(hasHeaderEntry ? { hasHeaderEntry } : {}),
    dialect: {
      ...(stringOf(value(cfg, 'delimiter')) !== undefined ? { delimiter: stringOf(value(cfg, 'delimiter')) } : {}),
      ...(boolOf(value(cfg, 'do_quote')) !== undefined ? { doQuote: boolOf(value(cfg, 'do_quote')) } : {}),
      ...(stringOf(value(cfg, 'quote_character')) !== undefined ? { quoteCharacter: stringOf(value(cfg, 'quote_character')) } : {}),
      ...(stringOf(value(cfg, 'line_terminator')) !== undefined ? { lineTerminator: stringOf(value(cfg, 'line_terminator')) } : {}),
    },
    multiKey: prop(node, 'multi_key_separator') !== undefined || prop(src, 'multi_key_separator') !== undefined,
    ...(isObject(mappings) ? { mappings } : {}),
    ...(settings ? { settings } : {}),
    ...(isArray(importColumns) ? { importColumns } : {}),
    filters,
    collection: boolOf(value(node, 'is_collection_table')) === true,
  };
}

/** The name that the index announces when it becomes complete or stops being so (workspace-index.md §4.1). */
export const COMPLETENESS_NAME = '*';

/**
 * The names an `.hdbtabledata` text reads from the index (§5): each target after its last `::`, the last path part of
 * each data file, and {@link COMPLETENESS_NAME}.
 */
export function tableDataNames(text: string): ReadonlySet<string> {
  const out = new Set<string>([COMPLETENESS_NAME]);
  for (const imp of readTableData(text)) {
    if (imp.target) out.add(splitFullName(imp.target.value).name);
    if (imp.fileName) out.add(imp.fileName.value.split(/::|[/\\]/).pop() ?? imp.fileName.value);
  }
  return out;
}

// ---- the target table (§2.2) ----------------------------------------------------------------------------------------

/** What `target_table` names. */
export type TargetOf =
  | { readonly kind: 'unknown' }
  | { readonly kind: 'schema'; readonly schema: string }
  | { readonly kind: 'table'; readonly table: IndexedObject }
  | { readonly kind: 'other'; readonly object: IndexedObject };

/** The parts of a value that holds a `"`, read as a SQL reference; `undefined` when it is none. */
function referenceParts(text: string): string[] | undefined {
  const parts: string[] = [];
  let i = 0;
  while (i <= text.length) {
    while (text[i] === ' ' || text[i] === '\t') i++;
    if (text[i] === '"') {
      let j = i + 1;
      for (;;) {
        const close = text.indexOf('"', j);
        if (close < 0) return undefined;
        if (text[close + 1] === '"') j = close + 2;
        else {
          j = close + 1;
          break;
        }
      }
      parts.push(normalizeNamePart(text.slice(i, j)));
      i = j;
    } else {
      const m = /^[^."\s]+/.exec(text.slice(i));
      if (!m) return undefined;
      parts.push(normalizeNamePart(m[0]));
      i += m[0].length;
    }
    while (text[i] === ' ' || text[i] === '\t') i++;
    if (i >= text.length) return parts;
    if (text[i] !== '.') return undefined;
    i++;
  }
  return parts;
}

/** The object that the `target_table` value `name` of the file `from` names (§2.2). */
export function targetOf(index: SchemaIndex, name: string, from: string | undefined): TargetOf {
  if (!name || name.startsWith('#')) return { kind: 'unknown' };
  let ref = name;
  if (name.includes('"')) {
    const parts = referenceParts(name);
    if (!parts || parts.length === 0) return { kind: 'unknown' };
    if (parts.length >= 2) return { kind: 'schema', schema: parts[parts.length - 2] };
    ref = parts[0];
  }
  const found = index.lookup({ name: ref });
  if (found.length === 0) return { kind: 'unknown' };
  const root = from !== undefined ? rootOf(index, from) : undefined;
  const own = root !== undefined ? found.filter((o) => o.root === root) : [];
  const counted = own.length > 0 ? own : found;
  const table = counted.find((o) => o.kind === 'table');
  return table ? { kind: 'table', table } : { kind: 'other', object: counted[0] };
}

// ---- diagnostics ----------------------------------------------------------------------------------------------------

const KIND_WORDS: Readonly<Record<IndexedObject['kind'], string>> = {
  table: 'table',
  view: 'view',
  tableType: 'table type',
  procedure: 'procedure',
  function: 'function',
  library: 'library',
  synonym: 'synonym',
  sequence: 'sequence',
};

function diagnostic(ruleId: string, message: string, span: { start: number; end: number }, fixes: readonly CodeFixSuggestion[] = []): AnalyzerDiagnostic {
  return { ruleId, category: 'lint', severity: ruleId === 'HANA-LINT-502' ? 'warning' : 'error', message, start: span.start, end: span.end, fixes };
}

const replaceFix = (title: string, span: { start: number; end: number }, newText: string, isPreferred = false): CodeFixSuggestion => ({
  title,
  kind: 'quickfix',
  ...(isPreferred ? { isPreferred } : {}),
  edits: [{ start: span.start, end: span.end, newText }],
});

/**
 * The one name of `names` close to `written` (§3.3): the same name in another letter case, or close by the rule of
 * `type-rules.md` §14.3; the nearest of several, none on a tie.
 */
export function closeName(written: string, names: readonly string[]): string | undefined {
  const upper = written.toUpperCase();
  const scored: { name: string; d: number }[] = [];
  for (const name of names) {
    if (name === written) continue;
    const d = name.toUpperCase() === upper ? 0 : namePartDistance(written, name);
    if (d !== undefined) scored.push({ name, d });
  }
  scored.sort((a, b) => a.d - b.d);
  return scored.length > 0 && (scored.length === 1 || scored[1].d > scored[0].d) ? scored[0].name : undefined;
}

/** The text of a data file's path in messages: below the `.hdbtabledata` file's folder, relative to it. */
function shownPath(d: IndexedDataFile, from: string): string {
  const folder = parentOf(from, 1);
  const parts = d.path.split('/');
  for (let n = 1; n < parts.length; n++) if (parentOf(d.file, n) === folder) return parts.slice(-n).join('/');
  return d.path;
}

/** The columns of a data file, and its header (§2.4). */
interface FileShape {
  readonly columns?: number;
  readonly header?: readonly string[];
}

function shapeOf(imp: TableDataImport, file: IndexedDataFile | undefined): FileShape {
  if (imp.dataType === 'PROPERTIES') return imp.multiKey || file?.multiKey ? {} : { columns: 2 };
  if (!file || file.firstLine === undefined) return {};
  const fields = csvFields(file.firstLine, imp.dialect);
  if (!fields) return {};
  return { columns: fields.length, ...(imp.hasHeader ? { header: fields.map((f) => f.trim()) } : {}) };
}

/** `HANA-LINT-507`: `import_settings` and `import_columns` (§3.7). */
function importColumnsPlace(text: string, imp: TableDataImport): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  const settings = imp.settings;
  if (settings && !prop(settings.value, 'import_columns')) {
    out.push(diagnostic('HANA-LINT-507', 'import_settings needs import_columns: the columns of the target table that the import fills.', { start: settings.keyStart, end: settings.keyEnd }));
  }
  const misplaced = prop(imp.node, 'import_columns');
  if (misplaced) {
    const list = text.slice(misplaced.value.start, misplaced.value.end);
    const fixes: CodeFixSuggestion[] = [];
    if (settings && !prop(settings.value, 'import_columns')) {
      fixes.push({ title: 'Move import_columns into import_settings', kind: 'quickfix', isPreferred: true, edits: [removeEntry(imp.node, misplaced), buildJsonInsertPropertyEdit(text, settings.value, 'import_columns', list)] });
    } else if (!prop(imp.node, 'import_settings')) {
      fixes.push(replaceFix('Put import_columns into import_settings', { start: misplaced.entryStart, end: misplaced.entryEnd }, `"import_settings": { "import_columns": ${list} }`, true));
    }
    out.push(diagnostic('HANA-LINT-507', 'import_columns belongs inside import_settings.', { start: misplaced.keyStart, end: misplaced.keyEnd }, fixes));
  }
  return out;
}

/** The edit that removes the entry `p` of `obj` with the comma that separates it. */
function removeEntry(obj: JsonObjectNode, p: JsonObjectProperty): TextEditSpan {
  const at = obj.properties.indexOf(p);
  const next = obj.properties[at + 1];
  if (next) return { start: p.entryStart, end: next.entryStart, newText: '' };
  const prev = obj.properties[at - 1];
  return { start: prev ? prev.entryEnd : p.entryStart, end: p.entryEnd, newText: '' };
}

/** `HANA-LINT-501` (§3.1). */
function targetFinding(index: SchemaIndex, imp: TableDataImport, target: TargetOf): AnalyzerDiagnostic | undefined {
  const node = imp.target!;
  const name = node.value;
  if (target.kind === 'schema') {
    return diagnostic('HANA-LINT-501', `Table data goes into a table of its own container: "${name}" names the schema "${target.schema}".`, node);
  }
  if (target.kind !== 'other') return undefined;
  const o = target.object;
  if (o.kind !== 'synonym') {
    return diagnostic('HANA-LINT-501', `"${name}" is a ${KIND_WORDS[o.kind]}, not a table. Table data goes into a table of the container.`, node);
  }
  const resolved = index.follow(o);
  const reached = resolved.complete && resolved.object !== o ? resolved.object : undefined;
  if (!reached) return diagnostic('HANA-LINT-501', `"${name}" is a synonym. Table data needs the table of the container itself.`, node);
  const full = fullNameOf(reached, index.namespaceOf(reached));
  const fixes = reached.kind === 'table' && reached.schema === null ? [replaceFix(`Use the table "${full}"`, node, JSON.stringify(full), true)] : [];
  return diagnostic('HANA-LINT-501', `"${name}" is a synonym of "${full}". Table data needs the table of the container itself.`, node, fixes);
}

/** `HANA-LINT-502` (§3.2). */
function fileFinding(imp: TableDataImport, match: ReturnType<typeof findDataFile>, from: string): AnalyzerDiagnostic | undefined {
  const node = imp.fileName!;
  if (!match.inWorkspace || match.candidates.length > 0) return undefined;
  const at = node.value.lastIndexOf('::');
  const path = at < 0 ? node.value : node.value.slice(at + 2);
  if (match.otherCase.length === 0) {
    return diagnostic('HANA-LINT-502', `No data file "${path}" in the workspace folder. The file must be deployed with the container.`, node);
  }
  const found = match.otherCase[0];
  const fixes: CodeFixSuggestion[] = [];
  if (match.otherCase.length === 1) {
    const depth = path.split('/').filter((p) => p !== '' && p !== '.').length;
    const tail = found.path.split('/').slice(-depth).join('/');
    const fixed = `${at < 0 ? '' : node.value.slice(0, at + 2)}${tail}`;
    fixes.push(replaceFix(`Change to "${tail}"`, node, JSON.stringify(fixed), true));
  }
  return diagnostic('HANA-LINT-502', `No data file "${path}" in the workspace folder; "${shownPath(found, from)}" differs in letter case.`, node, fixes);
}

/** `HANA-LINT-503` for one name (§3.3). */
function columnFinding(name: string, span: { start: number; end: number }, table: IndexedObject, index: SchemaIndex, columns: readonly string[]): AnalyzerDiagnostic | undefined {
  if (columns.includes(name)) return undefined;
  const close = closeName(name, columns);
  const full = fullNameOf(table, index.namespaceOf(table));
  return diagnostic(
    'HANA-LINT-503',
    `Table "${full}" has no column "${name}".${close ? ` Did you mean "${close}"?` : ''}`,
    span,
    close ? [replaceFix(`Change to "${close}"`, span, JSON.stringify(close), true)] : []
  );
}

/** The header names and column numbers of the mappings: entry values and the parameters of function mappings. */
export function mappingSources(mappings: JsonObjectNode): { names: StringNode[]; numbers: NumberNode[] } {
  const names: StringNode[] = [];
  const numbers: NumberNode[] = [];
  for (const p of mappings.properties) {
    const v = p.value;
    if (isString(v)) names.push(v);
    else if (isNumber(v)) numbers.push(v);
    else if (isObject(v)) {
      const params = value(v, 'parameters');
      if (stringOf(value(v, 'type')) === 'function' && isObject(params)) {
        const byName = value(params, 'column_name');
        const byNumber = value(params, 'column_number');
        if (isString(byName)) names.push(byName);
        if (isNumber(byNumber)) numbers.push(byNumber);
      }
    }
  }
  return { names, numbers };
}

/** `HANA-LINT-504` and `505` (§3.4, §3.5). */
function mappingFindings(imp: TableDataImport, shape: FileShape, shown: string | undefined): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  const { names, numbers } = mappingSources(imp.mappings!);
  for (const n of names) {
    if (imp.dataType === 'PROPERTIES') {
      out.push(diagnostic('HANA-LINT-504', `"${n.value}" maps a column by its header name, but a properties file has no header. Map by column number: 1 is the key, 2 the value.`, n));
    } else if (!imp.hasHeader) {
      out.push(diagnostic('HANA-LINT-504', `"${n.value}" maps a column by its header name, but the data file has no header. Set "has_header": true or map by column number.`, n));
    } else if (shape.header && !shape.header.includes(n.value.trim())) {
      const close = closeName(n.value.trim(), shape.header);
      out.push(
        diagnostic(
          'HANA-LINT-504',
          `The header of "${shown}" has no column "${n.value}".${close ? ` Did you mean "${close}"?` : ''}`,
          n,
          close ? [replaceFix(`Change to "${close}"`, n, JSON.stringify(close), true)] : []
        )
      );
    }
  }
  for (const n of numbers) {
    if (n.value < 1 || !Number.isInteger(n.value)) {
      out.push(diagnostic('HANA-LINT-505', 'Column numbers of a data file start at 1.', n));
    } else if (shape.columns !== undefined && shape.columns > 0 && n.value > shape.columns) {
      const file = imp.dataType === 'PROPERTIES' ? (shown ?? imp.fileName?.value ?? 'the properties file') : shown;
      out.push(diagnostic('HANA-LINT-505', `Column ${n.value} is past the last column of "${file}", which has ${shape.columns} ${shape.columns === 1 ? 'column' : 'columns'}.`, n));
    }
  }
  return out;
}

/** `HANA-LINT-506` (§3.6). */
function withoutMappings(imp: TableDataImport, shape: FileShape, table: IndexedObject | undefined, columns: readonly string[] | undefined, index: SchemaIndex): AnalyzerDiagnostic | undefined {
  const source = imp.source!;
  const span = imp.hasHeaderEntry ? { start: imp.hasHeaderEntry.entryStart, end: imp.hasHeaderEntry.entryEnd } : { start: source.keyStart, end: source.keyEnd };
  if (imp.dataType === 'PROPERTIES') return diagnostic('HANA-LINT-506', 'A properties file has no header: add column_mappings.', span);
  if (!imp.hasHeader) {
    return diagnostic('HANA-LINT-506', 'Without column_mappings, the data file needs a header whose names are columns of the table. Set "has_header": true or add column_mappings.', span);
  }
  if (!table || !columns || !shape.header) return undefined;
  const missing = shape.header.filter((h) => !columns.includes(h));
  if (missing.length === 0) return undefined;
  const listed = missing.slice(0, 5).map((m) => `"${m}"`).join(', ');
  const more = missing.length > 5 ? ` and ${missing.length - 5} more` : '';
  const verb = missing.length === 1 ? 'is' : 'are';
  return diagnostic('HANA-LINT-506', `Without column_mappings, every header field must be a column of "${fullNameOf(table, index.namespaceOf(table))}": ${listed}${more} ${verb} not.`, span);
}

/** The rules of tabledata-rules.md on one `.hdbtabledata` document. */
export function analyzeTableData(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  // with the other lint rules (`hanasql.analyze.syntax`)
  if (ctx.options?.syntax === false) return [];
  const imports = readTableData(ctx.text);
  const index = ctx.options?.schemaIndex;
  const from = ctx.options?.schemaIndexFile;
  const out: AnalyzerDiagnostic[] = [];
  for (const imp of imports) {
    out.push(...importColumnsPlace(ctx.text, imp));
    if (!index) continue;
    const target = imp.target ? targetOf(index, imp.target.value, from) : ({ kind: 'unknown' } as const);
    const targetDiag = imp.target ? targetFinding(index, imp, target) : undefined;
    if (targetDiag) out.push(targetDiag);
    if (!imp.dataType) continue;

    const match = imp.fileName && imp.fileName.value && from !== undefined ? findDataFile(index, from, imp.fileName.value) : undefined;
    if (match && index.complete) {
      const missing = fileFinding(imp, match, from!);
      if (missing) out.push(missing);
    }
    if (imp.collection) continue;
    const file = match?.file;
    const shape = shapeOf(imp, file);
    const shown = file && from !== undefined ? shownPath(file, from) : undefined;

    const table = target.kind === 'table' ? target.table : undefined;
    const columns = table && index.knowsEveryColumn(table) ? table.columns!.map((c) => c.name) : undefined;
    if (table && columns) {
      const names: { name: string; span: { start: number; end: number } }[] = [];
      for (const p of imp.mappings?.properties ?? []) names.push({ name: p.key, span: { start: p.keyStart, end: p.keyEnd } });
      for (const item of imp.importColumns?.items ?? []) if (isString(item)) names.push({ name: item.value, span: item });
      for (const f of imp.filters) for (const p of f.properties) names.push({ name: p.key, span: { start: p.keyStart, end: p.keyEnd } });
      for (const { name, span } of names) {
        const d = columnFinding(name, span, table, index, columns);
        if (d) out.push(d);
      }
    }
    if (imp.mappings) out.push(...mappingFindings(imp, shape, shown));
    else if (imp.source && !prop(imp.node, 'column_mappings')) {
      const d = withoutMappings(imp, shape, table, columns, index);
      if (d) out.push(d);
    }
  }
  return out;
}
