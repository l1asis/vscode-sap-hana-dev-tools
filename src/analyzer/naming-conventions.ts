/**
 * Opt-in naming convention rules `HANA-STYLE-101` .. `103` `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: the prefixes of
 * SQLScript parameters, local names and table type names (`docs/specs/diagnostics/naming-conventions.md`).
 * Symbols come from `resolveSqlScriptSymbols`, rename fixes from `renameSqlScriptSymbol`. Pure TypeScript.
 */
import { TYPES } from '../formatter/keywords';
import { tokenize, type Token } from '../formatter/tokenizer';
import { rootObjectName } from './object-name';
import { renameSqlScriptSymbol, sqlScriptSymbolsOf } from './sqlscript-rename';
import { type SqlScriptSymbol, type SqlScriptSymbolTable } from './sqlscript-symbols';
import {
  DEFAULT_ANALYZER_OPTIONS,
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
  type NameKind,
  type NamingConventionMode,
  type NamingPrefixes,
} from './types';

export const RULE_PARAMETER = 'HANA-STYLE-101';
export const RULE_LOCAL = 'HANA-STYLE-102';
export const RULE_TABLE_TYPE = 'HANA-STYLE-103';

/** The rule IDs of this module. */
export const NAMING_RULE_IDS: readonly string[] = [RULE_PARAMETER, RULE_LOCAL, RULE_TABLE_TYPE];

/** Every name kind of §4, in the order of the settings. */
export const NAME_KINDS: readonly NameKind[] = [
  'inScalarParameter',
  'inTableParameter',
  'outScalarParameter',
  'outTableParameter',
  'inoutParameter',
  'returnValue',
  'localScalarVariable',
  'localRowVariable',
  'localTableVariable',
  'constant',
  'cursor',
  'tableType',
];

/** §3.1 */
export const IMPORT_EXPORT_PREFIXES: NamingPrefixes = {
  inScalarParameter: 'im_',
  inTableParameter: 'im_',
  outScalarParameter: 'ex_',
  outTableParameter: 'ex_',
  returnValue: 'ex_',
  localScalarVariable: 'lv_',
  localTableVariable: 'lt_',
  cursor: 'c_',
  tableType: 'tt_',
};

/** How a kind is written in a message (§4). */
const KIND_LABELS: Readonly<Record<NameKind, string>> = {
  inScalarParameter: 'IN scalar parameter',
  inTableParameter: 'IN table parameter',
  outScalarParameter: 'OUT scalar parameter',
  outTableParameter: 'OUT table parameter',
  inoutParameter: 'INOUT parameter',
  returnValue: 'Return value',
  localScalarVariable: 'Local scalar variable',
  localRowVariable: 'Local row variable',
  localTableVariable: 'Local table variable',
  constant: 'Constant',
  cursor: 'Cursor',
  tableType: 'Table type',
};

/** Languages whose routines are checked (§4): the SQLScript languages of the analyzer. */
const ROUTINE_LANGUAGES = new Set([
  'hanasql',
  'sql',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbtrigger',
]);

/** Languages whose `CREATE TYPE ... AS TABLE` statements are checked (§4 `tableType`). */
const CREATE_TYPE_LANGUAGES = new Set(['hanasql', 'sql']);

/** §3: the prefix of every kind that is checked, after the preset and `namingPrefixes`. */
export function resolveNamingPrefixes(mode: NamingConventionMode, custom: NamingPrefixes | undefined): Partial<Record<NameKind, string>> {
  if (mode === 'off') return {};
  const base: NamingPrefixes = mode === 'importExport' ? IMPORT_EXPORT_PREFIXES : {};
  const out: Partial<Record<NameKind, string>> = {};
  for (const kind of NAME_KINDS) {
    const prefix = custom && Object.prototype.hasOwnProperty.call(custom, kind) ? custom[kind] : base[kind];
    if (typeof prefix === 'string' && prefix !== '') out[kind] = prefix;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Kinds (§4)

type Shape = 'scalar' | 'table' | 'row';

/** §4.1: the shape of a declared type from its first word. */
function typeShape(typeText: string): Shape {
  const first = /^\s*("(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_#$]*)/.exec(typeText)?.[1];
  if (!first) return 'scalar';
  const up = first.toUpperCase();
  if (up === 'ROW') return 'row';
  if (first.startsWith('"')) return 'table';
  return TYPES.has(up) ? 'scalar' : 'table';
}

function spanText(table: SqlScriptSymbolTable, span: { start: number; end: number } | undefined): string {
  return span ? table.text.slice(span.start, span.end) : '';
}

/** The kind of a symbol, or `null` when no kind covers it (cursor parameters, conditions, loop variables). */
function symbolKind(table: SqlScriptSymbolTable, s: SqlScriptSymbol): NameKind | null {
  const type = spanText(table, s.detail.type);
  switch (s.kind) {
    case 'parameter': {
      const mode = s.detail.mode ?? 'IN';
      if (mode === 'RETURNS') return 'returnValue';
      if (mode === 'INOUT') return 'inoutParameter';
      const table_ = typeShape(type) !== 'scalar';
      if (mode === 'OUT') return table_ ? 'outTableParameter' : 'outScalarParameter';
      return table_ ? 'inTableParameter' : 'inScalarParameter';
    }
    case 'variable':
    case 'header-declaration': {
      if (s.detail.constant) return 'constant';
      const shape = typeShape(type);
      return shape === 'row' ? 'localRowVariable' : shape === 'table' ? 'localTableVariable' : 'localScalarVariable';
    }
    case 'table-variable':
      return 'localTableVariable';
    case 'cursor':
      return 'cursor';
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Names and the rename fix (§5)

/** The name as written, without double quotes (`""` read as `"`). */
function writtenName(tokenText: string): string {
  return tokenText.startsWith('"') ? tokenText.slice(1, -1).replace(/""/g, '"') : tokenText;
}

function hasPrefix(name: string, prefix: string): boolean {
  return name.length >= prefix.length && name.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase();
}

/** §5 new name: drop the longest prefix of another kind, then put the kind's prefix in front. */
export function suggestedName(name: string, prefix: string, otherPrefixes: readonly string[]): string {
  let stem = name;
  const strip = [...otherPrefixes].filter((p) => p.toLowerCase() !== prefix.toLowerCase()).sort((a, b) => b.length - a.length);
  for (const p of strip) {
    if (hasPrefix(name, p) && name.length > p.length) {
      stem = name.slice(p.length);
      break;
    }
  }
  const upper = /[A-Z]/.test(name) && name === name.toUpperCase();
  return (upper ? prefix.toUpperCase() : prefix) + stem;
}

/** The rename QuickFix, or none when the rename is refused or needs confirmation (§5). */
function renameFix(text: string, s: SqlScriptSymbol, oldName: string, newName: string, delimited: boolean): CodeFixSuggestion[] {
  const written = delimited ? `"${newName.replace(/"/g, '""')}"` : newName;
  const result = renameSqlScriptSymbol(text, s.nameStart, written);
  if (!result || 'error' in result) return [];
  // The declaration of a parameter asks for confirmation because callers pass it by name; an anonymous block
  // has no callers, so that edit is safe there.
  const callerFree = (e: { start: number }): boolean => s.kind === 'parameter' && s.routine.name === '' && e.start === s.start;
  if (result.edits.some((e) => e.confirmation !== undefined && !callerFree(e))) return [];
  return [
    {
      title: `Rename '${oldName}' to '${newName}'`,
      kind: 'quickfix',
      isPreferred: true,
      edits: result.edits.map((e) => ({ start: e.start, end: e.end, newText: e.newText })),
    },
  ];
}

function message(kind: NameKind, name: string, prefix: string): string {
  return `${KIND_LABELS[kind]} '${name}' does not start with '${prefix}' (hanasql.analyze.namingConventions).`;
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-101, 102

function symbolDiagnostics(text: string, prefixes: Partial<Record<NameKind, string>>): AnalyzerDiagnostic[] {
  const table = sqlScriptSymbolsOf(text);
  const others = Object.values(prefixes).filter((p): p is string => typeof p === 'string');
  const out: AnalyzerDiagnostic[] = [];
  for (const s of table.symbols) {
    const kind = symbolKind(table, s);
    const prefix = kind ? prefixes[kind] : undefined;
    if (!kind || !prefix) continue;
    const tokenText = text.slice(s.start, s.end);
    const name = writtenName(tokenText);
    if (hasPrefix(name, prefix)) continue;
    const parameter = s.kind === 'parameter';
    // a parameter is part of the routine's interface, except in an anonymous block (HANA-STYLE-101 QuickFix)
    const fixable = !parameter || s.routine.name === '';
    const newName = suggestedName(name, prefix, others);
    out.push({
      ruleId: parameter ? RULE_PARAMETER : RULE_LOCAL,
      category: 'style',
      severity: 'hint',
      message: message(kind, name, prefix),
      start: s.start,
      end: s.end,
      fixes: fixable ? renameFix(text, s, name, newName, tokenText.startsWith('"')) : [],
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------------------------------------------
// HANA-STYLE-103

/** The object name as written: the part of the name token after its last `::`. */
function objectPart(tok: Token): string {
  const name = writtenName(tok.text);
  const sep = name.lastIndexOf('::');
  return sep === -1 ? name : name.slice(sep + 2);
}

/** Name tokens of the table type definitions of a document (§4 `tableType`). */
function tableTypeNames(text: string, languageId: string): Token[] {
  if (languageId === 'hdbtabletype') {
    const root = rootObjectName(text, languageId);
    return root ? [root.nameTok] : [];
  }
  if (!CREATE_TYPE_LANGUAGES.has(languageId)) return [];
  const toks = tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');
  const isWord = (t: Token | undefined, w: string): boolean => t?.type === 'word' && t.text.toUpperCase() === w;
  const out: Token[] = [];
  for (let i = 0; i < toks.length; i++) {
    if (!isWord(toks[i], 'CREATE') || !isWord(toks[i + 1], 'TYPE')) continue;
    // [<schema>.]<name> AS TABLE
    let k = i + 2;
    let nameTok: Token | undefined;
    while (toks[k] && (toks[k].type === 'word' || toks[k].type === 'qident')) {
      nameTok = toks[k];
      if (toks[k + 1]?.text !== '.') break;
      k += 2;
    }
    if (nameTok && isWord(toks[k + 1], 'AS') && isWord(toks[k + 2], 'TABLE')) out.push(nameTok);
  }
  return out;
}

function tableTypeDiagnostics(text: string, languageId: string, prefix: string): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  for (const tok of tableTypeNames(text, languageId)) {
    const name = objectPart(tok);
    if (!name || hasPrefix(name, prefix)) continue;
    out.push({
      ruleId: RULE_TABLE_TYPE,
      category: 'style',
      severity: 'hint',
      message: message('tableType', name, prefix),
      start: tok.start,
      end: tok.end,
      fixes: [],
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

/** `HANA-STYLE-101` .. `103` (§1). Nothing with `hanasql.analyze.namingConventions` off. */
export function analyzeNamingConventions(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const mode = ctx.options?.namingConventions ?? DEFAULT_ANALYZER_OPTIONS.namingConventions;
  if (mode === 'off') return [];
  const prefixes = resolveNamingPrefixes(mode, ctx.options?.namingPrefixes);
  const out: AnalyzerDiagnostic[] = [];
  const hasRoutineKind = NAME_KINDS.some((k) => k !== 'tableType' && prefixes[k]);
  if (hasRoutineKind && ROUTINE_LANGUAGES.has(ctx.languageId)) out.push(...symbolDiagnostics(ctx.text, prefixes));
  if (prefixes.tableType) out.push(...tableTypeDiagnostics(ctx.text, ctx.languageId, prefixes.tableType));
  return out;
}
