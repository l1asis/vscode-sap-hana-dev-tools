/** Reads the schemas and objects of a database from its system views (`docs/specs/connectivity/catalog.md` §1–§3). */
import type { IndexedObjectKind } from '../analyzer/schema-index';
import { sqlName } from '../sql/statement-generator';
import { detailsOf, textOf, type CatalogDetails, type CatalogKind, type CatalogObject } from './catalog-objects';
import { SqlError, type SqlConnection, type SqlRow } from './sql';

/** The most rows of a page. */
export const PAGE_SIZE = 500;
/** The schema of the public synonyms. `SCHEMAS` does not have it. */
export const PUBLIC_SCHEMA = 'PUBLIC';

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
const ROUTINE_PARAMETERS = `${PARAMETERS}, POSITION, PARAMETER_TYPE, TABLE_TYPE_SCHEMA, TABLE_TYPE_NAME, IS_INPLACE_TYPE`;

/** A filter as a pattern for `LIKE ... ESCAPE '\'`. */
export const patternOf = (filter: string): string => `%${filter.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '%')}%`;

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

  /** `container`: the schema of the HDI container of the connection. */
  constructor(
    private readonly connection: Pick<SqlConnection, 'query' | 'call'>,
    private readonly container?: string,
  ) {}

  /** The schemas that come first (§1.3), as far as the user sees them. */
  ownSchemas(): Promise<readonly CatalogSchema[]> {
    this.own ??= this.readOwnSchemas().catch((error: unknown) => {
      this.own = undefined;
      throw error;
    });
    return this.own;
  }

  private async readOwnSchemas(): Promise<readonly CatalogSchema[]> {
    const [row] = await this.connection.query('SELECT CURRENT_SCHEMA AS NAME FROM SYS.DUMMY');
    const current = textOf(row?.NAME);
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

  /** The object with its parts. */
  async read(listed: CatalogObject): Promise<CatalogDetails> {
    const { kind, schema, name } = listed;
    if (kind === 'trigger') throw new Error('A trigger has no parts.');
    const rowsOf = (view: string, owner: string, columns: string, order: string): Promise<readonly SqlRow[]> =>
      this.connection.query(`SELECT ${columns} FROM SYS.${view} WHERE SCHEMA_NAME = ? AND ${owner} = ? ORDER BY ${order}`, [schema, name]);
    const object = { ...listed, kind };
    switch (kind) {
      case 'table':
      case 'tableType': {
        const [columns, indexColumns, foreignKeys, triggers] = await Promise.all([
          rowsOf('TABLE_COLUMNS', 'TABLE_NAME', `${COLUMNS}, COMMENTS, IS_HIDDEN, GENERATION_TYPE`, 'POSITION'),
          rowsOf('INDEX_COLUMNS', 'TABLE_NAME', 'INDEX_NAME, "CONSTRAINT", COLUMN_NAME', 'INDEX_NAME, POSITION'),
          kind === 'table' ? rowsOf('REFERENTIAL_CONSTRAINTS', 'TABLE_NAME', 'CONSTRAINT_NAME, COLUMN_NAME, REFERENCED_SCHEMA_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME, UPDATE_RULE, DELETE_RULE', 'CONSTRAINT_NAME, POSITION') : [],
          kind === 'table' ? this.connection.query(`${this.select('trigger')} WHERE SUBJECT_TABLE_SCHEMA = ? AND SUBJECT_TABLE_NAME = ? AND ${VIEWS.trigger.where} ORDER BY TRIGGER_NAME`, [schema, name]) : [],
        ]);
        return detailsOf(object, { columns, indexColumns, foreignKeys }, triggers.map((row) => objectOf('trigger', row)));
      }
      case 'view': {
        const [columns, parameters] = await Promise.all([
          rowsOf('VIEW_COLUMNS', 'VIEW_NAME', `${COLUMNS}, COMMENTS`, 'POSITION'),
          rowsOf('VIEW_PARAMETERS', 'VIEW_NAME', PARAMETERS, 'POSITION'),
        ]);
        return detailsOf(object, { columns, parameters });
      }
      case 'procedure':
      case 'function': {
        const [view, owner] = kind === 'procedure' ? ['PROCEDURE', 'PROCEDURE_NAME'] : ['FUNCTION', 'FUNCTION_NAME'];
        const [parameters, parameterColumns] = await Promise.all([
          rowsOf(`${view}_PARAMETERS`, owner, ROUTINE_PARAMETERS, 'POSITION'),
          rowsOf(`${view}_PARAMETER_COLUMNS`, owner, `PARAMETER_NAME, PARAMETER_POSITION, ${COLUMNS}`, 'PARAMETER_POSITION, POSITION'),
        ]);
        return detailsOf(object, { parameters, parameterColumns });
      }
      case 'library':
        return detailsOf(object, { members: await rowsOf('LIBRARY_MEMBERS', 'LIBRARY_NAME', 'MEMBER_NAME, MEMBER_TYPE, ACCESS_MODE', 'MEMBER_NAME') });
      case 'synonym': {
        const target = await this.targetOf(listed);
        // a synonym for a synonym stays without the last target
        return detailsOf(object, {}, [], target && target.kind !== 'synonym' ? await this.read(target) : undefined);
      }
      case 'sequence':
        return detailsOf(object, {});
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
      if (!hasCode(error, 258, 328)) throw error;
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
