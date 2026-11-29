export type DiagnosticSeverityLevel = 'error' | 'warning' | 'information' | 'hint';

export type DiagnosticTagKind = 'deprecated' | 'unnecessary';

export type DiagnosticCategory =
  | 'security'
  | 'performance'
  | 'lint'
  | 'migration'
  | 'calculationview'
  | 'syntax';

export type TargetPlatform = 'auto' | 'xsc' | 'hdi' | 'cloud';

/**
 * Reads a `hanasql.analyze.targetPlatform` value (sql-intellisense.md §2.3). `xsa` is an alias of `hdi`
 * because an XS Advanced database module deploys through HDI; unknown values fall back to `auto`.
 */
export function resolveTargetPlatform(raw: unknown): TargetPlatform {
  if (raw === 'xsa') return 'hdi';
  return raw === 'xsc' || raw === 'hdi' || raw === 'cloud' || raw === 'auto' ? raw : 'auto';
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
  /**
   * Also rename the document's file in its folder: `toExtension` replaces the last suffix
   * (`f.searchruleset` -> `f.hdbsearchruleset`), `toBaseName` the name before it (`old.hdbprocedure` -> `NEW.hdbprocedure`).
   */
  readonly rename?: { readonly toExtension?: string; readonly toBaseName?: string };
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
}

export interface AnalyzerOptions {
  readonly security: boolean;
  readonly performance: boolean;
  readonly migration: boolean;
  readonly calculationView: boolean;
  readonly syntax: boolean;
  readonly targetPlatform: TargetPlatform;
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
  /** `hanasql.analyze.rules`: upper-case rule ID -> `off` or a severity (`rule-suppression.md` §2). */
  readonly rules: Readonly<Record<string, RuleSetting>>;
}

/** A `hanasql.analyze.rules` value: turn the rule off or give it another severity. */
export type RuleSetting = 'off' | DiagnosticSeverityLevel;

export const DEFAULT_ANALYZER_OPTIONS: AnalyzerOptions = {
  security: true,
  performance: true,
  migration: true,
  calculationView: true,
  syntax: true,
  targetPlatform: 'auto',
  fileNameConvention: false,
  variableColon: 'sql',
  xsjsDialect: 'xsjs',
  xsjsLexicalSyntax: true,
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
