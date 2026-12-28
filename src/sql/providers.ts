import * as vscode from 'vscode';
import { type CaseMode, type CommaPosition, type EmbeddedQueryLayout, type IndentStyle, type ListContext, resolveOptions } from '../formatter/options';
import { stringLiteralRefactors, type StringLiteralRefactorOptions } from './string-literal-refactor';
import { nameArgumentsActions } from './named-arguments';
import { starExpansionActions, starExpansionOptions, type StarExpansionOptions } from './star-expansion';
import { DIAGNOSTIC_SOURCE } from '../analyzer/vscode-provider';
import { keywordCard, keywordUsesOf, registerKeywordUses } from './vscode-keyword-uses';
import { registerStatementGenerator } from './vscode-statement-generator';
import {
  ARTIFACT_INTELLISENSE_LANGUAGES,
  getArtifactCompletions,
  getArtifactHover,
  isDesignTimeConfigOrKvMode,
} from './artifact-intellisense';
import {
  getSqlCompletions,
  getSqlHover,
  getSqlSignatureHelp,
  NO_INDEX,
  SQL_INTELLISENSE_LANGUAGES,
  SQL_TEMPLATE_LANGUAGES,
  type SqlCompletionCandidate,
  type SqlCompletionKind,
  type SqlIntelliSenseOptions,
} from './intellisense-core';
import { currentTargetPlatforms } from '../analyzer/platform-tracker';
import {
  findSqlScriptDefinition,
  findSqlScriptHighlights,
  findSqlScriptReferences,
  prepareSqlScriptRename,
  RENAME_MESSAGES,
  renameSqlScriptSymbol,
  sqlScriptLibraryVariableAt,
  sqlScriptParameterAt,
} from '../analyzer/sqlscript-rename';
import type { LanguageContribution } from '../analyzer/workspace-files';
import { INDEX_LANGUAGES } from '../analyzer/schema-extract';
import { fullNameOf, type IndexedObject } from '../analyzer/schema-index';
import {
  findWorkspaceDefinitions,
  objectCard,
  workspaceDocumentSymbols,
  workspaceSymbols,
  type WorkspaceLocation,
  type WorkspaceObjectSymbol,
  type WorkspaceSymbol,
} from './workspace-intellisense';
import { OBJECT_SITE_LANGUAGES, XSJS_LANGUAGES } from './object-sites';
import { ARTIFACT_OBJECT_LANGUAGES, artifactCompletions, artifactDefinitions, artifactHover } from './artifact-objects';
import { systemViewReader } from './object-intellisense';
import { currentXsjsMode } from '../xsjs/mode';
import { getKeywordCard, KEYWORD_CARD_LANGUAGES } from './keyword-cards';
import { getKeywordCompletions } from './keyword-completion';
import { ObjectHierarchyHost } from './vscode-object-hierarchy';
import { ObjectReferenceHost, openFile } from './vscode-object-references';
import { registerWorkspaceSchemaIndex, systemObjectsMode, type WorkspaceSchemaIndex } from './vscode-schema-index';
import { findTypeDefinitions } from './type-definition';
import { registerParameterHints } from './vscode-parameter-hints';
import { registerSqlStructure } from './vscode-sql-structure';
import type { FileCatalog } from '../connectivity/editor-catalog';
import { PATIENCE, type EditorCatalog } from '../connectivity/vscode-editor-catalog';
import { tableDataCompletions, tableDataDefinitions, tableDataHover } from './tabledata-intellisense';

const SQL_LANGUAGE_SET = new Set<string>(SQL_INTELLISENSE_LANGUAGES);
const SQL_TEMPLATE_LANGUAGE_SET = new Set<string>(SQL_TEMPLATE_LANGUAGES);

/** Languages with SQLScript bodies: Rename, References, Definition, Type Definition, Highlight (sql-intellisense.md §8.1). */
export const SQLSCRIPT_SYMBOL_LANGUAGES: readonly string[] = [
  'hanasql',
  'sql',
  'hdbprocedure',
  'hdbfunction',
  'hdbtablefunction',
  'hdbscalarfunction',
  'hdbtrigger',
  'hdblibrary',
];

export const ALL_INTELLISENSE_LANGUAGES: readonly string[] = [
  ...new Set([...SQL_LANGUAGE_SET, ...ARTIFACT_INTELLISENSE_LANGUAGES]),
];

/** The languages of the hover provider: also those with cards for their keywords, whose completion has a provider of its own. */
const HOVER_LANGUAGES: readonly string[] = [
  ...new Set([...ALL_INTELLISENSE_LANGUAGES, ...KEYWORD_CARD_LANGUAGES]),
];

function isSqlIntelliSenseEnabled(): boolean {
  return vscode.workspace.getConfiguration('hanasql').get<boolean>('sql.enableIntelliSense', true);
}

/** The switch of the features that start in `document`: XSJS code has its own (xsjs-language-service.md §9.6). */
function isEnabledIn(document: vscode.TextDocument): boolean {
  if (!XSJS_LANGUAGES.has(document.languageId)) return isSqlIntelliSenseEnabled();
  return vscode.workspace.getConfiguration('hanasql').get<boolean>('xsjs.enableIntelliSense', true);
}

/** The workspace schema index of the session (workspace-index.md §4); set by `registerSqlIntelliSense`. */
let schemaIndex: WorkspaceSchemaIndex | undefined;
/** References and renames over the files of the workspace (sql-intellisense.md §8.10); set with `schemaIndex`. */
let objectReferences: ObjectReferenceHost | undefined;
/** The catalog of the connected database (docs/specs/connectivity/editor-catalog.md); set by `registerSqlIntelliSense`. */
let editorCatalog: EditorCatalog | undefined;

/** `database`: the catalog for this look at the document. */
function readSqlOptions({ languageId, uri }: vscode.TextDocument, database?: FileCatalog): SqlIntelliSenseOptions {
  const cfg = vscode.workspace.getConfiguration('hanasql');
  const index = schemaIndex?.isEnabled() ? schemaIndex.index : undefined;
  return {
    schemaIndex: database ? (index ?? NO_INDEX).withCatalog(database) : index,
    ...(database ? { database } : {}),
    schemaIndexFile: uri.toString(),
    keywordCase: cfg.get<CaseMode>('format.keywordCase', 'upper'),
    functionCase: cfg.get<CaseMode>('format.functionCase', 'upper'),
    dataTypeCase: cfg.get<CaseMode>('format.dataTypeCase', 'upper'),
    targetPlatforms: currentTargetPlatforms(),
    templatePlaceholders: SQL_TEMPLATE_LANGUAGE_SET.has(languageId),
    blockSnippets: cfg.get<boolean>('sql.blockSnippets', true),
    systemObjects: systemObjectsMode(),
    topLevelStatements: SQL_SCRIPT_LANGUAGE_SET.has(languageId),
    languageId,
  };
}

/** Languages whose top level is a SQL script, not one artifact (sql-intellisense.md §9.2). */
const SQL_SCRIPT_LANGUAGE_SET = new Set<string>(['hanasql', 'sql']);

function toVsCodeCompletionKind(kind: SqlCompletionKind): vscode.CompletionItemKind {
  switch (kind) {
    case 'snippet':
      return vscode.CompletionItemKind.Snippet;
    case 'keyword':
      return vscode.CompletionItemKind.Keyword;
    case 'type':
      return vscode.CompletionItemKind.TypeParameter;
    case 'constant':
      return vscode.CompletionItemKind.Constant;
    case 'function':
      return vscode.CompletionItemKind.Function;
    case 'variable':
      return vscode.CompletionItemKind.Variable;
    case 'module':
      return vscode.CompletionItemKind.Module;
    case 'file':
      return vscode.CompletionItemKind.File;
    case 'property':
      return vscode.CompletionItemKind.Property;
    case 'view':
      return vscode.CompletionItemKind.Struct;
    case 'field':
      return vscode.CompletionItemKind.Field;
    case 'relation':
      return vscode.CompletionItemKind.Reference;
    case 'text':
      return vscode.CompletionItemKind.Text;
  }
}

function toCompletionItem(
  document: vscode.TextDocument,
  candidate: SqlCompletionCandidate
): vscode.CompletionItem {
  const item = new vscode.CompletionItem(candidate.label, toVsCodeCompletionKind(candidate.kind));
  item.detail = candidate.detail;
  item.sortText = `${candidate.sortPrefix}_${candidate.label}`;
  item.insertText = candidate.isSnippet
    ? new vscode.SnippetString(candidate.insertText)
    : candidate.insertText;
  if (candidate.filterText) {
    item.filterText = candidate.filterText;
  }
  if (candidate.documentation) {
    item.documentation = new vscode.MarkdownString(candidate.documentation);
  }
  if (candidate.deprecated) {
    item.tags = [vscode.CompletionItemTag.Deprecated];
  }
  if (candidate.replaceStart !== undefined && candidate.replaceEnd !== undefined) {
    item.range = new vscode.Range(
      document.positionAt(candidate.replaceStart),
      document.positionAt(candidate.replaceEnd)
    );
  }
  return item;
}

/**
 * What `look` finds with the catalog of the connected database. When an answer of the database is missing, it looks again
 * once it is there, for a short time (docs/specs/connectivity/editor-catalog.md §6).
 */
async function lookWithDatabase<T>(document: vscode.TextDocument, text: string, token: vscode.CancellationToken, look: (database: FileCatalog | undefined) => T): Promise<T | undefined> {
  const end = Date.now() + PATIENCE;
  for (;;) {
    const database = editorCatalog?.of(document, text);
    const found = look(database);
    const left = end - Date.now();
    if (!database?.missing || left <= 0) return found;
    await editorCatalog!.settled(document.uri, left);
    if (token.isCancellationRequested) return undefined;
  }
}

/** How long after a completion its list may open again with the names of the database. */
const REOPEN_WITHIN = 5000;
/** Grows with each completion: only the last one opens its list again. */
let completions = 0;

/**
 * Opens the list of a completion again when the answers of the database that it missed give other items, unless the user
 * went on (docs/specs/connectivity/editor-catalog.md §5).
 */
async function completeAgain(document: vscode.TextDocument, position: vscode.Position, before: readonly SqlCompletionCandidate[], find: () => { candidates: readonly SqlCompletionCandidate[]; missing: boolean }): Promise<void> {
  const { version } = document;
  const own = ++completions;
  const end = Date.now() + REOPEN_WITHIN;
  const labels = (candidates: readonly SqlCompletionCandidate[]): string => candidates.map(({ label }) => label).join('\n');
  for (;;) {
    await editorCatalog!.settled(document.uri, end - Date.now());
    const editor = vscode.window.activeTextEditor;
    if (own !== completions || Date.now() >= end || editor?.document !== document || document.version !== version || !editor.selection.isEmpty || !editor.selection.active.isEqual(position)) return;
    const { candidates, missing } = find();
    if (labels(candidates) !== labels(before)) {
      // VS Code does not trigger while a list is open, such as one with the words of the file
      await vscode.commands.executeCommand('hideSuggestWidget');
      return void vscode.commands.executeCommand('editor.action.triggerSuggest');
    }
    if (!missing) return;
  }
}

/**
 * Registers zero-config Completion, Hover, and SignatureHelp providers for
 * SAP HANA SQL, SQLScript, HDI DDL, Design-Time JSON config, and Classic KV artifacts.
 */
export function registerSqlIntelliSense(languages: readonly LanguageContribution[] = [], catalog?: EditorCatalog): vscode.Disposable[] {
  editorCatalog = catalog;
  schemaIndex = registerWorkspaceSchemaIndex(languages);
  objectReferences = new ObjectReferenceHost(schemaIndex, languages);
  const allSelector: vscode.DocumentSelector = ALL_INTELLISENSE_LANGUAGES.map((language) => ({
    language,
  }));
  const signatureSelector: vscode.DocumentSelector = [...SQL_LANGUAGE_SET].map((language) => ({
    language,
  }));

  /** The objects of the database behind the items, whose cards are read when the user looks at one. */
  const databaseItems = new WeakMap<vscode.CompletionItem, { readonly document: vscode.TextDocument; readonly object: IndexedObject }>();
  const completionProvider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const text = document.getText();
      const offset = document.offsetAt(position);
      const find = (): { candidates: readonly SqlCompletionCandidate[]; missing: boolean } => {
        if (isDesignTimeConfigOrKvMode(document.languageId, text)) return { candidates: getArtifactCompletions(document.languageId, text, offset), missing: false };
        if (!SQL_LANGUAGE_SET.has(document.languageId)) return { candidates: [], missing: false };
        const database = editorCatalog?.of(document, text);
        const candidates = getSqlCompletions(text, offset, readSqlOptions(document, database));
        return { candidates, missing: database?.missing === true };
      };
      const { candidates, missing } = find();
      if (missing) void completeAgain(document, position, candidates, find);
      if (candidates.length === 0 && !missing) return undefined;
      const items = candidates.map((c) => {
        const item = toCompletionItem(document, c);
        if (c.databaseObject) databaseItems.set(item, { document, object: c.databaseObject });
        return item;
      });
      return missing ? new vscode.CompletionList(items, true) : items;
    },
    async resolveCompletionItem(item, token) {
      const from = databaseItems.get(item);
      if (!from) return item;
      const { document, object } = from;
      const ref = { schema: object.schema!, name: fullNameOf(object) };
      const card = await lookWithDatabase(document, document.getText(), token, (database) => {
        const { schemaIndex: index = NO_INDEX } = readSqlOptions(document, database);
        const known = database?.lookup(ref, false).find(({ kind }) => kind === object.kind);
        return objectCard(index, known ?? object, systemViewReader(currentTargetPlatforms(), systemObjectsMode()));
      });
      if (card) item.documentation = new vscode.MarkdownString(card);
      return item;
    },
  };

  const hoverProvider: vscode.HoverProvider = {
    async provideHover(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const text = document.getText();
      const offset = document.offsetAt(position);
      const hover = isDesignTimeConfigOrKvMode(document.languageId, text)
        ? getArtifactHover(document.languageId, text, offset)
        : SQL_LANGUAGE_SET.has(document.languageId)
          ? await lookWithDatabase(document, text, token, (database) => getSqlHover(text, offset, { ...readSqlOptions(document, database), keywordUses: keywordUsesOf(document) }))
          : getKeywordCard(document.languageId, text, offset, readSqlOptions(document));
      if (!hover) return undefined;
      const range = new vscode.Range(
        document.positionAt(hover.start),
        document.positionAt(hover.end)
      );
      return new vscode.Hover(keywordCard(hover.markdown, hover.usesLink === true), range);
    },
  };

  const signatureProvider: vscode.SignatureHelpProvider = {
    async provideSignatureHelp(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const text = document.getText();
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      const offset = document.offsetAt(position);
      const sigHelp = await lookWithDatabase(document, text, token, (database) => getSqlSignatureHelp(text, offset, readSqlOptions(document, database)));
      if (!sigHelp || sigHelp.signatures.length === 0) return undefined;

      const help = new vscode.SignatureHelp();
      help.activeSignature = sigHelp.activeSignature;
      help.activeParameter = sigHelp.activeParameter;
      help.signatures = sigHelp.signatures.map((s) => {
        const info = new vscode.SignatureInformation(
          s.label,
          s.documentation ? new vscode.MarkdownString(s.documentation) : undefined
        );
        info.parameters = s.parameters.map(
          (p) =>
            new vscode.ParameterInformation(
              p.label,
              p.documentation ? new vscode.MarkdownString(p.documentation) : undefined
            )
        );
        return info;
      });
      return help;
    },
  };

  return [
    vscode.languages.registerCompletionItemProvider(allSelector, completionProvider, '.', ':', '"', '=', "'"),
    vscode.languages.registerHoverProvider(HOVER_LANGUAGES.map((language) => ({ language })), hoverProvider),
    vscode.languages.registerSignatureHelpProvider(signatureSelector, signatureProvider, '(', ','),
    ...registerSqlScriptSymbolProviders(),
    registerStringLiteralRefactors(signatureSelector),
    registerStarExpansion(signatureSelector),
    registerNamedArguments(signatureSelector),
    registerSqlStructure(signatureSelector),
    ...registerStatementGenerator(signatureSelector, activeSchemaIndex, SQL_LANGUAGE_SET),
    ...registerWorkspaceIndexProviders(signatureSelector),
    registerParameterHints(signatureSelector, schemaIndex, SQL_SCRIPT_LANGUAGE_SET),
    ...registerTableDataProviders(),
    registerKeywordCompletion(),
    ...registerArtifactObjectProviders(),
    ...schemaIndex.disposables,
    ...objectReferences.disposables,
    registerFileMoves(objectReferences),
    registerKeywordUses(),
  ];
}

/** Completion of the keywords (sql-intellisense.md §2.16) and blocks (§9.5) of CDS, OData services and Classic roles. */
function registerKeywordCompletion(): vscode.Disposable {
  const provider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const words = vscode.workspace.getConfiguration('editor', document).get<string | boolean>('wordBasedSuggestions');
      const blocks = vscode.workspace.getConfiguration('hanasql').get<boolean>('sql.blockSnippets', true);
      const items = getKeywordCompletions(document.languageId, document.getText(), document.offsetAt(position), blocks, currentTargetPlatforms()).filter(
        (c) => c.kind !== 'text' || (words !== false && words !== 'off')
      );
      return items.length > 0 ? items.map((c) => toCompletionItem(document, c)) : undefined;
    },
  };
  const selector = KEYWORD_CARD_LANGUAGES.map((language) => ({ language }));
  return vscode.languages.registerCompletionItemProvider(selector, provider, '@', '#', '$', ':', '.');
}

/** Changes the references to files that are renamed or moved in the Explorer; VS Code asks first (§8.10). */
function registerFileMoves(references: ObjectReferenceHost): vscode.Disposable {
  return vscode.workspace.onWillRenameFiles((event) => {
    const enabled = vscode.workspace.getConfiguration('hanasql').get<boolean>('sql.updateReferencesOnFileRename', true);
    if (enabled && isSqlIntelliSenseEnabled() && references.isEnabled()) event.waitUntil(references.moveEdits(event.files, event.token));
  });
}

/** The refactor options of `hanasql.format` and the document's editor (§10.3, §12.6). */
function readRefactorOptions(document: vscode.TextDocument): StringLiteralRefactorOptions & StarExpansionOptions {
  const cfg = vscode.workspace.getConfiguration('hanasql.format', document);
  const editorCfg = vscode.workspace.getConfiguration('editor', document);
  const shown = vscode.window.visibleTextEditors.find((e) => e.document === document)?.options;
  const tabSize = typeof shown?.tabSize === 'number' ? shown.tabSize : editorCfg.get<number>('tabSize');
  const insertSpaces = typeof shown?.insertSpaces === 'boolean' ? shown.insertSpaces : editorCfg.get<boolean>('insertSpaces');
  const o = resolveOptions(
    {
      indentSize: cfg.get<number>('indentSize'),
      indentStyle: cfg.get<IndentStyle>('indentStyle'),
      spacesAroundOperators: cfg.get<boolean>('spacesAroundOperators'),
      spaceAfterComma: cfg.get<boolean>('spaceAfterComma'),
      commaPosition: cfg.get<CommaPosition>('commaPosition'),
      oneItemPerLine: cfg.get<ListContext[]>('oneItemPerLine'),
      maxLineLength: cfg.get<number>('maxLineLength'),
      embeddedQueryLayout: cfg.get<EmbeddedQueryLayout>('embeddedQueryLayout'),
    },
    { tabSize, insertSpaces }
  );
  return {
    ...starExpansionOptions(o, tabSize),
    eol: document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n',
    spacesAroundOperators: o.spacesAroundOperators,
  };
}

/** The rule whose QuickFix is `Expand * into columns` (`performance-rules.md`, `sql-intellisense.md` §12.2). */
const SELECT_STAR_RULE = 'HANA-PERF-004';

/** The rule whose QuickFix is `Name the arguments` (`sql-intellisense.md` §16.1). */
const POSITIONAL_CALL_RULE = 'HANA-PERF-018';

/** `true` for a diagnostic of the analyzer's rule `rule`. */
function isDiagnosticOf(d: vscode.Diagnostic, rule: string): boolean {
  const code = typeof d.code === 'object' ? d.code.value : d.code;
  return d.source === DIAGNOSTIC_SOURCE && String(code).split(' ')[0] === rule;
}

/**
 * Expand `*` into columns (`sql-intellisense.md` §12): the refactor at the cursor and the QuickFix of `HANA-PERF-004`
 * (§12.2); the logic is in `star-expansion.ts`.
 */
function registerStarExpansion(selector: vscode.DocumentSelector): vscode.Disposable {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(document, range, context) {
      if (!isSqlIntelliSenseEnabled()) return undefined;
      const kinds = {
        quickfix: !context.only || vscode.CodeActionKind.QuickFix.intersects(context.only),
        refactor: !context.only || vscode.CodeActionKind.RefactorRewrite.intersects(context.only),
      };
      if (!kinds.quickfix && !kinds.refactor) return undefined;
      const text = document.getText();
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      const diagnosed = kinds.quickfix ? context.diagnostics.filter((d) => isDiagnosticOf(d, SELECT_STAR_RULE)) : [];
      const found = starExpansionActions(
        text,
        document.offsetAt(range.start),
        document.offsetAt(range.end),
        diagnosed.map((d) => ({ start: document.offsetAt(d.range.start), end: document.offsetAt(d.range.end) })),
        kinds,
        activeSchemaIndex()?.index ?? NO_INDEX,
        readRefactorOptions(document)
      );
      return found.map((a) => {
        const kind = a.kind === 'quickfix' ? vscode.CodeActionKind.QuickFix : vscode.CodeActionKind.RefactorRewrite;
        const action = new vscode.CodeAction(a.title, kind);
        const edit = new vscode.WorkspaceEdit();
        for (const e of a.edits) {
          edit.replace(document.uri, new vscode.Range(document.positionAt(e.start), document.positionAt(e.end)), e.newText);
        }
        action.edit = edit;
        if (a.diagnostic !== undefined) {
          action.diagnostics = [diagnosed[a.diagnostic]];
          action.isPreferred = true;
        }
        return action;
      });
    },
  };
  return vscode.languages.registerCodeActionsProvider(selector, provider, {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite],
  });
}

/**
 * Name the arguments of a positional `CALL` (`sql-intellisense.md` §16): the QuickFix of `HANA-PERF-018` and the
 * refactor at the cursor; the logic is in `named-arguments.ts`.
 */
function registerNamedArguments(selector: vscode.DocumentSelector): vscode.Disposable {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(document, range, context) {
      if (!isSqlIntelliSenseEnabled()) return undefined;
      const kinds = {
        quickfix: !context.only || vscode.CodeActionKind.QuickFix.intersects(context.only),
        refactor: !context.only || vscode.CodeActionKind.RefactorRewrite.intersects(context.only),
      };
      if (!kinds.quickfix && !kinds.refactor) return undefined;
      const text = document.getText();
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      const diagnosed = kinds.quickfix ? context.diagnostics.filter((d) => isDiagnosticOf(d, POSITIONAL_CALL_RULE)) : [];
      const index = activeSchemaIndex()?.index;
      const found = nameArgumentsActions(
        text,
        document.offsetAt(range.start),
        document.offsetAt(range.end),
        diagnosed.map((d) => ({ start: document.offsetAt(d.range.start), end: document.offsetAt(d.range.end) })),
        kinds,
        {
          ...readRefactorOptions(document),
          script: SQL_SCRIPT_LANGUAGE_SET.has(document.languageId),
          ...(index ? { source: { index, file: document.uri.toString() } } : {}),
        }
      );
      return found.map((a) => {
        const kind = a.kind === 'quickfix' ? vscode.CodeActionKind.QuickFix : vscode.CodeActionKind.RefactorRewrite;
        const action = new vscode.CodeAction(a.title, kind);
        action.edit = new vscode.WorkspaceEdit();
        for (const e of a.edits) {
          action.edit.replace(document.uri, new vscode.Range(document.positionAt(e.start), document.positionAt(e.end)), e.newText);
        }
        if (a.diagnostic !== undefined) {
          action.diagnostics = [diagnosed[a.diagnostic]];
          action.isPreferred = true;
        }
        return action;
      });
    },
  };
  return vscode.languages.registerCodeActionsProvider(selector, provider, {
    providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite],
  });
}

/** Split and join string literal refactors (`sql-intellisense.md` §10); the logic is in `string-literal-refactor.ts`. */
function registerStringLiteralRefactors(selector: vscode.DocumentSelector): vscode.Disposable {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(document, range, context) {
      if (!isSqlIntelliSenseEnabled()) return undefined;
      if (context.only && !vscode.CodeActionKind.RefactorRewrite.intersects(context.only)) return undefined;
      const text = document.getText();
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      const refactors = stringLiteralRefactors(
        text,
        document.offsetAt(range.start),
        document.offsetAt(range.end),
        readRefactorOptions(document)
      );
      return refactors.map((r) => {
        const action = new vscode.CodeAction(r.title, vscode.CodeActionKind.RefactorRewrite);
        const edit = new vscode.WorkspaceEdit();
        for (const e of r.edits) {
          edit.replace(document.uri, new vscode.Range(document.positionAt(e.start), document.positionAt(e.end)), e.newText);
        }
        action.edit = edit;
        return action;
      });
    },
  };
  return vscode.languages.registerCodeActionsProvider(selector, provider, {
    providedCodeActionKinds: [vscode.CodeActionKind.RefactorRewrite],
  });
}

/**
 * Rename, Find All References, Go to Definition, Go to Type Definition and Document Highlight for the local symbols
 * of SQLScript bodies (`sql-intellisense.md` §8), then Rename and Find All References for parameters and database objects (§8.10),
 * and the Call Hierarchy of database objects (§14).
 * The logic lives in `src/analyzer/sqlscript-rename.ts` and `object-references.ts`; this only maps offsets to ranges.
 */
function registerSqlScriptSymbolProviders(): vscode.Disposable[] {
  const selector: vscode.DocumentSelector = SQLSCRIPT_SYMBOL_LANGUAGES.map((language) => ({ language }));
  const objectLanguages = [...new Set([...SQLSCRIPT_SYMBOL_LANGUAGES, ...OBJECT_SITE_LANGUAGES])];
  const objectSelector: vscode.DocumentSelector = objectLanguages.map((language) => ({ language }));
  // VS Code shows the hierarchy of the first provider of a file only, and TypeScript's serves XSJS code (§14.5)
  const hierarchySelector: vscode.DocumentSelector = objectLanguages.filter((language) => !XSJS_LANGUAGES.has(language)).map((language) => ({ language }));
  const range = (document: vscode.TextDocument, start: number, end: number): vscode.Range =>
    new vscode.Range(document.positionAt(start), document.positionAt(end));
  /** The local symbol under the cursor, or why it has none; `null` outside a routine. */
  const local = (document: vscode.TextDocument, position: vscode.Position): ReturnType<typeof prepareSqlScriptRename> =>
    SQLSCRIPT_SYMBOL_LANGUAGES.includes(document.languageId) ? prepareSqlScriptRename(document.getText(), document.offsetAt(position)) : null;
  const workspace = (): ObjectReferenceHost | undefined => (objectReferences?.isEnabled() ? objectReferences : undefined);
  /** A local symbol that other files name too: a parameter, which callers pass by name, or a library variable (§8.10). */
  const shared = (document: vscode.TextDocument, position: vscode.Position): boolean => {
    const offset = document.offsetAt(position);
    return !!sqlScriptParameterAt(document.getText(), offset) || !!sqlScriptLibraryVariableAt(document.getText(), offset);
  };

  /**
   * In XSJS code, the database object under the cursor; elsewhere TypeScript renames (xsjs-language-service.md §9.6).
   * Without TypeScript (`fallback`), VS Code would offer the word and then find nothing to rename.
   */
  const prepareInXsjs = async (document: vscode.TextDocument, position: vscode.Position): Promise<{ range: vscode.Range; placeholder: string } | undefined> => {
    const object = isEnabledIn(document) ? await workspace()?.prepare(document, position) : undefined;
    if (object && 'error' in object) throw new Error(object.error);
    if (object) return object;
    if (currentXsjsMode() === 'fallback') throw new Error(RENAME_MESSAGES.element);
    return undefined;
  };

  const renameProvider: vscode.RenameProvider = {
    async prepareRename(document, position) {
      if (XSJS_LANGUAGES.has(document.languageId)) return prepareInXsjs(document, position);
      if (!isSqlIntelliSenseEnabled()) return undefined;
      const symbol = local(document, position);
      if (symbol && !('error' in symbol)) return { range: range(document, symbol.start, symbol.end), placeholder: symbol.placeholder };
      const host = workspace();
      const object = await host?.prepare(document, position);
      if (object && !('error' in object)) return object;
      const error = object?.error ?? symbol?.error;
      // an object position whose name the index does not read
      if (error !== undefined) throw new Error(host && error === RENAME_MESSAGES.object ? RENAME_MESSAGES.element : error);
      // without a refusal, VS Code offers the word at the cursor and then finds nothing to rename (§8.10)
      throw new Error((await objectReferences?.refusal(document, position)) ?? RENAME_MESSAGES.element);
    },
    async provideRenameEdits(document, position, newName, token) {
      if (!isEnabledIn(document)) return undefined;
      const symbol = local(document, position);
      const isLocal = symbol !== null && !('error' in symbol);
      if (!isLocal || shared(document, position)) {
        const edit = await workspace()?.rename(document, position, newName, token);
        if (token.isCancellationRequested) return undefined;
        if (edit && 'error' in edit) throw new Error(edit.error);
        if (edit || !isLocal) return edit;
      }
      const result = renameSqlScriptSymbol(document.getText(), document.offsetAt(position), newName);
      if (!result) return undefined;
      if ('error' in result) throw new Error(result.error);
      const edit = new vscode.WorkspaceEdit();
      for (const e of result.edits) {
        const r = range(document, e.start, e.end);
        if (e.confirmation) edit.replace(document.uri, r, e.newText, { needsConfirmation: true, label: e.confirmation });
        else edit.replace(document.uri, r, e.newText);
      }
      return edit;
    },
  };

  const referenceProvider: vscode.ReferenceProvider = {
    async provideReferences(document, position, context, token) {
      if (!isEnabledIn(document)) return undefined;
      const symbol = local(document, position);
      if (!symbol || 'error' in symbol || shared(document, position)) {
        const found = await workspace()?.references(document, position, context.includeDeclaration, token);
        if (found || token.isCancellationRequested || !symbol || 'error' in symbol) return found;
      }
      const refs = findSqlScriptReferences(document.getText(), document.offsetAt(position), context.includeDeclaration);
      return refs.map((r) => new vscode.Location(document.uri, range(document, r.start, r.end)));
    },
  };

  const definitionProvider: vscode.DefinitionProvider = {
    provideDefinition(document, position) {
      if (!isSqlIntelliSenseEnabled()) return undefined;
      const def = findSqlScriptDefinition(document.getText(), document.offsetAt(position));
      return def ? new vscode.Location(document.uri, range(document, def.start, def.end)) : undefined;
    },
  };

  const typeDefinitionProvider: vscode.TypeDefinitionProvider = {
    provideTypeDefinition(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const index = activeSchemaIndex()?.index ?? NO_INDEX;
      return locationsOf(document, findTypeDefinitions(document.getText(), document.offsetAt(position), index, document.uri.toString()), token);
    },
  };

  const highlightProvider: vscode.DocumentHighlightProvider = {
    provideDocumentHighlights(document, position) {
      if (!isSqlIntelliSenseEnabled()) return undefined;
      return findSqlScriptHighlights(document.getText(), document.offsetAt(position)).map(
        (h) =>
          new vscode.DocumentHighlight(
            range(document, h.start, h.end),
            h.kind === 'write' ? vscode.DocumentHighlightKind.Write : vscode.DocumentHighlightKind.Read
          )
      );
    },
  };

  return [
    vscode.languages.registerRenameProvider(objectSelector, renameProvider),
    vscode.languages.registerReferenceProvider(objectSelector, referenceProvider),
    ...(objectReferences ? [vscode.languages.registerCallHierarchyProvider(hierarchySelector, new ObjectHierarchyHost(objectReferences, isSqlIntelliSenseEnabled))] : []),
    vscode.languages.registerDefinitionProvider(selector, definitionProvider),
    vscode.languages.registerTypeDefinitionProvider(selector, typeDefinitionProvider),
    vscode.languages.registerDocumentHighlightProvider(selector, highlightProvider),
  ];
}

/** The workspace schema index of the session (workspace-index.md §4); `undefined` before `registerSqlIntelliSense`. */
export function sessionSchemaIndex(): WorkspaceSchemaIndex | undefined {
  return schemaIndex;
}

/** References and renames over the workspace of the session; `undefined` before `registerSqlIntelliSense`. */
export function sessionObjectReferences(): ObjectReferenceHost | undefined {
  return objectReferences;
}

/**
 * Completion, hover and Go to Definition of the target table and its columns in `.hdbtabledata` files
 * (`tabledata-rules.md` §4).
 */
function registerTableDataProviders(): vscode.Disposable[] {
  const selector: vscode.DocumentSelector = [{ language: 'hdbtabledata' }];
  const completionProvider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      const items = tableDataCompletions(document.getText(), document.offsetAt(position), host.index, document.uri.toString());
      if (items.length === 0) return undefined;
      const range = new vscode.Range(document.positionAt(items[0].replaceStart), document.positionAt(items[0].replaceEnd));
      return items.map((c) => {
        const item = new vscode.CompletionItem(c.label, c.kind === 'field' ? vscode.CompletionItemKind.Field : vscode.CompletionItemKind.Struct);
        item.detail = c.detail;
        item.documentation = new vscode.MarkdownString(c.documentation);
        item.sortText = `${c.sortText}_${c.label}`;
        item.range = range;
        return item;
      });
    },
  };
  const hoverProvider: vscode.HoverProvider = {
    provideHover(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      const hover = tableDataHover(document.getText(), document.offsetAt(position), host.index, document.uri.toString());
      if (!hover) return undefined;
      return new vscode.Hover(new vscode.MarkdownString(hover.markdown), new vscode.Range(document.positionAt(hover.start), document.positionAt(hover.end)));
    },
  };
  const definitionProvider: vscode.DefinitionProvider = {
    provideDefinition(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      return locationsOf(document, tableDataDefinitions(document.getText(), document.offsetAt(position), host.index, document.uri.toString()), token);
    },
  };
  return [
    vscode.languages.registerCompletionItemProvider(selector, completionProvider, '"'),
    vscode.languages.registerHoverProvider(selector, hoverProvider),
    vscode.languages.registerDefinitionProvider(selector, definitionProvider),
  ];
}

/** The locations `found` of the providers of the index; `undefined` when cancelled. A file that is gone is left out. */
async function locationsOf(document: vscode.TextDocument, found: readonly WorkspaceLocation[], token: vscode.CancellationToken): Promise<vscode.Location[] | undefined> {
  const out: vscode.Location[] = [];
  for (const loc of found) {
    if (token.isCancellationRequested) return undefined;
    const uri = loc.file === undefined ? document.uri : vscode.Uri.parse(loc.file);
    try {
      const target = uri.toString() === document.uri.toString() ? document : await vscode.workspace.openTextDocument(uri);
      out.push(new vscode.Location(uri, new vscode.Range(target.positionAt(loc.start), target.positionAt(loc.end))));
    } catch {
      // the file is gone; the watcher removes its objects
    }
  }
  return out;
}

/**
 * Go to Definition, hover and completion of the objects that CDS models, calculation views, synonyms, grants, roles,
 * OData services, table imports and analytic privileges name (`workspace-index.md` §6.12); the logic is in
 * `artifact-objects.ts`.
 */
function registerArtifactObjectProviders(): vscode.Disposable[] {
  const selector: vscode.DocumentSelector = ARTIFACT_OBJECT_LANGUAGES.map((language) => ({ language }));
  const completionProvider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      const items = artifactCompletions(openFile(document), document.offsetAt(position), host.index);
      if (items.length === 0) return undefined;
      return items.map((c) => {
        const item = new vscode.CompletionItem(c.label, toVsCodeCompletionKind(c.kind));
        item.insertText = c.insertText;
        item.filterText = c.filterText;
        item.detail = c.detail;
        item.documentation = new vscode.MarkdownString(c.documentation);
        item.sortText = `${c.sortText}_${c.label}`;
        item.range = new vscode.Range(document.positionAt(c.replaceStart), document.positionAt(c.replaceEnd));
        return item;
      });
    },
  };
  const hoverProvider: vscode.HoverProvider = {
    provideHover(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      const hover = artifactHover(openFile(document), document.offsetAt(position), host.index, systemViewReader(currentTargetPlatforms(), systemObjectsMode()));
      if (!hover) return undefined;
      return new vscode.Hover(new vscode.MarkdownString(hover.markdown), new vscode.Range(document.positionAt(hover.start), document.positionAt(hover.end)));
    },
  };
  const definitionProvider: vscode.DefinitionProvider = {
    provideDefinition(document, position, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      return locationsOf(document, artifactDefinitions(openFile(document), document.offsetAt(position), host.index), token);
    },
  };
  return [
    vscode.languages.registerCompletionItemProvider(selector, completionProvider, '"', '.', ':', '/'),
    vscode.languages.registerHoverProvider(selector, hoverProvider),
    vscode.languages.registerDefinitionProvider(selector, definitionProvider),
  ];
}

/** The workspace schema index of the session, when it is on (workspace-index.md §4.3). */
function activeSchemaIndex(): WorkspaceSchemaIndex | undefined {
  return isSqlIntelliSenseEnabled() && schemaIndex?.isEnabled() ? schemaIndex : undefined;
}

const SYMBOL_KINDS: Readonly<Record<WorkspaceSymbol['kind'], vscode.SymbolKind>> = {
  class: vscode.SymbolKind.Class,
  struct: vscode.SymbolKind.Struct,
  function: vscode.SymbolKind.Function,
  module: vscode.SymbolKind.Module,
  interface: vscode.SymbolKind.Interface,
  field: vscode.SymbolKind.Field,
  variable: vscode.SymbolKind.Variable,
  method: vscode.SymbolKind.Method,
};

/** An item of Go to Symbol in Workspace without a range: `resolveWorkspaceSymbol` reads it from the document (§6.11). */
class ObjectSymbol extends vscode.SymbolInformation {
  constructor(readonly item: WorkspaceObjectSymbol) {
    // a location without a range is how the API marks a symbol to resolve
    super(item.name, SYMBOL_KINDS[item.kind], item.container, new vscode.Location(vscode.Uri.parse(item.file), undefined as unknown as vscode.Range));
  }
}

/**
 * Go to Definition for database objects and columns, the document symbols of indexed files, and the objects of the
 * index in Go to Symbol in Workspace (`workspace-index.md` §6.6, §6.7, §6.11). Local SQLScript symbols keep their own
 * definition provider (§8 there).
 */
function registerWorkspaceIndexProviders(sqlSelector: vscode.DocumentSelector): vscode.Disposable[] {
  const definitionProvider: vscode.DefinitionProvider = {
    provideDefinition(document, position, token) {
      if (!isSqlIntelliSenseEnabled() || token.isCancellationRequested) return undefined;
      const index = activeSchemaIndex()?.index ?? NO_INDEX;
      const text = document.getText();
      const offset = document.offsetAt(position);
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      if (SQLSCRIPT_SYMBOL_LANGUAGES.includes(document.languageId) && findSqlScriptDefinition(text, offset)) return undefined;
      return locationsOf(document, findWorkspaceDefinitions(text, offset, index), token);
    },
  };

  const toSymbol = (document: vscode.TextDocument, s: WorkspaceSymbol): vscode.DocumentSymbol => {
    const range = new vscode.Range(document.positionAt(s.start), document.positionAt(Math.max(s.end, s.selectionEnd)));
    const selection = new vscode.Range(document.positionAt(s.selectionStart), document.positionAt(s.selectionEnd));
    const symbol = new vscode.DocumentSymbol(s.name, s.detail, SYMBOL_KINDS[s.kind], range, range.contains(selection) ? selection : range);
    symbol.children = s.children.map((c) => toSymbol(document, c));
    return symbol;
  };

  const symbolProvider: vscode.DocumentSymbolProvider = {
    provideDocumentSymbols(document, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return undefined;
      return workspaceDocumentSymbols(host.objectsOf(document)).map((s) => toSymbol(document, s));
    },
  };

  const workspaceSymbolProvider: vscode.WorkspaceSymbolProvider<ObjectSymbol> = {
    provideWorkspaceSymbols(query, token) {
      const host = activeSchemaIndex();
      if (!host || token.isCancellationRequested) return [];
      return workspaceSymbols(host.index, query, () => token.isCancellationRequested).map((item) => new ObjectSymbol(item));
    },
    async resolveWorkspaceSymbol(symbol, token) {
      const { uri } = symbol.location;
      try {
        const doc = await vscode.workspace.openTextDocument(uri);
        if (token.isCancellationRequested) return undefined;
        symbol.location = new vscode.Location(uri, new vscode.Range(doc.positionAt(symbol.item.nameStart), doc.positionAt(symbol.item.nameEnd)));
      } catch {
        // the file is gone; it opens without a range, and the watcher removes its objects
      }
      return symbol;
    },
  };

  return [
    vscode.languages.registerDefinitionProvider(sqlSelector, definitionProvider),
    vscode.languages.registerWorkspaceSymbolProvider(workspaceSymbolProvider),
    vscode.languages.registerDocumentSymbolProvider(
      INDEX_LANGUAGES.map((language) => ({ language })),
      symbolProvider,
      { label: 'SAP HANA objects' }
    ),
  ];
}
