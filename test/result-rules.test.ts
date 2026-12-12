/**
 * `HANA-LINT-414` (`docs/specs/diagnostics/type-rules.md` §15): the columns of a query or table variable that a table
 * function returns, or that is assigned to an `OUT` table parameter, against the declared ones. With the `hidden` columns of the workspace
 * schema index (`workspace-index.md` §2.1, §3.8), which a `*` does not give.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits, type AnalyzerDiagnostic, type AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-414';
const TABLE = 'TABLE (id INTEGER, "ItemName" NVARCHAR(100), net_price DECIMAL(15, 2))';

const contentOf = (path: string, text: string) => extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path });

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'tt.hdbtabletype': 'TYPE "app::tt" AS TABLE (id INTEGER, "ItemName" NVARCHAR(100), "ORDER" INTEGER)',
  'items.hdbtable': 'COLUMN TABLE "app::items" (id INTEGER, "ItemName" NVARCHAR(100), net_price DECIMAL(15, 2), changed TIMESTAMP HIDDEN, PRIMARY KEY (id))',
  'titles.hdbtable': 'COLUMN TABLE "app::titles" (id INTEGER, title NVARCHAR(100) NOT HIDDEN, net_price DECIMAL(15, 2))',
  'part.hdbview': 'VIEW "app::part" AS SELECT * FROM "other::missing"',
  'dup1.hdbtabletype': 'TYPE "app::dup" AS TABLE (id INTEGER)',
  'dup2.hdbtabletype': 'TYPE "app::dup" AS TABLE (no INTEGER)',
  'm.hdbcds': 'namespace app; entity E { key net_price : Integer; ItemName : String(100); ID : Integer; };\ntable type T { ID : Integer; ItemName : String(9); };',
  'f.hdbfunction': `FUNCTION "app::f" () RETURNS ${TABLE} AS BEGIN RETURN SELECT 1 AS id, 'a' AS "ItemName", 2 AS net_price FROM dummy; END`,
})) {
  INDEX.set(path, contentOf(path, text));
}
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'me.hdbfunction' };

const fn = (body: string, returns = TABLE, clauses = 'LANGUAGE SQLSCRIPT'): string => `FUNCTION "app::me" (IN iv INTEGER)\nRETURNS ${returns}\n${clauses} AS\nBEGIN\n${body}\nEND;`;
const proc = (body: string, out = `OUT et ${TABLE}`): string => `PROCEDURE "app::me" (IN iv INTEGER, ${out})\nLANGUAGE SQLSCRIPT AS\nBEGIN\n${body}\nEND;`;

function diagnostics(text: string, options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId: 'hanasql', text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
}

/** `<span>: <message>`, with the severity in front when it is no error. */
const findings = (text: string, options: Partial<AnalyzerOptions> = {}): string[] =>
  diagnostics(text, options).map((d) => `${d.severity === 'error' ? '' : `${d.severity} `}${text.slice(d.start, d.end)}: ${d.message}`);

/** The text after the preferred QuickFix of every finding, which must leave no finding. */
function fixed(text: string, options: Partial<AnalyzerOptions> = {}): string {
  const edits = diagnostics(text, options).flatMap((d) => {
    assert.equal(d.fixes.length, 1, d.message);
    assert.equal(d.fixes[0].isPreferred, true);
    return [...d.fixes[0].edits];
  });
  const out = applyTextEdits(text, edits);
  assert.deepEqual(findings(out, options), [], out);
  return out;
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

test('a name in another letter case, and an expression without an alias', () => {
  const text = fn('RETURN SELECT id, title AS ItemName, price * 2 FROM items;');
  assert.deepEqual(findings(text), [
    'ItemName: This query returns column ITEMNAME where the function declares "ItemName". An unquoted name is stored in upper case.',
    'price * 2: This expression has no alias, and the function declares column NET_PRICE here.',
  ]);
  assert.match(fixed(text), /SELECT id, title AS "ItemName", price \* 2 AS net_price FROM/);
  assert.deepEqual(findings(fn('RETURN SELECT id, title AS "itemName", net_price FROM items;')), [
    '"itemName": This query returns column "itemName" where the function declares "ItemName". Names in another letter case are different names.',
  ]);
});

test('another name: an alias, a column and a qualified column', () => {
  assert.deepEqual(findings(fn('RETURN SELECT i.id, i.title, price * 2 net FROM items AS i;')), [
    'title: This query returns column TITLE where the function declares "ItemName".',
    'net: This query returns column NET where the function declares NET_PRICE.',
  ]);
  assert.match(fixed(fn('RETURN SELECT i.id, i.title, price * 2 net FROM items AS i;')), /SELECT i\.id, i\.title AS "ItemName", price \* 2 net_price FROM/);
  assert.match(fixed(fn('RETURN SELECT TOP 5 no, title AS "ItemName", net_price FROM items;')), /TOP 5 no AS id, title/);
  // a comment after the expression stays behind the alias
  assert.match(fixed(fn('RETURN SELECT id, title AS "ItemName",\n  price * 2 -- net\nFROM items;')), /price \* 2 AS net_price -- net/);
  assert.deepEqual(findings(fn('RETURN SELECT id, id, net_price FROM items;')), ['id: This query returns column ID where the function declares "ItemName".']);
});

test('the declared column that is meant: by letters, then by position, then the last one left', () => {
  // ITEMNAME is third, and still "ItemName"
  const letters = fn('RETURN SELECT id, price AS net, title AS itemname FROM items;');
  assert.match(applyTextEdits(letters, diagnostics(letters).flatMap((d) => [...d.fixes[0].edits])), /price AS net_price, title AS "ItemName"/);
  // the position of `price * 2` is that of ID, which is there: NET_PRICE is the one left
  assert.deepEqual(findings(fn('RETURN SELECT price * 2, id, title AS "ItemName" FROM items;')), [
    'price * 2: This expression has no alias, and the function declares column NET_PRICE here.',
  ]);
  // X takes K, the last one left, once Y and Z have the columns at their positions
  const four = 'TABLE (id INTEGER, k INTEGER, l INTEGER, m INTEGER)';
  assert.deepEqual(findings(fn('RETURN SELECT b AS x, id, c AS y, d AS z FROM items;', four)), [
    'x: This query returns column X where the function declares K.',
    'y: This query returns column Y where the function declares L.',
    'z: This query returns column Z where the function declares M.',
  ]);
  // two are left for two: no suggestion
  const open = fn('RETURN SELECT b AS x, c + 1, id, k FROM items;', four);
  assert.deepEqual(findings(open), [
    'x: This query returns column X, which the function does not declare. Not returned: L, M.',
    'c + 1: This expression has no alias. Not returned: L, M.',
  ]);
  assert.deepEqual(diagnostics(open).flatMap((d) => d.fixes), []);
});

test('more or fewer columns', () => {
  assert.deepEqual(findings(fn('RETURN SELECT id, title AS "ItemName" FROM items;')), [
    'SELECT: This query returns 2 columns, and the function declares 3. Not returned: NET_PRICE.',
  ]);
  assert.deepEqual(findings(fn('RETURN SELECT id, stock, title AS "ItemName", net_price FROM items;')), [
    'stock: This query returns 4 columns, and the function declares 3. Not declared: STOCK.',
  ]);
  assert.deepEqual(findings(fn('RETURN SELECT id FROM items;', 'TABLE (a INT, b INT, c INT, d INT, e INT, f INT, g INT)')), [
    'id: This query returns 1 column, and the function declares 7. Not declared: ID. Not returned: A, B, C, D, E, ....',
  ].map((m) => m.replace(/^id/, 'SELECT')));
});

test('the declared names in another order are a warning without a QuickFix', () => {
  const text = fn('RETURN SELECT id, net_price, title AS "ItemName" FROM items;');
  assert.deepEqual(findings(text), [
    'warning net_price: This query returns the declared columns in another order: ID, NET_PRICE, "ItemName". The function declares ID, "ItemName", NET_PRICE.',
  ]);
  assert.deepEqual(diagnostics(text)[0].fixes, []);
});

test('an OUT table parameter, with = and :=', () => {
  assert.deepEqual(findings(proc('et = SELECT id, title AS ItemName, 1 AS net_price FROM items;\net := SELECT id, net_price FROM items;')), [
    `ItemName: This query returns column ITEMNAME where parameter 'et' declares "ItemName". An unquoted name is stored in upper case.`,
    `SELECT: This query returns 2 columns, and parameter 'et' declares 3. Not returned: "ItemName".`,
  ]);
  assert.match(findings(proc('et = SELECT net_price, id, "ItemName" FROM items;'))[0], /^warning net_price: .* Parameter 'et' declares ID, "ItemName", NET_PRICE\.$/);
  assert.equal(findings(`DO (OUT et TABLE (a INT) => ?) BEGIN et = SELECT 1 FROM dummy; END;`).length, 1);
});

test('every RETURN of a function is checked, in branches and nested blocks', () => {
  const body = 'IF :iv = 1 THEN RETURN SELECT 1 FROM dummy; ELSE BEGIN RETURN SELECT 2 AS a FROM dummy; END; END IF;\nRETURN (SELECT 3 AS b FROM dummy);';
  assert.deepEqual(findings(fn(body, 'TABLE (a INTEGER)')).map((f) => f.split(':')[0]), ['1', 'b']);
});

test('set operations, WITH and parentheses: the first SELECT names the columns', () => {
  const one = 'TABLE (a INTEGER)';
  assert.deepEqual(findings(fn('RETURN SELECT 1 AS a FROM dummy UNION ALL SELECT 2 FROM dummy UNION SELECT 3 AS z FROM dummy;', one)), []);
  assert.deepEqual(findings(fn('RETURN (SELECT 1 AS b FROM dummy EXCEPT SELECT 2 AS a FROM dummy) INTERSECT SELECT 3 AS a FROM dummy ORDER BY 1;', one)), [
    'b: This query returns column B where the function declares A.',
  ]);
  assert.deepEqual(findings(fn('RETURN WITH q AS (SELECT 1 AS x FROM dummy) SELECT x AS a FROM q;', one)), []);
  assert.deepEqual(findings(fn('RETURN WITH q AS (SELECT 1 AS x FROM dummy) SELECT * FROM q;', one)), [
    '*: This * returns columns that the function does not declare: X. Not returned: A.',
  ]);
  assert.deepEqual(findings(fn('RETURN WITH q (a) AS (SELECT 1 AS x FROM dummy) SELECT q.* FROM q;', one)), []);
});

test('a subquery in the select list is one column', () => {
  const two = 'TABLE (a INTEGER, b INTEGER)';
  assert.deepEqual(findings(fn('RETURN SELECT a, (SELECT MAX(x), MIN(y) FROM t) AS b FROM items;', two)), []);
  assert.deepEqual(findings(fn('RETURN SELECT a, (SELECT MAX(x) FROM t) FROM items;', two)), [
    '(SELECT MAX(x) FROM t): This expression has no alias, and the function declares column B here.',
  ]);
  // SAP HANA may name it after the column of the subquery
  assert.deepEqual(findings(fn('RETURN SELECT a, (SELECT b FROM t) FROM items;', two)), []);
});

test('a returned table variable: one finding on the reference', () => {
  assert.deepEqual(findings(fn('lt = SELECT 1 AS id FROM dummy;\nRETURN :lt;')), [
    `:lt: Table variable 'lt' has 1 column, and the function declares 3. Not returned: "ItemName", NET_PRICE.`,
  ]);
  assert.deepEqual(findings(fn('DECLARE lt TABLE (id INTEGER, itemname NVARCHAR(9), net_price INTEGER);\nRETURN :lt;')), [
    `:lt: The columns of table variable 'lt' are not those that the function declares. Not declared: ITEMNAME. Not returned: "ItemName".`,
  ]);
  assert.deepEqual(findings(fn('"Lt" = SELECT 1 AS b, 2 AS a FROM dummy;\nRETURN :"Lt";', 'TABLE (a INT, b INT)')), [
    `warning :"Lt": Table variable '"Lt"' has the declared columns in another order: B, A. The function declares A, B.`,
  ]);
  assert.deepEqual(findings(fn(`DECLARE lt ${TABLE};\nRETURN :lt;`)), []);
});

test('a table variable assigned to an OUT table parameter: one finding on the reference, without a QuickFix', () => {
  const two = 'OUT et TABLE (a INT, b INT)';
  const text = proc('lt = SELECT 1 AS a, 2 AS c FROM dummy;\net = :lt;', two);
  assert.deepEqual(findings(text), [
    `:lt: The columns of table variable 'lt' are not those that parameter 'et' declares. Not declared: C. Not returned: B.`,
  ]);
  assert.deepEqual(diagnostics(text)[0].fixes, []);
  assert.deepEqual(findings(proc('"Lt" = SELECT 1 AS a FROM dummy;\net := :"Lt";', two)), [
    `:"Lt": Table variable '"Lt"' has 1 column, and parameter 'et' declares 2. Not returned: B.`,
  ]);
  assert.deepEqual(findings(proc('lt = SELECT 1 AS b, 2 AS a FROM dummy;\net = :lt;', two)), [
    `warning :lt: Table variable 'lt' has the declared columns in another order: B, A. Parameter 'et' declares A, B.`,
  ]);
  // an input table, a declared variable, and each assignment of several
  assert.deepEqual(findings(proc('et = :it;', `IN it TABLE (a INT, "b" INT), ${two}`)).length, 1);
  assert.deepEqual(findings(proc('DECLARE lt TABLE (a INT, c INT);\nIF :iv = 1 THEN et = :lt; ELSE et = :lt; END IF;', two)).length, 2);
});

test('silent: a table variable that fits the OUT parameter, or is not certain, and other assignments', () => {
  const two = 'OUT et TABLE (a INT, b INT)';
  for (const [body, out] of [
    ['lt = SELECT 1 AS a, 2 AS b FROM dummy; et = :lt;', two],
    ['lt = SELECT 1 AS a, 2 AS b FROM dummy; lt2 = :lt; et = :lt2;', two],
    ['lt = SELECT 1 AS a FROM dummy; IF :iv = 1 THEN lt = SELECT 1 AS c FROM dummy; END IF; et = :lt;', two],
    ['lt = SELECT 1 + 1 FROM dummy; et = :lt;', two],
    ['lt = SELECT * FROM missing; et = :lt;', two],
    ['et = :missing;', two],
    ['lt = SELECT 1 AS c FROM dummy; et = :lt;', 'OUT et TABLE(...)'],
    ['lt = SELECT 1 AS c FROM dummy; et = :lt;', 'OUT et "app::missing"'],
    ['lt = SELECT 1 AS c FROM dummy; ev = :lt.c[1]; ev = :iv;', 'OUT ev INTEGER'],
    ['lt = SELECT 1 AS c FROM dummy; et.a[1] = :lt.c[1];', two],
    ['DECLARE lt TABLE (a INT); DECLARE lt2 TABLE (b INT); lt2 = :lt;', two],
  ]) {
    assert.deepEqual(findings(proc(body, out), INDEXED), [], body);
  }
});

// ---------------------------------------------------------------------------
// With the index
// ---------------------------------------------------------------------------

test('a table type of another file: for RETURNS and an OUT parameter', () => {
  const text = fn('RETURN SELECT id, title AS itemname, 1 FROM items;', '"app::tt"');
  assert.deepEqual(findings(text), []);
  assert.deepEqual(findings(text, INDEXED), [
    'itemname: This query returns column ITEMNAME where the function declares "ItemName". An unquoted name is stored in upper case.',
    '1: This expression has no alias, and the function declares column ORDER here.',
  ]);
  // a reserved word needs quotes
  assert.match(fixed(text, INDEXED), /title AS "ItemName", 1 AS "ORDER" FROM/);
  assert.deepEqual(findings(proc('et = SELECT 1 AS id FROM dummy;', 'OUT et "app::tt"'), INDEXED), [
    `SELECT: This query returns 1 column, and parameter 'et' declares 3. Not returned: "ItemName", ORDER.`,
  ]);
  assert.deepEqual(findings(proc('lt = SELECT * FROM "app::titles"; et = :lt;', 'OUT et "app::tt"'), INDEXED), [
    `:lt: The columns of table variable 'lt' are not those that parameter 'et' declares. Not declared: TITLE, NET_PRICE. Not returned: "ItemName", ORDER.`,
  ]);
});

test('* stands for the columns of its source', () => {
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::titles";'), INDEXED), [
    '*: This * returns columns that the function does not declare: TITLE. Not returned: "ItemName".',
  ]);
  assert.deepEqual(findings(fn('RETURN SELECT t.* FROM "app::titles" AS t;'), INDEXED).map((f) => f.split(':')[0]), ['t.*']);
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::titles";')), []);
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::f"();'), INDEXED), []);
  assert.deepEqual(findings(fn('lt = SELECT 1 AS id FROM dummy; RETURN SELECT l.*, title AS "ItemName", net_price FROM :lt AS l, items;')), []);
});

test('* does not give a hidden column, which is a column where the query names it', () => {
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::items";'), INDEXED), []);
  const named = fn('RETURN SELECT * FROM (SELECT id, changed FROM "app::items");', 'TABLE (id INTEGER)');
  assert.deepEqual(findings(named, INDEXED), ['*: This query returns 2 columns, and the function declares 1. Not declared: CHANGED.']);
  // a variable like the table takes `NOT NULL` alone from its columns
  const like = fn('DECLARE lt TABLE LIKE "app::items"; RETURN SELECT * FROM :lt;');
  assert.deepEqual(findings(like, INDEXED), ['*: This query returns 4 columns, and the function declares 3. Not declared: CHANGED.']);
});

test('index: HIDDEN is read, NOT HIDDEN is not, and a change is a signature change', () => {
  const columns = (path: string) => INDEX.objects().find((o) => o.path === path)?.columns?.map((c) => `${c.name}${c.hidden ? ' hidden' : ''}`);
  assert.deepEqual(columns('items.hdbtable'), ['ID', 'ItemName', 'NET_PRICE', 'CHANGED hidden']);
  assert.deepEqual(columns('titles.hdbtable'), ['ID', 'TITLE', 'NET_PRICE']);
  const before = contentOf('t.hdbtable', 'COLUMN TABLE t (a INT, b INT)');
  const after = contentOf('t.hdbtable', 'COLUMN TABLE t (a INT, b INT HIDDEN)');
  assert.deepEqual([...changedSignatureNames(before, after)], ['T']);
});

test('a source or a type without a certain order: names alone are checked', () => {
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::E";', 'TABLE (id INTEGER, "ItemName" NVARCHAR(9), "net_price" INTEGER)'), INDEXED), []);
  assert.deepEqual(findings(fn('RETURN SELECT * FROM "app::E";'), INDEXED), [
    '*: This * returns columns that the function does not declare: "net_price". Not returned: NET_PRICE.',
  ]);
});

// ---------------------------------------------------------------------------
// Silent
// ---------------------------------------------------------------------------

test('silent: queries that fit, quoted and unquoted names', () => {
  for (const body of [
    'RETURN SELECT id, title AS "ItemName", price * 2 AS net_price FROM items;',
    'RETURN SELECT i."ID", i."ItemName", s.i.NET_PRICE FROM s.items AS i;',
    'RETURN SELECT DISTINCT TOP 3 1 "ID", UPPER(title) "ItemName", CASE WHEN a = 1 THEN 2 END net_price FROM items;',
  ]) {
    assert.deepEqual(findings(fn(body)), [], body);
  }
});

test('silent: an expression that SAP HANA may name like the declared column', () => {
  for (const [item, name] of [
    ['SUM(amount)', '"SUM(AMOUNT)"'],
    ['1', '"1"'],
    [':iv', 'iv'],
    ['(id)', 'id'],
    ['orders[status = 1].id', 'id'],
  ]) {
    assert.deepEqual(findings(fn(`RETURN SELECT ${item} FROM items;`, `TABLE (${name} INTEGER)`)), [], item);
  }
  assert.equal(findings(fn('RETURN SELECT :iv + 1 FROM items;', 'TABLE (iv INTEGER)')).length, 1);
});

test('silent: columns or declarations that are not known in full', () => {
  for (const [text, options] of [
    [fn('RETURN SELECT * FROM "app::missing";'), INDEXED],
    [fn('RETURN SELECT x, p.* FROM "app::part" AS p;'), INDEXED],
    [fn('RETURN SELECT * FROM (SELECT 1 FROM dummy);'), INDEXED],
    [fn('RETURN SELECT 1 AS x FROM dummy;', '"app::missing"'), INDEXED],
    [fn('RETURN SELECT 1 AS x FROM dummy;', '"app::dup"'), INDEXED],
    [proc('et = SELECT 1 AS x FROM dummy;', 'OUT et TABLE(...)'), {}],
    [proc('et = SELECT * FROM :it;', 'IN it TABLE(...), OUT et TABLE (a INTEGER)'), {}],
    [fn('RETURN SELECT 1 AS x FROM dummy;', 'TABLE (a INTEGER, a INTEGER)'), {}],
    [fn('RETURN SELECT 1 AS x FROM dummy FOR JSON;'), {}],
    [fn('RETURN SELECT id, FROM items;'), {}],
    [fn('RETURN SELECT id, , x FROM items;'), {}],
    [fn('RETURN SELECT FROM items;'), {}],
    [fn('RETURN'), {}],
    // a bracket or a type that is missing
    [fn('RETURN SELECT UPPER(title AS a FROM items;', 'TABLE (a INTEGER)'), {}],
    [fn('RETURN SELECT title) AS x FROM items;', 'TABLE (a INTEGER)'), {}],
    [fn('RETURN SELECT 1 AS x FROM dummy;', 'TABLE (a NVARCHAR(100, b INTEGER)'), {}],
    [fn('RETURN SELECT 1 AS x FROM dummy;', 'TABLE (a NVARCHAR100), b INTEGER)'), {}],
    [fn('RETURN SELECT 1 AS x FROM dummy;', 'TABLE (a INTEGER, b)'), {}],
    [proc('et = SELECT 1 AS x FROM dummy;', 'OUT et TABLE (a INTEGER, )'), {}],
  ] as const) {
    assert.deepEqual(findings(text, options), [], text);
  }
});

test('silent: table variables whose columns are not certain', () => {
  for (const body of [
    'lt = SELECT * FROM "app::missing"; RETURN :lt;',
    'lt = SELECT 1 AS a FROM dummy; IF :iv = 1 THEN lt = SELECT 1 AS b FROM dummy; END IF; RETURN :lt;',
    'lt = SELECT 1 + 1 FROM dummy; RETURN :lt;',
    'CALL "app::unknown"(lt); RETURN :lt;',
    'RETURN :missing;',
  ]) {
    assert.deepEqual(findings(fn(body), INDEXED), [], body);
  }
});

test('silent: other routines, results and statements', () => {
  for (const text of [
    fn('rv = 1;', 'rv INTEGER'),
    fn('RETURN SELECT 1 AS x FROM dummy;', TABLE, 'LANGUAGE R'),
    'VIRTUAL FUNCTION "app::v" () RETURNS TABLE (a INT) PACKAGE SYSTEM."x" AT "remote"',
    fn('##IF 1 = 1 THEN\nRETURN SELECT 1 AS x FROM dummy;\n##END IF;'),
    fn('RETURN SELECT x AS a FROM SQL FUNCTION RETURNS TABLE (x INT) BEGIN RETURN SELECT 1 AS x FROM dummy; END;', 'TABLE (a INT)'),
    fn('lt = SELECT x FROM SQL FUNCTION RETURNS TABLE (x INT) BEGIN RETURN SELECT 1 AS x FROM dummy; END;\nRETURN SELECT x AS a FROM :lt;', 'TABLE (a INT)'),
    proc('DECLARE lt TABLE (a INT); lt = SELECT 1 AS x FROM dummy; SELECT 1 AS y FROM dummy; RETURN;'),
    proc('et = :lt; et = UNNEST(:la) AS (x); CALL p(et); et.id[1] = 1;'),
  ]) {
    assert.deepEqual(findings(text), [], text);
  }
});

test('library members are checked', () => {
  const library = `LIBRARY "app::lib" LANGUAGE SQLSCRIPT AS BEGIN\n  PUBLIC FUNCTION f () RETURNS TABLE (a INTEGER) AS BEGIN RETURN SELECT 1 AS b FROM dummy; END;\nEND;`;
  assert.deepEqual(findings(library), ['b: This query returns column B where the function declares A.']);
});

test('settings: hanasql.analyze.syntax and hanasql.analyze.rules turn the rule off', () => {
  const text = fn('RETURN SELECT 1 FROM dummy;');
  assert.equal(findings(text).length, 1);
  assert.deepEqual(findings(text, { syntax: false }), []);
  assert.deepEqual(findings(text, { rules: { [RULE]: 'off' } }), []);
});
