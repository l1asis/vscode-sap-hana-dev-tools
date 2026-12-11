/**
 * `HANA-LINT-413`: a table type name that the workspace schema index does not hold, close to one it holds `[XSC]`
 * `[XSA]` `[HDI]` `[CLOUD]`. Reads the types of parameters, variables and `RETURNS`, and the name after `TABLE LIKE` /
 * `ROW LIKE`, from the SQLScript resolver; runs only with the index, and stays silent for a name with nothing close to
 * it, which may be defined in another container or schema.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §14. Pure TypeScript, no `vscode` import.
 */
import { KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { fullNameOf, quoteNamePart, splitFullName, type IndexedObject, type IndexedObjectKind, type ObjectReference } from './schema-index';
import type { CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptRoutine, SqlScriptSpan, SqlScriptSymbolTable } from './sqlscript-symbols';
import { objectReference } from './sqlscript-types';
import { builtinTypeTypo } from './type-typos';
import { damerauLevenshtein, matchTypoCase } from './typo';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-413';

const TABLE_TYPE: readonly IndexedObjectKind[] = ['tableType'];
const TABLE_OR_VIEW: readonly IndexedObjectKind[] = ['table', 'view'];


const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): t is Token => t?.type === 'qident' || (t?.type === 'word' && !t.text.includes(':'));
const up = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

/** A name of §14.2 to check. */
interface WrittenName {
  /** The name parts, schema first. */
  readonly parts: readonly Token[];
  readonly ref: ObjectReference;
  readonly kinds: readonly IndexedObjectKind[];
  /** `TABLE LIKE` / `ROW LIKE`. */
  readonly like: boolean;
}

/** The closest candidate of §14.3. */
interface Suggestion {
  /** `<namespace>::<name>` or `<name>`, normalized. */
  readonly full: string;
  readonly distance: number;
}

/**
 * Two parts, case ignored, by the rule of `HANA-SYN-021` item 8: the written part has five characters or more, the same
 * first character as the candidate's (or its first two swapped), and is at most 1 edit away (up to five characters) or
 * 2 (longer). The distance, or `undefined` when the parts are not close.
 */
function partDistance(written: string, candidate: string): number | undefined {
  const w = written.toUpperCase();
  const c = candidate.toUpperCase();
  if (w.length < 5) return undefined;
  const max = Math.min(w.length, c.length) <= 5 ? 1 : 2;
  if (Math.abs(w.length - c.length) > max) return undefined;
  const sameHead = w[0] === c[0] || (c.length >= 2 && w[0] === c[1] && w[1] === c[0]);
  if (!sameHead) return undefined;
  const d = damerauLevenshtein(w, c);
  return d <= max ? d : undefined;
}

/** The distance of a written name to a candidate's name, part by part (§14.3 table), or `undefined`. */
function nameDistance(written: string, candidate: string): number | undefined {
  const w = splitFullName(written);
  const c = splitFullName(candidate);
  const sameNamespace = w.namespace.toUpperCase() === c.namespace.toUpperCase();
  const sameName = w.name.toUpperCase() === c.name.toUpperCase();
  if (sameNamespace && sameName) return 0;
  if (sameNamespace) return partDistance(w.name, c.name);
  if (sameName) return partDistance(w.namespace, c.namespace);
  return undefined;
}

/** The candidate's name as the QuickFix writes it in place of the written last part (§14.4). */
function replacementFor(written: Token, full: string): string {
  const bare = !quoteNamePart(full).startsWith('"') && !RESERVED.has(full);
  if (bare && written.type === 'word') return matchTypoCase(written.text, full);
  return `"${full.replace(/"/g, '""')}"`;
}

class TypeNameChecker {
  private readonly code: readonly Token[];
  private readonly indexOf = new Map<number, number>();
  private readonly created = new Set<string>();
  private readonly seen = new Set<number>();
  private readonly candidates = new Map<readonly IndexedObjectKind[], ReadonlyArray<{ object: IndexedObject; full: string }>>();

  constructor(
    private readonly table: SqlScriptSymbolTable,
    private readonly source: CalleeSource,
    private readonly out: AnalyzerDiagnostic[]
  ) {
    this.code = table.tokens.filter(isCode);
    this.code.forEach((t, i) => this.indexOf.set(t.start, i));
    for (let k = 0; k + 1 < this.code.length; k++) {
      // `TYPE`, `TABLE` or `VIEW` before a name: an object the script may create (§14.3 rule 2).
      if (!/^(?:TYPE|TABLE|VIEW)$/.test(up(this.code[k]))) continue;
      const parts = this.partsFrom(k + 1);
      const ref = parts ? objectReference(parts) : undefined;
      if (ref) this.created.add(ref.name);
    }
  }

  run(): void {
    for (const s of this.table.symbols) {
      if (s.kind !== 'parameter' && s.kind !== 'header-declaration' && s.kind !== 'variable') continue;
      if (s.detail.mode === 'RETURNS' || !s.detail.type) continue;
      this.check(s.detail.type, s.routine);
    }
    for (const r of this.table.routines) if (r.kind === 'function' && r.returns) this.check(r.returns, r, true);
  }

  /** The name parts `<a> [. <b>]...` from `k`, or `undefined` when no name starts there. */
  private partsFrom(k: number): Token[] | undefined {
    const parts: Token[] = [];
    for (let j = k; isName(this.code[j]); j += 2) {
      parts.push(this.code[j]);
      if (this.code[j + 1]?.text !== '.') return parts;
    }
    return undefined;
  }

  /** The name of §14.2 that the type `span` holds, or `undefined`. `returns`: the text after `RETURNS`. */
  private nameOf(span: SqlScriptSpan, returns: boolean): WrittenName | undefined {
    const a = this.indexOf.get(span.start);
    if (a === undefined) return undefined;
    let stop = a;
    while (stop < this.code.length && this.code[stop].end <= span.end) stop++;
    if (stop - a >= 3 && up(this.code[stop - 2]) === 'NOT' && up(this.code[stop - 1]) === 'NULL') stop -= 2;
    const first = this.code[a];
    let start = a;
    let kinds = TABLE_TYPE;
    let like = false;
    if (!returns && (up(first) === 'TABLE' || up(first) === 'ROW') && up(this.code[a + 1]) === 'LIKE') {
      start = a + 2;
      kinds = TABLE_OR_VIEW;
      like = true;
    } else {
      // A built-in type, or a keyword that starts another form of §6.2 (`TABLE (...)`, `LIKE`, `AUTO`).
      if (first.type === 'word' && (TYPES.has(up(first)) || KEYWORDS.has(up(first)))) return undefined;
      if (builtinTypeTypo(this.code, a) !== null) return undefined;
      // `<name> SEARCH KEY (<columns>)`: a sorted table variable of a table type.
      for (let k = a + 1; k + 2 < stop; k++) {
        if (up(this.code[k]) === 'SEARCH' && up(this.code[k + 1]) === 'KEY' && this.code[k + 2].text === '(') {
          stop = k;
          break;
        }
      }
    }
    const parts = this.partsFrom(start);
    if (!parts || parts.length > 2 || start + parts.length * 2 - 1 !== stop) return undefined;
    const ref = objectReference(parts);
    return ref ? { parts, ref, kinds, like } : undefined;
  }

  private check(span: SqlScriptSpan, routine: SqlScriptRoutine, returns = false): void {
    if (this.seen.has(span.start)) return;
    this.seen.add(span.start);
    const written = this.nameOf(span, returns);
    if (!written) return;
    const { ref } = written;
    const { index } = this.source;
    // §14.3 rules 1 – 3: a name that matches an object, that the text creates, or that a symbol has.
    if (index.lookup(ref).length > 0 || this.created.has(ref.name)) return;
    if (written.like && written.parts.length === 1 && this.table.symbols.some((s) => s.routine === routine && s.name === ref.name)) return;
    const suggestion = this.suggest(ref, written.kinds);
    if (!suggestion) return;
    const last = written.parts[written.parts.length - 1];
    const lastText = this.table.text.slice(last.start, last.end);
    const shown = this.table.text.slice(written.parts[0].start, last.end);
    const replacement = replacementFor(last, suggestion.full);
    const what = written.like ? 'table or view' : 'table type';
    this.out.push({
      ruleId: RULE,
      category: 'lint',
      severity: 'warning',
      message: `No ${what} of the workspace is named ${shown}. Did you mean ${replacement}?`,
      start: last.start,
      end: last.end,
      fixes: [
        {
          title: `Replace '${lastText}' with '${replacement}'`,
          kind: 'quickfix',
          isPreferred: true,
          edits: [{ start: last.start, end: last.end, newText: replacement }],
        },
      ],
    });
  }

  /** The candidates of `kinds` in the other files of the index, with their names (§14.3). */
  private candidatesOf(kinds: readonly IndexedObjectKind[]): ReadonlyArray<{ object: IndexedObject; full: string }> {
    let list = this.candidates.get(kinds);
    if (!list) {
      const { index, file } = this.source;
      list = index
        .objects()
        .filter((o) => kinds.includes(o.kind) && o.file !== file)
        .map((object) => ({ object, full: fullNameOf(object, index.namespaceOf(object)) }));
      this.candidates.set(kinds, list);
    }
    return list;
  }

  /** The closest candidate of §14.3, or `undefined` when there is none or two names are equally close. */
  private suggest(ref: ObjectReference, kinds: readonly IndexedObjectKind[]): Suggestion | undefined {
    let best: Suggestion | undefined;
    let tied = false;
    for (const { object, full } of this.candidatesOf(kinds)) {
      if (ref.schema !== undefined && object.schema !== ref.schema) continue;
      const distance = nameDistance(ref.name, full);
      if (distance === undefined) continue;
      if (!best || distance < best.distance) {
        best = { full, distance };
        tied = false;
      } else if (distance === best.distance && full !== best.full) {
        tied = true;
      }
    }
    return best && !tied ? best : undefined;
  }
}

/**
 * Adds the `HANA-LINT-413` findings of `text` to `out` (type-rules.md §14). `source`: the workspace schema index;
 * without it there is nothing to compare with.
 */
export function checkTypeNames(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource): void {
  if (!source) return;
  const table = sqlScriptSymbolsOf(text);
  if (table.routines.length === 0) return;
  new TypeNameChecker(table, source, out).run();
}
