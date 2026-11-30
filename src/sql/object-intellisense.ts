/**
 * Completion, hover and signature help for schema-qualified catalog objects: the `_SYS_STATISTICS` views,
 * tables and procedures, and the PAL / APL / BFL procedures of `_SYS_AFL` and `SAP_PA_APL`.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §7. Pure TypeScript, no VS Code dependency.
 */
import { ALL_PLATFORMS, availableOn, onlyPlatform, unavailableNote, type TargetPlatforms } from '../analyzer/target-platforms';
import {
  AFL_PROCEDURES,
  SYSTEM_VIEWS,
  type AflProcedureEntry,
  type AflProcedureParam,
  type SystemViewColumn,
  type SystemViewEntry,
} from './schema-objects';

export type CatalogObject =
  | { readonly type: 'view'; readonly entry: SystemViewEntry }
  | { readonly type: 'afl'; readonly entry: AflProcedureEntry };

export interface ObjectCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly kind: 'view' | 'procedure';
  readonly detail: string;
  readonly documentation: string;
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

export interface ObjectSignature {
  readonly label: string;
  readonly documentation: string;
  readonly parameters: readonly { readonly label: string; readonly documentation: string }[];
}

const BY_SCHEMA = new Map<string, CatalogObject[]>();
for (const entry of SYSTEM_VIEWS) push(entry.schema, { type: 'view', entry });
for (const entry of AFL_PROCEDURES) push(entry.schema, { type: 'afl', entry });
function push(schema: string, o: CatalogObject): void {
  const list = BY_SCHEMA.get(schema) ?? [];
  list.push(o);
  BY_SCHEMA.set(schema, list);
}

/** Schemas the catalogs know: `_SYS_STATISTICS`, `_SYS_AFL`, `SAP_PA_APL`. */
export const CATALOG_SCHEMAS: readonly string[] = [...BY_SCHEMA.keys()];


/** Unquoted names compare upper-case; a quoted name compares as written (`"sap.pa.apl.base::CREATE_MODEL"`). */
function findObject(schema: string, name: string, quoted: boolean): CatalogObject | undefined {
  const list = BY_SCHEMA.get(schema);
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
    .map((c, i) => `  ${c.name} ${c.type}${i < columns.length - 1 ? ',' : ''}${c.unit ? `  -- ${c.unit}` : ''}`)
    .join('\n');
}

/** The platform badges of an entry, then the note of sql-intellisense.md §11.5 when it is outside the target set. */
function platformLines(head: string, platforms: readonly string[], target: TargetPlatforms): string[] {
  const note = unavailableNote(platforms, target);
  return [`${head} · ${badges(platforms)}`, ...(note ? [note] : [])];
}

function viewMarkdown(v: SystemViewEntry, target: TargetPlatforms): string {
  const kind = v.kind === 'table' ? 'table' : v.kind === 'procedure' ? 'procedure' : 'view';
  const cloudFirst = onlyPlatform(target, 'cloud');
  const columns = cloudFirst && v.cloudColumns ? v.cloudColumns : v.columns;
  const lines = [
    columns
      ? `\`\`\`sql\n${qualified(v.schema, v.name)} (\n${columnLines(columns)}\n)\n\`\`\``
      : `\`\`\`sql\nCALL ${qualified(v.schema, v.name)};\n\`\`\``,
    ...platformLines(`_Embedded statistics service ${kind}_`, v.platforms, target),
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
  return lines.join('\n\n');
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

export function objectMarkdown(o: CatalogObject, target: TargetPlatforms = ALL_PLATFORMS): string {
  return o.type === 'view' ? viewMarkdown(o.entry, target) : aflMarkdown(o.entry, target);
}

// ---------------------------------------------------------------------------
// completion
// ---------------------------------------------------------------------------

/**
 * Object names after `<schema>.` or inside `<schema>."` for a cataloged schema. `beforeCursor` is the raw text up to
 * the cursor (comments and strings already excluded by the caller).
 */
export function getObjectCompletions(beforeCursor: string, target: TargetPlatforms = ALL_PLATFORMS): ObjectCompletion[] | null {
  const m = new RegExp(`${PART}\\s*\\.\\s*(?:"((?:[^"]|"")*)|([A-Za-z0-9_$#]*))$`).exec(beforeCursor);
  if (!m) return null;
  const schema = schemaOf(m[1], m[2]);
  const list = BY_SCHEMA.get(schema);
  if (!list) return null;
  const inQuotes = m[3] !== undefined;
  const typed = (inQuotes ? m[3] : m[4]) ?? '';
  const replaceEnd = beforeCursor.length;
  const replaceStart = replaceEnd - typed.length;
  const out: ObjectCompletion[] = [];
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
    const isProc = o.type === 'afl' || o.entry.kind === 'procedure';
    out.push({
      label: name,
      insertText: inQuotes || bare ? name : `"${name}"`,
      kind: isProc ? 'procedure' : 'view',
      detail:
        o.type === 'afl'
          ? `${o.entry.library} procedure${o.entry.signatures?.length ? ` · ${o.entry.signatures[0].length} parameters` : ''}`
          : `${o.entry.kind}${o.entry.columns ? ` · ${o.entry.columns.length} columns` : ''}`,
      documentation: objectMarkdown(o, target),
      replaceStart,
      replaceEnd,
    });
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
    // Only the name part shows the card; the schema part is left to the SQL hover.
    const nameStart = end - (quoted ? m[3].length + 2 : m[4].length);
    if (offset < nameStart) return null;
    return { markdown: objectMarkdown(o, target), start: nameStart, end };
  }
  return null;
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
