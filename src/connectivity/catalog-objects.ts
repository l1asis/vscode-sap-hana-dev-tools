/** The rows of the system views as objects of the workspace index (`docs/specs/connectivity/catalog.md` §2). Pure: no `vscode` import. */
import {
  REPOSITORY_SCHEMA,
  SCRIPT_LANGUAGE,
  SchemaIndex,
  splitFullName,
  type IndexedColumn,
  type IndexedMember,
  type IndexedObject,
  type IndexedObjectKind,
  type IndexedParameter,
  type IndexedRelation,
  type IndexedVariable,
  type ReferentialAction,
  type SynonymTarget,
} from '../analyzer/schema-index';
import { describeObject, type StatementObject } from '../sql/statement-generator';
import type { DatabaseObject } from '../sql/workspace-intellisense';
import { delimited, type SqlRow } from './sql';
import { typeNamed } from './sql-values';

/** The index has no triggers. */
export type CatalogKind = IndexedObjectKind | 'trigger';

/** An object as a list has it. */
export interface CatalogObject {
  readonly kind: CatalogKind;
  readonly schema: string;
  /** The whole name in the catalog: `ORDERS`, `app.db::Orders`, `pkg/CV_SALES`. */
  readonly name: string;
  readonly comment?: string;
  /** The type of a table or view (`COLUMN`, `CALC`), or the use of a function (`TABLE`). */
  readonly type?: string;
  /** Synonyms. `type`: the one that the catalog names, as `TABLE`. */
  readonly target?: SynonymTarget & { readonly schema: string; readonly type: string };
  /** Triggers: the name of the table. */
  readonly table?: string;
}

/** Whether a query can read rows from the object, as far as the catalog says. */
export const canPreview = ({ kind, target }: Pick<CatalogObject, 'kind' | 'target'>): boolean => kind === 'table' || kind === 'view' || (kind === 'synonym' && target !== undefined && ['TABLE', 'VIEW', 'SYNONYM'].includes(target.type));

/** Whether rows can be written to the object, as far as the catalog says (`data-import.md` §1). */
export const canImport = ({ kind, target }: Pick<CatalogObject, 'kind' | 'target'>): boolean => kind === 'table' || (kind === 'synonym' && target !== undefined && ['TABLE', 'SYNONYM'].includes(target.type));

/** A column of a table that takes values from a file. */
export interface ImportColumn {
  readonly name: string;
  /** As SQL writes it. */
  readonly type: string;
  readonly key: boolean;
  readonly notNull: boolean;
  /** The database has a value when a row has none. */
  readonly hasDefault: boolean;
  /** The user gets masks instead of its values (`catalog.md` §6). */
  readonly masked: boolean;
}

/** A table that takes rows. */
export interface ImportTable {
  readonly object: CatalogObject;
  readonly columns: readonly ImportColumn[];
  /** The columns that no file can fill. */
  readonly others: readonly string[];
}

/** A key or an index of a table. */
export interface CatalogIndex {
  readonly name: string;
  readonly kind: 'primary' | 'unique' | 'index';
  readonly columns: readonly string[];
}

export interface CatalogReturn {
  readonly name: string;
  readonly type: string;
}

/** An object with its parts. */
export interface CatalogDetails {
  readonly object: IndexedObject;
  /** The table types that its parameters name, or the target of a synonym. */
  readonly others: readonly IndexedObject[];
  readonly indexes: readonly CatalogIndex[];
  readonly triggers: readonly CatalogObject[];
  /** The values that a scalar function returns. */
  readonly returns: readonly CatalogReturn[];
  /** The columns with a mask. */
  readonly masked: readonly string[];
}

/** The rows for one object. The views without rows for its kind are missing. */
export interface CatalogRows {
  readonly columns?: readonly SqlRow[];
  readonly indexColumns?: readonly SqlRow[];
  readonly foreignKeys?: readonly SqlRow[];
  readonly parameters?: readonly SqlRow[];
  readonly parameterColumns?: readonly SqlRow[];
  readonly members?: readonly SqlRow[];
}

/** A text of the driver, which gives a large one as bytes. Empty without a value. */
export const textOf = (value: unknown): string => (value === null || value === undefined ? '' : Buffer.isBuffer(value) ? value.toString('utf8') : String(value));
const isTrue = (value: unknown): boolean => textOf(value) === 'TRUE';
const oneLine = (value: unknown): string => textOf(value).replace(/\s+/g, ' ').trim();

const WITH_LENGTH: ReadonlySet<string> = new Set(['CHAR', 'NCHAR', 'VARCHAR', 'NVARCHAR', 'ALPHANUM', 'SHORTTEXT', 'BINARY', 'VARBINARY']);
/** A `DECIMAL` has at most as many digits. The catalog gives more for a parameter without a precision. */
const MOST_DIGITS = 38;

/** The type of a column or parameter as SQL writes it (§2.1). */
export function typeOf({ DATA_TYPE_NAME, LENGTH, SCALE }: SqlRow): string {
  const name = textOf(DATA_TYPE_NAME);
  if (WITH_LENGTH.has(name)) return `${name}(${Number(LENGTH)})`;
  if (name === 'DECIMAL' && SCALE !== null && Number(LENGTH) <= MOST_DIGITS) return `${name}(${Number(LENGTH)},${Number(SCALE)})`;
  return name;
}

/** `GENERATED ALWAYS` refuses every value, and the driver cannot send the other types. */
export const canFill = (type: string, generation: string): boolean => !generation.startsWith('ALWAYS') && !/\bARRAY\b|^(?:BINTEXT|REAL_VECTOR|HALF_VECTOR)\b/.test(type) && (typeNamed(type).code !== 0 || type === 'SMALLDECIMAL');

function columnOf(row: SqlRow, key: ReadonlySet<string>): IndexedColumn {
  const name = textOf(row.COLUMN_NAME);
  const comment = oneLine(row.COMMENTS);
  return {
    name,
    type: typeOf(row),
    key: key.has(name),
    notNull: textOf(row.IS_NULLABLE) === 'FALSE',
    ...(isTrue(row.IS_HIDDEN) ? { hidden: true } : {}),
    ...(textOf(row.GENERATION_TYPE) ? { generated: true } : {}),
    ...(comment ? { comment } : {}),
  };
}

/** The groups of rows with the same value, in the order of their first rows. */
function grouped(rows: readonly SqlRow[], by: string): Map<string, SqlRow[]> {
  const groups = new Map<string, SqlRow[]>();
  for (const row of rows) {
    const key = textOf(row[by]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

const KEY_KINDS: Readonly<Record<string, CatalogIndex['kind']>> = { 'PRIMARY KEY': 'primary', UNIQUE: 'unique', 'NOT NULL UNIQUE': 'unique' };
/** The names that the database makes up for a key without one. */
const MADE_UP = /^_SYS_/;

/** The keys and indexes of a table (§2.2): the primary key first. */
export function indexesOf(rows: readonly SqlRow[]): CatalogIndex[] {
  const found = [...grouped(rows, 'INDEX_NAME')].map(([name, columns]): CatalogIndex => ({
    name: MADE_UP.test(name) ? '' : name,
    kind: KEY_KINDS[textOf(columns[0].CONSTRAINT).replace(/_/g, ' ')] ?? 'index',
    columns: columns.map((row) => textOf(row.COLUMN_NAME)),
  }));
  return [...found.filter(({ kind }) => kind === 'primary'), ...found.filter(({ kind }) => kind !== 'primary')];
}

const ACTIONS: ReadonlySet<string> = new Set<ReferentialAction>(['CASCADE', 'RESTRICT', 'SET NULL', 'SET DEFAULT']);
const actionOf = (value: unknown): ReferentialAction | undefined => {
  const action = textOf(value).replace(/_/g, ' ');
  return ACTIONS.has(action) ? (action as ReferentialAction) : undefined;
};

export function foreignKeysOf(rows: readonly SqlRow[]): IndexedRelation[] {
  return [...grouped(rows, 'CONSTRAINT_NAME')].map(([name, columns]): IndexedRelation => {
    const [first] = columns;
    const target = { schema: textOf(first.REFERENCED_SCHEMA_NAME), name: textOf(first.REFERENCED_TABLE_NAME) };
    const [onUpdate, onDelete] = [actionOf(first.UPDATE_RULE), actionOf(first.DELETE_RULE)];
    return {
      kind: 'foreign-key',
      ...(MADE_UP.test(name) ? {} : { name }),
      target,
      written: `${delimited(target.schema)}.${delimited(target.name)}`,
      sourceColumns: columns.map((row) => textOf(row.COLUMN_NAME)),
      targetColumns: columns.map((row) => textOf(row.REFERENCED_COLUMN_NAME)),
      ...(onUpdate ? { onUpdate } : {}),
      ...(onDelete ? { onDelete } : {}),
      start: 0,
      end: 0,
    };
  });
}

/** The key of an object in a {@link SchemaIndex}. */
export const fileOf = (kind: string, schema: string, name: string): string => `catalog:${kind}:${delimited(schema)}.${delimited(name)}`;

/** The schema and name of a {@link fileOf}. */
export function objectOfFile(file: string): { readonly schema: string; readonly name: string } | undefined {
  const [, schema, name] = /^catalog:\w+:"((?:[^"]|"")*)"\."((?:[^"]|"")*)"$/s.exec(file) ?? [];
  return schema === undefined ? undefined : { schema: schema.replace(/""/g, '"'), name: name.replace(/""/g, '"') };
}

export function indexed(kind: IndexedObjectKind, schema: string, whole: string, more: Partial<IndexedObject> = {}): IndexedObject {
  const { namespace, name } = schema === REPOSITORY_SCHEMA ? { namespace: '', name: whole } : splitFullName(whole);
  const file = fileOf(kind, schema, whole);
  return { kind, schema, namespace, name, file, root: '', path: whole, language: SCRIPT_LANGUAGE, start: 0, end: 0, nameStart: 0, nameEnd: 0, ...more };
}

/** The table type that a parameter names. */
function namedTypeOf(row: SqlRow): { readonly schema: string; readonly name: string } | undefined {
  const name = textOf(row.TABLE_TYPE_NAME);
  return name && !isTrue(row.IS_INPLACE_TYPE) ? { schema: textOf(row.TABLE_TYPE_SCHEMA), name } : undefined;
}

const NO_KEY: ReadonlySet<string> = new Set();

/** The parameters of a routine or view, and the table types that they name. */
function parametersOf(rows: readonly SqlRow[], columnRows: readonly SqlRow[]): Pick<IndexedObject, 'parameters' | 'returns' | 'returnTableType' | 'columns'> & { readonly types: IndexedObject[]; readonly returned: CatalogReturn[] } {
  const types = new Map<string, IndexedObject>();
  const columnsFor = (row: SqlRow): IndexedColumn[] =>
    columnRows.filter((c) => textOf(c.PARAMETER_NAME) === textOf(row.PARAMETER_NAME) && Number(c.PARAMETER_POSITION) === Number(row.POSITION)).map((c) => columnOf(c, NO_KEY));
  const typeText = (row: SqlRow): string => {
    if (textOf(row.DATA_TYPE_NAME) !== 'TABLE_TYPE') return typeOf(row);
    const named = namedTypeOf(row);
    const columns = columnsFor(row);
    if (!named) return `TABLE (${columns.map(({ name, type }) => `${delimited(name)} ${type}`).join(', ')})`;
    const type = indexed('tableType', named.schema, named.name, columns.length ? { columns } : {});
    types.set(type.file, type);
    return `${delimited(named.schema)}.${delimited(named.name)}`;
  };
  const given = rows.filter((row) => textOf(row.PARAMETER_TYPE) !== 'RETURN');
  const back = rows.filter((row) => textOf(row.PARAMETER_TYPE) === 'RETURN');
  const parameters = given.map((row): IndexedParameter => {
    const name = textOf(row.PARAMETER_NAME);
    const mode = textOf(row.PARAMETER_TYPE);
    return { name, written: name, mode: mode === 'OUT' || mode === 'INOUT' ? mode : 'IN', type: typeText(row), hasDefault: isTrue(row.HAS_DEFAULT_VALUE), nameStart: 0, nameEnd: 0 };
  });
  const table = back.find((row) => textOf(row.DATA_TYPE_NAME) === 'TABLE_TYPE');
  const named = table && namedTypeOf(table);
  const tableColumns = table && columnsFor(table);
  // reads the type of each, also for the table types that they name
  const returned = back.map((row): CatalogReturn => ({ name: textOf(row.PARAMETER_NAME), type: typeText(row) }));
  return {
    parameters,
    ...(table ? { returns: 'TABLE' } : returned.length === 1 ? { returns: returned[0].type } : returned.length ? { returns: returned.map(({ name, type }) => `${delimited(name)} ${type}`).join(', ') } : {}),
    ...(named ? { returnTableType: named } : {}),
    ...(tableColumns?.length ? { columns: tableColumns } : {}),
    types: [...types.values()],
    returned: table ? [] : returned,
  };
}

const accessOf = (value: unknown): 'PUBLIC' | 'PRIVATE' | null => {
  const access = textOf(value);
  return access === 'PUBLIC' || access === 'PRIVATE' ? access : null;
};

function membersOf(rows: readonly SqlRow[]): { readonly members: IndexedMember[]; readonly variables: IndexedVariable[] } {
  const members: IndexedMember[] = [];
  const variables: IndexedVariable[] = [];
  for (const row of rows) {
    const common = { name: textOf(row.MEMBER_NAME), access: accessOf(row.ACCESS_MODE), nameStart: 0, nameEnd: 0 };
    const type = textOf(row.MEMBER_TYPE);
    if (type === 'VARIABLE') variables.push(common);
    // the catalog has no parameters of members
    else members.push({ ...common, kind: type === 'FUNCTION' ? 'function' : 'procedure', parameters: [], parametersComplete: false, start: 0, end: 0 });
  }
  return { members, variables };
}

const targetOf = ({ target, kind, comment }: CatalogObject): Pick<IndexedObject, 'comment' | 'target'> => ({
  ...(comment ? { comment } : {}),
  ...(kind === 'synonym' && target ? { target: withoutType(target) } : {}),
});

/** The kind of what a synonym stands for, by the name of its type in the catalog. */
const SYNONYM_KINDS: Readonly<Partial<Record<string, IndexedObjectKind>>> = { TABLE: 'table', VIEW: 'view', PROCEDURE: 'procedure', FUNCTION: 'function', LIBRARY: 'library', SEQUENCE: 'sequence' };

/** An object of a list for the completion, without its columns and parameters. */
export function listedObject(listed: CatalogObject & { readonly kind: IndexedObjectKind }, connection: string): DatabaseObject {
  const { kind, schema, name, type, target } = listed;
  const object = indexed(kind, schema, name, { connection, ...targetOf(listed), ...(kind === 'function' && type === 'TABLE' ? { returns: 'TABLE' } : {}) });
  const stands = kind === 'synonym' ? SYNONYM_KINDS[target?.type ?? ''] : kind;
  return { object, ...(stands ? { kind: stands } : {}) };
}

/** An object of the catalog with its parts, as the workspace index has it. */
export function detailsOf(listed: CatalogObject & { readonly kind: IndexedObjectKind }, rows: CatalogRows, triggers: readonly CatalogObject[] = [], target?: CatalogDetails, masked: readonly string[] = []): CatalogDetails {
  const { kind, schema, name } = listed;
  const indexes = indexesOf(rows.indexColumns ?? []);
  const primary = indexes.find((index) => index.kind === 'primary');
  const unique = indexes.filter((index) => index.kind === 'unique').map(({ columns }) => columns);
  const relations = foreignKeysOf(rows.foreignKeys ?? []);
  const keyColumns = new Set(primary?.columns);
  const columns = (rows.columns ?? []).map((row) => columnOf(row, keyColumns));
  const { types, returned, ...signature } = rows.parameters ? parametersOf(rows.parameters, rows.parameterColumns ?? []) : { types: [], returned: [] };
  const isRoutine = kind === 'procedure' || kind === 'function';
  const object = indexed(kind, schema, name, {
    ...targetOf(listed),
    ...(columns.length ? { columns } : {}),
    ...(primary ? { primaryKey: primary.columns } : {}),
    ...(unique.length ? { uniqueKeys: unique } : {}),
    ...(relations.length ? { relations } : {}),
    ...(isRoutine || signature.parameters?.length ? signature : {}),
    ...(rows.members ? membersOf(rows.members) : {}),
  });
  return { object, others: [...types, ...(target ? [target.object, ...target.others] : [])], indexes, triggers, returns: returned, masked };
}

const withoutType = ({ object, schema, database }: SynonymTarget): SynonymTarget => ({ object, schema, ...(database ? { database } : {}) });

/** What the statement generator reads (`docs/specs/diagnostics/sql-intellisense.md` §13.2). */
export function describeCatalogObject({ object, others }: CatalogDetails): StatementObject {
  const index = new SchemaIndex();
  for (const o of [object, ...others]) index.set(o.file, { objects: [o] });
  return describeObject(index, object);
}
