/**
 * `HANA-LINT-411`: a call of a built-in function with a number of arguments that no signature takes, or with an
 * argument whose type converts to none of the types its parameter accepts; the `accepts` of the function catalog
 * (`docs/specs/diagnostics/type-rules.md` §12, `docs/specs/SPEC_RULES.md` §C.1).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { signatureCount, signaturePositions } from '../src/analyzer/function-signatures';
import type { AnalyzerDiagnostic, AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-411';
const ROOT = path.join(__dirname, '..', '..');

interface CatalogParam {
  name: string;
  accepts?: string[];
}
interface CatalogFunction {
  name: string;
  library: string;
  kind: string;
  signatures: string[];
  params?: CatalogParam[];
}

const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'specs', 'catalogs', 'builtin-functions.json'), 'utf8')) as { functions: CatalogFunction[] };
const types = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'specs', 'catalogs', 'type-conversions.json'), 'utf8')) as {
  types: Array<{ name: string; family: string }>;
  aliases: Array<{ name: string }>;
};

function findings(text: string, options: Partial<AnalyzerOptions> = {}): AnalyzerDiagnostic[] {
  return analyzeDocument({ languageId: 'hanasql', text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start);
}

/** `<span>: <message>` for every finding of the statements `body` in an anonymous block with some typed variables. */
function calls(body: string[], options: Partial<AnalyzerOptions> = {}): string[] {
  const text = [
    'DO BEGIN',
    '  DECLARE lv_n DECIMAL(10, 2);',
    '  DECLARE lv_i INTEGER;',
    "  DECLARE lv_s NVARCHAR(20) = 'x';",
    '  DECLARE lv_time TIME;',
    '  DECLARE lv_day DATE;',
    '  DECLARE lv_stamp TIMESTAMP;',
    '  DECLARE lv_alnum ALPHANUM(10);',
    '  DECLARE lv_bin VARBINARY(10);',
    ...body.map((l) => `  ${l}`),
    'END;',
  ].join('\n');
  return findings(text, options).map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}

test('catalog: every argument of a SYS function, aggregate or window function has accepts', () => {
  const families = new Set(types.types.map((t) => t.family));
  const names = new Set([...types.types.map((t) => t.name), ...types.aliases.map((a) => a.name)]);
  const problems: string[] = [];
  let count = 0;
  for (const f of catalog.functions) {
    if (f.library !== 'SYS' || !/^(?:function|aggregate|window)$/.test(f.kind)) continue;
    const args = new Set(f.signatures.flatMap((s) => [...s.slice(Math.max(0, s.indexOf('('))).matchAll(/<([A-Za-z0-9_]+)>/g)].map((m) => m[1])));
    for (const arg of args) {
      count++;
      const accepts = f.params?.find((p) => p.name === arg)?.accepts;
      if (!accepts || accepts.length === 0) {
        problems.push(`${f.name} <${arg}>: no accepts`);
        continue;
      }
      if (accepts.includes('any') && accepts.length > 1) problems.push(`${f.name} <${arg}>: 'any' with other names`);
      for (const a of accepts) {
        if (a !== 'any' && a !== 'TABLE' && a !== 'ARRAY' && !families.has(a) && !names.has(a)) problems.push(`${f.name} <${arg}>: '${a}' is no type, family, TABLE, ARRAY or any`);
      }
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(count > 500, `${count} arguments`);
  // Accepts of other kinds, where given, follow the same rules.
  for (const f of catalog.functions) for (const p of f.params ?? []) if (p.accepts) assert.ok(p.accepts.length > 0, `${f.library}:${f.name} <${p.name}>`);
});

test('signatures: countable forms and their argument counts', () => {
  assert.deepEqual(signatureCount('ROUND(<number> [, <position> [, <rounding_mode>]])'), { min: 1, max: 3 });
  assert.deepEqual(signatureCount('LOCATE(<haystack>, <needle>, [<start_position>], [<occurrences>])'), { min: 2, max: 4 });
  assert.deepEqual(signatureCount('GREATEST(<argument> [{, <argument>}...])'), { min: 1, max: Infinity });
  assert.deepEqual(signatureCount('COALESCE(<expression_list>)'), { min: 1, max: Infinity });
  assert.deepEqual(signatureCount("JSON_VALUE(<json_doc>, '<json_path>')"), { min: 2, max: 2 });
  assert.deepEqual(signatureCount('RANK() <window_specification>'), { min: 0, max: 0 });
  assert.equal(signatureCount('TRIM([[LEADING | TRAILING | BOTH] <trim_char> FROM] <string>)'), undefined);
  assert.equal(signatureCount('COUNT(*)'), undefined);
  assert.equal(signatureCount('FIRST_VALUE(<expression> <order_by_clause>)'), undefined);
  assert.equal(signatureCount('CURRENT_DATE'), undefined);
});

test('signatures: the parameters at each position, with a repeat', () => {
  assert.deepEqual(signaturePositions('GREATEST(<argument> [{, <argument>}...])'), { names: [['argument'], ['argument']], repeats: true });
  // a repeat without a name is no position of its own
  assert.deepEqual(signaturePositions('HASH_MD5(<argument> [,...])'), { names: [['argument']], repeats: true });
  assert.deepEqual(signaturePositions('CONVERT_UNIT(<named_parameter_value>, ...)'), { names: [['named_parameter_value']], repeats: true });
  // an argument that is no placeholder keeps its position
  assert.deepEqual(signaturePositions('HEXTONUM(<string> [, -1])'), { names: [['string'], []], repeats: false });
});

test('HANA-LINT-411: a number of arguments that no signature takes', () => {
  assert.deepEqual(calls(['lv_n = ROUND(:lv_n, 2, ROUND_HALF_UP, 1);']), ['ROUND: ROUND takes 1 to 3 arguments, and this call passes 4.']);
  assert.deepEqual(calls(['lv_i = LENGTH(:lv_s, 2);']), ['LENGTH: LENGTH takes 1 argument, and this call passes 2.']);
  assert.deepEqual(calls(['lv_day = ADD_DAYS(:lv_day);']), ['ADD_DAYS: ADD_DAYS takes 2 arguments, and this call passes 1.']);
  assert.deepEqual(calls(['lv_i = GREATEST();']), ['GREATEST: GREATEST takes at least 1 argument, and this call passes 0.']);
  assert.deepEqual(calls(['SELECT RANK(1) OVER (ORDER BY id) INTO lv_i FROM t;']), ['RANK: RANK takes no arguments, and this call passes 1.']);
  // Two signatures of one name count together.
  assert.deepEqual(calls(['lv_s = CONCAT(:lv_s);']), ['CONCAT: CONCAT takes 2 arguments, and this call passes 1.']);
  // Calls that fit, repeats, lists and optional arguments.
  assert.deepEqual(
    calls([
      'lv_n = ROUND(:lv_n) + ROUND(:lv_n, 1) + ROUND(:lv_n, 1, ROUND_HALF_UP);',
      'lv_i = GREATEST(1, 2, 3, 4) + LOCATE(:lv_s, \'x\') + LOCATE(:lv_s, \'x\', 1, 2);',
      'lv_s = COALESCE(:lv_s, \'a\', \'b\');',
      'SELECT RANK() OVER (ORDER BY id) INTO lv_i FROM t;',
      'lv_s = TO_CHAR(:lv_stamp, \'yyyy.mm.dd\');',
    ]),
    []
  );
});

test('HANA-LINT-411: signatures that are not countable, and calls that are no function call', () => {
  assert.deepEqual(
    calls([
      "lv_s = TRIM(BOTH ' ' FROM :lv_s);",
      'lv_i = EXTRACT(YEAR FROM :lv_day);',
      'lv_i = CAST(:lv_n AS INTEGER);',
      'SELECT COUNT(DISTINCT a, b) INTO lv_i FROM t;',
      'SELECT COUNT(*) INTO lv_i FROM t;',
      // A table name, a declared type, a type after AS, a qualified name, a library member, a constructor.
      'INSERT INTO log (a, b, c) VALUES (1, 2, 3);',
      'BEGIN',
      '  DECLARE lv_c NCHAR(10, 2);',
      'END;',
      'lv_s = CAST(:lv_s AS NCHAR(10, 2));',
      'lv_i = app.length(1, 2);',
      'lv_i = lib:length(1, 2);',
      // An empty argument is left to the syntax check.
      'lv_n = ROUND(:lv_n, , 1, 2);',
    ]),
    []
  );
  // A routine of the file with the name of a built-in function.
  const own = ['CREATE FUNCTION length (a INT, b INT) RETURNS r INT AS BEGIN', '  r = :a + :b;', 'END;', 'DO BEGIN', '  DECLARE x INT = LENGTH(1, 2);', 'END;'].join('\n');
  assert.deepEqual(findings(own), []);
  // Outside a routine body, and in a routine with conditional compilation: not checked.
  assert.deepEqual(findings('SELECT LENGTH(a, b) FROM t;'), []);
  assert.deepEqual(findings(['DO BEGIN', '  DECLARE x INT;', '  ##IF debug', '  x = LENGTH(1, 2);', '  ##END IF', 'END;'].join('\n')), []);
});

test('HANA-LINT-411: an argument whose type converts to none of the accepted types', () => {
  assert.deepEqual(calls(['lv_stamp = ADD_NANO100(:lv_time, 10);']), [
    'lv_time: ADD_NANO100 takes TIMESTAMP as <time>, and this value is TIME: SAP HANA does not convert TIME to TIMESTAMP.',
  ]);
  assert.deepEqual(calls(["lv_i = DAYS_BETWEEN(TIME'10:00:00', :lv_stamp);"]), [
    "TIME'10:00:00': DAYS_BETWEEN takes TIMESTAMP as <date_1>, and this value is TIME: SAP HANA does not convert TIME to TIMESTAMP.",
  ]);
  // ALPHANUM does not convert to VARBINARY in SAP HANA Platform; SAP HANA Cloud has no ALPHANUM.
  assert.deepEqual(calls(['lv_s = BINTOSTR(:lv_alnum);'], { targetPlatforms: ['hdi'] }), [
    'lv_alnum: BINTOSTR takes VARBINARY as <varbinary_string>, and this value is ALPHANUM(10): SAP HANA does not convert ALPHANUM to VARBINARY.',
  ]);
  assert.equal(calls(['lv_s = BINTOSTR(:lv_alnum);']).length, 1);
  assert.deepEqual(calls(['lv_s = BINTOSTR(:lv_alnum);'], { targetPlatforms: ['cloud'] }), []);
  // Pairs that only a system answers.
  assert.deepEqual(calls(['lv_n = ABS(:lv_day);']), ['lv_day: ABS takes a numeric value as <num>, and this value is DATE: SAP HANA does not convert DATE to a numeric value.']);
  assert.deepEqual(calls(['lv_i = DAYS_BETWEEN(5, :lv_stamp);']), ['5: DAYS_BETWEEN takes TIMESTAMP as <date_1>, and this value is a number: SAP HANA converts a number to TIMESTAMP only with CAST or a conversion function.']);
  assert.deepEqual(calls(['lv_bin = BITNOT(:lv_bin);', 'SELECT CORR_SPEARMAN(:lv_day, :lv_s) INTO lv_n FROM DUMMY;']), []);
  // Accepted, convertible or not known: no finding.
  assert.deepEqual(
    calls([
      'lv_stamp = ADD_NANO100(:lv_day, 10) + ADD_NANO100(:lv_stamp, 1);',
      "lv_stamp = ADD_NANO100('2024-01-31 10:00:00', 1);",
      'lv_stamp = ADD_NANO100(NULL, 1);',
      'lv_stamp = TO_TIMESTAMP(:lv_time);',
      'lv_day = ADD_DAYS(:lv_time, 1);',
      'lv_i = BITAND(:lv_i, :lv_bin);',
      'lv_s = BINTOSTR(:lv_bin);',
      "lv_bin = HASH_MD5(:lv_bin, '00', :lv_bin, :lv_alnum);",
      'lv_i = DAYS_BETWEEN(col_a, :lv_stamp);',
    ]),
    []
  );
});

test('HANA-LINT-411: the syntax switch, rule settings, suppression and the conformance fixtures', () => {
  const text = ['DO BEGIN', '  DECLARE x INT = LENGTH(1, 2);', 'END;'].join('\n');
  assert.equal(findings(text)[0].severity, 'error');
  assert.deepEqual(findings(text, { syntax: false }), []);
  assert.deepEqual(findings(text, { rules: { [RULE]: 'off' } }), []);
  assert.deepEqual(findings(text, { rules: { [RULE]: 'warning' } }).map((d) => d.severity), ['warning']);
  assert.deepEqual(findings(text.replace('  DECLARE', `  -- hanasql-analyze-disable-next-line ${RULE}\n  DECLARE`)), []);

  const dir = path.join(ROOT, 'test', 'fixtures', 'conformance');
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql'))) {
    assert.deepEqual(findings(fs.readFileSync(path.join(dir, file), 'utf8')).map((d) => d.message), [], file);
  }
});
