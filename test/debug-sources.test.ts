/** The lines of files and definitions for the debugger (`docs/specs/connectivity/sqlscript-debugger.md` §3). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Definitions, isSameLine, linesOf, offsetOf, routineAt, routinesOf } from '../src/connectivity/debug-sources';
import { encodeText } from '../src/connectivity/sql-values';

const BODY = 'BEGIN\n  a = 1;\n  b = 2;\nEND';

test('finds the routines of a file with their first lines', () => {
  const text = `-- CREATE PROCEDURE no\nDROP PROCEDURE old;\nCREATE OR REPLACE\n  PROCEDURE "Dev"."a::b" AS ${BODY};\n/* x */ create function total(k INTEGER) RETURNS r INTEGER AS ${BODY};`;
  assert.deepEqual(routinesOf(text), [
    { kind: 'procedure', schema: 'Dev', name: 'a::b', line: 3 },
    { kind: 'function', schema: undefined, name: 'TOTAL', line: 8 },
  ]);
});

test('finds the routine of a file without CREATE', () => {
  assert.deepEqual(routinesOf(`-- note\nPROCEDURE "x::y" ( ) AS ${BODY}`), [{ kind: 'procedure', schema: undefined, name: 'x::y', line: 2 }]);
});

test('finds no routine where the word means something else', () => {
  for (const text of ['DROP PROCEDURE p;', "SELECT 'CREATE PROCEDURE p' FROM DUMMY;", 'GRANT EXECUTE ON PROCEDURE p TO u;', '']) assert.deepEqual(routinesOf(text), [], text);
});

test('finds a library without its members', () => {
  const library = 'LIBRARY "a::L" LANGUAGE SQLSCRIPT AS\nBEGIN\n  PUBLIC PROCEDURE m (OUT x INTEGER) AS BEGIN x = 1; END;\n  FUNCTION f () RETURNS r INTEGER AS BEGIN r = 1; END;\nEND';
  assert.deepEqual(routinesOf(library), [{ kind: 'library', schema: undefined, name: 'a::L', line: 1 }]);
  assert.deepEqual(routinesOf(`CREATE ${library};\nCREATE PROCEDURE p AS ${BODY};`).map(({ name, line }) => [name, line]), [['a::L', 1], ['P', 6]]);
  assert.deepEqual(routinesOf('DROP LIBRARY l;'), []);
});

test('gives a line to the routine that starts before it', () => {
  const routines = routinesOf(`\nPROCEDURE a AS ${BODY};\nCREATE PROCEDURE b AS ${BODY};`);
  assert.deepEqual([1, 2, 5, 6, 9].map((line) => routineAt(routines, line)?.name), ['A', 'A', 'A', 'B', 'B']);
  assert.equal(routineAt([], 1), undefined);
});

test('finds the offset where most lines fit', () => {
  const definition = linesOf(`CREATE PROCEDURE a AS ${BODY}`);
  assert.equal(offsetOf(linesOf(`-- one\r\n-- two\r\nPROCEDURE a AS ${BODY}`), definition), -2);
  assert.equal(offsetOf(definition, definition), 0);
  assert.equal(offsetOf(['other', ''], definition), undefined);
});

test('a semicolon at the end of a line makes no difference', () => {
  assert.ok(isSameLine('END;', '  END'));
  assert.ok(!isSameLine('a = 1;', 'a = 2;'));
  assert.ok(!isSameLine(undefined, ''));
  assert.equal(offsetOf(['', 'END ;'], ['END']), -1);
});

test('lines that repeat count less than the others, and a long definition takes no time', () => {
  const block = ['  IF :r > 1 THEN', '    r = :r + 1;', '  END IF;'];
  const definition = ['PROCEDURE p AS', 'BEGIN', ...Array.from({ length: 30_000 }, (_, i) => block[i % 3]), 'END'];
  // without the blocks at the start, the repeated lines fit best at another place
  const file = ['-- a', ...definition.slice(0, 2), ...definition.slice(32)];
  const before = performance.now();
  assert.equal(offsetOf(definition, definition), 0);
  assert.equal(offsetOf(file, definition), -1);
  assert.ok(performance.now() - before < 1000);
  // only repeated lines
  assert.equal(offsetOf(['', ...Array(25).fill('x')], Array(25).fill('x')), -1);
});

test('looks only at the lines of the routine', () => {
  const file = linesOf(`PROCEDURE a AS ${BODY};\nPROCEDURE b AS ${BODY}`);
  const definition = linesOf(`PROCEDURE b AS ${BODY}`);
  assert.equal(offsetOf(file, definition, 5, 8), -4);
});

const definitions = (rows: readonly (readonly [string, string | null])[], schemas: readonly string[] = ['ME', 'BOX']): { readonly reader: Definitions; readonly asked: () => number } => {
  let asked = 0;
  const reader = new Definitions({ query: async (sql) => (asked++, sql.includes('PROCEDURES') ? rows.map(([SCHEMA, DEFINITION]) => ({ SCHEMA, NAME: 'P', DEFINITION })) : []) }, schemas);
  return { reader, asked: () => asked };
};
const schemaOf = async (rows: readonly string[], schema?: string): Promise<string | undefined> => (await definitions(rows.map((s) => [s, 'x'])).reader.of({ kind: 'procedure', schema, name: 'P', line: 1 }))?.object.namespace;

test('chooses the object by the schema of the file, else by the connection', async () => {
  assert.equal(await schemaOf(['A', 'ME', 'BOX'], 'A'), 'A');
  assert.equal(await schemaOf(['A', 'ME', 'BOX']), 'ME');
  assert.equal(await schemaOf(['A', 'BOX']), 'BOX');
  assert.equal(await schemaOf(['A']), 'A');
  assert.equal(await schemaOf(['A', 'B']), undefined);
  assert.equal(await schemaOf(['A'], 'B'), undefined);
});

test('reads a definition with characters outside of the BMP as the driver gives them', async () => {
  const reader = new Definitions({ query: async () => [{ SCHEMA: 'ME', NAME: 'P', DEFINITION: encodeText('-- \u{1f600}') }] }, ['ME']);
  assert.deepEqual((await reader.of({ kind: 'procedure', name: 'P', line: 1 }))?.lines, ['-- \u{1f600}']);
});

test('knows an encrypted routine', async () => {
  const reader = new Definitions({ query: async () => [{ SCHEMA: 'ME', NAME: 'P', DEFINITION: 'CREATE PROCEDURE P', IS_ENCRYPTED: 'TRUE' }] }, ['ME']);
  assert.equal((await reader.of({ kind: 'procedure', name: 'P', line: 1 }))?.isEncrypted, true);
});

test('reads a definition once, and says when it may not be read', async () => {
  const { reader, asked } = definitions([['ME', null]]);
  const routine = { kind: 'procedure', name: 'P', line: 1 } as const;
  assert.deepEqual(await reader.of(routine), { object: { namespace: 'ME', name: 'P' }, lines: undefined });
  await reader.ofObject({ namespace: 'ME', name: 'P' });
  assert.equal(asked(), 1);
});
