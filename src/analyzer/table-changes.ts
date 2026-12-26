/**
 * The statements of a script that change a table it creates `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: `ALTER TABLE` with a
 * column list or a key, `RENAME COLUMN` and `RENAME TABLE`. The workspace index applies them to the tables of a script,
 * and the type model to the tables that the analyzed text creates, so that both read a script alike.
 *
 * Spec: docs/specs/diagnostics/workspace-index.md §2.10 (changes in one script), type-rules.md §6.4 (changes of a table).
 * Pure TypeScript, no VS Code dependency.
 */
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { indexFrom } from '../formatter/token-search';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { commentAt, commentField, withComment } from './schema-comments';
import { normalizeNamePart, splitFullName, type IndexedColumn, type IndexedObject, type IndexedRelation } from './schema-index';
import { closeOf, findTop, isName, readName, splitTop, typeEnd, up, type NameRead } from './schema-tokens';
import { elementList, keyList } from './table-elements';

/** What one statement does to a table. Offsets are those of the text the statement was read from; of a key, those of `PRIMARY KEY` or `UNIQUE`. */
export type TableChange =
  | { readonly kind: 'add'; readonly columns: readonly IndexedColumn[]; readonly primaryKey?: readonly string[]; readonly relations: readonly IndexedRelation[] }
  /** `comments`: the columns of which only the comment changes. */
  | { readonly kind: 'alter'; readonly columns: readonly IndexedColumn[]; readonly comments: readonly Pick<IndexedColumn, 'name' | 'comment'>[] }
  | { readonly kind: 'drop'; readonly names: readonly string[] }
  | { readonly kind: 'key'; readonly primary: boolean; readonly columns: readonly string[]; readonly start: number; readonly end: number }
  | { readonly kind: 'dropPrimaryKey' }
  | { readonly kind: 'renameColumn'; readonly from: string; readonly to: string; readonly nameStart: number; readonly nameEnd: number }
  | { readonly kind: 'renameTable'; readonly to: NameRead };

/** An `ALTER TABLE` or `RENAME` statement that changes the columns, keys or name of a table. */
export interface TableStatement {
  /** The table as the statement writes it: `full` is `<namespace>::<name>`, `schema` the written one. */
  readonly table: NameRead;
  /** What it does; `null` when it changes the table in a way that is not read in full. */
  readonly change: TableChange | null;
}

/** The index types that may stand between `PRIMARY KEY` or `UNIQUE` and the column list. */
const INDEX_TYPE = /^(?:BTREE|CPBTREE|INVERTED|HASH|VALUE|INDIVIDUAL)$/;
export const isIndexType = (t: Token | undefined): boolean => INDEX_TYPE.test(up(t));

/** Whether `[a, b)` holds nothing but `ONLINE [PREFERRED]` and the closing `;`. */
function onlyOnline(code: readonly Token[], a: number, b: number): boolean {
  let i = a;
  if (up(code[i]) === 'ONLINE') i += up(code[i + 1]) === 'PREFERRED' ? 2 : 1;
  return i >= b || (code[i].text === ';' && i + 1 >= b);
}

/** Whether the item `[a, b)` of a column list starts with a column name and a type: `<name> <type> ...`. */
function isColumnItem(code: readonly Token[], a: number, b: number): boolean {
  const first = code[a];
  if (a >= b || !isName(first)) return false;
  if (first.type === 'word' && (TABLE_CONSTRAINT_STARTERS.has(up(first)) || RESERVED.has(up(first)))) return false;
  return typeEnd(code, a + 1, b) > a + 1;
}

/** The names of a list `( <name>, ... )` at `open`, each a plain name once; `null` otherwise. */
function nameList(code: readonly Token[], open: number, close: number): string[] | null {
  const items = splitTop(code, open + 1, close);
  if (items.length === 0 || !items.every(([a, b]) => b === a + 1 && isName(code[a]))) return null;
  const names = items.map(([a]) => normalizeNamePart(code[a].text));
  return new Set(names).size === names.length ? names : null;
}

/** `ADD`, `ALTER` or `DROP` with a column list at `open`, the statement ending before `end`. */
function columnClause(code: readonly Token[], action: string, open: number, end: number): TableChange | null {
  const close = closeOf(code, open);
  if (close >= end || !onlyOnline(code, close + 1, end)) return null;
  if (action === 'DROP') {
    const names = nameList(code, open, close);
    return names && { kind: 'drop', names };
  }
  const items = splitTop(code, open + 1, close);
  const names = new Set<string>();
  const kept: [number, number][] = [];
  const comments: Pick<IndexedColumn, 'name' | 'comment'>[] = [];
  for (const [a, b] of items) {
    const name = isName(code[a]) ? normalizeNamePart(code[a].text) : '';
    if (names.has(name)) return null;
    names.add(name);
    // `<column> ALTER <load unit>` keeps the column as it is
    if (action === 'ALTER' && b > a + 1 && up(code[a + 1]) === 'ALTER' && name !== '') continue;
    if (action === 'ALTER' && b === a + 3 && up(code[a + 1]) === 'COMMENT' && code[a + 2].type === 'string' && name !== '') {
      comments.push({ name, ...commentField(commentAt(code, a + 1, b, name)) });
      continue;
    }
    if (!isColumnItem(code, a, b)) return null;
    kept.push([a, b]);
  }
  if (items.length === 0) return null;
  const columns: IndexedColumn[] = [];
  const relations: IndexedRelation[] = [];
  let primaryKey: readonly string[] | undefined;
  for (const [a, b] of kept) {
    // each item alone, as the element list `( <item> )` of a table
    const list = elementList(code, a - 1, b);
    if (list.columns.length !== 1 || list.uniqueKeys.length > 0) return null;
    const key = list.primaryKey ?? list.columns.filter((c) => c.key).map((c) => c.name);
    if (action === 'ALTER' && (key.length > 0 || list.foreignKeys.length > 0)) return null;
    if (key.length > 0) {
      if (primaryKey) return null;
      primaryKey = key;
    }
    columns.push(list.columns[0]);
    relations.push(...list.foreignKeys);
  }
  return action === 'ADD' ? { kind: 'add', columns, ...(primaryKey ? { primaryKey } : {}), relations } : { kind: 'alter', columns, comments };
}

/**
 * `ADD [CONSTRAINT <n>] { PRIMARY KEY | UNIQUE } [<index type>] (<columns>)` from `at`; `undefined` for any other
 * constraint, and for one whose column list is not plain names: the index reads no such key.
 */
function keyClause(code: readonly Token[], at: number, end: number): TableChange | undefined {
  let i = at;
  if (up(code[i]) === 'CONSTRAINT') i += 2;
  const primary = up(code[i]) === 'PRIMARY' && up(code[i + 1]) === 'KEY';
  if (!primary && up(code[i]) !== 'UNIQUE') return undefined;
  const { start } = code[i];
  i += primary ? 2 : 1;
  const { end: wordsEnd } = code[i - 1];
  while (INDEX_TYPE.test(up(code[i]))) i++;
  if (code[i]?.text !== '(') return undefined;
  const close = closeOf(code, i);
  const columns = close < end ? keyList(code, i) : null;
  if (!columns || new Set(columns).size !== columns.length || !onlyOnline(code, close + 1, end)) return undefined;
  return { kind: 'key', primary, columns, start, end: wordsEnd };
}

/**
 * What the statement `[k, end)` does to a table: an `ALTER TABLE` with `ADD`, `ALTER` or `DROP`, `RENAME COLUMN` or
 * `RENAME TABLE`. `undefined` for any other statement and for one that changes no column, key or name.
 */
export function tableStatement(code: readonly Token[], k: number, end: number): TableStatement | undefined {
  const verb = up(code[k]);
  if (verb === 'RENAME' && up(code[k + 1]) === 'COLUMN') {
    // `RENAME COLUMN [<schema>.]<table>.<column> TO <name>`
    const to = findTop(code, k, end, 'TO');
    const parts: Token[] = [];
    for (let i = k + 2; i < to; i += 2) {
      if (!isName(code[i]) || (i + 1 < to && code[i + 1].text !== '.')) return undefined;
      parts.push(code[i]);
    }
    if (parts.length < 2 || parts.length > 3) return undefined;
    const tableToken = parts[parts.length - 2];
    const table: NameRead = {
      ...(parts.length === 3 ? { schema: normalizeNamePart(parts[0].text) } : {}),
      full: normalizeNamePart(tableToken.text),
      start: tableToken.start,
      end: tableToken.end,
      next: to,
    };
    const target = code[to + 1];
    const read = isName(target) && onlyOnline(code, to + 2, end);
    return {
      table,
      change: read ? { kind: 'renameColumn', from: normalizeNamePart(parts[parts.length - 1].text), to: normalizeNamePart(target.text), nameStart: target.start, nameEnd: target.end } : null,
    };
  }
  if (verb === 'RENAME' && up(code[k + 1]) === 'TABLE') {
    const table = readName(code, k + 2);
    if (!table) return undefined;
    const to = up(code[table.next]) === 'TO' ? readName(code, table.next + 1) : null;
    return { table, change: to && onlyOnline(code, to.next, end) ? { kind: 'renameTable', to } : null };
  }
  if (verb !== 'ALTER' || up(code[k + 1]) !== 'TABLE') return undefined;
  const table = readName(code, k + 2);
  if (!table) return undefined;
  const action = up(code[table.next]);
  // `ENABLE SCHEMA FLEXIBILITY`: an insert, update, upsert or replace may add columns to the table
  if (action === 'ENABLE' && up(code[table.next + 1]) === 'SCHEMA') return { table, change: null };
  if (!/^(?:ADD|ALTER|DROP)$/.test(action)) return undefined;
  const at = table.next + 1;
  if (code[at]?.text === '(') return { table, change: columnClause(code, action, at, end) };
  if (action === 'ADD') {
    if (!TABLE_CONSTRAINT_STARTERS.has(up(code[at]))) return { table, change: null };
    const key = keyClause(code, at, end);
    return key && { table, change: key };
  }
  if (action === 'DROP' && up(code[at]) === 'PRIMARY' && up(code[at + 1]) === 'KEY') {
    return { table, change: onlyOnline(code, at + 2, end) ? { kind: 'dropPrimaryKey' } : null };
  }
  return { table, change: null };
}

/** A statement that gives a table a key. */
export interface KeyStatement {
  /** The table, normalized, with its namespace. */
  readonly table: string;
  /** Whether {@link tableStatement} reads the key, so that a table of the same script gets it. */
  readonly read: boolean;
}

/** The statements of `code`, at any level, that add a primary key, a unique constraint or a unique index to a table. */
export function keyStatements(code: readonly Token[]): KeyStatement[] {
  const out: KeyStatement[] = [];
  code.forEach((_, k) => {
    const word = up(code[k]);
    if (word === 'ALTER' && up(code[k + 1]) === 'TABLE') {
      const table = readName(code, k + 2);
      if (!table || up(code[table.next]) !== 'ADD') return;
      const at = up(code[table.next + 1]) === 'CONSTRAINT' ? table.next + 3 : table.next + 1;
      if (!/^(?:PRIMARY|UNIQUE)$/.test(up(code[at]))) return;
      const semi = indexFrom(code, at + 1, (t) => t.text === ';');
      out.push({ table: table.full, read: tableStatement(code, k, semi < 0 ? code.length : semi + 1) !== undefined });
    } else if (word === 'UNIQUE') {
      // `UNIQUE [BTREE | CPBTREE | INVERTED { HASH | VALUE | INDIVIDUAL }] INDEX <name> ON <table>`
      let i = k + 1;
      while (INDEX_TYPE.test(up(code[i]))) i++;
      const index = up(code[i]) === 'INDEX' ? readName(code, i + 1) : null;
      const table = index && up(code[index.next]) === 'ON' ? readName(code, index.next + 1) : null;
      if (table) out.push({ table: table.full, read: false });
    }
  });
  return out;
}

/** The columns of the primary key of `o`, from its key constraint or its key columns. */
export const primaryKeyOf = (o: IndexedObject): readonly string[] => o.primaryKey ?? (o.columns ?? []).filter((c) => c.key).map((c) => c.name);

/** Whether a relation of `o` other than a foreign key may name the column `name` in a condition. */
const hasAssociation = (o: IndexedObject): boolean => (o.relations ?? []).some((r) => r.kind !== 'foreign-key' && r.kind !== 'view-source');

/**
 * The table `o` after `change`, or `null` when the change does not fit it: a column that it has or lacks, a second
 * primary key, a dropped column of a key, a table without a column list (§2.10).
 */
export function applyTableChange(o: IndexedObject, change: TableChange): IndexedObject | null {
  if (o.kind !== 'table') return null;
  if (change.kind === 'renameTable') {
    // the text's own objects keep the full name as their name (text-objects.ts)
    const { namespace, name } = o.namespace === null ? { namespace: null, name: change.to.full } : splitFullName(change.to.full);
    return { ...o, namespace, name, schema: change.to.schema ?? o.schema, nameStart: change.to.start, nameEnd: change.to.end };
  }
  const columns = o.columns;
  if (!columns || columns.length === 0) return null;
  const has = (name: string): boolean => columns.some((c) => c.name === name);
  const primary = primaryKeyOf(o);
  const unique = o.uniqueKeys ?? [];
  const inKey = (name: string): boolean => primary.includes(name) || unique.some((k) => k.includes(name));
  const keyed = (list: readonly IndexedColumn[], key: readonly string[] | undefined): Partial<IndexedObject> & { columns: IndexedColumn[] } => ({
    columns: list.map((c) => {
      const isKey = key?.includes(c.name) === true;
      return { ...c, key: isKey, notNull: c.notNull || isKey };
    }),
    ...(key && key.length > 0 ? { primaryKey: key } : {}),
  });
  const { primaryKey: _, ...rest } = o;
  switch (change.kind) {
    case 'add': {
      if (change.columns.some((c) => has(c.name))) return null;
      if (change.primaryKey && primary.length > 0) return null;
      const key = change.primaryKey ?? (primary.length > 0 ? primary : undefined);
      const relations = [...(o.relations ?? []), ...change.relations];
      return { ...rest, ...keyed([...columns, ...change.columns], key), ...(relations.length > 0 ? { relations } : {}) };
    }
    case 'alter': {
      if (![...change.columns, ...change.comments].every((c) => has(c.name))) return null;
      const next = columns.map((c) => {
        const commented = change.comments.find((x) => x.name === c.name);
        if (commented) return withComment(c, commented.comment);
        const altered = change.columns.find((a) => a.name === c.name);
        if (!altered) return c;
        const { hidden: _h, ...kept } = c;
        return { ...kept, type: altered.type, notNull: altered.notNull, ...(altered.hidden ? { hidden: true as const } : {}), ...(altered.generated ? { generated: true as const } : {}), ...commentField(altered.comment ?? c.comment) };
      });
      return { ...rest, ...keyed(next, primary.length > 0 ? primary : undefined) };
    }
    case 'drop': {
      if (!change.names.every(has) || change.names.length >= columns.length) return null;
      if (change.names.some((n) => inKey(n) || (o.relations ?? []).some((r) => r.sourceColumns?.includes(n))) || hasAssociation(o)) return null;
      return { ...rest, ...keyed(columns.filter((c) => !change.names.includes(c.name)), primary.length > 0 ? primary : undefined) };
    }
    case 'key': {
      if (!change.columns.every(has)) return null;
      if (!change.primary) return { ...o, uniqueKeys: [...unique, change.columns] };
      if (primary.length > 0) return null;
      return { ...rest, ...keyed(columns, change.columns) };
    }
    case 'dropPrimaryKey':
      if (primary.length === 0) return null;
      // whether they stay `NOT NULL` is not known
      return { ...rest, ...keyed(columns.map((c) => (primary.includes(c.name) ? { ...c, notNull: false } : c)), undefined) };
    case 'renameColumn': {
      const { from, to } = change;
      if (!has(from) || (has(to) && to !== from) || hasAssociation(o)) return null;
      const rename = (n: string): string => (n === from ? to : n);
      const next = columns.map((c) => (c.name === from ? { ...c, name: to, nameStart: change.nameStart, nameEnd: change.nameEnd } : c));
      const relations = o.relations?.map((r) => (r.sourceColumns ? { ...r, sourceColumns: r.sourceColumns.map(rename) } : r));
      return {
        ...rest,
        ...keyed(next, primary.length > 0 ? primary.map(rename) : undefined),
        ...(o.uniqueKeys ? { uniqueKeys: o.uniqueKeys.map((k) => k.map(rename)) } : {}),
        ...(relations ? { relations } : {}),
      };
    }
  }
}
