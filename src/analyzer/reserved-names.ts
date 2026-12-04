/**
 * Reserved words used as unquoted declared names (`syntax-rules.md` `HANA-SYN-045`) `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Finds the declaration slots of one SQL section (`DECLARE` names, routine and cursor parameters, `FOR` loop
 * variables, table columns) whose name is an unquoted word of the catalog role `reserved`. The caller turns each slot
 * into a diagnostic and drops the cascade inside the slot's declaration. Token-level only: it needs no parser.
 */
import { RESERVED, TYPES } from '../formatter/keywords';
import { type Token } from '../formatter/tokenizer';
import { CLOUD_RESERVED, PARAM_MODES } from './keyword-sets';
import { isForLoopHeader } from './sql-statements';

export type ReservedNameKind = 'variable' | 'cursor' | 'condition' | 'parameter' | 'loop variable' | 'column';

export interface ReservedNameSlot {
  /** The reserved word. */
  readonly tokIdx: number;
  readonly kind: ReservedNameKind;
  /** Last token of the declaration (`;` of a `DECLARE`, `DO` of a `FOR` header, `,` or `)` after a list element). */
  readonly endTokIdx: number;
}

/** How `HANA-SYN-023` reads the list opened at `openIdx` (`isTypeListOpener`, `syntax.ts`). */
export type TypeListKind = (openIdx: number) => 'params' | 'columns' | null;

/**
 * Unquoted reserved words in the declaration slots of `tokens` (the code tokens of one SQL section). `cloudOnly`: the
 * target platform set is SAP HANA Cloud alone, where the words of catalog role `reserved-cloud` are reserved too.
 */
export function findReservedDeclaredNames(tokens: readonly Token[], listKind: TypeListKind, cloudOnly = false): ReservedNameSlot[] {
  const up = (k: number): string => (tokens[k]?.type === 'word' ? tokens[k].text.toUpperCase() : '');
  const tx = (k: number): string => tokens[k]?.text ?? '';
  const isReserved = (k: number): boolean => tokens[k]?.type === 'word' && (RESERVED.has(up(k)) || (cloudOnly && CLOUD_RESERVED.has(up(k))));
  const isName = (k: number): boolean => tokens[k]?.type === 'word' || tokens[k]?.type === 'qident';
  /** First token at depth 0 from `k` for which `stop` holds, or the last token. */
  const scanTo = (k: number, stop: (j: number) => boolean): number => {
    let depth = 0;
    for (let j = k; j < tokens.length; j++) {
      const s = tx(j);
      if (s === '(' || s === '[') depth++;
      else if (s === ')' || s === ']') {
        if (depth === 0) return j;
        depth--;
      } else if (depth === 0 && stop(j)) return j;
    }
    return tokens.length - 1;
  };
  const slots: ReservedNameSlot[] = [];
  const add = (tokIdx: number, kind: ReservedNameKind, endTokIdx: number): void => {
    if (isReserved(tokIdx)) slots.push({ tokIdx, kind, endTokIdx });
  };

  /** `DECLARE` at `k`: `[CURSOR] <name> {, <name>} [CURSOR | CONDITION | <type> ...]`. */
  const declare = (k: number): void => {
    let n = k + 1;
    if ((up(n) === 'EXIT' || up(n) === 'CONTINUE') && up(n + 1) === 'HANDLER') return;
    const end = scanTo(n, (j) => tx(j) === ';' || up(j) === 'BEGIN');
    if (up(n) === 'CURSOR') {
      add(n + 1, 'cursor', end);
      return;
    }
    const names: number[] = [];
    for (;;) {
      if (!isName(n)) return;
      names.push(n);
      if (tx(n + 1) !== ',') break;
      n += 2;
    }
    const after = up(n + 1);
    const kind: ReservedNameKind = after === 'CURSOR' ? 'cursor' : after === 'CONDITION' ? 'condition' : 'variable';
    for (const name of names) add(name, kind, end);
  };

  /** Elements of the list opened at `open`: parameters or columns. */
  const list = (open: number, kind: 'params' | 'columns'): void => {
    let k = open + 1;
    while (k < tokens.length && tx(k) !== ')') {
      const end = scanTo(k, (j) => tx(j) === ',');
      if (kind === 'params') {
        let n = k;
        // Pragmas in front of the parameter: `@AnalyzerSuppress('...')`
        while (tx(n) === '@' && tokens[n + 1]?.type === 'word' && tx(n + 2) === '(') n = scanTo(n + 3, () => false) + 1;
        // The mode is never the name, even before a token that is no name (`IN @t`)
        if (PARAM_MODES.has(up(n))) n++;
        add(n, 'parameter', end);
      } else if (TYPES.has(up(k + 1))) {
        // A column's type is a built-in SQL type; a subquery (`SELECT a ...`) or a constraint never has one there
        add(k, 'column', end);
      }
      if (tx(end) !== ',') break;
      k = end + 1;
    }
  };

  for (let k = 0; k < tokens.length; k++) {
    const w = up(k);
    if (w === 'DECLARE') declare(k);
    else if (w === 'FOR' && up(k - 1) !== 'HANDLER' && isForLoopHeader(tokens, k)) add(k + 1, 'loop variable', scanTo(k + 2, (j) => up(j) === 'DO'));
    else if (tx(k) === '(' && tokens[k].type !== 'word') {
      const kind = listKind(k);
      if (kind) list(k, kind);
    }
  }
  return slots;
}
