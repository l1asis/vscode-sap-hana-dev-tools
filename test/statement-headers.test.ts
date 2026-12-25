/**
 * What the rules on SQLScript statements read as a statement (`docs/specs/diagnostics/performance-rules.md` §3
 * Statements): a rule finds the same in a statement after `THEN`, `ELSE`, `LOOP`, a block modifier or a handler header as
 * in one at the top of the body.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';

const HEAD = `PROCEDURE "app::p" (IN iv_name NVARCHAR(10), IN iv INTEGER, OUT ev INTEGER)
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS BEGIN
  DECLARE lt TABLE (a INTEGER);
  DECLARE CURSOR c FOR SELECT a FROM t;
`;
/** The findings in `statement`, the only text of the body that `around` does not add. */
function findings(around: (statement: string) => string, statement: string, rule?: string): string[] {
  const mark = '/*here*/';
  const body = around(mark + statement);
  const text = `${HEAD}${body}\nEND;`;
  const from = text.indexOf(mark) + mark.length;
  return analyzeDocument({ languageId: 'hdbprocedure', text })
    .filter((d) => d.start >= from && d.start < from + statement.length && (!rule || d.ruleId === rule))
    .map((d) => `${d.ruleId} ${statement.slice(d.start - from, d.end - from)}`)
    .sort();
}

/** A rule, and a statement that it reports. */
const STATEMENTS: readonly (readonly [string, string])[] = [
  ['HANA-SEC-001', "EXEC 'DELETE FROM ' || :iv_name;"],
  ['HANA-SEC-001', "EXECUTE IMMEDIATE 'DELETE FROM ' || :iv_name;"],
  ['HANA-PERF-003', 'ev = 0; FOR r AS c DO ev = r.a; END FOR;'],
  ['HANA-PERF-004', 'SELECT * FROM t;'],
  ['HANA-PERF-006', 'DROP TABLE x;'],
  ['HANA-PERF-007', 'SELECT COUNT(*) INTO ev FROM :lt;'],
  ['HANA-PERF-023', 'lt = SELECT x.a FROM t x, u y;'],
  ['HANA-LINT-009', 'lt = SELECT TOP 5 a FROM (SELECT a FROM t ORDER BY a);'],
];
const HEADERS: Readonly<Record<string, (s: string) => string>> = {
  THEN: (s) => `IF :iv = 1 THEN ${s} END IF;`,
  'THEN after a CASE condition': (s) => `IF CASE WHEN :iv = 1 THEN 1 ELSE 0 END = 1 THEN ${s} END IF;`,
  'THEN SEQUENTIAL EXECUTION': (s) => `IF :iv = 1 THEN SEQUENTIAL EXECUTION ${s} END IF;`,
  ELSE: (s) => `IF :iv = 1 THEN ev = 1; ELSE ${s} END IF;`,
  ELSEIF: (s) => `IF :iv = 1 THEN ev = 1; ELSEIF :iv = 2 THEN ${s} END IF;`,
  'a nested IF': (s) => `IF :iv > 1 THEN IF :iv = 2 THEN ${s} END IF; END IF;`,
  'BEGIN SEQUENTIAL EXECUTION': (s) => `BEGIN SEQUENTIAL EXECUTION ${s} END;`,
  'a CASE expression': (s) => `ev = CASE WHEN :iv = 1 THEN 1 ELSE 2 END; ${s}`,
  'two CASE expressions': (s) => `ev = CASE WHEN :iv = 1 THEN 1 ELSE 2 END; ev = CASE :iv WHEN 1 THEN 1 END + 1; ${s}`,
  'an exit handler': (s) => `DECLARE EXIT HANDLER FOR SQLEXCEPTION ${s}`,
  'a handler for several conditions': (s) => `DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, SQL_ERROR_CODE 302 ${s}`,
};

for (const [name, around] of Object.entries(HEADERS)) {
  test(`statements: every rule finds the same after ${name} as at the top of a body`, () => {
    for (const [rule, statement] of STATEMENTS) {
      const top = findings((s) => s, statement);
      assert.ok(top.some((f) => f.startsWith(rule)), `${rule}: ${statement}`);
      assert.deepEqual(findings(around, statement), top, statement);
    }
  });
}

test('statements: the same in a LOOP as in a WHILE loop', () => {
  const whileLoop = (s: string): string => `WHILE :iv < 3 DO ${s} END WHILE;`;
  const loops: ((s: string) => string)[] = [
    (s) => `LOOP ${s} IF :iv > 3 THEN BREAK; END IF; END LOOP;`,
    (s) => `LOOP SEQUENTIAL EXECUTION ${s} BREAK; END LOOP;`,
    (s) => `FOR i IN 1..3 DO ${s} END FOR;`,
    (s) => `FOR i IN 1..3 DO SEQUENTIAL EXECUTION ${s} END FOR;`,
    (s) => `FOR i IN 1..3 DO IF :i = 1 THEN ${s} END IF; END FOR;`,
    (s) => `LOOP IF :iv = 1 THEN BREAK; ELSE ${s} END IF; END LOOP;`,
  ];
  for (const statement of [...STATEMENTS.map((s) => s[1]), 'INSERT INTO t VALUES (1);', 'lt = SELECT * FROM :lt UNION ALL SELECT * FROM t;']) {
    for (const loop of loops) assert.deepEqual(findings(loop, statement), findings(whileLoop, statement), loop(statement));
  }
  assert.deepEqual(findings(whileLoop, 'INSERT INTO t VALUES (1);'), ['HANA-PERF-005 INSERT']);
  // After the loop there is none.
  for (const loop of ['LOOP BREAK; END LOOP;', 'WHILE :iv < 3 DO ev = CASE WHEN :iv = 1 THEN 1 END; END WHILE;']) {
    assert.deepEqual(findings((s) => `${loop} ${s}`, 'INSERT INTO t VALUES (1);', 'HANA-PERF-005'), [], loop);
  }
});

test('statements: the THEN and ELSE of CASE and MERGE start no statement', () => {
  const merge = 'MERGE INTO t USING u ON t.a = u.a WHEN MATCHED THEN UPDATE SET t.b = 1 WHEN NOT MATCHED THEN INSERT VALUES (1, 2);';
  assert.deepEqual(findings((s) => `FOR i IN 1..3 DO ${s} END FOR;`, merge, 'HANA-PERF-005'), ['HANA-PERF-005 MERGE']);
  assert.deepEqual(findings((s) => s, "ev = CASE WHEN :iv = 1 THEN 1 ELSE 2 END;"), []);
});

test('statements: a value checked in the condition of an IF is safe in the statement after THEN', () => {
  const around = (s: string): string => `IF IS_SQL_INJECTION_SAFE(:iv_name) = 1 THEN ${s} END IF;`;
  const statement = "EXEC 'DELETE FROM t WHERE a = ?' USING :iv_name;";
  assert.deepEqual(findings(around, statement), findings((s) => s, statement));
});

test('HANA-PERF-002: the query of an exception handler is no mix with CE functions', () => {
  const mixed = (body: string): boolean =>
    analyzeDocument({ languageId: 'hdbprocedure', text: `${HEAD}${body}\nlt = CE_PROJECTION(:lt, ["A"]);\nEND;` }).some((d) => d.ruleId === 'HANA-PERF-002');
  const query = 'SELECT ::SQL_ERROR_CODE FROM DUMMY;';
  assert.equal(mixed(`DECLARE EXIT HANDLER FOR SQLEXCEPTION ${query}`), false);
  assert.equal(mixed(`DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN ${query} BEGIN ${query} END; RESIGNAL; END;`), false);
  // After the handler, and without one.
  assert.equal(mixed(`DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN RESIGNAL; END; ${query}`), true);
  assert.equal(mixed(`DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL; ${query}`), true);
  assert.equal(mixed(`IF :iv = 1 THEN ${query} END IF;`), true);
});

test('HANA-LINT-001: the QuickFix for a block and a single statement, also after several conditions', () => {
  const handler = (text: string): AnalyzerDiagnostic[] => analyzeDocument({ languageId: 'hdbprocedure', text }).filter((d) => d.ruleId === 'HANA-LINT-001');
  const fixed = (h: string): string => {
    const text = `PROCEDURE p () LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n  ${h}\n  DELETE FROM t;\nEND;`;
    const [d, ...more] = handler(text);
    assert.equal(more.length, 0);
    assert.equal(text.slice(d.start, d.end), 'DECLARE EXIT HANDLER FOR');
    const after = applyTextEdits(text, d.fixes[0].edits);
    assert.deepEqual(handler(after), [], after);
    return after.slice(after.indexOf('DECLARE'), after.indexOf('\n  DELETE'));
  };
  for (const conditions of ['SQLEXCEPTION', 'SQL_ERROR_CODE 301, SQLEXCEPTION', 'my_condition, "Other", SQLEXCEPTION']) {
    const header = `DECLARE EXIT HANDLER FOR ${conditions}`;
    assert.equal(fixed(`${header} INSERT INTO log VALUES (1);`), `${header} BEGIN\n    INSERT INTO log VALUES (1);\n    RESIGNAL;\n  END;`);
    assert.equal(fixed(`${header}\n  BEGIN\n    INSERT INTO log VALUES (1);\n  END;`), `${header}\n  BEGIN\n    INSERT INTO log VALUES (1);\n    RESIGNAL;\n  END;`);
    // A compound statement without a block is wrapped whole.
    const compound = 'IF ::SQL_ERROR_CODE = 301 THEN DELETE FROM a; ELSE FOR i IN 1..2 DO DELETE FROM b; END FOR; END IF;';
    assert.equal(fixed(`${header} ${compound}`), `${header} BEGIN\n    ${compound}\n    RESIGNAL;\n  END;`);
    assert.deepEqual(handler(`PROCEDURE p () AS BEGIN ${header} IF 1 = 1 THEN RESIGNAL; END IF; DELETE FROM t; END;`), [], conditions);
    assert.deepEqual(handler(`PROCEDURE p () AS BEGIN ${header} RESIGNAL; DELETE FROM t; END;`), [], conditions);
  }
  // a handler for certain errors expects them
  for (const conditions of ['SQL_ERROR_CODE 301', 'SQL_ERROR_CODE 301, SQL_ERROR_CODE 302', 'my_condition, "Other"']) {
    for (const body of ['BEGIN END;', 'INSERT INTO log VALUES (1);', 'BEGIN INSERT INTO log VALUES (1); END;']) {
      assert.deepEqual(handler(`PROCEDURE p () AS BEGIN DECLARE EXIT HANDLER FOR ${conditions} ${body} DELETE FROM t; END;`), [], conditions);
    }
  }
});

test('statements: unfinished headers do not throw', () => {
  for (const body of ['IF', 'IF :iv = 1 THEN', 'ELSE', 'LOOP', 'LOOP SEQUENTIAL', 'DECLARE EXIT', 'DECLARE EXIT HANDLER FOR', 'DECLARE EXIT HANDLER FOR SQLEXCEPTION', 'DECLARE EXIT HANDLER FOR SQLEXCEPTION;', 'DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1,', 'ev = CASE', 'END CASE;']) {
    assert.doesNotThrow(() => findings((s) => s, body), body);
  }
});
