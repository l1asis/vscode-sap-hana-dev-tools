/**
 * OData services `[XSC]` `[XSA]`: the objects and columns that an `.xsodata` file names (grammars/xsodata.md §5), and
 * their checks (docs/specs/diagnostics/odata-rules.md): `HANA-LINT-701` – `HANA-LINT-706`.
 */
import { xsodataTokenize, type XsodataToken } from '../formatter/xsodata';
import { unescapeKvString } from './embedded-sql';
import { baseNameOf, folderIsPackage, fullNameOf, type IndexedObject, type ObjectReference, type SchemaIndex } from './schema-index';
import { closeName } from './tabledata';
import { rootOf } from './tabledata-source';
import { targetsPlatform, type TargetPlatforms } from './target-platforms';
import type { AnalyzerContext, AnalyzerDiagnostic, CodeFixSuggestion, TextEditSpan } from './types';

// ---- reading a service (§2.1, §2.3) ---------------------------------------------------------------------------------

/** `"<package>/<file>.<suffix>"`: a file of the repository. */
export const REPOSITORY_FILE = /^(.+)\/([^/]+)(\.[^./]+)$/;

interface Span {
  readonly start: number;
  readonly end: number;
}

/** A column name: the string with its quotes, and its value. */
export interface ODataColumn extends Span {
  readonly name: string;
}

export type ODataPlace = 'with' | 'without' | 'key' | 'concurrencytoken' | 'aggregates' | 'principal' | 'dependent';

/** The columns of a clause, from its `(` to its `)`. */
export interface ODataList extends Span {
  readonly place: ODataPlace;
  /** The word before the list. */
  readonly word: Span;
  readonly columns: readonly ODataColumn[];
  /** The list is closed and holds names and commas alone (§2.3). */
  readonly whole: boolean;
}

/** What an entity set exposes, or a link table: an object by its name, or the objects of a file of the repository. */
export type ODataObject =
  | { readonly kind: 'name'; readonly ref: ObjectReference }
  | { readonly kind: 'file'; readonly package: string; readonly base: string; readonly suffix: string };

export interface ODataEntity {
  readonly object: ODataObject;
  /** The `as` name, or the one that the entity set has without it. */
  readonly set: string;
  readonly lists: readonly ODataList[];
  /** The key clause generates a column (`generate local`); its name when it is written. */
  readonly generated?: { readonly name?: string };
  /** The word `concurrencytoken`. */
  readonly token?: Span;
  readonly aggregates?: boolean;
}

type Role = 'principal' | 'dependent';

export interface ODataAssociation {
  readonly ends: Readonly<Partial<Record<Role, { readonly set: string; readonly list?: ODataList }>>>;
  readonly over?: { readonly object: ODataObject; readonly lists: readonly ODataList[] };
}

export interface ODataService {
  readonly entities: readonly ODataEntity[];
  readonly associations: readonly ODataAssociation[];
}

/** The words of an entity set, and of an association, that a string outside parentheses follows. */
const ENTITY_STRINGS: ReadonlySet<string> = new Set(['as', 'local', 'using', 'property']);
const ASSOCIATION_STRINGS: ReadonlySet<string> = new Set(['association', 'parameters', 'principal', 'dependent', 'multiplicity', 'over', 'using']);
const LIST_WORDS: ReadonlyMap<string, ODataPlace> = new Map([
  ['with', 'with'],
  ['without', 'without'],
  ['key', 'key'],
  ['keys', 'key'],
  ['concurrencytoken', 'concurrencytoken'],
  // a mistake that `HANA-SYN-021` reports (grammars/xsodata.md §3.2)
  ['etag', 'concurrencytoken'],
]);

class ServiceReader {
  private readonly toks: readonly XsodataToken[];

  constructor(private readonly text: string) {
    this.toks = xsodataTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  }

  read(): ODataService {
    const entities: ODataEntity[] = [];
    const associations: ODataAssociation[] = [];
    for (const [a, b] of this.entries()) {
      if (this.word(a) === 'association') associations.push(this.association(a, b));
      else {
        const e = this.entity(this.word(a) === 'entity' ? a + 1 : a, b);
        if (e) entities.push(e);
      }
    }
    return { entities, associations };
  }

  /** The entries of the service, each up to its `;`. */
  private entries(): [number, number][] {
    const { toks } = this;
    const out: [number, number][] = [];
    const service = toks.findIndex((_, i) => this.word(i) === 'service');
    const open = service < 0 ? -1 : toks.findIndex((t, k) => k > service && t.text === '{');
    if (open < 0) return out;
    let from = open + 1;
    for (let i = from, depth = 0; i <= toks.length; i++) {
      const x = toks[i]?.text;
      if (x === '{') depth++;
      else if (x === '}' && depth > 0) depth--;
      else if (x === undefined || (depth === 0 && (x === ';' || x === '}'))) {
        if (i > from) out.push([from, i]);
        if (x !== ';') break;
        from = i + 1;
      }
    }
    return out;
  }

  private word(i: number): string {
    const t = this.toks[i];
    return t?.type === 'word' ? t.text.toLowerCase() : '';
  }

  /** The value of the closed string at `i`, or `undefined`. */
  private string(i: number): string | undefined {
    const t = this.toks[i];
    if (t?.type !== 'string' || t.end - t.start < 2 || this.text[t.end - 1] !== '"') return undefined;
    return unescapeKvString(this.text, t.start, t.end, '').sql;
  }

  /** The `)` of the `(` at `k`, or `end`. */
  private close(k: number, end: number): number {
    for (let i = k, depth = 0; i < end; i++) {
      if (this.toks[i].text === '(') depth++;
      else if (this.toks[i].text === ')' && --depth === 0) return i;
    }
    return end;
  }

  /**
   * Where the entry `a` ... `b` ends: before a string that no word of `strings` introduces, or a second `association`,
   * since the `;` before them is missing (§2.3).
   */
  private entryEnd(a: number, b: number, strings: ReadonlySet<string>): number {
    for (let i = a; i < b; i++) {
      if (this.toks[i].text === '(') i = this.close(i, b);
      else if (this.word(i) === 'association' || this.word(i) === 'service') return i;
      else if (this.toks[i].type === 'string') {
        const before = this.word(i - 1);
        const parameters = before === 'entity' && (this.word(i - 2) === 'via' || this.word(i - 2) === 'and');
        if (!strings.has(before) && !parameters && this.toks[i - 1]?.text !== '.') return before === 'entity' ? i - 1 : i;
      }
    }
    return b;
  }

  /** The list whose `(` is at `k`, after the word at `at`; `undefined` when no list starts there. */
  private list(place: ODataPlace, at: number, k: number, end: number): ODataList | undefined {
    const { toks } = this;
    if (k >= end || toks[k].text !== '(') return undefined;
    const to = this.close(k, end);
    const columns: ODataColumn[] = [];
    // each item is `"<column>"`, or `<function> of "<column>"`
    const lead = place === 'aggregates' ? 2 : 0;
    let whole = to < end;
    for (let i = k + 1, item = i; i <= to; i++) {
      if (i < to && toks[i].text !== ',') continue;
      const s = item + lead;
      const name = s < i ? this.string(s) : undefined;
      if (name && (lead === 0 || this.word(s - 1) === 'of')) {
        columns.push({ name, start: toks[s].start, end: toks[s].end });
        if (s + 1 !== i || /[\r\n]/.test(toks[s].text)) whole = false;
      } else whole = false;
      item = i + 1;
    }
    const { start, end: wordEnd } = toks[at];
    return { place, word: { start, end: wordEnd }, columns, whole, start: toks[k].start, end: to < end ? toks[to].end : toks[end - 1].end };
  }

  /** The object at `k`, the name that its entity set has without `as`, and the index after it. */
  private object(k: number): { object: ODataObject; set: string; next: number } | undefined {
    const schema = this.string(k) !== undefined && this.toks[k + 1]?.text === '.' && this.string(k + 2) !== undefined ? this.string(k) : undefined;
    const name = this.string(schema !== undefined ? k + 2 : k);
    if (!name) return undefined;
    const next = schema !== undefined ? k + 3 : k + 1;
    const file = schema !== undefined || name.includes('::') ? null : REPOSITORY_FILE.exec(name);
    if (file) return { object: { kind: 'file', package: file[1], base: file[2], suffix: file[3] }, set: file[2], next };
    if (schema === undefined && name.includes('/')) return undefined;
    const at = name.lastIndexOf('::');
    return { object: { kind: 'name', ref: { ...(schema !== undefined ? { schema } : {}), name } }, set: at >= 0 ? name.slice(at + 2) : name, next };
  }

  private entity(a: number, b: number): ODataEntity | undefined {
    const o = this.object(a);
    if (!o) return undefined;
    let i = o.next;
    let set = o.set;
    if (this.word(i) === 'as' && this.string(i + 1) !== undefined) {
      set = this.string(i + 1)!;
      i += 2;
    }
    const end = this.entryEnd(i, b, ENTITY_STRINGS);
    const lists: ODataList[] = [];
    let generated: { name?: string } | undefined;
    let token: Span | undefined;
    let aggregates = false;
    for (; i < end; i++) {
      const w = this.word(i);
      const place = LIST_WORDS.get(w);
      let open = i;
      if (place) {
        open = i + 1;
        const list = this.list(place, i, open, end);
        if (list) lists.push(list);
        if (place === 'concurrencytoken') token ??= { start: this.toks[i].start, end: this.toks[i].end };
        else if (!list && place === 'key' && this.word(open) === 'generate') {
          const name = this.word(open + 1) === 'local' && open + 2 < end ? this.string(open + 2) : undefined;
          generated = name !== undefined ? { name } : {};
        }
      } else if (w === 'aggregates') {
        aggregates = true;
        open = this.word(i + 1) === 'always' ? i + 2 : i + 1;
        const list = this.list('aggregates', i, open, end);
        if (list) lists.push(list);
      }
      if (open < end && this.toks[open].text === '(') i = this.close(open, end);
    }
    return { object: o.object, set, lists, ...(generated ? { generated } : {}), ...(token ? { token } : {}), ...(aggregates ? { aggregates } : {}) };
  }

  private association(a: number, b: number): ODataAssociation {
    const end = this.entryEnd(a + 1, b, ASSOCIATION_STRINGS);
    let over = a + 1;
    while (over < end && this.word(over) !== 'over') over++;
    const ends: Partial<Record<Role, { set: string; list?: ODataList }>> = {};
    for (let i = a + 1; i < over; i++) {
      const w = this.word(i);
      if ((w !== 'principal' && w !== 'dependent') || ends[w]) continue;
      const set = this.string(i + 1);
      if (set === undefined) continue;
      const list = this.list(w, i, i + 2, over);
      ends[w] = { set, ...(list ? { list } : {}) };
    }
    const link = over < end ? this.object(over + 1) : undefined;
    if (!link) return { ends };
    const lists: ODataList[] = [];
    for (let i = link.next; i < end; i++) {
      const w = this.word(i);
      const list = w === 'principal' || w === 'dependent' ? this.list(w, i, i + 1, end) : undefined;
      if (list) lists.push(list);
    }
    return { ends, over: { object: link.object, lists } };
  }
}

/** The entity sets and associations of an `.xsodata` text, with the columns they name (§2.1). */
export const readODataService = (text: string): ODataService => new ServiceReader(text).read();

/** The objects of a repository file: those named after it, and all of them. */
export function objectsOfFile(index: SchemaIndex, file: ODataObject & { readonly kind: 'file' }): { named: IndexedObject[]; all: IndexedObject[] } {
  const { base, suffix } = file;
  const all = index.objects().filter((o) => baseNameOf(o.path) === base && o.path.slice(o.path.lastIndexOf('/') + 1 + base.length) === suffix && folderIsPackage(file.package, o.path));
  const named = all.filter((o) => o.name.slice(Math.max(o.name.lastIndexOf(':'), o.name.lastIndexOf('.')) + 1).toUpperCase() === base.toUpperCase());
  return { named, all };
}

/** The names that an `.xsodata` text reads from the index (§4). */
export function odataNames(text: string): ReadonlySet<string> {
  const { entities, associations } = readODataService(text);
  const objects = [...entities.map((e) => e.object), ...associations.flatMap((a) => (a.over ? [a.over.object] : []))];
  return new Set(
    objects.map((o) => {
      if (o.kind === 'file') return o.base;
      const { name } = o.ref;
      const at = name.lastIndexOf('::');
      return at >= 0 ? name.slice(at + 2) : name.slice(name.indexOf('/') + 1);
    })
  );
}

// ---- the object of a place (§2.2) -----------------------------------------------------------------------------------

const EXPOSED: ReadonlySet<IndexedObject['kind']> = new Set(['table', 'view', 'synonym']);

/** The one table or view that `object` of the file `from` certainly names, after synonyms. */
function knownObject(index: SchemaIndex, object: ODataObject, from: string | undefined): IndexedObject | undefined {
  const root = from !== undefined ? rootOf(index, from) : undefined;
  const out = new Set<IndexedObject>();
  // a synonym may have the name of its table: both lead to one object
  const add = (found: readonly IndexedObject[], synonyms: number): boolean => {
    const hits = found.filter((o) => EXPOSED.has(o.kind));
    const own = hits.filter((o) => o.root === root);
    const counted = own.length > 0 ? own : hits;
    return counted.length > 0 && counted.every((o) => o.certain !== false && (o.kind === 'synonym' ? synonyms < 4 && add(index.targetsOf(o), synonyms + 1) : !!out.add(o)));
  };
  return add(object.kind === 'file' ? objectsOfFile(index, object).named : index.lookup(object.ref), 0) && out.size === 1 ? [...out][0] : undefined;
}

/** An object whose columns are all known. */
interface KnownObject {
  readonly object: IndexedObject;
  /** As messages name it: `Table "shop::ORDERS"`. */
  readonly shown: string;
  readonly columns: readonly string[];
}

function known(index: SchemaIndex | undefined, object: ODataObject, from: string | undefined): KnownObject | undefined {
  const o = index && knownObject(index, object, from);
  if (!o || o.columnsRevisable || !index.knowsEveryColumn(o)) return undefined;
  return { object: o, shown: `${o.kind === 'table' ? 'Table' : 'View'} "${fullNameOf(o, index.namespaceOf(o))}"`, columns: o.columns!.map((c) => c.name) };
}

// ---- diagnostics (§3) -----------------------------------------------------------------------------------------------

const quoted = (name: string): string => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const columnCount = (n: number): string => `${n} ${n === 1 ? 'column' : 'columns'}`;

function diagnostic(ruleId: string, message: string, span: Span, fix?: { readonly title: string; readonly edit: TextEditSpan }): AnalyzerDiagnostic {
  const fixes: CodeFixSuggestion[] = fix ? [{ title: fix.title, kind: 'quickfix', isPreferred: true, edits: [fix.edit] }] : [];
  return { ruleId, category: 'lint', severity: ruleId === 'HANA-LINT-703' ? 'warning' : 'error', message, start: span.start, end: span.end, fixes };
}

/** `HANA-LINT-701` (§3.1) in one list of `object`, whose entity set generates the column `generated`. */
function missingColumns(list: ODataList | undefined, object: KnownObject | undefined, generated?: string): AnalyzerDiagnostic[] {
  if (!list?.whole || !object) return [];
  return list.columns
    .filter((c) => c.name !== generated && !object.columns.includes(c.name))
    .map((c) => {
      const close = closeName(c.name, object.columns);
      return diagnostic(
        'HANA-LINT-701',
        `${object.shown} has no column "${c.name}".${close ? ` Did you mean "${close}"?` : ''}`,
        c,
        close ? { title: `Change to "${close}"`, edit: { start: c.start, end: c.end, newText: quoted(close) } } : undefined
      );
    });
}

/** The edit that removes the column at `at` of the list with a comma beside it; none beside a comment. */
function removal(text: string, list: ODataList, at: number): TextEditSpan | undefined {
  const c = list.columns[at];
  const next = list.columns[at + 1];
  const prev = list.columns[at - 1];
  const [start, end] = next ? [c.start, next.start] : prev ? [prev.end, c.end] : [0, 0];
  const between = next ? text.slice(c.end, end) : text.slice(start, c.start);
  return end > 0 && /^[\s,]*$/.test(between) ? { start, end, newText: '' } : undefined;
}

/** The columns of the object that are the key of the entity set (§3.3): none with a generated key, or when they are not known. */
function keyColumns(e: ODataEntity, object: KnownObject | undefined, index: SchemaIndex | undefined): string[] {
  const clauses = e.lists.filter((l) => l.place === 'key');
  if (e.generated || clauses.length > 1 || clauses.some((l) => !l.whole)) return [];
  const listed = clauses[0]?.columns.map((c) => c.name);
  return [...new Set(listed ?? (object?.object.kind === 'table' ? index?.primaryKeyOf(object.object) : undefined) ?? [])].filter((k) => !object || object.columns.includes(k));
}

/** `HANA-LINT-703` (§3.3). `misspelled`: `HANA-LINT-701` reports a name of the property list. */
function keyProperties(text: string, e: ODataEntity, list: ODataList, object: KnownObject | undefined, index: SchemaIndex | undefined, misspelled: boolean): AnalyzerDiagnostic[] {
  if (!list.whole) return [];
  const keys = keyColumns(e, object, index);
  if (list.place === 'without') {
    return list.columns.flatMap((c, i) => {
      if (!keys.includes(c.name)) return [];
      const edit = removal(text, list, i);
      return [diagnostic('HANA-LINT-703', `"${c.name}" is a key column: the entity set needs its property.`, c, edit && { title: `Remove "${c.name}" from without`, edit })];
    });
  }
  const missing = keys.filter((k) => !list.columns.some((c) => c.name === k));
  if (missing.length === 0 || misspelled) return [];
  const at = list.columns[list.columns.length - 1].end;
  return [
    diagnostic('HANA-LINT-703', `with leaves out the key ${missing.length === 1 ? 'column' : 'columns'} ${missing.map((k) => `"${k}"`).join(', ')}.`, list.word, {
      title: missing.length === 1 ? `Add "${missing[0]}" to with` : 'Add the key columns to with',
      edit: { start: at, end: at, newText: missing.map((k) => `, ${quoted(k)}`).join('') },
    }),
  ];
}

/** `HANA-LINT-702` (§3.2). */
function listLengths(a: ODataAssociation): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  const compare = (first: ODataList | undefined, second: ODataList | undefined, message: (n: number, m: number) => string): void => {
    if (!first?.whole || !second?.whole || first.columns.length === second.columns.length) return;
    out.push(diagnostic('HANA-LINT-702', `${message(first.columns.length, second.columns.length)} The columns are joined in pairs.`, second));
  };
  compare(a.ends.principal?.list, a.ends.dependent?.list, (n, m) => `The dependent end lists ${columnCount(m)}, the principal end ${n}.`);
  for (const role of ['principal', 'dependent'] as const) {
    compare(a.ends[role]?.list, a.over?.lists.find((l) => l.place === role), (n, m) => `The link table lists ${columnCount(m)} for the ${role} end, which has ${n}.`);
  }
  return out;
}

/** The first word of each clause and setting that XS Classic rejects (grammars/xsodata.md §3.2, §5.2). `COUNT` is one before `of`. */
const ONLY_XSA = /^(?:hints|limits|noDimensionAnnoOnTextProperty|admindata|scopes|expand|count)$/i;

/** `HANA-LINT-705` (§3.5). Every name is a string, so each word is a keyword. */
function clausesOfXsa(text: string, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic[] {
  if (!targetsPlatform(platforms, 'xsc') || targetsPlatform(platforms, 'hdi')) return [];
  const toks = xsodataTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  return toks
    .filter((t) => t.type === 'word' && ONLY_XSA.test(t.text))
    .map((t) => diagnostic('HANA-LINT-705', `'${t.text}' is available in XS Advanced only. XS Classic rejects the service.`, t));
}

/** `HANA-LINT-706` (§3.6): reported when each target platform rejects the entity set, with its reason. */
function tokenConflicts(text: string, e: ODataEntity, object: KnownObject | undefined, index: SchemaIndex | undefined, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic[] {
  const { token, generated } = e;
  if (!token) return [];
  const xsc = generated ? [diagnostic('HANA-LINT-706', 'XS Classic does not take concurrencytoken with a generated key.', token)] : [];
  const xsa = e.aggregates ? [diagnostic('HANA-LINT-706', 'XS Advanced does not take concurrencytoken with aggregates.', token)] : [];
  const keys = generated ? [generated.name] : keyColumns(e, object, index);
  for (const list of e.lists) {
    if (list.place !== 'concurrencytoken' || !list.whole) continue;
    list.columns.forEach((c, i) => {
      if (!keys.includes(c.name)) return;
      const edit = removal(text, list, i);
      xsa.push(diagnostic('HANA-LINT-706', `"${c.name}" is a key column: XS Advanced does not take it in concurrencytoken.`, c, edit && { title: `Remove "${c.name}" from concurrencytoken`, edit }));
    });
  }
  const targets = [...(targetsPlatform(platforms, 'xsc') ? [xsc] : []), ...(targetsPlatform(platforms, 'hdi') ? [xsa] : [])];
  return targets.every((found) => found.length > 0) ? targets.flat() : [];
}

/** The rules of odata-rules.md on one `.xsodata` document. */
export function analyzeODataService(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  // with the other lint rules (`hanasql.analyze.syntax`)
  if (ctx.options?.syntax === false) return [];
  const { entities, associations } = readODataService(ctx.text);
  const index = ctx.options?.schemaIndex;
  const from = ctx.options?.schemaIndexFile;
  const out: AnalyzerDiagnostic[] = [];
  // an entity set that the service has twice stands for no object
  const sets = new Map<string, { object?: KnownObject; generated?: string }>();
  for (const e of entities) {
    const object = known(index, e.object, from);
    const generated = e.generated?.name;
    sets.set(e.set, sets.has(e.set) ? {} : { ...(object ? { object } : {}), ...(generated !== undefined ? { generated } : {}) });
    const properties = e.lists.filter((l) => l.whole && (l.place === 'with' || l.place === 'without'));
    for (const list of e.lists) {
      const missing = missingColumns(list, object, generated);
      out.push(...missing);
      if (properties.length === 1 && list === properties[0]) out.push(...keyProperties(ctx.text, e, list, object, index, missing.length > 0));
    }
    for (const second of properties.slice(1)) out.push(diagnostic('HANA-LINT-704', 'An entity set takes one property list: with or without.', second.word));
    out.push(...tokenConflicts(ctx.text, e, object, index, ctx.options?.targetPlatforms));
  }
  for (const a of associations) {
    for (const end of [a.ends.principal, a.ends.dependent]) {
      const set = end && sets.get(end.set);
      if (set) out.push(...missingColumns(end.list, set.object, set.generated));
    }
    if (a.over) {
      const link = known(index, a.over.object, from);
      for (const list of a.over.lists) out.push(...missingColumns(list, link));
    }
    out.push(...listLengths(a));
  }
  out.push(...clausesOfXsa(ctx.text, ctx.options?.targetPlatforms));
  return out;
}
