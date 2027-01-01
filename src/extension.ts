import { registerTargetPlatformTracker } from './analyzer/platform-tracker';
import { registerNewFolderWatch } from './analyzer/vscode-file-events';
import * as vscode from 'vscode';
import { registerAnalyzerFeatures, runMigrationCommand } from './analyzer/vscode-provider';
import { createLanguageIndex, type LanguageContribution } from './analyzer/workspace-files';
import {
  ARTIFACT_FORMATTER_LANGUAGES,
  SQL_LANGUAGES,
  XSJS_LANGUAGES,
  formatDocument,
  rangeKeepsForeignBodies,
  supportsRangeFormatting,
} from './formatter/dispatch';
import { installXsjsTypeDeclarations, registerXsjsIntelliSense } from './xsjs/providers';
import { registerXsjsTypeScriptPlugin } from './xsjs/ts-plugin-host';
import { registerXsjsContentMapper } from './xsjs/ts7-mapper-host';
import { registerXsjsModeTracker } from './xsjs/mode';
import { registerXsjsImportFeatures } from './xsjs/import-providers';
import { registerXsjsEntityFeatures } from './xsjs/entity-providers';
import { registerSqlIntelliSense, sessionObjectReferences, sessionSchemaIndex } from './sql/providers';
import { registerSqlSemanticTokens } from './sql/semantic-tokens';
import { registerNewArtifact } from './artifacts/vscode-new-artifact';
import { registerCalculationViewGraph } from './diagram/vscode-calculation-view-graph';
import { ConnectionView } from './connectivity/vscode-connection-view';
import { CatalogCommands } from './connectivity/vscode-catalog';
import { registerCatalogDiagram } from './connectivity/vscode-catalog-diagram';
import { DataExports } from './connectivity/vscode-data-export';
import { DataImports } from './connectivity/vscode-data-import';
import { DataObjects } from './connectivity/vscode-data-object';
import { DataPreviews } from './connectivity/vscode-data-preview';
import { PREVIEW_VIEW } from './connectivity/vscode-preview-tab';
import { CatalogAccess } from './connectivity/vscode-catalog-access';
import { CatalogTree } from './connectivity/vscode-catalog-tree';
import { EditorCatalog } from './connectivity/vscode-editor-catalog';
import { Connections } from './connectivity/vscode-connections';
import { RepositoryCommands } from './connectivity/vscode-repository';
import { RepositoryAccess } from './connectivity/vscode-repository-access';
import { sessionComparison } from './connectivity/vscode-repository-comparison';
import { RepositoryDocuments } from './connectivity/vscode-repository-documents';
import { registerCopyCommands } from './connectivity/vscode-results';
import { PendingDownload } from './connectivity/vscode-pending-download';
import { PackageFinder } from './connectivity/vscode-repository-files';
import { GitCommands } from './connectivity/vscode-git';
import { ChangeTargets } from './connectivity/vscode-git-files';
import { HdiCommands } from './connectivity/vscode-hdi';
import { PackageCommands } from './connectivity/vscode-repository-packages';
import { RepositoryTree } from './connectivity/vscode-repository-tree';
import { PlanChecks } from './connectivity/vscode-plan-checks';
import { SqlRunner } from './connectivity/vscode-run-sql';
import { savesItself, SqlConsoles } from './connectivity/vscode-sql-consoles';
import { SqlScriptDebugger } from './connectivity/vscode-debugger';
import { registerDatabaseDiagram } from './diagram/vscode-diagram';
import { format } from './formatter/formatter';
import {
  DEFAULTS,
  EditorOptions,
  FormatterOptions,
  PartialFormatterOptions,
  resolveOptions,
} from './formatter/options';
import {
  applyOffsetEdits,
  extractJsPragmaRegions,
  restoreJsPragmaRegions,
} from './formatter/xsjs';

const XSJS_SCHEME = 'hanasql-xsjs-format';
const XSJS_DELEGATE_URI = vscode.Uri.parse(`${XSJS_SCHEME}:/delegate.js`);

let output: vscode.OutputChannel | undefined;

class XsjsVirtualContentProvider implements vscode.TextDocumentContentProvider {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;
  private content = '';

  setContent(next: string): void {
    this.content = next;
    this.emitter.fire(XSJS_DELEGATE_URI);
  }

  provideTextDocumentContent(): string {
    return this.content;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}

function readSettings(document: vscode.TextDocument): PartialFormatterOptions {
  const cfg = vscode.workspace.getConfiguration('hanasql.format', document);
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULTS) as Array<keyof FormatterOptions>) {
    raw[key] = cfg.get(key);
  }
  return raw as PartialFormatterOptions;
}

function editorInfo(document: vscode.TextDocument, options: vscode.FormattingOptions): EditorOptions {
  return {
    tabSize: options.tabSize,
    insertSpaces: options.insertSpaces,
    eol: document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
  };
}

function fullRange(document: vscode.TextDocument): vscode.Range {
  const last = document.lineAt(document.lineCount - 1);
  return new vscode.Range(0, 0, last.lineNumber, last.text.length);
}

function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err: unknown) {
    const detail = err instanceof Error && err.stack ? err.stack : String(err);
    output?.appendLine(`[format] ${detail}`);
    vscode.window.showErrorMessage('SAP HANA SQL: formatting failed (see output channel "SAP HANA SQL").');
    return fallback;
  }
}

async function safeAsync(fn: () => Promise<vscode.TextEdit[]>): Promise<vscode.TextEdit[]> {
  try {
    return await fn();
  } catch (err: unknown) {
    const detail = err instanceof Error && err.stack ? err.stack : String(err);
    output?.appendLine(`[format] ${detail}`);
    vscode.window.showErrorMessage('SAP HANA SQL: formatting failed (see output channel "SAP HANA SQL").');
    return [];
  }
}

const provider: vscode.DocumentFormattingEditProvider & vscode.DocumentRangeFormattingEditProvider = {
  provideDocumentFormattingEdits(
    document: vscode.TextDocument,
    options: vscode.FormattingOptions
  ): vscode.TextEdit[] {
    const raw = readSettings(document);
    if (raw.enable === false || savesItself(document)) return [];
    return safe(() => {
      const text = document.getText();
      const result = formatDocument(document.languageId, text, raw, editorInfo(document, options));
      return result === text ? [] : [vscode.TextEdit.replace(fullRange(document), result)];
    }, []);
  },

  provideDocumentRangeFormattingEdits(
    document: vscode.TextDocument,
    range: vscode.Range,
    options: vscode.FormattingOptions
  ): vscode.TextEdit[] {
    const raw = readSettings(document);
    if (raw.enable === false || savesItself(document)) return [];
    return safe(() => {
      if (!supportsRangeFormatting(document.languageId, document.getText())) return [];
      // work on whole lines
      const endLine =
        range.end.character === 0 && range.end.line > range.start.line ? range.end.line - 1 : range.end.line;
      const lineRange = new vscode.Range(range.start.line, 0, endLine, document.lineAt(endLine).text.length);
      const text = document.getText(lineRange);
      const whole = document.getText();
      if (!rangeKeepsForeignBodies(whole, document.offsetAt(lineRange.start), document.offsetAt(lineRange.end))) {
        return [];
      }
      const ed = editorInfo(document, options);
      const o = resolveOptions(raw, ed);
      // derive the starting indentation level from the first non-empty line
      const first = document.lineAt(range.start.line).text;
      const leadMatch = /^[ \t]*/.exec(first);
      const lead = leadMatch ? leadMatch[0] : '';
      const cols = [...lead].reduce((n, ch) => n + (ch === '\t' ? o.indentWidth : 1), 0);
      const level = Math.floor(cols / o.indentWidth);
      const result = format(text, o, ed, { fragment: true, initialLevel: level });
      return result === text ? [] : [vscode.TextEdit.replace(lineRange, result)];
    }, []);
  },
};

function createXsjsProvider(
  virtualContent: XsjsVirtualContentProvider
): vscode.DocumentFormattingEditProvider & vscode.DocumentRangeFormattingEditProvider {
  let queue: Promise<void> = Promise.resolve();

  const runSerialized = async (
    task: () => Promise<vscode.TextEdit[]>
  ): Promise<vscode.TextEdit[]> => {
    const prev = queue;
    let release!: () => void;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  };

  return {
    provideDocumentFormattingEdits(
      document: vscode.TextDocument,
      options: vscode.FormattingOptions
    ): Promise<vscode.TextEdit[]> {
      const raw = readSettings(document);
      if (raw.enable === false) return Promise.resolve([]);
      return runSerialized(() =>
        safeAsync(async () => {
          const text = document.getText();
          const { sanitized, regions } = extractJsPragmaRegions(text);
          virtualContent.setContent(sanitized);
          const virtualDoc = await vscode.workspace.openTextDocument(XSJS_DELEGATE_URI);
          const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatDocumentProvider',
            virtualDoc.uri,
            options
          );
          if (!edits || edits.length === 0) return [];
          const formattedSanitized = applyOffsetEdits(
            sanitized,
            edits.map((e) => ({
              startOffset: virtualDoc.offsetAt(e.range.start),
              endOffset: virtualDoc.offsetAt(e.range.end),
              newText: e.newText,
            }))
          );
          const finalText = restoreJsPragmaRegions(formattedSanitized, regions);
          return finalText === text ? [] : [vscode.TextEdit.replace(fullRange(document), finalText)];
        })
      );
    },

    provideDocumentRangeFormattingEdits(
      document: vscode.TextDocument,
      range: vscode.Range,
      options: vscode.FormattingOptions
    ): Promise<vscode.TextEdit[]> {
      const raw = readSettings(document);
      if (raw.enable === false) return Promise.resolve([]);
      return runSerialized(() =>
        safeAsync(async () => {
          const text = document.getText();
          const { regions } = extractJsPragmaRegions(text);
          if (regions.size > 0) {
            // Avoid corrupting off-pragma regions during partial JS range edits
            return [];
          }
          virtualContent.setContent(text);
          const virtualDoc = await vscode.workspace.openTextDocument(XSJS_DELEGATE_URI);
          const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>(
            'vscode.executeFormatRangeProvider',
            virtualDoc.uri,
            range,
            options
          );
          return edits ?? [];
        })
      );
    },
  };
}

export function activate(context: vscode.ExtensionContext): void {
  output = vscode.window.createOutputChannel('SAP HANA SQL');
  const xsjsVirtual = new XsjsVirtualContentProvider();
  const xsjsProvider = createXsjsProvider(xsjsVirtual);

  const documentSelector: vscode.DocumentFilter[] = ARTIFACT_FORMATTER_LANGUAGES.map((language) => ({ language }));
  const rangeSelector: vscode.DocumentFilter[] = SQL_LANGUAGES.map((language) => ({ language }));
  const xsjsSelector: vscode.DocumentFilter[] = XSJS_LANGUAGES.map((language) => ({ language }));
  const languages = (context.extension.packageJSON as { contributes?: { languages?: LanguageContribution[] } }).contributes?.languages ?? [];

  const languageIds = new Set(languages.map(({ id }) => id));
  const log = (line: string): void => output?.appendLine(line);

  // first: providers and the analyzer read the mode (xsjs-language-service.md §6.1)
  context.subscriptions.push(registerTargetPlatformTracker());
  context.subscriptions.push(registerXsjsModeTracker());
  context.subscriptions.push(registerNewFolderWatch(log));
  const connections = new Connections(context, languageIds, log);
  const connectionView = new ConnectionView(connections);
  const repository = new RepositoryAccess(context.storageUri, connections, log);
  const repositoryDocuments = new RepositoryDocuments();
  const repositoryTree = new RepositoryTree(repository);
  const catalog = new CatalogAccess(connections);
  const catalogTree = new CatalogTree(context.extensionUri, catalog, connections);
  const editorCatalog = new EditorCatalog(connections, catalog, catalogTree, log);
  const consoles = new SqlConsoles(connections, context.workspaceState, log);
  const values = new RepositoryDocuments('hanasql-value');
  const runner = new SqlRunner(context.extensionUri, connections, consoles, context.globalState, values, log);
  const planChecks = new PlanChecks(connections, runner);
  const dataObjects = new DataObjects(connections, catalog, consoles, sessionSchemaIndex);
  const previews = new DataPreviews(context.extensionUri, connections, dataObjects, consoles, context.globalState, values, log);
  const packageFinder = new PackageFinder(sessionSchemaIndex);
  context.subscriptions.push(
    output,
    xsjsVirtual,
    vscode.workspace.registerTextDocumentContentProvider(XSJS_SCHEME, xsjsVirtual),
    vscode.languages.registerDocumentFormattingEditProvider(documentSelector, provider),
    vscode.languages.registerDocumentRangeFormattingEditProvider(rangeSelector, provider),
    vscode.languages.registerDocumentFormattingEditProvider(xsjsSelector, xsjsProvider),
    vscode.languages.registerDocumentRangeFormattingEditProvider(xsjsSelector, xsjsProvider),
    ...registerXsjsIntelliSense(xsjsSelector),
    registerXsjsImportFeatures(xsjsSelector),
    registerXsjsTypeScriptPlugin(),
    registerXsjsContentMapper(context),
    ...registerSqlIntelliSense(languages, editorCatalog),
    registerSqlSemanticTokens(sessionSchemaIndex()),
    registerXsjsEntityFeatures(xsjsSelector, sessionSchemaIndex())
  );
  // after the SQL features, which create the workspace index
  const analyzer = registerAnalyzerFeatures(languages, sessionSchemaIndex(), sessionObjectReferences(), editorCatalog, planChecks);
  const languageOf = createLanguageIndex(languages);
  const repositoryCommands = new RepositoryCommands(repository, packageFinder, repositoryDocuments, sessionComparison(), languageIds, languageOf);
  const catalogCommands = new CatalogCommands(connections, catalog, catalogTree, connectionView, sessionSchemaIndex, log);
  const hdiCommands = new HdiCommands(repository, repositoryDocuments, analyzer.errorsIn, languageOf);
  context.subscriptions.push(
    ...analyzer.disposables,
    ...registerDatabaseDiagram(context.extensionUri, sessionSchemaIndex),
    ...registerCalculationViewGraph(context.extensionUri, sessionSchemaIndex),
    ...registerNewArtifact(sessionSchemaIndex),
    connections,
    connectionView,
    connectionView.register(),
    connectionView.add(catalogTree),
    connectionView.add(repositoryTree),
    repository,
    repositoryDocuments,
    repositoryTree,
    editorCatalog,
    catalog,
    catalogTree,
    catalogCommands,
    ...registerCatalogDiagram({ extensionUri: context.extensionUri, access: catalog, workspaceIndex: sessionSchemaIndex, definitionOf: (entry, object) => catalogCommands.definitionOf(entry, object), log }, catalogTree),
    consoles,
    values,
    runner,
    planChecks,
    new SqlScriptDebugger(connections, consoles, sessionSchemaIndex, log),
    previews,
    new DataExports(context.extensionUri, connections, dataObjects, context.globalState, log),
    new DataImports(context.extensionUri, connections, dataObjects, (found) => previews.show(found), log),
    registerCopyCommands((webview) => (webview === PREVIEW_VIEW ? previews.activeView : runner.view)),
    sessionComparison().register(),
    repositoryCommands,
    hdiCommands,
    new GitCommands(context.workspaceState, repository, new ChangeTargets(repository, packageFinder, languageOf), repositoryCommands, hdiCommands, log),
    new PackageCommands(repository, packageFinder, repositoryDocuments, repositoryTree, sessionComparison(), new PendingDownload(context.globalState), log),
    vscode.commands.registerCommand('hanasql.openFormatterSettings', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', '@ext:l1asis.sap-hana-dev-tools hanasql')
    ),
    vscode.commands.registerCommand('hanasql.migrateArtifactToHdi', () => runMigrationCommand('toHdi')),
    vscode.commands.registerCommand('hanasql.convertArtifactToXsc', () => runMigrationCommand('toXsc')),
    vscode.commands.registerCommand('hanasql.installXsjsTypes', () =>
      installXsjsTypeDeclarations(context.extensionPath)
    )
  );
}

export function deactivate(): void {}
