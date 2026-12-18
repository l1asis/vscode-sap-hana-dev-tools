/**
 * Completion, hover and Go to Definition in `.hdbtabledata` files `[XSA]` `[HDI]` `[CLOUD]`
 * (docs/specs/diagnostics/tabledata-rules.md §4): the target table and its columns, from the workspace index. Pure: no
 * `vscode` import.
 */
import { parseJsonAst, type JsonAstNode } from '../analyzer/json-parser';
import { fullNameOf, type IndexedColumn, type IndexedObject, type SchemaIndex } from '../analyzer/schema-index';
import { readImport, targetOf, type TableDataImport } from '../analyzer/tabledata';
import { rootOf } from '../analyzer/tabledata-source';
import { columnCard, detailOf, nameLocation, objectCard, objectLocations, type WorkspaceLocation } from './workspace-intellisense';

/** A string of the text: `start` at its opening quote, `end` after its closing one, or at the line end when it is open. */
interface StringToken {
  readonly start: number;
  readonly end: number;
  readonly closed: boolean;
  /** The bracket of the innermost object or array around it. */
  readonly container: '{' | '[' | undefined;
  /** The character before it, outside white space and comments. */
  readonly before: string | undefined;
}

/** The string whose text holds `offset` (between its quotes), skipping comments. */
function stringAt(text: string, offset: number): StringToken | undefined {
  const stack: ('{' | '[')[] = [];
  let before: string | undefined;
  let i = 0;
  while (i < text.length && i < offset) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i);
      i = nl < 0 ? text.length : nl;
    } else if (ch === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      i = close < 0 ? text.length : close + 2;
    } else if (ch === '"') {
      const start = i;
      i++;
      while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1;
      const closed = text[i] === '"';
      const end = closed ? i + 1 : i;
      if (offset > start && (closed ? offset < end : offset <= end)) return { start, end, closed, container: stack[stack.length - 1], before };
      i = end;
      before = '"';
    } else {
      if (ch === '{' || ch === '[') stack.push(ch);
      else if (ch === '}' || ch === ']') stack.pop();
      if (!/\s/.test(ch)) before = ch;
      i++;
    }
  }
  return undefined;
}

type Step = string | number;

/** Where a string of the tree is: the key or value at `path`, in the object or array `parent`. */
interface NodeAt {
  readonly role: 'key' | 'value';
  readonly path: readonly Step[];
  readonly parent: JsonAstNode;
}

function nodeAt(node: JsonAstNode, start: number, path: Step[] = []): NodeAt | undefined {
  if (node.kind === 'object') {
    for (const p of node.properties) {
      if (p.keyStart === start) return { role: 'key', path: [...path, p.key], parent: node };
      if (p.value.kind === 'string' && p.value.start === start) return { role: 'value', path: [...path, p.key], parent: node };
      const inner = nodeAt(p.value, start, [...path, p.key]);
      if (inner) return inner;
    }
  } else if (node.kind === 'array') {
    for (let i = 0; i < node.items.length; i++) {
      const item = node.items[i];
      if (item.kind === 'string' && item.start === start) return { role: 'value', path: [...path, i], parent: node };
      const inner = nodeAt(item, start, [...path, i]);
      if (inner) return inner;
    }
  }
  return undefined;
}

/** A place of §4. `others`: the names that the other keys or strings of the same object or list hold. */
export type TableDataPlace =
  | { readonly kind: 'target'; readonly imp: TableDataImport; readonly start: number; readonly end: number; readonly text: string }
  | { readonly kind: 'column'; readonly imp: TableDataImport; readonly start: number; readonly end: number; readonly text: string; readonly others: ReadonlySet<string> };

const FILTERS = new Set(['include_filter', 'exclude_filter']);

/** The place of §4 at `offset`, if any. */
export function tableDataPlaceAt(text: string, offset: number): TableDataPlace | undefined {
  const tok = stringAt(text, offset);
  if (!tok) return undefined;
  // an open string is closed, and a key without its colon and value is no property of the tree yet
  let source = tok.closed ? text : `${text.slice(0, tok.end)}"${text.slice(tok.end)}`;
  const end = tok.closed ? tok.end : tok.end + 1;
  const isKey = tok.container === '{' && (tok.before === '{' || tok.before === ',');
  if (isKey && !source.slice(end).trimStart().startsWith(':')) source = `${source.slice(0, end)}: 0${source.slice(end)}`;
  const root = parseJsonAst(source);
  if (!root) return undefined;
  const at = nodeAt(root, tok.start);
  if (!at || at.path[0] !== 'imports' || typeof at.path[1] !== 'number') return undefined;
  const imports = root.kind === 'object' ? root.properties.find((p) => p.key === 'imports')?.value : undefined;
  const node = imports?.kind === 'array' ? imports.items[at.path[1]] : undefined;
  if (node?.kind !== 'object') return undefined;
  const imp = readImport(node);
  const rest = at.path.slice(2);
  const span = { start: tok.start, end: tok.end, text: text.slice(tok.start + 1, tok.closed ? tok.end - 1 : tok.end) };
  const othersOf = (): Set<string> => {
    const parent = at.parent;
    if (parent.kind === 'object') return new Set(parent.properties.filter((p) => p.keyStart !== tok.start).map((p) => p.key));
    if (parent.kind === 'array') return new Set(parent.items.flatMap((n) => (n.kind === 'string' && n.start !== tok.start ? [n.value as string] : [])));
    return new Set();
  };
  if (at.role === 'value' && rest.length === 1 && rest[0] === 'target_table') return { kind: 'target', imp, ...span };
  const isColumn =
    (at.role === 'key' && rest.length === 2 && rest[0] === 'column_mappings') ||
    (at.role === 'value' && rest.length === 3 && rest[0] === 'import_settings' && rest[1] === 'import_columns') ||
    (at.role === 'key' && rest.length === 4 && rest[0] === 'import_settings' && FILTERS.has(String(rest[1])) && typeof rest[2] === 'number');
  return isColumn ? { kind: 'column', imp, ...span, others: othersOf() } : undefined;
}

/** The object whose columns the place offers: the target table, or what a synonym or view as target stands for. */
function columnsOwner(index: SchemaIndex, imp: TableDataImport, from: string): IndexedObject | undefined {
  if (!imp.target) return undefined;
  const target = targetOf(index, imp.target.value, from);
  if (target.kind === 'table') return target.table;
  if (target.kind !== 'other') return undefined;
  const owner = index.follow(target.object).object;
  return owner.columns ? owner : undefined;
}

/** The object `target_table` names, for hover and definition. */
function namedObject(index: SchemaIndex, imp: TableDataImport, from: string): IndexedObject | undefined {
  const target = imp.target ? targetOf(index, imp.target.value, from) : undefined;
  return target?.kind === 'table' ? target.table : target?.kind === 'other' ? target.object : undefined;
}

export interface TableDataCompletion {
  readonly label: string;
  readonly kind: 'field' | 'table';
  readonly detail: string;
  readonly documentation: string;
  /** Sorts the items of the `.hdbtabledata` file's workspace folder first. */
  readonly sortText: string;
  /** The text between the quotes, which the item replaces. */
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

/** Completion at `offset` of the `.hdbtabledata` file `from` (its index key). */
export function tableDataCompletions(text: string, offset: number, index: SchemaIndex, from: string): TableDataCompletion[] {
  const place = tableDataPlaceAt(text, offset);
  if (!place) return [];
  const replaceStart = place.start + 1;
  const replaceEnd = place.start + 1 + place.text.length;
  if (place.kind === 'target') {
    const root = rootOf(index, from);
    return index.objects().filter((o) => o.kind === 'table').map((o) => ({
      label: fullNameOf(o, index.namespaceOf(o)),
      kind: 'table' as const,
      detail: detailOf(index, o),
      documentation: objectCard(index, o),
      sortText: o.root === root ? '0' : '1',
      replaceStart,
      replaceEnd,
    }));
  }
  const owner = columnsOwner(index, place.imp, from);
  return (owner?.columns ?? [])
    .filter((c) => !place.others.has(c.name))
    .map((c, i) => ({
      label: c.name,
      kind: 'field' as const,
      detail: c.type,
      documentation: columnCard(index, owner!, c),
      sortText: String(i).padStart(5, '0'),
      replaceStart,
      replaceEnd,
    }));
}

/** The column of the place, with the object it belongs to. */
function columnAt(index: SchemaIndex, place: TableDataPlace, from: string): { owner: IndexedObject; column: IndexedColumn } | undefined {
  const owner = columnsOwner(index, place.imp, from);
  const column = owner?.columns?.find((c) => c.name === place.text);
  return owner && column ? { owner, column } : undefined;
}

/** Hover at `offset`: the card of the target or of a column (§4). */
export function tableDataHover(text: string, offset: number, index: SchemaIndex, from: string): { markdown: string; start: number; end: number } | null {
  const place = tableDataPlaceAt(text, offset);
  if (!place) return null;
  if (place.kind === 'target') {
    const o = namedObject(index, place.imp, from);
    return o ? { markdown: objectCard(index, o), start: place.start, end: place.end } : null;
  }
  const hit = columnAt(index, place, from);
  return hit ? { markdown: columnCard(index, hit.owner, hit.column), start: place.start, end: place.end } : null;
}

/** Go to Definition at `offset`: the target's objects, or a column (§4). */
export function tableDataDefinitions(text: string, offset: number, index: SchemaIndex, from: string): WorkspaceLocation[] {
  const place = tableDataPlaceAt(text, offset);
  if (!place) return [];
  if (place.kind === 'target') {
    const o = namedObject(index, place.imp, from);
    if (!o) return [];
    const others = index.lookup({ name: place.imp.target!.value }).filter((x) => x !== o);
    return objectLocations(index, [o, ...others]);
  }
  const hit = columnAt(index, place, from);
  if (!hit) return [];
  const { nameStart, nameEnd } = hit.column;
  return [nameStart !== undefined && nameEnd !== undefined ? { file: hit.owner.file, start: nameStart, end: nameEnd } : nameLocation(hit.owner)];
}
