/** The plan of a statement: the request, the tree with its estimates, and the plan as text (`docs/specs/connectivity/query-plan.md` §2 – §4). Pure, no `vscode` import. */
import { randomUUID } from 'node:crypto';
import { SqlError, type SqlRow, type SqlSession } from './sql';

/** An operator as SAP HANA gives it. */
export interface PlanOperator {
  readonly id: number;
  readonly parent?: number;
  readonly position: number;
  readonly name: string;
  readonly engine: string;
  /** Only for an object of another database. */
  readonly database?: string;
  readonly schema?: string;
  /** What it reads or writes, or the name of an intermediate result. */
  readonly object?: string;
  readonly objectType?: string;
  /** The rows of the object. */
  readonly tableRows?: number;
  /** The rows that it gives. */
  readonly rows?: number;
  /** With the operators below it. */
  readonly cost?: number;
  readonly details: string;
  readonly properties: string;
}

/** An operator at its place in the tree. */
export interface PlanNode extends PlanOperator {
  /** 0 for the top. */
  readonly depth: number;
  /** Its part of the cost of the whole plan without the operators below it, from 0 to 1. */
  readonly share?: number;
  /** It makes all pairs of the rows of its inputs (§3.1). */
  readonly isCrossProduct: boolean;
  /** It gives so many rows that it should stand out. */
  readonly isLarge: boolean;
  /** The object is an intermediate result of the plan. */
  readonly isIntermediate: boolean;
}

/** From here on, an estimate stands out. */
export const LARGE_ROWS = 1_000_000;
const SHARED = '(SHARED SUBPLAN)';
const INTERMEDIATE = /^#_SYS_QO_/;

// ---- request (§2) ---------------------------------------------------------------------------------------------------

type PlanSession = Pick<SqlSession, 'execute' | 'query'>;

/** A name that no other plan of the user has: all sessions of the user share the table. */
export const planName = (): string => `hanasql-${randomUUID()}`;

const PLAN_TABLES = ['EXPLAIN_PLAN_TABLE', 'EXPLAIN_CALL_PLANS'] as const;

const readPlanSql = (name: string): string =>
  `SELECT OPERATOR_ID, PARENT_OPERATOR_ID, POSITION, OPERATOR_NAME, EXECUTION_ENGINE, NULLIF(DATABASE_NAME, (SELECT DATABASE_NAME FROM SYS.M_DATABASE)) AS DATABASE_NAME, SCHEMA_NAME, TABLE_NAME, TABLE_TYPE, TABLE_SIZE, OUTPUT_SIZE, SUBTREE_COST, ` +
  `TO_NVARCHAR(OPERATOR_DETAILS) AS OPERATOR_DETAILS, TO_NVARCHAR(OPERATOR_PROPERTIES) AS OPERATOR_PROPERTIES FROM SYS.EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME = '${name}' ORDER BY OPERATOR_ID`;

const textOf = (value: unknown): string | undefined => (value === null || value === undefined || value === '' ? undefined : String(value));
const numberOf = (value: unknown): number | undefined => (value === null || value === undefined ? undefined : Number(value));

function operatorOf(row: SqlRow): PlanOperator {
  return {
    id: Number(row.OPERATOR_ID),
    parent: numberOf(row.PARENT_OPERATOR_ID),
    position: numberOf(row.POSITION) ?? 0,
    // its level is in front of it
    name: String(row.OPERATOR_NAME).trim(),
    engine: textOf(row.EXECUTION_ENGINE) ?? '',
    database: textOf(row.DATABASE_NAME),
    schema: textOf(row.SCHEMA_NAME),
    object: textOf(row.TABLE_NAME),
    objectType: textOf(row.TABLE_TYPE),
    tableRows: numberOf(row.TABLE_SIZE),
    rows: numberOf(row.OUTPUT_SIZE),
    cost: numberOf(row.SUBTREE_COST),
    details: textOf(row.OPERATOR_DETAILS) ?? '',
    properties: textOf(row.OPERATOR_PROPERTIES) ?? '',
  };
}

/** The position of an error as if the statement had been sent alone. */
const inStatement = (message: string): string => message.replace(/\bline (\d+) col (\d+)(?: \(at pos \d+\))?/, (_, line: string, column: string) => `line ${Math.max(1, Number(line) - 1)} col ${column}`);

/**
 * Asks for the plan of `sql` as `name`, without running it. The rows of the plan stay in the transaction: the caller has
 * to turn auto-commit off before, and to end it with a `ROLLBACK` or {@link removePlan}.
 */
export async function explain(session: PlanSession, sql: string, name: string): Promise<readonly PlanOperator[]> {
  try {
    await session.execute(`EXPLAIN PLAN SET STATEMENT_NAME = '${name}' FOR\n${sql}`);
  } catch (error) {
    throw error instanceof SqlError ? new SqlError(error.code, inStatement(error.message)) : error;
  }
  const rows = await session.query(readPlanSql(name));
  if (!rows.length) throw new Error('SAP HANA gave no plan for the statement.');
  return rows.map(operatorOf);
}

/** Deletes the rows of a plan, where a `ROLLBACK` would take other changes with it. */
export async function removePlan(session: PlanSession, name: string): Promise<void> {
  for (const table of PLAN_TABLES) await session.query(`DELETE FROM SYS.${table} WHERE STATEMENT_NAME = '${name}'`);
}

// ---- tree (§3) ------------------------------------------------------------------------------------------------------

const NEXT_JOIN = /, (?=\((?:INNER|SEMI|ANTI|(?:LEFT|RIGHT|FULL) OUTER)\b)/;

/**
 * One of the joins of `JOIN CONDITION:` compares nothing, `(INNER) T x U`, or only columns of one side, `(LEFT OUTER) T.A = 3 [T x U]`.
 * The latter also stands next to the join that relates the two, so the joins that relate are counted.
 */
function hasOpenJoin(details: string, inputs: number): boolean {
  const [, text] = /\bJOIN CONDITION: (.*)$/s.exec(details) ?? [];
  if (text === undefined) return false;
  const joins = text.split(NEXT_JOIN);
  if (joins.some((join) => /^\((?:INNER|(?:LEFT|RIGHT|FULL) OUTER)\b[^)]*\) .+ x .+$/s.test(join) && !/ (?:[<>=]|<=|>=|<>|!=|LIKE|IN|BETWEEN|IS) /.test(join))) return true;
  const oneSided = joins.filter((join) => /^\((?:LEFT|RIGHT|FULL) OUTER\b.* \[.+ x .+\]$/s.test(join)).length;
  return oneSided > 0 && joins.length - oneSided < inputs - 1;
}

/** A nested loop has no condition, or only one on the columns of one side: `JOIN CONDITION: T.A = 3`. */
function isOpenLoop(details: string): boolean {
  if (!/\bCONDITION\b/.test(details)) return true;
  const [, condition] = /^JOIN CONDITION: (.*)$/s.exec(details) ?? [];
  const tables = condition?.replace(/'(?:[^']|'')*'/g, '').match(/(?:"(?:[^"]|"")+"|[\w#$]+)\.(?=["A-Za-z_#$])/g);
  return new Set(tables).size === 1;
}

/** The operator multiplies the rows of its inputs (§3.1). */
function isCross({ name, rows, details }: PlanOperator, inputs: readonly PlanOperator[]): boolean {
  const isOpen = name === 'JOIN' ? hasOpenJoin(details, inputs.length) : /^NESTED LOOP JOIN(?: \((?:LEFT|RIGHT|FULL) OUTER\))?$/.test(name) && isOpenLoop(details);
  const sizes = inputs.map((input) => input.rows ?? 0);
  return isOpen && sizes.filter((size) => size > 1).length > 1 && (rows ?? 0) > Math.max(...sizes);
}

/** The operators in the order of the tree, each before those below it. */
export function planTree(operators: readonly PlanOperator[]): readonly PlanNode[] {
  const known = new Set(operators.map(({ id }) => id));
  const below = new Map<number | undefined, PlanOperator[]>();
  for (const operator of operators) {
    const parent = operator.parent !== undefined && known.has(operator.parent) ? operator.parent : undefined;
    below.set(parent, [...(below.get(parent) ?? []), operator]);
  }
  const inputsOf = (id: number | undefined): readonly PlanOperator[] => [...(below.get(id) ?? [])].sort((a, b) => a.position - b.position || a.id - b.id);
  const costs = new Map<number, number>();
  const ordered: { readonly operator: PlanOperator; readonly depth: number; readonly inputs: readonly PlanOperator[] }[] = [];
  const seen = new Set<number>();
  // without a recursion: a plan can be deep
  const waiting = inputsOf(undefined).map((operator) => ({ operator, depth: 0 })).reverse();
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { operator, depth } = next;
    if (seen.has(operator.id)) continue;
    seen.add(operator.id);
    const inputs = inputsOf(operator.id);
    ordered.push({ operator, depth, inputs });
    waiting.push(...inputs.map((input) => ({ operator: input, depth: depth + 1 })).reverse());
  }
  const own = new Map<number, number>();
  for (const { operator, inputs } of [...ordered].reverse()) {
    const { id, name, cost } = operator;
    // the cost of a shared plan is counted where it stands
    const isShared = name === SHARED;
    const ofInputs = inputs.reduce((sum, input) => sum + (costs.get(input.id) ?? 0), 0);
    costs.set(id, isShared ? 0 : cost ?? ofInputs);
    if (cost !== undefined && !isShared) own.set(id, Math.max(0, cost - ofInputs));
  }
  const total = [...own.values()].reduce((sum, value) => sum + value, 0);
  return ordered.map(({ operator, depth, inputs }) => {
    const { id, rows = 0, schema, object = '' } = operator;
    return {
      ...operator,
      depth,
      ...(total > 0 && own.has(id) ? { share: own.get(id)! / total } : {}),
      isCrossProduct: isCross(operator, inputs),
      isLarge: rows >= LARGE_ROWS,
      isIntermediate: schema === undefined && INTERMEDIATE.test(object),
    };
  });
}

// ---- texts (§3, §4) -------------------------------------------------------------------------------------------------

/** A number of rows. The estimates have fractions, and one below 1 is not the same as none. */
export function rowsText(rows: number | undefined): string {
  if (rows === undefined) return '';
  if (rows > 0 && rows < 0.5) return '<1';
  return rows < 1e15 ? Math.round(rows).toLocaleString('en-US') : rows.toExponential(2);
}

/** A cost with three digits. */
export function costText(cost: number | undefined): string {
  if (cost === undefined) return '';
  if (cost === 0) return '0';
  if (cost < 0.001 || cost >= 1e9) return cost.toExponential(2);
  return cost < 1000 ? String(Number(cost.toPrecision(3))) : Math.round(cost).toLocaleString('en-US');
}

/** A part of the cost in percent. */
export function shareText(share: number | undefined): string {
  if (share === undefined) return '';
  return share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`;
}

/** The object of an operator with its schema, as it is, without quotes. */
export const objectName = ({ database, schema, object }: PlanOperator): string => (object === undefined ? '' : [database, schema, object].filter((part) => part !== undefined).join('.'));

const count = (n: number, word: string): string => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** The line above the tree. `unknowns`: the statement has a `?`. */
export function planSummary(nodes: readonly PlanNode[], unknowns: boolean): string {
  const top = nodes.find(({ cost }) => cost !== undefined);
  const crossing = nodes.filter(({ isCrossProduct }) => isCrossProduct).length;
  return [
    ...(top ? [`Estimated cost ${costText(top.cost)}`] : []),
    ...(nodes[0]?.rows === undefined ? [] : [nodes[0].rows === 1 ? '1 row' : `${rowsText(nodes[0].rows)} rows`]),
    count(nodes.length, 'operator'),
    ...(crossing ? [count(crossing, 'cross product')] : []),
    ...(unknowns ? ['estimated without the values of ? and variables'] : []),
  ].join(' \u00b7 ');
}

const HEADERS = ['ID', 'Operator', 'Object', 'Rows', 'Cost', 'Own cost', 'Engine'] as const;
/** The columns whose values stand at the right. */
const AT_RIGHT: ReadonlySet<number> = new Set([0, 3, 4, 5]);

/** The plan for a ticket or a review: the statement, the tree as a table, and the details. */
export function planText(statement: string, nodes: readonly PlanNode[], unknowns: boolean): string {
  const rows = nodes.map((node) => [
    String(node.id),
    `${'  '.repeat(node.depth)}${node.name}${node.isCrossProduct ? ' [cross product]' : ''}`,
    node.isIntermediate ? '' : objectName(node),
    rowsText(node.rows),
    costText(node.cost),
    shareText(node.share),
    node.engine,
  ]);
  const widths = HEADERS.map((header, i) => rows.reduce((width, row) => Math.max(width, row[i].length), header.length));
  const line = (cells: readonly string[]): string => cells.map((cell, i) => (AT_RIGHT.has(i) ? cell.padStart(widths[i]) : cell.padEnd(widths[i]))).join('  ').trimEnd();
  const details = nodes.flatMap(({ id, name, details: text, properties }) => [...(text ? [`${id} ${name}: ${text}`] : []), ...(properties ? [`${id} ${name} (properties): ${properties}`] : [])]);
  return [statement, '', planSummary(nodes, unknowns), '', line(HEADERS), line(widths.map((width) => '-'.repeat(width))), ...rows.map(line), ...(details.length ? ['', 'Details', ...details] : []), ''].join('\n');
}
