/**
 * The database objects one design-time file defines, for the workspace schema index
 * (docs/specs/diagnostics/workspace-index.md §2). Pure TypeScript, no VS Code dependency; never throws.
 */
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { parseClassicKv, type KvValueNode } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { cdsSqlType } from './cds-types';
import { findObjectProp, parseJsonAst, type JsonAstNode, type JsonObjectNode } from './json-parser';
import {
  LIBRARY_MEMBER_STARTERS,
  NON_ALIAS,
  PARAM_MODES,
  SELECT_STOP_CLAUSES,
  TABLE_CONSTRAINT_STARTERS,
} from './keyword-sets';
import { parseRoutineHeader } from './sql-header';
import { declaredResult, resultOrderOf, type ResultColumns, type SortedResults } from './sql-order-by';
import {
  associationsAt,
  cdsAssociation,
  cdsMixins,
  cdsPath,
  cdsReference,
  cdsViewSources,
  columnForeignKey,
  constraintFile,
  constraintForeignKey,
  querySources,
  sqlAssociations,
  type CdsPath,
  type CdsRelation,
} from './schema-relations';
import { sortedResultsOf } from './sqlscript';
import { findBodyEnd } from './sqlscript-symbols';
import {
  baseNameOf,
  normalizeNamePart,
  quoteNamePart,
  splitFullName,
  type FileSchemaContent,
  type IndexedColumn,
  type IndexedMember,
  type IndexedObject,
  type IndexedParameter,
  type IndexedRelation,
  type ObjectReference,
  type ParameterMode,
  type ResultOrder,
  type SynonymConfiguration,
  type SynonymTarget,
} from './schema-index';
import {
  cdsClose,
  cdsName,
  cdsSkipAnnotation,
  cdsSkipDefinition,
  closeOf,
  codeTokens,
  findTop,
  isCdsName,
  isName,
  lower,
  readName,
  splitTop,
  tokText,
  up,
  type NameRead,
} from './schema-tokens';

/** The languages whose files the index reads (§2). */
export const INDEX_LANGUAGES: readonly string[] = [
  'hdbtable',
  'hdbview',
  'hdbtabletype',
  'hdbstructure',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbcds',
  'hdbdd',
  'hdbsynonym',
  'hdbsynonymconfig',
  'hdbconstraint',
];

export interface ExtractInput {
  readonly text: string;
  readonly languageId: string;
  /** The file's URI or another key. */
  readonly file: string;
  /** The workspace folder's URI; `''` outside the workspace. */
  readonly root?: string;
  /** Relative to the workspace folder, `/` separated. */
  readonly path: string;
}

type Base = Pick<IndexedObject, 'file' | 'root' | 'path' | 'language'>;

const EMPTY: FileSchemaContent = { objects: [] };

/** What the file contributes to the index (§2); empty for a file it cannot read. */
export function extractSchemaContent(input: ExtractInput): FileSchemaContent {
  const base: Base = { file: input.file, root: input.root ?? '', path: input.path, language: input.languageId };
  try {
    switch (input.languageId) {
      case 'hdbtable':
        return isKeyValueArtifact(input.text) ? classicTable(input.text, base, 'table') : ddlObject(input.text, base, 'table');
      case 'hdbstructure':
        return classicTable(input.text, base, 'tableType');
      case 'hdbview':
        return isKeyValueArtifact(input.text) ? classicView(input.text, base) : ddlObject(input.text, base, 'view');
      case 'hdbtabletype':
        return ddlObject(input.text, base, 'tableType');
      case 'hdbprocedure':
      case 'hdbfunction':
      case 'hdbtablefunction':
      case 'hdbscalarfunction':
      case 'hdblibrary':
        return routine(input.text, base);
      case 'hdbcds':
      case 'hdbdd':
        return cds(input.text, base);
      case 'hdbsynonym':
        return synonyms(input.text, base);
      case 'hdbsynonymconfig':
        return synonymConfigurations(input.text, base);
      case 'hdbconstraint': {
        const relation = constraintFile(codeTokens(input.text));
        return relation ? { objects: [], relations: [{ ...relation, ...base }] } : EMPTY;
      }
      default:
        return EMPTY;
    }
  } catch {
    return EMPTY;
  }
}

/** The objects alone. */
export function extractSchemaObjects(input: ExtractInput): readonly IndexedObject[] {
  return extractSchemaContent(input).objects;
}

// ---- sorted results (§2.7) ------------------------------------------------------------------------------------------

const HAS_ORDER_BY = /\border\s+by\b/i;

/** The `order` of the view of a DDL `.hdbview` or a Classic `query`, or `undefined` when it does not sort. */
function viewOrder(text: string, viewQuery: boolean, result: ResultColumns): ResultOrder | undefined {
  if (!HAS_ORDER_BY.test(text)) return undefined;
  const query = sortedResultsOf(text, viewQuery).views[0];
  return query ? resultOrderOf(query, result) : undefined;
}

/** A column list that the file writes, by the written text of each column. */
function writtenList(text: string, columns: readonly IndexedColumn[]): ResultColumns {
  const out: string[] = [];
  for (const c of columns) {
    if (c.nameStart === undefined || c.nameEnd === undefined) return { kind: 'unknown' };
    out.push(text.slice(c.nameStart, c.nameEnd));
  }
  return { kind: 'list', columns: out };
}

/** A data type at `i` (`NVARCHAR(10)`, `"ns::TT"`, `s.t`, `INT ARRAY`); returns the index after it. */
function typeEnd(code: readonly Token[], i: number, end: number): number {
  if (!isName(code[i]) || i >= end) return i;
  let j = i + 1;
  while (j + 1 < end && code[j].text === '.' && isName(code[j + 1])) j += 2;
  if (j < end && code[j].text === '(') j = closeOf(code, j) + 1;
  if (j < end && up(code[j]) === 'ARRAY') j++;
  return Math.min(j, end);
}

/** `PRIMARY KEY` (and `NOT NULL`) at depth 0 in `[a, b)`. */
function constraintFlags(code: readonly Token[], a: number, b: number): { key: boolean; notNull: boolean } {
  const pk = findTop(code, a, b, 'PRIMARY');
  const key = pk >= 0 && up(code[pk + 1]) === 'KEY';
  const not = findTop(code, a, b, 'NOT');
  return { key, notNull: key || (not >= 0 && up(code[not + 1]) === 'NULL') };
}

interface ElementList {
  readonly columns: IndexedColumn[];
  /** The columns of the `PRIMARY KEY` constraint of the list, in its order. */
  readonly primaryKey?: readonly string[];
  readonly foreignKeys: readonly IndexedRelation[];
}

/** The columns of a table element list `( ... )` (§2.1). */
const elementColumns = (code: readonly Token[], open: number, close: number): IndexedColumn[] => elementList(code, open, close).columns;

/** The columns, the key and the foreign keys of a table element list `( ... )` (§2.1, §2.8). */
function elementList(code: readonly Token[], open: number, close: number): ElementList {
  const columns: { col: IndexedColumn; key: boolean; notNull: boolean }[] = [];
  const keys = new Set<string>();
  const foreignKeys: IndexedRelation[] = [];
  for (const [s, e] of splitTop(code, open + 1, close)) {
    if (s >= e) continue;
    if (code[s].type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(code[s]))) {
      const fk = constraintForeignKey(code, s, e);
      if (fk) foreignKeys.push(fk);
      const pk = findTop(code, s, e, 'PRIMARY');
      if (pk >= 0 && up(code[pk + 1]) === 'KEY') {
        const listOpen = code.findIndex((t, k) => k > pk + 1 && k < e && t.text === '(');
        if (listOpen > 0) {
          for (const [a, b] of splitTop(code, listOpen + 1, closeOf(code, listOpen))) {
            if (isName(code[a]) && b > a) keys.add(normalizeNamePart(code[a].text));
          }
        }
      }
      continue;
    }
    if (!isName(code[s])) continue;
    const te = typeEnd(code, s + 1, e);
    const flags = constraintFlags(code, te, e);
    const name = normalizeNamePart(code[s].text);
    const fk = columnForeignKey(code, te, e, name);
    if (fk) foreignKeys.push(fk);
    columns.push({
      col: {
        name,
        type: tokText(code, s + 1, te),
        key: false,
        notNull: false,
        nameStart: code[s].start,
        nameEnd: code[s].end,
      },
      ...flags,
    });
  }
  return {
    columns: columns.map(({ col, key, notNull }) => {
      const isKey = key || keys.has(col.name);
      return { ...col, key: isKey, notNull: notNull || isKey };
    }),
    ...(keys.size > 0 ? { primaryKey: [...keys] } : {}),
    foreignKeys,
  };
}

interface QueryColumns {
  readonly columns: IndexedColumn[];
  readonly complete: boolean;
}

/** The named columns of the select list of the query at `i` (§2.1 view columns); `null` when no query starts there. */
function queryColumns(code: readonly Token[], i: number, withOffsets: boolean): QueryColumns | null {
  let j = i;
  if (up(code[j]) === 'WITH') {
    j++;
    while (isName(code[j])) {
      j++;
      if (code[j]?.text === '(') j = closeOf(code, j) + 1;
      if (up(code[j]) !== 'AS' || code[j + 1]?.text !== '(') return null;
      j = closeOf(code, j + 1) + 1;
      if (code[j]?.text !== ',') break;
      j++;
    }
  }
  while (code[j]?.text === '(') j++;
  if (up(code[j]) !== 'SELECT') return null;
  j++;
  if (up(code[j]) === 'DISTINCT' || up(code[j]) === 'ALL') j++;
  if (up(code[j]) === 'TOP') j += 2;
  let k = j;
  let depth = 0;
  /** Open `CASE` expressions at depth 0: their `WHEN`, `THEN`, `ELSE` do not end the list. */
  let cases = 0;
  for (; k < code.length; k++) {
    const t = code[k].text;
    const w = up(code[k]);
    if (t === '(') depth++;
    else if (t === ')') {
      if (depth === 0) break;
      depth--;
    } else if (depth > 0) continue;
    else if (w === 'CASE') cases++;
    else if (w === 'END' && cases > 0) cases--;
    else if (cases === 0 && (t === ';' || SELECT_STOP_CLAUSES.has(w))) break;
  }
  const columns: IndexedColumn[] = [];
  let complete = true;
  const add = (tok: Token): void => {
    columns.push({
      name: normalizeNamePart(tok.text),
      type: '',
      key: false,
      notNull: false,
      ...(withOffsets ? { nameStart: tok.start, nameEnd: tok.end } : {}),
    });
  };
  for (const [s, e] of splitTop(code, j, k)) {
    const last = code[e - 1];
    if (!last || last.text === '*') {
      complete = false;
      continue;
    }
    const plain = (e - s) % 2 === 1 && code.slice(s, e).every((t, n) => (n % 2 === 0 ? isName(t) : t.text === '.'));
    if (e - s >= 2 && up(code[e - 2]) === 'AS' && isName(last)) add(last);
    else if (plain) add(last);
    else if (
      e - s >= 2 &&
      isName(last) &&
      code[e - 2].text !== '.' &&
      !(last.type === 'word' && (RESERVED.has(up(last)) || NON_ALIAS.has(up(last))))
    ) {
      add(last);
    } else complete = false;
  }
  return { columns, complete };
}

/** The object of a DDL `.hdbtable`, `.hdbview` or `.hdbtabletype` (§2.1). */
function ddlObject(text: string, base: Base, kind: 'table' | 'view' | 'tableType'): FileSchemaContent {
  const code = codeTokens(text);
  if (code.length === 0) return EMPTY;
  const noun = kind === 'table' ? 'TABLE' : kind === 'view' ? 'VIEW' : 'TYPE';
  let nounIdx = -1;
  for (let k = 0; k < Math.min(code.length, 8); k++) {
    if (code[k].type !== 'word') break;
    if (up(code[k]) === noun) {
      nounIdx = k;
      break;
    }
  }
  if (nounIdx < 0) return EMPTY;
  const name = readName(code, nounIdx + 1);
  if (!name) return EMPTY;
  const semi = code.findIndex((t, k) => k > name.next && t.text === ';');
  const stop = semi >= 0 ? semi : code.length;
  const last = semi >= 0 ? code[semi] : code[code.length - 1];
  const { namespace, name: object } = splitFullName(name.full);
  const head = {
    ...base,
    kind,
    namespace,
    name: object,
    schema: name.schema ?? null,
    start: code[0].start,
    end: last.end,
    nameStart: name.start,
    nameEnd: name.end,
  };
  let j = name.next;
  if (kind === 'table') {
    if (code[j]?.text !== '(') return { objects: [head] };
    const close = closeOf(code, j);
    const { columns, primaryKey, foreignKeys } = elementList(code, j, close);
    const at = associationsAt(code, close + 1, stop);
    const relations = [...foreignKeys, ...(at >= 0 ? sqlAssociations(code, at, name) : [])];
    return {
      objects: [{ ...head, columns, columnsComplete: true, ...(primaryKey ? { primaryKey } : {}), ...(relations.length > 0 ? { relations } : {}) }],
    };
  }
  if (kind === 'tableType') {
    if (up(code[j]) !== 'AS' || up(code[j + 1]) !== 'TABLE' || code[j + 2]?.text !== '(') return { objects: [head] };
    return { objects: [{ ...head, columns: elementColumns(code, j + 2, closeOf(code, j + 2)), columnsComplete: true }] };
  }
  // view: an explicit column list, or the select list
  let listed: IndexedColumn[] | undefined;
  const hasList = code[j]?.text === '(';
  if (hasList) {
    const close = closeOf(code, j);
    const items = splitTop(code, j + 1, close);
    if (items.every(([s, e]) => e - s === 1 && isName(code[s]))) {
      listed = items.map(([s]) => ({
        name: normalizeNamePart(code[s].text),
        type: '',
        key: false,
        notNull: false,
        nameStart: code[s].start,
        nameEnd: code[s].end,
      }));
    }
    j = close + 1;
  }
  const order = viewOrder(text, false, listed ? writtenList(text, listed) : hasList ? { kind: 'unknown' } : { kind: 'select' });
  const as = findTop(code, j, stop, 'AS');
  const at = as >= 0 ? associationsAt(code, as + 1, stop) : -1;
  const relations = as >= 0 ? [...querySources(code, as + 1, at >= 0 ? at : stop), ...(at >= 0 ? sqlAssociations(code, at, name) : [])] : [];
  const sorted = { ...(order ? { order } : {}), ...(relations.length > 0 ? { relations } : {}) };
  if (listed) return { objects: [{ ...head, columns: listed, columnsComplete: true, ...sorted }] };
  const query = as >= 0 ? queryColumns(code, as + 1, true) : null;
  return { objects: [query ? { ...head, columns: query.columns, columnsComplete: query.complete, ...sorted } : { ...head, ...sorted }] };
}

// ---- Classic key-value artifacts (§2.2) ----------------------------------------------------------------------------

function kvString(v: KvValueNode | undefined): string | undefined {
  if (!v) return undefined;
  if (v.kind === 'string') {
    try {
      return JSON.parse(v.raw) as string;
    } catch {
      return v.raw.slice(1, -1).replace(/\\(.)/g, '$1');
    }
  }
  if (v.kind === 'ident') return v.text;
  if (v.kind === 'number') return v.raw;
  return undefined;
}

function kvAssignments(text: string): Map<string, KvValueNode> {
  const out = new Map<string, KvValueNode>();
  for (const item of parseClassicKv(text).items) {
    if (item.kind === 'assignment' && item.value) out.set(item.keyPath.join('.').toLowerCase(), item.value);
  }
  return out;
}

function kvFields(v: KvValueNode): Map<string, KvValueNode> {
  const out = new Map<string, KvValueNode>();
  if (v.kind !== 'struct') return out;
  for (const m of v.members) if (m.kind === 'field' && m.value) out.set(m.keyPath.join('.').toLowerCase(), m.value);
  return out;
}

/** A Classic `.hdbtable` or `.hdbstructure`, named by its file (§2.2, §2.5). */
function classicTable(text: string, base: Base, kind: 'table' | 'tableType'): FileSchemaContent {
  const a = kvAssignments(text);
  const cols = a.get('table.columns');
  const pk = a.get('table.primarykey.pkcolumns');
  const keys = new Set(pk?.kind === 'array' ? pk.items.map((i) => kvString(i.value)).filter((s): s is string => !!s) : []);
  const columns: IndexedColumn[] = [];
  if (cols?.kind === 'array') {
    for (const item of cols.items) {
      const f = kvFields(item.value);
      const name = kvString(f.get('name'));
      if (!name) continue;
      const sqlType = kvString(f.get('sqltype')) ?? '';
      const length = kvString(f.get('length'));
      const precision = kvString(f.get('precision'));
      const scale = kvString(f.get('scale'));
      const args = length ? `(${length})` : precision ? `(${precision}${scale ? `, ${scale}` : ''})` : '';
      const key = keys.has(name);
      columns.push({ name, type: `${sqlType}${args}`, key, notNull: key || kvString(f.get('nullable')) === 'false' });
    }
  }
  if (!cols && a.size === 0) return EMPTY;
  return {
    objects: [
      {
        ...base,
        kind,
        namespace: null,
        name: baseNameOf(base.path),
        schema: kvString(a.get('table.schemaname')) ?? null,
        ...(cols ? { columns, columnsComplete: true } : {}),
        ...(kind === 'table' && keys.size > 0 ? { primaryKey: [...keys] } : {}),
        start: 0,
        end: text.length,
        nameStart: 0,
        nameEnd: 0,
      },
    ],
  };
}

/** A Classic `.hdbview` (§2.2): `schema` and the columns of `query`. */
function classicView(text: string, base: Base): FileSchemaContent {
  const a = kvAssignments(text);
  if (a.size === 0) return EMPTY;
  const query = kvString(a.get('query'));
  const code = query ? codeTokens(query) : [];
  const columns = query ? queryColumns(code, 0, false) : null;
  // the offsets of a name in the string value are not those of the file
  const relations = querySources(code, 0, code.length, { start: 0, end: text.length });
  const order = query ? viewOrder(query, true, { kind: 'select' }) : undefined;
  return {
    objects: [
      {
        ...base,
        kind: 'view',
        namespace: null,
        name: baseNameOf(base.path),
        schema: kvString(a.get('schema')) ?? null,
        ...(columns ? { columns: columns.columns, columnsComplete: columns.complete } : {}),
        ...(order ? { order } : {}),
        ...(relations.length > 0 ? { relations } : {}),
        start: 0,
        end: text.length,
        nameStart: 0,
        nameEnd: 0,
      },
    ],
  };
}

// ---- routines and libraries (§2.3) ---------------------------------------------------------------------------------

/**
 * The parameters of the list `(` `open` ... `)` `close`. `complete` is `false` when an item does not read as
 * `[IN | OUT | INOUT] <name> <type> [DEFAULT <value>]`, a name is given twice, the list has `##` conditional
 * compilation, or the list is not closed.
 */
function parameters(code: readonly Token[], open: number, close: number): { list: IndexedParameter[]; complete: boolean } {
  const out: IndexedParameter[] = [];
  if (open < 0) return { list: out, complete: true };
  if (close <= open || close >= code.length) return { list: out, complete: false };
  let complete = true;
  for (let i = open + 1; i < close; i++) if (code[i].text.startsWith('##')) complete = false;
  for (const [s, e] of splitTop(code, open + 1, close)) {
    let k = s;
    let mode: ParameterMode = 'IN';
    if (PARAM_MODES.has(up(code[k]))) {
      mode = up(code[k]) as ParameterMode;
      k++;
    }
    if (!isName(code[k]) || k + 1 >= e) {
      complete = false;
      continue;
    }
    const def = findTop(code, k + 1, e, 'DEFAULT');
    const name = normalizeNamePart(code[k].text);
    if (out.some((p) => p.name === name)) complete = false;
    out.push({
      name,
      written: code[k].type === 'qident' ? code[k].text.slice(1, -1) : code[k].text,
      mode,
      type: tokText(code, k + 1, def >= 0 ? def : e),
      hasDefault: def >= 0,
      nameStart: code[k].start,
      nameEnd: code[k].end,
    });
  }
  return { list: out, complete };
}

interface RoutineRead {
  readonly kind: 'procedure' | 'function' | 'library';
  readonly name: NameRead;
  readonly parameters: IndexedParameter[];
  readonly parametersComplete: boolean;
  readonly returns?: string;
  readonly returnTableType?: ObjectReference;
  readonly columns?: IndexedColumn[];
  readonly beginIdx: number;
}

function readRoutine(code: readonly Token[], i: number, inLibrary: boolean): RoutineRead | null {
  const h = parseRoutineHeader(code, i, { inLibrary });
  if (!h || h.isAlter || h.isManagementForm || (h.kind !== 'procedure' && h.kind !== 'function' && h.kind !== 'library')) return null;
  const name = readName(code, h.kindIdx + 1);
  if (!name) return null;
  const params = parameters(code, h.paramOpenIdx, h.paramCloseIdx);
  const base = { kind: h.kind, name, parameters: params.list, parametersComplete: params.complete, beginIdx: h.beginIdx };
  if (h.kind !== 'function' || h.returnsIdx < 0) return base;
  if (h.returnKind === 'table' && up(code[h.returnsIdx + 1]) !== 'TABLE') {
    // `RETURNS <table type>` (§2.3): the columns are the table type's
    const type = readName(code, h.returnsIdx + 1);
    const returnTableType = type ? { ...(type.schema !== undefined ? { schema: type.schema } : {}), name: type.full } : undefined;
    return { ...base, returns: 'TABLE', ...(returnTableType ? { returnTableType } : {}) };
  }
  if (h.returnKind === 'table') {
    const open = code.findIndex((t, k) => k > h.returnsIdx && t.text === '(');
    const columns = open > 0 && open <= h.returnsIdx + 2 ? elementColumns(code, open, closeOf(code, open)) : undefined;
    return { ...base, returns: 'TABLE', columns };
  }
  const stops = [...h.clauses.map((c) => c.tokIdx), h.asIdx, h.beginIdx].filter((k) => k > h.returnsIdx);
  const stop = stops.length ? Math.min(...stops) : code.length;
  return { ...base, returns: tokText(code, h.returnsIdx + 1, stop) };
}

/**
 * The sorted results of a routine whose header ends at `from` and body at `to` (§2.7): the `order` of its `OUT` /
 * `INOUT` parameters and of a table function's result.
 */
function routineOrders(
  r: RoutineRead,
  text: string,
  facts: SortedResults | undefined,
  from: number,
  to: number
): { parameters: IndexedParameter[]; order?: ResultOrder } {
  if (!facts) return { parameters: r.parameters };
  const inRoutine = (s: { start: number }): boolean => s.start >= from && s.start <= to;
  const parameters = r.parameters.map((p) => {
    if (r.kind !== 'procedure' || p.mode === 'IN') return p;
    const out = facts.outputs.find((o) => inRoutine(o) && o.param === p.name);
    return out ? { ...p, order: resultOrderOf(out.query, declaredResult(p.type)) } : p;
  });
  const ret = r.kind === 'function' && r.returns === 'TABLE' ? facts.returns.find(inRoutine) : undefined;
  if (!ret) return { parameters };
  const result: ResultColumns = r.columns
    ? writtenList(text, r.columns)
    : r.returnTableType
      ? { kind: 'type', type: r.returnTableType }
      : { kind: 'unknown' };
  return { parameters, order: resultOrderOf(ret.query, result) };
}

function routine(text: string, base: Base): FileSchemaContent {
  const code = codeTokens(text);
  if (code.length === 0) return EMPTY;
  const r = readRoutine(code, 0, false);
  if (!r) return EMPTY;
  const { namespace, name } = splitFullName(r.name.full);
  const bodyEnd = r.beginIdx >= 0 ? findBodyEnd(code, r.beginIdx) : code.length - 1;
  const endTok = code[Math.min(bodyEnd, code.length - 1)];
  const facts = HAS_ORDER_BY.test(text) ? sortedResultsOf(text) : undefined;
  const { parameters, order } = r.kind === 'library' ? { parameters: r.parameters, order: undefined } : routineOrders(r, text, facts, r.name.end, endTok.end);
  const obj: IndexedObject = {
    ...base,
    kind: r.kind,
    namespace,
    name,
    schema: r.name.schema ?? null,
    parameters,
    ...(r.parametersComplete ? {} : { parametersComplete: false }),
    ...(r.returns !== undefined ? { returns: r.returns } : {}),
    ...(r.returnTableType ? { returnTableType: r.returnTableType } : {}),
    ...(r.columns ? { columns: r.columns, columnsComplete: true } : {}),
    ...(order ? { order } : {}),
    ...(r.kind === 'library' ? { members: libraryMembers(code, r.beginIdx, bodyEnd, text, facts) } : {}),
    start: code[0].start,
    end: endTok.end,
    nameStart: r.name.start,
    nameEnd: r.name.end,
  };
  return { objects: [obj], declaredNamespace: namespace || undefined };
}

function libraryMembers(code: readonly Token[], beginIdx: number, end: number, text: string, facts: SortedResults | undefined): IndexedMember[] {
  const out: IndexedMember[] = [];
  if (beginIdx < 0) return out;
  for (let j = beginIdx + 1; j < end; j++) {
    const prev = code[j - 1];
    if (!LIBRARY_MEMBER_STARTERS.has(up(code[j])) || !(j === beginIdx + 1 || prev.text === ';' || prev.text === ')')) continue;
    const r = readRoutine(code, j, true);
    if (!r || r.kind === 'library') continue;
    const access = up(code[j]) === 'PUBLIC' ? 'PUBLIC' : up(code[j]) === 'PRIVATE' ? 'PRIVATE' : null;
    const memberEnd = r.beginIdx >= 0 ? findBodyEnd(code, r.beginIdx) : j;
    const endTok = code[Math.min(memberEnd, code.length - 1)];
    out.push({
      kind: r.kind,
      name: splitFullName(r.name.full).name,
      access,
      parameters: routineOrders(r, text, facts, r.name.end, endTok.end).parameters,
      ...(r.parametersComplete ? {} : { parametersComplete: false }),
      ...(r.returns !== undefined ? { returns: r.returns } : {}),
      ...(r.returnTableType ? { returnTableType: r.returnTableType } : {}),
      start: code[j].start,
      end: endTok.end,
      nameStart: r.name.start,
      nameEnd: r.name.end,
    });
    j = Math.max(j, memberEnd);
  }
  return out;
}

// ---- CDS (§2.4) ----------------------------------------------------------------------------------------------------

/**
 * The elements of an entity body `{ ... }`: columns (§2.4), and associations, which go to `relations` (§2.8). Not
 * complete with a managed association, whose columns are not listed. The elements of an inline structure are columns
 * named `<structure>.<element>`: `within` is the structure around the body, with the `.`, and `keys` its `key`.
 */
function cdsElements(toks: readonly CdsToken[], open: number, close: number, relations: CdsRelation[], within = '', keys = false): QueryColumns {
  const out: IndexedColumn[] = [];
  let complete = true;
  let i = open + 1;
  while (i < close) {
    while (i < close && toks[i].type === 'annot') i = cdsSkipAnnotation(toks, i);
    let end = i;
    while (end < close && toks[end].text !== ';') {
      if (toks[end].text === '{' || toks[end].text === '(' || toks[end].text === '[') end = cdsClose(toks, end);
      end++;
    }
    let k = i;
    let key = keys;
    // `extend <element>;` in an extension only annotates the element
    let skip = lower(toks[k]) === 'extend' && toks[k + 1]?.text !== ':' && toks[k + 1]?.text !== '{';
    for (;;) {
      const w = lower(toks[k]);
      if (w === 'key') key = true;
      else if (w === 'virtual') skip = true;
      else if (w !== 'masked' && w !== 'element') break;
      k++;
    }
    const nameTok = toks[k];
    if (!skip && isCdsName(nameTok) && toks[k + 1]?.text === ':' && k + 2 < end) {
      const typeStart = k + 2;
      const first = lower(toks[typeStart]);
      if (first === 'association' || first === 'composition') {
        const relation = cdsAssociation(toks, i, typeStart, end, cdsName(nameTok), { key });
        if (relation) relations.push(relation);
        if (relation?.relation.kind !== 'unmanaged-association') complete = false;
      } else {
        let t = typeStart;
        let notNull = false;
        for (; t < end; t++) {
          const w = lower(toks[t]);
          if (toks[t].text === '(' || toks[t].text === '[') {
            t = cdsClose(toks, t);
            continue;
          }
          if (w === 'not' || w === 'null' || w === 'default' || w === 'generated' || toks[t].text === '=') break;
        }
        for (let n = t; n < end; n++) if (lower(toks[n]) === 'not' && lower(toks[n + 1]) === 'null') notNull = true;
        let type = '';
        for (let n = typeStart; n < t; n++) type += (n > typeStart && toks[n].wsBefore ? ' ' : '') + toks[n].text;
        out.push({ name: within + cdsName(nameTok), type, key, notNull: notNull || key, nameStart: nameTok.start, nameEnd: nameTok.end });
      }
    } else if (!skip && isCdsName(nameTok) && toks[k + 1]?.text === '{') {
      const nested = cdsElements(toks, k + 1, Math.min(cdsClose(toks, k + 1), close), [], `${within}${cdsName(nameTok)}.`, key);
      out.push(...nested.columns);
      if (!nested.complete) complete = false;
    } else if (!skip && k < end) complete = false;
    i = end + 1;
  }
  return { columns: out, complete };
}

/**
 * The entity or view that the `extend` at `i` adds columns to (§2.4 extensions): `extend [entity | view] <path> with
 * { ... }`. `null` for an extension of something else and for one that adds no column.
 */
function cdsExtension(toks: readonly CdsToken[], i: number): CdsPath | null {
  const kind = isCdsName(toks[i + 2]) && lower(toks[i + 2]) !== 'with' ? lower(toks[i + 1]) : '';
  if (kind !== '' && kind !== 'entity' && kind !== 'view') return null;
  const path = cdsPath(toks, kind ? i + 2 : i + 1);
  if (!path || lower(toks[path.next]) !== 'with' || toks[path.next + 1]?.text !== '{') return null;
  const open = path.next + 1;
  const close = cdsClose(toks, open);
  if (kind === 'view') return close > open + 1 ? path : null;
  const added = cdsElements(toks, open, close, []);
  return added.columns.length > 0 || !added.complete ? path : null;
}

/**
 * The projection list of a CDS view: `as <alias>`, else the last path step (§2.4 view columns). `associations` are the
 * names that the view's `mixin` declares: an item that publishes one is no column.
 */
function cdsViewColumns(toks: readonly CdsToken[], open: number, close: number, associations: ReadonlySet<string>): QueryColumns {
  const columns: IndexedColumn[] = [];
  let complete = true;
  let depth = 0;
  let start = open + 1;
  const item = (s: number, e: number): void => {
    while (s < e && toks[s].type === 'annot') s = cdsSkipAnnotation(toks, s);
    if (lower(toks[s]) === 'key') s++;
    if (s >= e) return;
    if (isCdsName(toks[s]) && associations.has(cdsName(toks[s])) && (e - s === 1 || lower(toks[s + 1]) === 'as')) return;
    const last = toks[e - 1];
    if (last.text === '*') {
      complete = false;
      return;
    }
    const pick = e - s >= 2 && lower(toks[e - 2]) === 'as' && isCdsName(last) ? last : isCdsName(last) && (e - s === 1 || toks[e - 2].text === '.') ? last : null;
    if (!pick) {
      complete = false;
      return;
    }
    columns.push({ name: cdsName(pick), type: '', key: false, notNull: false, nameStart: pick.start, nameEnd: pick.end });
  };
  for (let i = open + 1; i < close; i++) {
    const t = toks[i].text;
    if (t === '{' || t === '(' || t === '[') depth++;
    else if (t === '}' || t === ')' || t === ']') depth--;
    else if (t === ',' && depth === 0) {
      item(start, i);
      start = i + 1;
    }
  }
  item(start, close);
  return { columns, complete };
}

/**
 * The `order` of a CDS view (§2.7): an `order by` in `[from, to)`, after the projection list, at the view's own
 * bracket depth; `undefined` without one. `items` when each item is a path whose last step names a column of the
 * projection, with optional `asc` / `desc` and `nulls first` / `nulls last`.
 */
function cdsViewOrder(toks: readonly CdsToken[], from: number, to: number, columns: readonly IndexedColumn[]): ResultOrder | undefined {
  let at = -1;
  for (let i = from; i < to; i++) {
    const t = toks[i].text;
    if (t === '{' || t === '(' || t === '[') {
      i = cdsClose(toks, i);
      continue;
    }
    if (lower(toks[i]) === 'order' && lower(toks[i + 1]) === 'by') {
      at = i + 2;
      break;
    }
  }
  if (at < 0) return undefined;
  const groups: CdsToken[][] = [[]];
  for (let i = at; i < to; i++) {
    const t = toks[i];
    const w = lower(t);
    if (t.text === ';' || t.text === '}' || w === 'limit' || w === 'offset') break;
    if (t.text === ',') groups.push([]);
    else groups[groups.length - 1].push(t);
  }
  const parts: string[] = [];
  for (const item of groups) {
    let n = 0;
    while (isCdsName(item[n]) && item[n + 1]?.text === '.' && isCdsName(item[n + 2])) n += 2;
    if (!isCdsName(item[n])) return {};
    const col = cdsName(item[n]);
    if (!columns.some((c) => c.name === col)) return {};
    const mods = item.slice(n + 1);
    const m = mods.map((t) => lower(t));
    let k = 0;
    if (m[k] === 'asc' || m[k] === 'desc') k++;
    if (m[k] === 'nulls' && (m[k + 1] === 'first' || m[k + 1] === 'last')) k += 2;
    if (k !== m.length) return {};
    parts.push([quoteNamePart(col), ...mods.map((t) => t.text)].join(' '));
  }
  return parts.length > 0 ? { items: parts.join(', ') } : {};
}

function cds(text: string, base: Base): FileSchemaContent {
  const toks = cdsTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const objects: IndexedObject[] = [];
  let i = 0;
  let namespace = '';
  if (lower(toks[0]) === 'namespace') {
    let j = 1;
    const parts: string[] = [];
    while (j < toks.length && toks[j].text !== ';') {
      if (toks[j].text !== '.') parts.push(cdsName(toks[j]));
      j++;
    }
    namespace = parts.join('.');
    i = j + 1;
  }
  const found: { schema: string | null } = { schema: null };
  const definitions = new Set<string>();
  const usings = new Map<string, string>();
  /** The names of the file's `type` definitions and contexts: no primitive types (§2.4 SQL types). */
  const typeNames = new Set<string>();
  const extended: { path: CdsPath; scope: readonly string[] }[] = [];
  /** The relations of `objects`, by index, and the contexts around them: their targets may be declared further down. */
  const declared: { relations: readonly CdsRelation[]; scope: readonly string[] }[] = [];

  const walk = (from: number, to: number, prefix: readonly string[], depth: number): void => {
    let j = from;
    while (j < to) {
      const t = toks[j];
      if (t.type === 'annot') {
        if (depth === 0 && t.text === '@Schema' && toks[j + 1]?.text === ':' && toks[j + 2]?.type === 'string') {
          found.schema = toks[j + 2].text.slice(1, -1);
        }
        j = cdsSkipAnnotation(toks, j);
        continue;
      }
      const w = lower(t);
      if (w === 'using') {
        const path = cdsPath(toks, j + 1);
        const as = path && lower(toks[path.next]) === 'as' && isCdsName(toks[path.next + 1]);
        if (path && (as || toks[path.next]?.text === ';')) {
          const name = path.steps.join('.');
          usings.set(as ? cdsName(toks[path.next + 1]) : path.steps[path.steps.length - 1], path.namespace !== undefined ? `${path.namespace}::${name}` : name);
        }
        j = cdsSkipDefinition(toks, j);
        continue;
      }
      // `define view`, `define temporary entity`: the words before the kind change nothing here
      if (t.text === ';' || w === 'define' || w === 'temporary') {
        j++;
        continue;
      }
      const nameTok = toks[j + 1];
      if (w === 'context' && isCdsName(nameTok)) {
        const open = toks.findIndex((x, k) => k > j && x.text === '{');
        if (open < 0) return;
        const close = cdsClose(toks, open);
        definitions.add([...prefix, cdsName(nameTok)].join('.'));
        typeNames.add(cdsName(nameTok));
        walk(open + 1, close, [...prefix, cdsName(nameTok)], depth + 1);
        j = close + 1;
        continue;
      }
      if ((w === 'entity' || w === 'view') && isCdsName(nameTok)) {
        let open = toks.findIndex((x, k) => k > j && (x.text === '{' || x.text === ';'));
        const relations: CdsRelation[] = [];
        if (w === 'view' && open > 0 && lower(toks[open - 1]) === 'mixin') {
          // `mixin { <associations> } into { <projection> }`
          relations.push(...cdsMixins(toks, open));
          const from = cdsClose(toks, open);
          open = toks.findIndex((x, k) => k > from && (x.text === '{' || x.text === ';'));
        }
        if (open < 0 || toks[open].text === ';') {
          j = cdsSkipDefinition(toks, j);
          continue;
        }
        const close = cdsClose(toks, open);
        const full = [...prefix, cdsName(nameTok)].join('.');
        const view = w === 'view';
        definitions.add(full);
        const cols = view
          ? cdsViewColumns(toks, open, close, new Set(relations.map((r) => r.relation.name ?? '')))
          : cdsElements(toks, open, close, relations);
        let next = close + 1;
        if (lower(toks[next]) === 'technical') {
          const tcOpen = toks.findIndex((x, k) => k > next && x.text === '{');
          if (tcOpen >= 0) next = cdsClose(toks, tcOpen) + 1;
        }
        const tail = next;
        next = view ? cdsSkipDefinition(toks, next) : toks[next]?.text === ';' ? next + 1 : next;
        const order = view ? cdsViewOrder(toks, tail, next, cols.columns) : undefined;
        if (view) relations.unshift(...cdsViewSources(toks, j + 2, next));
        declared.push({ relations, scope: prefix });
        objects.push({
          ...base,
          kind: view ? 'view' : 'table',
          namespace,
          name: full,
          schema: null,
          columns: cols.columns,
          columnsComplete: cols.complete,
          ...(order ? { order } : {}),
          start: t.start,
          end: toks[Math.min(next, toks.length) - 1]?.end ?? t.end,
          nameStart: nameTok.start,
          nameEnd: nameTok.end,
        });
        j = next;
        continue;
      }
      const path = w === 'extend' ? cdsExtension(toks, j) : null;
      if (path) extended.push({ path, scope: prefix });
      const typeName = w === 'type' ? nameTok : w === 'table' && lower(nameTok) === 'type' ? toks[j + 2] : undefined;
      if (isCdsName(typeName)) typeNames.add(cdsName(typeName));
      j = cdsSkipDefinition(toks, j);
      if (toks[j]?.text === '}') j++;
    }
  };
  walk(i, toks.length, [], 0);
  const { schema } = found;
  const names = { namespace, schema, definitions, objects: new Set(objects.map((o) => o.name)), usings };
  const declaredNames = new Set([...typeNames, ...usings.keys()]);
  const withSqlType = (c: IndexedColumn): IndexedColumn => {
    const sqlType = cdsSqlType(c.type, declaredNames);
    return sqlType === undefined ? c : { ...c, sqlType };
  };
  const complete = objects.map((o, n) => {
    const relations = declared[n].relations.map(({ target, relation }) => ({
      ...relation,
      target: cdsReference(target, declared[n].scope, names),
      written: target.written,
    }));
    const columns = o.kind === 'table' ? { columns: o.columns?.map(withSqlType) } : {};
    return { ...o, schema, ...columns, ...(relations.length > 0 ? { relations } : {}) };
  });
  const extensions = extended.map((e) => cdsReference(e.path, e.scope, names));
  return { objects: complete, ...(extensions.length > 0 ? { extensions } : {}), declaredNamespace: namespace || undefined };
}

// ---- synonyms (§2.6) -----------------------------------------------------------------------------------------------

function jsonString(obj: JsonObjectNode, key: string): string | undefined {
  const v = findObjectProp(obj, key)?.value;
  return v?.kind === 'string' && typeof v.value === 'string' ? v.value : undefined;
}

function readTarget(node: JsonAstNode | undefined): SynonymTarget | undefined {
  if (node?.kind !== 'object') return undefined;
  const object = jsonString(node, 'object');
  if (!object) return undefined;
  const schema = jsonString(node, 'schema');
  const database = jsonString(node, 'database');
  const logicalSchema = jsonString(node, 'logical_schema');
  return {
    object,
    ...(schema !== undefined ? { schema } : {}),
    ...(database !== undefined ? { database } : {}),
    ...(logicalSchema !== undefined ? { logicalSchema } : {}),
  };
}

function synonyms(text: string, base: Base): FileSchemaContent {
  const ast = parseJsonAst(text);
  if (ast?.kind !== 'object') return EMPTY;
  const objects: IndexedObject[] = [];
  for (const p of ast.properties) {
    if (!p.key) continue;
    const { namespace, name } = splitFullName(p.key);
    const target = p.value.kind === 'object' ? readTarget(findObjectProp(p.value, 'target')?.value) : undefined;
    const schema = p.value.kind === 'object' ? jsonString(p.value, 'schema') : undefined;
    objects.push({
      ...base,
      kind: 'synonym',
      namespace,
      name,
      schema: schema ?? null,
      ...(target ? { target } : {}),
      start: p.entryStart,
      end: p.entryEnd,
      nameStart: p.keyStart,
      nameEnd: p.keyEnd,
    });
  }
  const declared = objects.find((o) => o.namespace)?.namespace ?? undefined;
  return { objects, declaredNamespace: declared || undefined };
}

function synonymConfigurations(text: string, base: Base): FileSchemaContent {
  const ast = parseJsonAst(text);
  if (ast?.kind !== 'object') return EMPTY;
  const configurations: SynonymConfiguration[] = [];
  for (const p of ast.properties) {
    if (!p.key || p.value.kind !== 'object') continue;
    const target = readTarget(findObjectProp(p.value, 'target')?.value);
    if (target) configurations.push({ fullName: p.key, target, file: base.file });
  }
  return { objects: [], configurations };
}
