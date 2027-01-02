/**
 * The database objects one design-time file defines, for the workspace schema index
 * (docs/specs/diagnostics/workspace-index.md §2). Pure TypeScript, no VS Code dependency; never throws.
 */
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { parseClassicKv, type KvValueNode } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import { splitMigrationTable } from '../formatter/migration-table';
import type { Token } from '../formatter/tokenizer';
import { indexFrom } from '../formatter/token-search';
import { cdsSelects, cdsViewQuery, type CdsSelect } from './cds-query-shape';
import { cdsSqlType } from './cds-types';
import { findObjectProp, parseJsonAst, type JsonAstNode, type JsonObjectNode } from './json-parser';
import { LIBRARY_MEMBER_STARTERS, PARAM_MODES } from './keyword-sets';
import { queryKey, type QueryShape, type SelectShape } from './query-columns';
import { readQuery, withExpressions } from './query-shape';
import { routineUses } from './routine-relations';
import { parseRoutineHeader } from './sql-header';
import { declaredResult, resultOrderOf, type ResultColumns, type SortedResults } from './sql-order-by';
import {
  associationsAt,
  cdsAssociation,
  cdsDefinitionName,
  cdsMixins,
  cdsPath,
  cdsReference,
  cdsSourceReference,
  cdsViewSources,
  constraintFile,
  querySources,
  sqlAssociations,
  type CdsNames,
  type CdsPath,
  type CdsRelation,
} from './schema-relations';
import { calculationView } from './schema-calculationview';
import { cdsComment, cdsViewComments, commentAt, commentField, commentText, withComment } from './schema-comments';
import { modeledView } from './schema-modeled-view';
import { readScript, type ScriptComment, type ScriptDefinition } from './schema-script';
import { sortedResultsOf } from './sqlscript';
import { findBodyEnd } from './sqlscript-symbols';
import { HDI_CONFIG_LANGUAGE, isHdiConfigPath } from './hdi-config';
import { DATA_FILE_LANGUAGE, dataFileFacts, isDataFilePath } from './tabledata-source';
import {
  baseNameOf,
  fullNameOf,
  normalizeNamePart,
  quoteNamePart,
  splitFullName,
  type CdsAssociationReference,
  type FileSchemaContent,
  type IndexedCdsType,
  type IndexedColumn,
  type IndexedMember,
  type IndexedVariable,
  type IndexedObject,
  type IndexedObjectKind,
  type IndexedParameter,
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
  namedTableType,
  readName,
  splitTop,
  tokText,
  up,
  type NameRead,
} from './schema-tokens';
import { applyTableChange } from './table-changes';
import { elementColumns, elementList, isFlexible, keyList } from './table-elements';

/** The languages whose files the index reads (§2). */
export const INDEX_LANGUAGES: readonly string[] = [
  'hanasql',
  'hdbtable',
  'hdbmigrationtable',
  'hdbdropcreatetable',
  'hdbvirtualtable',
  'hdbview',
  'hdbprojectionview',
  'hdbprojectionviewconfig',
  'calculationview',
  'hdbcalculationview',
  'attributeview',
  'analyticview',
  'hdbtabletype',
  'hdbstructure',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbsequence',
  'hdbcds',
  'hdbdd',
  'hdbsynonym',
  'hdbsynonymconfig',
  'hdbconstraint',
  'hdbindex',
];

/** The language that the index reads a file as by its name alone, whatever its VS Code language (§2.13, §2.15). */
export const indexedByName = (path: string): string | undefined =>
  isDataFilePath(path) ? DATA_FILE_LANGUAGE : isHdiConfigPath(path) ? HDI_CONFIG_LANGUAGE : undefined;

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
      case 'hanasql':
        return script(input.text, base);
      case 'hdbmigrationtable':
        return ddlObject(currentVersion(input.text), base, 'table');
      case 'hdbdropcreatetable':
        return ddlObject(input.text.replace(LEADING_DROP, (drop) => ' '.repeat(drop.length)), base, 'table');
      case 'hdbvirtualtable':
        return ddlObject(input.text, base, 'table');
      case 'hdbprojectionview':
        return ddlObject(input.text, base, 'view');
      case 'calculationview':
      case 'hdbcalculationview': {
        const view = calculationView(input.text, base);
        return view ? { objects: [view] } : EMPTY;
      }
      case 'attributeview':
      case 'analyticview': {
        const view = modeledView(input.text, base);
        return view ? { objects: [view] } : EMPTY;
      }
      case 'hdbsequence':
        return isKeyValueArtifact(input.languageId, input.text) ? classicSequence(input.text, base) : sequence(input.text, base);
      case 'hdbtable':
        return isKeyValueArtifact(input.languageId, input.text) ? classicTable(input.text, base, 'table') : ddlObject(input.text, base, 'table');
      case 'hdbstructure':
        return classicTable(input.text, base, 'tableType');
      case 'hdbview':
        return isKeyValueArtifact(input.languageId, input.text) ? classicView(input.text, base) : ddlObject(input.text, base, 'view');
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
      case 'hdbprojectionviewconfig':
        return synonymConfigurations(input.text, base);
      case 'hdbconstraint': {
        const relation = constraintFile(codeTokens(input.text));
        return relation ? { objects: [], relations: [{ ...relation, ...base }] } : EMPTY;
      }
      case 'hdbindex':
        return uniqueIndex(codeTokens(input.text), base);
      case DATA_FILE_LANGUAGE:
        return { objects: [], dataFile: { file: base.file, root: base.root, path: base.path, ...dataFileFacts(input.text) } };
      case HDI_CONFIG_LANGUAGE:
        return isHdiConfigPath(base.path) ? { objects: [], hdiConfig: { file: base.file, root: base.root, path: base.path, text: input.text } } : EMPTY;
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

/** The unique index of an `.hdbindex` (§2.9): `UNIQUE [<index type>] INDEX <name> ON <table> (<columns>)`. */
function uniqueIndex(code: readonly Token[], { file, root }: Base): FileSchemaContent {
  const at = up(code[0]) === 'CREATE' ? 1 : 0;
  if (up(code[at]) !== 'UNIQUE') return EMPTY;
  // `BTREE`, `CPBTREE`, `INVERTED HASH | VALUE | INDIVIDUAL`
  const index = code.findIndex((t, k) => k > at && k <= at + 3 && up(t) === 'INDEX');
  const name = index >= 0 ? readName(code, index + 1) : null;
  const table = name && up(code[name.next]) === 'ON' ? readName(code, name.next + 1) : null;
  const columns = table && code[table.next]?.text === '(' ? keyList(code, table.next) : null;
  if (!table || !columns) return EMPTY;
  return { objects: [], uniqueKeys: [{ table: { ...(table.schema !== undefined ? { schema: table.schema } : {}), name: table.full }, columns, file, root }] };
}

interface QueryColumns {
  readonly columns: IndexedColumn[];
  readonly complete: boolean;
}

/** The named items of the select list that gives a query its column names: that of its first `SELECT` (§2.1). */
function declaredColumns(query: QueryShape): QueryColumns {
  let first: SelectShape | QueryShape = query;
  while (!('items' in first)) first = first.branches[0];
  const columns: IndexedColumn[] = [];
  if (first.document) return { columns: [], complete: false };
  let complete = true;
  for (const item of first.items) {
    if (item.kind === 'star' || item.name === undefined) complete = false;
    else {
      const at = item.start !== undefined ? { nameStart: item.start, nameEnd: item.end } : {};
      columns.push({ name: item.name, type: '', key: false, notNull: false, ...at });
    }
  }
  return { columns, complete };
}

/** The `DROP TABLE ...;` that a `.hdbdropcreatetable` may start with. */
const LEADING_DROP = /^\s*DROP\b[^;]*;/i;

/** A `.hdbmigrationtable` with white space in place of everything but the definition after `== version` (§2.1). */
export function currentVersion(text: string): string {
  const current = splitMigrationTable(text).find((s) => s.marker?.kind === 'version');
  return current ? ' '.repeat(current.bodyStart) + text.slice(current.bodyStart, current.bodyEnd) : '';
}

/** The object that the name `name` and the statement `code` around it define, without its columns. */
function objectHead(code: readonly Token[], name: NameRead, base: Base, kind: IndexedObjectKind): IndexedObject {
  const semi = indexFrom(code, name.next, (t) => t.text === ';');
  return {
    ...base,
    kind,
    ...splitFullName(name.full),
    schema: name.schema ?? null,
    start: code[0].start,
    end: (semi >= 0 ? code[semi] : code[code.length - 1]).end,
    nameStart: name.start,
    nameEnd: name.end,
  };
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
  // `TABLE IF NOT EXISTS <name>`
  const name = readName(code, up(code[nounIdx + 1]) === 'IF' ? nounIdx + 4 : nounIdx + 1);
  if (!name) return EMPTY;
  const semi = indexFrom(code, name.next, (t) => t.text === ';');
  const stop = semi >= 0 ? semi : code.length;
  let j = name.next;
  const comment = commentAt(code, j, kind === 'view' ? j + 2 : stop, splitFullName(name.full).name);
  const head: IndexedObject = { ...objectHead(code, name, base, kind), ...commentField(comment) };
  if (kind === 'table') {
    if (code[j]?.text !== '(') return { objects: [head] };
    const close = closeOf(code, j);
    const { columns, primaryKey, uniqueKeys, foreignKeys } = elementList(code, j, close);
    const at = associationsAt(code, close + 1, stop);
    const relations = [...foreignKeys, ...(at >= 0 ? sqlAssociations(code, at, name) : [])];
    return {
      objects: [
        {
          ...head,
          columns,
          columnsComplete: close < code.length && !isFlexible(code, close + 1, stop),
          ...(primaryKey ? { primaryKey } : {}),
          ...(uniqueKeys.length > 0 ? { uniqueKeys } : {}),
          ...(relations.length > 0 ? { relations } : {}),
        },
      ],
    };
  }
  if (kind === 'tableType') {
    if (up(code[j]) !== 'AS' || up(code[j + 1]) !== 'TABLE' || code[j + 2]?.text !== '(') return { objects: [head] };
    const close = closeOf(code, j + 2);
    const key = findTop(code, close + 1, stop, 'SEARCH');
    const searchKey = key >= 0 && up(code[key + 1]) === 'KEY' ? { searchKey: true as const } : {};
    return { objects: [{ ...head, columns: elementColumns(code, j + 2, close), columnsComplete: close < code.length, ...searchKey }] };
  }
  // view: an explicit column list, or the select list
  let listed: IndexedColumn[] | undefined;
  if (up(code[j]) === 'COMMENT') j += 2;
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
  const read = as >= 0 ? readQuery(code, as + 1, at >= 0 ? at : stop) : null;
  const query = read && withExpressions(read, code);
  const columns = listed ? { columns: listed, complete: true } : query ? declaredColumns(query) : null;
  return {
    objects: [{ ...head, ...(columns ? { columns: columns.columns, columnsComplete: columns.complete } : {}), ...(query ? { query } : {}), ...sorted }],
  };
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

/** The strings of the array `v`; none when `v` is no array or an item is no string. */
function kvStrings(v: KvValueNode | undefined): string[] {
  const items = v?.kind === 'array' ? v.items.map((i) => kvString(i.value)) : [];
  return items.every((s): s is string => !!s) ? items : [];
}

/** A Classic `.hdbtable` or `.hdbstructure`, named by its file (§2.2, §2.5). */
function classicTable(text: string, base: Base, kind: 'table' | 'tableType'): FileSchemaContent {
  const a = kvAssignments(text);
  const cols = a.get('table.columns');
  const pk = a.get('table.primarykey.pkcolumns');
  const keys = new Set(pk?.kind === 'array' ? pk.items.map((i) => kvString(i.value)).filter((s): s is string => !!s) : []);
  const columns: IndexedColumn[] = [];
  const uniqueKeys: string[][] = [];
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
      const comment = commentText(kvString(f.get('comment')), name);
      columns.push({ name, type: `${sqlType}${args}`, key, notNull: key || kvString(f.get('nullable')) === 'false', ...commentField(comment) });
      if (kvString(f.get('unique')) === 'true') uniqueKeys.push([name]);
    }
  }
  const indexes = a.get('table.indexes');
  for (const item of indexes?.kind === 'array' ? indexes.items : []) {
    const f = kvFields(item.value);
    const names = kvString(f.get('unique')) === 'true' ? kvStrings(f.get('indexcolumns')) : [];
    if (names.length > 0) uniqueKeys.push(names);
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
        ...commentField(commentText(kvString(a.get('table.description')), baseNameOf(base.path))),
        // a column list that is being typed may miss columns
        ...(cols ? { columns, columnsComplete: cols.kind === 'array' && !cols.unclosed && columns.length === cols.items.length } : {}),
        ...(kind === 'table' && keys.size > 0 ? { primaryKey: [...keys] } : {}),
        ...(kind === 'table' && uniqueKeys.length > 0 ? { uniqueKeys } : {}),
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
  // the offsets of a name in the string value are not those of the file
  const read = query ? readQuery(code, 0) : null;
  const shape = read ? (JSON.parse(queryKey(withExpressions(read, code))) as QueryShape) : null;
  const columns = shape ? declaredColumns(shape) : null;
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
        ...(shape ? { query: shape } : {}),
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

// ---- sequences (§2.12) ---------------------------------------------------------------------------------------------

/** `[CREATE] SEQUENCE <name> ...` `[XSA]` `[HDI]` `[CLOUD]`. */
function sequence(text: string, base: Base): FileSchemaContent {
  const code = codeTokens(text);
  const at = up(code[0]) === 'CREATE' ? 1 : 0;
  const name = up(code[at]) === 'SEQUENCE' ? readName(code, at + 1) : null;
  return name ? { objects: [objectHead(code, name, base, 'sequence')] } : EMPTY;
}

/** A Classic `.hdbsequence` `[XSC]`, named by its file (§2.5). */
function classicSequence(text: string, base: Base): FileSchemaContent {
  const a = kvAssignments(text);
  if (a.size === 0) return EMPTY;
  const schema = kvString(a.get('schema')) ?? null;
  return { objects: [{ ...base, kind: 'sequence', namespace: null, name: baseNameOf(base.path), schema, start: 0, end: text.length, nameStart: 0, nameEnd: 0 }] };
}

// ---- scripts (§2.10) -----------------------------------------------------------------------------------------------

/** `CREATE [OR REPLACE] [PUBLIC] SYNONYM <name> FOR [[<database>.]<schema>.]<object>`. */
function ddlSynonym(text: string, base: Base): FileSchemaContent {
  const code = codeTokens(text);
  const name = readName(code, code.findIndex((t) => up(t) === 'SYNONYM') + 1);
  const target = name && up(code[name.next]) === 'FOR' ? readName(code, name.next + 1) : null;
  if (!name || !target) return EMPTY;
  // three name parts: the first names another database, or a remote source
  const database = target.next - name.next - 1 === 5 ? { database: normalizeNamePart(code[name.next + 1].text) } : {};
  const written = { object: target.full, ...(target.schema !== undefined ? { schema: target.schema } : {}), ...database };
  return { objects: [{ ...objectHead(code, name, base, 'synonym'), target: written }] };
}

/** The object of one statement of a script, read as the artifact of its kind. */
function createdObject(text: string, base: Base, kind: IndexedObjectKind): FileSchemaContent {
  switch (kind) {
    case 'table':
    case 'view':
    case 'tableType':
      return ddlObject(text, base, kind);
    case 'synonym':
      return ddlSynonym(text, base);
    case 'sequence':
      return sequence(text, base);
    default:
      return routine(text, base);
  }
}

const OFFSETS: ReadonlySet<string> = new Set(['start', 'end', 'nameStart', 'nameEnd']);

/** `value`, read from a part of a text that starts at `by`, with its offsets in the whole text. */
function shifted<T>(value: T, by: number): T {
  if (Array.isArray(value)) return value.map((v) => shifted(v, by)) as T;
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, typeof v === 'number' && OFFSETS.has(k) ? v + by : shifted(v, by)])) as T;
}

/** The object that the definition `d` of the script `text` creates, before the later statements change it. */
export function scriptObject(text: string, d: ScriptDefinition, base: Pick<IndexedObject, 'file' | 'root' | 'path' | 'language'>): IndexedObject | undefined {
  const [read] = createdObject(text.slice(d.start, d.end), base, d.kind).objects;
  if (!read) return undefined;
  const o = shifted(read, d.start);
  const target = o.target && o.target.schema === undefined && d.targetSchema !== undefined ? { target: { ...o.target, schema: d.targetSchema } } : {};
  return { ...o, schema: o.schema ?? d.schema ?? null, ...target, ...(d.certain ? {} : { certain: false as const }) };
}

/** The table or view `o` after the `COMMENT ON` statements `comments` (§2.17). */
function commented(o: IndexedObject, comments: readonly ScriptComment[]): IndexedObject {
  if (comments.length === 0) return o;
  // the last statement counts
  const texts = new Map(comments.map((c) => [c.column, c.text]));
  const { comment, columns, columnComments, ...rest } = o;
  const byName = new Map(columnComments);
  if (o.kind === 'view') {
    for (const [column, text] of texts) {
      if (column !== undefined && text === undefined) byName.delete(column);
      else if (column !== undefined) byName.set(column, text!);
    }
  }
  return {
    ...rest,
    ...commentField(texts.has(undefined) ? texts.get(undefined) : comment),
    ...(columns ? { columns: o.kind === 'table' ? columns.map((c) => (texts.has(c.name) ? withComment(c, texts.get(c.name)) : c)) : columns } : {}),
    ...(byName.size > 0 ? { columnComments: byName } : {}),
  };
}

/** The objects that the top-level statements of an `.sql` script create, and the names that they change. */
function script(text: string, base: Base): FileSchemaContent {
  const reading = readScript(text);
  const changed = [...reading.changed];
  const objects = reading.definitions.flatMap((d): IndexedObject[] => {
    let object = scriptObject(text, d, base);
    if (!object) return [];
    // the changes of later statements of the script, with offsets in the whole text (§2.10)
    const comments = d.comments ?? [];
    const changes = d.changes ?? [];
    let done = 0;
    for (; done < changes.length; done++) {
      object = commented(object, comments.filter((c) => c.after === done));
      const next = applyTableChange(object, changes[done]);
      if (!next) {
        changed.push(fullNameOf(object));
        break;
      }
      object = next;
    }
    // a change that does not fit the table ends the list, but not the comments after it
    return [commented(object, comments.filter((c) => c.after >= done))];
  });
  const comments = reading.comments.map(({ object, column, text }) => ({ object, ...(column !== undefined ? { column } : {}), text: text!, root: base.root }));
  return {
    objects,
    ...(changed.length > 0 ? { changed: [...new Set(changed)] } : {}),
    ...(reading.keyed.length > 0 ? { keyed: reading.keyed } : {}),
    ...(comments.length > 0 ? { comments } : {}),
  };
}

// ---- routines and libraries (§2.3) ---------------------------------------------------------------------------------

/**
 * The parameters of the list `(` `open` ... `)` `close`. `complete` is `false` when an item does not read as
 * `[IN | OUT | INOUT] <name> <type> [DEFAULT <value>]`, a name is given twice, the list has `##` conditional
 * compilation, or the list is not closed. `types`: the table types and tables that the types name (§2.14).
 */
function parameters(code: readonly Token[], open: number, close: number): { list: IndexedParameter[]; complete: boolean; types: (readonly Token[])[] } {
  const out: IndexedParameter[] = [];
  const types: (readonly Token[])[] = [];
  if (open < 0) return { list: out, complete: true, types };
  if (close <= open || close >= code.length) return { list: out, complete: false, types };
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
    const type = namedTableType(code, k + 1);
    if (type) types.push(type);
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
  return { list: out, complete, types };
}

interface RoutineRead {
  readonly kind: 'procedure' | 'function' | 'library';
  readonly name: NameRead;
  readonly parameters: IndexedParameter[];
  readonly parametersComplete: boolean;
  readonly returns?: string;
  readonly returnTableType?: ObjectReference;
  readonly columns?: IndexedColumn[];
  /** The table types and tables that the parameters and the returned table name (§2.14). */
  readonly types: readonly (readonly Token[])[];
  /** The first token of the SQLScript body, with the declarations before its `BEGIN`; `-1` without one. */
  readonly bodyIdx: number;
  readonly beginIdx: number;
}

function readRoutine(code: readonly Token[], i: number, inLibrary: boolean): RoutineRead | null {
  const h = parseRoutineHeader(code, i, { inLibrary });
  if (!h || h.isAlter || h.isManagementForm || (h.kind !== 'procedure' && h.kind !== 'function' && h.kind !== 'library')) return null;
  const name = readName(code, h.kindIdx + 1);
  if (!name) return null;
  const params = parameters(code, h.paramOpenIdx, h.paramCloseIdx);
  // `CREATE VIRTUAL FUNCTION f AT <remote function>`: the parameters are the remote function's (§2.3)
  const complete = params.complete && !(h.isVirtual && h.paramOpenIdx < 0);
  const returned = h.kind === 'function' && h.returnKind === 'table' ? namedTableType(code, h.returnsIdx + 1) : null;
  const types = returned ? [...params.types, returned] : params.types;
  const isSql = !h.language || h.language === 'SQLSCRIPT' || h.language === 'SQL';
  const bodyIdx = isSql && h.beginIdx >= 0 ? (h.declarations[0]?.startIdx ?? h.beginIdx) : -1;
  const base = { kind: h.kind, name, parameters: params.list, parametersComplete: complete, types, bodyIdx, beginIdx: h.beginIdx };
  if (h.kind !== 'function' || h.returnsIdx < 0) return base;
  if (h.returnKind === 'table' && up(code[h.returnsIdx + 1]) !== 'TABLE') {
    // `RETURNS <table type>` (§2.3): the columns are the table type's
    const type = readName(code, h.returnsIdx + 1);
    const returnTableType = type ? { ...(type.schema !== undefined ? { schema: type.schema } : {}), name: type.full } : undefined;
    return { ...base, returns: 'TABLE', ...(returnTableType ? { returnTableType } : {}) };
  }
  if (h.returnKind === 'table') {
    const open = indexFrom(code, h.returnsIdx + 1, (t) => t.text === '(');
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
  const library = r.kind === 'library' ? readLibrary(code, r.beginIdx, bodyEnd, text, facts) : undefined;
  const own = { ...(r.name.schema !== undefined ? { schema: r.name.schema } : {}), name: r.name.full };
  const { relations, dynamicSql } = routineUses({
    text,
    code,
    types: [...r.types, ...(library?.types ?? [])],
    ...(r.bodyIdx >= 0 ? { body: { start: code[r.bodyIdx].start, end: endTok.end } } : {}),
    ...(library ? { library: { ref: own, members: new Set(library.members.map((m) => m.name)) } } : {}),
  });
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
    ...(library ? { members: library.members, variables: libraryVariables(code, r.beginIdx, bodyEnd) } : {}),
    ...(relations.length > 0 ? { relations } : {}),
    ...(dynamicSql ? { dynamicSql: true as const } : {}),
    start: code[0].start,
    end: endTok.end,
    nameStart: r.name.start,
    nameEnd: r.name.end,
  };
  return { objects: [obj], declaredNamespace: namespace || undefined };
}

/** The members of a library, and the table types and tables that their parameters and returned tables name. */
interface LibraryRead {
  readonly members: IndexedMember[];
  readonly types: (readonly Token[])[];
}

function readLibrary(code: readonly Token[], beginIdx: number, end: number, text: string, facts: SortedResults | undefined): LibraryRead {
  const out: IndexedMember[] = [];
  const types: (readonly Token[])[] = [];
  if (beginIdx < 0) return { members: out, types };
  for (let j = beginIdx + 1; j < end; j++) {
    const prev = code[j - 1];
    if (!LIBRARY_MEMBER_STARTERS.has(up(code[j])) || !(j === beginIdx + 1 || prev.text === ';' || prev.text === ')')) continue;
    const r = readRoutine(code, j, true);
    if (!r || r.kind === 'library') continue;
    types.push(...r.types);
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
  return { members: out, types };
}

/** The `[PUBLIC | PRIVATE] VARIABLE <name> ...` of the library body `[beginIdx, end]` (§2.3); not those in member bodies. */
function libraryVariables(code: readonly Token[], beginIdx: number, end: number): IndexedVariable[] {
  const out: IndexedVariable[] = [];
  if (beginIdx < 0) return out;
  for (let j = beginIdx + 1; j < end; j++) {
    const word = up(code[j]);
    if (word === 'BEGIN') j = findBodyEnd(code, j);
    if (word !== 'VARIABLE' || !isName(code[j + 1])) continue;
    const access = up(code[j - 1]);
    const at = access === 'PUBLIC' || access === 'PRIVATE' ? j - 1 : j;
    if (at !== beginIdx + 1 && code[at - 1].text !== ';') continue;
    const name = code[j + 1];
    out.push({
      name: normalizeNamePart(name.text),
      access: access === 'PUBLIC' || access === 'PRIVATE' ? access : null,
      nameStart: name.start,
      nameEnd: name.end,
    });
  }
  return out;
}

// ---- CDS (§2.4) ----------------------------------------------------------------------------------------------------

/** The type of an element or of a `type` definition: the tokens `[start, end)`. */
interface CdsTypeSpan {
  readonly start: number;
  readonly end: number;
}

/** An element that is a column, or stands for the columns of its type or its foreign key. */
interface CdsElement extends CdsTypeSpan {
  /** Without `sqlType`, `typeRef` and `association`, which need the names of the whole file. */
  readonly column: IndexedColumn;
  /** A managed association, instead of a type. */
  readonly association?: CdsRelation;
  /** The inline structures around the element, with the `.` after each: `s.t.`. */
  readonly within: string;
}

interface CdsBody {
  readonly elements: CdsElement[];
  readonly complete: boolean;
  /** Every element by its path, also the associations, structures and `virtual` elements. */
  readonly names: ReadonlySet<string>;
}

/**
 * The type written from `start` on, up to the first modifier, default or expression of the element, before `limit`
 * (§2.4 columns): its tokens, and its text with inner white space collapsed.
 */
function cdsTypeText(toks: readonly CdsToken[], start: number, limit: number): CdsTypeSpan & { readonly type: string } {
  let end = start;
  for (; end < limit; end++) {
    const w = lower(toks[end]);
    if (toks[end].text === '(' || toks[end].text === '[') {
      end = cdsClose(toks, end);
      continue;
    }
    if (w === 'not' || w === 'null' || w === 'default' || w === 'generated' || toks[end].text === '=') break;
  }
  end = Math.min(end, limit);
  let type = '';
  for (let n = start; n < end; n++) type += (n > start && toks[n].wsBefore ? ' ' : '') + toks[n].text;
  return { start, end, type };
}

/**
 * The elements of the body `{ ... }` of an entity or a structured type: columns (§2.4), and associations, which go to
 * `relations` (§2.8); a managed one also stands for the columns of its foreign key. The elements of an inline
 * structure are columns named `<structure>.<element>`: `within` is the structure around the body, with the `.`,
 * `keys` its `key`, and `names` the set that the paths of the elements go to.
 */
function cdsElements(
  toks: readonly CdsToken[],
  open: number,
  close: number,
  relations: CdsRelation[],
  within = '',
  keys = false,
  names = new Set<string>()
): CdsBody {
  const out: CdsElement[] = [];
  let complete = true;
  let i = open + 1;
  while (i < close) {
    const annotated = i;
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
    if (isCdsName(nameTok) && (toks[k + 1]?.text === ':' || toks[k + 1]?.text === '{')) names.add(within + cdsName(nameTok));
    const comment = commentField(annotated < i && isCdsName(nameTok) ? cdsComment(toks, annotated, cdsName(nameTok)) : undefined);
    if (!skip && isCdsName(nameTok) && toks[k + 1]?.text === ':' && k + 2 < end) {
      const typeStart = k + 2;
      const first = lower(toks[typeStart]);
      if (first === 'association' || first === 'composition') {
        const relation = cdsAssociation(toks, i, typeStart, end, cdsName(nameTok), { key });
        if (relation) relations.push(relation);
        if (!relation) complete = false;
        else if (relation.relation.kind === 'managed-association') {
          const column = { name: within + cdsName(nameTok), type: '', key, notNull: key, ...comment, nameStart: nameTok.start, nameEnd: nameTok.end };
          out.push({ column, association: relation, start: typeStart, end, within });
        }
      } else {
        const { type, ...span } = cdsTypeText(toks, typeStart, end);
        let notNull = key;
        let generated = false;
        for (let n = span.end; n < end; n++) {
          if (lower(toks[n]) === 'not' && lower(toks[n + 1]) === 'null') notNull = true;
          else if (lower(toks[n]) === 'generated' || toks[n].text === '=') generated = true;
        }
        out.push({ column: { name: within + cdsName(nameTok), type, key, notNull, ...(generated ? { generated: true as const } : {}), ...comment, nameStart: nameTok.start, nameEnd: nameTok.end }, ...span, within });
      }
    } else if (!skip && isCdsName(nameTok) && toks[k + 1]?.text === '{') {
      const nested = cdsElements(toks, k + 1, Math.min(cdsClose(toks, k + 1), close), [], `${within}${cdsName(nameTok)}.`, key, names);
      out.push(...nested.elements.map((e) => ({ ...e, column: { ...comment, ...e.column } })));
      if (!nested.complete) complete = false;
    } else if (!skip && k < end) complete = false;
    i = end + 1;
  }
  return { elements: out, complete, names };
}

/** The token ranges of the items in the bracket at `open`, split at each `,` of its own depth. */
function cdsItems(toks: readonly CdsToken[], open: number): [number, number][] {
  const close = cdsClose(toks, open);
  const out: [number, number][] = [];
  let start = open + 1;
  for (let i = start; i <= close; i++) {
    const t = toks[i]?.text;
    if (i < close && (t === '{' || t === '(' || t === '[')) i = cdsClose(toks, i);
    else if (i === close || t === ',') {
      if (i > start) out.push([start, i]);
      start = i + 1;
    }
  }
  return out;
}

/** The value of the field `name` of the annotation value `{ ... }` at `open`: the index of its first token, or `-1`. */
function cdsField(toks: readonly CdsToken[], open: number, name: string): number {
  if (toks[open]?.text !== '{') return -1;
  const item = cdsItems(toks, open).find(([s, e]) => lower(toks[s]) === name && toks[s + 1]?.text === ':' && s + 2 < e);
  return item ? item[0] + 2 : -1;
}

/**
 * The element paths of each unique index that the annotation at `i` declares `[XSC]` (§2.9): `@Catalog.index`, or the
 * `index` of `@Catalog`.
 */
function cdsAnnotatedKeys(toks: readonly CdsToken[], i: number): string[][] {
  const name = toks[i].text.toLowerCase();
  if ((name !== '@catalog.index' && name !== '@catalog') || toks[i + 1]?.text !== ':') return [];
  const list = name === '@catalog' ? cdsField(toks, i + 2, 'index') : i + 2;
  if (toks[list]?.text !== '[') return [];
  return cdsItems(toks, list).flatMap(([entry]) => {
    const elements = cdsField(toks, entry, 'elementnames');
    if (lower(toks[cdsField(toks, entry, 'unique')]) !== 'true' || toks[elements]?.text !== '[') return [];
    const names = cdsItems(toks, elements);
    if (names.length === 0 || names.some(([s, e]) => e !== s + 1 || toks[s].type !== 'string')) return [];
    return [names.map(([s]) => toks[s].text.slice(1, -1).trim())];
  });
}

/** The element paths of each `unique index <name> on (<elements>)` in the technical configuration at `open` (§2.9). */
function cdsConfiguredKeys(toks: readonly CdsToken[], open: number): string[][] {
  const out: string[][] = [];
  const close = cdsClose(toks, open);
  for (let i = open + 1; i < close; i = cdsSkipDefinition(toks, i)) {
    const index = lower(toks[i]) === 'unique' && lower(toks[i + 1]) === 'index' && isCdsName(toks[i + 2]) && lower(toks[i + 3]) === 'on';
    if (!index || toks[i + 4]?.text !== '(') continue;
    const paths = cdsItems(toks, i + 4).map(([s, e]) => {
      const path = cdsPath(toks, s);
      if (!path || path.namespace !== undefined) return undefined;
      const order = lower(toks[path.next]);
      const end = path.next < e && (order === 'asc' || order === 'desc') ? path.next + 1 : path.next;
      return end === e ? path.steps.join('.') : undefined;
    });
    if (paths.length > 0 && paths.every((p): p is string => p !== undefined)) out.push(paths);
  }
  return out;
}

/** The definition that holds a type: where its names are looked up (§2.4 user-defined types). */
interface CdsTypePlace {
  /** The contexts around the definition. */
  readonly scope: readonly string[];
  /** `<namespace>::<path>` of the definition. */
  readonly self: string;
  /** The paths of the elements of the definition. */
  readonly elements: ReadonlySet<string>;
  /** The structures around the element that has the type. */
  readonly within: string;
}

/** The `sqlType` or the `typeRef` of the type `text` at `[start, end)` (§2.4); neither for an unknown type. */
function cdsTypeFields(
  toks: readonly CdsToken[],
  { start, end }: CdsTypeSpan,
  text: string,
  place: CdsTypePlace,
  names: CdsNames
): Pick<IndexedColumn, 'sqlType' | 'typeRef'> {
  const of = lower(toks[start]) === 'type' && lower(toks[start + 1]) === 'of';
  const path = cdsPath(toks, of ? start + 2 : start);
  const whole = path?.next === end;
  // the structures around the element, from the innermost to the definition itself
  const levels = [place.within];
  while (levels[levels.length - 1] !== '') {
    const inner = levels[levels.length - 1];
    levels.push(inner.slice(0, inner.lastIndexOf('.', inner.length - 2) + 1));
  }
  const level = path?.namespace === undefined ? levels.find((l) => path && place.elements.has(l + path.steps[0])) : undefined;
  if (of) {
    if (!path || !whole) return {};
    const name = level !== undefined ? `${place.self}.${level}${path.steps.join('.')}` : cdsDefinitionName(path, place.scope, names);
    return name !== undefined ? { typeRef: { name, of: true } } : {};
  }
  const name = path ? cdsDefinitionName(path, place.scope, names) : undefined;
  const sqlType = cdsSqlType(text, path && path.namespace === undefined && name !== undefined ? new Set([path.steps[0]]) : undefined);
  if (sqlType !== undefined) return { sqlType };
  return whole && name !== undefined && level === undefined ? { typeRef: { name } } : {};
}

/** The foreign key that the managed association `r` declares inside the contexts `scope` (§2.4). */
function cdsAssociationReference({ target, relation }: CdsRelation, scope: readonly string[], names: CdsNames): CdsAssociationReference {
  const { sourceColumns, targetColumns } = relation;
  const elements = targetColumns?.map((path, i) => {
    const as = sourceColumns![i].slice(relation.name!.length + 1);
    return as === path && path.includes('.') ? { path } : { path, as };
  });
  return { target: cdsReference(target, scope, names).name, ...(elements ? { elements } : {}) };
}

/**
 * The entity, view or type that the `extend` at `i` adds columns to (§2.4 extensions): `extend [entity | view | type]
 * <path> with { ... }`. `null` for an extension of something else and for one that adds no column.
 */
function cdsExtension(toks: readonly CdsToken[], i: number): CdsPath | null {
  const kind = isCdsName(toks[i + 2]) && lower(toks[i + 2]) !== 'with' ? lower(toks[i + 1]) : '';
  if (kind !== '' && kind !== 'entity' && kind !== 'view' && kind !== 'type') return null;
  const path = cdsPath(toks, kind ? i + 2 : i + 1);
  if (!path || lower(toks[path.next]) !== 'with' || toks[path.next + 1]?.text !== '{') return null;
  const open = path.next + 1;
  const close = cdsClose(toks, open);
  if (kind === 'view') return close > open + 1 ? path : null;
  const added = cdsElements(toks, open, close, []);
  return added.elements.length > 0 || !added.complete ? path : null;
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

/** Every `select` of the CDS views of `text`, by the offset that the view starts at. */
export function cdsViewSelects(text: string): ReadonlyMap<number, readonly CdsSelect[]> {
  const out = new Map<number, readonly CdsSelect[]>();
  cds(text, { language: 'hdbcds', file: '', root: '', path: '' }, out);
  return out;
}

/** `selects`: gets the queries of each view, by its offset. */
function cds(text: string, base: Base, selects?: Map<number, readonly CdsSelect[]>): FileSchemaContent {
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
  const extended: { path: CdsPath; scope: readonly string[] }[] = [];
  /**
   * What the objects need once the names of the whole file are known, by their index in `objects`: their relations, the
   * contexts around them, and the body of an entity or structured type or the tokens of a view after its name.
   */
  const declared: { relations: readonly CdsRelation[]; scope: readonly string[]; body?: CdsBody; view?: { from: number; to: number } }[] = [];
  const typeDefinitions: {
    name: string;
    scope: readonly string[];
    body: CdsBody | (CdsTypeSpan & { readonly type: string });
    at: Pick<IndexedCdsType, 'start' | 'end' | 'nameStart' | 'nameEnd'>;
  }[] = [];

  const walk = (from: number, to: number, prefix: readonly string[], depth: number): void => {
    let j = from;
    /** `@GenerateTableType : false` before the next definition `[XSC]`. */
    let noTableType = false;
    /** The unique indexes that the annotations before the next definition declare `[XSC]`. */
    let annotatedKeys: string[][] = [];
    /** The first of the annotations before the next definition. */
    let annotated = -1;
    while (j < to) {
      const t = toks[j];
      if (t.type === 'annot') {
        if (annotated < 0) annotated = j;
        if (depth === 0 && t.text === '@Schema' && toks[j + 1]?.text === ':' && toks[j + 2]?.type === 'string') {
          found.schema = toks[j + 2].text.slice(1, -1);
        }
        if (/^@GenerateTableType$/i.test(t.text) && toks[j + 1]?.text === ':') noTableType = lower(toks[j + 2]) === 'false';
        // XS advanced does not support `@Catalog`
        if (base.language === 'hdbdd') annotatedKeys.push(...cdsAnnotatedKeys(toks, j));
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
      const tableType = !noTableType;
      noTableType = false;
      const uniqueKeys = annotatedKeys;
      annotatedKeys = [];
      const annotations = annotated;
      annotated = -1;
      const commentOf = (name: string): { readonly comment?: string } => commentField(annotations >= 0 ? cdsComment(toks, annotations, name) : undefined);
      const nameTok = toks[j + 1];
      if (w === 'context' && isCdsName(nameTok)) {
        const open = indexFrom(toks, j + 1, (x) => x.text === '{');
        if (open < 0) return;
        const close = cdsClose(toks, open);
        definitions.add([...prefix, cdsName(nameTok)].join('.'));
        walk(open + 1, close, [...prefix, cdsName(nameTok)], depth + 1);
        j = close + 1;
        continue;
      }
      if ((w === 'entity' || w === 'view') && isCdsName(nameTok)) {
        let open = indexFrom(toks, j + 1, (x) => x.text === '{' || x.text === ';');
        const relations: CdsRelation[] = [];
        if (w === 'view' && open > 0 && lower(toks[open - 1]) === 'mixin') {
          // `mixin { <associations> } into { <projection> }`
          relations.push(...cdsMixins(toks, open));
          const from = cdsClose(toks, open);
          open = indexFrom(toks, from + 1, (x) => x.text === '{' || x.text === ';');
        }
        if (open < 0 || toks[open].text === ';') {
          j = cdsSkipDefinition(toks, j);
          continue;
        }
        const close = cdsClose(toks, open);
        const full = [...prefix, cdsName(nameTok)].join('.');
        const view = w === 'view';
        definitions.add(full);
        const body = view ? undefined : cdsElements(toks, open, close, relations);
        let next = close + 1;
        if (!view && lower(toks[next]) === 'series' && toks[next + 1]?.text === '(') next = cdsClose(toks, next + 1) + 1;
        if (lower(toks[next]) === 'technical') {
          const tcOpen = indexFrom(toks, next + 1, (x) => x.text === '{');
          if (tcOpen >= 0) {
            uniqueKeys.push(...cdsConfiguredKeys(toks, tcOpen));
            next = cdsClose(toks, tcOpen) + 1;
          }
        }
        const tail = next;
        next = view ? cdsSkipDefinition(toks, next) : toks[next]?.text === ';' ? next + 1 : next;
        const query = view ? cdsViewQuery(toks, j + 2, next, new Set(relations.map((r) => r.relation.name ?? '')), (path) => ({ name: path.written })) : null;
        const cols = view ? (query ? declaredColumns(query) : { columns: [], complete: false }) : { columns: [], complete: body!.complete };
        const order = view ? cdsViewOrder(toks, tail, next, cols.columns) : undefined;
        const columnComments = view ? cdsViewComments(toks, j + 2, next, cols.columns) : undefined;
        if (view) relations.unshift(...cdsViewSources(toks, j + 2, next));
        declared.push({ relations, scope: prefix, ...(body ? { body } : { view: { from: j + 2, to: next } }) });
        objects.push({
          ...base,
          kind: view ? 'view' : 'table',
          namespace,
          name: full,
          schema: null,
          ...commentOf(cdsName(nameTok)),
          ...(columnComments?.size ? { columnComments } : {}),
          columns: cols.columns,
          columnsComplete: cols.complete,
          ...(view ? {} : { columnsOrdered: false as const }),
          ...(!view && uniqueKeys.length > 0 ? { uniqueKeys } : {}),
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
      const nameAt = w === 'type' ? j + 1 : w === 'table' && lower(nameTok) === 'type' ? j + 2 : -1;
      const typeName = toks[nameAt];
      if (isCdsName(typeName)) {
        const name = [...prefix, cdsName(typeName)].join('.');
        definitions.add(name);
        if (toks[nameAt + 1]?.text === '{') {
          const close = cdsClose(toks, nameAt + 1);
          const body = cdsElements(toks, nameAt + 1, close, []);
          const next = toks[close + 1]?.text === ';' ? close + 2 : close + 1;
          const end = toks[Math.min(next, toks.length) - 1].end;
          typeDefinitions.push({ name, scope: prefix, body, at: { start: t.start, end, nameStart: typeName.start, nameEnd: typeName.end } });
          // `[XSC]` a table type by default, `[XSA]` `[HDI]` only for `table type`; none without elements
          if ((w === 'table' || (base.language === 'hdbdd' && tableType)) && (body.elements.length > 0 || !body.complete)) {
            declared.push({ relations: [], scope: prefix, body });
            objects.push({
              ...base,
              kind: 'tableType',
              namespace,
              name,
              schema: null,
              ...commentOf(cdsName(typeName)),
              columns: [],
              columnsComplete: body.complete,
              start: t.start,
              end,
              nameStart: typeName.start,
              nameEnd: typeName.end,
            });
          }
          j = next;
          continue;
        }
        const limit = cdsSkipDefinition(toks, j);
        if (toks[nameAt + 1]?.text === ':') {
          const at = { start: t.start, end: toks[Math.min(limit, toks.length) - 1].end, nameStart: typeName.start, nameEnd: typeName.end };
          typeDefinitions.push({ name, scope: prefix, body: cdsTypeText(toks, nameAt + 2, toks[limit - 1]?.text === ';' ? limit - 1 : limit), at });
        }
      }
      j = cdsSkipDefinition(toks, j);
      if (toks[j]?.text === '}') j++;
    }
  };
  walk(i, toks.length, [], 0);
  const { schema } = found;
  const names: CdsNames = { namespace, schema, definitions, objects: new Set(objects.filter((o) => o.kind !== 'tableType').map((o) => o.name)), usings };
  const placeOf = (name: string, scope: readonly string[], elements: ReadonlySet<string>, within = ''): CdsTypePlace => ({
    scope,
    self: namespace ? `${namespace}::${name}` : name,
    elements,
    within,
  });
  const columnsOf = (body: CdsBody, name: string, scope: readonly string[]): IndexedColumn[] =>
    body.elements.map((e) => ({
      ...e.column,
      ...(e.association
        ? { association: cdsAssociationReference(e.association, scope, names) }
        : cdsTypeFields(toks, e, e.column.type, placeOf(name, scope, body.names, e.within), names)),
    }));
  const complete = objects.map((o, n) => {
    const relations = declared[n].relations.map(({ target, relation }) => ({
      ...relation,
      target: cdsReference(target, declared[n].scope, names),
      written: target.written,
    }));
    const { body, view, scope } = declared[n];
    const columns = body ? { columns: columnsOf(body, o.name, scope) } : {};
    const mixins = new Set(declared[n].relations.filter((r) => r.relation.kind !== 'view-source').map((r) => r.relation.name ?? ''));
    const query = view ? cdsViewQuery(toks, view.from, view.to, mixins, (path) => cdsSourceReference(path, scope, names)) : null;
    if (view) selects?.set(o.start, cdsSelects(toks, view.from, view.to, (path) => cdsSourceReference(path, scope, names)));
    return { ...o, schema, ...columns, ...(query ? { query } : {}), ...(relations.length > 0 ? { relations } : {}) };
  });
  const types = typeDefinitions.map(({ name, scope, body, at }): IndexedCdsType => {
    const head = { namespace, name, file: base.file, root: base.root, ...at };
    if ('elements' in body) return { ...head, columns: columnsOf(body, name, scope), columnsComplete: body.complete };
    const fields = cdsTypeFields(toks, body, body.type, placeOf(name, scope, new Set()), names);
    return { ...head, derived: { name: '', type: body.type, key: false, notNull: false, ...fields } };
  });
  const extensions = extended.map((e) => cdsReference(e.path, e.scope, names));
  return {
    objects: complete,
    ...(extensions.length > 0 ? { extensions } : {}),
    ...(types.length > 0 ? { types } : {}),
    declaredNamespace: namespace || undefined,
  };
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
  const remote = jsonString(node, 'remote');
  return {
    object,
    ...(schema !== undefined ? { schema } : {}),
    ...(database !== undefined ? { database } : {}),
    ...(logicalSchema !== undefined ? { logicalSchema } : {}),
    ...(remote !== undefined ? { remote } : {}),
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
