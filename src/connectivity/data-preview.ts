/** The query of a data preview, its conditions and its session (`docs/specs/connectivity/data-preview.md` §2, §4). Pure, no `vscode` import. */
import { sqlName } from '../sql/statement-generator';
import { catalogName } from './catalog';
import type { CatalogObject } from './catalog-objects';
import { sqlLiteral } from './export-formats';
import type { FilterOperator, FilterView, SortView } from './results-protocol';
import type { RunStatement } from './run-statements';
import { SqlError, type SqlColumn, type SqlResultSet, type SqlSession, type SqlType } from './sql';
import type { RunAccess } from './sql-run';
import { kindOf, typeName, typeNamed } from './sql-values';
import { checkedText } from './view-parameters';

// ---- conditions (§2.1) -------------------------------------------------------------------------------------------------

const EQUAL: readonly FilterOperator[] = ['=', '<>'];
const ORDERED: readonly FilterOperator[] = [...EQUAL, '<', '<=', '>', '>='];
const PARTS: readonly FilterOperator[] = ['contains', 'starts'];
const NULLS: readonly FilterOperator[] = ['null', 'notNull'];

/** Large objects, and types that the extension does not know. */
const isOpaque = (type: SqlType): boolean => /^(?:N?CLOB|BLOB|TEXT|BINTEXT|ST_|REAL_VECTOR|unknown)/.test(typeName(type));

/** What the database can compare a column of this type with. */
export function operatorsFor(type: SqlType): readonly FilterOperator[] {
  if (isOpaque(type)) return /^N?CLOB/.test(typeName(type)) ? [...PARTS, ...NULLS] : NULLS;
  const kind = kindOf(type);
  return [...(kind === 'boolean' ? EQUAL : ORDERED), ...(kind === 'text' ? PARTS : []), ...NULLS];
}

export const isSortable = (type: SqlType): boolean => !isOpaque(type);

const UNKNOWN = typeNamed('NVARCHAR');

function conditionOf({ column, operator, value }: FilterView, type: SqlType): { readonly text: string } | { readonly problem: string } {
  const name = sqlName(column);
  switch (operator) {
    case 'null':
      return { text: `${name} IS NULL` };
    case 'notNull':
      return { text: `${name} IS NOT NULL` };
    case 'contains':
    case 'starts': {
      if (!value) return { problem: 'Enter a text.' };
      const pattern = `${operator === 'contains' ? '%' : ''}${value.replace(/[\\%_]/g, '\\$&')}%`;
      return { text: `UPPER(${name}) LIKE UPPER(${sqlLiteral(pattern, UNKNOWN)}) ESCAPE '\\'` };
    }
    default: {
      const checked = checkedText(value, type);
      return 'problem' in checked ? checked : { text: `${name} ${operator} ${sqlLiteral(checked.text, type)}` };
    }
  }
}

// ---- query (§2) ------------------------------------------------------------------------------------------------------

/** Lets the database test the values of a column instead of each row (§2.2). */
const TEXT_HINT = ' WITH HINT(NO_USE_HEX_PLAN)';
/** The code of the error for a hint that the system does not know. */
const UNKNOWN_HINT = 468;

const isTable = ({ kind, target }: Pick<CatalogObject, 'kind' | 'target'>): boolean => kind === 'table' || (kind === 'synonym' && target?.type === 'TABLE');

export interface PreviewQuery {
  readonly object: Pick<CatalogObject, 'kind' | 'schema' | 'name' | 'target'>;
  /** The arguments for its parameters, as SQL writes them. */
  readonly arguments: readonly string[];
  readonly filters: readonly FilterView[];
  readonly order: readonly SortView[];
  readonly limit: number;
}

/** The query for all rows. `values`: the arguments for the parameters, as SQL writes them. */
export const allRowsSql = (object: Pick<CatalogObject, 'schema' | 'name'>, values: readonly string[]): string => `SELECT * FROM ${catalogName(object)}${values.length ? `(${values.join(', ')})` : ''}`;

/** The number of these rows, as `N`. */
export const countSql = (object: Pick<CatalogObject, 'schema' | 'name'>, values: readonly string[]): string => allRowsSql(object, values).replace('*', 'COUNT(*) AS N');

/** A query of the extension, for a run. */
export const queryStatement = (text: string): RunStatement => ({ text, start: 0, end: text.length, kind: 'read', verb: 'SELECT', placeholders: [] });

/** The query, or what is wrong with each condition. `columns`: those of the rows before. */
export function previewSql({ object, arguments: values, filters, order, limit }: PreviewQuery, columns: readonly SqlColumn[]): { readonly sql: string } | { readonly problems: readonly (string | null)[] } {
  const conditions = filters.map((filter) => conditionOf(filter, columns.find(({ name }) => name === filter.column)?.type ?? UNKNOWN));
  if (conditions.some((one) => 'problem' in one)) return { problems: conditions.map((one) => ('problem' in one ? one.problem : null)) };
  const where = conditions.map((one) => ('text' in one ? one.text : '')).join(' AND ');
  const by = order.map(({ column, descending }) => `${sqlName(column)}${descending ? ' DESC' : ''}`).join(', ');
  const hint = isTable(object) && filters.some(({ operator }) => PARTS.includes(operator)) ? TEXT_HINT : '';
  return {
    sql: `${[allRowsSql(object, values), ...(where ? [`WHERE ${where}`] : []), ...(by ? [`ORDER BY ${by}`] : []), `LIMIT ${limit}`].join(' ')}${hint}`,
  };
}

// ---- errors ------------------------------------------------------------------------------------------------------------

const NO_PRIVILEGE = 258;

export const noPrivilege = (user: string, connection: string, object: Pick<CatalogObject, 'schema' | 'name'>): string => `the user ${user} of ${connection} has no SELECT privilege on ${catalogName(object)}.`;

/** Why a query gave no rows. `instead`: what helps with an analytic view. */
export function previewProblem({ message, code }: { readonly message: string; readonly code?: number }, object: CatalogObject, { name, user }: { readonly name: string; readonly user: string }, instead = 'Open the query to add them.'): string {
  const isModeled = object.type !== undefined && ['CALC', 'OLAP', 'JOIN', 'HIERARCHY'].includes(object.type);
  if (code === NO_PRIVILEGE) {
    const text = noPrivilege(user, name, object);
    return `${text[0].toUpperCase()}${text.slice(1)}${isModeled ? ' The view can also need an analytic privilege.' : ''}`;
  }
  const text = code === undefined ? message : `${message} (${code})`;
  return object.type === 'OLAP' ? `${text}. An analytic view needs an aggregate function for each measure. ${instead}` : text;
}

// ---- session (§4.1) ------------------------------------------------------------------------------------------------------

const IDLE_MS = 10 * 60_000;

/** The driver tells a lost connection by a code of its own, and an error of the database by a number. */
const isLost = (error: unknown): boolean => error instanceof Error && 'code' in error && typeof error.code === 'string';

/** The session of a preview, which opens with a query and goes on for the next ones. */
export class PreviewSession {
  private opening: Promise<SqlSession | undefined> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private usedAt = 0;
  /** The system does not know the hint for text conditions. */
  private refusesHint = false;

  /** `open` gives `undefined` when the user cancels the login. */
  constructor(
    private readonly open: () => Promise<SqlSession | undefined>,
    private readonly idle = IDLE_MS,
  ) {}

  /** The query as this system takes it. */
  textFor(sql: string): string {
    return this.refusesHint && sql.endsWith(TEXT_HINT) ? sql.slice(0, -TEXT_HINT.length) : sql;
  }

  /** The session for one query. Closing it frees the result, and leaves the session open for a while. */
  forQuery(): RunAccess {
    const results: SqlResultSet[] = [];
    let isCancelled = false;
    const used = ({ columns, next, close }: SqlResultSet): SqlResultSet => ({ columns, close, next: () => (this.touch(), next()) });
    return {
      execute: async (sql) => {
        for (let wasOpen = this.opening !== undefined; ; wasOpen = false) {
          this.touch();
          const session = await this.session();
          if (!session || isCancelled) return undefined;
          try {
            const execution = await session.execute(this.textFor(sql));
            if (!execution) return undefined;
            results.push(...execution.results);
            return { ...execution, results: execution.results.map(used) };
          } catch (error) {
            if (error instanceof SqlError && error.code === UNKNOWN_HINT && this.textFor(sql).endsWith(TEXT_HINT)) {
              this.refusesHint = true;
              continue;
            }
            if (!isLost(error)) throw error;
            await this.close();
            // it ended since the last query
            if (!wasOpen || isCancelled) throw error;
          }
        }
      },
      cancel: () => {
        isCancelled = true;
        return this.close();
      },
      close: async () => {
        // without a session, they are gone already
        for (const result of results.splice(0)) void result.close().catch(() => undefined);
        this.wait();
      },
    };
  }

  private session(): Promise<SqlSession | undefined> {
    if (this.opening) return this.opening;
    const opening = this.open();
    this.opening = opening;
    const forget = (): void => {
      if (this.opening === opening) this.opening = undefined;
    };
    opening.then((session) => session ?? forget(), forget);
    return opening;
  }

  private touch(): void {
    clearTimeout(this.timer);
    this.usedAt = performance.now();
  }

  private wait(): void {
    clearTimeout(this.timer);
    if (!this.opening) return;
    this.timer = setTimeout(() => void this.close(), Math.max(0, this.idle - (performance.now() - this.usedAt)));
    this.timer.unref?.();
  }

  async close(): Promise<void> {
    clearTimeout(this.timer);
    const { opening } = this;
    this.opening = undefined;
    await opening?.then((session) => session?.close()).catch(() => undefined);
  }
}
