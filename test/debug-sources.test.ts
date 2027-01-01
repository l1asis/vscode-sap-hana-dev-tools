/** The lines of files and definitions for the debugger (`docs/specs/connectivity/sqlscript-debugger.md` §3). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Definitions, linesOf, offsetOf, routineAt, routinesOf } from '../src/connectivity/debug-sources';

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

test('reads a definition once, and says when it may not be read', async () => {
  const { reader, asked } = definitions([['ME', null]]);
  const routine = { kind: 'procedure', name: 'P', line: 1 } as const;
  assert.deepEqual(await reader.of(routine), { object: { namespace: 'ME', name: 'P' }, lines: undefined });
  await reader.ofObject({ namespace: 'ME', name: 'P' });
  assert.equal(asked(), 1);
});
