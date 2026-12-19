/**
 * The SQL strings of XSJS code: which literals they join, their decoded text and the place of each character, and
 * hover and definition on their names (`docs/specs/diagnostics/xsjs-language-service.md` §9.5).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { entityTargetAt } from '../src/xsjs/entity-intellisense';
import { decodeStringArgument, encodeJsString, findSqlStrings, valueOffsetOf, type JsSqlString } from '../src/xsjs/sql-strings';

const strings = (code: string): { value: string; runs: boolean }[] => findSqlStrings(code).map(({ value, runs }) => ({ value, runs }));
const values = (code: string): string[] => findSqlStrings(code).map((s) => s.value);

/** Every character of `s` lies where the file has it, or is a `?` for an operand. */
function assertPlaces(code: string, s: JsSqlString): void {
  [...s.value].forEach((ch, i) => {
    const written = code.slice(s.starts[i], s.ends[i]);
    if (s.quotes[i] === '') assert.equal(ch, '?');
    else if (written.length === 1) assert.equal(written, ch);
    else assert.equal(written[0], '\\', written);
  });
}

test('SQL strings: both quote characters, escapes, line continuations', () => {
  assert.deepEqual(values(`a('SELECT "ID" FROM "T"'); b("SELECT \\"ID\\" FROM \\"T\\" WHERE N = 'x'");`), [
    'SELECT "ID" FROM "T"',
    `SELECT "ID" FROM "T" WHERE N = 'x'`,
  ]);
  assert.deepEqual(values(String.raw`a('It\'s \x41\u0042\u{43} \\ \n'); b('one \
two');`), ["It's ABC \\ \n", 'one two']);
  const code = String.raw`q("SELECT \"ID\" FROM \x54");`;
  const [s] = findSqlStrings(code);
  assert.equal(s.value, 'SELECT "ID" FROM T');
  assertPlaces(code, s);
  // the end quote of the last literal follows the value
  assert.equal(code[s.starts[s.value.length]], '"');
});

test('SQL strings: joined strings, operands, and the operators that end them', () => {
  const code = `q('SELECT * FROM ' + "T" + ' WHERE ID = ' + ids[0].id + ' AND N = ' + f(x, 'y') + (a || b) + 1 + 'Z' * 2);`;
  const [s, inner] = findSqlStrings(code);
  assert.equal(s.value, `SELECT * FROM T WHERE ID = ? AND N = ???Z`);
  assert.equal(s.runs, true);
  assertPlaces(code, s);
  // a call's string argument is read by itself
  assert.equal(inner.value, 'y');
  // an operand reads as `?`, which is in the file where the operand is
  assert.equal(code.slice(s.starts[s.value.indexOf('?')], s.ends[s.value.indexOf('?')]), 'ids[0].id');
  // another operator ends the string; `+=` and `++` are no joins
  assert.deepEqual(values(`a = 'A' - 'B'; s += 'C' + 'D'; t = 'E' + ++n;`), ['A', 'B', 'CD', 'E']);
  // a `+` before the first literal is not followed back
  assert.deepEqual(values(`x = prefix + ' FROM T';`), [' FROM T']);
});

test('SQL strings: template literals with and without substitutions', () => {
  assert.deepEqual(values('a(`SELECT * FROM "T"`);'), ['SELECT * FROM "T"']);
  // a string in a substitution is read on its own
  assert.deepEqual(values("a(`SELECT * FROM ${f('T')}`);"), ['SELECT * FROM ?', 'T']);
  const code = 'a(`SELECT * FROM "T" WHERE ID = ${id} AND N = ${`${n}`}\\`` + \'!\');';
  const [s] = findSqlStrings(code);
  assert.equal(s.value, 'SELECT * FROM "T" WHERE ID = ? AND N = ?`!');
  assertPlaces(code, s);
  assert.equal(code.slice(s.starts[s.value.indexOf('?')], s.ends[s.value.indexOf('?')]), 'id');
  // a template line break is part of the text
  assert.deepEqual(values('a(`SELECT *\nFROM T`);'), ['SELECT *\nFROM T']);
});

test('SQL strings: what is SQL in any case', () => {
  assert.deepEqual(strings(`c.prepareStatement('X'); c.executeQuery("X", 1); c.executeUpdate('X'); sql.execSingle('X'); c.prepareStatement(s + 'X');`), [
    { value: 'X', runs: true },
    { value: 'X', runs: true },
    { value: 'X', runs: true },
    { value: 'X', runs: true },
    { value: 'X', runs: true },
  ]);
  // a concatenation, and `+=`
  assert.deepEqual(strings(`a = 'X' + y; b += 'X'; c = y + 'X';`).map((s) => s.runs), [true, true, true]);
  // a string alone, another method, a second argument, a string that is only part of the argument
  assert.deepEqual(strings(`a = 'X'; log('X'); c.executeQuery(q, 'X'); c.executeQuery('X'.trim());`).map((s) => s.runs), [false, false, false, false]);
});

test('SQL strings: what is none', () => {
  // without an end quote, the strings of XSDS calls, comments, regular expressions, numbers
  assert.deepEqual(values(`a('SELECT * FROM T\n`), []);
  assert.deepEqual(values('a(`SELECT ${x}'), []);
  assert.deepEqual(values(`X.$importEntity("acme.shop", "Order"); X.$defineEntity('O', '"T"');`), []);
  assert.deepEqual(values(`X.$getEntity('acme.shop::T'); f({ $entity: 'acme.shop::T' + '1', $viaEntity: 'a::L', $viaTable: '"S"."T"' });`), []);
  assert.deepEqual(values(`// 'SELECT * FROM T'\n/* "x" */ var r = /'/; var n = 1.5;`), []);
});

test('SQL strings: the offset of a file position, and the escapes of an edit', () => {
  const code = `q('AB' + "C\\"D");`;
  const [s] = findSqlStrings(code);
  assert.equal(s.value, 'ABC"D');
  assert.equal(valueOffsetOf(s, code.indexOf('B')), 1);
  // right after a character, at the end quote of a literal
  assert.equal(valueOffsetOf(s, code.indexOf("'", 3)), 2);
  // between two literals
  assert.equal(valueOffsetOf(s, code.indexOf('+')), undefined);
  assert.equal(valueOffsetOf(s, code.indexOf('\\')), 3);
  assert.equal(encodeJsString(`it's "x" \\ \${a}`, "'"), `it\\'s "x" \\\\ \${a}`);
  assert.equal(encodeJsString(`it's "x"\n`, '"'), `it's \\"x\\"\\n`);
  assert.equal(encodeJsString('a`${b}\n', '`'), 'a\\`\\${b}\n');
  const argument = decodeStringArgument(`f('a\\'' + "b")`, [
    [3, 6],
    [11, 12],
  ]);
  assert.equal(argument.value, "a'b");
  assert.deepEqual(argument.quotes, ["'", "'", '"']);
});

// ---------------------------------------------------------------------------
// hover and definition (§9.5 rule 3)
// ---------------------------------------------------------------------------

const FILES: Record<string, string> = {
  'db/src/orders.hdbtable': 'COLUMN TABLE "acme.shop::ORDERS" ("ID" INTEGER, "NET" DECIMAL(15, 2))',
  'db/src/LOG.hdbtable': 'COLUMN TABLE LOG (ID INTEGER)',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) INDEX.set(path, extractSchemaContent({ text, languageId: 'hdbtable', file: path, root: '', path }));

/** The text without the cursor `|`, and the offset of the cursor. */
function cursor(code: string): [string, number] {
  const at = code.indexOf('|');
  return [code.slice(0, at) + code.slice(at + 1), at];
}
const target = (code: string) => entityTargetAt(...cursor(code), INDEX);

test('SQL strings: hover and definition on an object and a column', () => {
  const code = `c.executeQuery("SELECT \\"NET\\" FROM \\"acme.shop::OR|DERS\\" WHERE ID = ?", id);`;
  const object = target(code);
  assert.ok(object);
  const [text] = cursor(code);
  assert.equal(text.slice(object.start, object.end), '\\"acme.shop::ORDERS\\"');
  assert.match(object.markdown, /ORDERS/);
  assert.deepEqual(
    object.locations.map((l) => l.file),
    ['db/src/orders.hdbtable']
  );
  const column = target(code.replace('|', '').replace('\\"NET\\"', '\\"N|ET\\"'));
  assert.ok(column);
  assert.match(column.markdown, /NET/);
  assert.equal(column.locations[0].file, 'db/src/orders.hdbtable');
  // a template literal, and a joined fragment
  assert.match(target('var q = `SELECT * FROM L|OG WHERE ID = ${id}`;')?.markdown ?? '', /LOG/);
  assert.match(target(`sql += ' FROM L|OG';`)?.markdown ?? '', /LOG/);
  // a result column of the statement itself lies in this file
  const own = target(`c.executeQuery('SELECT ID AS KEY FROM LOG ORDER BY K|EY');`);
  assert.equal(own?.locations[0]?.file, undefined);
});

test('SQL strings: no hover outside SQL', () => {
  for (const code of [
    `log('LO|G');`,
    `var s = 'Nothing in the L|OG table';`,
    `c.executeQuery('SELECT * FROM ' + L|OG);`,
    `var L|OG = 1;`,
    `c.executeQuery('SELECT * FROM "acme.shop::CA|RTS"');`,
  ]) {
    assert.equal(target(code), undefined, code);
  }
});
