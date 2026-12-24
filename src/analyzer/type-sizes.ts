/**
 * `HANA-LINT-417`: a data type whose length, precision or scale is outside the limits of the type `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`.
 *
 * Reads the column definitions of tables and table types, the declared types of routines, `CAST(... AS <type>)` and the
 * columns of a Classic key-value `.hdbtable` / `.hdbstructure`. The limits come from `type-conversions.json` (generated
 * `type-catalog.ts`).
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §18. Pure TypeScript on the token stream, no `vscode` import.
 */
import type { KvToken } from '../formatter/classic-kv';
import { isKeyValueArtifact } from '../formatter/detect';
import type { Token } from '../formatter/tokenizer';
import { closeOf, columnDefinitions, findTop, up } from './schema-tokens';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { SqlScriptSpan } from './sqlscript-symbols';
import { classicColumns, columnListAt, TABLE_LANGUAGES, withoutMarkers } from './table-definitions';
import { availableOn, platformSet, type PlatformId, type TargetPlatforms } from './target-platforms';
import { SQL_DATA_TYPES, TYPE_ALIASES, type DataTypeEntry } from './type-catalog';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-417';

/** Where a type stands: its length limit is that of a column, or the larger one of SQLScript (§18.2). */
type Place = 'sql' | 'sqlscript';

/** A number of a type, with its sign and offsets. */
interface SizeArgument extends SqlScriptSpan {
  readonly value: number;
}

interface Finding extends SqlScriptSpan {
  readonly message: string;
}

// ---- limits --------------------------------------------------------------------------------------------------------

/** The catalog entry of the type `name` on `platform`, synonyms of the platform included (`DEC`, `VARCHAR` in Cloud). */
function entryOn(name: string, platform: PlatformId): DataTypeEntry | undefined {
  const alias = TYPE_ALIASES.find((a) => a.name === name && !a.argument && availableOn(a.platforms, [platform]));
  const type = alias?.type ?? name;
  return SQL_DATA_TYPES.find((t) => t.name === type && availableOn(t.platforms, [platform]));
}

/** Names of the types with a limited size, synonyms included. */
const SIZED_TYPES: ReadonlySet<string> = (() => {
  const own = SQL_DATA_TYPES.filter((t) => t.length || t.precision).map((t) => t.name);
  return new Set([...own, ...TYPE_ALIASES.filter((a) => own.includes(a.type)).map((a) => a.name)]);
})();

const outside = (size: SizeArgument, what: string, type: string, min: number, max: number): Finding | undefined =>
  size.value < min || size.value > max
    ? { start: size.start, end: size.end, message: `The ${what} ${size.value} is outside the range of ${type} (${min} to ${max}).` }
    : undefined;

/** The first size of `<name>(<sizes>)` outside the limits of `entry` (§18.3). */
function misfit(name: string, entry: DataTypeEntry, sizes: readonly SizeArgument[], place: Place): Finding | undefined {
  const [first, scale] = sizes;
  if (entry.length) {
    if (sizes.length !== 1) return undefined;
    const max = place === 'sqlscript' ? (entry.length.sqlscriptMax ?? entry.length.max) : entry.length.max;
    return outside(first, 'length', name, entry.length.min, max);
  }
  if (!entry.precision) return undefined;
  const precision = outside(first, 'precision', name, entry.precision.min, entry.precision.max);
  if (precision || !scale || !entry.scale) return precision;
  const max = entry.scale.max === 'precision' ? first.value : entry.scale.max;
  return outside(scale, 'scale', `${name} with precision ${first.value}`, entry.scale.min, max);
}

/** The finding of a type on every platform of the set that has it; `undefined` when one of them accepts it. */
function misfitOnAll(name: string, sizes: readonly SizeArgument[], place: Place, platforms: TargetPlatforms | undefined): Finding | undefined {
  const entries = platformSet(platforms).flatMap((p) => entryOn(name, p) ?? []);
  const found = entries.map((e) => misfit(name, e, sizes, place));
  return found.every((f) => f !== undefined) ? found[0] : undefined;
}

const diagnostic = (f: Finding): AnalyzerDiagnostic => ({
  ruleId: RULE,
  category: 'lint',
  severity: 'error',
  message: f.message,
  start: f.start,
  end: f.end,
  fixes: [],
});

// ---- SQL and SQLScript (§18.2) -------------------------------------------------------------------------------------

/** The sizes of the type at `k`, `<name> ( [-] <n> [, [-] <m>] )`; `undefined` for any other argument list. */
function sizesAt(code: readonly Token[], k: number): SizeArgument[] | undefined {
  if (code[k + 1]?.text !== '(') return undefined;
  const sizes: SizeArgument[] = [];
  let i = k + 2;
  for (;;) {
    const sign = code[i]?.text === '-' ? code[i++] : undefined;
    const t = code[i];
    // A number may be read with its sign.
    if (t?.type !== 'number' || !/^-?\d+$/.test(t.text)) return undefined;
    sizes.push({ value: sign ? -Number(t.text) : Number(t.text), start: (sign ?? t).start, end: t.end });
    const after = code[i + 1]?.text;
    if (after === ')') return sizes;
    if (after !== ',' || sizes.length === 2) return undefined;
    i += 2;
  }
}

/** The token indexes at which a checked type starts, with their place. */
function typePositions(text: string): { code: readonly Token[]; places: ReadonlyMap<number, Place> } {
  const table = sqlScriptSymbolsOf(text);
  const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const places = new Map<number, Place>();
  // the values of the parameters of an `SQL FUNCTION` belong to the query around it
  const bodies = [...table.routines, ...table.sqlFunctions.map((f) => ({ start: f.bodyStart, end: f.end }))];
  const spans = [...table.symbols.flatMap((s) => s.detail.type ?? []), ...[...table.routines, ...table.sqlFunctions].flatMap((r) => r.returns ?? [])];
  const within = (list: readonly SqlScriptSpan[], t: Token): boolean => list.some((s) => t.start >= s.start && t.end <= s.end);

  code.forEach((t, k) => {
    if (t.type !== 'word') return;
    const word = up(t);
    if (word === 'CAST' && code[k + 1]?.text === '(' && code[k - 1]?.text !== '.') {
      const as = findTop(code, k + 2, closeOf(code, k + 1), 'AS');
      if (as >= 0) places.set(as + 1, within(bodies, t) ? 'sqlscript' : 'sql');
      return;
    }
    if (SIZED_TYPES.has(word) && code[k + 1]?.text === '(' && !places.has(k) && within(spans, t)) {
      places.set(k, 'sqlscript');
      return;
    }
    const open = columnListAt(code, k);
    if (open < 0) return;
    for (const column of columnDefinitions(code, open, closeOf(code, open))) places.set(column.type[0], 'sql');
  });
  return { code, places };
}

/** Reports `HANA-LINT-417` for the types of the SQL or SQLScript text `text`. */
export function checkTypeSizes(text: string, platforms: TargetPlatforms | undefined, out: AnalyzerDiagnostic[]): void {
  const { code, places } = typePositions(text);
  for (const [k, place] of [...places].sort(([a], [b]) => a - b)) {
    const name = up(code[k]);
    const sizes = SIZED_TYPES.has(name) ? sizesAt(code, k) : undefined;
    const found = sizes && misfitOnAll(name, sizes, place, platforms);
    if (found) out.push(diagnostic(found));
  }
}

// ---- Classic key-value tables `[XSC]` (§18.2) ----------------------------------------------------------------------

const kvSize = (t: KvToken | undefined): SizeArgument | undefined =>
  t?.type === 'number' && /^[+-]?\d+$/.test(t.text) ? { value: Number(t.text), start: t.start, end: t.end } : undefined;

/** Reports `HANA-LINT-417` for the columns of a Classic `.hdbtable` or `.hdbstructure`, with the limits of `[XSC]`. */
function checkClassicTypeSizes(text: string, out: AnalyzerDiagnostic[]): void {
  for (const column of classicColumns(text)) {
    const name = (column.get('sqltype')?.text ?? '').replace(/^"|"$/g, '').toUpperCase();
    const entry = entryOn(name, 'xsc');
    const first = kvSize(column.get(entry?.length ? 'length' : 'precision'));
    if (!entry || !first) continue;
    const scale = entry.precision && kvSize(column.get('scale'));
    // A scale above the precision is not certain to fail here (§18.1): only one above the largest precision is.
    const found =
      misfit(name, entry, [first], 'sql') ?? (scale && entry.precision ? outside(scale, 'scale', name, entry.scale?.min ?? 0, entry.precision.max) : undefined);
    if (found) out.push(diagnostic(found));
  }
}

/** The findings of `HANA-LINT-417` in a file that defines a table or table type; none for any other language. */
export function analyzeTableTypeSizes(languageId: string, text: string, platforms: TargetPlatforms | undefined): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  if (!TABLE_LANGUAGES.has(languageId)) return out;
  if ((languageId === 'hdbtable' || languageId === 'hdbstructure') && isKeyValueArtifact(languageId, text)) checkClassicTypeSizes(text, out);
  else checkTypeSizes(languageId === 'hdbmigrationtable' ? withoutMarkers(text) : text, platforms, out);
  return out;
}
