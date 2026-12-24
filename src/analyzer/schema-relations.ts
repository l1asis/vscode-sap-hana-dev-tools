/**
 * The relations one design-time file declares, for the workspace schema index
 * (docs/specs/diagnostics/workspace-index.md §2.8): foreign keys, associations and the objects that a view reads.
 * Pure TypeScript, no VS Code dependency.
 */
import type { CdsToken } from '../formatter/cds';
import { RESERVED } from '../formatter/keywords';
import type { Token } from '../formatter/tokenizer';
import { isClauseWordColumn } from './clause-columns';
import { SYS_FUNCTIONS } from './function-signatures';
import { HIERARCHY_CLAUSE_FUNCTIONS, QUERY_CLAUSES } from './keyword-sets';
import {
  normalizeNamePart,
  splitFullName,
  type IndexedRelation,
  type ObjectReference,
  type ReferentialAction,
  type RelationCardinality,
} from './schema-index';
import { cdsClose, cdsName, closeOf, findTop, isCdsName, isName, lower, readName, splitTop, tokText, up, type NameRead } from './schema-tokens';

const refOf = (n: NameRead): ObjectReference => ({ ...(n.schema !== undefined ? { schema: n.schema } : {}), name: n.full });

// ---- ON conditions -------------------------------------------------------------------------------------------------

interface Side {
  /** `bare`: a SQL column without a qualifier, which is a source column unless both sides are the same bare name. */
  readonly side: 'source' | 'target' | 'bare';
  readonly column: string;
}

type ConditionToken = Pick<Token, 'text'> & { readonly type: string };

/** The compared columns of a condition; `complete` is `false` when a part of it compares no source and target column. */
interface EqualPairs {
  readonly pairs: readonly [string, string][];
  readonly complete: boolean;
}

/**
 * The pairs of source and target columns that the condition `[a, b)` compares with `=`, joined by `AND`; none when an
 * `OR` at the top of the condition leaves no comparison certain. `read` gives the column that a side names.
 */
function equalPairs(toks: readonly ConditionToken[], a: number, b: number, read: (a: number, b: number) => Side | null): EqualPairs {
  const word = (k: number): string => (toks[k].type === 'word' ? toks[k].text.toUpperCase() : '');
  let depth = 0;
  let eq = -1;
  let start = a;
  const out: [string, string][] = [];
  let complete = true;
  const parts: [number, number, number][] = [];
  for (let i = a; i < b; i++) {
    const t = toks[i].text;
    if (t === '(' || t === '[') depth++;
    else if (t === ')' || t === ']') depth--;
    else if (depth > 0) continue;
    else if (word(i) === 'OR') return { pairs: [], complete: false };
    else if (word(i) === 'AND') {
      parts.push([start, eq, i]);
      start = i + 1;
      eq = -1;
    } else if (t === '=' && eq < 0) eq = i;
  }
  parts.push([start, eq, b]);
  for (const [s, at, e] of parts) {
    if (at < 0) {
      // `( ... )` around the condition or a part of it
      const inner = e - s > 2 && toks[s].text === '(' && toks[e - 1].text === ')' ? equalPairs(toks, s + 1, e - 1, read) : null;
      out.push(...(inner?.pairs ?? []));
      if (!inner?.complete) complete = false;
      continue;
    }
    const l = read(s, at);
    const r = read(at + 1, e);
    if (l?.side === 'target' && r && r.side !== 'target') out.push([r.column, l.column]);
    else if (r?.side === 'target' && l && l.side !== 'target') out.push([l.column, r.column]);
    // `ID = ID`: whichever side is the target, the pair is the same
    else if (l?.side === 'bare' && r?.side === 'bare' && l.column === r.column) out.push([l.column, r.column]);
    else complete = false;
  }
  return { pairs: out, complete };
}

const pairColumns = ({ pairs, complete }: EqualPairs): Pick<IndexedRelation, 'sourceColumns' | 'targetColumns' | 'pairsComplete'> =>
  pairs.length > 0
    ? { sourceColumns: pairs.map((p) => p[0]), targetColumns: pairs.map((p) => p[1]), ...(complete ? {} : { pairsComplete: false as const }) }
    : {};

// ---- foreign keys --------------------------------------------------------------------------------------------------

/** The names of the list `(` `open` ... `)`, normalized. */
function nameList(code: readonly Token[], open: number): string[] {
  const out: string[] = [];
  for (const [a, b] of splitTop(code, open + 1, closeOf(code, open))) if (b > a && isName(code[a])) out.push(normalizeNamePart(code[a].text));
  return out;
}

const ACTIONS: ReadonlySet<string> = new Set<ReferentialAction>(['CASCADE', 'RESTRICT', 'SET NULL', 'SET DEFAULT']);

/** The foreign key whose `REFERENCES` is at `at`, declared from the token `from` on, before the token `limit`. */
function foreignKey(
  code: readonly Token[],
  from: number,
  at: number,
  limit: number,
  name: string | undefined,
  sourceColumns: readonly string[]
): IndexedRelation | null {
  const target = readName(code, at + 1);
  if (!target || sourceColumns.length === 0) return null;
  let j = target.next;
  let targetColumns: string[] | undefined;
  if (code[j]?.text === '(') {
    targetColumns = nameList(code, j);
    j = closeOf(code, j) + 1;
  }
  let onUpdate: ReferentialAction | undefined;
  let onDelete: ReferentialAction | undefined;
  while (j < limit) {
    const w = up(code[j]);
    const next = up(code[j + 1]);
    if (w === 'ON' && (next === 'UPDATE' || next === 'DELETE')) {
      const set = up(code[j + 2]) === 'SET';
      const action = set ? `SET ${up(code[j + 3])}` : up(code[j + 2]);
      if (!ACTIONS.has(action)) break;
      if (next === 'UPDATE') onUpdate = action as ReferentialAction;
      else onDelete = action as ReferentialAction;
      j += set ? 4 : 3;
    } else if (w === 'NOT' && (next === 'ENFORCED' || next === 'VALIDATED')) j += 2;
    else if (w === 'ENFORCED' || w === 'VALIDATED') j++;
    else if (w === 'INITIALLY') j += 2;
    else break;
  }
  return {
    kind: 'foreign-key',
    ...(name !== undefined ? { name } : {}),
    target: refOf(target),
    written: tokText(code, at + 1, target.next),
    sourceColumns,
    ...(targetColumns?.length ? { targetColumns } : {}),
    ...(onUpdate ? { onUpdate } : {}),
    ...(onDelete ? { onDelete } : {}),
    start: code[from].start,
    end: code[Math.min(j, limit, code.length) - 1].end,
  };
}

/** `FOREIGN KEY (<columns>) REFERENCES ...` at `fk`, declared from the token `from` on. */
function tableForeignKey(code: readonly Token[], from: number, fk: number, limit: number, name: string | undefined): IndexedRelation | null {
  if (up(code[fk]) !== 'FOREIGN' || up(code[fk + 1]) !== 'KEY' || code[fk + 2]?.text !== '(') return null;
  const at = closeOf(code, fk + 2) + 1;
  return up(code[at]) === 'REFERENCES' ? foreignKey(code, from, at, limit, name, nameList(code, fk + 2)) : null;
}

/** The foreign key of the table constraint `[s, e)` of an element list, or `null` for any other constraint. */
export function constraintForeignKey(code: readonly Token[], s: number, e: number): IndexedRelation | null {
  const named = up(code[s]) === 'CONSTRAINT' && isName(code[s + 1]);
  return tableForeignKey(code, s, named ? s + 2 : s, e, named ? normalizeNamePart(code[s + 1].text) : undefined);
}

/** The foreign key among the attributes `[a, e)` of the column `column`, or `null`. */
export function columnForeignKey(code: readonly Token[], a: number, e: number, column: string): IndexedRelation | null {
  const at = findTop(code, a, e, 'REFERENCES');
  if (at < 0) return null;
  const named = at - 2 >= a && up(code[at - 2]) === 'CONSTRAINT';
  return foreignKey(code, named ? at - 2 : at, at, e, named ? normalizeNamePart(code[at - 1].text) : undefined, [column]);
}

/** The foreign key of a `.hdbconstraint` file and the table it is declared on, or `null`. */
export function constraintFile(code: readonly Token[]): (IndexedRelation & { readonly source: ObjectReference }) | null {
  if (up(code[0]) !== 'CONSTRAINT') return null;
  const name = readName(code, 1);
  if (!name || up(code[name.next]) !== 'ON') return null;
  const table = readName(code, name.next + 1);
  if (!table) return null;
  const relation = tableForeignKey(code, 0, table.next, code.length, name.full);
  return relation && { ...relation, source: refOf(table) };
}

// ---- WITH ASSOCIATIONS ---------------------------------------------------------------------------------------------

const MANY_ONE: Readonly<Record<string, number | '*'>> = { ONE: 1, MANY: '*' };

/** Index of `WITH` of `WITH ASSOCIATIONS (` at depth 0 in `[a, b)`, or `-1`. */
export function associationsAt(code: readonly Token[], a: number, b: number): number {
  let depth = 0;
  for (let i = a; i < b; i++) {
    const t = code[i].text;
    if (t === '(') depth++;
    else if (t === ')') depth--;
    else if (depth === 0 && up(code[i]) === 'WITH' && up(code[i + 1]) === 'ASSOCIATIONS' && code[i + 2]?.text === '(') return i;
  }
  return -1;
}

/** The associations of `WITH ASSOCIATIONS ( ... )` at `at`, declared by the table or view `self`. */
export function sqlAssociations(code: readonly Token[], at: number, self: NameRead): IndexedRelation[] {
  const out: IndexedRelation[] = [];
  for (const [s, e] of splitTop(code, at + 3, closeOf(code, at + 2))) {
    let j = s;
    let cardinality: RelationCardinality | undefined;
    const sourceMax = MANY_ONE[up(code[j])];
    const targetMax = MANY_ONE[up(code[j + 2])];
    if (sourceMax !== undefined && targetMax !== undefined && up(code[j + 1]) === 'TO') {
      cardinality = { sourceMax, targetMax };
      j += 3;
    }
    // without `JOIN`: an association of an object that the query reads is passed on
    if (j >= e || up(code[j]) !== 'JOIN') continue;
    const target = readName(code, j + 1);
    if (!target) continue;
    let k = target.next;
    if (up(code[k]) === 'AS') k++;
    let alias: string | undefined;
    if (k < e && isName(code[k]) && up(code[k]) !== 'ON') alias = normalizeNamePart(code[k++].text);
    const on = k < e && up(code[k]) === 'ON' ? k + 1 : e;
    const filter = findTop(code, on, e, 'WITH');
    const condEnd = filter >= 0 ? filter : e;
    const qualifier = alias ?? target.full;
    const side = (a: number, b: number): Side | null => {
      const parts = code.slice(a, b);
      if (parts.length === 0 || parts.length % 2 === 0 || !parts.every((t, n) => (n % 2 === 0 ? isName(t) : t.text === '.'))) return null;
      const column = normalizeNamePart(parts[parts.length - 1].text);
      if (parts.length === 1) return { side: 'bare', column };
      const q = normalizeNamePart(parts[parts.length - 3].text);
      if (parts.length === 3 && q === qualifier) return { side: 'target', column };
      return q === self.full ? { side: 'source', column } : null;
    };
    const { pairs, complete } = equalPairs(code, on, condEnd, side);
    out.push({
      kind: 'unmanaged-association',
      name: alias ?? splitFullName(target.full).name,
      target: refOf(target),
      written: tokText(code, j + 1, target.next),
      // a default filter narrows the target, too
      ...pairColumns({ pairs, complete: complete && filter < 0 }),
      ...(cardinality ? { cardinality } : {}),
      ...(condEnd > on ? { condition: tokText(code, on, condEnd) } : {}),
      start: code[s].start,
      end: code[e - 1].end,
    });
  }
  return out;
}

// ---- the objects that a SQL query reads ----------------------------------------------------------------------------

/** One parenthesis level of a query text. */
interface Frame {
  /** A query (`SELECT`), where `FROM` and `JOIN` name objects; also the joins in `( a JOIN b ON ... )`. */
  query: boolean;
  /** The arguments of a hierarchy function, where `SOURCE` names an object. */
  readonly hierarchy: boolean;
  /** The `WITH` query this level defines; visible to the level outside once this one closes. */
  readonly defines?: string;
  /** The names of `WITH` queries that are visible here. */
  readonly ctes: Set<string>;
  /** Between `FROM` and the next clause: a `,` starts another item. */
  list: boolean;
  /** The next name is an object. */
  expect: boolean;
  /** In the `WITH` clause before the query: the name that the next `(` after `AS` defines. */
  cte: { name?: string; as: boolean } | null;
}

/** A word that ends a `FROM` list. `FOR` may belong to an item (`t FOR SYSTEM_TIME AS OF ..., u`). */
const endsList = (w: string): boolean => w !== 'FOR' && QUERY_CLAUSES.includes(w);

/**
 * The objects that the query `[a, b)` reads, each once, at its first place. `range` replaces the offsets of the names
 * when the tokens come from a string.
 */
export function querySources(code: readonly Token[], a: number, b: number, range?: { start: number; end: number }): IndexedRelation[] {
  const out: IndexedRelation[] = [];
  const seen = new Set<string>();
  const frame = (init: Partial<Frame>): Frame => ({ query: false, hierarchy: false, ctes: new Set(), list: false, expect: false, cte: null, ...init });
  const stack: Frame[] = [frame({ query: true })];
  for (let i = a; i < b; i++) {
    const t = code[i];
    const f = stack[stack.length - 1];
    if (t.text === '(') {
      const next = up(code[i + 1]);
      const defines = f.cte?.as ? f.cte.name : undefined;
      // `FROM ( a JOIN b ON ... )`, `FROM ( ( SELECT ... ) )`: the item starts inside
      const inner = f.expect && next !== 'SELECT' && next !== 'WITH';
      f.expect = false;
      stack.push(
        frame({
          query: inner || next === 'WITH',
          hierarchy: HIERARCHY_CLAUSE_FUNCTIONS.has(up(code[i - 1])),
          expect: inner,
          ...(defines !== undefined ? { defines } : {}),
        })
      );
      continue;
    }
    if (t.text === ')') {
      if (stack.length > 1) {
        const closed = stack.pop()!;
        const outer = stack[stack.length - 1];
        if (closed.defines !== undefined) {
          outer.ctes.add(closed.defines);
          if (outer.cte) outer.cte = { as: false };
        }
      }
      continue;
    }
    if (f.expect) {
      f.expect = false;
      const w = up(t);
      if (w === 'LATERAL') {
        f.expect = true;
        continue;
      }
      if (!isName(t) || RESERVED.has(w)) continue;
      const name = readName(code, i)!;
      const call = code[name.next]?.text === '(';
      const local = name.next === i + 1 && stack.some((s) => s.ctes.has(name.full));
      const bare = name.schema === undefined ? t.type === 'word' : name.schema === 'SYS';
      const builtin = call && bare && (SYS_FUNCTIONS.has(name.full) || HIERARCHY_CLAUSE_FUNCTIONS.has(name.full));
      const key = JSON.stringify([name.schema, name.full]);
      if (!local && !builtin && !seen.has(key)) {
        seen.add(key);
        out.push({
          kind: 'view-source',
          target: refOf(name),
          written: tokText(code, i, name.next),
          start: range?.start ?? t.start,
          end: range?.end ?? name.end,
        });
      }
      i = name.next - 1;
      continue;
    }
    if (f.cte) {
      // `WITH c [( <columns> )] AS ( ... ) {, ...} SELECT ...`
      const w = up(t);
      if (w === 'SELECT') f.cte = null;
      else if (w === 'AS') f.cte.as = true;
      else if (isName(t) && !f.cte.as) f.cte.name = normalizeNamePart(t.text);
      continue;
    }
    const w = up(t);
    if (f.hierarchy && w === 'SOURCE') f.expect = true;
    if (w === 'SELECT') {
      f.query = true;
      f.list = false;
    }
    if (!f.query) continue;
    if (w === 'WITH' && (i === a || code[i - 1].text === '(') && isName(code[i + 1])) f.cte = { as: false };
    else if (w === 'FROM') f.list = f.expect = true;
    else if (w === 'JOIN') f.expect = true;
    else if (t.text === ',' && f.list) f.expect = true;
    else if (endsList(w) && !isClauseWordColumn(code, i)) f.list = false;
  }
  return out;
}

// ---- CDS -----------------------------------------------------------------------------------------------------------

export interface CdsPath {
  /** Before `::`. */
  readonly namespace?: string;
  readonly steps: readonly string[];
  readonly written: string;
  readonly start: number;
  readonly end: number;
  readonly next: number;
}

/** A relation of a CDS definition whose target name is looked up once the whole file is read (§2.8 names). */
export interface CdsRelation {
  readonly target: CdsPath;
  readonly relation: Omit<IndexedRelation, 'target' | 'written'>;
}

/** `[<namespace>::]<step>{.<step>}` at `i`. */
export function cdsPath(toks: readonly CdsToken[], i: number): CdsPath | null {
  if (!isCdsName(toks[i])) return null;
  let namespace: string | undefined;
  let steps = [cdsName(toks[i])];
  let written = toks[i].text;
  let j = i + 1;
  while ((toks[j]?.text === '.' || (toks[j]?.text === '::' && namespace === undefined)) && isCdsName(toks[j + 1])) {
    const step = cdsName(toks[j + 1]);
    if (toks[j].text === '::') {
      namespace = steps.join('.');
      steps = [step];
    } else steps.push(step);
    written += toks[j].text + toks[j + 1].text;
    j += 2;
  }
  return { ...(namespace !== undefined ? { namespace } : {}), steps, written, start: toks[i].start, end: toks[j - 1].end, next: j };
}

function cdsText(toks: readonly CdsToken[], a: number, b: number): string {
  let out = '';
  for (let i = a; i < b; i++) out += (i > a && toks[i].start > toks[i - 1].end ? ' ' : '') + toks[i].text;
  return out;
}

/** `[ [<source max>,] [<min>..]<max> ]`; `[]` is `[0..*]`. */
function cdsCardinality(text: string): RelationCardinality | undefined {
  const m = /^\[(?:(\d+|\*),)?(?:(?:(\d+)\.\.)?(\d+|\*))?\]$/.exec(text.replace(/\s+/g, ''));
  if (!m) return undefined;
  const max = (v: string): number | '*' => (v === '*' ? '*' : Number(v));
  return { ...(m[1] ? { sourceMax: max(m[1]) } : {}), targetMin: Number(m[2] ?? 0), targetMax: max(m[3] ?? '*') };
}

/**
 * The association whose type starts at `i` (`Association`, `Composition`), declared from the token `from` up to the
 * token `end` as `name`; `null` for another type. `mixin`: an association of a view.
 */
export function cdsAssociation(
  toks: readonly CdsToken[],
  from: number,
  i: number,
  end: number,
  name: string,
  opts: { key?: boolean; mixin?: boolean } = {}
): CdsRelation | null {
  const w = lower(toks[i]);
  if (w !== 'association' && w !== 'composition') return null;
  let j = i + 1;
  let cardinality: RelationCardinality | undefined;
  if (toks[j]?.text === '[') {
    const close = cdsClose(toks, j);
    cardinality = cdsCardinality(cdsText(toks, j, Math.min(close + 1, toks.length)));
    j = close + 1;
  }
  if (j >= end || lower(toks[j]) !== 'to') return null;
  const target = cdsPath(toks, j + 1);
  if (!target) return null;
  j = target.next;
  const head = {
    name,
    ...(cardinality ? { cardinality } : {}),
    ...(w === 'composition' ? { composition: true as const } : {}),
    start: toks[from].start,
    end: toks[end - 1].end,
  };
  if (j < end && lower(toks[j]) === 'on') {
    const side = (a: number, b: number): Side | null => {
      const projection = toks[a]?.text === '$projection' && toks[a + 1]?.text === '.';
      const p = cdsPath(toks, projection ? a + 2 : a);
      if (!p || p.next !== b || p.namespace !== undefined) return null;
      if (projection) return { side: 'source', column: p.steps.join('.') };
      if (p.steps.length > 1 && p.steps[0] === name) return { side: 'target', column: p.steps.slice(1).join('.') };
      return opts.mixin ? null : { side: 'source', column: p.steps.join('.') };
    };
    const condition = cdsText(toks, j + 1, end);
    return {
      target,
      relation: {
        kind: 'unmanaged-association',
        ...head,
        ...pairColumns(equalPairs(toks, j + 1, end, side)),
        ...(condition ? { condition } : {}),
      },
    };
  }
  if (j < end && lower(toks[j]) === 'via') return { target, relation: { kind: 'unmanaged-association', ...head } };
  const pairs: [string, string][] = [];
  if (j < end && toks[j].text === '{') {
    const close = cdsClose(toks, j);
    for (let k = j + 1; k < close; k++) {
      const p = cdsPath(toks, k);
      if (!p) continue;
      const alias = lower(toks[p.next]) === 'as' && isCdsName(toks[p.next + 1]) ? cdsName(toks[p.next + 1]) : undefined;
      const element = p.steps.join('.');
      pairs.push([`${name}.${alias ?? element}`, element]);
      k = p.next;
      while (k < close && toks[k].text !== ',') k++;
    }
  }
  return { target, relation: { kind: 'managed-association', ...head, ...pairColumns({ pairs, complete: true }), ...(opts.key ? { key: true as const } : {}) } };
}

/** The associations of `mixin {` `open` ... `}`. */
export function cdsMixins(toks: readonly CdsToken[], open: number): CdsRelation[] {
  const out: CdsRelation[] = [];
  const close = cdsClose(toks, open);
  let i = open + 1;
  while (i < close) {
    let end = i;
    while (end < close && toks[end].text !== ';') {
      if (toks[end].text === '{' || toks[end].text === '(' || toks[end].text === '[') end = cdsClose(toks, end);
      end++;
    }
    if (isCdsName(toks[i]) && toks[i + 1]?.text === ':' && end <= close) {
      const r = cdsAssociation(toks, i, i + 2, end, cdsName(toks[i]), { mixin: true });
      if (r) out.push(r);
    }
    i = end + 1;
  }
  return out;
}

/** The entities and views that the view `[a, b)` (from its `as` on) reads, each once, at its first place. */
export function cdsViewSources(toks: readonly CdsToken[], a: number, b: number): CdsRelation[] {
  const out: CdsRelation[] = [];
  const seen = new Set<string>();
  let expect = false;
  for (let i = a; i < b; i++) {
    const t = toks[i];
    // `( F as X full outer join G on ... )`: the item starts inside; any other bracket holds no source
    if (t.text === '(' && expect) continue;
    if (t.text === '{' || t.text === '[' || t.text === '(') {
      i = cdsClose(toks, i);
      expect = false;
      continue;
    }
    if (expect) {
      expect = false;
      const path = cdsPath(toks, i);
      if (!path) continue;
      if (!seen.has(path.written)) {
        seen.add(path.written);
        out.push({ target: path, relation: { kind: 'view-source', start: path.start, end: path.end } });
      }
      i = path.next - 1;
      continue;
    }
    const w = lower(t);
    if (w === 'from' || w === 'join') expect = true;
  }
  return out;
}

/** What the names of a CDS file stand for (§2.8 names). */
export interface CdsNames {
  readonly namespace: string;
  readonly schema: string | null;
  /** The contexts, entities, views and types of the file, as `<context>.<entity>`. */
  readonly definitions: ReadonlySet<string>;
  /** The entities and views among them. */
  readonly objects: ReadonlySet<string>;
  /** The `using` declarations: alias -> `<namespace>::<path>`. */
  readonly usings: ReadonlyMap<string, string>;
}

/**
 * The definition that the first step of `path` names inside the contexts `scope`, with the other steps after it:
 * `<namespace>::<path>`. `undefined` when neither the file nor a `using` has such a name.
 */
export function cdsDefinitionName(path: Pick<CdsPath, 'namespace' | 'steps'>, scope: readonly string[], names: CdsNames): string | undefined {
  if (path.namespace !== undefined) return `${path.namespace}::${path.steps.join('.')}`;
  for (let d = scope.length; d >= 0; d--) {
    const full = [...scope.slice(0, d), ...path.steps];
    if (names.definitions.has(full.slice(0, d + 1).join('.'))) return (names.namespace ? `${names.namespace}::` : '') + full.join('.');
  }
  const used = names.usings.get(path.steps[0]);
  return used !== undefined ? [used, ...path.steps.slice(1)].join('.') : undefined;
}

/** The catalog name that `path` refers to inside the contexts `scope`. */
export function cdsReference(path: CdsPath, scope: readonly string[], names: CdsNames): ObjectReference {
  const name = cdsDefinitionName(path, scope, names);
  if (name === undefined) return { ...(names.schema !== null ? { schema: names.schema } : {}), name: path.steps.join('.') };
  const own = names.namespace ? `${names.namespace}::` : '';
  if (path.namespace === undefined && name.startsWith(own)) {
    // `select from Employee.companyCar`: the entity before the association
    const steps = name.slice(own.length).split('.');
    for (let n = steps.length; n > 0; n--) {
      const object = steps.slice(0, n).join('.');
      if (names.objects.has(object)) return { name: own + object };
    }
  }
  return { name };
}

/**
 * The catalog name that `path` after `from` or `join` of a view names as a whole: unlike {@link cdsReference}, a path
 * through an association (`Employee.companyCar`) is no name of the index, since its columns are not those of the entity.
 */
export function cdsSourceReference(path: Pick<CdsPath, 'namespace' | 'steps'>, scope: readonly string[], names: CdsNames): ObjectReference {
  const name = cdsDefinitionName(path, scope, names);
  return name !== undefined ? { name } : { ...(names.schema !== null ? { schema: names.schema } : {}), name: path.steps.join('.') };
}
