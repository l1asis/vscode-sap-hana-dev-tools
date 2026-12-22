/**
 * The conditions of a join that the foreign keys and associations of the workspace schema index declare, for completion
 * after `ON` and `JOIN` (docs/specs/diagnostics/workspace-index.md §6.8). A condition that is not certain is left out.
 * Pure TypeScript, no VS Code dependency.
 */
import { isClauseWordColumn } from '../analyzer/clause-columns';
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import { DDL_KEYWORDS, EXPR_CLAUSE_TERMINATORS, JOIN_STARTERS, OPERAND_END_WORDS } from '../analyzer/keyword-sets';
import type { QuerySource } from '../analyzer/query-columns';
import { endsFrom, fromSources } from '../analyzer/query-shape';
import { quoteNamePart, type IndexedObject, type RelationKind, type ResolvedRelation, type SchemaIndex } from '../analyzer/schema-index';
import { up } from '../analyzer/schema-tokens';
import type { Token } from '../formatter/tokenizer';
import { columnPlaceAt } from './column-scope';

/** A table that a condition names. */
export interface JoinTable {
  /** What a qualifier calls it, as the query writes it. */
  readonly written: string;
  /** The objects it stands for (§6.8 several matches). */
  readonly objects: readonly IndexedObject[];
}

/** The join whose condition or right operand the cursor is at. */
export interface JoinPlace {
  readonly word: 'ON' | 'JOIN';
  readonly left: readonly JoinTable[];
  /** Empty after `JOIN`. */
  readonly right: readonly JoinTable[];
  /** The names that the query gives a table already, and those of its `WITH` queries; normalized. */
  readonly taken: ReadonlySet<string>;
}

export interface JoinCondition {
  /** `c.ID = o.CUSTOMER_ID AND ...` */
  readonly text: string;
  /** The table and column names in it, as written. */
  readonly names: readonly string[];
  /** The relations that declare it, the strongest first. */
  readonly relations: readonly ResolvedRelation[];
}

// ---- the join around a position ------------------------------------------------------------------------------------

/** `CROSS JOIN` and `NATURAL JOIN` have no `ON`. */
const takesNoCondition = (code: readonly Token[], join: number): boolean => /^(?:CROSS|NATURAL)$/.test(up(code[join - 1]));

/**
 * The last `JOIN` before the token `from` on its parenthesis level that has no `ON` yet; `open` is `false` when there is
 * none, and `at` the token before the joined table then: `FROM`, a `,`, a `(` or `-1`.
 */
function openJoin(code: readonly Token[], from: number): { readonly at: number; readonly open: boolean } {
  let depth = 0;
  /** Open `CASE ... END`, read backwards: also that of a case join. */
  let cases = 0;
  let conditions = 0;
  for (let i = from - 1; i >= 0; i--) {
    const t = code[i].text;
    if (t === ')' || t === ']') depth++;
    else if (t === '(' || t === '[') {
      if (depth === 0) return { at: i, open: false };
      depth--;
    }
    if (depth > 0) continue;
    if (t === ';' || (t === ',' && cases === 0)) return { at: i, open: false };
    const w = up(code[i]);
    if (!w || code[i - 1]?.text === '.') continue;
    if (w === 'END') cases++;
    else if (w === 'CASE' && cases > 0) cases--;
    else if (cases > 0) continue;
    else if (w === 'ON') conditions++;
    else if (w === 'JOIN') {
      if (takesNoCondition(code, i)) continue;
      if (conditions === 0) return { at: i, open: true };
      conditions--;
    } else if (w === 'FROM' || DDL_KEYWORDS.has(w) || endsFrom(code, i)) return { at: i, open: false };
  }
  return { at: -1, open: false };
}

/** Words after which a join has no condition yet: a clause, the next join, `AND`. */
const goesOn = (t: Token): boolean => {
  const w = up(t);
  return EXPR_CLAUSE_TERMINATORS.has(w) || OPERAND_END_WORDS.has(w) || JOIN_STARTERS.includes(w);
};

/** `true` when the text after the cursor has the condition or the alias already. */
function isWritten(text: string, code: readonly Token[], offset: number, word: 'ON' | 'JOIN'): boolean {
  const k = code.findIndex((t) => t.start >= offset);
  const next = code[k];
  if (!next) return false;
  if (word === 'JOIN' && (up(next) === 'ON' || up(next) === 'AS' || (up(next) === 'FOR' && !endsFrom(code, k)))) return true;
  if (text.slice(offset, next.start).includes('\n')) return false;
  return next.text !== ';' && next.text !== ')' && next.text !== ',' && (!goesOn(next) || isClauseWordColumn(code, k));
}

/**
 * The join whose condition starts at the token `k`, or whose right operand does; `null` when there is none or it is
 * written already. `offset`: the cursor, after `k` when a schema is typed.
 */
export function joinAt(index: SchemaIndex, text: string, code: readonly Token[], k: number, offset: number): JoinPlace | null {
  const word = up(code[k - 1]);
  if ((word !== 'ON' && word !== 'JOIN') || isWritten(text, code, offset, word)) return null;
  let join = k - 1;
  if (word === 'ON') {
    const found = openJoin(code, join);
    if (!found.open) return null;
    join = found.at;
  }
  if (takesNoCondition(code, join) || up(code[join - 1]) === 'CASE') return null;
  const start = openJoin(code, join).at + 1;
  if (start >= join) return null;
  const place = columnPlaceAt(code, k, false);
  if (!place) return null;

  const left = fromSources(code, start, join);
  const right = word === 'ON' ? fromSources(code, join + 1, k - 1) : [];
  const ctes = new Set(place.ctes.map((c) => c.name));
  const names = [place.scopes[0].sources, [...left, ...right]].map((list) => list.flatMap((s) => (s.name !== undefined ? [s.name] : [])));
  const twice = (name: string): boolean => names.some((list) => list.filter((n) => n === name).length > 1);
  const tables = (sources: readonly QuerySource[]): JoinTable[] =>
    sources.flatMap(({ name, written, ref, columns }) => {
      if (!ref || name === undefined || written === undefined || columns || twice(name)) return [];
      if (ref.schema === undefined && ctes.has(ref.name)) return [];
      const objects = index.resolveAll(ref);
      return objects.length > 0 ? [{ written, objects }] : [];
    });
  return { word, left: tables(left), right: tables(right), taken: new Set([...names.flat(), ...ctes]) };
}

// ---- conditions ----------------------------------------------------------------------------------------------------

/** `true` when the catalog certainly has the column `name` in `o`, as far as the files say (§6.8). */
function hasColumn(index: SchemaIndex, o: IndexedObject, name: string): boolean {
  const cds = CDS_LANGUAGES.has(o.language);
  const column = o.columns?.find((c) => c.name === name);
  if (column) return !cds || column.sqlType !== undefined;
  return !cds && !index.knowsEveryColumn(o);
}

/** The pairs of source and target columns of `r`, or `null` when a condition of them may be wrong. */
function certainPairs(index: SchemaIndex, r: ResolvedRelation): [string, string][] | null {
  const { relation, source, target, sourceColumns, targetColumns } = r;
  if (!source || !target || r.uncertain || relation.pairsComplete === false) return null;
  if (!sourceColumns?.length || sourceColumns.length !== targetColumns?.length) return null;
  const pairs = sourceColumns.map((c, i): [string, string] => [c, targetColumns[i]]);
  return pairs.every(([s, t]) => hasColumn(index, source, s) && hasColumn(index, target, t)) ? pairs : null;
}

/** The relations that say how to join two tables, the strongest first. */
const STRENGTH: readonly RelationKind[] = ['foreign-key', 'managed-association', 'unmanaged-association'];

/** The conditions that the relations between the tables `a` and `b` declare, each once. `and`: the word between pairs. */
export function conditionsBetween(index: SchemaIndex, a: JoinTable, b: JoinTable, and: string): JoinCondition[] {
  const relations = [...new Set(a.objects.flatMap((o) => index.relationsOf(o)))].sort((x, y) => STRENGTH.indexOf(x.relation.kind) - STRENGTH.indexOf(y.relation.kind));
  const found = new Map<string, { text: string; names: string[]; relations: ResolvedRelation[] }>();
  for (const r of relations) {
    const pairs = certainPairs(index, r);
    if (!pairs) continue;
    for (const [source, target] of [[a, b], [b, a]]) {
      if (!source.objects.includes(r.source!) || !target.objects.includes(r.target!)) continue;
      const comparisons = pairs.map(([s, t]) => [`${target.written}.${quoteNamePart(t)}`, `${source.written}.${quoteNamePart(s)}`]);
      // the same columns, whichever side a relation declares first
      const key = JSON.stringify([...new Set(comparisons.map((c) => JSON.stringify([...c].sort())))].sort());
      const same = found.get(key);
      if (same) {
        if (!same.relations.includes(r)) same.relations.push(r);
        continue;
      }
      found.set(key, {
        text: [...new Set(comparisons.map(([t, s]) => `${t} = ${s}`))].join(` ${and} `),
        names: [target.written, source.written, ...pairs.flat().map(quoteNamePart)],
        relations: [r],
      });
    }
  }
  return [...found.values()];
}

/** The objects with a foreign key or association to or from a table of `left`. */
export function relatedObjects(index: SchemaIndex, left: readonly JoinTable[]): ReadonlySet<IndexedObject> {
  const own = left.flatMap((t) => t.objects);
  return new Set(own.flatMap((o) => index.relationsOf(o).flatMap((r) => (r.source === o ? [r.target!] : r.target === o ? [r.source!] : []))));
}
