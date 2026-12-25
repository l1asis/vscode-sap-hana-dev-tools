/**
 * `$.import` features in every mode (`docs/specs/diagnostics/xsjs-language-service.md` §8):
 * member completion and hover on an imported library, go to definition on the library strings,
 * on `$.<package>.<library>` and on members, and `HANA-LINT-010` when the workspace has no such
 * library. TypeScript types an uncataloged `$.import` as `any`, so none of this repeats it.
 */
import * as vscode from 'vscode';
import { currentTargetPlatforms } from '../analyzer/platform-tracker';
import { onlyPlatform } from '../analyzer/target-platforms';
import {
  docMarkdown,
  findXsjsImports,
  importArgumentAt,
  isCatalogLibrary,
  isSapDeliveredPackage,
  libraryChainAt,
  libraryPath,
  memberAccessAt,
  type LibraryMember,
  type XsjsImport,
} from './imports';
import { XsjsLibraryIndex } from './import-index';
import { scanJsTokens } from './js-view';

export const IMPORT_NOT_FOUND_RULE = 'HANA-LINT-010';

const intelliSenseOn = (): boolean => vscode.workspace.getConfiguration('hanasql').get<boolean>('xsjs.enableIntelliSense', true);
const analyzeOn = (): boolean => vscode.workspace.getConfiguration('hanasql').get<boolean>('analyze.enable', true);
/** XS JavaScript Reference, Differences between XS JavaScript on Node.js and on SAP HANA XS Classic § Other: top-level `const` of a library is not visible outside it in `@sap/xsjs`. */
const constNote = (): string | undefined =>
  onlyPlatform(currentTargetPlatforms(), 'xsc')
    ? undefined
    : '**[XSA]** A top-level `const` of a library is not visible outside it in XS Advanced (@sap/xsjs).';

function signature(m: LibraryMember): string {
  return m.kind === 'function' ? `function ${m.name}${m.params ?? '()'}` : `${m.keyword} ${m.name}`;
}

function memberMarkdown(m: LibraryMember, imp: XsjsImport, file: vscode.Uri): vscode.MarkdownString {
  const md = new vscode.MarkdownString();
  md.appendCodeblock(signature(m), 'javascript');
  if (m.doc) md.appendMarkdown(`${docMarkdown(m.doc)}\n\n`);
  md.appendMarkdown(`Member of library \`${imp.packageName}\` / \`${imp.libraryName}\` (${vscode.workspace.asRelativePath(file)}).`);
  const note = m.keyword === 'const' ? constNote() : undefined;
  if (note) md.appendMarkdown(`\n\n${note}`);
  return md;
}

/** Imports of a document whose library may be in the workspace. */
function workspaceImports(text: string): XsjsImport[] {
  return findXsjsImports(text).filter((i) => !isCatalogLibrary(i.packageName, i.libraryName));
}

export function registerXsjsImportFeatures(selector: vscode.DocumentSelector): vscode.Disposable {
  const index = new XsjsLibraryIndex();
  const diagnostics = vscode.languages.createDiagnosticCollection('hanasql-xsjs-imports');
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  const completion: vscode.CompletionItemProvider = {
    async provideCompletionItems(document, position) {
      if (!intelliSenseOn()) return undefined;
      const text = document.getText();
      const offset = document.offsetAt(position);
      const access = memberAccessAt(text, offset, workspaceImports(text));
      if (!access) return undefined;
      const file = await index.find(document.uri, access.imp);
      if (!file) return undefined;
      const range = new vscode.Range(document.positionAt(access.memberStart), position);
      return (await index.membersOf(file)).map((m) => {
        const item = new vscode.CompletionItem(m.name, m.kind === 'function' ? vscode.CompletionItemKind.Function : vscode.CompletionItemKind.Variable);
        item.detail = signature(m);
        item.documentation = memberMarkdown(m, access.imp, file);
        item.range = range;
        item.sortText = `0_${m.name}`;
        return item;
      });
    },
  };

  const hover: vscode.HoverProvider = {
    async provideHover(document, position) {
      if (!intelliSenseOn()) return undefined;
      const text = document.getText();
      const offset = document.offsetAt(position);
      const imports = workspaceImports(text);
      const arg = importArgumentAt(imports, offset);
      if (arg) {
        const file = await index.find(document.uri, arg.imp);
        const md = new vscode.MarkdownString(
          file
            ? `Library \`${libraryPath(arg.imp.packageName, arg.imp.libraryName)}\`: ${vscode.workspace.asRelativePath(file)}`
            : `No \`${libraryPath(arg.imp.packageName, arg.imp.libraryName)}\` in the workspace.`
        );
        const [s, e] = arg.which === 'package' ? arg.imp.packageRange : arg.imp.libraryRange;
        return new vscode.Hover(md, new vscode.Range(document.positionAt(s), document.positionAt(e)));
      }
      const access = memberAccessAt(text, offset, imports);
      if (!access || !access.member) return undefined;
      const file = await index.find(document.uri, access.imp);
      if (!file) return undefined;
      const member = (await index.membersOf(file)).find((m) => m.name === access.member);
      if (!member) return undefined;
      return new vscode.Hover(
        memberMarkdown(member, access.imp, file),
        new vscode.Range(document.positionAt(access.memberStart), document.positionAt(access.memberEnd))
      );
    },
  };

  const definition: vscode.DefinitionProvider = {
    async provideDefinition(document, position) {
      const text = document.getText();
      const offset = document.offsetAt(position);
      const imports = workspaceImports(text);
      const access = memberAccessAt(text, offset, imports);
      if (access?.member) {
        const file = await index.find(document.uri, access.imp);
        const member = file && (await index.membersOf(file)).find((m) => m.name === access.member);
        if (file && member) {
          const target = await vscode.workspace.openTextDocument(file);
          return new vscode.Location(file, target.positionAt(member.start));
        }
      }
      const imp = importArgumentAt(imports, offset)?.imp ?? libraryChainAt(text, offset, imports);
      if (!imp) return undefined;
      const file = await index.find(document.uri, imp);
      return file ? new vscode.Location(file, new vscode.Position(0, 0)) : undefined;
    },
  };

  const refresh = async (document: vscode.TextDocument): Promise<void> => {
    if (document.languageId !== 'xsjs' && document.languageId !== 'xsjslib') return;
    if (!analyzeOn()) {
      diagnostics.delete(document.uri);
      return;
    }
    const version = document.version;
    const text = document.getText();
    const found: vscode.Diagnostic[] = [];
    for (const imp of findXsjsImports(text, scanJsTokens(text))) {
      if (isCatalogLibrary(imp.packageName, imp.libraryName) || isSapDeliveredPackage(imp.packageName)) continue;
      if (await index.find(document.uri, imp)) continue;
      const range = new vscode.Range(document.positionAt(imp.libraryRange[0]), document.positionAt(imp.libraryRange[1]));
      const d = new vscode.Diagnostic(
        range,
        `No library '${libraryPath(imp.packageName, imp.libraryName)}' in the workspace. It may be deployed from another project.`,
        vscode.DiagnosticSeverity.Information
      );
      d.source = 'SAP HANA';
      d.code = IMPORT_NOT_FOUND_RULE;
      found.push(d);
    }
    if (document.version === version && !document.isClosed) diagnostics.set(document.uri, found);
  };
  const schedule = (document: vscode.TextDocument): void => {
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      void refresh(document);
    }, 400));
  };
  const refreshAll = (): void => vscode.workspace.textDocuments.forEach(schedule);
  refreshAll();

  return vscode.Disposable.from(
    index,
    diagnostics,
    vscode.languages.registerCompletionItemProvider(selector, completion, '.'),
    vscode.languages.registerHoverProvider(selector, hover),
    vscode.languages.registerDefinitionProvider(selector, definition),
    vscode.workspace.onDidOpenTextDocument(schedule),
    vscode.workspace.onDidChangeTextDocument((e) => schedule(e.document)),
    vscode.workspace.onDidCloseTextDocument((d) => diagnostics.delete(d.uri)),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('hanasql.analyze') || e.affectsConfiguration('hanasql.xsjs')) refreshAll();
    }),
    index.onDidChange(refreshAll),
    { dispose: () => timers.forEach((t) => clearTimeout(t)) }
  );
}
