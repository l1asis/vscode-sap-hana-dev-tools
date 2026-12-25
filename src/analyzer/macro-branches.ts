/**
 * The macro `##ifdef HANA_CLOUD ... [##else ...] ##endif` (sql-sqlscript.md §4.18): the text that each platform reads.
 */
import { tokenize, type Token } from '../formatter/tokenizer';

const OPEN = /^##IF(?:DEF)?$/i;
const ELSE = /^##ELSE$/i;
const CLOSE = /^##ENDIF$/i;

/** Code tokens without those of macro lines, so that the code of both branches reads on (sql-sqlscript.md §3.4.6). */
export function withoutMacroLines(code: readonly Token[]): readonly Token[] {
  if (!code.some((t) => t.type === 'word' && t.text.startsWith('##'))) return code;
  let inMacro = false;
  return code.filter((t, k) => {
    if (k === 0 || t.nlBefore > 0) inMacro = OPEN.test(t.text) || ELSE.test(t.text) || CLOSE.test(t.text);
    return !inMacro;
  });
}

/** `text` with blanks for the characters of `[from, to)`: line breaks stay, so every offset and line does too. */
const blank = (text: string, from: number, to: number): string => text.slice(from, to).replace(/[^\r\n]/g, ' ');

/**
 * `text` as SAP HANA reads it with the macro set, and without it: the macro lines and the other branch are blank. `null`
 * when the text has no macro, or one whose lines do not pair: macros do not nest, and each line of a macro starts with
 * its `##` word.
 */
export function macroBranches(text: string): [string, string] | null {
  if (!text.includes('##')) return null;
  const lineEnd = (at: number): number => {
    const nl = text.indexOf('\n', at);
    return nl === -1 ? text.length : nl;
  };
  /** The hidden ranges with the macro set (0) and without it (1). */
  const hidden: [Array<[number, number]>, Array<[number, number]>] = [[], []];
  let open: { start: number; other: number } | null = null;
  let found = false;
  for (const t of tokenize(text, { collapseFormatOff: false, slashComments: true, singleLineQident: true })) {
    if (t.type !== 'word' || !t.text.startsWith('##')) continue;
    if (text.slice(text.lastIndexOf('\n', t.start - 1) + 1, t.start).trim()) return null;
    const end = lineEnd(t.start);
    if (OPEN.test(t.text) && !open) {
      open = { start: t.start, other: -1 };
      hidden[0].push([t.start, end]);
    } else if (ELSE.test(t.text) && open?.other === -1) {
      open.other = t.start;
      hidden[1].push([open.start, end]);
    } else if (CLOSE.test(t.text) && open) {
      const { start, other } = open;
      hidden[0].push([other === -1 ? t.start : other, end]);
      hidden[1].push([other === -1 ? start : t.start, end]);
      open = null;
      found = true;
    } else return null;
  }
  if (!found || open) return null;
  const read = (ranges: ReadonlyArray<[number, number]>): string => {
    let out = '';
    let at = 0;
    for (const [from, to] of ranges) {
      out += text.slice(at, from) + blank(text, from, to);
      at = to;
    }
    return out + text.slice(at);
  };
  return [read(hidden[0]), read(hidden[1])];
}
