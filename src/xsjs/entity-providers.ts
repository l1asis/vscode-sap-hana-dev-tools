/**
 * XSDS entities and SQL strings in every mode (`docs/specs/diagnostics/xsjs-language-service.md` §9): completion, hover
 * and definition for the database objects that `$importEntity` and `$defineEntity` name, and for the fields of the
 * entities; hover and definition for the objects and columns of SQL strings.
 * TypeScript types every entity as the same class with fields of type `any`, so none of this repeats it.
 */
import * as vscode from 'vscode';
import type { WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import { entityCompletions, entityTargetAt, type EntityCompletion } from './entity-intellisense';

const KINDS: Readonly<Record<EntityCompletion['kind'], vscode.CompletionItemKind>> = {
  namespace: vscode.CompletionItemKind.Module,
  context: vscode.CompletionItemKind.Module,
  object: vscode.CompletionItemKind.Struct,
  field: vscode.CompletionItemKind.Field,
  association: vscode.CompletionItemKind.Reference,
};

/** `host`: the schema index of the session, so this runs after `registerSqlIntelliSense`. */
export function registerXsjsEntityFeatures(selector: vscode.DocumentSelector, host: WorkspaceSchemaIndex | undefined): vscode.Disposable {
  if (!host) return vscode.Disposable.from();
  /** The index while the features are on (§9.7). */
  const active = (): WorkspaceSchemaIndex['index'] | undefined =>
    host.isEnabled() && vscode.workspace.getConfiguration('hanasql').get<boolean>('xsjs.enableIntelliSense', true) ? host.index : undefined;

  const completion: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position, token) {
      const index = active();
      if (!index || token.isCancellationRequested) return undefined;
      return entityCompletions(document.getText(), document.offsetAt(position), index).map((c) => {
        const item = new vscode.CompletionItem(c.label, KINDS[c.kind]);
        item.insertText = c.insertText;
        item.filterText = c.filterText;
        item.detail = c.detail;
        item.documentation = new vscode.MarkdownString(c.documentation);
        item.sortText = `0_${c.label}`;
        const start = document.positionAt(c.start);
        item.range = { inserting: new vscode.Range(start, document.positionAt(c.insertEnd)), replacing: new vscode.Range(start, document.positionAt(c.replaceEnd)) };
        // the entities of the context come next
        if (c.kind === 'context') item.command = { command: 'editor.action.triggerSuggest', title: 'Suggest entities' };
        return item;
      });
    },
  };

  const hover: vscode.HoverProvider = {
    provideHover(document, position, token) {
      const index = active();
      if (!index || token.isCancellationRequested) return undefined;
      const target = entityTargetAt(document.getText(), document.offsetAt(position), index);
      if (!target) return undefined;
      return new vscode.Hover(new vscode.MarkdownString(target.markdown), new vscode.Range(document.positionAt(target.start), document.positionAt(target.end)));
    },
  };

  const definition: vscode.DefinitionProvider = {
    async provideDefinition(document, position, token) {
      const index = active();
      if (!index || token.isCancellationRequested) return undefined;
      const target = entityTargetAt(document.getText(), document.offsetAt(position), index);
      if (!target) return undefined;
      const originSelectionRange = new vscode.Range(document.positionAt(target.start), document.positionAt(target.end));
      const links: vscode.LocationLink[] = [];
      for (const { file, start, end } of target.locations) {
        if (token.isCancellationRequested) return undefined;
        try {
          const opened = file === undefined ? document : await vscode.workspace.openTextDocument(vscode.Uri.parse(file));
          links.push({ originSelectionRange, targetUri: opened.uri, targetRange: new vscode.Range(opened.positionAt(start), opened.positionAt(end)) });
        } catch {
          // the file is gone; the watcher removes its objects
        }
      }
      return links;
    },
  };

  return vscode.Disposable.from(
    vscode.languages.registerCompletionItemProvider(selector, completion, '.', '"', "'"),
    vscode.languages.registerHoverProvider(selector, hover),
    vscode.languages.registerDefinitionProvider(selector, definition)
  );
}
