/**
 * Object name versus file name: `HANA-LINT-301` `[XSC]` (a routine must be named like its file) and the opt-in
 * convention check `HANA-LINT-302` `[HDI]` `[CLOUD]`.
 * Spec: `docs/specs/diagnostics/naming-rules.md`.
 */
import { onlyPlatform, targetsPlatform } from './target-platforms';
import { isKeyValueArtifact } from '../formatter/detect';
import { tokenize, type Token } from '../formatter/tokenizer';
import { HDI_ROOT_TARGETS } from './keyword-sets';
import {
  type AnalyzerContext,
  type AnalyzerDiagnostic,
  type CodeFixSuggestion,
} from './types';

/** Extensions of `HANA-LINT-301` (§1). */
const XSC_ROUTINE_LANGUAGES: ReadonlySet<string> = new Set(['hdbprocedure', 'hdbscalarfunction', 'hdbtablefunction']);

/** Extensions of `HANA-LINT-302` (§1): HDI artifacts that define exactly one named object. */
const SINGLE_OBJECT_LANGUAGES: ReadonlySet<string> = new Set([
  ...XSC_ROUTINE_LANGUAGES,
  'hdbfunction',
  'hdbtrigger',
  'hdblibrary',
  'hdbtable',
  'hdbview',
  'hdbsequence',
  'hdbtabletype',
]);

/** Extensions that may also be a Classic key-value artifact, which names no object (§2.1). */
const KEY_VALUE_LANGUAGES: ReadonlySet<string> = new Set(['hdbtable', 'hdbview', 'hdbsequence']);

export interface RootObjectName {
  /** The last part of the object reference (a `word` or `qident` token). */
  readonly nameTok: Token;
  /** A schema part precedes the name (`"SALES"."app::P"`). */
  readonly schemaQualified: boolean;
  /** The header has a `DEFAULT SCHEMA <schema>` clause (§2.3). */
  readonly defaultSchema: boolean;
  /** The part before the last `::`, without it (`''` when there is none). */
  readonly namespace: string;
  /** The normalized name after the last `::`. */
  readonly object: string;
}

const isWord = (t: Token | undefined, kw?: string): t is Token =>
  t?.type === 'word' && (kw === undefined || t.text.toUpperCase() === kw);

const normalize = (t: Token): string => (t.type === 'qident' ? t.text.slice(1, -1).replace(/""/g, '"') : t.text.toUpperCase());

/**
 * `DEFAULT SCHEMA` outside parentheses from `from` up to the `AS`, `BEGIN` or `;` that ends the header (§2.3).
 * A parameter's `DEFAULT <value>` is inside the parameter parentheses and is skipped.
 */
function hasDefaultSchemaClause(toks: readonly Token[], from: number): boolean {
  let depth = 0;
  for (let j = from; j < toks.length; j++) {
    const t = toks[j];
    if (t.text === '(') depth++;
    else if (t.text === ')') depth = Math.max(0, depth - 1);
    else if (depth > 0) continue;
    else if (t.text === ';' || isWord(t, 'AS') || isWord(t, 'BEGIN')) return false;
    else if (isWord(t, 'DEFAULT') && isWord(toks[j + 1], 'SCHEMA')) return true;
  }
  return false;
}

/**
 * The object the root statement of a single-object artifact defines (§2.1): `[CREATE [OR REPLACE]]`, the root words
 * of `HDI_ROOT_TARGETS[languageId]` (modifiers and noun), then `[<part>.[<part>.]]<part>`. `null` when the file does
 * not start that way.
 */
export function rootObjectName(text: string, languageId: string): RootObjectName | null {
  const roots = HDI_ROOT_TARGETS[languageId];
  if (!roots) return null;
  const toks = tokenize(text).filter((t) => t.type !== 'lineComment' && t.type !== 'blockComment');

  let i = 0;
  if (isWord(toks[0], 'CREATE')) i = isWord(toks[1], 'OR') && isWord(toks[2], 'REPLACE') ? 3 : 1;
  const nounStart = i;
  while (isWord(toks[i]) && toks[i].text.toUpperCase() !== 'CREATE' && roots.includes(toks[i].text.toUpperCase())) i++;
  if (i === nounStart) return null;

  const parts: Token[] = [];
  while (toks[i] && (toks[i].type === 'word' || toks[i].type === 'qident')) {
    parts.push(toks[i]);
    if (toks[i + 1]?.text !== '.' || parts.length === 3) break;
    i += 2;
  }
  const nameTok = parts[parts.length - 1];
  if (!nameTok) return null;
  const name = normalize(nameTok);
  const sep = name.lastIndexOf('::');
  return {
    nameTok,
    schemaQualified: parts.length > 1,
    defaultSchema: hasDefaultSchemaClause(toks, i + 1),
    namespace: sep === -1 ? '' : name.slice(0, sep),
    object: sep === -1 ? name : name.slice(sep + 2),
  };
}

/** `C:\ws\src\Load.Orders.hdbprocedure` -> `{ base: 'Load.Orders', suffix: '.hdbprocedure' }` (§2.2). */
function splitFileName(filePath: string): { base: string; suffix: string } {
  const file = filePath.split(/[\\/]/).pop() ?? '';
  const dot = file.lastIndexOf('.');
  return dot > 0 ? { base: file.slice(0, dot), suffix: file.slice(dot) } : { base: file, suffix: '' };
}

/** A character no file system accepts in a name, or a trailing `.` / space (Windows strips both). */
export const INVALID_FILE_NAME = /[/\\:*?"<>|\u0000-\u001f]|[. ]$/;

function renameFixes(root: RootObjectName, base: string, suffix: string): CodeFixSuggestion[] {
  const fixes: CodeFixSuggestion[] = [];
  const tok = root.nameTok;
  if (!base.includes('"')) {
    const prefix = root.namespace ? `${root.namespace}::` : '';
    const newText =
      tok.type === 'word' && /^[A-Z_][A-Z0-9_#$]*$/.test(base) ? base : `"${`${prefix}${base}`.replace(/"/g, '""')}"`;
    fixes.push({
      title: `Rename object to '${base}'`,
      kind: 'quickfix',
      isPreferred: true,
      edits: [{ start: tok.start, end: tok.end, newText }],
      renameObject: base,
    });
  }
  if (root.object && !INVALID_FILE_NAME.test(root.object)) {
    fixes.push({
      title: `Rename file to '${root.object}${suffix}'`,
      kind: 'quickfix',
      edits: [],
      rename: { toBaseName: root.object },
    });
  }
  return fixes;
}

/** `HANA-LINT-301` and `HANA-LINT-302` on one document; empty without a file path. */
export function analyzeObjectFileName(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { text, languageId, filePath, options } = ctx;
  if (!filePath || !SINGLE_OBJECT_LANGUAGES.has(languageId)) return [];
  if (KEY_VALUE_LANGUAGES.has(languageId) && isKeyValueArtifact(text)) return [];
  const { base, suffix } = splitFileName(filePath);
  if (!base) return [];
  const root = rootObjectName(text, languageId);
  if (!root) return [];

  // §2.3
  const platforms = options?.targetPlatforms;
  const xscMarkers = root.schemaQualified || root.defaultSchema;
  const xsc = onlyPlatform(platforms, 'xsc') || (targetsPlatform(platforms, 'xsc') && xscMarkers);
  let diag: AnalyzerDiagnostic | undefined;
  if (xsc) {
    if (!XSC_ROUTINE_LANGUAGES.has(languageId) || root.object === base) return [];
    diag = {
      ruleId: 'HANA-LINT-301',
      category: 'lint',
      severity: 'warning',
      message: `Object name '${root.object}' differs from the file name '${base}'. XS Classic requires a routine to be named like its file.`,
      start: root.nameTok.start,
      end: root.nameTok.end,
      fixes: renameFixes(root, base, suffix),
    };
  } else {
    if (xscMarkers || options?.fileNameConvention !== true) return [];
    if (root.object.toUpperCase() === base.toUpperCase()) return [];
    diag = {
      ruleId: 'HANA-LINT-302',
      category: 'lint',
      severity: 'information',
      message: `Object name '${root.object}' differs from the file name '${base}' (hanasql.analyze.fileNameConvention).`,
      start: root.nameTok.start,
      end: root.nameTok.end,
      fixes: renameFixes(root, base, suffix),
    };
  }
  return [diag];
}
