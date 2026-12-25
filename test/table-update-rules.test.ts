/**
 * `HANA-LINT-412` and `HANA-LINT-408` / `409` for the values that `UPDATE` and `MERGE INTO` write
 * (`docs/specs/diagnostics/type-rules.md` §13.5), and the aggregate functions of `HANA-LINT-420` in `UPDATE ... SET`
 * (§21.2). `INSERT`, `UPSERT` and `REPLACE` are in `test/table-insert-rules.test.ts`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'parcels.hdbtable': 'COLUMN TABLE "app::parcels" (id INTEGER, zone NVARCHAR(2), weight TINYINT, due DATE, PRIMARY KEY (id))',
  'arrivals.hdbtable': 'COLUMN TABLE arrivals (id INTEGER, zone NVARCHAR(20), due DATE)',
  // the name of an alias in the statements below
  'p.hdbtable': 'COLUMN TABLE p (id INTEGER, zone NVARCHAR(9))',
  'app/classic.hdbtable': 'table.schemaName = "SHOP";\ntable.tableType = COLUMNSTORE;\ntable.columns = [\n  {name = "ID"; sqlType = INTEGER;},\n  {name = "CODE"; sqlType = VARCHAR; length = 2;}\n];',
  'log.hdbtable': 'COLUMN TABLE log (id BIGINT GENERATED ALWAYS AS IDENTITY, note NVARCHAR(5))',
  'hides.hdbtable': 'COLUMN TABLE hides (a INTEGER, b INTEGER HIDDEN)',
  'flex.hdbtable': 'COLUMN TABLE flex (a TINYINT) WITH SCHEMA FLEXIBILITY',
  'm.hdbcds': 'namespace app; entity Item { key id : Integer; label : String(3); };',
  'v.hdbview': 'VIEW names AS SELECT id, zone FROM "app::parcels"',
  's.hdbsynonym': '{ "app::syn": { "target": { "object": "app::parcels" } } }',
  'a/twice.hdbtable': 'COLUMN TABLE twice (a TINYINT)',
  'b/twice.hdbtable': 'COLUMN TABLE twice (a TINYINT, b INTEGER)',
})) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}
const INDEXED: Partial<AnalyzerOptions> = { schemaIndex: INDEX, schemaIndexFile: 'me.hdbprocedure' };

/** `<rule> <span>: <message>` in text order; a warning has a `?` before it. */
function findings(text: string, options: Partial<AnalyzerOptions> = INDEXED): string[] {
  return analyzeDocument({ languageId: 'hanasql', text, options })
    .filter((d) => /^HANA-LINT-4/.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.severity === 'warning' ? '?' : ''}${d.ruleId.slice(-3)} ${text.slice(d.start, d.end)}: ${d.message}`);
}

/** The same without the messages. */
const spans = (text: string, options?: Partial<AnalyzerOptions>): string[] => findings(text, options).map((f) => f.slice(0, f.indexOf(': ')));

const silent = (texts: readonly string[], options?: Partial<AnalyzerOptions>): void => {
  for (const text of texts) assert.deepEqual(findings(text, options), [], text);
};

const MERGE = 'MERGE INTO "app::parcels" AS p USING arrivals AS a ON p.id = a.id';

test('HANA-LINT-408 / 412: the values of UPDATE', () => {
  assert.deepEqual(findings("UPDATE \"app::parcels\" SET zone = 'north' WHERE id = 1;"), ["408 'north': 'north' has 5 characters, and NVARCHAR(2) holds 2."]);
  assert.deepEqual(findings("UPDATE \"app::parcels\" AS p SET p.weight = 'heavy', id = id + 1, due = CURRENT_TIME;"), [
    "408 'heavy': 'heavy' is no number and cannot become TINYINT.",
    '412 CURRENT_TIME: Cannot set column due of "app::parcels" to a TIME value: it is declared as DATE. SAP HANA does not convert TIME to DATE.',
  ]);
  assert.deepEqual(spans('UPDATE TOP 5 "app::parcels" PARTITION (1) SET weight = 300;'), ['408 300']);
  assert.deepEqual(spans("UPDATE \"app::parcels\" SET \"ZONE\" = 'abc' WITH HINT (NO_CS_JOIN);"), ["408 'abc'"]);
  assert.deepEqual(spans("UPDATE SHOP.\"app::classic\" SET code = 'abc', id = 'x';"), ["408 'abc'", "408 'x'"]);
  assert.deepEqual(spans("UPDATE \"app::Item\" SET \"label\" = 'bolts';"), ["408 'bolts'"]);
  assert.deepEqual(spans("UPDATE \"app::syn\" SET zone = 'abc';"), ["408 'abc'"]);
  assert.deepEqual(spans("UPDATE names SET zone = 'abc';"), ["408 'abc'"]);
  // HANA-LINT-409 is off by default
  silent(["UPDATE \"app::parcels\" SET weight = '1';"]);
  assert.deepEqual(spans("UPDATE \"app::parcels\" SET weight = '1';", { ...INDEXED, rules: { 'HANA-LINT-409': 'hint' } }), ["409 '1'"]);
  silent([
    "UPDATE \"app::parcels\" SET zone = 'N', weight = 255, due = '2024-01-31' WHERE zone = 'north';",
    'UPDATE "app::parcels" SET zone = ?, due = CURRENT_DATE, weight = NULL;',
    "UPDATE \"app::parcels\" SET (zone, weight) = (SELECT 'north', 300 FROM DUMMY);",
    "UPDATE \"app::parcels\" SET zone = (SELECT 'north' FROM DUMMY);",
    "UPDATE \"app::parcels\" SET zone = SUBSTRING('north', 1, 2);",
    // a client replaces the placeholder in the string
    "UPDATE \"app::parcels\" SET zone = '&zone', weight = '${weight}';",
    // the types of columns are not compared
    'UPDATE "app::parcels" SET due = zone;',
    // a missing comma, a value without an end
    "UPDATE \"app::parcels\" SET zone = 'north' weight = 1;",
    'UPDATE "app::parcels" SET zone =',
    'UPDATE "app::parcels" SET',
    // tables that are not certain
    'UPDATE flex SET a = 300;',
    'UPDATE twice SET a = 300;',
    'UPDATE missing SET a = 300;',
  ]);
  silent(["UPDATE \"app::parcels\" SET zone = 'north';"], {});
  // the column is HANA-LINT-415's
  assert.deepEqual(spans("UPDATE \"app::parcels\" SET zones = 'north';"), ['415 zones']);
});

test('HANA-LINT-412: a column set twice is a warning, with and without the index', () => {
  for (const options of [INDEXED, {}]) {
    assert.deepEqual(findings('UPDATE missing SET weight = 1, WEIGHT = 2 WHERE id = 1;', options), ['?412 WEIGHT: Column WEIGHT is set twice in this SET clause: only one of the values can count.']);
    assert.deepEqual(spans('UPDATE missing m SET m.a = 1, b = 1, "A" = 2, a = 3;', options), ['?412 "A"', '?412 a']);
    assert.deepEqual(spans('UPDATE missing SET a = x.b, a = 2 FROM missing, x;', options), ['?412 a']);
    assert.deepEqual(spans('MERGE INTO missing m USING x ON m.id = x.id WHEN MATCHED THEN UPDATE SET m.a = 1, a = 2;', options), ['?412 a']);
    silent(
      [
        'UPDATE missing SET a = 1, "a" = 2;',
        'UPDATE missing SET other.a = 1, a = 2;',
        'UPDATE missing SET a = 1; UPDATE missing SET a = 2;',
        // two branches
        'MERGE INTO missing m USING x ON m.id = x.id WHEN MATCHED AND x.b > 1 THEN UPDATE SET m.a = 1 WHEN MATCHED THEN UPDATE SET m.a = 2;',
      ],
      options
    );
  }
  assert.deepEqual(spans('UPDATE "app::parcels" SET weight = 1, weight = 300;'), ['?412 weight', '408 300']);
});

test('HANA-LINT-408 / 412: UPDATE ... FROM, when the changed table is certain', () => {
  const [wrong, from] = ["zone = 'north'", 'arrivals AS a WHERE a.id = 1;'];
  assert.deepEqual(spans(`UPDATE "app::parcels" SET ${wrong}, due = a.due FROM "app::parcels", ${from}`), ["408 'north'"]);
  assert.deepEqual(spans(`UPDATE "app::parcels" SET x.${wrong} FROM "app::parcels" AS x, ${from}`), ["408 'north'"]);
  assert.deepEqual(spans(`UPDATE "app::parcels" x SET x.${wrong} FROM "app::parcels" x, ${from}`), ["408 'north'"]);
  assert.deepEqual(spans(`UPDATE "app::parcels" FROM "app::parcels", arrivals AS a SET ${wrong} WHERE a.id = 1;`), ["408 'north'"]);
  // `p` is the alias, not the table P, whose column takes nine characters
  assert.deepEqual(findings(`UPDATE p SET p.${wrong}, due = CURRENT_TIME FROM "app::parcels" AS p, ${from}`), [
    "408 'north': 'north' has 5 characters, and NVARCHAR(2) holds 2.",
    '412 CURRENT_TIME: Cannot set column due of "app::parcels" to a TIME value: it is declared as DATE. SAP HANA does not convert TIME to DATE.',
  ]);
  silent([
    `UPDATE p SET p.${wrong} FROM p, ${from}`,
    `UPDATE "app::parcels" SET a.${wrong} FROM "app::parcels", ${from}`,
    // the alias of a subquery, of a table function
    `UPDATE p SET ${wrong} FROM (SELECT * FROM "app::parcels") AS p;`,
    `UPDATE p SET ${wrong} FROM f(1) AS p;`,
    // names are not checked
    'UPDATE "app::parcels" SET nope = a.nope FROM "app::parcels", arrivals AS a;',
  ]);
  // the alias of two items, which HANA-LINT-418 reports
  assert.deepEqual(spans(`UPDATE p SET ${wrong} FROM "app::parcels" AS p, arrivals AS p;`), ['418 p']);
});

test('HANA-LINT-408 / 412: the branches of MERGE INTO', () => {
  assert.deepEqual(findings(`${MERGE} WHEN MATCHED THEN UPDATE SET p.zone = 'north', weight = a.id, due = CURRENT_TIME WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (a.id);`), [
    "408 'north': 'north' has 5 characters, and NVARCHAR(2) holds 2.",
    '412 CURRENT_TIME: Cannot set column due of "app::parcels" to a TIME value: it is declared as DATE. SAP HANA does not convert TIME to DATE.',
    '412 (a.id): The column list names 2 columns, and this insert gives 1 value.',
  ]);
  assert.deepEqual(findings(`${MERGE} WHEN NOT MATCHED AND a.id > 1 THEN INSERT (id, id) VALUES (a.id, 1);`), ['412 id: Column id is named twice in this insert into "app::parcels".']);
  assert.deepEqual(findings(`${MERGE} WHEN NOT MATCHED THEN INSERT (p.due, p.weight) VALUES (CURRENT_TIME, 300);`), [
    '412 CURRENT_TIME: Cannot insert a TIME value into column due of "app::parcels", which is declared as DATE: SAP HANA does not convert TIME to DATE.',
    '408 300: 300 is outside the range of TINYINT (0 to 255).',
  ]);
  // without a column list
  assert.deepEqual(findings(`${MERGE} WHEN NOT MATCHED THEN INSERT VALUES (a.id, a.zone);`), ['412 (a.id, a.zone): "app::parcels" has 4 columns, and this insert gives 2 values.']);
  assert.deepEqual(findings(`${MERGE} WHEN NOT MATCHED THEN INSERT VALUES (a.id, a.zone, 1, a.due, 5);`), ['412 5: "app::parcels" has 4 columns, and this insert gives 5 values.']);
  assert.deepEqual(spans(`${MERGE} WHEN NOT MATCHED THEN INSERT VALUES (a.id, 'north', 1, a.due);`), ["408 'north'"]);
  assert.deepEqual(findings('MERGE INTO log USING arrivals AS a ON log.id = a.id WHEN NOT MATCHED THEN INSERT VALUES (1, 2, 3);'), ['412 3: LOG has 2 columns, 1 of them generated, and this insert gives 3 values.']);
  // the column list decides alone
  assert.deepEqual(spans('MERGE INTO missing m USING x ON m.id = x.id WHEN NOT MATCHED THEN INSERT (a, b) VALUES (1, 2, 3);', {}), ['412 3']);
  assert.deepEqual(spans('MERGE INTO "app::Item" i USING arrivals a ON i."id" = a.id WHEN NOT MATCHED THEN INSERT ("label", "id") VALUES (\'bolts\', a.id);'), ["408 'bolts'"]);
  // a column that the table does not have
  assert.deepEqual(spans(`${MERGE} WHEN NOT MATCHED THEN INSERT (id, nope) VALUES (1);`), ['415 nope']);
  silent([
    `${MERGE} WHEN MATCHED THEN UPDATE SET p.zone = a.zone, p.due = a.due WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (a.id, 'N');`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT VALUES (a.id, a.zone, NULL, a.due);`,
    `${MERGE} WHEN MATCHED THEN DELETE WHEN NOT MATCHED THEN INSERT VALUES (a.id, NULL, 1, CURRENT_DATE)`,
    'MERGE INTO "app::Item" i USING arrivals a ON i."id" = a.id WHEN NOT MATCHED THEN INSERT VALUES (1);',
    'MERGE INTO hides USING arrivals AS a ON hides.a = a.id WHEN NOT MATCHED THEN INSERT VALUES (1);',
    'MERGE INTO log USING arrivals AS a ON log.id = a.id WHEN NOT MATCHED THEN INSERT VALUES (a.zone);',
    'MERGE INTO missing USING arrivals AS a ON missing.id = a.id WHEN NOT MATCHED THEN INSERT VALUES (1);',
    'MERGE INTO twice USING arrivals AS a ON twice.a = a.id WHEN NOT MATCHED THEN INSERT VALUES (300, 1, 2);',
    // unfinished statements, placeholders, a missing comma
    `${MERGE} WHEN NOT MATCHED THEN INSERT`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT (id, zone)`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT (id, zone) VALUES`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (a.id,);`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (&row);`,
    `${MERGE} WHEN NOT MATCHED THEN INSERT (id, zone) VALUES (a.id a.zone);`,
  ]);
});

test('HANA-LINT-408 / 412: tables of the script, with and without the index', () => {
  const create = 'CREATE COLUMN TABLE bins (id INTEGER, label NVARCHAR(2));\n';
  for (const options of [INDEXED, {}]) {
    assert.deepEqual(spans(`${create}UPDATE bins SET label = 'abc';`, options), ["408 'abc'"]);
    assert.deepEqual(spans(`${create}UPDATE b SET label = 'abc' FROM bins AS b;`, options), ["408 'abc'"]);
    assert.deepEqual(spans(`${create}MERGE INTO bins USING x ON bins.id = x.id WHEN MATCHED THEN UPDATE SET label = 'abc' WHEN NOT MATCHED THEN INSERT VALUES (x.id);`, options), ["408 'abc'", '412 (x.id)']);
    silent([`${create}ALTER TABLE bins ALTER (label NVARCHAR(5));\nUPDATE bins SET label = 'abc';`, `${create}DROP TABLE bins;\nUPDATE bins SET label = 'abc';`], options);
  }
});

test('HANA-LINT-408 / 412: routines, variables and table variables', () => {
  const body = (statements: string): string => `DO BEGIN\n  DECLARE lv_at TIME;\n  DECLARE due TIME;\n  DECLARE lt TABLE (a NVARCHAR(2), b DATE);\n  ${statements}\nEND;`;
  assert.deepEqual(spans(body('UPDATE "app::parcels" SET due = :lv_at;')), ['412 :lv_at']);
  assert.deepEqual(spans(body(`${MERGE} WHEN NOT MATCHED THEN INSERT (id, due) VALUES (a.id, :lv_at);`)), ['412 :lv_at']);
  assert.deepEqual(findings(body("UPDATE :lt SET a = 'abc', b = :lv_at;")), [
    "408 'abc': 'abc' has 3 characters, and NVARCHAR(2) holds 2.",
    "412 :lv_at: Cannot set column b of 'lt' to a TIME value: it is declared as DATE. SAP HANA does not convert TIME to DATE.",
  ]);
  // a bare name may be the column of that name, not the variable
  silent([body('UPDATE "app::parcels" SET due = due;'), body('UPDATE "app::parcels" SET due = a.due FROM "app::parcels", arrivals AS a;')]);
  assert.deepEqual(spans(body("UPDATE :lt_other SET a = 'abc';")), ['405 lt_other']);
  const conditional = "PROCEDURE p AS\nBEGIN\n##IF x\n  UPDATE \"app::parcels\" SET zone = 'north', zone = SUM(weight);\n##ENDIF\nEND";
  assert.deepEqual(analyzeDocument({ languageId: 'hdbprocedure', text: conditional, options: INDEXED }).filter((d) => /^HANA-LINT-4(?:08|12|20)$/.test(d.ruleId)), []);
});

test('HANA-LINT-420: an aggregate function in a value of UPDATE ... SET', () => {
  for (const options of [INDEXED, {}]) {
    assert.deepEqual(findings('UPDATE missing SET total = SUM(amount) WHERE id = 1;', options), ["420 SUM: 'SUM' cannot stand in SET, which computes a value for each row. Compute the value in a subquery."]);
    assert.deepEqual(spans('UPDATE missing SET a = 1 + MAX(b), c = COUNT(*);', options), ['420 MAX', '420 COUNT']);
    assert.deepEqual(spans('UPDATE t SET total = SUM(o.amount) FROM missing AS t, orders AS o WHERE o.t_id = t.id;', options), ['420 SUM']);
    silent(
      [
        'UPDATE missing SET total = (SELECT SUM(o.amount) FROM orders AS o WHERE o.t_id = missing.id);',
        'UPDATE missing SET rank = SUM(amount) OVER (ORDER BY id);',
        'UPDATE missing SET total = GREATEST(a, b);',
        // no source covers MERGE INTO
        'MERGE INTO missing m USING x ON m.id = x.id WHEN MATCHED THEN UPDATE SET m.a = SUM(x.b) WHEN NOT MATCHED THEN INSERT (a) VALUES (MAX(x.b));',
      ],
      options
    );
  }
});
