import {
  availableOn,
  platformSet,
  samePlatforms,
  targetsPlatform,
  unavailableNote,
  type TargetPlatforms,
} from '../analyzer/target-platforms';
import {
  SQL_BUILT_IN_LIBRARIES,
  SQL_FUNCTIONS,
  SQL_GRAPH_BODY_FUNCTIONS,
  SQL_CURSOR_ATTRIBUTES,
  SQL_KEYWORD_ENTRIES,
  SQL_KEYWORDS_MAP,
  SQL_LIBRARY_MEMBERS,
  SQL_SYSTEM_VARIABLES,
  type SqlBuiltinLibraryInfo,
  type SqlFunctionEntry,
  type SqlFunctionParamDoc,
  type SqlKeywordEntry,
  type SqlKeywordForm,
} from './sql-catalog';
import { KNOWN_LANGUAGES } from '../analyzer/keyword-sets';
import { type CaseMode } from '../formatter/options';
import { isLabeledWord } from '../formatter/tokenizer';
import { sqlBlock, syntaxBlock } from './card-text';
import { getConfigCompletions, getConfigHover } from './config-intellisense';
import {
  getBareSystemObjectCompletions,
  getBareSystemObjectHover,
  getObjectCompletions,
  getObjectHover,
  getObjectSignatures,
  systemViewReader,
  type ObjectCompletion,
  type SystemObjectsMode,
} from './object-intellisense';
import { SchemaIndex, type IndexedObject } from '../analyzer/schema-index';
import { inputParameterCompletions, inputParameterHover } from './input-parameters';
import {
  activeWorkspaceParameter,
  getWorkspaceCompletions,
  getAliasHover,
  getWorkspaceHover,
  getWorkspaceSignatures,
  type DatabaseNames,
  type WorkspaceCompletion,
} from './workspace-intellisense';
import { typeFactsMarkdown } from './type-facts';
import { keywordForms, keywordFormsAt, listedForms } from './keyword-forms';
import { isInOtherLanguageBody, sqlNameStarts } from './sql-tokens';
import { blockLineAt } from './block-owner';
import { callTypesAt } from './call-types';
import { getSqlScriptSymbolHover, getSqlScriptVariables, isInSqlScriptRoutine } from '../analyzer/sqlscript-hover';
import { SQL_LANGUAGES } from '../formatter/dispatch';
import {
  BLOCK_SNIPPETS,
  blockSnippetBody,
  blockSnippetPosition,
  caseBlockSnippet,
  isBlockSnippetAllowed,
  previewBlockSnippet,
  type BlockSnippet,
} from './block-snippets';

/**
 * `[XSC]` languages whose `<Name>` template parameters get no SQL hover or completion (sql-intellisense.md §1.1,
 * artifact-registry.md §4.2).
 */
export const SQL_TEMPLATE_LANGUAGES: readonly string[] = ['proceduretemplate'];

/**
 * Every language with SQL completion, hover and signature help (sql-intellisense.md §1.1): the formatted SQL languages,
 * VS Code's `sql`, and SQL bodies that are not formatted as SQL (`[XSC]` templates, `[HDI]` migration tables).
 * Dual-mode languages are in SQL mode only when `isDesignTimeConfigOrKvMode` is false.
 */
export const SQL_INTELLISENSE_LANGUAGES: readonly string[] = [
  ...new Set([...SQL_LANGUAGES, 'sql', ...SQL_TEMPLATE_LANGUAGES, 'hdbmigrationtable']),
];

export interface SqlIntelliSenseOptions {
  readonly keywordCase?: CaseMode;
  readonly functionCase?: CaseMode;
  readonly dataTypeCase?: CaseMode;
  /** The resolved target platform set (§11); missing or empty counts as every platform. */
  readonly targetPlatforms?: TargetPlatforms;
  /** `<Name>` is a template parameter, not SQL: no hover on it, no completion right after `<` (§1.1). */
  readonly templatePlaceholders?: boolean;
  /** Offer block snippets (§9, `hanasql.sql.blockSnippets`). Default `true`. */
  readonly blockSnippets?: boolean;
  /** The file is a SQL script whose top level takes any statement (`hanasql`, `sql`), not an artifact (§9.2). Default `true`. */
  readonly topLevelStatements?: boolean;
  /** The workspace schema index (workspace-index.md §6); absent when the index is off. */
  readonly schemaIndex?: SchemaIndex;
  /** The names of the connected database (`docs/specs/connectivity/editor-catalog.md` §5); its objects come through `schemaIndex`. */
  readonly database?: DatabaseNames;
  /** The key of the document in `schemaIndex` (its URI): the types of a call do not read its own objects there (§6.6). */
  readonly schemaIndexFile?: string;
  /** `SYS` objects for bare names too (`all`, default) or only after `SYS.` / `PUBLIC.` (§7.6). */
  readonly systemObjects?: SystemObjectsMode;
  /** The language of the document, which says how its top level reads (§17.5). Default `hanasql`. */
  readonly languageId?: string;
  /** How the card of a keyword leads to its other uses (§2.11). Without it, the card does not name them. */
  readonly keywordUses?: KeywordUses;
}

/** The other uses of the keyword that starts at `start`. */
export interface KeywordUses {
  /** Whether the card lists all uses; it has a link to them otherwise. */
  readonly shown: (start: number) => boolean;
  /** The target of that link. */
  readonly link: (start: number) => string;
}

export type SqlCompletionKind =
  | 'snippet'
  | 'keyword'
  | 'type'
  | 'constant'
  | 'function'
  | 'variable'
  | 'module'
  | 'file'
  | 'property'
  | 'view'
  | 'field'
  | 'relation'
  /** A word of the file. */
  | 'text';

export interface SqlCompletionCandidate {
  readonly label: string;
  readonly insertText: string;
  readonly isSnippet?: boolean;
  readonly filterText?: string;
  readonly kind: SqlCompletionKind;
  readonly detail: string;
  readonly documentation: string;
  readonly deprecated?: string;
  /** An object of the database whose card is not there yet. */
  readonly databaseObject?: IndexedObject;
  readonly sortPrefix: string;
  readonly replaceStart?: number;
  readonly replaceEnd?: number;
}

export interface SqlHoverResult {
  readonly markdown: string;
  readonly start: number;
  readonly end: number;
  /** The Markdown has the link of {@link KeywordUses}. */
  readonly usesLink?: true;
}

export interface SqlSignatureParamInfo {
  readonly label: string;
  readonly documentation: string;
}

export interface SqlSignatureInfo {
  readonly label: string;
  readonly documentation: string;
  readonly deprecated?: string;
  readonly parameters: readonly SqlSignatureParamInfo[];
}

export interface SqlSignatureHelpResult {
  readonly signatures: readonly SqlSignatureInfo[];
  readonly activeSignature: number;
  readonly activeParameter: number;
}

export interface SqlLocalVariable {
  readonly name: string;
  readonly declarationKind: 'IN' | 'OUT' | 'INOUT' | 'DECLARE' | 'FOR';
  readonly dataType: string;
}

const SQL_IDENT_RE = /[a-zA-Z0-9_$#]/;

/** Characters of a template parameter name: `<[A-Za-z_][A-Za-z0-9_]*>`, as in the `proceduretemplate.injection` grammar. */
const PLACEHOLDER_CHAR_RE = /[A-Za-z0-9_]/;
const PLACEHOLDER_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Start of the placeholder-name characters that end at `offset`. */
function placeholderNameStart(text: string, offset: number): number {
  let start = offset;
  while (start > 0 && PLACEHOLDER_CHAR_RE.test(text[start - 1])) start--;
  return start;
}

/** True when `offset` touches the name of a complete `<Name>` template parameter. */
function isOnTemplatePlaceholder(text: string, offset: number): boolean {
  const start = placeholderNameStart(text, offset);
  let end = offset;
  while (end < text.length && PLACEHOLDER_CHAR_RE.test(text[end])) end++;
  return start > 0 && text[start - 1] === '<' && text[end] === '>' && PLACEHOLDER_NAME_RE.test(text.slice(start, end));
}

/** True when the word typed before `offset` follows a `<` directly (`FROM <Ta|`), so it is a template parameter. */
function isTypingTemplatePlaceholder(text: string, offset: number): boolean {
  const start = placeholderNameStart(text, offset);
  return start < offset && start > 0 && text[start - 1] === '<' && PLACEHOLDER_NAME_RE.test(text.slice(start, offset));
}

interface SqlScanState {
  readonly masked: string;
  readonly inComment: boolean;
  readonly inString: boolean;
  readonly inDoubleQuote: boolean;
}

/**
 * Masks SQL comments (`--`, `//`, `/* *\/`), single-quoted strings (`'...'`),
 * and double-quoted identifiers (`"..."`) while preserving character offsets.
 */
function scanSqlToMask(text: string, cursorOffset?: number): SqlScanState {
  const chars = text.split('');
  const limit = cursorOffset !== undefined ? cursorOffset : text.length;
  let i = 0;
  let inComment = false;
  let inString = false;
  let inDoubleQuote = false;

  while (i < chars.length) {
    const c = chars[i];
    const next = chars[i + 1] ?? '';

    if ((c === '-' && next === '-') || (c === '/' && next === '/')) {
      const start = i;
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < chars.length && chars[i] !== '\n') {
        chars[i] = ' ';
        i++;
      }
      if (cursorOffset !== undefined && limit > start && limit <= i) {
        inComment = true;
      }
      continue;
    }

    if (c === '/' && next === '*') {
      const start = i;
      chars[i] = ' ';
      chars[i + 1] = ' ';
      i += 2;
      while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
        if (chars[i] !== '\n') chars[i] = ' ';
        i++;
      }
      if (i + 1 < chars.length) {
        chars[i] = ' ';
        chars[i + 1] = ' ';
        i += 2;
        if (cursorOffset !== undefined && limit > start && limit <= i) {
          inComment = true;
        }
      } else if (cursorOffset !== undefined && limit > start) {
        inComment = true;
      }
      continue;
    }

    if (c === '\'' || c === '"') {
      const quote = c;
      const start = i;
      i++;
      while (i < chars.length) {
        if (chars[i] === quote) {
          if (chars[i + 1] === quote) {
            chars[i] = ' ';
            chars[i + 1] = ' ';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        if (chars[i] !== '\n') chars[i] = ' ';
        i++;
      }
      // If string is unclosed, mask runs to EOF so cursor past start is inside string
      const closed = i > start + 1 && text[i - 1] === quote;
      const effectiveEnd = closed ? i : chars.length + 1;
      if (cursorOffset !== undefined && limit > start && limit < effectiveEnd) {
        if (quote === '\'') inString = true;
        else inDoubleQuote = true;
      }
      continue;
    }

    i++;
  }

  return { masked: chars.join(''), inComment, inString, inDoubleQuote };
}

function applyCase(canonicalUpper: string, mode: CaseMode | undefined): string {
  return mode === 'lower' ? canonicalUpper.toLowerCase() : canonicalUpper;
}

const FUNCTIONS_BY_NAME: ReadonlyMap<string, SqlFunctionEntry> = new Map(
  SQL_FUNCTIONS.map((f) => [f.name.toUpperCase(), f])
);

/** GraphScript built-ins named like SQL words (`SOURCE`, `INTEGER`, `TO_INTEGER`): only inside graph bodies (§6.5). */
const GRAPH_BODY_FUNCTIONS_BY_NAME: ReadonlyMap<string, SqlFunctionEntry> = new Map(
  SQL_GRAPH_BODY_FUNCTIONS.map((f) => [f.name.toUpperCase(), f])
);

/**
 * `true` when `offset` of the masked text lies in a GraphScript body `[XSA]` `[HDI]` `[CLOUD]`: after the first `BEGIN`
 * that follows a `LANGUAGE GRAPH` header and before the first `END` that is not `END TRAVERSE [ALL]`. GraphScript
 * blocks use braces, so the body nests no `BEGIN` or `CASE` (sql-sqlscript.md §3.4.1).
 */
export function isInGraphBody(masked: string, offset: number): boolean {
  let header = -1;
  for (const m of masked.matchAll(/\bLANGUAGE\s+GRAPH\b/gi)) {
    if (m.index >= offset) break;
    header = m.index + m[0].length;
  }
  if (header < 0) return false;
  const begin = /\bBEGIN\b/gi;
  begin.lastIndex = header;
  const b = begin.exec(masked);
  if (!b || b.index + b[0].length > offset) return false;
  const end = /\bEND\b(?!\s+TRAVERSE\b)/gi;
  end.lastIndex = b.index + b[0].length;
  const e = end.exec(masked);
  return !e || offset <= e.index;
}

const LIBRARIES_BY_NAME = new Map(
  SQL_BUILT_IN_LIBRARIES.map((l) => [l.name.toUpperCase(), l])
);

function parseUsingLibraries(masked: string): Map<string, string> {
  const aliases = new Map<string, string>();
  const re = /\bUSING\s+(?:SYS\s*\.\s*)?(SQLSCRIPT_[A-Z0-9_]+)(?:\s+AS\s+([a-zA-Z_][a-zA-Z0-9_$#]*))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(masked)) !== null) {
    const libName = m[1].toUpperCase();
    const aliasName = (m[2] ?? libName).toUpperCase();
    aliases.set(aliasName, libName);
  }
  return aliases;
}

/**
 * The variables that patterns find in the text before `limitOffset`: the fallback of hover and completion where the
 * SQLScript resolver reads nothing (sql-intellisense.md §8.8, §8.9).
 */
export function extractSqlLocalVariables(masked: string, limitOffset: number): readonly SqlLocalVariable[] {
  const slice = masked.slice(0, limitOffset);
  const vars = new Map<string, SqlLocalVariable>();

  // 1. Procedure / Function parameters: IN|OUT|INOUT <name> <type>
  const paramRe = /(?:^|[(,\s])(IN|OUT|INOUT)\s+([a-zA-Z_][a-zA-Z0-9_$#]*)\s+(TABLE\s*\([^)]*\)|[a-zA-Z_][a-zA-Z0-9_]*(?:\s*\([^)]*\))?(?:\s+ARRAY)?)/gi;
  let m: RegExpExecArray | null;
  while ((m = paramRe.exec(slice)) !== null) {
    const dir = m[1].toUpperCase() as 'IN' | 'OUT' | 'INOUT';
    const name = m[2];
    const dataType = m[3].replace(/\s+/g, ' ').trim();
    if (/^(CONDITION|CURSOR|HANDLER|EXIT|CONTINUE|UNDO)$/i.test(dataType)) continue;
    vars.set(name.toUpperCase(), { name, declarationKind: dir, dataType });
  }

  // 2. DECLARE <var1> [, <var2>...] [CONSTANT] <type|TABLE|CURSOR|CONDITION>
  const declRe = /\bDECLARE\s+([a-zA-Z_][a-zA-Z0-9_$#]*(?:\s*,\s*[a-zA-Z_][a-zA-Z0-9_$#]*)*)\s+(?:CONSTANT\s+)?(TABLE\s*\(|CURSOR\s+FOR|CONDITION\b|[a-zA-Z_][a-zA-Z0-9_]*(?:\s*\([^)]*\))?(?:\s+ARRAY)?)/gi;
  while ((m = declRe.exec(slice)) !== null) {
    const namesPart = m[1];
    const typeRaw = m[2].replace(/\s+/g, ' ').trim();
    if (/^(EXIT|CONTINUE|UNDO)$/i.test(namesPart.trim())) continue;
    if (/^HANDLER$/i.test(typeRaw)) continue;
    const dataType = typeRaw.endsWith('(') ? `${typeRaw}...)` : typeRaw;
    for (const part of namesPart.split(',')) {
      const name = part.trim();
      if (!name) continue;
      vars.set(name.toUpperCase(), { name, declarationKind: 'DECLARE', dataType });
    }
  }

  // 3. FOR <iterVar> IN ... numeric range loop variable
  const forRe = /\bFOR\s+([a-zA-Z_][a-zA-Z0-9_$#]*)\s+IN\b/gi;
  while ((m = forRe.exec(slice)) !== null) {
    const name = m[1];
    vars.set(name.toUpperCase(), { name, declarationKind: 'FOR', dataType: 'INTEGER' });
  }

  return [...vars.values()];
}

function getWordSpanBefore(masked: string, offset: number): { start: number; prefix: string } {
  let start = offset;
  while (start > 0 && SQL_IDENT_RE.test(masked[start - 1])) {
    start--;
  }
  return { start, prefix: masked.slice(start, offset) };
}

function nextCharIsOpenParen(text: string, offset: number): boolean {
  let i = offset;
  while (i < text.length && /\s/.test(text[i])) i++;
  return text[i] === '(';
}

/**
 * True when every signature calls the function with parentheses (`LEFT(<s>, <n>)`), so the bare word is something
 * else (`LEFT JOIN`). Niladic values (`CURRENT_DATE`), optional parentheses (`CURRENT_TIMESTAMP[(<p>)]`), methods
 * (`<geometry>.ST_Area()`) and constructors (`NEW ST_Point(...)`) do not count.
 */
function requiresCallParens(fn: SqlFunctionEntry): boolean {
  const call = new RegExp(`^${fn.name}\\s*\\(`, 'i');
  return fn.signatures.length > 0 && fn.signatures.every((s) => call.test(s.trim()));
}

function buildFunctionInsertText(casedName: string, fn: SqlFunctionEntry, text: string, offset: number): {
  insertText: string;
  isSnippet: boolean;
} {
  if (fn.isConstant || fn.kind === 'niladic' || nextCharIsOpenParen(text, offset) || !requiresCallParens(fn)) {
    return { insertText: casedName, isSnippet: false };
  }
  const alwaysZeroArg =
    fn.signatures.length > 0 && fn.signatures.every((s) => /\(\s*\)$/.test(s.trim()));
  if (alwaysZeroArg) {
    return { insertText: `${casedName}()`, isSnippet: false };
  }
  return { insertText: `${casedName}($1)`, isSnippet: true };
}

const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  aggregate: 'Aggregate function',
  window: 'Window function',
  string: 'String function',
  numeric: 'Numeric function',
  datetime: 'Datetime function',
  conversion: 'Data type conversion function',
  misc: 'Miscellaneous function',
  array: 'Array function',
  fulltext: 'Fulltext function',
  hierarchy: 'Hierarchy function',
  json: 'JSON function',
  security: 'Security function',
  series: 'Series data function',
  'text-mining': 'Text mining function',
  'text-analysis': 'Text analysis procedure',
  vector: 'Vector function',
  ai: 'AI function',
  graph: 'Graph function',
  spatial: 'Spatial function',
  'calculation-engine': 'Calculation Engine operator',
  sqlscript: 'SQLScript built-in',
  graphscript: 'GraphScript built-in',
  'graphscript-body': 'GraphScript built-in',
  'sqlscript-library': 'SQLScript library member',
};

const KIND_LABELS: Readonly<Partial<Record<SqlFunctionEntry['kind'], string>>> = {
  'table-function': 'table function',
  procedure: 'procedure',
  method: 'method',
  constructor: 'constructor',
  constant: 'constant',
  niladic: 'system value, called without parentheses',
};

const platformBadges = (platforms: readonly string[]): string => platforms.map((p) => `\`[${p}]\``).join(' ');

/** `_String function_ · [XSC] [XSA] [HDI] [CLOUD]`, `_Spatial method_ of ST_Geometry`, ... */
function functionHeadline(fn: SqlFunctionEntry): string {
  let label = CATEGORY_LABELS[fn.category] ?? 'Function';
  const kind = KIND_LABELS[fn.kind];
  if (fn.category === 'spatial' && (fn.kind === 'method' || fn.kind === 'constructor' || fn.kind === 'aggregate')) {
    label = `Spatial ${fn.kind === 'aggregate' ? 'aggregate method' : fn.kind}`;
  } else if (kind && !label.toLowerCase().includes(kind)) {
    label += `, ${kind}`;
  }
  const receiver = fn.receiverType && fn.kind === 'method' ? ` of \`${fn.receiverType}\`` : '';
  return `_${label}_${receiver} · ${platformBadges(fn.platforms)}`;
}

/** The return type on the card, that of every input type when they agree, and what stands after it: the types by input type, then the description. */
export function returnDetails(fn: Pick<SqlFunctionEntry, 'returnType' | 'returnTypes' | 'returnDescription'>): { readonly type: string; readonly text: string } {
  const byInput = Object.entries(fn.returnTypes ?? {});
  const [first, ...others] = new Set(byInput.map(([, result]) => result));
  const single = first !== undefined && others.length === 0;
  const list = others.length > 0 ? `By input type: ${byInput.map(([input, result]) => `${input} -> ${result}`).join(', ')}.` : '';
  return { type: single ? first : fn.returnType, text: [list, fn.returnDescription ?? ''].filter(Boolean).join(' ') };
}

/** What an argument may be: the `type` of the catalog, else its `accepts` in words (`character, binary or lob`). */
function paramType(p: SqlFunctionParamDoc): string {
  if (p.type) return p.type;
  const accepts = (p.accepts ?? []).filter((a) => a !== 'any');
  return accepts.length > 1 ? `${accepts.slice(0, -1).join(', ')} or ${accepts[accepts.length - 1]}` : (accepts[0] ?? '');
}

const paramMeta = (p: SqlFunctionParamDoc): string => [paramType(p), p.optional ? 'optional' : ''].filter(Boolean).join(', ');

function formatFunctionMarkdown(fn: SqlFunctionEntry, options?: SqlIntelliSenseOptions): string {
  const returns = returnDetails(fn);
  const lines = [syntaxBlock(fn.signatures.map((s) => `${s} -> ${returns.type}`)), functionHeadline(fn)];
  const note = unavailableNote(fn.platforms, options?.targetPlatforms);
  if (note) lines.push(note);
  if (fn.deprecatedInCloud && targetsPlatform(options?.targetPlatforms, 'cloud')) {
    lines.push('**@deprecated** `CE_*` calculation engine operators are not supported in SAP HANA Cloud; rewrite using standard SQL.');
  }
  if (fn.description) {
    lines.push(fn.description);
  }
  // a parameter without a type and a text is only its name, which the signature has
  const items = (fn.params ?? []).flatMap((p) => {
    const meta = paramMeta(p);
    if (!meta && !p.description) return [];
    const label = p.keyword ? `\`${p.name}\`` : `\`<${p.name}>\``;
    return [`- ${label}${meta ? ` _(${meta})_` : ''}${p.description ? `: ${p.description}` : ''}`];
  });
  if (items.length > 0) lines.push(`**Parameters**\n\n${items.join('\n')}`);
  if (fn.kind !== 'procedure' || fn.returnType !== 'VOID') {
    lines.push(`**Returns** \`${returns.type}\`${returns.text ? `: ${returns.text}` : ''}`);
  }
  return lines.join('\n\n');
}

/** The card of the built-in function `name` of `SYS`, in upper case, as hover shows it on a call in SQL. */
export function sqlFunctionCard(name: string, options?: SqlIntelliSenseOptions): string | undefined {
  const fn = SQL_FUNCTIONS.find((f) => f.library === 'SYS' && f.name === name);
  return fn && formatFunctionMarkdown(fn, options);
}

/** Card of a built-in SQLScript library (`USING SYS.SQLSCRIPT_STRING AS <alias>;`). */
function libraryMarkdown(lib: SqlBuiltinLibraryInfo, platforms: TargetPlatforms): string {
  const note = unavailableNote(lib.platforms, platforms);
  return [
    syntaxBlock([`USING ${lib.fullName} AS <alias>;`]),
    `_Built-in SQLScript library_ · ${platformBadges(lib.platforms)}`,
    ...(note ? [note] : []),
    lib.description,
  ].join('\n\n');
}

interface RoutineLanguageCard {
  readonly platforms: readonly string[];
  readonly description: string;
}

const ALL_PLATFORMS: readonly string[] = ['XSC', 'XSA', 'HDI', 'CLOUD'];
const R_CARD: RoutineLanguageCard = {
  platforms: ['XSC', 'XSA', 'HDI'],
  description:
    'R body, run by the R integration in an external R environment. The SQL Reference writes `R`; ' +
    'the R integration examples write `RLANG`. SAP HANA Cloud has no R integration.',
};

/**
 * Cards of the `routine-language` words of `sql-keywords.json` after `LANGUAGE` (sql-intellisense.md §2.8).
 * `SQL` has none: it has no documented routine language meaning and keeps its keyword card.
 */
const ROUTINE_LANGUAGE_CARDS: Readonly<Record<string, RoutineLanguageCard>> = {
  SQLSCRIPT: { platforms: ALL_PLATFORMS, description: 'SQLScript body; the default when `LANGUAGE` is left out.' },
  R: R_CARD,
  RLANG: R_CARD,
  GRAPH: { platforms: ['XSA', 'HDI', 'CLOUD'], description: 'GraphScript body.' },
  AFLLANG: {
    platforms: ALL_PLATFORMS,
    description:
      'Procedure that wraps a function of an Application Function Library (PAL, APL), ' +
      'such as one made by `SYS.AFLLANG_WRAPPER_PROCEDURE_CREATE`.',
  },
};

function formatRoutineLanguageMarkdown(
  name: string,
  card: RoutineLanguageCard,
  options?: SqlIntelliSenseOptions
): string {
  const platforms = card.platforms.map((p) => `\`[${p}]\``).join(' ');
  const note = unavailableNote(card.platforms, options?.targetPlatforms);
  return (
    `${sqlBlock(`LANGUAGE ${name}`)}\n\nSAP HANA routine language (${platforms}).\n\n${card.description}` +
    (note ? `\n\n${note}` : '')
  );
}

/** The upper-cased word before `pos` in `masked` (comments and strings already blanked), or '' when none. */
function previousWordUpper(masked: string, pos: number): string {
  let end = pos;
  while (end > 0 && /\s/.test(masked[end - 1])) end--;
  let start = end;
  while (start > 0 && SQL_IDENT_RE.test(masked[start - 1])) start--;
  return masked.slice(start, end).toUpperCase();
}

/**
 * The card of a keyword, type, constant or system variable (sql-intellisense.md §2.10). `fitting`: the forms that fit the
 * place of the word (§2.11), none when no known use fits; left out for all forms. `blockLine`: the block that the word
 * belongs to (§2.12). `uses`: the list of all uses, or the link to it.
 */
function formatKeywordMarkdown(
  entry: SqlKeywordEntry,
  options?: SqlIntelliSenseOptions,
  fitting?: readonly SqlKeywordForm[] | null,
  blockLine?: string | null,
  uses?: string
): string {
  const platforms = entry.platforms.map((p) => `\`[${p}]\``).join(' ');
  const label =
    entry.kind === 'type'
      ? 'data type'
      : entry.kind === 'sysvar'
        ? fitting?.some((f) => f.syntax.startsWith('<cursor>'))
          ? 'cursor attribute'
          : 'system variable'
        : entry.kind === 'constant'
          ? 'constant'
          : entry.kind === 'pragma'
            ? entry.hint
              ? 'pragma and hint'
              : 'pragma'
            : entry.kind === 'hint'
              ? 'hint'
              : entry.kind === 'function'
                ? 'built-in function'
                : `${entry.category} keyword`;
  const displayName = entry.kind === 'sysvar' ? `::${entry.name}` : entry.name;
  const syntaxOf = (forms: readonly SqlKeywordForm[]): string[] => forms.map((f) => f.syntax);
  const forms = entry.forms ?? [];
  const unknownUse = fitting?.length === 0;
  const parts = [syntaxBlock(unknownUse ? [displayName] : fitting ? syntaxOf(fitting) : forms.length > 0 ? syntaxOf(listedForms(entry)) : (entry.syntax ?? [displayName]))];
  if (blockLine) parts.push(blockLine);
  if (unknownUse) parts.push('No known use of this word fits here. Its uses:', syntaxBlock(syntaxOf(listedForms(entry))));
  else if (fitting && fitting.length > 0 && (fitting.length < forms.length || forms.length === 0)) parts.push(...new Set(fitting.map((f) => f.description)));
  else if (entry.description) parts.push(entry.description);
  const facts = entry.kind === 'type' ? typeFactsMarkdown(entry.name, options?.targetPlatforms) : undefined;
  if (facts) parts.push(facts);
  if (uses) parts.push(uses);
  const category = entry.hintCategory ? ` · ${entry.hintCategory}` : '';
  parts.push(`SAP HANA ${label} (${platforms})${category}.${entry.deprecated ? ' Deprecated.' : ''}`);
  const note = unavailableNote(entry.platforms, options?.targetPlatforms);
  if (note) parts.push(note);
  return parts.join('\n\n');
}

/**
 * The card of the keyword `entry` at `[start, end)`. `fitting`: the forms that fit there. When the word has other uses, the
 * card has a link to all of them or their list (§2.11), with those of GraphScript in a GraphScript body (`graph`). `word`:
 * the start of the word, without the `::` before it.
 */
function keywordHover(
  entry: SqlKeywordEntry,
  [start, end]: readonly [number, number],
  fitting: readonly SqlKeywordForm[] | null,
  options: SqlIntelliSenseOptions,
  { graph = false, blockLine, word = start }: { readonly graph?: boolean; readonly blockLine?: string | null; readonly word?: number } = {}
): SqlHoverResult {
  const all = graph ? keywordForms(entry) : listedForms(entry);
  const others = fitting?.length && all.length > 1 && all.some((f) => !fitting.includes(f)) ? options.keywordUses : undefined;
  const listed = others?.shown(word);
  const uses = others && (listed ? `**All ${all.length} uses**\n\n${syntaxBlock(all.map((f) => f.syntax))}` : `[Show all ${all.length} uses](${others.link(word)})`);
  return { markdown: formatKeywordMarkdown(entry, options, fitting, blockLine, uses), start, end, ...(others && !listed ? { usesLink: true } : {}) };
}

/**
 * True when the word at `pos` stands where a column, variable or `CAST` takes its data type (sql-intellisense.md §2.10):
 * after `AS`, or after a name that starts no expression. So `c CHAR(10)` is the type and `SELECT CHAR(65)` the function.
 */
function isInTypePosition(text: string, masked: string, pos: number): boolean {
  if (text.slice(0, pos).trimEnd().endsWith('"')) return true;
  const previous = previousWordUpper(masked, pos);
  if (!previous || previous === 'AS') return previous === 'AS';
  if (previous === 'DEFAULT' || previous === 'ESCAPE') return false;
  const scope = SQL_KEYWORDS_MAP[previous]?.scope ?? '';
  return !/^keyword\.(?:control\.flow|other\.dml|other\.logical)\./.test(scope);
}

/**
 * True when `pos` sits at the top level of a hint list, `HINT ( a, b(...), | )` (sql-intellisense.md §2.9): the innermost
 * open parenthesis before `pos` directly follows the word `HINT`. Inside a hint argument (`ROUTE_BY(t|)`) it is false.
 */
export function isInHintList(masked: string, pos: number): boolean {
  let depth = 0;
  for (let i = pos - 1; i >= 0; i--) {
    const c = masked[i];
    if (c === ')') depth++;
    else if (c === '(') {
      if (depth > 0) {
        depth--;
        continue;
      }
      return /(?:^|[^A-Za-z0-9_$#])HINT\s*$/i.test(masked.slice(Math.max(0, i - 40), i));
    } else if (c === ';') return false;
  }
  return false;
}

function toFunctionCompletion(
  fn: SqlFunctionEntry,
  text: string,
  offset: number,
  options?: SqlIntelliSenseOptions,
  sortPrefix = '2'
): SqlCompletionCandidate {
  const fnCase = options?.functionCase ?? 'upper';
  const casedName = applyCase(fn.name, fnCase);
  const { insertText, isSnippet } = buildFunctionInsertText(casedName, fn, text, offset);
  const dep =
    fn.deprecatedInCloud && targetsPlatform(options?.targetPlatforms, 'cloud')
      ? 'Deprecated in SAP HANA Cloud; prefer standard SQL.'
      : undefined;

  return {
    label: casedName,
    insertText,
    ...(isSnippet ? { isSnippet: true } : {}),
    kind: fn.isConstant ? 'constant' : 'function',
    detail: fn.isConstant ? `${fn.returnType} (${fn.library})` : `${fn.signatures[0] ?? fn.name} -> ${fn.returnType}`,
    documentation: formatFunctionMarkdown(fn, options),
    ...(dep ? { deprecated: dep } : {}),
    sortPrefix,
  };
}

function mapKeywordKind(entry: SqlKeywordEntry): SqlCompletionKind {
  switch (entry.kind) {
    case 'type':
      return 'type';
    case 'constant':
      return 'constant';
    case 'sysvar':
    case 'pragma':
      return 'variable';
    case 'function':
      return 'function';
    default:
      return 'keyword';
  }
}

/**
 * Computes offline SAP HANA SQL / SQLScript completions at `offset`.
 */
/** A catalog object as a completion candidate (§7.3). */
function fromObjectCompletion(o: ObjectCompletion, sortPrefix: string): SqlCompletionCandidate {
  return {
    label: o.label,
    insertText: o.insertText,
    filterText: o.insertText,
    kind: o.kind === 'view' ? 'view' : 'function',
    detail: o.detail,
    documentation: o.documentation,
    ...(o.deprecated ? { deprecated: 'Deprecated system view.' } : {}),
    sortPrefix,
    replaceStart: o.replaceStart,
    replaceEnd: o.replaceEnd,
  };
}

/**
 * A workspace object, column or join condition as a completion candidate, before the keywords (workspace-index.md §6.2);
 * a sequence among columns comes after them (§6.9 there).
 */
function fromWorkspaceCompletion(c: WorkspaceCompletion): SqlCompletionCandidate {
  return {
    label: c.label,
    insertText: c.insertText,
    filterText: c.filterText,
    kind: c.kind,
    detail: c.detail,
    documentation: c.documentation,
    ...(c.databaseObject ? { databaseObject: c.databaseObject } : {}),
    sortPrefix: c.kind === 'relation' ? '00' : c.last ? '0~' : '0',
    replaceStart: c.replaceStart,
    replaceEnd: c.replaceEnd,
  };
}

/** Without the workspace index, the queries and table variables of the text still give columns (workspace-index.md §6). */
export const NO_INDEX = new SchemaIndex();

export function getSqlCompletions(
  text: string,
  offset: number,
  options: SqlIntelliSenseOptions = {}
): readonly SqlCompletionCandidate[] {
  const state = scanSqlToMask(text, offset);
  if (state.inComment) return [];

  // 0. String literals of `ALTER SYSTEM ALTER CONFIGURATION` (configuration-rules.md §3.1)
  const platforms = platformSet(options.targetPlatforms);
  const config = getConfigCompletions(text, offset, platforms);
  if (config) {
    return config.map((c) => ({
      label: c.label,
      insertText: c.insertText,
      filterText: c.insertText,
      kind: c.role === 'file' ? 'file' : c.role === 'section' ? 'module' : c.role === 'key' ? 'property' : 'constant',
      detail: c.detail,
      documentation: c.documentation,
      sortPrefix: '0',
      replaceStart: c.replaceStart,
      replaceEnd: c.replaceEnd,
    }));
  }
  // 0a. The input parameters of a calculation view in its argument list (workspace-index.md §6.13)
  const quote = state.inString ? "'" : state.inDoubleQuote ? '"' : '';
  const parameters = options.schemaIndex && inputParameterCompletions(text, offset, options.schemaIndex, quote, (w) => applyCase(w, options.keywordCase));
  if (state.inString) return (parameters ?? []).map(fromWorkspaceCompletion);
  if (options.templatePlaceholders && isTypingTemplatePlaceholder(text, offset)) return [];

  // 0b. Objects of a cataloged schema after `_SYS_STATISTICS.`, `_SYS_AFL.`, `"SAP_PA_APL"."`, `SYS.`, `PUBLIC.`
  // (sql-intellisense.md §7.3). A bare `SYS.` also offers the built-in libraries and functions (step 3).
  const objects = getObjectCompletions(text.slice(0, offset), platforms);
  const sysObjects =
    objects && objects.schema === 'SYS' && !objects.schemaQuoted && !state.inDoubleQuote
      ? objects.items.map((o) => fromObjectCompletion(o, '0'))
      : null;
  if (objects && !sysObjects) return objects.items.map((o) => fromObjectCompletion(o, '0'));
  // A delimited variable name after `:"` (§8.9)
  const quotedVariable = state.inDoubleQuote ? QUOTED_VARIABLE_RE.exec(text.slice(0, offset)) : null;
  const quotedVariables = quotedVariable && getVariableCompletions(text, quotedVariable.index, offset);
  if (quotedVariables) return quotedVariables;
  // Objects and columns of the workspace schema index (workspace-index.md §6.2), columns of system views (§7.3)
  const workspace = parameters ?? getWorkspaceCompletions(
    text,
    offset,
    options.schemaIndex ?? NO_INDEX,
    state.inDoubleQuote,
    (w) => applyCase(w, options.keywordCase),
    systemViewReader(platforms, options.systemObjects ?? 'all'),
    options.database
  );
  if (state.inDoubleQuote) return (workspace ?? []).map(fromWorkspaceCompletion);

  const { masked } = state;
  const { start: wordStart, prefix } = getWordSpanBefore(masked, offset);
  const lowerPrefix = prefix.toLowerCase();
  const keywordCase = options.keywordCase ?? 'upper';
  const dataTypeCase = options.dataTypeCase ?? 'upper';

  // 1. SQLScript `::` system variables (when not preceded by identifier char, so ignores `pkg::Table`)
  if (wordStart >= 2 && masked.slice(wordStart - 2, wordStart) === '::') {
    const beforeColons = wordStart >= 3 ? masked[wordStart - 3] : '';
    if (!beforeColons || !SQL_IDENT_RE.test(beforeColons)) {
      return SQL_SYSTEM_VARIABLES
        .filter((v) => availableOn(v.platforms, platforms))
        .filter((v) => !lowerPrefix || v.name.toLowerCase().startsWith(lowerPrefix))
        .map((v) => {
          const cased = applyCase(v.name, keywordCase);
          return {
            label: `::${cased}`,
            insertText: `::${cased}`,
            filterText: `::${cased}`,
            kind: 'variable' as const,
            detail: 'SQLScript system variable',
            documentation: formatKeywordMarkdown(v, options),
            sortPrefix: '0',
            replaceStart: wordStart - 2,
            replaceEnd: offset,
          };
        });
    }
    return [];
  }

  // 2. Colon context: `<libAlias>:<member>` OR `:<localVar>`
  if (wordStart >= 1 && masked[wordStart - 1] === ':') {
    const colonPos = wordStart - 1;
    const isLibMember = colonPos > 0 && SQL_IDENT_RE.test(masked[colonPos - 1]);
    if (isLibMember) {
      let aliasStart = colonPos;
      while (aliasStart > 0 && SQL_IDENT_RE.test(masked[aliasStart - 1])) aliasStart--;
      const aliasUpper = masked.slice(aliasStart, colonPos).toUpperCase();
      const aliasMap = parseUsingLibraries(masked);
      const resolvedLib = aliasMap.get(aliasUpper) ?? (SQL_LIBRARY_MEMBERS[aliasUpper] ? aliasUpper : undefined);
      if (!resolvedLib) return [];
      const members = SQL_LIBRARY_MEMBERS[resolvedLib] ?? [];
      return members
        .filter((m) => availableOn(m.platforms, platforms))
        .filter((m) => !lowerPrefix || m.name.toLowerCase().startsWith(lowerPrefix))
        .map((m) => toFunctionCompletion(m, text, offset, options, '0'));
    }

    const visible = getVariableCompletions(text, colonPos, offset);
    if (visible) return visible;
    return extractSqlLocalVariables(masked, wordStart)
      .filter((v) => !lowerPrefix || v.name.toLowerCase().startsWith(lowerPrefix))
      .map((v) => ({
        label: `:${v.name}`,
        insertText: v.name,
        filterText: v.name,
        kind: 'variable' as const,
        detail: `${v.declarationKind} ${v.dataType}`,
        documentation: sqlBlock(`(${v.declarationKind}) :${v.name} ${v.dataType}`),
        sortPrefix: '0',
        replaceStart: wordStart,
        replaceEnd: offset,
      }));
  }

  // 3. `USING [SYS.]` or `SYS.` built-in SQLScript libraries
  const beforeWord = masked.slice(0, wordStart);
  const isUsingContext = /(?:^|[\s;])USING\s+(?:SYS\s*\.\s*)?$/i.test(beforeWord);
  const isSysDotContext = /(?:^|[^a-zA-Z0-9_$#])SYS\s*\.\s*$/i.test(beforeWord);

  if (isUsingContext || isSysDotContext) {
    const libCandidates: SqlCompletionCandidate[] = SQL_BUILT_IN_LIBRARIES
      .filter((lib) => availableOn(lib.platforms, platforms))
      .filter((lib) => !lowerPrefix || lib.name.toLowerCase().startsWith(lowerPrefix))
      .map((lib) => {
        const cased = applyCase(lib.name, keywordCase);
        return {
          label: cased,
          insertText: cased,
          kind: 'module' as const,
          detail: lib.fullName,
          documentation: libraryMarkdown(lib, platforms),
          sortPrefix: '0',
        };
      });

    if (isUsingContext) libCandidates.unshift(...(workspace ?? []).map(fromWorkspaceCompletion));
    if (isSysDotContext) {
      for (const fn of SQL_FUNCTIONS) {
        if (fn.library !== 'SYS' || !availableOn(fn.platforms, platforms)) continue;
        if (lowerPrefix && !fn.name.toLowerCase().startsWith(lowerPrefix)) continue;
        libCandidates.push(toFunctionCompletion(fn, text, offset, options, '2'));
      }
      if (sysObjects) libCandidates.unshift(...sysObjects);
    }
    return libCandidates;
  }
  if (sysObjects) return sysObjects;

  // Suppress SQL keyword noise after arbitrary `<table_or_alias>.`; workspace columns and schema objects only
  if (wordStart >= 1 && masked[wordStart - 1] === '.') {
    return (workspace ?? []).map(fromWorkspaceCompletion);
  }

  // 4. Hint list (§2.9): `WITH HINT ( | )` offers the hint names, and nothing else
  if (isInHintList(masked, wordStart)) {
    return SQL_KEYWORD_ENTRIES.filter((kw) => kw.hint)
      .filter((kw) => availableOn(kw.platforms, platforms))
      .filter((kw) => !lowerPrefix || kw.name.toLowerCase().startsWith(lowerPrefix))
      .map((kw) => ({
        label: kw.name,
        insertText: kw.name,
        kind: 'constant' as const,
        detail: kw.hintCategory ? `SQL hint · ${kw.hintCategory}` : 'SQL hint',
        documentation: formatKeywordMarkdown(kw, options),
        sortPrefix: kw.deprecated ? '2' : '0',
      }));
  }

  // 5. General identifier context: workspace objects in an object position, then `SYS` objects for a bare name of
  // two or more characters (§7.3), keywords, types, constants, and built-in functions
  const candidates: SqlCompletionCandidate[] = (workspace ?? []).map(fromWorkspaceCompletion);
  if ((options.systemObjects ?? 'all') === 'all') {
    const hidden = new Set((workspace ?? []).map((c) => c.label.toUpperCase()));
    for (const o of getBareSystemObjectCompletions(text, offset, platforms, hidden)) candidates.push(fromObjectCompletion(o, '0~'));
  }
  const emittedUpper = new Set<string>();

  for (const fn of SQL_FUNCTIONS) {
    if (lowerPrefix && !fn.name.toLowerCase().startsWith(lowerPrefix)) continue;
    if (!availableOn(fn.platforms, platforms)) continue;
    emittedUpper.add(fn.name.toUpperCase());
    candidates.push(toFunctionCompletion(fn, text, offset, options, fn.deprecatedInCloud ? '3' : '2'));
  }

  for (const kw of SQL_KEYWORD_ENTRIES) {
    if (kw.kind === 'sysvar' || kw.kind === 'pragma' || kw.kind === 'hint') continue;
    const upper = kw.name.toUpperCase();
    if (emittedUpper.has(upper)) continue;
    if (lowerPrefix && !kw.name.toLowerCase().startsWith(lowerPrefix)) continue;
    if (!availableOn(kw.platforms, platforms)) continue;
    const cased =
      kw.kind === 'type'
        ? applyCase(kw.name, dataTypeCase)
        : kw.kind === 'function'
          ? applyCase(kw.name, options.functionCase ?? 'upper')
          : applyCase(kw.name, keywordCase);
    candidates.push({
      label: cased,
      insertText: cased,
      kind: mapKeywordKind(kw),
      detail: kw.kind === 'type' ? 'SAP HANA data type' : `SQL ${kw.kind}`,
      documentation: formatKeywordMarkdown(kw, options),
      sortPrefix: kw.kind === 'type' ? '2' : '1',
    });
  }

  candidates.push(...getBlockSnippetCompletions(text, wordStart, lowerPrefix, options));
  return candidates;
}

/** `:"` and the started name after it, but not the member of a library (`lib:"`, `"lib":"`) or `::"`. */
const QUOTED_VARIABLE_RE = /(?<![A-Za-z0-9_$#":]):"(?:[^"]|"")*$/;

/**
 * The SQLScript variables visible at `offset`, where the name after the `:` at `colon` is typed (§8.9); `null` where
 * the resolver reads no reference. After `:"` only delimited names are offered.
 */
function getVariableCompletions(text: string, colon: number, offset: number): SqlCompletionCandidate[] | null {
  const typed = text.slice(colon + 1, offset).toLowerCase();
  const quoted = typed.startsWith('"');
  let end = offset;
  while (end < text.length && SQL_IDENT_RE.test(text[end])) end++;
  if (quoted && text[end] === '"') end++;
  const variables = getSqlScriptVariables(text, colon, end);
  if (!variables) return null;
  return variables.flatMap((v) => {
    const filterText = quoted ? v.name : v.name.replace(/^"|"$/g, '');
    if (!filterText.toLowerCase().startsWith(typed)) return [];
    return [{
      label: `:${v.name}`,
      insertText: v.name,
      filterText,
      kind: 'variable' as const,
      detail: v.detail,
      documentation: v.markdown,
      sortPrefix: '0',
      replaceStart: colon + 1,
      replaceEnd: quoted && text[offset] === '"' ? offset + 1 : offset,
    }];
  });
}

/**
 * Block snippets valid at the cursor (§9): after the keywords (`1_…`) and before functions and types (`2_…`),
 * in catalog order.
 */
function getBlockSnippetCompletions(
  text: string,
  wordStart: number,
  lowerPrefix: string,
  options: SqlIntelliSenseOptions
): SqlCompletionCandidate[] {
  if (options.blockSnippets === false) return [];
  const matching = BLOCK_SNIPPETS.filter((s) => s.trigger.toLowerCase().startsWith(lowerPrefix));
  if (matching.length === 0) return [];
  const pos = blockSnippetPosition(text, wordStart);
  const keywordCase = options.keywordCase ?? 'upper';
  const result: SqlCompletionCandidate[] = [];
  for (const s of matching) {
    if (!isBlockSnippetAllowed(s, pos, options.topLevelStatements ?? true)) continue;
    const body = caseBlockSnippet(blockSnippetBody(s, pos, text, wordStart, wordStart + lowerPrefix.length), keywordCase);
    result.push({
      label: caseBlockSnippet(s.label, keywordCase),
      insertText: body,
      isSnippet: true,
      filterText: applyCase(s.trigger, keywordCase),
      kind: 'snippet',
      detail: BLOCK_SNIPPET_DETAIL[s.context],
      documentation: `${sqlBlock(previewBlockSnippet(body))}\n\n${s.note}`,
      sortPrefix: `1~${String(BLOCK_SNIPPETS.indexOf(s)).padStart(2, '0')}`,
    });
  }
  return result;
}

const BLOCK_SNIPPET_DETAIL: Readonly<Record<BlockSnippet['context'], string>> = {
  statement: 'SQLScript block',
  declaration: 'SQLScript declaration',
  handler: 'SQLScript handler',
  sql: 'SQL statement',
  top: 'SQLScript anonymous block',
  expression: 'SQL expression',
};

/**
 * The card `markdown` of the function whose name ends at `nameEnd`, after the types of the call there (§6.6). `builtIn`: the
 * catalog entry of a built-in function.
 */
function withCallTypes(markdown: string, text: string, nameEnd: number, options: SqlIntelliSenseOptions, builtIn?: SqlFunctionEntry): string {
  const { schemaIndex: index, schemaIndexFile: file } = options;
  const source = index ? { index, ...(file !== undefined ? { file } : {}) } : undefined;
  const call = callTypesAt(text, nameEnd, { platforms: platformSet(options.targetPlatforms), ...(source ? { source } : {}), ...(builtIn ? { builtIn } : {}) });
  return call === null ? markdown : `${sqlBlock(call)}\n\n${markdown}`;
}

/**
 * Computes offline SAP HANA SQL / SQLScript hover documentation at `offset`.
 */
export function getSqlHover(
  text: string,
  offset: number,
  options: SqlIntelliSenseOptions = {}
): SqlHoverResult | null {
  const state = scanSqlToMask(text, offset);
  if (state.inComment) return null;
  const platforms = platformSet(options.targetPlatforms);
  if (state.inString) return getConfigHover(text, offset, platforms) ?? inputParameterHover(text, offset, options.schemaIndex ?? NO_INDEX);
  if (options.templatePlaceholders && isOnTemplatePlaceholder(text, offset)) return null;
  // Local symbols of a SQLScript body (sql-intellisense.md §8.8): declarations, :name references, bare names.
  const symbolHover = getSqlScriptSymbolHover(text, offset);
  if (symbolHover) {
    // `lt.id` after `FROM :lt AS lt` is the alias, not the variable (workspace-index.md §6.4)
    const reader = systemViewReader(platforms, options.systemObjects ?? 'all');
    const alias = symbolHover.ambiguous && getAliasHover(text, offset, options.schemaIndex ?? NO_INDEX, reader);
    return alias || { markdown: symbolHover.markdown, start: symbolHover.start, end: symbolHover.end };
  }
  const objectHover = getObjectHover(text, offset, platforms);
  if (objectHover) return objectHover;
  // Objects and columns of the workspace schema index (workspace-index.md §6.4) and columns of system views (§7.4);
  // what no target platform has counts only when nothing else has the name
  const index = options.schemaIndex ?? NO_INDEX;
  const hoverWith = (everything: boolean): ReturnType<typeof getWorkspaceHover> =>
    getWorkspaceHover(text, offset, index, systemViewReader(platforms, options.systemObjects ?? 'all', everything));
  const workspaceHover = hoverWith(false) ?? (samePlatforms(platforms, platformSet(undefined)) ? null : hoverWith(true));
  if (workspaceHover) {
    const { markdown, start, end, isFunction } = workspaceHover;
    return { markdown: isFunction ? withCallTypes(markdown, text, end, options) : markdown, start, end };
  }
  // A bare name of a `SYS` object through its public synonym, after the workspace index (§7.4)
  if ((options.systemObjects ?? 'all') === 'all') {
    const bare = getBareSystemObjectHover(text, offset, platforms);
    if (bare) return bare;
  }
  if (state.inDoubleQuote) return null;

  const { masked } = state;
  let start = offset;
  let end = offset;
  while (start > 0 && SQL_IDENT_RE.test(masked[start - 1])) start--;
  while (end < masked.length && SQL_IDENT_RE.test(masked[end])) end++;
  if (start === end) return null;

  const ident = masked.slice(start, end);
  const identUpper = ident.toUpperCase();

  // 1. `::SYSTEM_VAR`
  if (start >= 2 && masked.slice(start - 2, start) === '::') {
    const beforeColons = start >= 3 ? masked[start - 3] : '';
    if (!beforeColons || !SQL_IDENT_RE.test(beforeColons)) {
      const sysvar = SQL_SYSTEM_VARIABLES.find((v) => v.name.toUpperCase() === identUpper);
      if (sysvar) {
        return keywordHover(sysvar, [start - 2, end], keywordFormsAt(sysvar, text, start), options, { word: start });
      }
      return null;
    }
    // `<cursor>::NOTFOUND`
    const attribute = SQL_CURSOR_ATTRIBUTES.find((v) => v.name === identUpper);
    return attribute ? keywordHover(attribute, [start - 2, end], keywordFormsAt(attribute, text, start), options, { word: start }) : null;
  }

  // 2. Colon context: `<libAlias>:<member>` or `:<localVar>`; `<label>:BEGIN` is neither
  if (start >= 1 && masked[start - 1] === ':' && !isLabeledWord(masked, start)) {
    const colonPos = start - 1;
    if (colonPos > 0 && SQL_IDENT_RE.test(masked[colonPos - 1])) {
      let aliasStart = colonPos;
      while (aliasStart > 0 && SQL_IDENT_RE.test(masked[aliasStart - 1])) aliasStart--;
      const aliasUpper = masked.slice(aliasStart, colonPos).toUpperCase();
      const aliasMap = parseUsingLibraries(masked);
      const resolvedLib = aliasMap.get(aliasUpper) ?? (SQL_LIBRARY_MEMBERS[aliasUpper] ? aliasUpper : undefined);
      if (!resolvedLib) return null;
      const member = (SQL_LIBRARY_MEMBERS[resolvedLib] ?? []).find(
        (m) => m.name.toUpperCase() === identUpper
      );
      if (!member) return null;
      return {
        markdown: withCallTypes(formatFunctionMarkdown(member, options), text, end, options, member),
        start,
        end,
      };
    }

    // Fallback for a `:name` outside every routine the resolver read (sql-intellisense.md §8.8).
    if (isInSqlScriptRoutine(text, offset)) return null;
    const locals = extractSqlLocalVariables(masked, start);
    const localVar = locals.find((v) => v.name.toUpperCase() === identUpper);
    if (!localVar) return null;
    return {
      markdown: sqlBlock(`(${localVar.declarationKind}) :${localVar.name} ${localVar.dataType}`),
      start: colonPos,
      end,
    };
  }

  // After `.`: spatial methods (`p1.ST_Distance(p2)`, `ST_Point.ST_GeomFromText(...)`) and `SYS.<member>`;
  // anything else is a qualified column name (`t.DATE`, `t.USER`), not a keyword. A range (`1..CARDINALITY(:a)`) has two dots.
  if (start >= 1 && masked[start - 1] === '.' && masked[start - 2] !== '.') {
    const method = FUNCTIONS_BY_NAME.get(identUpper);
    if (method && (method.kind === 'method' || method.category === 'spatial')) {
      return { markdown: withCallTypes(formatFunctionMarkdown(method, options), text, end, options, method), start, end };
    }
    // `seq.NEXTVAL`, `:lt.INSERT((1))`: the keywords that follow a dot
    const member = SQL_KEYWORDS_MAP[identUpper];
    const uses = member && keywordFormsAt(member, text, start);
    if (uses?.length) return keywordHover(member, [start, end], uses, options, { graph: isInGraphBody(masked, start) });
    const beforeDot = masked.slice(0, start - 1);
    if (!/(?:^|[^a-zA-Z0-9_$#])SYS\s*$/i.test(beforeDot)) {
      return null;
    }
  }

  // R code has no keywords and functions of SQL
  const isCall = nextCharIsOpenParen(masked, end);
  const graphBody = isInGraphBody(masked, start);
  if (!graphBody && isInOtherLanguageBody(text, start)) return null;
  const fn = FUNCTIONS_BY_NAME.get(identUpper);

  // 3. Routine language after `LANGUAGE` (sql-intellisense.md §2.8): `LANGUAGE RLANG`, `LANGUAGE GRAPH`, ...
  const languageCard = ROUTINE_LANGUAGE_CARDS[identUpper];
  if (languageCard && KNOWN_LANGUAGES.has(identUpper) && previousWordUpper(masked, start) === 'LANGUAGE') {
    return { markdown: formatRoutineLanguageMarkdown(identUpper, languageCard, options), start, end };
  }

  // 4. Built-in SQLScript library name (`SQLSCRIPT_STRING`, ...)
  const libInfo = LIBRARIES_BY_NAME.get(identUpper);
  if (libInfo) {
    return {
      markdown: libraryMarkdown(libInfo, platforms),
      start,
      end,
    };
  }
  // A word used as a name (`t.type` without a dot: `SELECT type, rank FROM t`) is no keyword and no function (§2.13)
  if (!graphBody && !(isCall && fn) && sqlNameStarts(text).has(start)) return null;

  // 5. Built-in SQL/GraphScript/CE function, unless the context makes the word a keyword or type:
  //    `LEFT JOIN` (no call parentheses), `geom ST_POINT(4326)` (a column type, not `NEW ST_POINT(...)`).
  //    Inside a GraphScript body a call of a graph-body built-in comes first (`SOURCE(:e)`, `INTEGER(:x)`, §6.5).
  // `ON VISIT VERTEX (VERTEX v)` calls nothing
  const hook = graphBody && /^(?:VISIT|EXIT)$/.test(previousWordUpper(masked, start) ?? '');
  const graphFn = isCall && !hook ? GRAPH_BODY_FUNCTIONS_BY_NAME.get(identUpper) : undefined;
  if (graphFn && graphBody) {
    return { markdown: formatFunctionMarkdown(graphFn, options), start, end };
  }
  const kw = SQL_KEYWORDS_MAP[identUpper];
  if (fn && !hook) {
    // `SIMILARITY FUNCTION COSINE_SIMILARITY` names a function without a call
    const withoutCall = !isCall && requiresCallParens(fn) && previousWordUpper(masked, start) !== 'FUNCTION';
    if (withoutCall && !kw) return null;
    const keywordContext =
      kw !== undefined &&
      (withoutCall ||
        (isCall && kw.kind === 'type' && fn.kind === 'function' && isInTypePosition(text, masked, start)) ||
        (fn.kind === 'constructor' &&
          kw.kind === 'type' &&
          fn.signatures.every((sig) => /^NEW\s/i.test(sig)) &&
          !/\bNEW\s*$/i.test(masked.slice(Math.max(0, start - 12), start))));
    if (!keywordContext) {
      return {
        markdown: withCallTypes(formatFunctionMarkdown(fn, options), text, end, options, fn),
        start,
        end,
      };
    }
  }

  // 6. SQL keyword / type / constant. A word that is only a hint is one inside a hint list alone (§2.9):
  // `FROM RESULT_CACHE` names the system view.
  if (kw && kw.kind === 'hint' && !isInHintList(masked, start)) return null;
  if (kw) {
    const uses = keywordFormsAt(kw, text, start);
    // GraphScript has names and words of its own
    if (graphBody && uses?.length === 0) return null;
    return keywordHover(kw, [start, end], uses, options, { graph: graphBody, blockLine: blockLineAt(text, start, options.languageId) });
  }

  return null;
}

function parseSignatureParams(signature: string): readonly SqlSignatureParamInfo[] {
  const open = signature.indexOf('(');
  const close = signature.lastIndexOf(')');
  if (open < 0 || close <= open) return [];
  const inner = signature.slice(open + 1, close).trim();
  if (!inner) return [];

  // Split top-level parameters on commas outside nested parens/brackets
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '(' || c === '[' || c === '<') depth++;
    else if (c === ')' || c === ']' || c === '>') depth = Math.max(0, depth - 1);
    else if (c === ',' && depth === 0) {
      parts.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());

  return parts.map((p) => ({ label: p, documentation: '' }));
}

const paramDoc = (p: SqlFunctionParamDoc): string => {
  const meta = paramMeta(p);
  return `${meta ? `(${meta}) ` : ''}${p.description}`.trim();
};

/**
 * Parameters of one signature: comma-separated positional arguments (documented from `fn.params` by their `<name>`),
 * followed by the clause arguments introduced by a keyword (`SOURCE`, `START WHERE`, `AS`, `RETURNING`, `ON EMPTY`).
 * A function whose arguments are all clauses (`HIERARCHY(SOURCE ... START WHERE ...)`) has no positional part.
 */
function buildSignatureParams(fn: SqlFunctionEntry, signature: string): readonly SqlSignatureParamInfo[] {
  const docs = fn.params ?? [];
  const clauses = docs.filter((p) => p.keyword);
  const sigUpper = signature.toUpperCase();
  const inSignature = (label: string): boolean => sigUpper.includes(label.toUpperCase());
  let out: SqlSignatureParamInfo[];
  if (clauses.length > 0 && clauses.length === docs.length) {
    out = [];
  } else {
    // Documented `<name>` arguments in signature order, so optional ones (`ROUND(<n> [, <pos> [, <mode>]])`) are
    // separate parameters; undocumented signatures fall back to splitting on top-level commas.
    const positional = docs
      .filter((p) => !p.keyword && inSignature(`<${p.name}>`))
      .sort((a, b) => sigUpper.indexOf(`<${a.name.toUpperCase()}>`) - sigUpper.indexOf(`<${b.name.toUpperCase()}>`));
    out =
      positional.length > 0
        ? positional.map((p) => ({ label: `<${p.name}>`, documentation: paramDoc(p) }))
        : parseSignatureParams(signature).map((seg) => ({ label: seg.label, documentation: '' }));
  }
  for (const p of clauses) {
    const label = [`${p.keyword} <${p.name}>`, `<${p.name}>`, p.name].find(inSignature) ?? p.name;
    out.push({ label, documentation: paramDoc(p) });
  }
  return out;
}

/** Upper-case words at call depth 0 between `(` and the cursor. */
function topLevelWordsInCall(masked: string, openParen: number, offset: number): string[] {
  const words: string[] = [];
  let depth = 0;
  for (let i = openParen + 1; i < offset; i++) {
    const c = masked[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (depth === 0 && /[A-Za-z_]/.test(c) && (i === 0 || !SQL_IDENT_RE.test(masked[i - 1]))) {
      let j = i;
      while (j < offset && SQL_IDENT_RE.test(masked[j])) j++;
      if (j < offset || !SQL_IDENT_RE.test(masked[offset] ?? '')) words.push(masked.slice(i, j).toUpperCase());
      i = j - 1;
    }
  }
  return words;
}

/** Index (into `buildSignatureParams`) of the clause whose keyword was typed last, or -1. */
function activeClauseParam(fn: SqlFunctionEntry, params: readonly SqlSignatureParamInfo[], words: readonly string[]): number {
  const clauses = (fn.params ?? []).filter((p) => p.keyword);
  const firstClause = params.length - clauses.length;
  let best = -1;
  let bestPos = -1;
  clauses.forEach((p, k) => {
    const kw = (p.keyword ?? '').toUpperCase().split(/\s+/);
    for (let w = words.length - kw.length; w >= 0; w--) {
      if (kw.every((x, d) => words[w + d] === x)) {
        if (w > bestPos) {
          bestPos = w;
          best = firstClause + k;
        }
        break;
      }
    }
  });
  return best;
}

function selectActiveSignature(signatures: readonly SqlSignatureInfo[], paramIndex: number): number {
  for (let i = 0; i < signatures.length; i++) {
    const params = signatures[i].parameters;
    if (params.some((p) => p.label.includes('...')) || paramIndex < params.length) {
      return i;
    }
  }
  return 0;
}

/**
 * Computes active function / SQLScript library call signature help inside `(...)`.
 */
export function getSqlSignatureHelp(
  text: string,
  offset: number,
  options: SqlIntelliSenseOptions = {}
): SqlSignatureHelpResult | null {
  const state = scanSqlToMask(text, offset);
  if (state.inComment) return null;

  const { masked } = state;
  let depth = 0;
  let commaCount = 0;
  let lastComma = -1;
  let openParen = -1;
  for (let i = offset - 1; i >= 0; i--) {
    const c = masked[i];
    if (c === ')') {
      depth++;
    } else if (c === '(') {
      if (depth === 0) {
        openParen = i;
        break;
      }
      depth--;
    } else if (c === ',' && depth === 0) {
      if (commaCount === 0) lastComma = i;
      commaCount++;
    } else if (c === ';' && depth === 0) {
      return null;
    }
  }
  if (openParen < 0) return null;

  // Procedures of a cataloged schema: `CALL _SYS_AFL.PAL_KMEANS(`, `"SAP_PA_APL"."sap.pa.apl.base::APPLY_MODEL"(`
  const procedures = getObjectSignatures(text.slice(0, openParen), platformSet(options.targetPlatforms));
  if (procedures) {
    const signatures: SqlSignatureInfo[] = procedures.map((p) => ({ ...p }));
    const activeSignature = selectActiveSignature(signatures, commaCount);
    return { signatures, activeSignature, activeParameter: commaCount };
  }

  // Procedures, functions and library members of the workspace schema index (workspace-index.md §6.5). A plain
  // name yields to a built-in function of the same name.
  const workspace = options.schemaIndex ? getWorkspaceSignatures(text, text.slice(0, openParen), options.schemaIndex) : null;
  const workspaceHelp = (): SqlSignatureHelpResult | null => {
    if (!workspace) return null;
    const { signature } = workspace;
    const currentArgument = text.slice((lastComma >= 0 ? lastComma : openParen) + 1, offset);
    return {
      signatures: [{ label: signature.label, documentation: signature.documentation, parameters: signature.parameters }],
      activeSignature: 0,
      activeParameter: activeWorkspaceParameter(signature, currentArgument, commaCount),
    };
  };
  if (workspace?.strong) return workspaceHelp();

  let end = openParen;
  while (end > 0 && /\s/.test(masked[end - 1])) end--;
  let start = end;
  while (start > 0 && SQL_IDENT_RE.test(masked[start - 1])) start--;
  if (start === end) return workspaceHelp();

  const fnName = masked.slice(start, end);
  const fnUpper = fnName.toUpperCase();
  let fnEntry: SqlFunctionEntry | undefined;

  if (start >= 1 && masked[start - 1] === ':') {
    const colonPos = start - 1;
    if (colonPos > 0 && SQL_IDENT_RE.test(masked[colonPos - 1])) {
      let aliasStart = colonPos;
      while (aliasStart > 0 && SQL_IDENT_RE.test(masked[aliasStart - 1])) aliasStart--;
      const aliasUpper = masked.slice(aliasStart, colonPos).toUpperCase();
      const aliasMap = parseUsingLibraries(masked);
      const resolvedLib = aliasMap.get(aliasUpper) ?? (SQL_LIBRARY_MEMBERS[aliasUpper] ? aliasUpper : undefined);
      if (resolvedLib) {
        fnEntry = (SQL_LIBRARY_MEMBERS[resolvedLib] ?? []).find(
          (m) => m.name.toUpperCase() === fnUpper
        );
      }
    }
  } else {
    const graphFn = GRAPH_BODY_FUNCTIONS_BY_NAME.get(fnUpper);
    fnEntry = (graphFn && isInGraphBody(masked, start) ? graphFn : undefined) ?? FUNCTIONS_BY_NAME.get(fnUpper);
  }

  if (!fnEntry || fnEntry.isConstant || fnEntry.kind === 'niladic') return workspaceHelp();
  const fn = fnEntry;

  const deprecated =
    fn.deprecatedInCloud && targetsPlatform(options.targetPlatforms, 'cloud')
      ? 'CE_* operators are deprecated in SAP HANA Cloud; rewrite using standard SQL.'
      : undefined;
  const note = unavailableNote(fn.platforms, options.targetPlatforms);

  const signatures: SqlSignatureInfo[] = fn.signatures.map((sig) => ({
    label: `${sig} -> ${fn.returnType}`,
    documentation: note ? [note, fn.description].filter(Boolean).join(' · ') : fn.description,
    ...(deprecated ? { deprecated } : {}),
    parameters: buildSignatureParams(fn, sig),
  }));

  const activeSignature = selectActiveSignature(signatures, commaCount);
  const clause = activeClauseParam(fn, signatures[activeSignature].parameters, topLevelWordsInCall(masked, openParen, offset));
  const positionalCount = signatures[activeSignature].parameters.length - (fn.params ?? []).filter((p) => p.keyword).length;
  // Variadic arguments (`COALESCE(<expression_list>)`) keep counting commas; only clause parameters are never
  // reached by a comma.
  const hasClauses = signatures[activeSignature].parameters.length > positionalCount;
  const activeParameter =
    clause >= 0 ? clause : hasClauses && commaCount >= positionalCount ? Math.max(0, positionalCount - 1) : commaCount;

  return {
    signatures,
    activeSignature,
    activeParameter,
  };
}
