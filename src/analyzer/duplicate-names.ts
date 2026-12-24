/**
 * `HANA-LINT-418`: a name that one statement gives twice `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: an alias or a table of a
 * `FROM` clause, a column of a table, table type or view, a constraint of a table, an association.
 *
 * Reads every `FROM` clause, the column lists of definitions and of inline `TABLE (...)` types, the select list of a view
 * and the columns of a Classic key-value `.hdbtable` / `.hdbstructure`. Names compare as SAP HANA stores them.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §19. Pure TypeScript on the token stream, no `vscode` import.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { SYS_FUNCTIONS } from './function-signatures';
import { RESERVED_OPERANDS } from './keyword-sets';
import type { SelectItem } from './query-columns';
import { endsFrom, firstSelect, fromItems, isQuery, isTableAlias, readSelect, readSource } from './query-shape';
import { normalizeNamePart } from './schema-index';
import { associationsAt } from './schema-relations';
import { closeOf, columnDefinitions, findTop, isName, readName, splitTop, tokText, up, type NameRead } from './schema-tokens';
import { isPrivilegeSelect } from './sql-order';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { classicColumns, columnListAt, isDefinition, TABLE_LANGUAGES, withoutMarkers } from './table-definitions';
import type { AnalyzerDiagnostic, DiagnosticSeverityLevel } from './types';

/** A name at its place in the text. `key`: the name as SAP HANA stores it. */
interface Given {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  /** What the message calls it. */
  readonly label: string;
}

class DuplicateNames {
  readonly out: AnalyzerDiagnostic[] = [];

  constructor(
    private readonly text: string,
    private readonly code: readonly Token[]
  ) {}

  /** Reports each of `names` whose key an earlier one has; `message` gets the name as written and the first one. */
  private report<T extends Given>(names: readonly T[], message: (written: string, first: T) => string, severity: DiagnosticSeverityLevel = 'error'): void {
    const seen = new Map<string, T>();
    for (const name of names) {
      const first = seen.get(name.key);
      if (!first) {
        seen.set(name.key, name);
        continue;
      }
      const { start, end } = name;
      this.out.push({ ruleId: 'HANA-LINT-418', category: 'lint', severity, message: message(this.text.slice(start, end), first), start, end, fixes: [] });
    }
  }

  // ---- FROM clauses (§19.2 rows 1, 2) ------------------------------------------------------------------------------

  /** Every `FROM` clause of a `SELECT` or an `UPDATE`, each a scope of its own. */
  fromClauses(): void {
    const { code } = this;
    code.forEach((_, k) => {
      if (code[k - 1]?.text === '.') return;
      const word = up(code[k]);
      const from = word === 'SELECT' && !isPrivilegeSelect(code, k) ? readSelect(code, k).from : word === 'UPDATE' ? this.updateFrom(k) : undefined;
      if (from) this.fromClause(from[0], from[1]);
    });
  }

  /** The tokens after the `FROM` of the `UPDATE` at `k`; `undefined` without one. */
  private updateFrom(k: number): readonly [number, number] | undefined {
    const { code } = this;
    if (!isName(code[k + 1]) || (code[k + 1].type === 'word' && RESERVED.has(up(code[k + 1])))) return undefined;
    let depth = 0;
    let from = -1;
    let i = k + 1;
    for (; i < code.length; i++) {
      const t = code[i].text;
      if (t === '(') depth++;
      else if (t === ')' && --depth < 0) break;
      if (depth > 0) continue;
      if (t === ';') break;
      if (from < 0 && up(code[i]) === 'FROM') from = i + 1;
      else if (from >= 0 && endsFrom(code, i)) break;
    }
    return from >= 0 ? [from, i] : undefined;
  }

  private fromClause(a: number, b: number): void {
    // a query without the `;` before the next one, while it is typed
    const next = findTop(this.code, a, b, 'SELECT');
    const aliases: Given[] = [];
    const tables: Given[] = [];
    this.collect(a, next >= 0 ? next : b, aliases, tables);
    this.report(aliases, (written, { label }) => `Duplicate alias ${quoted(written)}: ${label} in this FROM clause already has it.`);
    this.report(
      tables,
      (written) => `${quoted(written)} is named twice in this FROM clause without an alias, so its columns are ambiguous. Give one of the two an alias.`,
      'warning'
    );
  }

  /** The aliases of the items of `[a, b)`, and the tables without one. */
  private collect(a: number, b: number, aliases: Given[], tables: Given[]): void {
    const { code } = this;
    for (const [s, e] of fromItems(code, a, b).items) {
      const first = up(code[s]) === 'LATERAL' ? s + 1 : s;
      if (first >= e) continue;
      const group = code[first].text === '(';
      const close = group ? Math.min(closeOf(code, first), e) : first;
      if (group && !isQuery(code, first + 1, close)) {
        const alias = up(code[close + 1]) === 'AS' ? close + 2 : close + 1;
        if (alias >= e || !isTableAlias(code, alias)) {
          this.collect(first + 1, close, aliases, tables);
          continue;
        }
        // an aliased join hides the names in it
        this.fromClause(first + 1, close);
      }
      const [source] = readSource(code, s, e);
      if (source?.alias && source.name !== undefined) {
        const label = group ? 'an item in parentheses' : quoted(this.itemName(first));
        aliases.push({ key: source.name, ...source.alias, label });
      } else if (source && !group && (source.variable !== undefined || (source.ref && !source.call))) {
        const { schema, name } = source.ref ?? { name: `:${source.name}` };
        const label = this.itemName(first);
        tables.push({ key: JSON.stringify([schema ?? null, name]), start: code[first].start, end: code[first].start + label.length, label });
      }
    }
  }

  /** The name of the table, function or variable at `k`, as written. */
  private itemName(k: number): string {
    const { code } = this;
    const at = code[k].text === ':' ? k + 1 : k;
    const end = readName(code, at)?.end ?? code[at].end;
    return this.text.slice(code[k].start, end);
  }

  // ---- definitions (§19.2 rows 3 to 6) -----------------------------------------------------------------------------

  definitions(): void {
    const { code } = this;
    code.forEach((_, k) => {
      const noun = up(code[k]);
      if (noun === 'VIEW') this.view(k);
      if (noun !== 'TABLE' && noun !== 'TYPE') return;
      // `TABLE (<column> <type>, ...)` of a variable, a parameter, `RETURNS` or `TYPE <name> AS`
      const inline = noun === 'TABLE' && code[k + 1]?.text === '(' ? k + 1 : -1;
      const open = inline >= 0 ? inline : columnListAt(code, k);
      if (open < 0) {
        if (noun === 'TABLE') this.tableOfQuery(k);
        return;
      }
      // `TYPE <name> AS TABLE (`: at its `TABLE`
      if (noun === 'TYPE') return;
      const close = closeOf(code, open);
      if (close >= code.length) return;
      const columns = columnDefinitions(code, open, close).filter((c) => inline < 0 || c.type[1] > c.type[0]);
      this.columns(columns.map((c) => c.token));
      this.constraints(open, close);
      if (inline < 0 && isDefinition(code, k)) this.associations(close + 1, this.statementEnd(close + 1));
    });
  }

  private columns(names: readonly Token[]): void {
    this.report(
      names.map((t, n) => ({ ...this.nameOf(t), n })),
      (written, first) => `Duplicate column ${quoted(written)}: column ${first.n + 1} of the list, ${quoted(first.label)}, has the same name.`
    );
  }

  /** The names after `CONSTRAINT` in the element list `(` `open` ... `)`. */
  private constraints(open: number, close: number): void {
    const { code } = this;
    const names = splitTop(code, open + 1, close).flatMap(([s, e]) => {
      const at = findTop(code, s, e, 'CONSTRAINT');
      return at >= 0 && at + 2 < e && isName(code[at + 1]) && /^(?:UNIQUE|PRIMARY|FOREIGN|REFERENCES|CHECK)$/.test(up(code[at + 2])) ? [this.nameOf(code[at + 1])] : [];
    });
    this.report(names, (written, { label }) => `Duplicate constraint name ${quoted(written)}: an earlier constraint of this table, ${quoted(label)}, has the same name.`);
  }

  /** The associations of the `WITH ASSOCIATIONS ( ... )` in `[a, b)`. */
  private associations(a: number, b: number): void {
    const { code } = this;
    const at = associationsAt(code, a, b);
    if (at < 0 || closeOf(code, at + 2) >= code.length) return;
    const names = splitTop(code, at + 3, closeOf(code, at + 2)).flatMap(([s, e]) => {
      const join = findTop(code, s, e, 'JOIN');
      const target = readName(code, join >= 0 ? join + 1 : s);
      if (!target || target.next > e) return [];
      const as = up(code[target.next]) === 'AS' ? target.next + 1 : target.next;
      const alias = as < e && isName(code[as]) && !RESERVED.has(up(code[as])) ? code[as] : undefined;
      const { start, end } = alias ?? target;
      return [{ key: alias ? normalizeNamePart(alias.text) : target.full, start, end, label: this.text.slice(start, end) }];
    });
    this.report(names, (written, { label }) => `Duplicate association ${quoted(written)}: an earlier association, ${quoted(label)}, has the same name.`);
  }

  private view(k: number): void {
    const { code } = this;
    let i = k - 1;
    while (/^(?:COLUMN|PROJECTION|OR|REPLACE)$/.test(up(code[i]))) i--;
    if (i >= 0 && code[i].text !== ';' && up(code[i]) !== 'CREATE' && up(code[i]) !== 'ALTER') return;
    const name = this.definedName(k);
    if (!name) return;
    const stop = this.statementEnd(name.next);
    let j = name.next;
    if (up(code[j]) === 'COMMENT') j += 2;
    let listed = false;
    if (code[j]?.text === '(') {
      const items = splitTop(code, j + 1, closeOf(code, j));
      // `(IN p INTEGER)`: the parameters of a parameterized view
      listed = items.length > 0 && items.every(([s, e]) => isName(code[s]) && (e - s === 1 || up(code[s + 1]) === 'COMMENT'));
      if (listed) this.columns(items.map(([s]) => code[s]));
    }
    const as = findTop(code, j, stop, 'AS');
    if (as < 0) return;
    if (!listed) this.query(as + 1, stop, 'view');
    this.associations(as + 1, stop);
  }

  /** `CREATE TABLE <name> AS (<query>)` at the `TABLE` `k`. */
  private tableOfQuery(k: number): void {
    const name = isDefinition(this.code, k) ? this.definedName(k) : null;
    if (name && up(this.code[name.next]) === 'AS') this.query(name.next + 1, this.statementEnd(name.next), 'table');
  }

  /** The names that the select list of the query at `a` gives the columns of a view or table. */
  query(a: number, end: number, noun: 'view' | 'table'): void {
    const { code } = this;
    const select = firstSelect(code, a, end);
    if (!select || select.value.document) return;
    const ranges = splitTop(code, select.list[0], select.list[1]);
    const names = select.value.items.flatMap((item, n) => {
      if (item.kind !== 'column' || item.name === undefined || item.start === undefined || item.end === undefined || isValueWord(code, ranges[n], item)) return [];
      const written = this.text.slice(item.start, item.end);
      return [{ key: item.name, start: item.start, end: item.end, label: item.aliased ? written : tokText(code, ...ranges[n]) }];
    });
    this.report(
      names,
      (written, { label }) => `Duplicate column ${quoted(written)}: ${quoted(label)} in the select list of this ${noun} already gives the name. Give one of the two another alias.`
    );
  }

  private definedName(k: number): NameRead | null {
    const { code } = this;
    return readName(code, up(code[k + 1]) === 'IF' && up(code[k + 2]) === 'NOT' ? k + 4 : k + 1);
  }

  /** The index of the `;` that ends the statement around `k`, or the end of the text. */
  private statementEnd(k: number): number {
    const semi = this.code.findIndex((t, i) => i >= k && t.text === ';');
    return semi >= 0 ? semi : this.code.length;
  }

  private nameOf(t: Token): Given {
    return { key: normalizeNamePart(t.text), start: t.start, end: t.end, label: t.text };
  }
}

const quoted = (name: string): string => `'${name}'`;

/** `true` for an item without an alias that is a word such as `NULL` or `CURRENT_DATE`: its column has no name of its own. */
function isValueWord(code: readonly Token[], [s, e]: readonly [number, number], item: SelectItem & { readonly kind: 'column' }): boolean {
  const word = up(code[s]);
  return !item.aliased && e - s === 1 && word !== '' && (RESERVED.has(word) || RESERVED_OPERANDS.has(word) || SYS_FUNCTIONS.has(word));
}

/** Reports `HANA-LINT-418` in the SQL or SQLScript text `text`. `viewQuery`: the text is the `query` of a Classic `.hdbview`. */
export function checkDuplicateNames(text: string, out: AnalyzerDiagnostic[], viewQuery = false): void {
  const code = sqlScriptSymbolsOf(text).tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const names = new DuplicateNames(text, code);
  names.fromClauses();
  names.definitions();
  if (viewQuery) names.query(0, code.length, 'view');
  out.push(...names.out.sort((a, b) => a.start - b.start));
}

/** The columns of a Classic `.hdbtable` or `.hdbstructure`, whose names keep their letter case `[XSC]`. */
function checkClassicColumns(text: string, out: AnalyzerDiagnostic[]): void {
  const seen = new Map<string, number>();
  classicColumns(text).forEach((column, n) => {
    const name = column.get('name');
    if (name?.type !== 'string') return;
    const first = seen.get(name.text);
    if (first === undefined) seen.set(name.text, n);
    else {
      const message = `Duplicate column '${name.text.slice(1, -1)}': column ${first + 1} of the list has the same name.`;
      out.push({ ruleId: 'HANA-LINT-418', category: 'lint', severity: 'error', message, start: name.start, end: name.end, fixes: [] });
    }
  });
}

/** The findings of `HANA-LINT-418` in a file that defines a table, table type or projection view; none for any other language. */
export function analyzeDefinitionNames(languageId: string, text: string): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  if (!TABLE_LANGUAGES.has(languageId) && languageId !== 'hdbprojectionview') return out;
  if ((languageId === 'hdbtable' || languageId === 'hdbstructure') && isKeyValueArtifact(text)) checkClassicColumns(text, out);
  else checkDuplicateNames(languageId === 'hdbmigrationtable' ? withoutMarkers(text) : text, out);
  return out;
}
