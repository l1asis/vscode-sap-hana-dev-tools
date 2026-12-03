/**
 * Migration to SAP HANA Cloud: features of SAP HANA Platform 2.0 that SAP HANA Cloud does not offer.
 * Spec: `docs/specs/diagnostics/migration-xsc-to-hdi.md` §4.
 */

import { tokenize, type Token } from '../formatter/tokenizer';
import { onlyPlatform, targetsPlatform, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

const word = (t: Token | undefined, w: string): boolean => t?.type === 'word' && t.text.toUpperCase() === w;

/** Quick pre-check: no R language clause, no tokenizing. */
const R_LANGUAGE_RE = /\bLANGUAGE\s+R(?:LANG)?\b/i;

/**
 * `HANA-MIG-030`: `LANGUAGE R | RLANG` in a procedure header `[XSC]` `[XSA]` `[HDI]`. SAP HANA Cloud has no R
 * integration. `error` when the target platform set is `cloud` alone, `warning` beside another target, nothing
 * without `cloud`.
 */
export function checkRProcedures(text: string, platforms: TargetPlatforms | undefined, diagnostics: AnalyzerDiagnostic[]): void {
  if (!targetsPlatform(platforms, 'cloud') || !R_LANGUAGE_RE.test(text)) return;
  const severity = onlyPlatform(platforms, 'cloud') ? 'error' : 'warning';

  // R bodies become one `foreignBody` token, so R code cannot open a string that hides a later statement.
  const toks = tokenize(text, { rawForeignBodies: true, collapseFormatOff: false }).filter(
    (t) => t.type !== 'lineComment' && t.type !== 'blockComment'
  );

  // A statement ends at `;`, and after the `END` of a foreign body, which may stand without `;`.
  const endsStatement = (i: number): boolean =>
    i === toks.length ||
    (toks[i].type === 'punct' && toks[i].text === ';') ||
    (toks[i - 1]?.type === 'foreignBody' && word(toks[i], 'END'));

  let stmtStart = 0;
  for (let i = 0; i <= toks.length; i++) {
    if (!endsStatement(i)) continue;
    const lang = rLanguageClause(toks, stmtStart, i);
    if (lang) {
      const [kw, name] = lang;
      diagnostics.push({
        ruleId: 'HANA-MIG-030',
        category: 'migration',
        severity,
        message: `SAP HANA Cloud has no R integration, so a LANGUAGE ${name.text} procedure cannot be deployed there. Implement this logic another way.`,
        start: kw.start,
        end: name.end,
        fixes: [],
      });
    }
    stmtStart = i + 1;
  }
}

/** The `LANGUAGE` and `R` / `RLANG` tokens of a procedure header in `toks[from, to)`, or undefined. */
function rLanguageClause(toks: readonly Token[], from: number, to: number): [Token, Token] | undefined {
  let i = from;
  if (word(toks[i], 'CREATE')) {
    i++;
    if (word(toks[i], 'OR') && word(toks[i + 1], 'REPLACE')) i += 2;
  } else if (word(toks[i], 'ALTER')) {
    i++;
  }
  if (!word(toks[i], 'PROCEDURE')) return undefined;

  let depth = 0;
  for (i++; i + 1 < to; i++) {
    const t = toks[i];
    if (t.type === 'punct' && t.text === '(') depth++;
    else if (t.type === 'punct' && t.text === ')') depth = Math.max(0, depth - 1);
    if (depth > 0) continue;
    if (word(t, 'AS') || word(t, 'BEGIN')) return undefined;
    if (word(t, 'LANGUAGE')) {
      const name = toks[i + 1];
      return word(name, 'R') || word(name, 'RLANG') ? [t, name] : undefined;
    }
  }
  return undefined;
}
