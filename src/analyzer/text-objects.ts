/**
 * The table types and tables that an SQL text creates itself `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, for the type model of
 * its routines and queries. A name is known only when one statement defines it and nothing else in the text may change
 * it, except the top-level `ALTER TABLE` and `RENAME` statements that `table-changes.ts` reads and applies in their
 * order, and a `DROP` before the definition or after the last use; every other name that the text creates, alters,
 * renames or drops is unknown.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §6.4 (objects that the text creates). Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import type { IndexedObject } from './schema-index';
import { scriptStatements } from './schema-script';
import { closeOf, codeTokens, findTop, isName, readName, splitTop, typeEnd, up, type NameRead } from './schema-tokens';
import { applyTableChange, tableStatement, type TableStatement } from './table-changes';
import { elementList, isFlexible } from './table-elements';

/** By full name (`<namespace>::<name>`): the object, or `null` when its definition is not certain. */
export type TextObjects = ReadonlyMap<string, IndexedObject | null>;

const VERB = /^(?:CREATE|ALTER|RENAME|DROP)$/;
const DDL_IN_STRING = /\b(?:CREATE|ALTER|RENAME|DROP)\b/i;
/** The most words from the verb to `TABLE`: `CREATE OR REPLACE GLOBAL TEMPORARY COLUMN TABLE`. */
const MAX_VERB_DISTANCE = 6;

/** The verb of the statement whose words lead to the `TABLE`, `VIEW`, `TYPE` or `COLUMN` at `k`; -1 without one. */
function verbBefore(code: readonly Token[], k: number): number {
  for (let j = k - 1; j >= 0 && k - j <= MAX_VERB_DISTANCE && code[j].type === 'word'; j--) if (VERB.test(up(code[j]))) return j;
  return -1;
}

/** Whether every element of the list `(` `open` ... `)` `close` is a constraint or a column with a type of its own. */
function readsInFull(code: readonly Token[], open: number, close: number): boolean {
  const names = new Set<string>();
  const items = splitTop(code, open + 1, close);
  return (
    close < code.length &&
    items.length > 0 &&
    items.every(([a, b]) => {
      const first = code[a];
      if (a >= b || !isName(first)) return false;
      if (first.type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(first))) return true;
      const name = readName(code, a)!.full;
      if ((first.type === 'word' && RESERVED.has(up(first))) || names.has(name)) return false;
      names.add(name);
      return typeEnd(code, a + 1, b) > a + 1;
    }) &&
    names.size > 0
  );
}

/** The object that the `TYPE` or `TABLE` at `noun` with the name `name` defines, or `null`. */
function definition(code: readonly Token[], verb: number, noun: number, name: NameRead): IndexedObject | null {
  const isType = up(code[noun]) === 'TYPE';
  const open = isType ? name.next + 2 : name.next;
  if (isType && (up(code[name.next]) !== 'AS' || up(code[name.next + 1]) !== 'TABLE')) return null;
  if (code[open]?.text !== '(') return null;
  const close = closeOf(code, open);
  if (!readsInFull(code, open, close)) return null;
  let stop = close + 1;
  while (stop < code.length && code[stop].text !== ';') stop++;
  const { columns, primaryKey, uniqueKeys } = elementList(code, open, close);
  const key = isType ? findTop(code, close + 1, stop, 'SEARCH') : -1;
  return {
    kind: isType ? 'tableType' : 'table',
    namespace: null,
    name: name.full,
    schema: name.schema ?? null,
    columns,
    columnsComplete: !isFlexible(code, close + 1, stop),
    ...(primaryKey ? { primaryKey } : {}),
    ...(uniqueKeys.length > 0 ? { uniqueKeys } : {}),
    ...(key >= 0 && up(code[key + 1]) === 'KEY' ? { searchKey: true as const } : {}),
    file: '',
    root: '',
    path: '',
    language: 'sql',
    start: code[verb].start,
    end: code[stop - 1].end,
    nameStart: name.start,
    nameEnd: name.end,
  };
}

/** The objects that the statements of `code`, the tokens of a text without comments, create or change. */
export function textObjects(code: readonly Token[]): TextObjects {
  const out = new Map<string, IndexedObject | null>();
  /** The names that were dropped before any other statement about them: the schema that the `DROP` names, and its end. */
  const freed = new Map<string, { readonly schema: string | null; readonly end: number }>();
  /** A second statement about a name makes it unknown. */
  const add = (name: string, object: IndexedObject | null): void => {
    freed.delete(name);
    out.set(name, out.has(name) ? null : object);
  };
  /** Whether a top-level statement may give `name` to a table: no statement before is about it, or only a `DROP`. */
  const isFree = (name: string, schema: string | null): boolean => !out.has(name) || freed.get(name)?.schema === schema;
  /** The top-level statements: the end of each by its first token. */
  let tops: Map<number, number> | undefined;
  const topEnd = (k: number): number | undefined => (tops ??= new Map(scriptStatements(code))).get(k);
  /** The tables that later top-level statements may change: the end of the last statement that defined or changed each. */
  const since = new Map<string, number>();
  /** The tokens that start each name. */
  let uses: Map<string, number[]> | undefined;
  /** Whether a token of `[a, b)` names `name`: a statement that saw the table as it was then. */
  const namedIn = (name: string, a: number, b: number): boolean => {
    if (!uses) {
      uses = new Map();
      for (let j = 0; j < code.length; j++) {
        const full = readName(code, j)?.full;
        if (full === undefined) continue;
        const at = uses.get(full);
        if (at) at.push(j);
        else uses.set(full, [j]);
      }
    }
    return uses.get(name)?.some((j) => j >= a && j < b) ?? false;
  };
  /** Whether the `DROP` at `verb` of the object `name` leaves the name known (§6.4, drops). */
  const drops = (verb: number, name: NameRead): boolean => {
    const end = topEnd(verb);
    const noun = up(code[verb + 1]);
    if (end === undefined || !/^(?:TABLE|VIEW|TYPE)$/.test(noun)) return false;
    for (let j = name.next; j < end; j++) if (code[j].text !== ';' && !/^(?:CASCADE|RESTRICT)$/.test(up(code[j]))) return false;
    const schema = name.schema ?? null;
    const o = out.get(name.full);
    if (o) return o.schema === schema && o.kind === (noun === 'TYPE' ? 'tableType' : 'table') && noun !== 'VIEW' && !namedIn(name.full, end, code.length);
    if (!isFree(name.full, schema) || namedIn(name.full, freed.get(name.full)?.end ?? 0, verb)) return false;
    out.set(name.full, null);
    freed.set(name.full, { schema, end });
    return true;
  };
  /** The table after the top-level `ALTER TABLE` or `RENAME` at `[verb, end)`, or the name unknown (§6.4, changes of a table). */
  const change = ({ table, change }: TableStatement, verb: number, end: number): void => {
    const name = table.full;
    const o = out.get(name);
    // a key of a table that the text does not create changes nothing, as in the index
    if (o === undefined && change?.kind === 'key') return;
    const last = since.get(name);
    const fits = o && change && last !== undefined && (table.schema ?? null) === o.schema && !namedIn(name, last, verb);
    const next = fits ? applyTableChange(o, change) : null;
    since.delete(name);
    freed.delete(name);
    if (change?.kind !== 'renameTable') {
      out.set(name, next);
      if (next) since.set(name, end);
      return;
    }
    out.set(name, null);
    const to = change.to.full;
    if (next && isFree(to, change.to.schema ?? next.schema)) {
      freed.delete(to);
      out.set(to, next);
      since.set(to, end);
    } else add(to, null);
  };
  for (let k = 1; k < code.length; k++) {
    const noun = up(code[k]);
    if (!/^(?:TABLE|VIEW|TYPE|COLUMN)$/.test(noun)) continue;
    const verb = verbBefore(code, k);
    if (verb < 0) continue;
    const action = up(code[verb]);
    const plainAlter = action === 'ALTER' && noun === 'TABLE' && verb === k - 1;
    if (plainAlter || (action === 'RENAME' && verb === k - 1)) {
      const end = topEnd(verb);
      const statement = end !== undefined ? tableStatement(code, verb, end) : undefined;
      if (statement) {
        change(statement, verb, end!);
        continue;
      }
      // a top-level `ALTER TABLE` that changes no column, key or name
      if (end !== undefined && plainAlter) continue;
    }
    // `RENAME COLUMN <table>.<column> TO ...`; `CREATE COLUMN TABLE` is read at `TABLE`
    if (noun === 'COLUMN' && action !== 'RENAME') continue;
    const conditional = up(code[k + 1]) === 'IF';
    const name = readName(code, conditional ? k + (up(code[k + 2]) === 'NOT' ? 4 : 3) : k + 1);
    if (!name) continue;
    if (noun === 'COLUMN') {
      if (name.schema !== undefined) add(name.schema, null);
      continue;
    }
    if (action === 'DROP' && drops(verb, name)) continue;
    const creates = action === 'CREATE' && noun !== 'VIEW' && !conditional;
    if (creates && topEnd(verb) !== undefined && isFree(name.full, name.schema ?? null)) out.delete(name.full);
    add(name.full, creates ? definition(code, verb, k, name) : null);
    const end = creates && noun === 'TABLE' && out.get(name.full) ? topEnd(verb) : undefined;
    if (end !== undefined) since.set(name.full, end);
    else since.delete(name.full);
    const renamed = action === 'RENAME' && up(code[name.next]) === 'TO' ? readName(code, name.next + 1) : null;
    if (renamed) add(renamed.full, null);
  }
  if (![...out.values()].some((o) => o)) return out;

  // `SET SCHEMA` after a definition: the name may stand for an object of the other schema.
  let schemaAt = -1;
  code.forEach((t, k) => {
    if (up(t) === 'SCHEMA' && /^(?:SET|CURRENT)$/.test(up(code[k - 1])) && isName(code[k + 1])) schemaAt = t.start;
  });
  // Dynamic SQL may create, change or drop what it names.
  const named = new Set<string>();
  for (const t of code) {
    if (t.type !== 'string' || !DDL_IN_STRING.test(t.text)) continue;
    const inner = codeTokens(t.text.slice(1, -1).replace(/''/g, "'"));
    inner.forEach((_, k) => {
      const name = readName(inner, k);
      if (name) named.add(name.full);
    });
  }
  for (const [name, object] of out) if (object && (object.start < schemaAt || named.has(name))) out.set(name, null);
  return out;
}
