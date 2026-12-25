/**
 * `HANA-PERF-023` with the workspace schema index (`docs/specs/diagnostics/performance-rules.md` §3): unqualified
 * columns that belong to one source, and sources that a key reduces to one row. The keys of a table that the index
 * holds (`docs/specs/diagnostics/workspace-index.md` §2.9, §3.9).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';

const RULE = 'HANA-PERF-023';

const contentOf = (path: string, text: string, root = '') => extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root, path });

const FILES: Readonly<Record<string, string>> = {
  'sales.hdbtable': 'COLUMN TABLE sales (id INTEGER PRIMARY KEY, region NVARCHAR(4), amount DECIMAL(15, 2), note NVARCHAR(20))',
  'regions.hdbtable': 'COLUMN TABLE regions (code NVARCHAR(4), title NVARCHAR(40), note NVARCHAR(20), PRIMARY KEY (code))',
  'settings.hdbtable': 'COLUMN TABLE settings (name NVARCHAR(20) PRIMARY KEY, short_name NVARCHAR(5) UNIQUE, setting NVARCHAR(40))',
  'rates.hdbtable': 'COLUMN TABLE rates (src NVARCHAR(3), tgt NVARCHAR(3), valid_on DATE, rate_no INTEGER, factor DECIMAL(9, 4), PRIMARY KEY (src, tgt, valid_on), CONSTRAINT u_no UNIQUE INVERTED HASH (rate_no, src))',
  'depots.hdbtable': 'COLUMN TABLE "app::depots" (depot_id INTEGER, city NVARCHAR(40), street NVARCHAR(40))',
  'depots_idx.hdbindex': 'UNIQUE INDEX "app::depots_place" ON "app::depots" (city ASC, street DESC)',
  'depots_idx2.hdbindex': 'INDEX "app::depots_id" ON "app::depots" (depot_id)',
  'same1.hdbtable': 'COLUMN TABLE same_name (id INTEGER PRIMARY KEY)',
  'same2.hdbtable': 'COLUMN TABLE same_name (id INTEGER PRIMARY KEY, more INTEGER)',
  'v_settings.hdbview': 'VIEW v_settings AS SELECT * FROM settings',
  'get_rates.hdbfunction':
    'FUNCTION get_rates (IN iv_day DATE) RETURNS TABLE (currency NVARCHAR(3), factor DECIMAL(9, 4)) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT src AS currency, factor FROM rates; END',
  'syn.hdbsynonym': '{ "SETTINGS_SYN": { "target": { "object": "SETTINGS" } } }',
  'm.hdbcds': 'namespace app; context m { entity Plant { key id : Integer; key unit : String(4); city : String(40); }; };',
  'c.hdbcds':
    'namespace app; context c { type Place { city : String(40); street : String(40); };\n' +
    'entity Store { key id : Integer; name : String(20); kind : Integer; at : Place; note : String(9); } technical configuration {\n' +
    '  column store; unique index I1 on (name) asc; index I2 on (kind); unique index I3 on (at desc, kind asc); }; };',
  'x.hdbdd':
    "namespace app; @Schema: 'S' context x { @Catalog.index: [{ name: 'I1', unique: true, order: #ASC, elementNames: ['code'] }, { name: 'I2', unique: false, elementNames: ['title'] }]\n" +
    'entity Unit { key id : Integer; code : String(4); title : String(20); }; };',
};

function indexOf(files: Readonly<Record<string, string>>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, contentOf(path, text));
  return index;
}
const INDEX = indexOf(FILES);

const diagnostics = (text: string, index: SchemaIndex | undefined, languageId = 'hanasql'): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options: index ? { schemaIndex: index, schemaIndexFile: 'me.sql' } : {} })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
const spans = (text: string): string[] => diagnostics(text, INDEX).map((d) => text.slice(d.start, d.end));
/** Reported with the index, silent without it. */
const gained = (text: string, ...expected: string[]): void => {
  assert.deepEqual(spans(text), expected, text);
  assert.deepEqual(diagnostics(text, undefined), [], `without the index: ${text}`);
};
/** Silent with the index, reported without it. */
const lost = (text: string): void => {
  assert.deepEqual(spans(text), [], text);
  assert.ok(diagnostics(text, undefined).length > 0, `without the index: ${text}`);
};
const silent = (...texts: string[]): void => {
  for (const text of texts) assert.deepEqual(spans(text), [], text);
};
/** The same finding with and without the index. */
const same = (text: string, ...expected: string[]): void => {
  assert.deepEqual(spans(text), expected, text);
  assert.deepEqual(diagnostics(text, undefined), diagnostics(text, INDEX), text);
};

// ---------------------------------------------------------------------------
// Unqualified columns
// ---------------------------------------------------------------------------

test('an unqualified column belongs to the one source that has it', () => {
  gained('SELECT * FROM sales s, regions r WHERE amount > 0;', 'regions r');
  gained("SELECT * FROM sales, regions WHERE amount > 0 AND title = 'North';", 'regions');
  gained('SELECT * FROM sales s, regions r, "app::depots" d WHERE region = r.code AND amount > 0;', '"app::depots" d');
  gained('SELECT * FROM sales s, regions r, "app::depots" d WHERE region = code;', '"app::depots" d');
  const [d] = diagnostics('SELECT * FROM sales s, regions r WHERE amount > 0;', INDEX);
  assert.equal(d.severity, 'information');
  assert.match(d.message, /^'r' is not related to the other FROM items by any WHERE condition/);

  // related by columns without a qualifier
  silent(
    'SELECT * FROM sales s, regions r WHERE region = r.code AND amount > 0;',
    'SELECT * FROM sales, regions WHERE region = code;',
    'SELECT * FROM sales, regions WHERE region = code OR amount > 0;'
  );
});

test('an unqualified column of a source that the index does not hold', () => {
  // a name that one known source has is not one of an unknown source: the query would be ambiguous
  gained('SELECT * FROM sales s, unknown_table u WHERE amount > 0;', 'unknown_table u');
  silent(
    'SELECT * FROM sales s, unknown_table u WHERE amount > 0 AND colour = 1;',
    'SELECT * FROM sales s, regions r WHERE colour = 1;',
    'SELECT * FROM unknown_table u, other_table o WHERE amount > 0;'
  );
});

test('an ambiguous name, an alias and a variable leave the level silent', () => {
  silent(
    "SELECT * FROM sales s, regions r WHERE note = 'x';",
    "SELECT * FROM sales s, regions r WHERE amount > 0 AND note = 'x';",
    'SELECT s.id * 2 AS amount FROM sales s, regions r WHERE amount > 0;',
    'SELECT * FROM same_name a, regions r WHERE more > 0;',
    'PROCEDURE p (IN amount INTEGER) LANGUAGE SQLSCRIPT AS\nBEGIN\n  SELECT s.id FROM sales s, regions r WHERE amount > 0;\nEND;'
  );
  gained('SELECT s.amount AS amount FROM sales s, regions r WHERE amount > 0;', 'regions r');
});

test('unqualified columns in an ON condition', () => {
  gained('SELECT * FROM sales s JOIN regions r ON amount > 0;', 'ON amount > 0');
  silent(
    'SELECT * FROM sales s JOIN regions r ON region = code;',
    "SELECT * FROM sales s JOIN regions r ON note = 'x';",
    'SELECT * FROM sales s JOIN unknown_table u ON colour = 1;'
  );
});

test('columns of table functions, WITH queries, derived tables, table variables and views', () => {
  // the rows of a function are not known: only its columns count
  silent('SELECT * FROM sales s, get_rates(CURRENT_DATE) f WHERE amount > 0;');
  gained('SELECT * FROM sales s, regions r, get_rates(CURRENT_DATE) f WHERE currency = r.code;', 'regions r');
  silent('SELECT * FROM sales s, regions r, get_rates(CURRENT_DATE) f WHERE currency = s.region AND currency = code;');

  gained('WITH q AS (SELECT id AS qid FROM sales) SELECT * FROM q, regions r WHERE qid = 1;', 'regions r');
  silent('WITH q AS (SELECT id AS qid, region AS area FROM sales) SELECT * FROM q, regions r WHERE area = code;');
  // the later query reads the earlier one
  gained('WITH q AS (SELECT id AS qid FROM sales), p AS (SELECT q.qid FROM q, regions r WHERE qid = 1) SELECT * FROM p;', 'regions r');
  gained('SELECT * FROM (SELECT amount AS total FROM sales) d, regions r WHERE total > 1;', 'regions r');
  gained('SELECT * FROM v_settings v, sales s WHERE setting IS NOT NULL;', 'sales s');
  gained(
    'PROCEDURE p () LANGUAGE SQLSCRIPT AS\nBEGIN\n  lt = SELECT region AS area FROM sales;\n  SELECT r.code FROM :lt, regions r WHERE area IS NOT NULL;\nEND;',
    'regions r'
  );
});

test('names without a qualifier in a nested query', () => {
  // `code` is a column of the nested table, `id` one of the outer `sales`
  gained('SELECT * FROM sales s, "app::depots" d WHERE amount > 0 AND s.region IN (SELECT code FROM regions);', '"app::depots" d');
  silent(
    // `city` relates `d` to `s`
    'SELECT * FROM sales s, "app::depots" d WHERE amount > 0 AND EXISTS (SELECT 1 FROM regions WHERE title = city AND code = region);',
    // `u` may have `colour`
    'SELECT * FROM sales s, unknown_table u WHERE amount > 0 AND EXISTS (SELECT 1 FROM regions WHERE code = s.region AND title = colour);',
    // the nested table is not known: `city` may be that of `d`
    'SELECT * FROM sales s, "app::depots" d WHERE amount > 0 AND EXISTS (SELECT 1 FROM unknown_table x WHERE x.k = s.id AND city = x.c);'
  );
  // a level without unqualified columns of its own is checked as before
  same('SELECT * FROM sales s, "app::depots" d WHERE s.amount > 0 AND s.id IN (SELECT depot_id FROM unknown_table);', '"app::depots" d');
  lost('SELECT * FROM sales s, "app::depots" d WHERE s.amount > 0 AND EXISTS (SELECT 1 FROM regions WHERE code = s.region AND title = city);');
});

// ---------------------------------------------------------------------------
// One-row sources
// ---------------------------------------------------------------------------

test('a source whose key is compared with values is one row', () => {
  lost("SELECT o.id, s.setting FROM sales o, settings s WHERE s.name = 'CURRENCY';");
  // a table without an alias answers to one name, not to two
  lost("SELECT setting FROM sales, settings WHERE settings.name = 'CURRENCY';");
  silent("SELECT setting FROM sales, settings WHERE name = 'CURRENCY';");
  // the one-row source may come first
  lost("SELECT o.id, s.setting FROM settings s, sales o WHERE 'CURRENCY' = s.name;");
  silent("SELECT id, setting FROM sales, settings WHERE name = 'CURRENCY';");
  for (const value of ['?', ':iv', 'UPPER(:iv)', "SESSION_CONTEXT('X')", 'CURRENT_USER', "'A' || 'B'", "('A')", ':row.field']) {
    silent(`SELECT o.id FROM sales o, settings s WHERE s.name = ${value};`);
  }
  // through a synonym, and a CDS entity
  lost("SELECT o.id FROM sales o, settings_syn s WHERE s.name = 'X';");
  lost('SELECT o.id FROM sales o, "app::m.Plant" p WHERE p."id" = 1 AND p."unit" = \'A\';');
  // inside parentheses, next to other conditions
  lost("SELECT o.id FROM sales o, settings s WHERE ((s.name = 'X') AND (s.setting IS NULL OR s.setting <> '')) AND o.amount > 0;");
  // a value of the query around this one
  lost("SELECT * FROM regions r WHERE EXISTS (SELECT 1 FROM sales o, settings s WHERE s.name = r.title);");
});

test('every column of one key has to be fixed', () => {
  lost("SELECT * FROM sales s, rates r WHERE r.src = 'EUR' AND r.tgt = 'USD' AND r.valid_on = CURRENT_DATE;");
  same("SELECT * FROM sales s, rates r WHERE r.src = 'EUR' AND r.tgt = 'USD';", 'rates r');
  same("SELECT * FROM sales s, settings t WHERE t.setting = 'X';", 'settings t');
  same('SELECT * FROM sales s, "app::m.Plant" p WHERE p."id" = 1;', '"app::m.Plant" p');
});

test('unique constraints and unique indexes are keys', () => {
  lost("SELECT * FROM sales s, settings t WHERE t.short_name = 'CUR';");
  lost("SELECT * FROM sales s, rates r WHERE r.rate_no = 7 AND r.src = 'EUR';");
  same('SELECT * FROM sales s, rates r WHERE r.rate_no = 7;', 'rates r');
  lost("SELECT * FROM sales s, \"app::depots\" d WHERE d.city = 'Bonn' AND d.street = 'Ring';");
  same("SELECT * FROM sales s, \"app::depots\" d WHERE d.city = 'Bonn';", '"app::depots" d');
  // an index that is not unique
  same('SELECT * FROM sales s, "app::depots" d WHERE d.depot_id = 1;', '"app::depots" d');
});

test('unique indexes of CDS entities are keys', () => {
  lost('SELECT * FROM sales s, "app::c.Store" t WHERE t."name" = \'Main\';');
  lost('SELECT * FROM sales s, "S"."app::x.Unit" u WHERE u."code" = \'PC\';');
  // a structure stands for all its columns
  lost('SELECT * FROM sales s, "app::c.Store" t WHERE t."at.city" = \'Bonn\' AND t."at.street" = \'Ring\' AND t."kind" = 1;');
  same('SELECT * FROM sales s, "app::c.Store" t WHERE t."at.city" = \'Bonn\' AND t."kind" = 1;', '"app::c.Store" t');
  // an index that is not unique, and a column without one
  same('SELECT * FROM sales s, "app::c.Store" t WHERE t."kind" = 1;', '"app::c.Store" t');
  same('SELECT * FROM sales s, "S"."app::x.Unit" u WHERE u."title" = \'Piece\';', '"S"."app::x.Unit" u');
});

test('only a comparison with = that every row meets fixes a column', () => {
  for (const condition of [
    "s.name <> 'X'",
    "s.name LIKE 'X'",
    "s.name = 'X' OR s.setting = 'Y'",
    "s.name = 'X' OR :iv IS NULL",
    "NOT s.name = 'X'",
    "UPPER(s.name) = 'X'",
    "s.name = s.setting",
    "s.name IN ('X', 'Y')",
    "CASE WHEN s.name = 'X' THEN 1 ELSE 0 END = 1",
  ]) {
    assert.deepEqual(spans(`SELECT o.id FROM sales o, settings s WHERE ${condition};`), ['settings s'], condition);
  }
});

test('a key that a one-row source fixes, and groups of several sources', () => {
  // `r` has the one row of `t`
  lost("SELECT * FROM sales s, settings t, regions r WHERE t.name = 'HOME' AND r.code = t.setting;");
  lost('SELECT * FROM sales s, regions r, (SELECT MAX(region) AS top FROM sales) m WHERE r.code = m.top;');
  // `r` is related to one row, but may have many
  assert.deepEqual(spans("SELECT * FROM sales s, settings t, regions r WHERE t.name = 'HOME' AND r.title = t.setting;"), ['regions r']);
  // two one-row sources
  silent("SELECT * FROM settings t, regions r WHERE t.name = 'HOME' AND r.code = 'N';");
});

test('a key in an ON condition', () => {
  lost("SELECT * FROM sales s LEFT OUTER JOIN settings t ON t.name = 'X';");
  lost("SELECT * FROM sales s JOIN settings t ON t.name = 'X';");
  lost("SELECT * FROM settings t RIGHT JOIN sales s ON t.name = 'X';");
  silent("SELECT * FROM sales s LEFT JOIN settings t ON name = 'X';");
  // the outer join keeps every row of `t`
  same("SELECT * FROM settings t LEFT JOIN sales s ON t.name = 'X';", "ON t.name = 'X'");
  same("SELECT * FROM sales s FULL OUTER JOIN settings t ON t.name = 'X';", "ON t.name = 'X'");
});

test('no key without a certain table', () => {
  // two tables of one name, a view, a derived table, a WITH query, a table the text creates, a table variable
  same('SELECT * FROM sales s, same_name n WHERE n.id = 1;', 'same_name n');
  same("SELECT * FROM sales s, v_settings v WHERE v.name = 'X';", 'v_settings v');
  same("SELECT * FROM sales s, (SELECT name FROM settings) v WHERE v.name = 'X';", '(SELECT name FROM settings) v');
  same("WITH settings AS (SELECT region AS name FROM sales) SELECT * FROM sales s, settings t WHERE t.name = 'X';", 'settings t');
  same("CREATE TABLE settings (name NVARCHAR(20));\nSELECT * FROM sales s, settings t WHERE t.name = 'X';", 'settings t');
  same("DO BEGIN\n  t2 = SELECT name FROM settings;\n  SELECT * FROM sales s, :t2 t WHERE t.name = 'X';\nEND;", ':t2 t');
});

test('a view of the workspace and a Classic view', () => {
  const ddl = 'VIEW v AS SELECT s.id, r.title FROM sales s, regions r WHERE amount > 0';
  assert.deepEqual(diagnostics(ddl, INDEX, 'hdbview').map((d) => ddl.slice(d.start, d.end)), ['regions r']);
  const classic = 'schema = "S";\nquery = "SELECT S.ID FROM SALES S, SETTINGS T WHERE T.NAME = \'X\'";';
  assert.deepEqual(diagnostics(classic, INDEX, 'hdbview'), []);
  assert.equal(diagnostics(classic, undefined, 'hdbview').length, 1);
});

test('without the index, and with an index that does not hold the tables, nothing changes', () => {
  same('SELECT * FROM a, b WHERE a.k = k2;');
  same('SELECT * FROM a, b WHERE a.x = 1;', 'b');
  same("SELECT * FROM a JOIN b ON b.k = 'X';", "ON b.k = 'X'");
  same('SELECT * FROM a JOIN b ON k = 1;');
  same('SELECT * FROM a, b WHERE a.x = 1 AND EXISTS (SELECT 1 FROM c WHERE c.k = k2);', 'b');
  // what the text itself says is not read without the index
  gained('WITH q AS (SELECT 1 AS x FROM t) SELECT * FROM q, b WHERE x = 1;', 'b');
});

// ---------------------------------------------------------------------------
// Keys in the index
// ---------------------------------------------------------------------------

test('keys: what each file declares', () => {
  const keys = (path: string, text: string): unknown => contentOf(path, text).objects[0]?.uniqueKeys;
  assert.deepEqual(keys('t.hdbtable', 'COLUMN TABLE t (a INTEGER UNIQUE, b INTEGER NOT NULL UNIQUE BTREE, "c" INTEGER, UNIQUE (b, "c"), CONSTRAINT u UNIQUE CPBTREE (a))'), [
    ['A'],
    ['B'],
    ['B', 'c'],
    ['A'],
  ]);
  assert.equal(keys('t.hdbtable', "COLUMN TABLE t (a INTEGER PRIMARY KEY, b INTEGER DEFAULT 1 COMMENT 'UNIQUE')"), undefined);
  assert.deepEqual(
    keys(
      't.hdbtable',
      'table.columns = [{name = "A"; sqlType = INTEGER; unique = true;}, {name = "B"; sqlType = INTEGER; unique = false;}, {name = "C"; sqlType = INTEGER;}];\n' +
        'table.indexes = [{name = "I1"; unique = true; indexColumns = ["B", "C"];}, {name = "I2"; unique = false; indexColumns = ["C"];}];'
    ),
    [['A'], ['B', 'C']]
  );

  const index = (text: string): unknown => contentOf('i.hdbindex', text).uniqueKeys?.map((k) => [k.table, k.columns]);
  assert.deepEqual(index('UNIQUE INDEX i ON t (a, "b" DESC)'), [[{ name: 'T' }, ['A', 'b']]]);
  assert.deepEqual(index('CREATE UNIQUE INVERTED HASH INDEX "n::i" ON s."n::t" (a);'), [[{ schema: 'S', name: 'n::t' }, ['A']]]);
  for (const text of ['INDEX i ON t (a)', 'FUZZY SEARCH INDEX i ON t (a)', 'UNIQUE INDEX i ON t', 'UNIQUE INDEX i', 'UNIQUE', '']) assert.equal(index(text), undefined, text);
});

test('keys: the unique indexes that a CDS entity declares', () => {
  const keys = (path: string, text: string): unknown => contentOf(path, text).objects[0]?.uniqueKeys;
  const body = '{ key id : Integer; a : Integer; b : Integer; s { u : Integer; v : Integer; }; }';
  const configured = (clauses: string, path = 'm.hdbcds'): unknown => keys(path, `entity E ${body} technical configuration { ${clauses} };`);
  for (const path of ['m.hdbcds', 'm.hdbdd']) {
    assert.deepEqual(
      configured('row store; unique index I1 on (a, b) desc; index I2 on (a); fulltext index F on (b) FUZZY SEARCH INDEX off; UNIQUE INDEX "I 3" ON ("a" asc, s.u desc, s); partition by hash (id) partitions 2;', path),
      [['a', 'b'], ['a', 's.u', 's']]
    );
  }
  // comments, and the last clause without its semicolon
  assert.deepEqual(configured('/* x */ unique /* y */ index I on (a, // z\n b)'), [['a', 'b']]);
  for (const clauses of ['', 'index I on (a);', 'unique index I on ();', 'unique index I on (a + b);', 'unique index I on (a, lower(b));', 'unique index I on (n::a);', 'unique index I on (a up);', 'unique index I', 'unique index I on', 'unique index I on (', 'unique']) {
    assert.equal(configured(clauses), undefined, clauses);
  }

  const annotated = (annotation: string, path = 'm.hdbdd'): unknown => keys(path, `${annotation}\nentity E ${body};`);
  const two = "[{ name: 'I1', unique: true, order: #DESC, elementNames: ['a', 's.u'] }, { name: 'I2', unique: false, elementNames: ['b'] }, { elementNames: ['b'], unique: TRUE, name: 'I3' }]";
  assert.deepEqual(annotated(`@Catalog.index: ${two}`), [['a', 's.u'], ['b']]);
  assert.deepEqual(annotated(`@Catalog.index : ${two} @Catalog.tableType : #COLUMN`), [['a', 's.u'], ['b']]);
  assert.deepEqual(annotated(`@Catalog: { tableType: #COLUMN, index: ${two} }`), [['a', 's.u'], ['b']]);
  // XS advanced does not support the annotation
  assert.equal(annotated(`@Catalog.index: ${two}`, 'm.hdbcds'), undefined);
  for (const value of ['', ':', ': [', ': []', ': [{', ': [{}]', ': true', ": [{ unique: true }]", ": [{ elementNames: ['a'] }]", ': [{ unique: true, elementNames: [] }]', ': [{ unique: true, elementNames: [a] }]', ": [{ unique: true, elementNames: 'a' }]"]) {
    assert.equal(annotated(`@Catalog.index${value}`), undefined, value);
  }
  assert.equal(annotated('@Catalog: { tableType: #ROW }'), undefined);

  // the annotation belongs to the next definition alone
  const unique = "@Catalog.index: [{ name: 'I', unique: true, elementNames: ['a'] }]";
  const all = (text: string): unknown => contentOf('m.hdbdd', text).objects.map((o) => [o.name, o.uniqueKeys ?? null]);
  assert.deepEqual(all(`${unique} context c { entity E { a : Integer; }; ${unique} entity F { a : Integer; }; entity G { a : Integer; }; };`), [
    ['c.E', null],
    ['c.F', [['a']]],
    ['c.G', null],
  ]);
});

test('keys: the columns of the indexed elements of a CDS entity', () => {
  const keysOf = (files: Readonly<Record<string, string>>): unknown => {
    const index = indexOf(files);
    return index.uniqueKeys(index.lookup({ name: 'm.E' })[0]);
  };
  const entity = (elements: string, on: string): string => `using t.Place; using t.Land; context m { entity E { key id : Integer; ${elements} } technical configuration { unique index I on (${on}); }; };`;
  const types = 'context t { type Place { city : String(40); street : String(40); }; entity Land { key code : String(2); title : String(40); }; };';

  assert.deepEqual(keysOf({ 'm.hdbcds': entity('a : Integer; s { u : Integer; v { w : Integer; }; };', 's, a') }), [['id'], ['s.u', 's.v.w', 'a']]);
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('s { u : Integer; v { w : Integer; }; };', 's.v') }), [['id'], ['s.v.w']]);
  // a type and an association target of another file
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'm.hdbcds': entity('at : Place;', 'at') }), [['id'], ['at.city', 'at.street']]);
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'm.hdbcds': entity('at : Place;', 'at.city') }), [['id'], ['at.city']]);
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'm.hdbcds': entity('land : Association to Land;', 'land') }), [['id'], ['land.code']]);

  // no key: a name that is not found, a virtual element, an unmanaged association, a target and a type that are not known
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('a : Integer;', 'a, b') }), [['id']]);
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('a : Integer;', 'A') }), [['id']]);
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('virtual a : Integer; b : Integer;', 'a, b') }), [['id']]);
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'm.hdbcds': entity("land : Association[0..*] to Land on land.title = 'x';", 'land') }), [['id']]);
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('land : Association to Land;', 'land') }), [['id']]);
  assert.deepEqual(keysOf({ 'm.hdbcds': entity('at : Place;', 'at.city') }), [['id']]);
  // an element outside the index that is not known changes nothing
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'm.hdbcds': entity('at : Place; other : Association to Unknown;', 'at') }), [['id'], ['at.city', 'at.street']]);
  // no key: an extension adds elements to the type, so the structure has more columns than the index knows
  const extension = 'using t.Place; extend type Place with { zip : String(10); };';
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'x.hdbcds': extension, 'm.hdbcds': entity('at : Place;', 'at') }), [['id']]);
  assert.deepEqual(keysOf({ 't.hdbcds': types, 'x.hdbcds': extension, 'm.hdbcds': entity('at : Place;', 'at.city') }), [['id'], ['at.city']]);
});

test('keys: no primary key of a CDS entity with an element that is known in part', () => {
  const keysOf = (elements: string, ...more: string[]): unknown => {
    const files = { 't.hdbcds': 'context t { type Place { city : String(40); }; entity Land { key code : String(2); }; entity Site { key at : Place; }; };', 'm.hdbcds': `using t.Place; using t.Land; using t.Site; entity E { ${elements} };` };
    const index = indexOf({ ...files, ...Object.fromEntries(more.map((text, i) => [`x${i}.hdbcds`, text])) });
    return index.uniqueKeys(index.lookup({ name: 'E' })[0]);
  };
  const extension = 'using t.Place; extend type Place with { zip : String(10); };';
  assert.deepEqual(keysOf('key id : Integer; key at : Place;'), [['id', 'at.city']]);
  assert.deepEqual(keysOf('key id : Integer; key at : Place;', extension), []);
  assert.deepEqual(keysOf('key site : Association to Site;'), [['site.at.city']]);
  assert.deepEqual(keysOf('key site : Association to Site;', extension), []);
  assert.deepEqual(keysOf('key s { at : Place; };', extension), []);

  // the elements outside the key, and an extension of the entity itself, change nothing
  assert.deepEqual(keysOf('key id : Integer; at : Place; other : Association to Unknown;', extension), [['id']]);
  assert.deepEqual(keysOf('key id : Integer;', 'using E; extend entity E with { more : Integer; };'), [['id']]);
  // the listed elements of an association name its columns, also with a target that is not known
  assert.deepEqual(keysOf('key other : Association to Unknown { code };'), [['other.code']]);
  assert.deepEqual(keysOf('key other : Association to Unknown;'), []);

  const files = { 't.hdbcds': 'namespace app; context t { type Place { city : String(40); }; entity Store { key at : Place; }; };', 'sales.hdbtable': FILES['sales.hdbtable'] };
  const query = 'SELECT * FROM sales s, "app::t.Store" t WHERE t."at.city" = \'Bonn\';';
  assert.equal(diagnostics(query, indexOf(files)).length, 0);
  assert.equal(diagnostics(query, indexOf({ ...files, 'x.hdbcds': 'namespace app; using app::t.Place; extend type Place with { zip : String(10); };' })).length, 1);
});

test('keys: the primary key first, then those of the file and of other files', () => {
  const index = indexOf(FILES);
  const keys = (name: string): unknown => index.uniqueKeys(index.lookup({ name })[0]);
  assert.deepEqual(keys('SETTINGS'), [['NAME'], ['SHORT_NAME']]);
  assert.deepEqual(keys('app::depots'), [['CITY', 'STREET']]);
  assert.deepEqual(keys('app::m.Plant'), [['id', 'unit']]);
  index.delete('depots_idx.hdbindex');
  assert.deepEqual(keys('app::depots'), []);

  // two copies of a project in one workspace keep their indexes apart
  const copies = new SchemaIndex();
  for (const root of ['one', 'two']) copies.set(`${root}/t.hdbtable`, contentOf(`${root}/t.hdbtable`, 'COLUMN TABLE t (a INTEGER)', root));
  copies.set('one/i.hdbindex', contentOf('one/i.hdbindex', 'UNIQUE INDEX i ON t (a)', 'one'));
  assert.deepEqual(copies.lookup({ name: 'T' }).map((o) => copies.uniqueKeys(o)), [[['A']], []]);
});

test('keys: a change is announced under the name of the table', () => {
  const names = (path: string, before: string, after: string): string[] => [...changedSignatureNames(contentOf(path, before), contentOf(path, after))];
  assert.deepEqual(names('t.hdbtable', 'COLUMN TABLE t (a INTEGER)', 'COLUMN TABLE t (a INTEGER PRIMARY KEY)'), ['T']);
  assert.deepEqual(names('t.hdbtable', 'COLUMN TABLE t (a INTEGER)', 'COLUMN TABLE t (a INTEGER UNIQUE)'), ['T']);
  assert.deepEqual(names('t.hdbtable', 'COLUMN TABLE t (a INTEGER UNIQUE)', 'COLUMN TABLE t (\n  a INTEGER UNIQUE)'), []);
  const entity = (index: string): string => `context m { entity E { a : Integer; } technical configuration { ${index} }; };`;
  assert.deepEqual(names('m.hdbcds', entity('index I on (a);'), entity('unique index I on (a);')), ['m.E']);
  assert.deepEqual(names('m.hdbcds', entity('unique index I on (a);'), entity('column store; unique index J on (a) desc;')), []);
  assert.deepEqual(names('i.hdbindex', 'INDEX i ON "n::t" (a)', 'UNIQUE INDEX i ON "n::t" (a)'), ['t']);
  assert.deepEqual(names('i.hdbindex', 'UNIQUE INDEX i ON t (a)', 'UNIQUE INDEX i ON u (a)'), ['T', 'U']);
  assert.deepEqual(names('i.hdbindex', 'UNIQUE INDEX i ON t (a)', 'UNIQUE INDEX j ON t (a)'), []);
});
