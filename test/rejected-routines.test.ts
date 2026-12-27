/**
 * SQLScript routines that SAP HANA rejects when it creates them: defaults of output parameters and constant tables
 * without rows (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-028`), the tables of parallel blocks and of triggers
 * (`HANA-SYN-029`), and reads of undeclared names (`docs/specs/diagnostics/type-rules.md` `HANA-LINT-405`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';

const findings = (rule: string, text: string, languageId: string): AnalyzerDiagnostic[] =>
  analyzeDocument({ languageId, text, options: {} })
    .filter((d) => d.ruleId === rule)
    .sort((a, b) => a.start - b.start);

type Cases = readonly (readonly [string, readonly string[]])[];
/** Checks the marked texts of the findings of `rule`, all errors. */
const checker =
  (rule: string, wrap: (statements: string) => string = (s) => s, languageId = 'hanasql') =>
  (cases: Cases): void => {
    for (const [statements, expected] of cases) {
      const text = wrap(statements);
      const found = findings(rule, text, languageId);
      assert.deepEqual(found.map((d) => text.slice(d.start, d.end)), expected, text);
      assert.ok(found.every((d) => d.severity === 'error'), text);
    }
  };
const silent = (cases: readonly string[]): Cases => cases.map((text) => [text, []] as const);
const message = (rule: string, text: string): string[] => findings(rule, text, 'hanasql').map((d) => d.message);

const routine = (statements: string): string => `CREATE PROCEDURE p_x (IN iv_n INT, OUT ev_n INT) AS BEGIN\n${statements}\nEND;`;
const parallel = (statements: string): string => routine(`BEGIN PARALLEL EXECUTION\n${statements}\nEND;`);
const trigger = (statements: string): string =>
  `CREATE TRIGGER trg_x BEFORE UPDATE ON orders REFERENCING NEW ROW mynew FOR EACH ROW BEGIN\n${statements}\nEND;`;

test('HANA-SYN-028: a default value of an OUT or INOUT parameter', () => {
  const check = checker('HANA-SYN-028');
  check([
    ['CREATE PROCEDURE p (OUT ev_n INT DEFAULT 1) AS BEGIN ev_n = 2; END;', ['DEFAULT']],
    ['CREATE PROCEDURE p (IN a INT DEFAULT 1, INOUT b NVARCHAR(10) DEFAULT \'x\') AS BEGIN b = \'y\'; END;', ['DEFAULT']],
    ['CREATE PROCEDURE p (INOUT it TABLE (id INT) DEFAULT EMPTY) AS BEGIN it = SELECT 1 AS id FROM DUMMY; END;', ['DEFAULT']],
    ['CREATE PROCEDURE p (OUT et TABLE (id INT) DEFAULT t_ids) AS BEGIN et = SELECT 1 AS id FROM DUMMY; END;', ['DEFAULT']],
    ['CREATE PROCEDURE p (OUT ev_n INT DEFAULT 1) AS HEADER ONLY;', ['DEFAULT']],
  ]);
  check(
    silent([
      'CREATE PROCEDURE p (OUT et TABLE (id INT) DEFAULT EMPTY) AS BEGIN et = SELECT 1 AS id FROM DUMMY; END;',
      'CREATE PROCEDURE p (a INT DEFAULT 1, IN b TABLE (id INT) DEFAULT EMPTY) AS BEGIN SELECT * FROM :b; END;',
      'CREATE PROCEDURE p (OUT ev_n INT) AS BEGIN ev_n = 2; END;',
      'CREATE PROCEDURE p (INOUT code VARCHAR(2) DEFAULT \'\') READS SQL DATA AS BUILTIN',
    ])
  );
  checker('HANA-SYN-028', undefined, 'hdblibrary')([
    ['LIBRARY "lib" LANGUAGE SQLSCRIPT AS BEGIN PUBLIC PROCEDURE p (OUT ev_n INT DEFAULT 1) AS BEGIN ev_n = 2; END; END;', ['DEFAULT']],
  ]);
  // a function reports the mode only
  assert.deepEqual(message('HANA-SYN-028', 'CREATE FUNCTION f (OUT a INT DEFAULT 1) RETURNS r INT AS BEGIN r = 1; END;').length, 1);
  assert.deepEqual(message('HANA-SYN-028', 'CREATE PROCEDURE p (OUT ev_n INT DEFAULT 1) AS BEGIN ev_n = 2; END;'), [
    "OUT parameter 'ev_n' cannot have a default value: only IN parameters can.",
  ]);
});

test('HANA-SYN-028: a constant table variable without a value', () => {
  const check = checker('HANA-SYN-028', routine);
  check([
    ['DECLARE lt CONSTANT TABLE (id INT);', ['lt']],
    ['DECLARE a, "b" CONSTANT TABLE (id INT, name NVARCHAR(10));', ['a', '"b"']],
    ['DECLARE lt CONSTANT TABLE LIKE orders;', ['lt']],
    ['DECLARE lt CONSTANT tt_orders;', ['lt']],
    ['DECLARE lt CONSTANT "app.db::TT_ORDERS";', ['lt']],
    ['IF :iv_n > 1 THEN DECLARE lt CONSTANT s.tt_orders; END IF;', ['lt']],
  ]);
  check(
    silent([
      'DECLARE lt CONSTANT TABLE (id INT) = SELECT 1 AS id FROM DUMMY;',
      'DECLARE lt CONSTANT TABLE (id INT) DEFAULT UNNEST(ARRAY(1, 2)) AS (id);',
      'DECLARE lt CONSTANT tt_orders := SELECT * FROM orders;',
      'DECLARE lt TABLE (id INT);',
      'DECLARE lv CONSTANT INT;',
      'DECLARE lv CONSTANT INTEGR;',
      'DECLARE lv CONSTANT NVARCHAR(10);',
    ])
  );
  checker('HANA-SYN-028')([['CREATE PROCEDURE p AS lt CONSTANT TABLE (id INT); BEGIN SELECT * FROM :lt; END;', ['lt']]]);
});

test('HANA-SYN-029: two statements of a parallel block change one table', () => {
  const check = checker('HANA-SYN-029', parallel);
  check([
    ['INSERT INTO stock VALUES (1);\nINSERT INTO stock VALUES (2);', ['stock']],
    ['UPDATE stock SET n = 1;\nDELETE FROM "STOCK" WHERE n = 2;', ['"STOCK"']],
    ['UPSERT s.stock VALUES (1) WITH PRIMARY KEY;\nREPLACE s.stock VALUES (2) WITH PRIMARY KEY;', ['s.stock']],
    ['UPDATE x SET n = 1 FROM stock AS x;\nMERGE INTO stock USING moves AS m ON stock.id = m.id WHEN MATCHED THEN UPDATE SET n = 1;', ['stock']],
    ['SELECT id FROM orders INTO stock;\nSELECT id FROM returns INTO stock;', ['stock']],
    ['BEGIN INSERT INTO moves VALUES (1); INSERT INTO stock VALUES (1); END;\nINSERT INTO stock VALUES (2);', ['stock']],
    ['INSERT INTO stock VALUES (1);\nINSERT INTO stock VALUES (2);\nINSERT INTO stock VALUES (3);', ['stock', 'stock']],
  ]);
  check(
    silent([
      'INSERT INTO stock VALUES (1);\nINSERT INTO moves VALUES (2);',
      'INSERT INTO stock VALUES (1);\nINSERT INTO s.stock VALUES (2);',
      'BEGIN INSERT INTO stock VALUES (1); INSERT INTO stock VALUES (2); END;\nINSERT INTO moves VALUES (1);',
      'IF :iv_n = 1 THEN INSERT INTO stock VALUES (1); END IF;\nINSERT INTO stock VALUES (2);',
      'FOR i IN 1 .. 3 DO IF :i = 1 THEN INSERT INTO stock VALUES (1); END IF; END FOR;\nINSERT INTO stock VALUES (2);',
      'SELECT COUNT(*) INTO ev_n FROM orders;\nSELECT COUNT(*) INTO ev_n FROM returns;',
      'SELECT COUNT(*) FROM orders INTO ev_n;\nSELECT COUNT(*) FROM returns INTO ev_n;',
      'CALL p_load(1);\nINSERT INTO stock VALUES (1);',
    ])
  );
  checker('HANA-SYN-029')([
    ['DO BEGIN PARALLEL EXECUTION INSERT INTO t VALUES (1); INSERT INTO t VALUES (2); END;', ['t']],
    ...silent([
      'CREATE PROCEDURE p AS BEGIN INSERT INTO t VALUES (1); INSERT INTO t VALUES (2); END;',
      'CREATE PROCEDURE p AS BEGIN SEQUENTIAL EXECUTION INSERT INTO t VALUES (1); INSERT INTO t VALUES (2); END;',
      'CREATE PROCEDURE p AS lv INT; BEGIN PARALLEL EXECUTION SELECT a FROM t INTO lv; SELECT b FROM u INTO lv; END;',
    ]),
  ]);
});

test('HANA-SYN-029: a statement of a parallel block reads a table that another one changes', () => {
  const check = checker('HANA-SYN-029', parallel);
  check([
    ['INSERT INTO stock VALUES (1);\nlt = SELECT * FROM stock;', ['stock']],
    ['lt = SELECT * FROM stock;\nINSERT INTO stock VALUES (1);', ['stock']],
    ['UPDATE stock SET n = 1;\nINSERT INTO moves SELECT s.id FROM orders AS o INNER JOIN stock AS s ON s.id = o.id;', ['stock']],
    ['UPDATE stock SET n = 1;\nDELETE FROM moves WHERE id IN (SELECT id FROM stock);', ['stock']],
    ['UPDATE stock SET n = 1;\nMERGE INTO moves USING stock ON moves.id = stock.id WHEN MATCHED THEN UPDATE SET n = 1;', ['stock']],
    ['DELETE FROM stock;\nSELECT * FROM (moves CROSS JOIN stock);', ['stock']],
    ['INSERT INTO stock SELECT * FROM moves;\nINSERT INTO moves SELECT * FROM stock;', ['moves', 'stock']],
    // only the change is reported for a statement that also reads
    ['UPDATE stock SET n = 1;\nINSERT INTO stock SELECT * FROM stock;', ['stock']],
  ]);
  check(
    silent([
      'lt = SELECT * FROM stock;\nlt2 = SELECT * FROM stock;',
      'INSERT INTO stock SELECT id FROM stock;\nINSERT INTO moves VALUES (1);',
      'INSERT INTO stock VALUES (1);\nlt = SELECT * FROM s.stock;',
      'INSERT INTO stock VALUES (1);\nlt = WITH stock AS (SELECT * FROM moves) SELECT * FROM stock;',
      'INSERT INTO stock VALUES (1);\nlt = SELECT * FROM stock(1);',
      'INSERT INTO stock VALUES (1);\nlt = SELECT EXTRACT(YEAR FROM stock) AS y FROM moves;',
      '##IF 1 = 1\nINSERT INTO stock VALUES (1);\n##ELSE\nINSERT INTO stock VALUES (2);\n##ENDIF',
    ])
  );
  assert.deepEqual(message('HANA-SYN-029', parallel('UPDATE stock SET n = 1;\nUPDATE stock SET n = 2;\nSELECT * FROM stock;')), [
    "Another statement of this 'BEGIN PARALLEL EXECUTION' block changes 'stock' too: only one of them may change a table.",
    "Another statement of this 'BEGIN PARALLEL EXECUTION' block changes 'stock', so this statement cannot read it.",
  ]);
  // a function does not allow the block: that is the finding
  checker('HANA-SYN-029')([
    ['CREATE FUNCTION f () RETURNS TABLE (id INT) AS BEGIN BEGIN PARALLEL EXECUTION a = SELECT * FROM t; END; RETURN :a; END;', ['PARALLEL']],
  ]);
});

test('HANA-SYN-029: a trigger changes its subject table', () => {
  const check = checker('HANA-SYN-029', trigger);
  check([
    ['UPDATE orders SET n = 1;', ['orders']],
    ['UPDATE "ORDERS" AS o SET n = 1;', ['"ORDERS"']],
    ['UPDATE o SET n = 1 FROM orders AS o;', ['o']],
    ['INSERT INTO orders VALUES (1);', ['orders']],
    ['DELETE FROM orders WHERE id = :mynew.id;', ['orders']],
    ['UPSERT orders VALUES (1) WITH PRIMARY KEY;', ['orders']],
    ['REPLACE orders VALUES (1) WITH PRIMARY KEY;', ['orders']],
    ['MERGE INTO orders USING moves ON orders.id = moves.id WHEN MATCHED THEN UPDATE SET n = 1;', ['orders']],
    ['IF :mynew.id > 1 THEN DELETE FROM orders; END IF;', ['orders']],
  ]);
  check(
    silent([
      'mynew.n = 1;',
      'INSERT INTO order_log VALUES (:mynew.id);',
      'INSERT INTO order_log SELECT COUNT(*) FROM orders;',
      'UPDATE s.orders SET n = 1;',
    ])
  );
  checker('HANA-SYN-029')([
    ['CREATE TRIGGER t AFTER INSERT ON s.orders BEGIN DELETE FROM s.orders; DELETE FROM orders; END;', ['s.orders']],
    ...silent([
      'CREATE TRIGGER t INSTEAD OF INSERT ON v_orders REFERENCING NEW ROW r FOR EACH ROW BEGIN INSERT INTO v_orders VALUES (:r.id); END;',
      'CREATE PROCEDURE p AS BEGIN UPDATE orders SET n = 1; END;',
    ]),
  ]);
  assert.deepEqual(message('HANA-SYN-029', trigger('UPDATE orders SET n = 1;')), [
    "'UPDATE' changes 'orders', the table of this trigger: a trigger cannot change its own table.",
  ]);
});

test('HANA-LINT-405: a read of an undeclared name with a colon', () => {
  const check = checker('HANA-LINT-405', routine);
  check([
    ['ev_n = :lv_a;', ['lv_a']],
    ['ev_n = :"lv_A" + 1;', ['"lv_A"']],
    ['IF :lv_a > 1 THEN ev_n = 1; ELSEIF :lv_b = 2 THEN ev_n = 2; END IF;', ['lv_a', 'lv_b']],
    ['WHILE :lv_a < 3 DO ev_n = 1; END WHILE;', ['lv_a']],
    ['SELECT COUNT(*) INTO ev_n FROM orders WHERE id = :lv_a;', ['lv_a']],
    ['lt = SELECT * FROM :lt_in WHERE id = :iv_n;', ['lt_in']],
    ['INSERT INTO orders VALUES (:lr.id, :la[1]);', ['lr', 'la']],
    ['INSERT INTO :lt VALUES (1);', ['lt']],
    [':lt.DELETE(1);', ['lt']],
    ['CALL p_load(:lv_a + 1, ev_n);', ['lv_a']],
    ['EXEC \'SELECT 1 FROM DUMMY WHERE 1 = ?\' USING :lv_a;', ['lv_a']],
    ['BEGIN DECLARE lv_a INT = 1; END;\nev_n = :lv_a;', ['lv_a']],
    ['DECLARE lv_a INT = :lv_b;\nev_n = :lv_a;', ['lv_b']],
    ['DECLARE CURSOR c FOR SELECT id FROM orders WHERE id = :lv_a;', ['lv_a']],
    ['ev_n = :lv_a; ev_n = :lv_a;', ['lv_a', 'lv_a']],
    // columns, not writes
    ['UPDATE orders SET\n  n = :n,\n  m = :m\nWHERE\n  id = :id;', ['n', 'm', 'id']],
  ]);
  check(
    silent([
      'ev_n = :iv_n;',
      'DECLARE a, b INT = 1;\nev_n = :a + :b;',
      'lt = SELECT * FROM orders;\nSELECT COUNT(*) INTO ev_n FROM :lt;',
      // a later statement declares the table variable, or the write is the finding
      'IF :iv_n = 1 THEN SELECT * FROM :lt; END IF;\nlt = SELECT * FROM orders;',
      'SELECT id FROM orders INTO lv_a;\nev_n = :lv_a;',
      '(lv_a, lv_b) = f(1);\nev_n = :lv_a + :lv_b;',
      'lt = f(1);\nSELECT * FROM :lt;',
      // an output table variable
      'CALL p_load(:lt_out);\nSELECT * FROM :lt_out;',
      'CALL p_load(et => :lt_out);\nSELECT * FROM :lt_out;',
      'CALL p_load(lt_out);\nSELECT * FROM :lt_out;',
      'DECLARE i INT;\nFOR i IN 1 .. 3 DO ev_n = :i; END FOR;\nev_n = :i;',
      // the `;` before it is missing
      'DECLARE lv_a INT = 1\nDECLARE lv_b INT;\nev_n = :lv_b;',
      'ev_n = 1\nlt = SELECT * FROM orders;\nSELECT * FROM :lt;',
      'lt = SELECT * FROM orders\nlt2 = SELECT * FROM :lt;\nSELECT * FROM :lt2;',
      'ev_n = ABS(1)\nCALL p_load(1, :lt, et => lt2);\nSELECT * FROM :lt, :lt2;',
      'ev_n = ABS(1)\ns.p_load(1, lt);\nSELECT * FROM :lt;',
      's.p_load(1, lt)\nSELECT * FROM :lt;',
      'DECLARE lv_a INT = 1\nEXEC \'SELECT ? FROM DUMMY\' USING :lv_a;',
      'DECLARE lv_a INT = 1\nDECLARE CURSOR c FOR SELECT id, title, n FROM orders;',
      'DECLARE i INT;\nev_n = 1\nFOR i IN 1 .. 3 DO ev_n = :i; END FOR;',
      'ev_n = "lib":f(1);',
      'ev_n = lib:c_max;',
      'EXEC \'SELECT :lv_a FROM DUMMY\';',
      'ev_n = ::ROWCOUNT;',
      '##IF 1 = 1\nDECLARE lv_a INT;\n##ENDIF\nev_n = :lv_a;',
    ])
  );
  // the declarations of these routines are not all known
  checker('HANA-LINT-405')(
    silent([
      'CREATE PROCEDURE p (IN INT) AS BEGIN SELECT :a FROM DUMMY; END;',
      'CREATE PROCEDURE p () AS BEGIN SELECT :a FROM DUMMY;',
      'SELECT :a FROM DUMMY;',
      'CREATE VIEW v (IN p INT) AS SELECT * FROM SQL FUNCTION RETURNS TABLE (id INT) BEGIN RETURN SELECT :p AS id FROM DUMMY; END AS t;',
    ])
  );
  checker('HANA-LINT-405')([
    ['CREATE PROCEDURE p () AS lv_a INT = 1; BEGIN SELECT :lv_a, :lv_b FROM DUMMY; END;', ['lv_b']],
    ['CREATE FUNCTION f (a INT) RETURNS r INT AS BEGIN r = :a + :b; END;', ['b']],
    ['DO (IN a INT => ?) BEGIN SELECT :a, :b FROM DUMMY; END;', ['b']],
    [trigger('mynew.n = :mynew.n + :myold.n;'), ['myold']],
  ]);
  checker('HANA-LINT-405', undefined, 'hdblibrary')([
    [
      'LIBRARY "lib" LANGUAGE SQLSCRIPT AS BEGIN PUBLIC VARIABLE v INT; PUBLIC PROCEDURE p (OUT a INT) AS BEGIN a = :v + :w; END; END;',
      ['w'],
    ],
  ]);
  assert.deepEqual(message('HANA-LINT-405', routine('ev_n = :lv_a;')), ["'lv_a' is not declared: declare it, or add a parameter, before using it."]);
});

test('HANA-LINT-405: a read of an undeclared name without a colon', () => {
  const check = checker('HANA-LINT-405', routine);
  check([
    ['ev_n = lv_a;', ['lv_a']],
    ['ev_n = lv_a + iv_n;', ['lv_a']],
    ['ev_n = (iv_n * (lv_a - 1));', ['lv_a']],
    ['ev_n = ABS(lv_a);', ['lv_a']],
    ['ev_n = GREATEST(iv_n, lv_a);', ['lv_a']],
    ['ev_n = CASE WHEN lv_a = 1 THEN lv_b ELSE 0 END;', ['lv_a', 'lv_b']],
    ['IF lv_a > 1 AND NOT lv_b = 2 THEN ev_n = 1; END IF;', ['lv_a', 'lv_b']],
    ['IF iv_n IN (1, lv_a) OR lv_b IS NULL THEN ev_n = 1; END IF;', ['lv_a', 'lv_b']],
    ['DECLARE i INT;\nFOR i IN 1 .. lv_a DO ev_n = i; END FOR;', ['lv_a']],
    ['WHILE iv_n < lv_a DO ev_n = 1; END WHILE;', ['lv_a']],
    ['DECLARE lv_a INT = lv_b;', ['lv_b']],
  ]);
  check(
    silent([
      'ev_n = iv_n + 1;',
      // columns
      'SELECT COUNT(*) INTO ev_n FROM orders WHERE id > lv_a;',
      'lt = SELECT lv_a FROM orders;',
      'IF EXISTS (SELECT lv_a FROM orders) THEN ev_n = 1; END IF;',
      'ev_n = (SELECT MAX(id) FROM orders WHERE id < lv_a);',
      // a table, or a word of the function
      'lt = lt_other;',
      'DECLARE lt tt_orders = lt_other;',
      'ev_n = RECORD_COUNT(orders);',
      'IF IS_EMPTY(orders) THEN ev_n = 1; END IF;',
      'ev_n = f_count(orders);',
      'ev_n = "app::f_count"(orders);',
      'ev_n = ROUND(iv_n, 2, ROUND_HALF_UP);',
      'ev_n = EXTRACT(YEAR FROM CURRENT_DATE);',
      'ev_n = ids.NEXTVAL;',
      'ev_n = s.f(1);',
      'ev_n = CURRENT_CONNECTION;',
      'CALL p_load(orders, ev_n);',
      'DECLARE la INT ARRAY = ARRAY(1, 2);\nev_n = CARDINALITY(la);',
      'DECLARE CURSOR c FOR SELECT id FROM orders;\nIF c::ISCLOSED THEN ev_n = 1; END IF;',
      // a missing THEN, a missing ;
      'IF iv_n = lv_a ev_n = 1; END IF;',
      'ev_n = 1 lv_a = 2;',
    ])
  );
  checker('HANA-LINT-405')(silent(['CREATE FUNCTION f () RETURNS TABLE (id INT) AS BEGIN RETURN lt_rows; END;']));
});
