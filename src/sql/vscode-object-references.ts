/**
 * VS Code side of Find All References and Rename for database objects and parameters
 * (docs/specs/diagnostics/sql-intellisense.md §8.10), and the edits of files renamed or moved in the Explorer: reads the
 * files that mention a name and turns offsets into locations and a `WorkspaceEdit`. What a name refers to is decided in
 * `object-references.ts`, and what it becomes after a move in `file-moves.ts`.
 */
import * as vscode from 'vscode';
import { baseNameOf, type IndexedObject, type SchemaIndex } from '../analyzer/schema-index';
import { DATA_FILE_LANGUAGE } from '../analyzer/tabledata-source';
import type { CodeFixSuggestion } from '../analyzer/types';
import { directoryReader, relativeTo } from '../analyzer/vscode-workspace';
import { decodeFileText, discoverFiles, type LanguageContribution } from '../analyzer/workspace-files';
import { createPositionMapper } from '../analyzer/workspace-summary';
import { COLUMN_MESSAGES, IMPORTER_LANGUAGES, UNREAD_COLUMN_LANGUAGES } from './column-references';
import { FILE_MOVE_MESSAGES, FileMoves, hasSomeOf, suffixOf, type FileMove } from './file-moves';
import { NO_INDEX } from './intellisense-core';
import { mentions, OBJECT_MESSAGES, ObjectReferences, type FileNaming, type ObjectTarget, type ReferenceTarget, type RenameEdit, type WorkspaceRenameResult } from './object-references';
import { OBJECT_SITE_LANGUAGES, type SiteFile } from './object-sites';
import { folderRules, isOwnDocument, locate, MAX_INDEX_FILES, type WorkspaceSchemaIndex } from './vscode-schema-index';

/** The languages that a column rename discovers: those it reads, and those whose files it names when they keep the old name. */
const COLUMN_LANGUAGES: readonly string[] = [...new Set([...OBJECT_SITE_LANGUAGES, ...UNREAD_COLUMN_LANGUAGES])];
/** The languages with entries that name a file (§8.10 file name). */
const FILE_ENTRY_LANGUAGES: readonly string[] = ['hdbrole', 'xsodata'];
/** How long after an edit was given the rename of its file is taken for its own, whatever the texts say (§8.10). */
export const OWN_RENAME_MS = 2000;
/** Files read at the same time. */
const READ_BATCH = 16;

export interface PreparedRename {
  readonly range: vscode.Range;
  readonly placeholder: string;
}

const siteFile = (uri: vscode.Uri, languageId: string, text: string): SiteFile => ({ file: uri.toString(), ...locate(uri), languageId, text });
export const openFile = (doc: vscode.TextDocument): SiteFile => siteFile(doc.uri, doc.languageId, doc.getText());

/** The file `uri` with the text of its editor when it is open; `undefined` when it can't be read. */
export async function siteFileOf(uri: vscode.Uri, languageId: string): Promise<SiteFile | undefined> {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  return doc ? openFile(doc) : readFile(uri, languageId);
}

async function readFile(uri: vscode.Uri, languageId: string): Promise<SiteFile | undefined> {
  try {
    const decoded = decodeFileText(await vscode.workspace.fs.readFile(uri));
    return 'text' in decoded ? siteFile(uri, languageId, decoded.text) : undefined;
  } catch {
    return undefined;
  }
}

/** The range of two offsets in `file`. */
export function rangeIn(file: SiteFile): (start: number, end: number) => vscode.Range {
  const at = createPositionMapper(file.text);
  const position = (offset: number): vscode.Position => {
    const { line, character } = at(offset);
    return new vscode.Position(line, character);
  };
  return (start, end) => new vscode.Range(position(start), position(end));
}

export class ObjectReferenceHost {
  /** The URI in lower case of each file that VS Code has seen -> the base name it had first (§8.10 letter case). */
  private readonly seen = new Map<string, string>();
  /** The last rename of a file that this gave as a part of an edit, with the files as they were before and their edits. */
  private ownRename:
    | { readonly from: string; readonly to: string; readonly edited: readonly { readonly file: SiteFile; readonly edits: readonly RenameEdit[] }[]; readonly given: number }
    | undefined;
  readonly disposables: readonly vscode.Disposable[];

  constructor(
    private readonly host: WorkspaceSchemaIndex,
    private readonly languages: readonly LanguageContribution[]
  ) {
    const see = (uris: readonly vscode.Uri[]): void => uris.forEach((uri) => this.see(uri));
    see(vscode.workspace.textDocuments.map((d) => d.uri));
    this.disposables = [
      vscode.workspace.onDidOpenTextDocument((doc) => this.see(doc.uri)),
      vscode.workspace.onDidCreateFiles((e) => see(e.files)),
      vscode.workspace.onDidDeleteFiles((e) => see(e.files)),
      vscode.workspace.onDidRenameFiles((e) => see(e.files.flatMap((f) => [f.oldUri, f.newUri]))),
    ];
  }

  private see(uri: vscode.Uri): void {
    const key = uri.toString().toLowerCase();
    if (isOwnDocument(uri) && !this.seen.has(key)) this.seen.set(key, baseNameOf(uri.path));
  }

  isEnabled(): boolean {
    return this.host.isEnabled();
  }

  /** The index as the open documents are now, once its build has ended. */
  async currentIndex(): Promise<SchemaIndex> {
    await this.host.whenBuilt();
    this.host.readOpenDocuments();
    return this.host.index;
  }

  /** The references of the index as the open documents are now. */
  private async reader(): Promise<ObjectReferences> {
    return new ObjectReferences(await this.currentIndex());
  }

  /**
   * The files that mention one of `names`, with the text of the editor for an open document, and the files `always`.
   * `undefined` when cancelled. `complete`: `false` when the file limit left files out. `languages`: those of the files.
   * `also`: the files of its languages that mention one of its names, too.
   */
  async filesWith(
    names: readonly string[],
    always: readonly string[],
    token: vscode.CancellationToken | undefined,
    languages: readonly string[] = OBJECT_SITE_LANGUAGES,
    also?: { readonly names: readonly string[]; readonly languages: readonly string[] }
  ): Promise<{ files: SiteFile[]; complete: boolean } | undefined> {
    const found = new Map<string, SiteFile>();
    const read = new Set(languages);
    for (const doc of vscode.workspace.textDocuments) if (read.has(doc.languageId) && isOwnDocument(doc.uri)) found.set(doc.uri.toString(), openFile(doc));
    const onDisk = new Set<string>();
    const closed: { readonly uri: vscode.Uri; readonly languageId: string }[] = [];
    let complete = true;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const discovery = await discoverFiles(directoryReader(folder), {
        ...folderRules(folder, this.languages, languages),
        maxFiles: MAX_INDEX_FILES - closed.length,
        isCancelled: () => token?.isCancellationRequested === true,
      });
      for (const { path, languageId } of discovery.files) {
        const uri = vscode.Uri.joinPath(folder.uri, ...path.split('/'));
        onDisk.add(uri.toString());
        if (!found.has(uri.toString())) closed.push({ uri, languageId });
      }
      if (discovery.limitReached) {
        complete = false;
        break;
      }
    }
    for (const doc of vscode.workspace.textDocuments) {
      const key = doc.uri.toString();
      // an edit would write a deleted file again
      if (found.has(key) && !onDisk.has(key) && !doc.isUntitled && !doc.isDirty && doc.uri.scheme !== 'vscode-notebook-cell' && !(await exists(doc.uri))) found.delete(key);
    }
    const files: SiteFile[] = [];
    const add = (read: Iterable<SiteFile | undefined>): void => {
      for (const f of read) {
        if (f && (always.includes(f.file) || mentions(f.text, names) || (also?.languages.includes(f.languageId) && mentions(f.text, also.names)))) files.push(f);
      }
    };
    add(found.values());
    for (let i = 0; i < closed.length; i += READ_BATCH) {
      if (token?.isCancellationRequested) return undefined;
      const batch = await Promise.all(closed.slice(i, i + READ_BATCH).map(({ uri, languageId }) => readFile(uri, languageId)));
      add(batch);
    }
    if (token?.isCancellationRequested) return undefined;
    return { files: files.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)), complete };
  }

  private async filesOf(references: ObjectReferences, target: ReferenceTarget, languageId: string, token: vscode.CancellationToken | undefined, typed?: string): ReturnType<ObjectReferenceHost['filesWith']> {
    const names = references.namesOf(target, typed);
    if (target.type === 'nodeColumn') {
      // no other file reads a column of a node
      const file = await siteFileOf(vscode.Uri.parse(target.file), languageId);
      return token?.isCancellationRequested ? undefined : { files: file ? [file] : [], complete: true };
    }
    if (target.type !== 'column') return this.filesWith(names, references.filesOf(target), token);
    // the imports and services of the column's object, and the data files that they fill it from (§8.10 columns)
    const read = await this.filesWith(names, references.filesOf(target), token, COLUMN_LANGUAGES, { names: references.columns.importerNames(target), languages: IMPORTER_LANGUAGES });
    if (!read) return undefined;
    const known = new Set(read.files.map((f) => f.file));
    const data = references.columns.dataFilesOf(target, read.files).filter((key) => !known.has(key));
    const files = await Promise.all(data.map((key) => siteFileOf(vscode.Uri.parse(key), DATA_FILE_LANGUAGE)));
    if (token?.isCancellationRequested) return undefined;
    // an open data file has the language of its editor
    return { ...read, files: [...read.files, ...files.flatMap((f) => (f ? [{ ...f, languageId: DATA_FILE_LANGUAGE }] : []))] };
  }

  /** The range and text of the name under the cursor, why it can't be renamed, or `null` when it names nothing. */
  async prepare(document: vscode.TextDocument, position: vscode.Position): Promise<PreparedRename | { readonly error: string } | null> {
    const references = await this.reader();
    const target = references.targetAt(openFile(document), document.offsetAt(position));
    if (!target || 'error' in target) return target;
    const refusal = references.refusal(target);
    if (refusal !== undefined) return { error: refusal };
    const { start, end } = target.range;
    return { range: new vscode.Range(document.positionAt(start), document.positionAt(end)), placeholder: target.placeholder };
  }

  /** Why the name under the cursor can't be renamed where {@link prepare} finds nothing, also while the index is off. */
  async refusal(document: vscode.TextDocument, position: vscode.Position): Promise<string> {
    const indexed = this.isEnabled();
    const references = indexed ? await this.reader() : new ObjectReferences(NO_INDEX);
    return references.refusalAt(openFile(document), document.offsetAt(position), indexed);
  }

  async references(document: vscode.TextDocument, position: vscode.Position, includeDeclaration: boolean, token: vscode.CancellationToken): Promise<vscode.Location[] | undefined> {
    const references = await this.reader();
    const target = references.targetAt(openFile(document), document.offsetAt(position));
    if (!target || 'error' in target) return undefined;
    const read = await this.filesOf(references, target, document.languageId, token);
    if (!read) return undefined;
    const ranges = new Map(read.files.map((f) => [f.file, rangeIn(f)]));
    return references
      .references(target, read.files, includeDeclaration)
      .map(({ file, start, end }) => new vscode.Location(vscode.Uri.parse(file), ranges.get(file)!(start, end)));
  }

  /** The edits of a rename to the text `typed`; `undefined` when cancelled or on no name. */
  async rename(document: vscode.TextDocument, position: vscode.Position, typed: string, token: vscode.CancellationToken): Promise<vscode.WorkspaceEdit | { readonly error: string } | undefined> {
    const references = await this.reader();
    const target = references.targetAt(openFile(document), document.offsetAt(position));
    if (!target || 'error' in target) return target ?? undefined;
    const read = await this.filesOf(references, target, document.languageId, token, typed);
    if (!read) return undefined;
    const naming = target.type === 'object' ? await this.namingOf(target.objects[0]) : undefined;
    // the files of a column that the rename does not read (§8.10 columns, not read)
    const warnings: string[] = [];
    if (target.type === 'column') {
      const unread = references.columns.unread(target, read.files);
      if (unread.length > 0) warnings.push(COLUMN_MESSAGES.unread(target.column, unread));
      const property = references.columns.propertyNote(target, read.files, typed);
      if (property !== undefined) warnings.push(property);
    }
    if (target.type === 'object') warnings.push(...flowgraphWarnings(references, target, read.files));
    return this.toEdit(references.rename(target, read.files, typed, naming), read.files, read.complete, warnings);
  }

  /** The names that VS Code gives the file of an object (§8.10 letter case of a file name). */
  private async namingOf({ file, path }: IndexedObject): Promise<FileNaming> {
    const uri = vscode.Uri.parse(file);
    if (!(await ignoresCase(uri))) return (base) => base;
    const now = baseNameOf(path);
    return (base) => (base.toLowerCase() === now.toLowerCase() ? now : (this.seen.get(renamedUri(uri, base).toString().toLowerCase()) ?? base));
  }

  /**
   * The edits of a QuickFix that renames the object of the file or the file itself (naming-rules.md), in all files;
   * `undefined` when the index does not hold the object.
   */
  async fix(document: vscode.TextDocument, at: number, fix: CodeFixSuggestion, token: vscode.CancellationToken): Promise<vscode.WorkspaceEdit | { readonly error: string } | undefined> {
    const references = await this.reader();
    const target = references.targetAt(openFile(document), at);
    if (!target || 'error' in target || target.type !== 'object') return undefined;
    const [object] = target.objects;
    const base = fix.rename?.toBaseName;
    if (base !== undefined) {
      const given = (await this.namingOf(object))(base);
      if (given !== base) return { error: OBJECT_MESSAGES.fileCase(base, given, object.path) };
      const name = baseNameOf(object.path);
      const read = await this.filesWith([name], [], token);
      const files = [{ file: object.file, path: object.path, base }];
      return read && this.toEdit({ edits: references.fileReferences(files, read.files), files }, read.files, read.complete);
    }
    if (fix.renameObject === undefined) return undefined;
    const read = await this.filesOf(references, target, document.languageId, token);
    return read && this.toEdit(references.renameObject(object, read.files, { name: fix.renameObject }, await this.namingOf(object)), read.files, read.complete, flowgraphWarnings(references, target, read.files));
  }

  // ---- files renamed or moved in the Explorer ------------------------------------------------------------------------

  /**
   * The edits of the references to the files and folders that are about to be renamed or moved (§8.10 files renamed or
   * moved in VS Code), or `undefined` without any.
   */
  async moveEdits(files: readonly { readonly oldUri: vscode.Uri; readonly newUri: vscode.Uri }[], token: vscode.CancellationToken): Promise<vscode.WorkspaceEdit | undefined> {
    const found: FileMove[] = [];
    for (const { oldUri, newUri } of files) if (!(await this.isOwnRename(oldUri, newUri))) found.push(...(await this.movesOf(oldUri, newUri, token)));
    if (found.length === 0 || token.isCancellationRequested) return undefined;
    const index = await this.currentIndex();
    if (token.isCancellationRequested) return undefined;
    const moves = new FileMoves(index, new ObjectReferences(index), found);
    const { names, files: always, objects } = moves.search;
    const read = await this.filesWith(names, always, token, objects ? OBJECT_SITE_LANGUAGES : FILE_ENTRY_LANGUAGES);
    if (!read) return undefined;
    const { edits, kept } = moves.edits(read.files);
    if (kept.length > 0) void vscode.window.showWarningMessage(FILE_MOVE_MESSAGES.kept(kept));
    const note = moves.flowgraphNote(read.files);
    if (note !== undefined) void vscode.window.showWarningMessage(note);
    if (edits.length === 0) return undefined;
    const edit = await this.toEdit({ edits, files: [] }, read.files, read.complete);
    return 'error' in edit ? undefined : edit;
  }

  /**
   * Whether an edit of {@link toEdit} renames the file. Its text edits are made by then, also after a long preview; an
   * edit that comes from the command of the rename provider is applied at once, but renames the file first.
   */
  private async isOwnRename(from: vscode.Uri, to: vscode.Uri): Promise<boolean> {
    const own = this.ownRename;
    if (!own || own.from !== from.toString().toLowerCase() || own.to !== to.toString().toLowerCase()) return false;
    this.ownRename = undefined;
    if (own.edited.length === 0 || Date.now() - own.given < OWN_RENAME_MS) return true;
    for (const { file, edits } of own.edited) {
      const now = await siteFileOf(vscode.Uri.parse(file.file), file.languageId);
      if (now && hasSomeOf(file.text, edits, now.text)) return true;
    }
    // the edit was not applied, and the user renames the file, maybe after other changes
    return false;
  }

  /** The files that the rename of the file or folder `from` to `to` moves within the workspace, as discovery finds them. */
  private async movesOf(from: vscode.Uri, to: vscode.Uri, token: vscode.CancellationToken): Promise<FileMove[]> {
    const folder = vscode.workspace.getWorkspaceFolder(from);
    const start = folder && relativeTo(folder, from);
    const target = vscode.workspace.getWorkspaceFolder(to);
    const end = target && relativeTo(target, to);
    if (!folder || !start || !target || !end || !this.host.covers(from) || !this.host.covers(to)) return [];
    const known = this.languages.map((l) => l.id);
    const rules = folderRules(folder, this.languages, known);
    const { languageOf, exclude } = folderRules(target, this.languages, known);
    let paths = [start];
    try {
      if ((await vscode.workspace.fs.stat(from)).type & vscode.FileType.Directory) {
        const discovery = await discoverFiles(directoryReader(folder), { ...rules, maxFiles: MAX_INDEX_FILES, start, isCancelled: () => token.isCancellationRequested });
        paths = discovery.files.map((f) => f.path);
      } else if (rules.languageOf(start) === undefined) return [];
    } catch {
      return [];
    }
    return paths.flatMap((path) => {
      const moved = `${end}${path.slice(start.length)}`;
      const parents = moved.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'));
      if (languageOf(moved) === undefined && (!suffixOf(moved) || suffixOf(moved) !== suffixOf(path))) return [];
      if (exclude.excludesFile(moved, new Set()) || parents.some((p) => exclude.excludesFolder(p))) return [];
      const place = (of: vscode.WorkspaceFolder, at: string): { file: string; root: string; path: string } => ({
        file: vscode.Uri.joinPath(of.uri, ...at.split('/')).toString(),
        root: of.uri.toString(),
        path: at,
      });
      return [{ ...place(folder, path), to: place(target, moved) }];
    });
  }

  /** `warnings`: shown when the rename changes something. */
  private async toEdit(result: WorkspaceRenameResult, files: readonly SiteFile[], complete: boolean, warnings: readonly string[] = []): Promise<vscode.WorkspaceEdit | { readonly error: string }> {
    if ('error' in result) return result;
    const edit = new vscode.WorkspaceEdit();
    const ranges = new Map(files.map((f) => [f.file, rangeIn(f)]));
    for (const { file, start, end, newText, confirmation } of result.edits) {
      const uri = vscode.Uri.parse(file);
      const range = ranges.get(file)!(start, end);
      if (confirmation !== undefined) edit.replace(uri, range, newText, { needsConfirmation: true, label: confirmation });
      else edit.replace(uri, range, newText);
    }
    for (const { file, base } of result.files) {
      const uri = vscode.Uri.parse(file);
      const target = renamedUri(uri, base);
      if (await exists(target)) return { error: OBJECT_MESSAGES.fileExists(fileNameOf(target)) };
      // VS Code keeps the new name also when the rename is not applied
      this.see(uri);
      this.see(target);
      edit.renameFile(uri, target, { overwrite: false });
      const edited = files.map((f) => ({ file: f, edits: result.edits.filter((e) => e.file === f.file) })).filter(({ edits }) => edits.length > 0);
      this.ownRename = { from: uri.toString().toLowerCase(), to: target.toString().toLowerCase(), edited, given: Date.now() };
    }
    if (!complete) {
      void vscode.window.showWarningMessage(`The rename read only the first ${MAX_INDEX_FILES} files of the workspace. References in other files keep the old name.`);
    }
    if (result.edits.length + result.files.length > 0) for (const warning of warnings) void vscode.window.showWarningMessage(warning);
    return edit;
  }
}

/** The notification of the flowgraphs that keep the old name of `target`. */
function flowgraphWarnings(references: ObjectReferences, target: ObjectTarget, files: readonly SiteFile[]): string[] {
  const note = references.flowgraphNote(target.objects.map((object) => ({ object })), files);
  return note === undefined ? [] : [note];
}

const fileNameOf = (uri: vscode.Uri): string => uri.path.split('/').pop()!;

/** `uri` with the base name `base`; the suffix stays. */
const renamedUri = (uri: vscode.Uri, base: string): vscode.Uri => vscode.Uri.joinPath(uri, '..', `${base}${/\.[^.]*$/.exec(fileNameOf(uri))?.[0] ?? ''}`);

/** Whether the file `uri` is also found by its name in other letter case. */
async function ignoresCase(uri: vscode.Uri): Promise<boolean> {
  const name = fileNameOf(uri);
  const other = name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase();
  if (other === name || !(await exists(vscode.Uri.joinPath(uri, '..', other)))) return false;
  try {
    // not a second file
    return !(await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(uri, '..'))).some(([entry]) => entry === other);
  } catch {
    return false;
  }
}

async function exists(uri: vscode.Uri): Promise<boolean> {
  try {
    await vscode.workspace.fs.stat(uri);
    return true;
  } catch {
    return false;
  }
}
