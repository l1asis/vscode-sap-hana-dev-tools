/**
 * The columns of SQLScript table variables (`docs/specs/diagnostics/type-rules.md` §6.5): in completion, hover and
 * definition (`workspace-index.md` §6.2 – §6.6), in the expression typer (§8.2), and in the findings of
 * `HANA-LINT-408`, `411` and `412`. Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { calleesOf } from '../src/analyzer/sqlscript-callees';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
import { getSqlCompletions, getSqlHover } from '../src/sql/intellisense-core';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';

const FILES: Record<string, string> = {
  'customers.hdbtable': 'COLUMN TABLE customers (id INTEGER, name NVARCHAR(10), seen TIME)',
  'tt.hdbtabletype': 'TYPE "app::tt" AS TABLE (id INTEGER, "day" DATE)',
  'load.hdbprocedure': 'PROCEDURE "app::load" (IN iv INTEGER, OUT et "app::tt", OUT et_rows TABLE (z TIME)) AS BEGIN END',
  'tf.hdbfunction': 'FUNCTION "app::tf" () RETURNS "app::tt" AS BEGIN RETURN SELECT 1 AS id, CURRENT_DATE AS "day" FROM dummy; END',
  'm.hdbcds': 'namespace app; entity E { key id : Integer; at : LocalTime; };',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

/** A procedure with an `IN` parameter of a table type of the index and an inline `OUT` table parameter. */
const procedure = (body: string): string =>
  `PROCEDURE "app::p" (IN it "app::tt", IN it_own TABLE (n INT, s NVARCHAR(5)), OUT et TABLE (x INTEGER))\nAS BEGIN\n${body}\nEND`;

/** The certain columns of each named table variable of `body`: `<name> <type>`, `...` when there are others. */
function certain(body: string, name: string, index: SchemaIndex | undefined = INDEX): string[] | undefined {
  const table = resolveSqlScriptSymbols(procedure(body));
  const symbol = table.symbols.filter((s) => s.name === name).pop();
  assert.ok(symbol, `${name} is no symbol`);
  const result = calleesOf(table, index && { index, file: 'p.hdbprocedure' }).variables.certain(symbol);
  return result && [...result.columns.map((c) => `${c.name || '?'} ${c.sqlType || '?'}`), ...(result.complete ? [] : ['...'])];
}

const CUSTOMERS = ['ID INTEGER', 'NAME NVARCHAR(10)', 'SEEN TIME'];
const TYPE = ['ID INTEGER', 'day DATE'];

// ---------------------------------------------------------------------------
// Columns
// ---------------------------------------------------------------------------

test('columns: declared types, with and without the index', () => {
  assert.deepEqual(certain('', 'IT'), TYPE);
  assert.deepEqual(certain('', 'IT_OWN'), ['N INT', 'S NVARCHAR(5)']);
  assert.deepEqual(certain('DECLARE lt TABLE (a INT NOT NULL, b DECIMAL(5, 2), PRIMARY KEY (a)) = SELECT 1 AS zz, 2 AS b FROM dummy;', 'LT'), ['A INT', 'B DECIMAL(5, 2)']);
  assert.deepEqual(certain('DECLARE lt TABLE LIKE customers;', 'LT'), CUSTOMERS);
  assert.deepEqual(certain('DECLARE lt TABLE LIKE :it_own;', 'LT'), ['N INT', 'S NVARCHAR(5)']);
  assert.deepEqual(certain('DECLARE lt AUTO = SELECT id FROM customers;', 'LT'), ['ID INTEGER']);
  assert.deepEqual(certain('', 'IT_OWN', undefined), ['N INT', 'S NVARCHAR(5)']);
  assert.equal(certain('DECLARE lt "app::missing";', 'LT'), undefined);
  assert.equal(certain('DECLARE lv INTEGER;', 'LV'), undefined);
});

test('columns: queries, with the rules of view columns', () => {
  assert.deepEqual(certain('lt = SELECT * FROM customers;', 'LT'), CUSTOMERS);
  assert.deepEqual(certain('lt = (SELECT id AS k, UPPER(name) AS n, id + 1 FROM customers);', 'LT'), ['K INTEGER', 'N NVARCHAR', '? INTEGER']);
  assert.deepEqual(certain('lt = WITH q AS (SELECT id FROM customers) SELECT q.*, seen FROM q, customers;', 'LT'), ['ID INTEGER', 'SEEN TIME']);
  assert.deepEqual(certain('lt = SELECT id FROM customers UNION ALL SELECT id FROM :it;', 'LT'), ['ID INTEGER']);
  assert.deepEqual(certain('lt = SELECT t.*, e."at" FROM "app::tf"() AS t, "app::E" AS e;', 'LT'), [...TYPE, 'at TIME']);
  assert.deepEqual(certain('lt = SELECT c.id, m.* FROM customers AS c, missing AS m;', 'LT'), ['ID INTEGER', '...']);
});

test('columns: a chain of variables, joins, and the output of a CALL', () => {
  assert.deepEqual(certain('a = SELECT id AS k, name FROM customers; b = :a; c = SELECT * FROM :b WHERE k > 1; lt = SELECT x.k, y.* FROM :c AS x JOIN :it AS y ON x.k = y.id;', 'LT'), [
    'K INTEGER', ...TYPE,
  ]);
  assert.deepEqual(certain('"Mix" = SELECT id FROM customers; lt = SELECT * FROM :"Mix";', 'LT'), ['ID INTEGER']);
  assert.deepEqual(certain('CALL "app::load"(1, lt, lt_rows);', 'LT'), TYPE);
  assert.deepEqual(certain('CALL "app::load"(1, lt, lt_rows);', 'LT_ROWS'), ['Z TIME']);
  assert.equal(certain('CALL "app::missing"(lt);', 'LT'), undefined);
  assert.deepEqual(certain('a = SELECT n FROM :it_own; lt = SELECT * FROM :a;', 'LT', undefined), ['N INT']);
});

test('columns: several bindings are certain only when they agree', () => {
  assert.deepEqual(certain('IF 1 = 1 THEN lt = SELECT id FROM customers; ELSE lt = SELECT id FROM :it; END IF;', 'LT'), ['ID INTEGER']);
  // The variable reads itself, or is only filtered again.
  assert.deepEqual(certain('lt = SELECT id, name FROM customers; lt = SELECT * FROM :lt WHERE id > 1;', 'LT'), ['ID INTEGER', 'NAME NVARCHAR(10)']);
  const branches = 'IF 1 = 1 THEN lt = SELECT id FROM customers; ELSE lt = SELECT name FROM customers; END IF;';
  assert.equal(certain(branches, 'LT'), undefined);
  // What reads such a variable is not certain either, at any depth.
  assert.equal(certain(`${branches} a = SELECT * FROM :lt; b = SELECT * FROM :a;`, 'B'), undefined);
  assert.deepEqual(certain(`${branches} a = SELECT id FROM customers;`, 'A'), ['ID INTEGER']);
  assert.equal(certain('lt = SELECT id FROM customers; WHILE 1 = 1 DO lt = SELECT *, 1 AS n FROM :lt; END WHILE;', 'LT'), undefined);
  assert.equal(certain('lt = SELECT id FROM customers; CALL "app::missing"(lt);', 'LT'), undefined);
  assert.equal(certain('lt = SELECT id FROM customers; ##IF 1 = 1\n lt = SELECT id FROM customers; ##ENDIF\n', 'LT'), undefined);
});

test('columns: other table expressions are not known', () => {
  for (const value of ['UNNEST(:la) AS (i)', 'APPLY_FILTER(customers, :lv)', 'CE_COLUMN_TABLE("CUSTOMERS")', 'SELECT name FROM customers FOR JSON']) {
    assert.equal(certain(`lt = ${value};`, 'LT'), undefined, value);
  }
});

test('columns: long chains and queries that double their columns end', () => {
  const chain = Array.from({ length: 1500 }, (_, i) => `v${i + 1} = SELECT * FROM :v${i};`).join('\n');
  assert.deepEqual(certain(`v0 = SELECT id FROM customers;\n${chain}`, 'V1500'), ['ID INTEGER']);
  const doubled = 'lt = SELECT * FROM :lt AS a JOIN :lt AS b ON 1 = 1;\n'.repeat(60);
  assert.equal(certain(`lt = SELECT * FROM customers;\n${doubled}`, 'LT'), undefined);
});

// ---------------------------------------------------------------------------
// Completion, hover, definition
// ---------------------------------------------------------------------------

const at = (body: string, schemaIndex: SchemaIndex | undefined = INDEX): string[] => {
  const text = procedure(body);
  return getSqlCompletions(text.replace('|', ''), text.indexOf('|'), { schemaIndex }).filter((c) => c.kind === 'field').map((c) => c.insertText);
};

test('completion: FROM a table variable, with and without a qualifier', () => {
  const lt = 'lt = SELECT id, name FROM customers; ';
  assert.deepEqual(at(`${lt} et = SELECT | FROM :lt;`), ['ID', 'NAME']);
  assert.deepEqual(at(`${lt} et = SELECT * FROM :lt WHERE |;`), ['ID', 'NAME']);
  assert.deepEqual(at(`${lt} et = SELECT l.| FROM :lt AS l;`), ['ID', 'NAME']);
  assert.deepEqual(at(`${lt} et = SELECT "| FROM :it;`), ['"ID"', '"day"']);
  assert.deepEqual(at(`${lt} DELETE FROM :lt WHERE |;`), ['ID', 'NAME']);
  assert.deepEqual(at(`${lt} UPDATE :lt SET |;`), ['ID', 'NAME']);
  assert.deepEqual(at(`${lt} INSERT INTO :lt (|) VALUES (1);`), ['ID', 'NAME']);
  assert.deepEqual(at('et = WITH q AS (SELECT * FROM :it) SELECT | FROM q;'), ['ID', '"day"']);
});

test('completion: a name that a variable and a table have is qualified; without an alias a variable keeps its colon', () => {
  const lt = 'lt = SELECT id, seen FROM customers; ';
  assert.deepEqual(at(`${lt} et = SELECT | FROM :lt o JOIN :it c ON o.id = c.id;`), ['o.ID', 'SEEN', 'c.ID', '"day"']);
  assert.deepEqual(at(`${lt} et = SELECT | FROM :lt JOIN :it ON :lt.id = :it.id;`), [':lt.ID', 'SEEN', ':it.ID', '"day"']);
  assert.deepEqual(at(`${lt} et = SELECT :lt.| FROM :lt JOIN :it ON :lt.id = :it.id;`), ['ID', 'SEEN']);
  // The columns of `:la` are not known: every other name may be ambiguous.
  assert.deepEqual(at('la = UNNEST(:x) AS (i); et = SELECT | FROM :la a JOIN :it c ON a.i = c.id;'), ['c.ID', 'c."day"']);
});

test('completion: the cells of a variable, and no column at the start of a statement', () => {
  assert.deepEqual(at('DECLARE n INT; n = :it.|;'), ['ID', '"day"']);
  assert.deepEqual(at('DECLARE n INT; n = :it.i|[1];'), ['ID']);
  assert.deepEqual(at('DECLARE n INT; "Mix" = SELECT id FROM customers; n = 1 + :"Mix".|;'), ['ID']);
  assert.deepEqual(at(':it.|'), []);
  assert.deepEqual(at('DECLARE n INT; n = :n.|;'), []);
});

test('completion: the last assignment above the cursor counts, and the declaration of the innermost block', () => {
  assert.deepEqual(at('lt = SELECT id FROM customers; et = SELECT | FROM :lt; lt = SELECT name FROM customers;'), ['ID']);
  assert.deepEqual(at('lt = SELECT id FROM customers; lt = SELECT name AS n FROM customers; et = SELECT | FROM :lt;'), ['N']);
  assert.deepEqual(at('lt = SELECT id FROM customers; lt = SELECT | FROM :lt;'), ['ID']);
  assert.deepEqual(at('DECLARE lt TABLE (a INT); BEGIN DECLARE lt TABLE (b INT); et = SELECT | FROM :lt; END;'), ['B']);
  assert.deepEqual(at('DECLARE lt TABLE (a INT); BEGIN DECLARE lt TABLE (b INT); END; et = SELECT | FROM :lt;'), ['A']);
  // Without `:` the name is a table of the database.
  assert.deepEqual(at('lt = SELECT id FROM customers; et = SELECT | FROM lt;'), []);
});

test('completion: without the index, the queries and variables of the text still give columns', () => {
  // the parameter has a default, so `undefined` is passed through a fresh call
  const own = (body: string): string[] => {
    const text = procedure(body);
    return getSqlCompletions(text.replace('|', ''), text.indexOf('|')).filter((c) => c.kind === 'field').map((c) => `${c.insertText} ${c.detail}`);
  };
  assert.deepEqual(own('lt = SELECT n AS k, s FROM :it_own; et = SELECT | FROM :lt;'), ['K INT · :lt', 'S NVARCHAR(5) · :lt']);
  assert.deepEqual(own('et = SELECT | FROM customers;'), []);
  assert.deepEqual(own('et = SELECT | FROM :it;'), []);
});

const hover = (body: string): string => {
  const text = procedure(body);
  return getSqlHover(text.replace('|', ''), text.indexOf('|'), { schemaIndex: INDEX })?.markdown ?? '';
};
const definition = (body: string): string => {
  const text = procedure(body);
  return findWorkspaceDefinitions(text.replace('|', ''), text.indexOf('|'), INDEX)
    .map((d) => `${d.file ?? 'here'}: ${(d.file === undefined ? text.replace('|', '') : FILES[d.file]).slice(d.start, d.end)}`)
    .join(', ');
};

test('columns: expressions read the columns and the variables of the routine', () => {
  const text = [
    'DECLARE lv_rate DECIMAL(5, 2) = 1.5;', 'DECLARE lv_auto AUTO = 1;', 'DECLARE la NVARCHAR(3) ARRAY;', 'DECLARE lt_in TABLE (amount DECIMAL(15, 2));',
    "lt = SELECT amount * :lv_rate AS a, :la[1] || 'x' AS b, :lv_auto + 1 AS c, :lv_rate AS d, CURRENT_DATE AS e FROM :lt_in;", 'lu = SELECT a + 1 AS f FROM :lt;',
  ].join('\n');
  assert.deepEqual(certain(text, 'LT'), ['A DECIMAL(20, 4)', 'B NVARCHAR(4)', 'C ?', 'D DECIMAL(5, 2)', 'E DATE']);
  assert.deepEqual(certain(text, 'LU'), ['F DECIMAL(21, 4)']);
});

test('columns: an expression whose type differs leaves the names certain', () => {
  const fill = (a: string, b: string): string => `lt = SELECT id, ${a} AS area FROM customers; IF 1 = 1 THEN lt = SELECT id, ${b} AS area FROM customers; END IF; lu = SELECT id, area, area || 'x' AS more FROM :lt;`;
  assert.deepEqual(certain(fill("''", "'1000'"), 'LT'), ['ID INTEGER', 'AREA ?']);
  assert.deepEqual(certain(fill("''", "'1000'"), 'LU'), ['ID INTEGER', 'AREA ?', 'MORE ?']);
  assert.deepEqual(certain(fill("'a'", "'b'"), 'LU'), ['ID INTEGER', 'AREA VARCHAR(1)', 'MORE VARCHAR(2)']);
  assert.deepEqual(certain(fill('name', "'1000'"), 'LT'), ['ID INTEGER', 'AREA ?']);
  assert.deepEqual(certain(fill('name', 'seen'), 'LT'), undefined);
});

test('hover and definition: the column of the object behind a variable, else its place in the text', () => {
  const lt = 'lt = SELECT id, name, 1 + 1 AS total FROM customers; ';
  assert.match(hover(`${lt} et = SELECT na|me FROM :lt;`), /NAME NVARCHAR\(10\)[\s\S]*Column of CUSTOMERS/);
  assert.equal(definition(`${lt} et = SELECT l.na|me FROM :lt AS l;`), 'customers.hdbtable: name');
  assert.equal(definition(`${lt} et = SELECT tot|al FROM :lt;`), 'here: total');
  assert.equal(hover(`${lt} et = SELECT tot|al FROM :lt;`), '```hanasql\nTOTAL INTEGER\n```\n\n_Column of `:lt`_');
  assert.match(hover('DECLARE v INT; v = :it_own.|n[1];'), /N INT[\s\S]*Column of `:it_own`/);
  assert.equal(definition('DECLARE v INT; v = :it_own.|n[1];'), 'here: n');
  assert.equal(definition('it_own.|s[1] = 1;'), 'here: s');
  assert.equal(hover('DECLARE v INT; v = :it_own.|q[1];'), '');
});

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

function findings(body: string, rule: string, schemaIndex: SchemaIndex | undefined = INDEX): string[] {
  const text = procedure(body);
  return analyzeDocument({ languageId: 'hdbprocedure', text, options: { schemaIndex, schemaIndexFile: 'p.hdbprocedure' } })
    .filter((d) => d.ruleId === rule)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}
const shown = (found: string[]): string[] => found.map((f) => f.slice(0, f.indexOf(': ')));

test('HANA-LINT-411: a cell and a query column of a derived variable have a type', () => {
  const declare = 'DECLARE ts TIMESTAMP; lt = SELECT id, seen FROM customers; ';
  assert.deepEqual(shown(findings(`${declare} ts = ADD_NANO100(:lt.seen[1], 1);`, 'HANA-LINT-411')), [':lt.seen[1]']);
  assert.deepEqual(shown(findings(`${declare} SELECT ADD_NANO100(seen, 1) INTO ts FROM :lt;`, 'HANA-LINT-411')), ['seen']);
  assert.deepEqual(shown(findings(`${declare} SELECT ADD_NANO100(l.seen, 1) INTO ts FROM :lt AS l, customers AS c;`, 'HANA-LINT-411')), ['l.seen']);
  assert.deepEqual(findings(`${declare} ts = ADD_NANO100(:lt.id[1], 1); lt = SELECT name AS id, seen FROM customers;`, 'HANA-LINT-411'), []);
  // Without the index a declared column still has its type.
  const own = 'DECLARE ts TIMESTAMP; DECLARE lt TABLE (t TIME); la = SELECT t FROM :lt; SELECT ADD_NANO100(t, 1) INTO ts FROM :la;';
  const text = procedure(own);
  const found = analyzeDocument({ languageId: 'hdbprocedure', text, options: {} }).filter((d) => d.ruleId === 'HANA-LINT-411');
  assert.deepEqual(found.map((d) => text.slice(d.start, d.end)), ['t']);
});

test('HANA-LINT-412 and 408: inserts into a derived variable', () => {
  const lt = 'lt = SELECT id, name FROM customers; ';
  assert.deepEqual(findings(`${lt} INSERT INTO :lt VALUES (1);`, 'HANA-LINT-412'), [
    "(1): Table variable 'lt' has 2 columns, and this insert gives 1 value.",
  ]);
  assert.deepEqual(shown(findings(`${lt} INSERT INTO :lt (id, nme) VALUES (1, 'a');`, 'HANA-LINT-412')), ['nme']);
  assert.deepEqual(shown(findings(`${lt} :lt.INSERT((1, 'longer than ten'));`, 'HANA-LINT-408')), ["'longer than ten'"]);
  for (const body of [
    `${lt} INSERT INTO :lt VALUES (1, 'a');`,
    // A source, a name or a binding that is not certain.
    'lt = SELECT c.id, m.* FROM customers AS c, missing AS m; INSERT INTO :lt VALUES (1);',
    'lt = SELECT id + 1 FROM customers; INSERT INTO :lt VALUES (1, 2);',
    `${lt} IF 1 = 1 THEN lt = SELECT id FROM customers; END IF; INSERT INTO :lt VALUES (1);`,
  ]) {
    assert.deepEqual(findings(body, 'HANA-LINT-412'), [], body);
  }
});
