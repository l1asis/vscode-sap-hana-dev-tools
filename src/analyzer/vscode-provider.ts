import * as vscode from 'vscode';
import { ANALYZER_LANGUAGES, analyzeDocument } from './dispatch';
import type { ObjectReferenceHost } from '../sql/vscode-object-references';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { convertArtifactDirection } from './migrator';
import { clearDialectCache, readDialectSetting, resolveDialect } from '../ts-plugin/dialect';
import { currentXsjsMode, onDidChangeXsjsMode } from '../xsjs/mode';
import { resolveRuleSettings, suppressionFixes } from './suppression';
import { NAME_KINDS } from './naming-conventions';
import {
  DEFAULT_ANALYZER_OPTIONS,
  type AnalyzerDiagnostic,
  type AnalyzerOptions,
  type CodeFixSuggestion,
  type DiagnosticSeverityLevel,
  type DiagnosticTagKind,
  type NameKind,
  type NamingConventionMode,
  type NamingPrefixes,
  type StyleConsistencyMode,
  type StylePreferences,
  renamedPath,
} from './types';
import { currentTargetPlatforms, onDidChangeTargetPlatforms } from './platform-tracker';
import { resolveOptions } from '../formatter/options';
import { registerWorkspaceAnalysis, type WorkspaceAnalysis } from './vscode-workspace';
import { createPositionMapper } from './workspace-summary';
import { indexNames, readsAny } from './workspace-analysis';
import type { LanguageContribution } from './workspace-files';
import type { EditorCatalog } from '../connectivity/vscode-editor-catalog';
import type { PlanChecks } from '../connectivity/vscode-plan-checks';

/** Documents that no user writes: the text that a formatter works on, and definitions that the database gives. */
const UNCHECKED_SCHEMES: ReadonlySet<string> = new Set(['hanasql-xsjs-format', 'hanasql-catalog']);

/** The `source` of the analyzer's diagnostics. */
export const DIAGNOSTIC_SOURCE = 'SAP HANA';

function readAnalyzerOptions(): { enabled: boolean; options: AnalyzerOptions } {
  const cfg = vscode.workspace.getConfiguration('hanasql').get<Record<string, unknown>>('analyze') ?? {};
  const enabled = cfg.enable !== false;

  return {
    enabled,
    options: {
      security: cfg.security !== false,
      performance: cfg.performance !== false,
      migration: cfg.migration !== false,
      calculationView: cfg.calculationView !== false,
      syntax: cfg.syntax !== false,
      targetPlatforms: currentTargetPlatforms(),
      fileNameConvention: cfg.fileNameConvention === true,
      variableColon:
        cfg.variableColon === 'off' || cfg.variableColon === 'all' || cfg.variableColon === 'sql'
          ? cfg.variableColon
          : DEFAULT_ANALYZER_OPTIONS.variableColon,
      xsjsDialect: DEFAULT_ANALYZER_OPTIONS.xsjsDialect, // per file in analyzerOptionsFor
      xsjsLexicalSyntax: DEFAULT_ANALYZER_OPTIONS.xsjsLexicalSyntax, // per file in analyzerOptionsFor
      styleConsistency: readStyleMode(cfg.styleConsistency),
      stylePreferences: DEFAULT_ANALYZER_OPTIONS.stylePreferences, // per file in analyzerOptionsFor
      namingConventions: readNamingMode(cfg.namingConventions),
      namingPrefixes: readNamingPrefixes(cfg.namingPrefixes),
      rules: resolveRuleSettings(cfg.rules),
    },
  };
}

function readStyleMode(value: unknown): StyleConsistencyMode {
  return value === 'inconsistent' || value === 'formatter' ? value : 'off';
}

function readNamingMode(value: unknown): NamingConventionMode {
  return value === 'importExport' || value === 'custom' ? value : 'off';
}

/** `hanasql.analyze.namingPrefixes`: the string values of known kinds (naming-conventions.md §3). */
function readNamingPrefixes(value: unknown): NamingPrefixes {
  if (!value || typeof value !== 'object') return {};
  const out: Partial<Record<NameKind, string>> = {};
  for (const kind of NAME_KINDS) {
    const prefix = (value as Record<string, unknown>)[kind];
    if (typeof prefix === 'string') out[kind] = prefix;
  }
  return out;
}

/** The `hanasql.format.*` settings of one file, as the formatter resolves them (style-rules.md §2). */
function readStylePreferences(scope: vscode.Uri): StylePreferences {
  const cfg = vscode.workspace.getConfiguration('hanasql.format', scope);
  const o = resolveOptions({
    notEqualOperator: cfg.get('notEqualOperator'),
    keywordCase: cfg.get('keywordCase'),
    functionCase: cfg.get('functionCase'),
    dataTypeCase: cfg.get('dataTypeCase'),
    identifierCase: cfg.get('identifierCase'),
    commaPosition: cfg.get('commaPosition'),
    spaceAfterComma: cfg.get('spaceAfterComma'),
  });
  return {
    notEqualOperator: o.notEqualOperator,
    keywordCase: o.keywordCase,
    functionCase: o.functionCase,
    dataTypeCase: o.dataTypeCase,
    identifierCase: o.identifierCase,
    commaPosition: o.commaPosition,
    spaceAfterComma: o.spaceAfterComma,
  };
}

/** Command of the `Turn off <rule> in ... settings` QuickFix (rule-suppression.md §5). */
export const TURN_OFF_RULE_COMMAND = 'hanasql.analyze.turnOffRule';

/** Workspace settings with an open folder, user settings without one. */
function settingsTarget(): vscode.ConfigurationTarget {
  return vscode.workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

/** Sets `hanasql.analyze.rules[ruleId]` to `off`, keeping the other entries of the same settings scope. */
async function turnOffRule(ruleId: unknown): Promise<void> {
  if (typeof ruleId !== 'string' || !ruleId) return;
  const cfg = vscode.workspace.getConfiguration('hanasql.analyze');
  const target = settingsTarget();
  const inspected = cfg.inspect<Record<string, unknown>>('rules');
  const current = (target === vscode.ConfigurationTarget.Workspace ? inspected?.workspaceValue : inspected?.globalValue) ?? {};
  await cfg.update('rules', { ...current, [ruleId]: 'off' }, target);
}

function mapSeverity(sev: DiagnosticSeverityLevel): vscode.DiagnosticSeverity {
  switch (sev) {
    case 'error':
      return vscode.DiagnosticSeverity.Error;
    case 'warning':
      return vscode.DiagnosticSeverity.Warning;
    case 'information':
      return vscode.DiagnosticSeverity.Information;
    case 'hint':
      return vscode.DiagnosticSeverity.Hint;
  }
}

function mapTags(tags?: readonly DiagnosticTagKind[]): vscode.DiagnosticTag[] | undefined {
  if (!tags || tags.length === 0) return undefined;
  return tags.map((t) =>
    t === 'deprecated' ? vscode.DiagnosticTag.Deprecated : vscode.DiagnosticTag.Unnecessary
  );
}

/**
 * The options of the file at `uri` in `languageId`, the same for an open document and for workspace analysis
 * (workspace-analysis.md §3); `undefined` while `hanasql.analyze.enable` is `false`.
 */
function analyzerOptionsFor(uri: vscode.Uri, languageId: string): AnalyzerOptions | undefined {
  const { enabled, options } = readAnalyzerOptions();
  if (!enabled) return undefined;
  const xsjsDialect =
    languageId === 'xsjs' || languageId === 'xsjslib'
      ? resolveDialect(
          uri.scheme === 'file' ? uri.fsPath : '',
          readDialectSetting(vscode.workspace.getConfiguration('hanasql').get('xsjs.dialect'))
        )
      : options.xsjsDialect;
  return {
    ...options,
    xsjsDialect,
    xsjsLexicalSyntax: currentXsjsMode() === 'fallback',
    stylePreferences: options.styleConsistency === 'formatter' ? readStylePreferences(uri) : options.stylePreferences,
  };
}

function toVsDiagnostics(
  diagnostics: readonly AnalyzerDiagnostic[],
  positionAt: (offset: number) => vscode.Position
): vscode.Diagnostic[] {
  return diagnostics.map((d) => {
    const range = new vscode.Range(positionAt(d.start), positionAt(d.end));
    const diag = new vscode.Diagnostic(range, d.message, mapSeverity(d.severity));
    diag.source = DIAGNOSTIC_SOURCE;
    diag.code = d.sapCode ? `${d.ruleId} (${d.sapCode})` : d.ruleId;
    const mappedTags = mapTags(d.tags);
    if (mappedTags) diag.tags = mappedTags;
    return diag;
  });
}

/**
 * Registers the Phase 3 offline diagnostic engine, CodeAction QuickFix provider,
 * and interactive XSC <-> HDI migration commands. `schemaIndex`: the workspace schema index, for the procedures of
 * other files that open documents call (type-rules.md §11.2, workspace-index.md §4.4). `references`: changes the names
 * of an object in other files for the QuickFixes of naming-rules.md. `catalog`: the catalog of the connected database, for
 * open documents (docs/specs/connectivity/editor-catalog.md §7). `plans`: looks for a cross product in the plan of a query
 * (docs/specs/connectivity/query-plan.md §6).
 */
export function registerAnalyzerFeatures(languages: readonly LanguageContribution[], schemaIndex?: WorkspaceSchemaIndex, references?: ObjectReferenceHost, catalog?: EditorCatalog, plans?: PlanChecks): Pick<WorkspaceAnalysis, 'disposables' | 'errorsIn'> {
  const languageSet = new Set(ANALYZER_LANGUAGES);
  /** The options of a file, with whether the index reads its folder (hdi-config-rules.md §3.1). */
  const optionsFor = (uri: vscode.Uri, languageId: string): AnalyzerOptions | undefined => {
    const options = analyzerOptionsFor(uri, languageId);
    return options && schemaIndex ? { ...options, schemaIndexCovers: schemaIndex.covers(uri) } : options;
  };
  const collection = vscode.languages.createDiagnosticCollection('hanasql');
  const resultsByUri = new Map<string, AnalyzerDiagnostic[]>();
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // workspace results of unopened files share the collection (workspace-analysis.md §4)
  const workspace = registerWorkspaceAnalysis(
    {
      collection,
      isOpen: (uri) => {
        const key = uri.toString();
        return vscode.workspace.textDocuments.some((d) => d.uri.toString() === key);
      },
      optionsFor,
      refresh: (doc) => refreshDocument(doc),
      openResult: (uri) => resultsByUri.get(uri.toString()),
      schemaIndex: () => (schemaIndex?.isEnabled() ? schemaIndex.index : undefined),
      indexBuilt: () => schemaIndex?.whenBuilt() ?? Promise.resolve(),
      toVsDiagnostics,
    },
    languages,
    ANALYZER_LANGUAGES
  );

  const refreshDocument = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    if (!languageSet.has(doc.languageId) || UNCHECKED_SCHEMES.has(doc.uri.scheme)) {
      collection.delete(doc.uri);
      resultsByUri.delete(key);
      return;
    }

    const options = optionsFor(doc.uri, doc.languageId);
    if (!options) {
      collection.delete(doc.uri);
      resultsByUri.delete(key);
      return;
    }

    const index = schemaIndex?.isEnabled() ? schemaIndex.index : undefined;
    const text = doc.getText();
    const database = index && catalog?.of(doc, text, true);
    // the check waits until every file is read
    if (database && !index.complete) void schemaIndex!.whenBuilt().then(() => schemaIndex!.index.complete && !doc.isClosed && scheduleRefresh(doc));
    const found = analyzeDocument({
      text,
      languageId: doc.languageId,
      filePath: doc.uri.fsPath,
      options: index
        ? { ...options, schemaIndex: index, schemaIndexFile: key, ...(database ? { database: { index: index.withCatalog(database), connection: database.connection } } : {}) }
        : options,
    });
    const analyzerDiagnostics = plans?.applyTo(doc, text, found, options.rules) ?? found;
    resultsByUri.set(key, analyzerDiagnostics);
    collection.set(doc.uri, toVsDiagnostics(analyzerDiagnostics, (offset) => doc.positionAt(offset)));
  };

  const scheduleRefresh = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    const prev = pendingTimers.get(key);
    if (prev) clearTimeout(prev);
    pendingTimers.set(
      key,
      setTimeout(() => {
        pendingTimers.delete(key);
        refreshDocument(doc);
      }, 200)
    );
  };

  /** Open documents first, then the workspace results of closed files (workspace-analysis.md §4). */
  const refreshAllOpen = (): void => {
    for (const doc of vscode.workspace.textDocuments) {
      refreshDocument(doc);
    }
    workspace.inputsChanged();
  };

  /** The actions whose edits are worked out when they are applied: they read the files of the workspace. */
  const renames = new WeakMap<vscode.CodeAction, { readonly document: vscode.TextDocument; readonly at: number; readonly fix: CodeFixSuggestion; readonly edit: vscode.WorkspaceEdit }>();

  const codeActionProvider: vscode.CodeActionProvider = {
    async resolveCodeAction(action, token) {
      const rename = renames.get(action);
      if (!rename) return action;
      const result = await references?.fix(rename.document, rename.at, rename.fix, token);
      if (result && 'error' in result) void vscode.window.showErrorMessage(result.error);
      // without the object in the index, the file alone changes
      else if (!token.isCancellationRequested) action.edit = result ?? rename.edit;
      return action;
    },
    provideCodeActions(document, range, context) {
      const stored = resultsByUri.get(document.uri.toString());
      if (!stored || stored.length === 0) return undefined;

      const reqStart = document.offsetAt(range.start);
      const reqEnd = document.offsetAt(range.end);
      const actions: vscode.CodeAction[] = [];

      const vsDiagnosticsOf = (diag: AnalyzerDiagnostic): vscode.Diagnostic[] => {
        const diagRange = new vscode.Range(document.positionAt(diag.start), document.positionAt(diag.end));
        const diagCode = diag.sapCode ? `${diag.ruleId} (${diag.sapCode})` : diag.ruleId;
        const matching = context.diagnostics.filter((vd) => vd.code === diagCode && vd.range.isEqual(diagRange));
        return matching.length > 0 ? matching : [new vscode.Diagnostic(diagRange, diag.message, mapSeverity(diag.severity))];
      };

      /** A fix in another file counts until the open document of that file changes; the analysis then follows. */
      const isCurrent = ({ inFile }: CodeFixSuggestion): boolean =>
        !inFile || vscode.workspace.textDocuments.every((d) => d.uri.toString() !== inFile.file || d.getText() === inFile.text);

      const toAction = (fix: CodeFixSuggestion, diagnostics: vscode.Diagnostic[], at = 0): vscode.CodeAction => {
        const kind = fix.kind === 'refactor' ? vscode.CodeActionKind.RefactorRewrite : vscode.CodeActionKind.QuickFix;
        const action = new vscode.CodeAction(fix.title, kind);
        if (fix.isPreferred) action.isPreferred = true;
        const edit = new vscode.WorkspaceEdit();
        const uri = fix.inFile ? vscode.Uri.parse(fix.inFile.file) : document.uri;
        const mapper = fix.inFile && createPositionMapper(fix.inFile.text);
        const positionAt = (offset: number): vscode.Position => {
          if (!mapper) return document.positionAt(offset);
          const p = mapper(offset);
          return new vscode.Position(p.line, p.character);
        };
        for (const span of fix.edits) {
          edit.replace(
            uri,
            new vscode.Range(positionAt(span.start), positionAt(span.end)),
            span.newText
          );
        }
        if (fix.rename) {
          const target = document.uri.with({ path: renamedPath(document.uri.path, fix.rename) });
          edit.renameFile(document.uri, target, { overwrite: false });
        }
        if (references?.isEnabled() && (fix.renameObject !== undefined || fix.rename?.toBaseName !== undefined)) renames.set(action, { document, at, fix, edit });
        else action.edit = edit;
        action.diagnostics = diagnostics;
        return action;
      };

      // the first diagnostic of each rule under the cursor gets the suppression actions (rule-suppression.md §5)
      const firstOfRule = new Map<string, AnalyzerDiagnostic>();
      for (const diag of stored) {
        // Include if diagnostic overlaps requested selection/cursor range
        if (diag.end < reqStart || diag.start > reqEnd) continue;
        if (!firstOfRule.has(diag.ruleId)) firstOfRule.set(diag.ruleId, diag);
        const command = plans?.commandFor(document, document.getText(), diag);
        if (command) {
          const look = new vscode.CodeAction(command.title, vscode.CodeActionKind.QuickFix);
          look.command = command;
          look.diagnostics = vsDiagnosticsOf(diag);
          actions.push(look);
        }
        if (diag.fixes.length === 0) continue;
        const vsDiags = vsDiagnosticsOf(diag);
        for (const fix of diag.fixes) if (isCurrent(fix)) actions.push(toAction(fix, vsDiags, diag.end));
      }

      if (firstOfRule.size > 0) {
        const text = document.getText();
        const inWorkspace = settingsTarget() === vscode.ConfigurationTarget.Workspace;
        for (const [ruleId, diag] of firstOfRule) {
          const vsDiags = vsDiagnosticsOf(diag);
          for (const fix of suppressionFixes(text, document.languageId, ruleId, diag.start)) {
            actions.push(toAction(fix, vsDiags));
          }
          const off = new vscode.CodeAction(
            `Turn off ${ruleId} in ${inWorkspace ? 'workspace' : 'user'} settings`,
            vscode.CodeActionKind.QuickFix
          );
          off.command = { command: TURN_OFF_RULE_COMMAND, title: off.title, arguments: [ruleId] };
          off.diagnostics = vsDiags;
          actions.push(off);
        }
      }

      return actions;
    },
  };

  const selector: vscode.DocumentFilter[] = ANALYZER_LANGUAGES.map((language) => ({ language }));

  /**
   * Open documents that name one of `names` are analyzed again, and so are the workspace results of closed files that
   * name one (workspace-index.md §4.4).
   */
  const signaturesChanged = (names: ReadonlySet<string>): void => {
    for (const doc of vscode.workspace.textDocuments) {
      if (!resultsByUri.has(doc.uri.toString())) continue;
      if (readsAny(indexNames(doc.getText(), doc.languageId, doc.uri.fsPath), names)) scheduleRefresh(doc);
    }
    workspace.signaturesChanged(names);
  };

  refreshAllOpen();

  const disposables = [
    collection,
    ...workspace.disposables,
    vscode.languages.registerCodeActionsProvider(selector, codeActionProvider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite],
    }),
    vscode.commands.registerCommand(TURN_OFF_RULE_COMMAND, turnOffRule),
    ...(schemaIndex ? [schemaIndex.onDidChangeSignatures(signaturesChanged)] : []),
    ...(catalog
      ? [
          catalog.onDidChange((isAffected) => {
            for (const doc of vscode.workspace.textDocuments) if (resultsByUri.has(doc.uri.toString()) && isAffected(doc.uri)) scheduleRefresh(doc);
          }),
        ]
      : []),
    ...(plans ? [plans.onDidChange((uri) => vscode.workspace.textDocuments.filter((doc) => doc.uri.toString() === uri.toString()).forEach(refreshDocument))] : []),
    vscode.workspace.onDidOpenTextDocument(refreshDocument),
    vscode.workspace.onDidChangeTextDocument((e) => scheduleRefresh(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = doc.uri.toString();
      const timer = pendingTimers.get(key);
      if (timer) clearTimeout(timer);
      pendingTimers.delete(key);
      resultsByUri.delete(key);
      // a file with a workspace result is analyzed again from disk instead (workspace-analysis.md §4)
      if (!workspace.handleClose(doc)) collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hanasql.analyze') || e.affectsConfiguration('hanasql.xsjs.dialect')) {
        refreshAllOpen();
      } else if (e.affectsConfiguration('hanasql.format') && readAnalyzerOptions().options.styleConsistency === 'formatter') {
        // the style rules compare with the formatter settings (style-rules.md §2)
        refreshAllOpen();
      } else if (e.affectsConfiguration('hanasql.sql.workspaceIndex')) {
        // open callers follow the names the index announces; closed ones read it again (workspace-analysis.md §4)
        workspace.inputsChanged();
      }
    }),
    // a setting or a workspace marker changed the target platform set (sql-intellisense.md §11.2)
    onDidChangeTargetPlatforms(() => refreshAllOpen()),
    // TypeScript took over or gave back XSJS syntax errors (xsjs-language-service.md §6.2)
    onDidChangeXsjsMode(() => refreshAllOpen()),
    // a package.json can switch the XSJS dialect of the files below it (xsjs-language-service.md §7.2)
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (/(^|[\\/])package\.json$/i.test(doc.fileName)) {
        clearDialectCache();
        refreshAllOpen();
      }
    }),
  ];
  return { disposables, errorsIn: workspace.errorsIn };
}

/**
 * Interactive editor command converting the active artifact between XSC and XSA/HDI syntax.
 */
export async function runMigrationCommand(direction: 'toHdi' | 'toXsc'): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    void vscode.window.showInformationMessage('Open a SAP HANA artifact file first to convert it.');
    return;
  }

  const doc = editor.document;
  const converted = convertArtifactDirection(doc.getText(), doc.languageId, direction, doc.uri.fsPath);
  if (!converted) {
    void vscode.window.showInformationMessage(
      direction === 'toHdi'
        ? `No XSC -> HDI conversion is needed or supported for '${doc.languageId}' in its current format.`
        : `No HDI -> XSC conversion is supported for '${doc.languageId}' in its current format.`
    );
    return;
  }

  const choice = await vscode.window.showQuickPick(
    [
      { label: 'Replace active editor content', action: 'replace' as const },
      { label: 'Open converted output in new editor tab', action: 'preview' as const },
    ],
    {
      placeHolder: converted.note
        ? `${converted.note} — choose how to apply converted output`
        : 'Choose how to apply converted artifact output',
    }
  );
  if (!choice) return;

  if (choice.action === 'replace') {
    const fullRange = new vscode.Range(
      doc.positionAt(0),
      doc.positionAt(doc.getText().length)
    );
    await editor.edit((eb) => eb.replace(fullRange, converted.content));
    return;
  }

  const targetDoc = await vscode.workspace.openTextDocument({
    content: converted.content,
    language: doc.languageId === 'hdbdd' && direction === 'toHdi' ? 'hdbcds' : doc.languageId,
  });
  await vscode.window.showTextDocument(targetDoc, { viewColumn: vscode.ViewColumn.Beside });
}
