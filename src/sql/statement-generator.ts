/**
 * Generate statements for database objects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`
 * (`docs/specs/diagnostics/sql-intellisense.md` §13). Pure: no `vscode` import. `vscode-statement-generator.ts`
 * offers the statements and inserts the snippets.
 *
 * The generator reads a plain description of an object ({@link StatementObject}), which {@link describeObject} takes
 * from the workspace schema index, and writes `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `CALL`, `GRANT`,
 * `REVOKE` and `DROP` statements as snippets whose values, privilege, grantee and unknown schema are tab stops.
 */
import { format } from '../formatter/formatter';
import { RESERVED } from '../formatter/keywords';
import type { ResolvedFormatterOptions } from '../formatter/options';
import { tokenize, type Token } from '../formatter/tokenizer';
import {
  fullNameOf,
  normalizeNamePart,
  type IndexedObject,
  type IndexedObjectKind,
  type ParameterMode,
  type SchemaIndex,
} from '../analyzer/schema-index';
import { workspaceTargetAt } from './workspace-intellisense';

// ---- the description (§13.2) ------------------------------------------------------------------------------------------

export interface StatementColumn {
  /** Normalized. */
  readonly name: string;
  /** A `*` does not give the column. */
  readonly hidden?: boolean;
}

export interface StatementParameter {
  /** Normalized. */
  readonly name: string;
  readonly mode: ParameterMode;
  /** The parameter has a table type. */
  readonly table?: boolean;
}

/** What the generator knows of an object (§13.2). */
export interface StatementObject {
  readonly kind: IndexedObjectKind;
  /** `null` when the schema is not known. */
  readonly schema: string | null;
  /** The name after the schema, normalized and without quotes: `ORDERS`, `app.db::Orders`, `pkg/CV_SALES`. */
  readonly name: string;
  /** A table function. */
  readonly returnsTable?: boolean;
  /** Every column in order; absent when the list is not known in full. */
  readonly columns?: readonly StatementColumn[];
  /** The primary key columns; absent without a primary key. */
  readonly primaryKey?: readonly string[];
  /** The column lists of the other unique keys. */
  readonly uniqueKeys?: readonly (readonly string[])[];
  /** Every parameter in order; absent when the list is not known in full. */
  readonly parameters?: readonly StatementParameter[];
  /** A synonym: the object it stands for; absent when it is not known. */
  readonly target?: StatementObject;
}

const READ_KINDS: ReadonlySet<IndexedObjectKind> = new Set(['table', 'view', 'tableType', 'function']);
const TYPE_PART = /"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_#$]*/y;

/** The parts of a type name as written (`"app::tt"`, `S.TT`), normalized; `undefined` for anything else. */
function typeReference(type: string): { schema?: string; name: string } | undefined {
  const parts: string[] = [];
  let at = 0;
  for (;;) {
    TYPE_PART.lastIndex = at;
    const m = TYPE_PART.exec(type);
    if (!m) return undefined;
    parts.push(normalizeNamePart(m[0]));
    at = TYPE_PART.lastIndex;
    if (at === type.length) break;
    if (type[at] !== '.') return undefined;
    at++;
  }
  if (parts.length > 2) return undefined;
  return parts.length === 2 ? { schema: parts[0], name: parts[1] } : { name: parts[0] };
}

/** The columns of `o` in full, each with a name of its own; `undefined` otherwise. */
function columnsOf(index: SchemaIndex, o: IndexedObject): StatementColumn[] | undefined {
  const result = index.resultOf(o);
  if (!result || !result.complete || result.columns.length === 0) return undefined;
  const names = new Set<string>();
  for (const c of result.columns) {
    if (!c.name || names.has(c.name)) return undefined;
    names.add(c.name);
  }
  return result.columns.map((c) => ({ name: c.name, ...(c.hidden ? { hidden: true } : {}) }));
}

/** The description of the index object `o` (§13.2). */
export function describeObject(index: SchemaIndex, o: IndexedObject): StatementObject {
  const base = { kind: o.kind, schema: o.schema, name: fullNameOf(o, index.namespaceOf(o)) };
  if (o.kind === 'synonym') {
    const followed = index.follow(o);
    return followed.complete && followed.object.kind !== 'synonym' ? { ...base, target: describeObject(index, followed.object) } : base;
  }
  const columns = READ_KINDS.has(o.kind) ? columnsOf(index, o) : undefined;
  const primaryKey = o.kind === 'table' ? index.primaryKeyOf(o) : undefined;
  const uniqueKeys = o.kind === 'table' ? index.uniqueKeys(o).slice(primaryKey ? 1 : 0) : [];
  const parameters =
    (o.kind === 'procedure' || o.kind === 'function') && o.parametersComplete !== false
      ? (o.parameters ?? []).map((p): StatementParameter => {
          const ref = typeReference(p.type);
          const kind = ref && index.resolve(ref)?.object.kind;
          const table = /^TABLE\b/i.test(p.type) || kind === 'tableType' || kind === 'table';
          return { name: p.name, mode: p.mode, ...(table ? { table: true } : {}) };
        })
      : undefined;
  return {
    ...base,
    ...(o.kind === 'function' && (o.returns === 'TABLE' || o.returnTableType) ? { returnsTable: true } : {}),
    ...(columns ? { columns } : {}),
    ...(primaryKey && primaryKey.length > 0 ? { primaryKey } : {}),
    ...(uniqueKeys.length > 0 ? { uniqueKeys } : {}),
    ...(parameters ? { parameters } : {}),
  };
}

/**
 * The index object whose name is at `offset` (§13.6): the name of an object that the file `file` defines, or a
 * reference that hover reads as an object.
 */
export function statementObjectAt(text: string, offset: number, index: SchemaIndex, file: string): IndexedObject | undefined {
  const own = index.objectsOf(file).find((o) => o.nameEnd > o.nameStart && o.nameStart <= offset && offset <= o.nameEnd);
  if (own) return own;
  const target = workspaceTargetAt(text, offset, index);
  return target?.type === 'object' ? target.object : undefined;
}

/**
 * Where a code action puts a statement in a script (§13.6): the end of the line of the `;` that ends the statement
 * holding `offset`, else the end of the text. A statement of `defined` (the objects the script creates) that holds
 * `offset` counts as a whole, with the body of a routine.
 */
export function insertionOffset(text: string, offset: number, defined: readonly IndexedObject[] = []): number {
  const outer = defined.find((o) => o.start <= offset && offset <= o.end);
  const from = outer ? Math.max(offset, outer.end - 1) : offset;
  const end = codeTokens(text).find((t) => t.text === ';' && t.start >= from);
  if (!end) return text.length;
  const lineEnd = text.slice(end.end).search(/\r?\n/);
  return lineEnd < 0 ? text.length : end.end + lineEnd;
}

// ---- statements (§13.3, §13.4)------------------------------------------------------------------------------------

export type StatementKind = 'select' | 'insert' | 'update' | 'delete' | 'upsert' | 'call' | 'grant' | 'revoke' | 'drop';

export const STATEMENT_KINDS: readonly StatementKind[] = ['select', 'insert', 'update', 'delete', 'upsert', 'call', 'grant', 'revoke', 'drop'];

export interface GeneratedStatement {
  readonly kind: StatementKind;
  /** `Generate SELECT for SALES.ORDERS`. */
  readonly title: string;
  /** The statement as a snippet, with `\n` line breaks. */
  readonly snippet: string;
  /** The statement with every tab stop at its default. */
  readonly text: string;
}

const PRIVILEGES: Readonly<Partial<Record<IndexedObjectKind, readonly string[]>>> = {
  table: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALTER', 'DROP', 'INDEX', 'REFERENCES', 'TRIGGER', 'UNMASKED', 'ALL PRIVILEGES'],
  view: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'ALTER', 'DROP', 'UNMASKED', 'ALL PRIVILEGES'],
  sequence: ['SELECT', 'DROP'],
  procedure: ['EXECUTE', 'DEBUG', 'ALTER', 'DROP'],
  function: ['EXECUTE', 'DEBUG', 'ALTER', 'DROP'],
};
/** A synonym whose target the index does not hold (§13.1). */
const SYNONYM_PRIVILEGES: readonly string[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'EXECUTE'];

const DROP_KIND: Readonly<Record<IndexedObjectKind, string>> = {
  table: 'TABLE',
  view: 'VIEW',
  tableType: 'TYPE',
  procedure: 'PROCEDURE',
  function: 'FUNCTION',
  library: 'LIBRARY',
  synonym: 'SYNONYM',
  sequence: 'SEQUENCE',
};

const PLAIN = /^[A-Z_][A-Z0-9_#$]*$/;

/** A normalized name part as SQL: bare when it may be, else in double quotes (§13.3). */
export function sqlName(name: string): string {
  return PLAIN.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

const isPublicSynonym = (o: StatementObject): boolean => o.kind === 'synonym' && o.schema === 'PUBLIC';

/** The name in a title: `<schema>.<name>`, `<name>` without a known schema. */
export function objectLabel(o: StatementObject): string {
  return o.schema !== null && !isPublicSynonym(o) ? `${o.schema}.${o.name}` : o.name;
}

/** A piece of a statement: text, or a tab stop with its default and, for a choice, its options. */
type Piece = string | { readonly value: string; readonly choices?: readonly string[] };

const value = (text = '?'): Piece => ({ value: text });

/** `[<schema>.]<name>` (§13.3). */
function objectName(o: StatementObject): Piece[] {
  if (isPublicSynonym(o)) return [sqlName(o.name)];
  return [o.schema === null ? value('"<schema>"') : sqlName(o.schema), '.', sqlName(o.name)];
}

/** `a, b, c` of pieces. */
function list<T>(items: readonly T[], piece: (item: T) => Piece[]): Piece[] {
  return items.flatMap((item, i) => (i === 0 ? piece(item) : [', ', ...piece(item)]));
}

const keyCondition = (key: readonly string[]): Piece[] =>
  key.flatMap((c, i) => [...(i === 0 ? [] : [' AND ']), `${sqlName(c)} = `, value()]);

/** The pieces of each statement that `o` takes (§13.4). */
function statementPieces(o: StatementObject): [StatementKind, Piece[]][] {
  const acts = o.kind === 'synonym' ? o.target : o;
  const name = objectName(o);
  const out: [StatementKind, Piece[]][] = [];
  const columns = acts?.columns;
  const kind = acts?.kind;

  const shown = columns?.filter((c) => !c.hidden) ?? [];
  const params = acts?.parameters;
  if (shown.length > 0 && (kind === 'table' || kind === 'view' || (kind === 'function' && acts!.returnsTable && params))) {
    const call: Piece[] = kind === 'function' ? ['(', ...list(params!, () => [value()]), ')'] : [];
    out.push(['select', ['SELECT ', ...list(shown, (c) => [sqlName(c.name)]), ' FROM ', ...name, ...call, ';']]);
  }
  if (kind === 'table') {
    // the key of UPDATE and DELETE: the primary key, else the first unique key
    const key = acts!.primaryKey ?? acts!.uniqueKeys?.[0];
    const names = columns && list(columns, (c) => [sqlName(c.name)]);
    const values = columns && list(columns, () => [value()]);
    if (names && values) out.push(['insert', ['INSERT INTO ', ...name, ' (', ...names, ') VALUES (', ...values, ');']]);
    const rest = key && columns ? columns.filter((c) => !key.includes(c.name)) : [];
    if (key && rest.length > 0) {
      out.push(['update', ['UPDATE ', ...name, ' SET ', ...list(rest, (c) => [`${sqlName(c.name)} = `, value()]), ' WHERE ', ...keyCondition(key), ';']]);
    }
    if (key) out.push(['delete', ['DELETE FROM ', ...name, ' WHERE ', ...keyCondition(key), ';']]);
    if (names && values && acts!.primaryKey) out.push(['upsert', ['UPSERT ', ...name, ' (', ...names, ') VALUES (', ...values, ') WITH PRIMARY KEY;']]);
  }
  if (kind === 'procedure' && params) {
    const args = list(params, (p) => [`${sqlName(p.name)} => `, value(p.table && p.mode === 'IN' ? '"<table>"' : '?')]);
    out.push(['call', ['CALL ', ...name, '(', ...args, ');']]);
  }
  const privileges = o.kind === 'synonym' && !acts ? SYNONYM_PRIVILEGES : kind && PRIVILEGES[kind];
  if (privileges) {
    const privilege: Piece = { value: privileges[0], choices: privileges };
    out.push(['grant', ['GRANT ', privilege, ' ON ', ...name, ' TO ', value('"<grantee>"'), ';']]);
    out.push(['revoke', ['REVOKE ', privilege, ' ON ', ...name, ' FROM ', value('"<grantee>"'), ';']]);
  }
  out.push(['drop', ['DROP ', isPublicSynonym(o) ? 'PUBLIC SYNONYM ' : `${DROP_KIND[o.kind]} `, ...name, ';']]);
  return out;
}

// ---- snippets (§13.3, §13.5) --------------------------------------------------------------------------------------

/** `text` as literal text of a snippet. */
export const escapeSnippet = (text: string): string => text.replace(/[$}\\]/g, '\\$&');
const escapeChoice = (text: string): string => text.replace(/[$}\\,|]/g, '\\$&');
const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const codeTokens = (text: string): Token[] => tokenize(text, { collapseFormatOff: false }).filter(isCode);

/** `true` when `after` has the tokens of `before`, in the same order, up to their letter case. */
function sameTokens(before: readonly Token[], after: readonly Token[]): boolean {
  return before.length === after.length && before.every((t, i) => t.type === after[i].type && t.text.toUpperCase() === after[i].text.toUpperCase());
}

/** The snippet and the default text of `pieces`, laid out by the formatter with `options` (§13.5). */
function render(pieces: readonly Piece[], options: ResolvedFormatterOptions): { snippet: string; text: string } {
  let source = '';
  const stops: { start: number; end: number; choices?: readonly string[] }[] = [];
  for (const p of pieces) {
    if (typeof p === 'string') {
      source += p;
      continue;
    }
    stops.push({ start: source.length, end: source.length + p.value.length, ...(p.choices ? { choices: p.choices } : {}) });
    source += p.value;
  }
  const before = codeTokens(source);
  const formatted = format(source, { ...options, trailingSemicolon: 'preserve', eol: '\n' }, {}, { fragment: true });
  const after = codeTokens(formatted);
  const laidOut = sameTokens(before, after);
  const text = laidOut ? formatted : source;
  const tokens = laidOut ? after : before;
  // the span of each tab stop in `text`: from its first token to its last
  const spans = stops.map((s) => {
    const first = before.findIndex((t) => t.start >= s.start);
    let last = first;
    while (before[last + 1] && before[last + 1].end <= s.end) last++;
    return { start: tokens[first].start, end: tokens[last].end, choices: s.choices };
  });
  const cased = (word: string): string => (options.keywordCase === 'lower' ? word.toLowerCase() : word);
  let snippet = '';
  let at = 0;
  spans.forEach((s, i) => {
    snippet += escapeSnippet(text.slice(at, s.start));
    snippet += s.choices
      ? `\${${i + 1}|${s.choices.map((c) => escapeChoice(cased(c))).join(',')}|}`
      : `\${${i + 1}:${escapeSnippet(text.slice(s.start, s.end))}}`;
    at = s.end;
  });
  snippet += escapeSnippet(text.slice(at));
  return { snippet, text };
}

const TITLE_WORD: Readonly<Record<StatementKind, string>> = {
  select: 'SELECT',
  insert: 'INSERT',
  update: 'UPDATE',
  delete: 'DELETE',
  upsert: 'UPSERT',
  call: 'CALL',
  grant: 'GRANT',
  revoke: 'REVOKE',
  drop: 'DROP',
};

/** The statements that `o` takes, in the order of {@link STATEMENT_KINDS} (§13.4). */
export function generateStatements(o: StatementObject, options: ResolvedFormatterOptions): GeneratedStatement[] {
  const label = objectLabel(o);
  return statementPieces(o).map(([kind, pieces]) => ({ kind, title: `Generate ${TITLE_WORD[kind]} for ${label}`, ...render(pieces, options) }));
}
