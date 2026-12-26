/**
 * `HANA-PERF-201` to `HANA-PERF-203`: statements that XSJS code prepares or runs on every iteration of a loop.
 * Spec: docs/specs/diagnostics/performance-rules.md §10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { type AnalyzerDiagnostic, type AnalyzerOptions as AllOptions } from '../src/analyzer/types';

const PREFIX = 'HANA-PERF-2';
type AnalyzerOptions = Partial<AllOptions>;

function perf(text: string, options?: AnalyzerOptions): AnalyzerDiagnostic[] {
  return analyzeDocument({ text, languageId: 'xsjs', options }).filter((d) => d.ruleId.startsWith(PREFIX));
}

/** `201 <text of the finding>` for each finding. */
const found = (text: string, options?: AnalyzerOptions): string[] => perf(text, options).map((d) => `${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}`);
/** The rule numbers of the findings. */
const rules = (text: string): string => perf(text).map((d) => d.ruleId.slice(-3)).join(' ');

const INSERT = `'INSERT INTO parcels (id, size) VALUES (?, ?)'`;
/** An `$.hdb` insert of one row. */
const insertRow = `conn.executeUpdate(${INSERT}, p.id, p.size);`;
const loop = (body: string): string => `for (var i = 0; i < items.length; i++) { var p = items[i]; ${body} }`;

test('HANA-PERF-201 / 202: a statement of $.db prepared and run for every row', () => {
  const text = `var conn = $.db.getConnection();
for (var i = 0; i < items.length; i++) {
  var st = conn.prepareStatement('INSERT INTO parcels VALUES (?)');
  st.setInteger(1, items[i].id);
  st.executeUpdate();
}`;
  assert.deepEqual(found(text), [`201 conn.prepareStatement('INSERT INTO parcels VALUES (?)')`, '202 st.executeUpdate()']);
  const [prepare, run] = perf(text);
  assert.equal(prepare.severity, 'information');
  assert.equal(prepare.message, 'This statement is prepared again on every iteration, but its text stays the same. Prepare it once before the loop.');
  assert.equal(run.severity, 'warning');
  assert.equal(
    run.message,
    'This INSERT runs once for every iteration, each time with its own request to the database. Collect the rows with setBatchSize() and addBatch(), and run executeBatch() once after the loop.'
  );
  assert.deepEqual([prepare.category, prepare.fixes, run.fixes], ['performance', [], []]);
});

test('HANA-PERF-202: a change of $.hdb run for every row', () => {
  const [d] = perf(loop(insertRow));
  assert.equal(d.ruleId, 'HANA-PERF-202');
  assert.equal(
    d.message,
    'This INSERT runs once for every iteration, each time with its own request to the database. Collect the rows in an array of arrays, and pass it to one executeUpdate() after the loop.'
  );
  for (const sql of ['UPDATE t SET a = ? WHERE id = ?', 'upsert t values (?, ?) with primary key', 'DELETE FROM t WHERE a = ? AND b = ?', '/* one row */ REPLACE t VALUES (?, ?)', 'MERGE INTO t USING s ON t.id = ? WHEN MATCHED THEN UPDATE SET a = ?']) {
    assert.equal(rules(loop(`conn.executeUpdate("${sql}", p.id, p.size);`)), '202', sql);
  }
  // the text is not in the file
  assert.match(perf(loop('conn.executeUpdate(texts.INSERT_PARCEL, p.id);'))[0].message, /^This statement runs once/);
  assert.equal(rules(`function save(st, ids) { for (var k = 0; k < ids.length; k++) { st.setInteger(1, ids[k]); st.executeUpdate(); } }`), '202');
});

test('HANA-PERF-203: a query run on every iteration', () => {
  const text = loop(`var rs = conn.executeQuery('SELECT price FROM tariffs WHERE size_code = ?', p.size);`);
  const [d] = perf(text);
  assert.equal(d.ruleId, 'HANA-PERF-203');
  assert.equal(d.severity, 'information');
  assert.equal(d.message, 'This query runs once for every iteration, each time with its own request to the database. Read the rows with one query before the loop.');
  const prepared = `var st = conn.prepareStatement('SELECT price FROM tariffs WHERE size_code = ?');`;
  assert.deepEqual(found(`${prepared} ${loop('st.setString(1, p.size); var rs = st.executeQuery(); while (rs.next()) { sum += rs.getDecimal(1); }')}`), ['203 st.executeQuery()']);
  assert.equal(rules(loop(`conn.executeQuery('WITH q AS (SELECT a FROM t) SELECT a FROM q WHERE a = ?', p.id);`)), '203');
  // one query, and its rows
  assert.equal(rules(`var rs = conn.executeQuery('SELECT a FROM t'); var it = rs.getIterator(); while (it.next()) { out.push(it.value().A); }`), '');
});

test('HANA-PERF-201 to 203: every form of a loop', () => {
  for (const text of [
    `for (var p of items) { ${insertRow} }`,
    `for (const k in items) { var p = items[k]; ${insertRow} }`,
    `for each (var p in items) { ${insertRow} }`,
    `for (var i = 0, p; i < n; i++) ${insertRow}`,
    `for (;;) { p = next(); if (!p) { break; } ${insertRow} }`,
    `while (it.next()) { var p = it.value(); ${insertRow} }`,
    `while (it.next()) if (it.value().ok) ${insertRow}`,
    `do { p = queue.shift(); ${insertRow} } while (queue.length > 0);`,
    `do ${insertRow} while (more());`,
    `items.forEach(function (p) { ${insertRow} });`,
    `items.forEach((p) => { ${insertRow} });`,
    `items.forEach(p => conn.executeUpdate(${INSERT}, p.id, p.size));`,
    `load().items.map(function (p, index) { return conn.executeUpdate(${INSERT}, p.id, index); });`,
    loop(`(function (q) { ${insertRow} })(p);`),
    loop(`try { ${insertRow} } catch (e) { errors.push(e); }`),
    loop(`switch (p.kind) { case 'A': ${insertRow} break; default: skipped++; }`),
    `outer: for (var p of items) { for (var q of p.rows) { ${insertRow} break; } }`,
  ]) assert.equal(rules(text), '202', text);
  assert.equal(rules(`while (conn.executeQuery('SELECT a FROM jobs WHERE state = ?', 'OPEN').length > 0) { work(); }`), '203');
});

test('HANA-PERF-201 to 203: the asynchronous form', () => {
  const options: AnalyzerOptions = { xsjsDialect: 'async-xsjs' };
  assert.deepEqual(
    found(`export async function save(items) {
  const conn = await $.db.getConnection();
  for (const item of items) {
    const st = await conn.prepareStatement('UPDATE parcels SET size = ? WHERE id = ?');
    st.setInteger(1, item.size);
    await st.executeUpdate();
  }
}`, options),
    [`201 conn.prepareStatement('UPDATE parcels SET size = ? WHERE id = ?')`, '202 st.executeUpdate()']
  );
  assert.deepEqual(
    found(`await Promise.all(items.map(async (p) => { await conn.executeUpdate('DELETE FROM parcels WHERE id = ?', p.id); }));`, options),
    [`202 conn.executeUpdate('DELETE FROM parcels WHERE id = ?', p.id)`]
  );
  assert.equal(rules(loop(`rs = await (await conn.prepareStatement('SELECT a FROM t WHERE id = ?')).executeQuery();`)), '201 203');
});

test('HANA-PERF-201 to 203: code that runs once is silent', () => {
  for (const text of [
    insertRow,
    `for (var rs = conn.executeQuery('SELECT a FROM t'), i = 0; i < rs.length; i++) { use(rs[i]); }`,
    `for (var row of conn.executeQuery('SELECT a FROM t')) { use(row); }`,
    `conn.executeQuery('SELECT a FROM t').forEach(function (row) { use(row); });`,
    // the function is only made in the loop
    loop(`handlers.push(function () { ${insertRow} });`),
    loop(`later(() => { ${insertRow} });`),
    // functions passed or called by name
    `function save(p) { ${insertRow} } items.forEach(save); for (var p of items) { save(p); }`,
    // the loop ends with the call
    loop(`if (p.id === id) { ${insertRow} break; }`),
    loop(`if (p.id === id) { ${insertRow} return true; }`),
    loop(`if (p.id === id) { try { ${insertRow} } finally { done(); } return; }`),
    loop(`if (p.id === id) { return conn.executeUpdate(${INSERT}, p.id, p.size); }`),
    loop(`if (p.id === id) return JSON.stringify(conn.executeQuery('SELECT a FROM t WHERE id = ?', id));`),
    `items.forEach(function (p) { if (p.bad) { conn.executeUpdate(${INSERT}, p.id, 0); throw new Error('bad'); } });`,
  ]) assert.equal(rules(text), '', text);
  // a condition before the exit, an exit of an inner loop, and a callback that returns
  assert.equal(rules(loop(`${insertRow} if (p.last) { break; }`)), '202');
  assert.equal(rules(loop(`for (;;) { ${insertRow} break; }`)), '202');
  assert.equal(rules(loop(`${insertRow} continue;`)), '202');
  assert.equal(rules(`items.forEach(function (p) { ${insertRow} return; });`), '202');
});

test('HANA-PERF-201 to 203: a loop over a few fixed values is silent', () => {
  const run = `conn.executeUpdate(${INSERT}, 1, 2);`;
  for (const text of [
    `for (var i = 0; i < 3; i++) { ${run} }`,
    `for (var i = 10; i > 0; i--) { ${run} }`,
    `var MAX = 5; for (var i = 1; i <= MAX; i++) { ${run} }`,
    `['S', 'M', 'L'].forEach(function (size) { ${run} });`,
    `for (const size of ['S', 'M', 'L']) { ${run} }`,
    `var sizes = ['S', 'M', 'L']; for (var i = 0; i < sizes.length; i++) { ${run} }`,
    `var sizes = ['S', 'M', 'L']; for (var i = sizes.length - 1; i >= 0; i--) { ${run} }`,
    `var sizes = { small: 1, large: 2 }; for (var key in sizes) { ${run} }`,
    `var tries = 0; while (tries < 3 && !done) { tries++; ${run} }`,
    `do { ${run} } while (++tries <= 3);`,
  ]) assert.equal(rules(text), '', text);
  for (const text of [
    `for (var i = 0; i < 500; i++) { ${run} }`,
    `[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].forEach(function (size) { ${run} });`,
    // the list grows, or is another one
    `var sizes = ['S']; sizes.push(more()); sizes.forEach(function (size) { ${run} });`,
    `var sizes = ['S']; sizes = load(); sizes.forEach(function (size) { ${run} });`,
    `var sizes = []; fill(sizes); sizes.forEach(function (size) { ${run} });`,
    `[...sizes].forEach(function (size) { ${run} });`,
    `while (queue.length > 0) { queue.pop(); ${run} }`,
    // short inside a long one
    loop(`for (var k = 0; k < 2; k++) { ${run} }`),
  ]) assert.equal(rules(text), '202', text);
});

test('HANA-PERF-201 to 203: a statement whose text changes on every iteration is silent', () => {
  for (const body of [
    `conn.prepareStatement('DELETE FROM ' + tables[i]).executeUpdate();`,
    `conn.prepareStatement(\`DELETE FROM \${p.table} WHERE id = ?\`).executeUpdate();`,
    `var sql = 'DELETE FROM ' + p.table + ' WHERE id = ?'; var st = conn.prepareStatement(sql); st.executeUpdate();`,
    `sql += ', ?'; conn.executeUpdate(sql, p.id);`,
    `if (p.big) { sql = 'INSERT INTO a VALUES (?)'; } else { sql = 'INSERT INTO b VALUES (?)'; } conn.executeUpdate(sql, p.id);`,
    `if (p.big) sql = 'INSERT INTO a VALUES (?)'; conn.executeUpdate(sql, p.id);`,
    `conn.executeUpdate(buildInsert(), p.id);`,
    `conn.executeUpdate(statements[i], p.id);`,
    `conn.executeUpdate(sql, p.id); sql = p.next;`,
    `statements[i].executeUpdate();`,
    `st = statements[i]; st.executeUpdate();`,
    `options.sql = p.sql; conn.executeUpdate(options.sql, p.id);`,
  ]) assert.equal(rules(`var sql = 'INSERT INTO t VALUES (?)'; ${loop(body)}`), '', body);
  assert.equal(rules(`statements.forEach(function (st) { st.executeUpdate(); });`), '');
  assert.equal(rules(`sqls.forEach(function (sql) { conn.executeUpdate(sql, 1); });`), '');
});

test('HANA-PERF-201 to 203: a text built from fixed parts stays the same', () => {
  for (const [body, expected] of [
    [`var sql = 'INSERT INTO t'; sql += ' VALUES (?, ?)'; conn.executeUpdate(sql, p.id, p.size);`, '202'],
    [`var sql = 'INSERT INTO t'; sql = sql + ' VALUES (?, ?)'; conn.executeUpdate(sql, p.id, p.size);`, '202'],
    [`conn.executeUpdate('INSERT INTO "' + schema + '".t VALUES (?, ?)', p.id, p.size);`, '202'],
    [`conn.executeUpdate(\`INSERT INTO "\${schema}".t VALUES (?, ?)\`, p.id, p.size);`, '202'],
    [`conn.executeUpdate(['INSERT INTO t', 'VALUES (?, ?)'].join(' '), p.id, p.size);`, '202'],
    // one name for two statements
    [`q = 'SELECT a FROM t WHERE id = ?'; r = conn.executeQuery(q, p.id); q = 'INSERT INTO s VALUES (?, ?)'; conn.executeUpdate(q, p.id, r[0].A);`, '203 202'],
    [`st = conn.prepareStatement('SELECT a FROM t WHERE id = ?'); r = st.executeQuery(); st = conn.prepareStatement('INSERT INTO s VALUES (?, ?)'); st.execute();`, '201 203 201 202'],
  ] as const) assert.equal(rules(`var schema = 'APP', q, r, st; ${loop(body)}`), expected, body);
  // the text of the outer loop's table is fixed for its rows
  assert.equal(rules(`for (var t of tables) { var st = conn.prepareStatement('INSERT INTO ' + t.name + ' VALUES (?)'); for (var row of t.rows) { st.setString(1, row); st.executeUpdate(); } }`), '202');
});

test('HANA-PERF-202: batches and other statements are silent', () => {
  for (const text of [
    `var st = conn.prepareStatement(${INSERT}); st.setBatchSize(items.length); ${loop('st.setInteger(1, p.id); st.addBatch();')} st.executeBatch();`,
    `var st = conn.prepareStatement(${INSERT}); while (fill(st)) { st.executeBatch(); }`,
    `var rows = []; ${loop('rows.push([p.id, p.size]);')} conn.executeUpdate(${INSERT}, rows);`,
    // parts of a large batch
    `while (rows.length > 0) { conn.executeUpdate(${INSERT}, rows.splice(0, 1000)); }`,
    `while (more()) { conn.executeUpdate(${INSERT}, nextRows); }`,
    loop(`var rows = [[p.id], [p.size]]; conn.executeUpdate(texts.INSERT, rows);`),
    // no parameters, so no rows
    `while (busy()) { conn.executeUpdate('DELETE FROM parcels WHERE done = 1 LIMIT 1000'); }`,
    loop(`conn.executeUpdate('CREATE LOCAL TEMPORARY TABLE #t (id INTEGER)');`),
    loop(`conn.executeUpdate('TRUNCATE TABLE staging');`),
    loop(`conn.executeUpdate.apply(conn, p.args);`),
  ]) assert.equal(rules(text), '', text);
  // one row with the spread operator
  assert.equal(rules(`for (const row of rows) { conn.executeUpdate(${INSERT}, ...row); }`), '202');
});

test('HANA-PERF-201 to 203: calls of other objects are silent', () => {
  for (const body of [`task.execute();`, `task.execute(p);`, `executeUpdate(p);`, `call = conn.executeUpdate;`, `// conn.executeUpdate('INSERT INTO t VALUES (?)', p.id)`, `log("conn.executeUpdate('INSERT INTO t VALUES (?)', 1)");`]) {
    assert.equal(rules(loop(body)), '', body);
  }
  assert.equal(rules(loop(`var st = conn.prepareCall('CALL "save"(?)'); st.setInteger(1, p.id); st.execute();`)), '201');
});

test('HANA-PERF-201 to 203: setting, suppression and library files', () => {
  const text = loop(insertRow);
  assert.deepEqual(perf(text, { performance: false }), []);
  assert.deepEqual(perf(text, { rules: { 'HANA-PERF-202': 'off' } }), []);
  assert.deepEqual(perf(`// hanasql-analyze-disable-next-line HANA-PERF-202\n${text}`), []);
  assert.equal(analyzeDocument({ text, languageId: 'xsjslib', options: { security: false, syntax: false, migration: false } }).map((d) => d.ruleId).join(), 'HANA-PERF-202');
});

test('HANA-PERF-201 to 203: unfinished and very long code', () => {
  const text = `var st; ${loop(`st = conn.prepareStatement(${INSERT}); try { st.executeUpdate(); } catch (e) { throw e; }`)} do { a(); } while (b);`;
  for (let end = 0; end <= text.length; end++) assert.doesNotThrow(() => perf(text.slice(0, end)), text.slice(0, end));
  for (let start = 0; start < text.length; start += 3) assert.doesNotThrow(() => perf(text.slice(start)), text.slice(start));
  const n = 3000;
  for (const long of [
    `${'for (;;) '.repeat(n)}conn.executeUpdate(sql, 1);`,
    `${'if (a) '.repeat(n)}for (;;) conn.executeUpdate(sql, 1);`,
    `${'do '.repeat(n)}conn.executeUpdate(sql, 1);`,
    `${'items.forEach(function (p) { '.repeat(n)}conn.executeUpdate(sql, 1);${' });'.repeat(n)}`,
    `${Array.from({ length: 40 }, (_, k) => `var s${k + 1} = ${`s${k} + `.repeat(50)}'';`).join('\n')} for (;;) { conn.executeUpdate(s40, 1, 2); }`,
    `for (;;) { ${`sql = sql + 'x'; conn.executeUpdate(sql, 1);`.repeat(500)} }`,
  ]) {
    const start = Date.now();
    assert.doesNotThrow(() => perf(long));
    assert.ok(Date.now() - start < 5000, `${long.slice(0, 40)}: ${Date.now() - start} ms`);
  }
});
