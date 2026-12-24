/**
 * Reads the shape of the query of a CDS view `[XSC]` `[XSA]` `[HDI]` from its tokens, like `query-shape.ts` for SQL
 * (docs/specs/diagnostics/workspace-index.md §2.4 view columns, §3.8). Pure TypeScript, no VS Code dependency.
 */
import type { CdsToken } from '../formatter/cds';
import { SET_OPERATORS } from './keyword-sets';
import type { QueryShape, QuerySource, SelectItem, SelectShape } from './query-columns';
import type { ObjectReference } from './schema-index';
import { cdsPath, type CdsPath } from './schema-relations';
import { cdsClose, cdsName, cdsSkipAnnotation, isCdsName, lower } from './schema-tokens';

const isSetOperator = (t: CdsToken): boolean => SET_OPERATORS.has(lower(t).toUpperCase());

/**
 * The query of the view whose definition is `[a, b)`, or `null` when no `select` reads. `associations` are the names
 * that the `mixin` of the view declares: an item that publishes one is no column. `reference` gives the catalog name
 * of a path after `from` or `join`.
 */
export function cdsViewQuery(
  toks: readonly CdsToken[],
  a: number,
  b: number,
  associations: ReadonlySet<string>,
  reference: (path: CdsPath) => ObjectReference
): QueryShape | null {
  const branches: SelectShape[] = [];
  let i = a;
  while (i < b) {
    const t = toks[i];
    if (t.text === '(' || t.text === '{' || t.text === '[') i = cdsClose(toks, i) + 1;
    else if (lower(t) !== 'select') i++;
    else {
      const read = cdsSelect(toks, i + 1, b, associations, reference);
      if (!read) return null;
      branches.push(read.select);
      i = read.next;
    }
  }
  return branches.length > 0 ? { branches } : null;
}

/** A source of a {@link CdsSelect}. */
export interface CdsSelectSource {
  /** Its alias, else its last step. */
  readonly name: string;
  /** The whole path, with the steps through associations: `shop::m.Order.customer`. */
  readonly ref: ObjectReference;
  readonly start: number;
}

/** One `select` of a CDS view, also below another one, with offsets into the text. */
export interface CdsSelect {
  readonly start: number;
  readonly end: number;
  readonly sources: readonly CdsSelectSource[];
  /** The braces of the select list. */
  readonly list?: { readonly start: number; readonly end: number };
  /** The place in the result of the `select` around it. */
  readonly parent?: number;
}

/** Every `select` in `[a, b)`, one around another first. `reference` gives the catalog name of a path after `from` or `join`. */
export function cdsSelects(toks: readonly CdsToken[], a: number, b: number, reference: (path: Pick<CdsPath, 'namespace' | 'steps'>) => ObjectReference): CdsSelect[] {
  const out: CdsSelect[] = [];
  const read = (from: number, end: number, parent?: number): void => {
    for (let i = from; i < end; i++) {
      if (lower(toks[i]) !== 'select') continue;
      const at = out.length;
      const sources: CdsSelectSource[] = [];
      let list: CdsSelect['list'];
      let expect = false;
      out.push({ start: toks[i].start, end: toks[i].end, sources });
      let k = i + 1;
      while (k < end && toks[k].text !== ';' && !isSetOperator(toks[k])) {
        const t = toks[k];
        // a group of joins starts inside
        if (t.text === '(' && expect) k++;
        else if (t.text === '(' || t.text === '[' || t.text === '{') {
          const close = Math.min(cdsClose(toks, k), end);
          if (t.text === '{' && !list && lower(toks[k - 1]) !== 'mixin') list = { start: t.start, end: toks[close]?.end ?? t.end };
          read(k + 1, close, at);
          expect = false;
          k = close + 1;
        } else if (expect) {
          expect = false;
          const path = cdsPath(toks, k);
          if (!path) {
            k++;
            continue;
          }
          const steps = [...path.steps];
          k = path.next;
          // `V(PAR1: 1)`, `Order[no > 1].customer`
          for (;;) {
            while (toks[k]?.text === '(' || toks[k]?.text === '[') k = cdsClose(toks, k) + 1;
            const more = toks[k]?.text === '.' && isCdsName(toks[k + 1]) ? cdsPath(toks, k + 1) : null;
            if (!more) break;
            steps.push(...more.steps);
            k = more.next;
          }
          const alias = lower(toks[k]) === 'as' && isCdsName(toks[k + 1]) ? cdsName(toks[k + 1]) : undefined;
          sources.push({ name: alias ?? steps[steps.length - 1], ref: reference({ ...(path.namespace !== undefined ? { namespace: path.namespace } : {}), steps }), start: path.start });
        } else {
          const w = lower(t);
          if (w === 'from' || w === 'join') expect = true;
          k++;
        }
      }
      const last = toks[Math.min(k, end) - 1];
      out[at] = { start: toks[i].start, end: last.end, sources, ...(list ? { list } : {}), ...(parent !== undefined ? { parent } : {}) };
      i = k - 1;
    }
  };
  read(a, b);
  return out;
}

/** The `select` whose next token is `i`, up to the set operator after it. */
function cdsSelect(
  toks: readonly CdsToken[],
  i: number,
  end: number,
  associations: ReadonlySet<string>,
  reference: (path: CdsPath) => ObjectReference
): { select: SelectShape; next: number } | null {
  const sources: QuerySource[] = [];
  let items: SelectItem[] | undefined;
  let expect = false;
  let k = i;
  while (k < end) {
    const t = toks[k];
    if (isSetOperator(t) || t.text === ';') break;
    // `( F as X full outer join G on ... )`: the item starts inside, and the `)` is passed like any other token
    if (t.text === '(' && expect) k++;
    else if (t.text === '(' || t.text === '[' || t.text === '{') {
      const close = cdsClose(toks, k);
      if (t.text === '{' && !items && lower(toks[k - 1]) !== 'mixin') items = cdsItems(toks, k, close, associations, sources);
      expect = false;
      k = close + 1;
    } else if (expect) {
      expect = false;
      const path = cdsPath(toks, k);
      if (!path) {
        sources.push({});
        k++;
        continue;
      }
      // `V(PAR1: 1)`, `E[<filter>]`; a step after them leads through an association
      k = path.next;
      while (toks[k]?.text === '(' || toks[k]?.text === '[') k = cdsClose(toks, k) + 1;
      const through = toks[k]?.text === '.';
      const alias = lower(toks[k]) === 'as' && isCdsName(toks[k + 1]) ? cdsName(toks[k + 1]) : undefined;
      sources.push({ ...(through ? {} : { ref: reference(path) }), name: alias ?? path.steps[path.steps.length - 1] });
    } else {
      const w = lower(t);
      if (w === 'from' || w === 'join') expect = true;
      k++;
    }
  }
  return items ? { select: { items, sources }, next: k + 1 } : null;
}

/** The projection list `{` `open` ... `}` `close`: `as <alias>`, else the last path step. */
function cdsItems(
  toks: readonly CdsToken[],
  open: number,
  close: number,
  associations: ReadonlySet<string>,
  sources: readonly QuerySource[]
): SelectItem[] {
  const out: SelectItem[] = [];
  let start = open + 1;
  for (let i = open + 1; i <= close; i++) {
    const t = toks[i]?.text;
    if (i < close && (t === '{' || t === '(' || t === '[')) i = cdsClose(toks, i);
    else if (t === ',' || i === close) {
      const item = cdsItem(toks, start, i, associations, sources);
      if (item) out.push(item);
      start = i + 1;
    }
  }
  return out;
}

/** The item `[s, e)`, or `null` when it is empty or publishes an association. */
function cdsItem(toks: readonly CdsToken[], s: number, e: number, associations: ReadonlySet<string>, sources: readonly QuerySource[]): SelectItem | null {
  while (s < e && toks[s].type === 'annot') s = cdsSkipAnnotation(toks, s);
  if (lower(toks[s]) === 'key') s++;
  if (s >= e) return null;
  if (isCdsName(toks[s]) && associations.has(cdsName(toks[s])) && (e - s === 1 || lower(toks[s + 1]) === 'as')) return null;
  // `<expression> as <alias> : <type>` `[XSA]` `[HDI]`: one column of that type
  let typed = false;
  for (let i = s + 2; i < e; i++) {
    if (toks[i].text === '(' || toks[i].text === '[' || toks[i].text === '{') i = cdsClose(toks, i);
    else if (toks[i].text === ':' && lower(toks[i - 2]) === 'as' && isCdsName(toks[i - 1])) {
      typed = true;
      e = i;
    }
  }
  const last = toks[e - 1];
  const at = { start: last.start, end: last.end };
  if (last.text === '*' && (e - s === 1 || toks[e - 2].text === '.')) {
    return { kind: 'star', ...(e - s === 3 && isCdsName(toks[s]) ? { qualifier: cdsName(toks[s]) } : {}), ...at };
  }
  const named = e - s >= 2 && lower(toks[e - 2]) === 'as' && isCdsName(last);
  const x = named ? e - 2 : e;
  /** The item ends like a path: it may lead to a structure or an association. */
  const tail = toks[x - 1];
  const open = tail.text === ']' || tail.text === '}' || (isCdsName(tail) && (x - s === 1 || toks[x - 2].text === '.'));
  if (!named && !(isCdsName(last) && open)) return { kind: 'column', uncertain: true };
  const name = { name: cdsName(last), ...at };
  if (typed) return { kind: 'column', ...name };
  const path = cdsPath(toks, s);
  if (path?.next !== x || path.namespace !== undefined) return { kind: 'column', ...name, ...(open ? { uncertain: true as const } : {}) };
  const { steps } = path;
  const qualified = steps.length > 1 && sources.some((source) => source.name === steps[0]);
  return {
    kind: 'column',
    ...name,
    from: { ...(qualified ? { qualifier: steps[0] } : {}), column: (qualified ? steps.slice(1) : steps).join('.') },
    ...(named ? { aliased: true as const } : {}),
  };
}
