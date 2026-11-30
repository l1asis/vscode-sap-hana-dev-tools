import * as vscode from 'vscode';
import { ANALYZER_LANGUAGES, analyzeDocument } from './dispatch';
import { convertArtifactDirection } from './migrator';
import { clearDialectCache, readDialectSetting, resolveDialect } from '../ts-plugin/dialect';
import { currentXsjsMode, onDidChangeXsjsMode } from '../xsjs/mode';
import { resolveRuleSettings, suppressionFixes } from './suppression';
import {
  DEFAULT_ANALYZER_OPTIONS,
  type AnalyzerDiagnostic,
  type AnalyzerOptions,
  type CodeFixSuggestion,
  type DiagnosticSeverityLevel,
  type DiagnosticTagKind,
  type StyleConsistencyMode,
  type StylePreferences,
  renamedPath,
} from './types';
import { currentTargetPlatforms, onDidChangeTargetPlatforms } from './platform-tracker';
import { resolveOptions } from '../formatter/options';

const DIAGNOSTIC_SOURCE = 'SAP HANA';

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
      xsjsDialect: DEFAULT_ANALYZER_OPTIONS.xsjsDialect, // per document in refreshDocument
      xsjsLexicalSyntax: DEFAULT_ANALYZER_OPTIONS.xsjsLexicalSyntax, // per document in refreshDocument
      styleConsistency: readStyleMode(cfg.styleConsistency),
      stylePreferences: DEFAULT_ANALYZER_OPTIONS.stylePreferences, // per document in refreshDocument
      rules: resolveRuleSettings(cfg.rules),
    },
  };
}

function readStyleMode(value: unknown): StyleConsistencyMode {
  return value === 'inconsistent' || value === 'formatter' ? value : 'off';
}

/** The `hanasql.format.*` settings of one document, as the formatter resolves them (style-rules.md §2). */
function readStylePreferences(doc: vscode.TextDocument): StylePreferences {
  const cfg = vscode.workspace.getConfiguration('hanasql.format', doc);
  const o = resolveOptions({
    notEqualOperator: cfg.get('notEqualOperator'),
    keywordCase: cfg.get('keywordCase'),
    functionCase: cfg.get('functionCase'),
    dataTypeCase: cfg.get('dataTypeCase'),
    commaPosition: cfg.get('commaPosition'),
    spaceAfterComma: cfg.get('spaceAfterComma'),
  });
  return {
    notEqualOperator: o.notEqualOperator,
    keywordCase: o.keywordCase,
    functionCase: o.functionCase,
    dataTypeCase: o.dataTypeCase,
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
 * Registers the Phase 3 offline diagnostic engine, CodeAction QuickFix provider,
 * and interactive XSC <-> HDI migration commands.
 */
export function registerAnalyzerFeatures(): vscode.Disposable[] {
  const languageSet = new Set(ANALYZER_LANGUAGES);
  const collection = vscode.languages.createDiagnosticCollection('hanasql');
  const resultsByUri = new Map<string, AnalyzerDiagnostic[]>();
  const pendingTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const refreshDocument = (doc: vscode.TextDocument): void => {
    const key = doc.uri.toString();
    if (!languageSet.has(doc.languageId) || doc.uri.scheme === 'hanasql-xsjs-format') {
      collection.delete(doc.uri);
      resultsByUri.delete(key);
      return;
    }

    const { enabled, options } = readAnalyzerOptions();
    if (!enabled) {
      collection.delete(doc.uri);
      resultsByUri.delete(key);
      return;
    }

    const xsjsDialect =
      doc.languageId === 'xsjs' || doc.languageId === 'xsjslib'
        ? resolveDialect(
            doc.uri.scheme === 'file' ? doc.uri.fsPath : '',
            readDialectSetting(vscode.workspace.getConfiguration('hanasql').get('xsjs.dialect'))
          )
        : options.xsjsDialect;
    const analyzerDiagnostics = analyzeDocument({
      text: doc.getText(),
      languageId: doc.languageId,
      filePath: doc.uri.fsPath,
      options: {
        ...options,
        xsjsDialect,
        xsjsLexicalSyntax: currentXsjsMode() === 'fallback',
        stylePreferences: options.styleConsistency === 'formatter' ? readStylePreferences(doc) : options.stylePreferences,
      },
    });
    resultsByUri.set(key, analyzerDiagnostics);

    const vsDiagnostics = analyzerDiagnostics.map((d) => {
      const range = new vscode.Range(doc.positionAt(d.start), doc.positionAt(d.end));
      const diag = new vscode.Diagnostic(range, d.message, mapSeverity(d.severity));
      diag.source = DIAGNOSTIC_SOURCE;
      diag.code = d.sapCode ? `${d.ruleId} (${d.sapCode})` : d.ruleId;
      const mappedTags = mapTags(d.tags);
      if (mappedTags) diag.tags = mappedTags;
      return diag;
    });
    collection.set(doc.uri, vsDiagnostics);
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

  const refreshAllOpen = (): void => {
    for (const doc of vscode.workspace.textDocuments) {
      refreshDocument(doc);
    }
  };

  const codeActionProvider: vscode.CodeActionProvider = {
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

      const toAction = (fix: CodeFixSuggestion, diagnostics: vscode.Diagnostic[]): vscode.CodeAction => {
        const kind = fix.kind === 'refactor' ? vscode.CodeActionKind.RefactorRewrite : vscode.CodeActionKind.QuickFix;
        const action = new vscode.CodeAction(fix.title, kind);
        if (fix.isPreferred) action.isPreferred = true;
        const edit = new vscode.WorkspaceEdit();
        for (const span of fix.edits) {
          edit.replace(
            document.uri,
            new vscode.Range(document.positionAt(span.start), document.positionAt(span.end)),
            span.newText
          );
        }
        if (fix.rename) {
          const target = document.uri.with({ path: renamedPath(document.uri.path, fix.rename) });
          edit.renameFile(document.uri, target, { overwrite: false });
        }
        action.edit = edit;
        action.diagnostics = diagnostics;
        return action;
      };

      // the first diagnostic of each rule under the cursor gets the suppression actions (rule-suppression.md §5)
      const firstOfRule = new Map<string, AnalyzerDiagnostic>();
      for (const diag of stored) {
        // Include if diagnostic overlaps requested selection/cursor range
        if (diag.end < reqStart || diag.start > reqEnd) continue;
        if (!firstOfRule.has(diag.ruleId)) firstOfRule.set(diag.ruleId, diag);
        if (diag.fixes.length === 0) continue;
        const vsDiags = vsDiagnosticsOf(diag);
        for (const fix of diag.fixes) actions.push(toAction(fix, vsDiags));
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

  refreshAllOpen();

  return [
    collection,
    vscode.languages.registerCodeActionsProvider(selector, codeActionProvider, {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite],
    }),
    vscode.commands.registerCommand(TURN_OFF_RULE_COMMAND, turnOffRule),
    vscode.workspace.onDidOpenTextDocument(refreshDocument),
    vscode.workspace.onDidChangeTextDocument((e) => scheduleRefresh(e.document)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = doc.uri.toString();
      const timer = pendingTimers.get(key);
      if (timer) clearTimeout(timer);
      pendingTimers.delete(key);
      resultsByUri.delete(key);
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hanasql.analyze') || e.affectsConfiguration('hanasql.xsjs.dialect')) {
        refreshAllOpen();
      } else if (e.affectsConfiguration('hanasql.format') && readAnalyzerOptions().options.styleConsistency === 'formatter') {
        // the style rules compare with the formatter settings (style-rules.md §2)
        refreshAllOpen();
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
