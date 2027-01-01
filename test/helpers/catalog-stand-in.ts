/**
 * A catalog in memory (`docs/specs/connectivity/live-access.md` §7). It evaluates the conditions, the order and the limit
 * of the queries, so that a test sees the rows that a database would give.
 *
 * The objects are written for this project.
 */
import { SqlError, type SqlConnection, type SqlRow } from '../../src/connectivity/sql';

export interface CatalogContent {
  readonly database?: string;
  readonly currentSchema: string;
  /** `TESTER` by default. */
  readonly user?: string;
  /** The rows of the views in `SYS` and `_SYS_BI`, in any order. */
  readonly views: Readonly<Record<string, readonly SqlRow[]>>;
  /** The definitions by `<schema>.<name>`, or the error code for them. */
  readonly definitions?: Readonly<Record<string, string | number>>;
  /** The error codes of queries for the rows of an object, by its name in SQL. Without one, the object is missing. */
  readonly access?: Readonly<Record<string, number | undefined>>;
  /** Columns that the database does not have, such as `HAS_SCHEMA_FLEXIBILITY` in SAP HANA Cloud. */
  readonly unknownColumns?: readonly string[];
}

export interface CatalogStandIn extends SqlConnection {
  /** The queries and calls, with their parameters. */
  readonly statements: { readonly sql: string; readonly parameters: readonly unknown[] }[];
  /** Fails the next statements with this. */
  failure?: Error;
}

const QUERY = /^SELECT (.+?) FROM (?:SYS|_SYS_BI)\.([A-Z_]+)(?: WHERE (.+?))?(?: ORDER BY ([A-Z_, ]+?))?(?: LIMIT (\d+))?$/;
/** The database of an object when it is another one: `CASE WHEN <column> <> ... END AS <name>`. */
const OTHER_DATABASE = /CASE WHEN ([A-Z_]+) <> \(SELECT DATABASE_NAME FROM SYS\.M_DATABASE\) THEN \1 END AS ([A-Z_]+)/;

/** A pattern of `LIKE` with `\` as the escape character. */
const likeOf = (pattern: string): RegExp =>
  new RegExp(`^${pattern.replace(/\\(.)|([%_])|([^\\%_])/g, (_, escaped?: string, wildcard?: string, other?: string) => (wildcard ? (wildcard === '%' ? '.*' : '.') : (escaped ?? other)!.replace(/[$()*+./?[\\\]^{|}-]/g, '\\$&')))}$`, 's');

/** `<` on the characters, as the order of the database. */
const before = (a: unknown, b: unknown): number => (a === b ? 0 : (a as string) < (b as string) ? -1 : 1);

/** The condition that an object is one of those that a view reads. The parentheses inside would end it for {@link QUERY}. */
const BASES = / AND \(SCHEMA_NAME, ([A-Z]+_NAME)\) IN \(SELECT BASE_SCHEMA_NAME, BASE_OBJECT_NAME FROM SYS\.OBJECT_DEPENDENCIES WHERE DEPENDENT_SCHEMA_NAME = \? AND DEPENDENT_OBJECT_NAME = \?\)$/;

/** Reads one condition, which takes its values from `next`. */
function conditionOf(text: string, next: () => unknown, user: string): (row: SqlRow) => boolean {
  let m: RegExpExecArray | null;
  if ((m = /^\((.+ OR .+)\)$/.exec(text))) {
    const either = m[1].split(' OR ').map((part) => conditionOf(part, next, user));
    return (row) => either.some((holds) => holds(row));
  }
  if ((m = /^([A-Z_]+) (=|>|<>) (\?|'[^']*'|CURRENT_USER)$/.exec(text))) {
    const [, column, operator, value] = m;
    const wanted = value === '?' ? next() : value === 'CURRENT_USER' ? user : value.slice(1, -1);
    return (row) => (operator === '>' ? before(row[column], wanted) > 0 : (row[column] === wanted) === (operator === '='));
  }
  if ((m = /^([A-Z_]+) = (\d+)$/.exec(text))) {
    const [, column, value] = m;
    return (row) => row[column] === Number(value);
  }
  if ((m = /^([A-Z_]+) IN \(('[^)]*')\)$/.exec(text))) {
    const [, column, values] = m;
    return (row) => values.split(', ').includes(`'${String(row[column])}'`);
  }
  if ((m = /^([A-Z_]+) (NOT )?IN \(([?, ]+)\)$/.exec(text))) {
    const [, column, not, marks] = m;
    const values = marks.split(',').map(next);
    return (row) => values.includes(row[column]) === !not;
  }
  if ((m = /^UPPER\(([A-Z_]+)\) LIKE UPPER\(\?\) ESCAPE '\\'$/.exec(text))) {
    const [, column] = m;
    const pattern = likeOf(String(next()).toUpperCase());
    return (row) => pattern.test(String(row[column]).toUpperCase());
  }
  if ((m = /^([A-Z_]+) NOT LIKE '([^']*)'$/.exec(text))) {
    const [, column, pattern] = m;
    return (row) => !likeOf(pattern).test(String(row[column]));
  }
  throw new Error(`The stand-in does not know the condition: ${text}`);
}

export function catalogStandIn(content: CatalogContent): CatalogStandIn {
  const { database = 'UNIT', currentSchema, user = 'TESTER', views, definitions = {}, access = {}, unknownColumns = [] } = content;
  const valueOf = (row: SqlRow, item: string): [string, unknown] => {
    const other = OTHER_DATABASE.exec(item);
    if (other) return [other[2], (row[other[1]] ?? database) === database ? null : row[other[1]]];
    const constant = /^'([^']*)' AS ([A-Z_]+)$/.exec(item);
    if (constant) return [constant[2], constant[1]];
    const [, column, name = column] = /^"?([A-Z_]+)"?(?: AS ([A-Z_]+))?$/.exec(item) ?? [];
    if (!column) throw new Error(`The stand-in does not know the column: ${item}`);
    if (!(column in row)) return [name, null];
    return [name, row[column]];
  };
  /** The rows of one `SELECT`, which takes its values from `next`. */
  const select = (sql: string, next: () => unknown): SqlRow[] => {
    const name = BASES.exec(sql)?.[1];
    if (name) {
      const [schema, view] = [next(), next()];
      const bases = (views.OBJECT_DEPENDENCIES ?? []).filter((row) => row.DEPENDENT_SCHEMA_NAME === schema && row.DEPENDENT_OBJECT_NAME === view);
      const part = sql.replace(BASES, '');
      return bases.flatMap((base) => select(`${part} AND SCHEMA_NAME = ? AND ${name} = ?`, ((values) => () => values.shift())([base.BASE_SCHEMA_NAME, base.BASE_OBJECT_NAME])));
    }
    const [, columns, view, where, order, limit] = QUERY.exec(sql) ?? [];
    if (!view) throw new Error(`The stand-in does not know the query: ${sql}`);
    const conditions = (where?.split(' AND ') ?? []).map((text) => conditionOf(text, next, user));
    const rows = view === 'DUMMY' ? [{ CURRENT_SCHEMA: currentSchema }] : (views[view] ?? []).filter((row) => conditions.every((holds) => holds(row)));
    const by = order?.split(', ') ?? [];
    const sorted = [...rows].sort((a, b) => by.reduce((found, column) => found || before(a[column], b[column]), 0));
    if (columns === '*') return sorted;
    const other = OTHER_DATABASE.exec(columns)?.[0] ?? '';
    const items = columns.replace(OTHER_DATABASE, '@').split(', ').map((item) => (item === '@' ? other : item));
    const total = / AS ([A-Z_]+)$/.exec(items.find((item) => item.startsWith('COUNT(*)')) ?? '')?.[1];
    if (total) return [{ ...Object.fromEntries(items.filter((item) => !item.startsWith('COUNT(*)')).map((item) => valueOf({}, item))), [total]: rows.length }];
    return sorted.slice(0, limit === undefined ? undefined : Number(limit)).map((row) => Object.fromEntries(items.map((item) => valueOf(row, item))));
  };
  const standIn: CatalogStandIn = {
    statements: [],
    query: async (sql, parameters = []) => {
      standIn.statements.push({ sql, parameters });
      if (standIn.failure) throw standIn.failure;
      if (sql.startsWith('SET SCHEMA ')) return [];
      const probe = /^SELECT \* FROM (.+) LIMIT 0$/.exec(sql)?.[1];
      if (probe !== undefined) {
        const code = probe in access ? access[probe] : 259;
        if (code !== undefined) throw new SqlError(code, `error ${code} of the stand-in`);
        return [];
      }
      const unknown = unknownColumns.find((name) => sql.includes(name));
      if (unknown) throw new SqlError(260, `invalid column name: ${unknown}`);
      const values = [...parameters];
      const rows = sql.split(' UNION ALL ').flatMap((part) => select(/^SELECT \* FROM \((.+)\)$/.exec(part)?.[1] ?? part, () => values.shift()));
      if (values.length) throw new Error(`${values.length} parameters without a place: ${sql}`);
      return rows;
    },
    call: async (sql, parameters = []) => {
      standIn.statements.push({ sql, parameters });
      if (standIn.failure) throw standIn.failure;
      if (sql !== 'CALL SYS.GET_OBJECT_DEFINITION(?, ?)') throw new Error(`The stand-in does not know the call: ${sql}`);
      // without quotes the database folds the name
      const [schema, name] = parameters.map((given) => (/^".*"$/s.test(String(given)) ? String(given).slice(1, -1) : String(given).toUpperCase()));
      const found = definitions[`${schema}.${name}`] ?? 397;
      if (typeof found === 'number') throw new SqlError(found, `error ${found} of the stand-in`);
      return { output: {}, tables: [[{ SCHEMA_NAME: schema, OBJECT_NAME: name, OBJECT_CREATION_STATEMENT: Buffer.from(found) }]] };
    },
    close: async () => undefined,
  };
  return standIn;
}

/** A row of a view with columns. `type` is as SQL writes it. */
export const column = (owner: SqlRow, name: string, type: string, more: SqlRow = {}): SqlRow => {
  const [, dataType, length, scale] = /^(\w+)(?:\((\d+)(?:,(\d+))?\))?$/.exec(type)!;
  return { ...owner, COLUMN_NAME: name, DATA_TYPE_NAME: dataType, LENGTH: length ? Number(length) : 10, SCALE: scale ? Number(scale) : null, IS_NULLABLE: 'TRUE', COMMENTS: null, IS_HIDDEN: 'FALSE', GENERATION_TYPE: null, ...more };
};
/** The rows with their places. */
export const placed = (rows: readonly SqlRow[]): SqlRow[] => rows.map((row, i) => ({ ...row, POSITION: i + 1 }));
/** A row of `TABLES`. */
export const table = (schema: string, name: string, more: SqlRow = {}): SqlRow => ({ SCHEMA_NAME: schema, TABLE_NAME: name, IS_USER_DEFINED_TYPE: 'FALSE', TABLE_TYPE: 'COLUMN', COMMENTS: null, ...more });
const parameter = (owner: SqlRow, name: string, type: string, mode: string, more: SqlRow = {}): SqlRow => {
  const { DATA_TYPE_NAME, LENGTH, SCALE } = column({}, name, type);
  return { ...owner, PARAMETER_NAME: name, DATA_TYPE_NAME, LENGTH, SCALE, PARAMETER_TYPE: mode, HAS_DEFAULT_VALUE: 'FALSE', TABLE_TYPE_SCHEMA: null, TABLE_TYPE_NAME: null, IS_INPLACE_TYPE: 'FALSE', ...more };
};

const orders = { SCHEMA_NAME: 'SHOP', TABLE_NAME: 'ORDERS' };
const customers = { SCHEMA_NAME: 'SHOP', TABLE_NAME: 'app.db::Customers' };
const itemType = { SCHEMA_NAME: 'SHOP', TABLE_NAME: 'TT_ITEMS' };
const openOrders = { SCHEMA_NAME: 'SHOP', VIEW_NAME: 'V_OPEN' };
const salesView = { SCHEMA_NAME: '_SYS_BIC', VIEW_NAME: 'shop.models/CV_SALES' };
const close = { SCHEMA_NAME: 'SHOP', PROCEDURE_NAME: 'P_CLOSE' };
const byDay = { SCHEMA_NAME: 'SHOP', FUNCTION_NAME: 'F_BY_DAY' };
const rate = { SCHEMA_NAME: 'SHOP', FUNCTION_NAME: 'F_RATE' };
const library = { SCHEMA_NAME: 'SHOP', LIBRARY_NAME: 'L_TOOLS' };
const synonym = (schema: string, name: string, target: string, type = 'TABLE', to = 'SHOP', database = 'UNIT'): SqlRow => ({ SCHEMA_NAME: schema, SYNONYM_NAME: name, OBJECT_DATABASE: database, OBJECT_SCHEMA: to, OBJECT_NAME: target, OBJECT_TYPE: type });
const trigger = (name: string): SqlRow => ({ SCHEMA_NAME: 'SHOP', TRIGGER_NAME: name, SUBJECT_TABLE_SCHEMA: 'SHOP', SUBJECT_TABLE_NAME: 'ORDERS' });

/** The tables of the schema `BIG`. */
export const BIG_TABLES = 10_000;

/** A shop with an object of every kind, and a schema with many tables. */
export const SHOP: CatalogContent = {
  currentSchema: 'TESTER',
  views: {
    SCHEMAS: ['_SYS_BIC', 'SHOP', 'BIG', 'TESTER', 'ARCHIVE', 'SHOP_100%'].map((name) => ({ SCHEMA_NAME: name })),
    TABLES: [
      table('SHOP', 'ORDERS', { COMMENTS: 'Orders of\n  the shop' }),
      table('SHOP', 'app.db::Customers'),
      table('SHOP', 'TT_ITEMS', { IS_USER_DEFINED_TYPE: 'TRUE', TABLE_TYPE: 'ROW' }),
      table('ARCHIVE', 'ORDERS'),
      ...Array.from({ length: BIG_TABLES }, (_, i) => table('BIG', `T${String(i).padStart(5, '0')}`, { TABLE_TYPE: 'ROW' })),
    ],
    TABLE_COLUMNS: [
      // the database gives no order by itself
      ...placed([
        column(orders, 'ID', 'BIGINT', { IS_NULLABLE: 'FALSE', GENERATION_TYPE: 'BY DEFAULT AS IDENTITY' }),
        column(orders, 'REGION', 'NVARCHAR(3)', { IS_NULLABLE: 'FALSE' }),
        column(orders, 'Customer', 'INTEGER'),
        column(orders, 'AMOUNT', 'DECIMAL(15,2)', { COMMENTS: 'net' }),
        column(orders, 'WEIGHT', 'DECIMAL(34)', { SCALE: null }),
        column(orders, 'NOTE', 'NCLOB', { IS_HIDDEN: 'TRUE' }),
      ]).reverse(),
      ...placed([column(customers, 'ID', 'INTEGER', { IS_NULLABLE: 'FALSE' })]),
      ...placed([column(itemType, 'ORDER_ID', 'BIGINT'), column(itemType, 'ITEM', 'NVARCHAR(40)')]),
    ],
    INDEX_COLUMNS: [
      { ...orders, INDEX_NAME: '_SYS_TREE_CS_#1_#P0', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: 'ID', POSITION: 2 },
      { ...orders, INDEX_NAME: '_SYS_TREE_CS_#1_#P0', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: 'REGION', POSITION: 1 },
      { ...orders, INDEX_NAME: 'A_CUSTOMER', CONSTRAINT: null, COLUMN_NAME: 'Customer', POSITION: 1 },
      { ...orders, INDEX_NAME: 'U_NOTE', CONSTRAINT: 'NOT_NULL_UNIQUE', COLUMN_NAME: 'AMOUNT', POSITION: 1 },
      { ...customers, INDEX_NAME: '_SYS_TREE_CS_#2_#P0', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: 'ID', POSITION: 1 },
    ],
    REFERENTIAL_CONSTRAINTS: [
      { ...orders, CONSTRAINT_NAME: 'FK_CUSTOMER', COLUMN_NAME: 'Customer', POSITION: 1, REFERENCED_SCHEMA_NAME: 'SHOP', REFERENCED_TABLE_NAME: 'app.db::Customers', REFERENCED_COLUMN_NAME: 'ID', UPDATE_RULE: 'RESTRICT', DELETE_RULE: 'CASCADE' },
    ],
    TRIGGERS: [trigger('TR_ORDERS'), trigger('_SYS_TRIGGER_RUL_DEL_1_#0_#')],
    VIEWS: [
      { ...openOrders, VIEW_TYPE: 'ROW', COMMENTS: null, DEFINITION: Buffer.from('SELECT ID FROM SHOP.ORDERS') },
      { ...salesView, VIEW_TYPE: 'CALC', COMMENTS: null, DEFINITION: null },
      { ...salesView, VIEW_NAME: 'shop.models/CV_SALES/olap', VIEW_TYPE: 'OLAP', COMMENTS: null, DEFINITION: null },
    ],
    VIEW_COLUMNS: placed([column(openOrders, 'ID', 'BIGINT')]).concat(placed([column(salesView, 'AMOUNT', 'DECIMAL(15,2)')])),
    VIEW_PARAMETERS: placed([parameter(salesView, 'P_YEAR', 'NVARCHAR(4)', 'IN', { HAS_DEFAULT_VALUE: 'TRUE' })]),
    PROCEDURES: [{ ...close, DEFINITION: null }],
    PROCEDURE_PARAMETERS: placed([
      parameter(close, 'DAY', 'DATE', 'IN', { HAS_DEFAULT_VALUE: 'TRUE' }),
      parameter(close, 'ITEMS', 'TABLE_TYPE', 'IN', { TABLE_TYPE_SCHEMA: 'SHOP', TABLE_TYPE_NAME: 'TT_ITEMS' }),
      parameter(close, 'RESULT', 'TABLE_TYPE', 'OUT', { TABLE_TYPE_SCHEMA: '', TABLE_TYPE_NAME: '', IS_INPLACE_TYPE: 'TRUE' }),
      parameter(close, 'TOTAL', 'DECIMAL(65535,0)', 'INOUT'),
    ]),
    PROCEDURE_PARAMETER_COLUMNS: [
      ...placed([column({ ...close, PARAMETER_NAME: 'ITEMS', PARAMETER_POSITION: 2 }, 'ORDER_ID', 'BIGINT'), column({ ...close, PARAMETER_NAME: 'ITEMS', PARAMETER_POSITION: 2 }, 'ITEM', 'NVARCHAR(40)')]),
      ...placed([column({ ...close, PARAMETER_NAME: 'RESULT', PARAMETER_POSITION: 3 }, 'ID', 'BIGINT'), column({ ...close, PARAMETER_NAME: 'RESULT', PARAMETER_POSITION: 3 }, 'SUM', 'DECIMAL(15,2)')]),
    ],
    FUNCTIONS: [
      { ...byDay, FUNCTION_USAGE_TYPE: 'TABLE' },
      { ...rate, FUNCTION_USAGE_TYPE: 'SCALAR' },
    ],
    FUNCTION_PARAMETERS: [
      { ...parameter(byDay, 'DAY', 'DATE', 'IN'), POSITION: 1 },
      { ...parameter(byDay, '_SYS_SS2_RETURN_VAR_', 'TABLE_TYPE', 'RETURN', { TABLE_TYPE_SCHEMA: 'SHOP', TABLE_TYPE_NAME: 'TT_ITEMS' }), POSITION: 0 },
      { ...parameter(rate, 'CURRENCY', 'NVARCHAR(3)', 'IN'), POSITION: 1 },
      { ...parameter(rate, 'RATE', 'DECIMAL(9,4)', 'RETURN'), POSITION: 0 },
    ],
    FUNCTION_PARAMETER_COLUMNS: placed([column({ ...byDay, PARAMETER_NAME: '_SYS_SS2_RETURN_VAR_', PARAMETER_POSITION: 0 }, 'ORDER_ID', 'BIGINT'), column({ ...byDay, PARAMETER_NAME: '_SYS_SS2_RETURN_VAR_', PARAMETER_POSITION: 0 }, 'ITEM', 'NVARCHAR(40)')]),
    LIBRARIES: [library],
    LIBRARY_MEMBERS: [
      { ...library, MEMBER_NAME: 'ROUNDED', MEMBER_TYPE: 'FUNCTION', ACCESS_MODE: 'PUBLIC' },
      { ...library, MEMBER_NAME: 'DIGITS', MEMBER_TYPE: 'VARIABLE', ACCESS_MODE: 'PRIVATE' },
    ],
    SEQUENCES: [{ SCHEMA_NAME: 'SHOP', SEQUENCE_NAME: 'S_ORDERS' }],
    SYNONYMS: [
      synonym('SHOP', 'SY_ORDERS', 'ORDERS'),
      synonym('SHOP', 'SY_TYPE', 'TT_ITEMS'),
      synonym('SHOP', 'SY_FAR', 'ORDERS', 'TABLE', 'SHOP', 'OTHER'),
      synonym('SHOP', 'SY_HIDDEN', 'SECRET', 'VIEW', 'HR'),
      synonym('PUBLIC', 'DUMMY', 'DUMMY', 'TABLE', 'SYS'),
    ],
  },
  definitions: {
    'SHOP.ORDERS': 'CREATE COLUMN TABLE "SHOP"."ORDERS" ("ID" BIGINT CS_FIXED, "REGION" NVARCHAR(3), PRIMARY KEY INVERTED VALUE ("REGION", "ID"))',
    'SHOP.V_OPEN': 258,
    'SHOP.P_CLOSE': 258,
    'SHOP.S_ORDERS': 258,
    'SHOP.F_RATE': "create function f_rate (currency nvarchar(3))\n  returns rate decimal(9,4) as\nbegin rate = 1; end",
    'SHOP.TR_ORDERS': 'CREATE TRIGGER TR_ORDERS AFTER INSERT ON ORDERS BEGIN END',
  },
};
