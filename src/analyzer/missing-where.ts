/**
 * `HANA-LINT-012`: an `UPDATE` or `DELETE` without `WHERE`, which reaches every row of its table
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. Off by default (`DEFAULT_OFF_RULES`): the statement is valid and often meant.
 *
 * Spec: `docs/specs/diagnostics/performance-rules.md` §4. Pure TypeScript, no `vscode` import.
 */
import { RESERVED } from '../formatter/keywords';
import { tokenize, type Token } from '../formatter/tokenizer';
import { mapEmbeddedDiagnostics, unescapeSqlLiterals } from './embedded-sql';
import { isName, up } from './schema-tokens';
import { execStatements, staticStringLiterals } from './string-literals';
import { changedTable, namedTableAt } from './table-access';
import type { AnalyzerDiagnostic } from './types';
import { matchKeywordTypo } from './typo';

/** `true` when nothing but an optional `WITH HINT (...)` follows the table and alias of a `DELETE` at `k`. */
const endsDelete = (code: readonly Token[], k: number): boolean => !code[k] || code[k].text === ';' || (up(code[k]) === 'WITH' && up(code[k + 1]) === 'HINT');

/** The index after `[AS] <alias>` at `k`; `k` without one. */
function afterAlias(code: readonly Token[], k: number): number {
  if (up(code[k]) === 'AS') return k + 2;
  return isName(code[k]) && !(code[k].type === 'word' && RESERVED.has(up(code[k]))) ? k + 1 : k;
}

/** `true` when the word at `k` may be a misspelled `WHERE`: not where a column, value or alias must stand. */
const isWhereTypo = (code: readonly Token[], k: number): boolean =>
  code[k].type === 'word' && code[k - 1].type !== 'op' && code[k - 1].text !== ',' && !/^(?:SET|AS)$/.test(up(code[k - 1])) && matchKeywordTypo(code[k].text, ['WHERE']) !== null;

/**
 * The end of the `UPDATE` whose `SET` or `FROM` is at `from`, when it has no `WHERE` of its own and no join condition;
 * `-1` when it has one, and when it does not read.
 */
function endWithoutCondition(code: readonly Token[], from: number): number {
  /** For each open parenthesis: whether it is part of a query. */
  const parens: boolean[] = [];
  let set = -1;
  let k = from;
  for (; k < code.length; k++) {
    const { text } = code[k];
    if (text === ';') break;
    if (text === '(') parens.push(parens.at(-1) === true || /^(?:SELECT|WITH)$/.test(up(code[k + 1])));
    else if (text === ')') {
      if (parens.pop() === undefined) return -1;
    } else if (code[k - 1].text !== '.') {
      const w = up(code[k]);
      if (!parens.at(-1) && w === 'ON') return -1;
      // the next statement: a `;` or `)` is missing
      if ((w === 'UPDATE' || w === 'DELETE') && isName(code[k + 1])) return -1;
      if (parens.length > 0) continue;
      if (w === 'WHERE' || w === 'BEGIN' || isWhereTypo(code, k)) return -1;
      if (w === 'SET' && set < 0) set = k;
    }
  }
  return parens.length === 0 && set >= 0 && set + 1 < k ? k : -1;
}

/** The index after the table that the `UPDATE` or `DELETE` at `k` changes in every row; `-1` when it does not. */
function everyRow(code: readonly Token[], k: number): number {
  const remove = up(code[k]) === 'DELETE';
  if (remove && up(code[k + 1]) !== 'FROM') return -1;
  // `EXPLAIN PLAN FOR DELETE ...`, `SELECT ... FOR UPDATE`; `t.update`
  if (up(code[k - 1]) === 'FOR' || code[k - 1]?.text === '.') return -1;
  const table = namedTableAt(code, remove ? k + 2 : k + 1);
  if (!table) return -1;
  const clause = afterAlias(code, table.to);
  let end = clause;
  if (remove) {
    if (!endsDelete(code, clause)) return -1;
  } else {
    if (!/^(?:SET|FROM)$/.test(up(code[clause]))) return -1;
    end = endWithoutCondition(code, clause);
    if (end < 0) return -1;
  }
  // the table behind an alias of `UPDATE ... FROM`; a local temporary table holds the rows of one session
  const changed = changedTable(code, k, end);
  return changed && !changed.name.startsWith('#') ? table.to : -1;
}

/** The findings of `HANA-LINT-012` in `text`, those in the static strings of `EXEC` and `EXECUTE IMMEDIATE` included. */
export function checkMissingWhere(text: string, codeTokens: readonly Token[], diagnostics: AnalyzerDiagnostic[]): void {
  if (!/\b(?:UPDATE|DELETE)\b/i.test(text)) return;
  codeTokens.forEach((t, k) => {
    const w = up(t);
    if (w !== 'UPDATE' && w !== 'DELETE') return;
    const next = everyRow(codeTokens, k);
    if (next < 0) return;
    diagnostics.push({
      ruleId: 'HANA-LINT-012',
      category: 'lint',
      severity: 'hint',
      message: `${w} without WHERE ${w === 'UPDATE' ? 'changes' : 'deletes'} every row of the table. Add a WHERE clause unless this is intended.`,
      start: t.start,
      end: codeTokens[next - 1].end,
      fixes: [],
    });
  });
  for (const { arg, end, built } of execStatements(codeTokens)) {
    const literals = built ? null : staticStringLiterals(codeTokens, arg, end);
    const sql = literals && unescapeSqlLiterals(text, literals, 'EXEC');
    if (!sql) continue;
    const inner: AnalyzerDiagnostic[] = [];
    const tokens = tokenize(sql.sql).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment' && t.type !== 'raw');
    checkMissingWhere(sql.sql, tokens, inner);
    diagnostics.push(...mapEmbeddedDiagnostics(inner, sql));
  }
}
