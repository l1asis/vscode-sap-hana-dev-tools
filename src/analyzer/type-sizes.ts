/**
 * `HANA-LINT-417`: a data type whose length, precision or scale is outside the limits of the type `[XSC]` `[XSA]`
 * `[HDI]` `[CLOUD]`.
 *
 * Reads the column definitions of tables and table types, the declared types of routines, `CAST(... AS <type>)` and the
 * columns of a Classic key-value `.hdbtable` / `.hdbstructure`. The limits come from `type-conversions.json` (generated
 * `type-catalog.ts`): those that a system confirmed for a position, else those of the guides.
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
import { CONFIRMED_LENGTHS, SQL_DATA_TYPES, TYPE_ALIASES, type DataTypeEntry, type LengthPlace } from './type-catalog';
import type { AnalyzerDiagnostic } from './types';

const RULE = 'HANA-LINT-417';

/** Where a type stands (§18.2): as a column of a table, or at one of the other positions, in a routine or outside. */
interface Place {
  readonly at: 'column' | LengthPlace;
  readonly inRoutine?: boolean;
}

const COLUMN: Place = { at: 'column' };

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

/** The largest length of the type at a position that is no column of a table, where a system of `platform` confirmed it. */
function confirmedLength(type: string, { at }: Place, platform: PlatformId): number | undefined {
  if (at === 'column') return undefined;
  return CONFIRMED_LENGTHS.find((c) => availableOn(c.platforms, [platform]) && c.types[type])?.types[type][at];
}

/** The length `size` of `<name>(<size>)` when it is outside the limits on `platform` (§18.2). */
function lengthMisfit(name: string, entry: DataTypeEntry, size: SizeArgument, place: Place, platform: PlatformId): Finding | undefined {
  const { min, max, sqlscriptMax } = entry.length!;
  const confirmed = confirmedLength(entry.name, place, platform);
  // CAST takes any length below the largest one, 0 and negative ones included (§18.1)
  if (confirmed !== undefined && place.at === 'cast') return size.value > confirmed ? outside(size, 'length', name, 0, confirmed) : undefined;
  return outside(size, 'length', name, min, confirmed ?? (place.inRoutine ? sqlscriptMax : undefined) ?? max);
}

/** The first size of `<name>(<sizes>)` outside the limits of `entry` on `platform` (§18.3). */
function misfit(name: string, entry: DataTypeEntry, sizes: readonly SizeArgument[], place: Place, platform: PlatformId): Finding | undefined {
  const [first, scale] = sizes;
  if (entry.length) {
    return sizes.length === 1 ? lengthMisfit(name, entry, first, place, platform) : undefined;
  }
  if (!entry.precision) return undefined;
  const precision = outside(first, 'precision', name, entry.precision.min, entry.precision.max);
  if (precision || !scale || !entry.scale) return precision;
  const max = entry.scale.max === 'precision' ? first.value : entry.scale.max;
  return outside(scale, 'scale', `${name} with precision ${first.value}`, entry.scale.min, max);
}

/** The finding of a type on every platform of the set that has it; `undefined` when one of them accepts it. */
function misfitOnAll(name: string, sizes: readonly SizeArgument[], place: Place, platforms: TargetPlatforms | undefined): Finding | undefined {
  const found = platformSet(platforms).flatMap((p) => {
    const entry = entryOn(name, p);
    return entry ? [misfit(name, entry, sizes, place, p)] : [];
  });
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

/** The position of the type at `k`, a part of the declared type that starts at the offset `start` (§18.2). */
function declaredPlace(code: readonly Token[], k: number, start: number, library: boolean): LengthPlace {
  let first = k;
  while (first > 0 && code[first - 1].start >= start) first--;
  if (/^(?:TABLE|ROW)$/.test(up(code[first]))) return 'tableColumn';
  if (up(code[closeOf(code, k + 1) + 1]) === 'ARRAY') return 'arrayElement';
  return library ? 'libraryVariable' : 'variable';
}

/** The token indexes at which a checked type starts, with their place. */
function typePositions(text: string): { code: readonly Token[]; places: ReadonlyMap<number, Place> } {
  const table = sqlScriptSymbolsOf(text);
  const code = table.tokens.filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const places = new Map<number, Place>();
  // the values of the parameters of an `SQL FUNCTION` belong to the query around it
  const bodies = [...table.routines, ...table.sqlFunctions.map((f) => ({ start: f.bodyStart, end: f.end }))];
  const spans = [
    ...table.symbols.flatMap((s) => (s.detail.type ? [{ ...s.detail.type, library: s.kind === 'library-variable' }] : [])),
    ...[...table.routines, ...table.sqlFunctions].flatMap((r) => (r.returns ? [{ ...r.returns, library: false }] : [])),
  ];
  const within = <T extends SqlScriptSpan>(list: readonly T[], t: Token): T | undefined => list.find((s) => t.start >= s.start && t.end <= s.end);

  code.forEach((t, k) => {
    if (t.type !== 'word') return;
    const word = up(t);
    if (word === 'CAST' && code[k + 1]?.text === '(' && code[k - 1]?.text !== '.') {
      const as = findTop(code, k + 2, closeOf(code, k + 1), 'AS');
      if (as >= 0) places.set(as + 1, { at: 'cast', inRoutine: within(bodies, t) !== undefined });
      return;
    }
    const span = SIZED_TYPES.has(word) && code[k + 1]?.text === '(' && !places.has(k) ? within(spans, t) : undefined;
    if (span) {
      places.set(k, { at: declaredPlace(code, k, span.start, span.library), inRoutine: true });
      return;
    }
    const open = columnListAt(code, k);
    if (open < 0) return;
    for (const column of columnDefinitions(code, open, closeOf(code, open))) places.set(column.type[0], COLUMN);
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
      misfit(name, entry, [first], COLUMN, 'xsc') ?? (scale && entry.precision ? outside(scale, 'scale', name, entry.scale?.min ?? 0, entry.precision.max) : undefined);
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
