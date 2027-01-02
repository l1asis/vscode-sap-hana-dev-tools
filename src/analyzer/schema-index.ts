/**
 * The workspace schema index: database objects that the files of the workspace define, with their columns and
 * parameters, and the name lookup that resolves references and synonyms (docs/specs/diagnostics/workspace-index.md
 * §1, §3). Pure TypeScript, no VS Code dependency.
 */
import { CDS_LANGUAGES, CdsTypeTable, contributesCdsTypes } from './cds-columns';
import { PathMap } from './path-map';
import { selectListTypes } from './sqlscript-types';
import { ALL_PLATFORMS, type PlatformId } from './target-platforms';
import {
  columnsOfObject,
  objectsRead,
  queryColumns,
  queryKey,
  withColumnList,
  type QueryShape,
  type QuerySource,
  type ResultColumn,
  type ResultColumns,
  type SystemView,
  type SystemViewReader,
} from './query-columns';

export type IndexedObjectKind = 'table' | 'view' | 'tableType' | 'procedure' | 'function' | 'library' | 'synonym' | 'sequence';

/** The language of `.sql` scripts, whose objects count only when no artifact defines the name (§3.2). */
export const SCRIPT_LANGUAGE = 'hanasql';

/** The schema of the views that the XS Classic repository creates from modeled views, as `<package>/<view>` `[XSC]` (§2.11). */
export const REPOSITORY_SCHEMA = '_SYS_BIC';

/** The views of the SAP HANA modelers, by the language of their file, and what they are called (§2.11, §2.16). */
export const MODELED_VIEWS: ReadonlyMap<string, string> = new Map([
  ['calculationview', 'calculation view'],
  ['hdbcalculationview', 'calculation view'],
  ['attributeview', 'attribute view'],
  ['analyticview', 'analytic view'],
]);

/** The languages of calculation views. */
export const CALCULATION_VIEW_LANGUAGES: ReadonlySet<string> = new Set(['calculationview', 'hdbcalculationview']);

/** The user-defined type of a CDS element, as the file names it (§2.4). */
export interface CdsTypeReference {
  /** `<namespace>::<path>`. */
  readonly name: string;
  /** `type of <element>`: the path is that of an element. */
  readonly of?: true;
}

/** The foreign key of a managed CDS association (§2.4). */
export interface CdsAssociationReference {
  /** The target entity: `<namespace>::<path>`. */
  readonly target: string;
  /**
   * The elements that the association lists, with the name each gives its column; absent for the key of the target. No
   * `as`: a path of several steps without an alias, whose column name is not certain.
   */
  readonly elements?: readonly { readonly path: string; readonly as?: string }[];
}

/**
 * Where a column of a calculation view gets its type from (§2.11): a type that the file states, or a column of a data
 * source. `summed`: `sum` aggregates it on the way.
 */
export type ColumnTypeSource = ({ readonly type: string } | { readonly object: ObjectReference; readonly column: string }) & { readonly summed?: true };

export interface IndexedColumn {
  /** Normalized name (§3.1). */
  readonly name: string;
  /** The declared type as written, white space collapsed; `''` when unknown. */
  readonly type: string;
  /**
   * Elements of CDS entities, structured types and views: the SQL type of the column, `''` when the element is one
   * column whose SQL type is not certain. Absent when the element may stand for several columns, and outside CDS (§2.4).
   */
  readonly sqlType?: string;
  /** A view column that comes from a system view: what the diagnostics rely on of its type (type-rules.md §6.4). */
  readonly certainType?: string;
  /** Only in what a file contributes: the index gives its objects with the columns that the type stands for (§3.6). */
  readonly typeRef?: CdsTypeReference;
  /** Like `typeRef`: the column stands for those of the foreign key of a managed association (§3.7). */
  readonly association?: CdsAssociationReference;
  /**
   * Like `typeRef`, a column of a calculation view without a type in the file: the index gives it the type that all of
   * these have (§2.11). Absent when the type is not known.
   */
  readonly typeSources?: readonly ColumnTypeSource[];
  readonly key: boolean;
  readonly notNull: boolean;
  /** A column of a SQL table that a `*` does not give (`HIDDEN`, §2.1). */
  readonly hidden?: true;
  /** A column of a SQL table or CDS entity that the database fills: `GENERATED ...` or an expression (§2.1, §2.4). */
  readonly generated?: true;
  /** What the file says about the column, on one line (§2.17); {@link SchemaIndex.commentOf} reads the other places too. */
  readonly comment?: string;
  /** The name in the file; absent when the column comes from a string. */
  readonly nameStart?: number;
  readonly nameEnd?: number;
}

/** A dimension view of a star join or an analytic view, whose columns the view also returns (§2.11, §2.16). */
export interface IndexedSharedDimension {
  /** Absent when the file names no view. */
  readonly target?: ObjectReference;
  /** The columns that the star join renames, or hides. */
  readonly columns: readonly { readonly name: string; readonly alias?: string; readonly hidden?: true }[];
}

export type ParameterMode = 'IN' | 'OUT' | 'INOUT';

/** A result that comes from a query with an `ORDER BY` at its own level (§2.7). */
export interface ResultOrder {
  /** What a query reading the result writes after `ORDER BY` for the same order; absent when the items are no result columns. */
  readonly items?: string;
  /**
   * A result of a table type, which the file does not name the columns of: the table type, the number of select items,
   * and each `ORDER BY` item's select position with its `ASC` / `DESC` and `NULLS` text. A reader names the positions by
   * the columns of the table type.
   */
  readonly positions?: {
    readonly type: ObjectReference;
    readonly width: number;
    readonly items: readonly { readonly column: number; readonly mods: string }[];
  };
}

export interface IndexedParameter {
  readonly name: string;
  /** The name as written, without the double quotes of a delimited name. */
  readonly written: string;
  readonly mode: ParameterMode;
  readonly type: string;
  readonly hasDefault: boolean;
  /** An `OUT` / `INOUT` parameter of a procedure that the body assigns once from a sorting query (§2.7). */
  readonly order?: ResultOrder;
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** An input parameter of a calculation view (§2.11). */
export interface IndexedInputParameter {
  /** As the file writes it: case-sensitive, without `$$`. */
  readonly name: string;
  /** `''` when the file states none. */
  readonly type: string;
  readonly mandatory: boolean;
  /** One string holds several values. */
  readonly multiple?: true;
  /** `expression`: the language of a default that is an expression, `''` when the file names none. */
  readonly defaultValue?: { readonly text: string; readonly expression?: string };
  /** The table, procedure or function that gives the value, as written. */
  readonly derivedFrom?: string;
  /** The value of the `id` in the file. */
  readonly nameStart: number;
  readonly nameEnd: number;
}

export interface IndexedMember {
  readonly kind: 'procedure' | 'function';
  readonly name: string;
  readonly access: 'PUBLIC' | 'PRIVATE' | null;
  readonly parameters: readonly IndexedParameter[];
  /** `false` when the parameter list could not be read in full (§2.3); absent when it was. */
  readonly parametersComplete?: boolean;
  readonly returns?: string;
  /** The table type a table function names after `RETURNS` (`RETURNS "S"."p::tt"`). */
  readonly returnTableType?: ObjectReference;
  readonly start: number;
  readonly end: number;
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** A variable of a library (§2.3). */
export interface IndexedVariable {
  /** Normalized. */
  readonly name: string;
  readonly access: 'PUBLIC' | 'PRIVATE' | null;
  /** The name as written, quotes included. */
  readonly nameStart: number;
  readonly nameEnd: number;
}

export interface SynonymTarget {
  readonly object: string;
  readonly schema?: string;
  readonly database?: string;
  readonly logicalSchema?: string;
  /** The remote source of an object in another system. */
  readonly remote?: string;
}

/** What declares a relation of a table or view (§2.8); `view-source` is a dependency: the view reads the target. */
export type ModelRelationKind = 'foreign-key' | 'managed-association' | 'unmanaged-association' | 'view-source';

/** What a procedure, function or library does with the target (§2.14). */
export type RoutineRelationKind = 'reads' | 'writes' | 'calls' | 'parameter-type' | 'uses-sequence';

export type RelationKind = ModelRelationKind | RoutineRelationKind;

export type ReferentialAction = 'CASCADE' | 'RESTRICT' | 'SET NULL' | 'SET DEFAULT';

/** A declared cardinality; `*` is no limit. */
export interface RelationCardinality {
  readonly sourceMax?: number | '*';
  readonly targetMin?: number;
  readonly targetMax: number | '*';
}

/** A relation from the object that declares it to another object (§1.3). */
export interface IndexedRelation {
  readonly kind: RelationKind;
  /** The constraint's or association's name, normalized. */
  readonly name?: string;
  readonly target: ObjectReference;
  /** The target as the file writes it. */
  readonly written: string;
  /** Matched columns, normalized; with `targetColumns`, the columns at one position belong together. */
  readonly sourceColumns?: readonly string[];
  /** Absent when the file does not write them: {@link SchemaIndex.relations} reads the target's key. */
  readonly targetColumns?: readonly string[];
  readonly cardinality?: RelationCardinality;
  /** The `ON` condition of an unmanaged association, on one line. */
  readonly condition?: string;
  /** `false` when the columns are only a part of what an unmanaged association selects its target rows by (§2.8). */
  readonly pairsComplete?: false;
  readonly onUpdate?: ReferentialAction;
  readonly onDelete?: ReferentialAction;
  /** A CDS `composition`. */
  readonly composition?: true;
  /** A managed association declared with `key`: the columns it generates are key columns. */
  readonly key?: true;
  /** A relation of a database catalog: the name that the routine gives the target (`docs/specs/connectivity/catalog-diagram.md` §3.3). */
  readonly named?: ObjectReference;
  /** A `reads` of a database catalog, which does not say whether the routine also writes. */
  readonly unclear?: true;
  readonly start: number;
  readonly end: number;
}

/** A relation of a table that another file defines (`.hdbconstraint`). */
export interface ExternalRelation extends IndexedRelation {
  /** The table the constraint is declared on. */
  readonly source: ObjectReference;
  readonly file: string;
  readonly root: string;
  readonly path: string;
  readonly language: string;
}

/** A relation with the objects and columns that the index knows for it (§3.4). */
export interface ResolvedRelation {
  readonly relation: IndexedRelation | ExternalRelation;
  /** The object that declares the relation; absent when a `.hdbconstraint` names a table the index does not hold. */
  readonly source?: IndexedObject;
  /** The target after synonyms; absent when the index does not hold it. */
  readonly target?: IndexedObject;
  /** The synonyms passed on the way to `target`. */
  readonly via: readonly IndexedObject[];
  readonly sourceColumns?: readonly string[];
  readonly targetColumns?: readonly string[];
  /** An end of a relation other than a `view-source` matches several objects that do not have the same columns. */
  readonly uncertain?: true;
}

export interface IndexedObject {
  readonly kind: IndexedObjectKind;
  /** Before the last `::`; `''` without `::`; `null` when the file does not write the name (§2.5). */
  readonly namespace: string | null;
  /** After the last `::`, normalized. */
  readonly name: string;
  readonly schema: string | null;
  /** What the file says about a table, view or table type, on one line (§2.17). */
  readonly comment?: string;
  /** SQL and CDS views: the comments of columns, by name; the columns may come from a `*` (§2.17). */
  readonly columnComments?: ReadonlyMap<string, string>;
  readonly columns?: readonly IndexedColumn[];
  /**
   * The query of a view. Only in what a file contributes: the index gives its views with the types and columns that the
   * query reads from other objects (§3.8).
   */
  readonly query?: QueryShape;
  /** `false` when the column list misses columns (`*`, an unnamed select item). */
  readonly columnsComplete?: boolean;
  /** `false` when the columns may stand in another order in the catalog: a CDS entity (§2.4, §3.7). */
  readonly columnsOrdered?: false;
  /** The database may have other columns: a calculation view (§2.11), or a `*` of a view reads a system view (§3.8). */
  readonly columnsRevisable?: true;
  /**
   * The dimension views of a star join or an analytic view. Only in what a file contributes, where `columns` and `columnsComplete` are about
   * the columns that the file lists: the index adds those of the dimensions (§2.11).
   */
  readonly sharedDimensions?: readonly IndexedSharedDimension[];
  /** The key columns in the order of the key constraint, when the file lists them. */
  readonly primaryKey?: readonly string[];
  /**
   * Tables: the columns of each unique constraint and unique index that the file declares (§2.9), of a CDS entity the
   * paths of the elements: {@link SchemaIndex.uniqueKeys} gives their columns. Absent without one.
   */
  readonly uniqueKeys?: readonly (readonly string[])[];
  /** Table types: a `SEARCH KEY` sorts the rows of a variable of the type (§2.1). */
  readonly searchKey?: true;
  /** The relations a table or view declares (§2.8), and those of a routine or library (§2.14); absent when there are none. */
  readonly relations?: readonly IndexedRelation[];
  /** A routine or library that runs SQL built at run time: the objects of that SQL are not in `relations` (§2.14). */
  readonly dynamicSql?: true;
  readonly parameters?: readonly IndexedParameter[];
  /** `false` when the parameter list could not be read in full (§2.3); absent when it was. */
  readonly parametersComplete?: boolean;
  /** The input parameters of a calculation view, in file order (§2.11). */
  readonly inputParameters?: readonly IndexedInputParameter[];
  /** A scalar function's return type as written; `TABLE` for a table function. */
  readonly returns?: string;
  /** The table type a table function names after `RETURNS` (`RETURNS "S"."p::tt"`); its columns are the function's. */
  readonly returnTableType?: ObjectReference;
  /** A view or table function whose result comes from a sorting query (§2.7). */
  readonly order?: ResultOrder;
  readonly members?: readonly IndexedMember[];
  /** The variables of a library. */
  readonly variables?: readonly IndexedVariable[];
  readonly target?: SynonymTarget;
  /**
   * `false` for an object of a script that a statement may drop or change (§2.10): the features show it, but nothing
   * that a diagnostic reports relies on it.
   */
  readonly certain?: false;
  /** An object of a database catalog: the name of the connection (`docs/specs/connectivity/editor-catalog.md` §1). */
  readonly connection?: string;
  /** The file's URI (or another key that identifies it). */
  readonly file: string;
  /** The workspace folder's URI; `''` outside the workspace. */
  readonly root: string;
  /** Relative to the workspace folder, `/` separated; the file name alone outside the workspace. */
  readonly path: string;
  readonly language: string;
  readonly start: number;
  readonly end: number;
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** A CDS `type` (§1.4): the structure of `columns`, or another type (`derived`). */
export interface IndexedCdsType {
  readonly namespace: string;
  /** `<context>.<type>`. */
  readonly name: string;
  readonly columns?: readonly IndexedColumn[];
  readonly columnsComplete?: boolean;
  /** The type that `type <name> : <type>;` names, as a column without a name. */
  readonly derived?: IndexedColumn;
  readonly file: string;
  readonly root: string;
  /** The definition, from `type` (`table type`) to its closing `;` or `}`. */
  readonly start: number;
  readonly end: number;
  /** The name as written, without the names of the contexts around it. */
  readonly nameStart: number;
  readonly nameEnd: number;
}

/** An entry of a `.hdbsynonymconfig` or `.hdbprojectionviewconfig`: the target of the synonym or projection view `fullName`. */
export interface SynonymConfiguration {
  readonly fullName: string;
  readonly target: SynonymTarget;
  readonly file: string;
}

/** A unique index of a table that another file defines (`.hdbindex`, §2.9). */
export interface ExternalUniqueKey {
  readonly table: ObjectReference;
  readonly columns: readonly string[];
  readonly file: string;
  readonly root: string;
}

/** What a `COMMENT ON` of a script says about a table or view that the script does not create, or about its column (§2.17). */
export interface ExternalComment {
  readonly object: ObjectReference;
  readonly column?: string;
  readonly text: string;
  readonly root: string;
}

/** A data file of `.hdbtabledata` imports (§2.13): no object, the facts that the table data checks read. */
export interface IndexedDataFile {
  readonly file: string;
  readonly root: string;
  readonly path: string;
  /** The text up to the first line end, without a byte order mark; absent when it is not known. */
  readonly firstLine?: string;
  /** A `#` line of the file names `multi_key_separator`. */
  readonly multiKey?: true;
}

/** A `.hdiconfig` file (§2.15). */
export interface IndexedHdiConfig {
  readonly file: string;
  readonly root: string;
  readonly path: string;
  /** Absent for a file that is not read: a binary one, or one of more than 5 MiB. */
  readonly text?: string;
}

/** The columns and keys of a table whose keys are certain (§3.9). */
export interface TableKeys {
  readonly columns: readonly string[];
  /** Absent for a table without a primary key. */
  readonly primary?: readonly string[];
  /** The primary key, the unique constraints and the unique indexes. */
  readonly all: readonly (readonly string[])[];
}

/** What a file contributes to the index. */
export interface FileSchemaContent {
  readonly objects: readonly IndexedObject[];
  readonly configurations?: readonly SynonymConfiguration[];
  /** The relations of a `.hdbconstraint` file (§2.8). */
  readonly relations?: readonly ExternalRelation[];
  /** The unique index of an `.hdbindex` file (§2.9). */
  readonly uniqueKeys?: readonly ExternalUniqueKey[];
  /** The entities, views and types of other files that the file adds columns to (§3.5). */
  readonly extensions?: readonly ObjectReference[];
  /** The CDS types the file defines (§1.4). */
  readonly types?: readonly IndexedCdsType[];
  /** The names, with their namespace, of the objects that a script alters or renames (§2.10). */
  readonly changed?: readonly string[];
  /** The names, with their namespace, of the tables to which a script adds a key that the index does not give them (§2.10). */
  readonly keyed?: readonly string[];
  /** The comments that a script gives to the tables and views of other files (§2.17). */
  readonly comments?: readonly ExternalComment[];
  /** A namespace the file declares for its own folder (§3.2 package of a file). */
  readonly declaredNamespace?: string;
  /** What the index keeps of a data file (§2.13). */
  readonly dataFile?: IndexedDataFile;
  /** The build plug-in configuration of the file's folder (§2.15). */
  readonly hdiConfig?: IndexedHdiConfig;
}

/** A reference as written in the source: the name parts after normalization. */
export interface ObjectReference {
  readonly schema?: string;
  /** The last part: `<namespace>::<name>` or `<name>`. */
  readonly name: string;
}

/** The catalog of a database as the source of what no file defines (`docs/specs/connectivity/editor-catalog.md` §1). */
export interface CatalogReader {
  /**
   * The object that `ref` names, or nothing. `isSystemView`: the extension knows the name as that of a system view, so a
   * public synonym does not count.
   */
  lookup(ref: ObjectReference, isSystemView: boolean): readonly IndexedObject[];
  /** For a check: only a name whose object is certain counts (§2 there). */
  readonly certain: boolean;
}

// ---- names (§3.1) ------------------------------------------------------------------------------------------------

/** A part as written (`"a""b"` or `orders`) -> normalized (`a"b`, `ORDERS`). */
export function normalizeNamePart(written: string): string {
  if (written.length >= 2 && written.startsWith('"') && written.endsWith('"')) return written.slice(1, -1).replace(/""/g, '"');
  return written.toUpperCase();
}

const PLAIN = /^[A-Z_][A-Z0-9_#$]*$/;

/** A normalized part written back as a reference part: bare when it is an upper-case identifier, else quoted. */
export function quoteNamePart(name: string): string {
  return PLAIN.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

/** `<namespace>::<name>` split at the last `::`; `namespace` is `''` without `::`. */
export function splitFullName(full: string): { namespace: string; name: string } {
  const sep = full.lastIndexOf('::');
  return sep < 0 ? { namespace: '', name: full } : { namespace: full.slice(0, sep), name: full.slice(sep + 2) };
}

/** The folders of `path` (without the file name). */
export function foldersOf(path: string): string[] {
  const parts = path.split('/').filter(Boolean);
  parts.pop();
  return parts;
}

/** The base name of `path` without its last extension. */
export function baseNameOf(path: string): string {
  const file = path.split('/').pop() ?? '';
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

/** `true` when the dotted `namespace` names the last folders of `folders`. */
function namespaceEndsFolders(namespace: string, folders: readonly string[]): boolean {
  if (!namespace) return false;
  const parts = namespace.split('.');
  if (parts.length > folders.length) return false;
  const tail = folders.slice(folders.length - parts.length);
  return parts.every((p, i) => p === tail[i]);
}

/** `true` when the dotted package `name` names the last folders of the file `path` (§3.2). */
export const folderIsPackage = (name: string, path: string): boolean => namespaceEndsFolders(name, foldersOf(path));

/** The folders from a workspace folder down to the root of the XS Classic repository, by the key of the workspace folder. */
export type PackageRoots = ReadonlyMap<string, readonly string[]>;

export interface RepositoryPackage {
  readonly name: string;
  /** The setting, the namespaces in the files, or the workspace folder alone: the last two are guesses. */
  readonly from: 'setting' | 'namespaces' | 'folder';
}

/** The folders of the setting `hanasql.repositoryRoot`; `undefined` when it is not set or leads out of the workspace folder. */
export function packageRootFolders(setting: unknown): string[] | undefined {
  if (typeof setting !== 'string' || !setting.trim()) return undefined;
  const path = setting.trim().replace(/\\/g, '/');
  const folders = path.split('/').filter((part) => part !== '' && part !== '.');
  return /^(?:\/|[A-Za-z]:)/.test(path) || folders.includes('..') ? undefined : folders;
}

// ---- the store (§1.2) --------------------------------------------------------------------------------------------

interface FileEntry {
  readonly content: FileSchemaContent;
  readonly order: number;
}

/** The object that an end of a relation stands for (§3.4); `uncertain`: several with different columns match as well. */
type RelationEnd = ReturnType<SchemaIndex['follow']> & { readonly uncertain: boolean };

/** An object that the index gives: a copy of what its file declares, so that the columns of a view can be set once. */
type BuiltObject = { -readonly [K in keyof IndexedObject]: IndexedObject[K] };

/** The types that `SUM` gives back as they are; it widens the smaller integers. */
const SUM_KEEPS = /^(?:INT|INTEGER|BIGINT|DEC|DECIMAL|REAL|DOUBLE|FLOAT)\b/i;
/** `decimal(15,2)` and `DECIMAL(15, 2)` are one type. */
const sameType = (a: string, b: string): boolean => a.replace(/ /g, '').toUpperCase() === b.replace(/ /g, '').toUpperCase();

/** `true` when the index works out columns or types of the view `o` from the objects that it reads (§2.11, §3.8). */
const readsColumns = (o: IndexedObject): boolean => !!o.query || !!o.sharedDimensions || (o.kind === 'view' && !!o.columns?.some((c) => c.typeSources));

/** The view `o` with the columns that its file declares, before the index works out the rest. */
function declaredView({ query: _, sharedDimensions, ...o }: IndexedObject): BuiltObject {
  return {
    ...o,
    ...(o.columns?.some((c) => c.typeSources) ? { columns: o.columns.map(({ typeSources: _s, ...c }) => c) } : {}),
    ...(sharedDimensions ? { columnsComplete: false } : {}),
  };
}

/** The kinds that a query reads nothing from. */
export const NOT_READ: ReadonlySet<IndexedObjectKind> = new Set(['tableType', 'procedure', 'library', 'sequence']);

const TABLES: ReadonlySet<IndexedObjectKind> = new Set(['table', 'view', 'synonym']);
/** The kinds of the target of a relation (§3.4), a synonym of one included. */
const TARGET_KINDS: Readonly<Record<RelationKind, ReadonlySet<IndexedObjectKind>>> = {
  'foreign-key': TABLES,
  'managed-association': TABLES,
  'unmanaged-association': TABLES,
  'view-source': new Set([...TABLES, 'function']),
  reads: new Set([...TABLES, 'function']),
  writes: TABLES,
  // a table or view that takes arguments: `relations()` leaves the call out
  calls: new Set([...TABLES, 'procedure', 'function', 'library']),
  'parameter-type': new Set([...TABLES, 'tableType']),
  'uses-sequence': new Set(['sequence', 'synonym']),
};

/** The relations by which a query joins two tables (§6.8). */
const JOIN_KINDS: ReadonlySet<RelationKind> = new Set(['foreign-key', 'managed-association', 'unmanaged-association']);

const isScript = (o: Pick<IndexedObject, 'language'> | undefined): boolean => o?.language === SCRIPT_LANGUAGE;

/** A view of the XS Classic repository, which the catalog names `<package>/<view>` (§2.11). */
export const isRepositoryView = (o: IndexedObject): boolean => o.kind === 'view' && o.namespace === null && o.schema === REPOSITORY_SCHEMA;

/** The object `target` names in this database, or `undefined` when the files do not say it or it is elsewhere (§3.3). */
function localReference(target: SynonymTarget | undefined): ObjectReference | undefined {
  if (!target || target.database !== undefined || target.logicalSchema !== undefined || target.remote !== undefined) return undefined;
  return { ...(target.schema !== undefined ? { schema: target.schema } : {}), name: target.object };
}

/** The projection view `o` with the object that its configuration reads instead of the one after `FROM` (§2.1). */
function configured(o: IndexedObject, target: SynonymTarget): IndexedObject {
  const ref = localReference(target);
  const read = ({ ref: _, ...source }: QuerySource): QuerySource => ({ ...source, ...(ref ? { ref } : {}) });
  const { query, relations, ...rest } = o;
  return {
    ...rest,
    ...(query ? { query: { ...query, branches: query.branches.map((b) => ('items' in b ? { ...b, sources: b.sources.map(read) } : b)) } } : {}),
    ...(relations ? { relations: relations.map((r) => (r.kind === 'view-source' ? { ...r, target: ref ?? { name: '' }, written: target.object } : r)) } : {}),
  };
}

/** The object `o` of a script whose definition another statement changes (§2.10): its file knows it in part. */
function altered({ query: _, ...o }: IndexedObject): IndexedObject {
  return { ...o, certain: false, ...(o.columns ? { columnsComplete: false } : {}) };
}

/** The matches `found` of a reference written in `at`: those of its file come first, then of its workspace folder (§3.4). */
export function nearest(found: readonly IndexedObject[], at: Pick<IndexedObject, 'file' | 'root'>): readonly IndexedObject[] {
  return [found.filter((o) => o.file === at.file), found.filter((o) => o.root === at.root)].find((l) => l.length > 0) ?? found;
}

/** Those of `found` that a file of its own defines, the objects of scripts only without any. */
function preferArtifacts(found: IndexedObject[]): IndexedObject[] {
  const artifacts = found.filter((o) => !isScript(o));
  return artifacts.length > 0 ? artifacts : found;
}

export class SchemaIndex {
  private files = new PathMap<FileEntry>();
  /** The index of the files alone, when this one also reads the `catalog`. */
  private base: SchemaIndex | undefined;
  private catalog: CatalogReader | undefined;
  private counter = 0;
  private generation = 0;
  private cache: {
    objects: IndexedObject[];
    byName: Map<string, IndexedObject[]>;
    configs: Map<string, SynonymTarget>;
    roots: Map<string, readonly string[]>;
    /** What a file declares -> the object that the index gives for it. */
    built: Map<IndexedObject, IndexedObject>;
    /** The views whose columns are still to be worked out, with what their files declare. */
    views: Map<IndexedObject, { object: BuiltObject; declared: IndexedObject }>;
    readers?: Map<string, Set<string>>;
    /** The foreign keys and associations from and to an object. */
    related?: Map<IndexedObject, ResolvedRelation[]>;
    /** The unique indexes of other files, by table. */
    unique?: Map<IndexedObject, (readonly string[])[]>;
    /** The names of the tables to which a script adds a key that the index does not give them. */
    keyed?: ReadonlySet<string>;
    /** The comments that the scripts give to objects of other files; that of the object itself has the key `''`. */
    comments?: Map<IndexedObject, Map<string, string>>;
  } | null = null;
  private systemViews: SystemViewReader | undefined;
  private targets: readonly PlatformId[] = ALL_PLATFORMS;
  private cdsTable: CdsTypeTable | null = null;
  private extended: { version: number; objects: ReadonlySet<IndexedObject> } | null = null;
  private factsCache: { version: number; dataFiles: readonly IndexedDataFile[]; roots: ReadonlySet<string>; hdiConfigs: ReadonlyMap<string, IndexedHdiConfig> } | null = null;
  private isComplete = false;

  /** Replaces what `file` contributes. */
  set(file: string, content: FileSchemaContent): void {
    const prev = this.files.get(file);
    this.files.set(file, { content, order: prev?.order ?? this.counter++ });
    this.changed(prev?.content, content);
  }

  delete(file: string): boolean {
    const prev = this.files.get(file);
    if (prev) {
      this.files.delete(file);
      this.changed(prev.content);
    }
    return prev !== undefined;
  }

  /** `packageRoots`: per workspace folder, the folders down to the root of the repository that a setting names. */
  constructor(private readonly packageRoots: PackageRoots = new Map()) {}

  /** Sets the system views that the views of the index may read (§3.8); none without a reader. */
  useSystemViews(reader: SystemViewReader | undefined): void {
    if (reader === this.systemViews) return;
    this.systemViews = reader;
    this.cache = null;
    this.generation++;
  }

  /** The target platforms, whose types the calculated columns of views have (§3.8). */
  get platforms(): readonly PlatformId[] {
    return this.targets;
  }

  /** Sets the target platforms; every platform without a call. */
  usePlatforms(platforms: readonly PlatformId[]): void {
    if (platforms.join() === this.targets.join()) return;
    this.targets = platforms;
    this.cache = null;
    this.generation++;
  }

  /**
   * This index with the catalog of a database behind it, to read from only: a name that no file defines, and the target of
   * a synonym, may be an object of the `catalog`. What the index works out for its files stays without it.
   */
  withCatalog(catalog: CatalogReader): SchemaIndex {
    const index = new SchemaIndex(this.packageRoots);
    index.base = this;
    index.files = this.files;
    index.systemViews = this.systemViews;
    index.targets = this.targets;
    index.catalog = catalog;
    return index;
  }

  /** What the catalog has for `ref`, which no file defines. */
  private inCatalog(ref: ObjectReference): readonly IndexedObject[] {
    const isSystemView = this.systemView(ref) !== undefined;
    if (!this.catalog || (isSystemView && ref.schema !== undefined)) return [];
    // the file of an object without a schema may be the newer version of this one
    if (this.catalog.certain && ref.schema !== undefined && this.matches({ name: ref.name }).some((o) => o.schema === null)) return [];
    return this.catalog.lookup(ref, isSystemView);
  }

  /** The system view that `ref` names by itself, whatever the index holds under the name (sql-intellisense.md §7.3). */
  systemView(ref: ObjectReference): SystemView | undefined {
    return this.systemViews?.(ref);
  }

  /**
   * The system view that an object of the index stands for: a synonym whose target has the schema of one (§3.3).
   * `reader`: the system views that count.
   */
  synonymView(o: IndexedObject, reader: SystemViewReader | undefined = this.systemViews): SystemView | undefined {
    const target = reader && this.localTarget(o);
    // without a schema, the target is an object of the container
    return target?.schema !== undefined ? reader!(target) : undefined;
  }

  private changed(...contents: (FileSchemaContent | undefined)[]): void {
    this.cache = null;
    this.generation++;
    if (contents.some(contributesCdsTypes)) this.cdsTable = null;
  }

  /** The CDS types and entities of all files now; a later change of the index gives another table. */
  cdsTypes(): CdsTypeTable {
    if (this.base) return this.base.cdsTypes();
    return (this.cdsTable ??= new CdsTypeTable([...this.files.values()].map((e) => e.content)));
  }

  /** Removes every file whose key starts with `prefix` followed by `/` (or equals it). */
  deleteUnder(prefix: string): void {
    for (const key of this.keysUnder(prefix)) this.delete(key);
  }

  /** The keys of the files the index holds. */
  keys(): string[] {
    return [...this.files.keys()];
  }

  /** Whether a key starts with `prefix` followed by `/`, or equals it. */
  hasUnder(prefix: string): boolean {
    return this.files.hasUnder(prefix);
  }

  /** The keys that start with `prefix` followed by `/`, or equal it. */
  keysUnder(prefix: string): string[] {
    return this.files.keysUnder(prefix);
  }

  /**
   * `true` when the index holds every file of the workspace: its build ended without reaching the file limit (§4.1).
   * Updates keep it.
   */
  get complete(): boolean {
    return this.base ? this.base.complete : this.isComplete;
  }

  /** Marks the index as complete or not (§4.1). */
  markComplete(complete = true): void {
    this.isComplete = complete;
  }

  /** The data files of the index (§2.13), in file order. */
  dataFiles(): readonly IndexedDataFile[] {
    return this.fileFacts().dataFiles;
  }

  /** The workspace folders (`root`) of the files of the index; `''` stands for files outside them. */
  roots(): ReadonlySet<string> {
    return this.fileFacts().roots;
  }

  /** The `.hdiconfig` files of the workspace folders (§2.15), by the key of their folder. */
  hdiConfigs(): ReadonlyMap<string, IndexedHdiConfig> {
    return this.fileFacts().hdiConfigs;
  }

  private fileFacts(): NonNullable<SchemaIndex['factsCache']> {
    if (this.base) return this.base.fileFacts();
    if (this.factsCache?.version !== this.generation) {
      const entries = [...this.files.values()].sort((a, b) => a.order - b.order);
      const dataFiles: IndexedDataFile[] = [];
      const roots = new Set<string>();
      const hdiConfigs = new Map<string, IndexedHdiConfig>();
      for (const { content } of entries) {
        const config = content.hdiConfig;
        if (config?.root) hdiConfigs.set(config.file.replace(/[\\/][^\\/]*$/, ''), config);
        if (content.dataFile) {
          dataFiles.push(content.dataFile);
          roots.add(content.dataFile.root);
        }
        for (const o of content.objects) roots.add(o.root);
      }
      this.factsCache = { version: this.generation, dataFiles, roots, hdiConfigs };
    }
    return this.factsCache;
  }

  clear(): void {
    this.isComplete = false;
    this.files.clear();
    this.cache = null;
    this.cdsTable = null;
    this.generation++;
  }

  /** Changes with every `set`, `delete` and `clear`: a value derived from the index is current while it stays. */
  get version(): number {
    return this.base ? this.base.version : this.generation;
  }

  /** What `file` contributes, as it was set, or `undefined` when the index does not hold it. */
  contentOf(file: string): FileSchemaContent | undefined {
    return this.files.get(file)?.content;
  }

  has(file: string): boolean {
    return this.files.has(file);
  }

  get size(): number {
    return this.files.size;
  }

  /** The objects of one file. `content`: what the file contributes now, when the index may hold an older state of it. */
  objectsOf(file: string, content: FileSchemaContent | undefined = this.contentOf(file)): readonly IndexedObject[] {
    if (!content) return [];
    if (content !== this.contentOf(file)) {
      if (!contributesCdsTypes(content) && !content.objects.some(readsColumns)) return content.objects;
      const ahead = new SchemaIndex(this.packageRoots);
      ahead.useSystemViews(this.systemViews);
      ahead.usePlatforms(this.targets);
      for (const [key, e] of this.files) ahead.set(key, e.content);
      ahead.set(file, content);
      return ahead.objectsOf(file);
    }
    const { built } = this.build();
    return content.objects.map((o) => built.get(o)!);
  }

  /** The contents in file order, those of scripts after all others: they count last (§3.2). */
  private entries(): FileEntry[] {
    return [...this.files.values()].sort((a, b) => Number(isScript(a.content.objects[0])) - Number(isScript(b.content.objects[0])) || a.order - b.order);
  }

  private build(): NonNullable<SchemaIndex['cache']> {
    if (this.base) return this.base.build();
    if (this.cache) return this.cache;
    const entries = this.entries();
    const objects: IndexedObject[] = [];
    const byName = new Map<string, IndexedObject[]>();
    const configs = new Map<string, SynonymTarget>();
    const roots = new Map<string, readonly string[]>();
    const built = new Map<IndexedObject, IndexedObject>();
    const views: NonNullable<SchemaIndex['cache']>['views'] = new Map();
    const types = this.cdsTypes();
    for (const e of entries) for (const c of e.content.configurations ?? []) if (!configs.has(c.fullName)) configs.set(c.fullName, c.target);
    const changed = new Set(entries.flatMap((e) => e.content.changed ?? []));
    for (const e of entries) {
      for (const declared of e.content.objects) {
        const target = declared.language === 'hdbprojectionview' ? configs.get(fullNameOf(declared)) : undefined;
        const doubtful = changed.size > 0 && isScript(declared) && changed.has(fullNameOf(declared));
        const source = target ? configured(declared, target) : doubtful ? altered(declared) : declared;
        let o: IndexedObject;
        if (readsColumns(source)) {
          const object = declaredView(source);
          views.set(object, { object, declared: source });
          o = object;
        } else o = types.expand(source);
        built.set(declared, o);
        objects.push(o);
        const list = byName.get(o.name);
        if (list) list.push(o);
        else byName.set(o.name, [o]);
      }
      const ns = e.content.declaredNamespace;
      const first = e.content.objects[0];
      if (ns && first) {
        const folders = foldersOf(first.path);
        const key = first.root;
        if (!roots.has(key) && namespaceEndsFolders(ns, folders)) roots.set(key, folders.slice(0, folders.length - ns.split('.').length));
      }
    }
    this.cache = { objects, byName, configs, roots, built, views };
    // the names of the sources are looked up in the objects that are there now
    for (const o of views.keys()) this.readView(o);
    return this.cache;
  }

  /**
   * Sets the types of the columns of the view `o`, and the columns that a `*` stands for (§3.8). Does nothing for any
   * other object and for a view that is done or being read: a cycle of views reads the columns its files declare.
   */
  private readView(o: IndexedObject): void {
    const views = this.cache?.views;
    const view = views?.get(o);
    if (!view) return;
    views!.delete(o);
    const { query } = view.declared;
    if (!query) {
      const { columns = [], columnsComplete, sharedDimensions } = view.declared;
      view.object.columns = this.withTypes(columns, o);
      if (sharedDimensions) {
        const shared = this.withDimensions(view.object.columns, sharedDimensions, o);
        view.object.columns = shared.columns;
        view.object.columnsComplete = columnsComplete !== false && shared.complete;
      }
      return;
    }
    const result = queryColumns(query, new Map(), { object: (ref, source) => this.columnsRead(ref, o, source.call), expression: selectListTypes(this.targets) });
    const cds = CDS_LANGUAGES.has(o.language);
    // a column list names the columns of the query by position
    const listed = o.columns && o.columnsComplete !== false && !cds ? withColumnList(result, o.columns.map((c) => c.name)) : undefined;
    const read = listed ?? result;
    if (!read) return;
    view.object.columns = read.columns.flatMap((c, i): IndexedColumn[] => {
      if (c.name === '') return [];
      const at = listed ? o.columns![i] : { nameStart: c.start, nameEnd: c.end };
      return [
        {
          name: c.name,
          type: cds ? c.type : (c.sqlType ?? ''),
          ...(cds && c.sqlType !== undefined ? { sqlType: c.sqlType } : {}),
          ...(c.certainType !== undefined ? { certainType: c.certainType } : {}),
          key: false,
          notNull: false,
          ...(at.nameStart !== undefined ? { nameStart: at.nameStart, nameEnd: at.nameEnd } : {}),
        },
      ];
    });
    view.object.columnsComplete = read.complete && read.columns.every((c) => c.name !== '');
    if (!read.ordered) view.object.columnsOrdered = false;
    if (read.revisable) view.object.columnsRevisable = true;
  }

  /** The columns of the calculation view `reader` with the types that their sources have (§2.11). */
  private withTypes(columns: readonly IndexedColumn[], reader: IndexedObject): IndexedColumn[] {
    // the columns of a data source share its reference
    const types = new Map<ObjectReference, ReadonlyMap<string, string>>();
    const typeIn = (ref: ObjectReference, column: string): string => {
      let known = types.get(ref);
      if (!known) {
        // without a schema, the source is an object of the container, not a system view
        const result = this.columnsRead(ref, reader, ref.schema === undefined || undefined);
        types.set(ref, (known = new Map(result?.columns.map((c) => [c.name, c.sqlType ?? '']))));
      }
      return known.get(column) ?? '';
    };
    return columns.map(({ typeSources, ...c }): IndexedColumn => {
      if (!typeSources) return c;
      const found = typeSources.map((s) => {
        const type = 'type' in s ? s.type : typeIn(s.object, s.column);
        return s.summed && !SUM_KEEPS.test(type) ? '' : type;
      });
      return { ...c, type: found.every((t) => sameType(t, found[0])) ? found[0] : '' };
    });
  }

  /** `own`, the columns that the star join `reader` lists, and those of its dimension views (§2.11). */
  private withDimensions(own: readonly IndexedColumn[], dimensions: readonly IndexedSharedDimension[], reader: IndexedObject): { columns: IndexedColumn[]; complete: boolean } {
    const columns = new Map(own.map((c) => [c.name, c]));
    let complete = true;
    for (const { target, columns: named } of dimensions) {
      const result = target && this.columnsRead(target, reader, target.schema === undefined || undefined);
      if (!result?.complete) complete = false;
      const written = new Map(named.map((c) => [c.name, c]));
      for (const c of result?.columns ?? []) {
        const { alias, hidden } = written.get(c.name) ?? {};
        if (hidden) {
          // nothing that reads an analytic view can use a hidden column (§2.16)
          if (reader.language !== 'analyticview') complete = false;
          continue;
        }
        const name = alias ?? c.name;
        const type = c.sqlType ?? '';
        const known = columns.get(name);
        // the modeler asks for an alias here: which of the two columns the view has is not certain
        if (known) columns.set(name, sameType(known.type, type) ? known : { ...known, type: '' });
        else columns.set(name, { name, type, certainType: '', key: false, notNull: false });
      }
    }
    return { columns: [...columns.values()], complete };
  }

  /**
   * The columns of the object that a query of the view `reader` names by `ref`: the matches of its file come first, then
   * those of its workspace folder, then all; without a match, the system view of the name counts, unless the name is a
   * `call` of a table function. `undefined` when they do not end at objects with the same columns (§3.8).
   */
  private columnsRead(ref: ObjectReference, reader: IndexedObject, call?: true): ResultColumns | undefined {
    const found = this.lookup(ref);
    if (found.length === 0) return call ? undefined : this.systemView(ref)?.result;
    return this.commonColumns(nearest(found.filter((o) => o !== reader && !NOT_READ.has(o.kind)), reader));
  }

  /**
   * The columns that all of `objects` have after synonyms, or `undefined` when they differ or are not known. A type that
   * the diagnostics do not rely on may differ: it is unknown then.
   */
  private commonColumns(objects: readonly IndexedObject[]): ResultColumns | undefined {
    let out: ResultColumns | undefined;
    const typeKey = (c: ResultColumn): unknown => (c.certainType === '' ? '' : [c.type, c.sqlType ?? null, c.certainType ?? null]);
    const key = (r: ResultColumns): string =>
      JSON.stringify([r.complete, r.ordered, r.revisable === true, r.columns.map((c) => [c.name, typeKey(c), c.hidden === true])]);
    for (const first of objects) {
      const { object, complete } = this.follow(first);
      const columns = complete ? this.resultOf(object) : this.synonymView(object)?.result;
      if (!columns || (out && key(out) !== key(columns))) return undefined;
      out = out ? { ...out, columns: out.columns.map((c, i) => (c.type === columns.columns[i].type ? c : { ...c, type: '', sqlType: '' })) } : columns;
    }
    return out;
  }

  /** The columns that a query reads from `o`, or `undefined` when they are not known. */
  resultOf(o: IndexedObject): ResultColumns | undefined {
    const owner = this.columnOwner(o);
    this.readView(owner);
    return columnsOfObject(owner, CDS_LANGUAGES.has(owner.language), this.knowsEveryColumn(owner));
  }

  /** The object whose columns `o` has: a table function that returns a named table type stands for it (§3.3). */
  columnOwner(o: IndexedObject): IndexedObject {
    if (o.kind !== 'function' || o.columns || !o.returnTableType) return o;
    const type = this.resolve(o.returnTableType);
    return type?.complete ? type.object : o;
  }

  /**
   * What the files say about the object `o` or its column `column` (§2.17): the file of the object, else a `COMMENT ON` in
   * a script. A view column does not have the comment of the column it reads.
   */
  commentOf(o: IndexedObject, column?: IndexedColumn): string | undefined {
    const own = column ? (column.comment ?? o.columnComments?.get(column.name)) : o.comment;
    return own ?? this.externalComments().get(o)?.get(column?.name ?? '');
  }

  private externalComments(): Map<IndexedObject, Map<string, string>> {
    if (this.base) return this.base.externalComments();
    const cache = this.build();
    if (!cache.comments) {
      cache.comments = new Map();
      for (const { content } of this.entries()) {
        for (const { object, column = '', text, root } of content.comments ?? []) {
          const found = this.lookup(object).filter((o) => o.kind === 'table' || o.kind === 'view');
          for (const o of nearest(found, { file: '', root })) {
            const comments = cache.comments.get(o) ?? new Map<string, string>();
            if (!comments.has(column)) cache.comments.set(o, comments.set(column, text));
          }
        }
      }
    }
    return cache.comments;
  }

  /** Every object, in file order. */
  objects(): readonly IndexedObject[] {
    return this.build().objects;
  }

  /** The schemas that objects name, upper-case order of first appearance. */
  schemas(): string[] {
    const out = new Set<string>();
    for (const o of this.objects()) if (o.schema) out.add(o.schema);
    return [...out];
  }

  /** The target of a synonym: the configuration for its name wins over the declared target (§2.6). */
  synonymTarget(o: IndexedObject): SynonymTarget | undefined {
    if (o.kind !== 'synonym') return undefined;
    return this.build().configs.get(fullNameOf(o)) ?? o.target;
  }

  /**
   * The object of this database that the synonym `o` names; `undefined` when the files do not say it (a logical schema)
   * or when it is in another database or system (§3.3).
   */
  localTarget(o: IndexedObject): ObjectReference | undefined {
    return localReference(this.synonymTarget(o));
  }

  /**
   * Whether `x` is the synonym `o` or one with the same target. A synonym may have the name of its target, also in several
   * containers: none of them is the target (§3.3).
   */
  sharesTarget(x: IndexedObject, o: IndexedObject): boolean {
    if (x.kind !== 'synonym') return false;
    const [a, b] = [this.localTarget(x), this.localTarget(o)];
    return !!a && !!b && a.name === b.name && a.schema === b.schema;
  }

  /** The objects that the target of the synonym `o` names (§3.3), as {@link lookup} gives those of a reference. */
  targetsOf(o: IndexedObject): readonly IndexedObject[] {
    const target = this.localTarget(o);
    const found = target ? preferArtifacts(this.matches(target).filter((x) => !this.sharesTarget(x, o))) : [];
    if (found.length > 0 || !this.catalog || o.kind !== 'synonym') return found;
    if (target) return this.inCatalog(target).filter((x) => !this.sharesTarget(x, o));
    // the file leaves the target to the deployment: the deployed synonym has it
    if (o.connection !== undefined) return [];
    const name = fullNameOf(o, this.namespaceOf(o));
    return this.inCatalog(o.schema === null ? { name } : { schema: o.schema, name }).filter((x) => x.kind === 'synonym');
  }

  /** The namespace an object is created with: the written one, or the package of its folder (§3.2). */
  namespaceOf(o: IndexedObject): string {
    return o.namespace ?? this.packageOfFolder(o.root, foldersOf(o.path));
  }

  /** The package of the folder that `folders` leads to from the workspace folder `root` (§3.2 package of a file). */
  packageOfFolder(root: string, folders: readonly string[]): string {
    return this.repositoryPackage(root, folders)?.name ?? folders.join('.');
  }

  /**
   * The package of a folder and what says so, for a feature that writes to the repository. `undefined` for a folder
   * outside of the root that the setting names (`docs/specs/connectivity/xsc-repository.md` §7).
   */
  repositoryPackage(root: string, folders: readonly string[]): RepositoryPackage | undefined {
    const set = this.packageRoots.get(root);
    if (set) return set.every((folder, i) => folder === folders[i]) ? { name: folders.slice(set.length).join('.'), from: 'setting' } : undefined;
    const found = this.build().roots.get(root);
    return { name: folders.slice(Math.min(found?.length ?? 0, folders.length)).join('.'), from: found ? 'namespaces' : 'folder' };
  }

  /** The folders from a workspace folder to the root of its packages; `undefined` when neither the setting nor a namespace says it. */
  packageRoot(root: string): readonly string[] | undefined {
    return this.packageRoots.get(root) ?? this.build().roots.get(root);
  }

  /** Every object a reference matches (§3.2), in file order. The objects of scripts only when no artifact matches. */
  lookup(ref: ObjectReference): IndexedObject[] {
    const found = preferArtifacts(this.matches(ref));
    return found.length > 0 || !this.catalog ? found : [...this.inCatalog(ref)];
  }

  /** Every object whose `name` is `name`, whatever its namespace and schema, in file order. */
  named(name: string): readonly IndexedObject[] {
    return this.build().byName.get(name) ?? [];
  }

  /** As {@link lookup}, with the objects of scripts that an artifact hides. */
  matches(ref: ObjectReference): IndexedObject[] {
    const { namespace, name } = splitFullName(ref.name);
    const { byName } = this.build();
    const found = (byName.get(name) ?? []).filter((o) => {
      if (ref.schema !== undefined && o.schema !== ref.schema) return false;
      if (o.namespace !== null) return o.namespace === namespace;
      return namespaceEndsFolders(namespace, foldersOf(o.path));
    });
    if (found.length === 0 && ref.schema === REPOSITORY_SCHEMA) {
      const { namespace: folder, name: view } = splitFullName(ref.name.replace('/', '::'));
      return (byName.get(view) ?? []).filter((o) => isRepositoryView(o) && namespaceEndsFolders(folder, foldersOf(o.path)));
    }
    return found;
  }

  /**
   * `false` when the object has columns that its list misses: the list is not read in full, or an extension in another
   * file adds some (§3.5). `o.columns` may still be absent.
   */
  hasAllColumns(o: IndexedObject): boolean {
    if (o.columnsComplete === false) return false;
    if (this.base) return this.base.hasAllColumns(o);
    if (this.extended?.version !== this.generation) {
      const objects = new Set<IndexedObject>();
      for (const { content } of this.files.values()) for (const ref of content.extensions ?? []) for (const hit of this.lookup(ref)) objects.add(hit);
      this.extended = { version: this.generation, objects };
    }
    return !this.extended.objects.has(o);
  }

  /**
   * `true` when `o.columns` is the whole list of columns: none is missed, and no CDS element of an unknown type may
   * stand for several (§3.6).
   */
  knowsEveryColumn(o: IndexedObject): boolean {
    return !!o.columns && this.hasAllColumns(o) && !(CDS_LANGUAGES.has(o.language) && o.columns.some((c) => c.sqlType === undefined));
  }

  /**
   * The object a reference stands for after synonyms (§3.3): the first match, followed through resolvable synonyms.
   * `via` lists the synonyms passed.
   */
  resolve(ref: ObjectReference): { object: IndexedObject; via: IndexedObject[]; complete: boolean } | undefined {
    const first = this.lookup(ref)[0];
    return first ? this.follow(first) : undefined;
  }

  /**
   * The objects that `ref` in a query stands for, after synonyms: one, or several with the same columns. None when the
   * matches differ, so that it is not certain which one is meant (§6.8).
   */
  resolveAll(ref: ObjectReference): readonly IndexedObject[] {
    const found = this.lookup(ref).filter((o) => !NOT_READ.has(o.kind));
    const objects = [...new Set(found.map((o) => this.follow(o).object))];
    return objects.length > 1 && !this.commonColumns(found) ? [] : objects;
  }

  /**
   * `first` followed through resolvable synonyms (§3.3). `complete` is `false` when a synonym on the way stays
   * unresolved, `object` is then that synonym, and when a script may drop or change an object on the way (§2.10).
   */
  follow(first: IndexedObject): { object: IndexedObject; via: IndexedObject[]; complete: boolean } {
    const via: IndexedObject[] = [];
    let current = first;
    while (current.kind === 'synonym' && via.length < 4) {
      const [next] = this.targetsOf(current);
      if (!next || via.includes(next)) break;
      via.push(current);
      current = next;
    }
    return { object: current, via, complete: current.kind !== 'synonym' && [...via, current].every((o) => o.certain !== false) };
  }

  /** The object that `ref`, written in `file` of the workspace folder `root`, stands for as an end of a relation (§3.4). */
  private relationEnd(ref: ObjectReference, kind: RelationKind, at: Pick<IndexedObject, 'file' | 'root'>): RelationEnd | undefined {
    const near = nearest(this.lookup(ref).filter((o) => TARGET_KINDS[kind].has(o.kind)), at);
    if (near.length === 0) return undefined;
    const uncertain = kind !== 'view-source' && new Set(near.map((o) => this.follow(o).object)).size > 1 && !this.commonColumns(near);
    return { ...this.follow(near[0]), uncertain };
  }

  /** The target of `r`, declared in `file`; a path of a CDS view may end in an association of the entity it names. */
  private relationTarget(r: IndexedRelation, at: Pick<IndexedObject, 'file' | 'root' | 'language'>): RelationEnd | undefined {
    const exact = this.relationEnd(r.target, r.kind, at);
    if (exact || r.kind !== 'view-source' || !CDS_LANGUAGES.has(at.language)) return exact;
    const { namespace, name } = splitFullName(r.target.name);
    const steps = name.split('.');
    while (steps.length > 1) {
      steps.pop();
      const entity = steps.join('.');
      const hit = this.relationEnd({ ...r.target, name: namespace ? `${namespace}::${entity}` : entity }, r.kind, at);
      if (hit) return hit;
    }
    return undefined;
  }

  /**
   * The key columns of `o` in key order, with the columns that its key associations generate (§3.4); `undefined` when
   * they are not known. `seen` holds the associations being read, to stop at a cycle.
   */
  private keyColumns(o: IndexedObject, seen: ReadonlySet<IndexedRelation>): readonly string[] | undefined {
    if (o.primaryKey) return o.primaryKey;
    const keys: { at: number; names: readonly string[] }[] = [];
    const associations = (o.relations ?? []).filter((r) => r.key);
    // the columns of a key association are read from the relation: `o.columns` has only certain ones (§3.7)
    const generated = (c: IndexedColumn): boolean => associations.some((r) => c.name.startsWith(`${r.name}.`));
    for (const c of o.columns ?? []) if (c.key && !generated(c)) keys.push({ at: c.nameStart ?? 0, names: [c.name] });
    for (const r of associations) {
      const names = this.managedColumns(r, o, seen)?.map((p) => p[0]);
      if (!names) return undefined;
      keys.push({ at: r.start, names });
    }
    return keys.length > 0 ? keys.sort((a, b) => a.at - b.at).flatMap((k) => k.names) : undefined;
  }

  /**
   * The keys of the table `o`: the columns of its primary key, of each unique constraint and of each unique index. No two
   * rows have the same values in all columns of one key (§3.9).
   */
  uniqueKeys(o: IndexedObject): readonly (readonly string[])[] {
    if (this.base) return this.base.uniqueKeys(o);
    const cache = this.build();
    if (!cache.unique) {
      cache.unique = new Map();
      for (const { content } of this.files.values()) {
        for (const key of content.uniqueKeys ?? []) {
          for (const table of nearest(this.lookup(key.table).filter((t) => t.kind === 'table'), key)) {
            const list = cache.unique.get(table);
            if (list) list.push(key.columns);
            else cache.unique.set(table, [key.columns]);
          }
        }
      }
    }
    const cds = CDS_LANGUAGES.has(o.language);
    const primary = this.primaryKeyOf(o);
    const declared = o.uniqueKeys ?? [];
    const own = cds ? declared.map((paths) => this.elementColumns(o, paths)).filter((k) => k !== undefined) : declared;
    return [...(primary ? [primary] : []), ...own, ...(cache.unique.get(o) ?? [])];
  }

  /**
   * The keys of the table `o` when the index holds each of them for certain; `undefined` otherwise: a file that is not
   * read may hold a unique index, and a script may add a key to the table of another script (§3.9).
   */
  certainKeys(o: IndexedObject): TableKeys | undefined {
    if (this.base) return this.base.certainKeys(o);
    if (o.kind !== 'table' || o.language === 'hdbvirtualtable' || !this.isComplete || !this.knowsEveryColumn(o)) return undefined;
    if (isScript(o)) {
      const cache = this.build();
      cache.keyed ??= new Set(this.entries().flatMap((e) => e.content.keyed ?? []));
      if (cache.keyed.has(fullNameOf(o))) return undefined;
    }
    const primary = this.primaryKeyOf(o);
    if (!primary && o.columns!.some((c) => c.key)) return undefined;
    // a key of a CDS entity that is not known in full is left out of the list
    if (CDS_LANGUAGES.has(o.language) && o.uniqueKeys?.some((paths) => !this.elementColumns(o, paths))) return undefined;
    return { columns: o.columns!.map((c) => c.name), ...(primary ? { primary } : {}), all: this.uniqueKeys(o) };
  }

  /** The columns of the primary key of the table `o` in key order, or `undefined` (§3.9). */
  primaryKeyOf(o: IndexedObject): readonly string[] | undefined {
    if (CDS_LANGUAGES.has(o.language) && this.cdsTypes().missesColumns(o)) return undefined;
    return this.keyColumns(o, new Set());
  }

  /**
   * The columns that the elements `paths` of the CDS entity `o` stand for; `undefined` when one is not found, or
   * when a structure or an association may have columns that are not known (§3.9).
   */
  private elementColumns(o: IndexedObject, paths: readonly string[]): readonly string[] | undefined {
    const names = (o.columns ?? []).map((c) => c.name);
    const out: string[] = [];
    for (const path of paths) {
      if (names.includes(path)) {
        out.push(path);
        continue;
      }
      const inner = names.filter((name) => name.startsWith(`${path}.`));
      if (inner.length === 0 || this.cdsTypes().missesColumns(o, path)) return undefined;
      out.push(...inner);
    }
    return out;
  }

  /** The pairs of generated and target columns of the managed association `r` of `o` (§3.4). */
  private managedColumns(r: IndexedRelation, o: IndexedObject, seen: ReadonlySet<IndexedRelation>): [string, string][] | undefined {
    if (seen.has(r)) return undefined;
    const inner = new Set(seen).add(r);
    const target = this.relationTarget(r, o)?.object;
    if (!r.sourceColumns || !r.targetColumns) {
      return target && this.keyColumns(target, inner)?.map((k): [string, string] => [`${r.name}.${k}`, k]);
    }
    const out: [string, string][] = [];
    for (let i = 0; i < r.targetColumns.length; i++) {
      const element = r.targetColumns[i];
      const nested = target?.relations?.find((n) => n.kind === 'managed-association' && n.name === element);
      if (!nested) {
        const inner = target?.columns?.filter((c) => c.name.startsWith(`${element}.`)) ?? [];
        if (inner.length === 0) out.push([r.sourceColumns[i], element]);
        for (const c of inner) out.push([r.sourceColumns[i] + c.name.slice(element.length), c.name]);
        continue;
      }
      const generated = this.managedColumns(nested, target!, inner);
      if (!generated) return undefined;
      for (const [column] of generated) out.push([r.sourceColumns[i] + column.slice(element.length), column]);
    }
    return out;
  }

  /**
   * Every relation of the index, in file order, with its objects and columns (§3.4); with `kinds` only those. Computed on
   * each call.
   */
  relations(kinds?: ReadonlySet<RelationKind>): ResolvedRelation[] {
    if (this.base) return this.base.relations(kinds);
    const out: ResolvedRelation[] = [];
    const add = (
      relation: IndexedRelation | ExternalRelation,
      source: IndexedObject | undefined,
      at: Pick<IndexedObject, 'file' | 'root' | 'language'>,
      uncertain = false
    ): void => {
      if (kinds && !kinds.has(relation.kind)) return;
      const end = this.relationTarget(relation, at);
      // `FROM v(1)`: a view with parameters is read, not called (§2.14)
      if (relation.kind === 'calls' && (end?.object.kind === 'table' || end?.object.kind === 'view')) return;
      let { sourceColumns, targetColumns } = relation;
      if (relation.kind === 'managed-association' && source) {
        const pairs = this.managedColumns(relation, source, new Set());
        sourceColumns = pairs?.map((p) => p[0]);
        targetColumns = pairs?.map((p) => p[1]);
      } else if (relation.kind === 'foreign-key' && !targetColumns && end) {
        const key = this.keyColumns(end.object, new Set());
        if (key?.length === sourceColumns?.length) targetColumns = key;
      }
      out.push({
        relation,
        ...(source ? { source } : {}),
        ...(end ? { target: end.object } : {}),
        via: end?.via ?? [],
        ...(sourceColumns ? { sourceColumns } : {}),
        ...(targetColumns ? { targetColumns } : {}),
        ...(uncertain || end?.uncertain ? { uncertain: true as const } : {}),
      });
    };
    const { built } = this.build();
    for (const { content } of this.entries()) {
      for (const o of content.objects) for (const r of built.get(o)!.relations ?? []) add(r, built.get(o), o);
      for (const r of content.relations ?? []) {
        const source = this.relationEnd(r.source, r.kind, r);
        add(r, source?.object, r, source?.uncertain);
      }
    }
    return out;
  }

  /** The foreign keys and associations that `o` declares or that lead to it, in file order (§3.4). */
  relationsOf(o: IndexedObject): readonly ResolvedRelation[] {
    if (this.base) return this.base.relationsOf(o);
    const cache = this.build();
    if (!cache.related) {
      const related = new Map<IndexedObject, ResolvedRelation[]>();
      for (const r of this.relations(JOIN_KINDS)) {
        if (!r.source || !r.target) continue;
        for (const end of new Set([r.source, r.target])) {
          const list = related.get(end);
          if (list) list.push(r);
          else related.set(end, [r]);
        }
      }
      cache.related = related;
    }
    return cache.related.get(o) ?? [];
  }

  /**
   * `names` and the names of the synonyms whose target is one of them, also through a chain of synonyms (§3.3): the
   * names a reference may call a changed routine by.
   */
  withSynonymsOf(names: ReadonlySet<string>): Set<string> {
    const out = new Set(names);
    const synonyms = this.objects().filter((o) => o.kind === 'synonym');
    for (let round = 0; round < 4; round++) {
      let grew = false;
      for (const s of synonyms) {
        const target = this.synonymTarget(s);
        if (!out.has(s.name) && target && out.has(splitFullName(target.object).name)) {
          out.add(s.name);
          grew = true;
        }
      }
      if (!grew) break;
    }
    return out;
  }

  /**
   * `names`, the CDS objects whose columns differ with them (§3.6, §3.7), the views that read one of these names (§3.8),
   * and the synonyms that lead to one, also through each other: what the analysis of a file reads differently after
   * `names` changed (§4.4). `before`: the CDS types before the change. `allCdsUsers`: every CDS object that uses one
   * of `names`, also one whose columns are the same as before, for changes whose steps an analysis may have read.
   */
  dependentsOf(names: ReadonlySet<string>, before: CdsTypeTable, allCdsUsers = false): Set<string> {
    const now = this.cdsTypes();
    let out = now === before ? names : new Set([...names, ...now.changedSince(before, names, allCdsUsers)]);
    for (let size = -1; size !== out.size; ) {
      size = out.size;
      const grown = this.withSynonymsOf(out);
      // a set visits the names that are added while it is read
      for (const name of grown) for (const reader of this.readers().get(name) ?? []) grown.add(reader);
      out = grown;
    }
    return new Set(out);
  }

  /** The name of an object -> the names of the views that read it, and of the table functions that return it. */
  private readers(): ReadonlyMap<string, ReadonlySet<string>> {
    const cache = this.build();
    if (!cache.readers) {
      const readers = new Map<string, Set<string>>();
      const add = (ref: ObjectReference, reader: string): void => {
        const { name } = splitFullName(ref.name);
        const list = readers.get(name);
        if (list) list.add(reader);
        else readers.set(name, new Set([reader]));
      };
      for (const o of cache.built.keys()) {
        if (o.query) for (const ref of objectsRead(o.query)) add(ref, o.name);
        if (o.returnTableType) add(o.returnTableType, o.name);
      }
      cache.readers = readers;
    }
    return cache.readers;
  }
}

/** A parameter list without offsets: what a call reads of it. */
function parameterKey(params: readonly IndexedParameter[] | undefined, complete: boolean | undefined): unknown[] {
  return [(params ?? []).map((p) => [p.name, p.written, p.mode, p.type, p.hasDefault, p.order ?? null]), complete !== false];
}

/** A column list without offsets: what the diagnostics read of it. `keys`: with the key and `NOT NULL` columns. */
const columnKey = (columns: readonly IndexedColumn[] | undefined, keys = false): unknown =>
  columns?.map((c) => [
    c.name,
    c.type,
    c.sqlType ?? null,
    c.typeRef ? [c.typeRef.name, c.typeRef.of === true] : null,
    c.association ? [c.association.target, c.association.elements?.map((e) => [e.path, e.as ?? null]) ?? null] : null,
    keys && c.key,
    keys && c.notNull,
    c.hidden === true,
    c.generated === true,
  ]) ?? null;

/**
 * What the analysis of another file reads of the content of a file, by name: the parameters of routines and library
 * members (type-rules.md §11.2), the return type of functions, the columns of tables, views, table types and table
 * functions (§6.4), the keys of tables (§3.9), and the order of sorted results (§2.7).
 */
function signatures(content: FileSchemaContent | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const add = (name: string, value: unknown): void => {
    out.set(name, `${out.get(name) ?? ''}${JSON.stringify(value)}`);
  };
  for (const o of content?.objects ?? []) {
    if (o.certain === false) add(o.name, 'uncertain');
    if (o.kind === 'procedure' || o.kind === 'function') {
      add(o.name, [o.kind, o.namespace, o.schema, ...parameterKey(o.parameters, o.parametersComplete), o.returns ?? null, columnKey(o.columns), o.returnTableType ?? null, o.order ?? null]);
    } else if (o.kind === 'table' || o.kind === 'view' || o.kind === 'tableType') {
      const cds = CDS_LANGUAGES.has(o.language);
      // an association to a CDS entity stores its key (§3.7)
      const columns = columnKey(o.columns, cds || o.kind === 'table');
      add(o.name, [o.kind, o.namespace, o.schema, cds, columns, o.uniqueKeys ?? null, o.columnsComplete !== false, o.order ?? null, o.query ? queryKey(o.query) : null, o.searchKey === true]);
    } else if (o.kind === 'library') {
      const members = (o.members ?? []).map((m) => [m.kind, m.name, m.access, ...parameterKey(m.parameters, m.parametersComplete)]);
      add(o.name, [o.kind, o.namespace, o.schema, members]);
      for (const m of members) add(m[1] as string, [o.name, o.namespace, o.schema, m]);
    } else if (o.kind === 'synonym') {
      add(o.name, [o.kind, o.namespace, o.schema, o.target]);
    } else {
      add(o.name, [o.kind, o.namespace, o.schema]);
    }
  }
  for (const t of content?.types ?? []) {
    add(t.name, ['type', t.namespace, columnKey(t.columns, true), t.columnsComplete !== false, columnKey(t.derived && [t.derived])]);
  }
  for (const e of content?.extensions ?? []) add(splitFullName(e.name).name, ['extension', e.schema, e.name]);
  for (const k of content?.uniqueKeys ?? []) add(splitFullName(k.table.name).name, ['unique', k.table.schema, k.table.name, k.columns]);
  for (const name of content?.changed ?? []) add(splitFullName(name).name, ['changed', name]);
  for (const name of content?.keyed ?? []) add(splitFullName(name).name, ['keyed', name]);
  for (const c of content?.configurations ?? []) add(splitFullName(c.fullName).name, ['config', c.fullName, c.target]);
  const data = content?.dataFile;
  if (data) add(data.path.split('/').pop() ?? data.path, ['data', data.path, data.firstLine ?? null, data.multiKey === true]);
  const config = content?.hdiConfig;
  if (config) add('.hdiconfig', ['hdiconfig', config.path, config.text ?? null]);
  return out;
}

/**
 * The names (§1.1 `name`, and library member names) whose signature differs between two contents of one file: a
 * routine's parameters or return type, a library's members, a synonym's target, the columns of a table, view, table type
 * or table function, the keys of a table, a CDS type, whether a sequence exists. A reference by one of these names, or by one that {@link SchemaIndex.dependentsOf}
 * adds, may now resolve to another signature.
 */
export function changedSignatureNames(before: FileSchemaContent | undefined, after: FileSchemaContent | undefined): Set<string> {
  const a = signatures(before);
  const b = signatures(after);
  const out = new Set<string>();
  for (const [name, value] of a) if (b.get(name) !== value) out.add(name);
  for (const name of b.keys()) if (!a.has(name)) out.add(name);
  return out;
}

/**
 * The changes of files of one index that are announced together (§4.4 Changes together): the names they changed, and
 * the CDS types of the index before the first of them. Working out the dependents reads every object of the index, so
 * a group costs that once and not once for each file.
 */
export class SignatureChanges {
  private names = new Set<string>();
  private types: CdsTypeTable | undefined;
  private count = 0;

  /** Whether a change waits to be announced. */
  get waiting(): boolean {
    return this.types !== undefined;
  }

  /** Records that a file of `index` changes from `before` to `after` (`undefined`: no such file). Call it before the change. */
  record(index: SchemaIndex, before: FileSchemaContent | undefined, after: FileSchemaContent | undefined): void {
    this.types ??= index.cdsTypes();
    this.count++;
    for (const name of changedSignatureNames(before, after)) this.names.add(name);
  }

  /**
   * The names to announce for the changes recorded since the last call, with their dependents in `index` as it is now:
   * empty when no signature changed, `undefined` when nothing was recorded. After more than one change, every CDS
   * object that uses a changed name counts: an analysis between two changes may have read other columns of it.
   */
  take(index: SchemaIndex): Set<string> | undefined {
    const { names, types, count } = this;
    if (!types) return undefined;
    this.names = new Set();
    this.types = undefined;
    this.count = 0;
    return names.size > 0 ? index.dependentsOf(names, types, count > 1) : names;
  }
}

/**
 * `<namespace>::<name>` as the catalog writes it, `<package>/<name>` for a view of the repository (§2.11), `<name>`
 * without a namespace (normalized, unquoted).
 */
export function fullNameOf(o: IndexedObject, namespace: string | null = o.namespace): string {
  return namespace ? `${namespace}${isRepositoryView(o) ? '/' : '::'}${o.name}` : o.name;
}

/** The schema of the public synonyms, which are named without it. */
export const PUBLIC_SCHEMA = 'PUBLIC';

/** The text a reference to `o` is written with (§6.2 reference text). `bare`: after the schema. */
export function referenceText(index: SchemaIndex, o: IndexedObject, bare = false): string {
  const name = quoteNamePart(fullNameOf(o, index.namespaceOf(o)));
  // which schema an object of a database is in says more than its name alone
  const inDatabase = o.connection !== undefined && o.schema !== null && o.schema !== PUBLIC_SCHEMA;
  return (isRepositoryView(o) || inDatabase) && !bare ? `${quoteNamePart(o.schema!)}.${name}` : name;
}
