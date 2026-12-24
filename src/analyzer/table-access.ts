/**
 * The database tables that the statements of a routine body change and read `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, for the
 * context rules of `HANA-SYN-029`: a trigger that changes its own table, and statements of a parallel block that use one
 * table.
 *
 * Spec: `docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-029` items 7 and 9. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { fromItems, fromSources, isQuery, readCtes, readSelect } from './query-shape';
import { closeOf, isName, readName, up } from './schema-tokens';
import { sqlFunctionBlocks } from './sql-statements';
import { findBodyEnd } from './sqlscript-symbols';

/** A table name in a statement, normalized, with its tokens `[from, to)`. */
export interface NamedTable {
  readonly schema: string | undefined;
  readonly name: string;
  readonly from: number;
  readonly to: number;
}

/** `true` when both names are written with the same schema, or both without one: `t` and `s.t` may be two tables. */
export const isSameTable = (a: NamedTable, b: NamedTable): boolean => a.name === b.name && a.schema === b.schema;

/** The table name at `k`; `undefined` for a table variable, a call, and a reserved word. */
export function namedTableAt(code: readonly Token[], k: number): NamedTable | undefined {
  if (!isName(code[k]) || (code[k].type === 'word' && RESERVED.has(up(code[k])))) return undefined;
  const name = readName(code, k)!;
  return { schema: name.schema, name: name.full, from: k, to: name.next };
}

/** The subject table of a trigger, `[first, next)` after its `ON`, when the trigger can change it: not `INSTEAD OF`. */
export function subjectTable(code: readonly Token[], from: number, subject: readonly [number, number] | null): NamedTable | undefined {
  if (!subject) return undefined;
  for (let k = from; k < subject[0]; k++) if (up(code[k]) === 'INSTEAD' && up(code[k + 1]) === 'OF') return undefined;
  return namedTableAt(code, subject[0]);
}

/** The index of the `;` that ends the statement at `k`, before `end`; the block of an `SQL FUNCTION` is part of it. */
export function statementEnd(code: readonly Token[], k: number, end = code.length): number {
  const { byBegin } = sqlFunctionBlocks(code);
  for (let j = k; j < end; j++) {
    j = byBegin.get(j)?.end ?? j;
    if (code[j]?.text === ';') return j;
  }
  return end;
}

/** Index of the word that `is` accepts, outside parentheses and `CASE ... END`, in `[a, b)`, or `-1`. */
function topIndex(code: readonly Token[], a: number, b: number, is: (w: string, k: number) => boolean): number {
  let cases = 0;
  for (let k = a; k < b; k++) {
    if (code[k].text === '(') {
      k = closeOf(code, k);
      continue;
    }
    const w = up(code[k]);
    if (!w || code[k - 1]?.text === '.') continue;
    if (w === 'CASE') cases++;
    else if (w === 'END' && cases > 0) cases--;
    else if (cases === 0 && is(w, k)) return k;
  }
  return -1;
}

/** The tokens of the `FROM` clause of the `UPDATE` in `[k, end)`; not `FOR PORTION OF APPLICATION_TIME FROM`. */
function updateFrom(code: readonly Token[], k: number, end: number): readonly [number, number] | undefined {
  const from = topIndex(code, k + 1, end, (w, j) => w === 'FROM' && !/^(?:APPLICATION_TIME|DISTINCT)$/.test(up(code[j - 1])));
  if (from < 0) return undefined;
  const stop = topIndex(code, from + 1, end, (w) => w === 'SET' || w === 'WHERE' || w === 'WITH');
  return [from + 1, stop < 0 ? end : stop];
}

/**
 * The database table that the statement `[k, end)` changes with `INSERT`, `UPDATE`, `DELETE`, `UPSERT`, `REPLACE` or
 * `MERGE INTO`; `undefined` for any other statement, a table variable, and a name that does not read.
 */
export function changedTable(code: readonly Token[], k: number, end: number): NamedTable | undefined {
  let at = k + 1;
  switch (up(code[k])) {
    case 'INSERT':
    case 'MERGE':
      if (up(code[at]) !== 'INTO') return undefined;
      return namedTableAt(code, at + 1);
    case 'UPSERT':
    case 'REPLACE':
      return namedTableAt(code, up(code[at]) === 'INTO' ? at + 1 : at);
    case 'DELETE':
      if (up(code[at]) === 'HISTORY') at++;
      return up(code[at]) === 'FROM' ? namedTableAt(code, at + 1) : undefined;
    case 'UPDATE': {
      if (up(code[at]) === 'TOP') at += 2;
      const table = namedTableAt(code, at);
      const from = table && table.schema === undefined ? updateFrom(code, k, end) : undefined;
      if (!table || !from) return table;
      // `UPDATE o SET ... FROM orders AS o`: the alias stands for its table
      const aliased = fromSources(code, from[0], from[1]).find((s) => s.alias && s.name === table.name);
      if (!aliased) return table;
      return aliased.ref && !aliased.call ? { ...table, schema: aliased.ref.schema, name: aliased.ref.name } : undefined;
    }
    default:
      return undefined;
  }
}

/** The tables that the `FROM` clause `[a, b)` names; those of its subqueries are read with their `SELECT`. */
function fromTables(code: readonly Token[], a: number, b: number): NamedTable[] {
  return fromItems(code, a, b).items.flatMap(([s, e]) => {
    const first = up(code[s]) === 'LATERAL' ? s + 1 : s;
    if (code[first]?.text === '(') {
      const close = Math.min(closeOf(code, first), e);
      return isQuery(code, first + 1, close) ? [] : fromTables(code, first + 1, close);
    }
    const table = first < e ? namedTableAt(code, first) : undefined;
    return table && code[table.to]?.text !== '(' ? [table] : [];
  });
}

/** The tables that the queries, the `FROM` clause of `UPDATE` and the `USING` of `MERGE` in `[k, end)` read. */
function tablesRead(code: readonly Token[], k: number, end: number): NamedTable[] {
  const out: NamedTable[] = [];
  const ctes = new Set<string>();
  for (let j = k; j < end; j++) {
    const w = up(code[j]);
    if (w === 'SELECT') {
      const { from } = readSelect(code, j, end);
      if (from) out.push(...fromTables(code, from[0], from[1]));
    } else if (w === 'WITH') {
      for (const { name } of readCtes(code, j, end).value.ctes) ctes.add(name);
    }
  }
  const from = up(code[k]) === 'UPDATE' ? updateFrom(code, k, end) : undefined;
  if (from) out.push(...fromTables(code, from[0], from[1]));
  if (up(code[k]) === 'MERGE') {
    const using = topIndex(code, k, end, (w) => w === 'USING');
    const source = using < 0 ? undefined : namedTableAt(code, using + 1);
    if (source && code[source.to]?.text !== '(') out.push(source);
  }
  return out.filter((t) => t.schema !== undefined || !ctes.has(t.name));
}

/** The table that a query `[k, end)` fills with `INTO <table>`; `isVariable`: the token at an index names a variable. */
function selectedInto(code: readonly Token[], k: number, end: number, isVariable: (k: number) => boolean): NamedTable | undefined {
  if (!isQuery(code, k, end) && code[k]?.text !== '(') return undefined;
  // `SELECT a INTO x FROM t`: before the `FROM` clause stand variables
  const from = topIndex(code, k, end, (w) => w === 'FROM');
  const into = from < 0 ? -1 : topIndex(code, from, end, (w) => w === 'INTO');
  const table = into < 0 ? undefined : namedTableAt(code, into + 1);
  // `INTO a, b`, `INTO a[1]`: variables
  if (!table || isVariable(into + 1) || code[table.to]?.text === ',' || code[table.to]?.text === '[') return undefined;
  return table;
}

interface TableUse {
  readonly writes: readonly NamedTable[];
  readonly reads: readonly NamedTable[];
}

const COMPOUND = /^(?:IF|FOR|WHILE|LOOP)$/;
/** Words after which a statement starts. */
const BEFORE_STATEMENT = /^(?:BEGIN|THEN|ELSE|DO|LOOP|EXECUTION|TRANSACTION)$/;

/** The index after the `IF`, loop or `END IF` / `END FOR` of the compound statement at `k`, before `end`. */
function compoundEnd(code: readonly Token[], k: number, end: number): number {
  let depth = 0;
  for (let j = k; j < end; j++) {
    if (!COMPOUND.test(up(code[j]))) continue;
    if (up(code[j - 1]) === 'END') {
      if (--depth === 0) return j + 1;
    } else if (j === k || code[j - 1].text === ';' || BEFORE_STATEMENT.test(up(code[j - 1]))) depth++;
  }
  return end;
}

/** `SEQUENTIAL EXECUTION`, `PARALLEL EXECUTION` or `AUTONOMOUS TRANSACTION` at `k`: the index after it. */
const afterModifier = (code: readonly Token[], k: number): number =>
  (/^(?:SEQUENTIAL|PARALLEL)$/.test(up(code[k])) && up(code[k + 1]) === 'EXECUTION') || (up(code[k]) === 'AUTONOMOUS' && up(code[k + 1]) === 'TRANSACTION') ? k + 2 : k;

/**
 * What each statement of the block body `[from, end)` uses. A nested `BEGIN ... END` is one statement. An `IF` and a loop
 * are left out: whether their statements run is not known.
 */
function statementUses(code: readonly Token[], from: number, end: number, isVariable: (k: number) => boolean): TableUse[] {
  const out: TableUse[] = [];
  for (let k = from; k < end; ) {
    const w = up(code[k]);
    if (code[k].text === ';') k++;
    else if (w === 'BEGIN') {
      const close = Math.min(findBodyEnd(code, k), end);
      const inner = statementUses(code, afterModifier(code, k + 1), close, isVariable);
      out.push({ writes: inner.flatMap((u) => u.writes), reads: inner.flatMap((u) => u.reads) });
      k = close + 1;
    } else if (COMPOUND.test(w)) k = compoundEnd(code, k, end);
    else {
      const stop = statementEnd(code, k, end);
      const written = changedTable(code, k, stop) ?? selectedInto(code, k, stop, isVariable);
      out.push({ writes: written ? [written] : [], reads: tablesRead(code, k, stop) });
      k = stop + 1;
    }
  }
  return out;
}

/** A table that two statements of a parallel block use, at least one of which changes it. */
export interface ParallelConflict {
  readonly table: NamedTable;
  readonly kind: 'write' | 'read';
}

/**
 * The conflicts of the block whose `BEGIN` is at `begin` (`BEGIN PARALLEL EXECUTION`), in text order: a table that an
 * earlier statement changes too, and a table that another statement changes while this one reads it.
 */
export function parallelConflicts(code: readonly Token[], begin: number, isVariable: (k: number) => boolean): ParallelConflict[] {
  const end = findBodyEnd(code, begin);
  if (end >= code.length) return [];
  // conditional compilation: which statements the block has is not known
  for (let k = begin; k < end; k++) if (code[k].text.startsWith('##')) return [];
  const uses = statementUses(code, afterModifier(code, begin + 1), end, isVariable);
  const out: ParallelConflict[] = [];
  uses.forEach((use, n) => {
    const reported: NamedTable[] = [];
    const add = (table: NamedTable, kind: ParallelConflict['kind']): void => {
      if (reported.some((t) => isSameTable(t, table))) return;
      reported.push(table);
      out.push({ table, kind });
    };
    const changes = (others: readonly TableUse[], table: NamedTable): boolean => others.some((u) => u.writes.some((t) => isSameTable(t, table)));
    for (const table of use.writes) if (changes(uses.slice(0, n), table)) add(table, 'write');
    for (const table of use.reads) {
      // a statement that changes the table itself is a conflict of the changes
      if (!use.writes.some((t) => isSameTable(t, table)) && changes(uses.filter((u) => u !== use), table)) add(table, 'read');
    }
  });
  return out.sort((a, b) => a.table.from - b.table.from);
}
