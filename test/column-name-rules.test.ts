/**
 * `HANA-LINT-415` (`docs/specs/diagnostics/type-rules.md` §16): a column name in the select list, the `WHERE` clause or
 * an `ON` condition that none of the tables it may read has.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';
import { indexNames, readsAny } from '../src/analyzer/workspace-analysis';

const RULE = 'HANA-LINT-415';

const contentOf = (path: string, text: string) => extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path });

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'items.hdbtable': 'COLUMN TABLE "app::items" (id INTEGER, title NVARCHAR(100), price DECIMAL(15, 2), "Note" NVARCHAR(10), changed TIMESTAMP HIDDEN, PRIMARY KEY (id))',
  'orders.hdbtable': 'COLUMN TABLE "app::orders" (id INTEGER, item_id INTEGER, amount INTEGER, PRIMARY KEY (id))',
  'plain.hdbtable': 'COLUMN TABLE stock (id INTEGER, quantity INTEGER)',
  'dup1.hdbtable': 'COLUMN TABLE "app::dup" (id INTEGER)',
  'dup2.hdbtable': 'COLUMN TABLE "app::dup" (no INTEGER)',
  'v.hdbview': 'VIEW "app::v" AS SELECT id, price * 2 AS gross FROM "app::items"',
  'part.hdbview': 'VIEW "app::part" AS SELECT *, 1 AS one FROM "other::missing"',
  'f.hdbfunction': 'FUNCTION "app::f" (IN iv INTEGER) RETURNS TABLE (id INTEGER, total INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS id, 2 AS total FROM dummy; END',
  's.hdbsynonym': '{ "app::syn": { "target": { "object": "app::items" } }, "app::far": { "target": { "object": "other::missing" } }, "app::sys": { "target": { "object": "TABLES", "schema": "SYS" } } }',
  'm.hdbcds': 'namespace app; entity E { key id : Integer; size { width : Integer; }; };',
})) {
  INDEX.set(path, contentOf(path, text));
}
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'me.hdbprocedure' };

const proc = (body: string, params = 'IN iv INTEGER'): string => `PROCEDURE "app::me" (${params})\nLANGUAGE SQLSCRIPT AS\nBEGIN\n${body}\nEND;`;

function diagnostics(text: string, options: Partial<AnalyzerOptions> = INDEXED, languageId = 'hanasql'): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
}

/** `<span>: <message>` of every finding. */
const findings = (text: string, options?: Partial<AnalyzerOptions>): string[] =>
  diagnostics(text, options).map((d) => {
    assert.equal(d.severity, 'error');
    assert.equal(d.category, 'lint');
    return `${text.slice(d.start, d.end)}: ${d.message}`;
  });

/** The names that a query reports. */
const names = (query: string): string[] => diagnostics(query).map((d) => query.slice(d.start, d.end));

const silent = (...texts: string[]): void => {
  for (const text of texts) assert.deepEqual(findings(text), [], text);
};

/** The text after the preferred QuickFix of every finding, which must leave no finding. */
function fixed(text: string): string {
  const edits = diagnostics(text).flatMap((d) => {
    assert.equal(d.fixes.length, 1, d.message);
    assert.equal(d.fixes[0].isPreferred, true);
    return [...d.fixes[0].edits];
  });
  const out = applyTextEdits(text, edits);
  assert.deepEqual(findings(out), [], out);
  return out;
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

test('a returned column that only the declared table has', () => {
  const fn = (item: string): string =>
    `FUNCTION "app::me" () RETURNS TABLE ("NET_PRICE" DECIMAL(15, 2)) LANGUAGE SQLSCRIPT AS\nBEGIN\n  RETURN SELECT ${item} FROM "app::items";\nEND;`;
  assert.deepEqual(findings(fn('"NET_PRICE"')), ['"NET_PRICE": "app::items" has no column NET_PRICE.']);
  silent(fn('price AS net_price'));
});

test('a name in the select list, the WHERE clause and an ON condition', () => {
  assert.deepEqual(findings('SELECT id, prize FROM "app::items" WHERE titel = \'a\' AND id > 1;'), [
    'prize: "app::items" has no column PRIZE. Did you mean price?',
    'titel: "app::items" has no column TITEL. Did you mean title?',
  ]);
  assert.deepEqual(findings('SELECT i.id FROM "app::items" AS i LEFT JOIN "app::orders" o ON o.item = i.id AND i.nr = 1;'), [
    'item: "app::orders" has no column ITEM.',
    'nr: "app::items" has no column NR.',
  ]);
  assert.deepEqual(names('SELECT id FROM "app::items" JOIN stock ON nr = 1 AND quantity = 2 WHERE size = 3'), ['nr', 'size']);
});

test('a name without a qualifier in a query of several tables', () => {
  assert.deepEqual(findings('SELECT title, amount, total FROM "app::items" i, "app::orders" o;'), ['total: No table of this query has a column TOTAL.']);
  silent('SELECT title, amount, total FROM "app::items" i, "other::unknown" o;');
  assert.deepEqual(names('SELECT i.total, x.total FROM "app::items" i, "other::unknown" x;'), ['total']);
});

test('names in another letter case', () => {
  assert.deepEqual(findings('SELECT note, "price", "NOTE" FROM "app::items";'), [
    'note: "app::items" has no column NOTE. An unquoted name is stored in upper case. Did you mean "Note"?',
    '"price": "app::items" has no column "price". Names in another letter case are different names. Did you mean "PRICE"?',
    '"NOTE": "app::items" has no column NOTE. Names in another letter case are different names. Did you mean "Note"?',
  ]);
  silent('SELECT "Note", PRICE, Price, "PRICE" FROM "app::items";');
});

test('expressions: calls, CASE, subscripted and nested arguments, windows', () => {
  const at = (item: string, where = '1 = 1'): string[] => names(`SELECT ${item} FROM "app::items" WHERE ${where}`);
  assert.deepEqual(at('SUM(c1)'), ['c1']);
  assert.deepEqual(at('COUNT(DISTINCT c1)'), ['c1']);
  assert.deepEqual(at("COALESCE(title, c1, 'x') || c2"), ['c1', 'c2']);
  assert.deepEqual(at('CASE WHEN c1 = 1 THEN c2 ELSE c3 END AS x'), ['c1', 'c2', 'c3']);
  assert.deepEqual(at('CAST(c1 AS INTEGER), c2 alias, (c3), -c4'), ['c1', 'c2', 'c3', 'c4']);
  assert.deepEqual(at('EXTRACT(YEAR FROM c1)'), ['c1']);
  assert.deepEqual(at('"app::calc"(c1 + 1, id)'), ['c1']);
  assert.deepEqual(at('ROW_NUMBER() OVER (PARTITION BY c1 ORDER BY c2 DESC)'), ['c1', 'c2']);
  assert.deepEqual(at('id', "c1 BETWEEN c2 AND c3 OR c4 IN (1, c5) OR c6 IS NULL OR NOT c7 LIKE 'a%'"), ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);
  assert.deepEqual(names('SELECT DISTINCT c1 FROM "app::items"'), ['c1']);
  assert.deepEqual(names('SELECT TOP 3 c1 FROM "app::items"'), ['c1']);
});

test('the sources: view, table function, synonym, CDS entity, WITH query and derived table', () => {
  assert.deepEqual(findings('SELECT gross, price FROM "app::v";'), ['price: "app::v" has no column PRICE.']);
  assert.deepEqual(findings('SELECT total, price FROM "app::f"(1);'), ['price: "app::f" has no column PRICE.']);
  assert.deepEqual(findings('SELECT price, amount FROM "app::syn";'), ['amount: "app::syn" has no column AMOUNT.']);
  assert.deepEqual(findings('SELECT "id", "size.width", id FROM "app::E";'), [
    'id: "app::E" has no column ID. An unquoted name is stored in upper case. Did you mean "id"?',
  ]);
  assert.deepEqual(findings('WITH q AS (SELECT id AS nmb, nr FROM "app::items"), r (a) AS (SELECT nmb FROM q) SELECT a, nmb FROM r;'), [
    'nr: "app::items" has no column NR.',
    'nmb: R has no column NMB.',
  ]);
  assert.deepEqual(findings('SELECT d.id, d.price, cost FROM (SELECT id, price AS cost FROM "app::items") AS d;'), ['price: Subquery D has no column PRICE.']);
  assert.deepEqual(findings('SELECT price FROM (SELECT id FROM "app::items");'), ['price: The subquery has no column PRICE.']);
  assert.deepEqual(names('SELECT a, id FROM (SELECT id, price FROM "app::items") AS d (a, b);'), ['id']);
});

test('a hidden column is read by its name, but is no column of a *', () => {
  silent('SELECT changed FROM "app::items" WHERE changed IS NULL;');
  assert.deepEqual(names('SELECT changed, price FROM (SELECT * FROM "app::items") d;'), ['changed']);
});

test('table variables, also without the index', () => {
  const text = proc('lt = SELECT id, amount FROM :it;\nlt_2 = SELECT id, total FROM :lt;\nlt_3 = SELECT l.id, l.total, :lt.sum FROM :lt AS l, :lt;', 'IN it TABLE (id INTEGER, amount INTEGER)');
  const expected = [
    "total: Table variable 'lt' has no column TOTAL.",
    "total: Table variable 'lt' has no column TOTAL.",
    "sum: Table variable 'lt' has no column SUM.",
  ];
  assert.deepEqual(findings(text), expected);
  assert.deepEqual(findings(text, {}), expected);
});

test('correlated subqueries read the queries around them', () => {
  silent(
    'SELECT id FROM "app::items" i WHERE EXISTS (SELECT 1 FROM "app::orders" WHERE item_id = i.id AND price > amount);',
    'SELECT (SELECT MAX(amount) FROM "app::orders" o WHERE o.item_id = title) AS m FROM "app::items";',
    'SELECT id FROM "app::unknown" WHERE EXISTS (SELECT 1 FROM "app::orders" WHERE item_id = nr);'
  );
  assert.deepEqual(findings('SELECT id FROM "app::items" i WHERE EXISTS (SELECT 1 FROM "app::orders" WHERE item_id = i.nr AND nr = 1);'), [
    'nr: "app::items" has no column NR.',
    'nr: No table of this query has a column NR.',
  ]);
  // a subquery in HAVING and ORDER BY is a query, too
  assert.deepEqual(names('SELECT id FROM "app::items" GROUP BY id HAVING COUNT(*) > (SELECT MAX(nr) FROM stock) ORDER BY (SELECT nmb FROM stock);'), ['nr', 'nmb']);
  // a derived table reads the tables next to it only after LATERAL
  assert.deepEqual(names('SELECT 1 AS one FROM "app::items" i, (SELECT price FROM "app::orders") d;'), ['price']);
  silent('SELECT 1 AS one FROM "app::items" i, LATERAL (SELECT price FROM "app::orders") d;');
});

test('every query of a set operation, a cursor, a loop, DML and a view', () => {
  assert.deepEqual(names('(SELECT c1 FROM stock) UNION ALL SELECT c2 FROM stock EXCEPT (SELECT c3 FROM stock ORDER BY 1);'), ['c1', 'c2', 'c3']);
  assert.deepEqual(
    names(proc('DECLARE CURSOR c FOR SELECT c1 FROM stock;\nFOR r AS c DO\n  INSERT INTO "app::log" SELECT c2 FROM stock;\nEND FOR;\nIF EXISTS (SELECT c3 FROM stock) THEN\n  SELECT c4 INTO iv FROM stock;\nEND IF;')),
    ['c1', 'c2', 'c3', 'c4']
  );
  assert.deepEqual(names('MERGE INTO "app::t" t USING (SELECT c1 FROM stock) s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.a = 1;'), ['c1']);
  const view = 'VIEW "app::me" AS SELECT c1 FROM stock';
  assert.deepEqual(diagnostics(view, INDEXED, 'hdbview').map((d) => view.slice(d.start, d.end)), ['c1']);
});

test('the SQL of a Classic view, with the QuickFix escaped for its string', () => {
  const text = 'schema="S";\nquery="SELECT note FROM \\"app::items\\"";';
  const [d] = diagnostics(text, INDEXED, 'hdbview');
  assert.equal(text.slice(d.start, d.end), 'note');
  assert.match(applyTextEdits(text, d.fixes[0].edits), /SELECT \\"Note\\" FROM/);
});

// ---------------------------------------------------------------------------
// QuickFix
// ---------------------------------------------------------------------------

test('the QuickFix writes a close column', () => {
  assert.equal(fixed('SELECT prize, Titel FROM "app::items";'), 'SELECT price, Title FROM "app::items";');
  assert.equal(fixed('SELECT i."PRIZE", note FROM "app::items" i;'), 'SELECT i."PRICE", "Note" FROM "app::items" i;');
  assert.equal(diagnostics('SELECT prize FROM "app::items";')[0].fixes[0].title, "Replace 'prize' with 'price'");
});

test('no QuickFix without one close column that one table has', () => {
  const fixes = (text: string): number[] => diagnostics(text).map((d) => d.fixes.length);
  assert.deepEqual(fixes('SELECT cost FROM "app::items";'), [0]);
  assert.deepEqual(fixes('SELECT prize FROM "app::items" a, "app::items" b;'), [0]);
  assert.deepEqual(fixes('SELECT value1 FROM (SELECT id AS value2, id AS value3 FROM stock) d;'), [0]);
});

// ---------------------------------------------------------------------------
// No findings
// ---------------------------------------------------------------------------

test('sources that are not known in full', () => {
  silent(
    'SELECT x FROM "other::missing";',
    'SELECT x FROM "app::dup";',
    'SELECT x FROM "app::part";',
    'SELECT x FROM "app::far";',
    'SELECT x FROM "app::sys";',
    'SELECT x FROM SYS.TABLES;',
    'SELECT x FROM (SELECT * FROM "other::missing") d;',
    'SELECT x FROM (SELECT id, price * 2 FROM "app::items") d;',
    'WITH q AS (SELECT * FROM "other::missing") SELECT x FROM q;',
    // a WITH query hides the table of its name
    'WITH stock AS (SELECT 1 AS x FROM dummy) SELECT x FROM stock;',
    'SELECT x FROM UNNEST(:lt_array) AS u;',
    'SELECT x FROM "app::v", JSON_TABLE(\'{}\', \'$\' COLUMNS (x INTEGER PATH \'$.x\')) AS j;',
    'WITH stock AS (SELECT 1 AS x FROM dummy) SELECT 1 AS one FROM "app::f"((SELECT x FROM stock));',
    'SELECT 1 AS one, x;'
  );
});

test('without the index, the tables of other files are not known', () => {
  assert.deepEqual(findings('SELECT x FROM "app::items"; SELECT x FROM stock;', {}), []);
  assert.deepEqual(findings('SELECT x FROM (SELECT 1 AS y FROM dummy) d;', {}), ['x: Subquery D has no column X.']);
});

test('a table that the text creates or changes itself', () => {
  silent(
    'CREATE COLUMN TABLE stock (x INTEGER); SELECT x FROM stock;',
    'CREATE TABLE IF NOT EXISTS stock (x INTEGER); SELECT x FROM stock;',
    'ALTER TABLE stock ADD (x INTEGER); SELECT x FROM stock;',
    'RENAME COLUMN stock.quantity TO x; SELECT x FROM stock;',
    'CREATE VIEW stock AS SELECT 1 AS x FROM dummy; SELECT x FROM stock;'
  );
  assert.deepEqual(names('TRUNCATE TABLE stock; SELECT x FROM stock;'), ['x']);
});

test('variables, parameters and table variables with other columns on another path', () => {
  silent(
    proc('SELECT id INTO iv FROM stock WHERE id = iv AND quantity = :iv;'),
    proc('DECLARE lv INTEGER;\nlt = SELECT id, lv AS a, :lv AS b FROM stock;'),
    proc('lt = SELECT id FROM stock;\nIF iv = 1 THEN\n  lt = SELECT quantity FROM stock;\nEND IF;\nlt_2 = SELECT x FROM :lt;'),
    proc('DECLARE stock TABLE (x INTEGER);\nlt = SELECT x FROM stock;'),
    proc('##IF 1 = 1 THEN\nlt = SELECT x FROM stock;\n##END IF;')
  );
  // a cell of a table variable
  silent(proc('lt = SELECT id FROM stock;\nlt_2 = SELECT :lt.x[1] AS a FROM :lt;'));
});

test('aliases of the select list, and the clauses that may read them', () => {
  silent(
    'SELECT price * 2 AS gross FROM "app::items" WHERE gross > 1;',
    'SELECT price * 2 AS gross FROM "app::items" ORDER BY gross, x;',
    'SELECT id FROM "app::items" GROUP BY x HAVING y > 1;',
    'SELECT price AS cost FROM "app::items" i WHERE EXISTS (SELECT 1 FROM stock WHERE cost = id);'
  );
});

test('subqueries of statements that change a table', () => {
  silent(
    'UPDATE "other::t" SET a = (SELECT MAX(id) FROM stock WHERE quantity = nr);',
    'DELETE FROM "other::t" WHERE EXISTS (SELECT 1 FROM stock WHERE id = nr);'
  );
  assert.deepEqual(names('DELETE FROM "other::t" t WHERE EXISTS (SELECT 1 FROM stock s WHERE s.nr = t.nr);'), ['nr']);
});

test('words that are no column', () => {
  const at = (item: string, where = '1 = 1'): void => silent(`SELECT ${item} FROM "app::items" WHERE ${where};`);
  at('CURRENT_DATE, CURRENT_USER, SYSUUID, NULL, TRUE');
  at("DATE '2024-01-01', INTERVAL 1 DAY, TIMESTAMP '2024-01-01 00:00:00'");
  at('ROUND(price, 2, ROUND_HALF_UP), ROUND(price, 2, ROUND_CEILING)');
  at("EXTRACT(YEAR FROM changed), TRIM(BOTH 'a' FROM title), CAST(id AS NVARCHAR), DATEPART(YEAR, changed)");
  at("SUBSTRING_REGEXPR('a' FLAG 'i' IN title FROM 1 OCCURRENCE 2 GROUP 1), STRING_AGG(title, ',' ORDER BY id)");
  at('SUM(price) OVER (PARTITION BY id ORDER BY id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)');
  at('SUM(price) OVER w, SUM(price) OVER (w ORDER BY id)');
  at('"app::seq".NEXTVAL, seq.CURRVAL');
  at('"app::g"(iv_a => id), "app::g"("app::orders"), g(stock), EXPRESSION_MACRO(total)');
  at("SCORE()", "CONTAINS(title, 'x', LINGUISTIC) OR CONTAINS((title, \"Note\"), 'x', FUZZY(0.8))");
  at('"$rowid$", i."$rowid$"');
  at('"app::items".id, S."app::items".x, title.ST_AsText(), assoc.nr');
  at("title LIKE_REGEXPR 'a' FLAG 'i'");
  silent('GRANT SELECT ON stock TO u; REVOKE INSERT, SELECT ON stock FROM stock;');
});

test('a join in parentheses, a case join and hints', () => {
  silent(
    'SELECT j.id FROM ("app::items" AS a JOIN stock AS b ON a.id = b.id) AS j WHERE 1 = 1;',
    'SELECT a.title, b.quantity FROM ("app::items" a INNER JOIN stock b ON a.id = b.id) LEFT JOIN "app::orders" o ON LEFT(o.id, 1) = a.id;',
    'SELECT title FROM "app::items" WHERE id = 1 WITH HINT (NO_CS_JOIN);',
    'SELECT x, title FROM "app::items" t LEFT OUTER MANY TO ONE CASE JOIN WHEN t.id = 1 THEN RETURN (x) FROM stock ON stock.id = t.id END AS c;'
  );
  assert.deepEqual(names('SELECT a.title FROM ("app::items" a INNER JOIN stock b ON a.nr = b.id);'), ['nr']);
});

test('incomplete queries do not throw and stay silent where the text does not read', () => {
  silent('SELECT i. FROM "app::items" i', 'SELECT (x FROM stock;', 'WITH q AS (SELECT x FROM stock', 'SELECT x', 'SELECT FROM stock WHERE');
  for (const text of ['SELECT (SELECT', 'WITH', 'WITH q', 'WITH q (a) AS', 'SELECT * FROM (', 'SELECT a FROM t ON (', '(((SELECT', 'SELECT x FROM stock UNION', 'SELECT :', 'SELECT :lt.']) {
    assert.doesNotThrow(() => diagnostics(text), text);
    assert.doesNotThrow(() => diagnostics(proc(text)), text);
  }
});

test('a view is analyzed again when the columns of a table or table function that it reads change', () => {
  const fn = (column: string) => contentOf('f.hdbfunction', `FUNCTION "app::rows" () RETURNS TABLE (${column} INTEGER) LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS ${column} FROM dummy; END`);
  const changed = changedSignatureNames(fn('a'), fn('b'));
  assert.deepEqual([...changed], ['rows']);
  assert.deepEqual([...changedSignatureNames(fn('a'), fn('a'))], []);
  const reads = (text: string): boolean => readsAny(indexNames(text, 'hdbview'), changed);
  assert.equal(reads('VIEW "app::v" AS SELECT a FROM "app::rows"()'), true);
  assert.equal(reads('schema="S";\nquery="SELECT a FROM \\"app::rows\\"()";'), true);
  assert.equal(reads('VIEW "app::v" AS SELECT a FROM "app::other"'), false);
});
