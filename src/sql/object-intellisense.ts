/**
 * Completion, hover and signature help for the objects of the reference catalogs: the `_SYS_STATISTICS` views,
 * tables and procedures, the `SYS` system and monitoring views and `DUMMY` (qualified, through `PUBLIC.`, or bare
 * through their public synonyms), and the PAL / APL / BFL procedures of `_SYS_AFL` and `SAP_PA_APL`.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §7. Pure TypeScript, no VS Code dependency.
 */
import { ALL_PLATFORMS, availableOn, onlyPlatform, unavailableNote, type TargetPlatforms } from '../analyzer/target-platforms';
import type { ResultColumn, ResultColumns, SystemViewReader } from '../analyzer/query-columns';
import { parseSqlType } from '../analyzer/sqlscript-types';
import { tokenize, type Token } from '../formatter/tokenizer';
import { objectPositionAt } from './workspace-intellisense';
import type * as SchemaObjects from './schema-objects';
import type { AflProcedureEntry, AflProcedureParam, SystemViewColumn, SystemViewEntry } from './schema-objects';

export type CatalogObject =
  | { readonly type: 'view'; readonly entry: SystemViewEntry }
  | { readonly type: 'afl'; readonly entry: AflProcedureEntry };

export interface ObjectCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly kind: 'view' | 'procedure';
  readonly detail: string;
  readonly documentation: string;
  readonly deprecated?: boolean;
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

/** The completions after `<schema>.`: the schema as written (upper-cased when bare) and whether the name is quoted. */
export interface ObjectCompletions {
  readonly schema: string;
  readonly schemaQuoted: boolean;
  readonly items: readonly ObjectCompletion[];
}

export interface ObjectSignature {
  readonly label: string;
  readonly documentation: string;
  readonly parameters: readonly { readonly label: string; readonly documentation: string }[];
}

/** How a `SYS` object was written: its own schema, `PUBLIC.` or a bare name (sql-intellisense.md §7.4). */
export type ObjectReach = 'schema' | 'public' | 'bare';

/** `hanasql.sql.systemObjects` (sql-intellisense.md §7.6). */
export type SystemObjectsMode = 'all' | 'qualified';

interface CatalogIndex {
  /** Objects per schema: `_SYS_STATISTICS`, `SYS`, `_SYS_AFL`, `SAP_PA_APL`. */
  readonly bySchema: ReadonlyMap<string, readonly CatalogObject[]>;
  /** `SYS` objects by exact name: the bare-name lookup. */
  readonly sysByName: ReadonlyMap<string, CatalogObject>;
}

let catalogIndex: CatalogIndex | undefined;

/**
 * The catalogs, loaded on first use: the generated module holds about a megabyte of column lists, which would
 * otherwise be parsed when the extension activates (sql-intellisense.md §7.2).
 */
function catalog(): CatalogIndex {
  if (catalogIndex) return catalogIndex;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { SYSTEM_VIEWS, AFL_PROCEDURES } = require('./schema-objects') as typeof SchemaObjects;
  const bySchema = new Map<string, CatalogObject[]>();
  const push = (schema: string, o: CatalogObject): void => {
    const list = bySchema.get(schema) ?? [];
    list.push(o);
    bySchema.set(schema, list);
  };
  for (const entry of SYSTEM_VIEWS) push(entry.schema, { type: 'view', entry });
  for (const entry of AFL_PROCEDURES) push(entry.schema, { type: 'afl', entry });
  const sysByName = new Map<string, CatalogObject>((bySchema.get('SYS') ?? []).map((o) => [o.entry.name, o]));
  return (catalogIndex = { bySchema, sysByName });
}

/** `PUBLIC.<name>` is the public synonym of a `SYS` object. */
const SCHEMA_ALIASES: ReadonlyMap<string, string> = new Map([['PUBLIC', 'SYS']]);

/** Unquoted names compare upper-case; a quoted name compares as written (`"sap.pa.apl.base::CREATE_MODEL"`). */
function findObject(schema: string, name: string, quoted: boolean): CatalogObject | undefined {
  const list = catalog().bySchema.get(SCHEMA_ALIASES.get(schema) ?? schema);
  if (!list) return undefined;
  return list.find((o) => (quoted ? o.entry.name === name : o.entry.name.toUpperCase() === name.toUpperCase()));
}

/** A name part: a `"..."` quoted identifier keeps its case, a bare identifier is folded to upper case. */
const PART = String.raw`(?:"((?:[^"]|"")+)"|([A-Za-z_][A-Za-z0-9_$#]*))`;
const schemaOf = (quoted: string | undefined, bare: string | undefined): string =>
  quoted !== undefined ? quoted.replace(/""/g, '"') : (bare ?? '').toUpperCase();

// ---------------------------------------------------------------------------
// cards
// ---------------------------------------------------------------------------

const badges = (platforms: readonly string[]): string => platforms.map((p) => `\`[${p}]\``).join(' ');
const qualified = (schema: string, name: string): string =>
  `${schema}.${/^[A-Z_][A-Z0-9_]*$/.test(name) ? name : `"${name}"`}`;

function columnLines(columns: readonly SystemViewColumn[]): string {
  return columns
    .map((c, i) => `  ${c.name}${c.type ? ` ${c.type}` : ''}${i < columns.length - 1 ? ',' : ''}${c.unit ? `  -- ${c.unit}` : ''}`)
    .join('\n');
}

/** The platform badges of an entry, then the note of sql-intellisense.md §11.5 when it is outside the target set. */
function platformLines(head: string, platforms: readonly string[], target: TargetPlatforms): string[] {
  const note = unavailableNote(platforms, target);
  return [`${head} · ${badges(platforms)}`, ...(note ? [note] : [])];
}

/** The kind line of a view card. */
function viewKind(v: SystemViewEntry): string {
  const kind = v.kind === 'table' ? 'table' : v.kind === 'procedure' ? 'procedure' : 'view';
  if (v.schema !== 'SYS') return `Embedded statistics service ${kind}`;
  if (v.kind === 'table') return 'System table';
  return v.name.startsWith('M_') ? 'Monitoring view' : 'System view';
}

/**
 * The columns a card lists: with `cloud` alone, the Cloud list. A `SYS` view stores no Cloud list when it differs
 * only by the `VARCHAR` synonym, which SAP HANA Cloud names `NVARCHAR` (SPEC_RULES.md §C.3).
 */
function shownColumns(v: SystemViewEntry, cloudFirst: boolean): readonly SystemViewColumn[] | undefined {
  if (!cloudFirst) return v.columns;
  if (v.cloudColumns) return v.cloudColumns;
  if (v.schema !== 'SYS' || !v.columns) return v.columns;
  return v.columns.map((c) => (c.type?.startsWith('VARCHAR') ? { ...c, type: `N${c.type}` } : c));
}

function viewMarkdown(v: SystemViewEntry, target: TargetPlatforms, reach: ObjectReach): string {
  const cloudFirst = onlyPlatform(target, 'cloud');
  const columns = shownColumns(v, cloudFirst);
  const name = qualified(v.schema, v.name);
  const lines = [
    columns
      ? `\`\`\`sql\n${name} (\n${columnLines(columns)}\n)\n\`\`\``
      : v.kind === 'procedure'
        ? `\`\`\`sql\nCALL ${name};\n\`\`\``
        : `\`\`\`sql\n${name}\n\`\`\``,
    ...platformLines(`_${viewKind(v)}_`, v.platforms, target),
  ];
  if (v.cloudColumns && v.columns) {
    const other = cloudFirst ? v.columns : v.cloudColumns;
    const shown = new Set((columns ?? []).map((c) => c.name));
    const otherNames = new Set(other.map((c) => c.name));
    const only = other.filter((c) => !shown.has(c.name)).map((c) => `\`${c.name}\``);
    const missing = (columns ?? []).filter((c) => !otherNames.has(c.name)).map((c) => `\`${c.name}\``);
    const edition = cloudFirst ? 'SAP HANA Platform' : 'SAP HANA Cloud';
    const parts = [only.length ? `adds ${only.join(', ')}` : '', missing.length ? `has no ${missing.join(', ')}` : ''].filter(Boolean);
    if (parts.length) lines.push(`**${edition}:** ${parts.join('; ')}.`);
  }
  if (v.deprecated) lines.push(columns ? '**Deprecated.**' : '**Deprecated.** The guide lists no columns.');
  if (v.note) lines.push(v.note);
  if (reach === 'bare') lines.push(`Public synonym of \`${name}\`; an object of this name in the current schema comes first.`);
  if (reach === 'public') lines.push(`Public synonym of \`${name}\`.`);
  return lines.join('\n\n');
}

// ---------------------------------------------------------------------------
// columns (sql-intellisense.md §7.3, §7.4)
// ---------------------------------------------------------------------------

/** Integer types that a revision of the database may widen. */
const NARROW_INTEGER = /^(?:TINYINT|SMALLINT|INTEGER)$/;

const certainTypeLists = new Map<SystemViewEntry, ReadonlyMap<string, string>>();

/**
 * What the diagnostics rely on of the types of the columns of `v` (type-rules.md §6.4), by column: the type without its
 * length, when both editions print the same one; else `''`.
 */
function certainTypes(v: SystemViewEntry): ReadonlyMap<string, string> {
  let out = certainTypeLists.get(v) as Map<string, string> | undefined;
  if (!out) {
    out = new Map();
    // SAP HANA Cloud prints `NVARCHAR` for its synonym `VARCHAR`
    const same = (a: string, b: string): boolean => a === b || (/^N?VARCHAR$/.test(a) && /^N?VARCHAR$/.test(b));
    for (const c of [...(v.columns ?? []), ...(v.cloudColumns ?? [])]) {
      const type = parseSqlType((c.type ?? '').replace(/\(.*$/, '').trim());
      const name = type.kind === 'scalar' && type.name && !NARROW_INTEGER.test(type.name) ? type.name : '';
      const other = out.get(c.name);
      out.set(c.name, other === undefined ? name : same(other, name) ? other : '');
    }
    certainTypeLists.set(v, out);
  }
  return out;
}

/**
 * The columns of `v`: those of the shown list, then those that only the other edition has. `everything`: also the ones
 * that no target platform has. `bare`: the name that led to `v` has no schema, so the diagnostics rely on nothing.
 */
function viewColumns(v: SystemViewEntry, target: TargetPlatforms, everything: boolean, bare: boolean): ResultColumns | undefined {
  const cloudFirst = onlyPlatform(target, 'cloud');
  const shown = shownColumns(v, cloudFirst);
  if (!shown) return undefined;
  const names = new Set(shown.map((c) => c.name));
  const other = (v.cloudColumns && (cloudFirst ? v.columns : v.cloudColumns)) ?? [];
  const has = (list: readonly SystemViewColumn[] | undefined, name: string): boolean => !!list?.some((c) => c.name === name);
  const columns = [...shown, ...other.filter((c) => !names.has(c.name))].flatMap((c): ResultColumn[] => {
    const platforms = v.cloudColumns ? v.platforms.filter((p) => has(p === 'CLOUD' ? v.cloudColumns : v.columns, c.name)) : v.platforms;
    if (!everything && !availableOn(platforms, target)) return [];
    const type = c.type ?? '';
    return [{ name: c.name, type, sqlType: type, certainType: bare ? '' : certainTypes(v).get(c.name)!, card: () => viewColumnMarkdown(v, c, platforms, target) }];
  });
  // the guides need not print the columns in the order of the database catalog
  return { columns, complete: true, leading: columns.length, ordered: false, revisable: true };
}

function viewColumnMarkdown(v: SystemViewEntry, c: SystemViewColumn, platforms: readonly string[], target: TargetPlatforms): string {
  const code = `${c.name}${c.type ? ` ${c.type}` : ''}${c.unit ? `  -- ${c.unit}` : ''}`;
  return [`\`\`\`sql\n${code}\n\`\`\``, ...platformLines(`_Column of \`${qualified(v.schema, v.name)}\`_`, platforms, target)].join('\n\n');
}

/**
 * The system views that a statement reads. `mode`: whether a bare name may stand for one. `everything`: their columns
 * include those that no target platform has.
 */
export function systemViewReader(target: TargetPlatforms, mode: SystemObjectsMode, everything = false): SystemViewReader {
  return (ref) => {
    if (ref.schema === undefined && mode === 'qualified') return undefined;
    const schema = ref.schema === undefined ? 'SYS' : (SCHEMA_ALIASES.get(ref.schema) ?? ref.schema);
    const { bySchema, sysByName } = catalog();
    const o = schema === 'SYS' ? sysByName.get(ref.name) : bySchema.get(schema)?.find((x) => x.entry.name === ref.name);
    if (o?.type !== 'view') return undefined;
    const { entry } = o;
    return {
      name: qualified(entry.schema, entry.name),
      schema: entry.schema,
      view: entry.name,
      result: everything || availableOn(entry.platforms, target) ? viewColumns(entry, target, everything, ref.schema === undefined) : undefined,
      card: () => viewMarkdown(entry, target, ref.schema === undefined ? 'bare' : SCHEMA_ALIASES.has(ref.schema) ? 'public' : 'schema'),
    };
  };
}

const paramLabel = (p: AflProcedureParam): string => `${p.direction} ${p.name}`;
const paramDoc = (p: AflProcedureParam): string =>
  `${p.direction === 'IN' ? 'Input' : p.direction === 'OUT' ? 'Output' : 'Input and output'} ${p.kind === 'table' ? 'table' : 'value'}`;

const LIBRARY_LABELS: Readonly<Record<AflProcedureEntry['library'], string>> = {
  PAL: 'Predictive Analysis Library (PAL) procedure',
  APL: 'Automated Predictive Library (APL) procedure',
  BFL: 'Business Function Library (BFL) procedure',
};

function aflSignatureLabel(p: AflProcedureEntry, sig: readonly AflProcedureParam[]): string {
  return `${qualified(p.schema, p.name)}(${sig.map(paramLabel).join(', ')})`;
}

function aflMarkdown(p: AflProcedureEntry, target: TargetPlatforms): string {
  const sigs = p.signatures ?? [];
  const code = sigs.length
    ? sigs.map((s) => `CALL ${aflSignatureLabel(p, s)};`).join('\n')
    : `CALL ${qualified(p.schema, p.name)}(...);`;
  const lines = [`\`\`\`sql\n${code}\n\`\`\``, ...platformLines(`_${LIBRARY_LABELS[p.library]}_`, p.platforms, target)];
  if (!sigs.length) lines.push('The guide prints no parameter table for this procedure.');
  return lines.join('\n\n');
}

export function objectMarkdown(o: CatalogObject, target: TargetPlatforms = ALL_PLATFORMS, reach: ObjectReach = 'schema'): string {
  return o.type === 'view' ? viewMarkdown(o.entry, target, reach) : aflMarkdown(o.entry, target);
}

// ---------------------------------------------------------------------------
// completion
// ---------------------------------------------------------------------------

function toCompletion(
  o: CatalogObject,
  insertText: string,
  target: TargetPlatforms,
  reach: ObjectReach,
  replaceStart: number,
  replaceEnd: number
): ObjectCompletion {
  const isProc = o.type === 'afl' || o.entry.kind === 'procedure';
  return {
    label: o.entry.name,
    insertText,
    kind: isProc ? 'procedure' : 'view',
    detail:
      o.type === 'afl'
        ? `${o.entry.library} procedure${o.entry.signatures?.length ? ` · ${o.entry.signatures[0].length} parameters` : ''}`
        : `${o.entry.kind}${o.entry.columns ? ` · ${o.entry.columns.length} columns` : ''}`,
    documentation: objectMarkdown(o, target, reach),
    ...(o.type === 'view' && o.entry.deprecated ? { deprecated: true } : {}),
    replaceStart,
    replaceEnd,
  };
}

/**
 * Object names after `<schema>.` or inside `<schema>."` for a cataloged schema or `PUBLIC`. `beforeCursor` is the raw
 * text up to the cursor (comments and strings already excluded by the caller).
 */
export function getObjectCompletions(beforeCursor: string, target: TargetPlatforms = ALL_PLATFORMS): ObjectCompletions | null {
  const m = new RegExp(`${PART}\\s*\\.\\s*(?:"((?:[^"]|"")*)|([A-Za-z0-9_$#]*))$`).exec(beforeCursor);
  if (!m) return null;
  const schema = schemaOf(m[1], m[2]);
  const list = catalog().bySchema.get(SCHEMA_ALIASES.get(schema) ?? schema);
  if (!list) return null;
  const reach: ObjectReach = SCHEMA_ALIASES.has(schema) ? 'public' : 'schema';
  const inQuotes = m[3] !== undefined;
  const typed = (inQuotes ? m[3] : m[4]) ?? '';
  const replaceEnd = beforeCursor.length;
  const replaceStart = replaceEnd - typed.length;
  const items: ObjectCompletion[] = [];
  for (const o of list) {
    if (!availableOn(o.entry.platforms, target)) continue;
    const name = o.entry.name;
    const bare = /^[A-Z_][A-Z0-9_]*$/.test(name);
    if (!inQuotes && !bare) {
      // `SAP_PA_APL.` + a quoted name: insert the quotes.
      if (typed) continue;
    }
    const matches = inQuotes ? name.startsWith(typed) : name.toUpperCase().startsWith(typed.toUpperCase());
    if (!matches) continue;
    items.push(toCompletion(o, inQuotes || bare ? name : `"${name}"`, target, reach, replaceStart, replaceEnd));
  }
  return { schema, schemaQuoted: m[1] !== undefined, items };
}

/** Characters a bare name needs before the `SYS` objects are offered (sql-intellisense.md §7.3). */
const BARE_MIN_PREFIX = 2;

/**
 * A relation that a query reads (sql-intellisense.md §7.3): after `FROM`, `JOIN` or a `FROM` list `,`. The other
 * relation positions write or define a name (`INSERT INTO`, `UPDATE`, `CREATE TABLE`, `SELECT ... INTO <var>`), which
 * a system view never is.
 */
function isReadPosition(code: readonly Token[], k: number): boolean {
  const prev = code[k - 1];
  if (!prev || objectPositionAt(code, k) !== 'relation') return false;
  const w = prev.type === 'word' ? prev.text.toUpperCase() : '';
  return w === 'FROM' || w === 'JOIN' || prev.text === ',';
}

/**
 * `SYS` objects for a bare name in a read position (sql-intellisense.md §7.3): `FROM M_T|`. `hidden` holds the
 * upper-case names of the workspace objects in the list, which hide a system object of the same name.
 */
export function getBareSystemObjectCompletions(
  text: string,
  offset: number,
  target: TargetPlatforms = ALL_PLATFORMS,
  hidden: ReadonlySet<string> = new Set()
): ObjectCompletion[] {
  let start = offset;
  while (start > 0 && /[A-Za-z0-9_$#]/.test(text[start - 1])) start--;
  const typed = text.slice(start, offset);
  if (typed.length < BARE_MIN_PREFIX || !/^[A-Za-z_]/.test(typed)) return [];
  const before = codeOf(text.slice(0, start));
  if (!isReadPosition(before, before.length)) return [];
  const upper = typed.toUpperCase();
  const out: ObjectCompletion[] = [];
  for (const o of catalog().bySchema.get('SYS') ?? []) {
    const name = o.entry.name;
    if (!name.startsWith(upper) || hidden.has(name) || !availableOn(o.entry.platforms, target)) continue;
    out.push(toCompletion(o, name, target, 'bare', start, offset));
  }
  return out;
}

// ---------------------------------------------------------------------------
// hover
// ---------------------------------------------------------------------------

/**
 * The catalog object whose name covers `offset` in `<schema>.<name>` (either part may be quoted), or null.
 */
export function getObjectHover(
  text: string,
  offset: number,
  target: TargetPlatforms = ALL_PLATFORMS
): { markdown: string; start: number; end: number } | null {
  // Scan the line around the cursor: qualified names never span lines in the catalogs' schemas.
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  const lineEndRaw = text.indexOf('\n', offset);
  const lineEnd = lineEndRaw < 0 ? text.length : lineEndRaw;
  const line = text.slice(lineStart, lineEnd);
  const re = new RegExp(`${PART}\\s*\\.\\s*${PART}`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const start = lineStart + m.index;
    const end = start + m[0].length;
    if (offset < start || offset > end) continue;
    const schema = schemaOf(m[1], m[2]);
    const quoted = m[3] !== undefined;
    const name = quoted ? m[3].replace(/""/g, '"') : m[4];
    const o = findObject(schema, name, quoted);
    if (!o) continue;
    // `SYS.<name>(` and `SYS.<name>:` are a built-in function or library of the same name (§7.4).
    if (o.entry.schema === 'SYS' && /^\s*[(:]/.test(text.slice(end))) return null;
    // Only the name part shows the card; the schema part is left to the SQL hover.
    const nameStart = end - (quoted ? m[3].length + 2 : m[4].length);
    if (offset < nameStart) return null;
    const reach: ObjectReach = SCHEMA_ALIASES.has(schema) ? 'public' : 'schema';
    return { markdown: objectMarkdown(o, target, reach), start: nameStart, end };
  }
  return null;
}

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';
const isName = (t: Token | undefined): t is Token => t?.type === 'word' || t?.type === 'qident';
const upWord = (t: Token | undefined): string => (t?.type === 'word' ? t.text.toUpperCase() : '');

function codeOf(text: string): Token[] {
  return tokenize(text, { collapseFormatOff: false }).filter(isCode);
}

/** A name token as the database compares it: a bare word upper-cased, a quoted one as written. */
const nameOf = (t: Token): string => (t.type === 'qident' ? t.text.slice(1, -1).replace(/""/g, '"') : t.text.toUpperCase());

/** The index after the `)` that closes the `(` at `k`, or -1. */
function skipParens(code: readonly Token[], k: number): number {
  let depth = 0;
  for (let i = k; i < code.length; i++) {
    if (code[i].text === '(') depth++;
    else if (code[i].text === ')' && --depth === 0) return i + 1;
  }
  return -1;
}

/** Names of the common table expressions of the statement around code index `k`: `WITH <name> [(...)] AS (`. */
function commonTableNames(code: readonly Token[], k: number): Set<string> {
  let s = k;
  while (s > 0 && code[s - 1].text !== ';') s--;
  let e = k;
  while (e < code.length && code[e].text !== ';') e++;
  const out = new Set<string>();
  for (let i = s; i < e; i++) {
    const prev = code[i - 1];
    if (!isName(code[i]) || !prev || !(upWord(prev) === 'WITH' || upWord(prev) === 'RECURSIVE' || prev.text === ',')) continue;
    let j = i + 1;
    if (code[j]?.text === '(') j = skipParens(code, j);
    if (j > 0 && upWord(code[j]) === 'AS' && code[j + 1]?.text === '(') out.add(nameOf(code[i]));
  }
  return out;
}

/**
 * The `SYS` object of a bare name under `offset` in a read position (sql-intellisense.md §7.4): `FROM DUMMY`,
 * `JOIN "M_TABLES"`. Not before `(` (a table function), not a qualified part, not a common table expression of the
 * statement. The caller tries the workspace index first.
 */
export function getBareSystemObjectHover(
  text: string,
  offset: number,
  target: TargetPlatforms = ALL_PLATFORMS
): { markdown: string; start: number; end: number } | null {
  const code = codeOf(text);
  const k = code.findIndex((t) => offset >= t.start && offset <= t.end && isName(t));
  if (k < 0) return null;
  const tok = code[k];
  const glued = (a: Token | undefined, b: Token | undefined): boolean => !!a && !!b && a.end === b.start;
  if (code[k - 1]?.text === '.' && glued(code[k - 1], tok)) return null;
  if (code[k + 1]?.text === '.' && glued(tok, code[k + 1])) return null;
  if (code[k + 1]?.text === '(') return null;
  if (!isReadPosition(code, k)) return null;
  const name = nameOf(tok);
  const o = catalog().sysByName.get(name);
  if (!o || commonTableNames(code, k).has(name)) return null;
  return { markdown: objectMarkdown(o, target, 'bare'), start: tok.start, end: tok.end };
}

// ---------------------------------------------------------------------------
// signature help
// ---------------------------------------------------------------------------

/** Procedure signatures for a call whose `(` is at the end of `beforeParen` (`CALL _SYS_AFL.PAL_KMEANS(`). */
export function getObjectSignatures(beforeParen: string, target: TargetPlatforms = ALL_PLATFORMS): ObjectSignature[] | null {
  const m = new RegExp(`${PART}\\s*\\.\\s*${PART}\\s*$`).exec(beforeParen);
  if (!m) return null;
  const quoted = m[3] !== undefined;
  const o = findObject(schemaOf(m[1], m[2]), quoted ? m[3].replace(/""/g, '"') : m[4], quoted);
  if (!o || o.type !== 'afl' || !o.entry.signatures?.length) return null;
  const p = o.entry;
  return p.signatures!.map((sig) => ({
    label: aflSignatureLabel(p, sig),
    documentation: platformLines(`_${LIBRARY_LABELS[p.library]}_`, p.platforms, target).join('\n\n'),
    parameters: sig.map((a) => ({ label: paramLabel(a), documentation: paramDoc(a) })),
  }));
}
