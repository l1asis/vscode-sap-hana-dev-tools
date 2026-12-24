/**
 * `HANA-LINT-424`: a name that is longer than SAP HANA allows `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`.
 *
 * Reads every name of a SQL or SQLScript text, and the names of a Classic key-value `.hdbtable` / `.hdbstructure`. An
 * identifier has at most 127 characters, or 127 bytes by one guide of SAP HANA Platform; an alias has 128 characters.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §25. Pure TypeScript on the token stream, no `vscode` import.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import { KEYWORDS } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { DROP_NAME_NOUNS, RESERVED_OPERANDS } from './keyword-sets';
import { normalizeNamePart } from './schema-index';
import { isName, readName, up } from './schema-tokens';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { classicNames, withoutMarkers } from './table-definitions';
import { targetsOnPremise, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic } from './types';

/** The limits of "System Limitations" (§25.1). */
const NAME_LIMIT = 127;
const ALIAS_LIMIT = 128;
/** The fewest UTF-16 units of a name with more than {@link NAME_LIMIT} bytes: a unit has at most three. */
const SHORTEST = Math.ceil((NAME_LIMIT + 1) / 3);

/** A name without its quotes, at its place in the text. */
interface Name {
  readonly value: string;
  readonly start: number;
  readonly end: number;
  readonly alias?: boolean;
}

const utf8Length = (text: string): number => Buffer.byteLength(text, 'utf8');

/** The finding for `name`, or `undefined` when it is short enough. */
function check({ value, start, end, alias }: Name, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic | undefined {
  const characters = [...value].length;
  const limit = alias ? ALIAS_LIMIT : NAME_LIMIT;
  const finding = (severity: 'error' | 'warning', message: string): AnalyzerDiagnostic => ({ ruleId: 'HANA-LINT-424', category: 'lint', severity, message, start, end, fixes: [] });
  if (characters > limit) return finding('error', `This ${alias ? 'alias' : 'name'} has ${characters} characters. SAP HANA allows at most ${limit}.`);
  if (alias || !targetsOnPremise(platforms)) return undefined;
  const bytes = utf8Length(value);
  if (bytes <= NAME_LIMIT) return undefined;
  return finding('warning', `This name has ${characters} characters, but ${bytes} bytes in UTF-8. SAP HANA Platform may allow only ${NAME_LIMIT} bytes.`);
}

/** Whether the name at `k` gives an alias: after `AS`, or right after an expression or a table. */
function isAlias(code: readonly Token[], k: number): boolean {
  const prev = code[k - 1];
  if (!prev || !isName(code[k])) return false;
  const word = up(prev);
  if (word !== '') return word === 'AS' || word === 'END' || RESERVED_OPERANDS.has(word) || (!KEYWORDS.has(word) && !DROP_NAME_NOUNS.has(word));
  return prev.type === 'qident' || prev.type === 'string' || prev.type === 'number' || prev.type === 'var' || prev.type === 'sysvar' || prev.text === ')' || prev.text === ']';
}

/** Whether the token at `k` is part of a name of a remote object: `AT <remote source>.<database>.<schema>.<object>`. */
function isRemote(code: readonly Token[], k: number): boolean {
  let i = k;
  while (code[i - 1]?.text === '.' && isName(code[i - 2])) i -= 2;
  return i < k && up(code[i - 1]) === 'AT';
}

/** The long names of `code`, without the exceptions of §25.2. */
function longNames(text: string, code: readonly Token[]): Name[] {
  const out: (Name & { readonly at: number })[] = [];
  let braces = 0;
  code.forEach((t, k) => {
    if (t.text === '{') braces++;
    else if (t.text === '}') braces--;
    const { start, end } = t;
    if (t.type === 'sysvar') {
      // `a.b.c::NAME` without quotes is one name
      let i = k;
      while (i > 0 && code[i - 1].end === code[i].start && (code[i - 1].type === 'word' || code[i - 1].text === '.')) i--;
      if (i < k && readName(code, i)?.end === end) out.push({ value: text.slice(code[i].start, end), start: code[i].start, end, at: i });
      return;
    }
    if (end - start < SHORTEST) return;
    // the password of a user may stand in double quotes; it is no name
    if (up(code[k - 1]) === 'PASSWORD' || isRemote(code, k)) return;
    if (t.type === 'qident') {
      const next = code[k + 1];
      // no name: an open quote, one that runs over lines, and the key of a JSON object
      if (t.text.length < 2 || !t.text.endsWith('"') || /[\r\n]/.test(t.text) || (braces > 0 && (next?.type === 'var' || next?.text.startsWith(':')))) return;
      out.push({ value: normalizeNamePart(t.text), start, end, at: k });
    } else if (t.type === 'var') out.push({ value: t.text.slice(1), start: start + 1, end, at: k });
    else if (t.type === 'word') {
      // `<library>:<member>(` is one word
      let from = start;
      for (const part of t.text.split(':')) {
        out.push({ value: part, start: from, end: from + part.length, at: k });
        from += part.length + 1;
      }
    }
  });
  return withAliases(code, out);
}

/** Marks the names that the text gives as an alias somewhere: a use of one does not say what it names. */
function withAliases(code: readonly Token[], names: readonly (Name & { readonly at: number })[]): Name[] {
  const candidates = names.filter((n) => utf8Length(n.value) > NAME_LIMIT);
  if (candidates.length === 0) return [];
  const key = (value: string, quoted: boolean): string => (quoted ? value : value.toUpperCase());
  const keyOf = (n: Name & { readonly at: number }): string => key(n.value, code[n.at].type === 'qident');
  const aliases = new Set(candidates.filter((n) => isAlias(code, n.at)).map(keyOf));
  return candidates.map((n) => (aliases.has(keyOf(n)) ? { ...n, alias: true } : n));
}

/** Reports `HANA-LINT-424` in the SQL or SQLScript text `text`. */
export function checkNameLengths(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[]): void {
  const code = sqlScriptSymbolsOf(text).tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  out.push(...longNames(text, code).flatMap((n) => check(n, platforms) ?? []));
}

/** The findings of `HANA-LINT-424` in a file with SQL that the SQLScript analyzer does not read, or in a Classic key-value one. */
export function analyzeNameLengths(languageId: string, text: string, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  if (isKeyValueArtifact(languageId, text)) {
    // `[XSC]`: the SQL in a value of a `.hdbview` is read as a text of its own
    if (languageId === 'hdbtable' || languageId === 'hdbstructure') out.push(...classicNames(text).flatMap((n) => check(n, platforms) ?? []));
  } else checkNameLengths(languageId === 'hdbmigrationtable' ? withoutMarkers(text) : text, platforms, out);
  return out;
}
