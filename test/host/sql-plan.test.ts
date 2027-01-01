/**
 * Plans of statements (docs/specs/connectivity/query-plan.md) in a running extension host: which statement the command
 * takes, what the view gets, the error in the file, and that nothing stays in the database. The driver gives a client of
 * the test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { ToResults } from '../../src/connectivity/results-protocol';
import type { RunStandIn } from '../helpers/hdb-client';
import { DEV, withFile, type FileRun, type State } from './file-run';
import { eventually, test } from './harness';

/** Connections of these cases alone: the next files expect that theirs have no stored password. */
const PLAN = { ...DEV, name: 'PLAN', host: 'plan.test' };
const PRD = { ...DEV, name: 'PRD-PLAN', host: 'prd-plan.test', role: 'productive' };
const PASSWORD = 'Correct-Horse-9';
const OPERATOR = { PARENT_OPERATOR_ID: 1, POSITION: 1, EXECUTION_ENGINE: 'ROW', DATABASE_NAME: null, SCHEMA_NAME: null, TABLE_NAME: null, TABLE_TYPE: null, TABLE_SIZE: null, OPERATOR_DETAILS: null, OPERATOR_PROPERTIES: null };
const TABLE = { ...OPERATOR, OPERATOR_NAME: '  TABLE SCAN', SCHEMA_NAME: 'S', TABLE_NAME: 'T', TABLE_TYPE: 'ROW TABLE', TABLE_SIZE: 2000, OUTPUT_SIZE: 2000, SUBTREE_COST: 1 };
/** Every row of a table with every row of another one. */
const ROWS = [
  { ...OPERATOR, OPERATOR_ID: 1, PARENT_OPERATOR_ID: null, OPERATOR_NAME: 'NESTED LOOP JOIN', OUTPUT_SIZE: 4_000_000, SUBTREE_COST: 4 },
  { ...TABLE, OPERATOR_ID: 2 },
  { ...TABLE, OPERATOR_ID: 3, POSITION: 2, TABLE_NAME: 'U', OPERATOR_DETAILS: 'FILTER CONDITION: U.A = ?1' },
];
/** Gives every statement this plan. Nothing may be executed. */
const PLANS: RunStandIn = { execute: async (sql) => assert.fail(`executed: ${sql}`), plan: async () => ROWS };

const command = (name: string, ...args: unknown[]): Promise<void> => (async () => void (await vscode.commands.executeCommand(`hanasql.${name}`, ...args)))();
const states = ({ statements }: State): string[] => statements.map(({ state }) => state);
/** The statements whose plan a session was asked for. */
const explained = ({ sessions }: FileRun): string[] =>
  sessions.flatMap(({ sent }) => sent.flatMap((sql) => /^EXPLAIN PLAN SET STATEMENT_NAME = 'hanasql-[\da-f-]{36}' FOR\n(.*)$/s.exec(sql)?.[1].replace(/ +/g, ' ') ?? []));
const plans = ({ messages }: FileRun): Extract<ToResults, { type: 'plan' }>[] => messages.filter((m) => m.type === 'plan');
const isClean = ({ sessions }: FileRun): void => sessions.forEach(({ plans: { open, committed } }) => assert.deepEqual([open, committed], [[], []]));

test('explain plan: the statement at the cursor, as a tree in the view and as text', async () => {
  await withFile('plan.sql', 'DELETE FROM T;\nSELECT *| FROM T, U WHERE U.A = ?;', [PASSWORD], PLANS, async (own) => {
    await command('explainStatement');
    const { messages, state, sessions, request } = own;
    const run = messages.find((m) => m.type === 'run');
    assert.deepEqual([run?.explains, run?.file, states(state()), state().results], [true, 'plan.sql', ['done'], []]);
    assert.deepEqual(explained(own), ['SELECT * FROM T, U WHERE U.A = ?']);
    const [{ title, summary, nodes }] = plans(own);
    assert.deepEqual([title, summary], ['Plan', 'Estimated cost 4 \u00b7 4,000,000 rows \u00b7 3 operators \u00b7 1 cross product \u00b7 estimated without the values of ? and variables']);
    assert.deepEqual(nodes.map((n) => [n.depth, n.name, n.object, n.rows, n.share, n.cross, n.large]), [[0, 'NESTED LOOP JOIN', '', '4,000,000', '50%', true, true], [1, 'TABLE SCAN', 'T', '2,000', '25%', false, false], [1, 'TABLE SCAN', 'U', '2,000', '25%', false, false]]);
    assert.deepEqual(nodes[2].facts, [['Object', 'S.U'], ['Type', 'ROW TABLE'], ['Rows of the object', '2,000'], ['Engine', 'ROW'], ['Estimated rows', '2,000'], ['Estimated cost', '1'], ['Own cost', '25%'], ['Details', 'FILTER CONDITION: U.A = ?1']]);
    assert.deepEqual(sessions.map(({ isClosed }) => isClosed), [true]);
    isClean(own);
    await vscode.env.clipboard.writeText('before');
    await request({ type: 'copyPlan', plan: 0 });
    const copied = await vscode.env.clipboard.readText();
    assert.match(copied, /^SELECT \* FROM T, U WHERE U\.A = \?\n\nEstimated cost 4 /);
    assert.match(copied, /\n 1 {2}NESTED LOOP JOIN \[cross product\] /);
    await request({ type: 'copyPlan', plan: 7 });
  }, PLAN);
});

test('explain plan: a query of a procedure, with its variables as ?, and the error at its place', async () => {
  const body = 'PROCEDURE "P" (IN x INTEGER) LANGUAGE SQLSCRIPT AS\nBEGIN\n  lt = SELECT A\n    FROM T WHERE A = :x AND |NOPE = 1;\n  CALL "Q"();\nEND';
  const refused: RunStandIn = { ...PLANS, plan: async () => Promise.reject(Object.assign(new Error('invalid column name: NOPE: line 3 col 29 (at pos 99)'), { code: 260 })) };
  await withFile('plan.hdbprocedure', body, [], refused, async (own) => {
    const { editor, state } = own;
    await command('explainStatement');
    assert.deepEqual(explained(own), ['SELECT A\n FROM T WHERE A = ? AND NOPE = 1']);
    assert.deepEqual([states(state()), state().statements[0].line, state().statements[0].error], [['failed'], 3, { code: 260, message: 'invalid column name: NOPE: line 2 col 29' }]);
    const error = await eventually(() => vscode.languages.getDiagnostics(editor.document.uri).find(({ source, code }) => source === 'SAP HANA' && code === 260) ?? assert.fail('no error'));
    assert.equal(editor.document.getText(error.range), 'NOPE');
    isClean(own);
  }, PLAN);
});

test('explain plan: a selection leaves out what has no plan, also on a productive system without a question', async () => {
  const seen = await withFile('plan-selection.sql', '[[DELETE FROM T; COMMIT; UPDATE T SET A = 1]]; DROP TABLE T;', [PASSWORD], PLANS, async (own) => {
    await command('explainStatement');
    assert.deepEqual([explained(own), plans(own).slice(0, 2).map(({ title, statement }) => [title, statement])], [['DELETE FROM T', 'UPDATE T SET A = 1'], [['Plan 1', 0], ['Plan 2', 1]]]);
    isClean(own);
  }, PRD);
  assert.deepEqual(seen.messages, ['SAP HANA: one statement of the selection was left out: "COMMIT" has no plan. Queries, INSERT, UPDATE, DELETE, UPSERT, REPLACE and MERGE INTO have one.']);
});

test('explain plan: without a statement that has a plan, no login is needed', async () => {
  const cases: [string, string, RegExp][] = [
    ['no-plan.sql', '|CREATE TABLE T (A INTEGER)', /^SAP HANA: "CREATE TABLE T \(A INTEGER\)" has no plan\./],
    ['no-plan.hdbview', 'VIEW "V" AS SELECT| A FROM T', /^SAP HANA: select the SQL to explain\./],
  ];
  for (const [name, text, message] of cases) {
    const seen = await withFile(name, text, [], PLANS, () => command('explainStatement'), PLAN);
    assert.deepEqual([seen.logins, seen.messages.length], [[], 1]);
    assert.match(seen.messages[0], message);
  }
});

test('explain plan: a request that takes long can be cancelled', async () => {
  await withFile('slow-plan.sql', '|SELECT * FROM T', [], { ...PLANS, plan: () => new Promise(() => undefined) }, async (own) => {
    const running = command('explainStatement');
    await eventually(() => assert.deepEqual(states(own.state()), ['running']));
    await command('cancelRun');
    await running;
    assert.deepEqual([states(own.state()), own.sessions[0].isClosed], [['cancelled'], true]);
    isClean(own);
  }, PLAN);
});
