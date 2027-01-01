/**
 * The columns that a procedure, function or library reads and writes in the objects that it uses, for the lines of the
 * database diagram `[XSC]` `[XSA]` `[HDI]` `[CLOUD]` (docs/specs/diagnostics/workspace-index.md §3.10). A name without
 * a qualifier may need the columns of a table in another file, so this reads the file of the routine with the whole
 * index, when a line is looked at. What a name reads is decided in `column-scope.ts`, as for completion and hover.
 * Pure TypeScript, no VS Code dependency.
 */
import { unescapeSqlLiterals } from '../analyzer/embedded-sql';
import { sourcesNamed, type QuerySource } from '../analyzer/query-columns';
import { readSelect } from '../analyzer/query-shape';
import { normalizeNamePart, type ObjectReference, type SchemaIndex } from '../analyzer/schema-index';
import { isName, up } from '../analyzer/schema-tokens';
import { readSqlNames, type SqlNames } from '../analyzer/sql-names';
import { sqlScriptSymbolsOf } from '../analyzer/sqlscript-rename';
import { sqlCodeTokens } from '../analyzer/sqlscript-symbols';
import { execStatements, staticStringLiterals } from '../analyzer/string-literals';
import type { TableVariableColumns } from '../analyzer/table-variable-columns';
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { columnNamed, columnPlaceAt, qualifiedSource, rowsWithoutList, StatementReads, unqualifiedColumn, visibleSources, type ColumnPlace, type VisibleSource } from './column-scope';
import { tableVariablesOf } from './workspace-intellisense';

/** The columns of an object that a routine reads, or those that it writes. */
export interface UsedColumns {
  /** Normalized, in the order of their first places; for `every`, those that the index knows. */
  readonly names: readonly string[];
  /** A `*` reads every column, or an `INSERT` without a column list writes them. */
  readonly every: boolean;
  /** Some name may be a column of the object, too: the list may miss it. */
  readonly unsure: boolean;
}

/** What a routine does with the columns of an object. */
export interface ObjectColumns {
  readonly reads: UsedColumns;
  readonly writes: UsedColumns;
}

/** The uses of a routine, by {@link referenceKey} of each name that it gives an object. */
export type RoutineColumns = ReadonlyMap<string, ObjectColumns>;

/** The key of a reference as a routine writes it. */
export const referenceKey = (ref: ObjectReference): string => JSON.stringify([ref.schema ?? null, ref.name]);

interface Uses {
  readonly names: Set<string>;
  every: boolean;
  unsure: boolean;
}

/** One text of SQL: that of the file, or of a string literal that the routine runs. */
interface SqlText {
  readonly code: readonly Token[];
  readonly names: SqlNames['names'];
  readonly variables: TableVariableColumns;
  readonly reads: StatementReads;
  /** The columns of the tables around a name, by those of its statement: its places share them. */
  readonly seen: Map<readonly QuerySource[], readonly (readonly VisibleSource[])[]>;
}

class ColumnUseReader {
  private readonly found = new Map<string, { readonly reads: Uses; readonly writes: Uses }>();

  constructor(private readonly index: SchemaIndex) {}

  /** Reads the statements of `text` between the offsets `from` and `to`. */
  read(text: string, from: number, to: number): this {
    const { index } = this;
    const code = sqlCodeTokens(sqlScriptSymbolsOf(text));
    const sql: SqlText = { code, names: readSqlNames(code).names, variables: tableVariablesOf(text, index, (ref) => index.systemView(ref)), reads: new StatementReads(code), seen: new Map() };
    for (let k = 0; k < code.length; k++) {
      if (code[k].start < from) continue;
      if (code[k].start >= to) break;
      if (code[k].type === 'word' && code[k - 1]?.text !== '.') {
        if (up(code[k]) === 'SELECT') this.stars(sql, k);
        const target = rowsWithoutList(code, k);
        if (target) this.every(sql, this.placeOf(sql, k + 1, target), target, 'writes', k);
      }
      if (!isName(code[k])) continue;
      const first = k;
      while (code[k + 1]?.text === '.' && isName(code[k + 2])) k += 2;
      this.name(sql, first, k);
    }
    for (const { arg, end, built } of execStatements(code)) {
      if (built || code[arg].start < from || code[arg].start >= to) continue;
      const literals = staticStringLiterals(code, arg, end);
      const inner = literals && unescapeSqlLiterals(text, literals, '');
      if (inner) this.read(inner.sql, 0, inner.sql.length);
    }
    return this;
  }

  result(): RoutineColumns {
    const list = (u: Uses): UsedColumns => ({ names: [...u.names], every: u.every, unsure: u.unsure });
    return new Map([...this.found].map(([key, { reads, writes }]) => [key, { reads: list(reads), writes: list(writes) }]));
  }

  /** The uses of the object that `source` names; `undefined` for a variable and a query of the statement. */
  private usesOf(place: ColumnPlace, { ref }: QuerySource, kind: keyof ObjectColumns): Uses | undefined {
    if (!ref || (ref.schema === undefined && place.ctes.some((c) => c.name === ref.name))) return undefined;
    const key = referenceKey(ref);
    let uses = this.found.get(key);
    if (!uses) {
      const none = (): Uses => ({ names: new Set(), every: false, unsure: false });
      this.found.set(key, (uses = { reads: none(), writes: none() }));
    }
    return uses[kind];
  }

  /** The tables that the name at `k` may read, with their columns. */
  private visible({ code, variables, seen }: SqlText, place: ColumnPlace, k: number): readonly (readonly VisibleSource[])[] {
    const { sources } = place.scopes[0];
    let scopes = seen.get(sources);
    // a name with a qualifier may also read the tables around a derived table
    if (!scopes || scopes.length !== place.scopes.length) {
      scopes = visibleSources(place, this.index, variables, code[k].start, (ref) => this.index.systemView(ref));
      seen.set(sources, scopes);
    }
    return scopes;
  }

  /** The place behind a word that writes rows into `target`, which alone counts there. */
  private placeOf({ code, reads }: SqlText, k: number, target: QuerySource): ColumnPlace {
    const ctes = columnPlaceAt(code, k, false, reads)?.ctes ?? [];
    return { scopes: [{ sources: [target], aliases: new Set(), changed: target }], ctes, clause: '', target: true };
  }

  /** Every column of `source`, an item of the innermost scope of `place`. */
  private every(sql: SqlText, place: ColumnPlace, source: QuerySource, kind: keyof ObjectColumns, k: number): void {
    const uses = this.usesOf(place, source, kind);
    if (!uses) return;
    uses.every = true;
    const result = this.visible(sql, place, k)[0].find((v) => v.source === source)?.result;
    for (const c of result?.columns ?? []) if (!c.hidden && c.name !== '') uses.names.add(c.name);
  }

  /** The `*` and `<qualifier>.*` in the select list of the `SELECT` at `k`. */
  private stars(sql: SqlText, k: number): void {
    const { code } = sql;
    // `EXISTS (SELECT * ...)` asks for rows alone
    if (code[k - 1]?.text === '(' && up(code[k - 2]) === 'EXISTS') return;
    const stars = readSelect(code, k).value.items.filter((item) => item.kind === 'star');
    const place = stars.length > 0 ? columnPlaceAt(code, k + 1, false, sql.reads) : null;
    if (!place) return;
    const { sources } = place.scopes[0];
    for (const { qualifier } of stars) for (const s of qualifier === undefined ? sources : sourcesNamed(sources, qualifier)) this.every(sql, place, s, 'reads', k);
  }

  /** The name `[first, last]`, with its qualifiers. */
  private name(sql: SqlText, first: number, last: number): void {
    const { code, names } = sql;
    const before = code[first - 1];
    // `:lt.a`, `f(x).a`, `:"Lt"`
    if (before?.text === '.' || (before?.text === ':' && before.end === code[first].start)) return;
    if (code[last + 1]?.text === '(') {
      // `o.shape.ST_Area()`: the method of a column
      if (last === first || !up(code[last]).startsWith('ST_')) return;
      last -= 2;
    }
    const role = names.get(code[last].start);
    if (role !== undefined && role !== 'column') return;
    if (last > first) this.qualified(sql, first, last);
    else this.unqualified(sql, first, role === 'column');
  }

  private qualified(sql: SqlText, first: number, last: number): void {
    const { code } = sql;
    const place = columnPlaceAt(code, first, false, sql.reads);
    if (!place) return;
    const parts: string[] = [];
    for (let i = first; i <= last; i += 2) parts.push(normalizeNamePart(code[i].text));
    const scopes = this.visible(sql, place, first);
    const named = scopes.flat().find(({ source: { ref } }) => ref?.schema !== undefined && ref.schema === parts[0] && ref.name === parts[1]);
    const [source, column] = parts.length > 2 && named ? [named, parts[2]] : [qualifiedSource(scopes, parts[0]), parts[1]];
    if (source) this.usesOf(place, source.source, place.target ? 'writes' : 'reads')?.names.add(column);
  }

  /** `certain`: the position alone says that the name is a column. */
  private unqualified(sql: SqlText, k: number, certain: boolean): void {
    const { code } = sql;
    if (code[k].type === 'word' && RESERVED.has(up(code[k]))) return;
    const name = normalizeNamePart(code[k].text);
    const place = columnPlaceAt(code, k, true, sql.reads);
    if (!place) {
      // a column where completion offers none, such as `JOIN u USING (id)`
      const around = certain ? columnPlaceAt(code, k, false, sql.reads) : null;
      if (around) this.unsure(around, this.visible(sql, around, k), name);
      return;
    }
    if (place.target) {
      for (const s of place.scopes[0].sources) this.usesOf(place, s, 'writes')?.names.add(name);
      return;
    }
    const scopes = this.visible(sql, place, k);
    const hit = unqualifiedColumn(place, scopes, name);
    if (hit) {
      this.usesOf(place, hit.source.source, 'reads')?.names.add(name);
      // a query around a subquery has the name: a table of the subquery whose columns are not known may have it, too
      const at = scopes.findIndex((scope) => scope.includes(hit.source));
      if (at > 0) this.unsure(place, scopes.slice(0, at), name);
    } else if (certain && !(/^(?:ORDER|GROUP|HAVING)$/.test(place.clause) && place.scopes[0].aliases.has(name))) this.unsure(place, scopes, name);
  }

  /** `name` may be a column of several sources, or of one whose columns are not all known. `DUMMY` has the column `DUMMY` alone. */
  private unsure(place: ColumnPlace, scopes: readonly (readonly VisibleSource[])[], name: string): void {
    for (const v of scopes.flat()) {
      if (v.view?.view === 'DUMMY' ? name !== 'DUMMY' : v.result?.complete && !columnNamed(v, name)) continue;
      const uses = this.usesOf(place, v.source, 'reads');
      if (uses && !uses.names.has(name)) uses.unsure = true;
    }
  }
}

/**
 * The columns that the routine between the offsets `start` and `end` of `text` reads and writes, by the names of its
 * objects (§3.10). SQL that it builds at run time is not read.
 */
export function routineColumns(text: string, start: number, end: number, index: SchemaIndex): RoutineColumns {
  return new ColumnUseReader(index).read(text, start, end).result();
}
