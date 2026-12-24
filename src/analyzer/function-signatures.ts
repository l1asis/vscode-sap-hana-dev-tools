/**
 * The signatures and parameter types of the built-in functions of library `SYS` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, as
 * `builtin-functions.json` gives them: the parameter names at each argument position, how many arguments a signature
 * takes, and what each parameter accepts.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §9.3 (`HANA-LINT-407`), §12.1 – §12.2 (`HANA-LINT-411`).
 */
import { AGGREGATE_FUNCTIONS, TABLE_FUNCTIONS, WINDOW_FUNCTIONS } from './keyword-sets';
import { SQL_FUNCTIONS, type SqlFunctionEntry, type SqlFunctionParamDoc } from '../sql/sql-catalog';

/** The entries of library `SYS` by upper-case name: one name may have several (`CARDINALITY` of arrays and vectors). */
export const SYS_FUNCTIONS: ReadonlyMap<string, readonly SqlFunctionEntry[]> = (() => {
  const out = new Map<string, SqlFunctionEntry[]>();
  for (const f of SQL_FUNCTIONS) {
    if (f.library !== 'SYS') continue;
    const key = f.name.toUpperCase();
    const list = out.get(key);
    if (list) list.push(f);
    else out.set(key, [f]);
  }
  return out;
})();

/** `true` for a built-in function that takes and returns values only: no table, no rows of a group. */
export function isScalarFunction(name: string): boolean {
  if (AGGREGATE_FUNCTIONS.has(name) || WINDOW_FUNCTIONS.has(name) || TABLE_FUNCTIONS.has(name)) return false;
  const entries = SYS_FUNCTIONS.get(name);
  return entries !== undefined && entries.every((e) => !(e.params ?? []).some((p) => p.type?.includes('TABLE') || p.accepts?.includes('TABLE')));
}

/** The text between the first `(` of a signature and its matching `)`, or `undefined`. */
function innerText(signature: string): string | undefined {
  const open = signature.indexOf('(');
  if (open < 0) return undefined;
  let depth = 0;
  for (let k = open; k < signature.length; k++) {
    if (signature[k] === '(') depth++;
    else if (signature[k] === ')' && --depth === 0) return signature.slice(open + 1, k);
  }
  return undefined;
}

/** The parameter names at each argument position of a signature, and whether its last argument repeats (`...`). */
export function signaturePositions(signature: string): { names: string[][]; repeats: boolean } | undefined {
  const inner = innerText(signature);
  if (inner === undefined) return undefined;
  const names: string[][] = [];
  const push = (segment: string): void => {
    // `<argument> [,...]`: the repeat has no name, so the argument before it is the last position
    if (names.length > 0 && /^[\s[\]{}]*\.\.\.[\s[\]{}]*$/.test(segment)) return;
    names.push([...segment.matchAll(/<([A-Za-z0-9_]+)>/g)].map((m) => m[1]));
  };
  let from = 0;
  let depth = 0;
  for (let k = 0; k < inner.length; k++) {
    const ch = inner[k];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      push(inner.slice(from, k));
      from = k + 1;
    }
  }
  push(inner.slice(from));
  return { names, repeats: inner.includes('...') };
}

/** How many arguments a countable signature takes (§12.2); `max` is `Infinity` for a repeat. */
export interface ArgumentCount {
  readonly min: number;
  readonly max: number;
}

const PART = /\s*(\.\.\.|'<[A-Za-z0-9_]+>'|<[A-Za-z0-9_]+>|[[\]{},])/y;

/**
 * The number of arguments of a signature when it is countable (§12.2): only placeholders, `,`, `[ ]`, `{ }` and `...`
 * between its parentheses, with a `,` between any two placeholders; `undefined` otherwise.
 */
export function signatureCount(signature: string): ArgumentCount | undefined {
  const inner = innerText(signature);
  if (inner === undefined) return undefined;
  let min = 0;
  let max = 0;
  let depth = 0;
  let unbounded = false;
  let comma = true;
  PART.lastIndex = 0;
  while (PART.lastIndex < inner.length) {
    const at = PART.lastIndex;
    const m = PART.exec(inner);
    if (!m) return /^\s*$/.test(inner.slice(at)) ? { min, max: unbounded ? Infinity : max } : undefined;
    const part = m[1];
    if (part === '[' || part === '{') depth++;
    else if (part === ']' || part === '}') depth--;
    else if (part === ',') comma = true;
    else if (part === '...') unbounded = true;
    else {
      if (!comma) return undefined;
      comma = false;
      max++;
      if (depth === 0) min++;
      if (/_list>'?$/.test(part)) unbounded = true;
    }
  }
  return { min, max: unbounded ? Infinity : max };
}

/** The catalog entry of the parameter `name` of an entry. */
export function paramOf(entry: SqlFunctionEntry, name: string): SqlFunctionParamDoc | undefined {
  return entry.params?.find((p) => p.name === name);
}

/** The parameters at argument position `index` of every signature of `entries`, or `undefined` for none. */
export function paramsAt(entries: readonly SqlFunctionEntry[], index: number): SqlFunctionParamDoc[] | undefined {
  const out: SqlFunctionParamDoc[] = [];
  let found = false;
  for (const entry of entries) {
    for (const signature of entry.signatures) {
      const positions = signaturePositions(signature);
      if (!positions) continue;
      const { names, repeats } = positions;
      const at = index < names.length ? names[index] : repeats ? names[names.length - 1] : undefined;
      for (const name of at ?? []) {
        found = true;
        const p = paramOf(entry, name);
        if (p) out.push(p);
        else out.push({ name, description: '' });
      }
    }
  }
  return found ? out : undefined;
}

/** `true` when the argument at `index` of a built-in function may be a keyword, such as the mode of `ROUND`. */
export function takesKeyword(name: string, index: number): boolean {
  const entries = SYS_FUNCTIONS.get(name)!;
  const first = paramsAt(entries, 0) ?? [];
  // `COALESCE(<expression_list>)`: one parameter for every argument
  const params = paramsAt(entries, index) ?? (first.some((p) => p.name.endsWith('_list')) ? first : undefined);
  if (!params || params.length === 0) return true;
  if (index === 0) return false;
  // `<rounding_mode>`, `<ModeArgument>`; a plain `<argument>` is a value (`GREATEST`)
  if (params.some((p) => /(?:mode|.argument)$/i.test(p.name))) return true;
  // `any` next to a typed first argument: the catalog leaves open what the argument may be
  const anyValue = (at: typeof params): boolean => at.some((p) => !p.accepts || p.accepts.includes('any'));
  return anyValue(params) && !anyValue(first);
}
