/**
 * Find All References and Rename for the database objects of the workspace schema index and for the parameters of
 * routines `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. The caller reads the files that mention a name (`mentions`); this decides
 * what each name in them refers to, and gives offsets, edits and messages. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10.
 */
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import { INVALID_FILE_NAME } from '../analyzer/object-name';
import {
  baseNameOf,
  CALCULATION_VIEW_LANGUAGES,
  type IndexedMember,
  type IndexedVariable,
  folderIsPackage,
  fullNameOf,
  isRepositoryView,
  MODELED_VIEWS,
  normalizeNamePart,
  REPOSITORY_SCHEMA,
  SCRIPT_LANGUAGE,
  splitFullName,
  type IndexedObject,
  type ObjectReference,
  type SchemaIndex,
} from '../analyzer/schema-index';
import {
  findSqlScriptReferences,
  parseNewName,
  RENAME_MESSAGES,
  renameSqlScriptSymbol,
  sqlScriptLibraryVariableAt,
  sqlScriptParameterAt,
  sqlScriptSymbolsOf,
} from '../analyzer/sqlscript-rename';
import { isKeyValueArtifact } from '../formatter/detect';
import { COLUMN_MESSAGES, ColumnReferences, type ColumnTarget, type NodeColumnTarget } from './column-references';
import { classicColumnTokens, consumerColumnRanges, modeledColumnRanges } from './column-sites';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import {
  readObjectSites,
  unreadFlowgraphValues,
  type FileSite,
  type MemberSite,
  type NewName,
  type ObjectSite,
  type ObjectSites,
  type SiteDoubt,
  type SiteEdit,
  type SiteFile,
  type SiteRange,
  sqlNameAt,
  type WrittenName,
  XSJS_LANGUAGES,
} from './object-sites';
import { flowgraphMessage, wholeWord } from './unread';
import { workspaceTargetAt } from './workspace-intellisense';

export const OBJECT_MESSAGES = {
  unknown: (name: string): string => `No file of the workspace defines '${name}'.`,
  several: (name: string, paths: readonly string[]): string => `'${name}' may be one of several objects: ${paths.join(', ')}. Rename it where it is defined.`,
  modeledView: (label: string): string => `${label[0].toUpperCase()}${label.slice(1)}s can't be renamed yet.`,
  viewName: (name: string): string => `'${name}' can't name a calculation view: only letters, digits, '_', '-' and spaces are allowed.`,
  contains: (name: string, text: string): string => `'${name}' can't contain '${text}'.`,
  empty: 'The new name is empty.',
  exists: (name: string, path: string): string => `'${name}' is already defined in ${path}.`,
  fileName: (name: string, path: string): string => `'${name}' can't be a file name, and ${path} is named after the object.`,
  fileExists: (name: string): string => `'${name}' already exists.`,
  fileCase: (name: string, kept: string, path: string): string => `The file system doesn't tell '${name}' from '${kept}', and ${path} is named after the object.`,
  misread: (name: string, line: number, path: string): string => `'${name}' would change how line ${line} of ${path} is read.`,
  member: (name: string): string => `The library already has a member '${name}'.`,
} as const;

/** Why an edit needs confirmation in the Refactor Preview. */
export const LABELS = {
  several: 'Another object of the workspace has this name',
  copy: (name: string): string => `This script creates its own '${name}'`,
  dynamic: 'Dynamic SQL string',
  grantor: 'The schema comes from the grantor service',
  flowgraph: 'The form of a procedure name in a flowgraph is not certain',
  position: 'May be another element with the same name',
  package: 'The package of the new folder is not certain',
} as const;

/** An object that gets another name. */
export interface RenamedObject {
  readonly object: IndexedObject;
  /** When only the package changes: whether a text has the old one. */
  readonly hasOldPackage?: (text: string) => boolean;
}

/** Objects of one name: one object, or those that a name in the file under the cursor may stand for. */
export interface ObjectTarget {
  readonly type: 'object';
  readonly objects: readonly IndexedObject[];
  /** The name under the cursor, without its namespace, contexts and quotes. */
  readonly range: SiteRange;
  readonly placeholder: string;
  /** What is typed for the name is the name as it stands (§8.10 new name). */
  readonly exact: boolean;
}

/** A parameter of a routine of the index, or of the member `member` of a library. */
export interface ParameterTarget {
  readonly type: 'parameter';
  readonly object: IndexedObject;
  readonly member?: string;
  /** Normalized. */
  readonly name: string;
  readonly range: SiteRange;
  readonly placeholder: string;
}

/** A procedure, function or variable of a library (§8.10 library members). */
export interface MemberTarget {
  readonly type: 'member';
  /** The library. */
  readonly object: IndexedObject;
  /** Normalized. */
  readonly name: string;
  readonly variable: boolean;
  readonly range: SiteRange;
  readonly placeholder: string;
}

export type ReferenceTarget = ObjectTarget | ParameterTarget | MemberTarget | ColumnTarget | NodeColumnTarget;

export interface ReferenceLocation extends SiteRange {
  readonly file: string;
}

export interface RenameEdit extends ReferenceLocation {
  readonly newText: string;
  /** The annotation label of an edit that needs confirmation. */
  readonly confirmation?: string;
}

/** The file `file` gets the base name `base`; it keeps its folder and suffix. */
export interface FileRename {
  readonly file: string;
  readonly path: string;
  readonly base: string;
}

/** The base name that a file gets when it is renamed to `base`: another one when only the letter case differs (§8.10). */
export type FileNaming = (base: string) => string;

export interface WorkspaceRename {
  readonly edits: readonly RenameEdit[];
  readonly files: readonly FileRename[];
}

export type WorkspaceRenameResult = WorkspaceRename | { readonly error: string };

/** How a name refers to an object: as the only one, as one of several, or as the copy of a script. */
export type Verdict = 'definite' | 'several' | 'copy';

export const isScript = (o: IndexedObject): boolean => o.language === SCRIPT_LANGUAGE;
/** What keeps an object apart from the others: its file, schema, namespace and name. */
export const keyOf = (o: IndexedObject): string => JSON.stringify([o.file, o.schema, o.namespace, o.name]);
const covers = (r: SiteRange, offset: number): boolean => offset >= r.start && offset <= r.end;

/** The part of the name of `o` that a rename changes: for a CDS object the last step. */
const baseOf = (o: IndexedObject): string => (CDS_LANGUAGES.has(o.language) ? o.name.slice(o.name.lastIndexOf('.') + 1) : o.name);

/** The characters of the name of a calculation view that is not of the repository (§8.10 new name). */
export const VIEW_NAME = /^[\p{L}\p{N}_ -]+$/u;

/** How many characters of the name `written` in the definition of `o` a rename changes. */
export const definedLength = (o: IndexedObject, written: WrittenName): number => (isRepositoryView(o) ? written.length : baseOf(o).length);

/** A site, or the part of it that names the view which creates the object (§8.10 calculation views). */
export interface NamedSite {
  readonly ref: ObjectReference;
  readonly written: WrittenName;
  /** What follows the name of the view: `/REGION/hier/REGION`; `''` for any other site. */
  readonly rest: string;
}

/** `written` without its last characters `rest`: a new name goes in front of them. */
function headOf(written: WrittenName, rest: string): WrittenName {
  const start = written.part(rest.length).start;
  return {
    start: written.start,
    end: start,
    exact: written.exact,
    length: written.length - rest.length,
    part: (length) => ({ start: written.part(length + rest.length).start, end: start }),
    edit: (length, next) => written.edit(length + rest.length, { name: next.name + rest }),
  };
}

/** Whether the entry `f` names the file at `path` (§8.10 file name). */
export function namesFile(f: FileSite, path: string): boolean {
  const base = baseNameOf(path);
  return f.base === base && path.slice(path.lastIndexOf('/') + 1 + base.length) === f.suffix && folderIsPackage(f.package, path);
}

/** The member or variable `name` of the library `library`. */
function memberOf(library: IndexedObject, name: string): IndexedMember | IndexedVariable | undefined {
  return library.members?.find((m) => m.name === name) ?? library.variables?.find((v) => v.name === name);
}

/** The objects without a second one of the same file and name: a script may create an object again. */
function distinct(objects: readonly IndexedObject[]): IndexedObject[] {
  return [...new Map(objects.map((o) => [keyOf(o), o])).values()];
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/** `true` when `text` holds one of `names` in any letter case: only then can it refer to an object of the name. */
export function mentions(text: string, names: Iterable<string>): boolean {
  const lower = text.toLowerCase();
  // a name with a character that some place escapes is looked up by what stands before it
  for (const name of names) if (lower.includes(/^[^"'\\&<]*/.exec(name.toLowerCase())![0])) return true;
  return false;
}

/** The new name of an object as typed (§8.10), or why it is refused. `exact`: the name under the cursor stands for itself. */
function parseObjectName(typed: string, exact: boolean, cds: boolean): NewName | { readonly error: string } {
  const quoted = /^"((?:[^"]|"")+)"$/.exec(typed);
  const parsed = quoted ? { name: quoted[1].replace(/""/g, '"') } : exact ? { name: typed } : parseNewName(typed);
  if (!parsed) return { error: RENAME_MESSAGES.invalid(typed) };
  if (!parsed.name.trim()) return { error: OBJECT_MESSAGES.empty };
  const without = ['::', ...(cds ? ['.'] : [])].find((s) => parsed.name.includes(s));
  if (without !== undefined) return { error: OBJECT_MESSAGES.contains(parsed.name, without) };
  // written only where the name under the cursor is undelimited SQL
  return quoted || exact ? { name: parsed.name } : parsed;
}

export class ObjectReferences {
  private readonly read = new Map<string, ObjectSites>();
  /** The columns of the objects (§8.10 columns). */
  readonly columns: ColumnReferences;

  constructor(private readonly index: SchemaIndex) {
    this.columns = new ColumnReferences(index, this, keyOf);
  }

  /** The names of database objects in `file`, read once. */
  sitesOf(file: SiteFile): ObjectSites {
    let sites = this.read.get(file.file);
    if (!sites) this.read.set(file.file, (sites = readObjectSites(file)));
    return sites;
  }

  // ---- what a name refers to -----------------------------------------------------------------------------------------

  /** The objects that `ref` in `file` stands for: those of the file itself come first. */
  objectsOf(ref: ObjectReference, file: string): IndexedObject[] {
    const own = this.index.matches(ref).filter((o) => o.file === file);
    return distinct(own.length > 0 ? own : this.index.lookup(ref));
  }

  /** The objects of the file that the entry `f` names. */
  objectsOfFile(f: FileSite): IndexedObject[] {
    return distinct(this.index.objects().filter((o) => namesFile(f, o.path)));
  }

  /** Whether `ref` in `file` is one of the objects `keys` (by {@link keyOf}). `follow`: also through synonyms. */
  verdict(ref: ObjectReference, file: string, keys: ReadonlySet<string>, follow = false): Verdict | undefined {
    const all = this.index.matches(ref);
    const hits = (o: IndexedObject): boolean => keys.has(keyOf(follow ? this.index.follow(o).object : o));
    if (!all.some(hits)) return undefined;
    const own = all.filter((o) => o.file === file);
    if (own.length > 0) {
      if (own.every(hits)) return 'definite';
      if (own.some(hits)) return 'several';
      // a copy in a script, while the object is that of an artifact
      return own.every(isScript) && all.some((o) => hits(o) && !isScript(o)) ? 'copy' : undefined;
    }
    const artifacts = all.filter((o) => !isScript(o));
    const pool = artifacts.length > 0 ? artifacts : all;
    if (!pool.some(hits)) return undefined;
    return pool.every(hits) ? 'definite' : 'several';
  }

  /**
   * The object that `site` names. A modeled view creates further objects, whose names start with its own
   * (`<view>/<column>/hier/<column>`): a name of no other object that starts with a view and a `/` names that view.
   */
  named({ ref, written }: ObjectSite): NamedSite {
    const { name } = ref;
    const sep = name.lastIndexOf('::');
    // `<package>/<view>` in the schema of the repository
    const from = sep >= 0 ? sep + 2 : ref.schema === REPOSITORY_SCHEMA ? name.indexOf('/') + 1 : 0;
    const end = name.indexOf('/', from);
    if (end > from) {
      const view: ObjectReference = { ...ref, name: name.slice(0, end) };
      if (this.index.matches(ref).length === 0 && this.index.matches(view).some((o) => MODELED_VIEWS.has(o.language))) {
        const rest = name.slice(end);
        return { ref: view, written: headOf(written, rest), rest };
      }
    }
    return { ref, written, rest: '' };
  }

  /** The annotation label of an edit at `site` that needs confirmation, or `undefined`. `name`: the object's. */
  label(site: { readonly doubt?: SiteDoubt }, verdict: Verdict, name: string): string | undefined {
    if (verdict === 'copy') return LABELS.copy(name);
    if (verdict === 'several') return LABELS.several;
    return site.doubt && LABELS[site.doubt];
  }

  // ---- the name under the cursor -------------------------------------------------------------------------------------

  /** The object or the parameter that the name at `offset` of `file` stands for, or why there is none; `null` on no name. */
  targetAt(file: SiteFile, offset: number): ReferenceTarget | { readonly error: string } | null {
    const { definitions, sites, files } = this.sitesOf(file);
    const parameter = this.parameterAt(file, offset);
    if (parameter) return parameter;
    const member = this.memberAt(file, offset);
    if (member !== undefined) return member;
    for (const { object, written } of definitions) {
      if (!written || !covers(written, offset)) continue;
      // a document that the index does not hold shows a copy of a file
      const named = this.index.has(file.file) ? [] : this.objectsOf({ name: fullNameOf(object), ...(object.schema !== null ? { schema: object.schema } : {}) }, file.file);
      return this.objectTarget(file, named.length > 0 ? named : [object], written, definedLength(object, written));
    }
    const under = sites.filter((s) => covers(s.written, offset) && s.doubt !== 'position');
    for (const site of under) {
      const { ref, written } = this.named(site);
      // behind the name of a view: another object, which no file defines
      if (!covers(written, offset)) continue;
      const objects = this.objectsOf(ref, file.file);
      if (objects.length === 0) continue;
      return this.objectTarget(file, objects, written, site.alias ? undefined : baseOf(objects[0]).length);
    }
    const column = this.columns.targetAt(file, offset);
    if (column) return column;
    const entry = files.find((f) => covers(f.written, offset));
    if (entry) {
      // the objects that the file is named after
      const objects = this.objectsOfFile(entry).filter((o) => baseOf(o).toUpperCase() === entry.base.toUpperCase());
      return objects.length > 0 ? this.objectTarget(file, objects, entry.written, baseOf(objects[0]).length) : { error: OBJECT_MESSAGES.unknown(entry.base) };
    }
    return under.length > 0 ? { error: OBJECT_MESSAGES.unknown(splitFullName(under[0].ref.name).name) } : null;
  }

  /** `length`: how many of the last characters of `written` are the name; without it, `written` is an alias. */
  private objectTarget(file: SiteFile, objects: readonly IndexedObject[], written: WrittenName, length?: number): ObjectTarget {
    const range = length === undefined ? written : written.part(length);
    const placeholder = length !== undefined && written.exact ? baseOf(objects[0]) : file.text.slice(range.start, range.end);
    return { type: 'object', objects, range, placeholder, exact: written.exact };
  }

  /** Why the object under the cursor can't be renamed (§8.10 `prepareRename`), or `undefined`. */
  refusal(target: ReferenceTarget): string | undefined {
    if (target.type === 'column' || target.type === 'nodeColumn') return this.columns.refusal(target);
    if (target.type !== 'object') return undefined;
    const { objects } = target;
    if (objects.length > 1) return OBJECT_MESSAGES.several(baseOf(objects[0]), objects.map((o) => o.path));
    const { language } = objects[0];
    const modeled = CALCULATION_VIEW_LANGUAGES.has(language) ? undefined : MODELED_VIEWS.get(language);
    return modeled && OBJECT_MESSAGES.modeledView(modeled);
  }

  /**
   * Why the name at `offset` of `file` can't be renamed where {@link targetAt} finds nothing (§8.10 `prepareRename`):
   * a column, an object name while the index is off (`indexed` is `false`), or any other element.
   */
  refusalAt(file: SiteFile, offset: number, indexed: boolean): string {
    const { definitions, sites, files } = this.sitesOf(file);
    const columns: SiteRange[] = [];
    for (const { object } of definitions) {
      for (const { nameStart, nameEnd } of object.columns ?? []) if (nameStart !== undefined && nameEnd !== undefined) columns.push({ start: nameStart, end: nameEnd });
    }
    const sql = SQL_INTELLISENSE_LANGUAGES.includes(file.languageId);
    const classic = sql && isKeyValueArtifact(file.languageId, file.text);
    if (classic) columns.push(...classicColumnTokens(file.text).map(({ range }) => ({ start: range.start + 1, end: range.end - 1 })));
    // a column name of table data, a table import, an OData service, a calculation view or an analytic privilege
    columns.push(...consumerColumnRanges(file), ...modeledColumnRanges(file));
    const column = indexed ? RENAME_MESSAGES.column : COLUMN_MESSAGES.index;
    if (columns.some((c) => covers(c, offset))) return column;
    if (sql && !classic) {
      const read = workspaceTargetAt(file.text, offset, this.index);
      if (read && read.type !== 'object') return column;
      // a column of the object that the statement defines: `PRIMARY KEY (<column>)`, an index, a check
      const { tokens } = sqlScriptSymbolsOf(file.text);
      const k = tokens.findIndex((t) => (t.type === 'word' || t.type === 'qident') && covers(t, offset));
      const name = k >= 0 && tokens[k + 1]?.text !== '(' ? normalizeNamePart(tokens[k].text) : undefined;
      const own = ({ object }: { object: IndexedObject }): boolean => offset >= object.start && offset <= object.end && !!object.columns?.some((c) => c.name === name);
      if (name !== undefined && definitions.some(own)) return column;
    }
    const named = (r: SiteRange | undefined): boolean => r !== undefined && covers(r, offset);
    const names = [
      ...sites.filter((s) => s.doubt !== 'position').map((s) => s.written),
      ...this.sitesOf(file).members.map((m) => m.written),
      ...definitions.map((d) => d.written),
      ...files.map((f) => f.written),
    ];
    if (!indexed && names.some(named)) return RENAME_MESSAGES.object;
    return RENAME_MESSAGES.element;
  }

  /** The parameter that a symbol of a routine, or the label of a call, at `offset` names. */
  private parameterAt(file: SiteFile, offset: number): ParameterTarget | undefined {
    // JavaScript is no SQLScript: only the labels of its SQL strings name parameters
    const symbol = XSJS_LANGUAGES.has(file.languageId) ? undefined : sqlScriptParameterAt(file.text, offset);
    if (symbol) {
      const object = this.sitesOf(file).content.objects.find((o) => /^(?:procedure|function|library)$/.test(o.kind) && o.start <= symbol.start && symbol.start < o.end);
      if (!object) return undefined;
      return {
        type: 'parameter',
        object,
        ...(object.kind === 'library' ? { member: symbol.routine.name } : {}),
        name: symbol.name,
        range: { start: symbol.nameStart, end: symbol.nameEnd },
        placeholder: symbol.name,
      };
    }
    for (const site of this.sitesOf(file).sites) {
      const label = site.labels?.find((l) => covers(l.written, offset));
      if (!label) continue;
      const called = distinct(this.objectsOf(site.ref, file.file).map((o) => this.index.follow(o).object));
      const object = called.length === 1 ? called[0] : undefined;
      const parameters = object?.kind === 'library' ? object.members?.find((m) => m.name === site.member)?.parameters : object?.parameters;
      if (!object || !parameters?.some((p) => p.name === label.name)) return undefined;
      const range = label.written.part(label.name.length);
      return {
        type: 'parameter',
        object,
        ...(site.member !== undefined ? { member: site.member } : {}),
        name: label.name,
        range,
        placeholder: file.text.slice(range.start, range.end),
      };
    }
    return undefined;
  }

  /**
   * The member of a library that the name at `offset` of `file` stands for (§8.10 library members), why it stands for
   * none, or `undefined`.
   */
  private memberAt(file: SiteFile, offset: number): MemberTarget | { readonly error: string } | undefined {
    const { content, members } = this.sitesOf(file);
    const target = (object: IndexedObject, name: string, range: SiteRange): MemberTarget => ({
      type: 'member',
      object,
      name,
      variable: !object.members?.some((m) => m.name === name),
      range,
      placeholder: file.text.slice(range.start, range.end),
    });
    // a variable in its library, and the name in a member's header
    const occurrence = XSJS_LANGUAGES.has(file.languageId) ? undefined : sqlScriptLibraryVariableAt(file.text, offset);
    for (const library of content.objects) {
      if (library.kind !== 'library') continue;
      if (occurrence && library.start <= occurrence.symbol.start && occurrence.symbol.start < library.end) {
        return target(library, occurrence.symbol.name, { start: occurrence.nameStart, end: occurrence.nameEnd });
      }
      const header = library.members?.find((m) => offset >= m.nameStart && offset <= m.nameEnd);
      const written = header && sqlNameAt(file.text, { start: header.nameStart, end: header.nameEnd });
      if (header && written) return target(library, header.name, written.part(header.name.length));
    }
    for (const m of members) {
      if (!covers(m.written, offset)) continue;
      const libraries = m.library ? [m.library] : this.librariesOf(m.site!, file.file);
      if (libraries.length > 1) return { error: OBJECT_MESSAGES.several(baseOf(libraries[0]), libraries.map((o) => o.path)) };
      if (libraries.length === 1 && memberOf(libraries[0], m.member)) return target(libraries[0], m.member, m.written.part(m.member.length));
    }
    return undefined;
  }

  /** The libraries that `<library>:<member>` in `file` names, also through synonyms. */
  private librariesOf(site: ObjectSite, file: string): IndexedObject[] {
    return distinct(this.objectsOf(site.ref, file).map((o) => this.index.follow(o).object)).filter((o) => o.kind === 'library');
  }

  // ---- the files to read ---------------------------------------------------------------------------------------------

  /** The names of which a file mentions one when it refers to the target; `typed`: the new name of a rename. */
  namesOf(target: ReferenceTarget, typed?: string): string[] {
    if (target.type === 'column') return this.columns.namesOf(target, typed);
    if (target.type === 'nodeColumn') return [target.column];
    // every reference writes the member's name
    if (target.type === 'member') return [target.name];
    const names = new Set(this.objectNames(target.type === 'object' ? target.objects : [target.object]));
    if (target.type === 'parameter') for (const name of this.index.withSynonymsOf(new Set([target.object.name]))) names.add(name);
    return [...names];
  }

  /** The names of which a file mentions one when it refers to one of `objects`. */
  objectNames(objects: readonly IndexedObject[]): string[] {
    return [...new Set(objects.flatMap((o) => [baseOf(o), baseNameOf(o.path)]))];
  }

  /**
   * The notification when flowgraphs of `files` have the old name of one of `renamed` in a place that is not read;
   * `undefined` without any (§8.10 flowgraphs that keep a name).
   */
  flowgraphNote(renamed: readonly RenamedObject[], files: readonly SiteFile[]): string | undefined {
    const names = new Set<string>();
    const paths: string[] = [];
    for (const { file, languageId, path, text } of files) {
      if (languageId !== 'hdbflowgraph') continue;
      const values = unreadFlowgraphValues(text);
      const found = renamed.filter(({ object, hasOldPackage }) => {
        const word = wholeWord(baseOf(object));
        return values.some((v) => word.test(v) && (!hasOldPackage || hasOldPackage(v)));
      });
      if (found.length > 0) paths.push(path || file);
      for (const { object } of found) names.add(baseOf(object));
    }
    return paths.length > 0 ? flowgraphMessage([...names], paths) : undefined;
  }

  /** The files that define the target. */
  filesOf(target: ReferenceTarget): string[] {
    if (target.type === 'column') return this.columns.filesOf(target);
    if (target.type === 'nodeColumn') return [target.file];
    return (target.type === 'object' ? target.objects : [target.object]).map((o) => o.file);
  }

  // ---- references ----------------------------------------------------------------------------------------------------

  /** The references to `target` in `files`, in file order (§8.10 Find All References). */
  references(target: ReferenceTarget, files: readonly SiteFile[], includeDeclaration: boolean): ReferenceLocation[] {
    if (target.type === 'column') return this.columns.references(target, files, includeDeclaration);
    if (target.type === 'nodeColumn') return this.columns.nodeReferences(target, files, includeDeclaration);
    const out: ReferenceLocation[] = [];
    for (const file of files) {
      const found: SiteRange[] = [];
      if (target.type === 'parameter') {
        const at = file.file === target.object.file ? this.declarationOf(target, file) : undefined;
        if (at !== undefined) found.push(...findSqlScriptReferences(file.text, at, includeDeclaration));
        found.push(...this.labelsIn(target, file).map((l) => l.written));
      } else if (target.type === 'member') {
        const at = target.variable ? this.variableOf(target, file)?.nameStart : undefined;
        if (at !== undefined) found.push(...findSqlScriptReferences(file.text, at, includeDeclaration));
        found.push(...this.memberPlaces(target, file, includeDeclaration).map((p) => p.written));
      } else {
        const keys = new Set(target.objects.map(keyOf));
        const { definitions, sites, files: entries } = this.sitesOf(file);
        for (const { object, written } of definitions) {
          // an object named by its file is defined at the start of the file
          if (includeDeclaration && keys.has(keyOf(object))) found.push(written ?? { start: 0, end: 0 });
        }
        for (const s of sites) if (s.doubt !== 'position' && this.verdict(this.named(s).ref, file.file, keys)) found.push(s.written);
        for (const f of entries) if (target.objects.some((o) => namesFile(f, o.path))) found.push(f.written);
      }
      const starts = new Set<number>();
      for (const { start, end } of found.sort((a, b) => a.start - b.start)) {
        if (starts.has(start)) continue;
        starts.add(start);
        out.push({ file: file.file, start, end });
      }
    }
    return out;
  }

  // ---- rename of an object -------------------------------------------------------------------------------------------

  /** The rename of the object under the cursor to the text `typed`. `naming`: the name its file gets. */
  rename(target: ReferenceTarget, files: readonly SiteFile[], typed: string, naming?: FileNaming): WorkspaceRenameResult {
    if (target.type === 'parameter') return this.renameParameter(target, files, typed);
    if (target.type === 'member') return this.renameMember(target, files, typed);
    if (target.type === 'column') return this.columns.rename(target, files, typed);
    if (target.type === 'nodeColumn') return this.columns.renameNode(target, files, typed);
    const refusal = this.refusal(target);
    if (refusal !== undefined) return { error: refusal };
    const [object] = target.objects;
    const next = parseObjectName(typed, target.exact, CDS_LANGUAGES.has(object.language));
    return 'error' in next ? next : this.renameObject(object, files, next, naming);
  }

  /** The rename of `object` to `next`, with its file when it is named after it. */
  renameObject(object: IndexedObject, files: readonly SiteFile[], next: NewName, naming: FileNaming = (base) => base): WorkspaceRenameResult {
    const { index } = this;
    if (CALCULATION_VIEW_LANGUAGES.has(object.language) && !isRepositoryView(object) && !VIEW_NAME.test(next.name)) return { error: OBJECT_MESSAGES.viewName(next.name) };
    const old = baseOf(object);
    const namespace = index.namespaceOf(object);
    const full = `${namespace ? `${namespace}::` : ''}${object.name.slice(0, object.name.length - old.length)}${next.name}`;
    const taken = index
      .matches({ name: full })
      .find((o) => keyOf(o) !== keyOf(object) && o.schema === object.schema && (isScript(object) ? o.file === object.file : !isScript(o)));
    if (taken && next.name !== old) return { error: OBJECT_MESSAGES.exists(next.name, taken.path) };

    const renames: FileRename[] = [];
    const base = this.fileNameAfter(object, next.name);
    if (base !== undefined) {
      if (INVALID_FILE_NAME.test(base)) return { error: OBJECT_MESSAGES.fileName(next.name, object.path) };
      const given = naming(base);
      if (given !== base && object.namespace === null) return { error: OBJECT_MESSAGES.fileCase(base, given, object.path) };
      if (given !== baseNameOf(object.path)) renames.push({ file: object.file, path: object.path, base: given });
    }

    const keys = new Set([keyOf(object)]);
    const edits: RenameEdit[] = [];
    for (const file of files) {
      // `name`: how the place reads after the edit
      const changed: { readonly name: string; readonly start: number; readonly edit: SiteEdit; readonly confirmation?: string }[] = [];
      const add = (name: string, { written, rest }: Pick<NamedSite, 'written' | 'rest'>, confirmation?: string, length = old.length): void => {
        if (changed.some((c) => c.start === written.start)) return;
        const after = name.slice(0, name.length - old.length) + next.name + rest;
        changed.push({ name: after, start: written.start, edit: written.edit(length, next), ...(confirmation !== undefined ? { confirmation } : {}) });
      };
      const { definitions, sites } = this.sitesOf(file);
      for (const { object: o, written } of definitions) {
        if (!written) continue;
        if (keys.has(keyOf(o))) add(fullNameOf(o), { written, rest: '' }, undefined, definedLength(o, written));
        else if (isScript(o) && o.name === object.name && this.verdict({ name: fullNameOf(o), ...(o.schema !== null ? { schema: o.schema } : {}) }, file.file, keys) === 'copy') {
          add(fullNameOf(o), { written, rest: '' }, LABELS.copy(old));
        }
      }
      for (const s of sites) {
        if (s.alias) continue;
        const named = this.named(s);
        const verdict = this.verdict(named.ref, file.file, keys);
        if (verdict) add(named.ref.name, named, this.label(s, verdict, old));
      }
      if (changed.length === 0) continue;
      const renamed = renames.find((r) => r.file === file.file);
      const error = this.misread(
        file,
        changed.filter((c) => c.confirmation === undefined),
        next.name,
        renamed?.base
      );
      if (error) return { error };
      edits.push(...changed.map(({ edit, confirmation }) => ({ file: file.file, ...edit, ...(confirmation !== undefined ? { confirmation } : {}) })));
    }
    return { edits: [...edits, ...this.fileReferences(renames, files)], files: renames };
  }

  /** The base name of the file after the rename of its object, or `undefined` when it keeps its name (§8.10 file name). */
  private fileNameAfter(o: IndexedObject, name: string): string | undefined {
    if (isScript(o)) return undefined;
    const base = baseNameOf(o.path);
    if (o.namespace === null) return name === base ? undefined : name;
    const old = baseOf(o);
    const own = CDS_LANGUAGES.has(o.language) ? o.name === old : this.index.contentOf(o.file)?.objects.length === 1;
    if (!own || base.toUpperCase() !== old.toUpperCase()) return undefined;
    const after = base !== old && base === old.toLowerCase() ? name.toLowerCase() : name;
    return after === base ? undefined : after;
  }

  /** The edits of the entries that name one of the renamed files: Classic roles, OData services. */
  fileReferences(renames: readonly FileRename[], files: readonly SiteFile[]): RenameEdit[] {
    return renames.flatMap(({ path, base }) =>
      files.flatMap((file) =>
        this.sitesOf(file)
          .files.filter((f) => namesFile(f, path))
          .map((f) => ({ file: file.file, ...f.edit({ ...f, base }) }))
      )
    );
  }

  /**
   * Reads `file` again with the certain `edits`: every edited name must still name an object by its new name, and no
   * other name may become one. The message of the first line where this fails. `base`: the new name of the file, which
   * a view of the repository has its name from.
   */
  private misread(file: SiteFile, edits: readonly { readonly start: number; readonly name: string; readonly edit: SiteEdit }[], name: string, base = baseNameOf(file.path)): string | undefined {
    if (edits.length === 0) return undefined;
    const sorted = [...edits].sort((a, b) => a.edit.start - b.edit.start);
    let text = '';
    let last = 0;
    for (const { edit } of sorted) {
      text += file.text.slice(last, edit.start) + edit.newText;
      last = edit.end;
    }
    text += file.text.slice(last);
    const shift = (offset: number): number => sorted.reduce((at, { edit }) => (edit.start < offset ? at + edit.newText.length - (edit.end - edit.start) : at), offset);

    const names = (sites: ObjectSites): Map<number, Set<string>> => {
      const out = new Map<number, Set<string>>();
      const add = (written: WrittenName, full: string): void => {
        const list = out.get(written.start);
        if (list) list.add(full);
        else out.set(written.start, new Set([full]));
      };
      for (const { object, written } of sites.definitions) if (written) add(written, fullNameOf(object));
      for (const s of sites.sites) if (!s.doubt && !s.alias) add(s.written, s.ref.name);
      return out;
    };
    const at = file.path.lastIndexOf('/') + 1;
    const path = `${file.path.slice(0, at)}${base}${file.path.slice(at + baseNameOf(file.path).length)}`;
    const after = names(readObjectSites({ ...file, path, text }));
    const error = (line: number): string => OBJECT_MESSAGES.misread(name, line, file.path);
    const expected = new Set<number>();
    for (const e of sorted) {
      const at = shift(e.start);
      expected.add(at);
      if (!after.get(at)?.has(e.name)) return error(lineOf(file.text, e.start));
    }
    const renamed = new Set(sorted.map((e) => e.name));
    const before = new Set([...names(this.sitesOf(file))].filter(([, list]) => [...list].some((n) => renamed.has(n))).map(([start]) => shift(start)));
    for (const [start, list] of after) {
      if (!expected.has(start) && !before.has(start) && [...list].some((n) => renamed.has(n))) return error(lineOf(text, start));
    }
    return undefined;
  }

  // ---- rename of a parameter -----------------------------------------------------------------------------------------

  /** The offset of the declaration of the parameter `target` in the file of its routine. */
  private declarationOf({ object, member, name }: ParameterTarget, file: SiteFile): number | undefined {
    const declared = this.sitesOf(file).content.objects.find((o) => keyOf(o) === keyOf(object));
    return (
      declared &&
      sqlScriptSymbolsOf(file.text).symbols.find(
        (s) => s.kind === 'parameter' && s.name === name && declared.start <= s.start && s.start < declared.end && (member === undefined || s.routine.name === member)
      )?.nameStart
    );
  }

  /** The labels of the calls in `file` that pass the parameter by name. */
  private labelsIn({ object, member, name }: ParameterTarget, file: SiteFile): { written: WrittenName; confirmation?: string }[] {
    const keys = new Set([keyOf(object)]);
    const { sites, members } = this.sitesOf(file);
    const calls =
      member === undefined
        ? sites.filter((s) => s.member === undefined).map((s) => ({ call: s, verdict: this.verdict(s.ref, file.file, keys, true) }))
        : members.filter((m) => m.member === member).map((m) => ({ call: m, verdict: this.memberVerdict(m, file, keys) }));
    return calls.flatMap(({ call, verdict }) => {
      const labels = call.labels?.filter((l) => l.name === name) ?? [];
      const confirmation = verdict && this.label(call, verdict, baseOf(object));
      return verdict ? labels.map(({ written }) => ({ written, ...(confirmation !== undefined ? { confirmation } : {}) })) : [];
    });
  }

  /** Whether the member name `m` in `file` is one of the libraries `keys`. */
  private memberVerdict(m: MemberSite, file: SiteFile, keys: ReadonlySet<string>): Verdict | undefined {
    if (m.library) return keys.has(keyOf(m.library)) ? 'definite' : undefined;
    return this.verdict(m.site!.ref, file.file, keys, true);
  }

  private renameParameter(target: ParameterTarget, files: readonly SiteFile[], typed: string): WorkspaceRenameResult {
    const own = files.find((f) => f.file === target.object.file);
    const at = own && this.declarationOf(target, own);
    if (!own || at === undefined) return { error: RENAME_MESSAGES.undeclared(target.placeholder) };
    const local = renameSqlScriptSymbol(own.text, at, typed, { callers: true });
    const next = parseNewName(typed);
    if (!local || !next) return { error: RENAME_MESSAGES.invalid(typed) };
    if ('error' in local) return local;
    const calls = files.flatMap((file) =>
      this.labelsIn(target, file).map(({ written, confirmation }) => ({
        file: file.file,
        ...written.edit(target.name.length, next),
        ...(confirmation !== undefined ? { confirmation } : {}),
      }))
    );
    return { edits: [...local.edits.map((e) => ({ file: own.file, ...e })), ...calls], files: [] };
  }

  // ---- library members -----------------------------------------------------------------------------------------------

  /** The library of `target` as `file` defines it now, when it is the library's file. */
  private libraryIn({ object }: MemberTarget, file: SiteFile): IndexedObject | undefined {
    return file.file === object.file ? this.sitesOf(file).content.objects.find((o) => keyOf(o) === keyOf(object)) : undefined;
  }

  private variableOf(target: MemberTarget, file: SiteFile): IndexedVariable | undefined {
    return this.libraryIn(target, file)?.variables?.find((v) => v.name === target.name);
  }

  /**
   * The names of the member `target` in `file` other than the uses of a variable in its library: the member's header
   * (`declaration`), the calls inside the library and `<library>:<member>`.
   */
  private memberPlaces(target: MemberTarget, file: SiteFile, declaration: boolean): { written: WrittenName; confirmation?: string }[] {
    const out: { written: WrittenName; confirmation?: string }[] = [];
    const header = declaration && !target.variable ? this.libraryIn(target, file)?.members?.find((m) => m.name === target.name) : undefined;
    const written = header && sqlNameAt(file.text, { start: header.nameStart, end: header.nameEnd });
    if (written) out.push({ written });
    const keys = new Set([keyOf(target.object)]);
    for (const m of this.sitesOf(file).members) {
      const verdict = m.member === target.name ? this.memberVerdict(m, file, keys) : undefined;
      const confirmation = verdict && this.label(m, verdict, baseOf(target.object));
      if (verdict) out.push({ written: m.written, ...(confirmation !== undefined ? { confirmation } : {}) });
    }
    return out;
  }

  private renameMember(target: MemberTarget, files: readonly SiteFile[], typed: string): WorkspaceRenameResult {
    const next = parseNewName(typed);
    if (!next) return { error: RENAME_MESSAGES.invalid(typed) };
    const own = files.find((f) => f.file === target.object.file);
    const library = own && this.libraryIn(target, own);
    if (!own || !library || !memberOf(library, target.name)) return { error: RENAME_MESSAGES.undeclared(target.placeholder) };
    if (next.name !== target.name && memberOf(library, next.name)) return { error: OBJECT_MESSAGES.member(next.written) };
    const edits: RenameEdit[] = [];
    if (target.variable) {
      const local = renameSqlScriptSymbol(own.text, this.variableOf(target, own)!.nameStart, typed, { callers: true });
      if (!local) return { error: RENAME_MESSAGES.undeclared(target.placeholder) };
      if ('error' in local) return local;
      edits.push(...local.edits.map((e) => ({ file: own.file, ...e })));
    } else {
      const captured = this.capturedCall(library, own, target.name, next.name);
      if (captured !== undefined) return { error: OBJECT_MESSAGES.misread(next.written, lineOf(own.text, captured), own.path) };
    }
    for (const file of files) {
      for (const { written, confirmation } of this.memberPlaces(target, file, true)) {
        edits.push({ file: file.file, ...written.edit(target.name.length, next), ...(confirmation !== undefined ? { confirmation } : {}) });
      }
    }
    return { edits, files: [] };
  }

  /**
   * The offset of an unqualified call of `name` in a member of `library` defined after the member `old`: once `old`
   * has the name, the call would find it before the schema (§8.10 library members).
   */
  private capturedCall(library: IndexedObject, file: SiteFile, old: string, name: string): number | undefined {
    const members = library.members ?? [];
    const renamed = members.find((m) => m.name === old);
    if (!renamed) return undefined;
    const later = members.filter((m) => m.start > renamed.start);
    return this.sitesOf(file).sites.find(
      ({ ref, written, doubt, alias, member }) =>
        !doubt && !alias && member === undefined && ref.schema === undefined && ref.name === name && later.some((m) => m.start <= written.start && written.start < m.end)
    )?.written.start;
  }
}
