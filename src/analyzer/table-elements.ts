/**
 * Reads the element list of a table or table type, `( <column> <type> ..., <constraint>, ... )`
 * (docs/specs/diagnostics/workspace-index.md §2.1, §2.8). Pure TypeScript, no VS Code dependency.
 */
import type { Token } from '../formatter/tokenizer';
import { indexFrom } from '../formatter/token-search';
import { TABLE_CONSTRAINT_STARTERS } from './keyword-sets';
import { normalizeNamePart, type IndexedColumn, type IndexedRelation } from './schema-index';
import { commentAt, commentField } from './schema-comments';
import { columnForeignKey, constraintForeignKey } from './schema-relations';
import { closeOf, findTop, isName, splitTop, tokText, typeEnd, up } from './schema-tokens';

/** The index of the first `(` of `[from, to)`, or `-1`. */
function openIn(code: readonly Token[], from: number, to: number): number {
  const open = indexFrom(code, from, (t) => t.text === '(');
  return open < to ? open : -1;
}

/** `PRIMARY KEY` (and `NOT NULL`) at depth 0 in `[a, b)`. */
function constraintFlags(code: readonly Token[], a: number, b: number): { key: boolean; notNull: boolean } {
  const pk = findTop(code, a, b, 'PRIMARY');
  const key = pk >= 0 && up(code[pk + 1]) === 'KEY';
  const not = findTop(code, a, b, 'NOT');
  return { key, notNull: key || (not >= 0 && up(code[not + 1]) === 'NULL') };
}

/** The names of the column list `(` `open` ... `)` of a key, which may have `ASC` or `DESC`; `null` when an item is no name. */
export function keyList(code: readonly Token[], open: number): string[] | null {
  const items = splitTop(code, open + 1, closeOf(code, open));
  const isColumn = ([a, b]: readonly [number, number]): boolean => isName(code[a]) && (b - a === 1 || (b - a === 2 && /^(?:ASC|DESC)$/.test(up(code[a + 1]))));
  return items.length > 0 && items.every(isColumn) ? items.map(([a]) => normalizeNamePart(code[a].text)) : null;
}

export interface ElementList {
  readonly columns: IndexedColumn[];
  /** The columns of the `PRIMARY KEY` constraint of the list, in its order. */
  readonly primaryKey?: readonly string[];
  /** The columns of each `UNIQUE` constraint, of a column or of the list. */
  readonly uniqueKeys: readonly (readonly string[])[];
  readonly foreignKeys: readonly IndexedRelation[];
}

/** The columns of a table element list `( ... )` (§2.1). */
export const elementColumns = (code: readonly Token[], open: number, close: number): IndexedColumn[] => elementList(code, open, close).columns;

/** The columns, the key and the foreign keys of a table element list `( ... )` (§2.1, §2.8). */
export function elementList(code: readonly Token[], open: number, close: number): ElementList {
  const columns: { col: IndexedColumn; key: boolean; notNull: boolean }[] = [];
  const keys = new Set<string>();
  const uniqueKeys: (readonly string[])[] = [];
  const foreignKeys: IndexedRelation[] = [];
  for (const [s, e] of splitTop(code, open + 1, close)) {
    if (s >= e) continue;
    if (code[s].type === 'word' && TABLE_CONSTRAINT_STARTERS.has(up(code[s]))) {
      const fk = constraintForeignKey(code, s, e);
      if (fk) foreignKeys.push(fk);
      const unique = findTop(code, s, e, 'UNIQUE');
      const uniqueOpen = unique >= 0 ? openIn(code, unique + 1, e) : -1;
      const uniqueKey = uniqueOpen >= 0 ? keyList(code, uniqueOpen) : null;
      if (uniqueKey) uniqueKeys.push(uniqueKey);
      const pk = findTop(code, s, e, 'PRIMARY');
      if (pk >= 0 && up(code[pk + 1]) === 'KEY') {
        const listOpen = openIn(code, pk + 2, e);
        if (listOpen > 0) {
          for (const [a, b] of splitTop(code, listOpen + 1, closeOf(code, listOpen))) {
            if (isName(code[a]) && b > a) keys.add(normalizeNamePart(code[a].text));
          }
        }
      }
      continue;
    }
    if (!isName(code[s])) continue;
    const te = typeEnd(code, s + 1, e);
    const flags = constraintFlags(code, te, e);
    const name = normalizeNamePart(code[s].text);
    const hidden = findTop(code, te, e, 'HIDDEN');
    // `<name> AS <expression>` has no type, so `AS` may stand where the type does
    const generated = findTop(code, s + 1, e, 'GENERATED') >= 0 || findTop(code, s + 1, e, 'AS') >= 0;
    const fk = columnForeignKey(code, te, e, name);
    if (fk) foreignKeys.push(fk);
    if (findTop(code, te, e, 'UNIQUE') >= 0) uniqueKeys.push([name]);
    columns.push({
      col: {
        name,
        type: tokText(code, s + 1, te),
        key: false,
        notNull: false,
        ...(hidden >= 0 && up(code[hidden - 1]) !== 'NOT' ? { hidden: true as const } : {}),
        ...(generated ? { generated: true as const } : {}),
        ...commentField(commentAt(code, s + 1, e, name)),
        nameStart: code[s].start,
        nameEnd: code[s].end,
      },
      ...flags,
    });
  }
  return {
    columns: columns.map(({ col, key, notNull }) => {
      const isKey = key || keys.has(col.name);
      return { ...col, key: isKey, notNull: notNull || isKey };
    }),
    ...(keys.size > 0 ? { primaryKey: [...keys] } : {}),
    uniqueKeys,
    foreignKeys,
  };
}

/** `WITH SCHEMA FLEXIBILITY` in `[a, b)`, after the element list: an insert may add columns to the table. */
export function isFlexible(code: readonly Token[], a: number, b: number): boolean {
  const at = findTop(code, a, b, 'FLEXIBILITY');
  return at >= 0 && up(code[at - 1]) === 'SCHEMA' && up(code[at - 2]) === 'WITH';
}
