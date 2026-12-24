/**
 * `HANA-LINT-422`: a foreign key that SAP HANA rejects `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: another number of referencing
 * than referenced columns, referenced columns that are no key of the referenced table, and a foreign key without a
 * column list to a table without a primary key.
 *
 * Reads the `REFERENCES` of column and table constraints in `CREATE TABLE`, `ALTER TABLE` and headerless HDI artifacts.
 * The keys of the referenced table come from the text itself or from the workspace schema index; the rule reports
 * nothing about a table whose keys are not certain.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §23. Pure TypeScript on the token stream, no `vscode` import.
 */
import { isKeyValueArtifact } from '../formatter/detect';
import type { Token } from '../formatter/tokenizer';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { currentVersion, extractSchemaContent } from './schema-extract';
import { fullNameOf, normalizeNamePart, quoteNamePart, type IndexedObject, type TableKeys } from './schema-index';
import { closeOf, findTop, isName, readName, splitTop, typeEnd, up, type NameRead } from './schema-tokens';
import { calleesOf, type CalleeSource } from './sqlscript-callees';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { columnListAt, TABLE_LANGUAGES } from './table-definitions';
import type { AnalyzerDiagnostic, AnalyzerOptions, CodeFixSuggestion } from './types';

/** A text without this word declares no foreign key. */
const REFERENCES = /\bREFERENCES\b/i;

/** `( <column>, ... ) REFERENCES <table> [( <column>, ... )]`. */
interface ForeignKey {
  /** The number of referencing columns. */
  readonly columns: number;
  readonly table: NameRead;
  /** The names after the table; absent without a list. */
  readonly listed?: readonly Token[];
}

/** The names of the list that opens at `open`; `undefined` when an item is no plain name or the list has no `)`. */
function names(code: readonly Token[], open: number): Token[] | undefined {
  const close = closeOf(code, open);
  const items = splitTop(code, open + 1, close);
  if (close >= code.length || items.length === 0 || code[close - 1].text === ',') return undefined;
  return items.every(([a, b]) => b === a + 1 && isName(code[a])) ? items.map(([a]) => code[a]) : undefined;
}

/** The foreign key of `columns` columns whose `REFERENCES` is at `at`; `undefined` when it does not read in full. */
function foreignKeyAt(code: readonly Token[], at: number, columns: number): ForeignKey | undefined {
  const table = readName(code, at + 1);
  if (!table) return undefined;
  if (code[table.next]?.text !== '(') return { columns, table };
  const listed = names(code, table.next);
  return listed && { columns, table, listed };
}

/** Every foreign key of the text, in no certain order. */
function foreignKeys(code: readonly Token[]): ForeignKey[] {
  const out: (ForeignKey | undefined)[] = [];
  code.forEach((_, k) => {
    const word = up(code[k]);
    // `[CONSTRAINT <name>] FOREIGN KEY ( ... ) REFERENCES`, in an element list, `ALTER TABLE` or `.hdbconstraint`
    if (word === 'FOREIGN' && up(code[k + 1]) === 'KEY' && code[k + 2]?.text === '(') {
      const at = closeOf(code, k + 2) + 1;
      const columns = names(code, k + 2);
      if (columns && up(code[at]) === 'REFERENCES') out.push(foreignKeyAt(code, at, columns.length));
    }
    const open = word === 'TABLE' ? columnListAt(code, k) : -1;
    if (open < 0) return;
    // `<column> <type> ... REFERENCES`
    for (const [s, e] of splitTop(code, open + 1, closeOf(code, open))) {
      if (!isName(code[s]) || (code[s].type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(code[s])))) continue;
      const at = findTop(code, typeEnd(code, s + 1, e), e, 'REFERENCES');
      if (at > s) out.push(foreignKeyAt(code, at, 1));
    }
  });
  return out.filter((f) => f !== undefined);
}

const listOf = (columns: readonly string[]): string => `(${columns.map(quoteNamePart).join(', ')})`;
const count = (n: number): string => `${n} column${n === 1 ? '' : 's'}`;
/** The guides do not say whether the order of the columns counts, so that two orders are one key (§23.1). */
const sameColumns = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && [...a].sort().join('\0') === [...b].sort().join('\0');

/** What is wrong with `key`, whose referenced table has `keys`; `undefined` when nothing is, or it is not certain. */
function check(code: readonly Token[], { columns, table, listed }: ForeignKey, keysOf: (table: NameRead) => TableKeys | undefined): AnalyzerDiagnostic | undefined {
  const nameToken = { start: table.start, end: table.end };
  const list = listed && { start: listed[0].start, end: listed[listed.length - 1].end };
  const finding = (message: string, at = list ?? nameToken, fixes: readonly CodeFixSuggestion[] = []): AnalyzerDiagnostic => ({
    ruleId: 'HANA-LINT-422',
    category: 'lint',
    severity: 'error',
    message,
    ...at,
    fixes,
  });
  // 367, from the text alone
  if (listed && listed.length !== columns) {
    return finding(`This foreign key has ${count(columns)}, but references ${listed.length}. Each column needs one referenced column.`);
  }
  const keys = keysOf(table);
  if (!keys) return undefined;
  const shown = quoteNamePart(table.full);
  /** Other keys that a foreign key of one column may reference; which column pairs with which is not certain for more. */
  const fixes = (write: (list: string) => CodeFixSuggestion['edits']): CodeFixSuggestion[] =>
    columns !== 1 ? [] : [...new Set(keys.all.filter((k) => k.length === 1).map(listOf))].map((k) => ({ title: `Reference ${shown} ${k}`, kind: 'quickfix', edits: write(k) }));
  if (!listed) {
    if (!keys.primary) {
      const end = code[table.next - 1].end;
      return finding(`${shown} has no primary key, which a foreign key without referenced columns needs.`, nameToken, fixes((k) => [{ start: end, end, newText: ` ${k}` }]));
    }
    if (keys.primary.length === columns) return undefined;
    return finding(`This foreign key has ${count(columns)}, but the primary key of ${shown} has ${keys.primary.length}: ${listOf(keys.primary)}.`);
  }
  const wanted = listed.map((t) => normalizeNamePart(t.text));
  if (keys.all.some((k) => sameColumns(k, wanted))) return undefined;
  const missing = listed.find((_, i) => !keys.columns.includes(wanted[i]));
  const replace = fixes((k) => [{ ...list!, newText: k.slice(1, -1) }]);
  if (missing) return finding(`${shown} has no column ${quoteNamePart(normalizeNamePart(missing.text))}.`, { start: missing.start, end: missing.end }, replace);
  const has = keys.all.length > 0 ? `Its keys: ${[...new Set(keys.all.map(listOf))].join(', ')}.` : 'It has neither.';
  return finding(`${listOf(wanted)} is no primary key or unique key of ${shown}, so a foreign key cannot reference it. ${has}`, list, replace);
}

/** Reports `HANA-LINT-422` in the SQL text `text`. `own`: the table that an HDI artifact defines, and its keys. */
export function checkForeignKeys(text: string, out: AnalyzerDiagnostic[], source?: CalleeSource, own?: () => OwnTable | undefined): void {
  if (!REFERENCES.test(text)) return;
  const symbols = sqlScriptSymbolsOf(text);
  const code = symbols.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const { types } = calleesOf(symbols, source);
  const found = foreignKeys(code).flatMap((key) => {
    const finding = check(code, key, (table) => {
      const self = own?.();
      if (self && self.name === table.full) return self.schema === (table.schema ?? null) ? self.keys : undefined;
      return types.tableKeys({ name: table.full, ...(table.schema !== undefined ? { schema: table.schema } : {}) });
    });
    return finding ? [finding] : [];
  });
  out.push(...found.sort((a, b) => a.start - b.start));
}

/** The table that an artifact defines. */
interface OwnTable {
  /** `<namespace>::<name>`. */
  readonly name: string;
  readonly schema: string | null;
  readonly keys?: TableKeys;
}

/** The table of the artifact `text`, with the unique indexes that other files of `source` give it. */
function ownTable(languageId: string, text: string, source: CalleeSource | undefined): OwnTable | undefined {
  const table: IndexedObject | undefined = extractSchemaContent({ text, languageId, file: '', path: '' }).objects[0];
  if (!table) return undefined;
  const name = fullNameOf(table);
  const head = { name, schema: table.schema };
  // an `.hdbindex` that is not read may hold a key
  if (!table.columns || table.columnsComplete === false || !source?.index.complete) return head;
  const primary = table.primaryKey ?? table.columns.filter((c) => c.key).map((c) => c.name);
  const indexed = source.index.lookup({ name }).find((o) => o.file === source.file);
  const all = [...(primary.length > 0 ? [primary] : []), ...(table.uniqueKeys ?? []), ...(indexed ? source.index.uniqueKeys(indexed) : [])];
  return { ...head, keys: { columns: table.columns.map((c) => c.name), ...(primary.length > 0 ? { primary } : {}), all } };
}

/** The findings of `HANA-LINT-422` in an HDI file that defines a table or a constraint; none for any other language. */
export function analyzeForeignKeys(languageId: string, text: string, options: Partial<AnalyzerOptions> | undefined): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  if ((!TABLE_LANGUAGES.has(languageId) && languageId !== 'hdbconstraint') || !REFERENCES.test(text) || isKeyValueArtifact(languageId, text)) return out;
  const { schemaIndex: index, schemaIndexFile: file } = options ?? {};
  const source = index ? { index, ...(file !== undefined ? { file } : {}) } : undefined;
  let own: { readonly table: OwnTable | undefined } | undefined;
  // the steps of a migration work on earlier versions of the tables
  checkForeignKeys(languageId === 'hdbmigrationtable' ? currentVersion(text) : text, out, source, () => (own ??= { table: ownTable(languageId, text, source) }).table);
  return out;
}
