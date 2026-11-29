/**
 * `hanasql.analyze.targetPlatform` values: `xsa` is an alias of `hdi`, unknown values fall back to `auto`.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §2.3.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, resolveTargetPlatform } from '../src/analyzer/types';
import { getSqlCompletions } from '../src/sql/intellisense-core';

test('resolveTargetPlatform: known values pass, xsa maps to hdi, anything else is auto', () => {
  for (const value of ['auto', 'xsc', 'hdi', 'cloud'] as const) {
    assert.equal(resolveTargetPlatform(value), value);
  }
  assert.equal(resolveTargetPlatform('xsa'), 'hdi');

  // Negative: unknown, wrongly cased or missing values never reach the rules
  for (const value of ['XSA', 'Hdi', 'onprem', '', undefined, null, 3, ['hdi']]) {
    assert.equal(resolveTargetPlatform(value), 'auto', `value ${JSON.stringify(value)}`);
  }
  assert.equal(resolveTargetPlatform(undefined), DEFAULT_ANALYZER_OPTIONS.targetPlatform);
});

test('targetPlatform xsa: same diagnostics and completions as hdi, unlike xsc', () => {
  const ruleIds = (text: string, languageId: string, raw: string): string[] =>
    analyzeDocument({ text, languageId, options: { targetPlatform: resolveTargetPlatform(raw) } })
      .map((d) => d.ruleId)
      .sort();

  const routine = `PROCEDURE "fleet.db::PARK_TRUCK" ( IN iv_bay INT )
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  DEFAULT SCHEMA "FLEET" AS
BEGIN
  SELECT "PLATE" FROM "_SYS_BIC"."fleet.views/CV_BAYS" WHERE "BAY" = :iv_bay;
END;`;
  const classicTable = `table.schemaName = "FLEET";
table.tableType = COLUMNSTORE;
table.columns = [ {name = "PLATE"; sqlType = NVARCHAR; length = 12;} ];`;

  for (const [text, languageId] of [
    [routine, 'hdbprocedure'],
    [classicTable, 'hdbtable'],
  ] as const) {
    const hdi = ruleIds(text, languageId, 'hdi');
    assert.ok(hdi.some((id) => id.startsWith('HANA-MIG-')), `${languageId}: hdi reports migration hints`);
    assert.deepEqual(ruleIds(text, languageId, 'xsa'), hdi, `${languageId}: xsa equals hdi`);
    assert.notDeepEqual(ruleIds(text, languageId, 'xsc'), hdi, `${languageId}: xsc differs`);
  }

  const labels = (raw: string): string[] =>
    getSqlCompletions('SELECT * FROM _SYS_STATISTICS.', 30, { targetPlatform: resolveTargetPlatform(raw) })
      .map((c) => c.label)
      .sort();
  assert.ok(labels('hdi').length > 0);
  assert.deepEqual(labels('xsa'), labels('hdi'));
});
