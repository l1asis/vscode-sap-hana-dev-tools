import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ANALYZER_LANGUAGES, analyzeDocument } from '../src/analyzer/dispatch';
import { parseJsonAstWithErrors } from '../src/analyzer/json-parser';
import { applyTextEdits, DEFAULT_ANALYZER_OPTIONS } from '../src/analyzer/types';
import { sampleLanguageId, walkSamples } from './helpers/samples';

const ROOT = fs.existsSync(path.join(__dirname, '..', 'samples'))
  ? path.join(__dirname, '..')
  : path.resolve(__dirname, '../..');

function syntaxDiags(languageId: string, text: string) {
  return analyzeDocument({
    languageId,
    text,
    options: { ...DEFAULT_ANALYZER_OPTIONS, security: false, performance: false, migration: false, calculationView: false, syntax: true },
  });
}

function lineOfOffset(src: string, offset: number): number {
  return src.slice(0, offset).split('\n').length;
}

test('HANA-SYN-001..003: SQL, SQLScript, CDS & KV lexical and delimiter errors', () => {
  // Unterminated single-quoted SQL string (including trailing doubled escape '' without closing quote)
  const str1 = syntaxDiags('hanasql', "SELECT 'unclosed FROM DUMMY;");
  assert.ok(str1.some((d) => d.ruleId === 'HANA-SYN-001' && d.severity === 'error'));

  const strEsc = syntaxDiags('hanasql', "SELECT 'it'' FROM DUMMY;");
  assert.ok(strEsc.some((d) => d.ruleId === 'HANA-SYN-001'));

  // Valid multiline SQL string and escaped quotes pass cleanly
  assert.deepEqual(
    syntaxDiags('hanasql', "SELECT 'line 1\nit''s valid' AS \"MY\"\"COL\" FROM DUMMY;"),
    []
  );

  // Unterminated block comment
  const cmt = syntaxDiags('hanasql', 'SELECT 1 FROM DUMMY; /* never closed');
  assert.ok(cmt.some((d) => d.ruleId === 'HANA-SYN-002'));

  // Unterminated quoted identifier
  const qid = syntaxDiags('hanasql', 'SELECT "BROKEN FROM DUMMY;');
  assert.ok(qid.some((d) => d.ruleId === 'HANA-SYN-001'));

  // Unmatched & unclosed delimiters inside -- hanasql-format off regions MUST still be checked
  const formatOffErr = syntaxDiags(
    'hanasql',
    '-- hanasql-format off\nSELECT (1 + 2 FROM DUMMY;\n-- hanasql-format on\n'
  );
  assert.ok(formatOffErr.some((d) => d.ruleId === 'HANA-SYN-003'));

  const mismatch = syntaxDiags('hanasql', 'SELECT ([1] ) FROM DUMMY;');
  assert.deepEqual(mismatch, []);
  const badMatch = syntaxDiags('hanasql', 'SELECT ([1)] FROM DUMMY;');
  assert.ok(badMatch.some((d) => d.ruleId === 'HANA-SYN-003'));

  // CDS raw expression bracket `![...]`
  const cdsErr = syntaxDiags('hdbcds', "context M { entity E { x : Integer = ![1 + 2; }; };");
  assert.ok(cdsErr.some((d) => d.ruleId === 'HANA-SYN-001'));

  // `.hdbmigrationtable` isolates syntax errors per `== version` section
  const migValid = syntaxDiags(
    'hdbmigrationtable',
    '== version=1\nCOLUMN TABLE "T" ("ID" INTEGER)\n== migration=2\nALTER TABLE "T" ADD ("NAME" NVARCHAR(50));\n'
  );
  assert.deepEqual(migValid, []);

  const migErr = syntaxDiags(
    'hdbmigrationtable',
    '== version=1\nCOLUMN TABLE "T" ("ID" INTEGER)\n== migration=2\nALTER TABLE "T" ADD ("NAME" NVARCHAR(50);\n'
  );
  assert.ok(migErr.some((d) => d.ruleId === 'HANA-SYN-003'));
});

test('HANA-SYN-010 & HANA-SYN-011: JSON/JSONC parser diagnostics, QuickFix & recovery AST', () => {
  // Missing colon
  const noColon = syntaxDiags('xsaccess', '{ "exposed" true }');
  assert.ok(noColon.some((d) => d.ruleId === 'HANA-SYN-010' && /colon|':'/i.test(d.message)));

  // Missing comma in standard JSON
  const noComma = syntaxDiags('xsaccess', '{\n  "exposed": true\n  "prevent_xsrf": true\n}');
  assert.ok(noComma.some((d) => d.ruleId === 'HANA-SYN-010' && /comma|','/i.test(d.message)));

  // Documented `.xssqlcc` missing comma tolerance + `.xsapp` empty marker tolerance
  assert.deepEqual(syntaxDiags('xssqlcc', '{\n  "description": "Admin"\n  "role_for_auto_user": "ADMIN"\n}'), []);
  assert.deepEqual(syntaxDiags('xsapp', ''), []);
  assert.deepEqual(syntaxDiags('xsapp', '   '), []);

  // JSONC comments allowed cleanly, unclosed `/*` flagged
  assert.deepEqual(syntaxDiags('hdiconfig', '{\n  // valid comment\n  "file_suffixes": { /* ok */ }\n}'), []);
  const jsonUnclosedCmt = syntaxDiags('hdiconfig', '{ "a": 1 /* oops }');
  assert.ok(jsonUnclosedCmt.some((d) => d.ruleId === 'HANA-SYN-010'));

  // Unquoted key, single quotes, unclosed string, trailing tokens, unclosed brace
  assert.ok(syntaxDiags('hdbgrants', '{ object_owner: {} }').some((d) => d.ruleId === 'HANA-SYN-010'));
  assert.ok(syntaxDiags('xsaccess', "{ 'exposed': true }").some((d) => d.ruleId === 'HANA-SYN-010'));
  assert.ok(syntaxDiags('xsaccess', '{ "exposed": "oops\n}').some((d) => d.ruleId === 'HANA-SYN-010'));
  assert.ok(syntaxDiags('xsaccess', '{ "exposed": true } garbage').some((d) => d.ruleId === 'HANA-SYN-010'));
  assert.ok(syntaxDiags('xsaccess', '{ "exposed": [1, 2 }').some((d) => d.ruleId === 'HANA-SYN-010'));

  // HANA-SYN-011 Trailing comma + QuickFix roundtrip + downstream security recovery on `.xsaccess`
  const badXsaccess = '{\n  "exposed": true,\n  "authentication": null,\n}';
  const allDiags = analyzeDocument({ languageId: 'xsaccess', text: badXsaccess });
  const trailing = allDiags.find((d) => d.ruleId === 'HANA-SYN-011');
  assert.ok(trailing, 'Expected HANA-SYN-011 for trailing comma');
  assert.equal(trailing.fixes.length, 1);
  // Downstream HANA-SEC-020 still fires via recovery AST!
  assert.ok(allDiags.some((d) => d.ruleId === 'HANA-SEC-020'), 'Recovery AST must preserve downstream security rules');

  const fixed = applyTextEdits(badXsaccess, trailing.fixes[0].edits);
  assert.deepEqual(syntaxDiags('xsaccess', fixed), []);

  // HDI JSON `.hdbrole` vs Classic `.hdbrole`
  const badHdiRole = '{ "role": { "name": "R", } }';
  assert.ok(syntaxDiags('hdbrole', badHdiRole).some((d) => d.ruleId === 'HANA-SYN-011'));
  const parsed = parseJsonAstWithErrors(badHdiRole);
  assert.ok(parsed.ast !== null && parsed.ast.kind === 'object');
});

test('HANA-SYN-020: SQLScript compound blocks, CASE..END, IF EXISTS & loops', () => {
  // Valid complex procedure with CASE..END, DECLARE EXIT HANDLER FOR, FOR IN DO..END FOR, IF EXISTS
  const validProc = [
    'CREATE PROCEDURE "DEMO_PROC" (IN p_id INT) AS',
    'BEGIN',
    '  DECLARE i INT;',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION SELECT ::SQL_ERROR_CODE FROM DUMMY;',
    '  DROP TABLE IF EXISTS #TMP;',
    '  IF :p_id > 0 THEN',
    '    SELECT SUM(CASE WHEN A = 1 THEN 1 ELSE 0 END) FROM DUMMY;',
    '  ELSEIF :p_id = 0 THEN',
    '    SELECT CASE WHEN A = 1 THEN \'x\' ELSE \'y\' END FROM DUMMY;',
    '  ELSE',
    '    FOR i IN 1 .. 3 DO',
    '      WHILE :i < 2 DO',
    '        SELECT :i FROM DUMMY;',
    '      END WHILE;',
    '    END FOR;',
    '  END IF;',
    'END;',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hanasql', validProc), []);
  const validHdiProc = validProc.replace(/^CREATE /, '').replace(/END;$/, 'END');
  assert.deepEqual(syntaxDiags('hdbprocedure', validHdiProc), []);

  // Valid LANGUAGE R procedure body skipped safely
  assert.deepEqual(
    syntaxDiags('hdbprocedure', 'PROCEDURE "R_PROC" (OUT res "T") LANGUAGE R READS SQL DATA AS\nBEGIN\n  res <- data.frame(x = \'a)\')\nEND'),
    []
  );

  // Unclosed BEGIN
  const unclosedBegin = syntaxDiags('hanasql', 'CREATE PROCEDURE P() AS BEGIN SELECT 1 FROM DUMMY;');
  assert.ok(unclosedBegin.some((d) => d.ruleId === 'HANA-SYN-020'));

  // Missing END IF before END
  const unclosedIf = syntaxDiags('hanasql', 'CREATE PROCEDURE P() AS BEGIN\n  IF 1 = 1 THEN SELECT 1 FROM DUMMY;\nEND;');
  assert.ok(unclosedIf.some((d) => d.ruleId === 'HANA-SYN-020' && d.message.includes('END IF')));

  // Stray END
  const strayEnd = syntaxDiags('hanasql', 'SELECT 1 FROM DUMMY; END;');
  assert.ok(strayEnd.some((d) => d.ruleId === 'HANA-SYN-020'));

  // Mismatched END FOR vs END WHILE
  const mismatchLoop = syntaxDiags('hdbprocedure', 'PROCEDURE P() AS BEGIN\n  FOR i IN 1..3 DO\n    SELECT :i FROM DUMMY;\n  END WHILE;\nEND');
  assert.ok(mismatchLoop.some((d) => d.ruleId === 'HANA-SYN-020'));
});

test('HANA-SYN-020: the END of GENERATED ALWAYS AS ROW END closes no block', () => {
  const blamed = (src: string): string[] =>
    syntaxDiags('hanasql', src)
      .filter((d) => d.category === 'syntax')
      .map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);
  const createTable = [
    'CREATE COLUMN TABLE bookings (',
    '  booking_id INT PRIMARY KEY,',
    '  live_from TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW START,',
    '  live_to TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END,',
    '  PERIOD FOR SYSTEM_TIME (live_from, live_to))',
    'WITH SYSTEM VERSIONING HISTORY TABLE bookings_history;',
  ].join('\n');
  const alterTable = 'ALTER TABLE bookings_draft ADD (live_to TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END);';
  const inBlock = `DO BEGIN\n  ${alterTable}\n  ${createTable.replace(/\n/g, '\n  ')}\n  SELECT 1 FROM DUMMY;\nEND;`;
  for (const src of [createTable, alterTable, inBlock]) assert.deepEqual(blamed(src), [], src);

  // A real stray END after such a column is still reported, once.
  assert.deepEqual(blamed(`${alterTable}\nEND;`), ['HANA-SYN-020:END']);
  assert.deepEqual(blamed(`${inBlock}\nEND;`), ['HANA-SYN-020:END']);
  // Only `AS ROW END` is exempt: a CASE expression ending in a column named `row` still closes.
  assert.deepEqual(blamed('SELECT CASE WHEN a = 1 THEN 0 ELSE row END AS r FROM t;'), []);
  assert.deepEqual(blamed('DO BEGIN\n  SELECT CASE WHEN a = 1 THEN 0 ELSE row END AS r FROM t;\nEND;'), []);
});

test('GENERATED ALWAYS AS ROW END in a routine body keeps the body whole (HANA-LINT-001 / 005 / 006)', () => {
  const lint = (src: string): string[] =>
    analyzeDocument({ languageId: 'hanasql', text: src })
      .filter((d) => /^HANA-(?:SYN|LINT)-/.test(d.ruleId))
      .map((d) => `${d.ruleId}:${src.slice(d.start, d.end)}`);
  // The symbol scan reads past the column to the uses of `v` and `a`.
  const proc = [
    'CREATE PROCEDURE archive_bookings (IN a INT) AS',
    'BEGIN',
    '  DECLARE v INT;',
    '  CREATE COLUMN TABLE b (s TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW START, e TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END, PERIOD FOR SYSTEM_TIME (s, e)) WITH SYSTEM VERSIONING HISTORY TABLE bh;',
    '  v = :a + 1;',
    '  SELECT :v FROM DUMMY;',
    'END;',
  ].join('\n');
  assert.deepEqual(lint(proc), []);
  // The handler body ends at its own END, so its RESIGNAL is seen.
  const handler = [
    'CREATE PROCEDURE widen_bookings AS',
    'BEGIN',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION',
    '  BEGIN',
    '    ALTER TABLE b ADD (e TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END);',
    '    RESIGNAL;',
    '  END;',
    '  SELECT 1 FROM DUMMY;',
    'END;',
  ].join('\n');
  assert.deepEqual(lint(handler), []);
});

test('HANA-SYN-021 & HANA-SYN-022: anchored header keyword typos, QuickFixes & Classic KV', () => {
  // User's exact scenario: `CREATE FUNC` / root `FUNC` in `.hdbfunction`
  const badCreateFunc = 'CREATE FUNC "MY_FN"() RETURNS x INT AS BEGIN x = 1; END;';
  const diags1 = syntaxDiags('hanasql', badCreateFunc);
  const f1 = diags1.find((d) => d.ruleId === 'HANA-SYN-021');
  assert.ok(f1);
  assert.equal(f1.fixes[0]?.edits[0]?.newText, 'FUNCTION');
  assert.deepEqual(syntaxDiags('hanasql', applyTextEdits(badCreateFunc, f1.fixes[0].edits)), []);

  // Headerless HDI root typo
  const badHdiFn = 'FUNC "MY_FN"() RETURNS INT AS BEGIN RETURN 1; END';
  const diags2 = syntaxDiags('hdbfunction', badHdiFn);
  const f2 = diags2.find((d) => d.ruleId === 'HANA-SYN-021');
  assert.ok(f2 && f2.fixes[0]?.edits[0]?.newText === 'FUNCTION');

  // Column typo under CREATE / HDI table
  assert.ok(syntaxDiags('hdbtable', 'COLUM TABLE "T" ("ID" INT)').some((d) => d.ruleId === 'HANA-SYN-021'));
  assert.ok(syntaxDiags('hanasql', 'CREATE OR REPLACE PROCEDUR P() AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) => d.ruleId === 'HANA-SYN-021'));

  // CDS anchored declaration typo + QuickFix
  const badCds = 'namespace demo;\nentiy Customer {\n  key ID : Integer;\n};';
  const cdsDiags = syntaxDiags('hdbdd', badCds);
  const fCds = cdsDiags.find((d) => d.ruleId === 'HANA-SYN-021');
  assert.ok(fCds && fCds.fixes[0]?.edits[0]?.newText === 'entity');
  assert.deepEqual(syntaxDiags('hdbdd', applyTextEdits(badCds, fCds.fixes[0].edits)), []);

  // Classic `.hdbrole` typo
  assert.ok(syntaxDiags('hdbrole', 'rol demo::MyRole { }').some((d) => d.ruleId === 'HANA-SYN-021'));

  // NEGATIVE GUARDS: domain column/field/var names NEVER false-positive!
  assert.deepEqual(syntaxDiags('hanasql', 'SELECT FUNC, PROC, TABEL, ENTIY FROM MY_TABLE;'), []);
  assert.deepEqual(
    syntaxDiags('hanasql', 'CREATE PROCEDURE P() AS BEGIN DECLARE retern INT := 1; retern := :retern + 1; END;'),
    []
  );
  assert.deepEqual(syntaxDiags('hdbdd', 'namespace demo;\nentity E {\n  key entiy : String(10);\n};'), []);

  // Classic KV missing `=` and missing RHS value (`HANA-SYN-022`)
  assert.ok(
    syntaxDiags('hdbtable', 'table.schemaName = "S";\ntable.columns = [{ name = "ID"; sqlType INTEGER; }];').some(
      (d) => d.ruleId === 'HANA-SYN-022'
    )
  );
  assert.ok(
    syntaxDiags('hdbtable', 'table.schemaName "S";\ntable.tableType = COLUMNSTORE;').some((d) => d.ruleId === 'HANA-SYN-022')
  );
  assert.ok(syntaxDiags('hdbview', 'schema = ;\nquery = "SELECT 1 FROM DUMMY";').some((d) => d.ruleId === 'HANA-SYN-022'));

  // Valid Classic KV tolerances: missing final `;` in `.hdbview`, `.hdbti` colon keys, comma lists
  assert.deepEqual(
    syntaxDiags('hdbview', 'schema="S";\ndepends_on="S.A","S.B";\nquery="SELECT 1 FROM DUMMY";\npublic=false'),
    []
  );
  assert.deepEqual(
    syntaxDiags('hdbti', 'import = [{ table = "T"; schema = "S"; file = "p:f.csv"; keys = ["K":"V"]; }];'),
    []
  );
});

test('HANA-SYN-030..032: XSJS / XSJSLIB regex-aware lexical, delimiter & keyword typo rules', () => {
  // Unterminated string / template / interpolation / block comment / regex literal
  assert.ok(syntaxDiags('xsjs', 'var s = "hello\n$.response.setBody(s);').some((d) => d.ruleId === 'HANA-SYN-030'));
  assert.ok(syntaxDiags('xsjs', 'var t = `unclosed ${1 + 2};').some((d) => d.ruleId === 'HANA-SYN-030'));
  assert.ok(syntaxDiags('xsjs', 'var r = /[a-z\n;').some((d) => d.ruleId === 'HANA-SYN-030'));
  assert.ok(syntaxDiags('xsjslib', '/* unclosed').some((d) => d.ruleId === 'HANA-SYN-030'));

  // Unmatched & unclosed delimiters + `${...`
  assert.ok(syntaxDiags('xsjs', 'function f() { return [1, 2); }').some((d) => d.ruleId === 'HANA-SYN-031'));
  assert.ok(syntaxDiags('xsjs', 'function f() { return 1;').some((d) => d.ruleId === 'HANA-SYN-031'));
  assert.ok(syntaxDiags('xsjs', 'var t = `x ${a + (1}`;').some((d) => d.ruleId === 'HANA-SYN-031'));

  // Anchored JS keyword typos + QuickFix roundtrip
  const badXsjs = 'FUNC handleRequest(req) {\n  whlie (req.x) {\n    retern $.net.http.OK;\n  }\n}';
  const xsjsDiags = syntaxDiags('xsjs', badXsjs);
  const funcErr = xsjsDiags.find((d) => d.ruleId === 'HANA-SYN-032' && d.message.includes('FUNC'));
  assert.ok(funcErr && funcErr.fixes[0]?.edits[0]?.newText === 'function');
  assert.ok(xsjsDiags.some((d) => d.ruleId === 'HANA-SYN-032' && d.message.includes('whlie')));
  assert.ok(xsjsDiags.some((d) => d.ruleId === 'HANA-SYN-032' && d.message.includes('retern')));

  // Negative checks: regex char classes containing `'"{}[]/`, division, nested templates, `var func`, postfix ops
  const cleanXsjs = [
    'var func = 1;',
    'var ratio = (a + b) / 2;',
    'var clean = text.replace(/["\'{}\\[\\]/]/g, "");',
    'var nested = `outer ${`inner ${ratio}`}`;',
    'if (ratio > 0) /ok/.test(clean);',
    'function whlie(x) { return x; }',
    'whlie(ratio);',
    'var retern = [1, 2];',
    'retern[0]++;',
    'for (var i = 0; i < retern.length; i++) { ratio += retern[i]; }',
  ].join('\n');
  assert.deepEqual(syntaxDiags('xsjs', cleanXsjs), []);

  // HANA-SYN-033: XSJS missing comma in array & argument list + QuickFix roundtrip
  const badXsjsComma = 'var x = [1 2];\nvar y = JSON.stringify(a b);';
  const xsjsCommaDiags = syntaxDiags('xsjs', badXsjsComma).filter((d) => d.ruleId === 'HANA-SYN-033');
  assert.equal(xsjsCommaDiags.length, 2);
  const fixedXsjsComma = applyTextEdits(
    badXsjsComma,
    xsjsCommaDiags.flatMap((d) => d.fixes[0].edits)
  );
  assert.deepEqual(syntaxDiags('xsjs', fixedXsjsComma), []);
});

test('HANA-SYN-001 & HANA-SYN-023: real test.hdbfunction quote localization, missing commas & SQL edge cases', () => {
  const fnSample = fs.readFileSync(path.join(ROOT, 'samples', 'test.hdbfunction'), 'utf8');
  assert.deepEqual(syntaxDiags('hdbfunction', fnSample), []);

  const lineOfOffset = (src: string, offset: number): number =>
    src.slice(0, offset).split('\n').length;
  const lineOfSnippet = (src: string, snippet: string): number => {
    const idx = src.indexOf(snippet);
    assert.ok(idx >= 0, `Snippet not found in fixture: ${snippet}`);
    return lineOfOffset(src, idx);
  };

  // Missing closing quote on `"NAME"` highlights `"NAME` on its own line, NOT downstream `"IS_ACTIVE"`
  const missingClose = fnSample.replace('"NAME" AS "ITEM_NAME"', '"NAME AS "ITEM_NAME"');
  const closeDiags = syntaxDiags('hdbfunction', missingClose).filter((d) => d.ruleId === 'HANA-SYN-001');
  assert.equal(closeDiags.length, 1);
  assert.equal(lineOfOffset(missingClose, closeDiags[0].start), lineOfSnippet(missingClose, '"NAME AS'));
  assert.ok(closeDiags[0].start < missingClose.indexOf('"IS_ACTIVE"'));

  // Missing opening quote on `"NAME"` highlights `NAME"` on its own line, NOT `"IS_ACTIVE"`
  const missingOpen = fnSample.replace('"NAME" AS "ITEM_NAME"', 'NAME" AS "ITEM_NAME"');
  const openDiags = syntaxDiags('hdbfunction', missingOpen).filter((d) => d.ruleId === 'HANA-SYN-001');
  assert.equal(openDiags.length, 1);
  assert.equal(lineOfOffset(missingOpen, openDiags[0].start), lineOfSnippet(missingOpen, 'NAME" AS'));
  assert.equal(missingOpen.slice(openDiags[0].start, openDiags[0].end), 'NAME"');
  assert.match(openDiags[0].message, /missing opening/i);

  // Missing opening/closing quote in WHERE stays on WHERE line without swallowing `"IS_ACTIVE"`
  const brokenWhere = fnSample.replace('WHERE "PRICE"', 'WHERE "PRICE');
  const whereDiags = syntaxDiags('hdbfunction', brokenWhere).filter((d) => d.ruleId === 'HANA-SYN-001');
  assert.equal(whereDiags.length, 1);
  assert.equal(lineOfOffset(brokenWhere, whereDiags[0].start), lineOfSnippet(brokenWhere, 'WHERE "PRICE'));

  // Missing commas across parameters, DECIMAL args, RETURNS TABLE columns, and SELECT list + QuickFix roundtrip
  const commaMutations = [
    fnSample.replace('DECIMAL(3, 2),', 'DECIMAL(3, 2)'),
    fnSample.replace('DECIMAL(3, 2)', 'DECIMAL(3 2)'),
    fnSample.replace('"ITEM_NAME" NVARCHAR(100),', '"ITEM_NAME" NVARCHAR(100)'),
    fnSample.replace('"NAME" AS "ITEM_NAME",', '"NAME" AS "ITEM_NAME"'),
  ];
  for (const mutated of commaMutations) {
    const diags = syntaxDiags('hdbfunction', mutated);
    const commaErr = diags.find((d) => d.ruleId === 'HANA-SYN-023');
    assert.ok(commaErr, `Expected HANA-SYN-023 for mutation:\n${mutated}`);
    assert.equal(commaErr.fixes[0]?.title, "Insert ','");
    const fixed = applyTextEdits(mutated, commaErr.fixes[0].edits);
    assert.deepEqual(syntaxDiags('hdbfunction', fixed), []);
  }

  // Positive missing commas in SELECT, VALUES, INSERT, and Classic KV arrays
  assert.ok(syntaxDiags('hanasql', 'SELECT "NAME"\n "PRICE" * 1.1 FROM T;').some((d) => d.ruleId === 'HANA-SYN-023'));
  assert.ok(syntaxDiags('hanasql', 'SELECT "NAME" "A" "PRICE" FROM T;').some((d) => d.ruleId === 'HANA-SYN-023'));
  assert.ok(syntaxDiags('hanasql', 'INSERT INTO T ("A" "B") VALUES (1 2);').some((d) => d.ruleId === 'HANA-SYN-023'));
  const kvBadArr = 'table.schemaName = "S";\ntable.columns = [{ name = "A"; sqlType = INTEGER; }];\ntable.primaryKey.pkcolumns = ["A" "B"];';
  const kvComma = syntaxDiags('hdbtable', kvBadArr).find((d) => d.ruleId === 'HANA-SYN-023');
  assert.ok(kvComma);
  assert.deepEqual(syntaxDiags('hdbtable', applyTextEdits(kvBadArr, kvComma.fixes[0].edits)), []);

  // Negative SQL guards: implicit alias, typed literals, window functions, WITHIN GROUP, ARRAY subscripts
  const validComplexSql = [
    'SELECT "NAME" "ITEM_ALIAS", DATE \'2025-01-01\',',
    '  SUM("AMOUNT") OVER (PARTITION BY "DEPT" ORDER BY "ID" DESC),',
    '  STRING_AGG("NAME", \',\' ORDER BY "NAME") WITHIN GROUP (ORDER BY "NAME")',
    'FROM "T" WHERE "ARR"[1] = 1 GROUP BY "NAME", "AMOUNT", "DEPT", "ID";',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hanasql', validComplexSql), []);

  // Review fixes: JSON missing value before next property + CDS typo after `@Catalog.index: [...]`
  const missingJsonVal = '{\n  "exposed":\n  "authentication": []\n}';
  assert.ok(
    syntaxDiags('xsaccess', missingJsonVal).some(
      (d) => d.ruleId === 'HANA-SYN-010' && /expected property value/i.test(d.message)
    )
  );
  const jsonRecovery = parseJsonAstWithErrors(missingJsonVal);
  assert.ok(
    jsonRecovery.ast?.kind === 'object' &&
      jsonRecovery.ast.properties.some((p) => p.key === 'authentication')
  );

  const cdsAfterBracketAnnot = 'namespace demo;\n@Catalog.index: [{ name: \'I\', unique: true }]\nentiy Orders { key ID : Integer; };';
  const cdsTypos = syntaxDiags('hdbdd', cdsAfterBracketAnnot).filter((d) => d.ruleId === 'HANA-SYN-021');
  assert.equal(cdsTypos.length, 1);
  assert.equal(cdsTypos[0].fixes[0]?.edits[0]?.newText, 'entity');
  assert.deepEqual(syntaxDiags('hdbdd', applyTextEdits(cdsAfterBracketAnnot, cdsTypos[0].fixes[0].edits)), []);
});

test('HANA-SYN-003 / 010 / 031: nested delimiter blame localization & non-cascading recovery', () => {
  const fnSample = fs.readFileSync(path.join(ROOT, 'samples', 'test.hdbfunction'), 'utf8');
  const lineOfSnippet = (src: string, snippet: string): number => {
    const idx = src.indexOf(snippet);
    assert.ok(idx >= 0, `Snippet missing: ${snippet}`);
    return lineOfOffset(src, idx);
  };

  // 1. User's exact example: missing closing ')' in DECIMAL(3, 2 inside parameter list (...)
  const missingInnerClose = fnSample.replace('DECIMAL(3, 2)', 'DECIMAL(3, 2');
  const diags1 = syntaxDiags('hdbfunction', missingInnerClose);
  assert.equal(diags1.filter((d) => d.ruleId === 'HANA-SYN-023').length, 0, 'No cascading comma errors');
  const syn3a = diags1.filter((d) => d.ruleId === 'HANA-SYN-003');
  assert.equal(syn3a.length, 1);
  assert.equal(lineOfOffset(missingInnerClose, syn3a[0].start), lineOfSnippet(missingInnerClose, 'DECIMAL(3, 2'));

  // 2. Missing opening '(' in DECIMAL3, 2) inside parameter list (...)
  const missingInnerOpen = fnSample.replace('DECIMAL(3, 2)', 'DECIMAL3, 2)');
  const diags2 = syntaxDiags('hdbfunction', missingInnerOpen);
  assert.equal(diags2.filter((d) => d.ruleId === 'HANA-SYN-023').length, 0, 'No cascading comma errors');
  const syn3b = diags2.filter((d) => d.ruleId === 'HANA-SYN-003');
  assert.equal(syn3b.length, 1);
  assert.equal(lineOfOffset(missingInnerOpen, syn3b[0].start), lineOfSnippet(missingInnerOpen, 'DECIMAL3, 2)'));

  // 3. Same inside RETURNS TABLE (...) (`NVARCHAR(100,` and `NVARCHAR100),`)
  const missingTblClose = fnSample.replace('NVARCHAR(100)', 'NVARCHAR(100');
  const syn3c = syntaxDiags('hdbfunction', missingTblClose);
  assert.equal(syn3c.length, 1);
  assert.equal(syn3c[0].ruleId, 'HANA-SYN-003');
  assert.equal(lineOfOffset(missingTblClose, syn3c[0].start), lineOfSnippet(missingTblClose, 'NVARCHAR(100'));

  const missingTblOpen = fnSample.replace('NVARCHAR(100)', 'NVARCHAR100)');
  const syn3d = syntaxDiags('hdbfunction', missingTblOpen);
  assert.equal(syn3d.length, 1);
  assert.equal(syn3d[0].ruleId, 'HANA-SYN-003');
  assert.equal(lineOfOffset(missingTblOpen, syn3d[0].start), lineOfSnippet(missingTblOpen, 'NVARCHAR100)'));

  // 4. Single-line type precision opener (`DECIMAL(3, 2, IN b`) does not blame outer signature '(': the `)` is
  //    missing before the `,` after the last type argument
  const singleLineTypeErr = 'FUNCTION "f" (IN a DECIMAL(3, 2, IN b DECIMAL(15, 2)) RETURNS INT AS BEGIN RETURN 1; END';
  const syn3e = syntaxDiags('hdbfunction', singleLineTypeErr).filter((d) => d.ruleId === 'HANA-SYN-003');
  assert.equal(syn3e.length, 1);
  assert.equal(syn3e[0].start, singleLineTypeErr.indexOf('DECIMAL(3, 2') + 'DECIMAL(3, 2'.length);
  assert.equal(syn3e[0].message, "Missing ')' before ',' to close '('.");

  // 5. SQL semicolon fences unclosed '(' in stmt 1 from unmatched ')' in stmt 2
  const fencedSql = syntaxDiags('hanasql', 'SELECT (1 + 2 FROM DUMMY;\nSELECT 3 + 4) FROM DUMMY;').filter(
    (d) => d.ruleId === 'HANA-SYN-003'
  );
  assert.equal(fencedSql.length, 2);

  // 6. Mixed bracket types: `([1, 2)` reports unclosed `'['`, while `[1, 2)` reports unexpected `')'`
  const mixedInner = syntaxDiags('hanasql', 'SELECT ([1, 2) FROM DUMMY;').filter((d) => d.ruleId === 'HANA-SYN-003');
  assert.equal(mixedInner.length, 1);
  assert.match(mixedInner[0].message, /Unclosed delimiter '\['\./);
  const directMismatch = syntaxDiags('hanasql', 'SELECT [1, 2) FROM DUMMY;').filter((d) => d.ruleId === 'HANA-SYN-003');
  assert.equal(directMismatch.length, 1);
  assert.match(directMismatch[0].message, /Expected '\]'/);

  // 7. XSJS nested braces, unmatched inner brace, and semicolon-fenced paren call
  const jsMissingInnerBrace = 'function f() {\n  if (x) {\n    return 1;\n}';
  const jsBraceDiags = syntaxDiags('xsjs', jsMissingInnerBrace).filter((d) => d.ruleId === 'HANA-SYN-031');
  assert.equal(jsBraceDiags.length, 1);
  assert.equal(lineOfOffset(jsMissingInnerBrace, jsBraceDiags[0].start), 2);

  const jsExtraInnerBrace = 'function f() {\n  if (x)\n    return 1;\n  }\n}';
  const jsExtraDiags = syntaxDiags('xsjs', jsExtraInnerBrace).filter((d) => d.ruleId === 'HANA-SYN-031');
  assert.equal(jsExtraDiags.length, 1);
  assert.equal(lineOfOffset(jsExtraInnerBrace, jsExtraDiags[0].start), 4);

  const jsCallSemi = 'function f() {\n  foo(1, 2;\n  return bar(3);\n}';
  const jsCallDiags = syntaxDiags('xsjs', jsCallSemi);
  assert.equal(jsCallDiags.filter((d) => d.ruleId === 'HANA-SYN-033').length, 0);
  const jsCallSyn = jsCallDiags.filter((d) => d.ruleId === 'HANA-SYN-031');
  assert.equal(jsCallSyn.length, 1);
  assert.equal(lineOfOffset(jsCallSemi, jsCallSyn[0].start), 2);

  // 8. JSON nested object/array missing closer or opener localizes to inner container
  const jsonInnerObj = '{\n  "object_owner": {\n    "roles": ["R1"],\n  "application_user": {\n    "roles": ["R2"]\n  }\n}';
  const jsonObjErr = syntaxDiags('hdbgrants', jsonInnerObj).filter((d) => d.ruleId === 'HANA-SYN-010');
  assert.equal(jsonObjErr.length, 1);
  assert.equal(lineOfOffset(jsonInnerObj, jsonObjErr[0].start), 2);

  const jsonInnerArr = '{\n  "m": [\n    [1, 2,\n    [3, 4]\n  ]\n}';
  const jsonArrErr = syntaxDiags('hdiconfig', jsonInnerArr).filter((d) => d.ruleId === 'HANA-SYN-010');
  assert.equal(jsonArrErr.length, 1);
  assert.equal(lineOfOffset(jsonInnerArr, jsonArrErr[0].start), 3);

  const jsonExtraArrClose = '{\n  "m": [\n    1, 2],\n    [3, 4]\n  ]\n}';
  const jsonArrExtra = syntaxDiags('hdiconfig', jsonExtraArrClose).filter((d) => d.ruleId === 'HANA-SYN-010');
  assert.equal(jsonArrExtra.length, 1);
  assert.equal(lineOfOffset(jsonExtraArrClose, jsonArrExtra[0].start), 3);
});

test("HANA-SYN-003: a missing ')' is reported before the token where its group ends, and nothing else", () => {
  /** Every syntax diagnostic as `<rule> '<covered text>': <message>`. */
  const shown = (text: string): string[] => syntaxDiags('hanasql', text).filter((d) => d.category === 'syntax').map((d) => `${d.ruleId} '${text.slice(d.start, d.end)}': ${d.message}`);
  const missingBefore = (token: string): string[] => [`HANA-SYN-003 '${token}': Missing ')' before '${token}' to close '('.`];
  // A routine's parameter list ends at a header word; a table type's column list at the next parameter
  assert.deepEqual(shown('CREATE PROCEDURE p (IN a INT\n  LANGUAGE SQLSCRIPT AS BEGIN SELECT :a FROM DUMMY; END;'), missingBefore('LANGUAGE'));
  assert.deepEqual(shown('CREATE FUNCTION f (a INT\nRETURNS r INT AS BEGIN r = :a; END;'), missingBefore('RETURNS'));
  assert.deepEqual(shown('CREATE PROCEDURE p (OUT o TABLE (a INT, IN b INT) AS BEGIN o = SELECT 1 AS a FROM DUMMY; END;'), missingBefore(','));
  // A built-in function's arguments end at AS or a clause word: the bracket alignment leaves the call open, not the query
  assert.deepEqual(shown('SELECT SUM(a AS total FROM t GROUP BY b;'), missingBefore('AS'));
  assert.deepEqual(shown('WITH c AS (SELECT a, SUM(b AS s FROM t GROUP BY a)\nSELECT a FROM c;'), missingBefore('AS'));
  // A type's arguments end at anything but a number, `,` or unit; never after a `,`
  assert.deepEqual(shown('CREATE TABLE t (a NVARCHAR(10, b INT);'), missingBefore(','));
  assert.deepEqual(shown("DO (IN a NVARCHAR(40 => 'x') BEGIN SELECT :a FROM DUMMY; END;"), missingBefore('=>'));
  // A table element list ends at a table option after a complete element
  assert.deepEqual(shown('CREATE COLUMN TABLE t (a INT, b DOUBLE\nSERIES (SERIES KEY (a) EQUIDISTANT INCREMENT BY 1 PERIOD FOR SERIES (b));'), missingBefore('SERIES'));
  assert.deepEqual(shown('CREATE COLUMN TABLE t (a INT, b INT\nPARTITION BY HASH (a) PARTITIONS 4;'), missingBefore('PARTITION'));
  assert.deepEqual(shown('CREATE TABLE t (a INT, b INT\nUNLOAD PRIORITY 5;'), missingBefore('UNLOAD'));
  // Negative: an option word that names a column, at the start of an element, is no option
  assert.deepEqual(shown('CREATE TABLE t (series INT, unused INT, logging INT) UNLOAD PRIORITY 5;'), []);
  assert.deepEqual(shown('CREATE TABLE t (a INT, series INT;'), missingBefore(';'));
  // The lower bound of BETWEEN ends at its AND; a group ends at an AND / OR that starts a line left of its `(`
  assert.deepEqual(shown('SELECT a FROM t WHERE c BETWEEN ADD_DAYS(CURRENT_DATE, -30 AND CURRENT_DATE\nGROUP BY a;'), missingBefore('AND'));
  assert.deepEqual(shown('SELECT a FROM t\nWHERE NOT EXISTS (SELECT 1 FROM u WHERE u.a = t.a\n  AND t.b > 1;'), missingBefore('AND'));
  // Negative: an AND indented under the subquery stays in it; a group's own BETWEEN keeps its AND
  assert.deepEqual(shown('SELECT a FROM t\nWHERE EXISTS (SELECT 1 FROM u\n                WHERE u.a = t.a\n                AND u.b = 1\n  ORDER BY a;'), missingBefore('ORDER'));
  assert.deepEqual(shown('SELECT a FROM t WHERE c BETWEEN COALESCE(d, e) AND f AND g IN (1, 2;'), missingBefore(';'));
  // The source query of a hierarchy function ends at a hierarchy clause, also where the word could be an alias
  assert.deepEqual(shown('SELECT node_id FROM HIERARCHY (SOURCE (SELECT node_id, parent_id FROM edges SIBLING ORDER BY node_id);'), missingBefore('SIBLING'));
  assert.deepEqual(shown('SELECT node_id FROM HIERARCHY (\n  SOURCE (SELECT node_id, parent_id FROM edges\n  START WHERE parent_id IS NULL);'), missingBefore('START'));
  assert.deepEqual(shown('SELECT node_id FROM HIERARCHY (SOURCE (SELECT node_id, parent_id, depth FROM edges) SIBLING ORDER BY node_id);'), []);
  // A subquery ends at a SELECT no set operator joins, or at THEN; a value list at the statement end
  assert.deepEqual(shown('WITH c AS (SELECT a FROM t\nSELECT a FROM c;'), missingBefore('SELECT'));
  assert.deepEqual(shown('DO BEGIN DECLARE x INT; IF EXISTS (SELECT 1 FROM t THEN x = 1; END IF; END;'), missingBefore('THEN'));
  assert.deepEqual(shown('SELECT a FROM t WHERE b IN (1, 2;'), missingBefore(';'));
  // The analysis of the repaired text still reports the other mistakes of the section
  assert.deepEqual(shown('SELECT a FROM t WHERE b IN (1, 2;\nSELECT FROM u;'), [
    ...missingBefore(';'),
    "HANA-SYN-025 'SELECT': Incomplete 'SELECT' clause: missing projection expression before 'FROM'.",
  ]);
  // At the end of the text, on the `(`
  assert.deepEqual(shown('SELECT ROUND(1'), ["HANA-SYN-003 '(': Missing ')' at the end of the text to close '('."]);
  // Negative: two unclosed `(`, and a `)` too many, keep the delimiter messages
  assert.deepEqual(shown('SELECT ROUND((1 FROM DUMMY;'), [
    "HANA-SYN-003 '(': Unclosed delimiter '('.",
    "HANA-SYN-003 '(': Unclosed delimiter '('.",
  ]);
  assert.deepEqual(shown('SELECT ROUND(1)) FROM DUMMY;'), ["HANA-SYN-003 ')': Unmatched closing delimiter ')'."]);
});

test('HANA-SYN-025: a missing word named after a simple CASE operand, a SIGNAL value, END FOR and a view header', () => {
  const shown = (text: string): string[] => syntaxDiags('hanasql', text).filter((d) => d.category === 'syntax').map((d) => `${d.ruleId} '${text.slice(d.start, d.end)}': ${d.message}`);
  // A value after the operand of a simple CASE, with a THEN later in the branch, starts the branch without its WHEN
  assert.deepEqual(shown("SELECT CASE grade 'A' THEN 1 WHEN 'B' THEN 2 END AS g FROM t;"), ["HANA-SYN-025 'grade': Incomplete CASE expression: missing 'WHEN' after 'grade'."]);
  assert.deepEqual(shown('SELECT CASE a b END FROM t;'), ["HANA-SYN-024 'b': Missing operator between 'a' and 'b'."]);
  // MESSAGE_TEXT without its SET is no condition name
  assert.deepEqual(shown("DO BEGIN SIGNAL SQL_ERROR_CODE 10001 MESSAGE_TEXT = 'x'; END;"), [
    "HANA-SYN-025 'MESSAGE_TEXT': Incomplete SIGNAL statement: missing 'SET' before 'MESSAGE_TEXT'.",
  ]);
  assert.deepEqual(shown("DO BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL MESSAGE_TEXT = 'x'; END;"), [
    "HANA-SYN-025 'MESSAGE_TEXT': Incomplete RESIGNAL statement: missing 'SET' before 'MESSAGE_TEXT'.",
  ]);
  assert.deepEqual(shown('DO BEGIN DECLARE message_text CONDITION; SIGNAL message_text; END;'), []);
  // `END FOR` ends its statement: a loop on the next line misses the `;` between them
  assert.deepEqual(shown('DO BEGIN\n  FOR i IN 1..2 DO\n    SELECT :i FROM DUMMY;\n  END FOR\n  FOR j IN 1..2 DO\n    SELECT :j FROM DUMMY;\n  END FOR;\nEND;'), [
    "HANA-SYN-025 'FOR': Missing ';' at end of preceding statement before 'FOR'.",
  ]);
  // A query on the line after a bare view header is the view's query without its AS
  assert.deepEqual(shown('CREATE VIEW v (a)\nSELECT a FROM t;'), ["HANA-SYN-025 ')': Incomplete view definition: missing 'AS' after ')'."]);
  assert.deepEqual(shown('CREATE VIEW v AS SELECT a FROM t\nSELECT b FROM u;'), ["HANA-SYN-025 'SELECT': Missing ';' at end of preceding statement before 'SELECT'."]);
});

test('HANA-SYN-024: SQL missing, dangling, duplicate operators, trailing commas & negative checks', () => {
  const baseFn = fs.readFileSync(path.join(ROOT, 'samples', 'test.hdbfunction'), 'utf8');
  assert.deepEqual(syntaxDiags('hdbfunction', baseFn), []);

  // 1. Removing `*` on line 18: `"PRICE" (1.0 + :im_tax_rate)`
  const missingMul = baseFn.replace('"PRICE" * (1.0 + :im_tax_rate)', '"PRICE" (1.0 + :im_tax_rate)');
  const mulDiags = syntaxDiags('hdbfunction', missingMul);
  assert.equal(mulDiags.filter((d) => d.ruleId === 'HANA-SYN-024').length, 1);
  assert.equal(lineOfOffset(missingMul, mulDiags[0].start), 18);

  // 2. Removing `+` inside `(1.0 + :im_tax_rate)` on line 18
  const missingPlus = baseFn.replace('(1.0 + :im_tax_rate)', '(1.0 :im_tax_rate)');
  const plusDiags = syntaxDiags('hdbfunction', missingPlus);
  assert.ok(plusDiags.some((d) => d.ruleId === 'HANA-SYN-024' && lineOfOffset(missingPlus, d.start) === 18));

  // 3. Removing `>=` on line 20: `WHERE "PRICE" :im_min_price`
  const missingGte = baseFn.replace('WHERE "PRICE" >= :im_min_price', 'WHERE "PRICE" :im_min_price');
  const gteDiags = syntaxDiags('hdbfunction', missingGte);
  assert.ok(gteDiags.some((d) => d.ruleId === 'HANA-SYN-024' && lineOfOffset(missingGte, d.start) === 20));

  // 4. Removing `=` on line 21: `AND "IS_ACTIVE" TRUE;`
  const missingEq = baseFn.replace('AND "IS_ACTIVE" = TRUE;', 'AND "IS_ACTIVE" TRUE;');
  const eqDiags = syntaxDiags('hdbfunction', missingEq);
  assert.ok(eqDiags.some((d) => d.ruleId === 'HANA-SYN-024' && lineOfOffset(missingEq, d.start) === 21));

  // 5. Removing `AND` between lines 20-21: `WHERE "PRICE" >= :im_min_price\n "IS_ACTIVE" = TRUE;`
  const missingAnd = baseFn.replace('AND "IS_ACTIVE" = TRUE;', '    "IS_ACTIVE" = TRUE;');
  const andDiags = syntaxDiags('hdbfunction', missingAnd);
  assert.ok(andDiags.some((d) => d.ruleId === 'HANA-SYN-024' && lineOfOffset(missingAnd, d.start) === 21));

  // 6. Dangling binary operators (`* AS`, `>= AND`, `>= =`, `(1.0 + )`)
  const danglingMul = baseFn.replace('"PRICE" * (1.0 + :im_tax_rate) AS', '"PRICE" * AS');
  assert.ok(syntaxDiags('hdbfunction', danglingMul).some((d) => d.ruleId === 'HANA-SYN-024'));

  const danglingGte = baseFn.replace('WHERE "PRICE" >= :im_min_price', 'WHERE "PRICE" >=');
  assert.ok(syntaxDiags('hdbfunction', danglingGte).some((d) => d.ruleId === 'HANA-SYN-024'));

  const dupOp = baseFn.replace('WHERE "PRICE" >= :im_min_price', 'WHERE "PRICE" >= = :im_min_price');
  assert.ok(syntaxDiags('hdbfunction', dupOp).some((d) => d.ruleId === 'HANA-SYN-024'));

  const trailingParenOp = 'SELECT (1.0 + ) FROM DUMMY;';
  assert.ok(syntaxDiags('hanasql', trailingParenOp).some((d) => d.ruleId === 'HANA-SYN-024'));

  // 7. Trailing commas + QuickFix removal
  const trailingDecimal = 'FUNCTION "f" (IN im_tax_rate DECIMAL(3, 2,)) RETURNS INT AS BEGIN RETURN 1; END;';
  const decDiags = syntaxDiags('hanasql', trailingDecimal).filter((d) => d.ruleId === 'HANA-SYN-024');
  assert.equal(decDiags.length, 1);
  assert.equal(applyTextEdits(trailingDecimal, decDiags[0].fixes[0].edits), 'FUNCTION "f" (IN im_tax_rate DECIMAL(3, 2)) RETURNS INT AS BEGIN RETURN 1; END;');

  const trailingSelect = 'SELECT "NAME", FROM "T";';
  const selCommaDiags = syntaxDiags('hanasql', trailingSelect).filter((d) => d.ruleId === 'HANA-SYN-024');
  assert.equal(selCommaDiags.length, 1);
  assert.equal(applyTextEdits(trailingSelect, selCommaDiags[0].fixes[0].edits), 'SELECT "NAME" FROM "T";');

  // 8. Negative tests: valid SQL expressions & multi-word predicates must produce ZERO errors
  const validComplexSql = [
    'SELECT',
    '  *,',
    '  COUNT(*),',
    '  "SCHEMA"."MY_UDF"(1.0 + :im_a),',
    '  "pkg::my_udf"(2, 3),',
    '  CASE WHEN "A" IS NOT NULL AND "B" NOT BETWEEN 1 AND 10 THEN DATE \'2025-01-01\' ELSE TIMESTAMP \'2025-01-01 00:00:00\' END AS "C",',
    '  INTERVAL \'5\' DAY,',
    '  CAST("A" AS NVARCHAR(50))',
    'FROM "T1" t1',
    'INNER JOIN "T2" t2 ON t1."ID" = t2."ID"',
    'WHERE t1."STATUS" NOT IN (\'X\', \'Y\')',
    '  AND t1."NAME" LIKE \'%foo%\' ESCAPE \'\\\'',
    '  AND t1."FLAG" IS NOT DISTINCT FROM t2."FLAG"',
    '  AND t1."NEG" = -1',
    '  AND ROUND((1.0 + :im_tax_rate), 2) > 0',
    'GROUP BY "A", "B";',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hanasql', validComplexSql), []);
});

test('HANA-SYN-021 & HANA-SYN-025: SQL signature/clause typos, incomplete clauses & missing semicolons', () => {
  // 1. Routine signature typos (`RETUNS`, `LANUAGE`, `SECURTY`, `INVOKR`)
  const badRetuns = 'FUNCTION "f" (IN a INT) RETUNS TABLE ("A" INT) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS BEGIN RETURN SELECT 1 FROM DUMMY; END;';
  const dRet = syntaxDiags('hanasql', badRetuns).filter((d) => d.ruleId === 'HANA-SYN-021');
  assert.equal(dRet.length, 1);
  assert.ok(applyTextEdits(badRetuns, dRet[0].fixes[0].edits).includes('RETURNS TABLE'));

  const badHdr = 'FUNCTION "f" (IN a INT) RETURNS INT LANUAGE SQLSCRIPT SQL SECURTY INVOKR AS BEGIN RETURN 1; END;';
  const dHdr = syntaxDiags('hanasql', badHdr).filter((d) => d.ruleId === 'HANA-SYN-021');
  assert.equal(dHdr.length, 3);

  // 2. Query clause typos (`SELCT`, `WHRE`, `GROP BY`, `ORDR BY`, `LIMT`)
  const badSelct = 'SELCT "A" FROM "T";';
  const dSel = syntaxDiags('hanasql', badSelct).filter((d) => d.ruleId === 'HANA-SYN-021');
  assert.equal(dSel.length, 1);
  assert.equal(applyTextEdits(badSelct, dSel[0].fixes[0].edits), 'SELECT "A" FROM "T";');

  const badClauses = [
    'SELECT "A", COUNT(*) AS "CNT"',
    'FROM "T"',
    'WHRE "PRICE" >= 10',
    'GROP BY "A"',
    'ORDR BY "CNT" DESC',
    'LIMT 10;',
  ].join('\n');
  const dCls = syntaxDiags('hanasql', badClauses).filter((d) => d.ruleId === 'HANA-SYN-021');
  assert.equal(dCls.length, 4);

  // Guard: column names / variables / calls named like typos are NOT flagged
  assert.deepEqual(syntaxDiags('hanasql', 'SELECT whre, gropp, limt FROM "T" t WHERE t.whre = 1;'), []);

  // 3. Incomplete SQL clauses (`SELECT FROM`, `WHERE AND`)
  assert.ok(syntaxDiags('hanasql', 'SELECT FROM "T";').some((d) => d.ruleId === 'HANA-SYN-025'));
  assert.ok(syntaxDiags('hanasql', 'SELECT "A" FROM "T" WHERE AND "B" = 1;').some((d) => d.ruleId === 'HANA-SYN-025'));
  assert.ok(syntaxDiags('hanasql', 'SELECT "A" FROM WHERE "B" = 1;').some((d) => d.ruleId === 'HANA-SYN-025'));

  // 4. Missing `;` between SQLScript statements in `BEGIN ... END` + QuickFix
  const missingSemiBody = [
    'PROCEDURE "P" () LANGUAGE SQLSCRIPT AS',
    'BEGIN',
    '    DECLARE x INT := 1',
    '    x := :x + 1',
    '    RETURN;',
    'END;',
  ].join('\n');
  const semiDiags = syntaxDiags('hdbprocedure', missingSemiBody).filter((d) => d.ruleId === 'HANA-SYN-025');
  assert.equal(semiDiags.length, 2);
  assert.equal(semiDiags[0].fixes[0].title, "Insert ';'");

  // Missing `;` before `END;` inside `BEGIN ... END`
  const baseFn = fs.readFileSync(path.join(ROOT, 'samples', 'test.hdbfunction'), 'utf8');
  const missingEndSemi = baseFn.replace('AND "IS_ACTIVE" = TRUE;', 'AND "IS_ACTIVE" = TRUE');
  const endSemiDiags = syntaxDiags('hdbfunction', missingEndSemi).filter((d) => d.ruleId === 'HANA-SYN-025');
  assert.equal(endSemiDiags.length, 1);
  assert.equal(applyTextEdits(missingEndSemi, endSemiDiags[0].fixes[0].edits), baseFn);
});

test('HANA-SYN-025: missing semicolon after a query, before a block keyword, after a compound statement and before an assignment', () => {
  const body = (s: string): string => `DO (IN p INT => 1) BEGIN\n  DECLARE v INT = 0;\n  DECLARE i INT;\n  DECLARE arr INT ARRAY;\n${s}\nEND;`;
  /** `[token, fixed text]` of every HANA-SYN-025 diagnostic. */
  const semis = (s: string): Array<[string, string]> => {
    const text = body(s);
    const diags = syntaxDiags('hanasql', text);
    assert.deepEqual(diags.filter((d) => d.ruleId !== 'HANA-SYN-025').map((d) => d.ruleId), [], s);
    return diags.map((d) => [text.slice(d.start, d.end), applyTextEdits(text, d.fixes[0].edits)]);
  };
  const reports = (s: string, token: string, fixed: string): void => {
    assert.deepEqual(semis(s), [[token, body(fixed)]], s);
  };

  // 2a: a SELECT after a complete query, whatever aliases or set operators came before
  reports('  lt = SELECT a AS x FROM t ORDER BY x DESC\n  SELECT COUNT(*) INTO v FROM :lt;', 'SELECT', '  lt = SELECT a AS x FROM t ORDER BY x DESC;\n  SELECT COUNT(*) INTO v FROM :lt;');
  reports('  lt = SELECT a FROM t UNION ALL SELECT b FROM u\n  SELECT COUNT(*) INTO v FROM :lt;', 'SELECT', '  lt = SELECT a FROM t UNION ALL SELECT b FROM u;\n  SELECT COUNT(*) INTO v FROM :lt;');
  reports('  lt = SELECT 1 AS a FROM dummy;\n  :lt.INSERT((1))\n  SELECT COUNT(*) INTO v FROM :lt;', 'SELECT', '  lt = SELECT 1 AS a FROM dummy;\n  :lt.INSERT((1));\n  SELECT COUNT(*) INTO v FROM :lt;');
  reports("  v = 1\n  WITH c AS (SELECT 1 AS a FROM dummy) SELECT a INTO v FROM c;", 'WITH', "  v = 1;\n  WITH c AS (SELECT 1 AS a FROM dummy) SELECT a INTO v FROM c;");
  reports("  EXEC 'SELECT 1 FROM dummy' INTO v\n  WITH SQL STATISTICS INTO rv DO EXEC 'SELECT 1 FROM dummy';", 'WITH', "  EXEC 'SELECT 1 FROM dummy' INTO v;\n  WITH SQL STATISTICS INTO rv DO EXEC 'SELECT 1 FROM dummy';");
  // 2a: `=` assignments to variables of the section: declared, parameters, FOR variables, table variables
  reports("  DECLARE w NVARCHAR(10)\n  w = 'A';", 'w', "  DECLARE w NVARCHAR(10);\n  w = 'A';");
  reports('  v = 1\n  p = 2;', 'p', '  v = 1;\n  p = 2;');
  reports('  v = 1\n  arr[1] = 2;', 'arr', '  v = 1;\n  arr[1] = 2;');
  reports('  v = 1\n  lt = SELECT 1 AS a FROM dummy;', 'lt', '  v = 1;\n  lt = SELECT 1 AS a FROM dummy;');
  reports('  SELECT 1 INTO v FROM dummy\n  p = :v;', 'p', '  SELECT 1 INTO v FROM dummy;\n  p = :v;');
  // 2a: a DDL statement after the type of a DECLARE
  reports('  DECLARE w INTEGER\n  CREATE COLUMN TABLE t (a INT);', 'CREATE', '  DECLARE w INTEGER;\n  CREATE COLUMN TABLE t (a INT);');
  reports('  DECLARE w INTEGER\n  ALTER TABLE t ADD (b INT);', 'ALTER', '  DECLARE w INTEGER;\n  ALTER TABLE t ADD (b INT);');
  reports('  DECLARE w DECIMAL(15, 2)\n  DROP TABLE t;', 'DROP', '  DECLARE w DECIMAL(15, 2);\n  DROP TABLE t;');
  reports('  DECLARE lt TABLE (a INT)\n  TRUNCATE TABLE t;', 'TRUNCATE', '  DECLARE lt TABLE (a INT);\n  TRUNCATE TABLE t;');
  // 2a: a DDL statement after a query, DML or SQLScript statement
  reports('  SELECT COUNT(*) INTO v FROM t\n  DROP TABLE t;', 'DROP', '  SELECT COUNT(*) INTO v FROM t;\n  DROP TABLE t;');
  reports('  SELECT COUNT(*) INTO v FROM t WHERE a = 1\n  CREATE TABLE u (a INT);', 'CREATE', '  SELECT COUNT(*) INTO v FROM t WHERE a = 1;\n  CREATE TABLE u (a INT);');
  reports('  v = 1\n  DROP TABLE t;', 'DROP', '  v = 1;\n  DROP TABLE t;');
  reports('  INSERT INTO t VALUES (1)\n  ALTER TABLE t ADD (b INT);', 'ALTER', '  INSERT INTO t VALUES (1);\n  ALTER TABLE t ADD (b INT);');
  reports('  CALL p()\n  TRUNCATE TABLE t;', 'TRUNCATE', '  CALL p();\n  TRUNCATE TABLE t;');
  // 2a: a query after a complete DDL statement
  reports('  CREATE COLUMN TABLE t (a INT)\n  SELECT COUNT(*) INTO v FROM t;', 'SELECT', '  CREATE COLUMN TABLE t (a INT);\n  SELECT COUNT(*) INTO v FROM t;');
  reports('  ALTER TABLE t ADD (b INT)\n  SELECT COUNT(*) INTO v FROM t;', 'SELECT', '  ALTER TABLE t ADD (b INT);\n  SELECT COUNT(*) INTO v FROM t;');
  // 2b: a block keyword after the statement, on the same line or the next
  reports('  IF :v > 0 THEN v = 1 END IF;', 'END', '  IF :v > 0 THEN v = 1; END IF;');
  reports('  IF :v > 0 THEN v = 1 ELSE v = 2; END IF;', 'ELSE', '  IF :v > 0 THEN v = 1; ELSE v = 2; END IF;');
  reports('  IF :v > 0 THEN v = 1 ELSEIF :v < 0 THEN v = 2; END IF;', 'ELSEIF', '  IF :v > 0 THEN v = 1; ELSEIF :v < 0 THEN v = 2; END IF;');
  reports('  IF :v > 0 THEN\n    v = 1\n  ELSE\n    v = 2;\n  END IF;', 'ELSE', '  IF :v > 0 THEN\n    v = 1;\n  ELSE\n    v = 2;\n  END IF;');
  reports('  CASE :v WHEN 1 THEN v = 2 WHEN 2 THEN v = 3; END CASE;', 'WHEN', '  CASE :v WHEN 1 THEN v = 2; WHEN 2 THEN v = 3; END CASE;');
  reports('  WHILE :v < 3 DO v = :v + 1 END WHILE;', 'END', '  WHILE :v < 3 DO v = :v + 1; END WHILE;');
  // 2c: a compound statement of a block ends with `;`
  reports('  FOR i IN 1..2 DO\n    v = :v + :i;\n  END FOR\n  v = 0;', 'v', '  FOR i IN 1..2 DO\n    v = :v + :i;\n  END FOR;\n  v = 0;');
  reports('  IF :v > 0 THEN v = 1; END IF\n  v = 2;', 'v', '  IF :v > 0 THEN v = 1; END IF;\n  v = 2;');
  reports('  BEGIN\n    v = 1;\n  END', 'END', '  BEGIN\n    v = 1;\n  END;');
  // 2c: a library member ends with `;`; `END` + newline + `END` is never a block label
  const lib = 'LIBRARY "L" AS BEGIN\n  PUBLIC PROCEDURE "P"() AS BEGIN END\n  PUBLIC PROCEDURE "Q"() AS BEGIN END;\nEND';
  const libDiags = syntaxDiags('hdblibrary', lib);
  assert.deepEqual(libDiags.map((d) => [d.ruleId, lib.slice(d.start, d.end)]), [['HANA-SYN-025', 'PUBLIC']]);
  assert.equal(applyTextEdits(lib, libDiags[0].fixes[0].edits), lib.replace('BEGIN END\n', 'BEGIN END;\n'));

  // Valid look-alikes stay clean
  for (const valid of [
    '  lt = SELECT a AS x FROM t UNION ALL\n  SELECT b FROM u;',
    '  lt = SELECT a AS x FROM t UNION DISTINCT\n  SELECT b FROM u;',
    '  lt = SELECT a AS x FROM t\n  UNION\n  SELECT b FROM u;',
    '  lt = WITH c AS (SELECT 1 AS a FROM dummy)\n  SELECT a FROM c;',
    '  INSERT INTO t (a, b)\n  SELECT a, b FROM u;',
    '  DECLARE CURSOR c FOR\n  SELECT a FROM t;',
    '  DECLARE c CURSOR FOR SELECT a FROM t;\n  CREATE COLUMN TABLE t2 (a INT);',
    '  DECLARE w INTEGER DEFAULT 0;\n  DROP TABLE t;',
    '  DECLARE w INTEGER;\n  ALTER TABLE t\n  DROP (a);',
    '  CREATE COLUMN TABLE t AS (\n  SELECT 1 AS a FROM DUMMY);',
    '  CREATE VIEW vw AS\n  SELECT 1 AS a FROM DUMMY;',
    '  CREATE VIEW vw AS SELECT a FROM t\n  UNION SELECT b FROM u;',
    '  ALTER TABLE t ADD CONSTRAINT fk FOREIGN KEY (a) REFERENCES u (a)\n  ON DELETE CASCADE;',
    "  EXEC 'DROP TABLE t'\n  INTO v;",
    '  MERGE INTO t USING u ON t.a = u.a\n  WHEN MATCHED THEN DELETE;',
    '  UPDATE t SET\n  a = 1,\n  b = 2\n  WHERE c = 3;',
    '  lt = SELECT a FROM t WITH HINT (NO_INLINE);',
    '  v = CASE WHEN :v > 0 THEN 1 ELSE 2 END;',
    '  IF :v > 0 THEN v = 1; ELSE v = 2; END IF;',
    '  CASE :v WHEN 1 THEN v = 2; ELSE v = 3; END CASE;',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION v = 1;',
    '  BEGIN AUTONOMOUS TRANSACTION\n    v = 1;\n  END;',
  ]) {
    assert.deepEqual(semis(valid), [], valid);
  }
  // A routine body keeps its optional final `;`
  assert.deepEqual(syntaxDiags('hdbprocedure', 'PROCEDURE "P"() AS BEGIN\n  SELECT 1 FROM dummy;\nEND'), []);
  // A name that is no variable of the section stays an operand of the condition (missing operator)
  assert.deepEqual(syntaxDiags('hanasql', body('  lt = SELECT a FROM t WHERE a = 1\n  b = 2;')).map((d) => d.ruleId), ['HANA-SYN-024']);
  // A `WITH` clause takes no query: the `SELECT` on the next line starts a statement
  reports(
    '  CREATE COLUMN TABLE t (a INT)\n  WITH SYSTEM VERSIONING HISTORY TABLE h\n  SELECT COUNT(*) INTO v FROM t;',
    'SELECT',
    '  CREATE COLUMN TABLE t (a INT)\n  WITH SYSTEM VERSIONING HISTORY TABLE h;\n  SELECT COUNT(*) INTO v FROM t;'
  );
  // `END` + newline + a statement verb is no block label
  reports('  IF :v > 0 THEN v = 1; END IF;\n  BEGIN\n    v = 2;\n  END\n  COMMIT;', 'COMMIT', '  IF :v > 0 THEN v = 1; END IF;\n  BEGIN\n    v = 2;\n  END;\n  COMMIT;');
});

test('HANA-SYN-025: an assignment to a name that the section does not know, after a statement that takes no `<name> =`', () => {
  const errors = (text: string): string[] =>
    analyzeDocument({ text, languageId: 'hanasql' })
      .filter((d) => d.category === 'syntax')
      .map((d) => `${d.ruleId} ${text.slice(d.start, d.end)}`);
  const block = (before: string, after: string): string => `CREATE PROCEDURE p (IN p_id INT) AS BEGIN\n  ${before}\n  ${after}\nEND;`;
  const complete = [
    'DECLARE a TABLE (t INTEGER)', 'DECLARE a TABLE LIKE t', 'DECLARE a INT', 'DECLARE a s.my_type', 'DECLARE a, b INT NOT NULL', 'DECLARE a INT = 1', 'DECLARE k CONDITION',
    ':q.INSERT((4))', 'CALL q', 'CALL q(1)', 'q = :p_id + 1', 'q := 1', 'q = CASE WHEN :p_id = 1 THEN 1 ELSE 2 END', '(x, y) = f(1)',
    'OPEN k', 'FETCH k INTO x', "EXEC 'DROP TABLE t'", "SIGNAL k SET MESSAGE_TEXT = 'x'", 'COMMIT', 'DROP TABLE t', 'CREATE TABLE t (a INT)', "SET 'k' = 'v'",
  ];
  for (const before of complete) {
    for (const after of ['c = :z;', '"c" = :z;', 'c[1] = 2;', 'c := 1;']) {
      const text = block(before, after);
      const target = after.startsWith('"') ? '"c"' : 'c';
      assert.deepEqual(errors(text), [`HANA-SYN-025 ${target}`], text);
      const fix = analyzeDocument({ text, languageId: 'hanasql' }).find((d) => d.ruleId === 'HANA-SYN-025')!.fixes[0];
      assert.equal(fix.title, "Insert ';'");
      assert.equal(text.slice(0, fix.edits[0].start) + fix.edits[0].newText + text.slice(fix.edits[0].end), block(`${before};`, after));
      assert.deepEqual(errors(block(`${before};`, after)).filter((e) => !e.startsWith('HANA-SYN-028 ')), [], text); // unreachable after `SIGNAL`
    }
  }
  // The name may be an operand or a column of the statement before
  assert.deepEqual(errors(block('lt = SELECT a FROM t WHERE a = 1', 'c = :z;')), ['HANA-SYN-024 c']);
  assert.deepEqual(errors(block('lt = SELECT CASE WHEN a = 1 THEN 1 ELSE 2 END AS a FROM t WHERE a = 1', 'c = :z;')), ['HANA-SYN-024 c']);
  assert.deepEqual(errors(block('DELETE FROM t WHERE a = 1', 'c = :z;')), ['HANA-SYN-024 c']);
  assert.deepEqual(errors(block('UPDATE t SET a = 1', 'c = :z;')), ['HANA-SYN-023 c']);
  assert.deepEqual(errors(block('UPDATE t', 'c = :z;')), ['HANA-SYN-025 t']);
  assert.deepEqual(errors(block('IF :p_id = 1', 'c = 2 THEN COMMIT; END IF;')), ['HANA-SYN-024 c']);
  // The rest of a declaration, and the message of a signal
  assert.deepEqual(errors(block('DECLARE a', 'my_type = 1;')), []);
  assert.deepEqual(errors(block('DECLARE a TABLE LIKE', 't = :z;')), []);
  assert.deepEqual(errors(block('SIGNAL k SET', "MESSAGE_TEXT = 'x';")), []);
  assert.deepEqual(errors(block('SIGNAL k', "MESSAGE_TEXT = 'x';")).length, 1);
});

test('HANA-SYN-025: missing semicolon between top-level statements', () => {
  /** `[rule, token, text after the first QuickFix]` of every diagnostic. */
  const diags = (text: string, languageId = 'hanasql'): Array<[string, string, string]> =>
    syntaxDiags(languageId, text).map((d) => [d.ruleId, text.slice(d.start, d.end), d.fixes[0] ? applyTextEdits(text, d.fixes[0].edits) : '']);
  /** `text` gets exactly one missing `;` on `token`, fixed by inserting it where `fixed` has it. */
  const reports = (text: string, token: string, fixed: string): void => {
    assert.deepEqual(diags(text), [['HANA-SYN-025', token, fixed]], text);
    assert.equal(syntaxDiags('hanasql', text)[0].message, `Missing ';' at end of preceding statement before '${token}'.`);
  };
  const proc = 'CREATE PROCEDURE p AS\nBEGIN\n  SELECT 1 FROM DUMMY;\nEND';

  // 6a: after the `END` of a routine or `DO` body, any statement, on the next line or the same one
  reports(`${proc}\nCREATE COLUMN TABLE z (a INT);`, 'CREATE', `${proc};\nCREATE COLUMN TABLE z (a INT);`);
  reports(`${proc} CREATE TABLE z (a INT);`, 'CREATE', `${proc}; CREATE TABLE z (a INT);`);
  reports('DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND\nSELECT 2 FROM DUMMY;', 'SELECT', 'DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND;\nSELECT 2 FROM DUMMY;');
  reports('DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND\nDO BEGIN\n  DECLARE n INT = 0;\nEND;', 'DO', 'DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND;\nDO BEGIN\n  DECLARE n INT = 0;\nEND;');
  reports(`${proc}\nCOMMIT;`, 'COMMIT', `${proc};\nCOMMIT;`);
  const fn = 'CREATE FUNCTION f() RETURNS r INT AS\nBEGIN\n  r = 1;\nEND';
  reports(`${fn}\nCREATE TABLE z (a INT);`, 'CREATE', `${fn};\nCREATE TABLE z (a INT);`);
  // 6b: after other statements, a statement start on a later line
  for (const [first, second] of [
    ['SELECT a FROM t', 'SELECT b FROM u;'],
    ['SELECT a FROM t', 'INSERT INTO u VALUES (1);'],
    ['SELECT a FROM t', 'CREATE TABLE u (a INT);'],
    ['SELECT a FROM t', 'WITH c AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM c;'],
    ['SELECT a FROM t WITH HINT (NO_INLINE)', 'SELECT b FROM u;'],
    ['CREATE TABLE t (a INT)', 'INSERT INTO t VALUES (1);'],
    ['CREATE TABLE t (a INT)', 'CREATE TABLE u (a INT);'],
    ['CREATE TABLE t (a INT)', 'ALTER TABLE t ADD (b INT);'],
    ['CREATE VIEW v AS SELECT a FROM t', 'SELECT b FROM u;'],
    ['INSERT INTO t VALUES (1)', 'INSERT INTO t VALUES (2);'],
    ['INSERT INTO t VALUES (1)', 'COMMIT;'],
    ['UPDATE t SET a = 1', 'DELETE FROM u;'],
    ['DROP TABLE t', 'DROP TABLE u;'],
    ['CALL p()', 'CALL q();'],
    ['GRANT SELECT ON t TO r', 'GRANT SELECT ON v TO r;'],
    ['ALTER TABLE t ADD (b INT)', 'SELECT b FROM t;'],
    ['ALTER TABLE t ADD (b INT)', 'ALTER TABLE t ADD (c INT);'],
    ['ALTER TABLE t ADD (b INT)', 'DROP TABLE u;'],
    ['ALTER TABLE t ADD (b INT)', 'MERGE INTO t USING u ON t.a = u.a WHEN MATCHED THEN DELETE;'],
    // a table group statement: `GROUP` is reserved, but `TABLE GROUP` is the object noun, not a clause
    ['ALTER TABLE t ADD (b INT)', 'DROP TABLE GROUP g;'],
    ['ALTER TABLE t ADD (b INT)', 'CREATE TABLE GROUP g ADD TABLE t;'],
    ['ALTER TABLE t ADD (b INT)', 'ALTER TABLE GROUP g SET MATCH SCHEMA u;'],
    ['ALTER TABLE GROUP g SET MATCH SCHEMA u', 'DROP TABLE GROUP g;'],
    ['ALTER USER u DISABLE PASSWORD', 'ALTER USER v DISABLE PASSWORD;'],
    ['ALTER PSE p ADD CERTIFICATE c', 'ALTER PSE p DROP PROVIDER x;'],
    ["ALTER SYSTEM CANCEL SESSION '4711'", 'ALTER SYSTEM RECLAIM VERSION SPACE;'],
    ['SELECT a FROM t', 'ALTER SYSTEM RECLAIM VERSION SPACE;'],
    ['ALTER SYSTEM RECLAIM VERSION SPACE', 'CREATE COLUMN TABLE t (a INT);'],
    ['ALTER SYSTEM CLEAR SQL PLAN CACHE', 'DROP TABLE t;'],
    ["ALTER SYSTEM CANCEL SESSION '4711'", 'ALTER TABLE t ADD (b INT);'],
    ['SELECT a FROM t', 'MERGE DELTA OF t;'],
    ['SET SCHEMA s', 'CALL p();'],
    ['SELECT a FROM t', 'COMMENT ON TABLE t IS \'x\';'],
  ] as const) {
    reports(`${first}\n${second}`, second.split(/[ ;]/)[0], `${first};\n${second}`);
  }
  // The next statement keeps its own diagnostic
  assert.deepEqual(
    diags('SELECT a FROM t\nSELECT FROM u;').map(([rule, token]) => [rule, token]),
    [
      ['HANA-SYN-025', 'SELECT'],
      ['HANA-SYN-025', 'SELECT'],
    ]
  );

  // Valid look-alikes and the optional `;` after the last statement stay clean
  for (const valid of [
    proc,
    `${proc};\n${proc.replace(' p ', ' q ')}`,
    'SELECT a FROM t;\nSELECT b FROM u',
    'DO BEGIN\n  SELECT 1 FROM DUMMY;\nEND WITH HINT (NO_INLINE);',
    `${proc}\nWITH HINT (NO_INLINE);`,
    'INSERT INTO t\nSELECT a FROM u;',
    'UPSERT t\nSELECT a FROM u;',
    'REPLACE t\nSELECT a FROM u;',
    'SELECT a FROM t UNION ALL\nSELECT b FROM u;',
    'SELECT a FROM t\nUNION\nSELECT b FROM u;',
    'WITH c AS (SELECT 1 AS a FROM DUMMY)\nSELECT a FROM c;',
    'CREATE VIEW v AS\nSELECT a FROM t;',
    'CREATE TABLE t AS (\nSELECT a FROM u\n) WITH DATA;',
    'EXPLAIN PLAN FOR\nSELECT a FROM t;',
    'SELECT a FROM t\nFOR UPDATE;',
    'SELECT a FROM t WHERE a = 1\nWITH HINT (NO_INLINE);',
    'ALTER TABLE t\nDROP (a);',
    'ALTER TABLE t\nDROP CONSTRAINT c;',
    'ALTER TABLE t\nMERGE PARTITIONS;',
    'ALTER TABLE t\nRENAME CONSTRAINT a TO b;',
    'ALTER PSE p\nDROP CERTIFICATE c;',
    "ALTER REMOTE SOURCE s\nDROP CREDENTIAL TYPE 'PASSWORD';",
    "ALTER ROLE r\nDROP LDAP GROUP 'g';",
    'ALTER VIEW v\nDROP INDEX ON (a);',
    "ALTER SYSTEM\nALTER TABLE PLACEMENT (SCHEMA_NAME => 'S') SET (LOCATION => 'idx');",
    'ALTER SYSTEM\nCREATE RUNTIMEDUMP PROFILE p;',
    'ALTER SYSTEM\nALTER AUDIT LOG ENABLE;',
    'ALTER SYSTEM ALTER DATAVOLUME\nDROP PARTITION 1;',
    'CREATE COLUMN TABLE t (a INT)\nNO AUTO MERGE;',
    "ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM')\nSET ('a', 'b') = 'c'\nWITH RECONFIGURE;",
    'CREATE AUDIT POLICY p AUDITING SUCCESSFUL\nCREATE USER, DROP USER\nLEVEL INFO;',
    'GRANT\nCREATE SCHEMA TO u;',
    'GRANT SELECT ON t TO r\nWITH GRANT OPTION;',
    'REVOKE\nDROP ON t FROM u;',
    'MERGE INTO t USING u ON t.a = u.a\nWHEN MATCHED THEN\nUPDATE SET t.b = u.b\nWHEN NOT MATCHED THEN\nINSERT VALUES (u.a, u.b);',
    'CREATE TRIGGER tr AFTER\nINSERT ON t FOR EACH ROW\nBEGIN\n  SELECT 1 FROM DUMMY;\nEND;',
    'CREATE STATISTICS ON t (a) TYPE HISTOGRAM\nREFRESH TYPE AUTO;',
    'CREATE COLUMN TABLE t (a INT)\nUNLOAD PRIORITY 5;',
    'CREATE REMOTE SUBSCRIPTION s ON v TARGET TABLE t CHANGE TYPE COLUMN c\nUPSERT;',
    'SELECT CASE WHEN a = 1 THEN 1\nELSE 2 END AS x\nFROM t;',
  ]) {
    assert.deepEqual(diags(valid), [], valid);
  }
  // Two statements on one line are not split (only a routine `END` ends a statement there)
  assert.deepEqual(diags('SELECT a FROM t SELECT b FROM u;').filter(([rule, , fixed]) => rule === 'HANA-SYN-025' && fixed.includes('t;')), []);
  // Headerless HDI artifacts report trailing statements as HANA-SYN-004
  assert.deepEqual(diags('PROCEDURE p AS BEGIN\n  SELECT 1 FROM DUMMY;\nEND\nCREATE TABLE z (a INT);', 'hdbprocedure').map(([rule]) => rule), ['HANA-SYN-004']);
  // A statement after an R routine body is walked
  const r = 'CREATE PROCEDURE p (OUT o INT) LANGUAGE RLANG AS\nBEGIN\n  o <- 1\nEND';
  reports(`${r}\nCALL q();`, 'CALL', `${r};\nCALL q();`);
});

test('HANA-SYN-020/025: a CASE in the header of a compound statement does not hide its THEN or DO', () => {
  const simple = 'CASE WHEN n = 0 THEN 1 ELSE 2 END';
  const nested = 'CASE WHEN n = CASE n WHEN 1 THEN 1 ELSE 0 END THEN 1 ELSE CASE WHEN n = 2 THEN 3 END END';
  const loops = (value: string): Array<[string, string]> => [
    ['WHILE', `WHILE n < ${value} DO\n    n = n + 1;\n  END WHILE;`],
    ['FOR', `FOR i IN 1..${value} DO\n    n = n + 1;\n  END FOR;`],
    ['IF', `IF n < ${value} THEN\n    n = n + 1;\n  ELSEIF n = ${value} THEN\n    n = 0;\n  END IF;`],
  ];
  const found = (text: string): string[] => syntaxDiags('sql', text).map((d) => `${d.ruleId} ${d.message}`);
  for (const value of [simple, nested, `(${simple})`, `${simple} + ${nested}`]) {
    for (const [word, loop] of loops(value)) {
      const text = (semicolon: string): string => `DO BEGIN\n  DECLARE n, i INTEGER = 0;\n  n = 1${semicolon}\n  ${loop}\nEND;`;
      assert.deepEqual(found(text(';')), [], text(';'));
      assert.deepEqual(found(text('')), [`HANA-SYN-025 Missing ';' at end of preceding statement before '${word}'.`], text(''));
    }
  }
  // The THEN of the CASE is not the one of the IF, which is missing
  assert.deepEqual(found(`DO BEGIN\n  DECLARE n INTEGER = 0;\n  IF n < ${simple}\n    n = 1;\n  END IF;\nEND;`), ["HANA-SYN-025 Incomplete IF statement: missing 'THEN' after 'END'."]);
});

test('HANA-SYN-020/025/029: a compound statement after a missing semicolon opens its block', () => {
  const body = (s: string): string => `DO BEGIN\n  DECLARE n INT = 0;\n${s}\nEND;`;
  /** `[rule, token]` of every diagnostic. */
  const diags = (s: string): Array<[string, string]> => {
    const text = body(s);
    return syntaxDiags('hanasql', text).map((d) => [d.ruleId, text.slice(d.start, d.end)]);
  };

  // One mistake, one diagnostic: no HANA-SYN-020 at the closer, no HANA-SYN-029 for BREAK / CONTINUE in the body
  for (const [s, starter] of [
    ['  SELECT COUNT(*) INTO n FROM t\n  IF :n > 0 THEN n = 1; END IF;', 'IF'],
    ['  n = 1\n  WHILE :n < 3 DO n = :n + 1; END WHILE;', 'WHILE'],
    ['  CALL p()\n  FOR i IN 1..3 DO CALL q(); END FOR;', 'FOR'],
    ['  n = 1\n  LOOP\n    n = :n + 1;\n    IF :n > 3 THEN BREAK; END IF;\n  END LOOP;', 'LOOP'],
    ['  n = 1\n  WHILE :n < 3 DO\n    IF :n = 2 THEN BREAK; END IF;\n    n = :n + 1;\n  END WHILE;', 'WHILE'],
    ['  n = 1\n  FOR i IN 1..3 DO\n    CONTINUE;\n  END FOR;', 'FOR'],
    ['  IF :n > 0 THEN\n    n = 1\n    IF :n > 1 THEN n = 2; END IF;\n  END IF;', 'IF'],
    ['  n = 1\n  IF :n > 0 THEN\n    n = 2;\n  ELSE\n    n = 3;\n  END IF;\n  n = 4;', 'IF'],
    // The query's own `FOR UPDATE` line is no loop: the `;` is missing before `FOR <v> AS`
    ['  DECLARE CURSOR c FOR SELECT a FROM t\n    FOR UPDATE OF a\n  FOR r AS c DO\n    n = :n + 1;\n  END FOR;', 'FOR'],
  ] as const) {
    assert.deepEqual(diags(s), [['HANA-SYN-025', starter]], s);
  }
  const proc = 'PROCEDURE "P"() AS BEGIN\n  DECLARE n INT = 0;\n  n = 1\n  WHILE :n < 3 DO n = :n + 1; END WHILE;\nEND';
  assert.deepEqual(syntaxDiags('hdbprocedure', proc).map((d) => [d.ruleId, proc.slice(d.start, d.end)]), [['HANA-SYN-025', 'WHILE']]);

  // A closer without an opener is still an error
  assert.deepEqual(diags('  n = 1;\n  END IF;'), [['HANA-SYN-020', 'END IF']]);
  assert.deepEqual(diags('  IF :n > 0 THEN n = 1; END IF;\n  END WHILE;'), [['HANA-SYN-020', 'END WHILE']]);
  // On the same line no statement start is recognized: the closer stays unmatched
  assert.deepEqual(diags('  n = 1 IF :n > 0 THEN n = 2; END IF;'), [['HANA-SYN-020', 'END IF']]);
  // Valid statements that continue on the next line with `FOR` open no block
  for (const valid of ['  SELECT a INTO n FROM t\n  FOR UPDATE;', '  DECLARE CURSOR c\n  FOR SELECT a FROM t;\n  n = 1;']) {
    assert.deepEqual(diags(valid), [], valid);
  }
});

test('HANA-SYN-020/021/024/025: a compound statement after a block modifier', () => {
  const body = (s: string): string => `DO BEGIN\n  DECLARE n, i, j INT = 0;\n${s}\n  n = 9;\nEND;`;
  const diags = (s: string): Array<[string, string]> => {
    const text = body(s);
    return syntaxDiags('hanasql', text).map((d) => [d.ruleId, text.slice(d.start, d.end)]);
  };
  const statements = [
    'IF :n > 0 THEN n = 1; ELSE n = 2; END IF;',
    'WHILE :n < 3 DO n = :n + 1; IF :n = 2 THEN BREAK; END IF; END WHILE;',
    'FOR i IN 1..2 DO n = :i; CONTINUE; END FOR;',
    'LOOP BREAK; END LOOP;',
  ];
  /** `s` on the line of the modifier, on the next line, and after a comment. */
  const separators = [' ', '\n    ', ' /* one by one */ '];

  for (const [open, close] of [
    ['BEGIN SEQUENTIAL EXECUTION', 'END;'],
    ['BEGIN PARALLEL EXECUTION', 'END;'],
    ['BEGIN AUTONOMOUS TRANSACTION', 'END;'],
    ['begin sequential execution', 'end;'],
    ['IF :n = 0 THEN SEQUENTIAL EXECUTION', 'END IF;'],
    ['IF :n = 0 THEN n = 1; ELSEIF :n = 1 THEN SEQUENTIAL EXECUTION', 'END IF;'],
    ['IF :n = 0 THEN n = 1; ELSE SEQUENTIAL EXECUTION', 'END IF;'],
    ['FOR j IN 1..2 DO SEQUENTIAL EXECUTION', 'END FOR;'],
    ['WHILE :n < 9 DO SEQUENTIAL EXECUTION', 'END WHILE;'],
    ['LOOP SEQUENTIAL EXECUTION', 'END LOOP;'],
  ]) {
    for (const statement of statements) {
      for (const sep of separators) {
        const s = `  ${open}${sep}${statement}\n  ${close}`;
        assert.deepEqual(diags(s), [], s);
      }
    }
  }

  // Mistakes are reported as after a plain `BEGIN`: a wrong closer, no closer, no `THEN`, no operand, a misspelled word
  for (const [statement, expected] of [
    ['FOR i IN 1..3 DO n = :i; END WHILE;', [['HANA-SYN-020', 'END WHILE']]],
    ['FOR i IN 1..3 DO n = :i;', [['HANA-SYN-020', 'END']]],
    ['n = 1; END FOR;', [['HANA-SYN-020', 'END FOR']]],
    ['IF :n > 1 n = 1; END IF;', [['HANA-SYN-025', '1']]],
    ['IF :n > THEN n = 1; END IF;', [['HANA-SYN-024', '>']]],
    ['WHLE :n < 3 DO n = 1; END WHILE;', [['HANA-SYN-021', 'WHLE'], ['HANA-SYN-020', 'END WHILE']]],
  ] as Array<[string, Array<[string, string]>]>) {
    for (const open of ['BEGIN', 'BEGIN SEQUENTIAL EXECUTION', 'BEGIN PARALLEL EXECUTION', 'BEGIN AUTONOMOUS TRANSACTION']) {
      assert.deepEqual(diags(`  ${open} ${statement}\n  END;`), expected, `${open} ${statement}`);
    }
  }
  assert.deepEqual(diags('  IF :n = 0 THEN SEQUENTIAL EXECUTION FOR i IN 1..3 DO n = :i; END LOOP;\n  END IF;'), [['HANA-SYN-020', 'END LOOP']]);

  // A modifier that only `BEGIN` takes is one error, and the statement after it none
  for (const statement of [...statements, 'n = 1;']) {
    for (const sep of separators) {
      assert.deepEqual(diags(`  IF :n = 0 THEN PARALLEL EXECUTION${sep}${statement}\n  END IF;`), [['HANA-SYN-028', 'PARALLEL']], statement);
      assert.deepEqual(diags(`  FOR j IN 1..2 DO AUTONOMOUS TRANSACTION${sep}${statement}\n  END FOR;`), [['HANA-SYN-028', 'AUTONOMOUS']], statement);
    }
  }
  // One word of a modifier is none
  assert.deepEqual(diags('  n = 1 execution IF :n > 0 THEN n = 2; END IF;').filter(([rule]) => rule === 'HANA-SYN-020'), [['HANA-SYN-020', 'END IF']]);
});

test('HANA-SYN-020/025: a compound statement as the action of an exception handler', () => {
  const body = (s: string): string => `DO BEGIN\n  DECLARE n, i INT = 0;\n  DECLARE e CONDITION FOR SQL_ERROR_CODE 10001;\n${s}\n  n = 9;\nEND;`;
  /** `[rule, token, fixed text]` of every diagnostic. */
  const diags = (s: string): Array<[string, string, string]> => {
    const text = body(s);
    return syntaxDiags('hanasql', text).map((d) => [d.ruleId, text.slice(d.start, d.end), d.fixes[0] ? applyTextEdits(text, d.fixes[0].edits) : '']);
  };

  // The action follows the condition list without `;`, on the same line or the next, whatever the condition list
  for (const header of ['DECLARE EXIT HANDLER FOR SQLEXCEPTION', 'DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301', 'DECLARE EXIT HANDLER FOR e, SQL_ERROR_CODE 301, SQLEXCEPTION']) {
    for (const action of [
      'IF :n > 0 THEN n = 1; ELSE RESIGNAL; END IF;',
      'WHILE :n < 3 DO n = :n + 1; IF :n = 2 THEN BREAK; END IF; END WHILE;',
      'FOR i IN 1..2 DO n = :i; CONTINUE; END FOR;',
      'LOOP BREAK; END LOOP;',
    ]) {
      for (const sep of [' ', '\n    ']) {
        const s = `  ${header}${sep}${action}`;
        assert.deepEqual(diags(s), [], s);
      }
    }
  }

  // A missing `;` after the action, or inside it, is still reported
  assert.deepEqual(diags('  DECLARE EXIT HANDLER FOR SQLEXCEPTION n = 1\n  IF :n > 0 THEN n = 2; END IF;').map(([rule, tok]) => [rule, tok]), [['HANA-SYN-025', 'IF']]);
  assert.deepEqual(diags('  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    IF :n > 0 THEN n = 1; END IF\n  n = 2;').map(([rule, tok]) => [rule, tok]), [['HANA-SYN-025', 'n']]);
  // `RESIGNAL` / `SIGNAL <condition>` end their statement: a statement on the next line needs a `;` before it
  assert.deepEqual(diags('  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL\n  CALL p();'), [
    ['HANA-SYN-025', 'CALL', body('  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL;\n  CALL p();')],
  ]);
  assert.deepEqual(diags('  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN\n    SIGNAL e\n    CALL p();\n  END;').map(([rule, tok]) => [rule, tok]), [['HANA-SYN-025', 'CALL']]);
  // ... but their condition and `SET MESSAGE_TEXT` on the next line continue it
  assert.deepEqual(diags("  DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN\n    RESIGNAL\n      SET MESSAGE_TEXT = 'failed';\n  END;"), []);
  assert.deepEqual(diags("  IF :n > 0 THEN\n    SIGNAL\n      e SET MESSAGE_TEXT = 'failed';\n  END IF;"), []);
  // `SET MESSAGE_TEXT <message>` without `=`, in a handler action or elsewhere
  assert.deepEqual(diags("  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL SET MESSAGE_TEXT 'failed: ' || :n;"), [
    ['HANA-SYN-042', "'failed: '", body("  DECLARE EXIT HANDLER FOR SQLEXCEPTION\n    RESIGNAL SET MESSAGE_TEXT = 'failed: ' || :n;")],
  ]);
  assert.deepEqual(diags("  IF :n > 0 THEN SIGNAL e SET MESSAGE_TEXT 'failed'; END IF;").map(([rule, tok]) => [rule, tok]), [['HANA-SYN-042', "'failed'"]]);
});

test('HANA-SYN-026: CDS (.hdbdd / .hdbcds) missing colon, type, and semicolons', () => {
  // Missing `;` on `namespace` / `using`
  const cdsHeader = 'namespace demo.app\nusing demo.common::Types as T\nentity Order { key id : Integer; };';
  const hdrDiags = syntaxDiags('hdbdd', cdsHeader).filter((d) => d.ruleId === 'HANA-SYN-026');
  assert.equal(hdrDiags.length, 2);

  // Missing `:` and missing `;` and missing type in entity body
  const cdsEntity = [
    'namespace demo.app;',
    'entity Order {',
    '    key id Integer;',
    '    title : ;',
    '    price : Decimal(15, 2)',
    '    status : String(10);',
    '};',
  ].join('\n');
  const entDiags = syntaxDiags('hdbdd', cdsEntity).filter((d) => d.ruleId === 'HANA-SYN-026');
  assert.equal(entDiags.length, 3);
  assert.equal(lineOfOffset(cdsEntity, entDiags[0].start), 3);
  assert.equal(lineOfOffset(cdsEntity, entDiags[1].start), 4);
  assert.equal(lineOfOffset(cdsEntity, entDiags[2].start), 6);

  // Valid enum type, structured type, technical configuration & AccessPolicy pass cleanly
  const validCds = [
    'namespace demo.hdi;',
    'context M {',
    '  type ItemState : String(10) { draft = \'D\'; active = \'A\'; };',
    '  type Addr { street : String(80); zip : Integer; };',
    '  entity E {',
    '    @Comment: \'PK\'',
    '    key id : Integer;',
    '    addr : Addr;',
    '  } technical configuration {',
    '    column store;',
    '  };',
    '  AccessPolicy P { grant select on E where id > 0; };',
    '};',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hdbcds', validCds), []);
});

test('HANA-SYN-026: double-quoted CDS element names are element names', () => {
  // Valid: quoted names with and without a blank before `:`, after `key` / `virtual`, in entities and types
  const validQuoted = [
    'namespace demo.shop;',
    'context Shop {',
    '  type Money { "AMOUNT": Decimal(15, 2); "currency code" : String(3); };',
    '  entity Item {',
    '    key "ITEM_ID": Integer;',
    '    key "part no" : String(20);',
    '    "LABEL": String(255);',
    '    @Comment: \'net\'',
    '    "unit price" : Decimal(15, 2);',
    '    "PARENT": Association to Item;',
    '    virtual "SCORE": Integer;',
    '    plain : Integer;',
    '  };',
    '};',
  ].join('\n');
  assert.deepEqual(syntaxDiags('hdbdd', validQuoted), []);
  assert.deepEqual(syntaxDiags('hdbcds', validQuoted), []);

  // Invalid: missing `:` and type after a quoted name, missing `;` before a quoted name on the next line
  const brokenQuoted = [
    'namespace demo.shop;',
    'entity Item {',
    '    key "ITEM_ID" Integer;',
    '    "QTY" Integer;',
    '    "LABEL": ;',
    '    "A" : Integer',
    '    "B" : Integer;',
    '    plain : Integer',
    '    key "C" : Integer;',
    '};',
  ].join('\n');
  const diags = syntaxDiags('hdbdd', brokenQuoted).filter((d) => d.ruleId === 'HANA-SYN-026');
  assert.deepEqual(
    diags.map((d) => [lineOfOffset(brokenQuoted, d.start), d.message]),
    [
      [3, `Expected ':' after CDS field '"ITEM_ID"' before 'Integer'.`],
      [4, `Expected ':' after CDS field '"QTY"' before 'Integer'.`],
      [5, `Expected type specification after ':' for CDS field '"LABEL"'.`],
      [7, `Missing ';' at end of CDS member '"A"' before '"B"'.`],
      [9, `Missing ';' at end of CDS member 'plain' before 'key'.`],
    ]
  );
  // `Insert ':'` lands after the quoted name
  const insertColon = diags[0].fixes?.find((f) => f.title === "Insert ':'");
  assert.ok(insertColon);
  assert.equal(applyTextEdits(brokenQuoted, insertColon.edits).split('\n')[2], '    key "ITEM_ID" : Integer;');
});

test('HANA-SYN-034: XSJS missing, dangling, and consecutive operators & negative checks', () => {
  const xsMissingMul = 'var total = price tax;';
  assert.ok(syntaxDiags('xsjs', xsMissingMul).some((d) => d.ruleId === 'HANA-SYN-034'));

  const xsCondMissing = 'if (price minPrice) { $.response.status = $.net.http.OK; }';
  assert.ok(syntaxDiags('xsjs', xsCondMissing).some((d) => d.ruleId === 'HANA-SYN-034'));

  const xsDanglingOp = 'var total = price * ;\nif (price >= ) {}';
  assert.equal(syntaxDiags('xsjs', xsDanglingOp).filter((d) => d.ruleId === 'HANA-SYN-034').length, 2);

  const xsDupOp = 'if (price >= = minPrice) {}';
  assert.equal(syntaxDiags('xsjs', xsDupOp).filter((d) => d.ruleId === 'HANA-SYN-034').length, 1);

  // Negative checks: strict equality `===` / `!==`, regexes, methods, ASI across lines
  const validJs = [
    'function calc(price, tax) {',
    '  var ok = price === tax && price !== 0;',
    '  var matched = /abc/.test("abc");',
    '  var a = price',
    '  var b = tax;',
    '  return { get val() { return a + b; }, matched: matched, ok: ok };',
    '}',
  ].join('\n');
  assert.deepEqual(syntaxDiags('xsjs', validJs), []);
});

test('HANA-SYN-027: SELECT query clause ordering, duplicate clauses & negative checks', () => {
  const syn27 = (lang: string, code: string) =>
    syntaxDiags(lang, code).filter((d) => d.ruleId === 'HANA-SYN-027');

  // 1. Out-of-order clauses
  const whereBeforeFrom = syn27('hanasql', 'SELECT "A" WHERE "A" = 1 FROM "T";');
  assert.equal(whereBeforeFrom.length, 1);
  assert.match(whereBeforeFrom[0].message, /after 'FROM'/);

  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" ORDER BY "A" WHERE "B" = 1;').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A", COUNT(*) FROM "T" HAVING COUNT(*) > 1 GROUP BY "A";').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" LIMIT 10 ORDER BY "A";').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" OFFSET 5;').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" INTO #TMP WHERE "A" = 1;').length, 1);

  // 2. Duplicate non-repeatable clauses
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" WHERE "A" = 1 WHERE "B" = 2;').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T" ORDER BY "A" ORDER BY "B";').length, 1);
  assert.equal(syn27('hanasql', 'SELECT "A" INTO lv_a FROM "T" INTO lv_b;').length, 1);

  // 3. Unparenthesized ORDER BY before UNION & bad clause inside CTE
  assert.equal(syn27('hanasql', 'SELECT "A" FROM "T1" ORDER BY "A" UNION SELECT "A" FROM "T2";').length, 1);
  assert.equal(syn27('hanasql', 'WITH c AS (SELECT "A" WHERE "A" = 1 FROM "T") SELECT * FROM c;').length, 1);

  // 4. Negative tests: complex valid HANA queries must emit ZERO HANA-SYN-027 diagnostics
  const validQueries = [
    'WITH cte AS (SELECT "ID", "CAT", "VAL" FROM "BASE" WHERE "ACTIVE" = 1)',
    'SELECT "CAT", COUNT(*) AS "CNT", STRING_AGG("ID", \',\' ORDER BY "ID") AS "IDS",',
    '  ROW_NUMBER() OVER (PARTITION BY "CAT" ORDER BY "VAL" DESC) AS "RN",',
    '  CASE WHEN EXTRACT(YEAR FROM "CREATED_AT") >= 2024 THEN 1 ELSE 0 END AS "RECENT"',
    'FROM cte FOR SYSTEM_TIME AS OF UTCTIMESTAMP \'2025-01-01 00:00:00\'',
    'WHERE "FLAG" IS NOT DISTINCT FROM 1 AND EXISTS (SELECT 1 FROM "OTHER" o WHERE o."ID" = cte."ID")',
    'GROUP BY "CAT", "ID", "VAL", "CREATED_AT"',
    'HAVING COUNT(*) >= 1',
    'WINDOW w AS (PARTITION BY "CAT" ORDER BY "VAL")',
    'ORDER BY "CAT" ASC',
    'LIMIT 50 OFFSET 10;',
    'SELECT COUNT(*) INTO lv_cnt FROM "BASE" WHERE "ACTIVE" = 1;',
    'SELECT "A" FROM "T1" WHERE "X" = 1 UNION ALL SELECT "A" FROM "T2" WHERE "X" = 2 ORDER BY "A";',
    '(SELECT "A" FROM "T1" ORDER BY "A") UNION (SELECT "A" FROM "T2" ORDER BY "A");',
  ].join('\n');
  assert.deepEqual(syn27('hanasql', validQueries), []);
});

test('HANA-SYN-028: SQLScript routine header, USING, block declaration ordering, handler conflicts & unreachable statements', () => {
  const syn28 = (lang: string, code: string) =>
    syntaxDiags(lang, code).filter((d) => d.ruleId === 'HANA-SYN-028');

  // 1. Misplaced header clause after AS, duplicate header options, and RETURNS ordering
  assert.ok(
    syn28('hanasql', 'CREATE PROCEDURE p() AS READS SQL DATA BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /before 'AS'/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hanasql', 'CREATE PROCEDURE p() READS SQL DATA READS SQL DATA AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /Duplicate 'READS SQL DATA'/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbfunction', 'FUNCTION f(IN x INT) LANGUAGE SQLSCRIPT RETURNS INT AS BEGIN RETURN x; END;').some((d) =>
      /'RETURNS' clause must appear before/i.test(d.message)
    )
  );

  // 2. Parameter & routine header compatibility
  assert.ok(
    syn28('hdbfunction', 'FUNCTION f(OUT x INT) RETURNS INT AS BEGIN x = 1; END;').some((d) =>
      /'OUT' is not allowed in a FUNCTION header/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hanasql', 'CREATE FUNCTION f(INOUT x INT) RETURNS INT AS BEGIN RETURN; END;').some((d) =>
      /'INOUT' is not allowed in a FUNCTION header/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hanasql', 'CREATE FUNCTION f(IN x INT) AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /Missing 'RETURNS' clause/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() RETURNS INT AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /'RETURNS' clause is not allowed in a PROCEDURE header/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbfunction', 'FUNCTION f() RETURNS INT STRUCTURED FILTER CHECK AS BEGIN RETURN; END;').length === 0
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() STRUCTURED FILTER CHECK AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /'STRUCTURED FILTER CHECK' is only supported in FUNCTION/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbfunction', 'FUNCTION f() RETURNS x INT LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN x = 1; END').length === 0
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() READS SQL DATA AUTOCOMMIT DDL ON AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /'AUTOCOMMIT DDL' is not allowed in a 'READS SQL DATA' procedure/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() SEQUENTIAL EXECUTION AS BEGIN SELECT 1 FROM DUMMY; END;').some((d) =>
      /'SEQUENTIAL EXECUTION' must appear immediately after 'BEGIN'/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() AS BEGIN READS SQL DATA; SELECT 1 FROM DUMMY; END').some((d) =>
      /'READS SQL DATA' must appear before 'AS'/i.test(d.message)
    )
  );

  // 3. USING placement
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() USING SYS.SQLSCRIPT_STRING AS LIB; AS BEGIN SELECT 1 FROM DUMMY; END').some((d) =>
      /'USING' library declaration must appear after 'AS'/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() AS BEGIN DECLARE v INT; USING SYS.SQLSCRIPT_STRING AS LIB; v = 1; END').some((d) =>
      /'USING' declaration must appear before 'DECLARE'/i.test(d.message)
    )
  );
  assert.ok(
    syn28(
      'hdbprocedure',
      'PROCEDURE p() AS BEGIN IF 1 = 1 THEN USING SYS.SQLSCRIPT_STRING AS LIB; END IF; END'
    ).some((d) => /routine root level/i.test(d.message))
  );

  // 4. Compound block declaration / handler / modifier ordering
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() AS BEGIN SELECT 1 FROM DUMMY; DECLARE v INT; v = 1; END').some((d) =>
      /'DECLARE' must appear before executable statements/i.test(d.message)
    )
  );
  assert.ok(
    syn28(
      'hdbprocedure',
      'PROCEDURE p() AS BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL; DECLARE c CONDITION; SELECT 1 FROM DUMMY; END'
    ).some((d) => /must appear before 'DECLARE \.\.\. HANDLER'/i.test(d.message))
  );
  assert.ok(
    syn28(
      'hdbprocedure',
      'PROCEDURE p() AS BEGIN SELECT 1 FROM DUMMY; DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL; END'
    ).some((d) => /'DECLARE \.\.\. HANDLER' must appear before executable statements/i.test(d.message))
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() AS BEGIN DECLARE v INT; SEQUENTIAL EXECUTION; v = 1; END').some((d) =>
      /'SEQUENTIAL EXECUTION' must appear immediately after the block opener/i.test(d.message)
    )
  );
  assert.ok(
    syn28('hdbprocedure', 'PROCEDURE p() AS BEGIN IF 1 = 1 THEN PARALLEL EXECUTION SELECT 1 FROM DUMMY; END IF; END').some(
      (d) => /'PARALLEL EXECUTION' is only valid on a 'BEGIN' block/i.test(d.message)
    )
  );

  // 5. EXIT / CONTINUE handler conflicts and duplicates
  assert.ok(
    syn28(
      'hdbprocedure',
      `PROCEDURE p() AS BEGIN
         DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1299 RESIGNAL;
         DECLARE CONTINUE HANDLER FOR SQLEXCEPTION BEGIN END;
       END`
    ).some((d) => /cannot appear in the same scope/i.test(d.message))
  );
  assert.ok(
    syn28(
      'hdbprocedure',
      `PROCEDURE p() AS BEGIN
         DECLARE CONTINUE HANDLER FOR SQLEXCEPTION SELECT 1 FROM DUMMY;
         IF 1 = 1 THEN
           DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1299 RESIGNAL;
           SELECT 1 FROM DUMMY;
         END IF;
       END`
    ).some((d) => /inside an enclosing 'CONTINUE HANDLER' scope/i.test(d.message))
  );
  assert.ok(
    syn28(
      'hdbprocedure',
      `PROCEDURE p() AS BEGIN
         DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
         DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN END;
       END`
    ).some((d) => /Duplicate condition handler for 'SQLEXCEPTION'/i.test(d.message))
  );

  // 6. Unreachable statements (warning + unnecessary tag)
  const unreachDiags = syn28(
    'hdbprocedure',
    `PROCEDURE p(OUT o INT) AS
     BEGIN
       IF 1 = 1 THEN
         RETURN;
         o = 99;
       END IF;
       LOOP
         BREAK;
         o = 2;
       END LOOP;
     END`
  );
  assert.equal(unreachDiags.length, 2);
  assert.ok(unreachDiags.every((d) => d.severity === 'warning' && d.tags?.includes('unnecessary')));

  // A CONTINUE handler of the block, or of one around it, may catch a SIGNAL: the next statement runs
  const afterSignal = (handler: string, signal: string): number =>
    syn28(
      'hanasql',
      `DO BEGIN
         DECLARE late CONDITION FOR SQL_ERROR_CODE 10002;
         DECLARE early CONDITION FOR SQL_ERROR_CODE 10003;
         DECLARE other CONDITION;
         DECLARE ${handler} BEGIN END;
         IF 1 = 1 THEN ${signal}; SELECT 1 AS n FROM dummy; END IF;
       END;`
    ).filter((d) => d.message.startsWith('Unreachable')).length;
  for (const [handler, signal] of [
    ['CONTINUE HANDLER FOR SQLEXCEPTION', 'SIGNAL SQL_ERROR_CODE 10001'],
    ['CONTINUE HANDLER FOR SQL_ERROR_CODE 10003, SQL_ERROR_CODE 10001', "SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'late'"],
    ['CONTINUE HANDLER FOR late', 'SIGNAL late'],
    ['CONTINUE HANDLER FOR late', 'SIGNAL SQL_ERROR_CODE 10002'],
    ['CONTINUE HANDLER FOR SQL_ERROR_CODE 10002', 'SIGNAL "LATE"'],
    ['CONTINUE HANDLER FOR early, late', 'SIGNAL late'],
    // The code of the condition is not known
    ['CONTINUE HANDLER FOR other', 'SIGNAL late'],
    ['CONTINUE HANDLER FOR late', 'SIGNAL other'],
    ['CONTINUE HANDLER FOR late', 'SIGNAL undeclared'],
  ]) {
    assert.equal(afterSignal(handler, signal), 0, `${handler}: ${signal}`);
  }
  for (const [handler, signal] of [
    ['CONTINUE HANDLER FOR SQL_ERROR_CODE 10003', 'SIGNAL SQL_ERROR_CODE 10001'],
    ['CONTINUE HANDLER FOR SQL_ERROR_CODE 10003', 'SIGNAL late'],
    ['CONTINUE HANDLER FOR early', 'SIGNAL late'],
    ['CONTINUE HANDLER FOR late', 'SIGNAL SQL_ERROR_CODE 10001'],
    ['EXIT HANDLER FOR SQLEXCEPTION', 'SIGNAL SQL_ERROR_CODE 10001'],
    ['CONTINUE HANDLER FOR SQLEXCEPTION', 'RETURN'],
  ]) {
    assert.equal(afterSignal(handler, signal), 1, `${handler}: ${signal}`);
  }
  // A name means the declaration of the innermost block
  const shadowed =
    'DO BEGIN DECLARE c CONDITION FOR SQL_ERROR_CODE 10001; DECLARE CONTINUE HANDLER FOR c BEGIN END; ' +
    'BEGIN DECLARE c CONDITION FOR SQL_ERROR_CODE 10002; SIGNAL c; SELECT 1 AS n FROM dummy; END; END;';
  assert.equal(syn28('hanasql', shadowed).length, 1);
  // A handler whose block has ended catches nothing
  const ended = 'DO BEGIN BEGIN DECLARE CONTINUE HANDLER FOR SQLEXCEPTION BEGIN END; END; SIGNAL SQL_ERROR_CODE 10001; SELECT 1 AS n FROM dummy; END;';
  assert.equal(syn28('hanasql', ended).length, 1);

  // 7. Negative checks: complex valid SAP HANA SQLScript must yield 0 diagnostics
  const validComplexProc = `
    CREATE PROCEDURE "demo::complex_proc" (IN iv_flag INT, OUT ov_res INT)
    LANGUAGE SQLSCRIPT
    SQL SECURITY INVOKER
    DEFAULT SCHEMA "DEMO"
    DETERMINISTIC
    WITH ENCRYPTION
    AUTOCOMMIT DDL OFF
    AS
    USING SYS.SQLSCRIPT_STRING AS STR_LIB;
    BEGIN SEQUENTIAL EXECUTION
      DECLARE c_custom CONDITION FOR SQL_ERROR_CODE 10001;
      DECLARE EXIT HANDLER FOR c_custom
      BEGIN
        DECLARE v_err NVARCHAR(100) := 'err';
        ov_res = 0;
      END;
      DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;

      IF CASE WHEN :iv_flag = 1 THEN 1 ELSE 0 END = 1 THEN
        DECLARE v_local INT DEFAULT 1;
        DECLARE CONTINUE HANDLER FOR SQLEXCEPTION ov_res = -1;
        IF :v_local = 1 THEN
          RETURN;
        ELSE
          ov_res = 2;
        END IF;
        ov_res = :ov_res + 1;
      ELSEIF :iv_flag = 2 THEN
        DECLARE v_loop INT DEFAULT 0;
        WHILE :v_loop < 3 DO SEQUENTIAL EXECUTION
          v_loop = :v_loop + 1;
        END WHILE;
      ELSE
        ov_res = -1;
      END IF;

      MERGE INTO tgt USING src ON tgt.id = src.id
      WHEN MATCHED THEN UPDATE SET tgt.val = src.val;
    END;
  `;
  assert.deepEqual(syn28('hanasql', validComplexProc), []);

  const validUsingAtRootBegin = `
    PROCEDURE "demo::using_in_begin" (OUT ov_len INT)
    LANGUAGE SQLSCRIPT SQL SECURITY INVOKER READS SQL DATA AS
    BEGIN
      USING SYS.SQLSCRIPT_STRING AS STR_LIB;
      DECLARE v_tmp INT := 0;
      ov_len = LENGTH('abc');
    END
  `;
  assert.deepEqual(syn28('hdbprocedure', validUsingAtRootBegin), []);

  const validAlterAndMisc = `
    ALTER FUNCTION "demo::fn_alter" () AS BEGIN x = 1; END;
    ALTER PROCEDURE "demo::p_recomp" RECOMPILE;
    DROP FUNCTION "demo::fn_old";
    FUNCTION "demo::fn_scalar" (IN a INT) RETURNS b INT DETERMINISTIC STRUCTURED FILTER CHECK AS BEGIN b = :a + 1; END
  `;
  assert.deepEqual(syn28('hanasql', validAlterAndMisc), []);
});

test('HANA-SYN-029: context-sensitive SQLScript statement legality & DETERMINISTIC checks', () => {
  const syn29 = (lang: string, code: string) =>
    syntaxDiags(lang, code).filter((d) => d.ruleId === 'HANA-SYN-029');

  // 1. Read-only restrictions in FUNCTION & READS SQL DATA PROCEDURE
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() READS SQL DATA AS BEGIN INSERT INTO MY_TAB VALUES (1); END').some((d) =>
      /'INSERT' on persistent table 'MY_TAB' is not allowed/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbfunction', 'FUNCTION f() RETURNS r INT AS BEGIN UPDATE MY_TAB SET a = 1; r = 1; END').some((d) =>
      /'UPDATE' on persistent table 'MY_TAB' is not allowed/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() READS SQL DATA AS BEGIN DELETE FROM MY_TAB; END').some((d) =>
      /'DELETE' on persistent table/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() READS SQL DATA AS BEGIN CREATE TABLE T (A INT); END').some((d) =>
      /DDL statement 'CREATE' is not allowed/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() READS SQL DATA AS BEGIN COMMIT; END').some((d) =>
      /Transaction control statement 'COMMIT' is not allowed/i.test(d.message)
    )
  );
  // Dynamic SQL runs read-only in a READS SQL DATA procedure: a static write statement is an error there
  assert.ok(
    syn29('hdbprocedure', "PROCEDURE p() READS SQL DATA AS BEGIN EXECUTE IMMEDIATE 'DROP TABLE T'; END").some((d) =>
      /Dynamic SQL in a READS SQL DATA procedure runs read-only; 'DROP' is not a read-only statement/i.test(d.message)
    )
  );
  assert.ok(
    syn29(
      'hdbprocedure',
      'PROCEDURE p() READS SQL DATA AS BEGIN BEGIN AUTONOMOUS TRANSACTION INSERT INTO LOG_TAB VALUES (1); END; END'
    ).some((d) => /'BEGIN AUTONOMOUS TRANSACTION' is not allowed/i.test(d.message))
  );
  // A function may call (read-only) procedures; `SQLSCRIPT_LOGGING`'s `LOG` is not available in a scalar UDF.
  assert.deepEqual(syn29('hdbfunction', 'FUNCTION f() RETURNS r INT AS BEGIN CALL other_proc(); r = 1; END'), []);
  assert.deepEqual(
    syn29(
      'hdbtablefunction',
      "FUNCTION f() RETURNS TABLE (a INT) AS BEGIN USING SQLSCRIPT_LOGGING AS lg; CALL lg:LOG('debug', 'all', 'go'); RETURN SELECT 1 AS a FROM DUMMY; END"
    ),
    []
  );
  assert.ok(
    syn29(
      'hdbfunction',
      "FUNCTION f() RETURNS r INT AS BEGIN USING SYS.SQLSCRIPT_LOGGING AS lg; CALL lg:LOG('debug', 'all', 'go'); r = 1; END"
    ).some((d) => /'SQLSCRIPT_LOGGING' procedure 'LOG' is not available inside a scalar FUNCTION/.test(d.message))
  );
  assert.ok(
    syn29(
      'hdbfunction',
      'FUNCTION f() RETURNS r INT AS BEGIN BEGIN PARALLEL EXECUTION SELECT 1 FROM DUMMY; END; r = 1; END'
    ).some((d) => /'BEGIN PARALLEL EXECUTION' is not allowed inside a FUNCTION/i.test(d.message))
  );

  // 2. DETERMINISTIC non-deterministic built-in & sequence warnings
  const detDiags = syn29(
    'hdbfunction',
    `FUNCTION f() RETURNS r NVARCHAR(64) DETERMINISTIC AS
     BEGIN
       DECLARE u INT;
       SELECT MY_SEQ.NEXTVAL INTO u FROM DUMMY;
       r = CAST(RAND() AS NVARCHAR(64)) || TO_NVARCHAR(CURRENT_TIMESTAMP) || SESSION_CONTEXT('XS_USER');
     END`
  );
  assert.equal(detDiags.length, 4);
  assert.ok(detDiags.every((d) => d.severity === 'warning'));

  // 3. RETURN rules by routine kind
  assert.ok(
    syn29('hdbtablefunction', 'FUNCTION f() RETURNS TABLE (A INT) AS BEGIN DECLARE x INT := 1; END').some((d) =>
      /Table UDF body is missing a 'RETURN/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbtablefunction', 'FUNCTION f() RETURNS TABLE (A INT) AS BEGIN RETURN; END').some((d) =>
      /Table UDF cannot use bare 'RETURN;'/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbfunction', 'FUNCTION f() RETURNS x INT AS BEGIN RETURN 1; END').some((d) =>
      /'RETURN <expr>' is only allowed in a Table UDF/i.test(d.message)
    )
  );
  // A named table type after RETURNS makes a table UDF too (sql-sqlscript.md §4.1b)
  const namedType = [
    'FUNCTION "SALES"."acme.sales::tf_open" (IN since DATE) RETURNS "SALES"."acme.sales::tt_order" LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS id FROM dummy; END',
    'FUNCTION tf_open () RETURNS tt_order AS BEGIN RETURN SELECT 1 AS id FROM dummy; END',
    'FUNCTION tf_open () RETURNS s.tt_order READS SQL DATA AS BEGIN RETURN SELECT 1 AS id FROM dummy; END',
    'FUNCTION tf_open () RETURNS "acme.sales::tt_order" LANUAGE SQLSCRIPT AS BEGIN RETURN SELECT 1 AS id FROM dummy; END',
  ];
  for (const src of namedType) {
    assert.deepEqual(syn29('hdbtablefunction', src), [], src);
    assert.deepEqual(syn29('hdbfunction', src), [], src);
  }
  assert.deepEqual(syn29('sql', `CREATE ${namedType[1]};`), []);
  assert.ok(
    syn29('hdbtablefunction', 'FUNCTION tf_open () RETURNS "acme.sales::tt_order" AS BEGIN lt = SELECT 1 AS id FROM dummy; END').some((d) =>
      /Table UDF body is missing a 'RETURN/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbtablefunction', 'FUNCTION tf_open () RETURNS tt_order AS BEGIN RETURN; END').some((d) => /Table UDF cannot use bare 'RETURN;'/i.test(d.message))
  );
  // A built-in type, with or without a name, and a misspelled one stay scalar returns
  for (const ret of ['INT', 'r INT', 'r NVARCHAR(10)', 'INTEGR']) {
    assert.ok(
      syn29('hdbfunction', `FUNCTION f() RETURNS ${ret} AS BEGIN RETURN 1; END`).some((d) => /'RETURN <expr>' is only allowed in a Table UDF/i.test(d.message)),
      ret
    );
  }
  assert.ok(
    syntaxDiags('hdbfunction', 'FUNCTION f() RETURNS INTEGR AS BEGIN END').some((d) => d.ruleId === 'HANA-SYN-021' && /INTEGER/.test(d.message))
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN RETURN 1; END').some((d) =>
      /'RETURN <expr>' is only allowed in a Table UDF/i.test(d.message)
    )
  );

  // 4. BREAK / CONTINUE outside loop, RESIGNAL outside handler, SIGNAL code range
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN BREAK; END').some((d) =>
      /'BREAK' is only allowed inside a 'LOOP', 'WHILE', or 'FOR'/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN CONTINUE; END').some((d) =>
      /'CONTINUE' is only allowed inside a 'LOOP', 'WHILE', or 'FOR'/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN RESIGNAL; END').some((d) =>
      /'RESIGNAL' is only allowed inside a 'DECLARE \.\.\. HANDLER'/i.test(d.message)
    )
  );
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN SIGNAL SQL_ERROR_CODE 500; END').some((d) =>
      /between 10000 and 19999/i.test(d.message)
    )
  );

  // 5. Nested DO BEGIN, AUTONOMOUS TRANSACTION & PARALLEL EXECUTION restrictions
  assert.ok(
    syn29('hdbprocedure', 'PROCEDURE p() AS BEGIN DO BEGIN SELECT 1 FROM DUMMY; END; END').some((d) =>
      /Nested 'DO BEGIN \.\.\. END'/i.test(d.message)
    )
  );
  assert.ok(
    syn29(
      'hdbprocedure',
      `PROCEDURE p() AS BEGIN
         BEGIN AUTONOMOUS TRANSACTION
           DECLARE CURSOR c FOR SELECT 1 FROM DUMMY;
           CALL helper_proc();
           CREATE TABLE T_TMP (A INT);
           OPEN c;
         END;
       END`
    ).length === 4
  );
  assert.ok(
    syn29(
      'hdbprocedure',
      `PROCEDURE p() AS BEGIN
         BEGIN PARALLEL EXECUTION
           DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
           CREATE TABLE T_PAR (A INT);
           COMMIT;
           EXEC 'SELECT 1 FROM DUMMY';
         END;
       END`
    ).length === 4
  );

  // 6. Top-level imperative statements outside routine / DO BEGIN
  assert.ok(
    syn29('hanasql', 'DECLARE v INT := 1;\nRETURN;').length === 2
  );
  assert.ok(
    syn29('hanasql', 'IF 1 = 1 THEN SELECT 1 FROM DUMMY; END IF;').some((d) =>
      /Imperative statement 'IF' is only allowed inside a routine/i.test(d.message)
    )
  );

  // 7. Negative checks: all valid SQLScript contexts must yield 0 HANA-SYN-029 diagnostics
  const validContextCases = `
    CREATE PROCEDURE "demo::ro_tablevar_proc" (OUT ot TABLE (ID INT))
    LANGUAGE SQLSCRIPT READS SQL DATA AS
    BEGIN
      DECLARE lt TABLE (ID INT);
      :lt.INSERT((1), 1);
      INSERT INTO :lt VALUES (2);
      UPDATE :lt SET ID = 3 WHERE ID = 2;
      DELETE FROM :lt WHERE ID = 1;
      SELECT 1 FROM DUMMY;
      ot = SELECT * FROM :lt;
      RETURN;
    END;

    CREATE PROCEDURE "demo::rw_full_proc" () LANGUAGE SQLSCRIPT AS
    BEGIN
      DECLARE c_dup CONDITION FOR SQL_ERROR_CODE 301;
      DECLARE c_user CONDITION FOR SQL_ERROR_CODE 10001;
      DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
      DECLARE i INT := 0;

      WHILE :i < 5 DO
        i = :i + 1;
        IF :i = 2 THEN
          CONTINUE;
        ELSEIF :i = 4 THEN
          BREAK;
        END IF;
      END WHILE;

      BEGIN AUTONOMOUS TRANSACTION
        INSERT INTO "AUDIT_LOG" VALUES ('ok');
        COMMIT;
        BEGIN AUTONOMOUS TRANSACTION
          ROLLBACK;
        END;
      END;

      BEGIN PARALLEL EXECUTION
        UPDATE "CTAB1" SET A = 1;
        CALL "demo::sub_rw_1"();
      END;

      IF 1 = 0 THEN
        SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'bad';
      END IF;
    END;

    CREATE FUNCTION "demo::det_scalar_fn" (IN a INT, IN b INT)
    RETURNS res INT DETERMINISTIC AS
    BEGIN
      IF :a < 0 THEN
        res = 0;
        RETURN;
      END IF;
      res = :a + :b;
    END;

    CREATE FUNCTION "demo::tudf_branch" (IN flag INT)
    RETURNS TABLE (A INT) AS
    BEGIN
      DECLARE buf TABLE (A INT);
      :buf.INSERT((1), 1);
      IF :flag > 0 THEN
        RETURN SELECT A FROM :buf;
      ELSE
        RETURN SELECT 0 AS A FROM DUMMY;
      END IF;
    END;

    DO BEGIN
      DECLARE v_x INT := 1;
      v_x = :v_x + 1;
    END;
  `;
  assert.deepEqual(syn29('hanasql', validContextCases), []);
});

test('HANA-SYN-004: strict HDI artifact roots, invalid CREATE objects, and single-object trailing statements', () => {
  const syn04 = (lang: string, code: string) => syntaxDiags(lang, code).filter((d) => d.ruleId === 'HANA-SYN-004');

  // Wrong root keywords or mismatched CREATE object kinds in HDI artifacts
  assert.ok(syn04('hdbprocedure', 'SELECT 1 FROM DUMMY;').length >= 1);
  assert.ok(syn04('hdbprocedure', 'CREATE VIEW "V" AS SELECT 1 AS A FROM DUMMY;').length >= 1);
  assert.ok(syn04('hdbfunction', 'PROCEDURE "P"() AS BEGIN END').length >= 1);
  assert.ok(syn04('hdbview', 'COLUMN TABLE "T" ("ID" INT);').length >= 1);

  // Trailing statements after a single-object HDI declaration (with and without `;` after END)
  assert.ok(
    syn04('hdbprocedure', 'PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END; SELECT 2 FROM DUMMY;').length >= 1
  );
  assert.ok(
    syn04('hdbprocedure', 'PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END SELECT 2 FROM DUMMY;').length >= 1
  );
  assert.ok(
    syn04('hdbprocedure', 'PROCEDURE "P"() LANGUAGE SQLSCRIPT AS HEADER ONLY; SELECT 1 FROM DUMMY;').length >= 1
  );
  assert.ok(
    syn04(
      'hdbfunction',
      'FUNCTION "F1"() RETURNS r INT AS BEGIN r = 1; END; FUNCTION "F2"() RETURNS r INT AS BEGIN r = 2; END'
    ).length >= 1
  );
  assert.ok(
    syn04(
      'hdblibrary',
      'LIBRARY "L" AS BEGIN PUBLIC VARIABLE c CONSTANT INT := 1; END; SELECT 1 FROM DUMMY;'
    ).length >= 1
  );
  assert.ok(
    syn04(
      'hdbtrigger',
      'TRIGGER "TRG" AFTER INSERT ON "T" FOR EACH ROW BEGIN END; SELECT 1 FROM DUMMY;'
    ).length >= 1
  );
  assert.ok(syn04('hdbtable', 'COLUMN TABLE "T1" ("ID" INT); COLUMN TABLE "T2" ("ID" INT);').length >= 1);
  assert.ok(
    syn04('hdbview', 'VIEW "V1" AS SELECT 1 AS A FROM DUMMY; VIEW "V2" AS SELECT 2 AS B FROM DUMMY;').length >= 1
  );

  // Negative checks: keyword typos keep HANA-SYN-021 QuickFixes without spurious HANA-SYN-004
  const typoFn = syntaxDiags('hdbfunction', 'FUNC "my_fn"() RETURNS r INT AS BEGIN r = 1; END');
  assert.ok(typoFn.some((d) => d.ruleId === 'HANA-SYN-021' && d.fixes.length > 0));
  assert.deepEqual(
    typoFn.filter((d) => d.ruleId === 'HANA-SYN-004'),
    []
  );

  const typoCreateProc = syntaxDiags('hanasql', 'CREATE PROCEDUR "P"() AS BEGIN END;');
  assert.ok(typoCreateProc.some((d) => d.ruleId === 'HANA-SYN-021' && d.fixes.length > 0));
  assert.deepEqual(
    typoCreateProc.filter((d) => d.ruleId === 'HANA-SYN-004'),
    []
  );

  // Negative checks: valid single-object HDI constructs (USING before BEGIN, foreign bodies, Cloud variants)
  assert.deepEqual(
    syn04('hdbprocedure', 'PROCEDURE "P"() LANGUAGE SQLSCRIPT AS USING "LIB" AS L; BEGIN SELECT 1 FROM DUMMY; END'),
    []
  );
  assert.deepEqual(
    syn04(
      'hdbprocedure',
      `PROCEDURE "P"() LANGUAGE R AS
BEGIN
  result <- data.frame(A = 1);
END`
    ),
    []
  );
  assert.deepEqual(
    syn04(
      'hdbvirtualfunction',
      'VIRTUAL FUNCTION "VF"() RETURNS TABLE ("ID" INT) CONFIGURATION \'{"remote":true}\''
    ),
    []
  );
  assert.deepEqual(syn04('hdbcollectionindex', 'HASH INDEX "IDX1" ON "COL1"($."lastName")'), []);
  assert.deepEqual(syn04('hdbcollectionindex', 'BLOCK RANGE INDEX "IDX2" ON "COL1"($."ts")'), []);
  assert.deepEqual(syn04('hdbfabricvirtualtable', 'SHARED SNAPSHOT REPLICA PAGE LOADABLE ON "MY_VT"'), []);

  // Multi-statement contexts excluded from single-object HANA-SYN-004 restriction
  assert.deepEqual(syn04('hdbdropcreatetable', 'DROP TABLE "T"; COLUMN TABLE "T" ("ID" INT)'), []);
  assert.deepEqual(
    syn04('hanasql', 'SELECT 1 FROM DUMMY; SELECT 2 FROM DUMMY; CREATE PROCEDURE "P"() AS BEGIN END;'),
    []
  );
  assert.deepEqual(
    syn04('hdbmigrationtable', '== version=1\nDROP TABLE "T";\nCOLUMN TABLE "T" ("ID" INT);'),
    []
  );
});

test('HANA-SYN-028 / HANA-SYN-029: .hdblibrary member ordering/visibility and .hdbtrigger body restrictions', () => {
  const synLibTrg = (lang: string, code: string) =>
    syntaxDiags(lang, code).filter((d) => d.ruleId === 'HANA-SYN-004' || d.ruleId === 'HANA-SYN-028' || d.ruleId === 'HANA-SYN-029');

  // .hdblibrary: VARIABLE after PROCEDURE (HANA-SYN-028)
  assert.ok(
    synLibTrg(
      'hdblibrary',
      `LIBRARY "pkg::lib" AS BEGIN
        PUBLIC PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END;
        PUBLIC VARIABLE "V_LATE" CONSTANT INT := 1;
      END`
    ).some((d) => d.ruleId === 'HANA-SYN-028' && /before member/i.test(d.message))
  );

  // .hdblibrary: USING after VARIABLE (HANA-SYN-028)
  assert.ok(
    synLibTrg(
      'hdblibrary',
      `LIBRARY "pkg::lib" AS BEGIN
        PUBLIC VARIABLE "V_C" CONSTANT INT := 1;
        USING "pkg::other" AS other;
      END`
    ).some((d) => d.ruleId === 'HANA-SYN-028' && /USING/i.test(d.message))
  );

  // .hdblibrary: DEFAULT / = / := initializer on non-CONSTANT library variable (HANA-SYN-028)
  for (const initClause of ['DEFAULT 1', '= 1', ':= 1']) {
    assert.ok(
      synLibTrg(
        'hdblibrary',
        `LIBRARY "pkg::lib" AS BEGIN
          PRIVATE VARIABLE "V_BAD" INT ${initClause};
        END`
      ).some((d) => d.ruleId === 'HANA-SYN-028' && /CONSTANT/i.test(d.message))
    );
  }

  // .hdblibrary: missing PUBLIC/PRIVATE visibility and direct statements outside members (HANA-SYN-029)
  assert.ok(
    synLibTrg(
      'hdblibrary',
      `LIBRARY "pkg::lib" AS BEGIN
        VARIABLE "V_NO_VIS" CONSTANT INT := 1;
        FUNCTION "F_NO_VIS"() RETURNS res INT AS BEGIN res = 1; END;
        SELECT 1 FROM DUMMY;
        DECLARE "V_LOCAL" INT;
      END`
    ).filter((d) => d.ruleId === 'HANA-SYN-029').length >= 4
  );

  // .hdblibrary: member bodies still get nested HANA-SYN-029 checks
  assert.ok(
    synLibTrg(
      'hdblibrary',
      `LIBRARY "pkg::lib" AS BEGIN
        PUBLIC FUNCTION "F_BAD"() RETURNS res INT AS BEGIN
          INSERT INTO "PERSISTENT_TAB" VALUES (1);
          res = 1;
        END;
      END`
    ).some((d) => d.ruleId === 'HANA-SYN-029' && /PERSISTENT_TAB/i.test(d.message))
  );

  // .hdblibrary valid complete artifact (mixed omitted/present `;` after member END)
  assert.deepEqual(
    synLibTrg(
      'hdblibrary',
      `LIBRARY "pkg::lib" LANGUAGE SQLSCRIPT AS BEGIN
        USING "pkg::other" AS other;
        PUBLIC VARIABLE "C_RATE" CONSTANT DECIMAL(10, 2) := 0.19;
        PRIVATE VARIABLE "V_CACHE" INT;
        PRIVATE FUNCTION "F_HELPER"(IN x INT) RETURNS res INT AS BEGIN
          res = :x + 1;
        END
        PUBLIC PROCEDURE "P_RUN"(IN x INT, OUT y INT) AS BEGIN
          DECLARE v_tmp INT := :x;
          y = :v_tmp;
        END;
      END`
    ),
    []
  );

  // .hdbtrigger: disallowed DDL, TCL, dynamic SQL, AUTONOMOUS, PARALLEL, RETURN <expr> (HANA-SYN-029)
  const triggerBodyBad = (stmt: string) =>
    `TRIGGER "pkg::trg" AFTER INSERT ON "TAB" FOR EACH ROW BEGIN ${stmt} END`;
  assert.ok(synLibTrg('hdbtrigger', triggerBodyBad('COMMIT;')).some((d) => d.ruleId === 'HANA-SYN-029'));
  assert.ok(synLibTrg('hdbtrigger', triggerBodyBad('ROLLBACK;')).some((d) => d.ruleId === 'HANA-SYN-029'));
  assert.ok(
    synLibTrg('hdbtrigger', triggerBodyBad('CREATE COLUMN TABLE "TMP" ("A" INT);')).some((d) => d.ruleId === 'HANA-SYN-029')
  );
  assert.ok(
    synLibTrg('hdbtrigger', triggerBodyBad("EXECUTE IMMEDIATE 'DROP TABLE \"X\"';")).some((d) => d.ruleId === 'HANA-SYN-029')
  );
  assert.ok(
    synLibTrg('hdbtrigger', triggerBodyBad('BEGIN AUTONOMOUS TRANSACTION INSERT INTO "LOG" VALUES (1); END;')).some(
      (d) => d.ruleId === 'HANA-SYN-029'
    )
  );
  assert.ok(
    synLibTrg('hdbtrigger', triggerBodyBad('BEGIN PARALLEL EXECUTION SELECT 1 FROM DUMMY; END;')).some(
      (d) => d.ruleId === 'HANA-SYN-029'
    )
  );
  assert.ok(synLibTrg('hdbtrigger', triggerBodyBad('RETURN 1;')).some((d) => d.ruleId === 'HANA-SYN-029'));

  // .hdbtrigger valid artifact allowing DML writes, CALL, and bare RETURN;
  assert.deepEqual(
    synLibTrg(
      'hdbtrigger',
      `TRIGGER "pkg::trg_audit" AFTER INSERT ON "ORDERS" REFERENCING NEW ROW mynew FOR EACH ROW BEGIN
        IF :mynew.ID IS NULL THEN
          RETURN;
        END IF;
        INSERT INTO "AUDIT_LOG" ("ORDER_ID") VALUES (:mynew.ID);
        CALL "pkg::notify_order"(:mynew.ID);
      END`
    ),
    []
  );
});

test('HANA-SYN-004 / 027 / 028 / 029: edge cases, multiple violations, and QuickFix replacements', () => {
  const byRule = (lang: string, code: string, rule: string) => syntaxDiags(lang, code).filter((d) => d.ruleId === rule);

  // --- Multiple violations in one document are each reported, at distinct offsets ---
  const multiTrigger = `TRIGGER "T1" AFTER INSERT ON "TAB" FOR EACH ROW BEGIN
    COMMIT;
    ROLLBACK;
    CREATE COLUMN TABLE "X" ("A" INT);
    EXEC 'SELECT 1 FROM DUMMY';
  END`;
  const trg29 = byRule('hdbtrigger', multiTrigger, 'HANA-SYN-029');
  assert.equal(trg29.length, 4);
  assert.equal(new Set(trg29.map((d) => d.start)).size, 4);
  for (const d of trg29) {
    assert.ok(/TRIGGER/.test(d.message));
    assert.ok(['COMMIT', 'ROLLBACK', 'CREATE', 'EXEC'].includes(multiTrigger.slice(d.start, d.end).toUpperCase()));
  }

  const multiLib = `LIBRARY "L" AS BEGIN
    PRIVATE VARIABLE "A" INT DEFAULT 1;
    PRIVATE VARIABLE "B" INT := 2;
    PUBLIC PROCEDURE "P"() AS BEGIN END;
    PUBLIC VARIABLE "C" CONSTANT INT := 3;
  END`;
  const lib28 = byRule('hdblibrary', multiLib, 'HANA-SYN-028');
  assert.equal(lib28.filter((d) => /CONSTANT/.test(d.message)).length, 2);
  assert.equal(lib28.filter((d) => /before member/.test(d.message)).length, 1);

  // Duplicate SELECT clauses in separate statements each flagged (HANA-SYN-027)
  const dupClauses = 'SELECT A FROM T WHERE A = 1 WHERE A = 2;\nSELECT B FROM T ORDER BY B ORDER BY B;';
  assert.ok(byRule('hanasql', dupClauses, 'HANA-SYN-027').length >= 2);

  // Several trailing statements in a single-object artifact: at least one HANA-SYN-004, never on root
  const trailing = 'VIEW "V" AS SELECT 1 AS A FROM DUMMY; SELECT 2 FROM DUMMY; SELECT 3 FROM DUMMY;';
  const t04 = byRule('hdbview', trailing, 'HANA-SYN-004');
  assert.ok(t04.length >= 1);
  assert.ok(t04.every((d) => d.start > trailing.indexOf(';')));

  // --- Boundary / negative edge cases ---
  // CONSTANT with initializer inside parentheses / CASE expression in a library variable
  assert.deepEqual(
    byRule(
      'hdblibrary',
      `LIBRARY "L" AS BEGIN
        PUBLIC VARIABLE "D" CONSTANT DECIMAL(10, 2) := (CASE WHEN 1 = 1 THEN 1.5 ELSE 2 END);
        PUBLIC VARIABLE "E" INT;
      END`,
      'HANA-SYN-028'
    ),
    []
  );
  // '=' inside a nested routine body must not be mistaken for a library variable initializer
  assert.deepEqual(
    byRule(
      'hdblibrary',
      `LIBRARY "L" AS BEGIN
        PUBLIC FUNCTION "F"(IN x INT) RETURNS r INT AS BEGIN
          r = CASE WHEN :x = 1 THEN 1 ELSE 0 END;
        END;
      END`,
      'HANA-SYN-028'
    ),
    []
  );
  // Lowercase keywords and comments between visibility and member keyword
  assert.deepEqual(
    byRule(
      'hdblibrary',
      `library "L" as begin
        public /* doc */ variable "c" constant int := 1;
        private -- helper
        procedure "p"() as begin end
      end`,
      'HANA-SYN-029'
    ),
    []
  );
  // Nested BEGIN inside trigger keeps trigger restrictions
  assert.ok(
    byRule(
      'hdbtrigger',
      'TRIGGER "T" AFTER UPDATE ON "TAB" FOR EACH ROW BEGIN IF 1 = 1 THEN BEGIN COMMIT; END; END IF; END',
      'HANA-SYN-029'
    ).length === 1
  );
  // COMMIT outside a trigger (plain procedure) is allowed
  assert.deepEqual(byRule('hdbprocedure', 'PROCEDURE "P"() AS BEGIN COMMIT; END', 'HANA-SYN-029'), []);
  // Strings / comments containing trigger-forbidden words are ignored
  assert.deepEqual(
    byRule(
      'hdbtrigger',
      `TRIGGER "T" AFTER INSERT ON "TAB" FOR EACH ROW BEGIN
        -- COMMIT; ROLLBACK;
        INSERT INTO "LOG" VALUES ('CREATE TABLE x; COMMIT;');
      END`,
      'HANA-SYN-029'
    ),
    []
  );
  // Comments / blank lines after the root END are not trailing statements
  assert.deepEqual(
    byRule('hdbprocedure', 'PROCEDURE "P"() AS BEGIN END;\n\n-- trailing comment\n/* block */\n', 'HANA-SYN-004'),
    []
  );
  // CASE ... END and END IF / END LOOP inside body do not prematurely close the root
  assert.deepEqual(
    byRule(
      'hdbprocedure',
      `PROCEDURE "P"(IN x INT) AS BEGIN
        DECLARE v INT := CASE WHEN :x > 0 THEN 1 ELSE 0 END;
        IF :v = 1 THEN v = 2; END IF;
        WHILE :v < 10 DO v = :v + 1; END WHILE;
        BEGIN v = 0; END;
      END`,
      'HANA-SYN-004'
    ),
    []
  );
  // Leading comment and annotations before root keyword
  assert.deepEqual(byRule('hdbview', '-- header\n/* doc */\nVIEW "V" AS SELECT 1 AS A FROM DUMMY', 'HANA-SYN-004'), []);
  // Empty artifact produces no HANA-SYN-004
  assert.deepEqual(byRule('hdbprocedure', '', 'HANA-SYN-004'), []);
  assert.deepEqual(byRule('hdbprocedure', '   \n-- only a comment\n', 'HANA-SYN-004'), []);

  // --- QuickFix replacements: multiple independent typo fixes applied together ---
  const multiTypo = 'SELCT "A" FROM "T";\nSELCT "B" FROM "T";';
  const typoDiags = byRule('hanasql', multiTypo, 'HANA-SYN-021');
  assert.equal(typoDiags.length, 2);
  const allEdits = typoDiags.flatMap((d) => d.fixes[0].edits);
  const fixedMulti = applyTextEdits(multiTypo, allEdits);
  assert.equal(fixedMulti, 'SELECT "A" FROM "T";\nSELECT "B" FROM "T";');
  assert.deepEqual(syntaxDiags('hanasql', fixedMulti), []);

  // HDI root typo fix yields a valid artifact with no HANA-SYN-004 / 021 remaining
  const hdiTypo = 'PROCEDUR "P"() AS BEGIN SELECT 1 FROM DUMMY; END';
  const hdiTypoDiag = byRule('hdbprocedure', hdiTypo, 'HANA-SYN-021');
  assert.ok(hdiTypoDiag.length === 1 && hdiTypoDiag[0].fixes.length > 0);
  const hdiFixed = applyTextEdits(hdiTypo, hdiTypoDiag[0].fixes[0].edits);
  assert.ok(hdiFixed.startsWith('PROCEDURE '));
  assert.deepEqual(
    syntaxDiags('hdbprocedure', hdiFixed).filter((d) => d.ruleId === 'HANA-SYN-004' || d.ruleId === 'HANA-SYN-021'),
    []
  );

  // Valid-but-wrong root (e.g. GRANT in .hdbtable) must not offer a bogus typo fix
  const wrongRoot = syntaxDiags('hdbtable', 'GRANT SELECT ON "T" TO "U"');
  assert.ok(wrongRoot.some((d) => d.ruleId === 'HANA-SYN-004' && d.fixes.length === 0));
  assert.ok(!wrongRoot.some((d) => d.ruleId === 'HANA-SYN-021'));
});

test('HANA-SYN-004 / 028 / 029 QuickFixes, trailing statement and library member improvements', () => {
  const byRule = (lang: string, code: string, rule: string) => syntaxDiags(lang, code).filter((d) => d.ruleId === rule);

  // --- Aggregated trailing statement diagnostic + preferred remove QuickFix ---
  const viewWith3Extra =
    'VIEW "V" AS SELECT 1 AS A FROM DUMMY; SELECT 2 FROM DUMMY; SELECT 3 FROM DUMMY; SELECT 4 FROM DUMMY; -- trailing comment';
  const trailingViewDiags = byRule('hdbview', viewWith3Extra, 'HANA-SYN-004');
  assert.equal(trailingViewDiags.length, 1);
  assert.ok(/found 3 unexpected trailing statements/i.test(trailingViewDiags[0].message));
  assert.equal(trailingViewDiags[0].fixes.length, 1);
  assert.equal(trailingViewDiags[0].fixes[0].isPreferred, true);
  const fixedView = applyTextEdits(viewWith3Extra, trailingViewDiags[0].fixes[0].edits);
  assert.equal(fixedView, 'VIEW "V" AS SELECT 1 AS A FROM DUMMY; -- trailing comment');
  assert.deepEqual(byRule('hdbview', fixedView, 'HANA-SYN-004'), []);

  const procWith2Extra =
    'PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END; SELECT 2 FROM DUMMY; SELECT 3 FROM DUMMY;\n-- keep';
  const trailingProcDiags = byRule('hdbprocedure', procWith2Extra, 'HANA-SYN-004');
  assert.equal(trailingProcDiags.length, 1);
  assert.ok(/found 2 unexpected trailing statements/i.test(trailingProcDiags[0].message));
  const fixedProc = applyTextEdits(procWith2Extra, trailingProcDiags[0].fixes[0].edits);
  assert.equal(fixedProc, 'PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END\n-- keep');
  assert.deepEqual(syntaxDiags('hdbprocedure', fixedProc), []);

  // Nested BEGIN ... END in trailing statement still counts as 1 statement per block
  const procWithNestedTrailing =
    'PROCEDURE "P"() AS BEGIN END; DO BEGIN SELECT 1 FROM DUMMY; END; SELECT 2 FROM DUMMY;';
  const nestedTrail = byRule('hdbprocedure', procWithNestedTrailing, 'HANA-SYN-004');
  assert.equal(nestedTrail.length, 1);
  assert.ok(/found 2 unexpected trailing statements/i.test(nestedTrail[0].message));

  // --- Redundant leading CREATE [OR REPLACE] warning & strip QuickFix ---
  const createProc = 'CREATE PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END';
  const createProcDiags = byRule('hdbprocedure', createProc, 'HANA-SYN-004');
  assert.equal(createProcDiags.length, 1);
  assert.equal(createProcDiags[0].severity, 'warning');
  assert.equal(createProcDiags[0].fixes[0].isPreferred, true);
  const strippedProc = applyTextEdits(createProc, createProcDiags[0].fixes[0].edits);
  assert.equal(strippedProc, 'PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END');
  assert.deepEqual(syntaxDiags('hdbprocedure', strippedProc), []);

  const createOrReplaceFn = 'CREATE OR REPLACE FUNCTION "F"() RETURNS r INT AS BEGIN r = 1; END';
  const corDiags = byRule('hdbfunction', createOrReplaceFn, 'HANA-SYN-004');
  assert.equal(corDiags.length, 1);
  assert.equal(corDiags[0].severity, 'warning');
  const strippedFn = applyTextEdits(createOrReplaceFn, corDiags[0].fixes[0].edits);
  assert.equal(strippedFn, 'FUNCTION "F"() RETURNS r INT AS BEGIN r = 1; END');
  assert.deepEqual(syntaxDiags('hdbfunction', strippedFn), []);

  // Leading comment after CREATE is preserved
  const createWithComment = 'CREATE /* keep */ PROCEDURE "P"() AS BEGIN SELECT 1 FROM DUMMY; END';
  const cwcDiags = byRule('hdbprocedure', createWithComment, 'HANA-SYN-004');
  assert.equal(cwcDiags.length, 1);
  const fixedCwc = applyTextEdits(createWithComment, cwcDiags[0].fixes[0].edits);
  assert.ok(fixedCwc.includes('/* keep */'));
  assert.ok(!fixedCwc.startsWith('CREATE'));

  // Wrong CREATE object kind stays error with NO fix
  const wrongObj = byRule('hdbprocedure', 'CREATE VIEW "V" AS SELECT 1 AS A FROM DUMMY;', 'HANA-SYN-004');
  assert.equal(wrongObj[0].severity, 'error');
  assert.deepEqual(wrongObj[0].fixes, []);

  // CREATE PROCEDURE in .hanasql script file is valid (no warning)
  assert.deepEqual(byRule('hanasql', 'CREATE PROCEDURE "P"() AS BEGIN END;', 'HANA-SYN-004'), []);

  // --- Library member visibility QuickFixes (PRIVATE preferred, PUBLIC secondary) ---
  const noVisLib = `LIBRARY "L" AS BEGIN
  VARIABLE "V" CONSTANT INT := 1;
  PROCEDURE "P"() AS BEGIN END;
  FUNCTION "F"() RETURNS r INT AS BEGIN r = 1; END;
END`;
  const visDiags = byRule('hdblibrary', noVisLib, 'HANA-SYN-029');
  assert.equal(visDiags.length, 3);
  for (const d of visDiags) {
    assert.equal(d.fixes.length, 2);
    assert.equal(d.fixes[0].title, "Add 'PRIVATE'");
    assert.equal(d.fixes[0].isPreferred, true);
    assert.equal(d.fixes[1].title, "Add 'PUBLIC'");
    assert.equal(d.fixes[1].isPreferred, false);
  }
  const fixedAllPrivate = applyTextEdits(
    noVisLib,
    visDiags.flatMap((d) => d.fixes[0].edits)
  );
  assert.ok(fixedAllPrivate.includes('PRIVATE VARIABLE "V"'));
  assert.ok(fixedAllPrivate.includes('PRIVATE PROCEDURE "P"'));
  assert.ok(fixedAllPrivate.includes('PRIVATE FUNCTION "F"'));
  assert.deepEqual(syntaxDiags('hdblibrary', fixedAllPrivate), []);

  // Secondary PUBLIC fix also produces clean artifact
  const singlePublic = applyTextEdits(
    'LIBRARY "L" AS BEGIN VARIABLE "V" CONSTANT INT := 1; END',
    byRule('hdblibrary', 'LIBRARY "L" AS BEGIN VARIABLE "V" CONSTANT INT := 1; END', 'HANA-SYN-029')[0].fixes[1].edits
  );
  assert.equal(singlePublic, 'LIBRARY "L" AS BEGIN PUBLIC VARIABLE "V" CONSTANT INT := 1; END');
  assert.deepEqual(syntaxDiags('hdblibrary', singlePublic), []);

  // --- Qualified variable name + Add CONSTANT QuickFix ---
  const qualVarLib = 'LIBRARY "L" AS BEGIN PUBLIC VARIABLE "my_schema"."v_rate" INT := 1; END';
  const qualDiags = byRule('hdblibrary', qualVarLib, 'HANA-SYN-028');
  assert.equal(qualDiags.length, 1);
  assert.equal(qualDiags[0].fixes[0].title, "Add 'CONSTANT'");
  assert.equal(qualDiags[0].fixes[0].isPreferred, true);
  const fixedQual = applyTextEdits(qualVarLib, qualDiags[0].fixes[0].edits);
  assert.equal(fixedQual, 'LIBRARY "L" AS BEGIN PUBLIC VARIABLE "my_schema"."v_rate" CONSTANT INT := 1; END');
  assert.deepEqual(syntaxDiags('hdblibrary', fixedQual), []);

  // --- Combined QuickFixes (visibility + CONSTANT in the same variable declaration) ---
  const comboLib = `LIBRARY "L" AS BEGIN
  VARIABLE "V1" INT DEFAULT 1;
  PROCEDURE "P1"() AS BEGIN END;
END`;
  const comboDiags = syntaxDiags('hdblibrary', comboLib);
  const comboPreferredEdits = comboDiags
    .flatMap((d) => d.fixes.filter((f) => f.kind === 'quickfix' && f.isPreferred))
    .flatMap((f) => f.edits);
  const fixedCombo = applyTextEdits(comboLib, comboPreferredEdits);
  assert.ok(fixedCombo.includes('PRIVATE VARIABLE "V1" CONSTANT INT DEFAULT 1;'));
  assert.deepEqual(syntaxDiags('hdblibrary', fixedCombo), []);

  // --- Move declaration before first member (non-preferred refactor, multi-line & inline) ---
  const lateVarMulti = `LIBRARY "L" AS BEGIN\n  PUBLIC PROCEDURE "P"() AS BEGIN END;\n  PUBLIC VARIABLE "C" CONSTANT INT := 3;\nEND`;
  const lateDiagsMulti = byRule('hdblibrary', lateVarMulti, 'HANA-SYN-028');
  assert.equal(lateDiagsMulti.length, 1);
  assert.equal(lateDiagsMulti[0].fixes.length, 1);
  assert.equal(lateDiagsMulti[0].fixes[0].kind, 'refactor');
  assert.equal(lateDiagsMulti[0].fixes[0].isPreferred, false);
  const movedMulti = applyTextEdits(lateVarMulti, lateDiagsMulti[0].fixes[0].edits);
  assert.equal(
    movedMulti,
    `LIBRARY "L" AS BEGIN\n  PUBLIC VARIABLE "C" CONSTANT INT := 3;\n  PUBLIC PROCEDURE "P"() AS BEGIN END;\nEND`
  );
  assert.deepEqual(syntaxDiags('hdblibrary', movedMulti), []);

  // CRLF multi-line preservation
  const lateVarCrlf = lateVarMulti.replace(/\n/g, '\r\n');
  const movedCrlf = applyTextEdits(lateVarCrlf, byRule('hdblibrary', lateVarCrlf, 'HANA-SYN-028')[0].fixes[0].edits);
  assert.equal(movedCrlf, movedMulti.replace(/\n/g, '\r\n'));

  // Inline / single-line move refactor
  const lateVarInline = 'LIBRARY "L" AS BEGIN PUBLIC PROCEDURE "P"() AS BEGIN END; PUBLIC VARIABLE "C" CONSTANT INT := 3; END';
  const movedInline = applyTextEdits(
    lateVarInline,
    byRule('hdblibrary', lateVarInline, 'HANA-SYN-028')[0].fixes[0].edits
  );
  assert.equal(
    movedInline,
    'LIBRARY "L" AS BEGIN PUBLIC VARIABLE "C" CONSTANT INT := 3; PUBLIC PROCEDURE "P"() AS BEGIN END; END'
  );
  assert.deepEqual(syntaxDiags('hdblibrary', movedInline), []);

  // --- Trigger precedence avoids secondary AUTONOMOUS/PARALLEL noise ---
  const trgAutonomous = `TRIGGER "T" AFTER INSERT ON "TAB" FOR EACH ROW BEGIN
    BEGIN AUTONOMOUS TRANSACTION
      CALL "pkg::helper"();
      CREATE COLUMN TABLE "TMP" ("A" INT);
    END;
  END`;
  const trgPrecDiags = byRule('hdbtrigger', trgAutonomous, 'HANA-SYN-029');
  assert.equal(trgPrecDiags.length, 2);
  assert.ok(trgPrecDiags.every((d) => /TRIGGER/.test(d.message)));
});

test('Options & suppressions control HANA-SYN-* independently of semantics', () => {
  const brokenProc = 'CREATE FUNC "P"() AS BEGIN SELECT 1 FROM DUMMY; END;';
  // syntax: false disables HANA-SYN-* while leaving semantic diagnostics intact
  const off = analyzeDocument({
    languageId: 'hanasql',
    text: brokenProc,
    options: { ...DEFAULT_ANALYZER_OPTIONS, syntax: false },
  });
  assert.equal(
    off.filter((d) => d.category === 'syntax').length,
    0
  );

  // hanasql-analyze-disable suppresses targeted rule
  const suppressed = syntaxDiags('hanasql', '-- hanasql-analyze-disable-file HANA-SYN-021\n' + brokenProc);
  assert.deepEqual(suppressed, []);
});

test('samples/: zero syntax false positives across all repository SAP HANA artifacts', () => {
  const analyzerLangSet = new Set(ANALYZER_LANGUAGES);

  // samples/broken/ is intentionally invalid and checked by test/broken-samples.test.ts instead.
  const sampleFiles = walkSamples({ includeBroken: false });
  assert.ok(
    !sampleFiles.some((f) => path.relative(ROOT, f).split(path.sep).includes('broken')),
    'the clean-sample sweep must not include samples/broken/'
  );
  let checkedCount = 0;

  const checkedLanguages = new Set<string>();
  for (const file of sampleFiles) {
    const rawLang = sampleLanguageId(file);
    if (!rawLang || !analyzerLangSet.has(rawLang)) continue;
    checkedLanguages.add(rawLang);
    const text = fs.readFileSync(file, 'utf8');
    const diags = syntaxDiags(rawLang, text).filter((d) => d.category === 'syntax');
    assert.deepEqual(
      diags,
      [],
      `Expected zero syntax errors in sample ${path.relative(ROOT, file)} (${rawLang}), got: ${JSON.stringify(diags)}`
    );
    checkedCount++;
  }

  assert.ok(checkedCount >= 20, `Expected to scan >= 20 sample files, scanned ${checkedCount}`);
  // the XML, CGUL and XMLA samples are swept too
  for (const lang of ['hdbtextrule', 'hdbdecisiontable', 'xswidget', 'hdbsearchruleset', 'aflpmml', 'xsxmla', 'hdblogicalschema']) {
    assert.ok(checkedLanguages.has(lang), `no ${lang} sample was swept`);
  }
});

function clauseSyntaxDiags(languageId: string, text: string) {
  return syntaxDiags(languageId, text).filter((d) => d.ruleId === 'HANA-SYN-023' || d.ruleId === 'HANA-SYN-024');
}

function wrapForLanguage(languageId: string, query: string): string {
  switch (languageId) {
    case 'hdbprocedure':
      return `PROCEDURE "P" (IN iv_id INT, IN iv_from DATE, IN iv_to DATE, IN iv_param INT)\nAS\nBEGIN\n  lt_res = ${query};\nEND`;
    case 'hdbfunction':
      return `FUNCTION "F" (iv_id INT, iv_from DATE, iv_to DATE, iv_param INT)\nRETURNS TABLE (node_id NVARCHAR(10))\nAS\nBEGIN\n  RETURN ${query};\nEND`;
    case 'hdbview':
      return `VIEW "V" AS ${query.replace(/:iv_\w+/g, '1')}`;
    default:
      return `${query};`;
  }
}

const HIERARCHY_CLAUSE_QUERIES: ReadonlyArray<readonly [string, string]> = [
  [
    'HIERARCHY_DESCENDANTS',
    'SELECT node_id FROM HIERARCHY_DESCENDANTS(\n    SOURCE "<SCHEMA>"."..."\n    START WHERE node_id = :iv_id\n)',
  ],
  [
    'HIERARCHY_DESCENDANTS + DISTANCE',
    'SELECT node_id FROM HIERARCHY_DESCENDANTS(\n    SOURCE "<SCHEMA>"."..."\n    START WHERE node_id = :iv_id\n    DISTANCE FROM 1 TO 2\n)',
  ],
  [
    'HIERARCHY',
    'SELECT * FROM HIERARCHY(SOURCE (SELECT id AS node_id, pid AS parent_id FROM "H") START WHERE parent_id IS NULL SIBLING ORDER BY node_id DESC DEPTH 3 MULTIPARENT ERROR ORPHAN ROOT CYCLE BREAKUP NO CACHE LOAD BULK)',
  ],
  [
    'HIERARCHY_LEVELED',
    "SELECT * FROM HIERARCHY_LEVELED(SOURCE \"LVL\" LEVELS (lvl1, lvl2, lvl3) START WHERE lvl1 = 'A' RETAIN NULLS 'X' CACHE FORCE)",
  ],
  [
    'HIERARCHY_SPANTREE',
    'SELECT * FROM HIERARCHY_SPANTREE(SOURCE "H" START WHERE parent_id IS NULL ORPHAN ADOPT CYCLE ERROR)',
  ],
  [
    'HIERARCHY_TEMPORAL',
    'SELECT * FROM HIERARCHY_TEMPORAL(SOURCE "H" VALID FROM :iv_from EXCLUDED UNTIL :iv_to EXCLUDED START WHERE parent_id IS NULL DEPTH 2)',
  ],
  [
    'HIERARCHY_ANCESTORS',
    'SELECT * FROM HIERARCHY_ANCESTORS(SOURCE "H" START WHERE node_id = :iv_id DISTANCE -2)',
  ],
  [
    'HIERARCHY_ANCESTORS_AGGREGATE',
    'SELECT * FROM HIERARCHY_ANCESTORS_AGGREGATE(SOURCE "H" START WHERE node_id = :iv_id MEASURES (SUM(amount) AS total, COUNT(*) AS cnt) WHERE hierarchy_level > 1 WITH TOTAL)',
  ],
  [
    'HIERARCHY_DESCENDANTS_AGGREGATE',
    'SELECT * FROM HIERARCHY_DESCENDANTS_AGGREGATE(SOURCE "H" JOIN "FACTS" ON node_id = fact_node MEASURES (SUM(v) AS s) WITH SUBTOTAL WITH BALANCE WITH NOT MATCHED)',
  ],
  [
    'HIERARCHY_SIBLINGS',
    'SELECT * FROM HIERARCHY_SIBLINGS(SOURCE "H" START (SELECT node_id FROM "H" WHERE node_id = :iv_id))',
  ],
];

test('HANA-SYN-023/024: clause-syntax HIERARCHY* functions emit no false positives', () => {
  for (const lang of ['hanasql', 'hdbprocedure', 'hdbfunction', 'hdbview']) {
    for (const [label, query] of HIERARCHY_CLAUSE_QUERIES) {
      const text = wrapForLanguage(lang, query);
      assert.deepEqual(syntaxDiags(lang, text), [], `${label} in ${lang}:\n${text}`);
    }
  }

  // HIERARCHY_COMPOSITE_ID stays a comma-separated scalar call
  assert.deepEqual(clauseSyntaxDiags('hanasql', 'SELECT HIERARCHY_COMPOSITE_ID(a, b) FROM "T";'), []);
  const compositeErr = clauseSyntaxDiags('hanasql', 'SELECT HIERARCHY_COMPOSITE_ID(a b) FROM "T";');
  assert.ok(compositeErr.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'b'")));
});

test('HANA-SYN-023/024: HIERARCHY* nested lists, conditions and plain SQL still validated', () => {
  // Missing comma inside nested LEVELS (...) / MEASURES (...)
  const levels = clauseSyntaxDiags('hanasql', 'SELECT * FROM HIERARCHY_LEVELED(SOURCE "LVL" LEVELS (lvl1 lvl2));');
  assert.ok(levels.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'lvl2'")));
  const measures = clauseSyntaxDiags(
    'hanasql',
    'SELECT * FROM HIERARCHY_DESCENDANTS_AGGREGATE(SOURCE "H" MEASURES (SUM(a) AS s1 SUM(b) AS s2));'
  );
  assert.ok(measures.some((d) => d.ruleId === 'HANA-SYN-023'));

  // Missing comma inside SOURCE (SELECT ...) subquery projection
  const sub = clauseSyntaxDiags('hanasql', 'SELECT * FROM HIERARCHY(SOURCE (SELECT id AS node_id pid AS parent_id FROM "H"));');
  assert.ok(sub.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'pid'")));

  // Missing operator inside START WHERE condition is still reported (consuming parser)
  const cond = syntaxDiags('hanasql', 'SELECT * FROM HIERARCHY_DESCENDANTS(SOURCE "H" START WHERE node_id :iv_id DEPTH 2);');
  assert.ok(cond.some((d) => d.ruleId === 'HANA-SYN-042' && d.message.includes(':iv_id')), JSON.stringify(cond));

  // Dangling operator before a hierarchy clause keyword is reported at the operator
  const dangling = syntaxDiags('hanasql', 'SELECT * FROM HIERARCHY_DESCENDANTS(SOURCE "H" START WHERE node_id + DEPTH 2);');
  assert.deepEqual(
    dangling.map((d) => [d.ruleId, d.message]),
    [['HANA-SYN-042', "Missing operand after '+' before 'DEPTH' in HIERARCHY_DESCENDANTS call."]]
  );

  // Hierarchy keywords used as column names inside hierarchy conditions keep working
  assert.deepEqual(
    clauseSyntaxDiags('hanasql', "SELECT * FROM HIERARCHY_DESCENDANTS(SOURCE \"H\" START WHERE depth = 1 AND valid = 'Y' DISTANCE 1);"),
    []
  );

  // Hierarchy clause keywords are NOT global terminators in plain SQL
  assert.deepEqual(clauseSyntaxDiags('hanasql', "SELECT * FROM T WHERE depth = 1 AND valid = 'Y';"), []);
  const plain = clauseSyntaxDiags('hanasql', 'SELECT * FROM T WHERE a = 1 DEPTH 2;');
  assert.ok(plain.some((d) => d.ruleId === 'HANA-SYN-024' && d.message.includes('DEPTH')));
});

test('HANA-SYN-023: OPENCYPHER_TABLE, JSON_VALUE, JSON_QUERY and JSON_TABLE clause syntax', () => {
  const valid = [
    "SELECT name FROM OPENCYPHER_TABLE(\n    GRAPH WORKSPACE \"MY_SCHEMA\".\"MY_GRAPH\"\n    QUERY 'MATCH (n) RETURN n.name AS name'\n    PARAMETERS (p1 => :iv_param)\n)",
    "SELECT JSON_VALUE(doc, '$.a' RETURNING NVARCHAR(100) DEFAULT 'x' ON EMPTY ERROR ON ERROR) FROM t",
    "SELECT JSON_VALUE(doc, '$.a' DEFAULT -1 ON EMPTY NULL ON ERROR) FROM t",
    "SELECT JSON_QUERY(doc, '$.items' RETURNING JSON WITH WRAPPER EMPTY ON EMPTY ERROR ON ERROR) FROM t",
    "SELECT JSON_QUERY(doc, '$.items' WITHOUT ARRAY WRAPPER EMPTY OBJECT ON ERROR) FROM t",
    "SELECT JSON_QUERY(doc, '$.items' WITH CONDITIONAL ARRAY WRAPPER) FROM t",
    "SELECT * FROM JSON_TABLE(\n    doc,\n    '$'\n    COLUMNS (\n        id INT PATH '$.id',\n        NESTED PATH '$.items[*]' COLUMNS (sku NVARCHAR(20) PATH '$.sku')\n    )\n)",
    "SELECT * FROM JSON_TABLE(doc, '$' COLUMNS (rn FOR ORDINALITY, id INT PATH '$.id' DEFAULT 0 ON EMPTY ERROR ON ERROR, raw NVARCHAR(200) FORMAT JSON PATH '$.raw' WITH UNCONDITIONAL ARRAY WRAPPER EMPTY ARRAY ON EMPTY, NESTED '$.tags[*]' COLUMNS (tag NVARCHAR(20) PATH '$')) ERROR ON ERROR)",
  ];
  for (const lang of ['hanasql', 'hdbprocedure', 'hdbfunction', 'hdbview']) {
    for (const query of valid) {
      const text = wrapForLanguage(lang, query);
      assert.deepEqual(clauseSyntaxDiags(lang, text), [], `${lang}:\n${text}`);
    }
  }
});

test('HANA-SYN-023: OPENCYPHER_TABLE / JSON_* genuine missing commas still reported', () => {
  const params = clauseSyntaxDiags(
    'hanasql',
    "SELECT * FROM OPENCYPHER_TABLE(GRAPH WORKSPACE ws QUERY 'MATCH (n) RETURN n' PARAMETERS (p1 => :a p2 => :b));"
  );
  assert.ok(params.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'p2'")));

  const jv = clauseSyntaxDiags('hanasql', "SELECT JSON_VALUE(doc '$.a') FROM t;");
  assert.ok(jv.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'$.a'")));

  const jvType = clauseSyntaxDiags('hanasql', "SELECT JSON_VALUE(doc, '$.a' RETURNING DECIMAL(10 2)) FROM t;");
  assert.ok(jvType.some((d) => d.ruleId === 'HANA-SYN-023'));

  const jtCols = clauseSyntaxDiags(
    'hanasql',
    "SELECT * FROM JSON_TABLE(doc, '$' COLUMNS (id INT PATH '$.id' name NVARCHAR(10) PATH '$.name'));"
  );
  const colDiag = jtCols.find((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'name'"));
  assert.ok(colDiag, JSON.stringify(jtCols));
  assert.equal(colDiag.fixes[0].title, "Insert ','");

  const jtOrd = clauseSyntaxDiags('hanasql', "SELECT * FROM JSON_TABLE(doc, '$' COLUMNS (rn FOR ORDINALITY id INT PATH '$.id'));");
  assert.ok(jtOrd.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'id'")));

  const jtNested = clauseSyntaxDiags(
    'hanasql',
    "SELECT * FROM JSON_TABLE(doc, '$' COLUMNS (NESTED PATH '$.a[*]' COLUMNS (x INT PATH '$.x') id INT PATH '$.id'));"
  );
  assert.ok(jtNested.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'id'")));

  const jtInner = clauseSyntaxDiags(
    'hanasql',
    "SELECT * FROM JSON_TABLE(doc, '$' COLUMNS (NESTED PATH '$.a[*]' COLUMNS (x INT PATH '$.x' y INT PATH '$.y')));"
  );
  assert.ok(jtInner.some((d) => d.ruleId === 'HANA-SYN-023' && d.message.includes("'y'")));
});

test('HANA-SYN-020/024: IF [NOT] EXISTS and IF NOT <expr> conditions open an IF block', () => {
  const body = (s: string) => `DO BEGIN\n  DECLARE x, i INT = 0;\n  DECLARE f BOOLEAN = TRUE;\n${s}\nEND;`;
  for (const cond of [
    'EXISTS (SELECT 1 FROM DUMMY)',
    'EXISTS(SELECT 1 FROM DUMMY)',
    'NOT EXISTS (SELECT 1 FROM DUMMY)',
    'EXISTS (SELECT 1 FROM DUMMY) AND x > 0',
    'NOT x > 0',
    'NOT (x > 0)',
    'NOT :f',
    'NOT x IN (SELECT 1 FROM DUMMY)',
  ]) {
    assert.deepEqual(syntaxDiags('hanasql', body(`  IF ${cond} THEN\n    x = 1;\n  ELSE\n    x = 2;\n  END IF;`)), [], cond);
  }
  assert.deepEqual(syntaxDiags('hanasql', body('  IF EXISTS (SELECT 1 FROM DUMMY) THEN x = 1; END IF;')), []);
  assert.deepEqual(
    syntaxDiags('hanasql', body('  FOR i IN 1..2 DO\n    IF EXISTS (SELECT 1 FROM DUMMY) THEN\n      x = 1;\n    END IF;\n  END FOR;')),
    []
  );
  assert.deepEqual(
    syntaxDiags('hdbprocedure', 'PROCEDURE P() AS\nBEGIN\n  DECLARE x INT = 0;\n  IF EXISTS (SELECT 1 FROM DUMMY) THEN\n    x = 1;\n  END IF;\nEND'),
    []
  );

  // Errors inside the condition / body are reported instead of a misleading SYN-020
  const dangling = syntaxDiags('hanasql', body('  IF EXISTS (SELECT 1 FROM DUMMY) AND AND x > 0 THEN\n    x = 1;\n  END IF;'));
  assert.deepEqual(dangling.map((d) => d.ruleId), ['HANA-SYN-024']);
  const missingSemi = syntaxDiags('hanasql', body('  IF EXISTS (SELECT 1 FROM DUMMY) THEN\n    SELECT 1 INTO x FROM DUMMY\n    x = 2;\n  END IF;'));
  // `x` is a declared variable, so `x = 2` on the next line starts a statement: a missing `;`
  assert.deepEqual(missingSemi.map((d) => d.ruleId), ['HANA-SYN-025']);
  assert.deepEqual(missingSemi[0].fixes?.map((f) => f.title), ["Insert ';'"]);

  // DDL `IF EXISTS` is not an IF block
  assert.deepEqual(syntaxDiags('hanasql', 'DROP TABLE T IF EXISTS;'), []);
  assert.deepEqual(syntaxDiags('hanasql', "DO BEGIN\n  EXEC 'DROP TABLE T IF EXISTS';\n  DROP TABLE T2 IF EXISTS;\nEND;"), []);
});

test('HANA-SYN-024: LEFT( / RIGHT( string functions do not end a condition', () => {
  for (const sql of [
    'SELECT * FROM T WHERE CURRENT_DATE BETWEEN A AND B AND LEFT("COL", 6) = :VAR;',
    'SELECT A FROM T WHERE X = 1 AND LEFT("COL", 6) = 1;',
    "SELECT A FROM T WHERE X = 1 OR LEFT(\"COL\", 6) = 'a';",
    'SELECT A FROM T WHERE X = LEFT("COL", 6);',
    "SELECT A FROM T WHERE X = 1 AND RIGHT (\"COL\", 6) = 'a';",
    'SELECT A FROM T JOIN U ON T.X = U.X AND LEFT(T.C, 2) = U.P;',
    "SELECT A FROM T GROUP BY A HAVING COUNT(*) > 1 AND RIGHT(MAX(A), 1) = 'x';",
    'SELECT A FROM T WHERE X = 1 LEFT JOIN U ON T.A = U.A;',
    'SELECT A FROM T WHERE X = 1 RIGHT OUTER JOIN U ON T.A = U.A;',
  ]) {
    assert.deepEqual(syntaxDiags('hanasql', sql), [], sql);
  }
  const join = syntaxDiags('hanasql', 'SELECT A FROM T WHERE X = 1 AND LEFT JOIN U ON T.A = U.A;');
  assert.ok(join.some((d) => d.ruleId === 'HANA-SYN-024' && /Dangling operator 'AND' before 'LEFT'/.test(d.message)));
});

test('HANA-SYN-023/024: LIKE_REGEXPR FLAG, MERGE branches, WITH RECONFIGURE and cursor parameters', () => {
  for (const sql of [
    "SELECT * FROM t WHERE d NOT LIKE_REGEXPR 'x' FLAG 'i';",
    "SELECT * FROM t WHERE d LIKE_REGEXPR 'x' AND flag = 1;",
    'MERGE INTO t USING s ON t.a = s.a\n  WHEN MATCHED THEN UPDATE SET t.b = s.b\n  WHEN NOT MATCHED THEN INSERT VALUES (s.a, s.b);',
    "ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM') SET ('a', 'b') = 'c' WITH RECONFIGURE;",
    'DO BEGIN\n  DECLARE CURSOR cur (p INT) FOR SELECT a FROM t WHERE a = :p;\nEND;',
    'DO BEGIN\n  DECLARE CURSOR c_x (lv_var NVARCHAR(10), d DECIMAL(3, 2)) FOR SELECT * FROM T WHERE C = :lv_var;\nEND;',
  ]) {
    assert.deepEqual(syntaxDiags('hanasql', sql), [], sql);
  }

  // Genuine errors in the same constructs are still reported
  const noFlag = syntaxDiags('hanasql', "SELECT * FROM t WHERE d LIKE_REGEXPR 'x' 'i';");
  assert.deepEqual(noFlag.map((d) => d.ruleId), ['HANA-SYN-024']);
  const mergeDangling = syntaxDiags(
    'hanasql',
    'MERGE INTO t USING s ON t.a = s.a\n  WHEN MATCHED THEN UPDATE SET t.b = s.b +\n  WHEN NOT MATCHED THEN INSERT VALUES (s.a, s.b);'
  );
  assert.ok(mergeDangling.some((d) => d.ruleId === 'HANA-SYN-024' && d.message.includes("'+'")));
  const cursor = syntaxDiags('hanasql', 'DO BEGIN\n  DECLARE CURSOR cur (p INT q INT) FOR SELECT a FROM t WHERE a = :p;\nEND;');
  assert.deepEqual(cursor.map((d) => d.ruleId), ['HANA-SYN-023']);
});

const HIERARCHY_TYPOS_GENERATOR = [
  'SELECT * FROM HIERARCHY (SORCE (SELECT "ID" AS node_id, "PARENT" AS parent_id FROM "T" ORDR BY "ID")',
  '  SIBLNG ORDER BY "ID" DEPTH FIRSTT STRT WHERE "PARENT" IS NULL',
  '  CACHEE FORCEE MULTIPARNT LOAD BI NODE_ID ORPHN ROOT CYCLE BRKUP) ORDER BY hierarchy_rank;',
].join('\n');
const HIERARCHY_TYPOS_NAVIGATION = 'SELECT * FROM HIERARCHY_DESCENDANTS (SORCE "H" STRT WHEER hierarchy_level = 1 DISTNCE FRM 1 TOO 3);';

const hierSummary = (text: string) =>
  syntaxDiags('hanasql', text).map((d) => [d.ruleId, text.slice(d.start, d.end), d.fixes[0]?.edits[0]?.newText ?? null]);

test('HANA-SYN-021 / 042: every misspelled HIERARCHY* clause keyword is reported with a typo QuickFix', () => {
  assert.deepEqual(hierSummary(HIERARCHY_TYPOS_GENERATOR), [
    ['HANA-SYN-021', 'ORDR', 'ORDER'], // inside the SOURCE subquery: reported once
    ['HANA-SYN-021', 'SORCE', 'SOURCE'],
    ['HANA-SYN-021', 'SIBLNG', 'SIBLING'],
    ['HANA-SYN-042', 'FIRSTT', null], // DEPTH takes an integer
    ['HANA-SYN-021', 'STRT', 'START'],
    ['HANA-SYN-021', 'CACHEE', 'CACHE'],
    ['HANA-SYN-021', 'FORCEE', 'FORCE'],
    ['HANA-SYN-021', 'MULTIPARNT', 'MULTIPARENT'],
    ['HANA-SYN-042', 'BI', null], // LOAD takes BULK | INCREMENTAL | '<string>'; NODE_ID is skipped
    ['HANA-SYN-021', 'ORPHN', 'ORPHAN'],
    ['HANA-SYN-021', 'BRKUP', 'BREAKUP'],
  ]);
  assert.deepEqual(hierSummary(HIERARCHY_TYPOS_NAVIGATION), [
    ['HANA-SYN-021', 'SORCE', 'SOURCE'],
    ['HANA-SYN-021', 'STRT', 'START'],
    ['HANA-SYN-021', 'WHEER', 'WHERE'],
    ['HANA-SYN-021', 'DISTNCE', 'DISTANCE'],
    ['HANA-SYN-021', 'FRM', 'FROM'],
    ['HANA-SYN-021', 'TOO', 'TO'],
  ]);
  const msg = syntaxDiags('hanasql', HIERARCHY_TYPOS_NAVIGATION)[0].message;
  assert.equal(msg, "Unknown keyword 'SORCE' in HIERARCHY_DESCENDANTS call. Did you mean 'SOURCE'?");

  // QuickFix round trip: applying every fix leaves a valid call
  let text = HIERARCHY_TYPOS_NAVIGATION;
  for (const d of [...syntaxDiags('hanasql', text)].reverse()) text = applyTextEdits(text, d.fixes[0].edits);
  assert.equal(text, 'SELECT * FROM HIERARCHY_DESCENDANTS (SOURCE "H" START WHERE hierarchy_level = 1 DISTANCE FROM 1 TO 3);');
  assert.deepEqual(syntaxDiags('hanasql', text), []);
});

test('HANA-SYN-042: HIERARCHY* clause arguments, recovery and operand readings', () => {
  const rules = (sql: string) => syntaxDiags('hanasql', sql).map((d) => `${d.ruleId} ${d.message}`);
  // Not syntax, despite older examples: DEPTH FIRST, LOAD BY <column>
  assert.deepEqual(rules('SELECT * FROM HIERARCHY (SOURCE t DEPTH FIRST);'), [
    "HANA-SYN-042 Unexpected 'FIRST' after 'DEPTH' in HIERARCHY call; expected an integer.",
  ]);
  assert.deepEqual(rules('SELECT * FROM HIERARCHY (SOURCE t LOAD BY node_id ORPHAN ROOT);'), [
    "HANA-SYN-042 Unexpected 'BY' after 'LOAD' in HIERARCHY call; expected 'BULK', 'INCREMENTAL' or a string.",
  ]);
  assert.deepEqual(rules('SELECT * FROM HIERARCHY (SOURCE t ORPHAN);'), ["HANA-SYN-042 Missing 'IGNORE', 'ERROR', 'ADOPT' or 'ROOT' after 'ORPHAN' in HIERARCHY call."]);
  assert.deepEqual(rules('SELECT * FROM HIERARCHY (SOURCE t, START WHERE p IS NULL);'), [
    "HANA-SYN-042 Unexpected ',' in HIERARCHY call; expected a hierarchy clause ('SOURCE', 'START', 'SIBLING', ...) or ')'.",
  ]);
  assert.deepEqual(rules('SELECT * FROM HIERARCHY_DESCENDANTS (SOURCE h START WHERE n = 1 ANDD m = 2);'), [
    "HANA-SYN-021 Unknown keyword 'ANDD' in HIERARCHY_DESCENDANTS call. Did you mean 'AND'?",
  ]);
  // An error inside a SOURCE subquery does not stop the clause list (`c` is reported once, by HANA-SYN-023)
  const sub = 'SELECT * FROM HIERARCHY (SOURCE (SELECT a b c FROM t) SIBLNG ORDER BY a);';
  assert.deepEqual(
    syntaxDiags('hanasql', sub).map((d) => [d.ruleId, sub.slice(d.start, d.end)]),
    [['HANA-SYN-023', 'c'], ['HANA-SYN-021', 'SIBLNG']]
  );
  // Typos are reported in a statement that already has another diagnostic
  assert.deepEqual(
    syntaxDiags('hanasql', 'SELECT * FROM HIERARCHY (SORCE t) h WHERE x = 1 2;').map((d) => d.ruleId),
    ['HANA-SYN-024', 'HANA-SYN-021']
  );

  // Operand readings win over typos: a table named `wheer`, a column named `tol`, implicit aliases
  for (const valid of [
    'SELECT * FROM HIERARCHY_DESCENDANTS (SOURCE h START wheer DISTANCE 1);',
    'SELECT * FROM HIERARCHY_DESCENDANTS (SOURCE h START WHERE n = 1 DISTANCE tol - 1);',
    'SELECT * FROM HIERARCHY (SOURCE t_demo src SIBLING ORDER BY a NULLS LAST, b DESC);',
    'SELECT * FROM HIERARCHY (SOURCE (SELECT a FROM t) AS s START WHERE depth = 1 AND source = 2);',
    'SELECT * FROM HIERARCHY_SIBLINGS (SOURCE :lt_h START :lt_start);',
    "SELECT * FROM HIERARCHY (SOURCE \"S\".\"V\"(p => 1) CACHE 'on' LOAD 'bulk');",
  ]) {
    assert.deepEqual(syntaxDiags('hanasql', valid), [], valid);
  }

  // Covered wherever the parser reaches a FROM clause: views, routines, cursors
  const inContext: Array<[string, string]> = [
    ['hdbview', 'VIEW "V" AS SELECT * FROM HIERARCHY (SORCE "T")'],
    ['hdbprocedure', 'PROCEDURE "P" AS BEGIN lt = SELECT * FROM HIERARCHY (SORCE "T"); END'],
    ['hanasql', 'DO BEGIN DECLARE CURSOR c FOR SELECT * FROM HIERARCHY (SORCE "T"); END;'],
  ];
  for (const [lang, text] of inContext) {
    assert.deepEqual(
      syntaxDiags(lang, text).map((d) => [d.ruleId, text.slice(d.start, d.end)]),
      [['HANA-SYN-021', 'SORCE']],
      `${lang}: ${text}`
    );
  }
});

test('HANA-SYN-021 / 023 / 024 / 025 / 042: clause lists of the regular expression functions', () => {
  const found = (sql: string) => syntaxDiags('hanasql', sql).map((d) => [d.ruleId, sql.slice(d.start, d.end), d.message]);
  // Valid clause lists: no missing ',' before a clause word or its value, at the top level, in a block and in
  // statements the parser does not consume (a generated column) and in the branches of a MERGE
  for (const sql of [
    "SELECT OCCURRENCES_REGEXPR('a' FLAG 'i' IN s FROM 2) FROM t;",
    "SELECT LOCATE_REGEXPR(START 'a' FLAG 'i' IN s FROM 1 OCCURRENCE 2 GROUP 1) FROM t;",
    "SELECT LOCATE_REGEXPR(AFTER 'a' IN s) FROM t;",
    "SELECT REPLACE_REGEXPR('a' IN s WITH 'b' OCCURRENCE ALL) FROM t;",
    "SELECT SUBSTRING_REGEXPR('[0-9]+' IN s FROM 1 OCCURRENCE 2 GROUP 1), SUBSTR_REGEXPR('[0-9]+' IN s) FROM t;",
    // clause values are expressions; `after`, `flag` and `occurrence` may name columns
    "SELECT REPLACE_REGEXPR('a' || x IN UPPER(s) || 'z' WITH flag FROM 1 + n OCCURRENCE occurrence) FROM t;",
    'SELECT LOCATE_REGEXPR(after IN s), LOCATE_REGEXPR(AFTER flag IN s), SUBSTR_REGEXPR(occurrence IN s) FROM t;',
    "UPDATE t SET c = REPLACE_REGEXPR('x' IN c WITH 'y') WHERE OCCURRENCES_REGEXPR('x' FLAG 'i' IN c) > 0;",
    "DO (IN s NVARCHAR(10) => 'a-1') BEGIN\n  DECLARE v INT = LOCATE_REGEXPR(AFTER '-' IN :s OCCURRENCE 2);\n  IF SUBSTR_REGEXPR('[0-9]+' IN :s GROUP 0) IS NULL THEN\n    v = OCCURRENCES_REGEXPR('a' FLAG 'i' IN :s FROM :v);\n  END IF;\nEND;",
    "MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET t.b = REPLACE_REGEXPR('x' FLAG 'i' IN s.b WITH 'y' OCCURRENCE ALL);",
    "ALTER TABLE t ADD (c NVARCHAR(10) GENERATED ALWAYS AS SUBSTR_REGEXPR('[0-9]+' IN b GROUP 0));",
  ]) {
    assert.deepEqual(found(sql), [], sql);
  }

  // The expressions inside the clauses keep their checks, and an ordinary call next to the function keeps its commas
  assert.deepEqual(found("SELECT REPLACE_REGEXPR('a' IN s ||) FROM t;"), [['HANA-SYN-024', '||', "Dangling operator '||' before ')'."]]);
  assert.deepEqual(found("SELECT REPLACE_REGEXPR('a' IN s WITH 'b'), CONCAT(a b) FROM t;"), [['HANA-SYN-023', 'b', "Expected ',' before 'b'."]]);
  assert.deepEqual(found("SELECT SUBSTR_REGEXPR('a' IN s GROUP 1,) FROM t;"), [['HANA-SYN-024', ',', "Unexpected trailing ',' before ')'."]]);

  // A misspelled clause word, with its QuickFix
  const typo = "SELECT SUBSTRING_REGEXPR('a' IN s OCCURENCE 2) FROM t;";
  assert.deepEqual(found(typo), [['HANA-SYN-021', 'OCCURENCE', "Unknown keyword 'OCCURENCE' in SUBSTRING_REGEXPR call. Did you mean 'OCCURRENCE'?"]]);
  const fixed = applyTextEdits(typo, syntaxDiags('hanasql', typo)[0].fixes[0].edits);
  assert.equal(fixed, "SELECT SUBSTRING_REGEXPR('a' IN s OCCURRENCE 2) FROM t;");
  assert.deepEqual(found(fixed), []);

  // Operands, commas, clauses out of order, repeated or of another function, and the expected continuation
  for (const [sql, tokText, message] of [
    ["SELECT REPLACE_REGEXPR('a' IN s WITH 'b' 'c') FROM t;", "'c'", "Unexpected ''c'' in REPLACE_REGEXPR call; expected 'FROM', 'OCCURRENCE' or ')'."],
    ["SELECT SUBSTR_REGEXPR('a', s) FROM t;", ',', "Unexpected ',' in SUBSTR_REGEXPR call; expected 'FLAG' or 'IN'."],
    ["SELECT SUBSTR_REGEXPR('a' FROM 1 IN s) FROM t;", 'FROM', "Unexpected 'FROM' in SUBSTR_REGEXPR call; expected 'FLAG' or 'IN'."],
    ["SELECT SUBSTR_REGEXPR('a' IN s GROUP 1 OCCURRENCE 2) FROM t;", 'OCCURRENCE', "Unexpected 'OCCURRENCE' in SUBSTR_REGEXPR call; expected ')'."],
    ["SELECT OCCURRENCES_REGEXPR('a' IN s FROM 1 FROM 2) FROM t;", 'FROM', "Unexpected 'FROM' in OCCURRENCES_REGEXPR call; expected ')'."],
    ["SELECT REPLACE_REGEXPR('a' IN s GROUP 1) FROM t;", 'GROUP', "Unexpected 'GROUP' in REPLACE_REGEXPR call; expected 'WITH', 'FROM', 'OCCURRENCE' or ')'."],
    ["SELECT SUBSTR_REGEXPR(START 'a' IN s) FROM t;", 'START', "Unexpected 'START' in SUBSTR_REGEXPR call; expected the pattern."],
    ["SELECT SUBSTR_REGEXPR(AFTER 'a' IN s) FROM t;", 'AFTER', "Unexpected 'AFTER' in SUBSTR_REGEXPR call; expected the pattern."],
    ["SELECT SUBSTR_REGEXPR('a' IN s OCCURRENCE ALL) FROM t;", 'ALL', "Unexpected 'ALL' after 'OCCURRENCE' in SUBSTR_REGEXPR call; expected a value."],
  ] as const) {
    assert.deepEqual(found(sql), [['HANA-SYN-042', tokText, message]], sql);
  }

  // A call without its pattern, a required clause or a clause value
  assert.deepEqual(found("SELECT SUBSTR_REGEXPR('a' FLAG 'i') FROM t;"), [
    ['HANA-SYN-025', "SUBSTR_REGEXPR('a' FLAG 'i')", "Incomplete SUBSTR_REGEXPR call: missing 'IN' before ')'."],
  ]);
  assert.deepEqual(found("SELECT OCCURRENCES_REGEXPR('a' IN s FROM) FROM t;"), [
    ['HANA-SYN-025', 'FROM', "Incomplete OCCURRENCES_REGEXPR call: missing value after 'FROM'."],
  ]);
  assert.deepEqual(found('SELECT LOCATE_REGEXPR(START IN s), SUBSTR_REGEXPR() FROM t;'), [
    ['HANA-SYN-025', 'START', "Incomplete LOCATE_REGEXPR call: missing the pattern after 'START'."],
    ['HANA-SYN-025', '(', "Incomplete SUBSTR_REGEXPR call: missing the pattern after '('."],
  ]);

  // Calls the statement's parse does not reach are checked too: a statement without a consumer, and a call after the
  // statement's own issue
  assert.deepEqual(
    found("MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET t.b = REPLACE_REGEXPR('x' IN s.b WITH 'y' 'z');"),
    [['HANA-SYN-042', "'z'", "Unexpected ''z'' in REPLACE_REGEXPR call; expected 'FROM', 'OCCURRENCE' or ')'."]]
  );
  assert.deepEqual(
    found("SELECT a b c, SUBSTR_REGEXPR('a' IN s OCCURENCE 2) FROM t;").map(([rule, text]) => [rule, text]),
    [['HANA-SYN-023', 'c'], ['HANA-SYN-021', 'OCCURENCE']]
  );
});

test('valid SQLScript cursor, table variable, library and test constructs', () => {
  const blamed = (lang: string, src: string) =>
    syntaxDiags(lang, src).filter((d) => d.category === 'syntax').map((d) => `${d.ruleId} ${src.slice(d.start, d.end)}: ${d.message}`);
  const block = (body: string) => `DO BEGIN\n  DECLARE CURSOR cur FOR SELECT id, state FROM tasks FOR UPDATE;\n  DECLARE n INT;\n${body}\nEND;`;
  const testLib = (lang: string, members: string) => `CREATE LIBRARY qa_lib LANGUAGE SQLSCRIPT${lang} AS\nBEGIN\n${members}\nEND;`;
  const member = (head: string) => `  PUBLIC PROCEDURE ${head} AS\n  BEGIN\n    SELECT 1 FROM DUMMY;\n  END;`;

  const valid: Array<[string, string]> = [
    // 1. Positioned update / delete through an updatable cursor
    ['hanasql', block("  OPEN cur;\n  UPDATE tasks SET state = 'closed' WHERE CURRENT OF cur;\n  DELETE FROM tasks WHERE CURRENT OF cur;\n  CLOSE cur;")],
    // 2. Cursor attributes
    ['hanasql', block('  IF cur::ISCLOSED THEN OPEN cur; END IF;\n  IF cur::NOTFOUND OR cur::ROWCOUNT > 0 THEN CLOSE cur; END IF;\n  n = cur::ROWCOUNT;')],
    // 3. Table variable operations with a column list
    ['hanasql', 'DO BEGIN\n  DECLARE tv TABLE (k INT, label NVARCHAR(8));\n  DECLARE src TABLE (k INT, label NVARCHAR(8));\n  :tv.(k, label).INSERT((7, \'seven\'));\n  :tv.("K", "LABEL").INSERT(:src, 1);\n  :tv.(k, label).UPDATE((8, \'eight\'), 1);\n  tv.(k, label)[2] = (9, \'nine\');\nEND;'],
    // 4. Library member variables in expressions
    ['hanasql', 'CREATE PROCEDURE check_cap (IN v INT, OUT w INT) AS\nBEGIN\n  USING caps_lib AS caps;\n  IF :v > caps:upper_bound THEN\n    w = caps:upper_bound + 1;\n  END IF;\nEND;'],
    ['hanasql', 'SELECT caps_lib:upper_bound FROM DUMMY;'],
    // 5. End-user test annotations in a SQLSCRIPT TEST library
    ['hanasql', testLib(' TEST', `  @TestSetUpLibrary()\n${member('prepare()')}\n  @TestClassification('FAST')\n  @Test()\n${member('check_one')}\n${member('helper(IN a INT)')}`)],
    // 6. SQL embedded function with input parameters
    ['hanasql', 'SELECT x FROM SQL FUNCTION (IN p INT => 1, IN q INT => 2) RETURNS TABLE (x INT) BEGIN RETURN SELECT :p + :q AS x FROM DUMMY; END;'],
    // 7. CALL inside functions (callees must be read-only, not checked offline)
    ['hanasql', "CREATE FUNCTION traced () RETURNS TABLE (x INT) AS\nBEGIN\n  USING SQLSCRIPT_LOGGING AS lg;\n  CALL lg:LOG('debug', 'all', 'enter');\n  RETURN SELECT 1 AS x FROM DUMMY;\nEND;"],
    ['hanasql', 'CREATE FUNCTION wrapped (a INT) RETURNS b INT AS\nBEGIN\n  CALL read_only_helper(:a, b);\nEND;'],
  ];
  for (const [lang, src] of valid) assert.deepEqual(blamed(lang, src), [], src);

  const invalid: Array<[string, RegExp, string?]> = [
    [block("  UPDATE tasks SET state = 'closed' WHERE CURRENT cur;"), /HANA-SYN-042 cur: Expected 'OF'/, 'WHERE CURRENT OF cur'],
    [block('  IF cur:ISCLOSED THEN OPEN cur; END IF;'), /HANA-SYN-024 :ISCLOSED: Cursor attribute 'ISCLOSED'/, 'cur::ISCLOSED'],
    ['DO BEGIN\n  DECLARE tv TABLE (k INT, label INT);\n  :tv.(k label).INSERT((1, 2));\nEND;', /HANA-SYN-024 \.: Stray '\.'/],
    [testLib('', `  @Test()\n${member('check_one()')}`), /HANA-SYN-029 @: Test annotation '@Test' is only allowed in a 'LANGUAGE SQLSCRIPT TEST' library/],
    [testLib(' TEST', '  @Test()\n  PUBLIC VARIABLE v CONSTANT INT = 1;'), /HANA-SYN-029 @: Test annotation '@Test' applies only to a library member procedure/],
    [testLib(' TEST', `  @Test()\n${member('check_two(IN a INT)')}`), /HANA-SYN-029 \(: A test procedure marked with '@Test' cannot have parameters/],
    ['SELECT x FROM SQL FUNCTION (IN p INT => 1 IN q INT => 2) RETURNS TABLE (x INT) BEGIN RETURN SELECT :p AS x FROM DUMMY; END;', /HANA-SYN-023 IN: Expected ','/],
    ["CREATE FUNCTION scalar_log (a INT) RETURNS b INT AS\nBEGIN\n  USING SQLSCRIPT_LOGGING AS lg;\n  CALL lg:LOG('debug', 'all', 'x');\n  b = :a;\nEND;", /HANA-SYN-029 CALL: 'SQLSCRIPT_LOGGING' procedure 'LOG' is not available inside a scalar FUNCTION/],
  ];
  for (const [src, expected, fixedText] of invalid) {
    const diags = syntaxDiags('hanasql', src);
    const shown = blamed('hanasql', src);
    assert.ok(shown.some((s) => expected.test(s)), `${src}\n${shown.join('\n')}`);
    if (fixedText) {
      const d = diags.find((x) => x.fixes.length > 0);
      assert.ok(d, `QuickFix expected: ${src}`);
      const fixed = applyTextEdits(src, d.fixes[0].edits);
      assert.ok(fixed.includes(fixedText), fixed);
      assert.deepEqual(blamed('hanasql', fixed), [], fixed);
    }
  }
});

test('quoted variable reference: :"Name" is one operand in SQL and imperative code', () => {
  const wrap = (body: string): string => `CREATE PROCEDURE p (IN "Lv X" INT) AS\nBEGIN\n${body}\nEND;`;
  const syntax = (body: string): string[] =>
    analyzeDocument({ text: wrap(body), languageId: 'sql' }).filter((d) => d.category === 'syntax').map((d) => d.ruleId);
  for (const ok of [
    'SELECT 1 FROM DUMMY WHERE :"Lv X" = 1;',
    'SELECT :"Lv X" AS v FROM DUMMY;',
    'IF :"Lv X" > 0 THEN RETURN; END IF;',
    'SELECT 1 FROM DUMMY WHERE (:"Lv X" + 1) > 2;',
  ]) {
    assert.deepEqual(syntax(ok), [], ok);
  }
  // Negative: an unterminated quoted name after ':' is still reported.
  assert.ok(syntax('SELECT 1 FROM DUMMY WHERE :"Lv X = 1;').includes('HANA-SYN-001'));
});

test('HANA-SYN-023: a pragma in front of a routine parameter is no parameter', () => {
  const syn = (src: string) => syntaxDiags('hanasql', src).filter((d) => d.category === 'syntax');
  for (const ok of [
    "PROCEDURE p (@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN a INT) AS BEGIN SELECT :a FROM DUMMY; END",
    "PROCEDURE p (@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') a INT) AS BEGIN SELECT :a FROM DUMMY; END",
    "CREATE PROCEDURE p (IN a INT, @AnalyzerSuppress('X') @AnalyzerSuppress('Y') OUT b INT) AS BEGIN b = :a; END;",
    "CREATE FUNCTION f (a INT, @AnalyzerSuppress('X', 'Y') b DECIMAL(10, 2)) RETURNS r INT AS BEGIN r = :a; END;",
  ]) {
    assert.deepEqual(syn(ok).map((d) => `${d.ruleId} ${d.message}`), [], ok);
  }
  // Negative: a missing ',' before a parameter that has a pragma is still reported, with a QuickFix.
  const src = "CREATE PROCEDURE p (@AnalyzerSuppress('X') IN a INT @AnalyzerSuppress('Y') IN b INT) AS BEGIN SELECT :a, :b FROM DUMMY; END;";
  const diags = syn(src).filter((d) => d.ruleId === 'HANA-SYN-023');
  assert.equal(diags.length, 1, diags.map((d) => d.message).join('\n'));
  assert.match(diags[0].message, /before parameter pragma '@AnalyzerSuppress'/);
  const fixed = applyTextEdits(src, diags[0].fixes[0].edits);
  assert.ok(fixed.includes("IN a INT, @AnalyzerSuppress('Y')"), fixed);
  assert.deepEqual(syn(fixed).map((d) => d.ruleId), [], fixed);
  // Negative: a pragma scope is not allowed in a parameter list: HANA-SYN-005, and no missing ','.
  const scoped = syn("CREATE PROCEDURE p (@pushscope(@AnalyzerSuppress('X')) IN a INT) AS BEGIN SELECT :a FROM DUMMY; END;");
  assert.deepEqual(scoped.map((d) => d.ruleId), ['HANA-SYN-005'], scoped.map((d) => d.message).join('\n'));
});

test('a statement after a pragma prefix starts a statement', () => {
  const shown = (text: string): string[] =>
    syntaxDiags('hanasql', text)
      .filter((d) => d.category === 'syntax')
      .map((d) => `${d.ruleId} '${text.slice(d.start, d.end)}': ${d.message}`);
  // a compound statement after a pragma opens its block (HANA-SYN-020), a DECLARE after it is a declaration (HANA-SYN-028)
  for (const ok of [
    "DO BEGIN\n  DECLARE a INT = 1;\n  @AnalyzerSuppress('X')\n  IF :a > 1 THEN\n    a = 0;\n  END IF;\nEND;",
    "DO BEGIN\n  DECLARE a INT = 1;\n  @pushscope(@AnalyzerSuppress('X'))\n  WHILE :a < 3 DO\n    a = :a + 1;\n    @popscope()\n  END WHILE;\nEND;",
    "DO BEGIN\n  @AnalyzerSuppress('X')\n  BEGIN\n    DECLARE a INT;\n  END;\nEND;",
    "DO BEGIN\n  @pushscope(@AnalyzerSuppress('X'))\n  DECLARE a INT;\n  DECLARE b INT;\n  @popscope()\n  SELECT :a, :b FROM DUMMY;\nEND;",
  ]) {
    assert.deepEqual(shown(ok), [], ok);
  }
  // a pragma right before the END / ELSE that ends a statement list prefixes nothing: the blocks and the routine still
  // end there, and the clause after the next routine's END is read as one
  const beforeEnd = [
    'CREATE PROCEDURE p (IN a INT) AS',
    'BEGIN',
    '  IF :a > 10 THEN',
    '    SELECT 1 FROM DUMMY;',
    '    @popscope()',
    '  ELSE',
    '    SELECT 2 FROM DUMMY;',
    '    @popscope()',
    '  END IF;',
    '  @popscope()',
    'END;',
    'CREATE FUNCTION f () RETURNS TABLE (n INT) AS',
    'BEGIN',
    '  RETURN SELECT 1 AS n FROM DUMMY;',
    'END',
    'WITH CACHE RETENTION 30;',
  ].join('\n');
  assert.deepEqual(shown(beforeEnd), []);
  // Negative: a DECLARE after an executable statement is still reported, also behind a pragma
  assert.deepEqual(shown("DO BEGIN\n  SELECT 1 FROM DUMMY;\n  @AnalyzerSuppress('X')\n  DECLARE b INT;\nEND;"), [
    "HANA-SYN-028 'DECLARE': 'DECLARE' must appear before executable statements in this block.",
  ]);
  // A statement without its `;` before a pragma line: no statement goes on with a pragma
  const missing = "DO BEGIN\n  DECLARE a INT = 1\n  @AnalyzerSuppress('X')\n  DECLARE b INT;\n  SELECT :a, :b FROM DUMMY;\nEND;";
  const found = syntaxDiags('hanasql', missing).filter((d) => d.category === 'syntax');
  assert.deepEqual(shown(missing), ["HANA-SYN-025 '@': Missing ';' at end of preceding statement before '@AnalyzerSuppress'."]);
  assert.deepEqual(shown(applyTextEdits(missing, found[0].fixes[0].edits)), []);
});

test('HANA-SYN-005: a pragma scope where it is not allowed', () => {
  const shown = (text: string): string[] =>
    syntaxDiags('hanasql', text)
      .filter((d) => d.category === 'syntax')
      .map((d) => `${d.ruleId} '${text.slice(d.start, d.end)}': ${d.message}`);

  // In a parameter list: before and after a parameter, also behind a single pragma and in DO (...)
  assert.deepEqual(shown("CREATE PROCEDURE p (@pushscope(@AnalyzerSuppress('X')) IN a INT, IN b INT @popscope()) AS BEGIN SELECT :a, :b FROM DUMMY; END;"), [
    "HANA-SYN-005 '@pushscope': Pragma scope '@pushscope' is not allowed in a parameter list; use single pragmas before a parameter.",
    "HANA-SYN-005 '@popscope': Pragma scope '@popscope' is not allowed in a parameter list; use single pragmas before a parameter.",
  ]);
  assert.deepEqual(shown("CREATE PROCEDURE p (@AnalyzerSuppress('X') @PushScope(@AnalyzerSuppress('Y')) IN a INT) AS BEGIN SELECT :a FROM DUMMY; END;"), [
    "HANA-SYN-005 '@PushScope': Pragma scope '@PushScope' is not allowed in a parameter list; use single pragmas before a parameter.",
  ]);
  assert.deepEqual(shown('DO (IN a INT => 1 @popscope()) BEGIN SELECT :a FROM DUMMY; END;'), [
    "HANA-SYN-005 '@popscope': Pragma scope '@popscope' is not allowed in a parameter list; use single pragmas before a parameter.",
  ]);

  // Between AS and BEGIN: each scope once, no HANA-SYN-040; a single pragma before a declaration is fine there
  const header = (decls: string): string => `CREATE PROCEDURE p AS\n${decls}\nBEGIN\n  SELECT :v FROM DUMMY;\nEND;`;
  assert.deepEqual(shown(header("  @pushscope(@AnalyzerSuppress('X'))\n  v INT;\n  @popscope()")), [
    "HANA-SYN-005 '@pushscope': Pragma scope '@pushscope' is not allowed between 'AS' and 'BEGIN'; use single pragmas before a declaration.",
    "HANA-SYN-005 '@popscope': Pragma scope '@popscope' is not allowed between 'AS' and 'BEGIN'; use single pragmas before a declaration.",
  ]);
  assert.deepEqual(shown(header("  @AnalyzerSuppress('X')\n  @pushscope(@AnalyzerSuppress('Y'))\n  v INT;")), [
    "HANA-SYN-005 '@pushscope': Pragma scope '@pushscope' is not allowed between 'AS' and 'BEGIN'; use single pragmas before a declaration.",
  ]);
  assert.deepEqual(shown(header("  @AnalyzerSuppress('X') @AnalyzerSuppress('Y')\n  v INT;\n  @AnalyzerSuppress('Z')\n  CURSOR c FOR SELECT 1 AS n FROM DUMMY;")), []);

  // After a single pragma: one finding per scope after the run's first single pragma, with a QuickFix that reorders the run
  const run = "DO BEGIN\n  @AnalyzerSuppress('X')\n  @pushscope(@AnalyzerSuppress('Y'))\n  DECLARE v INT;\n  @popscope()\n  SELECT :v FROM DUMMY;\nEND;";
  assert.deepEqual(shown(run), ["HANA-SYN-005 '@pushscope': Pragma scope '@pushscope' must come before the single pragma '@AnalyzerSuppress'."]);
  const mixed = "DO BEGIN\n  @AnalyzerSuppress('X') /* why */\n  @pushScope(@AnalyzerSuppress('Y'))\n  @AnalyzerSuppress('Z')\n  @popscope()\n  DECLARE v INT;\nEND;";
  const found = syntaxDiags('hanasql', mixed).filter((d) => d.category === 'syntax');
  assert.deepEqual(
    found.map((d) => `${mixed.slice(d.start, d.end)} ${d.fixes.map((f) => `${f.title} ${f.isPreferred}`).join()}`),
    ['@pushScope Move single pragmas after the pragma scopes true', '@popscope Move single pragmas after the pragma scopes true']
  );
  const fixed = applyTextEdits(mixed, found[0].fixes[0].edits);
  assert.equal(fixed, "DO BEGIN\n  @pushScope(@AnalyzerSuppress('Y')) /* why */\n  @popscope()\n  @AnalyzerSuppress('X')\n  @AnalyzerSuppress('Z')\n  DECLARE v INT;\nEND;");
  assert.deepEqual(shown(fixed), []);

  // Negative: scopes in a block body, scopes before single pragmas, single pragmas before parameters
  for (const ok of [
    "DO BEGIN\n  @pushscope(@AnalyzerSuppress('X'))\n  DECLARE a INT;\n  @popscope()\n  SELECT :a FROM DUMMY;\nEND;",
    "DO BEGIN\n  @pushscope(@AnalyzerSuppress('X'))\n  @AnalyzerSuppress('Y')\n  DECLARE a INT = 5;\n  @popscope()\nEND;",
    "DO BEGIN\n  @pushscope(@AnalyzerSuppress('X'))\n  DECLARE a INT;\n  @AnalyzerSuppress('Y')\n  DECLARE b INT = 5;\n  @popscope()\nEND;",
    "CREATE PROCEDURE p (IN a INT) AS\nBEGIN\n  @pushscope(@AnalyzerSuppress('X'))\n  IF :a > 1 THEN\n    SELECT :a FROM DUMMY;\n    @popscope()\n  END IF;\nEND;",
    "CREATE PROCEDURE p (@AnalyzerSuppress('X') IN a INT, @AnalyzerSuppress('Y') @AnalyzerSuppress('Z') IN b INT) AS BEGIN SELECT :a, :b FROM DUMMY; END;",
  ]) {
    assert.deepEqual(shown(ok), [], ok);
  }
});

test('the query of a cursor declared between a routine header and BEGIN is checked like one in a block', () => {
  const shown = (text: string): string[] => syntaxDiags('hanasql', text).filter((d) => d.category === 'syntax').map((d) => `${d.ruleId} '${text.slice(d.start, d.end)}': ${d.message}`);
  const proc = (cursor: string): string => `CREATE PROCEDURE p (OUT o NVARCHAR(10)) AS\n  ${cursor}\n  lv INT;\nBEGIN\n  OPEN c(1);\n  FETCH c INTO o;\n  CLOSE c;\nEND;`;
  assert.deepEqual(shown(proc('CURSOR c (k INT) FOR SELECT code FROM regions WHERE id = :k ORDER BY;')), [
    "HANA-SYN-025 'ORDER BY': Incomplete ORDER BY clause: missing sort expression after 'BY'.",
  ]);
  assert.deepEqual(shown(proc('DECLARE CURSOR c (k INT) FOR SELECT code FROM regions JOIN areas WHERE id = :k;')), [
    "HANA-SYN-025 'areas': Incomplete join: missing 'ON' after 'areas'.",
  ]);
  // Negative: valid header cursors, with and without DECLARE and parameters, stay clean
  assert.deepEqual(shown(proc('DECLARE CURSOR c (k INT) FOR SELECT code FROM regions WHERE id = :k ORDER BY code;')), []);
  assert.deepEqual(shown('CREATE PROCEDURE p AS\n  CURSOR c FOR SELECT a FROM t;\nBEGIN\n  OPEN c;\n  CLOSE c;\nEND;'), []);
});

test('HANA-SYN-020/021/024/025/029/040/045: valid clauses inside other statements stay clean, and the errors next to them are found', () => {
  const errors = (sql: string): string[] =>
    syntaxDiags('hanasql', sql).filter((d) => d.category === 'syntax').map((d) => `${d.ruleId} ${d.message}`);
  const inBlock = (statements: string): string => `DO BEGIN\n${statements}\nEND;`;
  const merge = 'MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN DELETE WHEN NOT MATCHED THEN INSERT VALUES (1)';
  const valid: readonly string[] = [
    // The END of a CASE expression before a FOR clause of the query
    'SELECT a FROM t WHERE a = CASE b WHEN 1 THEN 2 END FOR UPDATE;',
    'SELECT a FROM t WHERE a = CASE b WHEN 1 THEN 2 END FOR UPDATE OF t.a NOWAIT;',
    'CREATE VIEW v AS SELECT CASE WHEN a = 1 THEN 1 END AS a FROM t ORDER BY CASE WHEN a = 1 THEN 1 END FOR JSON;',
    inBlock('IF :n = 1 THEN SELECT a FROM t WHERE a = CASE WHEN b = 1 THEN 1 END FOR SHARE LOCK; END IF;'),
    // MERGE in a branch of a CASE statement, which only the data lake Relational Engine has
    inBlock(`CASE :n WHEN 1 THEN ${merge}; WHEN 2 THEN ${merge}; ELSE n = 1; END CASE;`),
    // A query in parentheses after DO, and after a WITH name that is a keyword
    inBlock('WHILE :n < 2 DO (SELECT a FROM t) UNION ALL (SELECT a FROM u); END WHILE;'),
    inBlock('WITH SQL STATISTICS INTO st DO (SELECT a FROM t) UNION (SELECT a FROM u);'),
    'WITH procedure AS (SELECT a FROM t) SELECT a FROM procedure;',
    "EXPORT t WHERE a IN ((SELECT a FROM u) UNION ALL (SELECT a FROM w)) AS CSV INTO '/tmp/out';",
    // Line breaks that end no statement
    inBlock('IF\n:n = 1 THEN n = 2; END IF; WHILE\n:n < 9 DO n = 9; END WHILE;'),
    inBlock('DECLARE n\nINTEGER := 1; DECLARE a, b CONSTANT\nINTEGER := 2;'),
    inBlock('DECLARE lt TABLE (a INTEGER) DEFAULT\nSELECT a FROM t WITH COLLATION GERMAN;'),
    // The block of an SQL FUNCTION in a cursor of the header
    'CREATE PROCEDURE p AS CURSOR c FOR SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT a FROM t; END; BEGIN OPEN c; CLOSE c; END;',
    // Variables named like statements
    inBlock('signal = 1; resignal = 2; explain = 3; signal[1] = 4; resignal[1] = 5; break[1] = 6; continue[1] = 7; retain[1] = 8;'),
  ];
  for (const sql of valid) assert.deepEqual(errors(sql), [], sql);

  const invalid: ReadonlyArray<readonly [string, string, string]> = [
    [inBlock('FOR i IN 1..2 DO n = 1; END FOR UPDATE t SET a = 1;'), 'HANA-SYN-025', "Missing ';' at end of preceding statement before 'UPDATE'."],
    [inBlock('IF :n = 1 THEN n = 2; END FOR;'), 'HANA-SYN-020', 'IF'],
    [inBlock(`CASE :n WHEN 1 THEN ${merge} WHEN 2 THEN n = 1; END CASE;`), 'HANA-SYN-025', "before 'WHEN'"],
    ['DO (IN where INTEGER => 1) BEGIN n = 1; END;', 'HANA-SYN-045', "'WHERE'"],
    ["EXPORT t WHERE a IN ((SELECT a FROM u) (SELECT a FROM w)) AS CSV INTO '/tmp/out';", 'HANA-SYN-023', "Expected ',' before '('"],
    [inBlock('DECLARE n INTEGER\nm := 1;'), 'HANA-SYN-025', "before 'm'"],
    ['CREATE PROCEDURE p AS CURSOR c FOR SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT a FROM t END; BEGIN OPEN c; END;', 'HANA-SYN-025', "before 'END'"],
    [inBlock('(SELECT a FROM t) UNION ALL;'), 'HANA-SYN-025', "missing query after 'ALL'"],
    ['(SELECT a, FROM t) UNION ALL (SELECT a FROM u);', 'HANA-SYN-024', "trailing ','"],
    ['CREATE PROCEDURE p AS CURSOR c FOR SELECT a FROM t BEGIN OPEN c; END;', 'HANA-SYN-040', 'BEGIN'],
    [inBlock('SIGNAL;'), 'HANA-SYN-025', 'Incomplete SIGNAL statement'],
    [inBlock('BREAK;'), 'HANA-SYN-029', "'BREAK' is only allowed"],
    [inBlock('RETRUN;'), 'HANA-SYN-021', "'RETURN'"],
  ];
  for (const [sql, rule, message] of invalid) {
    const found = errors(sql);
    assert.ok(found.some((d) => d.startsWith(rule) && d.includes(message)), `${sql}\n${found.join('\n')}`);
  }
});
