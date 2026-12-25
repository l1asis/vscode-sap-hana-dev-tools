/**
 * The names of a SQL or SQLScript text `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: which words are columns, aliases, parameter
 * labels or database objects, where the position alone makes that certain. Most SAP HANA keywords are not reserved, so
 * `type`, `date`, `key` or `comment` may be either.
 *
 * One pass over the tokens keeps a clause per parenthesis level, so incomplete statements read as far as they go and the
 * work grows with the length of the text. A word without a certain position gets no entry: it is a keyword, or a name
 * that the reader does not know.
 *
 * Spec: docs/specs/grammars/sql-sqlscript.md §3.4.6. Pure TypeScript, no `vscode` import.
 */
import { KEYWORDS, RESERVED, STATEMENT_NOUNS, TYPES } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { isColumnName, openParen, type Paren } from './column-slots';
import { SYS_FUNCTIONS } from './function-signatures';
import {
  CLAUSE_OR_COLUMN_WORDS,
  COLUMN_LIST_CONSTRAINT_STARTERS,
  COLUMN_SLOT_PREV,
  COMPOUND_BOUNDARY_PREV_WORDS,
  DDL_KEYWORDS,
  DROP_NAME_NOUNS,
  HIERARCHY_CLAUSE_FUNCTIONS,
  HIERARCHY_CLAUSE_STARTERS,
  JOIN_STARTERS,
  NON_ALIAS,
  QUERY_CLAUSES,
  SET_OPERATORS,
  TABLE_CONSTRAINT_STARTERS,
  TABLE_VARIABLE_METHODS,
} from './keyword-sets';
import { withoutMacroLines } from './macro-branches';
import { normalizeNamePart } from './schema-index';
import { closeOf, isName, splitTop, up } from './schema-tokens';
import { isJoinCardinalityAt } from './sql-clauses';
import { isCaseJoinAt } from './sql-lexical';
import { sqlFunctionBlocks, type SqlFunctionBlocks } from './sql-statements';

/**
 * `label`: of an argument (`f(x => 1)`) or a block (`load: BEGIN`). `definition`: the name that a `CREATE` statement or an
 * HDI artifact defines. `object`: any other name of an object, a user or a routine argument.
 */
export type SqlNameRole = 'column' | 'alias' | 'label' | 'object' | 'definition';

/** What the position of a database object takes. `query`: the name is that of a `WITH` query of the statement. */
export type SqlObjectRole = 'relation' | 'table-function' | 'procedure' | 'sequence' | 'library' | 'query';

export type SqlTableAccess = 'read' | 'write';

/** A reference to a database object: the tokens `[first, last]` of `<part> {. <part>}`, with a `::` part at the end. */
export interface SqlObjectName {
  readonly role: SqlObjectRole;
  /**
   * A table reference of a query or a `MERGE` source (`read`), or the table that the statement changes (`write`); absent
   * where a statement names a table for something else (`LOCK TABLE t`, `REFERENCES t`).
   */
  readonly access?: SqlTableAccess;
  readonly tokens: readonly Token[];
}

export interface SqlNames {
  /** The role of each word and double-quoted identifier that is a name, by its start. */
  readonly names: ReadonlyMap<number, SqlNameRole>;
  /** The references to database objects, in text order. */
  readonly objects: readonly SqlObjectName[];
}

/**
 * `list`: a select list. `from`: table references. `on`: the condition of a join. `expression`: any other operands.
 * `with`: the names of the `WITH` queries. `other`: nothing that the reader takes names from.
 */
type Clause = 'list' | 'from' | 'on' | 'expression' | 'with' | 'other';

/** A statement or a parenthesis in it. */
interface Level {
  clause: Clause;
  /** The parenthesis of an expression; absent at the level of a statement or a query. */
  readonly paren?: Paren;
  /** A `SELECT` came before: `FROM` starts its table references. */
  query: boolean;
  /** The statement changes a table: `SET` starts its assignments, `USING` a table reference. */
  target: boolean;
  /** The next token starts a table reference, or a `WITH` query. */
  item: boolean;
  /** That table reference is the changed table of `INSERT INTO` or `UPDATE`: a list of columns may follow it. */
  changed: boolean;
  /** That table reference is the table that the statement changes, with `DELETE FROM` too. */
  write: boolean;
  /** Index of the last token of a table reference: an alias may follow it. */
  itemEnd: number;
  /** Open `CASE` expressions. */
  cases: number;
  /** Open `CASE JOIN`s. */
  caseJoins: number;
  /** The arguments of a hierarchy function: `SOURCE` takes a table reference. */
  hierarchy?: true;
  /** The arguments of `XMLTABLE` after its `COLUMNS`: each `,` starts a column definition. */
  columns?: true;
  /** One association of `WITH ASSOCIATIONS (...)`: a `,` starts the next one, not a table reference. */
  associations?: true;
}

/** Made for every parenthesis: a plain literal, since a spread is several times slower. */
const level = (clause: Clause, paren?: Paren): Level => ({ clause, paren, query: false, target: false, item: false, changed: false, write: false, itemEnd: -1, cases: 0, caseJoins: 0 });

const NILADIC: ReadonlySet<string> = new Set([...SYS_FUNCTIONS].flatMap(([name, entries]) => (entries.some((f) => f.kind === 'niladic') ? [name] : [])));

/** Words that are no name without double quotes, wherever they stand. `DEFAULT` stands for a value (`VALUES (DEFAULT)`). */
const isKeyword = (w: string): boolean => RESERVED.has(w) || NILADIC.has(w) || w === 'DEFAULT';

/** What follows the name of the object in `ALTER <kind> <name> ...`, `DROP <kind> <name> ...` or `COMMENT ON <kind> <name>`. */
const FOLLOWS_OBJECT =
  /^(?:ADAPTER|ADD|ALTER|ANONYMIZATION|AUDITING|CASCADE|CLEAR|CONNECT|CREDENTIAL|DISABLE|DROP|EDGE|ENABLE|FORCE|IDENTIFIED|INCREMENT|LANGUAGE|LIKE|LOAD|MAXVALUE|MERGE|MINVALUE|MOVE|NO|PARTITION|PRELOAD|RENAME|RESET|START|TO|UNLOAD|UNSET)$/;

/** Kinds of objects that a name follows, next to those of `DROP_NAME_NOUNS`: `AUDIT POLICY p`, `WORKLOAD CLASS c`. */
const isNamedKind = (w: string): boolean => DROP_NAME_NOUNS.has(w) || /^(?:CLASS|DATABASE|EXCHANGER|FILTER|MAPPING|POLICY|PROVIDER|SOURCE|WORKSPACE)$/.test(w);

/** A statement may start after `t`. */
const startsAfter = (t: Token | undefined): boolean => !t || t.text === ';' || COMPOUND_BOUNDARY_PREV_WORDS.has(up(t));

/** The block of an `SQL FUNCTION`, with what the reader knew of the query around it. */
interface EmbeddedBlock {
  readonly levels: Level[];
  readonly queries: Set<string>;
  /** Index of its `END`; `-1`: it has none. */
  readonly end: number;
}

class NameReader {
  readonly names = new Map<number, SqlNameRole>();
  readonly objects: SqlObjectName[] = [];
  private levels: Level[] = [level('other')];
  /** Index of the `(` of a list of column names or definitions that the tokens before it announce. */
  private listAt = -1;
  /** The `WITH` queries of the statement, normalized. */
  private queries = new Set<string>();
  /** `SQL FUNCTION` was read as a table reference: the next `BEGIN` opens its block. */
  private embedded = false;
  /** The open blocks of `SQL FUNCTION`, innermost last. */
  private readonly blocks: EmbeddedBlock[] = [];
  private readonly functionBlocks: SqlFunctionBlocks;
  /** The statement grants or revokes: `TO` and `FROM` take users and roles. */
  private grants = false;
  /** Open `{` of a JSON object (`VALUES ({id: 1})`). */
  private objectDepth = 0;

  constructor(private readonly code: readonly Token[]) {
    this.functionBlocks = sqlFunctionBlocks(code);
  }

  private top(): Level {
    return this.levels[this.levels.length - 1];
  }

  private mark(i: number, role: SqlNameRole): void {
    const t = this.code[i];
    if (isName(t) && !RESERVED.has(up(t)) && !this.names.has(t.start)) this.names.set(t.start, role);
  }

  /** The index of the last part of the name `<part> {. <part>}` at `i`. */
  private pathEnd(i: number): number {
    let last = i;
    while (this.code[last + 1]?.text === '.' && isName(this.code[last + 2])) last += 2;
    return last;
  }

  run(): void {
    const { code } = this;
    for (let k = 0; k < code.length; k++) {
      const t = code[k];
      if (t.text === ';') {
        this.levels = [level('other')];
        this.listAt = -1;
        this.queries.clear();
        this.grants = false;
        this.embedded = false;
        this.objectDepth = 0;
      } else if (this.blockEdge(k)) continue;
      else if (t.text === '{') this.objectDepth++;
      else if (t.text === '}') this.objectDepth = Math.max(0, this.objectDepth - 1);
      else if (this.isObjectKey(k)) this.mark(k, 'column');
      else if (t.text === '(') this.open(k);
      else if (t.text === ')') {
        if (this.levels.length > 1) this.levels.pop();
        const top = this.top();
        if (top.clause === 'from' && !top.item) top.itemEnd = k;
      } else if (t.text === ',') this.comma(k);
      else if (isName(t) && !this.isVariable(k)) k = this.name(k);
      else if (this.top().item) {
        this.top().item = false;
        // `FROM :lt o`, `FROM :"Lt" o`; not `FOR PORTION OF APPLICATION_TIME FROM '...' TO '...'`
        if (!this.isVariable(k)) continue;
        if (t.type !== 'var') k++;
        this.top().itemEnd = k;
        // `INSERT INTO :lt (a, b)`
        if (this.top().changed && code[k + 1]?.text === '(') this.listAt = k + 1;
      }
    }
  }

  /**
   * The `BEGIN` at `k` opens the block of an `SQL FUNCTION`, or the `END` at `k` closes it: the reader leaves the query
   * around the block, or goes on with it. An alias may follow the `END`.
   */
  private blockEdge(k: number): boolean {
    const { code, blocks } = this;
    if (this.embedded && up(code[k]) === 'BEGIN' && code[k - 1]?.text !== '.') {
      this.embedded = false;
      blocks.push({ levels: this.levels, queries: this.queries, end: this.functionBlocks.byBegin.get(k)?.end ?? -1 });
      this.levels = [level('other')];
      this.queries = new Set();
      return true;
    }
    const block = blocks[blocks.length - 1];
    if (block?.end !== k) return false;
    blocks.pop();
    this.levels = block.levels;
    this.queries = block.queries;
    this.listAt = -1;
    this.top().itemEnd = k;
    return true;
  }

  private isVariable(k: number): boolean {
    const t = this.code[k];
    return t.type === 'var' || (t.text === ':' && this.code[k + 1]?.type === 'qident' && this.code[k + 1].start === t.end);
  }

  /** The key of a JSON object: `{id: 1, state::s, tag:t}`. */
  private isObjectKey(k: number): boolean {
    const { code } = this;
    const next = code[k + 1];
    return this.objectDepth > 0 && isName(code[k]) && /^[{,]$/.test(code[k - 1]?.text ?? '') && (next?.text === ':' || next?.type === 'var' || next?.type === 'sysvar');
  }

  private comma(k: number): void {
    const top = this.top();
    if (top.columns) this.xmlColumn(k + 1);
    else if (top.associations) {
      this.levels.pop();
      this.association(k + 1);
    } else if (top.paren) top.paren.argument++;
    else if (top.cases === 0 && (top.clause === 'from' || top.clause === 'on')) this.item(top, 'from');
    else if (top.clause === 'with') top.item = true;
  }

  /**
   * `true` when a statement may start at `k`: also after `BEGIN PARALLEL EXECUTION` and `BEGIN AUTONOMOUS TRANSACTION`,
   * after the conditions of a handler (`DECLARE EXIT HANDLER FOR SQLEXCEPTION UPDATE t ...`) and after an annotation
   * (`@AnalyzerSuppress('...') UPDATE t ...`).
   */
  private startsStatement(k: number): boolean {
    const { code } = this;
    if (startsAfter(code[k - 1])) return true;
    const option = `${up(code[k - 2])} ${up(code[k - 1])}`;
    if (/^(?:PARALLEL|SEQUENTIAL) EXECUTION$|^AUTONOMOUS TRANSACTION$/.test(option)) return true;
    let i = k - 1;
    if (code[i].text === ')') {
      while (i > 0 && code[i].text !== '(') i--;
      return code[i - 2]?.text === '@';
    }
    while (isName(code[i]) ? up(code[i]) !== 'FOR' : code[i]?.type === 'number' || code[i]?.text === ',') i--;
    return i < k - 1 && up(code[i]) === 'FOR' && up(code[i - 1]) === 'HANDLER';
  }

  /** The statement changes the table that the next token names. */
  private changes(top: Level): void {
    top.target = true;
    this.item(top, 'from');
    top.changed = true;
    top.write = true;
  }

  private item(top: Level, clause: 'from' | 'with'): void {
    top.clause = clause;
    top.item = true;
    top.write = false;
    top.itemEnd = -1;
  }

  // ---- parentheses ---------------------------------------------------------------------------------------------------

  private open(k: number): void {
    const { code } = this;
    const top = this.top();
    const prev = up(code[k - 1]);
    if (k === this.listAt || this.announcesList(k, prev)) {
      this.columnList(k);
      // `CREATE VIEW v (a, b) (IN p INT)`
      const close = closeOf(code, k);
      if (k === this.listAt && code[close + 1]?.text === '(') this.listAt = close + 1;
    }
    // `WITH EXPRESSION MACROS (SUM(a) AS total)`, `MEASURES (SUM(a) AS total)` of a hierarchy function
    if (prev === 'MACROS' || prev === 'MEASURES') {
      this.levels.push(level('list'));
      return;
    }
    // not the `WITH` query `associations (a) AS (...)`
    if (prev === 'ASSOCIATIONS' && up(code[k - 2]) === 'WITH' && k !== this.listAt) {
      this.association(k + 1);
      return;
    }
    const next = up(code[k + 1]);
    const inHierarchy = HIERARCHY_CLAUSE_FUNCTIONS.has(prev);
    if (top.item) {
      // a derived table, or a join in parentheses
      top.item = false;
      let first = k + 1;
      while (code[first]?.text === '(') first++;
      const inner = level('other');
      if (!/^(?:SELECT|WITH)$/.test(up(code[first]))) this.item(inner, 'from');
      this.levels.push(inner);
    } else if (next === 'SELECT' || next === 'WITH') this.levels.push(level('other'));
    else if (top.clause === 'list' || top.clause === 'on' || top.clause === 'expression') this.levels.push(level('expression', /^(?:VALUES|SETS)$/.test(prev) ? { argument: 0 } : openParen(code, k, 0, isKeyword)));
    else if (prev === 'CHECK') this.levels.push(level('expression', { argument: 0 }));
    else if (top.clause === 'from' && !this.isSpecialCall(k - 1)) this.levels.push(level('expression', { argument: 0, tables: true }));
    // `PARTITION BY RANGE (YEAR(a))`, `n = RECORD_COUNT(a)`
    else if (top.clause === 'other' && SYS_FUNCTIONS.has(prev) && !TYPES.has(prev) && !inHierarchy) this.levels.push(level('expression', openParen(code, k, 0, isKeyword)));
    else this.levels.push(level('other'));
    if (inHierarchy) this.top().hierarchy = true;
  }

  /**
   * Opens the level of the association at `k`: `[<cardinality>] JOIN <target> ...`, whose `JOIN` starts a table reference,
   * or `[[<schema>.]<table>.]<association> [AS <alias>]`, an association that the view passes on.
   */
  private association(k: number): void {
    const { code } = this;
    this.levels.push({ ...level('other'), associations: true });
    if (!isName(code[k]) || up(code[k]) === 'JOIN' || (/^(?:MANY|ONE)$/.test(up(code[k])) && up(code[k + 1]) === 'TO')) return;
    const last = this.pathEnd(k);
    const next = code[last + 1];
    // a word that no association ends after: a statement that is still being typed
    if (next && !/^[,)]$/.test(next.text) && up(next) !== 'AS') return;
    for (let i = k; i <= last; i += 2) this.mark(i, 'column');
    if (up(next) === 'AS') this.mark(last + 2, 'alias');
  }

  /** `<name> <type> PATH '...'` or `<name> FOR ORDINALITY` at `k`, a column of `XMLTABLE`. */
  private xmlColumn(k: number): void {
    if (isName(this.code[k + 1])) this.mark(k, 'column');
  }

  /** The call of the function at `i` takes clauses rather than arguments, or it is no call. */
  private isSpecialCall(i: number): boolean {
    const w = up(this.code[i]);
    return !isName(this.code[i]) || NON_ALIAS.has(w) || HIERARCHY_CLAUSE_FUNCTIONS.has(w) || SYS_FUNCTIONS.has(w);
  }

  /**
   * `PRIMARY KEY (`, `UNIQUE (`, `PARTITION BY HASH (`, `JOIN t USING (`, `INSERT (` of `MERGE`, `TABLE (`, `ROW (`, `ADD (`,
   * `PERIOD FOR SYSTEM_TIME (`, `COLUMNS (` of `JSON_TABLE`, `LEVELS (` of a hierarchy, `MASK (`, `:lt.(`.
   */
  private announcesList(k: number, prev: string): boolean {
    if (this.code[k - 1]?.text === '.') return true;
    if (this.code[k - 2]?.text === '.') return false;
    switch (prev) {
      case 'ALTER':
      case 'DROP':
      case 'ROW':
      case 'COLUMNS':
      case 'LEVELS':
      case 'MASK':
      case 'PRELOAD':
      case 'SYSTEM_TIME':
      case 'APPLICATION_TIME':
      case 'KEY':
      case 'UNIQUE':
      case 'HASH':
      case 'RANGE':
      case 'INSERT':
      case 'ADD':
      case 'TABLE':
        return true;
      case 'SERIES':
        // `PERIOD FOR SERIES (<column>)`
        return up(this.code[k - 2]) === 'FOR';
      case 'USING':
        return this.top().clause === 'from';
      default:
        return false;
    }
  }

  /** The column names and definitions of the list `(` `open` ... `)`. */
  private columnList(open: number): void {
    const { code } = this;
    for (const [from, e] of splitTop(code, open + 1, closeOf(code, open))) {
      // `CREATE VIEW v (IN p INT)`
      const s = /^(?:IN|OUT|INOUT)$/.test(up(code[from])) ? from + 1 : from;
      const w = up(code[s]);
      // `COLUMNS (NESTED PATH '$.a' COLUMNS (...))`
      if (w === 'NESTED' && up(code[s + 1]) === 'PATH') continue;
      if (s >= e || !isName(code[s]) || RESERVED.has(w) || code[s + 1]?.text === '.') continue;
      // a name alone, with its order, or with a type after it
      const alone = e === s + 1 || (e === s + 2 && /^(?:ASC|DESC)$/.test(up(code[s + 1])));
      if (alone || (isName(code[s + 1]) && !TABLE_CONSTRAINT_STARTERS.has(w) && !COLUMN_LIST_CONSTRAINT_STARTERS.has(w))) this.mark(s, 'column');
    }
  }

  // ---- names ---------------------------------------------------------------------------------------------------------

  /** Reads the name or keyword at `k`; returns the index of its last token. */
  private name(k: number): number {
    const { code } = this;
    const top = this.top();
    // `:lt.type`, `f(x).type`; `:lt.DELETE(...)` is a method
    if (code[k - 1]?.text === '.') {
      const last = this.pathEnd(k);
      const call = code[last + 1]?.text === '(';
      for (let i = k; i <= last; i += 2) if (!(i === last && (call || TABLE_VARIABLE_METHODS.has(up(code[i]))))) this.mark(i, 'column');
      return last;
    }
    // `f(x => 1)`; not the type of a parameter (`DO (IN x INT => 1)`)
    if (code[k + 1]?.text === '=>' && /^[(,]$/.test(code[k - 1]?.text ?? '')) {
      this.mark(k, 'label');
      return k;
    }
    // a name that the words before it announced
    if (this.names.has(code[k].start) && code[k + 1]?.text !== '.') return k;
    if (this.isBlockLabel(k)) {
      this.mark(k, 'label');
      return k;
    }
    const last = this.pathEnd(k);
    // `lib:member`, `lib:"member"`, `lt.(a, b).DELETE(1)`
    const next = code[last + 1];
    const isMember = next?.type === 'var' || (next?.text === ':' && code[last + 2]?.type === 'qident' && code[last + 2].start === next.end);
    if ((isMember && next?.start === code[last].end) || (next?.text === '.' && code[last + 2]?.text === '(')) {
      for (let i = k; i <= last; i += 2) this.mark(i, 'object');
      return last;
    }
    // `SELECT t.* FROM t`
    if (code[last + 1]?.text === '.' && code[last + 2]?.text === '*') {
      for (let i = k; i <= last; i += 2) this.mark(i, 'column');
      return last + 2;
    }
    if (top.item) {
      const end = top.clause === 'with' ? this.withQuery(k, top) : this.relation(k, last, top);
      if (end >= 0) return end;
    }
    if (last > k) return this.path(k, last);
    if (this.isOperand(k, top)) {
      this.mark(k, 'column');
      return k;
    }
    if (this.isAlias(k, top)) {
      this.mark(k, 'alias');
      if (top.clause === 'from' && code[k + 1]?.text === '(') this.listAt = k + 1;
      top.itemEnd = -1;
      return k;
    }
    return code[k].type === 'word' ? this.keyword(k, up(code[k]), top) : k;
  }

  /** `<label>: BEGIN`, `END <label>;`; the word after the `END` of an `SQL FUNCTION` is an alias. */
  private isBlockLabel(k: number): boolean {
    const { code } = this;
    if (code[k + 1]?.text === ':') return /^(?:BEGIN|LOOP|WHILE|FOR)$/.test(up(code[k + 2]));
    return code[k + 1]?.text === ';' && up(code[k - 1]) === 'END' && this.top().itemEnd !== k - 1 && this.top().cases === 0 && !/^(?:IF|LOOP|WHILE|FOR|CASE)$/.test(up(code[k]));
  }

  /** `<part>.<part>` outside an object position: a column with its qualifier, a sequence value, or a function. */
  private path(k: number, last: number): number {
    const { code } = this;
    const sequence = last > k && /^(?:NEXTVAL|CURRVAL)$/.test(up(code[last]));
    const call = code[last + 1]?.text === '(';
    for (let i = k; i <= last; i += 2) if (i < last || !call) this.mark(i, sequence ? 'object' : 'column');
    if (sequence) this.objects.push({ role: 'sequence', tokens: code.slice(k, last - 1) });
    return last;
  }

  /** The operand of an expression at `k`, when it is certain to be a column (`column-slots.ts`). */
  private isOperand(k: number, top: Level): boolean {
    // `FROM t[type < 5]`, `:la[i]`
    if (this.code[k - 1]?.text === '[') return (this.code[k + 1]?.type === 'op' || this.code[k + 1]?.text === ']') && !isKeyword(up(this.code[k]));
    if (top.clause !== 'list' && top.clause !== 'on' && top.clause !== 'expression') return false;
    const { code } = this;
    const prev = up(code[k - 1]);
    // `JSON_QUERY(... WITH WRAPPER)`
    if (prev === 'WITH') return false;
    // `SCORE('x' IN c EXACT ...)`, `LOCATE_REGEXPR('x' IN c FROM 2)`
    if (prev === 'IN' && top.paren?.call) return !isKeyword(up(code[k]));
    // `CAST(a AS DATE)`
    if (code[k - 1]?.text === '(' && up(code[k - 2]) === 'CAST' && up(code[k + 1]) === 'AS') return !isKeyword(up(code[k]));
    const next = code[k + 1]?.text;
    // `SELECT a, type t FROM u`: the select list ends after the alias
    const end = next === ';' || next === ']' || next === '[' || this.endsHierarchyClause(k + 1) ? k + 1 : top.clause === 'list' && !top.paren && up(code[k + 2]) === 'FROM' ? k + 2 : code.length;
    // the argument of a user-defined function may be a table: a name in any case
    const paren = top.paren?.tables ? { argument: top.paren.argument } : top.paren;
    return isColumnName(code, [k, k], [0, end], paren, top.clause === 'list' && !top.paren && top.cases === 0, isKeyword);
  }

  /** `SIBLING ORDER BY a NO CACHE`, `JOIN t ON h.a = t.a MEASURES (...)`: a clause of a hierarchy function starts at `i`. */
  private endsHierarchyClause(i: number): boolean {
    return !!this.top().hierarchy && HIERARCHY_CLAUSE_STARTERS.has(up(this.code[i]));
  }

  /** `true` at an alias of a select item or of a table reference, with or without `AS`. */
  private isAlias(k: number, top: Level): boolean {
    if (top.cases > 0) return false;
    const { code } = this;
    const w = up(code[k]);
    const as = up(code[k - 1]) === 'AS';
    if (w && RESERVED.has(w)) return false;
    const next = code[k + 1];
    const continues = NON_ALIAS.has(w) && !CLAUSE_OR_COLUMN_WORDS.has(w);
    if (top.paren) return false;
    if (top.clause === 'list') {
      const ends = !next || next.text === ',' || next.text === ';' || next.text === ')' || up(next) === 'FROM' || up(next) === 'INTO';
      if (!ends) return false;
      return as || (!continues && this.endsOperand(k - 1));
    }
    if (top.clause !== 'from' || top.itemEnd < 0) return false;
    // `t AS OF COMMIT ID 1`, `t FOR SYSTEM_TIME AS OF ...`
    if (as) return top.itemEnd === k - 2 && w !== 'OF';
    // `t EXACT ONE TO MANY JOIN u`; `t ONE JOIN u` has an alias
    if (top.itemEnd !== k - 1 || continues || isJoinCardinalityAt(code, k)) return false;
    const n = up(next);
    return !next || /^[;,)]$/.test(next.text) || RESERVED.has(n) || NON_ALIAS.has(n) || JOIN_STARTERS.includes(n) || QUERY_CLAUSES.includes(n);
  }

  /** `true` when the token at `i` ends an operand, so that the word after it is an alias. */
  private endsOperand(i: number): boolean {
    const t = this.code[i];
    if (!t) return false;
    if (t.type === 'op') return false;
    if (t.type === 'punct') return t.text === ')' || t.text === ']';
    if (t.type !== 'word') return true;
    const w = up(t);
    return w === 'END' || this.names.has(t.start) || (!RESERVED.has(w) && !COLUMN_SLOT_PREV.has(w) && !NON_ALIAS.has(w));
  }

  // ---- object positions ----------------------------------------------------------------------------------------------

  /** The table reference at `k`; returns the index of its last token, or `-1` when there is none. */
  private relation(k: number, last: number, top: Level): number {
    const { code } = this;
    const w = up(code[k]);
    if (last === k && w === 'LATERAL') return k;
    const { changed } = top;
    const access = top.write ? 'write' : 'read';
    top.item = false;
    top.changed = false;
    if (last === k && w === 'SQL' && up(code[k + 1]) === 'FUNCTION' && (code[k + 2]?.text === '(' || up(code[k + 2]) === 'RETURNS')) {
      this.embedded = true;
      return k + 1;
    }
    if (last === k && RESERVED.has(w)) return -1;
    const call = code[this.objectEnd(last) + 1]?.text === '(' && !changed;
    // `FROM JSON_TABLE(...)`, `FROM SYS.F(...)`
    if (call && (last === k || (last === k + 2 && w === 'SYS')) && this.isSpecialCall(last)) return last;
    const end = this.object(call ? 'table-function' : 'relation', k, last, access);
    top.itemEnd = end;
    if (changed && code[end + 1]?.text === '(') this.listAt = end + 1;
    return end;
  }

  /** The end of a name whose last part is at `last`: the `::` part of an undelimited `app::orders` is a token of its own. */
  private objectEnd(last: number): number {
    const t = this.code[last + 1];
    return t?.type === 'sysvar' && t.start === this.code[last].end ? last + 1 : last;
  }

  /**
   * Records the database object `[k, last]`; returns the index of its last token. A built-in object is none: the grammar
   * knows its name (`CALL SPARQL_EXECUTE(...)`, `SYS.SQLSCRIPT_LOGGING_TABLE_TYPE`), and so is a library member. `CALL`
   * calls no function, so the name of a built-in function after it is a procedure of the user (`CALL log(1)`).
   */
  private object(role: SqlObjectRole, k: number, last: number, access?: SqlTableAccess): number {
    for (let i = k; i <= last; i += 2) this.mark(i, 'object');
    const end = this.objectEnd(last);
    const w = up(this.code[last]);
    const next = this.code[end + 1];
    if (w.includes(':') || (next && next.start === this.code[end].end && (next.type === 'var' || next.text === ':'))) return end;
    if ((last === k || (last === k + 2 && normalizeNamePart(this.code[k].text) === 'SYS')) && (/^SQLSCRIPT_/.test(w) || (role === 'procedure' && !!SYS_FUNCTIONS.get(w)?.some((f) => f.kind === 'procedure')))) return end;
    if (role === 'relation' && end === k && this.queries.has(normalizeNamePart(this.code[k].text))) role = 'query';
    this.objects.push({ role, ...(access ? { access } : {}), tokens: this.code.slice(k, end + 1) });
    return end;
  }

  /** The object after the keyword at `k`: `CALL <name>`, `REFERENCES <name>`. */
  private objectAfter(k: number, role: SqlObjectRole, access?: SqlTableAccess): number {
    const { code } = this;
    const i = k + 1;
    if (!isName(code[i])) return k;
    const last = this.pathEnd(i);
    if (last === i && RESERVED.has(up(code[i]))) return k;
    return this.object(role, i, last, access);
  }

  /** `SEARCH <column> FROM`, `SEARCH NEAREST NEIGHBORS <n> <column> FROM` of a text mining function. */
  private isSearched(k: number): boolean {
    return [k - 2, k - 5].some((i) => up(this.code[i]) === 'SEARCH');
  }

  /** The table after the `ON` at `k`: `INDEX i ON t (a)`, `AFTER INSERT ON t FOR EACH ROW`, `GRANT SELECT ON t TO u`. */
  private tableOn(k: number, prev: string): number {
    const { code } = this;
    if (!isName(code[k + 1])) return k;
    const last = this.pathEnd(k + 1);
    const after = this.objectEnd(last) + 1;
    const next = up(code[after]);
    const trigger = /^(?:REFERENCING|BEGIN)$/.test(next) || (next === 'FOR' && up(code[after + 1]) === 'EACH');
    const granted = /^(?:SELECT|INSERT|UPDATE|DELETE)$/.test(prev) && /^(?:TO|FROM)$/.test(next);
    const columns = code[after]?.text === '(';
    // `GRANT EXECUTE ON p TO u`: an object of any kind
    if (this.grants && !granted && last === k + 1 && /^(?:TO|FROM)$/.test(next)) this.mark(last, 'object');
    if (!trigger && !granted && !columns) return k;
    const end = this.objectAfter(k, 'relation');
    if (columns && end > k) this.listAt = after;
    return end;
  }

  /** The name of a `WITH` query at `k`; returns its index, or `-1` when it is none (`WITH HINT (...)`). */
  private withQuery(k: number, top: Level): number {
    const { code } = this;
    top.item = false;
    const w = up(code[k]);
    if (w && RESERVED.has(w)) return -1;
    const list = code[k + 1]?.text === '(';
    const as = list ? closeOf(code, k + 1) + 1 : k + 1;
    if (up(code[as]) !== 'AS' || code[as + 1]?.text !== '(') {
      if (!this.names.has(code[k - 1]?.start ?? -1)) top.clause = 'other';
      return -1;
    }
    this.mark(k, 'alias');
    this.queries.add(normalizeNamePart(code[k].text));
    if (list) this.listAt = k + 1;
    return k;
  }

  // ---- keywords ------------------------------------------------------------------------------------------------------

  /** Moves to the clause that the keyword at `k` starts; returns the index of the last token read. */
  private keyword(k: number, w: string, top: Level): number {
    const { code } = this;
    const prev = up(code[k - 1]);
    if (isCaseJoinAt(code, k)) {
      top.caseJoins++;
      top.clause = 'other';
      return up(code[k + 1]) === 'JOIN' ? k + 1 : k;
    }
    if (top.caseJoins > 0 && top.cases === 0 && this.caseJoin(k, w, top)) return k;
    if (w === 'CASE') top.cases++;
    else if (w === 'END' && top.cases > 0) top.cases--;
    if (top.cases > 0) return k;
    switch (w) {
      case 'SELECT':
        // `GRANT SELECT, INSERT ON t`, `GRANT INSERT, SELECT ON t`
        if (code[k + 1]?.text === ',' || up(code[k + 1]) === 'ON' || code[k - 1]?.text === ',') return k;
        Object.assign(top, level('list'), { query: true, target: top.target });
        return k;
      case 'FROM':
        if (this.grants) {
          this.grantees(k);
          return k;
        }
        if (top.paren || (prev === 'DISTINCT' && /^(?:IS|NOT)$/.test(up(code[k - 2])))) return k;
        if (prev === 'DELETE' || prev === 'HISTORY') {
          top.target = true;
          this.item(top, 'from');
          top.write = true;
        } else if (top.query || top.target || this.isSearched(k)) this.item(top, 'from');
        return k;
      case 'JOIN':
        // also `WITH ASSOCIATIONS (MANY TO ONE JOIN t AS a ON ...)`, `HIERARCHY_..._AGGREGATE(SOURCE h JOIN t ON ...)`;
        // not `ALTER TABLE t CLEAR COLUMN JOIN DATA STATISTICS`
        if (prev !== 'COLUMN') this.item(top, 'from');
        return k;
      case 'ON':
        if (top.clause === 'from') top.clause = 'on';
        // `INDEX i ON t (a, b)`, `STATISTICS ON t (a)`
        else if (top.clause === 'other') return this.tableOn(k, prev);
        return k;
      case 'GRANT':
      case 'REVOKE':
        if (startsAfter(code[k - 1])) this.grants = true;
        return k;
      case 'TO':
        if (this.grants) this.grantees(k);
        // `RENAME TABLE a TO b`
        else if ([k - 2, k - 3].some((i) => up(code[i - 1]) === 'RENAME')) this.mark(k + 1, 'object');
        return k;
      case 'COLUMN':
        // `WITH ANONYMIZATION (... COLUMN <name> PARAMETERS '...')`
        // `WITH ANNOTATIONS (... COLUMN <name> SET '...' = '...')`
        if (/^(?:PARAMETERS|SET|UNSET)$/.test(up(code[k + 2]))) this.mark(k + 1, 'column');
        return k;
      case 'PARAMETER':
        // `WITH ANNOTATIONS (... PARAMETER <name> SET '...' = '...')`
        if (/^(?:SET|UNSET)$/.test(up(code[k + 2]))) this.mark(k + 1, 'object');
        return k;
      case 'COLUMNS':
        // `XMLTABLE(... COLUMNS a INT PATH 'a', b INT PATH 'b')`: no parentheses around the columns
        if (this.levels.length > 1 && code[k + 1]?.text !== '(' && up(code[k - 1]) !== 'ALL') {
          top.columns = true;
          this.xmlColumn(k + 1);
        }
        return k;
      case 'OF':
        // `MERGE DELTA OF t`
        if (prev === 'DELTA') return this.objectAfter(k, 'relation');
        // `UPDATE ... WHERE CURRENT OF <cursor>`, `1 MEMBER OF <array>`
        if (prev === 'CURRENT' || prev === 'MEMBER') this.mark(k + 1, 'object');
        return k;
      case 'VARIABLE':
        // `PUBLIC VARIABLE v CONSTANT INT = 1` of a library
        if (/^(?:PUBLIC|PRIVATE)$/.test(prev)) this.mark(k + 1, 'object');
        return k;
      case 'SEARCH':
        // `SEARCH <column> FROM` of a text mining function
        if (up(code[k + 2]) === 'FROM') this.mark(k + 1, 'column');
        return k;
      case 'SOURCE':
        return top.hierarchy && code[this.pathEnd(k + 1) + 1]?.text !== '(' ? this.objectAfter(k, 'relation', 'read') : k;
      case 'ROW':
        // `REFERENCING NEW ROW <name>`, `OLD TABLE AS <name>`
        this.transition(k, prev);
        return k;
      case 'CONSTRAINT':
        this.mark(k + 1, 'object');
        return k;
      case 'WHERE':
      case 'HAVING':
        top.clause = 'expression';
        return k;
      case 'GROUP':
      case 'ORDER':
        // `ALTER TABLE GROUP <name> ...`
        if (prev === 'TABLE') this.mark(k + 1, 'object');
        if (!top.paren && prev !== 'WITHIN') top.clause = 'other';
        return k;
      case 'BY':
        // `PARTITION BY` of a window; that of a table starts a partition specification
        if (/^(?:GROUP|ORDER)$/.test(prev) || (prev === 'PARTITION' && top.paren)) top.clause = 'expression';
        return k;
      case 'WHEN':
        // `WHEN [NOT] MATCHED` of `MERGE`
        if (!top.paren) top.clause = 'other';
        return k;
      case 'SET':
        if (top.target || prev === 'UPDATE') top.clause = 'expression';
        return k;
      case 'VALUES':
        // not `PARTITION VALUES = 10`
        if (code[k + 1]?.text === '(') top.clause = 'expression';
        return k;
      case 'EXPORT':
        // `EXPORT INTO '...' FROM t`
        top.query = true;
        return k;
      case 'LIKE':
        // `CREATE TABLE t LIKE s`; not `WHERE a LIKE b` or `DECLARE a LIKE t.c`
        return this.names.get(code[k - 1]?.start ?? -1) === 'definition' ? this.objectAfter(k, 'relation') : k;
      case 'INTO':
        if (/^(?:INSERT|MERGE|UPSERT|REPLACE)$/.test(prev)) {
          this.changes(top);
        } else if (!top.paren) {
          // `SELECT a INTO x, y FROM t`
          if (top.query) {
            let i = k + 1;
            while (isName(code[i]) && code[i + 1]?.text === ',') i += 2;
            if (!code[i + 1] || code[i + 1].text === ';' || up(code[i + 1]) === 'FROM') for (; i > k; i -= 2) this.mark(i, 'object');
          }
          top.clause = 'other';
        }
        return k;
      case 'UPDATE':
      case 'UPSERT':
      case 'REPLACE':
        if (this.startsStatement(k) && isName(code[k + 1]) && !/^(?:INTO|SET)$/.test(up(code[k + 1]))) {
          this.changes(top);
          // `UPDATE TOP 10 t SET ...`
          if (up(code[k + 1]) === 'TOP') return k + 2;
        }
        return k;
      case 'DELETE':
        // `DELETE t WHERE ...`
        if (this.startsStatement(k) && isName(code[k + 1]) && !/^(?:FROM|HISTORY|TOP)$/.test(up(code[k + 1]))) this.changes(top);
        return k;
      case 'USING':
        // `MERGE INTO t USING s`; `JOIN t USING (a)`
        if (top.clause === 'from' && top.target && code[k + 1]?.text !== ';') this.item(top, 'from');
        // `USING <library> AS <alias>;`
        else if (startsAfter(code[k - 1]) || prev === 'AS') {
          const end = this.objectAfter(k, 'library');
          if (end > k && up(code[end + 1]) === 'AS') this.mark(end + 2, 'alias');
          return end;
        }
        return k;
      case 'WITH':
        // also `INSERT INTO t WITH a AS (...) SELECT ...`
        if (startsAfter(code[k - 1]) || top.itemEnd === k - 1 || code[k - 1].text === '(' || /^(?:=|:=)$/.test(code[k - 1].text) || /^(?:AS|FOR|RETURN)$/.test(prev)) this.item(top, 'with');
        else if (!top.paren) top.clause = 'other';
        return k;
      case 'CALL': {
        if (up(code[k + 1]) === 'DATABASE' && up(code[k + 2]) === 'PROCEDURE') return k;
        const end = this.objectAfter(k, 'procedure');
        // a name alone as an argument: a variable, or a table of `WITH OVERVIEW`
        if (end > k && code[end + 1]?.text === '(') {
          for (const [s, e] of splitTop(code, end + 2, closeOf(code, end + 1))) if (e === s + 1 && !isKeyword(up(code[s]))) this.mark(s, 'object');
        }
        return end;
      }
      case 'REFERENCES': {
        const end = this.objectAfter(k, 'relation');
        if (end > k && code[end + 1]?.text === '(') this.listAt = end + 1;
        return end;
      }
      case 'TABLE':
        // also `SERIES TABLE t`, `EDGE TABLE t` of a graph workspace, `WITH SYSTEM VERSIONING HISTORY TABLE t`
        if (/^(?:TRUNCATE|LOCK|SERIES|EDGE|VERTEX)$/.test(prev) || (prev === 'HISTORY' && up(code[k - 2]) === 'VERSIONING')) {
          return this.objectAfter(k, 'relation', prev === 'TRUNCATE' ? 'write' : undefined);
        }
        this.transition(k, prev);
        // `ALTER SYSTEM ALTER TABLE PLACEMENT (...)`
        return up(code[k - 2]) === 'SYSTEM' ? k : this.definition(k);
      // the kinds whose names the grammar knows
      case 'VIEW':
      case 'PROCEDURE':
      case 'FUNCTION':
      case 'SCHEMA':
      case 'SEQUENCE':
      case 'SYNONYM':
      case 'TRIGGER':
      case 'TYPE':
      case 'INDEX':
      case 'ROLE':
      case 'USER':
        return top.clause === 'other' && !top.paren ? this.definition(k) : k;
      default:
        if (top.paren) return k;
        if (top.clause === 'other' && isNamedKind(w)) return this.statementObject(k);
        if (SET_OPERATORS.has(w)) Object.assign(top, level('other'));
        else if (COMPOUND_BOUNDARY_PREV_WORDS.has(w)) {
          top.clause = 'other';
          top.query = false;
        } else if (QUERY_CLAUSES.includes(w)) top.clause = 'other';
        return k;
    }
  }

  /**
   * The keyword at `k` belongs to the innermost `CASE JOIN`: a condition follows `WHEN`, columns follow `RETURN`, and an
   * alias may follow `END`. `FROM` and `ON` start a table reference and a condition as in any other query.
   */
  private caseJoin(k: number, w: string, top: Level): boolean {
    if (w === 'WHEN') top.clause = 'on';
    else if (w === 'THEN' || w === 'ELSE') top.clause = 'other';
    else if (w === 'RETURN') {
      top.clause = 'list';
      // `RETURN type, date FROM t`
      const next = this.code[k + 2];
      if (next?.text === ',' || up(next) === 'FROM') this.mark(k + 1, 'column');
    } else if (w === 'END') {
      top.caseJoins--;
      top.clause = 'from';
      top.itemEnd = k;
    } else return false;
    return true;
  }

  /** The name after the object kind at `k`, when the statement defines it; returns the index of its last token. */
  private definition(at: number): number {
    const { code } = this;
    const noun = up(code[at]);
    // `CREATE TABLE IF NOT EXISTS t (...)`, `DROP TABLE IF EXISTS t`
    const exists = up(code[at + 1]) === 'IF' ? (up(code[at + 2]) === 'NOT' ? at + 3 : at + 2) : -1;
    const k = up(code[exists]) === 'EXISTS' ? exists : at;
    if (!isName(code[k + 1])) return at;
    const last = this.pathEnd(k + 1);
    const end = this.objectEnd(last);
    // `TABLE <name> (`, `VIEW <name> (`: a list of columns
    const open = up(code[end + 1]) === 'COMMENT' && code[end + 2]?.type === 'string' ? end + 3 : end + 1;
    const list = (noun === 'TABLE' || noun === 'VIEW') && code[open]?.text === '(';
    if (last === k + 1 && !list && this.isKind(last)) return at;
    const defines = this.defines(at);
    if (!defines && !list) {
      // `PUBLIC PROCEDURE p ()`, a member of a library
      if (k > at || /^(?:PUBLIC|PRIVATE)$/.test(up(code[at - 1]))) this.mark(k + 1, 'object');
      return k > at ? k : this.statementObject(at);
    }
    for (let i = k + 1; i <= last; i += 2) this.mark(i, defines ? 'definition' : 'object');
    if (list) this.listAt = open;
    // `CREATE SYNONYM s FOR t`
    if (noun === 'SYNONYM' && up(code[end + 1]) === 'FOR') return Math.max(end, this.objectAfter(end + 1, 'relation'));
    return last;
  }

  /** The keyword at `i` belongs to the kind of the object, whose name comes later: `TYPE` of `CREATE TABLE TYPE t`. */
  private isKind(i: number): boolean {
    const { code } = this;
    const w = up(code[i]);
    if (!KEYWORDS.has(w) && !STATEMENT_NOUNS.has(w) && !DROP_NAME_NOUNS.has(w)) return false;
    const next = up(code[i + 1]);
    return isName(code[i + 1]) && !RESERVED.has(next) && !FOLLOWS_OBJECT.test(next);
  }

  /** The name after the object kind at `k` of `ALTER`, `DROP`, `SET SCHEMA`, `COMMENT ON`, ...; returns `k`. */
  private statementObject(k: number): number {
    const { code, names } = this;
    if (!isName(code[k + 1]) || code[k + 2]?.text === '.' || this.isKind(k + 1)) return k;
    const name = up(code[k + 1]);
    if (isKeyword(name)) return k;
    // the kind follows the verb, with other words of the statement's head in between
    let i = k - 1;
    while (i > 0 && k - i < 6 && !DDL_KEYWORDS.has(up(code[i])) && up(code[i]) !== 'ADD' && code[i].type === 'word' && !names.has(code[i].start)) i--;
    const verb = up(code[i]);
    // `ALTER INDEX i PAGE LOADABLE`: a noun far from the verb is no name
    const far = k - i > 2 && (STATEMENT_NOUNS.has(name) || DROP_NAME_NOUNS.has(name));
    const head = ((DDL_KEYWORDS.has(verb) || verb === 'ADD') && up(code[i + 1]) !== 'SYSTEM' && !far) || up(code[k - 1]) === 'WORKLOAD';
    if (head || this.grants || (up(code[k]) === 'SCHEMA' && /^(?:SET|ON)$/.test(up(code[k - 1]))) || (up(code[k - 1]) === 'ON' && up(code[k - 2]) === 'COMMENT')) this.mark(k + 1, 'object');
    return k;
  }

  /** The users and roles after the `TO` or `FROM` at `k` of a `GRANT` or `REVOKE` statement. */
  private grantees(k: number): void {
    const { code } = this;
    for (let i = k + 1; isName(code[i]) && !RESERVED.has(up(code[i])); i += 2) {
      // `FOR GRANTS TO TENANT USERS`
      if (isName(code[i + 1]) && !/^(?:WITH|USING)$/.test(up(code[i + 1]))) return;
      this.mark(i, 'object');
      if (code[i + 1]?.text !== ',') return;
    }
  }

  /** `REFERENCING { NEW | OLD } { ROW | TABLE } [AS] <name>` of a trigger, at the `ROW` or `TABLE`. */
  private transition(k: number, prev: string): void {
    if (prev !== 'NEW' && prev !== 'OLD') return;
    this.mark(up(this.code[k + 1]) === 'AS' ? k + 2 : k + 1, 'alias');
  }

  /** `CREATE [OR REPLACE] [<type>] <noun>`, or `[<type>] <noun>` at the start of an HDI artifact, as the grammar knows them. */
  private defines(k: number): boolean {
    const { code } = this;
    // the grammar does not know the members of a library
    if (/^(?:PUBLIC|PRIVATE)$/.test(up(code[k - 1])) && up(code[k]) !== 'SYNONYM') return false;
    if (startsAfter(code[k - 1]) || (startsAfter(code[k - 2]) && !DDL_KEYWORDS.has(up(code[k - 1])) && up(code[k - 1]) !== 'SET')) return true;
    let i = k - 1;
    while (i > 0 && up(code[i]) !== 'CREATE' && KEYWORDS.has(up(code[i])) && !DROP_NAME_NOUNS.has(up(code[i]))) i--;
    return up(code[i]) === 'CREATE';
  }
}

/**
 * `true` when the name at `k`, that of a `WITH` query, stands in the query that it names: there it is a table or view
 * (sql-intellisense.md §8.3).
 */
export function inOwnQuery(code: readonly Token[], k: number): boolean {
  const name = normalizeNamePart(code[k].text);
  let depth = 0;
  for (let i = k - 1; i > 1 && code[i].text !== ';'; i--) {
    if (code[i].text === ')') depth++;
    else if (code[i].text === '(' && depth-- === 0) {
      depth = 0;
      if (up(code[i - 1]) !== 'AS') continue;
      let at = i - 2;
      if (code[at].text === ')') {
        while (at > 0 && code[at].text !== '(') at--;
        at--;
      }
      if (isName(code[at]) && normalizeNamePart(code[at].text) === name) return true;
    }
  }
  return false;
}

/** Reads the names of the tokens `code`, without comments and without the bodies of R and GraphScript routines. */
export function readSqlNames(code: readonly Token[]): SqlNames {
  const reader = new NameReader(withoutMacroLines(code));
  reader.run();
  return { names: reader.names, objects: reader.objects };
}
