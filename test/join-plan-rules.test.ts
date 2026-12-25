/**
 * `HANA-PERF-024` - `HANA-PERF-027` (`docs/specs/diagnostics/performance-rules.md` §3): string columns that a comparison
 * converts, subqueries of outer joins that are materialized, cyclic outer joins and range joins, with and without the
 * workspace schema index (`docs/specs/diagnostics/workspace-index.md` §4.4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

const FILES: Readonly<Record<string, string>> = {
  'parcels.hdbtable':
    'COLUMN TABLE parcels (parcel_no INTEGER PRIMARY KEY, locker_code NVARCHAR(10), day_text VARCHAR(8), sent_on DATE, route_id INTEGER, size_code NVARCHAR(4), weight_kg INTEGER, note NCLOB)',
  'routes.hdbtable': 'COLUMN TABLE routes (rid INTEGER PRIMARY KEY, title NVARCHAR(40), zone_code NVARCHAR(4), min_kg INTEGER, max_kg INTEGER)',
  'tariffs.hdbtable': 'COLUMN TABLE tariffs (tariff_id INTEGER PRIMARY KEY, tsize NVARCHAR(4), tzone NVARCHAR(4), price DECIMAL(9, 2))',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root: '', path }));

const diagnostics = (rule: string, text: string, index: boolean): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId: 'hanasql', text, options: index ? { schemaIndex: INDEX, schemaIndexFile: 'me.sql' } : {} })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start);
const spans = (rule: string, text: string, index = true): string[] => diagnostics(rule, text, index).map((d) => text.slice(d.start, d.end));
const silent = (rule: string, ...texts: string[]): void => {
  for (const text of texts) assert.deepEqual(spans(rule, text), [], text);
};
/** The same finding with and without the index. */
const same = (rule: string, text: string, ...expected: string[]): void => {
  assert.deepEqual(spans(rule, text), expected, text);
  assert.deepEqual(spans(rule, text, false), expected, `without the index: ${text}`);
};
/** Reported with the index, silent without it. */
const gained = (rule: string, text: string, ...expected: string[]): void => {
  assert.deepEqual(spans(rule, text), expected, text);
  assert.deepEqual(spans(rule, text, false), [], `without the index: ${text}`);
};
const proc = (body: string): string =>
  `PROCEDURE p (IN iv_no INTEGER, IN iv_code NVARCHAR(10), IN iv_day DATE, IN it TABLE (code NVARCHAR(9)), OUT ot TABLE (code NVARCHAR(9))) LANGUAGE SQLSCRIPT AS\nBEGIN\n  ${body}\nEND;`;

// ---------------------------------------------------------------------------
// HANA-PERF-024
// ---------------------------------------------------------------------------

const CONVERSION = 'HANA-PERF-024';

test('HANA-PERF-024: a string column compared with a number, a date or a time', () => {
  for (const op of ['=', '<>', '!=', '<', '>', '<=', '>=']) gained(CONVERSION, `SELECT parcel_no FROM parcels WHERE locker_code ${op} 5;`, 'locker_code');
  gained(CONVERSION, 'SELECT parcel_no FROM parcels WHERE 5 = locker_code;', 'locker_code');
  gained(CONVERSION, 'SELECT parcel_no FROM parcels p WHERE p.locker_code BETWEEN 1 AND 5;', 'p.locker_code');
  gained(CONVERSION, "SELECT parcel_no FROM parcels WHERE locker_code IN ('A', 5);", 'locker_code');
  gained(CONVERSION, 'SELECT parcel_no FROM parcels WHERE day_text < CURRENT_DATE;', 'day_text');
  gained(CONVERSION, 'SELECT parcel_no FROM parcels WHERE locker_code = parcel_no;', 'locker_code');
  gained(CONVERSION, 'UPDATE parcels SET weight_kg = 1 WHERE locker_code = 5;', ...spans(CONVERSION, 'UPDATE parcels SET weight_kg = 1 WHERE locker_code = 5;'));
  gained(CONVERSION, proc('ot = SELECT locker_code AS code FROM parcels WHERE locker_code = :iv_no OR day_text = :iv_day;'), 'locker_code', 'day_text');

  const [d] = diagnostics(CONVERSION, 'SELECT parcel_no FROM parcels WHERE locker_code = 5;', true);
  assert.equal(d.severity, 'information');
  assert.equal(d.message, "Column 'locker_code' of type NVARCHAR(10) is compared with a number, so SAP HANA converts the column for every row. Compare values of the column's type, or give both sides the same type.");
  assert.match(diagnostics(CONVERSION, 'SELECT parcel_no FROM parcels WHERE day_text < CURRENT_DATE;', true)[0].message, /'day_text' of type VARCHAR\(8\) is compared with a value of type DATE,/);
  assert.match(diagnostics(CONVERSION, 'SELECT parcel_no FROM parcels WHERE locker_code = parcel_no;', true)[0].message, /is compared with a column of type INTEGER,/);
});

test('HANA-PERF-024: columns that the text declares need no index', () => {
  same(CONVERSION, proc('ot = SELECT code FROM :it WHERE code = :iv_no;'), 'code');
});

test('HANA-PERF-024: columns of a join, in ON and WHERE, with and without a qualifier', () => {
  gained(CONVERSION, 'SELECT * FROM parcels p JOIN routes r ON p.locker_code = r.rid;', 'p.locker_code');
  gained(CONVERSION, 'SELECT * FROM parcels JOIN routes ON locker_code = rid;', 'locker_code');
  gained(CONVERSION, 'SELECT * FROM parcels, routes WHERE route_id = rid AND title = 7;', 'title');
  gained(CONVERSION, 'SELECT * FROM parcels p LEFT JOIN routes r ON r.rid = p.route_id AND p.size_code = r.min_kg;', 'p.size_code');
  // `route_id` may be a column of the table that the index does not hold
  silent(CONVERSION, 'SELECT * FROM parcels p JOIN unknown_table u ON p.locker_code = u.k;', 'SELECT * FROM unknown_table u JOIN other_table o ON u.a = 5;');
});

test('HANA-PERF-024: a string column compared with an aggregate function of a number', () => {
  gained(CONVERSION, 'SELECT locker_code FROM parcels GROUP BY locker_code HAVING locker_code = SUM(weight_kg);', 'locker_code');
  gained(CONVERSION, 'SELECT locker_code FROM parcels GROUP BY locker_code HAVING locker_code = MAX(DISTINCT sent_on);', 'locker_code');
  silent(CONVERSION, 'SELECT locker_code FROM parcels GROUP BY locker_code HAVING locker_code = MAX(DISTINCT day_text);');
});

test('HANA-PERF-024: not reported', () => {
  silent(
    CONVERSION,
    "SELECT parcel_no FROM parcels WHERE locker_code = '5';",
    "SELECT parcel_no FROM parcels WHERE parcel_no = '5' AND sent_on = '2026-01-01';",
    'SELECT parcel_no FROM parcels WHERE locker_code = day_text;',
    'SELECT parcel_no FROM parcels WHERE locker_code LIKE 5;',
    'SELECT parcel_no FROM parcels WHERE locker_code IN (SELECT rid FROM routes);',
    'SELECT parcel_no FROM parcels WHERE locker_code = ?;',
    'SELECT parcel_no FROM parcels WHERE locker_code = NULL OR colour = 5;',
    'SELECT parcel_no FROM parcels WHERE TO_INTEGER(locker_code) = 5;',
    "SELECT parcel_no FROM parcels WHERE locker_code = TO_NVARCHAR(5) AND locker_code = 'A' || 5;",
    'SELECT locker_code + 1 AS n FROM parcels;',
    proc('ot = SELECT locker_code AS code FROM parcels WHERE locker_code = :iv_code;'),
    proc('IF :iv_code = 5 THEN ot = SELECT code FROM :it; END IF;')
  );
});

test('HANA-PERF-024: QuickFix for integers after = and in IN', () => {
  const fixed = (text: string): string[] => diagnostics(CONVERSION, text, true).flatMap((d) => d.fixes.map((f) => `${f.isPreferred === true}|${f.title}|${applyTextEdits(text, f.edits)}`));
  assert.deepEqual(fixed('SELECT parcel_no FROM parcels WHERE locker_code = 5;'), [
    "false|Compare with the string '5' (matches this spelling only)|SELECT parcel_no FROM parcels WHERE locker_code = '5';",
  ]);
  assert.deepEqual(fixed("SELECT parcel_no FROM parcels WHERE locker_code IN (5, 'B', 07);"), [
    "false|Compare with strings (match this spelling only)|SELECT parcel_no FROM parcels WHERE locker_code IN ('5', 'B', '07');",
  ]);
  for (const condition of ['locker_code > 5', 'locker_code = 5.5', 'locker_code = -5', 'locker_code BETWEEN 1 AND 5', 'locker_code = parcel_no']) {
    const text = `SELECT parcel_no FROM parcels WHERE ${condition};`;
    assert.equal(spans(CONVERSION, text).length, 1, text);
    assert.deepEqual(fixed(text), [], text);
  }
});

// ---------------------------------------------------------------------------
// HANA-PERF-025
// ---------------------------------------------------------------------------

const MATERIALIZED = 'HANA-PERF-025';
const left = (query: string, join = 'LEFT OUTER JOIN'): string => `SELECT * FROM parcels p ${join} (${query}) x ON x.rid = p.route_id;`;

test('HANA-PERF-025: a value that does not become NULL', () => {
  for (const item of ['1 AS flag', "'A' flag", 'CURRENT_DATE AS flag', 'COALESCE(title, zone_code) AS flag', "IFNULL(r.title, '') AS flag", "CASE WHEN title = 'x' THEN 1 ELSE 0 END AS flag"]) {
    same(MATERIALIZED, left(`SELECT r.rid, ${item} FROM routes r`), item);
  }
  same(MATERIALIZED, left('SELECT r.rid, 1 AS a, 2 AS b FROM routes r'), '1 AS a');
  same(MATERIALIZED, left('SELECT r.rid, 1 AS a FROM routes r', 'FULL OUTER JOIN'), '1 AS a');
  same(MATERIALIZED, 'SELECT * FROM (SELECT r.rid, 1 AS a FROM routes r) x RIGHT JOIN parcels p ON x.rid = p.route_id;', '1 AS a');
  const messages = (text: string): string[] => diagnostics(MATERIALIZED, text, false).map((d) => d.message);
  assert.match(messages(left('SELECT r.rid, 1 AS a FROM routes r'))[0], /^'a' is a constant or calculated value in the subquery of an outer join/);
  assert.match(messages(left('SELECT r.rid, COALESCE(r.title, r.zone_code) FROM routes r'))[0], /^This column is a constant/);
});

test('HANA-PERF-025: a filter over several tables', () => {
  const query = (where: string): string => left(`SELECT r.rid FROM routes r JOIN tariffs t ON t.tzone = r.zone_code WHERE ${where}`);
  same(MATERIALIZED, query("r.title = 'x' OR t.price > 5"), "r.title = 'x' OR t.price > 5");
  same(MATERIALIZED, query('(r.min_kg > 5 OR t.price > 5) AND r.max_kg = 2'), 'r.min_kg > 5 OR t.price > 5');
  same(MATERIALIZED, query('r.min_kg < t.price'), 'r.min_kg < t.price');
  gained(MATERIALIZED, query('min_kg = 1 OR price > 5'), 'min_kg = 1 OR price > 5');
  silent(MATERIALIZED, query("r.title = 'x' AND t.price > 5"), query('r.min_kg = t.price'), query('r.min_kg = 1 OR r.max_kg = 5'), query('r.min_kg = 1 OR EXISTS (SELECT 1 FROM parcels q WHERE q.size_code = t.tsize)'), query('r.min_kg = 1 OR colour = 2'));
});

test('HANA-PERF-025: not reported', () => {
  silent(
    MATERIALIZED,
    left('SELECT r.rid, 1 AS a FROM routes r', 'INNER JOIN'),
    'SELECT * FROM (SELECT r.rid, 1 AS a FROM routes r) x LEFT JOIN parcels p ON x.rid = p.route_id;',
    'SELECT * FROM parcels p, (SELECT r.rid, 1 AS a FROM routes r) x WHERE x.rid = p.route_id;',
    left('SELECT r.rid, r.min_kg + 1 AS a, UPPER(r.title) AS b, CAST(NULL AS INTEGER) AS c, NULL AS d FROM routes r'),
    left('SELECT r.rid, (SELECT 1 FROM DUMMY) AS a FROM routes r'),
    left('SELECT r.rid, 1 AS a, COUNT(*) AS n FROM routes r GROUP BY r.rid'),
    left('SELECT DISTINCT r.rid, 1 AS a FROM routes r'),
    left('SELECT TOP 5 r.rid, 1 AS a FROM routes r'),
    left('SELECT r.rid, 1 AS a FROM routes r LIMIT 5'),
    left('SELECT r.rid, 1 AS a FROM routes r UNION ALL SELECT t.tariff_id, 2 FROM tariffs t'),
    left('SELECT r.rid, 1 AS a, ROW_NUMBER() OVER (ORDER BY r.title) AS n FROM routes r'),
    left('SELECT 1 AS rid, MAX(r.min_kg) AS a FROM routes r'),
    left('SELECT * FROM routes r')
  );
});

// ---------------------------------------------------------------------------
// HANA-PERF-026
// ---------------------------------------------------------------------------

const CYCLE = 'HANA-PERF-026';

test('HANA-PERF-026: an outer join that closes a cycle', () => {
  const on = 'ON t.tsize = p.size_code AND t.tzone = r.zone_code';
  same(CYCLE, `SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id LEFT JOIN tariffs t ${on};`, on);
  same(CYCLE, `SELECT * FROM parcels p LEFT JOIN routes r ON r.rid = p.route_id LEFT OUTER JOIN tariffs t ${on} WHERE p.weight_kg > 5;`, on);
  same(CYCLE, `SELECT * FROM parcels p JOIN routes r USING (route_id) FULL JOIN tariffs t ${on};`, on);
  same(CYCLE, `SELECT * FROM parcels p CROSS JOIN routes r LEFT JOIN tariffs t ${on} WHERE r.rid = p.route_id;`, on);
  gained(CYCLE, 'SELECT * FROM parcels JOIN routes ON rid = route_id LEFT JOIN tariffs ON tsize = size_code AND tzone = zone_code;', 'ON tsize = size_code AND tzone = zone_code');
  const [d] = diagnostics(CYCLE, `SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id LEFT JOIN tariffs t ${on};`, false);
  assert.match(d.message, /^Outer join relates 't' to both 'p' and 'r', which are joined to each other \(cyclic join\)\./);
});

test('HANA-PERF-026: not reported', () => {
  silent(
    CYCLE,
    'SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id JOIN tariffs t ON t.tsize = p.size_code AND t.tzone = r.zone_code;',
    'SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id LEFT JOIN tariffs t ON t.tsize = p.size_code AND t.price > 5;',
    'SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id LEFT JOIN tariffs t ON t.tsize = p.size_code AND t.tzone = p.size_code;',
    'SELECT * FROM parcels p CROSS JOIN routes r LEFT JOIN tariffs t ON t.tsize = p.size_code AND t.tzone = r.zone_code;',
    'SELECT * FROM parcels p JOIN routes r ON r.rid = p.route_id LEFT JOIN tariffs t ON t.tsize = p.size_code AND colour = zone_code;'
  );
});

// ---------------------------------------------------------------------------
// HANA-PERF-027
// ---------------------------------------------------------------------------

const RANGE = 'HANA-PERF-027';

test('HANA-PERF-027: only a range or inequality comparison relates two tables', () => {
  same(RANGE, 'SELECT * FROM parcels p JOIN routes r ON p.weight_kg BETWEEN r.min_kg AND r.max_kg;', 'p.weight_kg BETWEEN r.min_kg AND r.max_kg');
  same(RANGE, 'SELECT * FROM parcels p JOIN routes r ON p.weight_kg >= r.min_kg AND p.weight_kg < r.max_kg;', 'p.weight_kg >= r.min_kg');
  same(RANGE, 'SELECT * FROM parcels p, routes r WHERE p.weight_kg > r.min_kg AND p.route_id = 5;', 'p.weight_kg > r.min_kg');
  same(RANGE, 'SELECT * FROM parcels p JOIN parcels q ON p.route_id <> q.route_id;', 'p.route_id <> q.route_id');
  same(RANGE, 'SELECT * FROM parcels p JOIN tariffs t ON t.tsize = p.size_code JOIN routes r ON t.price < r.min_kg;', 't.price < r.min_kg');
  gained(RANGE, 'SELECT * FROM parcels JOIN routes ON weight_kg > min_kg;', 'weight_kg > min_kg');
  const [d] = diagnostics(RANGE, 'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg;', false);
  assert.match(d.message, /^Only a range or inequality comparison relates 'p' and 'r'\./);
});

test('HANA-PERF-027: not reported', () => {
  silent(
    RANGE,
    'SELECT * FROM parcels p JOIN routes r ON p.route_id = r.rid AND p.weight_kg > r.min_kg;',
    'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg WHERE p.route_id = r.rid;',
    'SELECT * FROM parcels p JOIN tariffs t ON t.tsize = p.size_code JOIN routes r ON r.zone_code = t.tzone AND p.weight_kg > r.min_kg;',
    'SELECT * FROM parcels p LEFT JOIN routes r ON p.weight_kg > r.min_kg;',
    'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg AND colour = 1;',
    'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg AND EXISTS (SELECT 1 FROM tariffs t WHERE t.tzone = r.zone_code AND t.tsize = p.size_code);',
    'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg OR p.route_id = r.rid;',
    'SELECT * FROM parcels p JOIN (SELECT MAX(min_kg) AS m FROM routes) x ON p.weight_kg > x.m;',
    'SELECT * FROM parcels p JOIN SERIES_GENERATE_INTEGER(1, 0, 10) s ON p.weight_kg > s.ELEMENT_NUMBER;',
    'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > 5;'
  );
  // one row of routes: the primary key is fixed
  for (const from of ['parcels p JOIN routes r ON p.weight_kg > r.min_kg WHERE r.rid = 4', 'parcels JOIN routes ON parcels.weight_kg > routes.min_kg WHERE routes.rid = 4', 'parcels JOIN routes ON weight_kg > min_kg WHERE rid = 4']) {
    silent(RANGE, `SELECT * FROM ${from};`);
  }
});

test('HANA-PERF-024 - 027: the performance setting turns the rules off', () => {
  const text = 'SELECT * FROM parcels p JOIN routes r ON p.weight_kg > r.min_kg AND p.locker_code > 5;';
  const rules = (performance: boolean): string[] =>
    analyzeDocument({ languageId: 'hanasql', text, options: { schemaIndex: INDEX, schemaIndexFile: 'me.sql', performance } }).map((d) => d.ruleId).filter((r) => /HANA-PERF-02[4-7]/.test(r)).sort();
  assert.deepEqual(rules(true), [CONVERSION, RANGE]);
  assert.deepEqual(rules(false), []);
});
