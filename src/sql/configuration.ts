/**
 * `ALTER SYSTEM ALTER CONFIGURATION` statements and the configuration parameter catalog.
 *
 * Shared by the SQL IntelliSense (completion and hover inside the statement's string literals) and the
 * `HANA-LINT-201`..`206` rules. Pure TypeScript, no VS Code dependency.
 * Spec: docs/specs/diagnostics/configuration-rules.md.
 */
import { ALL_PLATFORMS, availableOn, onlyPlatform, targetsOnPremise, targetsPlatform, type TargetPlatforms } from '../analyzer/target-platforms';
import { tokenize, type Token } from '../formatter/tokenizer';
import {
  CONFIG_PARAMETERS,
  type ConfigLayer,
  type ConfigParameterEntry,
  type ConfigParameterValues,
} from './config-parameters';

/** What a string literal of the statement names. */
export type ConfigStringRole = 'file' | 'layer' | 'layerName' | 'section' | 'key' | 'value' | 'comment';

export interface ConfigString {
  readonly role: ConfigStringRole;
  /** Offsets of the literal, quotes included. */
  readonly start: number;
  readonly end: number;
  /** Content without quotes, `''` unescaped. */
  readonly value: string;
  /** Offset of the first content character. */
  readonly contentStart: number;
  /** Offset after the last content character (before the closing quote, or `end` when unterminated). */
  readonly contentEnd: number;
  /** Index of the `(<section>, <key>) [= <value>]` entry the literal belongs to. */
  readonly entry?: number;
}

export interface ConfigEntry {
  readonly section?: ConfigString;
  readonly key?: ConfigString;
  readonly value?: ConfigString;
}

export interface ConfigStatement {
  readonly start: number;
  readonly end: number;
  readonly action?: 'SET' | 'UNSET';
  readonly file?: ConfigString;
  readonly layer?: ConfigString;
  readonly layerName?: ConfigString;
  readonly entries: readonly ConfigEntry[];
  readonly strings: readonly ConfigString[];
}

/** Where the next string literal would go when the cursor is not inside one. */
export interface ConfigSlot {
  readonly statement: ConfigStatement;
  readonly role: ConfigStringRole;
  readonly entry?: number;
}

const isWord = (t: Token | undefined, w: string): boolean => t?.type === 'word' && t.text.toUpperCase() === w;
const isPunct = (t: Token | undefined, p: string): boolean => (t?.type === 'punct' || t?.type === 'op') && t.text === p;

function toConfigString(t: Token, role: ConfigStringRole, entry?: number): ConfigString {
  const closed = t.text.length >= 2 && t.text.endsWith("'") && !/(^|[^'])('')+$/.test(t.text.slice(1));
  const contentEnd = closed ? t.end - 1 : t.end;
  const raw = t.text.slice(1, closed ? -1 : undefined);
  return {
    role,
    start: t.start,
    end: t.end,
    value: raw.replace(/''/g, "'"),
    contentStart: t.start + 1,
    contentEnd,
    ...(entry !== undefined ? { entry } : {}),
  };
}

interface ParseResult {
  readonly statement: ConfigStatement;
  /** Role of a literal that would start at the end of the parsed tokens. */
  readonly next?: { readonly role: ConfigStringRole; readonly entry?: number };
}

/** Parses one statement from `tokens[i]` (`ALTER`); stops at `;` or at the first token outside the syntax. */
function parseStatement(tokens: readonly Token[], i: number): { result: ParseResult; next: number } {
  const start = tokens[i].start;
  let j = i + 4; // ALTER SYSTEM ALTER CONFIGURATION
  const strings: ConfigString[] = [];
  const entries: Array<{ section?: ConfigString; key?: ConfigString; value?: ConfigString }> = [];
  let file: ConfigString | undefined;
  let layer: ConfigString | undefined;
  let layerName: ConfigString | undefined;
  let action: 'SET' | 'UNSET' | undefined;
  let next: ParseResult['next'];
  let end = tokens[i + 3].end;

  const take = (s: ConfigString): void => {
    strings.push(s);
    end = s.end;
  };

  // ( <filename>, <layer> [, <layer_name>] )
  if (isPunct(tokens[j], '(')) {
    end = tokens[j].end;
    j++;
    const headerRoles: ConfigStringRole[] = ['file', 'layer', 'layerName'];
    let index = 0;
    next = { role: 'file' };
    while (j < tokens.length && !isPunct(tokens[j], ')') && !isPunct(tokens[j], ';')) {
      const t = tokens[j];
      if (t.type === 'string' && index < headerRoles.length) {
        const s = toConfigString(t, headerRoles[index]);
        if (s.role === 'file') file = s;
        else if (s.role === 'layer') layer = s;
        else layerName = s;
        take(s);
        next = undefined;
      } else if (isPunct(t, ',')) {
        index++;
        end = t.end;
        next = index < headerRoles.length ? { role: headerRoles[index] } : undefined;
      } else {
        end = t.end;
        next = undefined;
      }
      j++;
    }
    if (isPunct(tokens[j], ')')) {
      end = tokens[j].end;
      next = undefined;
      j++;
    }
  }

  // { SET | UNSET } ( <section>, <key> ) [ = <value> ] [, ...]
  if (isWord(tokens[j], 'SET') || isWord(tokens[j], 'UNSET')) {
    action = tokens[j].text.toUpperCase() as 'SET' | 'UNSET';
    end = tokens[j].end;
    j++;
    for (;;) {
      if (!isPunct(tokens[j], '(')) break;
      const entry = entries.length;
      const current: { section?: ConfigString; key?: ConfigString; value?: ConfigString } = {};
      entries.push(current);
      end = tokens[j].end;
      next = { role: 'section', entry };
      j++;
      let index = 0;
      while (j < tokens.length && !isPunct(tokens[j], ')') && !isPunct(tokens[j], ';')) {
        const t = tokens[j];
        if (t.type === 'string' && index < 2) {
          const s = toConfigString(t, index === 0 ? 'section' : 'key', entry);
          if (index === 0) current.section = s;
          else current.key = s;
          take(s);
          next = undefined;
        } else if (isPunct(t, ',')) {
          index++;
          end = t.end;
          next = index === 1 ? { role: 'key', entry } : undefined;
        } else {
          end = t.end;
          next = undefined;
        }
        j++;
      }
      if (!isPunct(tokens[j], ')')) break;
      end = tokens[j].end;
      next = undefined;
      j++;
      if (isPunct(tokens[j], '=')) {
        end = tokens[j].end;
        next = { role: 'value', entry };
        j++;
        if (tokens[j]?.type === 'string') {
          current.value = toConfigString(tokens[j], 'value', entry);
          take(current.value);
          next = undefined;
          j++;
        } else if (tokens[j]) {
          next = undefined;
        }
      }
      if (!isPunct(tokens[j], ',')) break;
      end = tokens[j].end;
      next = undefined;
      j++;
    }
  }

  // [ WITH RECONFIGURE ] [ COMMENT <comment_string> ]
  if (isWord(tokens[j], 'WITH') && isWord(tokens[j + 1], 'RECONFIGURE')) {
    end = tokens[j + 1].end;
    j += 2;
  }
  if (isWord(tokens[j], 'COMMENT')) {
    end = tokens[j].end;
    j++;
    if (tokens[j]?.type === 'string') {
      take(toConfigString(tokens[j], 'comment'));
      j++;
    }
  }

  const statement: ConfigStatement = {
    start,
    end,
    ...(action ? { action } : {}),
    ...(file ? { file } : {}),
    ...(layer ? { layer } : {}),
    ...(layerName ? { layerName } : {}),
    entries,
    strings,
  };
  while (j < tokens.length && !isPunct(tokens[j], ';')) j++;
  return { result: { statement, ...(next ? { next } : {}) }, next: j };
}

function codeTokens(text: string): Token[] {
  return tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
}

function parseAll(tokens: readonly Token[]): ParseResult[] {
  const out: ParseResult[] = [];
  let atStart = true;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (
      atStart &&
      isWord(t, 'ALTER') &&
      isWord(tokens[i + 1], 'SYSTEM') &&
      isWord(tokens[i + 2], 'ALTER') &&
      isWord(tokens[i + 3], 'CONFIGURATION')
    ) {
      const { result, next } = parseStatement(tokens, i);
      out.push(result);
      i = next;
      atStart = true;
      continue;
    }
    // A statement starts after `;`, at the top of the file, or after a SQLScript block keyword.
    atStart = isPunct(t, ';') || isWord(t, 'BEGIN') || isWord(t, 'THEN') || isWord(t, 'ELSE') || isWord(t, 'DO');
  }
  return out;
}

/** Every `ALTER SYSTEM ALTER CONFIGURATION` statement of `text`. */
export function parseConfigurationStatements(text: string): readonly ConfigStatement[] {
  return parseAll(codeTokens(text)).map((r) => r.statement);
}

/** The literal under `offset` (quotes included), with its statement. */
export function configStringAt(
  text: string,
  offset: number
): { statement: ConfigStatement; string: ConfigString } | null {
  for (const statement of parseConfigurationStatements(text)) {
    if (offset < statement.start || offset > statement.end) continue;
    const s = statement.strings.find((x) => offset > x.start && offset <= x.contentEnd);
    if (s) return { statement, string: s };
  }
  return null;
}

/**
 * Completion context at `offset`: the literal the cursor is inside (`'glo|`), or the slot a new literal would fill
 * (`SET (|`, `, |`, `= |`). Parses the text before the cursor only, so an unterminated literal counts.
 */
export function configCompletionContext(
  text: string,
  offset: number
): { statement: ConfigStatement; string?: ConfigString; slot?: ConfigSlot } | null {
  const tokens = codeTokens(text.slice(0, offset));
  const results = parseAll(tokens);
  const last = results[results.length - 1];
  if (!last) return null;
  const { statement } = last;
  const lastToken = tokens[tokens.length - 1];
  // Only the statement's own last token may precede the cursor (nothing it skipped up to `;`).
  if (!lastToken || lastToken.end !== statement.end) return null;
  if (lastToken.end === offset) {
    const s = statement.strings[statement.strings.length - 1];
    if (s && s.end === offset && s.contentEnd === offset) return { statement, string: s };
  }
  if (!last.next) return null;
  return { statement, slot: { statement, role: last.next.role, ...(last.next.entry !== undefined ? { entry: last.next.entry } : {}) } };
}

// ---------------------------------------------------------------------------
// catalog lookup
// ---------------------------------------------------------------------------

const globRe = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i');
const GLOB_CACHE = new Map<string, RegExp>();
/** Case-insensitive name match; `*` in the catalog name matches any characters. */
export const nameMatches = (pattern: string, name: string): boolean => {
  if (!pattern.includes('*')) return pattern.toLowerCase() === name.toLowerCase();
  let re = GLOB_CACHE.get(pattern);
  if (!re) GLOB_CACHE.set(pattern, (re = globRe(pattern)));
  return re.test(name);
};

/** `<service>.ini` stands for the ini file of any service, which excludes `global.ini`. */
export function fileMatches(p: ConfigParameterEntry, file: string): boolean {
  const f = file.trim().toLowerCase();
  return p.files.some((x) => x.toLowerCase() === f || (x === '<service>.ini' && f.endsWith('.ini') && f !== 'global.ini'));
}

/** Whether the reference of a platform in the target set documents the parameter (sql-intellisense.md §11.4). */
export function documentedFor(p: ConfigParameterEntry, target: TargetPlatforms): boolean {
  return availableOn(p.platforms, target);
}

/** Values of one edition: the Cloud values when `cloud` is true, the Platform values otherwise. */
export function editionValues(p: ConfigParameterEntry, cloud: boolean): ConfigParameterValues {
  const base: ConfigParameterValues = {
    type: p.type,
    ...(p.default !== undefined ? { default: p.default } : {}),
    ...(p.unit !== undefined ? { unit: p.unit } : {}),
    ...(p.restrictions !== undefined ? { restrictions: p.restrictions } : {}),
    ...(p.layers !== undefined ? { layers: p.layers } : {}),
    restart: p.restart,
    systemManaged: p.systemManaged,
  };
  if (!cloud || !p.cloud) return base;
  const merged: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(p.cloud)) {
    if (v === '' || (Array.isArray(v) && v.length === 0)) delete merged[k];
    else merged[k] = v;
  }
  return merged as unknown as ConfigParameterValues;
}

/** The editions to check a value against: Cloud when `cloud` is in the set, Platform when `xsc` or `hdi` is. */
export function editionsFor(p: ConfigParameterEntry, target: TargetPlatforms): ConfigParameterValues[] {
  const onPrem = p.platforms.some((x) => x !== 'CLOUD');
  const cloud = p.platforms.includes('CLOUD');
  const out: ConfigParameterValues[] = [];
  if (onPrem && targetsOnPremise(target)) out.push(editionValues(p, false));
  if (cloud && targetsPlatform(target, 'cloud')) out.push(editionValues(p, true));
  if (out.length === 0) out.push(editionValues(p, cloud && !onPrem));
  return out;
}

/** Parameters of `file` (all files when `file` is undefined) documented for the target. */
export function parametersOf(file: string | undefined, target: TargetPlatforms): ConfigParameterEntry[] {
  return CONFIG_PARAMETERS.filter((p) => documentedFor(p, target) && (file === undefined || fileMatches(p, file)));
}

/** Catalog entries for `(file, section, key)`; concrete entries before templates. */
export function findParameters(
  file: string | undefined,
  section: string,
  key: string,
  target: TargetPlatforms = ALL_PLATFORMS
): ConfigParameterEntry[] {
  const hits = CONFIG_PARAMETERS.filter(
    (p) =>
      documentedFor(p, target) &&
      (file === undefined || fileMatches(p, file)) &&
      nameMatches(p.section, section) &&
      nameMatches(p.key, key)
  );
  return hits.sort((a, b) => Number(Boolean(a.template)) - Number(Boolean(b.template)));
}

/** Whether `section` is a documented section of `file` (a template section matches by pattern). */
export function sectionKnown(file: string | undefined, section: string, target: TargetPlatforms = ALL_PLATFORMS): boolean {
  return parametersOf(file, target).some((p) => nameMatches(p.section, section));
}

/** Ini file names the catalog lists (without the `<service>.ini` placeholder). */
export function knownFiles(target: TargetPlatforms = ALL_PLATFORMS): string[] {
  const files = new Set<string>();
  for (const p of parametersOf(undefined, target)) for (const f of p.files) if (f !== '<service>.ini') files.add(f);
  return [...files].sort();
}

/** Layers of the statement syntax: `SYSTEM` is not valid in SAP HANA Cloud, so a Cloud-only set drops it. */
export function statementLayers(target: TargetPlatforms): readonly ConfigLayer[] {
  return onlyPlatform(target, 'cloud') ? ['HOST', 'DATABASE'] : ['SYSTEM', 'HOST', 'DATABASE'];
}

// ---------------------------------------------------------------------------
// value restrictions
// ---------------------------------------------------------------------------

export type RestrictionPart =
  | { readonly kind: 'set'; readonly values: readonly string[] }
  | {
      readonly kind: 'range';
      readonly min?: number;
      readonly max?: number;
      readonly minInclusive: boolean;
      readonly maxInclusive: boolean;
    };

/**
 * Parses the reference notation: `{a,b}` lists, `[a,b]` inclusive and `(a,b)` exclusive bounds, `-` an open bound,
 * several parts separated by commas. A doubled bracket (`{{a,b}}`, `[[0,128]]`) is read like a single one: the
 * references do not say what the doubling means. Returns null for text outside the notation.
 */
export function parseRestriction(text: string): RestrictionPart[] | null {
  const parts: RestrictionPart[] = [];
  let i = 0;
  const s = text.trim();
  while (i < s.length) {
    const c = s[i];
    if (c === ',' || c === ' ') {
      i++;
      continue;
    }
    if (c === '{') {
      let open = 0;
      while (s[i] === '{') {
        open++;
        i++;
      }
      const close = s.indexOf('}', i);
      if (close < 0) return null;
      parts.push({ kind: 'set', values: s.slice(i, close).split(',').map((v) => v.trim()).filter(Boolean) });
      i = close;
      while (s[i] === '}' && open-- > 0) i++;
      continue;
    }
    if (c === '[' || c === '(') {
      const minInclusive = c === '[';
      while (s[i] === '[' || s[i] === '(') i++;
      let j = i;
      while (j < s.length && s[j] !== ']' && s[j] !== ')') j++;
      if (j >= s.length) return null;
      const bounds = s.slice(i, j).split(',').map((v) => v.trim());
      let k = j;
      while (s[k] === ']' || s[k] === ')') k++;
      const maxInclusive = s[k - 1] === ']';
      if (bounds.length !== 2) return null;
      const num = (v: string): number | undefined | null =>
        v === '-' || v === '' ? undefined : /^[+-]?\d+(\.\d+)?$/.test(v) ? Number(v) : null;
      const min = num(bounds[0]);
      const max = num(bounds[1]);
      if (min === null || max === null) return null;
      parts.push({
        kind: 'range',
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        minInclusive,
        maxInclusive,
      });
      i = k;
      continue;
    }
    return null;
  }
  return parts.length > 0 ? parts : null;
}

const NUMBER_RE = /^[+-]?\d+(\.\d+)?$/;

/** true / false, or undefined when the notation cannot decide (a non-numeric value against ranges only). */
export function satisfiesRestriction(value: string, parts: readonly RestrictionPart[]): boolean | undefined {
  const v = value.trim();
  const sets = parts.filter((p): p is Extract<RestrictionPart, { kind: 'set' }> => p.kind === 'set');
  const ranges = parts.filter((p): p is Extract<RestrictionPart, { kind: 'range' }> => p.kind === 'range');
  const inSets = (x: string): boolean =>
    sets.some((p) => p.values.some((y) => y.toLowerCase() === x.toLowerCase() || (NUMBER_RE.test(x) && NUMBER_RE.test(y) && Number(x) === Number(y))));
  if (NUMBER_RE.test(v)) {
    const n = Number(v);
    if (inSets(v)) return true;
    return ranges.some(
      (r) =>
        (r.min === undefined || (r.minInclusive ? n >= r.min : n > r.min)) &&
        (r.max === undefined || (r.maxInclusive ? n <= r.max : n < r.max))
    );
  }
  if (sets.length === 0) return undefined;
  const items = v.split(',').map((x) => x.trim()).filter(Boolean);
  if (items.every(inSets)) return true;
  return ranges.length > 0 ? undefined : false;
}

const NUMERIC_TYPE_RE = /^(TINYINT|SMALLINT|INTEGER|BIGINT|FLOAT|DOUBLE)\b/;
const NUMBER_LIKE_RE = /^[+-]?\d+(\.\d+)?%?$/;

/** Allowed set values of an edition (for completion), lower-case duplicates removed. */
export function allowedValues(v: ConfigParameterValues): string[] {
  const out: string[] = [];
  if (v.type === 'BOOLEAN') out.push('true', 'false');
  const parts = v.restrictions ? parseRestriction(v.restrictions) : null;
  for (const p of parts ?? []) if (p.kind === 'set') out.push(...p.values);
  const seen = new Set<string>();
  return out.filter((x) => !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase()));
}

/** Why `value` breaks the edition's type or restriction, or null. */
export function valueProblem(value: string, v: ConfigParameterValues): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parts = v.restrictions ? parseRestriction(v.restrictions) : null;
  if (parts) {
    const ok = satisfiesRestriction(trimmed, parts);
    if (ok === false) return `allowed: \`${v.restrictions}\``;
    if (ok === true) return null;
  }
  if (NUMERIC_TYPE_RE.test(v.type) && !trimmed.split(',').every((x) => NUMBER_LIKE_RE.test(x.trim()))) {
    return `type \`${v.type}\` expects a number`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// hover card
// ---------------------------------------------------------------------------

const badges = (p: ConfigParameterEntry): string => p.platforms.map((x) => `\`[${x}]\``).join(' ');

function valuesTable(v: ConfigParameterValues): string[] {
  const rows: string[] = [`- Type: \`${v.type}\`${v.unit ? ` (${v.unit})` : ''}`];
  if (v.default !== undefined) {
    rows.push(v.default.includes('\n') ? `- Default:\n\n  \`\`\`text\n  ${v.default.split('\n').join('\n  ')}\n  \`\`\`` : `- Default: \`${v.default}\``);
  }
  if (v.restrictions) rows.push(`- Allowed: \`${v.restrictions}\``);
  if (v.layers) rows.push(`- Layers: ${v.layers.map((l) => `\`${l}\``).join(', ')} only`);
  rows.push(`- ${v.restart ? 'Takes effect after a restart' : 'Takes effect without a restart'}`);
  if (v.systemManaged) rows.push('- Managed by the system: not meant to be changed by users');
  return rows;
}

/** Hover card of one parameter (spec §3.2). */
export function formatParameterMarkdown(p: ConfigParameterEntry, target: TargetPlatforms = ALL_PLATFORMS): string {
  const onPrem = p.platforms.some((x) => x !== 'CLOUD');
  const primaryCloud = onlyPlatform(target, 'cloud') || !onPrem;
  const v = editionValues(p, primaryCloud);
  const lines = [
    `\`\`\`ini\n; ${p.files.join(', ')}\n[${p.section}]\n${p.key} = ${v.default !== undefined && !v.default.includes('\n') ? v.default : ''}\n\`\`\``,
    `_Configuration parameter${p.template ? ' template (`*` matches any characters)' : ''}_ · ${badges(p)}`,
    valuesTable(v).join('\n'),
  ];
  if (p.cloud && onPrem) {
    const other = editionValues(p, !primaryCloud);
    const changed = Object.keys(p.cloud)
      .map((k) => {
        const val = (other as unknown as Record<string, unknown>)[k];
        const shown = Array.isArray(val) ? val.join(', ') : val === undefined ? '(none)' : String(val).replace(/\n/g, '; ');
        return `\`${k}\` ${shown}`;
      })
      .join(' · ');
    lines.push(`**${primaryCloud ? 'SAP HANA Platform' : 'SAP HANA Cloud'}:** ${changed}`);
  }
  return lines.join('\n\n');
}
