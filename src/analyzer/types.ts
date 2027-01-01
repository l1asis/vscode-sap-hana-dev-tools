import { DEFAULTS as FORMAT_DEFAULTS, type CaseMode, type CommaPosition, type NotEqualOperatorMode } from '../formatter/options';
import type { SchemaIndex } from './schema-index';
import { ALL_PLATFORMS, type TargetPlatforms } from './target-platforms';

export type DiagnosticSeverityLevel = 'error' | 'warning' | 'information' | 'hint';

export type DiagnosticTagKind = 'deprecated' | 'unnecessary';

export type DiagnosticCategory =
  | 'security'
  | 'performance'
  | 'lint'
  | 'migration'
  | 'calculationview'
  | 'syntax'
  | 'style';

export type { PlatformId, TargetPlatforms } from './target-platforms';

/** `hanasql.analyze.styleConsistency` (style-rules.md §2). */
export type StyleConsistencyMode = 'off' | 'inconsistent' | 'formatter';

/** `hanasql.analyze.namingConventions` (naming-conventions.md §3). */
export type NamingConventionMode = 'off' | 'importExport' | 'custom';

/** A name kind of naming-conventions.md §4, as named in `hanasql.analyze.namingPrefixes`. */
export type NameKind =
  | 'inScalarParameter'
  | 'inTableParameter'
  | 'outScalarParameter'
  | 'outTableParameter'
  | 'inoutParameter'
  | 'returnValue'
  | 'localScalarVariable'
  | 'localRowVariable'
  | 'localTableVariable'
  | 'constant'
  | 'cursor'
  | 'tableType';

/** `hanasql.analyze.namingPrefixes`: name kind -> prefix; `''` leaves a kind unchecked. */
export type NamingPrefixes = Readonly<Partial<Record<NameKind, string>>>;

/** The `hanasql.format.*` settings the style rules compare with in `formatter` mode (style-rules.md §1). */
export interface StylePreferences {
  readonly notEqualOperator: NotEqualOperatorMode;
  readonly keywordCase: CaseMode;
  readonly functionCase: CaseMode;
  readonly dataTypeCase: CaseMode;
  readonly identifierCase: CaseMode;
  readonly commaPosition: CommaPosition;
  readonly spaceAfterComma: boolean;
}

/** `HANA-LINT-008` scope (performance-rules.md): no reports, SQL contexts only, or also imperative reads. */
export type VariableColonMode = 'off' | 'sql' | 'all';

export interface TextEditSpan {
  readonly start: number;
  readonly end: number;
  readonly newText: string;
}

export interface CodeFixSuggestion {
  readonly title: string;
  readonly kind: 'quickfix' | 'refactor' | 'source';
  readonly isPreferred?: boolean;
  readonly edits: readonly TextEditSpan[];
  /** `edits` change this other file (its key in the schema index) and are spans of `text`, not of the document. */
  readonly inFile?: { readonly file: string; readonly text: string };
  /**
   * Also rename the document's file in its folder: `toExtension` replaces the last suffix
   * (`f.searchruleset` -> `f.hdbsearchruleset`), `toBaseName` the name before it (`old.hdbprocedure` -> `NEW.hdbprocedure`).
   */
  readonly rename?: { readonly toExtension?: string; readonly toBaseName?: string };
  /**
   * `edits` give the object of the diagnostic this name (normalized). With the workspace index, its references in other
   * files change, too (naming-rules.md).
   */
  readonly renameObject?: string;
}

export interface AnalyzerDiagnostic {
  readonly ruleId: string;
  readonly sapCode?: string;
  readonly category: DiagnosticCategory;
  readonly severity: DiagnosticSeverityLevel;
  readonly tags?: readonly DiagnosticTagKind[];
  readonly message: string;
  readonly start: number;
  readonly end: number;
  readonly fixes: readonly CodeFixSuggestion[];
  /** `HANA-PERF-023`: the names of the tables on both sides, for a look at the plan. Only those that the query names itself. */
  readonly crossed?: CrossedTables;
}

/** The tables of the group of a `FROM` clause that nothing relates to the others, and the others. */
export interface CrossedTables {
  readonly own: readonly string[];
  readonly others: readonly string[];
}

export interface AnalyzerOptions {
  readonly security: boolean;
  readonly performance: boolean;
  readonly migration: boolean;
  readonly calculationView: boolean;
  readonly syntax: boolean;
  /** The resolved target platform set (sql-intellisense.md §11); empty counts as every platform. */
  readonly targetPlatforms: TargetPlatforms;
  /** `HANA-LINT-302`: report HDI artifacts whose object name differs from the file name (`naming-rules.md`). */
  readonly fileNameConvention: boolean;
  /** `HANA-LINT-008`: SQLScript variable reads without `:` (`hanasql.analyze.variableColon`). */
  readonly variableColon: VariableColonMode;
  /** Resolved dialect of an `.xsjs` / `.xsjslib` file (`xsjs-language-service.md` §7, `hanasql.xsjs.dialect`). */
  readonly xsjsDialect: 'xsjs' | 'async-xsjs';
  /**
   * `HANA-SYN-030`..`034` for `.xsjs` / `.xsjslib`: `false` while TypeScript serves XSJS files and
   * reports their syntax errors itself (`xsjs-language-service.md` §6.2).
   */
  readonly xsjsLexicalSyntax: boolean;
  /** `HANA-STYLE-*`: off, mixed forms in a file, or forms other than the formatter settings (style-rules.md §2). */
  readonly styleConsistency: StyleConsistencyMode;
  /** The formatter settings of the document, for `styleConsistency: 'formatter'`. */
  readonly stylePreferences: StylePreferences;
  /** `HANA-STYLE-101` .. `103`: off, the `importExport` preset or custom prefixes (naming-conventions.md §3). */
  readonly namingConventions: NamingConventionMode;
  /** `hanasql.analyze.namingPrefixes`: per-kind prefixes over the preset. */
  readonly namingPrefixes: NamingPrefixes;
  /** `hanasql.analyze.rules`: upper-case rule ID -> `off` or a severity (`rule-suppression.md` §2). */
  readonly rules: Readonly<Record<string, RuleSetting>>;
  /**
   * The workspace schema index: the procedures of other files that a `CALL` may call (type-rules.md §11.2). Absent
   * without the index (command line, tests); the rules then read the file alone.
   */
  readonly schemaIndex?: SchemaIndex;
  /** The key of the analyzed document in `schemaIndex` (its URI): its own objects there are not read. */
  readonly schemaIndexFile?: string;
  /** `false` for a document in a folder that the index leaves out: its `.hdiconfig` may be missing there (hdi-config-rules.md §3.1). */
  readonly schemaIndexCovers?: boolean;
  /**
   * The workspace schema index with the catalog of the connected database behind it, for the rules that read it
   * (`docs/specs/connectivity/editor-catalog.md` §7). Absent without a connection, and in the analysis of the workspace.
   */
  readonly database?: { readonly index: SchemaIndex; readonly connection: string };
}

/** A `hanasql.analyze.rules` value: turn the rule off or give it another severity. */
export type RuleSetting = 'off' | DiagnosticSeverityLevel;

export const DEFAULT_ANALYZER_OPTIONS: AnalyzerOptions = {
  security: true,
  performance: true,
  migration: true,
  calculationView: true,
  syntax: true,
  targetPlatforms: ALL_PLATFORMS,
  fileNameConvention: false,
  variableColon: 'sql',
  xsjsDialect: 'xsjs',
  xsjsLexicalSyntax: true,
  styleConsistency: 'off',
  stylePreferences: {
    notEqualOperator: FORMAT_DEFAULTS.notEqualOperator,
    keywordCase: FORMAT_DEFAULTS.keywordCase,
    functionCase: FORMAT_DEFAULTS.functionCase,
    dataTypeCase: FORMAT_DEFAULTS.dataTypeCase,
    identifierCase: FORMAT_DEFAULTS.identifierCase,
    commaPosition: FORMAT_DEFAULTS.commaPosition,
    spaceAfterComma: FORMAT_DEFAULTS.spaceAfterComma,
  },
  namingConventions: 'off',
  namingPrefixes: {},
  rules: {},
};

export interface AnalyzerContext {
  readonly text: string;
  readonly languageId: string;
  readonly filePath?: string;
  readonly options?: Partial<AnalyzerOptions>;
  /** Internal: the text is the `query` of a Classic `.hdbview` `[XSC]` (`HANA-PERF-020` view trigger). */
  readonly embeddedQuery?: 'view';
}

export interface TextPosition {
  readonly line: number;
  readonly character: number;
}

/**
 * Fast line-start index mapping character offsets to 0-based `(line, character)` coordinates.
 */
export class LineIndex {
  private readonly lineStarts: number[];

  constructor(private readonly text: string) {
    this.lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '\n') {
        this.lineStarts.push(i + 1);
      }
    }
  }

  lineAt(offset: number): number {
    const clamped = Math.max(0, Math.min(offset, this.text.length));
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.lineStarts[mid] <= clamped) {
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return hi;
  }

  positionAt(offset: number): TextPosition {
    const clamped = Math.max(0, Math.min(offset, this.text.length));
    const line = this.lineAt(clamped);
    return {
      line,
      character: clamped - this.lineStarts[line],
    };
  }
}

/**
 * Applies non-overlapping `TextEditSpan` replacements to `text` deterministically.
 */
export function applyTextEdits(text: string, edits: readonly TextEditSpan[]): string {
  const sorted = [...edits].sort((a, b) => b.start - a.start || b.end - a.end);
  let out = text;
  let lastStart = out.length + 1;
  for (const edit of sorted) {
    const start = Math.max(0, Math.min(edit.start, out.length));
    const end = Math.max(start, Math.min(edit.end, out.length));
    if (end > lastStart) continue;
    out = out.slice(0, start) + edit.newText + out.slice(end);
    lastStart = start;
  }
  return out;
}

/** `/src/old.hdbprocedure` + `{ toBaseName: 'NEW' }` -> `/src/NEW.hdbprocedure` (the folder never changes). */
export function renamedPath(filePath: string, rename: NonNullable<CodeFixSuggestion['rename']>): string {
  return filePath.replace(
    /([^/\\]*?)(\.[^./\\]*)?$/,
    (_m, base: string, ext: string | undefined) => `${rename.toBaseName ?? base}${rename.toExtension ?? ext ?? ''}`
  );
}

export function resolveAnalyzerOptions(partial?: Partial<AnalyzerOptions>): AnalyzerOptions {
  return {
    ...DEFAULT_ANALYZER_OPTIONS,
    ...(partial ?? {}),
  };
}
