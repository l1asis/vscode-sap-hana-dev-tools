/**
 * `HANA-LINT-423`: a definition of a table or an index that breaks a limit of SAP HANA `[XSC]` `[XSA]` `[HDI]`
 * `[CLOUD]`: a second primary key, a unique constraint on a temporary table that takes none, an index or a key with too
 * many columns.
 *
 * Reads `CREATE TABLE`, `ALTER TABLE` and `CREATE INDEX`, as HDI writes them, too, and the keys and indexes of a Classic
 * key-value `.hdbtable`.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §24. Pure TypeScript on the token stream, no `vscode` import.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import type { Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { scriptObject } from './schema-extract';
import { fullNameOf, normalizeNamePart, quoteNamePart, SCRIPT_LANGUAGE } from './schema-index';
import { readScript, type ScriptDefinition } from './schema-script';
import { closeOf, findTop, isName, readName, splitTop, typeEnd, up, type NameRead } from './schema-tokens';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { applyTableChange, isIndexType, primaryKeyOf } from './table-changes';
import { classicTable, columnListAt, isDefinition, TABLE_LANGUAGES, tableModifiers, withoutMarkers } from './table-definitions';
import { keyList } from './table-elements';
import { onlyPlatform, type TargetPlatforms } from './target-platforms';
import type { AnalyzerDiagnostic, DiagnosticSeverityLevel } from './types';

/** The most columns of an index, a unique constraint and a primary key of a row table, and of a column table (§24.1). */
const ROW_TABLE_COLUMNS = 16;
const COLUMN_TABLE_COLUMNS = 1000;
/** The limit that the guides give for an index and a unique constraint of any table (§24.1). */
const GUIDE_INDEX_COLUMNS = 16;

/** What the text says about the kind of a table. */
interface TableKind {
  /** A row table, by its words or as the default of a temporary one. */
  readonly row: boolean;
  /** Set for a temporary table that takes no unique constraint: how the message calls it. */
  readonly noUnique?: string;
}

const LOCAL_TEMPORARY = 'A local temporary table';

function finding(message: string, start: number, end: number, severity: DiagnosticSeverityLevel = 'error'): AnalyzerDiagnostic {
  return { ruleId: 'HANA-LINT-423', category: 'lint', severity, message, start, end, fixes: [] };
}

/** The name of the table that a statement creates or changes, with its `TABLE` at `k`. */
const tableNameAt = (code: readonly Token[], k: number): NameRead | null => readName(code, up(code[k + 1]) === 'IF' ? k + 4 : k + 1);

const keyOf = (name: NameRead): string => JSON.stringify([name.schema ?? '', name.full]);

/** The most columns of an index or a unique constraint. The guides' limit holds where no system was asked (§24.1). */
const indexLimit = (row: boolean, platforms: TargetPlatforms | undefined): number =>
  row ? ROW_TABLE_COLUMNS : onlyPlatform(platforms, 'cloud') ? GUIDE_INDEX_COLUMNS : COLUMN_TABLE_COLUMNS;

/** The kind of the table that has `TABLE` at `k`. A name with `#` is a local temporary table. */
function kindAt(code: readonly Token[], k: number): TableKind {
  const words = tableModifiers(code, k);
  const temporary = words.has('TEMPORARY');
  const row = words.has('ROW') || (temporary && !words.has('COLUMN'));
  const name = tableNameAt(code, k);
  const local = (temporary && words.has('LOCAL')) || name?.full.startsWith('#') === true;
  const noUnique = local ? LOCAL_TEMPORARY : temporary && words.has('GLOBAL') && !row ? 'A global temporary column table' : undefined;
  return { row, ...(noUnique ? { noUnique } : {}) };
}

class TableLimits {
  readonly out: AnalyzerDiagnostic[] = [];
  /** The tables that are row tables after the statements read so far. */
  private readonly rowTables = new Set<string>();

  constructor(
    private readonly code: readonly Token[],
    private readonly platforms: TargetPlatforms | undefined
  ) {}

  check(): void {
    const { code } = this;
    code.forEach((_, k) => {
      const noun = up(code[k]);
      if (noun === 'INDEX') this.index(k);
      if (noun !== 'TABLE') return;
      const altered = up(code[k - 1]) === 'ALTER';
      const name = tableNameAt(code, k);
      if (name && altered) this.converted(name);
      else if (name && isDefinition(code, k)) this.setRow(name, kindAt(code, k).row);
      const kind = (): TableKind => (altered && name ? { ...kindAt(code, k), row: this.isRow(name) } : kindAt(code, k));
      const open = columnListAt(code, k);
      if (open >= 0) {
        const close = closeOf(code, open);
        if (close < code.length) this.elements(open, close, kind());
      } else if (altered && name && up(code[name.next]) === 'ADD') this.constraint(name.next + 1, code.length, kind());
    });
  }

  private isRow(name: NameRead): boolean {
    return this.rowTables.has(keyOf(name));
  }

  private setRow(name: NameRead, row: boolean): void {
    if (row) this.rowTables.add(keyOf(name));
    else this.rowTables.delete(keyOf(name));
  }

  /** `ALTER TABLE <name> [ALTER TYPE] { ROW | COLUMN }` changes the kind of the table. */
  private converted(name: NameRead): void {
    const { code } = this;
    const k = up(code[name.next]) === 'ALTER' && up(code[name.next + 1]) === 'TYPE' ? name.next + 2 : name.next;
    if (up(code[k]) === 'ROW' || up(code[k]) === 'COLUMN') this.setRow(name, up(code[k]) === 'ROW');
  }

  /** The element list `(` `open` ... `)` `close` of a table. */
  private elements(open: number, close: number, kind: TableKind): void {
    const { code } = this;
    let first: string | undefined;
    const primary = (at: number, label: string): void => {
      if (first === undefined) first = label;
      else {
        const message = `This table already has a primary key: ${first}. A key of several columns is written once, as PRIMARY KEY (<column>, <column>).`;
        this.out.push(finding(message, code[at].start, code[at + 1].end));
      }
    };
    for (const [s, e] of splitTop(code, open + 1, close)) {
      if (s >= e) continue;
      if (code[s].type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(code[s]))) {
        const at = this.constraint(s, e, kind);
        if (at >= 0) primary(at, 'the PRIMARY KEY constraint');
        continue;
      }
      if (!isName(code[s])) continue;
      const from = typeEnd(code, s + 1, e);
      const key = findTop(code, from, e, 'PRIMARY');
      if (key >= 0 && up(code[key + 1]) === 'KEY') primary(key, `column '${code[s].type === 'qident' ? normalizeNamePart(code[s].text) : code[s].text}'`);
      const unique = findTop(code, from, e, 'UNIQUE');
      if (unique >= 0) this.unique(unique, kind);
    }
  }

  /**
   * The table constraint `[CONSTRAINT <name>] { PRIMARY KEY | UNIQUE } [<index type>] (<columns>)` at `s`, before `end`.
   * Returns the index of `PRIMARY` for a primary key, else `-1`.
   */
  private constraint(s: number, end: number, kind: TableKind): number {
    const { code } = this;
    const at = up(code[s]) === 'CONSTRAINT' ? s + 2 : s;
    const primary = up(code[at]) === 'PRIMARY' && up(code[at + 1]) === 'KEY';
    if (at >= end || (!primary && up(code[at]) !== 'UNIQUE')) return -1;
    let open = primary ? at + 2 : at + 1;
    while (isIndexType(code[open])) open++;
    if (code[open]?.text !== '(' || !keyList(code, open)) return -1;
    if (!primary) {
      this.unique(at, kind);
      this.columns(open, indexLimit(kind.row, this.platforms), 'This UNIQUE constraint', kind.row);
    } else this.columns(open, kind.row ? ROW_TABLE_COLUMNS : COLUMN_TABLE_COLUMNS, 'This primary key', kind.row);
    return primary ? at : -1;
  }

  private unique(at: number, { noUnique }: TableKind): void {
    if (noUnique) this.out.push(finding(`${noUnique} cannot have a UNIQUE constraint.`, this.code[at].start, this.code[at].end));
  }

  /** `[CREATE] [UNIQUE] [<index type>] INDEX <name> ON <table> (<columns>)` at its `INDEX`. */
  private index(k: number): void {
    const { code } = this;
    let i = k - 1;
    while (isIndexType(code[i]) || up(code[i]) === 'UNIQUE') i--;
    if (i >= 0 && code[i].text !== ';' && up(code[i]) !== 'CREATE') return;
    const name = readName(code, k + 1);
    const table = name && up(code[name.next]) === 'ON' ? readName(code, name.next + 1) : null;
    if (!table || code[table.next]?.text !== '(' || !keyList(code, table.next)) return;
    const row = this.isRow(table);
    this.columns(table.next, indexLimit(row, this.platforms), 'This index', row);
  }

  /** Reports the columns of the list at `open` past the first `limit`. */
  private columns(open: number, limit: number, what: string, row: boolean): void {
    const { code } = this;
    const close = closeOf(code, open);
    const items = splitTop(code, open + 1, close);
    if (close < code.length && items.length > limit) this.out.push(finding(tooMany(what, row, items.length, limit), code[items[limit][0]].start, code[close - 1].end));
  }
}

const tooMany = (what: string, row: boolean, columns: number, limit: number): string =>
  `${what}${row ? ' of a row table' : ''} has ${columns} columns. SAP HANA allows at most ${limit}.`;

/** The primary keys that later statements of a script give the table of `d` although it has one (§24.2 row 2). */
function keysAddedTwice(text: string, d: ScriptDefinition, unseen: readonly number[]): AnalyzerDiagnostic[] {
  let table = d.kind === 'table' && d.changes && !d.conditional ? scriptObject(text, d, { file: '', root: '', path: '', language: SCRIPT_LANGUAGE }) : undefined;
  const hiddenFrom = unseen.find((at) => at > d.start) ?? Infinity;
  const out: AnalyzerDiagnostic[] = [];
  for (const change of d.changes ?? []) {
    if (!table) break;
    if (change.kind === 'key' && change.primary) {
      if (change.start > hiddenFrom) break;
      const key = primaryKeyOf(table);
      if (key.length > 0) {
        const message = `${quoteNamePart(fullNameOf(table))} already has a primary key, (${key.map(quoteNamePart).join(', ')}), so this statement fails.`;
        out.push(finding(message, change.start, change.end, 'warning'));
        // the table stays as it is
        continue;
      }
    }
    table = applyTableChange(table, change) ?? undefined;
  }
  return out;
}

const ADDED_KEY = /\bADD\b[^;]*?\bPRIMARY\b/i;

/** Reports `HANA-LINT-423` in the SQL or SQLScript text `text`. `script`: its statements run in their order. */
export function checkTableLimits(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[], script = false): void {
  const limits = new TableLimits(sqlScriptSymbolsOf(text).tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment'), platforms);
  limits.check();
  if (script && ADDED_KEY.test(text)) {
    const { definitions, unseen } = readScript(text);
    for (const d of definitions) limits.out.push(...keysAddedTwice(text, d, unseen));
  }
  out.push(...limits.out.sort((a, b) => a.start - b.start));
}

/** Reports `HANA-LINT-423` for the keys and indexes of a Classic `.hdbtable` or `.hdbstructure`, with the limits of `[XSC]`. */
function checkClassicTable(text: string, out: AnalyzerDiagnostic[]): void {
  const { rowStore, primaryKey, indexes } = classicTable(text);
  const limit = rowStore ? ROW_TABLE_COLUMNS : COLUMN_TABLE_COLUMNS;
  const check = (columns: readonly { readonly start: number; readonly end: number }[], what: string): void => {
    if (columns.length > limit) out.push(finding(tooMany(what, rowStore, columns.length, limit), columns[limit].start, columns[columns.length - 1].end));
  };
  check(primaryKey, 'This primary key');
  for (const index of indexes) check(index, 'This index');
}

/** The findings of `HANA-LINT-423` in an HDI or Classic file that defines a table or an index; none for any other language. */
export function analyzeTableLimits(languageId: string, text: string, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  if (!TABLE_LANGUAGES.has(languageId) && languageId !== 'hdbindex') return out;
  if ((languageId === 'hdbtable' || languageId === 'hdbstructure') && isKeyValueArtifact(languageId, text)) checkClassicTable(text, out);
  else checkTableLimits(languageId === 'hdbmigrationtable' ? withoutMarkers(text) : text, platforms, out);
  return out.sort((a, b) => a.start - b.start);
}
