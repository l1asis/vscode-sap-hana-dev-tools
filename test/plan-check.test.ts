/**
 * Whether a plan has the cross product of a finding (docs/specs/connectivity/query-plan.md §6): which query is explained,
 * the tables of both sides, the answer and the severity.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';
import { CROSS_PRODUCT_RULE, crossesOf, queryOf, verdictOn, withAnswers, type PlanAnswer, type PlannedCross } from '../src/connectivity/plan-check';
import { planTree, type PlanOperator } from '../src/connectivity/query-plan';

const findingsIn = (text: string, languageId = 'hanasql'): AnalyzerDiagnostic[] => analyzeDocument({ text, languageId, options: {} }).filter(({ ruleId }) => ruleId === CROSS_PRODUCT_RULE);
/** What is sent for the first finding of a text. */
const sentFor = (text: string, languageId?: string): string | undefined => {
  const [finding] = findingsIn(text, languageId);
  assert.ok(finding, `no finding: ${text}`);
  return queryOf(text, languageId ?? 'hanasql', finding)?.sent;
};

test('plan check: the query around the finding is explained, with its variables as ?', () => {
  const query = 'SELECT a.x FROM a, b';
  assert.equal(sentFor(`DELETE FROM t;\n${query};\nSELECT 1 FROM DUMMY`), query);
  assert.equal(sentFor(`WITH q AS (SELECT * FROM c) ${query}`), `WITH q AS (SELECT * FROM c) ${query}`);
  assert.equal(sentFor(`SELECT * FROM c WHERE EXISTS (${query})`), `SELECT * FROM c WHERE EXISTS (${query})`, 'the whole statement');
  assert.equal(sentFor(`PROCEDURE p (IN i INTEGER) AS BEGIN lt = ${query} WHERE a.x = :i; END`, 'hdbprocedure')?.trim(), `${query} WHERE a.x = ?`);
  assert.equal(sentFor(`CREATE PROCEDURE p AS BEGIN SELECT 1 FROM DUMMY; ${query}; END;`), query);
});

test('plan check: a statement that changes data, a view and a table variable are left out', () => {
  const query = 'SELECT a.x FROM a, b';
  for (const text of [`INSERT INTO t ${query}`, `UPSERT t ${query}`, `DELETE FROM t WHERE x IN (${query})`, `UPDATE t SET x = 1 WHERE x IN (${query})`, `CREATE VIEW v AS ${query}`, `CREATE TABLE t AS (${query}) WITH DATA`, 'DO BEGIN lt = SELECT * FROM c; SELECT a.x FROM :lt a, b; END']) {
    assert.equal(sentFor(text), undefined, text);
  }
  assert.equal(sentFor(`VIEW v AS ${query}`, 'hdbview'), undefined);
  assert.equal(queryOf('SELECT 1 FROM a; SELECT 2 FROM b', 'hanasql', { start: 0, end: 30 }), undefined, 'over two statements');
});

test('plan check: the finding names the tables of both sides', () => {
  const sides = (text: string): unknown[] => findingsIn(text).map(({ crossed }) => [crossed!.own, crossed!.others]);
  assert.deepEqual(sides('SELECT 1 FROM s.a x, b y, "c::D" z WHERE x.i = y.i'), [[['c::D'], ['A', 'B']]]);
  assert.deepEqual(sides('SELECT 1 FROM a LEFT JOIN b ON a.i = 3'), [[['B'], ['A']]]);
  assert.deepEqual(sides('SELECT 1 FROM a, (SELECT * FROM c) z'), [[[], ['A']]]);
  assert.deepEqual(sides('SELECT 1 FROM a x, a y'), [[['A'], ['A']]]);
});

const op = (id: number, parent: number | undefined, name: string, more: Partial<PlanOperator> = {}): PlanOperator => ({ id, parent, position: id, name, engine: 'COLUMN', details: '', properties: '', ...more });
const scan = (id: number, parent: number, object: string, rows = 100): PlanOperator => op(id, parent, 'COLUMN TABLE', { schema: 'S', object, rows });

test('plan check: the cross products of a plan with the tables of their inputs, the largest first', () => {
  const nodes = planTree([
    op(1, undefined, 'COLUMN SEARCH', { rows: 1e6 }),
    op(2, 1, 'JOIN', { rows: 1e6, details: 'JOIN CONDITION: (INNER) A x B' }),
    op(3, 2, 'NESTED LOOP JOIN', { rows: 1e4 }),
    scan(4, 3, 'A'),
    scan(5, 3, 'B'),
    op(6, 2, 'COLUMN SEARCH', { rows: 100, object: '#_SYS_QO_COL_1' }),
    scan(7, 6, 'C'),
    scan(8, 1, 'D'),
  ]);
  assert.deepEqual(crossesOf(nodes), [{ rows: 1e6, inputs: [['A', 'B'], ['C']] }, { rows: 1e4, inputs: [['A'], ['B']] }]);
  assert.deepEqual(crossesOf(planTree([scan(1, 0, 'A')])), []);
});

const answerOf = (...crosses: PlannedCross[]): PlanAnswer => ({ statement: 'SELECT a.x FROM a, b', connection: 'DEV', crosses });

test('plan check: the answer tells this cross product from another one and from none', () => {
  const crossed = { own: ['B'], others: ['A'] };
  const between: PlannedCross = { rows: 8_991_000, inputs: [['B'], ['C', 'A']] };
  const other: PlannedCross = { rows: 9e9, inputs: [['C'], ['D', 'B'], ['C']] };
  assert.deepEqual(verdictOn(answerOf(other, between), crossed), { text: 'The plan on DEV has this cross product, with about 8,991,000 rows.', isLarge: true });
  assert.deepEqual(verdictOn(answerOf({ ...between, rows: 999_999 }), crossed), { text: 'The plan on DEV has this cross product, with about 999,999 rows.', isLarge: false });
  const possible = { text: 'The plan on DEV has a cross product of C, D and B, with about 9,000,000,000 rows, which can be this one.', isLarge: false };
  assert.deepEqual([verdictOn(answerOf(other), crossed), verdictOn(answerOf(other), undefined)], [possible, possible]);
  // both in one input: their join is another operator
  assert.equal(verdictOn(answerOf({ rows: 5, inputs: [['A', 'B'], ['C']] }), crossed).text, 'The plan on DEV has a cross product of A, B and C, with about 5 rows, which can be this one.');
  assert.deepEqual(verdictOn(answerOf(), crossed), { text: 'The plan on DEV has no cross product, by the rows that SAP HANA expects there now.', isLarge: false });
  // a table with itself
  assert.match(verdictOn(answerOf({ rows: 9, inputs: [['A'], ['A']] }), { own: ['A'], others: ['A'] }).text, /has this cross product/);
  assert.match(verdictOn(answerOf({ rows: 9, inputs: [['A'], ['B']] }), { own: ['A'], others: ['A'] }).text, /can be this one/);
});

test('plan check: only the findings of the explained query get the answer, and only while it stays as it is', () => {
  const large = answerOf({ rows: 2e6, inputs: [['A'], ['B']] });
  const shown = (text: string, isGraded = false): string[] => withAnswers(text, 'hanasql', findingsIn(text), [large], isGraded).map(({ severity, message }) => `${severity} ${/The plan on DEV has this/.test(message)}`);
  assert.deepEqual(shown('SELECT a.x FROM a, b; SELECT a.y FROM a, b;'), ['warning true', 'information false']);
  assert.deepEqual(shown('-- moved\n\nSELECT a.x FROM a, b'), ['warning true']);
  assert.deepEqual(shown('SELECT a.x  FROM a, b'), ['information false']);
  assert.deepEqual(shown('SELECT a.x FROM a, b WHERE a.x = 1'), ['information false'], 'the old query is the start of the new one');
  assert.deepEqual(shown('SELECT a.x FROM a, b WHERE a.x = 1; SELECT a.x FROM a, b'), ['information false', 'warning true']);
  assert.deepEqual(shown('SELECT a.x FROM a, b', true), ['information true'], 'the user set a severity');
  const [finding] = withAnswers('SELECT a.x FROM a, b', 'hanasql', findingsIn('SELECT a.x FROM a, b'), [answerOf()], false);
  assert.deepEqual([finding.severity, /intended\. The plan on DEV has no cross product/.test(finding.message)], ['information', true], 'the finding stays');
});
