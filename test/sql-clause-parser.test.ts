import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

function syntaxDiags(languageId: string, text: string): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  });
}

/** Returns `RULE:blamed-text` for every diagnostic. */
function blamed(lang: string, src: string): string[] {
  return syntaxDiags(lang, src).map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);
}

const doBlock = (body: string): string => `DO BEGIN\n${body}\nEND;`;

test('HANA-SYN-042: double aliases, adjacent operands and trailing garbage in queries', () => {
  const cases: Array<[string, string]> = [
    ['SELECT * FROM tbl ddddddd eeeeee;', 'HANA-SYN-042:eeeeee'],
    ['SELECT * FROM "com.mycompany.apps::sample_table" ddddddd eeeeee;', 'HANA-SYN-042:eeeeee'],
    ['SELECT a FROM t ORDER BY x y;', 'HANA-SYN-042:y'],
    ['SELECT a FROM (SELECT b FROM u x y) q;', 'HANA-SYN-042:y'],
    ['SELECT a FROM t GROUP BY a b;', 'HANA-SYN-042:b'],
    ['SELECT a FROM t LIMIT 10 20;', 'HANA-SYN-042:20'],
  ];
  for (const [src, expected] of cases) assert.ok(blamed('hanasql', src).includes(expected), `${src}\n${blamed('hanasql', src).join('\n')}`);
  const msg = syntaxDiags('hanasql', 'SELECT * FROM tbl ddddddd eeeeee;')[0].message;
  assert.match(msg, /^Unexpected 'eeeeee' after FROM item; expected ',', 'JOIN'/);
});

test('HANA-SYN-042: statements inside SQLScript blocks and HDI DDL', () => {
  const cases: Array<[string, string, string]> = [
    ['hanasql', doBlock('  DECLARE v INT = 1 junk;'), 'HANA-SYN-042:junk'],
    ['hanasql', doBlock('  DECLARE v INT;\n  v = :v + 1 extra;'), 'HANA-SYN-042:extra'],
    ['hanasql', doBlock('  DECLARE t TABLE (a INT);\n  t = SELECT 1 AS a FROM DUMMY x y;'), 'HANA-SYN-042:y'],
    ['hanasql', doBlock("  DECLARE CURSOR c FOR SELECT a FROM t x y;"), 'HANA-SYN-042:y'],
    ['hdbfunction', 'FUNCTION f() RETURNS TABLE (a INT) AS BEGIN\n  RETURN SELECT 1 AS a FROM DUMMY d e;\nEND', 'HANA-SYN-042:e'],
    ['hdbprocedure', 'PROCEDURE p() AS BEGIN\n  SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = :m zz;\nEND', 'HANA-SYN-042:zz'],
    ['hdbview', 'VIEW "v" AS SELECT a FROM t x y', 'HANA-SYN-042:y'],
    ['hdbsequence', 'SEQUENCE "s" START WITH 1 INCREMENT BY 1 foo', 'HANA-SYN-042:foo'],
  ];
  for (const [lang, src, expected] of cases) {
    // After a `SET MESSAGE_TEXT` value the operand is a missing operator (HANA-SYN-024); the blamed token must match.
    const token = expected.slice(expected.indexOf(':') + 1);
    assert.ok(blamed(lang, src).some((b) => b.endsWith(`:${token}`)), `${src}\n${blamed(lang, src).join('\n')}`);
  }
});

test('HANA-SYN-025 / 042: SIGNAL without a condition, error code or MESSAGE_TEXT', () => {
  const block = (s: string): string => doBlock(`  DECLARE c CONDITION FOR SQL_ERROR_CODE 10001;\n  DECLARE n INT = 10001;\n  DECLARE EXIT HANDLER FOR c\n    ${s}`);
  /** `RULE:blamed-text:message` of every diagnostic, and the text after the first fix of the first one. */
  const check = (s: string): [string[], string] => {
    const src = block(s);
    const ds = syntaxDiags('hanasql', src);
    const fix = ds[0]?.fixes[0] ? applyTextEdits(src, ds[0].fixes[0].edits).slice(src.indexOf(s)) : '';
    return [ds.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}:${d.message}`), fix.slice(0, fix.indexOf(';') + 1)];
  };
  const noValue = "Incomplete SIGNAL statement: missing a condition name or 'SQL_ERROR_CODE <n>' after 'SIGNAL'.";
  const noCode = (w: string): string => `Incomplete ${w} statement: missing error code after 'SQL_ERROR_CODE'.`;
  const cases: Array<[string, string, string]> = [
    ['SIGNAL;', `HANA-SYN-025:SIGNAL:${noValue}`, ''],
    ["SIGNAL SET MESSAGE_TEXT = 'x';", `HANA-SYN-025:SIGNAL:${noValue}`, ''],
    ['SIGNAL SQL_ERROR_CODE;', `HANA-SYN-025:SQL_ERROR_CODE:${noCode('SIGNAL')}`, ''],
    ["SIGNAL SQL_ERROR_CODE SET MESSAGE_TEXT = 'x';", `HANA-SYN-025:SQL_ERROR_CODE:${noCode('SIGNAL')}`, ''],
    ["RESIGNAL SQL_ERROR_CODE SET MESSAGE_TEXT = 'x';", `HANA-SYN-025:SQL_ERROR_CODE:${noCode('RESIGNAL')}`, ''],
    ['SIGNAL SQL_ERROR_CODE :n;', "HANA-SYN-042::n:Unexpected ':n' after 'SQL_ERROR_CODE'; expected an integer error code.", ''],
    ["SIGNAL SQL_ERROR_CODE 'E1';", "HANA-SYN-042:'E1':Unexpected ''E1'' after 'SQL_ERROR_CODE'; expected an integer error code.", ''],
    [
      "SIGNAL SQL_ERROR_CODE 10001 SET = 'x';",
      "HANA-SYN-025:SET:Incomplete SIGNAL statement: missing 'MESSAGE_TEXT' after 'SET'.",
      "SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'x';",
    ],
    ['RESIGNAL SET;', "HANA-SYN-025:SET:Incomplete RESIGNAL statement: missing 'MESSAGE_TEXT' after 'SET'.", 'RESIGNAL SET MESSAGE_TEXT;'],
    [
      "SIGNAL c SET MESAGE_TEXT = 'x';",
      "HANA-SYN-021:MESAGE_TEXT:Unknown keyword 'MESAGE_TEXT' after 'SET'. Did you mean 'MESSAGE_TEXT'?",
      "SIGNAL c SET MESSAGE_TEXT = 'x';",
    ],
  ];
  for (const [s, expected, fixed] of cases) assert.deepEqual(check(s), [[expected], fixed], s);

  // An incomplete statement right before `END` is reported once: its missing `;` is not reported as well
  for (const [s, expected] of [
    ['  SIGNAL', 'HANA-SYN-025:SIGNAL'],
    ['  SIGNAL SQL_ERROR_CODE', 'HANA-SYN-025:SQL_ERROR_CODE'],
    ["  SIGNAL SQL_ERROR_CODE 10001 SET = 'x'", 'HANA-SYN-025:SET'],
    ['  DECLARE x', 'HANA-SYN-025:x'],
    ['  IF 1 = 1 THEN\n    SIGNAL\n  END IF;', 'HANA-SYN-025:SIGNAL'],
  ] as const) {
    assert.deepEqual(blamed('hanasql', doBlock(s)), [expected], s);
  }
  // A complete statement before `END` still misses its `;`
  assert.deepEqual(blamed('hanasql', doBlock('  SIGNAL SQL_ERROR_CODE 10001')), ['HANA-SYN-025:END']);

  // Valid: a condition name or `SQL_ERROR_CODE <n>`, with or without a message; `RESIGNAL` alone in a handler
  for (const s of [
    'SIGNAL c;',
    'SIGNAL SQL_ERROR_CODE 10001;',
    "SIGNAL c SET MESSAGE_TEXT = 'x';",
    "SIGNAL SQL_ERROR_CODE 10001\n      SET MESSAGE_TEXT = 'x' || ::SQL_ERROR_MESSAGE;",
    'RESIGNAL;',
    'RESIGNAL c;',
    'RESIGNAL SET MESSAGE_TEXT = ::SQL_ERROR_MESSAGE;',
    "RESIGNAL SQL_ERROR_CODE 10002 SET MESSAGE_TEXT = 'x';",
  ]) {
    assert.deepEqual(check(s)[0], [], s);
  }
});

test('HANA-SYN-021: misspelled clause keywords with QuickFix', () => {
  const cases: Array<[string, string, string]> = [
    ['SELECT a FROM t WHEREE a = 1;', 'WHEREE', 'WHERE'],
    ['SELECT a, COUNT(*) FROM t GROUPP BY a;', 'GROUPP', 'GROUP'],
    ['SELECT a FROM t ORDER BY a DSC;', 'DSC', 'DESC'],
    ['SELECT a FROM t1 INNER JOIN t2 ON t1.id = t2.id WHERE a = 1 ORDR BY a;', 'ORDR', 'ORDER'],
  ];
  for (const [src, typo, fix] of cases) {
    const d = syntaxDiags('hanasql', src).find((x) => x.ruleId === 'HANA-SYN-021' && src.slice(x.start, x.end) === typo);
    assert.ok(d, `${src}\n${blamed('hanasql', src).join('\n')}`);
    assert.ok(d.message.includes(`'${fix}'`), d.message);
    const fixed = applyTextEdits(src, d.fixes[0].edits);
    assert.deepEqual(syntaxDiags('hanasql', fixed), [], fixed);
  }
  // Mixed-case keywords are valid (SQL keywords are case-insensitive).
  assert.deepEqual(syntaxDiags('hanasql', 'SELECT a FROm t WHERe a = 1;'), []);
});

test('HANA-SYN-042: IF / ELSEIF / WHILE conditions', () => {
  const src = doBlock('  DECLARE v INT = 1;\n  IF :v = 1 bogus THEN\n    v = 2;\n  END IF;\n  WHILE :v < 3 zz DO\n    v = :v + 1;\n  END WHILE;');
  const b = blamed('hanasql', src);
  assert.ok(b.some((x) => x.endsWith(':bogus')), b.join('\n'));
  assert.ok(b.some((x) => x.endsWith(':zz')), b.join('\n'));
});

test('HANA-SYN-042: zero false positives on valid queries and expressions', () => {
  const valid = [
    'SELECT DISTINCT TOP 10 a, b AS "B", c alias_c, t.*, COUNT(*) AS n FROM s.t AS t WHERE a = 1 AND (b > 2 OR c IS NOT NULL) GROUP BY a, b, c HAVING COUNT(*) > 1 ORDER BY a DESC NULLS LAST, 2 LIMIT 10 OFFSET 5;',
    "SELECT CAST(a AS INT), EXTRACT(YEAR FROM d), TRIM(BOTH ' ' FROM s), SUBSTRING(s, 1, 2), STRING_AGG(s, ',' ORDER BY s) FROM t GROUP BY a, d, s;",
    'SELECT ROW_NUMBER() OVER (PARTITION BY a ORDER BY b) AS rn, PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY b) FROM t;',
    "SELECT CASE WHEN a = 1 THEN 'x' WHEN a = 2 THEN 'y' ELSE 'z' END, CASE a WHEN 1 THEN 2 END FROM t;",
    "SELECT * FROM t WHERE a BETWEEN 1 AND 10 AND b NOT IN (1, 2) AND c LIKE 'a%' ESCAPE '\\' AND EXISTS (SELECT 1 FROM u WHERE u.a = t.a) AND e > ANY (SELECT f FROM v) AND g IS DISTINCT FROM h;",
    "SELECT DATE '2024-01-01', TIMESTAMP '2024-01-01 00:00:00', :v, ?, ::ROWCOUNT, -a, +b, a || 'x', a * b / c % d, NEW ST_Point(1, 2).ST_X() FROM t;",
    'SELECT a FROM t1 LEFT OUTER JOIN t2 ON t1.id = t2.id INNER JOIN t3 USING (id) CROSS JOIN t4 LEFT OUTER MANY TO ONE JOIN t5 ON t5.id = t1.id;',
    'WITH c (x) AS (SELECT 1 FROM DUMMY), d AS (SELECT 2 AS y FROM DUMMY) SELECT * FROM c, d;',
    '(SELECT a FROM t) UNION ALL (SELECT a FROM u) ORDER BY a;',
    'SELECT a FROM t UNION SELECT a FROM u INTERSECT SELECT a FROM v EXCEPT SELECT a FROM w MINUS SELECT a FROM x;',
    'SELECT a FROM t FOR UPDATE;',
    'SELECT a FROM t WITH HINT (NO_CS_JOIN);',
    'SELECT * FROM t TABLESAMPLE SYSTEM (10);',
    'SELECT * FROM "V"(5):"ASSOC"(\'EN\'), t2:a[y1 > 1], "MyView"[ID < 6];',
    'SELECT * FROM my_tudf(1, 2) f, :tv AS x, (SELECT 1 AS a FROM DUMMY) s;',
    'SELECT * FROM t3 ORDER BY a COLLATE ENGLISH, b;',
    'SELECT a FROM t GROUP BY GROUPING SETS ((a), (b));',
    'SELECT a FROM t GROUP BY ROLLUP (a, b), CUBE (c);',
    "SELECT a FROM t WHERE c = INTERVAL '5' DAY;",
    'SELECT a whre, b FROM t;',
    'SELECT * FROM t1 t, t2 WHERE t.a = t2.a;',
    "INSERT INTO t (a, b) VALUES (1, 'x'); INSERT INTO t SELECT * FROM u; UPSERT t VALUES (1) WITH PRIMARY KEY; REPLACE t VALUES (1) WHERE a = 1;",
    'UPDATE t x SET a = 1, b = b + 1 WHERE c = 2; DELETE FROM t WHERE a = 1; DELETE t;',
    'CALL p(1, :v, a => 2);',
  ];
  for (const v of valid) assert.deepEqual(syntaxDiags('hanasql', v), [], v);

  const body = [
    '  DECLARE i INT DEFAULT 0;',
    "  DECLARE s NVARCHAR(10) := 'x';",
    '  DECLARE arr INT ARRAY = ARRAY(1, 2, 3);',
    '  DECLARE tv TABLE (a INT) = SELECT 1 AS a FROM DUMMY;',
    '  DECLARE c CONSTANT INT NOT NULL = 5;',
    '  DECLARE CURSOR cur FOR SELECT a FROM t WHERE a = :i;',
    '  DECLARE cond CONDITION FOR SQL_ERROR_CODE 10001;',
    '  i = :i + CARDINALITY(:arr);',
    '  tv = SELECT * FROM :tv WHERE a > :i;',
    '  i = (SELECT COUNT(*) FROM :tv) + 0;',
    "  s = SQLSCRIPT_STRING:FORMAT('{}', :i);",
    '  IF :i > 0 AND NOT IS_EMPTY(:tv) THEN',
    '    i = 1;',
    '  ELSEIF :i BETWEEN 1 AND 2 THEN',
    '    i = 2;',
    '  END IF;',
    '  WHILE :i < 10 DO',
    '    i := :i + 1;',
    '  END WHILE;',
    '  SIGNAL cond SET MESSAGE_TEXT = \'boom\';',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hanasql', doBlock(body)), [], JSON.stringify(syntaxDiags('hanasql', doBlock(body))));
});

test('HANA-SYN-042: zero false positives on HDI DDL and long-tail statements', () => {
  const ddl: Array<[string, string]> = [
    ['hdbview', 'VIEW "v" (a, b) COMMENT \'x\' AS SELECT a, b FROM t WITH READ ONLY'],
    ['hdbtable', 'COLUMN TABLE "t" ("A" INTEGER CS_INT NOT NULL PRIMARY KEY, "B" NVARCHAR(10) DEFAULT \'x\' FUZZY SEARCH INDEX ON, "C" INT ARRAY, "D" INT GENERATED BY DEFAULT AS IDENTITY, UNIQUE ("A", "B")) UNLOAD PRIORITY 5'],
    ['hdbsequence', 'SEQUENCE "s" START WITH 1 INCREMENT BY 1 MAXVALUE 100 NO CYCLE RESET BY SELECT MAX("A") + 1 FROM "t"'],
    ['hanasql', 'CREATE OR REPLACE VIEW v AS SELECT 1 AS a FROM DUMMY;'],
    ['hanasql', 'ALTER SYSTEM CLEAR SQL PLAN CACHE;'],
    ['hanasql', 'MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET t.b = s.b;'],
    ['hanasql', 'SELECT * FROM\n##ifdef HANA_CLOUD\ncloudTable\n##else\notherTable\n##endif\n;'],
  ];
  for (const [lang, src] of ddl) assert.deepEqual(syntaxDiags(lang, src), [], `${lang}: ${src}`);
});

test('HANA-SYN-042: no duplicate when an existing rule already reports the statement', () => {
  const src = 'SELECT a b c FROM t;';
  const d = syntaxDiags('hanasql', src);
  assert.equal(d.length, 1, JSON.stringify(d));
});

// ---------------------------------------------------------------------------
// Headerless structured filters and remote table replicas [HDI] [CLOUD] (sql-sqlscript.md §4.11)
// ---------------------------------------------------------------------------
const FILTER_WILDCARD = [
  'STRUCTURED FILTER ORDER_VIEWS_BY_OWNER',
  'FOR SELECT ON SALES_ORDERS',
  "ESCAPE '\'",
  'LIKE "ORDERS\_%", "RETURNS\_%"',
  'NOT LIKE "ORDERS\_ARCHIVE%"',
  'WHERE SALES_ORDERS.OWNER = CURRENT_USER',
].join('\n');

test('structured filter: the documented forms, CREATE STRUCTURED FILTER and a cursor FOR SELECT stay valid', () => {
  const valid: Array<[string, string]> = [
    ['hdbstructuredfilter', 'STRUCTURED FILTER SF_T2_VIEW FOR SELECT ON DYNAMIC_T1_VIEW CONDITION PROVIDER PROC_DYNAMIC_T2_VIEW'],
    ['hdbstructuredfilter', 'STRUCTURED FILTER F FOR SELECT ON V WHERE V.USER_NAME = CURRENT_USER'],
    ['hdbstructuredfilter', 'STRUCTURED FILTER "S"."F" FOR SELECT ON "S"."V", "S"."W" WHERE A = 1 AND B IN (1, 2)'],
    ['hdbstructuredfilter', 'STRUCTURED FILTER F FOR SELECT WHERE A = 1'],
    ['hdbstructuredfilter', 'STRUCTURED FILTER F FOR SELECT LIKE "V%" NOT LIKE "V1%" CONDITION PROVIDER S.P'],
    ['hdbstructuredfilter', FILTER_WILDCARD],
    ['hdbstructuredfilter', 'structured filter f for select on v condition provider p'],
    ['hdbremotetablereplica', 'REMOTE TABLE REPLICA "TARGET_TABLE" ON "VIRTUAL_TABLE"'],
    ['hanasql', 'CREATE STRUCTURED FILTER F FOR SELECT ON V CONDITION PROVIDER P;'],
    ['hanasql', 'ALTER STRUCTURED FILTER F FOR SELECT ON V, W CONDITION PROVIDER P;'],
  ];
  for (const [lang, src] of valid) assert.deepEqual(blamed(lang, src), [], src);
  // The header skip is limited to STRUCTURED FILTER: a cursor query is still a SELECT list.
  assert.ok(blamed('hanasql', doBlock('  DECLARE CURSOR c FOR SELECT a b c FROM t;')).includes('HANA-SYN-023:c'));
});

test('structured filter: missing clauses and misplaced wildcard lists are reported with exact spans', () => {
  const cases: Array<[string, string]> = [
    ['STRUCTURED FILTER F ON V WHERE A = 1', "HANA-SYN-025:F|Incomplete structured filter: missing 'FOR SELECT' after 'F'."],
    ['STRUCTURED FILTER F WHERE A = 1', 'HANA-SYN-025:F'],
    ['STRUCTURED FILTER F', 'HANA-SYN-025:F'],
    ['STRUCTURED FILTER F FOR ON V WHERE A = 1', "HANA-SYN-025:FOR|Incomplete structured filter: missing 'SELECT' after 'FOR'."],
    [
      'STRUCTURED FILTER F FOR SELECT ON V',
      "HANA-SYN-025:V|Incomplete structured filter: missing 'WHERE <condition>' or 'CONDITION PROVIDER <procedure>' after 'V'.",
    ],
    ['STRUCTURED FILTER F FOR SELECT ON V, W', 'HANA-SYN-025:W'],
    ['STRUCTURED FILTER F FOR SELECT ON', 'HANA-SYN-025:ON'],
    ['STRUCTURED FILTER F FOR SELECT ON V WHERE', 'HANA-SYN-025:WHERE'],
    ['STRUCTURED FILTER F FOR SELECT ON V CONDITION PROVIDER', 'HANA-SYN-025:PROVIDER'],
    ["STRUCTURED FILTER F FOR SELECT ESCAPE '\' WHERE A = 1", "HANA-SYN-025:'\'"],
    ['STRUCTURED FILTER F FOR SELECT ON V NOT LIKE "V%" WHERE A = 1', "HANA-SYN-042:NOT LIKE|'NOT LIKE' requires a preceding 'LIKE' list in a structured filter."],
    ['STRUCTURED FILTER F FOR SELECT NOT  LIKE "V%" WHERE A = 1', 'HANA-SYN-042:NOT  LIKE'],
    ["STRUCTURED FILTER F FOR SELECT LIKE 'V%' WHERE A = 1", "HANA-SYN-042:'V%'"],
    ['STRUCTURED FILTER F FOR SELECT LIKE "S"."V%" WHERE A = 1', 'HANA-SYN-042:.'],
    ['STRUCTURED FILTER F FOR SELECT ON V CONDITION P', 'HANA-SYN-042:P'],
    ['STRUCTURED FILTER F FOR SELCT ON V WHERE A = 1', 'HANA-SYN-021:SELCT'],
    ['STRUCTURED FILTER F FOR SELECT ON V WHER A = 1', 'HANA-SYN-021:WHER'],
  ];
  for (const [src, expected] of cases) {
    const [want, message] = expected.split('|');
    const diags = syntaxDiags('hdbstructuredfilter', src);
    assert.deepEqual(diags.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`), [want], src);
    if (message) assert.equal(diags[0].message, message, src);
  }
  const typo = syntaxDiags('hdbstructuredfilter', 'STRUCTURED FILTER F FOR SELCT ON V WHERE A = 1')[0];
  assert.equal(applyTextEdits('STRUCTURED FILTER F FOR SELCT ON V WHERE A = 1', typo.fixes[0].edits), 'STRUCTURED FILTER F FOR SELECT ON V WHERE A = 1');
  assert.deepEqual(blamed('hanasql', 'CREATE STRUCTURED FILTER F FOR SELECT ON V;'), ['HANA-SYN-025:V']);
});

test('remote table replica: a missing target, ON clause or virtual table is reported', () => {
  const cases: Array<[string, string]> = [
    ['REMOTE TABLE REPLICA "TARGET_TABLE"', `HANA-SYN-025:"TARGET_TABLE"|Incomplete remote table replica: missing 'ON <virtual_table>' after '"TARGET_TABLE"'.`],
    ['REMOTE TABLE REPLICA ON "V"', 'HANA-SYN-025:REPLICA'],
    ['REMOTE TABLE REPLICA "T" ON', 'HANA-SYN-025:ON'],
    ['REMOTE TABLE REPLICA "T" "V"', `HANA-SYN-042:"V"|Unexpected '"V"' after remote table replica target; expected 'ON'.`],
    ['REMOTE TABLE REPLICA "T" ON "V" X', 'HANA-SYN-042:X'],
  ];
  for (const [src, expected] of cases) {
    const [want, message] = expected.split('|');
    const diags = syntaxDiags('hdbremotetablereplica', src);
    assert.deepEqual(diags.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`), [want], src);
    if (message) assert.equal(diags[0].message, message, src);
  }
});

// ---------------------------------------------------------------------------
// Committed keyword slots (HANA-SYN-042, "Committed and speculative keyword slots")
// ---------------------------------------------------------------------------
test('sequence: a missing keyword, option value or RESET BY subquery is HANA-SYN-025 in .hdbsequence and CREATE SEQUENCE', () => {
  const cases: Array<[string, string]> = [
    ['START WITH 1 RESET SELECT MAX(id) + 1 FROM t', "HANA-SYN-025:RESET|Incomplete sequence: missing 'BY' after 'RESET'."],
    ['START 1', "HANA-SYN-025:START|Incomplete sequence: missing 'WITH' after 'START'."],
    ['RESTART 5', "HANA-SYN-025:RESTART|Incomplete sequence: missing 'WITH' after 'RESTART'."],
    ['INCREMENT 1', "HANA-SYN-025:INCREMENT|Incomplete sequence: missing 'BY' after 'INCREMENT'."],
    ['START WITH 1 NO', "HANA-SYN-025:NO|Incomplete sequence: missing 'MAXVALUE', 'MINVALUE', 'CYCLE' or 'CACHE' after 'NO'."],
    ['START WITH 1 NO RESET BY SELECT 1 FROM t', 'HANA-SYN-025:NO'],
    ['START WITH INCREMENT BY 1', "HANA-SYN-025:WITH|Incomplete sequence: missing a start value after 'WITH'."],
    ['INCREMENT BY, MAXVALUE 10', "HANA-SYN-025:BY|Incomplete sequence: missing an increment value after 'BY'."],
    ['MAXVALUE', "HANA-SYN-025:MAXVALUE|Incomplete sequence: missing a maximum value after 'MAXVALUE'."],
    ['CACHE NO CYCLE', "HANA-SYN-025:CACHE|Incomplete sequence: missing a cache size after 'CACHE'."],
    ['RESET BY', "HANA-SYN-025:BY|Incomplete sequence: missing a subquery after 'BY'."],
    ['START WIT 1', "HANA-SYN-021:WIT|Unknown keyword 'WIT' after 'START'. Did you mean 'WITH'?"],
    ['NO CYCEL', 'HANA-SYN-021:CYCEL'],
    ['START WITH 1,', 'HANA-SYN-024:,'],
    ['RESET BY SELECT MAX(id) FROM t x y', 'HANA-SYN-042:y'],
  ];
  for (const [options, expected] of cases) {
    const [want, message] = expected.split('|');
    for (const [lang, src] of [
      ['hdbsequence', `SEQUENCE "s" ${options}`],
      ['hanasql', `CREATE SEQUENCE s ${options}`],
    ] as const) {
      const diags = syntaxDiags(lang, src);
      assert.deepEqual(diags.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`), [want], src);
      if (message) assert.equal(diags[0].message, message, src);
    }
  }
});

test('sequence: QuickFixes insert the missing keyword, one per choice after NO', () => {
  const src = 'SEQUENCE "s" START WITH 1 RESET SELECT MAX(id) + 1 FROM t';
  const [reset] = syntaxDiags('hdbsequence', src);
  assert.deepEqual(reset.fixes.map((f) => [f.title, f.isPreferred]), [["Insert 'BY'", true]]);
  assert.equal(applyTextEdits(src, reset.fixes[0].edits), 'SEQUENCE "s" START WITH 1 RESET BY SELECT MAX(id) + 1 FROM t');
  const no = syntaxDiags('hdbsequence', 'SEQUENCE "s" NO')[0];
  assert.deepEqual(
    no.fixes.map((f) => [f.title, f.isPreferred]),
    [["Insert 'MAXVALUE'", false], ["Insert 'MINVALUE'", false], ["Insert 'CYCLE'", false], ["Insert 'CACHE'", false]]
  );
  assert.equal(applyTextEdits('SEQUENCE "s" NO', no.fixes[2].edits), 'SEQUENCE "s" NO CYCLE');
});

test('sequence: documented option lists stay valid, with or without commas', () => {
  const valid: Array<[string, string]> = [
    ['hdbsequence', 'SEQUENCE "s" START WITH 1, INCREMENT BY 1, NO CYCLE'],
    ['hdbsequence', 'SEQUENCE "s" START WITH -1 INCREMENT BY -1 MINVALUE -100 NO MAXVALUE CYCLE CACHE 20 NO CACHE'],
    ['hdbsequence', 'SEQUENCE "app::s" RESET BY SELECT IFNULL(MAX("ID"), 0) + 1 FROM "app::t"'],
    ['hdbsequence', 'SEQUENCE "s" START WITH 1, MAXVALUE 99 RESET BY (SELECT MAX(a) FROM t)'],
    ['hdbsequence', 'SEQUENCE "s" RESTART WITH 10'],
    ['hdbsequence', 'sequence "s" start with 1 increment by 2 no minvalue reset by select max(a) from t'],
    ['hanasql', 'CREATE SEQUENCE s START WITH 1, INCREMENT BY 1;\nCREATE SEQUENCE s2 NO MAXVALUE NO CYCLE RESET BY SELECT MAX(a) + 1 FROM t;'],
    ['hanasql', doBlock('  CREATE SEQUENCE s START WITH 1 RESET BY SELECT MAX(a) FROM t;\n  SELECT s.NEXTVAL FROM DUMMY;')],
  ];
  for (const [lang, src] of valid) assert.deepEqual(syntaxDiags(lang, src), [], `${lang}: ${src}`);
});

test('committed keyword slots outside sequences: a missing keyword is HANA-SYN-025 on the committing word', () => {
  const cases: Array<[string, string, string]> = [
    ['hanasql', 'SELECT a FROM t GROUP a;', "HANA-SYN-025:GROUP|Incomplete query: missing 'BY' after 'GROUP'."],
    ['hanasql', 'SELECT a FROM t ORDER a;', 'HANA-SYN-025:ORDER'],
    ['hanasql', 'SELECT a FROM t ORDER BY a NULLS;', "HANA-SYN-025:NULLS|Incomplete ORDER BY item: missing 'FIRST' or 'LAST' after 'NULLS'."],
    ['hanasql', 'SELECT a FROM t LIMIT 10 TOTAL;', 'HANA-SYN-025:TOTAL'],
    ['hanasql', 'SELECT a FROM t WHERE a IS NOT DISTINCT b;', 'HANA-SYN-025:DISTINCT'],
    ['hanasql', 'SELECT a FROM t LEFT u ON t.a = u.a;', "HANA-SYN-025:LEFT|Incomplete join: missing 'JOIN' after 'LEFT'."],
    ['hanasql', 'SELECT a FROM t LEFT OUTER u ON t.a = u.a;', 'HANA-SYN-025:OUTER'],
    ['hanasql', 'CREATE OR VIEW v AS SELECT 1 AS a FROM DUMMY;', 'HANA-SYN-025:OR'],
    ['hanasql', doBlock('  WITH SQL STATISTICS s DO SELECT 1 FROM DUMMY;'), 'HANA-SYN-025:STATISTICS'],
    ['hanasql', 'UPSERT t VALUES (1) WITH PRIMARY;', 'HANA-SYN-025:PRIMARY'],
    ['hdbtable', 'COLUMN TABLE t (a INT, PRIMARY (a))', "HANA-SYN-025:PRIMARY|Incomplete table constraint: missing 'KEY' after 'PRIMARY'."],
    ['hdbtable', 'COLUMN TABLE t (a INT, FOREIGN (a) REFERENCES u (a))', 'HANA-SYN-025:FOREIGN'],
    ['hdbtable', 'COLUMN TABLE t (a INT GENERATED BY AS IDENTITY)', 'HANA-SYN-025:BY'],
    ['hdbtable', 'COLUMN TABLE t (a INT GENERATED BY DEFAULT IDENTITY)', 'HANA-SYN-025:DEFAULT'],
    ['hdbtable', 'COLUMN TABLE t (a INT GENERATED BY DEFAULT AS)', 'HANA-SYN-025:AS'],
    ['hdbtable', 'COLUMN TABLE t (a INT GENERATED ALWAYS IDENTITY)', 'HANA-SYN-025:ALWAYS'],
    ['hdbtable', 'COLUMN TABLE t (a NVARCHAR(10) FUZZY SEARCH ON)', 'HANA-SYN-025:SEARCH'],
    ['hdbtable', 'COLUMN TABLE t (a NVARCHAR(10) FUZZY SEARCH INDEX)', "HANA-SYN-025:INDEX|Incomplete column definition: missing 'ON' or 'OFF' after 'INDEX'."],
    ['hdbtable', 'COLUMN TABLE t (a INT, b INT, FOREIGN KEY (b) REFERENCES u (a) ON DELETE SET)', 'HANA-SYN-025:SET'],
    ['hdbtable', 'COLUMN TABLE t (a INT, b INT, FOREIGN KEY (b) REFERENCES u (a) INITIALLY)', 'HANA-SYN-025:INITIALLY'],
    ['hdbtabletype', 'TYPE tt AS (a INT)', "HANA-SYN-025:AS|Incomplete table type: missing 'TABLE' after 'AS'."],
    ['hanasql', 'CREATE USERGROUP g NO GRANT CREATOR;', 'HANA-SYN-025:GRANT'],
    ['hanasql', 'ALTER USERGROUP g DROP RESTRICTION ALL;', 'HANA-SYN-025:DROP'],
    ['hanasql', 'ALTER USERGROUP g ENABLE CLIENT;', 'HANA-SYN-025:CLIENT'],
    ['hanasql', "EXPLAIN PLAN SET STATEMENT_NAME 'x' FOR SELECT 1 FROM DUMMY;", "HANA-SYN-025:STATEMENT_NAME|Incomplete EXPLAIN PLAN statement: missing '=' after 'STATEMENT_NAME'."],
    ['hanasql', 'EXPLAIN PLAN FOR SQL PLAN ENTRY 1;', 'HANA-SYN-025:PLAN'],
    ['hanasql', 'SELECT * FROM HIERARCHY (SOURCE (SELECT a AS node_id, b AS parent_id FROM t) SIBLING ORDER BY a NULLS);', 'HANA-SYN-025:NULLS'],
    ['hanasql', 'SELECT a FROM t GROUP BI a;', "HANA-SYN-021:BI|Unknown keyword 'BI' after 'GROUP'. Did you mean 'BY'?"],
  ];
  for (const [lang, src, expected] of cases) {
    const [want, message] = expected.split('|');
    const diags = syntaxDiags(lang, src);
    assert.deepEqual(diags.map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`), [want], src);
    if (message) assert.equal(diags[0].message, message, src);
  }
});

test('committed keyword slots: the complete forms stay valid, and speculative slots stay silent', () => {
  const valid: Array<[string, string]> = [
    ['hanasql', 'SELECT a FROM t GROUP BY a ORDER BY a NULLS FIRST LIMIT 10 TOTAL ROWCOUNT;'],
    ['hanasql', 'SELECT a FROM t WHERE a IS NOT DISTINCT FROM b;'],
    ['hanasql', 'SELECT a FROM t LEFT OUTER JOIN u ON t.a = u.a NATURAL JOIN w CROSS JOIN x LEFT OUTER MANY TO ONE JOIN y ON y.a = t.a;'],
    ['hanasql', 'CREATE OR REPLACE VIEW v AS SELECT 1 AS a FROM DUMMY;'],
    ['hanasql', 'UPSERT t VALUES (1) WITH PRIMARY KEY;'],
    [
      'hdbtable',
      "COLUMN TABLE t (a INT GENERATED BY DEFAULT AS IDENTITY, b INT GENERATED ALWAYS AS (a + 1), c NVARCHAR(10) FUZZY SEARCH INDEX ON FUZZY SEARCH MODE 'alphanum', PRIMARY KEY (a), FOREIGN KEY (b) REFERENCES u (a) ON DELETE SET NULL INITIALLY DEFERRED)",
    ],
    ['hdbtabletype', 'TYPE tt AS TABLE (a INT)'],
    ['hanasql', 'CREATE USERGROUP g NO GRANT TO CREATOR;'],
    ['hanasql', "EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SELECT 1 FROM DUMMY;"],
    ['hanasql', 'EXPLAIN PLAN FOR SQL PLAN CACHE ENTRY 1;'],
    // `GROUP CLUSTER BY`: spatial clustering, long tail
    ['hanasql', 'SELECT ST_ClusterID() AS c, COUNT(*) AS n FROM points GROUP CLUSTER BY shape USING GRID X CELLS 4 Y CELLS 4;'],
    // speculative: `TO` after a cardinality word that may be an alias, `PRIMARY` after a `WITH` that may be `WITH HINT`
    ['hanasql', 'SELECT a FROM t MANY WHERE MANY.a = 1;'],
    ['hanasql', 'UPSERT t VALUES (1) WITH HINT (NO_INLINE);'],
  ];
  for (const [lang, src] of valid) assert.deepEqual(syntaxDiags(lang, src), [], `${lang}: ${src}`);
});

/** An `SQL FUNCTION` block around `query`, up to its `END`. */
const sqlFunction = (query = 'SELECT 1 AS a FROM dummy'): string => `SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN ${query}; END`;

test('clauses after the END of an SQL FUNCTION get the checks of the query around it', () => {
  for (const before of ['', 'x ', 'AS x ', 'WHERE a > 0 ', 'AS x WHERE x.a > 0 ']) {
    for (const [clause, what] of [['ORDER BY', 'sort'], ['GROUP BY', 'grouping']]) {
      const src = `SELECT a FROM ${sqlFunction()} ${before}${clause} ;`;
      const diags = syntaxDiags('hanasql', src);
      assert.deepEqual(diags.map((d) => `${d.ruleId}@${d.start}`), [`HANA-SYN-025@${src.lastIndexOf(clause)}`], src);
      assert.equal(diags[0].message, `Incomplete ${clause} clause: missing ${what} expression after 'BY'.`);
    }
  }
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction()} WHERE ;`), ['HANA-SYN-025:WHERE']);
  // `END <word>;` is no block label here
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction()} ORDER;`), ['HANA-SYN-025:ORDER']);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction()} JOIN u;`), ['HANA-SYN-025:u']);
  assert.deepEqual(blamed('hanasql', doBlock(`lt = SELECT a FROM ${sqlFunction()} ORDER BY ;`)), ['HANA-SYN-025:ORDER BY']);
  // the query around the inner block is the statement of the outer one
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction(`SELECT a FROM ${sqlFunction()} GROUP BY `)} WHERE a > 0;`), ['HANA-SYN-025:GROUP BY']);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction(`SELECT a FROM ${sqlFunction()} WHERE a > 0`)} ORDER BY ;`), ['HANA-SYN-025:ORDER BY']);
});

test('complete clauses after the END of an SQL FUNCTION are valid', () => {
  const inner = `SELECT a FROM ${sqlFunction()} AS x WHERE x.a > 0 ORDER BY x.a`;
  for (const after of ['', 'x', 'AS x', 'WHERE a > 0', 'GROUP BY a', 'x GROUP BY x.a HAVING COUNT(*) > 1 ORDER BY x.a DESC LIMIT 1',
    'AS x JOIN u ON u.a = x.a', ', u WHERE u.a = 1', 'UNION ALL SELECT 2 FROM dummy ORDER BY 1', 'WITH HINT (NO_INLINE)']) {
    for (const query of [undefined, inner]) {
      const src = `SELECT * FROM ${sqlFunction(query)} ${after};`;
      assert.deepEqual(blamed('hanasql', src), [], src);
      assert.deepEqual(blamed('hanasql', doBlock(`lt = ${src}`)), [], src);
    }
  }
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction().replace('FUNCTION', 'FUNCTION (IN p INTEGER => 1)')} ORDER BY a;`), []);
});

test('HANA-SYN-027: the clause order goes on after the END of an SQL FUNCTION', () => {
  const messages = (src: string): string[] => syntaxDiags('hanasql', src).map((d) => `${d.ruleId}@${d.start} ${d.message}`);
  const wrong = "Unexpected 'WHERE' clause after 'ORDER BY' in SELECT query.";
  const twice = "Duplicate 'WHERE' clause in SELECT query.";
  const inner = `SELECT a FROM ${sqlFunction()} ORDER BY a`;
  for (const block of [sqlFunction(), sqlFunction(inner), sqlFunction().replace('BEGIN', 'BEGIN DECLARE n INTEGER = CASE WHEN 1 = 1 THEN 1 END; IF n = 1 THEN n = 2; END IF;')]) {
    for (const [open, close] of [['', ''], ['SELECT a FROM (', ') x WHERE x.a > 0 ORDER BY x.a'], ['DO BEGIN lt = ', '; END']]) {
      for (const [clauses, message] of [['ORDER BY a WHERE a > 0', wrong], ['WHERE a > 0 GROUP BY a WHERE a > 1', twice], ['y ORDER BY y.a WHERE y.a > 0', wrong]]) {
        const src = `${open}SELECT a FROM ${block} ${clauses}${close};`;
        const at = src.lastIndexOf('WHERE', src.length - close.length - 1);
        assert.deepEqual(messages(src), [`HANA-SYN-027@${at} ${message}`], src);
      }
    }
  }
  // in the block, and in the query around it before the block
  for (const query of ['SELECT 1 AS a FROM dummy ORDER BY a WHERE 1 = 1', 'SELECT a FROM (SELECT 1 AS a FROM dummy ORDER BY a WHERE 1 = 1) z']) {
    const src = `SELECT a FROM (SELECT a FROM ${sqlFunction(query)} WHERE a > 0) x ORDER BY a;`;
    assert.deepEqual(messages(src), [`HANA-SYN-027@${src.indexOf('WHERE')} ${wrong}`], src);
  }
  assert.deepEqual(messages(`SELECT a FROM ${sqlFunction()} ORDER BY a; SELECT a FROM t WHERE a > 0;`), []);
});

test('the statements of an SQL FUNCTION block keep their own diagnostics', () => {
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction('SELECT 1 AS a FROM dummy ORDER BY ')} ORDER BY a;`), ['HANA-SYN-025:ORDER BY']);
  // one missing `,` in the block is reported once
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction('SELECT 1 2 AS a FROM dummy')} ORDER BY a;`), ['HANA-SYN-023:2']);
  // the block's last statement without its `;`
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction().replace('; END', ' END')} WHERE a > 0;`), ['HANA-SYN-025:END']);
});

// ---------------------------------------------------------------------------
// SQL FUNCTION blocks: delimiters, END FOR and the context of the statements
// ---------------------------------------------------------------------------

const CONTROL = 'DECLARE n INTEGER = 1; DECLARE i INTEGER; IF n = 1 THEN n = 2; END IF; FOR i IN 1..3 DO n = n + 1; END FOR; WHILE n < 9 DO n = CASE WHEN n = 1 THEN 5 ELSE n + 1 END; END WHILE;';
/** An `SQL FUNCTION` block with `statements` before its `RETURN`. */
const functionWith = (statements: string, query?: string): string => sqlFunction(query).replace('BEGIN', `BEGIN ${statements}`);

test('an SQL FUNCTION block in parentheses, before a FOR clause and with control flow is valid', () => {
  const blocks = [sqlFunction(), functionWith(CONTROL), functionWith(CONTROL, `SELECT a FROM (SELECT a FROM ${functionWith(CONTROL)} FOR JSON) x`)];
  for (const block of blocks) {
    for (const query of [
      `SELECT a FROM ${block}`,
      `SELECT a FROM (SELECT a FROM ${block}) x`,
      `SELECT a FROM ((SELECT a FROM ${block} y WHERE y.a > 0)) x WHERE x.a > 0 ORDER BY x.a`,
      `SELECT a, (SELECT MAX(a) FROM ${block}) AS m, b FROM t WHERE a IN (SELECT a FROM ${block}) AND b > 1`,
      `WITH q AS (SELECT a FROM ${block}) SELECT a FROM q`,
      `SELECT x.a FROM t JOIN (SELECT a FROM ${block} s) x ON x.a = t.a, (SELECT a FROM ${block}) z`,
      `SELECT a FROM ${block} FOR UPDATE`,
      `SELECT a FROM ${block}\nFOR UPDATE`,
      `SELECT a FROM ${block} FOR SHARE LOCK`,
      `SELECT a FROM ${block} FOR JSON`,
      `SELECT a FROM ${block} FOR XML`,
      `SELECT a FROM ${block.replace('FUNCTION', `FUNCTION (IN p INTEGER => (SELECT MAX(a) FROM ${sqlFunction()}))`)}`,
    ]) {
      for (const src of [
        `${query};\nSELECT 1 FROM dummy;`,
        doBlock(`DECLARE k INTEGER = 1;\nlt = ${query};\nk = 2;`),
        doBlock(`DECLARE j INTEGER;\nFOR j IN 1..2 DO\nlt = ${query};\nEND FOR;`),
        `CREATE PROCEDURE p () AS BEGIN lt = ${query}; END;`,
      ]) assert.deepEqual(blamed('hanasql', src), [], src);
    }
  }
});

test('an empty ORDER BY after an SQL FUNCTION block in parentheses or with control flow is reported', () => {
  for (const src of [
    `SELECT a FROM (SELECT a FROM ${sqlFunction()}) x ORDER BY ;`,
    `SELECT a FROM (SELECT a FROM ${sqlFunction()} ORDER BY ) x;`,
    `SELECT a FROM ${functionWith(CONTROL)} ORDER BY ;`,
    `SELECT a FROM ${sqlFunction()} ORDER BY FOR UPDATE;`,
    // in the block itself
    `SELECT a FROM (SELECT a FROM ${sqlFunction('SELECT 1 AS a FROM dummy ORDER BY ')}) x;`,
  ]) {
    assert.deepEqual(blamed('hanasql', src), ['HANA-SYN-025:ORDER BY'], src);
    assert.deepEqual(blamed('hanasql', doBlock(`lt = ${src}`)), ['HANA-SYN-025:ORDER BY'], src);
  }
});

test('a missing or stray ) around or in an SQL FUNCTION block is reported once', () => {
  const messages = (src: string): string[] => syntaxDiags('hanasql', src).map((d) => `${d.ruleId}@${d.start} ${d.message}`);
  const around = `SELECT a FROM (SELECT a FROM ${sqlFunction()} x`;
  assert.deepEqual(messages(`${around};\nSELECT 1 FROM dummy;`), [`HANA-SYN-003@${around.length} Missing ')' before ';' to close '('.`]);
  assert.deepEqual(messages(around), [`HANA-SYN-003@${around.indexOf('(')} Missing ')' at the end of the text to close '('.`]);
  const inBlock = `SELECT a FROM (SELECT a FROM ${sqlFunction('SELECT ABS(1 AS a FROM dummy')}) x;`;
  assert.deepEqual(messages(inBlock), [`HANA-SYN-003@${inBlock.indexOf('AS a')} Missing ')' before 'AS' to close '('.`]);
  const header = inBlock.replace('ABS(1', '1').replace('INTEGER)', 'INTEGER');
  assert.deepEqual(messages(header), [`HANA-SYN-003@${header.indexOf('BEGIN')} Missing ')' before 'BEGIN' to close '('.`]);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction()}) x;`), ['HANA-SYN-003:)']);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM (SELECT a FROM ${sqlFunction('SELECT 1) AS a FROM dummy')}) x;`), ['HANA-SYN-003:)']);
});

test('END FOR that closes no loop is reported, also after an SQL FUNCTION', () => {
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${sqlFunction()} FOR;`), ['HANA-SYN-020:END FOR', 'HANA-SYN-020:BEGIN']);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM ${functionWith('END FOR;')};`), ['HANA-SYN-020:END FOR']);
  assert.deepEqual(blamed('hanasql', doBlock('DECLARE x INTEGER;\nx = 1;\nEND FOR;')), ['HANA-SYN-020:END FOR']);
  // the FOR loop is open: its END FOR misses the ;
  assert.deepEqual(blamed('hanasql', doBlock('DECLARE x, i INTEGER;\nFOR i IN 1..2 DO\nx = 1;\nEND FOR UPDATE t SET a = 1;')), ['HANA-SYN-025:UPDATE']);
  assert.deepEqual(blamed('hanasql', `SELECT a FROM (SELECT a FROM ${functionWith('DECLARE n INTEGER; IF 1 = 1 THEN n = 1;')}) x;`), ['HANA-SYN-020:END']);
});

test('HANA-SYN-029: the block of an SQL FUNCTION is the body of a function', () => {
  const context = (statements: string, src = `SELECT a FROM ${functionWith(statements)};`): string[] => blamed('hanasql', src);
  // outside any block
  assert.deepEqual(context('', 'IF 1 = 1 THEN x = 1; END IF;'), ['HANA-SYN-029:IF']);
  assert.deepEqual(context('', `SELECT a FROM (SELECT a FROM ${functionWith(CONTROL)}) x;\nDECLARE y INTEGER;`), ['HANA-SYN-029:DECLARE']);
  // read-only, in the DO block around it not
  assert.deepEqual(context('CREATE TABLE z (a INTEGER);'), ['HANA-SYN-029:CREATE']);
  assert.deepEqual(context('INSERT INTO z VALUES (1); COMMIT;'), ['HANA-SYN-029:INSERT', 'HANA-SYN-029:COMMIT']);
  assert.deepEqual(context('', doBlock(`lt = SELECT a FROM ${sqlFunction()};\nINSERT INTO z VALUES (1);\nCOMMIT;`)), []);
  // RETURN
  assert.deepEqual(context('', 'SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN DECLARE n INTEGER; END;'), ['HANA-SYN-029:END']);
  assert.deepEqual(context('', 'SELECT r FROM SQL FUNCTION RETURNS r INTEGER BEGIN r = 1; END;'), []);
  assert.deepEqual(context('', 'SELECT a FROM SQL FUNCTION RETURNS "S"."tt" BEGIN RETURN SELECT 1 AS a FROM dummy; END;'), []);
  assert.deepEqual(context('', doBlock(`lt = SELECT a FROM ${sqlFunction()};\nRETURN 1;`)), ['HANA-SYN-029:RETURN']);
  // the loop around the query is no loop of the block
  assert.deepEqual(context('', doBlock(`DECLARE i INTEGER;\nFOR i IN 1..2 DO\nlt = SELECT a FROM ${functionWith('IF 1 = 1 THEN BREAK; END IF;')};\nBREAK;\nEND FOR;`)), ['HANA-SYN-029:BREAK']);
});
