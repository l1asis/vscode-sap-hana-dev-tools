/**
 * The places of one file that name a column of a table, view or table type, or an element of a CDS entity or view
 * `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: its definition, and the names in SQL, SQLScript and CDS that read or write it, also
 * in the strings of SQL and of XSJS code, and the column names of table data, table imports and OData services, with
 * the object that each one names it by. What a place refers to is decided in `column-references.ts`. Pure: no `vscode`
 * import. Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (columns).
 */
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import type { EmbeddedSql } from '../analyzer/embedded-sql';
import { unescapeKvString } from '../analyzer/embedded-sql';
import { findObjectProp } from '../analyzer/json-parser';
import { firstSelect } from '../analyzer/query-shape';
import { baseNameOf, folderIsPackage, fullNameOf, normalizeNamePart, type IndexedObject, type ObjectReference, type SchemaIndex } from '../analyzer/schema-index';
import { cdsPath } from '../analyzer/schema-relations';
import { cdsClose, cdsName, closeOf, isCdsName, isName, lower, readName, splitTop, up } from '../analyzer/schema-tokens';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens } from '../analyzer/sqlscript-symbols';
import { classicKvEmbeddedSql } from '../analyzer/syntax';
import { mappingSources, readTableData } from '../analyzer/tabledata';
import { findDataFile, type CsvDialect } from '../analyzer/tabledata-source';
import { cdsTokenize, type CdsToken } from '../formatter/cds';
import { kvTokenize } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import type { Token } from '../formatter/tokenizer';
import { xsodataTokenize, type XsodataToken } from '../formatter/xsodata';
import { findSqlStrings } from '../xsjs/sql-strings';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import {
  bare,
  cdsWritten,
  FILE,
  jsHost,
  readsAsSql,
  REPOSITORY_FILE,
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

/** Why a name only may be the column (§8.10 columns); `dynamic`: it is in a string. */
export type ColumnDoubt = 'unsure' | 'variable' | 'dynamic';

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

/** The reference by which the features name the object `o`: its full name, with the package of a Classic file, and schema. */
export const referenceTo = (o: IndexedObject, index: SchemaIndex): ObjectReference => ({ ...(o.schema !== null ? { schema: o.schema } : {}), name: fullNameOf(o, index.namespaceOf(o)) });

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

/** The CDS names of the file that name `name`, with the contexts that each path sits in. */
class CdsColumnReader {
  private readonly toks: readonly CdsToken[];

  constructor(
    private readonly text: string,
    private readonly index: SchemaIndex,
    /** The objects of the file as the index gives them, and as the file declares them (relations, queries). */
    private readonly objects: readonly IndexedObject[],
    private readonly declared: readonly IndexedObject[],
    private readonly out: { definitions: ColumnDefinitionSite[]; sites: ColumnSite[] }
  ) {
    this.toks = cdsTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  }

  private at(offset: number): number {
    return this.toks.findIndex((t) => t.start >= offset);
  }

  private site(ref: ObjectReference, name: string, t: CdsToken, extra: Partial<ColumnSite> = {}): void {
    this.out.sites.push({ ref, column: name, written: cdsWritten(this.text, t), cds: true, ...extra });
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
        this.out.definitions.push({ object: o, column: name, written: cdsWritten(this.text, toks[k]), cds: true, ...(star ? { star: true as const } : {}), ...(plain ? { plain: true as const } : {}) });
      }
      if (o.kind === 'view') this.view(o, declared ?? o, name);
      else if (o.kind === 'table') this.entity(o, declared ?? o, name);
    });
  }

  /** `true` when the name at `k` ends a select item of the view (it is followed by `,`, `}` or `;`). */
  private selectItemEnd(k: number): boolean {
    const next = this.toks[k + 1]?.text;
    return next === ',' || next === '}' || next === ';';
  }

  /** The associations, `type of`, and the indexes of the technical configuration of the entity `o`. */
  private entity(o: IndexedObject, declared: IndexedObject, name: string): void {
    const { toks } = this;
    const self = referenceTo(o, this.index);
    const from = this.at(o.start);
    const to = this.at(o.end);
    const end = to < 0 ? toks.length : to;
    for (const r of declared.relations ?? []) {
      if ((r.kind !== 'managed-association' && r.kind !== 'unmanaged-association') || r.start === undefined || !r.target) continue;
      const a = this.at(r.start);
      const b = r.end !== undefined ? this.at(r.end) : -1;
      const stop = b < 0 ? end : b;
      const toAt = toks.findIndex((t, i) => i > a && i < stop && lower(t) === 'to');
      const target = toAt >= 0 ? cdsPath(toks, toAt + 1) : null;
      if (!target) continue;
      let j = target.next;
      if (toks[j]?.text === '{') {
        // `{ id, code as c }`: the elements of the target
        const close = cdsClose(toks, j);
        for (let k = j + 1; k < close; k++) {
          const p = cdsPath(toks, k);
          if (p && (toks[k - 1].text === '{' || toks[k - 1].text === ',') && p.steps.length === 1 && p.steps[0] === name) this.site(r.target, name, toks[k]);
          if (p) k = p.next - 1;
        }
      } else if (lower(toks[j]) === 'on') {
        for (j++; j < stop && toks[j].text !== ';'; j++) {
          if (toks[j - 1]?.text === '.' || !isCdsName(toks[j])) continue;
          const p = cdsPath(toks, toks[j].text === '$self' ? j + 2 : j)!;
          if (!p) continue;
          if (p.steps.length === 2 && p.steps[0] === r.name && p.steps[1] === name) this.site(r.target, name, toks[p.next - 1]);
          else if (p.steps.length === 1 && p.steps[0] === name) this.site(self, name, toks[p.next - 1]);
          j = p.next - 1;
        }
      }
    }
    for (let k = from + 1; k < end; k++) {
      // `type of <element>`, `type of <entity>.<element>`
      if (lower(toks[k]) === 'type' && lower(toks[k + 1]) === 'of') {
        const p = cdsPath(toks, k + 2);
        if (p && p.steps[p.steps.length - 1] === name) {
          const ref = p.steps.length === 1 && p.namespace === undefined ? self : this.entityOf(p.namespace, p.steps.slice(0, -1), o);
          if (ref) this.site(ref, name, toks[p.next - 1]);
        }
        if (p) k = p.next - 1;
      }
      // `technical configuration { index i on (a, b); }`
      if (lower(toks[k]) === 'on' && toks[k + 1]?.text === '(' && toks.slice(from, k).some((t) => lower(t) === 'technical')) {
        const close = cdsClose(toks, k + 1);
        for (let i = k + 2; i < close; i++) if (isCdsName(toks[i]) && (toks[i - 1].text === '(' || toks[i - 1].text === ',') && cdsName(toks[i]) === name) this.site(self, name, toks[i]);
        k = close;
      }
    }
  }

  /** The object that the steps before an element name in `type of`: by its whole name, else in the namespace of `o`. */
  private entityOf(namespace: string | undefined, steps: readonly string[], o: IndexedObject): ObjectReference | undefined {
    if (steps.length === 0) return undefined;
    const ns = namespace ?? this.index.namespaceOf(o);
    const names = [steps.join('.')];
    // a path inside the contexts of `o`: `type of Other.id` in the context of `o`
    const scope = o.name.split('.').slice(0, -1);
    for (let d = scope.length; d > 0; d--) names.unshift([...scope.slice(0, d), ...steps].join('.'));
    for (const n of names) {
      const ref = { name: ns ? `${ns}::${n}` : n };
      if (this.index.lookup(ref).length > 0) return ref;
    }
    return undefined;
  }

  /** The names of the view `o`: `<source>.<element>` and `<element>` in its select list and its conditions. */
  private view(o: IndexedObject, declared: IndexedObject, name: string): void {
    const { toks } = this;
    const first = declared.query?.branches[0];
    const sources = first && 'items' in first ? first.sources : [];
    const from = this.at(o.start);
    const to = this.at(o.end);
    const end = to < 0 ? toks.length : to;
    /** The braces of the select list. */
    const open = toks.findIndex((t, i) => i > from && i < end && t.text === '{');
    const close = open >= 0 ? cdsClose(toks, open) : -1;
    const sourceOf = (step: string): ObjectReference | undefined => sources.find((s) => s.name === step)?.ref;
    for (let k = from + 2; k < end; k++) {
      const t = toks[k];
      if (!isCdsName(t) || toks[k - 1]?.text === '.' || toks[k - 1]?.text === '::' || toks[k - 1]?.text === '$projection') continue;
      const p = cdsPath(toks, k);
      if (!p) continue;
      const prev = lower(toks[k - 1]);
      k = p.next - 1;
      if (prev === 'from' || prev === 'join' || prev === 'as' || p.namespace !== undefined) continue;
      if (p.steps.length === 2 && p.steps[1] === name) {
        const ref = sourceOf(p.steps[0]);
        if (ref) this.site(ref, name, toks[p.next - 1], this.keeps(p.next - 1, open, close));
        continue;
      }
      if (p.steps.length !== 1 || p.steps[0] !== name || toks[p.next]?.text === '(' || toks[p.next]?.text === ':') continue;
      // in the select list a name is an element of the one source that has it
      const known = sources.map((s) => (s.ref ? this.index.lookup(s.ref).map((x) => this.index.resultOf(x)) : []));
      const having = sources.filter((_, n) => known[n].some((r) => r?.columns.some((c) => c.name === name)));
      if (having.length !== 1 || !having[0].ref) continue;
      const unsure = known.some((list, n) => sources[n] !== having[0] && !list.some((r) => r?.complete));
      this.site(having[0].ref, name, toks[k], { ...this.keeps(k, open, close), ...(unsure ? { doubt: 'unsure' as const } : {}) });
    }
  }

  /** A select item without an alias at the top of the select list `{` `open` ... `}` `close`. */
  private keeps(k: number, open: number, close: number): Partial<ColumnSite> {
    if (k <= open || k >= close || lower(this.toks[k + 1]) === 'as' || !this.selectItemEnd(k)) return {};
    // the item starts after `{` or `,` at the top of the list
    let i = k;
    while (i > open && this.toks[i - 1].text === '.') i -= 2;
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

/** The objects of the file \`"<package>/<base><suffix>"\` of an OData service, those named after it first. */
type FileObjects = (pkg: string, base: string, suffix: string) => ObjectReference[];

/**
 * The column names of an OData service \`[XSC]\` \`[XSA]\` (grammars/xsodata.md §5): of an entity set the lists of \`with\`,
 * \`without\`, \`key\`, \`concurrencytoken\` / \`etag\` and the columns of \`aggregates\`; of an association the lists of its
 * ends, for the objects of their entity sets, and those of \`over\`, for the link table. Also the entity sets and the
 * columns of their \`with\` and \`without\`.
 */
function odataColumns(text: string, filesOf: FileObjects): { columns: NamedColumn[]; exposed: ExposedObject[] } {
  const toks = xsodataTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const word = (t: XsodataToken | undefined): string => (t?.type === 'word' ? t.text.toLowerCase() : '');
  const isString = (t: XsodataToken | undefined): t is XsodataToken => t?.type === 'string' && t.end - t.start >= 2 && text[t.end - 1] === '"';
  const columns: NamedColumn[] = [];
  const exposed: ExposedObject[] = [];

  // the entries of the service, each up to its `;`
  const service = toks.findIndex((t, i) => word(t) === 'service' && toks.slice(i + 1).some((n) => n.text === '{'));
  if (service < 0) return { columns, exposed };
  const entries: [number, number][] = [];
  let from = toks.findIndex((t, k) => k > service && t.text === '{') + 1;
  for (let i = from, depth = 0; i <= toks.length; i++) {
    const x = toks[i]?.text;
    if (x === '{') depth++;
    else if (x === '}' && depth > 0) depth--;
    else if (x === undefined || (depth === 0 && (x === ';' || x === '}'))) {
      if (i > from) entries.push([from, i]);
      if (x !== ';') break;
      from = i + 1;
    }
  }

  /** The `)` of the `(` at `k`, or `end`. */
  const close = (k: number, end: number): number => {
    for (let i = k, depth = 0; i < end; i++) {
      if (toks[i].text === '(') depth++;
      else if (toks[i].text === ')' && --depth === 0) return i;
    }
    return end;
  };
  /** The strings of the list \`(\` at `k` ... \`)\`; none when no list starts there. */
  const list = (k: number, end: number): XsodataToken[] => {
    if (toks[k]?.text !== '(') return [];
    const to = close(k, end);
    return toks.slice(k + 1, to).filter((t, i, all) => isString(t) && (i === 0 || all[i - 1].text === ','));
  };
  const add = (refs: readonly ObjectReference[], strings: readonly XsodataToken[]): void => {
    for (const t of strings) columns.push(...named(text, refs, t));
  };
  /** The object at `k`, the name that its entity set has without `as`, and the index after it. */
  const object = (k: number): { refs: ObjectReference[]; set: string; next: number } | undefined => {
    const schema = isString(toks[k]) && toks[k + 1]?.text === '.' && isString(toks[k + 2]) ? toks[k] : undefined;
    const t = schema ? toks[k + 2] : toks[k];
    if (!isString(t)) return undefined;
    const name = decoded(text, t);
    if (!name) return undefined;
    const next = schema ? k + 3 : k + 1;
    const file = schema || name.includes('::') ? null : REPOSITORY_FILE.exec(name);
    if (file) return { refs: filesOf(file[1], file[2], file[3]), set: file[2], next };
    if (!schema && name.includes('/')) return undefined;
    const at = name.lastIndexOf('::');
    return { refs: [{ ...(schema ? { schema: decoded(text, schema) } : {}), name }], set: at >= 0 ? name.slice(at + 2) : name, next };
  };

  const sets = new Map<string, readonly ObjectReference[]>();
  const associations = entries.filter(([a]) => word(toks[a]) === 'association');
  for (const [a, b] of entries) {
    if (word(toks[a]) === 'association') continue;
    const o = object(word(toks[a]) === 'entity' ? a + 1 : a);
    if (!o) continue;
    let i = o.next;
    let set = o.set;
    if (word(toks[i]) === 'as' && isString(toks[i + 1])) {
      set = decoded(text, toks[i + 1]);
      i += 2;
    }
    sets.set(set, o.refs);
    const kept: { with?: string[]; without?: string[] } = {};
    for (; i < b; i++) {
      const w = word(toks[i]);
      if (toks[i].text === '(') i = close(i, b);
      else if (w === 'with' || w === 'without' || w === 'key' || w === 'keys' || w === 'concurrencytoken' || w === 'etag') {
        // `keys generate local "<column>"` adds a column: no list
        const strings = list(i + 1, b);
        add(o.refs, strings);
        if (w === 'with') kept.with = strings.map((t) => decoded(text, t));
        else if (w === 'without') kept.without = strings.map((t) => decoded(text, t));
        if (toks[i + 1]?.text === '(') i = close(i + 1, b);
      } else if (w === 'aggregates') {
        // `aggregates always (SUM of "<column>", ...)`
        const open = word(toks[i + 1]) === 'always' ? i + 2 : i + 1;
        if (toks[open]?.text !== '(') continue;
        const to = close(open, b);
        for (let x = open + 1; x < to; x++) if (word(toks[x]) === 'of' && isString(toks[x + 1])) add(o.refs, [toks[x + 1]]);
        i = to;
      }
    }
    exposed.push({ refs: o.refs, ...kept });
  }
  for (const [a, b] of associations) {
    const over = toks.findIndex((t, i) => i > a && i < b && word(t) === 'over');
    const ends = over < 0 ? b : over;
    // `principal "<entity set>" ("<column>", ...)`
    for (let i = a + 1; i < ends; i++) {
      const w = word(toks[i]);
      if ((w === 'principal' || w === 'dependent') && isString(toks[i + 1])) add(sets.get(decoded(text, toks[i + 1])) ?? [], list(i + 2, ends));
    }
    const link = over < 0 ? undefined : object(over + 1);
    if (!link) continue;
    // `over "<link table>" principal ("<column>") dependent ("<column>")`
    for (let i = link.next; i < b; i++) {
      const w = word(toks[i]);
      if ((w === 'principal' || w === 'dependent') && toks[i + 1]?.text === '(') add(link.refs, list(i + 1, b));
    }
  }
  return { columns, exposed };
}

/** The objects of the file that an OData service names: the objects of the index in the file, those named after it. */
function fileObjects(index: SchemaIndex): FileObjects {
  return (pkg, base, suffix) => {
    const objects = index.objects().filter((o) => baseNameOf(o.path) === base && o.path.slice(o.path.lastIndexOf('/') + 1 + base.length) === suffix && folderIsPackage(pkg, o.path));
    const own = objects.filter((o) => o.name.slice(Math.max(o.name.lastIndexOf(':'), o.name.lastIndexOf('.')) + 1).toUpperCase() === base.toUpperCase());
    return (own.length > 0 ? own : objects).map((o) => referenceTo(o, index));
  };
}

/** The column names of a file of table data, a table import or an OData service; no objects of files without `index`. */
function consumerColumns({ text, languageId }: SiteFile, index?: SchemaIndex): { columns: NamedColumn[]; exposed: ExposedObject[] } {
  if (languageId === 'hdbtabledata') return { columns: tableDataColumns(text), exposed: [] };
  if (languageId === 'hdbti') return { columns: tableImportColumns(text), exposed: [] };
  return odataColumns(text, index ? fileObjects(index) : () => []);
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
  } else if (CDS_LANGUAGES.has(languageId)) new CdsColumnReader(text, index, objects, declared, out).read(name);
  else if (XSJS_LANGUAGES.has(languageId)) for (const s of xsjsSqlStrings(text)) new SqlColumnReader(s.sql, s.host, index, [], out, undefined, true).read(name);
  else if (SQL.has(languageId)) {
    if (isKeyValueArtifact(text)) classicColumnSites(file, name, index, objects, out);
    else new SqlColumnReader(text, FILE, index, objects, out).read(name);
  }
  return out;
}

/** The normalized name of a column that the name at `offset` of `file` may stand for, or `undefined`. */
export function columnNameAt(file: SiteFile, offset: number): string | undefined {
  const { text, languageId } = file;
  if (CONSUMERS.has(languageId)) return consumerColumns(file).columns.find((c) => covers(c.written, offset))?.column;
  if (CDS_LANGUAGES.has(languageId)) {
    const t = cdsTokenize(text).find((x) => isCdsName(x) && covers(x, offset));
    return t && cdsName(t);
  }
  if (XSJS_LANGUAGES.has(languageId)) return nameIn(xsjsSqlStrings(text), offset);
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
