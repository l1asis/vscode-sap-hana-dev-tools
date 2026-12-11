/**
 * One file of workspace analysis (docs/specs/diagnostics/workspace-analysis.md §3, §4): its diagnostics, with the
 * workspace schema index when there is one, the options key its result is compared by, and the names it calls, which
 * decide whether a signature change of the index (workspace-index.md §4.4) concerns it. No `vscode` import, so a
 * command-line analyzer can reuse it.
 */
import { analyzeDocument, SQLSCRIPT_ANALYZER_LANGUAGES } from './dispatch';
import type { SchemaIndex } from './schema-index';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import type { AnalyzerDiagnostic, AnalyzerOptions } from './types';

export interface WorkspaceFileInput {
  readonly text: string;
  readonly languageId: string;
  /** The file system path (`HANA-LINT-301`, `HANA-LINT-302`, `HANA-MIG-013` read it). */
  readonly filePath?: string;
  readonly options: AnalyzerOptions;
  /** The workspace schema index, when it is turned on. */
  readonly index?: SchemaIndex;
  /** The key of the file in `index` (its URI), whose own objects the `CALL` checks skip. */
  readonly file: string;
}

export interface WorkspaceFileAnalysis {
  readonly diagnostics: AnalyzerDiagnostic[];
  /** The names the file calls (§3 calls); `undefined` for a language that calls none. */
  readonly calls: ReadonlySet<string> | undefined;
}

/**
 * The names a text calls: the last name part of each call, the member of a library member call. `undefined` for a
 * language outside `SQLSCRIPT_ANALYZER_LANGUAGES`.
 */
export function calledNames(text: string, languageId: string): ReadonlySet<string> | undefined {
  if (!SQLSCRIPT_ANALYZER_LANGUAGES.has(languageId)) return undefined;
  return new Set(sqlScriptSymbolsOf(text).calls.map((c) => c.callee));
}

/** Whether a file that calls `calls` calls one of `names`. */
export function callsAny(calls: ReadonlySet<string> | undefined, names: ReadonlySet<string>): boolean {
  if (!calls) return false;
  for (const name of names) if (calls.has(name)) return true;
  return false;
}

/**
 * The options key of a result (§3): the options as JSON, with whether the index was read. The index itself is left
 * out: it is large, and its changes reach the results as signature changes.
 */
export function analysisKey(options: AnalyzerOptions, indexed: boolean): string {
  const { schemaIndex: _index, schemaIndexFile: _file, ...rest } = options;
  return JSON.stringify({ ...rest, schemaIndex: indexed });
}

/** The diagnostics of one file, read with the index when it is given, and the names it calls. */
export function analyzeWorkspaceFile(input: WorkspaceFileInput): WorkspaceFileAnalysis {
  const { text, languageId, filePath, options, index, file } = input;
  const diagnostics = analyzeDocument({
    text,
    languageId,
    filePath,
    options: index ? { ...options, schemaIndex: index, schemaIndexFile: file } : options,
  });
  return { diagnostics, calls: calledNames(text, languageId) };
}
