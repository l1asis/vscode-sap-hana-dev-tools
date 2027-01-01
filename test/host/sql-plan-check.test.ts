/**
 * The plan of a query with a cross product (docs/specs/connectivity/query-plan.md §6) in a running extension host: the code
 * action of the finding, what is sent, the answer in the finding, and when it does not count any more. The driver gives a
 * client of the test, so no case needs a system.
 */
import assert from 'node:assert/strict';
import * as vscode from 'vscode';
import type { RunStandIn } from '../helpers/hdb-client';
import { DEV, withFile, type FileRun } from './file-run';
import { eventually, test } from './harness';

/** A connection of these cases alone: the next files expect that theirs have no stored password. */
const CHECK = { ...DEV, name: 'CHECK', host: 'plan-check.test' };
const PASSWORD = 'Correct-Horse-9';
const TITLE = 'Look for this cross product in the plan of the query';
const OPERATOR = { PARENT_OPERATOR_ID: 1, POSITION: 1, EXECUTION_ENGINE: 'ROW', DATABASE_NAME: null, SCHEMA_NAME: null, TABLE_NAME: null, TABLE_TYPE: null, TABLE_SIZE: null, OPERATOR_DETAILS: null, OPERATOR_PROPERTIES: null, SUBTREE_COST: 1 };
const SCAN = { ...OPERATOR, OPERATOR_NAME: '  TABLE SCAN', SCHEMA_NAME: 'S', TABLE_TYPE: 'ROW TABLE', TABLE_SIZE: 2000, OUTPUT_SIZE: 2000 };
const plansWith = (rows: number): RunStandIn => ({
  execute: async (sql) => assert.fail(`executed: ${sql}`),
  plan: async () => [
    { ...OPERATOR, OPERATOR_ID: 1, PARENT_OPERATOR_ID: null, OPERATOR_NAME: 'NESTED LOOP JOIN', OUTPUT_SIZE: rows },
    { ...SCAN, OPERATOR_ID: 2, TABLE_NAME: 'T' },
    { ...SCAN, OPERATOR_ID: 3, POSITION: 2, TABLE_NAME: 'U' },
  ],
});

const findings = ({ editor }: FileRun): vscode.Diagnostic[] => vscode.languages.getDiagnostics(editor.document.uri).filter(({ code }) => code === 'HANA-PERF-023');
const found = (own: FileRun): Promise<vscode.Diagnostic> => eventually(() => findings(own)[0] ?? assert.fail('no finding'));
const actions = async ({ editor }: FileRun, { range }: vscode.Diagnostic): Promise<vscode.CodeAction[]> =>
  (await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', editor.document.uri, range)).filter(({ title }) => title === TITLE);
const look = async (own: FileRun): Promise<void> => {
  const [action] = await actions(own, await found(own));
  await vscode.commands.executeCommand(action.command!.command, ...action.command!.arguments!);
};
const replace = (own: FileRun, offset: number, text: string): Thenable<boolean> => own.editor.edit((edit) => edit.insert(own.editor.document.positionAt(offset), text));
const answers = (own: FileRun): string[] => findings(own).map(({ severity, message }) => `${vscode.DiagnosticSeverity[severity]}: ${/The plan on .+$/.exec(message)?.[0] ?? 'no answer'}`);
const isAnswered = (own: FileRun, ...expected: string[]): Promise<void> => eventually(() => assert.deepEqual(answers(own), expected));

test('plan check: the action explains the query, and the finding gets the answer until the query changes', async () => {
  const answer = 'The plan on CHECK has this cross product, with about 4,000,000 rows.';
  const seen = await withFile('plan-check.sql', 'DELETE FROM T WHERE A = 1;\nSELECT T.A FROM T, U;', [PASSWORD], plansWith(4_000_000), async (own) => {
    await look(own);
    await isAnswered(own, `Warning: ${answer}`);
    assert.deepEqual(own.messages.flatMap((m) => (m.type === 'plan' ? [m.summary] : [])), ['Estimated cost 1 \u00b7 4,000,000 rows \u00b7 3 operators \u00b7 1 cross product']);
    const sent = own.sessions.flatMap(({ sent: all }) => all.flatMap((sql) => /^EXPLAIN PLAN .+? FOR\n(.*)$/s.exec(sql)?.[1] ?? []));
    assert.deepEqual(sent, ['SELECT T.A FROM T, U']);
    for (const { plans: { open, committed } } of own.sessions) assert.deepEqual([open, committed], [[], []], 'no row is left');
    // a change before the query moves it
    await replace(own, 0, '-- moved\n');
    await eventually(() => assert.equal(findings(own)[0].range.start.line, 2));
    await isAnswered(own, `Warning: ${answer}`);
    await replace(own, own.editor.document.getText().length - 1, ' WHERE T.A > 1');
    await isAnswered(own, 'Information: no answer');
  }, CHECK);
  assert.deepEqual(seen.messages, [`SAP HANA: ${answer}`]);
});

test('plan check: the answer goes with the connection, and the severity of the settings stays', async () => {
  await withFile('plan-check-other.sql', 'SELECT T.A FROM T, U', [], plansWith(4_000_000), async (own) => {
    const settings = vscode.workspace.getConfiguration('hanasql');
    const answer = 'The plan on CHECK has this cross product, with about 4,000,000 rows.';
    await look(own);
    await isAnswered(own, `Warning: ${answer}`);
    await settings.update('analyze.rules', { 'HANA-PERF-023': 'hint' }, vscode.ConfigurationTarget.Global);
    try {
      await isAnswered(own, `Hint: ${answer}`);
    } finally {
      await settings.update('analyze.rules', undefined, vscode.ConfigurationTarget.Global);
    }
    await isAnswered(own, `Warning: ${answer}`);
    // the same name for another system
    await settings.update('connections', [{ ...CHECK, host: 'other-check.test' }], vscode.ConfigurationTarget.Global);
    await isAnswered(own, 'Information: no answer');
  }, CHECK);
});

test('plan check: an error of the statement leaves the finding as it is', async () => {
  const refused: RunStandIn = { ...plansWith(1), plan: async () => Promise.reject(Object.assign(new Error('invalid table name: U: line 2 col 20 (at pos 99)'), { code: 259 })) };
  const seen = await withFile('plan-check-error.sql', 'SELECT T.A FROM T, U', [], refused, async (own) => {
    await look(own);
    await eventually(() => assert.ok(vscode.languages.getDiagnostics(own.editor.document.uri).some(({ code }) => code === 259)));
    assert.deepEqual(answers(own), ['Information: no answer']);
  }, CHECK);
  assert.deepEqual(seen.messages, []);
});

test('plan check: no action without a connection and for a statement that changes data', async () => {
  await withFile('plan-check-none.sql', 'INSERT INTO V SELECT T.A FROM T, U', [], plansWith(1), async (own) => assert.deepEqual(await actions(own, await found(own)), []), CHECK);
  await withFile('plan-check-alone.sql', 'SELECT T.A FROM T, U', [], plansWith(1), async (own) => {
    assert.equal((await actions(own, await found(own))).length, 1);
    await vscode.workspace.getConfiguration('hanasql').update('connections', undefined, vscode.ConfigurationTarget.Global);
    await eventually(async () => assert.deepEqual(await actions(own, await found(own)), []));
  }, CHECK);
});
