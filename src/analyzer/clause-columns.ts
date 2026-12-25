/**
 * Tells a column from a clause word of the same name `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. `OFFSET`, `WINDOW`, `ONE` and a few
 * more words start or end a clause but are not reserved, so `SELECT a, offset FROM t ORDER BY a, offset` is valid.
 *
 * Spec: docs/specs/diagnostics/syntax-rules.md `HANA-SYN-024`, *Columns and aliases named like clause words*. Pure TypeScript, no
 * `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import {
  CLAUSE_OR_COLUMN_WORDS,
  CLOUD_RESERVED,
  COLUMN_SLOT_PREV,
  COMPARISON_WORDS,
  EXPR_CLAUSE_TERMINATORS,
  EXPR_INFIX_DIRECT,
  JOIN_STARTERS,
  NON_ALIAS,
  QUERY_CLAUSES,
  SET_OPERATORS,
  WINDOW_OR_ORDER_MODS,
} from './keyword-sets';
import { isName, up } from './schema-tokens';
import { isJoinCardinalityAt } from './sql-clauses';

/** Words that a column operand can be followed by, besides operators, `,` and `)`. */
export const followsOperand = (w: string): boolean =>
  w === 'AS' || w === 'ROWS' || w === 'RANGE' || COMPARISON_WORDS.has(w) || EXPR_INFIX_DIRECT.has(w) || EXPR_CLAUSE_TERMINATORS.has(w) || WINDOW_OR_ORDER_MODS.has(w);

/** The clause of a query that `readAliases` is in; `on`: the condition of a join; `other`: any other that holds no alias. */
type Clause = 'none' | 'list' | 'from' | 'on' | 'other';

const ALIASES = new WeakMap<readonly Token[], ReadonlySet<number>>();

/** The words of `code` that are named like a clause word and are the name or alias of a table or the alias of a select item, by their index. */
function aliasesOf(code: readonly Token[]): ReadonlySet<number> {
  let aliases = ALIASES.get(code);
  if (!aliases) ALIASES.set(code, (aliases = readAliases(code)));
  return aliases;
}

function readAliases(code: readonly Token[]): Set<number> {
  const out = new Set<number>();
  if (!code.some((t) => CLAUSE_OR_COLUMN_WORDS.has(up(t)))) return out;
  /** The clause around each open parenthesis or bracket, with its index. */
  const outer: { readonly clause: Clause; readonly at: number }[] = [];
  /** Closing parenthesis or bracket -> its opening one. */
  const pairs = new Map<number, number>();
  let clause: Clause = 'none';
  /** After `MERGE INTO`, whose `USING` is followed by a table and not by the columns of a join. */
  let merge = false;

  /** The token at `i` ends a table reference that has no alias yet: a name, a call, a filter, a subquery or a variable. */
  const endsTable = (i: number): boolean => {
    let j = i;
    for (;;) {
      const open = pairs.get(j);
      if (open !== undefined) {
        // `(SELECT ...)` directly after `FROM`, or the arguments or filter of the name before it
        if (startsTable(open - 1)) return true;
        j = open - 1;
      } else if (code[j - 1]?.text === '.') j -= 2;
      else if (code[j]?.type === 'var' && isName(code[j - 1]) && !RESERVED.has(up(code[j - 1]))) j--; // `t:association`
      else break;
    }
    const t = code[j];
    return !!t && (t.type === 'var' || (isName(t) && !RESERVED.has(up(t)))) && startsTable(j - 1);
  };
  /** A table reference may start after the token at `i`. */
  const startsTable = (i: number): boolean => /^(?:FROM|JOIN|LATERAL|UPDATE|INTO|USING)$/.test(up(code[i])) || code[i]?.text === ',' || code[i]?.text === '(';

  code.forEach((t, k) => {
    const prev = code[k - 1];
    if (t.text === '(' || t.text === '[') {
      outer.push({ clause, at: k });
      // `FROM (t JOIN u offset ON ...)`
      clause = t.text === '(' && clause === 'from' && startsTable(k - 1) ? 'from' : 'none';
      return;
    }
    if (t.text === ')' || t.text === ']') {
      const around = outer.pop();
      if (around) pairs.set(k, around.at);
      clause = around?.clause ?? 'none';
      return;
    }
    if (t.text === ';') {
      outer.length = 0;
      clause = 'none';
      merge = false;
      return;
    }
    // `FROM t JOIN u ON a = b, v offset`
    if (t.text === ',' && clause === 'on') clause = 'from';
    const w = up(t);
    if (!w || prev?.text === '.') return;
    if (CLAUSE_OR_COLUMN_WORDS.has(w) && (clause === 'list' || clause === 'from') && prev && !isJoinCardinalityAt(code, k)) {
      const next = code[k + 1];
      const after = up(next);
      const ends = !next || /^[;,)]$/.test(next.text);
      // `FROM offset x`: no clause starts where a table is expected; but `FROM OFFSET 5` while the table is typed
      const table = clause === 'from' && startsTable(k - 1) && !/^(?:number|var)$/.test(next?.type ?? '') && next?.text !== '?';
      const alias =
        clause === 'list'
          ? (ends || after === 'FROM' || after === 'INTO' || SET_OPERATORS.has(after)) && (up(prev) === 'AS' || endsOperand(prev))
          : (ends || RESERVED.has(after) || QUERY_CLAUSES.includes(after) || JOIN_STARTERS.includes(after)) && (up(prev) === 'AS' ? endsTable(k - 2) : endsTable(k - 1));
      if (alias || table) {
        out.add(k);
        return;
      }
    }
    if (w === 'SELECT') clause = 'list';
    // the target of `UPDATE` and `MERGE INTO`; that of `DELETE` follows a `FROM`
    else if (w === 'UPDATE') clause = 'from';
    else if (w === 'INTO' && up(prev) === 'MERGE') {
      clause = 'from';
      merge = true;
    } else if (w === 'USING' && merge) merge = false;
    else if (SET_OPERATORS.has(w)) clause = 'none';
    // not the `FROM` of `EXTRACT(YEAR FROM d)`
    else if (w === 'JOIN' || (w === 'FROM' && (clause === 'list' || outer.length === 0))) clause = 'from';
    else if ((w === 'ON' || w === 'USING') && (clause === 'from' || clause === 'on')) clause = 'on';
    else if (w === 'SET' || QUERY_CLAUSES.includes(w)) clause = 'other';
  });
  return out;
}

/** `true` when a word after `t` can be an alias: `t` is no operator and no word that an operand follows. */
export const endsOperand = (t: Token): boolean => t.type !== 'op' && !(t.type === 'punct' && t.text !== ')' && t.text !== ']') && !COLUMN_SLOT_PREV.has(up(t));

/**
 * `true` when the word at `k` names a column or an alias although it may start a clause: it is a part of a qualified name,
 * or an operand or an alias may stand there, and the token after it can only follow one. The clause takes a value or a name instead (`OFFSET 5`, `WINDOW w AS`,
 * `NULLS LAST`).
 */
export function isClauseWordColumn(code: readonly Token[], k: number): boolean {
  if (!CLAUSE_OR_COLUMN_WORDS.has(up(code[k]))) return false;
  const prev = code[k - 1];
  if (!prev) return false;
  if (aliasesOf(code).has(k)) return true;
  // `t.offset`; but `t. OFFSET 5` while a column is typed
  if (prev.text === '.') return prev.end === code[k].start;
  const before = up(prev);
  if (prev.type !== 'op' && prev.text !== ',' && prev.text !== '(' && before !== 'AS' && !COLUMN_SLOT_PREV.has(before)) return false;
  const next = code[k + 1];
  // `offset[a > 1].b`: an association with a filter
  if (!next || next.type === 'op' || /^[;,).[\]]$/.test(next.text)) return true;
  const after = up(next);
  if (after === 'FIRST' || after === 'LAST') return false;
  if (followsOperand(after)) return true;
  // `ON a.x = offset MANY TO ONE JOIN c`; `EXACT ONE TO` is one cardinality
  if (isJoinCardinalityAt(code, k + 1) && !isJoinCardinalityAt(code, k)) return true;
  // `SELECT offset o, ...`, `SELECT offset "o" FROM t`
  const alias = isName(next) && !(after && (RESERVED.has(after) || NON_ALIAS.has(after)));
  return alias && (code[k + 2]?.text === ',' || up(code[k + 2]) === 'FROM');
}

/**
 * `code` with each column that is named like a clause word as the delimited identifier it stands for (`offset` as
 * `"OFFSET"`), at the same offsets, so that no check takes it for a clause. `cloudOnly`: SAP HANA Cloud is the only target
 * platform, where `WINDOW` is reserved.
 */
export function withClauseWordColumns(code: readonly Token[], cloudOnly: boolean): Token[] {
  return code.map((t, k) => (isClauseWordColumn(code, k) && !(cloudOnly && CLOUD_RESERVED.has(up(t))) ? { ...t, type: 'qident', text: `"${up(t)}"` } : t));
}
