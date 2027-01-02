/** `HANA-LINT-429`: comparisons of types that SAP HANA does not compare (docs/specs/diagnostics/type-rules.md §30). */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-429';
const TABLES = ['CREATE COLUMN TABLE items (id INTEGER, price DECIMAL(9, 2), name NVARCHAR(20), changed DATE, stamp TIMESTAMP, open_at TIME, flag BOOLEAN, note NCLOB, doc BLOB, code ALPHANUM(5), hash VARBINARY(16));', 'CREATE COLUMN TABLE events (day DATE, item_id INTEGER, at SECONDDATE);'].join('\n') + '\n';
const findings = (text: string, options: Partial<AnalyzerOptions> = {}, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);
const found = (statement: string, options?: Partial<AnalyzerOptions>): string[] => {
  const text = TABLES + statement;
  return findings(text, options).map((d) => `${text.slice(d.start, d.end)}: ${/compare (.* with .*?)\. C/.exec(d.message)?.[1] ?? d.message}`);
};
const where = (condition: string, options?: Partial<AnalyzerOptions>): string[] => found(`SELECT id FROM items WHERE ${condition};`, options);

test('HANA-LINT-429: the message and the severity', () => {
  const [finding, ...rest] = findings(`${TABLES}SELECT id FROM items WHERE changed = 5;`);
  assert.equal(rest.length, 0);
  assert.equal(finding.severity, 'error');
  assert.equal(finding.message, 'SAP HANA does not compare DATE with a number. Compare values of one type, or convert one of the two.');
  const [lob] = findings(`${TABLES}SELECT id FROM items WHERE note = 'x';`);
  assert.equal(lob.message, 'SAP HANA does not compare a column of type NCLOB. Convert it first, for example with TO_NVARCHAR.');
});

test('HANA-LINT-429: operators, BETWEEN, IN and a simple CASE', () => {
  for (const op of ['=', '<>', '!=', '<', '>', '<=', '>=']) assert.deepEqual(where(`changed ${op} 5`), [`changed ${op} 5: DATE with a number`]);
  assert.deepEqual(where('5 = changed'), ['5 = changed: a number with DATE']);
  assert.deepEqual(where('flag = 1'), ['flag = 1: BOOLEAN with a number']);
  assert.deepEqual(where('price > CURRENT_DATE'), ['price > CURRENT_DATE: DECIMAL with DATE']);
  assert.deepEqual(where('open_at = stamp'), ['open_at = stamp: TIME with TIMESTAMP']);
  assert.deepEqual(where('code = id'), ['code = id: ALPHANUM with INTEGER']);
  assert.deepEqual(where("hash = 7 AND (name = 'a' OR NOT id = TRUE)"), ['hash = 7: VARBINARY with a number', 'id = TRUE: INTEGER with BOOLEAN']);
  assert.deepEqual(where("changed BETWEEN '2024-01-01' AND 7"), ['7: DATE with a number']);
  assert.deepEqual(where('changed NOT BETWEEN 1 AND 7'), ['1: DATE with a number']);
  assert.deepEqual(where("id IN (1, '2', CURRENT_DATE, TRUE)"), ['CURRENT_DATE: INTEGER with DATE']);
  assert.deepEqual(where('id NOT IN (TRUE)'), ['TRUE: INTEGER with BOOLEAN']);
  assert.deepEqual(found("SELECT CASE changed WHEN '2024-01-01' THEN 1 WHEN 2 THEN 3 END AS x FROM items;"), ['2: DATE with a number']);
  assert.deepEqual(found('SELECT CASE WHEN changed = 2 THEN 3 END AS x FROM items;'), ['changed = 2: DATE with a number']);
});

test('HANA-LINT-429: every statement and its tables', () => {
  assert.deepEqual(found('SELECT i.id FROM items AS i INNER JOIN events AS e ON i.id = e.day;'), ['i.id = e.day: INTEGER with DATE']);
  assert.deepEqual(found('SELECT id FROM items INNER JOIN events ON item_id = id WHERE changed > item_id;'), ['changed > item_id: DATE with INTEGER']);
  assert.deepEqual(found('SELECT id FROM items AS i WHERE EXISTS (SELECT 1 AS x FROM events AS e WHERE e.day = i.id);'), ['e.day = i.id: DATE with INTEGER']);
  assert.deepEqual(found('SELECT name FROM items GROUP BY name HAVING COUNT(*) > CURRENT_DATE;'), ['COUNT(*) > CURRENT_DATE: BIGINT with DATE']);
  assert.deepEqual(found('UPDATE items SET id = 1 WHERE changed = 1;'), ['changed = 1: DATE with a number']);
  assert.deepEqual(found('DELETE FROM items WHERE changed = 1;'), ['changed = 1: DATE with a number']);
  assert.deepEqual(found('MERGE INTO items AS i USING events AS e ON i.id = e.day WHEN MATCHED THEN UPDATE SET i.id = 1;'), ['i.id = e.day: INTEGER with DATE']);
  // a table of another file
  const index = new SchemaIndex();
  index.set('mem://ws/db/orders.hdbtable', extractSchemaContent({ text: 'COLUMN TABLE orders (id INTEGER, due DATE)', languageId: 'hdbtable', file: 'mem://ws/db/orders.hdbtable', root: 'mem://ws', path: 'db/orders.hdbtable' }));
  assert.equal(findings('VIEW v AS SELECT id FROM orders WHERE due = 20240131', { schemaIndex: index, schemaIndexFile: 'mem://ws/db/v.hdbview' }, 'hdbview').length, 1);
  assert.equal(findings('VIEW v AS SELECT id FROM orders WHERE due = 20240131', {}, 'hdbview').length, 0);
});

test('HANA-LINT-429: conditions of SQLScript', () => {
  const body = (...statements: string[]): string[] => found(['DO BEGIN', '  DECLARE n INTEGER;', '  DECLARE d DATE;', '  DECLARE b BOOLEAN;', '  DECLARE s NVARCHAR(9);', '  DECLARE c NCLOB;', ...statements, 'END;'].join('\n'));
  assert.deepEqual(body('IF :n > :d THEN n = 1; ELSEIF :b = 1 THEN n = 2; END IF;'), [':n > :d: INTEGER with DATE', ':b = 1: BOOLEAN with a number']);
  assert.deepEqual(body('WHILE :d < :n + 1 DO n = 1; END WHILE;'), [':d < :n + 1: DATE with a number']);
  assert.deepEqual(body('SELECT id INTO n FROM items WHERE changed = :n;'), ['changed = :n: DATE with INTEGER']);
  // an assignment is no comparison, and a LOB variable no column
  assert.deepEqual(body('n = 1;', 'UPDATE items SET id = 1, flag = TRUE;', "IF :c = 'x' THEN n = 1; END IF;", "IF :b = 'true' OR :b = TRUE THEN n = 1; END IF;"), []);
  assert.deepEqual(body('##IF debug', 'IF :n = :d THEN n = 1; END IF;', '##END IF'), []);
});

test('HANA-LINT-429: LOB columns in SQL statements', () => {
  const lob = (type: string, more = ' Convert it first, for example with TO_NVARCHAR.'): string => `SAP HANA does not compare a column of type ${type}.${more}`;
  assert.deepEqual(where("note = 'x'"), [`note = 'x': ${lob('NCLOB')}`]);
  assert.deepEqual(where("name = 'x' AND items.note IN ('x')"), [`'x': ${lob('NCLOB')}`]);
  assert.deepEqual(where('doc = hash'), [`doc = hash: ${lob('BLOB', '')}`]);
  assert.deepEqual(where("note LIKE 'x%' AND note IS NOT NULL AND TO_NVARCHAR(note) = 'x' AND LENGTH(note) > 5"), []);
});

test('HANA-LINT-428, HANA-LINT-429: the conformance fixtures are silent', () => {
  const dir = path.join(__dirname, '..', '..', 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    const found = analyzeDocument({ languageId: 'hanasql', text: fs.readFileSync(path.join(dir, file), 'utf8'), options: {} }).filter((d) => /^HANA-LINT-42[89]$/.test(d.ruleId));
    assert.deepEqual(found.map((d) => d.message), [], file);
  }
});

test('HANA-LINT-429: what is compared or not known stays silent', () => {
  for (const condition of [
    "changed = '2024-01-31'", 'changed < stamp', "flag = 'true'", 'flag = TRUE', "id = '5'", 'id = price', "price IN (1, 2.5, '3')", "changed = DATE'2024-01-31'", "code = 'A1'", "hash = X'00'", "hash = 'ab'",
    'changed = NULL', 'changed = ?', 'changed = missing', 'changed = f_any(1)', 'changed = (SELECT MAX(item_id) FROM events)', 'changed IN (SELECT item_id FROM events)', '(id, changed) = (1, 2)', 'id = ${param}', 'changed = TO_DATE(5)',
  ])
    assert.deepEqual(where(condition), [], condition);
  assert.deepEqual(where('changed = 5', { targetPlatforms: ['cloud'] }), [], 'not known for SAP HANA Cloud');
  assert.equal(where('changed = 5', { targetPlatforms: ['xsc', 'cloud'] }).length, 1);
  assert.deepEqual(where('changed = 5', { syntax: false }), []);
  assert.deepEqual(where('changed = 5', { rules: { [RULE]: 'off' } }), []);
});
