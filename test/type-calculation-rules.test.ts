/** `HANA-LINT-430`: calculations with values that are no numbers, and choices between types that do not go together (docs/specs/diagnostics/type-rules.md §31). */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-430';
const TABLES = [
  'CREATE COLUMN TABLE items (id INTEGER, price DECIMAL(9, 2), name NVARCHAR(20), changed DATE, stamp TIMESTAMP, open_at TIME, flag BOOLEAN, note NCLOB, code ALPHANUM(5), hash VARBINARY(16), place ST_POINT);',
  'CREATE COLUMN TABLE events (day DATE, item_id INTEGER, at SECONDDATE);',
].join('\n') + '\n';
const findings = (text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);
const marked = (text: string, options?: Partial<AnalyzerOptions>): string[] => findings(text, options).map((d) => text.slice(d.start, d.end));
const item = (expression: string, options?: Partial<AnalyzerOptions>): string[] => marked(`${TABLES}SELECT ${expression} AS x FROM items;`, options);
const message = (expression: string): string => findings(`${TABLES}SELECT ${expression} AS x FROM items;`).map((d) => d.message).join(' | ');

test('HANA-LINT-430: the messages', () => {
  assert.equal(message('changed + 1'), 'SAP HANA does not calculate with a value of type DATE. Use ADD_DAYS to add or subtract days.');
  assert.equal(message('changed - changed'), 'SAP HANA does not calculate with a value of type DATE. Use DAYS_BETWEEN or SECONDS_BETWEEN for the time between two values.');
  assert.equal(message('stamp + 60'), 'SAP HANA does not calculate with a value of type TIMESTAMP. Use ADD_DAYS to add or subtract days, or ADD_SECONDS for seconds.');
  assert.equal(message('open_at - 60'), 'SAP HANA does not calculate with a value of type TIME. Use ADD_SECONDS to add or subtract seconds.');
  assert.equal(message('open_at - open_at'), 'SAP HANA does not calculate with a value of type TIME. Use SECONDS_BETWEEN for the seconds between two times.');
  assert.equal(message('stamp * 2'), 'SAP HANA does not calculate with a value of type TIMESTAMP.');
  assert.equal(message('flag + 1'), 'SAP HANA does not calculate with a value of type BOOLEAN. Turn it into a number first, for example with CASE.');
  assert.equal(message('code + 1'), 'SAP HANA does not calculate with a value of type ALPHANUM. Convert it to a number first, for example with TO_DECIMAL.');
  assert.equal(message('hash + 1'), 'SAP HANA does not calculate with a value of type VARBINARY.');
  assert.equal(
    message('CASE WHEN id > 1 THEN changed ELSE 0 END'),
    'The values of a CASE need one type, and SAP HANA does not convert between DATE and a number here. Convert one of them, or convert all of them to a string.'
  );
  assert.equal(
    message('COALESCE(flag, price)'),
    'The values of COALESCE need one type, and SAP HANA does not convert between BOOLEAN and DECIMAL here. Convert one of them, or convert all of them to a string.'
  );
  assert.ok(findings(`${TABLES}SELECT changed + 1 AS x FROM items;`).every((d) => d.severity === 'error'));
});

test('HANA-LINT-430: calculations', () => {
  for (const text of ['changed + 1', '1 + changed', 'CURRENT_DATE - 7', 'CURRENT_TIMESTAMP - stamp', 'items.changed + id', "DATE'2024-01-31' + 1", 'changed + NULL', 'changed + ?', "changed + '1'", 'TRUE + 1', 'changed * 2', 'id / flag', '-changed', 'place + 1', 'ADD_DAYS(changed, 1) + 1', '(changed) + 1'])
    assert.deepEqual(item(text), [text], text);
  assert.deepEqual(item('id + changed + 2'), ['id + changed']);
  assert.deepEqual(item('MAX(changed + 1)'), ['changed + 1']);
  assert.deepEqual(item("'on ' || changed + 1"), ['changed + 1']);
  assert.deepEqual(item('ADD_DAYS(changed + 1, 2)'), ['changed + 1']);
});

test('HANA-LINT-430: choices', () => {
  const last = (text: string): string[] => item(text);
  assert.deepEqual(last('CASE WHEN id = 1 THEN changed ELSE 0 END'), ['0']);
  assert.deepEqual(last('CASE id WHEN 1 THEN 5 WHEN 2 THEN NULL ELSE changed END'), ['changed']);
  assert.deepEqual(last('CASE WHEN id = 1 THEN 1 WHEN id = 2 THEN price ELSE flag END'), ['flag']);
  assert.deepEqual(last('COALESCE(changed, 0)'), ['0']);
  assert.deepEqual(last('IFNULL(changed, 0)'), ['0']);
  assert.deepEqual(last('GREATEST(id, stamp)'), ['stamp']);
  assert.deepEqual(last('LEAST(changed, open_at)'), ['open_at']);
  assert.deepEqual(last('MAP(id, 1, changed, 2, 5)'), ['5']);
  assert.deepEqual(last('MAP(id, 1, changed, 0)'), ['0']);
  assert.deepEqual(last('COALESCE(open_at, stamp)'), ['stamp']);
  assert.deepEqual(last('COALESCE(place, 1)'), ['1']);
  // a CASE in a CASE
  assert.deepEqual(last('CASE WHEN id = 1 THEN CASE WHEN id = 2 THEN changed ELSE 1 END ELSE 2 END'), ['1']);
});

test('HANA-LINT-430: every statement, SQLScript, and tables of other files', () => {
  const body = (...statements: string[]): string[] => marked(['CREATE PROCEDURE p (IN iv_day DATE) AS BEGIN', '  DECLARE n INTEGER = 1;', '  DECLARE d DATE;', '  DECLARE b BOOLEAN;', ...statements, 'END;'].join('\n'));
  assert.deepEqual(body('d = :iv_day + 1;', 'n = :d - :iv_day;', 'IF :d + 1 > :d THEN n = 1; END IF;', 'd = COALESCE(:d, :n);'), [':iv_day + 1', ':d - :iv_day', ':d + 1', ':n']);
  assert.deepEqual(body('lt = SELECT :d AS day FROM DUMMY;', 'lu = SELECT day - 1 AS prev FROM :lt;'), ['day - 1']);
  assert.deepEqual(body('##IF debug', 'd = :iv_day + 1;', '##END IF'), []);
  assert.deepEqual(marked(`${TABLES}UPDATE items SET changed = changed + 1 WHERE stamp - 1 > stamp;`), ['changed + 1', 'stamp - 1']);
  assert.deepEqual(marked(`${TABLES}SELECT id FROM items AS i INNER JOIN events AS e ON e.item_id = i.id WHERE e.day > i.changed - 30;`), ['i.changed - 30']);
  const index = new SchemaIndex();
  const add = (name: string, languageId: string, text: string): void => index.set(`mem://ws/db/${name}`, extractSchemaContent({ text, languageId, file: `mem://ws/db/${name}`, root: 'mem://ws', path: `db/${name}` }));
  add('orders.hdbtable', 'hdbtable', 'COLUMN TABLE orders (id INTEGER, due DATE)');
  add('late.hdbview', 'hdbview', 'VIEW late AS SELECT id, ADD_DAYS(due, 5) AS reminder FROM orders');
  const view = (text: string): number => findings(text, { schemaIndex: index, schemaIndexFile: 'mem://ws/db/v.hdbview' }, 'hdbview').length;
  assert.equal(view('VIEW v AS SELECT due + 1 AS x FROM orders'), 1);
  assert.equal(view('VIEW v AS SELECT reminder + 1 AS x FROM late'), 1);
  assert.equal(view('VIEW v AS SELECT id + 1 AS x FROM late'), 0);
});

test('HANA-LINT-430: what SAP HANA calculates, or what is not known, stays silent', () => {
  for (const text of [
    'id + price', "name + 1", "'5' * 2", 'NULL + 1', '-id', '+changed', 'changed || 1', "changed || '-' || stamp", 'COUNT(*)', 'missing + 1', 'f_any(1) + 1', '(SELECT MAX(day) FROM events) + 1', 'note + 1', 'DAYS_BETWEEN(changed, stamp) + 1',
    "COALESCE(changed, '2024-01-31')", 'COALESCE(changed, stamp)', "COALESCE(changed, '', 0)", 'COALESCE(changed, missing, 0)', 'COALESCE(id, price, NULL)', "CASE WHEN id = 1 THEN changed WHEN id = 2 THEN 0 ELSE '' END", 'CASE WHEN id = 1 THEN open_at ELSE stamp END', 'CASE WHEN changed = NULL THEN 1 ELSE 0 END',
    'CASE WHEN id = 1 THEN changed ELSE ? END', 'MAP(changed, stamp, 1, 2)', "MAP(id, 1, 'a', 'b')", 'GREATEST(changed, stamp)', 'NULLIF(changed, 0)', 'x.COALESCE(changed, 0)', 'COALESCE(changed)', 'CASE WHEN id = 1 THEN changed END',
  ])
    assert.deepEqual(item(text), [], text);
  assert.deepEqual(marked(`${TABLES}SELECT * FROM items; SELECT items.*, id FROM items;`), []);
  assert.deepEqual(marked('CREATE PROCEDURE r (IN d DATE, OUT o TABLE (x INTEGER)) LANGUAGE RLANG AS BEGIN\n o <- data.frame(x = TRUE + 1)\nEND;'), []);
  assert.deepEqual(item('changed + 1', { targetPlatforms: ['cloud'] }), [], 'not known for SAP HANA Cloud');
  assert.equal(item('changed + 1', { targetPlatforms: ['xsc', 'cloud'] }).length, 1);
  assert.deepEqual(item('changed + 1', { syntax: false }), []);
  assert.deepEqual(item('changed + 1', { rules: { [RULE]: 'off' } }), []);
});

test('HANA-LINT-430: the conformance fixtures are silent', () => {
  const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    assert.deepEqual(findings(fs.readFileSync(path.join(dir, file), 'utf8')).map((d) => d.message), [], file);
  }
});
