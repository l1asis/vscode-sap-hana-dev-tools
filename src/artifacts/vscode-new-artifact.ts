/**
 * The New Artifact commands (docs/specs/artifacts/artifact-templates.md §1, §4): the folder, the kind and the name of
 * a new artifact, and the file with its skeleton.
 */
import { EOL } from 'node:os';
import * as vscode from 'vscode';
import { leavesOutSuffix } from '../analyzer/hdi-config';
import { targetPlatformsWith } from '../analyzer/platform-tracker';
import { SchemaIndex } from '../analyzer/schema-index';
import { packageRoots, type WorkspaceSchemaIndex } from '../sql/vscode-schema-index';
import {
  artifactFileName,
  artifactSnippet,
  hdiNamespaceOf,
  isClassic,
  nameProblem,
  objectNameOf,
  readFolderContext,
  snippetText,
  templateGroups,
  type FolderContext,
} from './naming';
import type { ArtifactFile, ArtifactTemplate } from './templates';

export const NEW_ARTIFACT_COMMAND = 'hanasql.newArtifact';
/** The same command under the title of the Explorer menu. */
export const NEW_ARTIFACT_HERE_COMMAND = 'hanasql.newArtifactHere';

const TITLE = 'New SAP HANA Artifact';

/** The target folder: `folders` lead to it from `top`, the workspace folder. */
interface Target {
  readonly uri: vscode.Uri;
  readonly top: vscode.Uri;
  readonly folders: readonly string[];
}

const exists = async (uri: vscode.Uri): Promise<boolean> => {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
};

/** The text of a file as its open editor has it, or as saved; `undefined` without the file. */
async function readText(uri: vscode.Uri): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  if (open) return open.getText();
  try {
    return new TextDecoder('utf-8').decode(await vscode.workspace.fs.readFile(uri));
  } catch {
    return undefined;
  }
}

/** The path of `uri` for a message. */
const shown = (uri: vscode.Uri): string => vscode.workspace.asRelativePath(uri);

const parentOf = (uri: vscode.Uri): vscode.Uri => vscode.Uri.joinPath(uri, '..');

// ---- the steps (§1, §4) -------------------------------------------------------------------------------------------

/** The folder for a command that names none: that of the active editor, a workspace folder, or another one. */
async function pickFolder(): Promise<vscode.Uri | undefined> {
  const browse = async (): Promise<vscode.Uri | undefined> =>
    (await vscode.window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, title: TITLE, openLabel: 'Create Here' }))?.[0];
  const active = vscode.window.activeTextEditor?.document.uri;
  const folders = [
    ...(active && vscode.workspace.getWorkspaceFolder(active) ? [parentOf(active)] : []),
    ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
  ].filter((uri, i, all) => all.findIndex((other) => other.toString() === uri.toString()) === i);
  if (folders.length === 0) return browse();
  const items: (vscode.QuickPickItem & { uri?: vscode.Uri })[] = [
    ...folders.map((uri, i) => {
      const root = vscode.workspace.getWorkspaceFolder(uri);
      const isRoot = root?.uri.toString() === uri.toString();
      return { label: isRoot ? root!.name : shown(uri), description: i === 0 && !isRoot ? 'folder of the active file' : '', uri };
    }),
    { label: 'Other Folder…' },
  ];
  const picked = await vscode.window.showQuickPick(items, { title: TITLE, placeHolder: 'The folder of the new file' });
  return picked && (picked.uri ?? browse());
}

/** The folder of a resource of the Explorer: itself, or the folder of a file. */
async function folderOf(resource: vscode.Uri): Promise<vscode.Uri> {
  const { type } = await vscode.workspace.fs.stat(resource);
  return type & vscode.FileType.Directory ? resource : parentOf(resource);
}

function targetOf(uri: vscode.Uri): Target {
  const top = vscode.workspace.getWorkspaceFolder(uri)?.uri ?? uri.with({ path: '/' });
  const segments = (u: vscode.Uri): string[] => u.path.split('/').filter(Boolean);
  return { uri, top, folders: segments(uri).slice(segments(top).length) };
}

const platformLabel = (t: ArtifactTemplate): string =>
  isClassic(t) ? 'XS Classic' : t.platforms.includes('cloud') ? 'HDI, SAP HANA Cloud' : 'HDI';

async function pickTemplate(context: FolderContext): Promise<ArtifactTemplate | undefined> {
  const items: (vscode.QuickPickItem & { template?: ArtifactTemplate })[] = [];
  for (const group of templateGroups(await targetPlatformsWith(context.platforms), context.platforms)) {
    items.push({
      label: group.ofFolder ? group.category : `${group.category} (other platform)`,
      kind: vscode.QuickPickItemKind.Separator,
    });
    for (const template of group.templates) {
      const files = [template.file, template.companion].flatMap((f) => (f ? [`.${f.suffix}`] : []));
      items.push({ label: template.label, description: `${files.join(', ')} · ${platformLabel(template)}`, template });
    }
  }
  const picked = await vscode.window.showQuickPick(items, { title: TITLE, placeHolder: 'The kind of artifact', matchOnDescription: true });
  return picked?.template;
}

/** The namespace of the target folder for `template`; `undefined` when its `.hdinamespace` cannot be read (§3.2). */
async function namespaceOf(
  template: ArtifactTemplate,
  target: Target,
  context: FolderContext,
  activeIndex: () => WorkspaceSchemaIndex | undefined
): Promise<string | undefined> {
  if (!isClassic(template)) return hdiNamespaceOf(context);
  const root = vscode.workspace.getWorkspaceFolder(target.uri);
  // the folders above a file outside the workspace say nothing about its package
  if (!root) return '';
  const host = activeIndex();
  if (!host) return new SchemaIndex(packageRoots()).packageOfFolder(root.uri.toString(), target.folders);
  await host.whenBuilt();
  return host.index.packageOfFolder(root.uri.toString(), target.folders);
}

async function askName(template: ArtifactTemplate, target: Target, namespace: string | undefined): Promise<string | undefined> {
  const named = template.naming === 'object' || template.naming === 'cds';
  const where = shown(target.uri);
  const typed = await vscode.window.showInputBox({
    title: `${TITLE}: ${template.label}`,
    prompt: named && namespace ? `The name of the object. Its namespace is ${namespace}, its folder ${where}.` : `The name of the new file in ${where}.`,
    placeHolder: template.snippet?.name || undefined,
    validateInput: async (value) => {
      const name = objectNameOf(template, value);
      const problem = nameProblem(template, name, namespace);
      if (problem) return problem;
      const file = artifactFileName(template, template.file, name);
      return (await exists(vscode.Uri.joinPath(target.uri, file))) ? `${file} exists already.` : undefined;
    },
  });
  return typed === undefined ? undefined : objectNameOf(template, typed);
}

// ---- the files (§4) -----------------------------------------------------------------------------------------------

/** Creates the files of `template`, and opens the first with the cursor on its first tab stop. */
async function createFiles(template: ArtifactTemplate, folder: vscode.Uri, name: string, namespace: string): Promise<vscode.Uri[] | undefined> {
  const eol = vscode.workspace.getConfiguration('files', folder).get<string>('eol');
  const lineEnd = eol === '\n' || eol === '\r\n' ? eol : EOL;
  const uriOf = (file: ArtifactFile): vscode.Uri => vscode.Uri.joinPath(folder, artifactFileName(template, file, name));
  const main = uriOf(template.file);
  const files = [template.file];
  // a companion that is there already is the one the new file is for
  if (template.companion && !(await exists(uriOf(template.companion)))) files.unshift(template.companion);

  const edit = new vscode.WorkspaceEdit();
  for (const file of files) {
    const text = snippetText(artifactSnippet(template, file, name, namespace)).replace(/\n/g, lineEnd);
    edit.createFile(uriOf(file), { contents: new TextEncoder().encode(text) });
  }
  if (!(await vscode.workspace.applyEdit(edit))) {
    void vscode.window.showErrorMessage(`SAP HANA: ${shown(main)} could not be created.`);
    return undefined;
  }

  const document = await vscode.workspace.openTextDocument(main);
  const editor = await vscode.window.showTextDocument(document, { preview: false });
  const snippet = artifactSnippet(template, template.file, name, namespace);
  // the same text again, for the tab stops
  if (snippetText(snippet) !== snippet) {
    const all = new vscode.Range(new vscode.Position(0, 0), document.lineAt(document.lineCount - 1).range.end);
    await editor.insertSnippet(new vscode.SnippetString(snippet), all);
    await document.save();
  }
  return files.map(uriOf);
}

/** Says which suffixes of the new files the nearest `.hdiconfig` leaves out (§4). */
function warnUnmapped(template: ArtifactTemplate, target: Target, context: FolderContext, files: readonly vscode.Uri[]): void {
  const config = context.hdiConfig;
  if (isClassic(template) || !config) return;
  const missing = files.map((f) => f.path.slice(f.path.lastIndexOf('.') + 1)).filter((suffix) => leavesOutSuffix(config.text, suffix));
  if (missing.length === 0) return;
  const path = shown(vscode.Uri.joinPath(target.top, ...config.folders, '.hdiconfig'));
  const suffixes = missing.map((s) => `.${s}`).join(' and ');
  void vscode.window.showWarningMessage(`SAP HANA: ${path} has no build plug-in for ${suffixes}, so HDI cannot deploy the new file.`);
}

/** From the Explorer: `resource` is the folder or the file. From the palette and New File…: no URI. */
async function newArtifact(resource: unknown, activeIndex: () => WorkspaceSchemaIndex | undefined): Promise<void> {
  const uri = resource instanceof vscode.Uri ? await folderOf(resource) : await pickFolder();
  if (!uri) return;
  const target = targetOf(uri);
  const context = await readFolderContext(target.folders, (folders, name) => readText(vscode.Uri.joinPath(target.top, ...folders, name)));
  const template = await pickTemplate(context);
  if (!template) return;

  const namespace = await namespaceOf(template, target, context, activeIndex);
  let name = '';
  if (template.naming === 'fixed') {
    const file = vscode.Uri.joinPath(uri, artifactFileName(template, template.file, ''));
    if (await exists(file)) {
      void vscode.window.showErrorMessage(`SAP HANA: ${shown(file)} exists already.`);
      return;
    }
  } else {
    const typed = await askName(template, target, namespace);
    if (!typed) return;
    name = typed;
  }

  const files = await createFiles(template, uri, name, namespace ?? '');
  if (!files) return;
  if (namespace === undefined) {
    const path = shown(vscode.Uri.joinPath(target.top, ...context.hdiNamespace!.folders, '.hdinamespace'));
    void vscode.window.showWarningMessage(`SAP HANA: the namespace in ${path} could not be read, so the new file has none.`);
  }
  warnUnmapped(template, target, context, files);
}

/** The commands of §1. `activeIndex` gives the workspace schema index of the session. */
export function registerNewArtifact(activeIndex: () => WorkspaceSchemaIndex | undefined): vscode.Disposable[] {
  return [NEW_ARTIFACT_COMMAND, NEW_ARTIFACT_HERE_COMMAND].map((command) =>
    vscode.commands.registerCommand(command, (resource?: unknown) => newArtifact(resource, activeIndex))
  );
}
