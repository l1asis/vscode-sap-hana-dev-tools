/**
 * Generate statements for database objects: the code action, the command and its quick picks
 * (`docs/specs/diagnostics/sql-intellisense.md` §13.6). The statements come from `statement-generator.ts`.
 */
import * as vscode from 'vscode';
import { DEFAULTS, resolveOptions, type FormatterOptions, type ResolvedFormatterOptions } from '../formatter/options';
import { fullNameOf, SCRIPT_LANGUAGE, type IndexedObject, type SchemaIndex } from '../analyzer/schema-index';
import { isDesignTimeConfigOrKvMode } from './artifact-intellisense';
import {
  describeObject,
  generateStatements,
  insertionOffset,
  objectLabel,
  statementObjectAt,
  type GeneratedStatement,
} from './statement-generator';
import type { WorkspaceSchemaIndex } from './vscode-schema-index';

export const GENERATE_STATEMENT_COMMAND = 'hanasql.generateStatement';
/** Internal: what a code action runs. */
export const INSERT_STATEMENT_COMMAND = 'hanasql.insertGeneratedStatement';

const GENERATE_KIND = vscode.CodeActionKind.Refactor.append('generate');

export const KIND_LABELS: Readonly<Record<IndexedObject['kind'], string>> = {
  table: 'table',
  view: 'view',
  tableType: 'table type',
  procedure: 'procedure',
  function: 'function',
  library: 'library',
  synonym: 'synonym',
  sequence: 'sequence',
};

/** The formatter options for a statement in or for `document` (§13.5); line breaks are `\n` in a snippet. */
export function formatOptions(document: vscode.TextDocument | undefined): ResolvedFormatterOptions {
  const cfg = vscode.workspace.getConfiguration('hanasql.format', document);
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULTS) as (keyof FormatterOptions)[]) raw[key] = cfg.get(key);
  const editorCfg = vscode.workspace.getConfiguration('editor', document);
  const shown = document && vscode.window.visibleTextEditors.find((e) => e.document === document)?.options;
  const tabSize = typeof shown?.tabSize === 'number' ? shown.tabSize : editorCfg.get<number>('tabSize');
  const insertSpaces = typeof shown?.insertSpaces === 'boolean' ? shown.insertSpaces : editorCfg.get<boolean>('insertSpaces');
  return resolveOptions(raw, { tabSize, insertSpaces, eol: '\n' });
}

/** Opens a new untitled `.sql` document and inserts `snippet` there. */
export async function insertInNewDocument(snippet: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument({ language: SCRIPT_LANGUAGE, content: '' });
  const editor = await vscode.window.showTextDocument(document);
  await editor.insertSnippet(new vscode.SnippetString(snippet), new vscode.Position(0, 0));
}

/**
 * Inserts `snippet` into the document `uri` at `offset`, on a new line; without an offset into a new untitled `.sql`
 * document (§13.6).
 */
async function insertStatement(uri: vscode.Uri, snippet: string, offset: number | undefined): Promise<void> {
  if (offset === undefined) return insertInNewDocument(snippet);
  const document = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(document);
  await editor.insertSnippet(new vscode.SnippetString(`\n${snippet}`), document.positionAt(offset));
}

/** The label of an object without describing it: `<schema>.<name>`, `<name>` without a known schema. */
function quickLabel(index: SchemaIndex, o: IndexedObject): string {
  return objectLabel({ kind: o.kind, schema: o.schema, name: fullNameOf(o, index.namespaceOf(o)) });
}

async function pickObject(index: SchemaIndex, objects: readonly IndexedObject[]): Promise<IndexedObject | undefined> {
  const seen = new Set<string>();
  const items: (vscode.QuickPickItem & { object: IndexedObject })[] = [];
  for (const o of objects) {
    const label = quickLabel(index, o);
    const key = `${o.kind} ${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ label, description: KIND_LABELS[o.kind], detail: o.path, object: o });
  }
  if (items.length === 1) return items[0].object;
  items.sort((a, b) => a.label.localeCompare(b.label));
  const picked = await vscode.window.showQuickPick(items, {
    title: 'Generate SQL Statement',
    placeHolder: 'The database object',
    matchOnDescription: true,
    matchOnDetail: true,
  });
  return picked?.object;
}

export async function pickStatement(statements: readonly GeneratedStatement[], object: string): Promise<GeneratedStatement | undefined> {
  const items = statements.map((s) => ({ label: s.title.split(' ')[1], description: s.text.replace(/\s+/g, ' '), statement: s }));
  const picked = await vscode.window.showQuickPick(items, { title: `Generate SQL Statement for ${object}`, placeHolder: 'The statement' });
  return picked?.statement;
}

/**
 * The code action (`refactor.generate`) and the command `SAP HANA: Generate SQL Statement…` (§13.6). `activeIndex`
 * gives the workspace schema index when it and SQL IntelliSense are on; `sqlLanguages` are the languages whose editor
 * takes the statement at the cursor.
 */
export function registerStatementGenerator(
  selector: vscode.DocumentSelector,
  activeIndex: () => WorkspaceSchemaIndex | undefined,
  sqlLanguages: ReadonlySet<string>
): vscode.Disposable[] {
  const provider: vscode.CodeActionProvider = {
    provideCodeActions(document, range, context) {
      if (context.only && !GENERATE_KIND.intersects(context.only)) return undefined;
      const host = activeIndex();
      if (!host || range.start.line !== range.end.line) return undefined;
      const text = document.getText();
      if (isDesignTimeConfigOrKvMode(document.languageId, text)) return undefined;
      const offset = document.offsetAt(range.start);
      const file = document.uri.toString();
      const object = statementObjectAt(text, offset, host.index, file);
      if (!object) return undefined;
      const at = document.languageId === SCRIPT_LANGUAGE ? insertionOffset(text, offset, host.index.objectsOf(file)) : undefined;
      return generateStatements(describeObject(host.index, object), formatOptions(document)).map((s) => {
        const action = new vscode.CodeAction(s.title, GENERATE_KIND);
        action.command = { command: INSERT_STATEMENT_COMMAND, title: s.title, arguments: [document.uri, s.snippet, at] };
        return action;
      });
    },
  };

  /** From the palette: `uri` absent; from the Explorer: the file. */
  const generate = async (uri?: unknown): Promise<void> => {
    const host = activeIndex();
    if (!host) {
      void vscode.window.showInformationMessage(
        'SAP HANA: generating statements needs the workspace index (hanasql.sql.workspaceIndex and hanasql.sql.enableIntelliSense).'
      );
      return;
    }
    await host.whenBuilt();
    const index = host.index;
    const file = uri instanceof vscode.Uri ? uri : undefined;
    const objects = file ? index.objectsOf(file.toString()) : index.objects();
    if (objects.length === 0) {
      const where = file ? `${file.path.split('/').pop()} defines` : 'the workspace has';
      void vscode.window.showInformationMessage(`SAP HANA: ${where} no database object of the workspace index.`);
      return;
    }
    const object = await pickObject(index, objects);
    if (!object) return;
    const editor = file ? undefined : vscode.window.activeTextEditor;
    const target = editor && sqlLanguages.has(editor.document.languageId) ? editor : undefined;
    const description = describeObject(index, object);
    const statement = await pickStatement(generateStatements(description, formatOptions(target?.document)), objectLabel(description));
    if (!statement) return;
    if (target) await target.insertSnippet(new vscode.SnippetString(statement.snippet));
    else await insertInNewDocument(statement.snippet);
  };

  return [
    vscode.languages.registerCodeActionsProvider(selector, provider, { providedCodeActionKinds: [GENERATE_KIND] }),
    vscode.commands.registerCommand(GENERATE_STATEMENT_COMMAND, generate),
    vscode.commands.registerCommand(INSERT_STATEMENT_COMMAND, (uri: vscode.Uri, snippet: string, offset: number | undefined) =>
      insertStatement(uri, snippet, offset)
    ),
  ];
}
