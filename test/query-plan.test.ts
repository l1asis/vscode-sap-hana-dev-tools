/** The request for a plan, its tree, and its texts. Spec: docs/specs/connectivity/query-plan.md §2 – §4. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { costText, explain, planName, planSummary, planText, planTree, removePlan, rowsText, shareText, type PlanOperator } from '../src/connectivity/query-plan';
import { planAccess, SqlRun } from '../src/connectivity/sql-run';
import { explainSelected } from '../src/connectivity/explain-statements';
import { SqlError, type LastingSession, type SqlRow } from '../src/connectivity/sql';

const op = (id: number, parent: number | undefined, name: string, own: Partial<PlanOperator> = {}): PlanOperator => ({ id, parent, position: 1, name, engine: 'HEX', details: '', properties: '', ...own });
const row = (own: SqlRow): SqlRow => ({
  OPERATOR_ID: 1, PARENT_OPERATOR_ID: null, POSITION: 1, OPERATOR_NAME: 'PROJECT', EXECUTION_ENGINE: 'HEX', DATABASE_NAME: null, SCHEMA_NAME: null, TABLE_NAME: null, TABLE_TYPE: null, TABLE_SIZE: null, OUTPUT_SIZE: 1, SUBTREE_COST: 1, OPERATOR_DETAILS: null, OPERATOR_PROPERTIES: null, ...own,
});

interface FakeSession extends LastingSession {
  readonly sent: string[];
  readonly modes: boolean[];
}
/** A session with these rows in the table. `error`: the EXPLAIN PLAN fails. */
function session(rows: readonly SqlRow[], error?: Error): FakeSession {
  const sent: string[] = [];
  const modes: boolean[] = [];
  return {
    sent,
    modes,
    setAutoCommit: (on: boolean) => void modes.push(on),
    execute: async (sql: string) => {
      sent.push(sql);
      if (error) throw error;
      return { results: [] };
    },
    query: async (sql: string) => (sent.push(sql), sql.startsWith('SELECT') ? [...rows] : []),
    close: async () => void sent.push('closed'),
  } as unknown as FakeSession;
}

test('request: the statement starts on its own line, and the rows are those of its name', async () => {
  const own = session([row({ OPERATOR_NAME: 'PROJECT' }), row({ OPERATOR_ID: 2, PARENT_OPERATOR_ID: 1, OPERATOR_NAME: '  TABLE SCAN', SCHEMA_NAME: 'S', TABLE_NAME: 'T', TABLE_TYPE: 'COLUMN TABLE', TABLE_SIZE: '12', OUTPUT_SIZE: '3.5', SUBTREE_COST: '0.1', OPERATOR_DETAILS: 'FILTER CONDITION: T.A > 1' })]);
  const operators = await explain(own, 'SELECT A FROM T', 'N1');
  assert.equal(own.sent[0], "EXPLAIN PLAN SET STATEMENT_NAME = 'N1' FOR\nSELECT A FROM T");
  assert.match(own.sent[1], /^SELECT .* FROM SYS\.EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME = 'N1' ORDER BY OPERATOR_ID$/);
  assert.deepEqual(operators[1], { id: 2, parent: 1, position: 1, name: 'TABLE SCAN', engine: 'HEX', database: undefined, schema: 'S', object: 'T', objectType: 'COLUMN TABLE', tableRows: 12, rows: 3.5, cost: 0.1, details: 'FILTER CONDITION: T.A > 1', properties: '' });
  assert.notEqual(planName(), planName());
  await removePlan(own, 'N1');
  assert.deepEqual(own.sent.slice(2), ["DELETE FROM SYS.EXPLAIN_PLAN_TABLE WHERE STATEMENT_NAME = 'N1'", "DELETE FROM SYS.EXPLAIN_CALL_PLANS WHERE STATEMENT_NAME = 'N1'"]);
});

test('request: an error has the line of the statement, and no plan is one as well', async () => {
  const failed = async (error: Error): Promise<unknown> => explain(session([], error), 'X', 'N').catch((e: unknown) => e);
  assert.deepEqual(await failed(new SqlError(260, 'invalid column name: A: line 3 col 7 (at pos 90)')), new SqlError(260, 'invalid column name: A: line 2 col 7'));
  const network = new Error('line 3 col 7');
  assert.equal(await failed(network), network);
  await assert.rejects(explain(session([]), 'X', 'N'), /gave no plan/);
});

test('session of a file: never commits, and rolls back after each plan', async () => {
  const own = session([row({})]);
  const run = new SqlRun(planAccess(own), explainSelected('SELECT 1 FROM T; x = SELECT :y FROM T').statements, { ask: async () => assert.fail('asked'), confirm: async () => assert.fail('asked'), changed: () => undefined });
  await run.start();
  assert.deepEqual(own.modes, [false]);
  assert.deepEqual(own.sent.map((sql) => /^EXPLAIN .* FOR\n(.*)$/s.exec(sql)?.[1].replace(/ +/g, ' ') ?? sql.split(' ')[0]), ['SELECT 1 FROM T', 'SELECT', 'ROLLBACK', 'SELECT ? FROM T', 'SELECT', 'ROLLBACK', 'closed']);
  assert.deepEqual([run.plans.map(({ statement }) => statement), run.results], [[0, 1], []]);
});

test('tree: by the parents, siblings by their position and then by their number', () => {
  const tree = planTree([op(1, undefined, 'TOP'), op(4, 1, 'LAST', { position: 2 }), op(3, 1, 'SECOND'), op(2, 1, 'FIRST'), op(5, 2, 'BELOW'), op(9, 77, 'LOST')]);
  assert.deepEqual(tree.map(({ name, depth }) => `${depth} ${name}`), ['0 TOP', '1 FIRST', '2 BELOW', '1 SECOND', '1 LAST', '0 LOST']);
  assert.deepEqual(planTree([]), []);
  // a deep plan does not fill the stack
  assert.equal(planTree(Array.from({ length: 20_000 }, (_, i) => op(i + 1, i || undefined, 'P'))).at(-1)!.depth, 19_999);
});

test('tree: the own cost is what the operators below leave', () => {
  const shares = (...operators: PlanOperator[]): string[] => planTree(operators).map(({ share }) => shareText(share));
  assert.deepEqual(shares(op(1, undefined, 'PROJECT', { cost: 10 }), op(2, 1, 'JOIN', { cost: 9 }), op(3, 2, 'TABLE SCAN', { cost: 4 }), op(4, 2, 'TABLE SCAN', { cost: 2, position: 2 })), ['10%', '30%', '40%', '20%']);
  // one without a cost counts with the sum of those below, and a shared plan once
  assert.deepEqual(shares(op(1, undefined, 'INSERT'), op(2, 1, 'JOIN', { cost: 10 }), op(3, 2, 'FILTER'), op(4, 3, 'TABLE SCAN', { cost: 4 }), op(5, 2, '(SHARED SUBPLAN)', { cost: 4, position: 2 })), ['', '60%', '', '40%', '']);
  assert.deepEqual(shares(op(1, undefined, 'PROJECT', { cost: 0 })), ['']);
});

test('cross products: a join without a condition that multiplies rows', () => {
  const crossing = (join: Partial<PlanOperator> & { name: string }, ...inputs: number[]): boolean => planTree([op(1, undefined, join.name, { rows: 1e4, ...join }), ...inputs.map((rows, i) => op(i + 2, 1, 'TABLE SCAN', { rows, position: i + 1 }))])[0].isCrossProduct;
  const join = (condition: string): { name: string; details: string } => ({ name: 'JOIN', details: `JOIN CONDITION: ${condition}` });
  assert.equal(crossing(join('(INNER) T x U'), 100, 100), true);
  assert.equal(crossing(join('(INNER many-to-one) T.A = U.A'), 100, 100), false);
  // one of several joins is enough
  assert.equal(crossing(join('(INNER many-to-one) T.A = U.A, (INNER) T x V'), 100, 100, 100), true);
  assert.equal(crossing(join('(LEFT OUTER) T.A = U.A, (INNER) T.A = V.A'), 100, 100, 100), false);
  assert.equal(crossing({ name: 'JOIN' }, 100, 100), false);
  // an outer join that compares only one side, alone and next to the join that relates the two
  assert.equal(crossing(join('(LEFT OUTER) T.A = 3 [T x U]'), 100, 100), true);
  assert.equal(crossing(join('(LEFT OUTER one-to-many) T.ID = U.ID, (LEFT OUTER) T.A = 3 [T x U]'), 100, 100), false);
  assert.equal(crossing(join('(INNER) T.ID = V.ID, (FULL OUTER) T.A = 3 [T x U]'), 100, 100, 100), true);
  assert.equal(crossing(join('(SEMI one-to-many) T.ID = V.ID, (LEFT OUTER) T.ID = U.ID, (LEFT OUTER) T.A = 3 [T x U]'), 100, 100, 100), false);
  for (const name of ['NESTED LOOP JOIN', 'NESTED LOOP JOIN (LEFT OUTER)']) {
    assert.equal(crossing({ name, details: 'INNER LOOP SIZE: 7' }, 100, 100), true);
    assert.equal(crossing({ name, details: 'JOIN CONDITION: T.A > U.A' }, 100, 100), false);
    assert.equal(crossing({ name, details: 'JOIN CONDITION: T.A = 3, INNER LOOP SIZE: 5, RIGHT SIDE INNER LOOP' }, 100, 100), true);
    assert.equal(crossing({ name, details: "JOIN CONDITION: T.A = 'U.A' AND T.B > 1.5" }, 100, 100), true);
    assert.equal(crossing({ name, details: 'JOIN CONDITION: "app.db::T"."A" > "app.db::U"."A"' }, 100, 100), false);
    assert.equal(crossing({ name, details: 'LEFT FILTER: T.A = 3' }, 100, 100), true);
  }
  assert.equal(crossing({ name: 'NESTED LOOP JOIN (LEFT ANTI SEMI)', rows: 1e4 }, 100, 100), false);
  assert.equal(crossing({ name: 'HASH JOIN' }, 100, 100), false);
  // a table of one row multiplies nothing, and neither does a join that gives no more rows
  assert.equal(crossing({ name: 'NESTED LOOP JOIN', rows: 1e4 }, 1e4, 1), false);
  assert.equal(crossing({ name: 'NESTED LOOP JOIN', rows: 100 }, 100, 100), false);
});

test('tree: many rows stand out, and intermediate results are no objects', () => {
  const [a, b] = planTree([op(1, undefined, 'PROJECT', { rows: 999_999 }), op(2, 1, 'TABLE SCAN', { rows: 1_000_000, object: '#_SYS_QO_1' })]);
  assert.deepEqual([a.isLarge, b.isLarge, a.isIntermediate, b.isIntermediate], [false, true, false, true]);
  assert.equal(planTree([op(1, undefined, 'TABLE SCAN', { schema: 'S', object: '#_SYS_QO_1' })])[0].isIntermediate, false);
});

test('texts: estimates as far as they mean something', () => {
  assert.deepEqual([undefined, 0, 0.2, 0.5, 1234.6, 2e15].map(rowsText), ['', '0', '<1', '1', '1,235', '2.00e+15']);
  assert.deepEqual([undefined, 0, 0.0000253, 0.01234, 12.345, 12345.6, 2e9].map(costText), ['', '0', '2.53e-5', '0.0123', '12.3', '12,346', '2.00e+9']);
  assert.deepEqual([undefined, 0, 0.001, 0.256, 1].map(shareText), ['', '0%', '<1%', '26%', '100%']);
  assert.equal(planSummary(planTree([op(1, undefined, 'PROJECT', { rows: 1, cost: 2 })]), true), 'Estimated cost 2 \u00b7 1 row \u00b7 1 operator \u00b7 estimated without the values of ? and variables');
});

test('texts: the plan for a ticket', () => {
  const nodes = planTree([
    op(1, undefined, 'PROJECT', { rows: 1e6, cost: 2, details: 'A.X' }),
    op(2, 1, 'NESTED LOOP JOIN', { rows: 1e6, cost: 2, object: '#_SYS_QO_1' }),
    op(3, 2, 'TABLE SCAN', { rows: 1000, cost: 0.5, schema: 'S', object: 'T', properties: 'VECTOR PROCESSING' }),
    op(4, 2, 'TABLE SCAN', { rows: 1000, cost: 0.5, position: 2, database: 'D', schema: 'S', object: 'U' }),
  ]);
  assert.equal(
    planText('SELECT A.X\n  FROM T A, U B', nodes, false),
    `SELECT A.X
  FROM T A, U B

Estimated cost 2 \u00b7 1,000,000 rows \u00b7 4 operators \u00b7 1 cross product

ID  Operator                            Object       Rows  Cost  Own cost  Engine
--  ----------------------------------  ------  ---------  ----  --------  ------
 1  PROJECT                                     1,000,000     2        0%  HEX
 2    NESTED LOOP JOIN [cross product]          1,000,000     2       50%  HEX
 3      TABLE SCAN                      S.T         1,000   0.5       25%  HEX
 4      TABLE SCAN                      D.S.U       1,000   0.5       25%  HEX

Details
1 PROJECT: A.X
3 TABLE SCAN (properties): VECTOR PROCESSING
`,
  );
});
