import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { LEGACY_DECLARATION_INCLUDE, updateJsconfigForXsjs } from './jsconfig';
import { currentXsjsMode } from './mode';
import {
  getXsjsCompletions,
  getXsjsHover,
  getXsjsSignatureHelp,
  type XsjsCompletionKind,
} from './intellisense-core';

function toVsCodeCompletionKind(kind: XsjsCompletionKind): vscode.CompletionItemKind {
  switch (kind) {
    case 'namespace':
      return vscode.CompletionItemKind.Module;
    case 'class':
      return vscode.CompletionItemKind.Class;
    case 'method':
      return vscode.CompletionItemKind.Method;
    case 'function':
      return vscode.CompletionItemKind.Function;
    case 'constant':
      return vscode.CompletionItemKind.Constant;
    case 'property':
      return vscode.CompletionItemKind.Property;
  }
}

/**
 * Our catalog completion, hover and signature help run only when TypeScript does not serve XSJS
 * files (`xsjs-language-service.md` §6.2): with TypeScript, the same knowledge comes from
 * `resources/xsjs.d.ts`, and showing both would list every `$` member twice.
 */
function isXsjsIntelliSenseEnabled(): boolean {
  return (
    currentXsjsMode() === 'fallback' &&
    vscode.workspace.getConfiguration('hanasql').get<boolean>('xsjs.enableIntelliSense', true)
  );
}

/**
 * Registers zero-config Completion, Hover, and SignatureHelp providers for `.xsjs` and `.xsjslib`.
 */
export function registerXsjsIntelliSense(selector: vscode.DocumentSelector): vscode.Disposable[] {
  const completionProvider: vscode.CompletionItemProvider = {
    provideCompletionItems(document, position) {
      if (!isXsjsIntelliSenseEnabled()) return undefined;
      const offset = document.offsetAt(position);
      const candidates = getXsjsCompletions(document.getText(), offset);
      if (candidates.length === 0) return undefined;

      return candidates.map((c) => {
        const item = new vscode.CompletionItem(c.label, toVsCodeCompletionKind(c.kind));
        item.detail = c.detail;
        item.sortText = `${c.sortPrefix}_${c.label}`;
        if (c.documentation) {
          item.documentation = new vscode.MarkdownString(c.documentation);
        }
        if (c.deprecated) {
          item.tags = [vscode.CompletionItemTag.Deprecated];
        }
        if (c.replaceStart !== undefined && c.replaceEnd !== undefined) {
          item.range = new vscode.Range(
            document.positionAt(c.replaceStart),
            document.positionAt(c.replaceEnd)
          );
        }
        return item;
      });
    },
  };

  const hoverProvider: vscode.HoverProvider = {
    provideHover(document, position) {
      if (!isXsjsIntelliSenseEnabled()) return undefined;
      const offset = document.offsetAt(position);
      const hover = getXsjsHover(document.getText(), offset);
      if (!hover) return undefined;

      const md = new vscode.MarkdownString(hover.markdown);
      const range = new vscode.Range(
        document.positionAt(hover.start),
        document.positionAt(hover.end)
      );
      return new vscode.Hover(md, range);
    },
  };

  const signatureProvider: vscode.SignatureHelpProvider = {
    provideSignatureHelp(document, position) {
      if (!isXsjsIntelliSenseEnabled()) return undefined;
      const offset = document.offsetAt(position);
      const sigHelp = getXsjsSignatureHelp(document.getText(), offset);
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
    vscode.languages.registerCompletionItemProvider(selector, completionProvider, '.', '$', '"', '\''),
    vscode.languages.registerHoverProvider(selector, hoverProvider),
    vscode.languages.registerSignatureHelpProvider(selector, signatureProvider, '(', ','),
  ];
}

/**
 * `hanasql.installXsjsTypes`: configures the workspace folder's `jsconfig.json` for XSJS
 * (`xsjs-language-service.md` §6.3). The `$` declarations need no setup: the TypeScript plugin and
 * content mapper load `resources/xsjs.d.ts` themselves.
 */
export async function installXsjsTypeDeclarations(_extensionPath: string): Promise<void> {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    void vscode.window.showWarningMessage('Open a workspace folder first to configure jsconfig.json for XSJS.');
    return;
  }
  const targetFolder =
    folders.length === 1
      ? folders[0]
      : await vscode.window.showWorkspaceFolderPick({ placeHolder: 'Select the workspace folder to configure for XSJS' });
  if (!targetFolder) return;

  const jsconfigPath = path.join(targetFolder.uri.fsPath, 'jsconfig.json');
  let existing: Record<string, unknown> | undefined;
  if (fs.existsSync(jsconfigPath)) {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(jsconfigPath, 'utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      existing = parsed as Record<string, unknown>;
    } catch {
      void vscode.window.showWarningMessage('jsconfig.json could not be parsed (comments are not supported here); it was left unchanged.');
      return;
    }
  }
  const update = updateJsconfigForXsjs(existing);
  if (!update.changed) {
    void vscode.window.showInformationMessage(`jsconfig.json in ${targetFolder.name} already includes the XSJS files.`);
    return;
  }
  await fs.promises.writeFile(jsconfigPath, `${JSON.stringify(update.jsconfig, null, 2)}
`, 'utf8');
  const legacy = update.removedLegacyDeclarations
    ? ` Removed '${LEGACY_DECLARATION_INCLUDE}' from include: the $ declarations now load automatically.`
    : '';
  void vscode.window.showInformationMessage(
    `jsconfig.json in ${targetFolder.name} now includes .xsjs and .xsjslib files, so references and rename reach across files.${legacy}`
  );
}
