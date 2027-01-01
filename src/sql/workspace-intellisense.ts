/**
 * Completion, hover, signature help, definition, document symbols and workspace symbols for the database objects of
 * the workspace schema index (docs/specs/diagnostics/workspace-index.md §6). Pure TypeScript, no VS Code dependency.
 */
import { RESERVED } from '../formatter/keywords';
import { tokenize, type Token } from '../formatter/tokenizer';
import { isTableAlias } from '../analyzer/query-shape';
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import { cdsSqlType } from '../analyzer/cds-types';
import type { QueryCte, QuerySource, ResultColumn, ResultColumns, SystemViewReader } from '../analyzer/query-columns';
import {
  fullNameOf,
  MODELED_VIEWS,
  normalizeNamePart,
  quoteNamePart,
  referenceText,
  REPOSITORY_SCHEMA,
  type IndexedColumn,
  type IndexedObject,
  type IndexedObjectKind,
  type IndexedParameter,
  type ObjectReference,
  type ResolvedRelation,
  type SchemaIndex,
} from '../analyzer/schema-index';
import { expressionCalls } from '../analyzer/routine-relations';
import { calleesOf } from '../analyzer/sqlscript-callees';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { TableVariableColumns } from '../analyzer/table-variable-columns';
import {
  columnNamed,
  columnPlaceAt,
  databaseObject,
  followsTarget,
  qualifiedSource,
  readerFor,
  takesSequenceValue,
  unqualifiedColumn,
  visibleSources,
  type VisibleSource,
} from './column-scope';
import { plainText, shortComment, sqlBlock } from './card-text';
import { inputParameterAt, inputParameterBlock, inputParameterHover } from './input-parameters';
import { conditionsBetween, joinAt, relatedObjects, type JoinCondition, type JoinPlace } from './join-conditions';

// ---- tokens --------------------------------------------------------------------------------------------------------

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): t is Token => t?.type === 'word' || t?.type === 'qident';
const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

function codeOf(text: string): Token[] {
  return tokenize(text, { collapseFormatOff: false }).filter(isCode);
}

/** What a position takes (§6.1). */
export type ObjectPosition = 'relation' | 'procedure' | 'library' | 'type';

const RELATION_KINDS: ReadonlySet<IndexedObjectKind> = new Set(['table', 'view', 'synonym', 'function']);
const KINDS: Readonly<Record<ObjectPosition, ReadonlySet<IndexedObjectKind>>> = {
  relation: RELATION_KINDS,
  procedure: new Set(['procedure', 'synonym']),
  library: new Set(['library']),
  type: new Set(['tableType', 'table']),
};

/** `true` for an object of a kind the position takes; table functions only where a relation is read. */
function fits(o: IndexedObject, position: ObjectPosition | null): boolean {
  if (position === null) return true;
  if (!KINDS[position].has(o.kind)) return false;
  return !(position === 'relation' && o.kind === 'function' && o.returns !== 'TABLE');
}

/**
 * The innermost unclosed `(` before `k` is a function call's (`EXTRACT(YEAR FROM d)`): a word before it, and no
 * `SELECT` / `WITH` after it.
 */
function inFunctionCall(code: readonly Token[], k: number): boolean {
  let depth = 0;
  for (let i = k - 1; i >= 0; i--) {
    const t = code[i].text;
    if (t === ')') depth++;
    else if (t === '(') {
      if (depth === 0) {
        const before = code[i - 1];
        const after = up(code[i + 1]);
        if (after === 'SELECT' || after === 'WITH') return false;
        return before?.type === 'word' && up(before) !== 'FROM' && up(before) !== 'JOIN';
      }
      depth--;
    } else if (t === ';') return false;
  }
  return false;
}

/** The words that end a `FROM` list, or start another one. */
const NO_FROM_LIST = /^(?:SELECT|WHERE|GROUP|ORDER|HAVING|SET|VALUES|BEGIN|BY|INTO|LIMIT|RETURNS)$/;

/** For each token of a code token list, whether the last clause word before it at its query level is `FROM`. */
const fromLists = new WeakMap<readonly Token[], Uint8Array>();

function readFromLists(code: readonly Token[]): Uint8Array {
  const out = new Uint8Array(code.length);
  /** The levels around the current one. */
  const outer: number[] = [];
  let inFrom = 0;
  code.forEach((t, k) => {
    out[k] = inFrom;
    if (t.text === '(') {
      outer.push(inFrom);
      inFrom = 0;
    } else if (t.text === ')') inFrom = outer.pop() ?? 0;
    else if (t.text === ';') inFrom = 0;
    else if (t.type === 'word') {
      const w = up(t);
      if (w === 'FROM') inFrom = 1;
      else if (NO_FROM_LIST.test(w)) inFrom = 0;
    }
  });
  return out;
}

/** `,` at `k` separates items of a `FROM` list of the same query level. */
function isFromListComma(code: readonly Token[], k: number): boolean {
  let lists = fromLists.get(code);
  if (!lists) fromLists.set(code, (lists = readFromLists(code)));
  return lists[k] === 1;
}

/** The position a reference starting at code index `k` is in (§6.1), or `null`. */
export function objectPositionAt(code: readonly Token[], k: number): ObjectPosition | null {
  const prev = code[k - 1];
  if (!prev) return null;
  if (prev.text === ',') return isFromListComma(code, k - 1) && !inFunctionCall(code, k - 1) ? 'relation' : null;
  const w = up(prev);
  switch (w) {
    case 'FROM':
    case 'JOIN':
      return inFunctionCall(code, k - 1) ? null : 'relation';
    case 'UPDATE':
    case 'INTO':
    case 'UPSERT':
    case 'TABLE':
      return 'relation';
    case 'CALL':
      return 'procedure';
    case 'USING': {
      const before = code[k - 2];
      return !before || before.text === ';' || up(before) === 'BEGIN' ? 'library' : 'relation';
    }
    case 'LIKE':
      return inFunctionCall(code, k - 1) ? null : 'type';
    default:
      return null;
  }
}

// ---- references ----------------------------------------------------------------------------------------------------

interface RefTokens {
  /** Code index of the first part. */
  readonly first: number;
  readonly parts: readonly Token[];
}

/** The `a.b.c` around the name token at code index `k`. */
function refAround(code: readonly Token[], k: number): RefTokens {
  let first = k;
  while (first >= 2 && code[first - 1].text === '.' && isName(code[first - 2]) && code[first - 1].start === code[first - 2].end) first -= 2;
  let last = k;
  while (isName(code[last + 2]) && code[last + 1]?.text === '.' && code[last + 1].start === code[last].end) last += 2;
  const parts: Token[] = [];
  for (let i = first; i <= last; i += 2) parts.push(code[i]);
  return { first, parts };
}

/** The name around `offset`, which can be that of any object or column. */
export function nameAround(text: string, offset: number): ObjectReference | undefined {
  const code = codeOf(text);
  // after a quoted name, the next token can start at the same place
  const k = code.findIndex((t) => isName(t) && offset >= t.start && offset <= t.end);
  return k < 0 ? undefined : refOf(refAround(code, k).parts);
}

function refOf(parts: readonly Token[]): ObjectReference {
  const norm = parts.map((p) => normalizeNamePart(p.text));
  return { schema: norm.length >= 2 ? norm[norm.length - 2] : undefined, name: norm[norm.length - 1] };
}

/** The statement around `offset`: code tokens between the `;` before and after it. */
function statementAt(code: readonly Token[], offset: number): readonly Token[] {
  let s = 0;
  let e = code.length;
  for (let i = 0; i < code.length; i++) {
    if (code[i].text !== ';') continue;
    if (code[i].end <= offset) s = i + 1;
    else {
      e = i;
      break;
    }
  }
  return code.slice(s, e);
}

/** A table reference. `call`: of a table function. `changed`: the statement changes the table (sql-intellisense.md §7.3). */
interface Relation {
  readonly ref: ObjectReference;
  readonly call: boolean;
  readonly changed: boolean;
  /** An item of a `FROM` clause, or the table of an `INSERT INTO`: what follows the name may be an alias. */
  readonly aliasable: boolean;
  readonly source: QuerySource;
}

/** `true` when the table after the token `k` is one that the statement changes. */
const changesAfter = (stmt: readonly Token[], k: number): boolean =>
  /^(?:UPDATE|INTO|UPSERT|TABLE)$/.test(up(stmt[k])) || (up(stmt[k]) === 'FROM' && /^(?:DELETE|HISTORY)$/.test(up(stmt[k - 1])));

/** Aliases and names of the table references of a statement (§6.3), normalized -> reference. */
function relationsOf(stmt: readonly Token[]): { all: Relation[]; aliases: Map<string, Relation>; names: Map<string, Relation> } {
  const all: Relation[] = [];
  const aliases = new Map<string, Relation>();
  const names = new Map<string, Relation>();
  for (let k = 0; k < stmt.length; k++) {
    if (!isName(stmt[k]) || objectPositionAt(stmt, k) !== 'relation' || stmt[k - 1]?.text === '.') continue;
    const { parts } = refAround(stmt, k);
    const ref = refOf(parts);
    let j = k + parts.length * 2 - 1;
    const call = stmt[j]?.text === '(';
    if (call) {
      let depth = 0;
      for (; j < stmt.length; j++) {
        if (stmt[j].text === '(') depth++;
        else if (stmt[j].text === ')' && --depth === 0) break;
      }
      j++;
    }
    if (up(stmt[j]) === 'AS') j++;
    const alias = isTableAlias(stmt, j) ? stmt[j] : undefined;
    const name = alias ? normalizeNamePart(alias.text) : ref.name;
    const source: QuerySource = { ref, name, ...(alias ? { alias: { start: alias.start, end: alias.end } } : {}), ...(call ? { call } : {}) };
    const relation: Relation = { ref, call, changed: changesAfter(stmt, k - 1), aliasable: /^(?:FROM|JOIN|)$/.test(up(stmt[k - 1])) || (up(stmt[k - 1]) === 'INTO' && up(stmt[k - 2]) === 'INSERT'), source };
    all.push(relation);
    if (alias) aliases.set(name, relation);
    if (!names.has(ref.name)) names.set(ref.name, relation);
    const { name: last } = splitLast(ref.name);
    if (!names.has(last)) names.set(last, relation);
    k = j;
  }
  return { all, aliases, names };
}

const splitLast = (full: string): { name: string } => {
  const sep = full.lastIndexOf('::');
  return { name: sep < 0 ? full : full.slice(sep + 2) };
};

/** What a qualifier stands for anywhere in the statement (§6.3), with its columns. */
function qualifierSource(index: SchemaIndex, stmt: readonly Token[], qualifier: string, systemView: SystemViewReader | undefined): VisibleSource | undefined {
  const { aliases, names } = relationsOf(stmt);
  const relation = aliases.get(qualifier) ?? names.get(qualifier);
  return relation && relationSource(index, relation, systemView);
}

const relationSource = (index: SchemaIndex, { ref, call, changed }: Relation, systemView: SystemViewReader | undefined): VisibleSource | undefined =>
  objectSource(index, ref, call ? undefined : systemView, !changed);

/** What `ref` names, with its columns. */
function objectSource(index: SchemaIndex, ref: ObjectReference, systemView: SystemViewReader | undefined, bare = true): VisibleSource | undefined {
  const named = databaseObject(ref, index, systemView, bare);
  return named && { source: {}, ...named };
}

// ---- table variables (§6.3) -----------------------------------------------------------------------------------------

/** The columns of the SQLScript table variables of `text`, with the objects that the features take for a name (§3.2). */
export function tableVariablesOf(text: string, index: SchemaIndex, systemView: SystemViewReader | undefined): TableVariableColumns {
  const table = sqlScriptSymbolsOf(text);
  return new TableVariableColumns(
    table,
    {
      columns: (ref, source) => databaseObject(ref, index, readerFor(source, systemView))?.result,
      tableType: (ref) => databaseObject(ref, index, undefined)?.result,
    },
    calleesOf(table, { index })
  );
}

/** The index of the first token of the variable that ends at the token `k`: `:lt`, `:"Lt"`, or a bare `lt`. */
const variableStart = (code: readonly Token[], k: number): number => (code[k]?.type === 'qident' && code[k - 1]?.text === ':' && code[k - 1].end === code[k].start ? k - 1 : k);

/** The table variable that the token `k` names, with its columns at `offset`; `undefined` for anything else. */
function variableSource(code: readonly Token[], k: number, variables: TableVariableColumns, offset: number): VisibleSource | undefined {
  const token = code[variableStart(code, k)];
  const symbol = token && variables.symbolAt(token.start);
  const result = symbol && variables.at(symbol, offset);
  if (!result) return undefined;
  return { source: { written: code[k].type === 'var' ? code[k].text : `:${code[k].text}` }, result };
}

// ---- cards (§6.4) --------------------------------------------------------------------------------------------------

const KIND_LABELS: Readonly<Record<IndexedObjectKind, string>> = {
  table: 'table',
  view: 'view',
  tableType: 'table type',
  procedure: 'procedure',
  function: 'function',
  library: 'library',
  synonym: 'synonym',
  sequence: 'sequence',
};

/** The SQL type of a column whose declared type is another one: a CDS type. */
const sqlTypeOf = (c: IndexedColumn): string => (c.sqlType && c.sqlType.toUpperCase() !== c.type.toUpperCase() ? c.sqlType : '');

/** A column as a line of the list in a card. */
export function columnLine(c: IndexedColumn, last: boolean, comment?: string): string {
  const type = c.type ? ` ${c.type}` : '';
  const notNull = c.notNull ? ' NOT NULL' : '';
  // the names of the primitive CDS types say enough in a list, that of a type of the application does not
  const sqlType = cdsSqlType(c.type) === undefined ? sqlTypeOf(c) : '';
  const facts = [c.key ? 'key' : '', sqlType].filter(Boolean).join(', ');
  const notes = [facts, comment === undefined ? '' : shortComment(comment)].filter(Boolean).join(' · ');
  return `  ${quoteNamePart(c.name)}${type}${notNull}${last ? '' : ','}${notes ? `  -- ${notes}` : ''}`;
}

function columnBlock(index: SchemaIndex, o: IndexedObject): string {
  const cols = o.columns ?? [];
  const complete = index.hasAllColumns(o);
  const lines = cols.map((c, i) => columnLine(c, i === cols.length - 1 && complete, index.commentOf(o, c)));
  if (!complete) lines.push('  -- more columns not listed');
  return lines.join('\n');
}

const paramText = (p: IndexedParameter): string => `${p.mode} ${quoteNamePart(p.name)} ${p.type}`.trimEnd();

function routineSignature(name: string, params: readonly IndexedParameter[]): string {
  return `${name}(${params.map(paramText).join(', ')})`;
}

function returnsText(o: { returns?: string; returnTableType?: ObjectReference; columns?: readonly IndexedColumn[] }): string {
  if (o.returnTableType) {
    const { schema, name } = o.returnTableType;
    return ` RETURNS ${schema !== undefined ? `${quoteNamePart(schema)}.` : ''}${quoteNamePart(name)}`;
  }
  if (o.returns === 'TABLE' && o.columns) return `\nRETURNS TABLE (\n${o.columns.map((c, i) => columnLine(c, i === o.columns!.length - 1)).join('\n')}\n)`;
  return o.returns ? ` RETURNS ${o.returns}` : '';
}

function codeOfObject(index: SchemaIndex, o: IndexedObject): string {
  const ref = referenceText(index, o);
  switch (o.kind) {
    case 'table':
      return o.columns ? `TABLE ${ref} (\n${columnBlock(index, o)}\n)` : `TABLE ${ref}`;
    case 'view':
      return o.columns ? `VIEW ${ref} (\n${columnBlock(index, o)}\n)` : `VIEW ${ref}`;
    case 'tableType':
      return o.columns ? `TYPE ${ref} AS TABLE (\n${columnBlock(index, o)}\n)` : `TYPE ${ref}`;
    case 'procedure':
      return `PROCEDURE ${routineSignature(ref, o.parameters ?? [])}`;
    case 'function':
      return `FUNCTION ${routineSignature(ref, o.parameters ?? [])}${returnsText(o)}`;
    case 'library':
      return [
        `LIBRARY ${ref}`,
        ...(o.members ?? [])
          .filter((m) => m.access !== 'PRIVATE')
          // a database does not say which parameters a member has
          .map((m) => `  ${m.access ? `${m.access} ` : ''}${m.kind.toUpperCase()} ${o.connection === undefined ? routineSignature(quoteNamePart(m.name), m.parameters) : quoteNamePart(m.name)}${returnsText(m)}`),
      ].join('\n');
    case 'synonym': {
      const t = index.synonymTarget(o);
      const target = t ? `${t.schema ? `${quoteNamePart(t.schema)}.` : ''}${quoteNamePart(t.object)}` : '<target not configured>';
      return `SYNONYM ${ref} FOR ${target}`;
    }
    case 'sequence':
      return `SEQUENCE ${ref}`;
  }
}

/** The last line of a card: the file of an object, or the connection to its database (`docs/specs/connectivity/editor-catalog.md` §6). */
const sourceLine = (o: IndexedObject): string =>
  o.connection === undefined ? `_Workspace ${KIND_LABELS[o.kind]}_ · \`${o.path}\`` : `_Database ${KIND_LABELS[o.kind]}_ · connection ${plainText(o.connection)}`;

/** The hover card of an object (§6.4). */
export function objectCard(index: SchemaIndex, o: IndexedObject, systemView?: SystemViewReader): string {
  const parameters = inputParameterBlock(o);
  const comment = index.commentOf(o);
  const parts = [...(comment === undefined ? [] : [plainText(comment)]), sqlBlock(codeOfObject(index, o)), ...(parameters ? [parameters] : []), sourceLine(o)];
  if (o.kind === 'synonym') {
    const resolved = index.resolve({ schema: o.schema ?? undefined, name: fullNameOf(o) });
    if (resolved && resolved.object !== o) parts.push(objectCard(index, resolved.object, systemView));
    else {
      const view = systemView && index.synonymView(o, systemView);
      if (view) parts.push(view.card());
    }
  }
  return parts.join('\n\n');
}

/** The hover card of a column (§6.4). */
export function columnCard(index: SchemaIndex, o: IndexedObject, c: IndexedColumn): string {
  const flags = [c.key ? 'key' : '', c.notNull ? 'not null' : ''].filter(Boolean).join(', ');
  const sqlType = sqlTypeOf(c);
  const comment = index.commentOf(o, c);
  return [
    sqlBlock(`${quoteNamePart(c.name)}${c.type ? ` ${c.type}` : ''}${sqlType ? `  -- ${sqlType}` : ''}`),
    ...(comment === undefined ? [] : [plainText(comment)]),
    `${flags ? `${flags} · ` : ''}_Column of ${referenceText(index, o)}_ · ${o.connection === undefined ? `\`${o.path}\`` : `connection ${plainText(o.connection)}`}`,
  ].join('\n\n');
}

/** The card of a column that a query in the text returns: that of the object's column it shows, when it is one. */
function resultCard(index: SchemaIndex, c: ResultColumn, source: string): string {
  if (c.card) return c.card();
  if (c.origin) return columnCard(index, c.origin.object, c.origin.column);
  return `${sqlBlock(`${quoteNamePart(c.name)}${c.sqlType ? ` ${c.sqlType}` : ''}`)}\n\n_Column of ${source}_`;
}

/** A list of columns after `head`, as a code block. */
function resultBlock(head: string, { columns, complete }: ResultColumns): string {
  const named = columns.filter((c) => c.name !== '');
  const all = complete && named.length === columns.length;
  const lines = named.map((c, i) => columnLine({ name: c.name, type: c.sqlType || c.type, key: false, notNull: false }, all && i === named.length - 1));
  if (!all) lines.push('  -- more columns not listed');
  return sqlBlock(`${head} (\n${lines.join('\n')}\n)`);
}

// ---- completion (§6.2) ---------------------------------------------------------------------------------------------

export interface WorkspaceCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly filterText: string;
  /** `relation`: the condition of a join, alone or after the joined object; before all other candidates (§6.8). */
  readonly kind: 'view' | 'function' | 'module' | 'field' | 'variable' | 'relation';
  /** After the other candidates of the index: a sequence among columns (§6.9). */
  readonly last?: true;
  readonly detail: string;
  readonly documentation: string;
  /** An object of the database without its columns and parameters: its card is read when the user looks at the item. */
  readonly databaseObject?: IndexedObject;
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

/** An object of a database as a list has it. */
export interface DatabaseObject {
  readonly object: IndexedObject;
  /** The kind of the object, or of what a synonym stands for. Missing for a target that the index has no kind for. */
  readonly kind?: IndexedObjectKind;
}

/** The names of the connected database for the completion (`docs/specs/connectivity/editor-catalog.md` §5). They never wait for it. */
export interface DatabaseNames {
  readonly connection: string;
  schemas(): readonly string[];
  hasSchema(name: string): boolean;
  /** The objects whose name `typed` starts, in any letter case: those of a schema, or without one those that a bare name can mean. */
  starting(typed: string, schema: string | undefined): readonly DatabaseObject[];
}

/** The kind of the completion item of an object (§6.2 item). */
export function completionKindOf(o: IndexedObject): WorkspaceCompletion['kind'] {
  if (o.kind === 'procedure' || o.kind === 'function') return 'function';
  if (o.kind === 'library') return 'module';
  if (o.kind === 'sequence') return 'variable';
  return 'view';
}

/** The detail of a completion item for an object (§6.2 item). */
export function detailOf(index: SchemaIndex, o: IndexedObject): string {
  const count = o.parameters && (o.kind === 'procedure' || o.kind === 'function')
    ? ` · ${o.parameters.length} parameters`
    : o.columns
      ? ` · ${o.columns.length}${index.hasAllColumns(o) ? '' : '+'} columns`
      : '';
  return `${KIND_LABELS[o.kind]}${count} · ${o.connection ?? o.path}`;
}

interface Fragment {
  /** Start of the replaced text: the word, or the opening `"`. */
  readonly start: number;
  readonly typed: string;
  readonly quoted: boolean;
}

/** The name typed before `offset`: an open `"..."` when `inQuote`, else a word. */
function fragmentAt(text: string, offset: number, inQuote: boolean): Fragment {
  if (inQuote) {
    const q = text.lastIndexOf('"', offset - 1);
    return { start: q, typed: text.slice(q + 1, offset), quoted: true };
  }
  let s = offset;
  while (s > 0 && /[A-Za-z0-9_$#]/.test(text[s - 1])) s--;
  return { start: s, typed: text.slice(s, offset), quoted: false };
}

/**
 * Workspace completions at `offset` (§6.2), or `null` when the position is none of the index. `inQuote`: the cursor is
 * inside an open double-quoted name. `cased`: writes a keyword in the letter case of the user. `systemView`: the system
 * views whose columns count (sql-intellisense.md §7.3). `database`: the names of the connected database. Comments and
 * strings are excluded by the caller.
 */
export function getWorkspaceCompletions(
  text: string,
  offset: number,
  index: SchemaIndex,
  inQuote: boolean,
  cased: (keyword: string) => string = (keyword) => keyword,
  systemView?: SystemViewReader,
  database?: DatabaseNames
): WorkspaceCompletion[] | null {
  const frag = fragmentAt(text, offset, inQuote);
  if (frag.start < 0) return null;
  const before = codeOf(text.slice(0, frag.start));
  const replaceEnd = frag.quoted && text[offset] === '"' ? offset + 1 : offset;
  const last = before[before.length - 1];

  const blanked = withoutFragment(text, frag, offset, replaceEnd);
  const variables = (): TableVariableColumns => tableVariablesOf(blanked, index, systemView);
  /** The join whose condition the token after `prev` starts, or the object after its `JOIN` (§6.8). */
  const joinAfter = (prev: Token | undefined): JoinPlace | null => {
    if ((up(prev) !== 'ON' && up(prev) !== 'JOIN') || /[A-Za-z0-9_$#]/.test(text[replaceEnd] ?? '')) return null;
    const code = codeOf(blanked);
    return joinAt(index, blanked, code, tokenAt(code, prev!.end), replaceEnd);
  };

  // `:<table variable>.`: a cell, or a column in a query; at the start of a statement only an operator can follow
  const named = before.length - 2;
  if (last?.text === '.' && last.end === frag.start && (before[named]?.type === 'var' || variableStart(before, named) < named)) {
    const prev = before[variableStart(before, named) - 1];
    if (!prev || prev.text === ';' || /^(?:BEGIN|THEN|ELSE|DO|LOOP)$/.test(up(prev))) return null;
    const source = variableSource(before, named, variables(), frag.start);
    return source ? columnItems(index, source, frag, replaceEnd) : null;
  }

  // `<qualifier>.`: columns of an alias or object of the statement, or the objects of a schema
  if (last?.text === '.' && last.end === frag.start && isName(before[before.length - 2])) {
    const qualTok = before[before.length - 2];
    const qualifier = normalizeNamePart(qualTok.text);
    const twoParts = before[before.length - 3]?.text === '.' && isName(before[before.length - 4]);
    const code = codeOf(blanked);
    // `FROM <schema>.`: the qualifier is no table reference
    const place = twoParts || objectPositionAt(before, before.length - 2) ? null : columnPlaceAt(code, tokenAt(code, frag.start), false);
    const source = place && qualifiedSource(visibleSources(place, index, variables(), frag.start, systemView), qualifier);
    if (source) return columnItems(index, source, frag, replaceEnd);
    const other = twoParts
      ? objectSource(index, { schema: normalizeNamePart(before[before.length - 4].text), name: qualifier }, systemView)
      : qualifierSource(index, statementAt(code, frag.start), qualifier, systemView);
    if (other?.result) return columnItems(index, other, frag, replaceEnd);
    const sequence = { ...(twoParts ? { schema: normalizeNamePart(before[before.length - 4].text) } : {}), name: qualifier };
    if (!frag.quoted && isSequence(index, sequence)) return sequenceValues(index, sequence, frag, replaceEnd, cased);
    if (twoParts || !(index.schemas().includes(qualifier) || database?.hasSchema(qualifier))) return null;
    const position = objectPositionAt(before, before.length - 2);
    // the `JOIN` of `WITH ASSOCIATIONS (...)` is at no object position
    const join = position === 'relation' ? joinAfter(before[before.length - 3]) : null;
    const joined = join ? joinedObjects(index, join, frag, replaceEnd, qualifier, cased) : [];
    const start = tokenAt(code, qualTok.start);
    const sequences = !position && takesSequenceValue(code, start);
    // no sequence at another place of a query or DML statement; `DROP SEQUENCE <schema>.` is none
    const takes = position || (!sequences && !columnPlaceAt(code, start)) ? (o: IndexedObject) => fits(o, position) : (o: IndexedObject) => !namesSequence(index, o);
    const ofFiles = [
      ...joined,
      ...objectCandidates(index, frag, replaceEnd, takes, qualifier, systemView),
      ...(sequences ? sequenceNames(index, text, frag, replaceEnd, qualifier, cased) : []),
    ];
    return [
      ...ofFiles,
      ...databaseObjects(index, database, frag, replaceEnd, (o) => fitsKind(o, position), qualifier, ofFiles),
      ...(sequences ? databaseObjects(index, database, frag, replaceEnd, (o) => o.kind === 'sequence', qualifier, ofFiles, sequenceValue(text, replaceEnd, cased)) : []),
    ];
  }

  const position = objectPositionAt(before, before.length);
  const join = joinAfter(last);
  const conditions = join?.word === 'ON' ? joinConditions(index, join, frag, replaceEnd, cased) : [];
  // `LIKE` names a type in a declaration and starts an operand in a condition
  if (!position || position === 'type') {
    const code = codeOf(blanked);
    const place = columnPlaceAt(code, tokenAt(code, frag.start));
    const scopes = place ? visibleSources(place, index, variables(), frag.start, systemView) : [];
    const columns = place && scopes.some((s) => s.length > 0) ? [...conditions, ...unqualifiedItems(index, scopes, place.target, frag, replaceEnd)] : null;
    const sequences = takesSequenceValue(code, tokenAt(code, frag.start)) ? sequenceNames(index, text, frag, replaceEnd, undefined, cased) : [];
    if (columns || sequences.length > 0) return [...(columns ?? []), ...sequences.map((s) => ({ ...s, last: true as const }))];
  }
  if (!position) return null;
  const joined = join?.word === 'JOIN' ? joinedObjects(index, join, frag, replaceEnd, undefined, cased) : [];
  const ofFiles = [...joined, ...objectCandidates(index, frag, replaceEnd, (o) => fits(o, position), undefined, systemView)];
  return [
    ...ofFiles,
    ...databaseObjects(index, database, frag, replaceEnd, (o) => fitsKind(o, position), undefined, ofFiles),
    ...databaseSchemas(database, frag, replaceEnd),
  ];
}

/** The text with white space in place of the name at the cursor, so that an open `"` does not hide what follows. */
function withoutFragment(text: string, frag: Fragment, offset: number, replaceEnd: number): string {
  let end = replaceEnd;
  if (!frag.quoted) while (end < text.length && /[A-Za-z0-9_$#]/.test(text[end])) end++;
  return text.slice(0, frag.start) + ' '.repeat(Math.max(end, offset) - frag.start) + text.slice(Math.max(end, offset));
}

/** The index of the first token from `offset` on. */
function tokenAt(code: readonly Token[], offset: number): number {
  const k = code.findIndex((t) => t.start >= offset);
  return k < 0 ? code.length : k;
}

/**
 * The columns of a table reference that the typed name starts (§6.2). `qualifies`: at a position without a qualifier,
 * whether a name needs one.
 */
function columnItems(
  index: SchemaIndex,
  { source, object, view, result }: VisibleSource,
  frag: Fragment,
  replaceEnd: number,
  qualifies?: (name: string) => boolean
): WorkspaceCompletion[] {
  const written = source.written ?? '';
  // after a typed qualifier, the object behind it
  const named = object ? referenceText(index, object) : view?.name;
  const owner = (!qualifies && named) || written;
  const seen = new Set<string>(['']);
  return (result?.columns ?? [])
    .filter((c) => !seen.has(c.name) && !!seen.add(c.name))
    .filter((c) => (frag.quoted ? c.name.startsWith(frag.typed) : c.name.toUpperCase().startsWith(frag.typed.toUpperCase())))
    .map((c) => {
      const qualifier = written !== '' && qualifies?.(c.name) ? `${written}.` : '';
      const name = frag.quoted ? `"${c.name.replace(/"/g, '""')}"` : quoteNamePart(c.name);
      return {
        label: `${qualifier}${c.name}`,
        insertText: `${qualifier}${name}`,
        filterText: frag.quoted ? `"${c.name}` : c.name,
        kind: 'field' as const,
        detail: [c.type, owner].filter(Boolean).join(' · '),
        documentation: resultCard(index, c, written ? `\`${written}\`` : 'a query of the statement'),
        replaceStart: frag.start,
        replaceEnd,
      };
    });
}

/**
 * The columns of every table reference at a position without a qualifier (§6.2). A name that several references have is
 * offered once for each, qualified; so is a name that a reference whose columns are not all known may have, too.
 * `target`: the position takes the bare name of a column of the changed table.
 */
function unqualifiedItems(
  index: SchemaIndex,
  scopes: readonly (readonly VisibleSource[])[],
  target: boolean,
  frag: Fragment,
  replaceEnd: number
): WorkspaceCompletion[] {
  const count = new Map<string, number>();
  for (const { result } of scopes.flat()) for (const name of new Set(result?.columns.map((c) => c.name))) count.set(name, (count.get(name) ?? 0) + 1);
  const items = scopes.flatMap((scope, i) =>
    scope.flatMap((s) => {
      // a name of the query itself hides that of a query around it, so only the references up to this query count
      const hidden = scopes.slice(0, i + 1).flat().some((other) => other !== s && !other.result?.complete);
      return columnItems(index, s, frag, replaceEnd, (name) => !target && (hidden || count.get(name)! > 1));
    })
  );
  const inserts = new Set<string>();
  return items.filter((i) => !inserts.has(i.insertText) && !!inserts.add(i.insertText));
}

interface ObjectCandidate {
  readonly object: IndexedObject;
  /** The reference text without quotes. */
  readonly full: string;
  readonly filterText: string;
}

/** Whether the typed text starts the name `full`, or its last part `name`. */
const startsName = (frag: Fragment, full: string, name: string): boolean => {
  if (frag.quoted) return full.startsWith(frag.typed);
  const typed = frag.typed.toUpperCase();
  return full.toUpperCase().startsWith(typed) || name.toUpperCase().startsWith(typed);
};

/** The objects that `takes` accepts and the typed name starts, each reference text once (§6.2). */
function objectsStarting(index: SchemaIndex, frag: Fragment, takes: (o: IndexedObject) => boolean, schema: string | undefined): ObjectCandidate[] {
  const out: ObjectCandidate[] = [];
  const seen = new Set<string>();
  for (const o of index.objects()) {
    if ((schema !== undefined && o.schema !== schema) || !takes(o)) continue;
    const full = fullNameOf(o, index.namespaceOf(o));
    if (seen.has(full)) continue;
    if (!startsName(frag, full, o.name)) continue;
    seen.add(full);
    out.push({ object: o, full, filterText: frag.quoted ? `"${full}` : `${o.name} ${full}` });
  }
  return out;
}

function objectCandidates(
  index: SchemaIndex,
  frag: Fragment,
  replaceEnd: number,
  takes: (o: IndexedObject) => boolean,
  schema: string | undefined,
  systemView: SystemViewReader | undefined
): WorkspaceCompletion[] {
  return objectsStarting(index, frag, takes, schema).map(({ object, full, filterText }) => ({
    label: full,
    insertText: referenceText(index, object, schema !== undefined),
    filterText,
    kind: completionKindOf(object),
    detail: detailOf(index, object),
    documentation: objectCard(index, object, systemView),
    replaceStart: frag.start,
    replaceEnd,
  }));
}

// ---- names of the database (docs/specs/connectivity/editor-catalog.md §5) -------------------------------------------

/** As {@link fits}, by what a synonym stands for. */
const fitsKind = ({ object, kind }: DatabaseObject, position: ObjectPosition | null): boolean => {
  if (position === null) return kind !== 'sequence';
  return kind !== undefined && KINDS[position].has(kind) && !(position === 'relation' && object.kind === 'function' && object.returns !== 'TABLE');
};

/** The objects of the database that `takes` accepts, except for the names in `known`. `value`: what follows the name. */
function databaseObjects(
  index: SchemaIndex,
  database: DatabaseNames | undefined,
  frag: Fragment,
  replaceEnd: number,
  takes: (o: DatabaseObject) => boolean,
  schema: string | undefined,
  known: readonly WorkspaceCompletion[],
  value: string | null = ''
): WorkspaceCompletion[] {
  if (!database || value === null) return [];
  const seen = new Set(known.map(({ label }) => label));
  return database.starting(frag.typed, schema).flatMap((candidate): WorkspaceCompletion[] => {
    const { object } = candidate;
    const full = fullNameOf(object);
    const label = `${full}${value}`;
    const last = object.schema === REPOSITORY_SCHEMA ? full.slice(full.indexOf('/') + 1) : object.name;
    if (!takes(candidate) || !startsName(frag, full, last) || seen.has(label)) return [];
    seen.add(label);
    return [
      {
        label,
        insertText: `${referenceText(index, object, true)}${value}`,
        filterText: frag.quoted ? `"${full}` : `${last} ${full}`,
        kind: value ? 'variable' : completionKindOf(object),
        detail: detailOf(index, object),
        documentation: '',
        databaseObject: object,
        replaceStart: frag.start,
        replaceEnd,
      },
    ];
  });
}

/** The schemas of the database that the typed name starts, after the objects. */
function databaseSchemas(database: DatabaseNames | undefined, frag: Fragment, replaceEnd: number): WorkspaceCompletion[] {
  return (database?.schemas() ?? [])
    .filter((name) => startsName(frag, name, name))
    .map((name) => ({
      label: name,
      insertText: quoteNamePart(name),
      filterText: frag.quoted ? `"${name}` : name,
      kind: 'module',
      last: true,
      detail: `schema · ${database!.connection}`,
      documentation: `_Database schema_ · connection ${plainText(database!.connection)}`,
      replaceStart: frag.start,
      replaceEnd,
    }));
}

// ---- sequences (§6.9) ----------------------------------------------------------------------------------------------

const SEQUENCE_VALUE = /^(?:NEXTVAL|CURRVAL)$/;

/** `true` for a sequence and a synonym of one. */
const namesSequence = (index: SchemaIndex, o: IndexedObject): boolean =>
  o.kind === 'sequence' || (o.kind === 'synonym' && index.follow(o).object.kind === 'sequence');

/** `true` when `ref` names a sequence, also through synonyms. */
const isSequence = (index: SchemaIndex, ref: ObjectReference): boolean => index.resolve(ref)?.object.kind === 'sequence';

/** What follows the name of a sequence at the cursor; `null` inside a word. */
function sequenceValue(text: string, replaceEnd: number, cased: (keyword: string) => string): string | null {
  const next = text[replaceEnd] ?? '';
  if (/[A-Za-z0-9_$#]/.test(next)) return null;
  return next === '.' ? '' : `.${cased('NEXTVAL')}`;
}

/**
 * The sequences, and the synonyms of one, that the typed name starts, as `<name>.NEXTVAL`; the name alone before a `.`
 * that the text has. Nothing inside a word.
 */
function sequenceNames(
  index: SchemaIndex,
  text: string,
  frag: Fragment,
  replaceEnd: number,
  schema: string | undefined,
  cased: (keyword: string) => string
): WorkspaceCompletion[] {
  const value = sequenceValue(text, replaceEnd, cased);
  if (value === null) return [];
  return objectsStarting(index, frag, (o) => namesSequence(index, o), schema).map(({ object, full, filterText }) => ({
    label: `${full}${value}`,
    insertText: `${referenceText(index, object, schema !== undefined)}${value}`,
    filterText,
    kind: 'variable' as const,
    detail: detailOf(index, object),
    documentation: objectCard(index, object),
    replaceStart: frag.start,
    replaceEnd,
  }));
}

/** `NEXTVAL` and `CURRVAL` after `<sequence>.`. */
function sequenceValues(index: SchemaIndex, ref: ObjectReference, frag: Fragment, replaceEnd: number, cased: (keyword: string) => string): WorkspaceCompletion[] {
  const object = index.resolve(ref)!.object;
  return ['NEXTVAL', 'CURRVAL']
    .filter((value) => value.startsWith(frag.typed.toUpperCase()))
    .map((value) => ({
      label: cased(value),
      insertText: cased(value),
      filterText: value,
      kind: 'field' as const,
      detail: `${value === 'NEXTVAL' ? 'next' : 'current'} value · ${referenceText(index, object)}`,
      documentation: objectCard(index, object),
      replaceStart: frag.start,
      replaceEnd,
    }));
}

// ---- join conditions (§6.8) ----------------------------------------------------------------------------------------

/** `foreign key FK_CUSTOMER`, `association buyer`. */
const relationLabel = ({ relation }: ResolvedRelation): string =>
  `${relation.kind === 'foreign-key' ? 'foreign key' : 'association'}${relation.name !== undefined ? ` ${relation.name}` : ''}`;

/** The path of the file that declares a relation: a `.hdbconstraint`, or that of the object. */
const relationPath = ({ relation, source }: ResolvedRelation): string => ('path' in relation ? relation.path : source!.path);

function conditionItem(
  index: SchemaIndex,
  condition: JoinCondition,
  text: string,
  filterText: string,
  frag: Fragment,
  replaceEnd: number,
  joined?: IndexedObject
): WorkspaceCompletion {
  const [first] = condition.relations;
  const lines = condition.relations.map((r) => `_${relationLabel(r)} of ${referenceText(index, r.source!)}_ · \`${relationPath(r)}\``);
  return {
    label: text,
    insertText: text,
    filterText,
    kind: 'relation',
    detail: `${relationLabel(first)} · ${relationPath(first)}`,
    documentation: [sqlBlock(condition.text), ...new Set(lines), ...(joined ? [objectCard(index, joined)] : [])].join('\n\n'),
    replaceStart: frag.start,
    replaceEnd,
  };
}

/** The conditions after the `ON` of a join. A typed word matches the start of any name in them. */
function joinConditions(index: SchemaIndex, join: JoinPlace, frag: Fragment, replaceEnd: number, cased: (keyword: string) => string): WorkspaceCompletion[] {
  const typed = frag.typed.toUpperCase();
  const starts = (name: string): boolean =>
    frag.quoted ? name.startsWith(`"${frag.typed}`) : name.replace(/^"/, '').toUpperCase().startsWith(typed);
  const conditions = join.right.flatMap((right) => join.left.flatMap((left) => conditionsBetween(index, right, left, cased('AND'))));
  return conditions.filter((c) => c.names.some(starts)).map((c) => conditionItem(index, c, c.text, c.text, frag, replaceEnd));
}

/** The objects after `JOIN` that have a relation to a table of its left operand, each with the condition. */
function joinedObjects(
  index: SchemaIndex,
  join: JoinPlace,
  frag: Fragment,
  replaceEnd: number,
  schema: string | undefined,
  cased: (keyword: string) => string
): WorkspaceCompletion[] {
  const related = relatedObjects(index, join.left);
  if (related.size === 0) return [];
  return objectsStarting(index, frag, (o) => fits(o, 'relation'), schema).flatMap(({ object, full, filterText }) => {
    if (join.taken.has(full)) return [];
    const objects = index.resolveAll({ ...(schema !== undefined ? { schema } : {}), name: full });
    if (!objects.some((o) => related.has(o))) return [];
    const written = quoteNamePart(full);
    const right = { written, objects };
    return join.left
      .flatMap((left) => conditionsBetween(index, right, left, cased('AND')))
      .map((c) => conditionItem(index, c, `${written} ${cased('ON')} ${c.text}`, filterText, frag, replaceEnd, object));
  });
}

// ---- hover and definition (§6.4, §6.6) -----------------------------------------------------------------------------

export type WorkspaceTarget =
  | {
      readonly type: 'object';
      readonly object: IndexedObject;
      /** The reference as written up to the name under the cursor. */
      readonly ref: ObjectReference;
      readonly start: number;
      readonly end: number;
    }
  | {
      readonly type: 'column';
      readonly object: IndexedObject;
      readonly column: IndexedColumn;
      readonly start: number;
      readonly end: number;
      /** The name reaches the column through an alias or a column list (`ResultColumn.renamed`). */
      readonly renamed?: true;
      /** A name without a qualifier, where a table reference whose columns are not all known may have it, too. */
      readonly unsure?: true;
    }
  /** A column that only the text defines: an item of a query, a column of a declared table type. */
  | { readonly type: 'result'; readonly column: ResultColumn; readonly source: string; readonly start: number; readonly end: number };

/**
 * The workspace object or column under `offset` (§6.4 positions), or `null`; with `systemView`, also the column of a
 * system view.
 */
export function workspaceTargetAt(text: string, offset: number, index: SchemaIndex, systemView?: SystemViewReader): WorkspaceTarget | null {
  return new WorkspaceTargets(text, index, systemView).at(offset);
}

/** An alias, or a table name that qualifies a column, and the table reference that it stands for (§6.4). */
interface AliasTarget {
  /** `declaration` and `use` of an alias; `name`: the name of the table itself. */
  readonly role: 'declaration' | 'use' | 'name';
  readonly source: VisibleSource;
  /** The `WITH` query that the reference names. */
  readonly cte?: QueryCte;
  readonly start: number;
  readonly end: number;
}

/** {@link workspaceTargetAt} for many offsets of one text: it is read once. */
export class WorkspaceTargets {
  readonly code: readonly Token[];
  private tableVariables: TableVariableColumns | undefined;
  private calls: ReadonlySet<number> | undefined;

  constructor(
    readonly text: string,
    private readonly index: SchemaIndex,
    private readonly systemView?: SystemViewReader
  ) {
    this.code = codeOf(text);
  }

  private variables(): TableVariableColumns {
    return (this.tableVariables ??= tableVariablesOf(this.text, this.index, this.systemView));
  }

  /** The function of the index that the name `parts` before a `(` calls in an expression, or the synonym of one (§6.4). */
  private calledFunction(parts: readonly Token[], ref: ObjectReference): IndexedObject | undefined {
    const { index } = this;
    const found = index.lookup(ref).find((o) => index.follow(o).object.kind === 'function');
    if (!found) return undefined;
    this.calls ??= expressionCalls(sqlScriptSymbolsOf(this.text));
    return this.calls.has(parts[0].start) ? found : undefined;
  }

  /** The index of the name token at `offset`, or `-1`. */
  private nameAt(offset: number): number {
    const { code } = this;
    let lo = 0;
    let hi = code.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (code[mid].end < offset) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < code.length && code[k].start <= offset; k++) if (isName(code[k]) && offset >= code[k].start && offset <= code[k].end) return k;
    return -1;
  }

  at(offset: number): WorkspaceTarget | null {
    const { code, index, systemView } = this;
    const k = this.nameAt(offset);
    if (k < 0) return null;
    const { first, parts } = refAround(code, k);
    const at = (k - first) / 2;
    const tok = code[k];

    const result = (c: ResultColumn, { source }: VisibleSource, unsure = false): WorkspaceTarget => {
      const at = { start: tok.start, end: tok.end };
      return c.origin
        ? { type: 'column', object: c.origin.object, column: c.origin.column, ...at, ...(c.renamed ? { renamed: true } : {}), ...(unsure ? { unsure: true } : {}) }
        : { type: 'result', column: c, source: source.written ? `\`${source.written}\`` : 'a query of the statement', ...at };
    };
    const variables = (): TableVariableColumns => this.variables();

    // `net_price(amount)`, `shop.net_price(amount)`: before the columns, since `shop` may be an alias as well
    if (at === parts.length - 1 && code[k + 1]?.text === '(') {
      const ref = refOf(parts);
      const object = this.calledFunction(parts, ref);
      if (object) return { type: 'object', object, ref, start: tok.start, end: tok.end };
    }

    // `:lt.<column>`, `lt.<column>[<i>]`
    if (at === parts.length - 1 && code[k - 1]?.text === '.' && code[k - 1].end === tok.start && (parts.length === 1 || parts.length === 2)) {
      const source = variableSource(code, k - 2, variables(), tok.start);
      const c = source && columnNamed(source, normalizeNamePart(tok.text));
      if (c) return result(c, source);
    }

    // `<qualifier>.<column>`
    if (parts.length >= 2 && at === parts.length - 1) {
      const qualifier = normalizeNamePart(parts[parts.length - 2].text);
      const place = parts.length === 2 ? columnPlaceAt(code, k, false) : null;
      const source = place && qualifiedSource(visibleSources(place, index, variables(), tok.start, systemView), qualifier);
      if (source) {
        const c = columnNamed(source, normalizeNamePart(tok.text));
        return c ? result(c, source) : null;
      }
      const other =
        parts.length === 3
          ? objectSource(index, { schema: normalizeNamePart(parts[0].text), name: qualifier }, systemView)
          : qualifierSource(index, statementAt(code, tok.start), qualifier, systemView);
      const c = other && columnNamed(other, normalizeNamePart(tok.text));
      if (c) return result(c, other);
    }

    const ref = refOf(parts.slice(0, at + 1));
    // `<sequence>.NEXTVAL`
    if (at === parts.length - 2 && SEQUENCE_VALUE.test(up(parts[at + 1])) && isSequence(index, ref)) {
      return { type: 'object', object: index.lookup(ref)[0], ref, start: tok.start, end: tok.end };
    }
    if (at !== parts.length - 1) return null;
    const position = objectPositionAt(code, first);
    if (parts.length === 1 && (position === null || position === 'type')) {
      const hit = unqualifiedAt(code, k, index, variables, systemView);
      if (hit) return result(hit.column, hit.source, hit.unsure);
    }
    if (position === null && !ref.name.includes('::')) return null;
    const object = index.lookup(ref)[0];
    return object ? { type: 'object', object, ref, start: tok.start, end: tok.end } : null;
  }

  /** The alias or qualifier under `offset` (§6.4), or `null`. */
  aliasAt(offset: number): AliasTarget | null {
    const { code, index, systemView } = this;
    const k = this.nameAt(offset);
    if (k < 0 || (code[k - 1]?.text === ':' && code[k - 1].end === code[k].start)) return null;
    const tok = code[k];
    const { first, parts } = refAround(code, k);
    const at = (k - first) / 2;
    const name = normalizeNamePart(tok.text);
    const place = columnPlaceAt(code, k, false);
    const scopes = place ? visibleSources(place, index, this.variables(), tok.start, systemView) : [];
    const target = (role: AliasTarget['role'], source: VisibleSource): AliasTarget => {
      const { ref } = source.source;
      const cte = ref && ref.schema === undefined ? place?.ctes.filter((c) => c.name === ref.name).pop() : undefined;
      return { role, source, ...(cte ? { cte } : {}), start: tok.start, end: tok.end };
    };
    const others = (): ReturnType<typeof relationsOf> => relationsOf(statementAt(code, tok.start));
    const read = (relation: Relation): VisibleSource => ({ ...relationSource(index, relation, systemView), source: relation.source });

    if (code[k + 1]?.text !== '.') {
      if (parts.length > 1) return null;
      const declares = ({ source }: { readonly source: QuerySource }): boolean => source.alias?.start === tok.start;
      const visible = scopes.flat().find(declares);
      const listed = others().all.find(declares);
      // the changed table itself, not the item of `FROM` that it names
      const changes = visible && place!.scopes.some((s) => s.changed === visible.source) && listed?.changed !== false;
      // `UPDATE t RENAME $.a TO $.b`
      if (changes && !followsTarget(code, k + 1)) return null;
      if (visible) return target('declaration', visible);
      // `UPDATE c SET ... FROM customers c`
      const updates = up(code[k - 1]) === 'UPDATE' || (up(code[k - 2]) === 'TOP' && up(code[k - 3]) === 'UPDATE');
      const changed = updates ? scopes[0]?.find((v) => v.source === place!.scopes[0].changed) : undefined;
      if (changed?.source.alias && changed.source.name === name) return target('use', changed);
      // outside a query and `INSERT INTO`, a word after a name is none: `ALTER TABLE t ADD`, `IMPORT FROM CSV FILE`
      const declared = listed?.aliasable && (listed.changed ? followsTarget(code, k + 1) : place !== null);
      return listed && declared ? target('declaration', read(listed)) : null;
    }

    // `FROM <schema>.<name>`, `<schema>.<function>(`, `<sequence>.NEXTVAL`
    const position = objectPositionAt(code, first);
    if (at > 1 || (position !== null && position !== 'type')) return null;
    if (at === 0 && parts.length === 2 && code[first + 3]?.text === '(') return null;
    if (SEQUENCE_VALUE.test(up(code[k + 2])) && isSequence(index, refOf(parts.slice(0, at + 1)))) return null;
    if (at === 1) {
      const schema = normalizeNamePart(parts[0].text);
      const named = scopes.flat().find(({ source }) => !source.alias && source.ref?.schema === schema && source.ref.name === name);
      return named ? target('name', named) : null;
    }
    const role = ({ alias, name: called }: QuerySource): AliasTarget['role'] => (alias && called === name ? 'use' : 'name');
    const visible = qualifiedSource(scopes, name);
    if (visible) return target(role(visible.source), visible);
    const { aliases, names } = others();
    const relation = aliases.get(name) ?? names.get(name);
    return relation ? target(role(relation.source), read(relation)) : null;
  }

  /** The table variable whose reference starts at `start`, as the text writes it: `:lt`, `:"Lt"`. */
  variableText(start: number): string {
    const k = this.code.findIndex((t) => t.start === start);
    return this.code[k].text === ':' ? `:${this.code[k + 1].text}` : this.code[k].text;
  }
}

/** The column that the name at `k` reads without a qualifier (§6.4), or `undefined`. */
function unqualifiedAt(
  code: readonly Token[],
  k: number,
  index: SchemaIndex,
  variables: () => TableVariableColumns,
  systemView: SystemViewReader | undefined
): (NonNullable<ReturnType<typeof unqualifiedColumn>> & { readonly unsure: boolean }) | undefined {
  const tok = code[k];
  if (code[k + 1]?.text === '(' || (tok.type === 'word' && RESERVED.has(up(tok)))) return undefined;
  const place = columnPlaceAt(code, k);
  if (!place) return undefined;
  const scopes = visibleSources(place, index, variables(), tok.start, systemView);
  const hit = unqualifiedColumn(place, scopes, normalizeNamePart(tok.text));
  if (!hit) return undefined;
  // the scopes up to the one that has the name: another reference there may have it, too
  const upTo = scopes.findIndex((scope) => scope.includes(hit.source));
  const unsure = scopes.slice(0, upTo + 1).some((scope) => scope.some((v) => v !== hit.source && !v.result?.complete));
  return { ...hit, unsure };
}

export interface WorkspaceHover {
  readonly markdown: string;
  readonly start: number;
  readonly end: number;
  /** The card is that of a function, also through a synonym. */
  readonly isFunction?: true;
}

/** The card of an alias or a qualifier (§6.4), or `null` when nothing is known of what it stands for. */
function aliasCard(targets: WorkspaceTargets, index: SchemaIndex, { role, source: { source, view, result }, cte }: AliasTarget, systemView: SystemViewReader | undefined): string | null {
  const { ref, builtin, variable, query } = source;
  const parts: string[] = [];
  if (role !== 'name') {
    const name = ref ? `${ref.schema !== undefined ? `${quoteNamePart(ref.schema)}.` : ''}${quoteNamePart(ref.name)}` : builtin;
    const of = name ?? (variable !== undefined ? `\`${targets.variableText(variable)}\`` : query ? 'a derived table' : undefined);
    if (of === undefined) return null;
    parts.push(`_Alias of ${of}_`);
  }
  const object = ref && !cte ? index.lookup(ref)[0] : undefined;
  if (object) parts.push(objectCard(index, object, systemView));
  else if (view) parts.push(view.card());
  else if (result && result.columns.length > 0 && (role !== 'name' || cte)) {
    parts.push(resultBlock(cte ? `WITH ${quoteNamePart(cte.name)}` : 'TABLE', result));
    if (role === 'name') parts.push('_Query of the WITH clause_');
  }
  return parts.length > 0 ? parts.join('\n\n') : null;
}

/** The hover of an alias, or of a table name that qualifies a column (§6.4). */
export function getAliasHover(text: string, offset: number, index: SchemaIndex, systemView?: SystemViewReader): WorkspaceHover | null {
  const targets = new WorkspaceTargets(text, index, systemView);
  const alias = targets.aliasAt(offset);
  const markdown = alias && aliasCard(targets, index, alias, systemView);
  return alias && markdown ? { markdown, start: alias.start, end: alias.end } : null;
}

export function getWorkspaceHover(text: string, offset: number, index: SchemaIndex, systemView?: SystemViewReader): WorkspaceHover | null {
  const parameter = inputParameterHover(text, offset, index);
  if (parameter) return parameter;
  const alias = getAliasHover(text, offset, index, systemView);
  if (alias) return alias;
  const target = workspaceTargetAt(text, offset, index, systemView);
  if (!target) return null;
  const markdown =
    target.type === 'column'
      ? columnCard(index, target.object, target.column)
      : target.type === 'result'
        ? resultCard(index, target.column, target.source)
        : objectCard(index, target.object, systemView);
  const isFunction = target.type === 'object' && index.follow(target.object).object.kind === 'function';
  return { markdown, start: target.start, end: target.end, ...(isFunction ? { isFunction } : {}) };
}

export interface WorkspaceLocation {
  /** Absent for a place in the text itself. */
  readonly file?: string;
  readonly start: number;
  readonly end: number;
}

export const nameLocation = (o: IndexedObject): WorkspaceLocation => ({ file: o.file, start: o.nameStart, end: o.nameEnd });

/** Where an alias is declared; from the declaration and from a table name, what the reference names (§6.6). */
function aliasLocations(index: SchemaIndex, { role, source: { source }, cte, start, end }: AliasTarget): WorkspaceLocation[] {
  if (role === 'use') return [{ start: source.alias!.start, end: source.alias!.end }];
  if (cte) return [{ start: cte.start!, end: cte.end! }];
  const found = source.ref ? objectLocations(index, index.lookup(source.ref)) : [];
  return found.length > 0 || role === 'name' ? found : [{ start, end }];
}

/** Where the object, column or alias under `offset` is defined (§6.6). */
export function findWorkspaceDefinitions(text: string, offset: number, index: SchemaIndex): WorkspaceLocation[] {
  const passed = inputParameterAt(text, offset, index);
  if (passed) return [{ file: passed.view.file, start: passed.parameter.nameStart, end: passed.parameter.nameEnd }];
  const targets = new WorkspaceTargets(text, index);
  const alias = targets.aliasAt(offset);
  if (alias) return aliasLocations(index, alias);
  const target = targets.at(offset);
  if (!target) return [];
  if (target.type === 'result') {
    const { start, end } = target.column;
    return start !== undefined && end !== undefined ? [{ start, end }] : [];
  }
  if (target.type === 'column') {
    const c = target.column;
    return [c.nameStart !== undefined && c.nameEnd !== undefined ? { file: target.object.file, start: c.nameStart, end: c.nameEnd } : nameLocation(target.object)];
  }
  return objectLocations(index, index.lookup(target.ref));
}

/** The objects `found` for a name, and what the first one leads to when it is a synonym. */
export function objectLocations(index: SchemaIndex, found: readonly IndexedObject[]): WorkspaceLocation[] {
  const out = found.map(nameLocation);
  const target = found.length > 0 ? index.follow(found[0]).object : undefined;
  if (target && target !== found[0]) out.push(nameLocation(target));
  return out;
}

// ---- signature help (§6.5) -----------------------------------------------------------------------------------------

export interface WorkspaceSignature {
  readonly label: string;
  readonly documentation: string;
  readonly parameters: readonly { readonly label: string; readonly documentation: string }[];
  /** Normalized parameter names, for `<name> =>`. */
  readonly names: readonly string[];
}

/** `USING <library> AS <alias>;` of the text: alias -> library reference. */
function libraryAliases(code: readonly Token[]): Map<string, ObjectReference> {
  const out = new Map<string, ObjectReference>();
  for (let k = 0; k < code.length; k++) {
    if (up(code[k]) !== 'USING' || !isName(code[k + 1])) continue;
    const { parts } = refAround(code, k + 1);
    const asIdx = k + parts.length * 2;
    if (up(code[asIdx]) === 'AS' && isName(code[asIdx + 1])) out.set(normalizeNamePart(code[asIdx + 1].text), refOf(parts));
  }
  return out;
}

/**
 * The routine of the index called by the `(` at the end of `beforeParen` (§6.5): `<reference>(`, or
 * `<library | alias>:<member>(`. `strong`: the call is certainly not a built-in function (`CALL`, a quoted or
 * qualified name, `::`, a library member).
 */
export function getWorkspaceSignatures(
  text: string,
  beforeParen: string,
  index: SchemaIndex
): { signature: WorkspaceSignature; strong: boolean } | null {
  const code = codeOf(beforeParen);
  const last = code[code.length - 1];
  if (!last) return null;

  // `<lib>:<member>` is one word, or a word and a glued `:<member>` variable after `USING`
  const prevTok = code[code.length - 2];
  const memberCall =
    last.type === 'word' && /^[^:]+:[^:]+$/.test(last.text)
      ? { lib: last.text.split(':')[0], member: last.text.split(':')[1], before: code.length - 2 }
      : last.type === 'var' && last.text.startsWith(':') && isName(prevTok) && prevTok.end === last.start
        ? { lib: prevTok.text, member: last.text.slice(1), before: code.length - 3 }
        : null;
  if (memberCall) {
    const { member } = memberCall;
    const libName = normalizeNamePart(memberCall.lib);
    let libRef: ObjectReference = { name: libName };
    const alias = libraryAliases(codeOf(text)).get(libName);
    if (alias) libRef = alias;
    else if (code[memberCall.before]?.text === '.' && isName(code[memberCall.before - 1])) {
      libRef = { schema: normalizeNamePart(code[memberCall.before - 1].text), name: libName };
    }
    const library = index.resolve(libRef)?.object;
    const m = library?.kind === 'library' ? library.members?.find((x) => x.name === normalizeNamePart(member) && x.access !== 'PRIVATE') : undefined;
    if (!library || !m || library.connection !== undefined) return null;
    const label = routineSignature(`${quoteNamePart(fullNameOf(library, index.namespaceOf(library)))}:${quoteNamePart(m.name)}`, m.parameters);
    return { signature: signatureOf(label, `_Member of workspace library_ · \`${library.path}\``, m.parameters), strong: true };
  }

  if (!isName(last)) return null;
  const { first, parts } = refAround(code, code.length - 1);
  const ref = refOf(parts);
  const resolved = index.resolve(ref);
  const o = resolved?.object;
  if (!o || (o.kind !== 'procedure' && o.kind !== 'function')) return null;
  const params = o.parameters ?? [];
  const label = routineSignature(referenceText(index, o), params);
  const strong = up(code[first - 1]) === 'CALL' || parts.length > 1 || parts.some((p) => p.type === 'qident') || ref.name.includes('::');
  return { signature: signatureOf(label, sourceLine(o), params), strong };
}

function signatureOf(label: string, documentation: string, params: readonly IndexedParameter[]): WorkspaceSignature {
  return {
    label,
    documentation,
    parameters: params.map((p) => ({ label: paramText(p), documentation: p.hasDefault ? 'Has a default value' : '' })),
    names: params.map((p) => p.name),
  };
}

/** The active parameter: the one named by `<name> =>` at the start of the current argument, else `commaCount`. */
export function activeWorkspaceParameter(signature: WorkspaceSignature, currentArgument: string, commaCount: number): number {
  const m = /^\s*("(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$#]*)\s*=>/.exec(currentArgument);
  if (m) {
    const at = signature.names.indexOf(normalizeNamePart(m[1]));
    if (at >= 0) return at;
  }
  return commaCount;
}

// ---- document symbols (§6.7) ---------------------------------------------------------------------------------------

export type WorkspaceSymbolKind = 'class' | 'struct' | 'function' | 'module' | 'interface' | 'field' | 'variable' | 'method';

export interface WorkspaceSymbol {
  readonly name: string;
  readonly detail: string;
  readonly kind: WorkspaceSymbolKind;
  readonly start: number;
  readonly end: number;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly children: readonly WorkspaceSymbol[];
}

/** The symbol kind of an object in the outline, in Go to Symbol in Workspace and in the call hierarchy. */
export const SYMBOL_KINDS: Readonly<Record<IndexedObjectKind, WorkspaceSymbolKind>> = {
  table: 'class',
  view: 'class',
  tableType: 'struct',
  procedure: 'function',
  function: 'function',
  library: 'module',
  synonym: 'interface',
  sequence: 'variable',
};

/** The outline of one file's objects (§6.7). */
export function workspaceDocumentSymbols(objects: readonly IndexedObject[]): WorkspaceSymbol[] {
  return objects.map((o) => {
    const sel = { selectionStart: o.nameStart, selectionEnd: o.nameEnd };
    const span = (s: number | undefined, e: number | undefined): { start: number; end: number; selectionStart: number; selectionEnd: number } =>
      s !== undefined && e !== undefined ? { start: s, end: e, selectionStart: s, selectionEnd: e } : { start: o.start, end: o.start, selectionStart: o.start, selectionEnd: o.start };
    const children: WorkspaceSymbol[] = [
      ...(o.kind === 'library'
        ? (o.members ?? []).map((m) => ({
            name: m.name,
            detail: `${m.access ? `${m.access.toLowerCase()} ` : ''}${m.kind}`,
            kind: 'method' as const,
            start: m.start,
            end: m.end,
            selectionStart: m.nameStart,
            selectionEnd: m.nameEnd,
            children: [],
          }))
        : []),
      ...(o.parameters ?? []).map((p) => ({
        name: p.name,
        detail: `${p.mode} ${p.type}`,
        kind: 'variable' as const,
        ...span(p.nameStart, p.nameEnd),
        children: [],
      })),
      ...(o.columns ?? []).map((c) => ({ name: c.name, detail: c.type, kind: 'field' as const, ...span(c.nameStart, c.nameEnd), children: [] })),
    ];
    return {
      name: fullNameOf(o),
      detail: KIND_LABELS[o.kind],
      kind: SYMBOL_KINDS[o.kind],
      start: o.start,
      end: Math.max(o.end, o.nameEnd),
      ...sel,
      children,
    };
  });
}

// ---- workspace symbols (§6.11) -------------------------------------------------------------------------------------

/** One item of Go to Symbol in Workspace: an object of the index, a member of a library or a CDS type (§6.11). */
export interface WorkspaceObjectSymbol {
  /** The qualified name without quotes: `[<schema>.]<namespace>::<name>`, `<library>:<member>`. */
  readonly name: string;
  readonly kind: WorkspaceSymbolKind;
  /** What the item is: `table`, `CDS entity`, `library procedure`, ... */
  readonly container: string;
  readonly file: string;
  /** The name in the file; `0` – `0` for an object named by its file. */
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** The container of an object (§6.11): its kind, with CDS and the views of the modelers told apart. */
export function containerOf(o: IndexedObject): string {
  const cds = CDS_LANGUAGES.has(o.language);
  if (o.kind === 'table' && cds) return 'CDS entity';
  if (o.kind === 'view' && cds) return 'CDS view';
  if (o.kind === 'view') return MODELED_VIEWS.get(o.language) ?? KIND_LABELS.view;
  if (o.kind === 'tableType' && cds) return 'CDS table type';
  return KIND_LABELS[o.kind];
}

/** Whether the characters of `word` appear in `name` in order, ignoring case. */
function isSubsequence(word: string, name: string): boolean {
  let at = 0;
  for (const ch of name) {
    if (at === word.length) break;
    if (ch.toLowerCase() === word[at]) at++;
  }
  return at === word.length;
}

/** How often a long listing asks whether the request was cancelled. */
const CANCEL_CHECK_EVERY = 256;

/**
 * The items of Go to Symbol in Workspace whose name holds the first word of `query` as a subsequence (§6.11): VS Code
 * scores the rest of the query against the container and the path. Every item for an empty query. `[]` when
 * `isCancelled` says so.
 */
export function workspaceSymbols(index: SchemaIndex, query: string, isCancelled: () => boolean = () => false): WorkspaceObjectSymbol[] {
  const word = (query.trim().split(/\s+/)[0] ?? '').toLowerCase();
  const out: WorkspaceObjectSymbol[] = [];
  let seen = 0;
  const add = (symbol: WorkspaceObjectSymbol): boolean => {
    if (++seen % CANCEL_CHECK_EVERY === 0 && isCancelled()) return false;
    if (isSubsequence(word, symbol.name)) out.push(symbol);
    return true;
  };
  for (const o of index.objects()) {
    const qualified = `${o.schema ? `${o.schema}.` : ''}${fullNameOf(o, index.namespaceOf(o))}`;
    if (!add({ name: qualified, kind: SYMBOL_KINDS[o.kind], container: containerOf(o), file: o.file, nameStart: o.nameStart, nameEnd: o.nameEnd })) return [];
    for (const m of o.kind === 'library' ? (o.members ?? []) : []) {
      const member = { name: `${qualified}:${m.name}`, kind: 'method' as const, container: `library ${m.kind}`, file: o.file, nameStart: m.nameStart, nameEnd: m.nameEnd };
      if (!add(member)) return [];
    }
  }
  for (const file of index.keys()) {
    const content = index.contentOf(file);
    const tableTypes = new Set(content?.objects.filter((o) => o.kind === 'tableType').map((o) => o.name));
    for (const t of content?.types ?? []) {
      if (tableTypes.has(t.name)) continue;
      const name = t.namespace ? `${t.namespace}::${t.name}` : t.name;
      if (!add({ name, kind: 'struct', container: 'CDS type', file: t.file, nameStart: t.nameStart, nameEnd: t.nameEnd })) return [];
    }
  }
  return isCancelled() ? [] : out;
}
