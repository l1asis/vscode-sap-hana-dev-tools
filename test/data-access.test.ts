/**
 * SAP HANA Cloud data access, SQL on Files, role groups and AI (`docs/specs/grammars/sql-sqlscript.md` §4.16):
 * analyzer exceptions, highlighting phrases and catalog entries. Our own examples, not SAP's.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { SQL_FUNCTIONS } from '../src/sql/sql-catalog';
import { tokenize, has } from './helpers/tm';

function syntaxDiags(text: string): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId: 'hanasql',
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');
}
const blamed = (src: string): string[] => syntaxDiags(src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);

test('data access: valid Cloud statements stay free of syntax diagnostics', () => {
  const valid = [
    "CREATE VIRTUAL TABLE lake.events PROPERTY 'metadata_file_name' = 'v2.metadata.json' AT FILES_SRC.'/lake/events/' AS ICEBERG;",
    "CREATE VIRTUAL TABLE lake.daily (d DATE, n INT) AT \"FILES_SRC\".'/lake/daily/' AS CSV FIELD DELIMITED BY ';' COLUMN LIST IN FIRST ROW;",
    'CREATE VIRTUAL TABLE erp.v_orders AT "ERP_SRC"."<NULL>"."SALES"."ORDERS";',
    'SELECT order_id FROM erp.v_orders WITH HINT (USE_HEX_PLAN, USE_OLAP_PLAN REMOTE, NO_AGGR_THRU_JOIN REMOTE);',
    'CREATE ROLEGROUP shared_reads FOR GRANTS TO TENANT USERS;',
    'GRANT shared_reader TO tenant_user_a USING GROUP;',
    "CALL CHECK_VIRTUAL_TABLES('CHECK', 'ERP', NULL);",
    "CALL DELTA_LAKE_TABLE_CHANGES('LAKE', 'ORDERS_DELTA', 'WORK', 'ORDER_CHANGES', 4, 9);",
  ];
  for (const src of valid) assert.deepEqual(blamed(src), [], src);
});

test('data access: the new exceptions stay narrow (negative)', () => {
  // a string after `.` is still a stray `.` outside `AT <source>.'<path>'`
  assert.deepEqual(blamed("SELECT x.'a' FROM t;"), ['HANA-SYN-024:.']);
  // `REMOTE` follows a hint once; two hints without a comma, or a doubled REMOTE, still miss a comma
  assert.deepEqual(blamed('SELECT a FROM t WITH HINT (USE_HEX_PLAN USE_OLAP_PLAN);'), ['HANA-SYN-023:USE_OLAP_PLAN']);
  assert.deepEqual(blamed('SELECT a FROM t WITH HINT (USE_OLAP_PLAN REMOTE REMOTE);'), ['HANA-SYN-023:REMOTE']);
  // outside WITH HINT, `REMOTE` after an operand is no exception
  assert.deepEqual(blamed('SELECT ROUND(a REMOTE) FROM t;'), ['HANA-SYN-023:REMOTE']);
});

test('data access: remote source, virtual table, subscription and role group clauses are highlighted', () => {
  const CLAUSE = 'keyword.other.clause.hanasql';
  const scoped = (src: string, words: readonly string[]): void => {
    const t = tokenize('source.hanasql', src);
    for (const w of words) assert.ok(has(t, w, CLAUSE), `${w} in ${src}`);
  };
  scoped("CREATE REMOTE SOURCE s ADAPTER \"hanaodbc\" AT LOCATION AGENT a1 CONFIGURATION 'x' WITH CREDENTIAL TYPE 'PASSWORD' USING 'u';", [
    'ADAPTER', 'LOCATION AGENT', 'WITH CREDENTIAL TYPE',
  ]);
  scoped("CREATE VIRTUAL TABLE v PROPERTY 'k' = 'v' AT s.'p' AS DELTA;", ['PROPERTY', 'DELTA']);
  scoped('CREATE VIRTUAL TABLE w (a INT) AT "s"."<NULL>"."x"."t" WITH REMOTE;', ['WITH REMOTE']);
  scoped('CREATE REMOTE SUBSCRIPTION r ON v WITH SCHEMA CHANGES TARGET TABLE t;', ['WITH SCHEMA CHANGES', 'TARGET TABLE']);
  scoped('CREATE ROLEGROUP g FOR GRANTS ON TENANT OBJECTS; GRANT r TO u USING GROUP;', ['FOR GRANTS ON TENANT OBJECTS', 'USING GROUP']);
  scoped("CREATE WORKLOAD MAPPING m WORKLOAD CLASS c SET 'TENANT NAME' = 'x';", ['WORKLOAD CLASS']);
  scoped('SELECT a FROM t WITH HINT (NO_AGGR_THRU_JOIN REMOTE);', ['REMOTE']);
  // the same words as columns stay identifiers
  const t = tokenize('source.hanasql', 'SELECT adapter, delta, target, remote FROM t;');
  for (const w of ['adapter', 'delta', 'target', 'remote']) assert.ok(!has(t, w, CLAUSE), w);
});

test('data access: catalog entries of the AI, SQL on Files and Data Access guides', () => {
  const fn = (n: string) => SQL_FUNCTIONS.find((f) => f.name === n);
  const expected: Array<[string, string]> = [
    ['AI_CORE_REQUEST', 'function'],
    ['AI_TABULAR_PREDICTION', 'procedure'],
    ['DELTA_LAKE_TABLE_CHANGES', 'procedure'],
    ['DELTA_LAKE_TABLE_VERSION', 'procedure'],
    ['GET_REMOTE_SOURCE_FILE_COLUMNS', 'procedure'],
    ['REMOTE_SUBSCRIPTION_EXTERNAL_VERSIONS', 'procedure'],
    ['GET_ICEBERG_METADATA_FILES', 'table-function'],
    ['GET_ICEBERG_TABLE_SNAPSHOTS', 'table-function'],
    ['GET_VIRTUAL_TABLE_FILE_PARTITIONS', 'table-function'],
    ['CHECK_VIRTUAL_TABLES', 'procedure'],
    ['CHECK_REMOTE_SOURCE', 'procedure'],
    ['GET_REMOTE_SOURCE_PROPERTIES', 'procedure'],
  ];
  for (const [name, kind] of expected) {
    assert.equal(fn(name)?.kind, kind, name);
    assert.deepEqual(fn(name)?.platforms, ['CLOUD'], name);
  }
  // SPARQL built-in functions are SPARQL, not SQL: none of them is cataloged as a SQL function
  for (const n of ['STRDT', 'BNODE', 'IRI']) assert.ok(!fn(n), n);
});
