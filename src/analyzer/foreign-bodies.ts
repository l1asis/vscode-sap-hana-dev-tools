/**
 * Routine bodies in another language: R (`LANGUAGE R | RLANG`) `[XSC]` `[XSA]` `[HDI]` and GraphScript
 * (`LANGUAGE GRAPH`) `[XSA]` `[HDI]` `[CLOUD]`. The SQL analyzers do not check them, and must not lex them as SQL:
 * an apostrophe in an R comment (`# it's`) would open a string that hides the rest of the file.
 * Spec: docs/specs/diagnostics/syntax-rules.md §1 item 6.
 */

import { foreignBodySpans } from '../formatter/tokenizer';

/** Quick pre-check: no foreign language clause, no tokenizing (a comment may stand between `LANGUAGE` and the name). */
const LANGUAGE_RE = /\bLANGUAGE\b/i;
const FOREIGN_NAME_RE = /\b(?:R|RLANG|GRAPH)\b/i;

/**
 * `text` with every R and GraphScript routine body (the formatter's spans, sql-formatting.md §9.1) blanked out:
 * each character but a line break becomes a space. Offsets and line numbers stay the same, the routine keeps its
 * header, `BEGIN` and `END`, and the code after the routine is lexed as SQL again. An R body without an `END` that
 * starts its line ends at its first `END;` after code (`BEGIN x <- 1; END;`), where the formatter keeps the rest.
 */
export function maskForeignBodies(text: string): string {
  if (!LANGUAGE_RE.test(text) || !FOREIGN_NAME_RE.test(text)) return text;
  const spans = foreignBodySpans(text, { inlineREnd: true });
  if (spans.length === 0) return text;
  let out = '';
  let pos = 0;
  for (const { start, end } of spans) {
    out += text.slice(pos, start) + text.slice(start, end).replace(/[^\r\n]/g, ' ');
    pos = end;
  }
  return out + text.slice(pos);
}
