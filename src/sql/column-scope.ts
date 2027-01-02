/**
 * The tables whose columns a name in a SQL statement may read, for completion and hover
 * (docs/specs/diagnostics/workspace-index.md §6.3). The text around the cursor may be incomplete, so the position is
 * found by walking back from it: to the clause, the statement, and the queries around a subquery. Pure TypeScript, no
 * VS Code dependency.
 */
import { COLUMN_SLOT_PREV, QUERY_CLAUSES, SET_OPERATORS } from '../analyzer/keyword-sets';
import {
  cteColumns,
  sourceColumns,
  sourcesNamed,
  type QueryReader,
  type QueryCte,
  type QuerySource,
  type ResultColumn,
  type ResultColumns,
  type SystemView,
  type SystemViewReader,
} from '../analyzer/query-columns';
import { fromSources, isQuery, readCtes, readSelect, readSource } from '../analyzer/query-shape';
import { closeOf, findTop, isName, readName, up } from '../analyzer/schema-tokens';
import type { IndexedObject, ObjectReference, SchemaIndex } from '../analyzer/schema-index';
import type { TableVariableColumns } from '../analyzer/table-variable-columns';
import type { Token } from '../formatter/tokenizer';
import { isClauseWordColumn } from '../analyzer/clause-columns';

/** One query or DML statement around the position. */
interface Scope {
  readonly sources: readonly QuerySource[];
  /** The names that the select list gives its items. */
  readonly aliases: ReadonlySet<string>;
  /** The table that a DML statement changes, one of `sources`. */
  readonly changed?: QuerySource;
}

export interface ColumnPlace {
  /** The statement at the position, then the queries around it whose columns a subquery may read. */
  readonly scopes: readonly Scope[];
  /** The `WITH` queries that are visible, each after those it may read. */
  readonly ctes: readonly QueryCte[];
  /** The clause of the innermost statement: `SELECT`, `WHERE`, `ON`, ... */
  readonly clause: string;
  /** The position takes the name of a column of the changed table alone: a column list, the left side of `SET`. */
  readonly target: boolean;
}

/** A table reference with its columns. */
export interface VisibleSource {
  readonly source: QuerySource;
  /** The object of the index that the reference names (§3.3); absent for a query of the statement. */
  readonly object?: IndexedObject;
  /** The system view that the reference names, itself or through a synonym, when it names no other object of the index. */
  readonly view?: SystemView;
  /** Absent when they are not known. */
  readonly result?: ResultColumns;
}

/** The clauses of a query or DML statement whose expressions read columns. */
const EXPRESSION_CLAUSE = /^(?:SELECT|WHERE|GROUP|HAVING|ORDER|ON|SET)$/;
const CLAUSE_WORD = (w: string): boolean => QUERY_CLAUSES.includes(w) || /^(?:JOIN|ON|SET|VALUES|USING)$/.test(w);
/** Words before a `(` that holds no expression: a query, a window or a clause of its own starts there. */
const NO_EXPRESSION_PAREN = /^(?:EXISTS|OVER|GROUP|FROM|JOIN|LATERAL|HINT|TABLE|AS|WITH|LIMIT|TOP)$/;

/** One parenthesis level, read from a position back to the token that opens it. */
interface Level {
  /** The word that starts the innermost statement before the position on this level, or `-1`. */
  readonly statement: number;
  /** The last clause word before the position, after `statement`. */
  readonly clause: string;
  /** The `(` around the level, or `-1` at the start of the statement. */
  readonly open: number;
  /** The `WITH` of a `WITH` clause on the level before the position, or `-1`. */
  readonly with: number;
}

/** Words after the `UPDATE` of a trigger event or a privilege: `AFTER UPDATE OF c ON t`, `GRANT UPDATE ON t`. */
const NO_UPDATE = /^(?:SET|ON|OF|OR|EXCEPT)$/;

/**
 * The statement word at `i`, or `''`. A word of a clause (`FOR UPDATE`, `WHEN MATCHED THEN UPDATE SET`), of a trigger
 * event or a privilege, and the `REPLACE` of `CREATE OR REPLACE` are none.
 */
function statementWord(code: readonly Token[], i: number): string {
  const w = up(code[i]);
  const next = code[i + 1];
  switch (w) {
    case 'SELECT':
      return w;
    case 'MERGE':
      return up(next) === 'INTO' ? w : '';
    case 'UPDATE':
      return up(code[i - 1]) !== 'FOR' && !NO_UPDATE.test(up(next)) && (next?.type === 'var' || next?.text === ':' || isName(next)) ? w : '';
    case 'DELETE':
      return up(next) === 'FROM' || up(next) === 'HISTORY' ? w : '';
    case 'INSERT':
      return up(next) === 'INTO' ? w : '';
    case 'UPSERT':
    case 'REPLACE':
      return isName(next) && up(code[i - 1]) !== 'OR' ? w : '';
    default:
      return '';
  }
}

function levelBefore(code: readonly Token[], from: number): Level {
  let depth = 0;
  let statement = -1;
  let clause = '';
  let withAt = -1;
  let i = from - 1;
  for (; i >= 0; i--) {
    const t = code[i].text;
    if (t === ')' || t === ']') depth++;
    else if (t === '(' || t === '[') {
      if (depth === 0) break;
      depth--;
    } else if (depth === 0) {
      if (t === ';') return { statement, clause, open: -1, with: withAt };
      const w = up(code[i]);
      if (!w || code[i - 1]?.text === '.') continue;
      if (statement < 0) {
        if (statementWord(code, i)) statement = i;
        // `WITHIN GROUP (...)` is no clause
        else if (!clause && CLAUSE_WORD(w) && up(code[i - 1]) !== 'WITHIN' && !isClauseWordColumn(code, i)) clause = w;
      }
      if (withAt < 0 && w === 'WITH' && isName(code[i + 1]) && (up(code[i + 2]) === 'AS' || code[i + 2]?.text === '(')) withAt = i;
    }
  }
  return { statement, clause, open: i, with: withAt };
}

/** `true` when an operand may start before the token `k`. */
function startsOperand(code: readonly Token[], k: number): boolean {
  const prev = code[k - 1];
  const before = code[k - 2];
  if (!prev) return false;
  if (prev.text === '*') {
    // `SELECT *`, `o.*`: the item is complete
    return !!before && before.text !== ',' && before.text !== '.' && before.text !== '(' && !COLUMN_SLOT_PREV.has(up(before)) && up(code[k - 3]) !== 'TOP';
  }
  if (prev.type === 'op' || prev.text === ',') return true;
  if (prev.text === '(') return !NO_EXPRESSION_PAREN.test(up(before));
  if (prev.type === 'number') return up(before) === 'TOP';
  const w = up(prev);
  if (!COLUMN_SLOT_PREV.has(w) || before?.text === '.') return false;
  if (w !== 'WHEN' && w !== 'THEN' && w !== 'ELSE') return true;
  // `CASE` is open; a `WHEN MATCHED THEN` of `MERGE` and a branch of `IF` take a statement
  let open = 0;
  let depth = 0;
  for (let i = k - 2; i >= 0 && code[i].text !== ';'; i--) {
    const t = code[i].text;
    if (t === ')') depth++;
    else if (t === '(' && --depth < 0) break;
    if (depth > 0) continue;
    if (up(code[i]) === 'END') open--;
    else if (up(code[i]) === 'CASE' && ++open > 0) return true;
  }
  return false;
}

/** The end of the statement or subquery that starts at `i`: the `;` or the `)` after it. */
function endOf(code: readonly Token[], i: number): number {
  let depth = 0;
  for (let k = i; k < code.length; k++) {
    const t = code[k].text;
    if (t === '(') depth++;
    else if (t === ')' && --depth < 0) return k;
    else if (t === ';') return k;
  }
  return code.length;
}

/** The index of the first of `words` on the level of the statement in `[a, b)`, or `b`. */
function firstOf(code: readonly Token[], a: number, b: number, words: readonly string[]): number {
  return Math.min(b, ...words.map((w) => findTop(code, a, b, w)).filter((i) => i >= 0));
}

/** `true` when the token at `i` may follow the alias of the changed table of a DML statement. */
export const followsTarget = (code: readonly Token[], i: number): boolean =>
  !code[i] || /^[;()]$/.test(code[i].text) || AFTER_TARGET.includes(up(code[i]));

/** The words after the changed table, and after the tables of `FROM` and `USING`, of a DML statement. */
const AFTER_TARGET = ['FROM', 'SET', 'WHERE', 'USING', 'VALUES', 'SELECT', 'WITH'];
const AFTER_FROM = ['SET', 'WHERE', 'WITH'];

/** The tables of the DML statement at `i`, the changed one first; `merged` are those of a `MERGE` without it. */
function dmlSources(code: readonly Token[], i: number, word: string): { target: QuerySource | undefined; sources: QuerySource[]; merged?: QuerySource[] } {
  const end = endOf(code, i);
  const first = (a: number): QuerySource | undefined => {
    const [source] = readSource(code, a, firstOf(code, a, end, AFTER_TARGET));
    // `INSERT INTO t AS a (c1, c2)`: the list names columns of the table, not of the alias
    return source && { ...source, columns: undefined };
  };
  switch (word) {
    case 'MERGE': {
      const target = first(i + 2);
      const using = findTop(code, i, end, 'USING');
      const merged = using >= 0 ? readSource(code, using + 1, firstOf(code, using + 1, end, ['ON'])) : [];
      return { target, sources: [...(target ? [target] : []), ...merged], merged };
    }
    case 'UPDATE': {
      const a = up(code[i + 1]) === 'TOP' ? i + 3 : i + 1;
      const written = first(a);
      const from = findTop(code, a, end, 'FROM');
      const others = from >= 0 ? fromSources(code, from + 1, firstOf(code, from + 1, end, AFTER_FROM)) : [];
      // `UPDATE o SET ... FROM orders AS o`: the changed table is an item of the `FROM` clause
      const listed = written?.ref && written.ref.schema === undefined ? others.find((s) => s.name === written.ref!.name) : undefined;
      const target = listed ?? written;
      return { target, sources: [...(target && !listed ? [target] : []), ...others] };
    }
    case 'DELETE': {
      const target = first(findTop(code, i, end, 'FROM') + 1);
      return { target, sources: target ? [target] : [] };
    }
    default: {
      const target = first(up(code[i + 1]) === 'INTO' ? i + 2 : i + 1);
      return { target, sources: target ? [target] : [] };
    }
  }
}

/** The index after the table of the `INSERT INTO`, `UPSERT` or `REPLACE` at `i`: its column list starts there, when it has one. */
function afterTarget(code: readonly Token[], i: number): number {
  const at = up(code[i + 1]) === 'INTO' ? i + 2 : i + 1;
  // `INSERT INTO :lt (c1, c2)`: a table variable
  if (code[at]?.type === 'var' || code[at]?.text === ':') return at + (code[at].type === 'var' ? 1 : 2);
  let j = readName(code, at)?.next ?? -1;
  if (up(code[j]) === 'PARTITION') j = code[j + 1]?.text === '(' ? closeOf(code, j + 1) + 1 : j + 2;
  if (up(code[j]) === 'AS') j++;
  if (isName(code[j]) && !AFTER_TARGET.includes(up(code[j]))) j++;
  return j;
}

/**
 * The table that the word at `i` writes whole rows into, as it starts an `INSERT INTO`, `UPSERT`, `REPLACE` or the
 * `INSERT` of a `MERGE` without a column list; `undefined` for any other word.
 */
export function rowsWithoutList(code: readonly Token[], i: number): QuerySource | undefined {
  const word = statementWord(code, i);
  if (word === 'INSERT' || word === 'UPSERT' || word === 'REPLACE') {
    const open = afterTarget(code, i);
    // `INSERT INTO t (SELECT ...)`
    const listed = open >= 0 && code[open]?.text === '(' && !isQuery(code, open, closeOf(code, open) + 1);
    return listed ? undefined : dmlSources(code, i, word).target;
  }
  if (up(code[i]) !== 'INSERT' || up(code[i - 1]) !== 'THEN' || code[i + 1]?.text === '(') return undefined;
  const { statement } = levelBefore(code, i);
  return statement >= 0 && statementWord(code, statement) === 'MERGE' ? dmlSources(code, statement, 'MERGE').target : undefined;
}

/**
 * `true` on the left side of `SET`: `SET |`, `SET a = 1, |`, `SET (|)`. `from` is the position on the level of the
 * statement, `crossed` the parentheses between the two.
 */
function isAssigned(code: readonly Token[], from: number, crossed: number): boolean {
  const prev = code[from - 1];
  return crossed === 0 ? up(prev) === 'SET' || prev?.text === ',' : crossed === 1 && up(prev) === 'SET';
}

const NO_ALIASES: ReadonlySet<string> = new Set();

/**
 * What {@link columnPlaceAt} reads of the statements of one token list, kept for a caller that asks for many of its
 * names: a statement with a thousand columns is then read once. The places in one statement share their `sources`.
 */
export class StatementReads {
  private readonly selects = new Map<number, Scope>();
  private readonly changes = new Map<number, ReturnType<typeof dmlSources>>();
  private readonly withs = new Map<number, ReturnType<typeof readCtes>>();

  constructor(private readonly code: readonly Token[]) {}

  /** The query of the `SELECT` at `i`. */
  select(i: number): Scope {
    let hit = this.selects.get(i);
    if (!hit) {
      const { value } = readSelect(this.code, i);
      const names = value.items.flatMap((item) => (item.kind === 'column' && item.name !== undefined && item.from?.column !== item.name ? [item.name] : []));
      this.selects.set(i, (hit = { sources: value.sources, aliases: new Set(names) }));
    }
    return hit;
  }

  /** The tables of the DML statement `word` at `i`. */
  dml(i: number, word: string): ReturnType<typeof dmlSources> {
    let hit = this.changes.get(i);
    if (!hit) this.changes.set(i, (hit = dmlSources(this.code, i, word)));
    return hit;
  }

  /** The queries of the `WITH` clause at `i` that end before `end`. */
  ctes(i: number, end: number): readonly QueryCte[] {
    const known = this.withs.get(i);
    if (known && known.next <= end) return known.value.ctes;
    const read = readCtes(this.code, i, end);
    // a clause that is complete reads the same from every place behind it
    if (read.value.closed) this.withs.set(i, read);
    return read.value.ctes;
  }
}

/**
 * Where a name that stands between the tokens `k - 1` and `k` reads columns, or `null` when it reads none. `operand`:
 * the name is written without a qualifier, so it must be at the start of an operand. `reads`: those of `code`.
 */
export function columnPlaceAt(code: readonly Token[], k: number, operand = true, reads = new StatementReads(code)): ColumnPlace | null {
  if (operand && !startsOperand(code, k)) return null;
  const scopes: Scope[] = [];
  const withs: { at: number; end: number }[] = [];
  let clause = '';
  let target = false;
  /** The `ON` of a join in parentheses, `FROM (a JOIN b ON |)`. */
  let on = false;
  /** In the arguments of a type, `CAST(x AS DECIMAL(|))`; the column list of `INSERT INTO t AS a (|)` looks the same. */
  let typeArguments = false;
  let from = k;
  /** `crossed`: the parentheses between the position and the level. */
  for (let crossed = 0; ; crossed++) {
    const level = levelBefore(code, from);
    if (level.with >= 0) withs.push({ at: level.with, end: from });
    const { statement, open } = level;
    const word = statement >= 0 ? statementWord(code, statement) : '';
    if (word) {
      let here = level.clause || (word === 'SELECT' ? word : '');
      if (on && (here === 'FROM' || here === 'JOIN')) here = 'ON';
      let scope: Scope | undefined;
      if (word === 'SELECT') {
        // `ORDER BY` after a set operator sorts the whole result
        const sorts = here === 'ORDER' && SET_OPERATORS.has(setOperatorBefore(code, statement));
        if (!sorts && (EXPRESSION_CLAUSE.test(here) || !operand)) scope = reads.select(statement);
      } else {
        const { target: changed, sources, merged } = reads.dml(statement, word);
        const merges = word === 'MERGE';
        const writes = merges || word === 'UPDATE';
        const assigned = writes && here === 'SET' && isAssigned(code, from, crossed);
        // a query in the parentheses is no list, `INSERT INTO t (SELECT |)`
        const listed = crossed === 1 && scopes.length === 0 && (merges ? up(code[from - 1]) === 'INSERT' : !writes && word !== 'DELETE' && afterTarget(code, statement) === from);
        if (listed || assigned) {
          target = true;
          scope = { sources: changed ? [changed] : [], aliases: NO_ALIASES, changed };
        } else if (merges && here === 'VALUES') scope = { sources: merged!, aliases: NO_ALIASES };
        else if (EXPRESSION_CLAUSE.test(here) || (!operand && word !== 'INSERT')) scope = { sources, aliases: NO_ALIASES, changed };
      }
      if (!scope) {
        collectWiths(code, open, withs);
        break;
      }
      if (scopes.length === 0) clause = here;
      scopes.push(scope);
      on = false;
    } else if (level.clause === 'ON') on = true;
    if (open < 0) break;
    if (crossed === 0 && word === '' && up(code[open - 2]) === 'AS') typeArguments = true;
    if (code[open].text === '[') return null;
    // the query of a view or of a `WITH` clause reads nothing around it
    if (up(code[open - 1]) === 'AS') {
      if (scopes.length === 0) return null;
      collectWiths(code, open, withs);
      break;
    }
    from = open;
  }
  if (scopes.length === 0 || (typeArguments && !target)) return null;
  const ctes = withs.reverse().flatMap((w) => reads.ctes(w.at, w.end));
  return { scopes, ctes, clause, target };
}

// ---- sequences (§6.9) ----------------------------------------------------------------------------------------------

/** Words that a statement follows; `BEGIN SEQUENTIAL EXECUTION`, `BEGIN AUTONOMOUS TRANSACTION`. */
const STATEMENT_FOLLOWS = /^(?:BEGIN|EXECUTION|TRANSACTION)$/;
/** Words that only a statement without parentheses follows: in an expression, a subquery in parentheses does. */
const PLAIN_STATEMENT_FOLLOWS = /^(?:THEN|ELSE|DO|LOOP|FOR)$/;

/**
 * `true` when `<sequence>.NEXTVAL` may stand between the tokens `k - 1` and `k`: in the select list of a query that is
 * no subquery, the `VALUES` of an `INSERT` and the right side of `SET` in an `UPDATE`.
 */
export function takesSequenceValue(code: readonly Token[], k: number): boolean {
  if (!startsOperand(code, k)) return false;
  let from = k;
  for (let crossed = 0; ; crossed++) {
    const { statement, clause, open } = levelBefore(code, from);
    if (statement >= 0) {
      switch (statementWord(code, statement)) {
        case 'SELECT':
          return clause === '' && mayReadSequences(code, statement);
        case 'INSERT':
          return clause === 'VALUES' && crossed > 0;
        case 'UPDATE':
          return clause === 'SET' && !isAssigned(code, from, crossed);
        default:
          return false;
      }
    }
    // the arguments of a function: `EXTRACT(YEAR FROM |)`, but no `ORDER BY`, window or type
    if (open < 0 || code[open].text === '[' || (clause !== '' && clause !== 'FROM')) return false;
    if (NO_EXPRESSION_PAREN.test(up(code[open - 1])) || up(code[open - 2]) === 'AS') return false;
    from = open;
  }
}

/**
 * `true` when the query with the `SELECT` at `select` is a statement or the query of an `INSERT`, without `DISTINCT`,
 * `GROUP BY` and set operators.
 */
function mayReadSequences(code: readonly Token[], select: number): boolean {
  let i = select + 1;
  while (up(code[i]) === 'TOP' || up(code[i]) === 'ALL') i += up(code[i]) === 'TOP' ? 2 : 1;
  if (up(code[i]) === 'DISTINCT') return false;
  let end = readSelect(code, select).next;
  if (isGrouped(code, i, end)) return false;
  let start = select;
  let wrapped = false;
  for (;;) {
    if (SET_OPERATORS.has(setOperatorBefore(code, start)) || SET_OPERATORS.has(up(code[end]))) return false;
    const level = levelBefore(code, start);
    if (level.with >= 0) {
      const { value, next } = readCtes(code, level.with, start);
      if (value.closed && next === start) {
        start = level.with;
        continue;
      }
    }
    const prev = code[start - 1];
    if (!prev || prev.text === ';' || STATEMENT_FOLLOWS.test(up(prev))) return true;
    if (!wrapped && (prev.text === '=' || PLAIN_STATEMENT_FOLLOWS.test(up(prev)))) return true;
    // `INSERT INTO t (a, b) SELECT |`; the clause is `VALUES` or `WITH` before a subquery
    if (level.statement >= 0) return statementWord(code, level.statement) === 'INSERT' && level.clause === 'INTO';
    if (prev.text !== '(') return false;
    start--;
    end = closeOf(code, start) + 1;
    wrapped = true;
  }
}

/** `true` when the query with the tokens `[a, b)` has a `GROUP BY` of its own. */
function isGrouped(code: readonly Token[], a: number, b: number): boolean {
  for (let i = a; i < b; i++) {
    if (code[i].text === '(') i = closeOf(code, i);
    else if (up(code[i]) === 'GROUP' && up(code[i - 1]) !== 'WITHIN') return true;
  }
  return false;
}

/** The set operator before the `SELECT` at `i`, or `''`. */
function setOperatorBefore(code: readonly Token[], i: number): string {
  const w = up(code[i - 1]);
  return w === 'ALL' || w === 'DISTINCT' ? up(code[i - 2]) : w;
}

/** Adds the `WITH` clauses of the levels around `from`. */
function collectWiths(code: readonly Token[], from: number, withs: { at: number; end: number }[]): void {
  for (let at = from; at >= 0; ) {
    const level = levelBefore(code, at);
    if (level.with >= 0) withs.push({ at: level.with, end: at });
    at = level.open;
  }
}

/**
 * The index object or the system view that `ref` names, with its columns. A name with the schema of a system view is
 * certain; a bare one means an object of the index first. `bare`: else it may be the public synonym of a system view.
 */
export function databaseObject(
  ref: ObjectReference,
  index: SchemaIndex,
  systemView: SystemViewReader | undefined,
  bare = true
): Pick<VisibleSource, 'object' | 'view' | 'result'> | undefined {
  const qualified = ref.schema !== undefined ? systemView?.(ref) : undefined;
  const named = qualified ? undefined : index.resolve(ref)?.object;
  const view = qualified ?? (named ? systemView && index.synonymView(named, systemView) : bare ? systemView?.(ref) : undefined);
  if (view) return { view, result: view.result };
  const object = named && index.columnOwner(named);
  return object && { object, result: index.resultOf(object) };
}

/** `systemView` for the item `source` of a `FROM` clause: a call with a system view's name is a table function. */
export const readerFor = (source: QuerySource | undefined, systemView: SystemViewReader | undefined): SystemViewReader | undefined =>
  source?.call ? undefined : systemView;

/**
 * The table references of a place with their columns, by scope: those that the index and the system views give, and
 * those that the table variables have at the offset `at`.
 */
export function visibleSources(
  place: ColumnPlace,
  index: SchemaIndex,
  variables: TableVariableColumns,
  at: number,
  systemView?: SystemViewReader
): readonly (readonly VisibleSource[])[] {
  const changed = new Set(place.scopes.flatMap((s) => s.changed ?? []));
  const objectOf = (ref: ObjectReference, source: QuerySource): ReturnType<typeof databaseObject> =>
    // no statement changes a system view through its public synonym
    databaseObject(ref, index, readerFor(source, systemView), !changed.has(source));
  const read: QueryReader = {
    object: (ref, source) => objectOf(ref, source)?.result,
    variable: (start) => {
      const symbol = variables.symbolAt(start);
      return symbol && variables.at(symbol, at);
    },
    expression: variables.expression,
  };
  const ctes = cteColumns(place.ctes, new Map(), read);
  return place.scopes.map(({ sources }) =>
    sources.map((source) => {
      const { ref } = source;
      const named = ref && !(ref.schema === undefined && ctes.has(ref.name)) ? objectOf(ref, source) : undefined;
      return { source, object: named?.object, view: named?.view, result: sourceColumns(source, ctes, read) };
    })
  );
}

/** The reference that `qualifier` names: the innermost scope that has one counts. */
export function qualifiedSource(scopes: readonly (readonly VisibleSource[])[], qualifier: string): VisibleSource | undefined {
  for (const scope of scopes) {
    const [source] = sourcesNamed(scope.map((v) => v.source), qualifier);
    if (source) return scope.find((v) => v.source === source);
  }
  return undefined;
}

/** The column `name` of a table reference. */
export function columnNamed(source: VisibleSource, name: string): ResultColumn | undefined {
  return name === '' ? undefined : source.result?.columns.find((c) => c.name === name);
}

/**
 * The column that `name` reads without a qualifier: the innermost scope that has the name counts, and it must have it
 * in one table reference alone.
 */
export function unqualifiedColumn(
  place: ColumnPlace,
  scopes: readonly (readonly VisibleSource[])[],
  name: string
): { source: VisibleSource; column: ResultColumn } | undefined {
  // `ORDER BY <alias>` reads the select list
  if (/^(?:ORDER|GROUP|HAVING)$/.test(place.clause) && place.scopes[0].aliases.has(name)) return undefined;
  for (const scope of scopes) {
    const hits = scope.flatMap((source) => {
      const column = columnNamed(source, name);
      return column ? [{ source, column }] : [];
    });
    if (hits.length > 0) return hits.length === 1 ? hits[0] : undefined;
  }
  return undefined;
}
