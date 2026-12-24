/**
 * One file of workspace analysis (docs/specs/diagnostics/workspace-analysis.md §3, §4): its diagnostics, with the
 * workspace schema index when there is one, the options key its result is compared by, and the names it may read from
 * the index, which decide whether a signature change of the index (workspace-index.md §4.4) concerns it. No `vscode` import, so a
 * command-line analyzer can reuse it.
 */
import { analyzeDocument, SQLSCRIPT_ANALYZER_LANGUAGES } from './dispatch';
import { classicKvEmbeddedSql } from './syntax';
import type { SchemaIndex } from './schema-index';
import { definedNames } from './duplicate-objects';
import { calculationViewNames } from './calculationview-sources';
import { hasBuildPlugin, HDI_CONFIG_NAME } from './hdi-config';
import { sqlScriptSymbolsOf } from './sqlscript-rename';
import { normalizeSqlScriptName } from './sqlscript-symbols';
import { odataNames } from './odata';
import { TABLE_LANGUAGES } from './table-definitions';
import { COMPLETENESS_NAME, tableDataNames } from './tabledata';
import type { AnalyzerDiagnostic, AnalyzerOptions } from './types';
import { namePartDistance } from './typo';

export interface WorkspaceFileInput {
  readonly text: string;
  readonly languageId: string;
  /** The file system path (`HANA-LINT-301`, `HANA-LINT-302`, `HANA-LINT-601`, `HANA-MIG-013` read it). */
  readonly filePath?: string;
  readonly options: AnalyzerOptions;
  /** The workspace schema index, when it is turned on. */
  readonly index?: SchemaIndex;
  /** The key of the file in `index` (its URI), whose own objects the `CALL` checks skip. */
  readonly file: string;
}

export interface WorkspaceFileAnalysis {
  readonly diagnostics: AnalyzerDiagnostic[];
  /** The names the file may read from the index (`indexNames`); `undefined` for a language that reads none. */
  readonly reads: ReadonlySet<string> | undefined;
}

/**
 * The names a text may read from the index (workspace-index.md §4.4): the last name part of every name it writes, after
 * the last `::` and normalized (§3.1), and both parts of a library member call (`lib:member`). A call, a table type, a
 * table or view of a query and a function are all among them. The query of a view counts too, for a Classic view the SQL
 * in its string. An `.hdbtabledata` reads its targets, its data files and `*` (tabledata-rules.md §5), an `.xsodata` the
 * objects of its entity sets and link tables (odata-rules.md §4), a calculation view those of its data sources
 * (calculationview-schema.md §5.1), and an HDI file with a foreign key the names it writes and `*` (type-rules.md §23).
 * A file that defines objects reads their names, since another file may define them too (workspace-index.md §4.5).
 * `undefined` for any other file outside `SQLSCRIPT_ANALYZER_LANGUAGES`, the views, `.hdbtabledata`, `.xsodata` and the
 * calculation views.
 */
export function indexNames(text: string, languageId: string, filePath?: string): ReadonlySet<string> | undefined {
  const read = textNames(text, languageId);
  const defined = definedNames(text, languageId, filePath);
  const names = defined.length > 0 ? new Set([...(read ?? []), ...defined]) : read;
  return hasBuildPlugin(filePath) ? new Set([...(names ?? []), HDI_CONFIG_NAME, COMPLETENESS_NAME]) : names;
}

function textNames(text: string, languageId: string): ReadonlySet<string> | undefined {
  if (languageId === 'hdbtabledata') return tableDataNames(text);
  if (languageId === 'xsodata') return odataNames(text);
  if (languageId === 'calculationview' || languageId === 'hdbcalculationview') return calculationViewNames(text);
  // the tables that a foreign key of an HDI file references (type-rules.md §23)
  const definition = TABLE_LANGUAGES.has(languageId) || languageId === 'hdbconstraint';
  if (definition && !/\bREFERENCES\b/i.test(text)) return undefined;
  if (!SQLSCRIPT_ANALYZER_LANGUAGES.has(languageId) && languageId !== 'hdbview' && !definition) return undefined;
  const out = new Set<string>();
  const embedded = languageId === 'hdbview' ? classicKvEmbeddedSql(languageId, text).map((e) => e.sql) : [];
  for (const t of (embedded.length > 0 ? embedded : [text]).flatMap((sql) => sqlScriptSymbolsOf(sql).tokens)) {
    if (t.type === 'qident') {
      const name = normalizeSqlScriptName(t);
      const at = name.lastIndexOf('::');
      // `"_SYS_BIC"."<package>/<view>"`
      out.add(at >= 0 ? name.slice(at + 2) : name.slice(name.indexOf('/') + 1));
    } else if (t.type === 'word' || t.type === 'var') {
      for (const part of t.text.split(':')) if (part) out.add(part.toUpperCase());
    }
  }
  // the keys of a table are certain only in a complete index (§3.9)
  if (out.has('REFERENCES')) out.add(COMPLETENESS_NAME);
  return out;
}

/**
 * Whether a file that reads `reads` reads one of `names` (workspace-index.md §4.4), or a name close to one by the rule of
 * `HANA-LINT-413` (type-rules.md §14.3), the same letters in another case included: an object of a close name may give,
 * change or take away a suggestion of that rule.
 */
export function readsAny(reads: ReadonlySet<string> | undefined, names: ReadonlySet<string>): boolean {
  if (!reads) return false;
  for (const name of names) if (reads.has(name)) return true;
  const upper = new Set<string>();
  const byHead = new Map<string, string[]>();
  for (const name of names) {
    const u = name.toUpperCase();
    if (!u) continue;
    upper.add(u);
    const list = byHead.get(u[0]);
    if (list) list.push(u);
    else byHead.set(u[0], [u]);
  }
  for (const read of reads) {
    const u = read.toUpperCase();
    if (upper.has(u)) return true;
    if (u.length < 5) continue;
    // A close name starts with the same character, or with the first two swapped.
    for (const head of new Set([u[0], u[1]])) {
      for (const name of byHead.get(head) ?? []) if (namePartDistance(u, name) !== undefined) return true;
    }
  }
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
  return { diagnostics, reads: indexNames(text, languageId, filePath) };
}
