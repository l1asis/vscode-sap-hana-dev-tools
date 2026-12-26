/**
 * Hover cards of data types, keywords, annotations and system variables.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §2.10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getSqlCompletions, getSqlHover } from '../src/sql/intellisense-core';
import { SQL_FUNCTIONS, SQL_KEYWORD_ENTRIES, SQL_KEYWORDS_MAP } from '../src/sql/sql-catalog';
import { SQL_DATA_TYPES, TYPE_ALIASES } from '../src/analyzer/type-catalog';
import { type TargetPlatforms } from '../src/analyzer/target-platforms';

/** The card at `|` in `code`. */
const hover = (code: string, targetPlatforms?: TargetPlatforms): string => {
  const at = code.indexOf('|');
  return getSqlHover(code.replace('|', ''), at, { targetPlatforms })?.markdown ?? '';
};
const column = (type: string, targetPlatforms?: TargetPlatforms): string =>
  hover(`CREATE TABLE t (c ${type[0]}|${type.slice(1)})`, targetPlatforms);

test('catalog: every word with a card says what it does', () => {
  const functions = new Set(SQL_FUNCTIONS.map((f) => f.name));
  const silent = SQL_KEYWORD_ENTRIES.filter((k) => !k.description && !functions.has(k.name)).map((k) => k.name);
  assert.deepEqual(silent, []);
  // a word without a text of its own always shows the function card, never an empty keyword card
  for (const k of SQL_KEYWORD_ENTRIES.filter((e) => !e.description)) {
    const card = getSqlHover(`SELECT ${k.name} FROM DUMMY`, 8)?.markdown ?? '';
    assert.match(card, /->/, k.name);
  }
});

test('catalog: syntax lines have balanced brackets', () => {
  const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
  for (const k of SQL_KEYWORD_ENTRIES) {
    for (const line of k.syntax ?? (k.forms ?? []).map((f) => f.syntax)) {
      const open: string[] = [];
      for (const c of line.replace(/'[^']*'/g, '')) {
        if ('([{'.includes(c)) open.push(c);
        else if (pairs[c]) assert.equal(open.pop(), pairs[c], `${k.name}: ${line}`);
      }
      assert.deepEqual(open, [], `${k.name}: ${line}`);
    }
  }
});

test('catalog: a data type has the platforms of the type catalog', () => {
  for (const { name } of [...SQL_DATA_TYPES, ...TYPE_ALIASES]) {
    const keyword = SQL_KEYWORDS_MAP[name];
    if (!keyword) continue;
    const platforms = new Set([...SQL_DATA_TYPES, ...TYPE_ALIASES].filter((t) => t.name === name).flatMap((t) => t.platforms));
    assert.deepEqual([...keyword.platforms].sort(), [...platforms].sort(), name);
  }
});

test('hover: data types show their limits and synonyms', () => {
  assert.match(column('TINYINT'), /8-bit unsigned integer[\s\S]*\*\*Range:\*\* `0` to `255`/);
  assert.match(column('SMALLINT'), /`-32768` to `32767`/);
  assert.match(column('INTEGER'), /`-2147483648` to `2147483647`[\s\S]*\*\*Synonym:\*\* `INT`/);
  assert.match(column('BIGINT'), /`-9223372036854775808` to `9223372036854775807`/);
  const decimal = column('DECIMAL(10, 2)');
  assert.match(decimal, /^```hanasql-syntax\nDECIMAL\[\(<p>\[, <s>\]\)\]\n```/);
  assert.match(decimal, /\*\*Precision `<p>`:\*\* `1` to `38`/);
  assert.match(decimal, /\*\*Scale `<s>`:\*\* `0` to `<p>`, `0` when left out/);
  assert.match(decimal, /precision `1` to `34`, scale `-6111` to `6176`/);
  assert.match(column('SMALLDECIMAL'), /\*\*Precision:\*\* `1` to `16`; \*\*scale:\*\* `-369` to `368`/);
  assert.match(column('NVARCHAR(10)'), /\*\*Length:\*\* `1` to `5000`; `1` when left out in a definition; `5000` when left out in `CAST`/);
  assert.match(column('DATE'), /`0001-01-01` to `9999-12-31`/);
  assert.match(column('REAL_VECTOR(3)'), /\*\*Dimension `<n>`:\*\* `1` to `65000`/);
  assert.match(hover('DO BEGIN DECLARE a INTEGER A|RRAY; END;'), /\*\*Elements:\*\* at most `2147483646`/);
  // no limit in the catalog, none on the card
  assert.doesNotMatch(column('TIME'), /Range/);
  assert.doesNotMatch(column('BLOB'), /^- /m);
});

test('hover: a synonym shows the type it stands for', () => {
  assert.match(column('INT'), /\*\*Same as:\*\* `INTEGER`\n- \*\*Range:\*\* `-2147483648` to `2147483647`/);
  assert.match(column('LONGDATE'), /\*\*Same as:\*\* `TIMESTAMP`/);
  const float = column('FLOAT(10)');
  assert.match(float, /`FLOAT\(1\)` to `FLOAT\(24\)`: same as `REAL`/);
  assert.match(float, /`FLOAT`: same as `DOUBLE`/);
});

test('hover: data types follow the target platforms', () => {
  assert.match(column('VARCHAR(10)'), /\*\*On SAP HANA Cloud:\*\* same as `NVARCHAR`/);
  assert.doesNotMatch(column('VARCHAR(10)', ['xsc']), /On SAP HANA Cloud:/);
  assert.match(column('VARCHAR(10)', ['cloud']), /\*\*Same as:\*\* `NVARCHAR`/);
  assert.match(column('NVARCHAR(10)'), /`VARCHAR` \(SAP HANA Cloud\)/);
  assert.doesNotMatch(column('NVARCHAR(10)', ['xsc']), /Synonym/);
  assert.match(column('SECONDDATE'), /24:00:00`; on SAP HANA Cloud `0001-01-01 00:00:01` to `9999-12-31 23:59:59`/);
  assert.doesNotMatch(column('SECONDDATE', ['cloud']), /24:00:00/);
  assert.doesNotMatch(column('SECONDDATE', ['hdi']), /Cloud `/);
  // documented by the SAP HANA Cloud guide too
  assert.doesNotMatch(column('DAYDATE', ['cloud']), /Not documented/);
});

test('hover: CHAR before a parenthesis is the type after a name or AS, and the function in an expression', () => {
  const type = /SAP HANA data type/;
  const fn = /_String function_/;
  assert.match(column('CHAR(10)'), type);
  assert.match(hover('CREATE TABLE t ("C" C|HAR(10))'), type);
  assert.match(hover('CREATE TABLE t (type C|HAR(10))'), type);
  assert.match(hover('SELECT CAST(a AS C|HAR(10)) FROM t'), type);
  assert.match(hover('DO BEGIN DECLARE c CONSTANT N|CHAR(1) = 65; END;'), type);
  assert.match(hover('SELECT C|HAR(65) FROM DUMMY'), fn);
  assert.match(hover('SELECT a, C|HAR(65) FROM t'), fn);
  assert.match(hover('SELECT * FROM t WHERE a LIKE C|HAR(37)'), fn);
  assert.match(hover('SELECT CASE WHEN a = 1 THEN C|HAR(65) END FROM t'), fn);
  assert.match(hover('SELECT CONCAT(a, N|CHAR(65)) FROM t'), fn);
});

test('hover: keywords, annotations and system variables say what they do', () => {
  assert.match(hover('T|RUNCATE TABLE t'), /^```hanasql-syntax\nTRUNCATE TABLE <table>[\s\S]*cannot be rolled back[\s\S]*keyword/);
  assert.match(hover('DO BEGIN x = ::ROW|COUNT; END;'), /::ROWCOUNT[\s\S]*SAP HANA 2\.0 SPS 04[\s\S]*system variable/);
  assert.match(hover('DO BEGIN WH|ILE :i < 3 DO i = :i + 1; END WHILE; END;'), /WHILE <condition> DO <statements> END WHILE/);
  assert.match(hover("DO BEGIN @Analyzer|Suppress('SAP.UNUSED_VARIABLE_VALUE.CONSISTENCY') DECLARE a INT; END;"), /@AnalyzerSuppress\(/);
  // a word the guides only list says so instead of guessing
  assert.match(hover('SELECT * FROM a, LAT|ERAL (SELECT 1 FROM DUMMY)'), /document no syntax/);
});

test('completion: the documentation of a type or keyword is its card', () => {
  const item = (code: string, label: string) => getSqlCompletions(code, code.length).find((c) => c.label === label);
  assert.match(String(item('CREATE TABLE t (c BIGI', 'BIGINT')?.documentation), /\*\*Range:\*\*/);
  assert.match(String(item('TRUNC', 'TRUNCATE')?.documentation), /cannot be rolled back/);
});
