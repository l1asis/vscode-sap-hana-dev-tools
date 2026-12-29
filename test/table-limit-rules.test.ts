/**
 * `HANA-LINT-423`: definitions of tables and indexes that break a limit of SAP HANA
 * (`docs/specs/diagnostics/type-rules.md` §24).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-423';

const findings = (text: string, languageId = 'hanasql', options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options }).filter((d) => d.ruleId === RULE);

/** `<message> @ <reported text>`, in text order. */
const reported = (text: string, languageId?: string): string[] => findings(text, languageId).map((d) => `${d.message} @ ${text.slice(d.start, d.end)}`);

const names = (n: number): string[] => Array.from({ length: n }, (_, i) => `c${i + 1}`);
const list = (n: number): string => names(n).join(', ');
const columns = (n: number): string => names(n).map((c) => `${c} INTEGER`).join(', ');
const quoted = (n: number): string => names(n).map((c) => `"${c}"`).join(', ');

const secondKey = (first: string): string => `This table already has a primary key: ${first}. A key of several columns is written once, as PRIMARY KEY (<column>, <column>). @ PRIMARY KEY`;

test('HANA-LINT-423: one primary key for a table', () => {
  assert.deepEqual(reported('CREATE COLUMN TABLE t (id INTEGER PRIMARY KEY, code INTEGER PRIMARY KEY);'), [secondKey("column 'id'")]);
  assert.deepEqual(reported('CREATE TABLE t (id INTEGER PRIMARY KEY, code INTEGER, PRIMARY KEY (id, code));'), [secondKey("column 'id'")]);
  assert.deepEqual(reported('CREATE TABLE t (id INTEGER, code INTEGER, PRIMARY KEY (id), CONSTRAINT pk PRIMARY KEY (code));'), [secondKey('the PRIMARY KEY constraint')]);
  assert.deepEqual(reported('CREATE TABLE t (a INTEGER PRIMARY KEY, b INTEGER NOT NULL PRIMARY KEY, c INTEGER CONSTRAINT k PRIMARY KEY);'), [secondKey("column 'a'"), secondKey("column 'a'")]);
  assert.equal(findings('CREATE TABLE t (id INTEGER PRIMARY KEY, code INTEGER PRIMARY KEY);')[0].severity, 'error');
  for (const text of [
    'CREATE TABLE t (id INTEGER PRIMARY KEY, code INTEGER UNIQUE);',
    'CREATE TABLE t (id INTEGER, code INTEGER, PRIMARY KEY INVERTED VALUE (id, code));',
    'CREATE TABLE t (id INTEGER PRIMARY KEY); CREATE TABLE u (id INTEGER PRIMARY KEY);',
    // another table's key
    'CREATE TABLE t (id INTEGER PRIMARY KEY, other INTEGER REFERENCES u (id));',
    "CREATE TABLE t (id INTEGER PRIMARY KEY COMMENT 'PRIMARY KEY');",
    // while it is typed
    'CREATE TABLE t (id INTEGER PRIMARY KEY, PRIMARY KEY (',
    'CREATE TABLE t (id INTEGER PRIMARY KEY, PRIMARY KEY ());',
  ]) assert.deepEqual(reported(text), [], text);
});

test('HANA-LINT-423: a primary key added to a table of the script that has one', () => {
  const message = 'T already has a primary key, (ID), so this statement fails. @ PRIMARY KEY';
  const table = 'CREATE TABLE t (id INTEGER PRIMARY KEY, code INTEGER);\n';
  assert.deepEqual(reported(`${table}ALTER TABLE t ADD PRIMARY KEY (code);`), [message]);
  assert.deepEqual(reported(`${table}ALTER TABLE T ADD CONSTRAINT pk PRIMARY KEY (code);`), [message]);
  assert.equal(findings(`${table}ALTER TABLE t ADD PRIMARY KEY (code);`)[0].severity, 'warning');
  assert.deepEqual(reported('CREATE TABLE t (id INTEGER);\nALTER TABLE t ADD PRIMARY KEY (id);\nALTER TABLE t ADD PRIMARY KEY (id);'), [message]);
  for (const text of [
    'CREATE TABLE t (id INTEGER);\nALTER TABLE t ADD PRIMARY KEY (id);',
    `${table}ALTER TABLE t DROP PRIMARY KEY;\nALTER TABLE t ADD PRIMARY KEY (code);`,
    `${table}ALTER TABLE t ADD UNIQUE (code);`,
    `${table}ALTER TABLE s.t ADD PRIMARY KEY (code);`,
    `${table}CALL reset_tables();\nALTER TABLE t ADD PRIMARY KEY (code);`,
    `${table}DROP TABLE t;\nCREATE TABLE t (id INTEGER, code INTEGER);\nALTER TABLE t ADD PRIMARY KEY (code);`,
    'CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY);\nALTER TABLE t ADD PRIMARY KEY (id);',
    'ALTER TABLE t ADD PRIMARY KEY (code);',
  ]) assert.deepEqual(reported(text), [], text);
});

test('HANA-LINT-423: a unique constraint on a temporary table', () => {
  const local = 'A local temporary table cannot have a UNIQUE constraint. @ UNIQUE';
  const global = 'A global temporary column table cannot have a UNIQUE constraint. @ UNIQUE';
  const cases: [string, string[]][] = [
    ['CREATE LOCAL TEMPORARY TABLE #t (id INTEGER UNIQUE);', [local]],
    ['CREATE LOCAL TEMPORARY ROW TABLE #t (id INTEGER, UNIQUE (id));', [local]],
    ['CREATE LOCAL TEMPORARY COLUMN TABLE #t (id INTEGER, CONSTRAINT u UNIQUE INVERTED VALUE (id));', [local]],
    ['CREATE LOCAL TEMPORARY TABLE #t (id INTEGER UNIQUE, code INTEGER, UNIQUE (code));', [local, local]],
    ['CREATE GLOBAL TEMPORARY COLUMN TABLE t (id INTEGER UNIQUE);', [global]],
    ['ALTER TABLE #t ADD CONSTRAINT u UNIQUE (id);', [local]],
    ['DO BEGIN\n  CREATE LOCAL TEMPORARY TABLE #t (id INTEGER UNIQUE);\nEND;', [local]],
    // a global temporary row table takes unique constraints, and ROW is the default
    ['CREATE GLOBAL TEMPORARY ROW TABLE t (id INTEGER UNIQUE);', []],
    ['CREATE GLOBAL TEMPORARY TABLE t (id INTEGER, UNIQUE (id));', []],
    ['CREATE LOCAL TEMPORARY TABLE #t (id INTEGER PRIMARY KEY);', []],
    ['CREATE COLUMN TABLE t (id INTEGER UNIQUE);', []],
    ['ALTER TABLE t ADD CONSTRAINT u UNIQUE (id);', []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(reported(text), expected, text);
});

const rowMessage = (what: string, n = 17): string => `This ${what} of a row table has ${n} columns. SAP HANA allows at most 16.`;
const wideMessage = (what: string): string => `This ${what} has 1001 columns. SAP HANA allows at most 1000. @ c1001`;

test('HANA-LINT-423: the columns of an index', () => {
  const index = (n: number, name = 't'): string => `CREATE INDEX i ON ${name} (${list(n)});`;
  // the text does not show the kind of the table, or shows a column table
  for (const before of ['', `CREATE COLUMN TABLE t (${columns(3)});\n`, `CREATE TABLE t (${columns(3)});\n`, `CREATE ROW TABLE s.t (${columns(3)});\n`]) {
    assert.deepEqual(reported(before + index(17)), [], before);
    assert.deepEqual(reported(before + index(1000)), [], before);
    assert.deepEqual(reported(before + index(1001)), [wideMessage('index')], before);
  }
  for (const before of [`CREATE ROW TABLE t (${columns(3)});\n`, `CREATE GLOBAL TEMPORARY TABLE T (${columns(3)});\n`, 'CREATE ROW TABLE t LIKE u;\n', `CREATE COLUMN TABLE t (${columns(3)});\nALTER TABLE t ALTER TYPE ROW;\n`]) {
    assert.deepEqual(reported(before + index(16)), [], before);
    assert.deepEqual(reported(before + index(17)), [`${rowMessage('index')} @ c17`], before);
  }
  const row = `CREATE ROW TABLE t (${columns(3)});\n`;
  assert.deepEqual(reported(`${row}CREATE UNIQUE CPBTREE INDEX s.i ON t (${list(17)} DESC, c18);`), [`${rowMessage('index', 18)} @ c17 DESC, c18`]);
  assert.deepEqual(reported(`CREATE ROW TABLE s.t (${columns(3)});\n${index(17, 's.t')}`), [`${rowMessage('index')} @ c17`]);
  // the statements before the index decide
  for (const between of ['ALTER TABLE t ALTER TYPE COLUMN;\n', 'ALTER TABLE t COLUMN;\n', `DROP TABLE t;\nCREATE COLUMN TABLE t (${columns(3)});\n`]) assert.deepEqual(reported(row + between + index(17)), [], between);
  assert.deepEqual(reported(`${index(17)}\n${row}`), []);
  // other lists of columns
  assert.deepEqual(reported(`INSERT INTO t (${list(1001)}) SELECT ${list(1001)} FROM u;`), []);
  assert.deepEqual(reported(`CREATE INDEX i ON t (${list(1001)}`), []);
});

test('HANA-LINT-423: the columns of a unique constraint', () => {
  const table = (head: string, n: number): string => `CREATE ${head} t (${columns(n)}, UNIQUE (${list(n)}));`;
  const added = (n: number): string => `ALTER TABLE t ADD CONSTRAINT u UNIQUE (${list(n)});`;
  for (const head of ['COLUMN TABLE', 'TABLE']) {
    assert.deepEqual(reported(table(head, 1000)), [], head);
    assert.deepEqual(reported(table(head, 1001)), [wideMessage('UNIQUE constraint')], head);
  }
  assert.deepEqual(reported(table('ROW TABLE', 16)), []);
  assert.deepEqual(reported(table('ROW TABLE', 17)), [`${rowMessage('UNIQUE constraint')} @ c17`]);
  assert.deepEqual(reported(added(1000)), []);
  assert.deepEqual(reported(added(1001)), [wideMessage('UNIQUE constraint')]);
  const row = `CREATE ROW TABLE t (${columns(3)});\n`;
  assert.deepEqual(reported(row + added(16)), []);
  assert.deepEqual(reported(row + added(17)), [`${rowMessage('UNIQUE constraint')} @ c17`]);
  assert.deepEqual(reported(`${row}ALTER TABLE t ADD PRIMARY KEY (${list(17)});`), [`${rowMessage('primary key')} @ c17`]);
});

test('HANA-LINT-423: SAP HANA Cloud keeps the limits of the guides', () => {
  const on = (text: string, ...targetPlatforms: ('hdi' | 'cloud')[]): string[] => findings(text, 'hanasql', { targetPlatforms }).map((d) => d.message);
  for (const [text, what] of [[`CREATE INDEX i ON t (${list(17)});`, 'index'], [`ALTER TABLE t ADD UNIQUE (${list(17)});`, 'UNIQUE constraint']]) {
    assert.deepEqual(on(text, 'cloud'), [`This ${what} has 17 columns. SAP HANA allows at most 16.`]);
    assert.deepEqual(on(text, 'hdi', 'cloud'), []);
    assert.deepEqual(on(text, 'hdi'), []);
  }
  assert.deepEqual(on(`CREATE INDEX i ON t (${list(16)});`, 'cloud'), []);
  assert.deepEqual(on(`ALTER TABLE t ADD PRIMARY KEY (${list(17)});`, 'cloud'), []);
});

test('HANA-LINT-423: the columns of a primary key depend on the kind of the table', () => {
  const row = 'This primary key of a row table has 17 columns. SAP HANA allows at most 16. @ c17';
  const table = (head: string, n: number): string => `CREATE ${head} t (${columns(n)}, PRIMARY KEY (${list(n)}));`;
  assert.deepEqual(reported(table('ROW TABLE', 17)), [row]);
  assert.deepEqual(reported(table('ROW TABLE', 16)), []);
  assert.deepEqual(reported(table('GLOBAL TEMPORARY TABLE', 17)), [row]);
  for (const head of ['COLUMN TABLE', 'TABLE']) {
    assert.deepEqual(reported(table(head, 1000)), [], head);
    assert.deepEqual(reported(table(head, 1001)), ['This primary key has 1001 columns. SAP HANA allows at most 1000. @ c1001'], head);
  }
  assert.deepEqual(reported(`ALTER TABLE t ADD PRIMARY KEY (${list(17)});`), []);
});

test('HANA-LINT-423: HDI files', () => {
  assert.equal(reported('COLUMN TABLE "T" ("ID" INTEGER PRIMARY KEY, "CODE" INTEGER PRIMARY KEY)', 'hdbtable').length, 1);
  assert.equal(reported('GLOBAL TEMPORARY COLUMN TABLE "T" ("ID" INTEGER UNIQUE)', 'hdbtable').length, 1);
  assert.equal(reported('== version = 1\nCOLUMN TABLE "T" ("ID" INTEGER PRIMARY KEY, "CODE" INTEGER, PRIMARY KEY ("CODE"))\n', 'hdbmigrationtable').length, 1);
  assert.equal(reported(`UNIQUE INDEX "I" ON "T" (${quoted(1001)})`, 'hdbindex').length, 1);
  assert.equal(reported(`INDEX "I" ON "T" (${quoted(1000)})`, 'hdbindex').length, 0);
  assert.equal(reported(`ROW TABLE "T" (${columns(17)}, UNIQUE (${list(17)}))`, 'hdbtable').length, 1);
  assert.equal(findings(`INDEX "I" ON "T" (${quoted(17)})`, 'hdbindex', { targetPlatforms: ['cloud'] }).length, 1);
  assert.equal(reported('COLUMN TABLE "T" ("ID" INTEGER, "CODE" INTEGER, PRIMARY KEY ("ID", "CODE"))', 'hdbtable').length, 0);
});

test('HANA-LINT-423: Classic key-value tables', () => {
  const table = (type: string, key: number, index: number): string =>
    `table.schemaName = "S";\ntable.tableType = ${type};\ntable.columns = [${names(3).map((c) => `{name = "${c}"; sqlType = INTEGER;}`).join(', ')}];\n` +
    `table.indexes = [{name = "I"; unique = true; indexColumns = [${quoted(index)}];}];\ntable.primaryKey.pkcolumns = [${quoted(key)}];\n`;
  assert.deepEqual(reported(table('ROWSTORE', 16, 16), 'hdbtable'), []);
  assert.deepEqual(reported(table('ROWSTORE', 17, 17), 'hdbtable'), [`${rowMessage('index')} @ c17`, `${rowMessage('primary key')} @ c17`]);
  assert.deepEqual(reported(table('COLUMNSTORE', 1000, 1000), 'hdbtable'), []);
  assert.deepEqual(reported(table('COLUMNSTORE', 1001, 1001), 'hdbtable'), [wideMessage('index'), wideMessage('primary key')]);
});

test('HANA-LINT-423: switch, suppression and rule settings', () => {
  const text = 'CREATE TABLE t (id INTEGER PRIMARY KEY, code INTEGER PRIMARY KEY);';
  assert.deepEqual(findings(text, 'hanasql', { syntax: false }), []);
  assert.deepEqual(findings('COLUMN TABLE "T" ("ID" INTEGER PRIMARY KEY, "CODE" INTEGER PRIMARY KEY)', 'hdbtable', { syntax: false }), []);
  assert.deepEqual(findings(text, 'hanasql', { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(findings(`-- hanasql-analyze-disable-next-line ${RULE}\n${text}`), []);
});
