/**
 * The places of one file that name database objects, and how each is rewritten when the object gets another name
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. Reads SQL and SQLScript, the SQL in string literals and Classic values, CDS, JSON
 * configurations, roles, the data sources and the SQL of calculation views, the SQL strings and XSDS calls of XSJS code, OData
 * services, table data, table imports, analytic privileges and flowgraphs. What a name refers to is decided in
 * `object-references.ts`. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10, xsjs-language-service.md §9.6.
 */
import { objectOfUri, readCalculationView, xmlTextOf } from '../analyzer/calculationview-model';
import { isModeledViewLanguage, readModeledView } from '../analyzer/modeled-view-model';
import { unescapeKvString, unescapeSqlLiterals, type EmbeddedSql } from '../analyzer/embedded-sql';
import { SYS_FUNCTIONS } from '../analyzer/function-signatures';
import { findObjectProp, parseJsonAst, type JsonAstNode, type JsonObjectNode, type JsonPrimitiveNode } from '../analyzer/json-parser';
import { extractSchemaContent } from '../analyzer/schema-extract';
import { REPOSITORY_FILE } from '../analyzer/odata';
import { MODELED_VIEWS, normalizeNamePart, REPOSITORY_SCHEMA, type FileSchemaContent, type IndexedObject, type ObjectReference } from '../analyzer/schema-index';
import { cdsPath } from '../analyzer/schema-relations';
import { cdsName, cdsSkipAnnotation, closeOf, isCdsName, isName, libraryMember, lower, readName, splitTop, up } from '../analyzer/schema-tokens';
import { inOwnQuery, readSqlNames } from '../analyzer/sql-names';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens, type SqlScriptSymbolTable } from '../analyzer/sqlscript-symbols';
import { staticStringLiterals, staticStringRunEnd } from '../analyzer/string-literals';
import { classicKvEmbeddedSql } from '../analyzer/syntax';
import { parseXmlTree, type XmlAttr, type XmlElementNode } from '../analyzer/xml-parser';
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { kvTokenize, type KvToken } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import { isClassicHdbrole, roleTokenize, type RoleToken } from '../formatter/hdbrole';
import { KEYWORDS, RESERVED, TYPES } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { xsodataTokenize, type XsodataToken } from '../formatter/xsodata';
import { tokensWithin } from '../formatter/token-search';
import { findEntityCalls, findEntityNames, TABLE_NAME, type StringArgument } from '../xsjs/entities';
import { scanJsTokens } from '../xsjs/js-view';
import { decodeStringArgument, encodeJsString, findSqlStrings, type JsText } from '../xsjs/sql-strings';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import { declaredTableTypes } from './sql-tokens';

const SQL: ReadonlySet<string> = new Set(SQL_INTELLISENSE_LANGUAGES);
const CDS: ReadonlySet<string> = new Set(['hdbcds', 'hdbdd']);
/** JSON files whose top-level keys name objects that other files define. */
const KEYED: ReadonlySet<string> = new Set(['hdbsynonymconfig', 'hdbprojectionviewconfig', 'hdbvirtualtableconfig', 'hdbvirtualfunctionconfig', 'hdbvirtualprocedureconfig']);
/** JSON files whose entries have a `target`. */
const TARGETED: ReadonlySet<string> = new Set(['hdbsynonym', 'hdbpublicsynonym', 'hdbsynonymconfig', 'hdbprojectionviewconfig']);
const GRANTS: ReadonlySet<string> = new Set(['hdbgrants', 'hdbrevokes']);
/** XSJS code `[XSC]` `[XSA]`: its SQL strings and XSDS calls (xsjs-language-service.md §9.6). */
export const XSJS_LANGUAGES: ReadonlySet<string> = new Set(['xsjs', 'xsjslib']);

/** Files that name objects and define none: OData services, table data, table imports, analytic privileges, flowgraphs (§8.10). */
const CONSUMERS: ReadonlySet<string> = new Set(['xsodata', 'hdbtabledata', 'hdbti', 'hdbanalyticprivilege', 'analyticprivilege', 'hdbflowgraph']);

/** The languages whose files are read (§8.10 scan). */
export const OBJECT_SITE_LANGUAGES: readonly string[] = [
  ...new Set([...SQL, ...CDS, ...MODELED_VIEWS.keys(), ...KEYED, ...TARGETED, ...GRANTS, 'hdbrole', ...XSJS_LANGUAGES, ...CONSUMERS]),
];

export interface SiteFile {
  /** The URI or another key, as in the index. */
  readonly file: string;
  readonly root: string;
  readonly path: string;
  readonly languageId: string;
  readonly text: string;
}

/** The new name of an object or a parameter. */
export interface NewName {
  /** Normalized (workspace-index.md §3.1). */
  readonly name: string;
  /** The undelimited text as typed, for undelimited places. */
  readonly written?: string;
}

export interface SiteRange {
  readonly start: number;
  readonly end: number;
}

export interface SiteEdit extends SiteRange {
  readonly newText: string;
}

/** A written name with its quotes. Its last characters are the name of the object, after a namespace or contexts. */
export interface WrittenName extends SiteRange {
  /** The name has quotes, or stands for itself outside SQL: what is typed for it is the name as it stands. */
  readonly exact: boolean;
  /** The number of characters of the name: fewer than those of the reference when its namespace is written elsewhere. */
  readonly length: number;
  /** The range of the last `length` characters of the name, without its quotes. */
  part(length: number): SiteRange;
  /** Replaces the last `length` characters. */
  edit(length: number, next: NewName): SiteEdit;
  /** The name alone, when `edit` writes more than the name: an OData entity set keeps its name with `as`. */
  readonly plain?: WrittenName;
  /** `edit` adds an element to the one at `at`: the elements of several names are added in one edit. */
  readonly addition?: { readonly at: number; element(next: NewName): string; edit(elements: readonly string[]): SiteEdit };
}

/** `<name> =>` of a call. */
export interface ParameterLabel {
  /** Normalized. */
  readonly name: string;
  readonly written: WrittenName;
}

/**
 * Why a name only may be the object: in a string, in the schema of a grantor, a procedure of a flowgraph, or not in an
 * object position (§8.10).
 */
export type SiteDoubt = 'dynamic' | 'grantor' | 'flowgraph' | 'position';

/**
 * What a place of an artifact file names, for completion (workspace-index.md §6.12): a CDS `using`, association
 * target or view source; a data source of a calculation view (`resourceUri`, `columnObjectName`), which a
 * `targetVariable` names again, or a shared dimension
 * of its star join (`associatedObjectUri`); the target or the key of a synonym or a configuration; an object privilege;
 * an OData entity set, link table or procedure; a table of a table import (`table`, `hdbtable`, `cdstable`); a secured
 * model of an analytic privilege, whose `dimensionUri` `[XSC]` is a `dimension`. A data node of a flowgraph is a
 * `columnObject`, its procedure node a `procedure`.
 */
export type SitePlace =
  | 'cdsUsing'
  | 'cdsTarget'
  | 'cdsSource'
  | 'dataSource'
  | 'columnObject'
  | 'dimension'
  | 'target'
  | 'configKey'
  | 'privilege'
  | 'entitySet'
  | 'linkTable'
  | 'procedure'
  | 'importTable'
  | 'hdbtable'
  | 'cdstable'
  | 'model';

export interface ObjectSite {
  readonly ref: ObjectReference;
  readonly written: WrittenName;
  /**
   * The namespace, where it is written apart from the name: `demo.sales` of the CDS name `demo.sales::ORDERS` and of
   * the URI `/demo.sales/calculationviews/CV`.
   */
  readonly namespace?: WrittenName;
  /** The place of a name in an artifact file. */
  readonly place?: SitePlace;
  /** The place stands for the object under an alias: it keeps its text. */
  readonly alias?: true;
  readonly doubt?: SiteDoubt;
  /** For `<library>:<member>`: the normalized member. */
  readonly member?: string;
  /** For `<library>:<member>`: the member as written. */
  readonly memberWritten?: WrittenName;
  /** The named arguments, when the name is called. */
  readonly labels?: readonly ParameterLabel[];
  /**
   * The name uses nothing (§14.2): a CDS `using` declaration only brings it into the file, and the view of a passed
   * parameter is used by its data source.
   */
  readonly using?: true;
}

/**
 * A name of a library member: `<library>:<member>` (`site`, the library's), or a call by another member of its
 * library without the library's name (`library`), §8.10 library members.
 */
export interface MemberSite {
  readonly site?: ObjectSite;
  readonly library?: IndexedObject;
  /** Normalized. */
  readonly member: string;
  readonly written: WrittenName;
  readonly doubt?: SiteDoubt;
  readonly labels?: readonly ParameterLabel[];
}

/** What names a file of the repository. */
export interface FileEntryName {
  readonly package: string;
  /** Without the suffix. */
  readonly base: string;
  /** With its dot. */
  readonly suffix: string;
}

/** `<package>:<file>.<suffix>` of a Classic role, `"<package>/<file>.<suffix>"` of an OData service: a file of the repository. */
export interface FileSite extends FileEntryName {
  /** The base name. */
  readonly written: WrittenName;
  /** Makes the entry name another file. */
  edit(next: FileEntryName): SiteEdit;
}

/** An object that the file defines, and its name there; no `written` for an object named by its file. */
export interface DefinitionSite {
  readonly object: IndexedObject;
  readonly written?: WrittenName;
}

export interface ObjectSites {
  readonly content: FileSchemaContent;
  readonly definitions: readonly DefinitionSite[];
  readonly sites: readonly ObjectSite[];
  readonly members: readonly MemberSite[];
  readonly files: readonly FileSite[];
}

// ---- written names -------------------------------------------------------------------------------------------------

/** Where the text of a reader lies in the file: the file itself, or a decoded string in it. */
export interface Host {
  at(offset: number): number;
  endAt(offset: number): number;
  /** `text` as it is written at the offset `at` of the reader's text. */
  escape(text: string, at: number): string;
}

export const FILE: Host = { at: (i) => i, endAt: (i) => i, escape: (s) => s };

/** The decoded string `emb` of `text`, whose own offsets lie in `outer`. */
export function within(text: string, emb: EmbeddedSql, outer: Host): Host {
  return {
    at: (i) => outer.at(emb.map[i]),
    endAt: (i) => {
      if (i === 0) return outer.at(emb.map[0]);
      const last = emb.map[i - 1];
      // an escaped character takes two
      return outer.endAt(last + (emb.map[i] - last === 2 && /['"\\]/.test(text[last]) ? 2 : 1));
    },
    escape: (s, i) => outer.escape(emb.escape(s), emb.map[Math.min(i, emb.map.length - 1)]),
  };
}

const PLAIN = /^[A-Z_][A-Z0-9_#$]*$/;
const double = (s: string): string => s.replace(/"/g, '""');

/** A name as an undelimited SQL place writes it. */
export function sqlWord({ name, written }: NewName): string {
  if (written !== undefined) return written;
  return PLAIN.test(name) && !RESERVED.has(name) ? name : `"${double(name)}"`;
}

/** A name that stands for itself at `t`. `write`: the new name at this place. */
export function bare(t: SiteRange, exact: boolean, write: (next: NewName) => string, host: Host = FILE): WrittenName {
  const part = (length: number): SiteRange => ({ start: host.at(t.end - length), end: host.endAt(t.end) });
  return { start: host.at(t.start), end: host.endAt(t.end), exact, length: t.end - t.start, part, edit: (length, next) => ({ ...part(length), newText: host.escape(write(next), t.end - length) }) };
}

/** The string `emb`, with its quotes at `t` in `text`. */
function delimited(text: string, t: SiteRange, emb: EmbeddedSql, host: Host): WrittenName {
  return { ...bare({ start: 0, end: emb.sql.length }, true, (next) => next.name, within(text, emb, host)), start: host.at(t.start), end: host.endAt(t.end) };
}

/** A double-quoted SQL or CDS identifier at `t` in `text`. */
function quotedName(text: string, t: SiteRange, host: Host = FILE): WrittenName {
  let sql = '';
  const map: number[] = [];
  const close = t.end - 1;
  for (let i = t.start + 1; i < close; i++) {
    sql += text[i];
    map.push(i);
    if (text[i] === '"') i++;
  }
  map.push(close);
  return delimited(text, t, { key: '', sql, map, escape: double }, host);
}

/** A string of a JSON file or a Classic value. */
export const stringName = (text: string, t: SiteRange): WrittenName => delimited(text, t, unescapeKvString(text, t.start, t.end, ''), FILE);

/** The reference that the SQL tokens `tokens` write: `orders`, `s."app::orders"`, `app::orders`. */
export function sqlName(text: string, tokens: readonly Token[], host: Host): { ref: ObjectReference; written: WrittenName } | undefined {
  const name = readName(tokens, 0);
  if (!name) return undefined;
  const ref: ObjectReference = { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full };
  const last = tokens[tokens.length - 1];
  if (last.type === 'qident') return { ref, written: quotedName(text, last, host) };
  const word = bare(name, false, sqlWord, host);
  if (last.type !== 'sysvar') return { ref, written: word };
  // `app::orders`: a name that needs quotes takes them around the namespace, too
  const edit = (length: number, next: NewName): SiteEdit =>
    sqlWord(next).startsWith('"')
      ? { start: word.start, end: word.end, newText: host.escape(`"${double(name.full.slice(0, name.full.length - length) + next.name)}"`, name.start) }
      : word.edit(length, next);
  return { ref, written: { ...word, edit } };
}

// ---- SQL -----------------------------------------------------------------------------------------------------------

/** A static SQL string of SQL code (§8.10, string literals): its decoded text, and whether it is certain to be SQL. */
export interface SqlString {
  readonly emb: EmbeddedSql;
  /** Part of an `EXEC` / `EXECUTE IMMEDIATE` statement or of a concatenation. */
  readonly runs: boolean;
}

/** For each token of a code token list, whether `EXEC` or `IMMEDIATE` stands before it in its statement. */
const runsByCode = new WeakMap<readonly Token[], Uint8Array>();

function runsAt(code: readonly Token[], k: number): boolean {
  let runs = runsByCode.get(code);
  if (!runs) {
    runs = new Uint8Array(code.length);
    for (let i = 1; i < code.length; i++) {
      const before = code[i - 1];
      runs[i] = before.text === ';' ? 0 : runs[i - 1] || /^(?:EXEC|IMMEDIATE)$/.test(up(before)) ? 1 : 0;
    }
    runsByCode.set(code, runs);
  }
  return runs[k] === 1;
}

/**
 * The static SQL string that starts at the string token `code[k]` of the SQL code tokens `code` of `text`, and the index
 * after its literals. No `string` for a literal that is no static SQL string (a binary one, an open one).
 */
export function sqlStringAt(text: string, code: readonly Token[], k: number): { readonly end: number; readonly string?: SqlString } {
  const end = staticStringRunEnd(code, k);
  if (end === k) return { end: k + 1 };
  const literals = staticStringLiterals(code, k, end);
  const emb = literals && unescapeSqlLiterals(text, literals, '');
  if (!emb) return { end };
  const runs = code[k - 1]?.text === '||' || code[end]?.text === '||' || runsAt(code, k);
  return { end, string: { emb, runs } };
}

/** The static SQL strings of the SQL code tokens `code` of `text`, in order. */
export function sqlStringsOf(text: string, code: readonly Token[]): SqlString[] {
  const out: SqlString[] = [];
  for (let k = 0; k < code.length; ) {
    if (code[k].type !== 'string') {
      k++;
      continue;
    }
    const { end, string } = sqlStringAt(text, code, k);
    if (string) out.push(string);
    k = end;
  }
  return out;
}

/** Whether a string is read as SQL (§8.10, string literals): it is certain to be SQL, or it names an object in an object position. */
export function readsAsSql(sql: string, runs: boolean): boolean {
  return runs || readSqlNames(sqlCodeTokens(sqlScriptSymbolsOf(sql))).objects.length > 0;
}

/** The kinds that a name follows in `DROP TABLE <name>`, `COMMENT ON VIEW <name>`. */
const KIND_NOUN = /^(?:TABLE|VIEW|PROCEDURE|FUNCTION|SEQUENCE|SYNONYM|TYPE|LIBRARY)$/;
/** Words before an object in a fragment that does not read as a statement: `' FROM orders'`. */
const FRAGMENT_WORD = /^(?:FROM|JOIN|INTO|UPDATE|UPSERT|CALL)$/;

/** A table of a statement. `alias`: the only name that the rest of the statement has for it. */
interface StatementTable {
  readonly ref: ObjectReference;
  readonly alias?: string;
}

const referenceOf = (name: { readonly schema?: string; readonly full: string }): ObjectReference => ({
  ...(name.schema !== undefined ? { schema: name.schema } : {}),
  name: name.full,
});

/** Words after a name that make it an operand: `ON a BETWEEN 1 AND 2`. */
const PREDICATE_WORD = /^(?:IN|BETWEEN|LIKE|LIKE_REGEXPR|IS|NOT|MEMBER|AND|OR)$/;

class SqlSiteReader {
  private readonly table: SqlScriptSymbolTable;
  private readonly code: readonly Token[];
  private readonly covered = new Set<number>();
  private readonly indexOf = new Map<number, number>();
  /** The libraries of `USING <library> AS <alias>;`. */
  private readonly libraries = new Map<string, ObjectReference>();
  /** The index of the first token of each statement, and the tables of those that were read. */
  private readonly starts: readonly number[];
  private readonly statements = new Map<number, readonly StatementTable[]>();

  /** `dynamic`: the text is a string literal; `runs`: it is certain to be SQL. */
  constructor(
    private readonly text: string,
    private readonly host: Host,
    private readonly out: ObjectSite[],
    private readonly dynamic?: { readonly runs: boolean }
  ) {
    this.table = sqlScriptSymbolsOf(text);
    this.code = sqlCodeTokens(this.table);
    this.code.forEach((t, i) => this.indexOf.set(t.start, i));
    this.starts = [0, ...this.code.flatMap((t, i) => (t.text === ';' ? [i + 1] : []))];
  }

  read(): void {
    const { code } = this;
    const { names, objects } = readSqlNames(code);
    if (this.dynamic && !this.dynamic.runs && objects.length === 0) return;
    for (const { role, tokens } of objects) {
      // the name of a `WITH` query is none of an object, except in the query itself
      if (role === 'query' && !inOwnQuery(code, this.indexOf.get(tokens[0].start)!)) for (const t of tokens) this.covered.add(t.start);
      else this.add(tokens);
      if (role === 'library') this.useLibrary(tokens);
    }
    for (const tokens of declaredTableTypes(this.table, code)) this.add(tokens);
    this.columnTypes();

    const locals = new Set(this.table.occurrences.map((o) => o.start));
    for (let k = 0; k < code.length; k++) {
      const t = code[k];
      if (t.type === 'string') {
        k = this.strings(k) - 1;
        continue;
      }
      if (!isName(t) || code[k - 1]?.text === '.') continue;
      const last = this.pathEnd(k);
      const glued = code[last + 1]?.type === 'sysvar' && code[last + 1].text.startsWith('::') && code[last + 1].start === code[last].end;
      const end = glued ? last + 1 : last;
      if (!this.covered.has(t.start) && !(last === k && locals.has(t.start))) this.path(k, last, end, names.get(code[last].start));
      k = end;
    }
  }

  /** The index of the last part of the name `<part> {. <part>}` at `k`. */
  private pathEnd(k: number): number {
    let last = k;
    while (this.code[last + 1]?.text === '.' && isName(this.code[last + 2])) last += 2;
    return last;
  }

  private add(tokens: readonly Token[], extra: Partial<ObjectSite> = {}): void {
    const name = sqlName(this.text, tokens, this.host);
    if (!name) return;
    for (const t of tokens) this.covered.add(t.start);
    const after = (this.indexOf.get(tokens[tokens.length - 1].start) ?? this.code.length) + 1;
    const labels = extra.labels ?? this.labels(after);
    const doubt = this.dynamic ? 'dynamic' : extra.doubt;
    this.out.push({ ...name, ...extra, ...(doubt ? { doubt } : {}), ...(labels.length > 0 ? { labels } : {}) });
  }

  /** The `<name> =>` of the arguments, when the token `open` is their `(`. */
  private labels(open: number): ParameterLabel[] {
    const { code } = this;
    if (code[open]?.text !== '(') return [];
    return splitTop(code, open + 1, closeOf(code, open)).flatMap(([s]) => {
      const name = code[s + 1]?.text === '=>' && isName(code[s]) ? sqlName(this.text, [code[s]], this.host) : undefined;
      return name ? [{ name: name.ref.name, written: name.written }] : [];
    });
  }

  /** `USING <library> AS <alias>;` */
  private useLibrary(tokens: readonly Token[]): void {
    const { code } = this;
    const after = (this.indexOf.get(tokens[tokens.length - 1].start) ?? code.length) + 1;
    const name = readName(tokens, 0);
    if (name && up(code[after]) === 'AS' && isName(code[after + 1])) this.libraries.set(normalizeNamePart(code[after + 1].text), referenceOf(name));
  }

  /** `<variable> LIKE <table>.<column>` */
  private columnTypes(): void {
    const { code } = this;
    for (const { detail } of this.table.symbols) {
      const at = detail.type ? this.indexOf.get(detail.type.start) : undefined;
      if (at === undefined || up(code[at]) !== 'LIKE' || !isName(code[at + 1])) continue;
      const last = this.pathEnd(at + 1);
      if (last > at + 1 && !this.covered.has(code[at + 1].start)) this.add(code.slice(at + 1, last - 1));
    }
  }

  /** Reads the string literals from the token `k` on; returns the index after them. One level: no string in a string. */
  private strings(k: number): number {
    const { end, string } = sqlStringAt(this.text, this.code, k);
    if (string && !this.dynamic) new SqlSiteReader(string.emb.sql, within(this.text, string.emb, this.host), this.out, { runs: string.runs }).read();
    return end;
  }

  /** The name `[k, last]`, which is in no recorded object position; `end`: with its `::` part. */
  private path(k: number, last: number, end: number, role: string | undefined): void {
    const { code } = this;
    if (this.libraryMember(k, last, end)) return;
    const tokens = code.slice(k, end + 1);
    const next = code[end + 1];
    const word = k === end ? up(code[k]) : '';
    const keyword = RESERVED.has(word) || TYPES.has(word) || KEYWORDS.has(word);

    let before = k - 1;
    // `DROP TABLE IF EXISTS t`, `CREATE TABLE IF NOT EXISTS t`
    if (up(code[before]) === 'EXISTS') before -= up(code[before - 1]) === 'NOT' ? 2 : 1;
    if (before !== k - 1 && up(code[before]) === 'IF') before--;
    const prev = up(code[before]);

    if (role === 'definition') {
      // the index gives the definitions of the file itself
      if (this.dynamic && KIND_NOUN.test(prev)) this.add(tokens);
    } else if (KIND_NOUN.test(prev) && !keyword) {
      // `DROP TABLE s.orders`; not the member routine `PUBLIC PROCEDURE p`
      if (!/^(?:PUBLIC|PRIVATE)$/.test(up(code[before - 1]))) this.add(tokens);
    } else if (next?.text === '(' && role !== 'alias' && role !== 'column' && role !== 'label') {
      if (!keyword && !SYS_FUNCTIONS.has(word)) this.add(tokens);
    } else if (prev === 'ON' && !keyword && next?.type !== 'op' && next?.text !== '.' && !PREDICATE_WORD.test(up(next))) {
      // `GRANT EXECUTE ON s.p TO u`, `STRUCTURED PRIVILEGE p FOR SELECT ON v WHERE ...`
      this.add(tokens);
    } else if (role === 'column') this.qualifier(k, last);
    else if (role === 'alias' || role === 'label' || keyword) return;
    else if (readName(tokens, 0)?.full.includes('::') && next?.text !== '.') this.add(tokens);
    else if (!this.dynamic) this.add(tokens, { doubt: 'position' });
    else if (FRAGMENT_WORD.test(prev)) this.add(tokens);
  }

  /** `util:run(...)`, `"app::util":run(...)`; `false` when the name `[k, last]` is none. */
  private libraryMember(k: number, last: number, end: number): boolean {
    const { code } = this;
    const name = libraryMember(code, k, last, end);
    if (!name) return false;
    const { library, member, next: open } = name;
    this.covered.add(member.start);
    const written = sqlName(this.text, [member], this.host)?.written;
    const used = library.length === 1 ? this.libraries.get(normalizeNamePart(library[0].text)) : undefined;
    this.add(library, {
      member: normalizeNamePart(member.text),
      ...(written ? { memberWritten: written } : {}),
      labels: this.labels(open),
      ...(used ? { ref: used, alias: true } : {}),
    });
    return true;
  }

  /** `orders.id`, `s.orders.id`, `orders.*`: a table that the statement reads by this name, without an alias. */
  private qualifier(k: number, last: number): void {
    const { code } = this;
    const star = code[last + 1]?.text === '.' && code[last + 2]?.text === '*';
    if (!star && last === k) return;
    const tokens = code.slice(k, star ? last + 1 : last - 1);
    const name = readName(tokens, 0);
    if (!name) return;
    // `COMMENT ON COLUMN orders.id`
    if (up(code[k - 1]) === 'COLUMN' && up(code[k - 2]) === 'ON') {
      this.add(tokens, { labels: [] });
      return;
    }
    const tables = this.statementAt(k);
    const table = tables.find((s) => s.alias === undefined && s.ref.name === name.full && (name.schema === undefined || s.ref.schema === name.schema));
    if (!table) return;
    const clash = name.schema === undefined && tables.some((s) => s.alias === name.full);
    this.add(tokens, { ref: table.ref, labels: [], ...(clash ? { doubt: 'position' } : {}) });
  }

  /** The tables of the statement around the token `k`. */
  private statementAt(k: number): readonly StatementTable[] {
    const { code, starts } = this;
    let lo = 0;
    for (let hi = starts.length - 1; lo < hi; ) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= k) lo = mid;
      else hi = mid - 1;
    }
    const known = this.statements.get(lo);
    if (known) return known;
    const part = code.slice(starts[lo], starts[lo + 1] ?? code.length);
    const { names, objects } = readSqlNames(part);
    const at = new Map(part.map((t, i) => [t.start, i]));
    const out: StatementTable[] = [];
    for (const { role, tokens } of objects) {
      const name = readName(tokens, 0);
      if (!name || (role !== 'relation' && role !== 'table-function' && role !== 'query')) continue;
      let j = (at.get(tokens[tokens.length - 1].start) ?? part.length) + 1;
      if (role === 'table-function') j = closeOf(part, j) + 1;
      if (up(part[j]) === 'AS') j++;
      const aliased = part[j] !== undefined && names.get(part[j].start) === 'alias';
      const query = role === 'query' && !inOwnQuery(part, at.get(tokens[0].start)!);
      const alias = aliased ? normalizeNamePart(part[j].text) : query ? name.full : undefined;
      out.push({ ref: referenceOf(name), ...(alias !== undefined ? { alias } : {}) });
    }
    // `TABLE t (...) WITH ASSOCIATIONS (JOIN u AS a ON t.id = a.id)`
    const own = part.findIndex((t) => names.get(t.start) === 'definition');
    const defined = own >= 0 ? readName(part, own) : null;
    if (defined) out.push({ ref: referenceOf(defined) });
    this.statements.set(lo, out);
    return out;
  }
}

// ---- Classic key-value files `[XSC]` -------------------------------------------------------------------------------

function classicSites({ text, languageId }: SiteFile, out: ObjectSite[]): void {
  for (const emb of classicKvEmbeddedSql(languageId, text)) new SqlSiteReader(emb.sql, within(text, emb, FILE), out).read();
  const tokens = kvTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  let depends = false;
  tokens.forEach((t, i) => {
    if (t.type === 'ident' && tokens[i + 1]?.text === '=') depends = /^depends_on(?:_table|_view)?$/.test(t.text);
    else if (t.type === 'string' && depends) out.push({ ref: { name: unescapeKvString(text, t.start, t.end, '').sql }, written: stringName(text, t) });
  });
}

// ---- JSON files ----------------------------------------------------------------------------------------------------

function stringAt(node: JsonObjectNode, key: string): JsonPrimitiveNode | undefined {
  const value = findObjectProp(node, key)?.value;
  return value?.kind === 'string' && value.value ? value : undefined;
}

/** The object that the properties `schema` and `key` name. */
function jsonReference(text: string, node: JsonObjectNode, key: string, withSchema: boolean): { ref: ObjectReference; written: WrittenName } | undefined {
  const name = stringAt(node, key);
  if (!name) return undefined;
  const schema = withSchema ? stringAt(node, 'schema') : undefined;
  return { ref: { ...(schema ? { schema: String(schema.value) } : {}), name: String(name.value) }, written: stringName(text, name) };
}

function jsonSites({ text, languageId }: SiteFile, out: ObjectSite[]): void {
  const root = parseJsonAst(text);
  if (root?.kind !== 'object') return;
  if (languageId === 'hdbrole' || GRANTS.has(languageId)) {
    privilegeSites(root, GRANTS.has(languageId), text, out);
    return;
  }
  for (const p of root.properties) {
    if (KEYED.has(languageId) && p.key) out.push({ ref: { name: p.key }, written: stringName(text, { start: p.keyStart, end: p.keyEnd }), place: 'configKey' });
    const target = TARGETED.has(languageId) && p.value.kind === 'object' ? findObjectProp(p.value, 'target')?.value : undefined;
    // an object of another database, or of a schema that the file does not say
    if (target?.kind !== 'object' || ['database', 'logical_schema', 'remote'].some((key) => findObjectProp(target, key))) continue;
    const site = jsonReference(text, target, 'object', true);
    if (site) out.push({ ...site, place: 'target' });
  }
}

/** The entries of `object_privileges` at any depth. `grants`: they have a schema, else that of the grantor service. */
function privilegeSites(node: JsonAstNode, grants: boolean, text: string, out: ObjectSite[]): void {
  if (node.kind === 'array') for (const item of node.items) privilegeSites(item, grants, text, out);
  if (node.kind !== 'object') return;
  for (const { key, value } of node.properties) {
    if (key !== 'object_privileges' || value.kind !== 'array') {
      privilegeSites(value, grants, text, out);
      continue;
    }
    for (const item of value.items) {
      if (item.kind !== 'object' || findObjectProp(item, 'pattern_mode')) continue;
      const site = jsonReference(text, item, 'name', grants);
      if (site) out.push({ ...site, place: 'privilege', ...(grants && site.ref.schema === undefined ? { doubt: 'grantor' as const } : {}) });
    }
  }
}

// ---- Classic roles `[XSC]` -----------------------------------------------------------------------------------------

function roleSites({ text }: SiteFile, out: ObjectSite[], files: FileSite[]): void {
  const toks = roleTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const word = (t: RoleToken | undefined): string => (t?.type === 'word' ? t.text.toLowerCase() : '');
  const named = (t: RoleToken | undefined): t is RoleToken => t?.type === 'word' || t?.type === 'qident';
  const pathEnd = (k: number): number => (toks[k + 1]?.type === 'dot' && named(toks[k + 2]) ? pathEnd(k + 2) : k);
  for (let i = 0; i < toks.length; i++) {
    if (word(toks[i]) !== 'sql' || word(toks[i + 1]) !== 'object') continue;
    const catalog = word(toks[i - 1]) === 'catalog';
    for (let k = i + 2; named(toks[k]); k++) {
      const first = k;
      k = pathEnd(k);
      const t = toks[k];
      if (catalog) {
        const schema = k > first ? { schema: normalizeNamePart(toks[k - 2].text) } : {};
        out.push({ ref: { ...schema, name: normalizeNamePart(t.text) }, written: t.type === 'qident' ? quotedName(text, t) : bare(t, false, sqlWord), place: 'privilege' });
      } else if (toks[k + 1]?.type === 'colon' && named(toks[k + 2]) && toks[k + 1].end === toks[k + 2].start) {
        // `demo.app:P_INIT.hdbprocedure`
        const from = k + 2;
        k = pathEnd(from);
        if (k > from) {
          const range = { start: toks[from].start, end: toks[k - 2].end };
          const entry = { start: toks[first].start, end: toks[k].end };
          files.push({
            package: text.slice(toks[first].start, t.end),
            base: text.slice(range.start, range.end),
            suffix: text.slice(range.end, toks[k].end),
            written: bare(range, true, (next) => next.name),
            edit: (next) => ({ ...entry, newText: `${next.package}:${next.base}${next.suffix}` }),
          });
        }
      }
      k++;
      if (toks[k]?.type !== 'comma') break;
    }
  }
}

// ---- calculation, attribute and analytic views ---------------------------------------------------------------------------------------------

const ENTITIES: Readonly<Record<string, string>> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
export const escapeXml = (s: string): string => s.replace(/[&<>"]/g, (c) => Object.keys(ENTITIES).find((e) => ENTITIES[e] === c)!);

/** The name that the XML text at `t` writes, and its place. */
export function xmlName(text: string, t: SiteRange): { name: string; written: WrittenName } {
  const chars = [...text.slice(t.start, t.end).matchAll(/&(?:amp|lt|gt|quot|apos);|[^]/g)];
  const part = (length: number): SiteRange => ({ start: t.start + (chars[chars.length - length]?.index ?? t.end - t.start), end: t.end });
  return {
    name: chars.map(([c]) => ENTITIES[c] ?? c).join(''),
    written: { ...t, exact: true, length: chars.length, part, edit: (length, next) => ({ ...part(length), newText: escapeXml(next.name) }) },
  };
}

/** The package of a repository URI `/<package>/calculationviews/<view>` at `t`, which names `ref` `[XSC]`; else nothing. */
function uriPackage(text: string, t: SiteRange, ref: ObjectReference): { namespace?: WrittenName } {
  const start = t.start + 1;
  const end = text.indexOf('/', start);
  if (ref.schema !== REPOSITORY_SCHEMA || text[t.start] !== '/' || end < 0 || end >= t.end) return {};
  return { namespace: xmlName(text, { start, end }).written };
}

/** Comments and tags of XML, and CDATA sections with their text. */
const XML_MARKUP = /<!\[CDATA\[([^]*?)\]\]>|<!--[^]*?-->|<[^>]*>/g;

/** The SQL that the XML text at `t` writes, and where it lies in the file. `markup`: the text is that of an element, with its tags. */
export function xmlSql(text: string, t: SiteRange, markup = false): { sql: string; host: Host } {
  let sql = '';
  const starts: number[] = [];
  const ends: number[] = [];
  const skipped = new Map<number, number>();
  /** The offsets in CDATA sections, whose text has no entities. */
  const raw = new Set<number>();
  for (const m of markup ? text.slice(t.start, t.end).matchAll(XML_MARKUP) : []) {
    const at = t.start + m.index;
    if (m[1] === undefined) skipped.set(at, at + m[0].length);
    else {
      const from = at + '<![CDATA['.length;
      skipped.set(at, from).set(from + m[1].length, at + m[0].length);
      for (let i = from; i < from + m[1].length; i++) raw.add(i);
    }
  }
  const entity = /&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/iy;
  for (let at = t.start; at < t.end; ) {
    const end = skipped.get(at);
    if (end !== undefined) {
      at = end;
      continue;
    }
    entity.lastIndex = at;
    const written = (raw.has(at) ? undefined : entity.exec(text)?.[0]) ?? text[at];
    const code = /^&#(x?)([\da-f]+);$/i.exec(written);
    const point = code ? parseInt(code[2], code[1] ? 16 : 10) : 0;
    const decoded = code ? (point <= 0x10ffff ? String.fromCodePoint(point) : ' ') : (ENTITIES[written] ?? written);
    sql += decoded;
    // a character above U+FFFF has two offsets
    for (let i = 0; i < decoded.length; i++) {
      starts.push(at);
      ends.push(at + written.length);
    }
    at += written.length;
  }
  const escape = (s: string, i: number): string => (raw.has(starts[i]) ? s : escapeXml(s));
  return { sql, host: { at: (i) => starts[i] ?? t.end, endAt: (i) => (i === 0 ? t.start : ends[i - 1]), escape } };
}

const MODELED_VIEW_PLACES = {
  resourceUri: 'dataSource',
  columnObject: 'columnObject',
  targetVariable: 'dataSource',
  logicalJoin: 'dimension',
  dimensionUri: 'dimension',
} as const satisfies Record<string, SitePlace>;

/**
 * The objects of the data sources, the dimension views of a star join, the objects that parameters are derived from or
 * passed to, and those in the SQL of the file (artifacts/calculationview-schema.md §8.3, §8.6); the tables and attribute
 * views of an attribute or analytic view (artifacts/xsc-modeled-views.md §2.3).
 */
function modeledViewSites({ text, languageId }: SiteFile, out: ObjectSite[]): void {
  const { objectNames, sqlTexts } = isModeledViewLanguage(languageId) ? { ...readModeledView(text, languageId), sqlTexts: [] } : readCalculationView(text);
  for (const { kind, target, start, end } of objectNames) {
    if (!target) continue;
    out.push({
      ref: target,
      written: xmlName(text, { start, end }).written,
      ...(kind !== 'columnObject' ? uriPackage(text, { start, end }, target) : {}),
      place: MODELED_VIEW_PLACES[kind],
      ...(kind === 'targetVariable' ? { using: true as const } : {}),
    });
  }
  for (const t of sqlTexts) {
    const { sql, host } = xmlSql(text, t);
    new SqlSiteReader(sql, host, out).read();
  }
}

// ---- analytic privileges `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` -------------------------------------------------------

/** The elements whose text names a view: a secured model, the view of a restricted attribute, and its dimension `[XSC]`. */
const PRIVILEGE_PLACES: ReadonlyMap<string, SitePlace> = new Map([
  ['modelUri', 'model'],
  ['originInformationModelUri', 'model'],
  ['dimensionUri', 'dimension'],
]);

/**
 * The views that an analytic privilege names, by `<package>::<view>` or by a repository path `[XSC]`, and the names in
 * the SQL of its condition (artifacts/analytic-privileges.md §5). A `modelUri` with wildcards is a pattern, no name.
 */
function analyticPrivilegeSites({ text }: SiteFile, out: ObjectSite[]): void {
  const walk = (node: XmlElementNode): void => {
    const place = PRIVILEGE_PLACES.get(node.tagName);
    if (place && node.attrMap.get('useWildCards')?.value.trim().toLowerCase() !== 'true') {
      const range = xmlTextOf(text, node);
      const { name, written } = xmlName(text, range);
      const ref = objectOfUri(name);
      if (ref) out.push({ ref, written, ...uriPackage(text, range, ref), place });
    } else if (node.tagName === 'whereSql') {
      const { sql, host } = xmlSql(text, xmlTextOf(text, node));
      new SqlSiteReader(sql, host, out).read();
    }
    node.children.forEach(walk);
  };
  parseXmlTree(text).roots.forEach(walk);
}

// ---- flowgraphs `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` ---------------------------------------------------------------

/** The attribute of a node that names its object (artifacts/hdbflowgraph.md §2); none in a node with a schema of its own. */
function flowgraphNames(node: XmlElementNode): XmlAttr[] {
  if (node.tagName !== 'nodes' || node.attrMap.has('authoringSchemaName')) return [];
  return ['catalogObjectName', 'procedureName'].flatMap((name) => node.attrMap.get(name) ?? []);
}

/** The objects of the data nodes and procedure nodes. */
function flowgraphSites({ text }: SiteFile, out: ObjectSite[]): void {
  const walk = (node: XmlElementNode): void => {
    for (const attr of flowgraphNames(node)) {
      const { name, written } = xmlName(text, { start: attr.valueStart + 1, end: attr.valueEnd - 1 });
      if (!name) continue;
      out.push({ ref: { name }, written, ...(attr.name === 'procedureName' ? { place: 'procedure', doubt: 'flowgraph' } : { place: 'columnObject' }) });
    }
    node.children.forEach(walk);
  };
  parseXmlTree(text).roots.forEach(walk);
}

/** The annotations of a flowgraph whose value holds columns, or a name or text of the editor. */
const EDITOR_ANNOTATIONS: ReadonlySet<string> = new Set(['columns', 'sap.afm.displayName', 'sap.afm.description']);

/**
 * The attribute values of a flowgraph that may name an object and are not read (artifacts/hdbflowgraph.md §3), as the
 * file writes them.
 */
export function unreadFlowgraphValues(text: string): string[] {
  const out: string[] = [];
  const walk = (node: XmlElementNode): void => {
    const read = flowgraphNames(node);
    const editor = EDITOR_ANNOTATIONS.has(node.attrMap.get('key')?.value ?? '');
    for (const attr of node.attrs) if (attr.name !== 'name' && !read.includes(attr) && !(editor && attr.name === 'value')) out.push(text.slice(attr.valueStart, attr.valueEnd));
    node.children.forEach(walk);
  };
  parseXmlTree(text).roots.forEach(walk);
  return out;
}

// ---- OData services `[XSC]` `[XSA]` --------------------------------------------------------------------------------

/** `"<package>:<file>.xsjslib::<function>"`: an XSJS exit, no procedure. */
const XSJS_EXIT = /(?:^|[^:]):(?!:)/;
const EVENT_TYPES: ReadonlySet<string> = new Set(['before', 'after', 'precommit', 'postcommit', 'for']);

/**
 * `w` with an edit that also writes `as "<old>"` after the object string, which ends at `end`: an entity without `as`
 * names its entity set after its object, and keeps that name (§8.10 OData entity sets).
 */
function keepEntitySet(text: string, w: WrittenName, end: number, old: string): WrittenName {
  const escape = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return {
    ...w,
    edit: (length, next) => {
      const e = w.edit(length, next);
      return { start: e.start, end, newText: `${e.newText}${text.slice(e.end, end)} as "${escape(old)}"` };
    },
    plain: w,
  };
}

/**
 * The objects of the entity sets, the link tables after `over`, and the procedures of the modification exits
 * (grammars/xsodata.md §5). An entity in the form `"<package>/<file>.<suffix>"` names a file.
 */
function odataSites({ text }: SiteFile, out: ObjectSite[], files: FileSite[]): void {
  const toks = xsodataTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const word = (t: XsodataToken | undefined): string => (t?.type === 'word' ? t.text.toLowerCase() : '');
  const isString = (t: XsodataToken | undefined): t is XsodataToken => t?.type === 'string' && t.end - t.start >= 2 && text[t.end - 1] === '"';
  const value = (t: XsodataToken): EmbeddedSql => unescapeKvString(text, t.start, t.end, '');

  /** The object at `k`, as an entity set (`entity`) or a link table. */
  const object = (k: number, entity: boolean): void => {
    const schema = isString(toks[k]) && toks[k + 1]?.text === '.' && isString(toks[k + 2]) ? toks[k] : undefined;
    const t = schema ? toks[k + 2] : toks[k];
    if (!isString(t)) return;
    const emb = value(t);
    const name = emb.sql;
    if (!name) return;
    const named = entity && word(toks[schema ? k + 3 : k + 1]) !== 'as';
    const file = schema || name.includes('::') ? null : REPOSITORY_FILE.exec(name);
    if (file) {
      const [, pkg, base, suffix] = file;
      const at = pkg.length + 1;
      const written = bare({ start: at, end: at + base.length }, true, (next) => next.name, within(text, emb, FILE));
      const entry = stringName(text, t);
      files.push({
        package: pkg,
        base,
        suffix,
        written: named ? keepEntitySet(text, written, t.end, base) : written,
        edit: (next) => (named && next.base !== base ? keepEntitySet(text, entry, t.end, base) : entry).edit(name.length, { name: `${next.package}/${next.base}${next.suffix}` }),
      });
      return;
    }
    if (!schema && name.includes('/')) return;
    const written = stringName(text, t);
    const ref: ObjectReference = { ...(schema ? { schema: value(schema).sql } : {}), name };
    const at = name.lastIndexOf('::');
    out.push({ ref, written: named ? keepEntitySet(text, written, t.end, at >= 0 ? name.slice(at + 2) : name) : written, place: entity ? 'entitySet' : 'linkTable' });
  };
  /** A procedure of an exit. */
  const action = (t: XsodataToken | undefined): void => {
    if (!isString(t)) return;
    const name = value(t).sql;
    if (name && !XSJS_EXIT.test(name)) out.push({ ref: { name }, written: stringName(text, t), place: 'procedure' });
  };

  const service = toks.findIndex((t, i) => word(t) === 'service' && toks.slice(i + 1).some((n) => n.text === '{'));
  if (service < 0) return;
  let depth = 0;
  let events = -1;
  let parens = 0;
  let entry = true;
  for (let i = toks.findIndex((t, k) => k > service && t.text === '{') + 1; i < toks.length && depth >= 0; i++) {
    const t = toks[i];
    if (t.text === '{') depth++;
    else if (t.text === '}') depth--;
    else if (t.text === '(') parens++;
    else if (t.text === ')' && --parens < events) events = -1;
    if (depth > 0) continue;
    if (t.text === ';') {
      entry = true;
      continue;
    }
    if (entry) {
      entry = false;
      const k = word(t) === 'entity' ? i + 1 : i;
      if (isString(toks[k])) object(k, true);
      continue;
    }
    const w = word(t);
    if (w === 'over') object(i + 1, false);
    else if (w === 'using') action(toks[i + 1]);
    else if (w === 'events' && toks[i + 1]?.text === '(') events = parens + 1;
    else if (events >= 0 && parens === events && EVENT_TYPES.has(w)) action(toks[i + 1]);
  }
}

// ---- table data and table imports ----------------------------------------------------------------------------------

/** The object that the `target_table` string `target` of an import names, read as tabledata-rules.md §2.2 does `[XSA]` `[HDI]` `[CLOUD]`. */
export function tableDataTarget(text: string, target: JsonPrimitiveNode): { ref: ObjectReference; written: WrittenName } | undefined {
  const name = target.kind === 'string' ? String(target.value) : '';
  if (!name || name.startsWith('#')) return undefined;
  if (!name.includes('"')) {
    const written = stringName(text, target);
    // a value with a `"` reads as a SQL name: a new name with one is written as such
    const edit = (length: number, next: NewName): SiteEdit =>
      next.name.includes('"')
        ? { start: written.start + 1, end: written.end - 1, newText: JSON.stringify(`"${double(name.slice(0, name.length - length) + next.name)}"`).slice(1, -1) }
        : written.edit(length, next);
    return { ref: { name }, written: { ...written, edit } };
  }
  // a SQL name: `"SALES"."demo::ORDERS"`
  const emb = unescapeKvString(text, target.start, target.end, '');
  const site = sqlName(emb.sql, sqlCodeTokens(sqlScriptSymbolsOf(emb.sql)), within(text, emb, FILE));
  // the place is the JSON string, as for a value without quotes
  return site && { ...site, written: { ...site.written, start: target.start, end: target.end } };
}

/** `target_table` of each import `[XSA]` `[HDI]` `[CLOUD]`. */
function tableDataSites({ text }: SiteFile, out: ObjectSite[]): void {
  const root = parseJsonAst(text);
  const imports = root?.kind === 'object' ? findObjectProp(root, 'imports')?.value : undefined;
  if (imports?.kind !== 'array') return;
  for (const item of imports.items) {
    const target = item.kind === 'object' ? stringAt(item, 'target_table') : undefined;
    const site = target && tableDataTarget(text, target);
    if (site) out.push(site);
  }
}

/** An entry `{ ... }` of a table import `[XSC]`: its string values by key, and the strings of `keys = [ ... ]`. */
export interface TableImportEntry {
  /** The string after `<key> =`, by the key in lower case. */
  readonly values: ReadonlyMap<string, KvToken>;
  /** The left side of each pair of `keys = [ "<column>" : "<value>" ]`. */
  readonly keys: readonly KvToken[];
}

/** The entries of a table import, an entry that is not closed included. */
export function tableImportEntries(text: string): TableImportEntry[] {
  const tokens = kvTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const out: TableImportEntry[] = [];
  const open: { values: Map<string, KvToken>; keys: KvToken[] }[] = [];
  /** The key whose value the tokens are in. */
  let key = '';
  let bracket = 0;
  tokens.forEach((t, i) => {
    const entry = open[open.length - 1];
    if (t.text === '{') open.push({ values: new Map(), keys: [] });
    else if (t.text === '}') {
      const done = open.pop();
      if (done) out.push(done);
    } else if (t.type === 'ident' && tokens[i + 1]?.text === '=') [key, bracket] = [t.text.toLowerCase(), 0];
    else if (t.text === '[') bracket++;
    else if (t.text === ']') bracket--;
    // a `;` ends the value, also in a `[` that is not closed
    else if (t.text === ';') [key, bracket] = ['', 0];
    else if (t.type === 'string' && entry) {
      if (tokens[i - 1]?.text === '=' && tokens[i - 2]?.type === 'ident') entry.values.set(tokens[i - 2].text.toLowerCase(), t);
      else if (key === 'keys' && bracket === 1 && tokens[i + 1]?.text === ':' && (tokens[i - 1]?.text === '[' || tokens[i - 1]?.text === ',')) entry.keys.push(t);
    }
  });
  return [...out, ...open];
}

/** The keys of an entry of a table import that name its table, and the place of each. */
const IMPORT_KEYS = [
  ['table', 'importTable'],
  ['hdbtable', 'hdbtable'],
  ['cdstable', 'cdstable'],
] as const;

/** The tables of the entry: `table` with the `schema` of the entry, `hdbtable`, `cdstable`. */
export function tableImportTargets(text: string, entry: TableImportEntry): { ref: ObjectReference; written: WrittenName; place: SitePlace }[] {
  const value = (key: string): string | undefined => {
    const t = entry.values.get(key);
    return t && unescapeKvString(text, t.start, t.end, '').sql;
  };
  return IMPORT_KEYS.flatMap(([key, place]) => {
    const t = entry.values.get(key);
    const name = value(key);
    if (!t || !name) return [];
    const schema = key === 'table' ? value('schema') : undefined;
    return [{ ref: { ...(schema ? { schema } : {}), name }, written: stringName(text, t), place }];
  });
}

/** `table` with the `schema` of its entry, `hdbtable` and `cdstable` of each entry of a table import `[XSC]`. */
function tableImportSites({ text }: SiteFile, out: ObjectSite[]): void {
  for (const entry of tableImportEntries(text)) out.push(...tableImportTargets(text, entry));
}

// ---- CDS -----------------------------------------------------------------------------------------------------------

/** `[<namespace>::]<step>{.<step>}` with the token of each step. */
interface CdsStepName {
  readonly namespace?: string;
  readonly namespaceTokens: readonly CdsToken[];
  readonly steps: readonly string[];
  readonly tokens: readonly CdsToken[];
  readonly next: number;
}

interface CdsReferenceSite {
  readonly name: CdsStepName;
  /** The contexts around it. */
  readonly scope: readonly string[];
  /** A name that the file does not know is one of the catalog. */
  readonly catalog: boolean;
  /** The view that reads it without an alias, by the index of its first token. */
  readonly view?: number;
  /** The name of a `using` declaration. */
  readonly using?: true;
  readonly place?: SitePlace;
}

export function cdsWritten(text: string, t: CdsToken): WrittenName {
  if (t.type === 'qident') return quotedName(text, t);
  if (t.type === 'bident') return { ...bare({ start: t.start + 2, end: t.end - 1 }, true, ({ name }) => name.replace(/]/g, ']]')), start: t.start, end: t.end };
  return bare(t, true, ({ name }) => cdsWord(name));
}

const cdsWord = (name: string): string => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${double(name)}"`);

/** The namespace that `tokens` write before a `::`. */
function cdsNamespace(tokens: readonly CdsToken[]): WrittenName | undefined {
  if (tokens.length === 0) return undefined;
  const range = { start: tokens[0].start, end: tokens[tokens.length - 1].end };
  return bare(range, true, ({ name }) => name.split('.').map(cdsWord).join('.'));
}

class CdsSiteReader {
  private readonly toks: readonly CdsToken[];
  private namespace = '';
  private schema: string | undefined;
  private readonly definitions = new Set<string>();
  /** Alias -> what it stands for; `renamed`: the file gives the alias with `as`. */
  private readonly usings = new Map<string, { readonly full: string; readonly renamed: boolean }>();
  private readonly references: CdsReferenceSite[] = [];
  /** Paths in a view that may start with the name of a source. */
  private readonly paths: { readonly name: CdsStepName; readonly view: number }[] = [];

  constructor(
    private readonly text: string,
    private readonly out: ObjectSite[]
  ) {
    this.toks = cdsTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  }

  read(): void {
    this.walk();
    for (const r of this.references) this.resolve(r);
  }

  /** The names that the `using` declarations bring in, and what each stands for. */
  usingNames(): ReadonlyMap<string, string> {
    return new Map([...this.usings].map(([alias, { full }]) => [alias, full]));
  }

  /** The name at `i`, which `cdsPath` reads. */
  private nameAt(i: number): CdsStepName | null {
    const path = cdsPath(this.toks, i);
    if (!path) return null;
    const tokens = this.toks.slice(i, path.next).filter((_, n) => n % 2 === 0);
    return {
      ...(path.namespace !== undefined ? { namespace: path.namespace } : {}),
      namespaceTokens: tokens.slice(0, tokens.length - path.steps.length),
      steps: path.steps,
      tokens: tokens.slice(tokens.length - path.steps.length),
      next: path.next,
    };
  }

  private walk(): void {
    const { toks } = this;
    /** The names of the contexts around the token, `null` for any other brace. */
    const frames: (string | null)[] = [];
    let context: string | null = null;
    /** A definition may start at the token. */
    let starts = true;
    /** The view around the token and the number of braces around that view. */
    let view = -1;
    let outer = 0;
    let i = 0;
    if (lower(toks[0]) === 'namespace') {
      this.namespace = cdsPath(toks, 1)?.steps.join('.') ?? '';
      while (i < toks.length && toks[i].text !== ';') i++;
    }
    for (; i < toks.length; i++) {
      const t = toks[i];
      const w = lower(t);
      if (t.type === 'annot') {
        if (frames.length === 0 && t.text === '@Schema' && toks[i + 2]?.type === 'string') this.schema = toks[i + 2].text.slice(1, -1);
        i = cdsSkipAnnotation(toks, i) - 1;
        continue;
      }
      if (t.text === '{') {
        frames.push(context);
        starts = context !== null;
        context = null;
        continue;
      }
      if (t.text === '}') {
        frames.pop();
        starts = view < 0;
        continue;
      }
      if (t.text === ';') {
        if (frames.length === outer) view = -1;
        starts = true;
        continue;
      }
      const defines = starts && view < 0 && frames.every((f) => f !== null);
      starts = false;
      const scope = frames.filter((f) => f !== null);
      if (defines) {
        if (w === 'define' || w === 'temporary') {
          starts = true;
          continue;
        }
        if (w === 'using') {
          i = this.using(i) - 1;
          continue;
        }
        const at = w === 'table' && lower(toks[i + 1]) === 'type' ? i + 2 : i + 1;
        if (/^(?:context|entity|view|type|table)$/.test(w) && isCdsName(toks[at])) {
          this.definitions.add([...scope, cdsName(toks[at])].join('.'));
          if (w === 'context') context = cdsName(toks[at]);
          if (w === 'view') {
            view = i;
            outer = frames.length;
          }
          i = at;
          continue;
        }
        if (w === 'extend') {
          const kind = /^(?:context|entity|view|type)$/.test(lower(toks[i + 1])) && lower(toks[i + 2]) !== 'with';
          const name = this.nameAt(kind ? i + 2 : i + 1);
          if (name) this.references.push({ name, scope, catalog: false });
          if (name) i = name.next - 1;
          continue;
        }
      }
      const before = toks[i - 1];
      if (!isCdsName(t) || before?.text === '.' || before?.text === '::') continue;
      const prev = lower(before);
      const prev2 = toks[i - 2];
      const name = this.nameAt(i)!;
      const source = view >= 0 && (prev === 'from' || prev === 'join');
      const related = (prev === 'to' && (prev2?.text === ']' || /^(?:association|composition)$/.test(lower(prev2)))) || (prev === 'entity' && lower(prev2) === 'via');
      const typed = view < 0 && ((before?.text === ':' && !/^(?:association|composition)$/.test(w) && !(w === 'type' && lower(toks[i + 1]) === 'of')) || (prev === 'of' && lower(prev2) === 'type'));
      if (source || related || typed) {
        const place = source ? 'cdsSource' : related ? 'cdsTarget' : undefined;
        this.references.push({ name, scope, catalog: !typed, ...(source && lower(toks[name.next]) !== 'as' ? { view } : {}), ...(place ? { place } : {}) });
        i = name.next - 1;
      } else if (view >= 0 && name.steps.length > 1 && name.namespace === undefined) {
        this.paths.push({ name, view });
        i = name.next - 1;
      }
    }
  }

  /** `using <name> [as <alias>];` at `i`; returns the index after the name and its alias. */
  private using(i: number): number {
    const name = this.nameAt(i + 1);
    if (!name) return i + 1;
    const as = lower(this.toks[name.next]) === 'as' ? this.toks[name.next + 1] : undefined;
    const full = (name.namespace !== undefined ? `${name.namespace}::` : '') + name.steps.join('.');
    const renamed = isCdsName(as);
    this.usings.set(renamed ? cdsName(as) : name.steps[name.steps.length - 1], { full, renamed });
    this.references.push({ name, scope: [], catalog: true, using: true, place: 'cdsUsing' });
    return renamed ? name.next + 2 : name.next;
  }

  /** The whole name that the path of a reference stands for (workspace-index.md §2.8 names in CDS). */
  private fullName({ name, scope, catalog }: CdsReferenceSite): { readonly full: string; readonly schema?: string; readonly alias?: true } | undefined {
    const { steps } = name;
    if (name.namespace !== undefined) return { full: `${name.namespace}::${steps.join('.')}` };
    for (let d = scope.length; d >= 0; d--) {
      const full = [...scope.slice(0, d), ...steps];
      if (this.definitions.has(full.slice(0, d + 1).join('.'))) return { full: (this.namespace ? `${this.namespace}::` : '') + full.join('.') };
    }
    const used = this.usings.get(steps[0]);
    if (used) return { full: [used.full, ...steps.slice(1)].join('.'), ...(used.renamed ? { alias: true } : {}) };
    return catalog ? { full: steps.join('.'), ...(this.schema !== undefined ? { schema: this.schema } : {}) } : undefined;
  }

  private resolve(reference: CdsReferenceSite): void {
    const found = this.fullName(reference);
    if (!found) return;
    const { steps, tokens } = reference.name;
    const namespace = cdsNamespace(reference.name.namespaceTokens);
    const add = (full: string, t: CdsToken, alias: boolean, namespace?: WrittenName): void => {
      this.out.push({
        ref: { ...(found.schema !== undefined ? { schema: found.schema } : {}), name: full },
        written: cdsWritten(this.text, t),
        ...(namespace ? { namespace } : {}),
        ...(alias ? { alias: true as const } : {}),
        ...(reference.using ? { using: true as const } : {}),
        ...(reference.place ? { place: reference.place } : {}),
      });
    };
    // each step may end the name of an object: `type of Order.customer` names `Order`
    steps.forEach((_, n) => {
      const rest = steps.slice(n + 1).map((step) => `.${step}`).join('');
      add(found.full.slice(0, found.full.length - rest.length), tokens[n], n === 0 && !!found.alias, namespace);
    });
    // `select from Order { Order.id }`
    if (reference.view === undefined) return;
    for (const p of this.paths) {
      if (p.view === reference.view && p.name.steps[0] === steps[steps.length - 1]) add(found.full, p.name.tokens[0], steps.length === 1 && !!found.alias);
    }
  }
}

/**
 * The names that the `using` declarations of the CDS text `text` bring into the file: the alias, or the last step,
 * and the full name it stands for (`<namespace>::<path>`).
 */
export function cdsUsings(text: string): ReadonlyMap<string, string> {
  const reader = new CdsSiteReader(text, []);
  reader.read();
  return reader.usingNames();
}

// ---- XSJS code `[XSC]` `[XSA]` ----------------------------------------------------------------------------------------

/** Where decoded JavaScript text lies in the file; an edit keeps the quote of its literal. */
export function jsHost(s: JsText): Host {
  return {
    at: (i) => s.starts[i],
    endAt: (i) => (i === 0 ? s.starts[0] : s.ends[i - 1]),
    escape: (text, i) => encodeJsString(text, s.quotes[Math.min(i, s.quotes.length - 1)] || '"'),
  };
}

/**
 * The object that an XSDS string names (xsjs-language-service.md §9.6): the path of a CDS entity after `namespace`, a
 * full entity name, or a table.
 */
function entitySite(text: string, argument: StringArgument, form: 'path' | 'name' | 'table', namespace?: StringArgument): ObjectSite | undefined {
  const string = decodeStringArgument(text, argument.ranges);
  const host = jsHost(string);
  const { value } = string;
  const whole = (s: JsText): WrittenName => bare({ start: 0, end: s.value.length }, true, (next) => next.name, jsHost(s));
  const cds = (name: string): ObjectSite => ({ ref: { name }, written: whole(string) });
  if (form === 'path') return namespace?.value && value ? { ...cds(`${namespace.value}::${value}`), namespace: whole(decodeStringArgument(text, namespace.ranges)) } : undefined;
  // a free entity name is no place
  if (form === 'name' && !value.includes('"')) return value.includes('::') ? cds(value) : undefined;
  if (!TABLE_NAME.test(value)) return undefined;
  return sqlName(value, sqlCodeTokens(sqlScriptSymbolsOf(value)), host);
}

function xsjsSites({ text }: SiteFile, out: ObjectSite[]): void {
  const tokens = scanJsTokens(text);
  const calls = findEntityCalls(tokens);
  for (const s of findSqlStrings(text, tokens, calls)) new SqlSiteReader(s.value, jsHost(s), out, { runs: s.runs }).read();
  const strings = [
    ...calls.flatMap((c) => (c.second ? [entitySite(text, c.second, c.kind === 'import' ? 'path' : 'table', c.first)] : [])),
    ...findEntityNames(tokens).map((n) => entitySite(text, n.argument, n.kind)),
  ];
  for (const site of strings) if (site) out.push(site);
}

// ---- files ---------------------------------------------------------------------------------------------------------

/** The name of the object `o` where its file defines it. */
function definedName({ text, languageId }: SiteFile, o: IndexedObject): WrittenName | undefined {
  const range = { start: o.nameStart, end: o.nameEnd };
  if (range.end <= range.start) return undefined;
  if (CDS.has(languageId)) {
    const t = cdsTokenize(text.slice(range.start, range.end))[0];
    return t && cdsWritten(text, { ...t, ...range });
  }
  if (languageId === 'hdbsynonym') return stringName(text, range);
  if (MODELED_VIEWS.has(languageId)) return xmlName(text, range).written;
  return sqlNameAt(text, range);
}

/** The SQL name written at `range` of `text`. */
export function sqlNameAt(text: string, range: SiteRange): WrittenName | undefined {
  const tokens = tokensWithin(sqlCodeTokens(sqlScriptSymbolsOf(text)), range.start, range.end);
  return tokens.length > 0 ? sqlName(text, tokens, FILE)?.written : undefined;
}

/** Reads the names of database objects in `file`. A file that does not read has none. */
export function readObjectSites(file: SiteFile): ObjectSites {
  const { text, languageId } = file;
  const sites: ObjectSite[] = [];
  const files: FileSite[] = [];
  if (CDS.has(languageId)) new CdsSiteReader(text, sites).read();
  else if (MODELED_VIEWS.has(languageId)) modeledViewSites(file, sites);
  else if (languageId === 'hdbrole' && isClassicHdbrole(text)) roleSites(file, sites, files);
  else if (XSJS_LANGUAGES.has(languageId)) xsjsSites(file, sites);
  else if (languageId === 'xsodata') odataSites(file, sites, files);
  else if (languageId === 'hdbtabledata') tableDataSites(file, sites);
  else if (languageId === 'hdbti') tableImportSites(file, sites);
  else if (languageId === 'hdbanalyticprivilege' || languageId === 'analyticprivilege') analyticPrivilegeSites(file, sites);
  else if (languageId === 'hdbflowgraph') flowgraphSites(file, sites);
  else if (!SQL.has(languageId)) jsonSites(file, sites);
  else if (isKeyValueArtifact(languageId, text)) classicSites(file, sites);
  else new SqlSiteReader(text, FILE, sites).read();

  const content = extractSchemaContent({ text, languageId, file: file.file, root: file.root, path: file.path });
  const definitions = content.objects.map((object): DefinitionSite => {
    const written = definedName(file, object);
    return { object, ...(written ? { written } : {}) };
  });
  const members: MemberSite[] = [];
  const objectSites = sites.filter((site) => {
    if (site.member !== undefined && site.memberWritten) {
      members.push({ site, member: site.member, written: site.memberWritten, ...(site.doubt ? { doubt: site.doubt } : {}), ...(site.labels ? { labels: site.labels } : {}) });
    }
    const library = calledMember(content.objects, site);
    if (library) members.push({ library, member: site.ref.name, written: site.written, ...(site.labels ? { labels: site.labels } : {}) });
    return !library;
  });
  return { content, definitions, sites: objectSites, members, files };
}

/**
 * The library whose member `site` calls from a later member, without the library's name (§8.10 library members):
 * inside a library, an unqualified name finds the members defined before the routine that holds it.
 */
function calledMember(objects: readonly IndexedObject[], site: ObjectSite): IndexedObject | undefined {
  const { ref, written } = site;
  if (site.doubt || site.alias || site.member !== undefined || ref.schema !== undefined || ref.name.includes('::')) return undefined;
  const library = objects.find((o) => o.kind === 'library' && o.start <= written.start && written.start < o.end);
  const members = library?.members ?? [];
  const caller = members.findIndex((m) => m.start <= written.start && written.start < m.end);
  return caller > 0 && members.slice(0, caller).some((m) => m.name === ref.name) ? library : undefined;
}
