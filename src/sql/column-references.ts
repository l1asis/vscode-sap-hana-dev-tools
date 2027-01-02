/**
 * Find All References and Rename for the columns of tables, views and table types and the elements of CDS entities and
 * views `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`. The caller reads the files that mention the column's name; this decides what
 * each name in them refers to, and gives offsets, edits and messages. Pure: no `vscode` import.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §8.10 (columns).
 */
import { CDS_LANGUAGES } from '../analyzer/cds-columns';
import { queryColumns } from '../analyzer/query-columns';
import { extractSchemaContent } from '../analyzer/schema-extract';
import { baseNameOf, CALCULATION_VIEW_LANGUAGES, MODELED_VIEWS, SchemaIndex, splitFullName, type IndexedObject } from '../analyzer/schema-index';
import { parseNewName, RENAME_MESSAGES } from '../analyzer/sqlscript-rename';
import { csvHeaderFields, DATA_FILE_LANGUAGE, dataFileFacts, type CsvDialect } from '../analyzer/tabledata-source';
import { isKeyValueArtifact } from '../formatter/detect';
import {
  misreadName,
  nodeColumnAt,
  nodeColumnDefinitions,
  nodeColumnPlaces,
  nodeColumnRefusal,
  readCalculationViewNames,
  renameNodeColumn,
  type CalculationViewNames,
  type NodeColumn,
} from './calculationview-names';
import { databaseObject } from './column-scope';
import { cdsElementNameAt, columnNameAt, lastStepOf, objectOfDefinition, readColumnSites, type ColumnDefinitionSite, type ColumnSite, type ColumnSites } from './column-sites';
import { SQL_INTELLISENSE_LANGUAGES } from './intellisense-core';
import type { ObjectReferences, ReferenceLocation, RenameEdit, Verdict, WorkspaceRenameResult } from './object-references';
import type { NewName, SiteEdit, SiteFile, SiteRange, WrittenName } from './object-sites';
import { pathList, wholeWord } from './unread';
import { WorkspaceTargets, type WorkspaceTarget } from './workspace-intellisense';

export const COLUMN_MESSAGES = {
  several: (name: string, paths: readonly string[]): string => `'${name}' may be a column of several objects: ${paths.join(', ')}. Rename it where it is defined.`,
  star: (name: string, path: string): string => `'${name}' comes from a '*' in ${path}. Rename the column where its source defines it.`,
  structured: (name: string): string => `'${name}' stands for an element of a structure or an association. Rename the element where it is defined.`,
  modeledView: (label: string): string => `Columns of ${label}s can't be renamed yet.`,
  exists: (name: string, object: string, path: string): string => `'${name}' is already a column of ${object} in ${path}.`,
  contains: (name: string): string => `'${name}' can't contain '.'.`,
  empty: 'The new name is empty.',
  misread: (name: string, line: number, path: string): string => `'${name}' would change how line ${line} of ${path} is read.`,
  unread: (name: string, paths: readonly string[]): string =>
    `'${name}' stays in ${paths.length} ${paths.length === 1 ? 'file' : 'files'} that the rename doesn't read: ${pathList(paths)}.`,
  index: 'Renaming columns needs the workspace index.',
  header: (name: string, path: string): string => `'${name}' can't be written in the header of ${path}, whose fields have no quotes.`,
  property: (name: string, next: string, paths: readonly string[]): string => {
    if (paths.length === 1) return `'${name}' is a property of the OData service ${paths[0]}. Its clients read '${next}' after the rename.`;
    return `'${name}' is a property of ${paths.length} OData services: ${pathList(paths)}. Their clients read '${next}' after the rename.`;
  },
} as const;

/** Why an edit needs confirmation in the Refactor Preview. */
const LABELS = {
  several: 'Another object of the workspace has this name',
  copy: (name: string): string => `This script creates its own '${name}'`,
  unsure: 'A table of the statement whose columns are not all known may have this column',
  variable: (name: string): string => `May be the SQLScript variable '${name}'`,
  dynamic: 'Dynamic SQL string',
  script: 'Script of a calculation view',
  parts: 'Several parts of the view have this id',
  models: 'The privilege also secures other views',
  pattern: 'The privilege secures the views that match a pattern',
  star: (view: string): string => `Reads the column through the '*' of ${view}`,
  header: 'Header of a data file',
  headerName: 'Header name of a data file',
} as const;

/** A column of one object, or of those that the name under the cursor may stand for. */
export interface ColumnTarget {
  readonly type: 'column';
  readonly objects: readonly IndexedObject[];
  /** Normalized. */
  readonly column: string;
  readonly range: SiteRange;
  readonly placeholder: string;
  /** What is typed for the name is the name as it stands (§8.10 new name). */
  readonly exact: boolean;
  /** The cursor is on the `*` that gives a view the column. */
  readonly star?: true;
  /** `column` is the path of an element in an inline structure of a CDS entity or type (`home.street`), of which the cursor is on the last step. */
  readonly nested?: true;
}

/** A column of a node of a calculation view, which only its file reads (§8.10 columns of a node). */
export interface NodeColumnTarget extends NodeColumn {
  readonly type: 'nodeColumn';
  readonly file: string;
  /** Why it can't be renamed. */
  readonly refusal?: string;
}

/** The languages that name columns in places that the rename does not read (§8.10 columns, not read). */
export const UNREAD_COLUMN_LANGUAGES: readonly string[] = [...[...MODELED_VIEWS.keys()].filter((l) => !CALCULATION_VIEW_LANGUAGES.has(l)), 'hdbflowgraph'];
/**
 * The languages whose files are also read when they mention the name of the column's object: an import may fill the
 * column from the header of a data file, a service may expose it, a star join passes on the columns of its dimensions
 * (§8.10 columns, table data; calculation views).
 */
export const IMPORTER_LANGUAGES: readonly string[] = ['hdbtabledata', 'xsodata', ...CALCULATION_VIEW_LANGUAGES];
const UNREAD: ReadonlySet<string> = new Set(UNREAD_COLUMN_LANGUAGES);
const SQL: ReadonlySet<string> = new Set(SQL_INTELLISENSE_LANGUAGES);
const covers = (r: SiteRange, offset: number): boolean => offset >= r.start && offset <= r.end;

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/** The text of `written` in `text` after the edit of its last `length` characters to `next`. */
function rewritten(text: string, written: WrittenName, length: number, next: NewName): string {
  const e = written.edit(length, next);
  return text.slice(written.start, e.start) + e.newText + text.slice(e.end, written.end);
}

/** `<read> AS <name>`, with `as` in CDS. */
const aliased = (site: ColumnDefinitionSite | ColumnSite, read: string, name: string): string => `${read} ${site.cds ? 'as' : 'AS'} ${name}`;

/** The text with `edits`, and where an offset of the old text is in it. */
function applied(text: string, edits: readonly SiteEdit[]): { text: string; shift: (offset: number) => number } {
  const own = [...edits].sort((a, b) => a.start - b.start);
  let out = '';
  let last = 0;
  for (const e of own) {
    out += text.slice(last, e.start) + e.newText;
    last = e.end;
  }
  const shift = (offset: number): number => own.reduce((at, e) => (e.start < offset || (e.start === offset && e.end === offset) ? at + e.newText.length - (e.end - e.start) : at), offset);
  return { text: out + text.slice(last), shift };
}

/** A new name as typed at a place where a name stands for itself: quotes around it are not part of it. */
function exactName(typed: string): NewName | { readonly error: string } {
  const quoted = /^"((?:[^"]|"")+)"$/.exec(typed);
  const name = quoted ? quoted[1].replace(/""/g, '"') : typed;
  return name.trim() ? { name } : { error: COLUMN_MESSAGES.empty };
}

/** A header field of a data file that an import fills the column from (§8.10, header of a data file). */
interface HeaderField extends SiteRange {
  readonly quoted: boolean;
  readonly dialect: CsvDialect;
  readonly path: string;
}

/** `name` as the header field `field` writes it, or `undefined` when a field without quotes can't hold it. */
function headerText(field: HeaderField, name: string): string | undefined {
  const quote = field.dialect.quoteCharacter ?? '"';
  const delimiter = field.dialect.delimiter ?? ',';
  const doQuote = field.dialect.doQuote ?? true;
  const doubled = name.split(quote).join(quote + quote);
  if (field.quoted) return doubled;
  const needs = name.includes(delimiter) || /[\r\n]/.test(name) || name !== name.trim() || (doQuote && name.includes(quote));
  if (!needs) return name;
  return doQuote ? `${quote}${doubled}${quote}` : undefined;
}

/** A view that reads the renamed column through a `*`: its column of the name changes, too. */
interface Followed {
  readonly object: IndexedObject;
}

/**
 * A column whose name a rename changes: the target's, or one that CDS generates from the renamed element, such as
 * `customer.id` from `id` or from `customer` (§8.10 columns that CDS generates).
 */
interface RenamedColumn {
  readonly column: string;
  /** The steps of `column` that are the renamed element; absent for a target without steps. */
  readonly steps?: readonly number[];
  /** The target itself: its definition changes, too. */
  readonly own?: true;
  /** An association or a structure, which is no column: only CDS files name it. */
  readonly cdsOnly?: true;
  /** The keys of the objects that have the column, and of the views that a `*` passes it to. */
  readonly keys: ReadonlySet<string>;
  readonly followed: ReadonlyMap<string, Followed>;
  readonly objects: readonly IndexedObject[];
  /** The keys of the objects whose column another definition of the element's entity or type may give. */
  readonly several: ReadonlySet<string>;
}

/** The name that `c` gets when the renamed element is `next`. */
const newNameOf = ({ column, steps }: RenamedColumn, next: NewName): NewName =>
  steps
    ? {
        name: column
          .split('.')
          .map((s, i) => (steps.includes(i) ? next.name : s))
          .join('.'),
      }
    : next;

/**
 * Whether the file names `c` by its name. An association or a structure is only named in CDS. There, each step of a path is
 * read as the element that it names, so a generated column counts only for its last step.
 */
const namedIn = (file: SiteFile, { column, steps, own, cdsOnly }: RenamedColumn): boolean =>
  CDS_LANGUAGES.has(file.languageId) ? !!own || !steps || steps.includes(column.split('.').length - 1) : !cdsOnly;

const isElementOwner = (o: IndexedObject): boolean => CDS_LANGUAGES.has(o.language) && o.kind !== 'view';

export class ColumnReferences {
  private readonly read = new Map<string, ColumnSites>();
  private readonly renamed = new WeakMap<ColumnTarget, readonly RenamedColumn[]>();
  private readonly views = new Map<string, CalculationViewNames>();

  constructor(
    private readonly index: SchemaIndex,
    private readonly objects: ObjectReferences,
    private readonly keyOf: (o: IndexedObject) => string
  ) {}

  /** The objects of `file` as the index gives them, and as the file declares them. */
  private objectsIn(file: SiteFile): { built: readonly IndexedObject[]; declared: readonly IndexedObject[] } {
    const content = this.index.contentOf(file.file);
    if (content) return { built: this.index.objectsOf(file.file), declared: content.objects };
    // a document that the index does not hold, such as the old side of a diff
    const declared = extractSchemaContent({ text: file.text, languageId: file.languageId, file: file.file, root: file.root, path: file.path }).objects;
    return { built: declared, declared };
  }

  /** The places of `file` that name a column `name`, read once. */
  sitesOf(file: SiteFile, name: string): ColumnSites {
    const key = JSON.stringify([file.file, name]);
    let sites = this.read.get(key);
    if (!sites) {
      const { built, declared } = this.objectsIn(file);
      this.read.set(key, (sites = readColumnSites(file, name, this.index, built, declared)));
    }
    return sites;
  }

  /** The column names of the calculation view `file`, read once. */
  private viewNames(file: SiteFile): CalculationViewNames {
    let names = this.views.get(file.file);
    if (!names) this.views.set(file.file, (names = readCalculationViewNames(file.text)));
    return names;
  }

  // ---- the columns of the nodes of a calculation view ----------------------------------------------------------------

  /** Where the node of `target` defines the column, in the file `file` of the view. */
  nodeDefinitions(target: NodeColumnTarget, file: SiteFile): SiteRange[] {
    return nodeColumnDefinitions(this.viewNames(file), target);
  }

  nodeReferences(target: NodeColumnTarget, files: readonly SiteFile[], includeDeclaration: boolean): ReferenceLocation[] {
    const file = files.find((f) => f.file === target.file);
    return file ? nodeColumnPlaces(this.viewNames(file), target, includeDeclaration).map((r) => ({ file: file.file, ...r })) : [];
  }

  renameNode(target: NodeColumnTarget, files: readonly SiteFile[], typed: string): WorkspaceRenameResult {
    const file = files.find((f) => f.file === target.file);
    if (!file) return { edits: [], files: [] };
    if (target.refusal !== undefined) return { error: target.refusal };
    const names = this.viewNames(file);
    const next = exactName(typed);
    if ('error' in next) return next;
    if (next.name === target.column) return { edits: [], files: [] };
    const result = renameNodeColumn(file.text, names, target, next.name);
    if ('error' in result) return result;
    const edits = result.edits.map(({ several, ...e }): RenameEdit => ({ file: file.file, ...e, ...(several ? { confirmation: LABELS.parts } : {}) }));
    const error = this.misreadView(file, edits, target.column, next.name);
    return error ? { error } : { edits, files: [] };
  }

  /** The message of the first column name of the view `file` that names another part's column after `edits`. */
  private misreadView(file: SiteFile, edits: readonly RenameEdit[], old: string, next: string): string | undefined {
    const { text, shift } = applied(file.text, edits);
    const at = misreadName(this.viewNames(file), text, shift, old, next);
    return at === undefined ? undefined : COLUMN_MESSAGES.misread(next, lineOf(file.text, at), file.path);
  }

  // ---- the name under the cursor -------------------------------------------------------------------------------------

  /** The column that the name at `offset` of `file` stands for, or `null`. */
  targetAt(file: SiteFile, offset: number): ColumnTarget | NodeColumnTarget | null {
    const node = CALCULATION_VIEW_LANGUAGES.has(file.languageId) ? nodeColumnAt(file.text, this.viewNames(file), offset) : undefined;
    if (node) {
      const refusal = nodeColumnRefusal(this.viewNames(file), node);
      return { type: 'nodeColumn', file: file.file, ...node, ...(refusal !== undefined ? { refusal } : {}) };
    }
    const name = columnNameAt(file, offset);
    if (name === undefined) return null;
    return this.targetOf(file, offset, name) ?? this.nestedAt(file, offset, name);
  }

  /** The element of an inline structure that `offset` of a CDS file names: `last` is only the last step of its path. */
  private nestedAt(file: SiteFile, offset: number, last: string): ColumnTarget | null {
    if (!CDS_LANGUAGES.has(file.languageId)) return null;
    const { built, declared } = this.objectsIn(file);
    const name = cdsElementNameAt(file, offset, this.index, built, declared);
    return name === undefined || name === last ? null : this.targetOf(file, offset, name, true);
  }

  /** The column `name` that the name at `offset` of `file` stands for, or `null`. */
  private targetOf(file: SiteFile, offset: number, name: string, nested?: true): ColumnTarget | null {
    const { definitions, sites } = this.sitesOf(file, name);
    const definition = definitions.find((d) => !d.implied && !d.unwritten && covers(d.written, offset));
    if (definition) return this.target(file, [definition.object], name, definition.written, definition.star, nested);
    const site = sites.find((s) => !s.unwritten && covers(s.written, offset));
    if (!site) return null;
    // a hidden column of a calculation view is only in its file
    const own = new Set(definitions.map((d) => this.keyOf(d.object)));
    const same = sites.filter((s) => !s.unwritten && s.written.start === site.written.start);
    const found = new Map(same.flatMap((s) => this.objectsAt(s, file)).map((o) => [this.keyOf(o), o]));
    const objects = [...found.values()].filter((o) => this.columnOf(o, name) || own.has(this.keyOf(o)));
    return objects.length > 0 ? this.target(file, objects, name, site.written, undefined, nested) : null;
  }

  /** The objects that `site` in `file` may name a column of. */
  private objectsAt(site: ColumnSite, file: SiteFile): readonly IndexedObject[] {
    return site.owners ?? this.objects.objectsOf(site.ref, file.file);
  }

  private target(file: SiteFile, objects: readonly IndexedObject[], column: string, written: WrittenName, star?: true, nested?: true): ColumnTarget {
    const range = star ? { start: written.start, end: written.end } : written.part(nested ? lastStepOf(column).length : column.length);
    return { type: 'column', objects, column, range, placeholder: file.text.slice(range.start, range.end), exact: written.exact, ...(star ? { star } : {}), ...(nested ? { nested } : {}) };
  }

  /** Whether `o` has the column `name`, or, as a CDS entity or type, the element. */
  private columnOf(o: IndexedObject, name: string): boolean {
    return this.columnNamed(o, name) || (isElementOwner(o) && !!this.index.cdsTypes().elementAt(o, name.split('.')));
  }

  /** The column `name` of `o` as the index gives it. */
  private columnNamed(o: IndexedObject, name: string): boolean {
    const built = this.index.objectsOf(o.file).find((x) => this.keyOf(x) === this.keyOf(o)) ?? o;
    return !!(built.columns ?? this.index.resultOf(built)?.columns)?.some((c) => c.name === name);
  }

  /** Why the column can't be renamed (§8.10 columns), or `undefined`. */
  refusal(target: ColumnTarget | NodeColumnTarget): string | undefined {
    if (target.type === 'nodeColumn') return target.refusal;
    const { objects, column } = target;
    if (objects.length > 1) return COLUMN_MESSAGES.several(column, objects.map((o) => o.path));
    const [object] = objects;
    const modeled = CALCULATION_VIEW_LANGUAGES.has(object.language) ? undefined : MODELED_VIEWS.get(object.language);
    if (modeled) return COLUMN_MESSAGES.modeledView(modeled);
    if (target.star || this.fromStar(object, column)) return COLUMN_MESSAGES.star(column, object.path);
    if (column.includes('.') && !target.nested && CDS_LANGUAGES.has(object.language)) return COLUMN_MESSAGES.structured(column);
    return undefined;
  }

  // ---- the files to read ---------------------------------------------------------------------------------------------

  /** The names of which a file mentions one when it refers to the column; with `typed`, also the new name. */
  namesOf(target: ColumnTarget, typed?: string): string[] {
    const next = typed === undefined ? undefined : this.parse(target, typed);
    return [target.nested ? lastStepOf(target.column) : target.column, ...(next && !('error' in next) ? [next.name] : [])];
  }

  filesOf(target: ColumnTarget): string[] {
    return target.objects.map((o) => o.file);
  }

  /** The names of which a file of {@link IMPORTER_LANGUAGES} mentions one when it imports or exposes the column's object. */
  importerNames(target: ColumnTarget): string[] {
    const objects = this.renamedColumns(target).flatMap((c) => c.objects);
    const last = (name: string): string => name.slice(Math.max(name.lastIndexOf(':'), name.lastIndexOf('.')) + 1);
    const names = this.index.withSynonymsOf(new Set(objects.map((o) => splitFullName(o.name).name)));
    return [...new Set([...objects.flatMap((o) => [last(o.name), baseNameOf(o.path)]), ...names])];
  }

  /** The keys of the data files whose header `files` fill the column from: they are read, too (§8.10, header of a data file). */
  dataFilesOf(target: ColumnTarget, files: readonly SiteFile[]): string[] {
    const all = new Set(this.renamedColumns(target).flatMap((c) => [...c.keys]));
    const out = new Set<string>();
    for (const file of files) {
      if (file.languageId !== 'hdbtabledata') continue;
      for (const h of this.sitesOf(file, target.column).headers) if (this.objects.verdict(h.ref, file.file, all)) out.add(h.dataFile);
    }
    return [...out];
  }

  /** The columns whose name the rename changes, with the views that a `*` passes each to. The target's comes first. */
  private renamedColumns(target: ColumnTarget): readonly RenamedColumn[] {
    let out = this.renamed.get(target);
    if (out) return out;
    const { objects, column } = target;
    const generated = new Map<string, { column: string; steps: number[]; objects: IndexedObject[]; several: Set<string> }>();
    const owners = new Set(objects.filter(isElementOwner).map((o) => this.keyOf(o)));
    if (owners.size > 0) {
      const types = this.index.cdsTypes();
      const last = lastStepOf(column);
      for (const o of this.index.objects()) {
        if (!isElementOwner(o)) continue;
        const key = this.keyOf(o);
        for (const c of o.columns ?? []) {
          if (!c.name.includes(last) || (c.name === column && owners.has(key))) continue;
          const origins = types.originsOf(o, c);
          const steps = origins.flatMap((places, i) => (places.some((p) => p.element === column && owners.has(this.keyOf(objectOfDefinition(p.definition, this.index)))) ? [i] : []));
          if (steps.length === 0) continue;
          const id = JSON.stringify([c.name, steps]);
          const group = generated.get(id) ?? { column: c.name, steps, objects: [], several: new Set() };
          group.objects.push(o);
          if (steps.some((i) => origins[i].length > 1)) group.several.add(key);
          generated.set(id, group);
        }
      }
    }
    const group = (name: string, own: readonly IndexedObject[], extra: Pick<RenamedColumn, 'steps' | 'own' | 'cdsOnly' | 'several'>): RenamedColumn => {
      const followed = this.followed(own, name);
      const keys = new Set([...own.map((o) => this.keyOf(o)), ...followed.keys()]);
      return { column: name, keys, followed, objects: [...own, ...[...followed.values()].map((f) => f.object)], ...extra };
    };
    const cdsOnly = owners.size > 0 && !objects.some((o) => this.columnNamed(o, column));
    out = [
      group(column, objects, { own: true, several: new Set(), ...(target.nested ? { steps: [column.split('.').length - 1] } : {}), ...(cdsOnly ? { cdsOnly: true as const } : {}) }),
      ...[...generated.values()].map((g) => group(g.column, g.objects, { steps: g.steps, several: g.several })),
    ];
    this.renamed.set(target, out);
    return out;
  }

  /** The header fields of the data files of `files` that the imports of `files` fill the column of one of `keys` from, by file. */
  private headerFields(column: string, files: readonly SiteFile[], keys: ReadonlySet<string>): Map<string, HeaderField[]> {
    const out = new Map<string, HeaderField[]>();
    for (const file of files) {
      if (file.languageId !== 'hdbtabledata') continue;
      for (const h of this.sitesOf(file, column).headers) {
        const data = files.find((f) => f.file === h.dataFile && f.languageId === DATA_FILE_LANGUAGE);
        const line = data && dataFileFacts(data.text).firstLine;
        if (!data || line === undefined || !this.objects.verdict(h.ref, file.file, keys)) continue;
        const field = csvHeaderFields(line, h.dialect)?.find((f) => f.name === column);
        if (!field) continue;
        // the index reads the first line without a byte order mark
        const shift = data.text.startsWith('\uFEFF') ? 1 : 0;
        const fields = out.get(data.file) ?? [];
        if (!fields.some((f) => f.start === field.start + shift)) fields.push({ start: field.start + shift, end: field.end + shift, quoted: field.quoted, dialect: h.dialect, path: data.path });
        out.set(data.file, fields);
      }
    }
    return out;
  }

  /**
   * The messages that a column is a property of the OData services of `files` and changes its name for their clients
   * (§8.10 OData properties): one per name that changes.
   */
  propertyNotes(target: ColumnTarget, files: readonly SiteFile[], typed: string): string[] {
    const next = this.parse(target, typed);
    if ('error' in next || next.name === (target.nested ? lastStepOf(target.column) : target.column)) return [];
    return this.renamedColumns(target).flatMap((c) => {
      const { column, keys, cdsOnly } = c;
      if (cdsOnly) return [];
      const paths = files
        .filter((f) => f.languageId === 'xsodata')
        .filter((f) =>
          this.sitesOf(f, column).exposed.some((e) => (e.with === undefined || e.with.includes(column)) && !e.without?.includes(column) && e.refs.some((r) => this.objects.verdict(r, f.file, keys)))
        )
        .map((f) => f.path);
      return paths.length > 0 ? [COLUMN_MESSAGES.property(column, newNameOf(c, next).name, paths)] : [];
    });
  }

  // ---- the views that a `*` passes the column to ---------------------------------------------------------------------

  /** The views whose column of the name comes from a `*` over the column of one of `objects`, also through other views. */
  private followed(objects: readonly IndexedObject[], column: string): Map<string, Followed> {
    const out = new Map<string, Followed>();
    const keys = new Set(objects.map((o) => this.keyOf(o)));
    const views = this.index.objects().filter((o) => o.kind === 'view' && !MODELED_VIEWS.has(o.language) && o.columns?.some((c) => c.name === column));
    for (let grown = true; grown; ) {
      grown = false;
      for (const view of views) {
        const key = this.keyOf(view);
        if (keys.has(key)) continue;
        const origin = this.starOrigin(view, column);
        if (origin && keys.has(this.keyOf(origin))) {
          keys.add(key);
          out.set(key, { object: view });
          grown = true;
        }
      }
    }
    return out;
  }

  /** Whether a `*` of the query of the view `view` gives it its column `column`. */
  private fromStar(view: IndexedObject, column: string): boolean {
    if (view.kind !== 'view') return false;
    const declared = this.index.contentOf(view.file)?.objects.find((o) => this.keyOf(o) === this.keyOf(view));
    const stars = new Set<number>();
    for (const b of declared?.query?.branches ?? []) if ('items' in b) for (const item of b.items) if (item.kind === 'star' && item.start !== undefined) stars.add(item.start);
    const built = this.index.objectsOf(view.file).find((o) => this.keyOf(o) === this.keyOf(view)) ?? view;
    const own = built.columns?.find((c) => c.name === column);
    return own?.nameStart !== undefined && stars.has(own.nameStart);
  }

  /** The object whose column `column` a `*` of the query of `view` gives it, or `undefined`. */
  private starOrigin(view: IndexedObject, column: string): IndexedObject | undefined {
    const query = this.index.contentOf(view.file)?.objects.find((o) => this.keyOf(o) === this.keyOf(view))?.query;
    if (!query || !this.fromStar(view, column)) return undefined;
    const result = queryColumns(query, new Map(), { object: (ref) => databaseObject(ref, this.index, undefined)?.result });
    const c = result?.columns.find((x) => x.name === column);
    return c?.origin && !c.renamed && c.origin.column.name === column ? c.origin.object : undefined;
  }

  // ---- references ----------------------------------------------------------------------------------------------------

  /** Whether `site` in `file` names the column of one of `keys`. */
  private verdict(site: ColumnSite, file: SiteFile, keys: ReadonlySet<string>): Verdict | undefined {
    const { owners } = site;
    if (!owners) return this.objects.verdict(site.ref, file.file, keys);
    const hits = owners.filter((o) => keys.has(this.keyOf(o)));
    return hits.length === 0 ? undefined : hits.length === owners.length ? 'definite' : 'several';
  }

  /** The references to the column `target` in `files`, in file order (§8.10 Find All References). */
  references(target: ColumnTarget, files: readonly SiteFile[], includeDeclaration: boolean): ReferenceLocation[] {
    const keys = new Set(target.objects.map((o) => this.keyOf(o)));
    const columns = this.renamedColumns(target).map((c) => ({ ...c, headers: this.headerFields(c.column, files, c.keys) }));
    const out: ReferenceLocation[] = [];
    for (const file of files) {
      const found: SiteRange[] = [];
      for (const c of columns) {
        if (!namedIn(file, c)) continue;
        const { definitions, sites } = this.sitesOf(file, c.column);
        found.push(...(c.headers.get(file.file) ?? []));
        if (includeDeclaration && c.own) for (const d of definitions) if (!d.implied && !d.unwritten && keys.has(this.keyOf(d.object))) found.push(d.written);
        for (const s of sites) if (!s.unwritten && s.column === c.column && this.verdict(s, file, c.keys)) found.push(s.written);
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

  // ---- rename --------------------------------------------------------------------------------------------------------

  /** The new name as typed, read as the name under the cursor is written (§8.10 new name). */
  private parse(target: ColumnTarget, typed: string): NewName | { readonly error: string } {
    const quoted = /^"((?:[^"]|"")+)"$/.exec(typed);
    const parsed = quoted ? { name: quoted[1].replace(/""/g, '"') } : target.exact ? { name: typed } : parseNewName(typed);
    if (!parsed) return { error: RENAME_MESSAGES.invalid(typed) };
    if (!parsed.name.trim()) return { error: COLUMN_MESSAGES.empty };
    if (parsed.name.includes('.') && target.objects.some((o) => CDS_LANGUAGES.has(o.language))) return { error: COLUMN_MESSAGES.contains(parsed.name) };
    return quoted || target.exact ? { name: parsed.name } : parsed;
  }

  rename(target: ColumnTarget, files: readonly SiteFile[], typed: string): WorkspaceRenameResult {
    const refusal = this.refusal(target);
    if (refusal !== undefined) return { error: refusal };
    const next = this.parse(target, typed);
    if ('error' in next) return next;
    const old = target.nested ? lastStepOf(target.column) : target.column;
    const key = this.keyOf(target.objects[0]);
    // the header fields of data files, and the header names that read them (§8.10, header of a data file)
    const columns = this.renamedColumns(target).map((c) => ({ ...c, next: newNameOf(c, next), headers: next.name === old ? new Map<string, HeaderField[]>() : this.headerFields(c.column, files, c.keys) }));
    if (next.name !== old) {
      for (const { next: { name }, objects } of columns) {
        const o = objects.find((x) => this.columnOf(x, name) || this.definedIn(x, name, files));
        if (o) return { error: COLUMN_MESSAGES.exists(name, o.name, o.path) };
      }
    }
    const edits: RenameEdit[] = [];
    for (const file of files) {
      // the same name needs no mapping and no alias
      if (next.name === old && CALCULATION_VIEW_LANGUAGES.has(file.languageId)) continue;
      const changed: RenameEdit[] = [];
      const additions = new Map<number, { readonly edit: (elements: readonly string[]) => SiteEdit; readonly elements: string[]; confirmation?: string }>();
      const push = (edit: SiteEdit, confirmation?: string): void => {
        if (!changed.some((c) => c.start === edit.start)) changed.push({ file: file.file, ...edit, ...(confirmation !== undefined ? { confirmation } : {}) });
      };
      for (const c of columns) {
        const { column, next, headers } = c;
        if (!namedIn(file, c)) continue;
        const { definitions, sites, headerNames } = this.sitesOf(file, column);
        const add = (written: WrittenName, newText: string | undefined, confirmation?: string): void => {
          const { addition } = written;
          if (addition) {
            const group = additions.get(addition.at) ?? { edit: addition.edit, elements: [] };
            const element = addition.element(next);
            if (!group.elements.includes(element)) group.elements.push(element);
            group.confirmation ??= confirmation;
            additions.set(addition.at, group);
          } else push(newText === undefined ? written.edit(column.length, next) : { start: written.start, end: written.end, newText }, confirmation);
        };
        for (const field of headers.get(file.file) ?? []) {
          const newText = headerText(field, next.name);
          if (newText === undefined) return { error: COLUMN_MESSAGES.header(next.name, field.path) };
          push({ start: field.start, end: field.end, newText }, LABELS.header);
        }
        for (const h of headerNames) if (headers.has(h.dataFile)) push(h.written.edit(h.length, next), LABELS.headerName);
        for (const d of definitions) {
          if (!c.own || this.keyOf(d.object) !== key) continue;
          // `SELECT a FROM t` gives the view the column `a`: it gets an alias
          add(d.written, d.plain ? aliased(d, file.text.slice(d.written.start, d.written.end), rewritten(file.text, d.written, column.length, next)) : undefined);
        }
        for (const s of sites) {
          const verdict = s.column === column ? this.verdict(s, file, c.keys) : undefined;
          if (!verdict) continue;
          // a select item of a view keeps the column of the view
          const label = this.label(s, verdict, file, c);
          const old = file.text.slice(s.written.start, s.written.end);
          add(s.written, s.keeps && s.aliasAt === undefined ? aliased(s, rewritten(file.text, s.written, column.length, next), old) : undefined, label);
          if (s.aliasAt !== undefined) push({ start: s.aliasAt, end: s.aliasAt, newText: aliased(s, '', old) }, label);
        }
      }
      for (const { edit, elements, confirmation } of additions.values()) push(edit(elements), confirmation);
      edits.push(...changed);
    }
    const error = this.misread(files, edits, columns);
    return error ? { error } : { edits, files: [] };
  }

  /** Whether the file of `o`, one of `files`, defines the column `name`: the index has no hidden column of a view. */
  private definedIn(o: IndexedObject, name: string, files: readonly SiteFile[]): boolean {
    const file = CALCULATION_VIEW_LANGUAGES.has(o.language) ? files.find((f) => f.file === o.file) : undefined;
    return !!file && this.sitesOf(file, name).definitions.some((d) => this.keyOf(d.object) === this.keyOf(o));
  }

  private label(site: ColumnSite, verdict: Verdict, file: SiteFile, { followed, several }: RenamedColumn): string | undefined {
    if (verdict === 'copy') return LABELS.copy(site.ref.name);
    const read = this.objectsAt(site, file);
    if (verdict === 'several' || read.some((o) => several.has(this.keyOf(o)))) return LABELS.several;
    if (site.doubt !== undefined && site.doubt !== 'unsure' && site.doubt !== 'variable') return LABELS[site.doubt];
    const via = read
      .map((o) => followed.get(this.keyOf(o)))
      .find((f) => f !== undefined);
    if (via) return LABELS.star(via.object.name);
    if (site.doubt === 'unsure') return LABELS.unsure;
    if (site.doubt === 'variable') return LABELS.variable(file.text.slice(site.written.start, site.written.end));
    return undefined;
  }

  /**
   * The paths of `files` that the rename does not read and that write the column's name: as a whole word in its letter
   * case, as these files write a column (§8.10 columns, not read).
   */
  unread(target: ColumnTarget, files: readonly SiteFile[]): string[] {
    const word = wholeWord(target.nested ? lastStepOf(target.column) : target.column);
    return files.filter((f) => UNREAD.has(f.languageId) && word.test(f.text)).map((f) => f.path);
  }

  // ---- what the edits change -----------------------------------------------------------------------------------------

  /**
   * Reads the SQL files again with the certain `edits`, on an index that has them: every name of an old or a new name of
   * `columns` must read what it read before, a renamed column by its new name. The message of the first line where this
   * fails.
   */
  private misread(files: readonly SiteFile[], edits: readonly RenameEdit[], columns: readonly (RenamedColumn & { readonly next: NewName })[]): string | undefined {
    const certain = edits.filter((e) => e.confirmation === undefined);
    const doubtful = edits.filter((e) => e.confirmation !== undefined);
    const after = new Map<string, { text: string; shift: (offset: number) => number }>();
    for (const file of files) {
      const own = certain.filter((e) => e.file === file.file);
      if (own.length === 0) continue;
      after.set(file.file, applied(file.text, own));
    }
    if (after.size === 0) return undefined;
    const index = new SchemaIndex();
    index.useSystemViews((ref) => this.index.systemView(ref));
    index.usePlatforms(this.index.platforms);
    for (const key of this.index.keys()) index.set(key, this.index.contentOf(key)!);
    for (const file of files) {
      const changed = after.get(file.file);
      if (changed && this.index.has(file.file)) index.set(file.file, extractSchemaContent({ ...file, text: changed.text }));
    }
    /** An old or a new name -> the new one. */
    const names = new Map(columns.flatMap((c) => [c.column, c.next.name].map((name): [string, string] => [name, c.next.name])));
    const describe = (t: WorkspaceTarget | null, renaming: boolean): string => {
      if (!t) return '';
      if (t.type === 'object') return `object ${this.keyOf(t.object)}`;
      if (t.type === 'result') return 'result';
      const key = this.keyOf(t.object);
      const changed = renaming ? columns.find((c) => c.column === t.column.name && c.keys.has(key)) : undefined;
      const name = changed?.next.name ?? t.column.name;
      return `column ${key} ${name}`;
    };
    for (const file of files) {
      const own = CALCULATION_VIEW_LANGUAGES.has(file.languageId) ? certain.filter((e) => e.file === file.file) : [];
      for (const c of own.length > 0 ? columns : []) {
        if (c.cdsOnly) continue;
        const error = this.misreadView(file, own, c.column, c.next.name);
        if (error !== undefined) return error;
      }
      if (!SQL.has(file.languageId) || isKeyValueArtifact(file.languageId, file.text)) continue;
      const changed = after.get(file.file);
      const before = new WorkspaceTargets(file.text, this.index);
      const later = new WorkspaceTargets(changed?.text ?? file.text, index);
      const shift = changed?.shift ?? ((offset: number): number => offset);
      const skipped = doubtful.filter((e) => e.file === file.file);
      for (const t of before.code) {
        if (t.type !== 'word' && t.type !== 'qident') continue;
        const name = t.text.startsWith('"') ? t.text.slice(1, -1).replace(/""/g, '"') : t.text.toUpperCase();
        const next = names.get(name);
        if (next === undefined) continue;
        // the edit of a name in quotes starts after the quote
        if (skipped.some((e) => e.start < t.end && e.end > t.start)) continue;
        if (describe(before.at(t.start), true) !== describe(later.at(shift(t.start)), false)) return COLUMN_MESSAGES.misread(next, lineOf(file.text, t.start), file.path);
      }
    }
    return undefined;
  }
}
