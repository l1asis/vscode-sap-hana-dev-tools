import { isKeyValueArtifact } from '../formatter/detect';
import {
  DEDICATED_ARTIFACT_LANGUAGES,
  SQL_LANGUAGES,
  XSJS_LANGUAGES,
} from '../formatter/dispatch';
import { CGUL_SYNTAX_LANGUAGES, XML_SYNTAX_LANGUAGES } from './artifact-syntax';
import { analyzeCalculationView } from './calculationview';
import { analyzeConfiguration } from './configuration';
import { analyzeDefinitionNames } from './duplicate-names';
import { analyzeDuplicateObjects } from './duplicate-objects';
import { analyzeForeignKeys } from './foreign-keys';
import { analyzeHdiConfig } from './hdi-config';
import { analyzeMigration } from './migrator';
import { analyzeObjectFileName } from './object-name';
import { analyzeODataService } from './odata';
import { analyzeRolesAndGrants, analyzeXsodata } from './roles-grants';
import { analyzeSqlScript } from './sqlscript';
import { dropCursorsWithSyntaxErrors } from './sqlscript-cursors';
import { analyzeTableData } from './tabledata';
import { analyzeStyle, refreshStyleDocumentFixes } from './style';
import { analyzeSuffixMigration, SUFFIX_MIGRATION_LANGUAGES } from './suffix-migration';
import { mapEmbeddedDiagnostics } from './embedded-sql';
import { analyzeNameLengths } from './name-length';
import { analyzeNamingConventions } from './naming-conventions';
import { analyzeSyntax, classicKvEmbeddedSql } from './syntax';
import { analyzeCdsRowOrder } from './sql-order-by';
import { applyRuleSettings, filterSuppressedDiagnostics } from './suppression';
import { maskForeignBodies } from './foreign-bodies';
import { analyzeTableLimits } from './table-limits';
import { analyzeTableTypeSizes } from './type-sizes';
import { type AnalyzerContext, type AnalyzerDiagnostic } from './types';
import { analyzeXsaccess } from './xsaccess';
import { analyzeXsjs } from './xsjs';

/** Languages the SQLScript analyzer reads (`sqlscript.ts`). */
export const SQLSCRIPT_ANALYZER_LANGUAGES: ReadonlySet<string> = new Set([
  'hanasql',
  'sql',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdblibrary',
  'hdbtrigger',
]);

/** Languages whose text the SQL tokenizer reads, and whose R and GraphScript routine bodies are blanked. */
const SQL_TEXT_LANGUAGES = new Set<string>(['sql', ...SQL_LANGUAGES, ...SQLSCRIPT_ANALYZER_LANGUAGES]);

/** Files with SQL whose names no other analyzer reads: the SQLScript analyzer reads those of its languages and of `.hdbview`. */
const NAME_LANGUAGES: ReadonlySet<string> = new Set([...SQL_LANGUAGES, 'hdbmigrationtable'].filter((l) => l !== 'hdbview' && !SQLSCRIPT_ANALYZER_LANGUAGES.has(l)));

export const ANALYZER_LANGUAGES: readonly string[] = Array.from(
  new Set<string>([
    'sql',
    ...SQL_LANGUAGES,
    ...DEDICATED_ARTIFACT_LANGUAGES,
    ...XSJS_LANGUAGES,
    'calculationview',
    'hdbcalculationview',
    ...XML_SYNTAX_LANGUAGES,
    ...CGUL_SYNTAX_LANGUAGES,
    'xsxmla',
    ...SUFFIX_MIGRATION_LANGUAGES,
  ])
);

/** Security and performance rules on the embedded SQL of a Classic `.hdbview` / `.hdbsequence` `[XSC]`. */
function analyzeKvEmbeddedSql(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const out: AnalyzerDiagnostic[] = [];
  for (const emb of classicKvEmbeddedSql(ctx.languageId, ctx.text)) {
    if (!emb.sql.trim()) continue;
    const embeddedQuery = ctx.languageId === 'hdbview' ? ('view' as const) : undefined;
    // the SQL sits in a KV string: its own comments suppress (rule-suppression.md §1)
    const sql = analyzeSqlScript({ ...ctx, languageId: 'hanasql', text: emb.sql, embeddedQuery });
    out.push(...mapEmbeddedDiagnostics(filterSuppressedDiagnostics(emb.sql, 'hanasql', sql), emb));
  }
  return out;
}

function analyzeSemantics(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { languageId, text } = ctx;

  if (SQLSCRIPT_ANALYZER_LANGUAGES.has(languageId)) {
    const sql = analyzeSqlScript(ctx);
    // HANA-LINT-201 .. 206 with `syntax`, HANA-PERF-022 with `performance`
    if (ctx.options?.syntax === false && ctx.options?.performance === false) return sql;
    const config = analyzeConfiguration(ctx);
    return config.length === 0 ? sql : [...sql, ...config];
  }

  if (languageId === 'hdbview') {
    if (isKeyValueArtifact(languageId, text)) {
      return [...analyzeMigration(ctx), ...analyzeKvEmbeddedSql(ctx)];
    }
    return analyzeSqlScript(ctx);
  }

  if (languageId === 'hdbsequence') {
    return [...analyzeMigration(ctx), ...analyzeKvEmbeddedSql(ctx)];
  }

  if (languageId === 'hdbdd' || languageId === 'hdbcds') {
    const migration = analyzeMigration(ctx);
    if (ctx.options?.performance === false) return migration;
    // HANA-PERF-020 view trigger (performance-rules.md §3)
    const rowOrder = analyzeCdsRowOrder(text);
    return rowOrder.length === 0 ? migration : [...migration, ...rowOrder];
  }

  if (
    languageId === 'hdbtable' ||
    languageId === 'hdbstructure' ||
    languageId === 'hdbschema' ||
    languageId === 'hdbti'
  ) {
    return analyzeMigration(ctx);
  }

  if (languageId === 'hdbrole') {
    return [...analyzeRolesAndGrants(ctx), ...analyzeMigration(ctx)];
  }

  if (languageId === 'hdbgrants' || languageId === 'hdbrevokes') {
    return analyzeRolesAndGrants(ctx);
  }

  if (languageId === 'xsaccess') {
    return analyzeXsaccess(ctx);
  }

  if (languageId === 'xsodata') {
    return [...analyzeXsodata(ctx), ...analyzeODataService(ctx)];
  }

  if (languageId === 'hdbtabledata') {
    return analyzeTableData(ctx);
  }

  return [];
}

/**
 * Runs all relevant Phase 3 static analyzers (Syntax, Security, Performance, Calculation View, Migration)
 * on a document in pure TypeScript without any VS Code runtime dependency.
 */
export function analyzeDocument(document: AnalyzerContext): AnalyzerDiagnostic[] {
  // A lone CR ends a line, as in the editor: every rule sees a line feed at the same offset (syntax-rules.md §1 item 8)
  const input = /\r(?!\n)/.test(document.text) ? { ...document, text: document.text.replace(/\r(?!\n)/g, '\n') } : document;
  // R and GraphScript routine bodies are blank for every SQL rule (syntax-rules.md §1 item 6)
  const ctx = SQL_TEXT_LANGUAGES.has(input.languageId) ? { ...input, text: maskForeignBodies(input.text) } : input;
  const fileLevel = [...analyzeSuffixMigration(ctx), ...analyzeObjectFileName(ctx), ...analyzeHdiConfig(ctx), ...analyzeDuplicateObjects(ctx)];
  const rest = analyzeByLanguage(ctx);
  const style = analyzeStyle(ctx);
  const all = [...fileLevel, ...rest, ...style, ...analyzeNamingConventions(ctx)];
  // suppression, then hanasql.analyze.rules (rule-suppression.md §1)
  const result = applyRuleSettings(filterSuppressedDiagnostics(ctx.text, ctx.languageId, all), ctx.options?.rules);
  // the style rules' document-wide fixes cover what is still reported (style-rules.md §4)
  return style.length === 0 ? result : refreshStyleDocumentFixes(result);
}

function analyzeByLanguage(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  const { languageId } = ctx;

  if (languageId === 'xsjs' || languageId === 'xsjslib') {
    return analyzeXsjs(ctx);
  }

  if (languageId === 'calculationview' || languageId === 'hdbcalculationview') {
    return analyzeCalculationView(ctx);
  }

  // HANA-LINT-417, 418 and 422 to 424 in files with a definition (type-rules.md §18, §19, §23 to §25); the SQLScript analyzer reports them in the other SQL files
  const definitions =
    ctx.options?.syntax === false
      ? []
      : [
          ...analyzeTableTypeSizes(languageId, ctx.text, ctx.options?.targetPlatforms),
          ...analyzeDefinitionNames(languageId, ctx.text),
          ...analyzeForeignKeys(languageId, ctx.text, ctx.options),
          ...analyzeTableLimits(languageId, ctx.text, ctx.options?.targetPlatforms),
          ...(NAME_LANGUAGES.has(languageId) ? analyzeNameLengths(languageId, ctx.text, ctx.options?.targetPlatforms) : []),
        ];
  const semantic = [...analyzeSemantics(ctx), ...definitions];
  const syntax = analyzeSyntax(ctx);
  return semantic.length === 0 ? syntax : syntax.length === 0 ? semantic : [...syntax, ...dropCursorsWithSyntaxErrors(ctx.text, semantic, syntax)];
}
