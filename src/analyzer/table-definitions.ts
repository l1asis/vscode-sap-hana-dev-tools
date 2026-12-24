/**
 * Readers of the definitions of tables and table types that several rules share: the column lists of SQL and HDI
 * definitions, the heads of view definitions and the columns of a Classic key-value file
 * (docs/specs/diagnostics/type-rules.md §18.2, §19.2, §21.2). Pure TypeScript on the token stream, no `vscode` import.
 */
import { kvTokenize, type KvToken } from '../formatter/classic-kv';
import { splitMigrationTable } from '../formatter/migration-table';
import type { Token } from '../formatter/tokenizer';
import { indexFrom } from '../formatter/token-search';
import { VALID_DDL_MODIFIERS } from './keyword-sets';
import { closeOf, findTop, isName, readName, splitTop, up } from './schema-tokens';

/** Words between `CREATE` and `TABLE`. `VIRTUAL` is none: the columns of a virtual table come from the remote source. */
const isTableModifier = (word: string): boolean => word === 'COLUMN' || word === 'ROW' || VALID_DDL_MODIFIERS.has(word);

/** Whether the statement that has `TABLE` or `TYPE` at `k` starts with `CREATE`, or with its noun as HDI writes it. */
export function isDefinition(code: readonly Token[], k: number): boolean {
  let i = k - 1;
  while (i >= 0 && isTableModifier(up(code[i]))) i--;
  return i < 0 || code[i].text === ';' || up(code[i]) === 'CREATE';
}

/** The `(` of the column list of the table or table type that the word at `k` defines or changes; `-1` without one. */
export function columnListAt(code: readonly Token[], k: number): number {
  const noun = up(code[k]);
  if (noun !== 'TABLE' && noun !== 'TYPE') return -1;
  const altered = noun === 'TABLE' && up(code[k - 1]) === 'ALTER';
  if (!altered && !isDefinition(code, k)) return -1;
  const name = readName(code, up(code[k + 1]) === 'IF' && up(code[k + 2]) === 'NOT' ? k + 4 : k + 1);
  if (!name) return -1;
  let open = name.next;
  if (altered) {
    if (!/^(?:ADD|ALTER)$/.test(up(code[open]))) return -1;
    open++;
  } else if (noun === 'TYPE') {
    if (up(code[open]) !== 'AS' || up(code[open + 1]) !== 'TABLE') return -1;
    open += 2;
  }
  return code[open]?.text === '(' ? open : -1;
}

/** The head of a view definition. */
export interface ViewDefinition {
  /** The names of its column list; absent without one. */
  readonly columns?: readonly Token[];
  /** The index of the first token of its query. */
  readonly query: number;
  /** The index of the `;` that ends the statement, or the end of the text. */
  readonly end: number;
}

/** The definition that has `VIEW` at `k`: `CREATE VIEW`, `ALTER VIEW` or `VIEW` as HDI writes it. */
export function viewDefinitionAt(code: readonly Token[], k: number): ViewDefinition | undefined {
  if (up(code[k]) !== 'VIEW') return undefined;
  let i = k - 1;
  while (/^(?:COLUMN|PROJECTION|OR|REPLACE)$/.test(up(code[i]))) i--;
  if (i >= 0 && code[i].text !== ';' && up(code[i]) !== 'CREATE' && up(code[i]) !== 'ALTER') return undefined;
  const name = readName(code, up(code[k + 1]) === 'IF' && up(code[k + 2]) === 'NOT' ? k + 4 : k + 1);
  if (!name) return undefined;
  const semi = indexFrom(code, name.next, (t) => t.text === ';');
  const end = semi >= 0 ? semi : code.length;
  let j = name.next;
  if (up(code[j]) === 'COMMENT') j += 2;
  let columns: Token[] | undefined;
  if (code[j]?.text === '(') {
    const items = splitTop(code, j + 1, closeOf(code, j));
    // `(IN p INTEGER)`: the parameters of a parameterized view
    if (items.length > 0 && items.every(([s, e]) => isName(code[s]) && (e - s === 1 || up(code[s + 1]) === 'COMMENT'))) columns = items.map(([s]) => code[s]);
  }
  const as = findTop(code, j, end, 'AS');
  return as < 0 ? undefined : { ...(columns ? { columns } : {}), query: as + 1, end };
}

/** A `.hdbmigrationtable` with white space in place of its marker lines, at the same offsets. */
export function withoutMarkers(text: string): string {
  let out = '';
  for (const s of splitMigrationTable(text)) out += ' '.repeat(s.bodyStart - out.length) + text.slice(s.bodyStart, s.bodyEnd);
  return out + ' '.repeat(text.length - out.length);
}

/** The `<key> = <value>;` fields of each `{ ... }` of the array `table.columns`, by lower-case key. */
export function classicColumns(text: string): Map<string, KvToken>[] {
  const toks = kvTokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const is = (k: number, word: string): boolean => toks[k]?.text.toLowerCase() === word;
  const at = toks.findIndex((_, k) => is(k, 'table') && is(k + 1, '.') && is(k + 2, 'columns') && is(k + 3, '=') && is(k + 4, '['));
  if (at < 0) return [];
  const columns: Map<string, KvToken>[] = [];
  let depth = 0;
  for (let k = at + 4; k < toks.length; k++) {
    const t = toks[k];
    if (t.text === '[' || t.text === '{') {
      depth++;
      if (t.text === '{' && depth === 2) columns.push(new Map());
    } else if (t.text === ']' || t.text === '}') {
      if (--depth === 0) break;
    } else if (depth === 2 && columns.length > 0 && t.type === 'ident' && is(k + 1, '=') && toks[k + 2]) {
      columns[columns.length - 1].set(t.text.toLowerCase(), toks[k + 2]);
    }
  }
  return columns;
}

/** Languages that define a table or table type and that the SQLScript analyzer does not read. */
export const TABLE_LANGUAGES: ReadonlySet<string> = new Set(['hdbtable', 'hdbstructure', 'hdbtabletype', 'hdbdropcreatetable', 'hdbmigrationtable']);
