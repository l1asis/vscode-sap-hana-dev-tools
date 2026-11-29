/**
 * Full-text search, text analysis and text mining SQL (`docs/specs/grammars/sql-sqlscript.md` §4.15):
 * clause-syntax calls left to their own grammar, CONTAINS / SCORE specifier highlighting, and the catalog entries.
 * Our own examples, not SAP's.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { getSqlHover } from '../src/sql/intellisense-core';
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

test('text search: clause-syntax calls are not read as comma-separated argument lists', () => {
  const valid = [
    "SELECT SCORE('north harbor' IN addr EXACT SEARCH MODE 'text') AS s, id FROM depots;",
    "SELECT GROUP_SCORE('harbor' IN (addr FUZZY MINIMAL SCORE 0.7, city EXACT)) FROM depots;",
    "SELECT * FROM TM_GET_RELATED_TERMS (TERM 'freight' SEARCH notes FROM shipments RETURN TOP 10) AS r;",
    "SELECT * FROM TM_GET_RELEVANT_DOCUMENTS (TERM 'customs' LANGUAGE 'en' SEARCH notes FROM shipments WHERE year = 2025 RETURN CORRELATION TOP 5 id, notes) AS r;",
    "SELECT * FROM TM_CATEGORIZE_KNN (DOCUMENT 'late pallet' SEARCH NEAREST NEIGHBORS 9 notes FROM shipments RETURN TOP 3 topic FROM shipments) AS k;",
    "SELECT * FROM TM_GET_SUGGESTED_TERMS (TERM 'cust' SEARCH notes FROM shipments RETURN TOP DEFAULT) AS s;",
    "SELECT id FROM depots WHERE CONTAINS((addr, city), 'harbor', FUZZY(0.8, 'textSearch=compare'), WEIGHT(0.6, 0.4));",
    "SELECT id FROM notes WHERE CONTAINS(body, 'shipping', LINGUISTIC, FULLTEXT(OFF));",
    "CALL TA_ANALYZE(DOCUMENT_TEXT => 'Late cargo.', LANGUAGE_CODE => ?, MIME_TYPE => ?, RETURN_PLAINTEXT => 0, TA_ANNOTATIONS => ?, PLAINTEXT => ?);",
    "CALL TEXT_CONFIGURATION_CREATE('TA_CFG', 'shipping', 'hdbtextrule', :rules);",
    "CALL ESH_SEARCH('[\"/v20601/$all?$top=5\"]', ?);",
  ];
  for (const src of valid) assert.deepEqual(blamed(src), [], src);
});

test('text search: ordinary calls next to them are still checked (negative)', () => {
  assert.deepEqual(blamed("SELECT CONCAT('a' 'b'), SCORE('x' IN c EXACT) FROM t;"), ["HANA-SYN-023:'b'"]);
  assert.deepEqual(blamed("SELECT * FROM TM_GET_RELATED_TERMS (TERM 'x' SEARCH c FROM t RETURN TOP 5) AS r WHERE ROUND(a 2) > 1;"), ['HANA-SYN-023:2']);
});

test('text search: CONTAINS / SCORE specifiers and TEXT MINING options are clause keywords only in place', () => {
  const CLAUSE = 'keyword.other.clause.hanasql';
  const scoped = (src: string, words: readonly string[]): void => {
    const t = tokenize('source.hanasql', src);
    for (const w of words) assert.ok(has(t, w, CLAUSE), `${w} in ${src}`);
  };
  scoped("SELECT id FROM d WHERE CONTAINS(addr, 'x', FUZZY(0.8), WEIGHT(1.0));", ['FUZZY', 'WEIGHT']);
  scoped("SELECT id FROM n WHERE CONTAINS(body, 'x', LINGUISTIC);", ['LINGUISTIC']);
  scoped("SELECT id FROM n WHERE CONTAINS(body, 'x', EXACT);", ['EXACT']);
  scoped('DROP STATISTICS ON t (a, b) EXACT;', ['EXACT']);
  scoped("SELECT id FROM n WHERE CONTAINS(body, 'x', FULLTEXT(ON));", ['FULLTEXT']);
  scoped("SELECT SCORE('x' IN addr EXACT SEARCH MODE 'text') FROM d;", ['EXACT']);
  scoped("CREATE FULLTEXT INDEX i ON n (body) TEXT MINING ON TEXT MINING CONFIGURATION 'tm.cfg';", ['TEXT MINING', 'TEXT MINING CONFIGURATION']);
  scoped(
    "SELECT * FROM TM_GET_RELATED_TERMS (TERM 'x' SEARCH notes FROM s WITH TERM TYPE 'noun' RETURN PRINCIPAL COMPONENTS 2 TOP 5) AS r;",
    ['TERM', 'SEARCH', 'WITH TERM TYPE', 'PRINCIPAL COMPONENTS']
  );
  scoped("SELECT * FROM TM_CATEGORIZE_KNN (DOCUMENT 'x' SEARCH NEAREST NEIGHBORS 9 notes FROM s RETURN TOP 3 topic FROM s) AS k;", ['DOCUMENT', 'SEARCH NEAREST NEIGHBORS']);
  // columns named exact / fuzzy / weight / search / term stay identifiers
  const t = tokenize('source.hanasql', 'SELECT exact, fuzzy, weight, search, term FROM settings WHERE weight > 2;');
  for (const w of ['exact', 'fuzzy', 'weight', 'search', 'term']) assert.ok(!has(t, w, CLAUSE), w);
});

test('text search: catalog entries for text mining, text analysis and enterprise search', () => {
  const fn = (n: string) => SQL_FUNCTIONS.find((f) => f.name === n)!;
  for (const n of ['TM_CATEGORIZE_KNN', 'TM_GET_RELATED_DOCUMENTS', 'TM_GET_RELATED_TERMS', 'TM_GET_RELEVANT_DOCUMENTS', 'TM_GET_RELEVANT_TERMS', 'TM_GET_SUGGESTED_TERMS']) {
    assert.equal(fn(n).kind, 'table-function', n);
    assert.equal(fn(n).returnType, 'TABLE', n);
    assert.deepEqual(fn(n).platforms, ['XSC', 'XSA', 'HDI'], n);
  }
  for (const n of ['TA_ANALYZE', 'TEXT_CONFIGURATION_CREATE', 'TEXT_CONFIGURATION_DROP', 'TEXT_CONFIGURATION_CLEAR']) {
    assert.equal(fn(n).kind, 'procedure', n);
    assert.deepEqual(fn(n).platforms, ['XSC', 'XSA', 'HDI'], n);
  }
  for (const n of ['ESH_SEARCH', 'ESH_CONFIG']) assert.deepEqual(fn(n).platforms, ['XSC', 'XSA', 'HDI', 'CLOUD'], n);
  // not documented anywhere with syntax: listed only among the Cloud migration removals
  assert.ok(!SQL_FUNCTIONS.some((f) => f.name === 'DOCUMENT_OBJECT'));
  const src = "CALL TA_ANALYZE(DOCUMENT_TEXT => 'x');";
  assert.match(getSqlHover(src, src.indexOf('TA_ANALYZE') + 2)?.markdown ?? '', /Text analysis procedure/);
});
