/** Reads the schemas and objects of a database from its system views (`docs/specs/connectivity/catalog.md` §1–§3, §6). */
import { PUBLIC_SCHEMA, REPOSITORY_SCHEMA, type IndexedObjectKind } from '../analyzer/schema-index';
import { sqlName } from '../sql/statement-generator';
import { canFill, detailsOf, indexesOf, textOf, typeOf, type CatalogDetails, type CatalogKind, type CatalogObject, type CatalogRows, type ImportTable } from './catalog-objects';
import { SqlError, type SqlConnection, type SqlRow } from './sql';
import { namedParameters, placeholderParameters, type ViewParameter } from './view-parameters';

/** The most rows of a page. */
export const PAGE_SIZE = 500;
export { PUBLIC_SCHEMA };

export interface CatalogSchema {
  readonly name: string;
  /** Why the schema comes before the others. */
  readonly own?: 'container' | 'current';
}

export interface CatalogPage<T> {
  readonly items: readonly T[];
  /** Where the next page starts. Missing at the end. */
  readonly next?: string;
}

/** Which rows a list has. */
export interface CatalogRange {
  /** A part of the name (§1.2). */
  readonly filter?: string;
  /** `next` of the page before. */
  readonly after?: string;
}

export interface CatalogDefinition {
  readonly text: string;
  /** Written by the database, without the layout of an author. */
  readonly generated: boolean;
}

interface KindView {
  /** The view in `SYS`. */
  readonly view: string;
  readonly name: string;
  readonly where?: string;
  /** The columns that a list reads besides the name. */
  readonly also: string;
  /** The view has the column `DEFINITION`. */
  readonly hasDefinition?: true;
}

/** `OBJECT_DATABASE` has a value for a target in the same database too. */
const TARGET = 'OBJECT_SCHEMA, OBJECT_NAME, OBJECT_TYPE, CASE WHEN OBJECT_DATABASE <> (SELECT DATABASE_NAME FROM SYS.M_DATABASE) THEN OBJECT_DATABASE END AS TARGET_DATABASE';

const VIEWS: Readonly<Record<CatalogKind, KindView>> = {
  table: { view: 'TABLES', name: 'TABLE_NAME', where: "IS_USER_DEFINED_TYPE = 'FALSE'", also: 'COMMENTS, TABLE_TYPE AS TYPE' },
  tableType: { view: 'TABLES', name: 'TABLE_NAME', where: "IS_USER_DEFINED_TYPE = 'TRUE'", also: 'COMMENTS' },
  view: { view: 'VIEWS', name: 'VIEW_NAME', also: 'COMMENTS, VIEW_TYPE AS TYPE', hasDefinition: true },
  procedure: { view: 'PROCEDURES', name: 'PROCEDURE_NAME', also: '', hasDefinition: true },
  function: { view: 'FUNCTIONS', name: 'FUNCTION_NAME', also: 'FUNCTION_USAGE_TYPE AS TYPE', hasDefinition: true },
  library: { view: 'LIBRARIES', name: 'LIBRARY_NAME', also: '', hasDefinition: true },
  sequence: { view: 'SEQUENCES', name: 'SEQUENCE_NAME', also: '' },
  synonym: { view: 'SYNONYMS', name: 'SYNONYM_NAME', also: TARGET },
  // the database makes up some for foreign keys
  trigger: { view: 'TRIGGERS', name: 'TRIGGER_NAME', where: "TRIGGER_NAME NOT LIKE '_SYS_TRIGGER_%'", also: 'SUBJECT_TABLE_NAME', hasDefinition: true },
};

/** The kinds whose definition the database writes on one line. */
const GENERATED: ReadonlySet<CatalogKind> = new Set(['table', 'tableType', 'sequence', 'synonym']);

/** What a synonym can stand for, by `OBJECT_TYPE`. */
const TARGET_KINDS: Readonly<Record<string, readonly IndexedObjectKind[]>> = {
  TABLE: ['table', 'tableType'],
  VIEW: ['view'],
  PROCEDURE: ['procedure'],
  FUNCTION: ['function'],
  LIBRARY: ['library'],
  SEQUENCE: ['sequence'],
  SYNONYM: ['synonym'],
};

const COLUMNS = 'COLUMN_NAME, DATA_TYPE_NAME, LENGTH, SCALE, IS_NULLABLE';
const PARAMETERS = 'PARAMETER_NAME, DATA_TYPE_NAME, LENGTH, SCALE, HAS_DEFAULT_VALUE';

/** A view with the parts of objects, and the rows of one object in their order. */
interface PartView {
  readonly view: string;
  /** The column with the name of the object. */
  readonly owner: string;
  readonly columns: string;
  readonly order: string;
}
const routineParameters = (kind: 'PROCEDURE' | 'FUNCTION'): PartView => ({
  view: `${kind}_PARAMETERS`,
  owner: `${kind}_NAME`,
  columns: `${PARAMETERS}, POSITION, PARAMETER_TYPE, TABLE_TYPE_SCHEMA, TABLE_TYPE_NAME, IS_INPLACE_TYPE`,
  order: 'POSITION',
});
const routineColumns = (kind: 'PROCEDURE' | 'FUNCTION'): PartView => ({
  view: `${kind}_PARAMETER_COLUMNS`,
  owner: `${kind}_NAME`,
  columns: `PARAMETER_NAME, PARAMETER_POSITION, ${COLUMNS}`,
  order: 'PARAMETER_POSITION, POSITION',
});
const PARTS = {
  tableColumns: { view: 'TABLE_COLUMNS', owner: 'TABLE_NAME', columns: `${COLUMNS}, COMMENTS, IS_HIDDEN, GENERATION_TYPE`, order: 'POSITION' },
  indexColumns: { view: 'INDEX_COLUMNS', owner: 'TABLE_NAME', columns: 'INDEX_NAME, "CONSTRAINT", COLUMN_NAME', order: 'INDEX_NAME, POSITION' },
  foreignKeys: { view: 'REFERENTIAL_CONSTRAINTS', owner: 'TABLE_NAME', columns: 'CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_SCHEMA_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, UPDATE_RULE, DELETE_RULE', order: 'CONSTRAINT_NAME, POSITION' },
  viewColumns: { view: 'VIEW_COLUMNS', owner: 'VIEW_NAME', columns: `${COLUMNS}, COMMENTS`, order: 'POSITION' },
  viewParameters: { view: 'VIEW_PARAMETERS', owner: 'VIEW_NAME', columns: PARAMETERS, order: 'POSITION' },
  procedureParameters: routineParameters('PROCEDURE'),
  procedureColumns: routineColumns('PROCEDURE'),
  functionParameters: routineParameters('FUNCTION'),
  functionColumns: routineColumns('FUNCTION'),
  members: { view: 'LIBRARY_MEMBERS', owner: 'LIBRARY_NAME', columns: 'MEMBER_NAME, MEMBER_TYPE, ACCESS_MODE', order: 'MEMBER_NAME' },
} as const satisfies Readonly<Record<string, PartView>>;

/** What the editor reads of the objects of a kind (`editor-catalog.md` §3). */
const EDITOR_PARTS: Readonly<Partial<Record<CatalogKind, Readonly<Partial<Record<keyof CatalogRows, PartView>>>>>> = {
  table: { columns: PARTS.tableColumns, indexColumns: PARTS.indexColumns },
  tableType: { columns: PARTS.tableColumns, indexColumns: PARTS.indexColumns },
  view: { columns: PARTS.viewColumns },
  procedure: { parameters: PARTS.procedureParameters, parameterColumns: PARTS.procedureColumns },
  function: { parameters: PARTS.functionParameters, parameterColumns: PARTS.functionColumns },
  library: { members: PARTS.members },
};

/** The kinds that the editor knows. */
const EDITOR_KINDS = (Object.keys(VIEWS) as CatalogKind[]).filter((kind): kind is IndexedObjectKind => kind !== 'trigger');
/** The columns of a list of several kinds. */
const LIST_COLUMNS = ['COMMENTS', 'TYPE', 'OBJECT_SCHEMA', 'OBJECT_NAME', 'OBJECT_TYPE', 'TARGET_DATABASE'];
/** The most names that one query asks for. */
const MOST_NAMES = 100;
/** The most schemas that the editor offers. */
const MOST_SCHEMAS = 5000;
const NO_PRIVILEGE = 258;
const NO_OBJECT = 259;
/** The error code for a column that does not exist. */
const NO_COLUMN = 260;
const NO_SCHEMA = 362;
/** The most synonyms between a name and its object. */
const MOST_STEPS = 10;
/** The columns that one query for the masks below a view names, and the time after which no other one starts, in milliseconds. */
const MASK_COLUMNS = 5;
const MASK_TIME = 10_000;

/** The user gets the values of an object, and not its masks (§6): a row for each reason. */
const SEES_VALUES = [
  'SELECT OWNER_NAME AS NAME FROM SYS.OWNERSHIP WHERE SCHEMA_NAME = ? AND OBJECT_NAME = ? AND OWNER_NAME = CURRENT_USER',
  'SELECT SCHEMA_OWNER AS NAME FROM SYS.SCHEMAS WHERE SCHEMA_NAME = ? AND SCHEMA_OWNER = CURRENT_USER',
  "SELECT GRANTEE AS NAME FROM SYS.EFFECTIVE_PRIVILEGES WHERE USER_NAME = CURRENT_USER AND PRIVILEGE = 'UNMASKED' AND IS_VALID = 'TRUE' AND SCHEMA_NAME = ? AND (OBJECT_NAME = ? OR OBJECT_TYPE = 'SCHEMA')",
].join(' UNION ALL ');
/** The columns with a mask in what a view reads, also over others. */
const MASKED_BELOW = (['TABLE', 'VIEW'] as const)
  .map((kind) => `SELECT ${COLUMNS} FROM SYS.${kind}_COLUMNS WHERE IS_MASKED = 'TRUE' AND (SCHEMA_NAME, ${kind}_NAME) IN (SELECT BASE_SCHEMA_NAME, BASE_OBJECT_NAME FROM SYS.OBJECT_DEPENDENCIES WHERE DEPENDENT_SCHEMA_NAME = ? AND DEPENDENT_OBJECT_NAME = ?)`)
  .join(' UNION ALL ');

/** The objects that a diagram of a schema lists together, one for each box under **Objects** (`catalog-diagram.md` §3.1). */
export type DiagramPart = 'table' | 'view' | 'tableType' | 'function' | 'routine';

interface KindWhere {
  readonly kind: CatalogKind;
  readonly where?: string;
}
/** Without the helper views of modeled views. */
const DIAGRAM_PARTS: Readonly<Record<DiagramPart, readonly KindWhere[]>> = {
  table: [{ kind: 'table' }],
  view: [{ kind: 'view', where: `VIEW_TYPE <> 'HIERARCHY' AND (SCHEMA_NAME <> '${REPOSITORY_SCHEMA}' OR VIEW_NAME NOT LIKE '%/%/%')` }],
  tableType: [{ kind: 'tableType' }],
  function: [{ kind: 'function', where: "FUNCTION_USAGE_TYPE = 'TABLE'" }],
  routine: [{ kind: 'procedure' }, { kind: 'function', where: "FUNCTION_USAGE_TYPE <> 'TABLE'" }, { kind: 'library' }],
};

/** An object that another one uses. */
export interface CatalogUse {
  readonly base: CatalogKey;
  /** `TABLE` also for a table type. */
  readonly type: string;
  /** Set for another database. */
  readonly database?: string;
  readonly dependent: CatalogKey;
}

/** What the catalog says about the relations of objects (`catalog-diagram.md` §2). */
export interface CatalogRelations {
  readonly uses: readonly CatalogUse[];
  /** The rows of `REFERENTIAL_CONSTRAINTS` and `ASSOCIATIONS`. */
  readonly foreignKeys: readonly SqlRow[];
  readonly associations: readonly SqlRow[];
}

/** The text of a routine, empty when the user may not see it. */
export interface RoutineText {
  readonly text: string;
  /** Where the names without a schema are. */
  readonly defaultSchema?: string;
  /** Procedures: it changes nothing. */
  readonly readOnly: boolean;
}

const MOST_TEXTS = 100;
const USE = 'BASE_SCHEMA_NAME, BASE_OBJECT_NAME, BASE_OBJECT_TYPE, CASE WHEN BASE_DATABASE_NAME <> (SELECT DATABASE_NAME FROM SYS.M_DATABASE) THEN BASE_DATABASE_NAME END AS BASE_DATABASE, DEPENDENT_SCHEMA_NAME, DEPENDENT_OBJECT_NAME';
const ASSOCIATION = 'SCHEMA_NAME, OBJECT_NAME, ASSOCIATION_NAME, TARGET_SCHEMA_NAME, TARGET_OBJECT_NAME, JOIN_CONDITION, JOIN_CARDINALITY, DEFAULT_FILTER';

const marks = (values: readonly unknown[]): string => values.map(() => '?').join(', ');
/** The lengths of the lists of names in a query. */
const LIST_SIZES = [1, 5, 25, 100, 500];
/**
 * Each value once, and the last one again up to one of a few lengths: the database compiles a query for every number of its
 * parameters, which takes much longer than to run it.
 */
function listOf(values: readonly string[]): string[] {
  const own = [...new Set(values)];
  const size = LIST_SIZES.find((length) => length >= own.length) ?? own.length;
  return [...own, ...Array.from({ length: own.length ? size - own.length : 0 }, () => own[own.length - 1])];
}
const parted = <T>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** The name of an object as the editor asks for it. */
export type CatalogKey = Pick<CatalogObject, 'schema' | 'name'>;
/** `key` as one string. */
export const keyOf = ({ schema, name }: CatalogKey): string => JSON.stringify([schema, name]);

const asIs = (text: string): string => text.replace(/[\\%_]/g, '\\$&');
/** A filter as a pattern for `LIKE ... ESCAPE '\'`. */
export const patternOf = (filter: string): string => `%${asIs(filter).replace(/\*/g, '%')}%`;

/** The name of a view in `QUALIFIED_NAME` of the views in `_SYS_BI`. A part of a view, such as `<package>/<view>/olap`, has the one of its view. */
const qualifiedName = ({ schema, name }: CatalogKey): string => (schema === REPOSITORY_SCHEMA ? name.split('/').slice(0, 2).join('::') : /^[^/]*::[^/]+/.exec(name)?.[0] ?? name);

/** `<schema>.<name>` as SQL writes it. A public synonym has no schema. */
export const catalogName = ({ schema, name }: Pick<CatalogObject, 'schema' | 'name'>): string => (schema === PUBLIC_SCHEMA ? sqlName(name) : `${sqlName(schema)}.${sqlName(name)}`);

/** A name for `GET_OBJECT_DEFINITION`, which folds one without quotes to upper case and does not know doubled quotes. */
const quotedAsIs = (name: string): string => `"${name}"`;

const hasCode = (error: unknown, ...codes: number[]): boolean => error instanceof SqlError && codes.includes(error.code);

function objectOf(kind: CatalogKind, row: SqlRow): CatalogObject {
  const comment = textOf(row.COMMENTS).replace(/\s+/g, ' ').trim();
  const type = textOf(row.TYPE);
  const database = textOf(row.TARGET_DATABASE);
  return {
    kind,
    schema: textOf(row.SCHEMA_NAME),
    name: textOf(row.NAME),
    ...(comment ? { comment } : {}),
    ...(type ? { type } : {}),
    ...(kind === 'synonym' ? { target: { schema: textOf(row.OBJECT_SCHEMA), object: textOf(row.OBJECT_NAME), type: textOf(row.OBJECT_TYPE), ...(database ? { database } : {}) } } : {}),
    ...(kind === 'trigger' ? { table: textOf(row.SUBJECT_TABLE_NAME) } : {}),
  };
}

/** Whether the object has parts to read. */
export const hasParts = (kind: CatalogKind): kind is Exclude<IndexedObjectKind, 'sequence'> => kind !== 'trigger' && kind !== 'sequence';

export class Catalog {
  private own: Promise<readonly CatalogSchema[]> | undefined;
  /** Whether `TABLES` says which ones are flexible. */
  private hasFlexibleTables = true;

  /** `container`: the schema of the HDI container of the connection. */
  constructor(
    private readonly connection: Pick<SqlConnection, 'query' | 'call'>,
    readonly container?: string,
  ) {}

  /** The schemas that come first (§1.3), as far as the user sees them. */
  ownSchemas(): Promise<readonly CatalogSchema[]> {
    this.own ??= this.readOwnSchemas().catch((error: unknown) => {
      this.own = undefined;
      throw error;
    });
    return this.own;
  }

  async currentSchema(): Promise<string> {
    const [row] = await this.connection.query('SELECT CURRENT_SCHEMA AS NAME FROM SYS.DUMMY');
    return textOf(row?.NAME);
  }

  private async readOwnSchemas(): Promise<readonly CatalogSchema[]> {
    const current = await this.currentSchema();
    const wanted: CatalogSchema[] = [
      ...(this.container ? [{ name: this.container, own: 'container' } as const] : []),
      ...(current && current !== this.container ? [{ name: current, own: 'current' } as const] : []),
    ];
    if (!wanted.length) return [];
    const seen = await this.connection.query(`SELECT SCHEMA_NAME AS NAME FROM SYS.SCHEMAS WHERE SCHEMA_NAME IN (${wanted.map(() => '?').join(', ')})`, wanted.map(({ name }) => name));
    const names = new Set(seen.map((r) => textOf(r.NAME)));
    return wanted.filter(({ name }) => names.has(name));
  }

  async schemas({ filter, after }: CatalogRange = {}): Promise<CatalogPage<CatalogSchema>> {
    const own = await this.ownSchemas();
    const names = own.map(({ name }) => name);
    const page = await this.page('SELECT SCHEMA_NAME AS NAME FROM SYS.SCHEMAS', 'SCHEMA_NAME', names.length ? [`SCHEMA_NAME NOT IN (${names.map(() => '?').join(', ')})`] : [], names, { filter, after });
    const others = page.items.map((row): CatalogSchema => ({ name: textOf(row.NAME) }));
    if (after !== undefined || !own.length) return { ...page, items: others };
    // the database decides what the filter fits, as for the others
    const fitting = filter
      ? new Set((await this.connection.query(`SELECT SCHEMA_NAME AS NAME FROM SYS.SCHEMAS WHERE SCHEMA_NAME IN (${names.map(() => '?').join(', ')}) AND UPPER(SCHEMA_NAME) LIKE UPPER(?) ESCAPE '\\'`, [...names, patternOf(filter)])).map((row) => textOf(row.NAME)))
      : new Set(names);
    return { ...page, items: [...own.filter(({ name }) => fitting.has(name)), ...others] };
  }

  async objects(kind: CatalogKind, schema: string, range: CatalogRange = {}): Promise<CatalogPage<CatalogObject>> {
    const { name, where } = VIEWS[kind];
    const page = await this.page(this.select(kind), name, ['SCHEMA_NAME = ?', ...(where ? [where] : [])], [schema], range);
    return { ...page, items: page.items.map((row) => objectOf(kind, row)) };
  }

  /** The objects with exactly this name, in one schema or in all. */
  async find(kind: CatalogKind, name: string, schema?: string): Promise<CatalogObject[]> {
    const { name: column, where } = VIEWS[kind];
    const conditions = [`${column} = ?`, ...(schema === undefined ? [] : ['SCHEMA_NAME = ?']), ...(where ? [where] : [])];
    const rows = await this.connection.query(`${this.select(kind)} WHERE ${conditions.join(' AND ')} ORDER BY SCHEMA_NAME LIMIT ${PAGE_SIZE}`, [name, ...(schema === undefined ? [] : [schema])]);
    return rows.map((row) => objectOf(kind, row));
  }

  /** The object that a synonym stands for, one step. `undefined` when it is in another database or the user does not see it. */
  async targetOf({ target }: CatalogObject): Promise<CatalogObject | undefined> {
    if (!target || target.database) return undefined;
    for (const kind of TARGET_KINDS[target.type] ?? []) {
      const [found] = await this.find(kind, target.object, target.schema);
      if (found) return found;
    }
    return undefined;
  }

  // ---- for a preview (`data-preview.md` §1, §3) ------------------------------------------------------------------------

  /** The input parameters of a view, or of the one that a synonym stands for. */
  async previewParameters(listed: CatalogObject): Promise<readonly ViewParameter[]> {
    const object = await this.behind(listed);
    if (object?.kind !== 'view') return [];
    const { schema, name, type } = object;
    if (type === 'ROW') return namedParameters(await this.connection.query(`SELECT ${PARTS.viewParameters.columns} FROM SYS.VIEW_PARAMETERS WHERE SCHEMA_NAME = ? AND VIEW_NAME = ? ORDER BY POSITION`, [schema, name]));
    const read = (view: string): Promise<readonly SqlRow[]> => this.connection.query(`SELECT * FROM _SYS_BI.${view} WHERE SCHEMA_NAME = ? AND QUALIFIED_NAME = ?`, [schema, qualifiedName({ schema, name })]);
    try {
      return placeholderParameters(...(await Promise.all([read('BIMC_ALL_VARIABLES_VIEW'), read('BIMC_VARIABLE_VIEW')])));
    } catch (error) {
      if (hasCode(error, NO_PRIVILEGE, NO_OBJECT, NO_COLUMN, NO_SCHEMA)) return [];
      throw error;
    }
  }

  /** The table that rows can go to, or the one that a synonym stands for (`data-import.md` §1). `undefined` for anything else. */
  async importTable(listed: CatalogObject): Promise<ImportTable | undefined> {
    const object = await this.behind(listed);
    if (object?.kind !== 'table') return undefined;
    const of = (columns: string, view: string, order: string): Promise<readonly SqlRow[]> => this.connection.query(`SELECT ${columns} FROM SYS.${view} WHERE SCHEMA_NAME = ? AND TABLE_NAME = ? ORDER BY ${order}`, [object.schema, object.name]);
    const [rows, indexes, masked] = await Promise.all([of(`${COLUMNS}, DEFAULT_VALUE, IS_HIDDEN, GENERATION_TYPE`, 'TABLE_COLUMNS', 'POSITION'), of(PARTS.indexColumns.columns, 'INDEX_COLUMNS', PARTS.indexColumns.order), this.ownMasks(object)]);
    const masks = new Set(masked);
    const key = new Set(indexesOf(indexes).find(({ kind }) => kind === 'primary')?.columns);
    const visible = rows.filter((row) => textOf(row.IS_HIDDEN) !== 'TRUE');
    const isFilled = (row: SqlRow): boolean => canFill(typeOf(row), textOf(row.GENERATION_TYPE));
    return {
      object,
      columns: visible.filter(isFilled).map((row) => {
        const name = textOf(row.COLUMN_NAME);
        return { name, type: typeOf(row), key: key.has(name), notNull: textOf(row.IS_NULLABLE) === 'FALSE', hasDefault: row.DEFAULT_VALUE != null || textOf(row.GENERATION_TYPE) !== '', masked: masks.has(name) };
      }),
      others: visible.filter((row) => !isFilled(row)).map((row) => textOf(row.COLUMN_NAME)),
    };
  }

  // ---- masks (§6) ------------------------------------------------------------------------------------------------------

  /**
   * The columns of a table or view, or of the one that a synonym stands for, that show the user masks instead of values.
   * `unfinished` gets how many columns of a view were asked for when the time ends before the last one.
   */
  async masksFor(listed: CatalogObject, unfinished?: (asked: number, all: number) => void): Promise<readonly string[]> {
    const object = await this.behind(listed);
    if (object?.kind !== 'table' && object?.kind !== 'view') return [];
    const masks = new Set(await this.ownMasks(object));
    if (object.kind === 'table') return [...masks];
    const columns = (await this.maskRows(object)).filter((row) => textOf(row.IS_HIDDEN) !== 'TRUE');
    const others = columns.filter((row) => !masks.has(textOf(row.COLUMN_NAME)));
    for (const name of await this.masksBelow(object, others, unfinished)) masks.add(name);
    return columns.map((row) => textOf(row.COLUMN_NAME)).filter((name) => masks.has(name));
  }

  /** The masks of the object itself that the user gets. */
  private async ownMasks(object: CatalogObject): Promise<string[]> {
    const masked = (await this.maskRows(object, true)).filter((row) => textOf(row.IS_HIDDEN) !== 'TRUE').map((row) => textOf(row.COLUMN_NAME));
    const { schema, name } = object;
    return masked.length && !(await this.optional(SEES_VALUES, [schema, name, schema, schema, name])).length ? masked : [];
  }

  /** The masks of what a view reads, as far as the user may know them. */
  private async masksBelow({ schema, name }: CatalogObject, columns: readonly SqlRow[], unfinished?: (asked: number, all: number) => void): Promise<string[]> {
    const below = await this.optional(MASKED_BELOW, [schema, name, schema, name]);
    if (!below.length) return [];
    // the time can end before all columns are asked for: the likely ones come first
    const names = new Set(below.map((row) => textOf(row.COLUMN_NAME)));
    const types = new Set(below.map(typeOf));
    const placeOf = (row: SqlRow): number => (names.has(textOf(row.COLUMN_NAME)) ? 0 : types.has(typeOf(row)) ? 1 : 2);
    const ordered = [0, 1, 2].flatMap((place) => columns.filter((row) => placeOf(row) === place)).map((row) => textOf(row.COLUMN_NAME));
    const masks: string[] = [];
    const end = performance.now() + MASK_TIME;
    for (const [i, part] of parted(ordered, MASK_COLUMNS).entries()) {
      if (performance.now() > end) {
        unfinished?.(i * MASK_COLUMNS, ordered.length);
        break;
      }
      const rows = await this.optional(
        `SELECT ROOT_COLUMN_NAME AS NAME, MASK_EXPRESSION_STATUS AS STATUS FROM SYS.EFFECTIVE_MASK_EXPRESSIONS WHERE USER_NAME = CURRENT_USER AND ROOT_SCHEMA_NAME = ? AND ROOT_OBJECT_NAME = ? AND ROOT_COLUMN_NAME IN (${marks(part)})`,
        [schema, name, ...part],
      );
      // the user may not know it: every column has a row otherwise
      if (!rows.length) break;
      masks.push(...rows.filter((row) => ['APPLIED', 'SESSION USER APPLIED'].includes(textOf(row.STATUS))).map((row) => textOf(row.NAME)));
    }
    return masks;
  }

  /** The columns with whether they have a mask. `isMasked`: only those with one. */
  private maskRows({ kind, schema, name }: CatalogObject, isMasked = false): Promise<readonly SqlRow[]> {
    const { view, owner } = kind === 'view' ? PARTS.viewColumns : PARTS.tableColumns;
    return this.optional(`SELECT ${COLUMNS}, IS_HIDDEN FROM SYS.${view} WHERE SCHEMA_NAME = ? AND ${owner} = ?${isMasked ? " AND IS_MASKED = 'TRUE'" : ''} ORDER BY POSITION`, [schema, name]);
  }

  /** The rows, or none when the database refuses the query. */
  private async optional(sql: string, parameters: readonly unknown[]): Promise<readonly SqlRow[]> {
    try {
      return await this.connection.query(sql, parameters);
    } catch (error) {
      if (error instanceof SqlError) return [];
      throw error;
    }
  }

  /** The object that a synonym stands for, also over other synonyms. */
  async behind(listed: CatalogObject): Promise<CatalogObject | undefined> {
    let object: CatalogObject | undefined = listed;
    for (let step = 0; object?.kind === 'synonym' && step < MOST_STEPS; step++) object = await this.targetOf(object);
    return object;
  }

  /** Whether the user may read rows of an object that the catalog does not show. */
  async accessTo(key: CatalogKey): Promise<'allowed' | 'denied' | 'missing'> {
    try {
      await this.connection.query(`SELECT * FROM ${catalogName(key)} LIMIT 0`);
    } catch (error) {
      if (hasCode(error, NO_PRIVILEGE)) return 'denied';
      if (hasCode(error, NO_OBJECT, NO_SCHEMA)) return 'missing';
      if (!(error instanceof SqlError)) throw error;
    }
    // another error is one of the object itself, such as a parameter without a value
    return 'allowed';
  }

  /** The object with its parts. */
  async read(listed: CatalogObject): Promise<CatalogDetails> {
    const { kind, schema, name } = listed;
    if (kind === 'trigger') throw new Error('A trigger has no parts.');
    const rowsOf = ({ view, owner, columns, order }: PartView): Promise<readonly SqlRow[]> =>
      this.connection.query(`SELECT ${columns} FROM SYS.${view} WHERE SCHEMA_NAME = ? AND ${owner} = ? ORDER BY ${order}`, [schema, name]);
    const object = { ...listed, kind };
    const maskedColumns = async (): Promise<string[]> => (await this.maskRows(listed, true)).map((row) => textOf(row.COLUMN_NAME));
    switch (kind) {
      case 'table':
      case 'tableType': {
        const [columns, indexColumns, foreignKeys, triggers, masked] = await Promise.all([
          rowsOf(PARTS.tableColumns),
          rowsOf(PARTS.indexColumns),
          kind === 'table' ? rowsOf(PARTS.foreignKeys) : [],
          kind === 'table' ? this.connection.query(`${this.select('trigger')} WHERE SUBJECT_TABLE_SCHEMA = ? AND SUBJECT_TABLE_NAME = ? AND ${VIEWS.trigger.where} ORDER BY TRIGGER_NAME`, [schema, name]) : [],
          kind === 'table' ? maskedColumns() : [],
        ]);
        return detailsOf(object, { columns, indexColumns, foreignKeys }, triggers.map((row) => objectOf('trigger', row)), undefined, masked);
      }
      case 'view': {
        const [columns, parameters, masked] = await Promise.all([rowsOf(PARTS.viewColumns), rowsOf(PARTS.viewParameters), maskedColumns()]);
        return detailsOf(object, { columns, parameters }, [], undefined, masked);
      }
      case 'procedure':
      case 'function': {
        const [parameters, parameterColumns] = await Promise.all([rowsOf(PARTS[`${kind}Parameters`]), rowsOf(PARTS[`${kind}Columns`])]);
        return detailsOf(object, { parameters, parameterColumns });
      }
      case 'library':
        return detailsOf(object, { members: await rowsOf(PARTS.members) });
      case 'synonym': {
        const target = await this.targetOf(listed);
        // a synonym for a synonym stays without the last target
        return detailsOf(object, {}, [], target && target.kind !== 'synonym' ? await this.read(target) : undefined);
      }
      case 'sequence':
        return detailsOf(object, {});
    }
  }

  // ---- for the editor (`editor-catalog.md` §3) ------------------------------------------------------------------------

  /** The names of the schemas by name. `more`: some are missing. */
  async schemaNames(): Promise<{ readonly names: readonly string[]; readonly more: boolean }> {
    const rows = await this.connection.query(`SELECT SCHEMA_NAME AS NAME FROM SYS.SCHEMAS ORDER BY SCHEMA_NAME LIMIT ${MOST_SCHEMAS + 1}`);
    return { names: rows.slice(0, MOST_SCHEMAS).map((row) => textOf(row.NAME)), more: rows.length > MOST_SCHEMAS };
  }

  /** The objects with these names, of every kind. */
  async named(keys: readonly CatalogKey[]): Promise<CatalogObject[]> {
    const wanted = new Set(keys.map(keyOf));
    const found = await Promise.all(
      parted(keys, MOST_NAMES).map((part) => {
        const schemas = listOf(part.map(({ schema }) => schema));
        const names = listOf(part.map(({ name }) => name));
        return this.union((column) => `SCHEMA_NAME IN (${marks(schemas)}) AND ${column} IN (${marks(names)})`, [...schemas, ...names]);
      }),
    );
    return found.flat().filter((object) => wanted.has(keyOf(object)));
  }

  /** The objects of a schema whose name, or its last part, `typed` starts. `more`: a kind has more than a page of them. */
  async starting(schema: string, typed: string): Promise<{ readonly objects: readonly CatalogObject[]; readonly more: boolean }> {
    const isPublic = schema === PUBLIC_SCHEMA;
    const pattern = `${asIs(typed)}%`;
    const patterns = typed ? [pattern, `%${schema === REPOSITORY_SCHEMA ? '/' : '::'}${pattern}`] : [];
    const where = (column: string): string =>
      ['SCHEMA_NAME = ?', ...(typed ? [`(UPPER(${column}) LIKE UPPER(?) ESCAPE '\\' OR UPPER(${column}) LIKE UPPER(?) ESCAPE '\\')`] : []), ...(isPublic ? ["OBJECT_SCHEMA <> 'SYS'"] : [])].join(' AND ');
    const objects = await this.union(where, [schema, ...patterns], isPublic ? ['synonym'] : EDITOR_KINDS, PAGE_SIZE + 1);
    const count = new Map<CatalogKind, number>();
    const shown = objects.filter(({ kind }) => {
      count.set(kind, (count.get(kind) ?? 0) + 1);
      return count.get(kind)! <= PAGE_SIZE;
    });
    return { objects: shown, more: shown.length < objects.length };
  }

  /** The objects that fit `where`, of several kinds in one statement. `limit`: the most of each kind. */
  private async union(where: (name: string) => string, values: readonly string[], kinds: readonly CatalogKind[] = EDITOR_KINDS, limit?: number): Promise<CatalogObject[]> {
    const parts = kinds.map((kind) => {
      const { view, name, also, where: always } = VIEWS[kind];
      const own = new Map(also.split(', ').map((item) => [/ AS (\w+)$/.exec(item)?.[1] ?? item, item]));
      const select = `SELECT '${kind}' AS KIND, SCHEMA_NAME, ${name} AS NAME, ${LIST_COLUMNS.map((column) => own.get(column) ?? `NULL AS ${column}`).join(', ')} FROM SYS.${view} WHERE ${where(name)}${always ? ` AND ${always}` : ''}`;
      return limit === undefined ? select : `SELECT * FROM (${select} ORDER BY ${name} LIMIT ${limit})`;
    });
    const rows = await this.connection.query(parts.join(' UNION ALL '), kinds.flatMap(() => values));
    return rows.map((row) => objectOf(textOf(row.KIND) as CatalogKind, row));
  }

  /** The objects with the parts that the editor shows, read together. `flexible`: a table that takes new columns. */
  async describe(listed: readonly CatalogObject[]): Promise<{ readonly details: CatalogDetails; readonly flexible: boolean }[]> {
    const objects = listed.filter((o): o is CatalogObject & { readonly kind: IndexedObjectKind } => o.kind !== 'trigger');
    const views = new Map<PartView, CatalogObject[]>();
    for (const object of objects) for (const part of Object.values(EDITOR_PARTS[object.kind] ?? {})) views.set(part, [...(views.get(part) ?? []), object]);
    const [flexible, ...read] = await Promise.all([this.flexibleTables(objects.filter(({ kind }) => kind === 'table')), ...[...views].map(async ([part, owners]) => [part, await this.partsOf(part, owners)] as const)]);
    const rows = new Map(read);
    return objects.map((object) => {
      const own = Object.entries(EDITOR_PARTS[object.kind] ?? {}).map(([name, part]) => [name, rows.get(part)?.get(keyOf(object)) ?? []]);
      return { details: detailsOf(object, Object.fromEntries(own) as CatalogRows), flexible: flexible.has(keyOf(object)) };
    });
  }

  // ---- for a diagram (`catalog-diagram.md` §2) -------------------------------------------------------------------------

  /** The number of objects of a schema in each part. */
  async countParts(schema: string, parts: readonly DiagramPart[], filter?: string): Promise<ReadonlyMap<DiagramPart, number>> {
    const counts = new Map(parts.map((part) => [part, 0]));
    const items = parts.flatMap((part) => DIAGRAM_PARTS[part].map((item) => ({ ...item, part })));
    if (!items.length) return counts;
    const sql = items.map((item) => `SELECT '${item.part}' AS PART, COUNT(*) AS TOTAL FROM SYS.${VIEWS[item.kind].view} WHERE ${this.partWhere(item, filter)}`).join(' UNION ALL ');
    for (const row of await this.connection.query(sql, items.flatMap(() => this.partValues(schema, filter)))) {
      const part = textOf(row.PART) as DiagramPart;
      counts.set(part, counts.get(part)! + Number(row.TOTAL));
    }
    return counts;
  }

  /** The objects of a schema in one part. */
  async listPart(schema: string, part: DiagramPart, filter?: string): Promise<CatalogObject[]> {
    const found = await Promise.all(
      DIAGRAM_PARTS[part].map(async (item) => (await this.connection.query(`${this.select(item.kind)} WHERE ${this.partWhere(item, filter)}`, this.partValues(schema, filter))).map((row) => objectOf(item.kind, row))),
    );
    return found.flat();
  }

  private partWhere({ kind, where: own }: KindWhere, filter: string | undefined): string {
    const { name, where } = VIEWS[kind];
    return ['SCHEMA_NAME = ?', ...(where ? [where] : []), ...(own ? [own] : []), ...(filter ? [`UPPER(${name}) LIKE UPPER(?) ESCAPE '\\'`] : [])].join(' AND ');
  }

  private partValues(schema: string, filter: string | undefined): string[] {
    return [schema, ...(filter ? [patternOf(filter)] : [])];
  }

  /** The relations of objects, in both directions. `code`: also what routines use them. */
  async relations(keys: readonly CatalogKey[], code: boolean): Promise<CatalogRelations> {
    const wanted = new Set(keys.map(keyOf));
    const schemas = listOf(keys.map(({ schema }) => schema));
    const names = listOf(keys.map(({ name }) => name));
    const values = [...schemas, ...names];
    const dependents = code ? ['VIEW', 'PROCEDURE', 'FUNCTION', 'LIBRARY'] : ['VIEW'];
    const of = async (columns: string, view: string, from: readonly [string, string], to: readonly [string, string], more: { readonly from?: string; readonly to?: string } = {}): Promise<readonly SqlRow[]> => {
      const part = ([schema, name]: readonly [string, string], where = ''): string => `SELECT ${columns} FROM SYS.${view} WHERE ${schema} IN (${marks(schemas)}) AND ${name} IN (${marks(names)})${where}`;
      const rows = await this.connection.query([part(from, more.from), part(to, more.to)].join(' UNION ALL '), [...values, ...values]);
      // schemas and names are asked for apart
      return rows.filter((row) => [from, to].some(([schema, name]) => wanted.has(keyOf({ schema: textOf(row[schema]), name: textOf(row[name]) }))));
    };
    const direct = ' AND DEPENDENCY_TYPE = 1';
    const [uses, foreignKeys, associations] = await Promise.all([
      of(USE, 'OBJECT_DEPENDENCIES', ['DEPENDENT_SCHEMA_NAME', 'DEPENDENT_OBJECT_NAME'], ['BASE_SCHEMA_NAME', 'BASE_OBJECT_NAME'], { from: direct, to: `${direct} AND DEPENDENT_OBJECT_TYPE IN (${dependents.map((type) => `'${type}'`).join(', ')})` }),
      of(`SCHEMA_NAME, TABLE_NAME, ${PARTS.foreignKeys.columns}, POSITION`, PARTS.foreignKeys.view, ['SCHEMA_NAME', 'TABLE_NAME'], ['REFERENCED_SCHEMA_NAME', 'REFERENCED_TABLE_NAME']),
      of(ASSOCIATION, 'ASSOCIATIONS', ['SCHEMA_NAME', 'OBJECT_NAME'], ['TARGET_SCHEMA_NAME', 'TARGET_OBJECT_NAME']),
    ]);
    return {
      uses: uses.map((row) => {
        const database = textOf(row.BASE_DATABASE);
        return {
          base: { schema: textOf(row.BASE_SCHEMA_NAME), name: textOf(row.BASE_OBJECT_NAME) },
          type: textOf(row.BASE_OBJECT_TYPE),
          ...(database ? { database } : {}),
          dependent: { schema: textOf(row.DEPENDENT_SCHEMA_NAME), name: textOf(row.DEPENDENT_OBJECT_NAME) },
        };
      }),
      foreignKeys,
      associations,
    };
  }

  /** The texts of procedures, functions and libraries, by {@link keyOf}. */
  async routineTexts(routines: readonly CatalogObject[]): Promise<ReadonlyMap<string, RoutineText>> {
    const texts = new Map<string, RoutineText>();
    await Promise.all(
      parted(routines, MOST_TEXTS).flatMap((part) =>
        (['procedure', 'function', 'library'] as const).map(async (kind) => {
          const own = part.filter((routine) => routine.kind === kind);
          if (!own.length) return;
          const schemas = listOf(own.map(({ schema }) => schema));
          const names = listOf(own.map(({ name }) => name));
          const { view, name } = VIEWS[kind];
          const rows = await this.connection.query(
            `SELECT SCHEMA_NAME, ${name} AS NAME, DEFAULT_SCHEMA_NAME, DEFINITION${kind === 'procedure' ? ', READ_ONLY' : ''} FROM SYS.${view} WHERE SCHEMA_NAME IN (${marks(schemas)}) AND ${name} IN (${marks(names)})`,
            [...schemas, ...names],
          );
          for (const row of rows) {
            const defaultSchema = textOf(row.DEFAULT_SCHEMA_NAME);
            texts.set(keyOf({ schema: textOf(row.SCHEMA_NAME), name: textOf(row.NAME) }), { text: textOf(row.DEFINITION), ...(defaultSchema ? { defaultSchema } : {}), readOnly: kind === 'function' || textOf(row.READ_ONLY) === 'TRUE' });
          }
        }),
      ),
    );
    return texts;
  }

  /** The rows of a view for several objects, by {@link keyOf}. */
  private async partsOf({ view, owner, columns, order }: PartView, objects: readonly CatalogObject[]): Promise<Map<string, SqlRow[]>> {
    const schemas = listOf(objects.map(({ schema }) => schema));
    const names = listOf(objects.map(({ name }) => name));
    const rows = await this.connection.query(`SELECT SCHEMA_NAME, ${owner} AS OWNER_NAME, ${columns} FROM SYS.${view} WHERE SCHEMA_NAME IN (${marks(schemas)}) AND ${owner} IN (${marks(names)}) ORDER BY SCHEMA_NAME, ${owner}, ${order}`, [...schemas, ...names]);
    const byObject = new Map<string, SqlRow[]>();
    for (const row of rows) {
      const key = keyOf({ schema: textOf(row.SCHEMA_NAME), name: textOf(row.OWNER_NAME) });
      const known = byObject.get(key);
      if (known) known.push(row);
      else byObject.set(key, [row]);
    }
    return byObject;
  }

  private async flexibleTables(tables: readonly CatalogObject[]): Promise<ReadonlySet<string>> {
    if (!tables.length || !this.hasFlexibleTables) return new Set();
    const [schemas, names] = [listOf(tables.map(({ schema }) => schema)), listOf(tables.map(({ name }) => name))];
    try {
      const rows = await this.connection.query(`SELECT SCHEMA_NAME, TABLE_NAME AS NAME FROM SYS.TABLES WHERE HAS_SCHEMA_FLEXIBILITY = 'TRUE' AND SCHEMA_NAME IN (${marks(schemas)}) AND TABLE_NAME IN (${marks(names)})`, [...schemas, ...names]);
      return new Set(rows.map((row) => keyOf({ schema: textOf(row.SCHEMA_NAME), name: textOf(row.NAME) })));
    } catch (error) {
      // SAP HANA Cloud has neither the column nor such tables
      if (!hasCode(error, NO_COLUMN)) throw error;
      this.hasFlexibleTables = false;
      return new Set();
    }
  }

  /** The statement that creates the object (§3). */
  async definition(object: CatalogObject): Promise<CatalogDefinition> {
    const { kind, schema, name } = object;
    const label = catalogName(object);
    try {
      const { tables } = await this.connection.call('CALL SYS.GET_OBJECT_DEFINITION(?, ?)', [quotedAsIs(schema), quotedAsIs(name)]);
      const text = textOf(tables[0]?.[0]?.OBJECT_CREATION_STATEMENT);
      if (text.trim()) return { text, generated: GENERATED.has(kind) };
    } catch (error) {
      if (hasCode(error, 397)) throw new Error(`${label} does not exist any more, or you may not see it. Refresh the catalog.`, { cause: error });
      if (!hasCode(error, NO_PRIVILEGE, 328)) throw error;
    }
    const text = await this.definitionColumn(object);
    if (!text.trim()) throw new Error(`the database does not show the definition of ${label}. You need more privileges for the object, or the system privilege CATALOG READ.`);
    return { text: kind === 'view' ? `CREATE VIEW ${label} AS\n${text}` : text, generated: false };
  }

  private async definitionColumn({ kind, schema, name }: CatalogObject): Promise<string> {
    const { view, name: column, hasDefinition } = VIEWS[kind];
    if (!hasDefinition) return '';
    const [row] = await this.connection.query(`SELECT DEFINITION FROM SYS.${view} WHERE SCHEMA_NAME = ? AND ${column} = ?`, [schema, name]);
    return textOf(row?.DEFINITION);
  }

  private select(kind: CatalogKind): string {
    const { view, name, also } = VIEWS[kind];
    return `SELECT SCHEMA_NAME, ${name} AS NAME${also ? `, ${also}` : ''} FROM SYS.${view}`;
  }

  /** One row more than the page tells whether there is another one. */
  private async page(select: string, column: string, where: readonly string[], values: readonly string[], { filter, after }: CatalogRange): Promise<CatalogPage<SqlRow>> {
    const conditions = [...where, ...(filter ? [`UPPER(${column}) LIKE UPPER(?) ESCAPE '\\'`] : []), ...(after === undefined ? [] : [`${column} > ?`])];
    const parameters = [...values, ...(filter ? [patternOf(filter)] : []), ...(after === undefined ? [] : [after])];
    const rows = await this.connection.query(`${select}${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''} ORDER BY ${column} LIMIT ${PAGE_SIZE + 1}`, parameters);
    const items = rows.slice(0, PAGE_SIZE);
    return { items, ...(rows.length > PAGE_SIZE ? { next: textOf(items[items.length - 1].NAME) } : {}) };
  }
}
