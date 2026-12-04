import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS, type AnalyzerDiagnostic } from '../src/analyzer/types';

function syntaxDiags(text: string): AnalyzerDiagnostic[] {
  return analyzeDocument({
    languageId: 'hanasql',
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  }).filter((d) => d.category === 'syntax');
}

/** `RULE:blamed-text:message` for every syntax diagnostic. */
function blamed(text: string): string[] {
  return syntaxDiags(text).map((d) => `${d.ruleId}:${text.slice(d.start, d.end)}:${d.message}`);
}

const doBlock = (body: string): string => `DO BEGIN\n${body}\n  SELECT 1 FROM DUMMY;\nEND;`;

test('exception handler header: a missing or misspelled word', () => {
  const cases: Array<[string, string, string[]]> = [
    [
      '  DECLARE HANDLER FOR SQLEXCEPTION RESIGNAL;',
      "HANA-SYN-025:HANDLER:Incomplete exception handler: missing 'EXIT' or 'CONTINUE' before 'HANDLER'.",
      ["Insert 'EXIT'*", "Insert 'CONTINUE'"],
    ],
    ['  DECLARE EXIT FOR SQLEXCEPTION RESIGNAL;', "HANA-SYN-025:EXIT:Incomplete exception handler: missing 'HANDLER' after 'EXIT'.", ["Insert 'HANDLER'*"]],
    ['  DECLARE CONTINUE FOR SQLEXCEPTION RESIGNAL;', "HANA-SYN-025:CONTINUE:Incomplete exception handler: missing 'HANDLER' after 'CONTINUE'.", ["Insert 'HANDLER'*"]],
    ['  DECLARE EXIT HANDLER SQLEXCEPTION RESIGNAL;', "HANA-SYN-025:HANDLER:Incomplete exception handler: missing 'FOR' after 'HANDLER'.", ["Insert 'FOR'*"]],
    ['  DECLARE EXIT HANDLER FRO SQLEXCEPTION RESIGNAL;', "HANA-SYN-021:FRO:Unknown keyword 'FRO' after 'HANDLER'. Did you mean 'FOR'?", ["Replace 'FRO' with 'FOR'*"]],
    ['  DECLARE EXIT HANDLR FOR SQLEXCEPTION RESIGNAL;', "HANA-SYN-021:HANDLR:Unknown keyword 'HANDLR' after 'EXIT'. Did you mean 'HANDLER'?", ["Replace 'HANDLR' with 'HANDLER'*"]],
    ['  DECLARE EXITT HANDLER FOR SQLEXCEPTION RESIGNAL;', "HANA-SYN-021:EXITT:Unknown keyword 'EXITT' before 'HANDLER'. Did you mean 'EXIT'?", ["Replace 'EXITT' with 'EXIT'*"]],
  ];
  for (const [body, expected, fixes] of cases) {
    const src = doBlock(body);
    assert.deepEqual(blamed(src), [expected], src);
    const d = syntaxDiags(src)[0];
    assert.deepEqual(d.fixes.map((f) => `${f.title}${f.isPreferred ? '*' : ''}`), fixes, src);
    for (const f of d.fixes) assert.deepEqual(blamed(applyTextEdits(src, f.edits)), [], `${f.title}: ${src}`);
  }
});

test('exception handler header: conditions and the handler statement', () => {
  const cases: Array<[string, string]> = [
    ['  DECLARE EXIT HANDLER FOR RESIGNAL;', "HANA-SYN-025:FOR:Incomplete exception handler: missing condition after 'FOR'."],
    ['  DECLARE EXIT HANDLER FOR;', "HANA-SYN-025:FOR:Incomplete exception handler: missing condition after 'FOR'."],
    ['  DECLARE EXIT HANDLER FOR BEGIN\n    SELECT 1 FROM DUMMY;\n  END;', "HANA-SYN-025:FOR:Incomplete exception handler: missing condition after 'FOR'."],
    ['  DECLARE EXIT HANDLER FOR UPDATE t SET a = 1;', "HANA-SYN-025:FOR:Incomplete exception handler: missing condition after 'FOR'."],
    ['  DECLARE EXIT HANDLER FOR SQLEXCEPTION, RESIGNAL;', "HANA-SYN-025:,:Incomplete exception handler: missing condition after ','."],
    ['  DECLARE EXIT HANDLER FOR SQLEXCEPTION;', "HANA-SYN-025:SQLEXCEPTION:Incomplete exception handler: missing handler statement after 'SQLEXCEPTION'."],
    ['  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE RESIGNAL;', "HANA-SYN-025:SQL_ERROR_CODE:Incomplete exception handler: missing error code after 'SQL_ERROR_CODE'."],
    [
      '  DECLARE EXIT HANDLER FOR FROM RESIGNAL;',
      "HANA-SYN-042:FROM:Unexpected 'FROM' in exception handler condition; expected 'SQLEXCEPTION', 'SQLWARNING', 'SQL_ERROR_CODE <n>' or a condition name.",
    ],
    [
      "  DECLARE EXIT HANDLER FOR 'x' RESIGNAL;",
      "HANA-SYN-042:'x':Unexpected ''x'' in exception handler condition; expected 'SQLEXCEPTION', 'SQLWARNING', 'SQL_ERROR_CODE <n>' or a condition name.",
    ],
  ];
  for (const [body, expected] of cases) assert.deepEqual(blamed(doBlock(body)), [expected], body);
  // The action after a missing condition is still checked as a statement.
  assert.deepEqual(
    blamed(doBlock('  DECLARE EXIT HANDLER FOR BEGIN\n    SELECT a FROM t x y;\n  END;')).map((b) => b.slice(0, b.indexOf(':', 13))),
    ['HANA-SYN-025:FOR', 'HANA-SYN-042:y']
  );
});

test('variable declaration: a missing or broken data type', () => {
  const cases: Array<[string, string]> = [
    ['  DECLARE x;', "HANA-SYN-025:x:Incomplete variable declaration: missing data type after 'x'."],
    ['  DECLARE EXIT;', "HANA-SYN-025:EXIT:Incomplete variable declaration: missing data type after 'EXIT'."],
    ['  DECLARE x FOR SQLEXCEPTION RESIGNAL;', "HANA-SYN-025:x:Incomplete variable declaration: missing data type after 'x'."],
    ['  DECLARE x = 1;', "HANA-SYN-025:x:Incomplete variable declaration: missing data type after 'x'."],
    ['  DECLARE x DEFAULT 1;', "HANA-SYN-025:x:Incomplete variable declaration: missing data type after 'x'."],
    ['  DECLARE c CONSTANT = 1;', "HANA-SYN-025:CONSTANT:Incomplete variable declaration: missing data type after 'CONSTANT'."],
    ['  DECLARE x FOO BAR BAZ;', "HANA-SYN-042:BAR:Unexpected 'BAR' after the data type of 'x'; expected 'NOT NULL', 'DEFAULT', '=' or ';'."],
    ['  DECLARE x INT 0;', "HANA-SYN-042:0:Unexpected '0' after the data type of 'x'; expected 'NOT NULL', 'DEFAULT', '=' or ';'."],
    ['  DECLARE i j INTEGER;', "HANA-SYN-023:j:Expected ',' before 'j' in DECLARE name list."],
    ['  DECLARE a b, c INT;', "HANA-SYN-023:b:Expected ',' before 'b' in DECLARE name list."],
  ];
  for (const [body, expected] of cases) assert.deepEqual(blamed(doBlock(body)), [expected], body);
  const comma = doBlock('  DECLARE i j INTEGER;');
  assert.deepEqual(blamed(applyTextEdits(comma, syntaxDiags(comma)[0].fixes[0].edits)), []);
  // A statement on the next line is a missing `;`, also after a pragma line.
  assert.deepEqual(blamed(doBlock('  DECLARE x INT\n  SELECT 2 FROM DUMMY;')).map((b) => b.split(':').slice(0, 2).join(':')), ['HANA-SYN-025:SELECT']);
  assert.deepEqual(
    blamed(doBlock("  DECLARE x INT\n  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')\n  DECLARE y INT;")).map((b) => b.split(':').slice(0, 2).join(':')),
    ['HANA-SYN-025:DECLARE']
  );
});

test('valid declarations and handlers stay clean', () => {
  const src = [
    'DO BEGIN',
    '  DECLARE my_cond CONDITION FOR SQL_ERROR_CODE 10001;',
    '  DECLARE t my_schema.my_tt;',
    '  DECLARE t2 "MY_TT";',
    '  DECLARE t3 TABLE (a INT) SEARCH KEY (a);',
    '  DECLARE t4 TABLE LIKE :t3;',
    '  DECLARE a INT ARRAY;',
    "  DECLARE n NVARCHAR(10) ARRAY = ARRAY('x');",
    '  DECLARE c CONSTANT INT = 1;',
    '  DECLARE d DECIMAL(10, 2) NOT NULL DEFAULT 0;',
    '  DECLARE ch CHAR(1);',
    '  DECLARE v AUTO = 1.0;',
    '  DECLARE r ROW (a INT, b NVARCHAR(5));',
    '  DECLARE r2 ROW LIKE :t3;',
    '  DECLARE l LIKE :t3.a;',
    '  DECLARE exit INT;',
    '  DECLARE CURSOR c1 FOR SELECT 1 AS a FROM DUMMY;',
    '  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, my_cond BEGIN',
    '    SELECT 1 FROM DUMMY;',
    '  END;',
    '  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION, SQLWARNING RESIGNAL;',
    '  SELECT :c, :d, :a, :v, :ch, :n, :exit FROM DUMMY;',
    'END;',
  ].join('\n');
  assert.deepEqual(blamed(src), []);
  // A condition named like a statement keyword, followed by the action
  assert.deepEqual(blamed(doBlock('  DECLARE close CONDITION;\n  DECLARE EXIT HANDLER FOR close RESIGNAL;')), []);
});
