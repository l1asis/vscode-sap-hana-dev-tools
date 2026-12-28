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
import { libraryMembers, type LibraryMember } from '../formatter/library-members';
import type { Token } from '../formatter/tokenizer';
import { isColumnName, openParen, type Paren } from './column-slots';
import { SYS_FUNCTIONS } from './function-signatures';
import {
  CLAUSE_OR_COLUMN_WORDS,
  CLAUSE_SYNTAX_CALLS,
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
import { endsBlockModifier, isEndLabelAt, isLabelAt, sqlFunctionBlocks, type SqlFunctionBlocks } from './sql-statements';

/**
 * `label`: of an argument (`f(x => 1)`) or a statement (`load: BEGIN`). `definition`: the name that a `CREATE` statement or an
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
  /^(?:ACTIVATE|ADAPTER|ADD|ALTER|ANONYMIZATION|AUDITING|CASCADE|CLEAR|CONNECT|CREDENTIAL|DEACTIVATE|DISABLE|DROP|EDGE|ENABLE|FORCE|IDENTIFIED|INCREMENT|LANGUAGE|LIKE|LOAD|MAXVALUE|MERGE|MINVALUE|MOVE|NO|PARTITION|PASSWORD|PRELOAD|REFRESH|RENAME|RESET|START|TO|UNLOAD|UNSET|VALID)$/;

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
  /** Index of the `(` of the grouping expressions, after the options of `GROUPING SETS`, `ROLLUP` or `CUBE`. */
  private groupingAt = -1;
  /** Index of the first token of the statement. */
  private start = 0;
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

  /** Marks each part of the name at `i`; returns the index of its last token. */
  private markPath(i: number, role: SqlNameRole): number {
    const last = this.pathEnd(i);
    for (let part = i; part <= last; part += 2) this.mark(part, role);
    return last;
  }

  /** Marks the names `<name> {, <name>}` from `i` on. */
  private markList(i: number, role: SqlNameRole): void {
    while (isName(this.code[i])) {
      const last = this.markPath(i, role);
      if (this.code[last + 1]?.text !== ',') return;
      i = last + 2;
    }
  }

  /** Marks the arguments of the parenthesis `open` that are a name alone. */
  private markArguments(open: number, role: SqlNameRole): void {
    for (const [s, e] of splitTop(this.code, open + 1, closeOf(this.code, open))) if (isName(this.code[s]) && this.pathEnd(s) === e - 1) this.markPath(s, role);
  }

  /** The statement starts with `words`. */
  private startsWith(...words: readonly string[]): boolean {
    return words.every((w, i) => up(this.code[this.start + i]) === w);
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
        this.groupingAt = -1;
        this.start = k + 1;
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
    if (endsBlockModifier(code, k - 1)) return true;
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
    // `GROUPING SETS STRUCTURED RESULT WITH OVERVIEW ((a), (b))`
    if (k === this.groupingAt) {
      if (!top.paren) top.clause = 'expression';
      this.levels.push(level('expression', { argument: 0 }));
      return;
    }
    // `GROUP_SCORE('x' IN (a FUZZY MINIMAL SCORE 0.7, b EXACT))`
    if (prev === 'IN' && CLAUSE_SYNTAX_CALLS.has(top.paren?.call ?? '')) {
      for (const [s] of splitTop(code, k + 1, closeOf(code, k))) if (isName(code[s])) this.markPath(s, 'column');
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
   * `PERIOD FOR SYSTEM_TIME (`, `COLUMNS (` of `JSON_TABLE`, `LEVELS (` of a hierarchy, `MASK (`, `DROP PARTITION WITH NAME (`, `:lt.(`.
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
      case 'NAME':
        return up(this.code[k - 2]) === 'WITH';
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
      // `:lt.SEARCH((key, date), (1, 2))`, `:lt.SEARCH(key, 1)`
      if (call && up(code[last]) === 'SEARCH') {
        if (code[last + 2]?.text === '(') this.columnList(last + 2);
        else if (code[last + 3]?.text === ',') this.mark(last + 2, 'column');
      }
      return last;
    }
    // `f(x => 1)`; not the type of a parameter (`DO (IN x INT => 1)`)
    if (code[k + 1]?.text === '=>' && /^[(,]$/.test(code[k - 1]?.text ?? '')) {
      this.mark(k, 'label');
      return k;
    }
    // `lib: member = 1;`, `CALL lib : member();`, `x = s.lib :member`
    const library = libraryMembers(code).get(code[k + 1]?.text === '.' ? k + 2 : k);
    if (library?.start === k) return this.libraryMember(library);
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
    // `CREATE VIRTUAL TABLE t AT source.'/path/' AS PARQUET`
    if (up(code[k - 1]) === 'AT' && code[last + 1]?.text === '.' && code[last + 2]?.type === 'string') return this.markPath(k, 'object');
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

  /** Reads a member of a library; returns the index of the last token. The `:member` of one token is no name. */
  private libraryMember({ start, library, colon, member }: LibraryMember): number {
    for (let i = start; i <= library; i += 2) this.mark(i, 'object');
    if (member > colon) this.mark(member, 'object');
    const top = this.top();
    // `FROM lib: f(1) AS a`
    if (top.item) {
      top.item = false;
      top.changed = false;
      top.itemEnd = member;
    }
    return member;
  }

  /** `<label>: BEGIN`, `END <label>;`, `END LOOP <label>;`; the word after the `END` of an `SQL FUNCTION` is an alias. */
  private isBlockLabel(k: number): boolean {
    const { code } = this;
    return isLabelAt(code, k) || (isEndLabelAt(code, k) && this.top().itemEnd !== k - 1 && this.top().cases === 0);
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
    // `#[NO_INLINE]` is a pragma
    if (this.code[k - 1]?.text === '[') return this.code[k - 2]?.text !== '#' && (this.code[k + 1]?.type === 'op' || this.code[k + 1]?.text === ']') && !isKeyword(up(this.code[k]));
    if (top.clause !== 'list' && top.clause !== 'on' && top.clause !== 'expression') return false;
    const { code } = this;
    const prev = up(code[k - 1]);
    // `JSON_QUERY(... WITH WRAPPER)`
    if (prev === 'WITH') return false;
    // `WHERE NOT offset = 0`
    if (up(code[k]) === 'NOT' && isName(code[k + 1])) return false;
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
    // `ADJACENCY INDEX i ON c (ID "id", SOURCE "from", ...)`: a keyword before each path
    if (columns && end > k && !this.startsWith('ADJACENCY') && !this.startsWith('CREATE', 'ADJACENCY')) this.listAt = after;
    if (columns && prev === 'STATISTICS') this.moreStatistics(closeOf(code, after) + 1);
    return end;
  }

  /** `, <table> (<columns>)` after the first table of `REFRESH STATISTICS ON t (a) EXACT, u (b)`, at the token after its columns. */
  private moreStatistics(i: number): void {
    const { code } = this;
    for (;;) {
      if (/^(?:EXACT|CASCADE)$/.test(up(code[i]))) i++;
      if (code[i]?.text !== ',' || !isName(code[i + 1])) return;
      const open = this.object('relation', i + 1, this.pathEnd(i + 1)) + 1;
      if (code[open]?.text !== '(') return;
      this.columnList(open);
      i = closeOf(code, open) + 1;
    }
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
    this.announce(k, w, prev, top);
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
        // the library of `CALL lib: member()` is no procedure
        const end = libraryMembers(code).get(code[k + 2]?.text === '.' ? k + 3 : k + 1)?.start === k + 1 ? this.name(k + 1) : this.objectAfter(k, 'procedure');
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
   * Marks the names that the keyword at `k` announces in administration statements, options and calls, where the
   * words around it leave no other reading. It moves to no clause but that of a default filter.
   */
  private announce(k: number, w: string, prev: string, top: Level): void {
    const { code } = this;
    const next = up(code[k + 1]);
    // `GRANT CREATE SAML PROVIDER TO u`: a privilege, no object; `SET USERGROUP DEFAULT`
    if ((this.grants && next === 'TO') || next === 'DEFAULT') return;
    switch (w) {
      case 'GRANT':
      case 'REVOKE':
        if (startsAfter(code[k - 1])) this.grantedRoles(k + 1);
        return;
      case 'CONNECT':
        // `CONNECT <user> PASSWORD ...`
        if (startsAfter(code[k - 1]) && up(code[k + 2]) === 'PASSWORD') this.mark(k + 1, 'object');
        return;
      case 'BY':
        // `CREATE SCHEMA s OWNED BY <user>`
        if (prev === 'OWNED') this.mark(k + 1, 'object');
        return;
      case 'FOR':
        // `BACKUP DATA FOR <database>`, `RECOVER DATABASE FOR <database>`, `CREATE SCHEMA SYNONYM s FOR <schema>`
        if (/^(?:BACKUP|RECOVER)$/.test(up(code[this.start])) || (up(code[k - 2]) === 'SYNONYM' && up(code[k - 3]) === 'SCHEMA')) this.mark(k + 1, 'object');
        return;
      case 'USER':
        // `ALTER SYSTEM START KERNEL PROFILER USER <user>`, `... FOR USER <user>, <user>`
        if (prev !== 'SYSTEM' && this.startsWith('ALTER', 'SYSTEM')) this.markList(k + 1, 'object');
        return;
      case 'SELECT':
        // `STRUCTURED FILTER f FOR SELECT ON <object>, <object> WHERE ...`
        if (prev === 'FOR' && next === 'ON') this.markList(k + 2, 'object');
        return;
      case 'PROVIDER':
        // `FOR SAML PROVIDER <provider>`, `CONDITION PROVIDER <procedure>`, `COLUMN PROVIDER <procedure>`
        if (/^(?:JWT|LDAP|SAML|X509|CONDITION|COLUMN)$/.test(prev) && !this.isAuditLevel(k + 1)) this.markPath(k + 1, 'object');
        return;
      case 'PRIVILEGE':
        // `GRANT STRUCTURED PRIVILEGE <privilege>`; not the audited action, nor `WITH STRUCTURED PRIVILEGE CHECK`
        if (prev === 'STRUCTURED' && k - 2 === this.start && next !== 'CHECK') this.markPath(k + 1, 'object');
        return;
      case 'SOURCE':
        // `ALTER REMOTE SOURCE <source>`, `GRANT ... ON REMOTE SOURCE <source>`
        if (prev === 'REMOTE' && !this.isAuditLevel(k + 1)) this.statementObject(k);
        return;
      case 'RESTRICTION':
        if (prev === 'CONNECT') this.connectRestrictions(k + 1);
        return;
      case 'ROLEGROUP':
      case 'USERGROUP':
        // `CREATE ROLE r SET ROLEGROUP <group>`
        if (prev === 'SET') this.mark(k + 1, 'object');
        return;
      case 'SCHEMA':
        // `ALTER TABLE GROUP g SET MATCH SCHEMA <schema>`, `AUDITING ALL CREATE TABLE ON SCHEMA <schema> LEVEL INFO`
        if (top.clause === 'other' && /^(?:MATCH|ON|SET)$/.test(prev)) this.mark(k + 1, 'object');
        return;
      case 'TABLE':
        // `CREATE TABLE GROUP g ADD TABLE <table>, <table>`, `... MATCH TABLE <table>`
        if (/^(?:ADD|REMOVE|MATCH)$/.test(prev) && up(code[this.start + 1]) === 'TABLE' && up(code[this.start + 2]) === 'GROUP') this.markList(k + 1, 'object');
        return;
      case 'LOAD':
      case 'UNLOAD':
        // `LOAD <table> ALL`; not `UNLOAD PRIORITY 5` of a table, nor `LOAD TABLE t` of the data lake Relational Engine
        if (this.startsStatement(k) && isName(code[k + 1]) && code[k + 2]?.type !== 'number' && !(next === 'TABLE' && isName(code[k + 2]))) {
          const last = this.markPath(k + 1, 'object');
          if (code[last + 1]?.text === '(') this.listAt = last + 1;
        }
        return;
      case 'WITH':
        // `CLIENTSIDE ENCRYPTION ON WITH <key>`
        if (prev === 'ON' && up(code[k - 2]) === 'ENCRYPTION') this.mark(k + 1, 'object');
        return;
      case 'FILTER':
        // `WITH ASSOCIATIONS (JOIN t ON ... WITH DEFAULT FILTER <condition>)`
        if (prev !== 'DEFAULT' || !top.associations) return;
        top.clause = 'expression';
        if (isName(code[k + 1]) && isColumnName(code, [k + 1, k + 1], [k + 1, code.length], undefined, false, isKeyword)) this.mark(k + 1, 'column');
        return;
      case 'SETS':
      case 'ROLLUP':
      case 'CUBE': {
        // the options before the grouping expressions: `BEST 3 WITH TOTAL PREFIX #t (`
        let open = k + 1;
        while (code[open] && !/^[(),;]$/.test(code[open].text)) open++;
        if (open > k + 1 && code[open]?.text === '(') this.groupingAt = open;
        return;
      }
      case 'ROUTE_BY':
      case 'ROUTE_BY_CARDINALITY':
        // `WITH HINT (ROUTE_BY(<table>, <table>))`
        if (code[k + 1]?.text === '(') this.markArguments(k + 1, 'object');
        return;
      case 'PLACEMENT':
      case 'UNSET':
        // `ALTER SYSTEM ALTER TABLE PLACEMENT (SCHEMA_NAME => 's') UNSET (<parameter>)`
        if (code[k + 1]?.text === '(' && this.startsWith('ALTER', 'SYSTEM')) this.markArguments(k + 1, 'label');
        return;
      case 'MAP_MERGE':
      case 'MAP_REDUCE':
        if (code[k + 1]?.text === '(') this.mapCall(k, w === 'MAP_REDUCE');
    }
  }

  /** The level of an audit policy at `i`, after an audited action: `AUDITING ALL DROP SAML PROVIDER LEVEL INFO`. */
  private isAuditLevel(i: number): boolean {
    return up(this.code[i]) === 'LEVEL' && up(this.code[this.start + 1]) === 'AUDIT';
  }

  /** The word at `i` ends a privilege that has the kind of an object in it: `GRANT CREATE SCHEMA TO u`, `GRANT ROLE ADMIN, USER ADMIN TO u`. */
  private isPrivilegeEnd(i: number): boolean {
    const w = up(this.code[i]);
    return this.grants && (w === 'TO' || (w === 'ADMIN' && up(this.code[i - 2]) !== 'ON'));
  }

  /** The roles of `GRANT <role>, <role> TO ...` from `from` on. A privilege that is one word needs an `ON`, but for two of them. */
  private grantedRoles(from: number): void {
    const { code } = this;
    let to = from;
    while (code[to] && !/^(?:TO|FROM)$/.test(up(code[to]))) {
      if (up(code[to]) === 'ON' || !(isName(code[to]) || /^[.,]$/.test(code[to].text))) return;
      to++;
    }
    if (!code[to]) return;
    for (const [s, e] of splitTop(code, from, to)) {
      if (isName(code[s]) && this.pathEnd(s) === e - 1 && !(e === s + 1 && /^(?:EXPORT|IMPORT)$/.test(up(code[s])))) this.markPath(s, 'object');
    }
  }

  /**
   * The names after `CONNECT RESTRICTION`: `<name> {, <name>}`, `<name> IP ...` or `(<name> IP ..., <name> APPLICATION ...)`.
   * A restriction without a name starts with what it checks.
   */
  private connectRestrictions(i: number): void {
    const { code } = this;
    const named = (at: number): boolean => {
      const after = code[at + 1];
      return isName(code[at]) && !(/^(?:IP|AUTHENTICATION|APPLICATION)$/.test(up(code[at])) && (after?.text === '(' || after?.type === 'string' || /^(?:ALLOW|DENY)$/.test(up(after))));
    };
    if (code[i]?.text !== '(') {
      if (named(i)) this.markList(i, 'object');
      return;
    }
    for (const [s] of splitTop(code, i + 1, closeOf(code, i))) if (named(s)) this.mark(s, 'object');
  }

  /**
   * `MAP_MERGE(<table>, <mapper>(...))` and `MAP_REDUCE(<table>, <mapper>(...) GROUP BY <column> {, <column>} AS <group>,
   * <reducer>(...))` at `k`. The arguments of the reducer name the group again.
   */
  private mapCall(k: number, reduces: boolean): void {
    const { code } = this;
    const close = closeOf(code, k + 1);
    /** Marks the function at `i`; returns the index of its `(`, or `-1` when it is none. */
    const routine = (i: number): number => {
      const open = isName(code[i]) ? this.pathEnd(i) + 1 : -1;
      if (code[open]?.text !== '(') return -1;
      this.markPath(i, 'object');
      return open;
    };
    const [, mapper] = splitTop(code, k + 2, close);
    const open = mapper ? routine(mapper[0]) : -1;
    if (!reduces || open < 0) return;
    let i = closeOf(code, open) + 1;
    if (up(code[i]) !== 'GROUP' || up(code[i + 1]) !== 'BY') return;
    i += 2;
    while (i < close && up(code[i]) !== 'AS') {
      if (isName(code[i])) this.mark(i, 'column');
      i++;
    }
    const group = code[i + 1];
    if (i >= close || !isName(group)) return;
    this.mark(i + 1, 'alias');
    const args = code[i + 2]?.text === ',' ? routine(i + 3) : -1;
    if (args < 0) return;
    for (const [s, e] of splitTop(code, args + 1, closeOf(code, args))) {
      if (e === s + 1 && isName(code[s]) && normalizeNamePart(code[s].text) === normalizeNamePart(group.text)) this.mark(s, 'alias');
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
    // `DECLARE user VARCHAR(20)`: a variable
    if (up(code[at - 1]) === 'DECLARE') return at;
    const noun = up(code[at]);
    // `CREATE TABLE IF NOT EXISTS t (...)`, `DROP TABLE IF EXISTS t`
    const exists = up(code[at + 1]) === 'IF' ? (up(code[at + 2]) === 'NOT' ? at + 3 : at + 2) : -1;
    const k = up(code[exists]) === 'EXISTS' ? exists : at;
    // `GRANT CREATE SCHEMA TO u`, `AUDITING ALL CREATE TABLE ON SCHEMA s`: no name follows the kind
    if (!isName(code[k + 1]) || RESERVED.has(up(code[k + 1])) || this.isPrivilegeEnd(k + 1)) return at;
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
    if (!isName(code[i + 1]) || RESERVED.has(next)) return false;
    // `CREATE SCHEMA SYNONYM enable FOR s`: `ENABLE` follows no name there
    return !FOLLOWS_OBJECT.test(next) || (w === 'SYNONYM' && up(code[i - 1]) === 'SCHEMA');
  }

  /** The name after the object kind at `k` of `ALTER`, `DROP`, `SET SCHEMA`, `COMMENT ON`, ...; returns `k`. */
  private statementObject(k: number): number {
    const { code, names } = this;
    if (!isName(code[k + 1]) || code[k + 2]?.text === '.' || this.isKind(k + 1)) return k;
    const name = up(code[k + 1]);
    if (isKeyword(name) || this.isPrivilegeEnd(k + 1) || this.isAuditLevel(k + 1)) return k;
    // the kind follows the verb, with other words of the statement's head in between
    let i = k - 1;
    while (i > 0 && k - i < 6 && !DDL_KEYWORDS.has(up(code[i])) && up(code[i]) !== 'ADD' && code[i].type === 'word' && !names.has(code[i].start) && !this.isAuditLevel(i)) i--;
    const verb = up(code[i]);
    // `ALTER INDEX i PAGE LOADABLE`: a noun far from the verb is no name
    const far = k - i > (up(code[i + 1]) === 'OR' ? 4 : 2) && (STATEMENT_NOUNS.has(name) || DROP_NAME_NOUNS.has(name));
    const refreshed = verb === 'REFRESH' && /^(?:VIEW|STATISTICS)$/.test(up(code[k]));
    const head = ((DDL_KEYWORDS.has(verb) || verb === 'ADD' || refreshed) && up(code[i + 1]) !== 'SYSTEM' && !far) || up(code[k - 1]) === 'WORKLOAD';
    if (head || this.grants || (up(code[k]) === 'SCHEMA' && /^(?:SET|ON|DEFAULT)$/.test(up(code[k - 1]))) || (up(code[k - 1]) === 'ON' && up(code[k - 2]) === 'COMMENT')) this.mark(k + 1, 'object');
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
    // `GRANT CREATE ANY ON SCHEMA s`
    if (up(code[k - 1]) === 'ON') return false;
    // the grammar does not know the members of a library
    if (/^(?:PUBLIC|PRIVATE)$/.test(up(code[k - 1])) && up(code[k]) !== 'SYNONYM') return false;
    if (startsAfter(code[k - 1]) || (startsAfter(code[k - 2]) && !DDL_KEYWORDS.has(up(code[k - 1])) && !/^(?:REFRESH|SET)$/.test(up(code[k - 1])))) return true;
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
