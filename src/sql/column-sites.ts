/**
 * The places of one file that name a column of a table, view or table type, or an element of a CDS entity or view
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: its definition, and the names in SQL, SQLScript and CDS that read or write it, also
 * in the strings of SQL and of XSJS code, and the column names of table data, table imports, OData services, calculation
 * views and analytic privileges, with the object that each one names it by. What a place refers to is decided in `column-references.ts`. Pure: no `vscode`
 * import. Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (columns).
 */
import { CDS_LANGUAGES, isCdsType, type CdsDefinition, type CdsElementPlace, type CdsTypeTable } from '../analyzer/cds-columns';
import type { EmbeddedSql } from '../analyzer/embedded-sql';
import { unescapeKvString } from '../analyzer/embedded-sql';
import { findObjectProp } from '../analyzer/json-parser';
import { objectsOfFile, readODataService, type ODataList, type ODataObject } from '../analyzer/odata';
import { firstSelect } from '../analyzer/query-shape';
import { CALCULATION_VIEW_LANGUAGES, normalizeNamePart, type IndexedObject, type ObjectReference, type SchemaIndex } from '../analyzer/schema-index';
import { cdsPath, type CdsPath } from '../analyzer/schema-relations';
import { cdsClose, cdsName, cdsSkipAnnotation, closeOf, isCdsName, isName, lower, readName, splitTop, up } from '../analyzer/schema-tokens';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens } from '../analyzer/sqlscript-symbols';
import { classicKvEmbeddedSql } from '../analyzer/syntax';
import { mappingSources, readTableData } from '../analyzer/tabledata';
import { findDataFile, type CsvDialect } from '../analyzer/tabledata-source';
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { kvTokenize } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import type { Token } from '../formatter/tokenizer';
import { findSqlStrings } from '../xsjs/sql-strings';
import { readCalculationViewNames } from './calculationview-names';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import { calculationViewColumnSites, privilegeColumnSites, privilegeNames, privilegeSql, referenceTo, viewSql } from './modeled-column-sites';
import {
  bare,
  cdsWritten,
  FILE,
  jsHost,
  readsAsSql,
  sqlName,
  sqlStringsOf,
  stringName,
  tableDataTarget,
  tableImportEntries,
  tableImportTargets,
  within,
  XSJS_LANGUAGES,
  type Host,
  type SiteFile,
  type SiteRange,
  type WrittenName,
} from './object-sites';
import { WorkspaceTargets } from './workspace-intellisense';

const SQL: ReadonlySet<string> = new Set(SQL_INTELLISENSE_LANGUAGES);
/** Classic table and structure files `[XSC]`, whose properties name their columns. */
const CLASSIC_COLUMN_FILES: ReadonlySet<string> = new Set(['hdbtable', 'hdbstructure']);
/** Table data, table imports and OData services: they name columns as they stand (§8.10 columns). */
const CONSUMERS: ReadonlySet<string> = new Set(['hdbtabledata', 'hdbti', 'xsodata']);

const PRIVILEGES: ReadonlySet<string> = new Set(['hdbanalyticprivilege', 'analyticprivilege']);

/**
 * Why a name needs confirmation in a rename (§8.10 columns). `dynamic`: it is in a string; `script`: in the script of a
 * calculation view; `parts`: the `id` of its part is not unique in the view; `several`: its synonyms lead to several
 * objects; `models`, `pattern`: an analytic privilege secures other views, too, or views that match a pattern.
 */
export type ColumnDoubt = 'unsure' | 'variable' | 'dynamic' | 'script' | 'parts' | 'several' | 'models' | 'pattern';

/** A definition of a column in the file. */
export interface ColumnDefinitionSite {
  readonly object: IndexedObject;
  /** Normalized. */
  readonly column: string;
  readonly written: WrittenName;
  /** A select item without an alias: the name reads a column and gives the view its own (`SELECT a FROM t`). */
  readonly plain?: true;
  /** The column comes from a `*` of the view's query: no name of it is written. */
  readonly star?: true;
  /** The definition is CDS: an alias is written `as`. */
  readonly cds?: true;
  /** The name is that of a dimension's column, which a star join has under the same name: it stands for that one. */
  readonly implied?: true;
  /** The file does not write the column, which a star join takes from a dimension: `written` only has the edit. */
  readonly unwritten?: true;
}

/** A name that reads or writes a column of the object that `ref` names. */
export interface ColumnSite {
  readonly ref: ObjectReference;
  /** Normalized. */
  readonly column: string;
  readonly written: WrittenName;
  /** A select item of a view without an alias: a rename keeps the view's column (`<new> AS <old>`). */
  readonly keeps?: true;
  readonly doubt?: ColumnDoubt;
  /** The place is CDS: an alias is written `as`. */
  readonly cds?: true;
  /** The file does not write the column, which a star join passes on: `written` only has the edit that keeps its name. */
  readonly unwritten?: true;
}

/** An import of `.hdbtabledata` that fills the columns of `ref` from the header of a data file (§8.10, header of a data file). */
export interface HeaderImport {
  readonly ref: ObjectReference;
  /** The key of the data file. */
  readonly dataFile: string;
  readonly dialect: CsvDialect;
}

/** A header name of a data file in `column_mappings` that is the name looked for, without white space at its ends. */
export interface HeaderName {
  readonly dataFile: string;
  readonly written: WrittenName;
  /** The length of the whole name, white space included. */
  readonly length: number;
}

/** An entity set of an OData service: the objects that it may expose, and the columns of `with` and `without`. */
export interface ExposedObject {
  readonly refs: readonly ObjectReference[];
  readonly with?: readonly string[];
  readonly without?: readonly string[];
}

export interface ColumnSites {
  readonly definitions: readonly ColumnDefinitionSite[];
  readonly sites: readonly ColumnSite[];
  readonly headers: readonly HeaderImport[];
  readonly headerNames: readonly HeaderName[];
  readonly exposed: readonly ExposedObject[];
}

const covers = (r: SiteRange, offset: number): boolean => offset >= r.start && offset <= r.end;

// ---- SQL -----------------------------------------------------------------------------------------------------------

/** Words before a column list of the table that a statement defines or changes: `PRIMARY KEY (a)`, `UNIQUE (a, b)`. */
const OWN_LIST = /^(?:KEY|UNIQUE|HASH|RANGE|BTREE|CPBTREE|INDIVIDUAL|VALUE|CHECK|DROP|ALTER)$/;

/** The start of the path that ends at the name token `last`: `s.t` of `s.t (a)`. */
function pathStart(code: readonly Token[], last: number): number {
  let first = last;
  while (first >= 2 && code[first - 1].text === '.' && isName(code[first - 2])) first -= 2;
  // `app::orders` is one name: the `::` part is glued to the name before it
  if (code[first]?.type === 'sysvar' && isName(code[first - 1])) first--;
  return first;
}

/** The reference that the path `[a, b]` writes. */
function referenceAt(code: readonly Token[], a: number): ObjectReference | undefined {
  const name = readName(code, a);
  return name ? { ...(name.schema !== undefined ? { schema: name.schema } : {}), name: name.full } : undefined;
}

/** A text of SQL in a file, and where it lies there. */
interface SqlText {
  readonly sql: string;
  readonly host: Host;
}

/** The string literals of the SQL `text` that read as SQL (§8.10 columns, strings), decoded. */
function sqlStringsIn(text: string, host: Host): SqlText[] {
  return sqlStringsOf(text, sqlCodeTokens(sqlScriptSymbolsOf(text)))
    .filter((s) => readsAsSql(s.emb.sql, s.runs))
    .map((s) => ({ sql: s.emb.sql, host: within(text, s.emb, host) }));
}

/** The SQL strings of XSJS code (xsjs-language-service.md §9.5), decoded. */
function xsjsSqlStrings(text: string): SqlText[] {
  return findSqlStrings(text)
    .filter((s) => readsAsSql(s.value, s.runs))
    .map((s) => ({ sql: s.value, host: jsHost(s) }));
}

class SqlColumnReader {
  private readonly targets: WorkspaceTargets;
  private readonly code: readonly Token[];
  /** The bare names in SQL statements that may be a SQLScript variable (§8.3 row 10), by start. */
  private readonly variables: ReadonlySet<number>;
  /** The index of the first token of each statement. */
  private readonly starts: readonly number[];

  constructor(
    private readonly text: string,
    private readonly host: Host,
    private readonly index: SchemaIndex,
    /** The objects that the text defines, at offsets of the text; `classic`: the text is the query of this view. */
    private readonly objects: readonly IndexedObject[],
    private readonly out: { definitions: ColumnDefinitionSite[]; sites: ColumnSite[] },
    private readonly classic?: IndexedObject,
    /** The text is a string literal (§8.10 columns, strings): its names need confirmation, and its strings are not read. */
    private readonly dynamic = false
  ) {
    this.targets = new WorkspaceTargets(text, index);
    this.code = this.targets.code;
    // dynamic SQL runs outside the routine: its names are no SQLScript symbols
    this.variables = new Set(
      dynamic
        ? []
        : sqlScriptSymbolsOf(text)
            .occurrences.filter((o) => o.kind === 'ambiguous')
            .map((o) => o.tokenStart)
    );
    this.starts = [0, ...this.code.flatMap((t, i) => (t.text === ';' ? [i + 1] : []))];
  }

  private written(k: number): WrittenName {
    return sqlName(this.text, [this.code[k]], this.host)!.written;
  }

  read(name: string): void {
    const { code, objects, out } = this;
    const items = this.viewItems();
    const own = new Map<number, ColumnDefinitionSite>();
    for (const o of objects) {
      for (const c of o.columns ?? []) {
        if (c.name !== name || c.nameStart === undefined || c.nameEnd === undefined) continue;
        const k = code.findIndex((t) => t.start === c.nameStart);
        // the `*` has nothing to rename: its place is listed alone
        if (k >= 0 && code[k].text === '*') out.definitions.push({ object: o, column: name, written: bare(code[k], true, (next) => next.name, this.host), star: true });
        else if (k >= 0 && isName(code[k])) own.set(k, { object: o, column: name, written: this.written(k), ...(items.get(k) === o ? { plain: true as const } : {}) });
      }
    }
    // the view of a Classic file: its columns are the names of the select list
    if (this.classic) {
      for (const [k, view] of items) if (view === this.classic && normalizeNamePart(code[k].text) === name) own.set(k, { object: view, column: name, written: this.written(k), plain: true });
      for (const k of this.aliases()) if (normalizeNamePart(code[k].text) === name) own.set(k, { object: this.classic, column: name, written: this.written(k) });
    }
    out.definitions.push(...own.values());

    for (let k = 0; k < code.length; k++) {
      const t = code[k];
      if (!isName(t) || normalizeNamePart(t.text) !== name || code[k + 1]?.text === '(') continue;
      const defined = own.get(k);
      if (defined && !defined.plain) continue;
      const ddl = this.listed(k);
      if (ddl === null) continue;
      const doubt: ColumnDoubt | undefined = this.dynamic ? 'dynamic' : this.variables.has(t.start) ? 'variable' : undefined;
      if (ddl) {
        out.sites.push({ ref: ddl, column: name, written: this.written(k), ...(doubt ? { doubt } : {}) });
        continue;
      }
      const target = this.targets.at(t.start);
      if (target?.type !== 'column' || target.column.name !== name || target.renamed) continue;
      const why = target.unsure && !this.dynamic ? 'unsure' : doubt;
      out.sites.push({
        ref: referenceTo(target.object, this.index),
        column: name,
        written: this.written(k),
        ...(items.has(k) ? { keeps: true as const } : {}),
        ...(why ? { doubt: why } : {}),
      });
    }
    if (!this.dynamic) for (const s of sqlStringsIn(this.text, this.host)) new SqlColumnReader(s.sql, s.host, this.index, [], out, undefined, true).read(name);
  }

  /** The index of the statement that holds the token `k`. */
  private statementOf(k: number): number {
    const { starts } = this;
    let lo = 0;
    for (let hi = starts.length - 1; lo < hi; ) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= k) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * The table whose column list holds the name at `k` (`PRIMARY KEY (a)`, `REFERENCES u (b)`, `ON t (a)` of an index,
   * `ALTER TABLE t DROP (a)`, `COMMENT ON COLUMN t.a`); `null` for a name of the list that is no column, such as a
   * constraint; `undefined` when the name is in no such list.
   */
  private listed(k: number): ObjectReference | null | undefined {
    const { code } = this;
    const s = this.statementOf(k);
    const a = this.starts[s];
    const b = (this.starts[s + 1] ?? code.length + 1) - 1;
    const first = up(code[a]) === 'CREATE' || up(code[a]) === 'ALTER' ? a + 1 : a;
    // `COMMENT ON COLUMN t.a`, `RENAME COLUMN t.a TO b`
    if (code[k - 1]?.text === '.' && isName(code[k - 2])) {
      const words = [up(code[a]), up(code[a + 1]), up(code[a + 2])].join(' ');
      if ((words === 'COMMENT ON COLUMN' || words.startsWith('RENAME COLUMN')) && k < b) return referenceAt(code.slice(pathStart(code, k - 2), k - 1), 0);
      return undefined;
    }
    // the `(` that holds the name, and whether the name starts an element of the list
    let depth = 0;
    let open = -1;
    for (let i = k - 1; i >= a; i--) {
      const x = code[i].text;
      if (x === ')') depth++;
      else if (x === '(' && depth-- === 0) {
        open = i;
        break;
      }
    }
    if (open < 0) return undefined;
    const element = code[k - 1].text === '(' || code[k - 1].text === ',';
    const before = code[open - 1];
    const word = up(before);
    // `REFERENCES u (b)`, `INDEX i ON t (a)`
    const named = before !== undefined && (before.type === 'word' || before.type === 'qident' || before.type === 'sysvar');
    if (named) {
      const at = pathStart(code, open - 1);
      const lead = up(code[at - 1]);
      const index = lead === 'ON' && code.slice(a, at).some((x) => up(x) === 'INDEX');
      if (lead === 'REFERENCES' || index) return element ? referenceAt(code, at) : null;
      if (!OWN_LIST.test(word)) return undefined;
    } else if (!OWN_LIST.test(word)) return undefined;
    // the table that the statement defines, changes (`ALTER TABLE t`), or constrains (`CONSTRAINT c ON t`)
    const defined = this.objects.find((o) => (o.kind === 'table' || o.kind === 'tableType') && o.start <= code[k].start && code[k].start < o.end);
    const altered = up(code[a]) === 'ALTER' && up(code[first]) === 'TABLE';
    const constrained = up(code[first]) === 'CONSTRAINT' && up(code[first + 2]) === 'ON';
    if (!defined && !altered && !constrained) return undefined;
    if (word !== 'CHECK' && !element) return null;
    if (defined) return referenceTo(defined, this.index);
    return referenceAt(code, altered ? first + 1 : first + 3);
  }

  /** The select items of the views of the text that are one name without an alias, by the index of that name. */
  private viewItems(): Map<number, IndexedObject> {
    const { code } = this;
    const out = new Map<number, IndexedObject>();
    const add = (view: IndexedObject, a: number, b: number): void => {
      const select = firstSelect(code, a, b);
      if (!select) return;
      for (const [s, e] of splitTop(code, select.list[0], select.list[1])) {
        let plain = isName(code[s]);
        for (let i = s + 1; plain && i < e; i += 2) plain = code[i].text === '.' && isName(code[i + 1]);
        if (plain && (e - s) % 2 === 1) out.set(e - 1, view);
      }
    };
    if (this.classic) {
      add(this.classic, 0, code.length);
      return out;
    }
    for (const o of this.objects) {
      if (o.kind !== 'view') continue;
      let a = code.findIndex((t) => t.start >= o.nameEnd);
      // the parameters of a view, `VIEW v (IN p INT) AS`; any other list names the columns
      if (a >= 0 && code[a].text === '(' && up(code[a + 1]) === 'IN') a = closeOf(code, a) + 1;
      if (a < 0 || code[a]?.text === '(') continue;
      let as = a;
      while (as < code.length && code[as].start < o.end && up(code[as]) !== 'AS') as++;
      const b = code.findIndex((t) => t.start >= o.end);
      add(o, as + 1, b < 0 ? code.length : b);
    }
    return out;
  }

  /** The aliases of the select list of a Classic view. */
  private aliases(): number[] {
    const { code } = this;
    const select = firstSelect(code, 0, code.length);
    if (!select) return [];
    return splitTop(code, select.list[0], select.list[1]).flatMap(([s, e]) =>
      e - s >= 2 && isName(code[e - 1]) && (up(code[e - 2]) === 'AS' || isName(code[e - 2]) || code[e - 2].text === ')') ? [e - 1] : []
    );
  }
}

// ---- Classic tables and structures `[XSC]` -------------------------------------------------------------------------

/**
 * The column names of a Classic `.hdbtable` or `.hdbstructure`, as the string tokens that write them: `name` of each
 * entry of `table.columns`, and the entries of `table.primaryKey.pkcolumns` (also `table.primaryKey = { pkcolumns }`)
 * and of `indexColumns` in `table.indexes`.
 * `definition`: the `name` of an entry of `table.columns`.
 */
export function classicColumnTokens(text: string): { readonly range: SiteRange; readonly definition: boolean }[] {
  const tokens = kvTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const out: { range: SiteRange; definition: boolean }[] = [];
  /** The open brackets, outermost first, with the key whose value each one starts. */
  const open: { readonly bracket: string; readonly key: string }[] = [];
  let path: string[] = [];
  let key = '';
  tokens.forEach((t, i) => {
    if (t.type === 'ident') path = tokens[i - 1]?.text === '.' ? [...path, t.text.toLowerCase()] : [t.text.toLowerCase()];
    else if (t.text === '=') [key, path] = [path.join('.'), []];
    else if (t.text === '[' || t.text === '{') open.push({ bracket: t.text, key });
    else if (t.text === ']' || t.text === '}') key = open.pop()?.key ?? '';
    else if (t.type === 'string' && t.end - t.start > 2) {
      const [outer, inner, item] = open;
      const definition = open.length === 2 && outer.key === 'table.columns' && inner.bracket === '{' && key === 'name';
      const column =
        definition ||
        (open.length === 1 && outer.bracket === '[' && key === 'table.primarykey.pkcolumns') ||
        (open.length === 2 && outer.key === 'table.primarykey' && inner.bracket === '[' && key === 'pkcolumns') ||
        (open.length === 3 && outer.key === 'table.indexes' && inner.bracket === '{' && item.bracket === '[' && key === 'indexcolumns');
      if (column) out.push({ range: { start: t.start, end: t.end }, definition });
    }
  });
  return out;
}

function classicColumnSites(file: SiteFile, name: string, index: SchemaIndex, objects: readonly IndexedObject[], out: { definitions: ColumnDefinitionSite[]; sites: ColumnSite[] }): void {
  const { text, languageId } = file;
  const [object] = objects;
  if (object && CLASSIC_COLUMN_FILES.has(languageId)) {
    for (const { range, definition } of classicColumnTokens(text)) {
      const emb: EmbeddedSql = unescapeKvString(text, range.start, range.end, '');
      if (emb.sql !== name) continue;
      const written = stringName(text, range);
      if (definition) out.definitions.push({ object, column: name, written });
      else out.sites.push({ ref: referenceTo(object, index), column: name, written });
    }
  }
  const view = objects.find((o) => o.kind === 'view');
  for (const emb of classicKvEmbeddedSql(languageId, text)) {
    new SqlColumnReader(emb.sql, within(text, emb, FILE), index, [], out, emb.key === 'query' ? view : undefined).read(name);
  }
}

// ---- CDS `[XSC]` `[XSA]` `[HDI]` -----------------------------------------------------------------------------------

/**
 * A path of a CDS view: its steps with their tokens, and the brackets after some of them, whose names are elements of what
 * the association in front leads to: a filter `toCustomer[id = 1].name`, a projection `toCustomer.{ name }`.
 */
interface ViewPath {
  readonly namespace?: string;
  readonly steps: readonly string[];
  readonly tokens: readonly CdsToken[];
  /** `steps`: how many of the steps stand in front of the bracket `open` ... `close`. */
  readonly inner: readonly { readonly steps: number; readonly open: number; readonly close: number }[];
  readonly next: number;
}

/** The most views that a path is followed through: more is a cycle. */
const MAX_VIEWS = 16;

/** The CDS names of the file that name `name`, with the contexts that each path sits in. */
class CdsColumnReader {
  private readonly toks: readonly CdsToken[];
  private readonly types: CdsTypeTable;

  constructor(
    private readonly file: SiteFile,
    private readonly index: SchemaIndex,
    /** The objects of the file as the index gives them, and as the file declares them (relations, queries). */
    private readonly objects: readonly IndexedObject[],
    private readonly declared: readonly IndexedObject[],
    private readonly out: { definitions: ColumnDefinitionSite[]; sites: ColumnSite[] }
  ) {
    this.toks = cdsTokenize(file.text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
    this.types = index.cdsTypes();
  }

  private at(offset: number): number {
    return this.toks.findIndex((t) => t.start >= offset);
  }

  private site(ref: ObjectReference, name: string, t: CdsToken, extra: Partial<ColumnSite> = {}): void {
    this.out.sites.push({ ref, column: name, written: cdsWritten(this.file.text, t), cds: true, ...extra });
  }

  /** The site `t` when `place` is the element `name` of an entity. */
  private element(place: CdsElementPlace | undefined, name: string, t: CdsToken, extra: Partial<ColumnSite> = {}): void {
    if (place?.element === name && !isCdsType(place.definition)) this.site(referenceTo(place.definition, this.index), name, t, extra);
  }

  read(name: string): void {
    const { toks } = this;
    this.objects.forEach((o) => {
      const declared = this.declared.find((d) => d.name === o.name && d.start === o.start);
      for (const c of o.columns ?? []) {
        if (c.name !== name || c.nameStart === undefined) continue;
        const k = this.at(c.nameStart);
        if (k < 0) continue;
        const star = toks[k].text === '*';
        const plain = !star && o.kind === 'view' && lower(toks[k - 1]) !== 'as' && this.selectItemEnd(k);
        this.out.definitions.push({ object: o, column: name, written: cdsWritten(this.file.text, toks[k]), cds: true, ...(star ? { star: true as const } : {}), ...(plain ? { plain: true as const } : {}) });
      }
      if (o.kind === 'view') this.view(o, declared ?? o, name);
      else if (o.kind === 'table') this.entity(declared ?? o, name);
    });
    for (const t of this.index.contentOf(this.file.file)?.types ?? []) this.elements(t, name);
  }

  /** `true` when the name at `k` ends a select item of the view (it is followed by `,`, `}` or `;`). */
  private selectItemEnd(k: number): boolean {
    const next = this.toks[k + 1]?.text;
    return next === ',' || next === '}' || next === ';';
  }

  /** The lists of the managed associations of the entity or type `d`, and its `type of`. */
  private elements(d: CdsDefinition, name: string): void {
    const { toks } = this;
    // a `type <name> : type of <element>;` has no element
    const derived = isCdsType(d) && d.derived ? [{ ...d.derived, nameStart: d.nameStart }] : [];
    for (const c of [...(d.columns ?? []), ...derived]) {
      const ref = c.typeRef?.of || c.association ? c.nameStart : undefined;
      if (ref === undefined) continue;
      let k = this.at(ref) + 1;
      if (k <= 0 || toks[k]?.text !== ':') continue;
      if (c.typeRef) {
        const p = cdsPath(toks, k + 3);
        if (p) this.element(this.types.typePlace(c.typeRef, d), name, toks[p.next - 1]);
        continue;
      }
      while (toks[k] && toks[k].text !== ';' && lower(toks[k]) !== 'to') k++;
      const target = cdsPath(toks, k + 1);
      const entity = this.types.targetAt(d, c.name.split('.'));
      if (!target || !entity || toks[target.next]?.text !== '{') continue;
      // `{ id, code as c }`: the elements of the target
      const close = cdsClose(toks, target.next);
      for (let i = target.next + 1; i < close; i++) {
        const p = cdsPath(toks, i);
        if (!p) continue;
        i = p.next - 1;
        // without an alias, the name of the element is that of the column: an alias keeps it
        const keeps = p.steps.length === 1 && this.selectItemEnd(i);
        this.element(this.types.elementAt(entity, p.steps), name, toks[i], keeps ? { keeps: true } : {});
        if (lower(toks[p.next]) === 'as') i = p.next + 1;
      }
    }
  }

  /** The associations and `type of` of the entity `o`, its indexes and partitions. */
  private entity(o: IndexedObject, name: string): void {
    const { toks } = this;
    const from = this.at(o.start);
    const to = this.at(o.end);
    const end = to < 0 ? toks.length : to;
    this.elements(o, name);
    const own = (p: CdsPath): void => this.element(this.types.elementAt(o, p.steps), name, toks[p.next - 1]);
    for (const r of o.relations ?? []) {
      if (r.kind !== 'unmanaged-association') continue;
      const stop = this.at(r.end);
      const on = toks.findIndex((t) => t.start > r.start && t.start < r.end && lower(t) === 'on');
      for (let j = on + 1; on >= 0 && j < (stop < 0 ? end : stop) && toks[j].text !== ';'; j++) {
        if (toks[j - 1]?.text === '.' || !isCdsName(toks[j])) continue;
        const p = cdsPath(toks, toks[j].text === '$self' ? j + 2 : j);
        if (!p) continue;
        own(p);
        j = p.next - 1;
      }
    }
    // `@Catalog.index : [ { name : 'I', elementNames : ['a', 'customer.id'] } ]` in front of the entity
    for (let i = 0; i < from; i++) {
      if (toks[i].type !== 'annot') continue;
      const after = cdsSkipAnnotation(toks, i);
      let next = after;
      while (toks[next]?.type === 'annot') next = cdsSkipAnnotation(toks, next);
      if (next >= from - 1 && next <= from && /^@catalog(?:\.index)?$/i.test(toks[i].text)) this.indexNames(o, i, after, name);
      i = after - 1;
    }
    // `technical configuration { index i on (a, b); partition by hash (a) partitions 4; }`
    const technical = toks.findIndex((t, i) => i > from && i < end && lower(t) === 'technical');
    for (let k = technical; technical >= 0 && k < end; k++) {
      if (!/^(?:on|hash|range)$/.test(lower(toks[k])) || toks[k + 1]?.text !== '(') continue;
      const close = cdsClose(toks, k + 1);
      for (let i = k + 2; i < close; i++) {
        const p = toks[i - 1].text === '(' || toks[i - 1].text === ',' ? cdsPath(toks, i) : null;
        if (p) own(p);
      }
      k = close;
    }
  }

  /** The `elementNames` in the annotation `[from, to)` of the entity `o` that end in the element `name` `[XSC]`. */
  private indexNames(o: IndexedObject, from: number, to: number, name: string): void {
    const { toks } = this;
    for (let i = from; i < to; i++) {
      if (lower(toks[i]) !== 'elementnames' || toks[i + 1]?.text !== ':' || toks[i + 2]?.text !== '[') continue;
      const close = cdsClose(toks, i + 2);
      for (const t of toks.slice(i + 3, close)) {
        if (t.type !== 'string') continue;
        const path = t.text.slice(1, -1).replace(/''/g, "'").split('.');
        const place = this.types.elementAt(o, path);
        if (place?.element !== name || isCdsType(place.definition)) continue;
        const inner = bare({ start: t.start + 1, end: t.end - 1 }, true, (next) => next.name.replace(/'/g, "''"));
        this.out.sites.push({ ref: referenceTo(place.definition, this.index), column: name, written: { ...inner, edit: (length, next) => inner.edit(length + (name.split("'").length - 1), next) }, cds: true });
      }
      i = close;
    }
  }

  /** The path at `k`, also behind the filters of its associations, up to a projection. */
  private path(k: number): ViewPath | null {
    const { toks } = this;
    const steps: string[] = [];
    const tokens: CdsToken[] = [];
    const inner: { steps: number; open: number; close: number }[] = [];
    let namespace: string | undefined;
    let next = k;
    for (;;) {
      const p = cdsPath(toks, next);
      if (!p || (steps.length > 0 && p.namespace !== undefined)) return null;
      namespace ??= p.namespace;
      steps.push(...p.steps);
      p.steps.forEach((_, n) => tokens.push(toks[p.next - 1 - 2 * (p.steps.length - 1 - n)]));
      next = p.next;
      if (toks[next]?.text === '[') {
        const close = cdsClose(toks, next);
        inner.push({ steps: steps.length, open: next, close });
        next = close + 1;
      }
      if (toks[next]?.text !== '.') break;
      if (toks[next + 1]?.text === '{') {
        const close = cdsClose(toks, next + 1);
        inner.push({ steps: steps.length, open: next + 1, close });
        next = close + 1;
        break;
      }
      if (!isCdsName(toks[next + 1])) break;
      next++;
    }
    return { ...(namespace !== undefined ? { namespace } : {}), steps, tokens, inner, next };
  }

  /** The names of the view `o`: `<source>.<element>`, `<element>` and paths through associations in its select list and its conditions. */
  private view(o: IndexedObject, declared: IndexedObject, name: string): void {
    const { toks, index } = this;
    const first = declared.query?.branches[0];
    const sources = first && 'items' in first ? first.sources : [];
    const from = this.at(o.start);
    const to = this.at(o.end);
    const end = to < 0 ? toks.length : to;
    /** The braces of the select list. */
    const open = toks.findIndex((t, i) => i > from && i < end && t.text === '{' && lower(toks[i - 1]) !== 'mixin');
    const close = open >= 0 ? cdsClose(toks, open) : -1;
    const known = sources.map((s) => (s.ref ? index.lookup(s.ref).map((x) => index.resultOf(x)) : []));
    /** What the steps of a path are read from: a source, an association of the `mixin`, or the one source that has the first step. */
    const start = (steps: readonly string[], through = false): { ref?: ObjectReference; rest: readonly string[]; unsure?: boolean } | undefined => {
      if (steps.length > 1 || through) {
        const source = sources.find((s) => s.name === steps[0]);
        if (source) return { ref: source.ref, rest: steps.slice(1) };
        const association = declared.relations?.find((r) => r.kind === 'unmanaged-association' && r.name === steps[0]);
        if (association) return { ref: association.target, rest: steps.slice(1) };
      }
      const having = sources.filter((s, n) => (!through && steps.length === 1 && known[n].some((r) => r?.columns.some((c) => c.name === steps[0]))) || !!this.follow(s.ref, steps, through));
      if (having.length !== 1) return undefined;
      const unsure = known.some((list, n) => sources[n] !== having[0] && !list.some((r) => r?.complete));
      return { ref: having[0].ref, rest: steps, unsure };
    };
    for (let k = from + 2; k < end; k++) {
      const t = toks[k];
      // `$projection.<element>` in a `mixin`: an element of the view itself
      if (t.text === '$projection' && isCdsName(toks[k + 2]) && cdsName(toks[k + 2]) === name && toks[k + 3]?.text !== '.') this.site(referenceTo(o, index), name, toks[k + 2]);
      if (!isCdsName(t) || toks[k - 1]?.text === '.' || toks[k - 1]?.text === '::') continue;
      const prev = lower(toks[k - 1]);
      if (prev === 'from' || prev === 'join' || prev === 'as') {
        // the filter of a source names its elements
        k = (cdsPath(toks, k)?.next ?? k + 1) - 1;
        continue;
      }
      const p = this.path(k);
      if (!p) continue;
      const head = k;
      k = p.next - 1;
      if (p.namespace !== undefined) continue;
      for (const { steps, open, close } of p.inner) {
        const at = start(p.steps.slice(0, steps), true);
        const entity = at && this.follow(at.ref, at.rest, true);
        if (entity) this.inner(entity.definition, open, close, name);
      }
      if (p.steps[p.steps.length - 1] !== name || (p.steps.length === 1 && (toks[p.next]?.text === '(' || toks[p.next]?.text === ':'))) continue;
      const at = start(p.steps);
      if (!at?.ref) continue;
      const token = p.tokens[p.tokens.length - 1];
      const extra: Partial<ColumnSite> = { ...this.keeps(k, head, open, close), ...(at.unsure ? { doubt: 'unsure' as const } : {}) };
      if (at.rest.length > 1) this.element(this.follow(at.ref, at.rest), name, token, extra);
      else this.site(at.ref, name, token, extra);
    }
  }

  /** The names in the filter or projection `open` ... `close` after an association: elements of its target `entity`. */
  private inner(entity: CdsDefinition, open: number, close: number, name: string): void {
    const { toks, types } = this;
    for (let i = open + 1; i < close; i++) {
      if (!isCdsName(toks[i]) || lower(toks[i - 1]) === 'as') continue;
      const p = this.path(i);
      if (!p) continue;
      const head = i;
      i = p.next - 1;
      for (const b of p.inner) {
        const target = types.targetAt(entity, p.steps.slice(0, b.steps));
        if (target) this.inner(target, b.open, b.close, name);
      }
      const keeps = toks[open].text === '{' ? this.keeps(i, head, open, close) : {};
      if (toks[p.next - 1].text !== '}') this.element(types.elementAt(entity, p.steps), name, p.tokens[p.tokens.length - 1], keeps);
    }
  }

  /**
   * The element that `steps` end in, read from the entity or view `ref`; with `through`, the entity that an association
   * at their end leads to. A view passes on the associations of its `mixin` and those of its sources that it publishes.
   */
  private follow(ref: ObjectReference | undefined, steps: readonly string[], through = false, depth = 0): CdsElementPlace | undefined {
    const o = ref && this.index.lookup(ref).find((x) => CDS_LANGUAGES.has(x.language) && (x.kind === 'table' || x.kind === 'view'));
    if (!o || depth > MAX_VIEWS) return undefined;
    if (o.kind === 'table') {
      if (!through) return this.types.elementAt(o, steps);
      if (steps.length === 0) return { definition: o, element: '' };
      const definition = this.types.targetAt(o, steps);
      return definition && { definition, element: '' };
    }
    const view = this.index.contentOf(o.file)?.objects.find((x) => x.name === o.name && x.start === o.start);
    const [first, ...rest] = steps;
    const mixin = view?.relations?.find((r) => r.kind === 'unmanaged-association' && r.name === first);
    if (mixin) return this.follow(mixin.target, rest, through, depth + 1);
    // an element of the view itself is no element of its source
    const branch = view?.query?.branches[0];
    if (!branch || !('items' in branch) || first === undefined || (rest.length === 0 && !through)) return undefined;
    for (const item of branch.items) {
      const from = item.kind === 'star' ? { qualifier: item.qualifier, column: first } : item.name === first ? item.from : undefined;
      if (!from) continue;
      for (const s of branch.sources) {
        const found = from.qualifier === undefined || s.name === from.qualifier ? this.follow(s.ref, [...from.column.split('.'), ...rest], through, depth + 1) : undefined;
        if (found) return found;
      }
    }
    return undefined;
  }

  /** Whether the path from `i` to `k` is a select item without an alias at the top of the select list `{` `open` ... `}` `close`. */
  private keeps(k: number, i: number, open: number, close: number): Partial<ColumnSite> {
    if (k <= open || k >= close || lower(this.toks[k + 1]) === 'as' || !this.selectItemEnd(k)) return {};
    // the item starts after `{` or `,` at the top of the list
    if (lower(this.toks[i - 1]) === 'key') i--;
    const before = this.toks[i - 1];
    if (i - 1 !== open && before?.text !== ',') return {};
    let depth = 0;
    for (let x = open + 1; x < i; x++) {
      const text = this.toks[x].text;
      if (text === '{' || text === '(' || text === '[') depth++;
      else if (text === '}' || text === ')' || text === ']') depth--;
    }
    return depth === 0 ? { keeps: true } : {};
  }
}

// ---- table data, table imports, OData services ---------------------------------------------------------------------

/** A column name of table data, a table import or an OData service, as it stands, with the objects it may be a column of. */
interface NamedColumn {
  readonly refs: readonly ObjectReference[];
  readonly column: string;
  readonly written: WrittenName;
}

const decoded = (text: string, t: SiteRange): string => unescapeKvString(text, t.start, t.end, '').sql;

/** The column at the string `t`, unless it is empty. */
function named(text: string, refs: readonly ObjectReference[], t: SiteRange): NamedColumn[] {
  const column = decoded(text, t);
  return column ? [{ refs, column, written: stringName(text, t) }] : [];
}

/**
 * The column names of the imports of table data `[XSA]` `[HDI]` `[CLOUD]`: the keys of \`column_mappings\`, the strings of
 * \`import_columns\`, the keys of the filters (tabledata-rules.md §3.3); not of a collection table.
 */
function tableDataColumns(text: string): NamedColumn[] {
  return readTableData(text).flatMap((imp) => {
    if (imp.collection) return [];
    const target = imp.target && tableDataTarget(text, imp.target);
    const refs = target ? [target.ref] : [];
    const places: SiteRange[] = [
      ...(imp.mappings?.properties ?? []).map((p) => ({ start: p.keyStart, end: p.keyEnd })),
      ...(imp.importColumns?.items ?? []).filter((n) => n.kind === 'string'),
      ...imp.filters.flatMap((f) => f.properties.map((p) => ({ start: p.keyStart, end: p.keyEnd }))),
    ];
    return places.flatMap((t) => named(text, refs, t));
  });
}

/** The left sides of \`keys = [ "<column>" : "<value>" ]\` of a table import \`[XSC]\`, for the tables of their entry. */
function tableImportColumns(text: string): NamedColumn[] {
  return tableImportEntries(text).flatMap((entry) => {
    const refs = tableImportTargets(text, entry).map((t) => t.ref);
    return entry.keys.flatMap((t) => named(text, refs, t));
  });
}

/**
 * The column names of an OData service `[XSC]` `[XSA]` (odata-rules.md §2.1): those of an entity set for its object, of the
 * ends of an association for the objects of their entity sets, and of `over` for the link table. Also the entity sets
 * and the columns of their `with` and `without`. Without `index`, an object that a file names is none.
 */
function odataColumns(text: string, index: SchemaIndex | undefined): { columns: NamedColumn[]; exposed: ExposedObject[] } {
  const { entities, associations } = readODataService(text);
  const columns: NamedColumn[] = [];
  const add = (refs: readonly ObjectReference[], list: ODataList | undefined): void => {
    for (const t of list?.columns ?? []) columns.push(...named(text, refs, t));
  };
  const refsOf = (o: ODataObject): readonly ObjectReference[] => {
    if (o.kind === 'name') return [o.ref];
    if (!index) return [];
    const { named: own, all } = objectsOfFile(index, o);
    return (own.length > 0 ? own : all).map((hit) => referenceTo(hit, index));
  };
  const sets = new Map<string, readonly ObjectReference[]>();
  const exposed = entities.map((e): ExposedObject => {
    const refs = refsOf(e.object);
    sets.set(e.set, refs);
    for (const list of e.lists) add(refs, list);
    const kept = (place: ODataList['place']): string[] | undefined => e.lists.filter((l) => l.place === place).pop()?.columns.map((c) => c.name);
    const [only, without] = [kept('with'), kept('without')];
    return { refs, ...(only ? { with: only } : {}), ...(without ? { without } : {}) };
  });
  for (const { ends, over } of associations) {
    for (const end of [ends.principal, ends.dependent]) if (end) add(sets.get(end.set) ?? [], end.list);
    if (over) for (const list of over.lists) add(refsOf(over.object), list);
  }
  return { columns, exposed };
}

/** The column names of a file of table data, a table import or an OData service; no objects of files without `index`. */
function consumerColumns({ text, languageId }: SiteFile, index?: SchemaIndex): { columns: NamedColumn[]; exposed: ExposedObject[] } {
  if (languageId === 'hdbtabledata') return { columns: tableDataColumns(text), exposed: [] };
  if (languageId === 'hdbti') return { columns: tableImportColumns(text), exposed: [] };
  return odataColumns(text, index);
}

/** The places of the column names of table data, table imports and OData services, without their quotes. */
export function consumerColumnRanges(file: SiteFile): SiteRange[] {
  if (!CONSUMERS.has(file.languageId)) return [];
  return consumerColumns(file).columns.map(({ written }) => ({ start: written.start + 1, end: written.end - 1 }));
}

/**
 * The imports of `.hdbtabledata` \`file\` that fill their table from the header of a data file, and the header names of
 * \`column_mappings\` that are \`name\` (§8.10, header of a data file).
 */
function tableDataHeaders(file: SiteFile, name: string, index: SchemaIndex, out: { headers: HeaderImport[]; headerNames: HeaderName[] }): void {
  const { text } = file;
  for (const imp of readTableData(text)) {
    if (!imp.fileName || imp.dataType !== 'CSV' || !imp.hasHeader) continue;
    const dataFile = findDataFile(index, file.file, imp.fileName.value).file?.file;
    if (dataFile === undefined) continue;
    if (imp.mappings) {
      for (const n of mappingSources(imp.mappings).names) {
        if (n.value.trim() === name) out.headerNames.push({ dataFile, written: stringName(text, n), length: decoded(text, n).length });
      }
    }
    const target = imp.target && tableDataTarget(text, imp.target);
    if (target && imp.source && !imp.collection && !findObjectProp(imp.node, 'column_mappings')) out.headers.push({ ref: target.ref, dataFile, dialect: imp.dialect });
  }
}

// ---- files ---------------------------------------------------------------------------------------------------------

/**
 * The definitions of the columns `name` (normalized) in `file`, and the names that read or write a column of that name.
 * `objects`: the objects of the file as the index gives them (view columns of a `*` included); `declared`: as the file
 * declares them.
 */
export function readColumnSites(file: SiteFile, name: string, index: SchemaIndex, objects: readonly IndexedObject[], declared: readonly IndexedObject[]): ColumnSites {
  const out = { definitions: [] as ColumnDefinitionSite[], sites: [] as ColumnSite[], headers: [] as HeaderImport[], headerNames: [] as HeaderName[], exposed: [] as ExposedObject[] };
  const { text, languageId } = file;
  if (CONSUMERS.has(languageId)) {
    const { columns, exposed } = consumerColumns(file, index);
    for (const c of columns) if (c.column === name) for (const ref of c.refs) out.sites.push({ ref, column: name, written: c.written });
    out.exposed.push(...exposed);
    if (languageId === 'hdbtabledata') tableDataHeaders(file, name, index, out);
  } else if (CDS_LANGUAGES.has(languageId)) new CdsColumnReader(file, index, objects, declared, out).read(name);
  else if (XSJS_LANGUAGES.has(languageId)) for (const s of xsjsSqlStrings(text)) new SqlColumnReader(s.sql, s.host, index, [], out, undefined, true).read(name);
  else if (SQL.has(languageId)) {
    if (isKeyValueArtifact(text)) classicColumnSites(file, name, index, objects, out);
    else new SqlColumnReader(text, FILE, index, objects, out).read(name);
  } else {
    const sql = (code: string, host: Host): ColumnSite[] => {
      const found = { definitions: [] as ColumnDefinitionSite[], sites: [] as ColumnSite[] };
      new SqlColumnReader(code, host, index, [], found).read(name);
      return found.sites;
    };
    if (CALCULATION_VIEW_LANGUAGES.has(languageId)) calculationViewColumnSites(file, name, index, objects, sql, out);
    else if (PRIVILEGES.has(languageId)) privilegeColumnSites(file, name, index, sql, out);
  }
  return out;
}

/** The column names that a calculation view or an analytic privilege writes in its elements. */
function modeledNames({ text, languageId }: SiteFile): readonly { readonly name: string; readonly written: WrittenName }[] {
  if (CALCULATION_VIEW_LANGUAGES.has(languageId)) return readCalculationViewNames(text).names;
  return PRIVILEGES.has(languageId) ? privilegeNames(text) : [];
}

/** The SQL of a calculation view or an analytic privilege, with that in its strings. */
function modeledSql({ text, languageId }: SiteFile): SqlText[] {
  const own: SqlText[] = CALCULATION_VIEW_LANGUAGES.has(languageId) ? viewSql(text, readCalculationViewNames(text)) : privilegeSql(text);
  return [...own, ...own.flatMap((s) => sqlStringsIn(s.sql, s.host))];
}

/** The places of the column names in the elements of a calculation view or an analytic privilege. */
export const modeledColumnRanges = (file: SiteFile): SiteRange[] => modeledNames(file).map(({ written: { start, end } }) => ({ start, end }));

/** The normalized name of a column that the name at `offset` of `file` may stand for, or `undefined`. */
export function columnNameAt(file: SiteFile, offset: number): string | undefined {
  const { text, languageId } = file;
  if (CONSUMERS.has(languageId)) return consumerColumns(file).columns.find((c) => covers(c.written, offset))?.column;
  if (CDS_LANGUAGES.has(languageId)) {
    const t = cdsTokenize(text).find((x) => isCdsName(x) && covers(x, offset));
    return t && cdsName(t);
  }
  if (XSJS_LANGUAGES.has(languageId)) return nameIn(xsjsSqlStrings(text), offset);
  if (CALCULATION_VIEW_LANGUAGES.has(languageId) || PRIVILEGES.has(languageId)) return modeledNames(file).find((c) => covers(c.written, offset))?.name ?? nameIn(modeledSql(file), offset);
  if (!SQL.has(languageId)) return undefined;
  if (isKeyValueArtifact(text)) {
    const column = CLASSIC_COLUMN_FILES.has(languageId) ? classicColumnTokens(text).find((c) => covers(c.range, offset)) : undefined;
    if (column) return unescapeKvString(text, column.range.start, column.range.end, '').sql;
    // the SQL strings of the Classic file (`query`, `reset_by`), and the string literals in them
    const values = classicKvEmbeddedSql(languageId, text).map((emb): SqlText => ({ sql: emb.sql, host: within(text, emb, FILE) }));
    return nameIn(values, offset) ?? nameIn(values.flatMap((v) => sqlStringsIn(v.sql, v.host)), offset);
  }
  const own: SqlText = { sql: text, host: FILE };
  return nameIn([own], offset) ?? nameIn(sqlStringsIn(text, FILE), offset);
}

/** The name at `offset` of the file in one of the SQL texts `texts`. */
function nameIn(texts: readonly SqlText[], offset: number): string | undefined {
  for (const { sql, host } of texts) {
    for (const t of sqlScriptSymbolsOf(sql).tokens) {
      if ((t.type === 'word' || t.type === 'qident') && covers({ start: host.at(t.start), end: host.endAt(t.end) }, offset)) return normalizeNamePart(t.text);
    }
  }
  return undefined;
}
