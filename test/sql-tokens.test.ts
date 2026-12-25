/**
 * Semantic tokens for SQL and SQLScript: local symbols, names, split keywords and database objects
 * (src/sql/sql-tokens.ts), and their agreement with the TextMate grammar on VS Code's engine.
 * Spec: docs/specs/grammars/sql-sqlscript.md §3.4.5 – §3.4.7.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { UNLISTED_TYPES } from '../src/analyzer/keyword-sets';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS } from '../src/analyzer/target-platforms';
import { CLAUSE_PHRASES, PHRASES_BY_WORD, WORDS_SCOPED_EVERYWHERE } from '../src/sql/clause-phrases';
import { systemViewReader } from '../src/sql/object-intellisense';
import { R_TOKEN_TYPES } from '../src/sql/r-body-tokens';
import { indexResolver, SQL_OWN_TOKEN_TYPES, sqlNameStarts, sqlSemanticTokens, type ObjectResolver } from '../src/sql/sql-tokens';
import { loadFixtureCases, REPO_ROOT } from './helpers/conformance';
import { sampleLanguageId, walkSamples } from './helpers/samples';
import { tokenize } from './helpers/tm';

/** `type[.modifier...] text` of each token. */
function show(text: string, resolve?: ObjectResolver): string[] {
  const lines = text.split('\n');
  return sqlSemanticTokens(text, resolve).map(
    (t) => `${[t.type, ...t.modifiers].join('.')} ${lines[t.line].slice(t.character, t.character + t.length)}`
  );
}

const body = (statements: string, header = 'p ()'): string => `CREATE PROCEDURE ${header} AS\nBEGIN\n${statements}\nEND;`;
/** The tokens of `statements` in a procedure with the parameters `header`, those of the header left out. */
const inBody = (statements: string, resolve?: ObjectResolver): string[] => show(body(statements), resolve);

// ---------------------------------------------------------------------------
// Local symbols (§3.4.5)
// ---------------------------------------------------------------------------

test('sql tokens: a parameter at its declaration and at each reference', () => {
  assert.deepEqual(show(body('ov = :iv + 1;\nov = :"Mixed";', 'p (IN iv INT, OUT ov INT, "Mixed" INT)')), [
    'parameter.declaration iv',
    'parameter.declaration ov',
    'parameter.declaration "Mixed"',
    'parameter.modification ov',
    'parameter :iv',
    'parameter.modification ov',
    'parameter :"Mixed"',
  ]);
  // the return value of a scalar function is a parameter
  assert.deepEqual(show('CREATE FUNCTION f (a INT) RETURNS r INT AS\nBEGIN\nr = :a;\nEND;'), [
    'parameter.declaration a', 'parameter.declaration r', 'parameter.modification r', 'parameter :a',
  ]);
});

test('sql tokens: variables, constants and loop variables', () => {
  assert.deepEqual(inBody('DECLARE lv, lw INT;\nDECLARE lc CONSTANT INT = 1;\nFOR i IN 1..:lc DO lv = :i; END FOR;'), [
    'variable.declaration lv',
    'variable.declaration lw',
    'variable.declaration.readonly lc',
    'variable.declaration i',
    'variable.readonly :lc',
    'variable.modification lv',
    'variable :i',
  ]);
});

test('sql tokens: table variables, however they are declared', () => {
  assert.deepEqual(inBody('DECLARE la TABLE (a INT);\nDECLARE lb s.tt;\nDECLARE lc TABLE LIKE t;\nld = SELECT a FROM :la;\nCALL q (:ld, le);'), [
    'sqlTableVariable.declaration la',
    'sqlTableVariable.declaration lb',
    'sqlObject s.tt',
    'sqlTableVariable.declaration lc',
    'sqlObject t',
    'sqlTableVariable.declaration ld',
    'sqlTableVariable :la',
    'sqlRoutine q',
    'sqlTableVariable :ld',
    'sqlTableVariable.declaration le',
  ]);
  // the type of a column, a row and an array are no tables
  assert.deepEqual(inBody('DECLARE a LIKE t.c;\nDECLARE b ROW LIKE t;\nDECLARE c INT ARRAY;'), [
    'variable.declaration a', 'variable.declaration b', 'sqlObject t', 'variable.declaration c',
  ]);
});

test('sql tokens: a scalar type that is no keyword declares no table variable', () => {
  assert.deepEqual(inBody('DECLARE a STRING;\nDECLARE b BOOL;\nDECLARE c AUTO = 1;\nDECLARE d "STRING";'), [
    'variable.declaration a', 'variable.declaration b', 'variable.declaration c', 'sqlTableVariable.declaration d', 'sqlObject "STRING"',
  ]);
  // a table type named like a keyword
  assert.deepEqual(show('CREATE FUNCTION f (it key) RETURNS type LANGUAGE SQLSCRIPT AS BEGIN END;'), ['parameter.declaration it', 'sqlObject key', 'sqlObject type']);
});

test('sql tokens: cursors with their parameters, and conditions', () => {
  assert.deepEqual(inBody('DECLARE CURSOR cur (k INT) FOR SELECT a FROM t WHERE b = :k;\nOPEN cur(1);\nFOR r AS cur(2) DO END FOR;\nCLOSE cur;'), [
    'sqlCursor.declaration cur', 'parameter.declaration k', 'sqlObject t', 'parameter :k',
    'sqlCursor cur', 'variable.declaration r', 'sqlCursor cur', 'sqlCursor cur',
  ]);
  assert.deepEqual(inBody('DECLARE oops CONDITION FOR SQL_ERROR_CODE 10001;\nDECLARE EXIT HANDLER FOR oops SELECT 1 FROM dummy;\nSIGNAL oops;'), [
    'sqlCondition.declaration oops', 'sqlCondition oops', 'sqlObject dummy', 'sqlCondition oops',
  ]);
});

test('sql tokens: a name that may be a column, and a placeholder in a string, keep the colour of the grammar', () => {
  assert.deepEqual(inBody("DECLARE lv INT;\nSELECT lv FROM t;\nEXEC 'SELECT :lv FROM t' USING :lv;"), [
    'variable.declaration lv', 'sqlObject t', 'variable :lv',
  ]);
});

test('sql tokens: a symbol named like a keyword wins over the keyword and the column', () => {
  assert.deepEqual(show(body('type = :date;\nlt = SELECT type FROM t WHERE n = :type;', 'p (OUT type INT, IN date DATE)')), [
    'parameter.declaration type',
    'parameter.declaration date',
    'parameter.modification type',
    'parameter :date',
    'sqlTableVariable.declaration lt',
    'sqlName type',
    'sqlObject t',
    'parameter :type',
  ]);
});

// ---------------------------------------------------------------------------
// Names and keywords (§3.4.6)
// ---------------------------------------------------------------------------

test('sql tokens: names that the grammar scopes as keywords', () => {
  assert.deepEqual(show('SELECT type, n, t.date AS key FROM t ORDER BY enable;'), ['sqlName type', 'sqlName date', 'sqlName key', 'sqlObject t', 'sqlName enable']);
  assert.deepEqual(show('INSERT INTO t (comment, a) VALUES (1, 2);'), ['sqlObject t', 'sqlName comment']);
  // a name that the grammar leaves plain, and one it scopes as a definition
  assert.deepEqual(show('SELECT source, first FROM t;'), ['sqlObject t']);
  assert.deepEqual(show('CREATE TABLE type (a INT);'), []);
});

test('sql tokens: keywords keep the colour of the grammar', () => {
  for (const sql of [
    'ALTER AUDIT POLICY p ENABLE;',
    'CREATE TYPE tt AS TABLE (a INT PRIMARY KEY);',
    "INSERT INTO x VALUES (DATE '2020-01-01');",
    'COMMENT ON COLUMN a IS NULL;',
    'SELECT CAST(a AS DATE) AS b;',
    'SELECT a NULLS FIRST;',
    'CREATE TABLE t (a INT) WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a,\n  MANY TO ONE JOIN w AS y ON y.a = a, ONE TO MANY JOIN z ON z.a = a);',
  ]) {
    assert.deepEqual(show(sql).filter((t) => /^sql(?:Name|Keyword)/.test(t)), [], sql);
  }
});

test('sql tokens: the targets of an association list are its only objects', () => {
  assert.deepEqual(show('CREATE TABLE t (a INT) WITH ASSOCIATIONS (\n  MANY TO ONE JOIN u AS x ON x.a = a,\n  MANY TO ONE JOIN w AS y ON y.a = a\n);'), ['sqlObject u', 'sqlObject w']);
  assert.deepEqual(show('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (t.x, t.key AS type);'), ['sqlObject t', 'sqlName key', 'sqlName type']);
});

test('sql tokens: a clause phrase over a line break or a comment', () => {
  assert.deepEqual(show('SELECT a FROM t ORDER BY a NULLS\nLAST;'), ['sqlObject t', 'sqlKeyword NULLS', 'sqlKeyword LAST']);
  assert.deepEqual(show('SELECT a FROM t MANY TO\nONE JOIN u ON u.a = t.a;'), ['sqlObject t', 'sqlKeyword MANY', 'sqlKeyword ONE', 'sqlObject u']);
  assert.deepEqual(show('SELECT a FROM t ORDER BY a NULLS /* c */ LAST;'), ['sqlObject t', 'sqlKeyword NULLS', 'sqlKeyword LAST']);
  assert.deepEqual(show('SELECT a FROM t ORDER BY a NULLS -- c\n  LAST;'), ['sqlObject t', 'sqlKeyword NULLS', 'sqlKeyword LAST']);
  assert.deepEqual(
    show('DO BEGIN DECLARE CURSOR c WITHOUT\n  HOLD FOR SELECT hold FROM t; END;').filter((x) => /hold|without/i.test(x)),
    ['sqlKeyword WITHOUT', 'sqlKeyword HOLD']
  );
  // `ROW` is scoped everywhere, so only the other words miss their phrase
  assert.deepEqual(show('SELECT SUM(a) OVER (ORDER BY b ROWS\n  BETWEEN 2\n  PRECEDING AND CURRENT\n  ROW) FROM t;'), [
    'sqlKeyword ROWS', 'sqlKeyword PRECEDING', 'sqlKeyword CURRENT', 'sqlObject t',
  ]);
  // on one line the grammar sees the phrase
  assert.deepEqual(show('SELECT a FROM t ORDER BY a NULLS LAST;'), ['sqlObject t']);
  // a phrase never crosses `;`, and a column stays a column
  assert.deepEqual(show('ALTER TABLE a ADD nulls;\nlast;').filter((t) => t.startsWith('sqlKeyword')), []);
  assert.deepEqual(show('SELECT nulls,\nlast FROM t;'), ['sqlObject t']);
});

test('clause phrases: the generated expressions and their index', () => {
  assert.ok(CLAUSE_PHRASES.length > 150);
  for (const { match } of CLAUSE_PHRASES) assert.ok(match.flags.includes('i') && match.flags.includes('g') && match.flags.includes('d'), match.source);
  // optional parts of a word give both words; a word scoped everywhere is no key
  for (const word of ['BTREE', 'CPBTREE', 'SYNCHRONOUS', 'ASYNCHRONOUS', 'NULLS', 'LAST']) assert.ok(PHRASES_BY_WORD.has(word), word);
  for (const word of PHRASES_BY_WORD.keys()) assert.ok(!WORDS_SCOPED_EVERYWHERE.has(word), word);
  assert.ok(WORDS_SCOPED_EVERYWHERE.has('TYPE') && !WORDS_SCOPED_EVERYWHERE.has('SELECT'), 'reserved words are left out');
});

// ---------------------------------------------------------------------------
// Database objects (§3.4.7)
// ---------------------------------------------------------------------------

const FILES: Record<string, string> = {
  'orders.hdbtable': 'COLUMN TABLE orders (id INT PRIMARY KEY, status INT)',
  'open.hdbview': 'VIEW "app::open_orders" AS SELECT id FROM orders',
  'tt.hdbtabletype': 'TYPE tt_order AS TABLE (id INT, status INT)',
  'load.hdbprocedure': 'PROCEDURE p_load (IN iv INT) AS BEGIN END',
  'fn.hdbfunction': 'FUNCTION f_open (iv INT) RETURNS tt_order AS BEGIN RETURN SELECT id, status FROM orders; END',
  'lib.hdblibrary': 'LIBRARY lib_tools AS BEGIN PUBLIC PROCEDURE m () AS BEGIN END; END',
  'setup.sql': 'CREATE SEQUENCE order_no; CREATE SYNONYM sales FOR orders; CREATE SYNONYM far FOR other.thing; CREATE SYNONYM tables_syn FOR sys.tables;',
};
const INDEX = new SchemaIndex();
INDEX.useSystemViews(systemViewReader(ALL_PLATFORMS, 'all'));
for (const [file, text] of Object.entries(FILES)) {
  const languageId = file.endsWith('.sql') ? 'hanasql' : file.split('.').pop()!;
  INDEX.set(file, extractSchemaContent({ text, languageId, file, root: '', path: file }));
}
const RESOLVE = indexResolver(INDEX);

test('sql tokens: the kind of an object comes from the index, after synonyms', () => {
  assert.deepEqual(show('SELECT a FROM orders, "app::open_orders" JOIN f_open(1) ON 1 = 1 JOIN sales ON 1 = 1;', RESOLVE), [
    'sqlTable orders', 'sqlView "app::open_orders"', 'sqlFunction f_open', 'sqlTable sales',
  ]);
  assert.deepEqual(inBody('USING lib_tools AS l;\nDECLARE lt tt_order;\nCALL p_load (order_no.NEXTVAL);', RESOLVE), [
    'sqlLibrary lib_tools', 'sqlTableVariable.declaration lt', 'sqlTableType tt_order', 'sqlProcedure p_load', 'sqlSequence order_no',
  ]);
  assert.deepEqual(show('CREATE FUNCTION f (it tt_order, u TABLE LIKE orders) RETURNS\n  tt_order AS BEGIN END;', RESOLVE), [
    'parameter.declaration it', 'sqlTableType tt_order', 'parameter.declaration u', 'sqlTable orders', 'sqlTableType tt_order',
  ]);
});

test('sql tokens: a system view has the modifier defaultLibrary, also through a synonym', () => {
  assert.deepEqual(show('SELECT a FROM sys.tables, tables_syn, dummy;', RESOLVE), [
    'sqlView.defaultLibrary sys.tables', 'sqlView.defaultLibrary tables_syn', 'sqlView.defaultLibrary dummy',
  ]);
});

test('sql tokens: an object that the index does not resolve, or whose kind the position does not take', () => {
  const sql = 'SELECT a FROM nope, far, p_load JOIN g(1) ON 1 = 1; CALL q (); CALL orders ();';
  const expected = ['sqlObject nope', 'sqlObject far', 'sqlObject p_load', 'sqlRoutine g', 'sqlRoutine q', 'sqlRoutine orders'];
  assert.deepEqual(show(sql, RESOLVE), expected);
  // without an index every object is unresolved
  assert.deepEqual(show(sql), expected);
  assert.deepEqual(show('SELECT a FROM orders;'), ['sqlObject orders']);
  // the name of a WITH query hides the table
  assert.deepEqual(show('WITH orders AS (SELECT 1 AS a FROM dummy) SELECT a FROM orders;', RESOLVE), ['sqlView.defaultLibrary dummy', 'sqlObject orders']);
});

test('sql tokens: after CALL, the name of a built-in function is a procedure, that of a built-in procedure is none', () => {
  assert.deepEqual(show('CALL log (1); CALL upper (1); CALL SPARQL_EXECUTE (1, ?); CALL SYS.ESH_SEARCH (1, ?); SELECT log(2, 8) FROM dummy;'), [
    'sqlRoutine log', 'sqlRoutine upper', 'sqlObject dummy',
  ]);
});

test('sql tokens: object names that the grammar cannot reach', () => {
  // the line after the keyword, a list over lines, a name over lines, a comment in a name
  assert.deepEqual(show('SELECT a FROM\n  s.orders,\n  items;'), ['sqlObject s.orders', 'sqlObject items']);
  assert.deepEqual(show('SELECT a FROM s.\norders;'), ['sqlObject s.', 'sqlObject orders']);
  assert.deepEqual(show('SELECT a FROM s./* c */orders;'), ['sqlObject s', 'sqlObject orders']);
  assert.deepEqual(show('CREATE INDEX i ON orders (id);\nCREATE TRIGGER t AFTER INSERT ON orders FOR EACH ROW BEGIN END;', RESOLVE), ['sqlTable orders', 'sqlTable orders']);
});

test('sql tokens: built-in objects keep the scopes of the grammar', () => {
  for (const sql of [
    "CALL SPARQL_EXECUTE ('x', '', ?, ?);",
    "CALL SYS.ANALYZE_SQLSCRIPT_DEFINITION ('x', ?);",
    body('USING SQLSCRIPT_PRINT AS l;\nl:PRINT_LINE(1);'),
    "SELECT a FROM JSON_TABLE(j, '$' COLUMNS (a INT PATH '$.a'));",
  ]) {
    assert.deepEqual(show(sql, RESOLVE), [], sql);
  }
});

// ---------------------------------------------------------------------------
// Where no token may stand
// ---------------------------------------------------------------------------

test('sql tokens: none in comments, strings, and the bodies of R and GraphScript routines', () => {
  assert.deepEqual(show("-- SELECT type FROM t\n/* NULLS\nLAST */ SELECT 'SELECT type FROM t';"), []);
  assert.deepEqual(show('CREATE PROCEDURE p (IN t tt) LANGUAGE RLANG AS\nBEGIN\n  type <- t\n  from <- date\nEND;\nSELECT type;'), ['sqlName type']);
  assert.deepEqual(show('DO LANGUAGE GRAPH BEGIN\n  GRAPH g = GRAPH("S", "W");\n  INTEGER i = SOURCE(:e).date;\nEND;'), []);
});

test('sql tokens: positions with CRLF, and one token per line', () => {
  const sql = body('lv = 1;\nSELECT type INTO lv FROM\n  t ORDER BY a NULLS\n  LAST;', 'p (OUT lv INT)');
  const crlf = sql.replace(/\n/g, '\r\n');
  assert.deepEqual(sqlSemanticTokens(crlf), sqlSemanticTokens(sql));
});

/** The texts of the samples (those that are not valid too) and of the conformance fixtures. */
const TEXTS: readonly (readonly [string, string])[] = [
  ...walkSamples({ includeBroken: true })
    .filter((f) => /^(?:hanasql|hdb(?:procedure|function|tablefunction|scalarfunction|library|trigger|tabletype|migrationtable))$/.test(sampleLanguageId(f) ?? ''))
    .map((f) => [path.relative(REPO_ROOT, f), fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n')] as const),
  ...loadFixtureCases().map((c) => [`${c.file}:${c.line}`, c.text] as const),
];

test('sql tokens: sorted, on one line each and without overlaps, also while a statement is typed', () => {
  for (const [name, text] of TEXTS) {
    for (const end of [text.length, Math.floor(text.length / 2), Math.floor(text.length / 3)]) {
      const part = text.slice(0, end);
      const lines = part.split('\n');
      let last = { line: 0, end: 0 };
      for (const t of sqlSemanticTokens(part, RESOLVE)) {
        const where = `${name} ${t.line + 1}:${t.character}`;
        assert.ok(t.length > 0 && t.character + t.length <= lines[t.line].length, where);
        assert.ok(t.line > last.line || (t.line === last.line && t.character >= last.end), `${where} overlaps`);
        last = { line: t.line, end: t.character + t.length };
      }
    }
  }
});

// ---------------------------------------------------------------------------
// Agreement with the grammar (§3.4.5 Precedence)
// ---------------------------------------------------------------------------

/** What the grammar may say about the characters of a token type: nothing, or a scope that starts like one of these. */
const VARIABLE = ['variable.other', 'keyword', 'storage'];
const OBJECT = ['entity.name.type.object', 'entity.name.function.object', 'variable.other.quoted-identifier', 'support.variable.system', 'keyword', 'storage'];
const GRAMMAR: Readonly<Record<string, readonly string[]>> = {
  parameter: VARIABLE,
  variable: VARIABLE,
  sqlTableVariable: VARIABLE,
  sqlCursor: VARIABLE,
  sqlCondition: VARIABLE,
  sqlName: ['keyword', 'storage', 'constant.language', 'support.constant', 'support.variable.system', 'variable.language'],
  sqlKeyword: ['keyword.other'],
};

test('sql tokens: grammar and tokens agree wherever both apply', () => {
  let both = 0;
  for (const [name, text] of TEXTS) {
    const scopes: string[] = [];
    for (const t of tokenize('source.hanasql', text)) {
      const own = t.scopes.slice(1).filter((s) => !s.startsWith('meta.'));
      for (let i = 0; i < t.text.length; i++) scopes.push(own[own.length - 1] ?? '');
    }
    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
    for (const t of sqlSemanticTokens(text)) {
      const start = lineStarts[t.line] + t.character;
      for (let i = start; i < start + t.length; i++) {
        if (/\s/.test(text[i]) || !scopes[i]) continue;
        both++;
        const allowed = GRAMMAR[t.type] ?? OBJECT;
        assert.ok(allowed.some((s) => scopes[i].startsWith(s)), `${name} ${t.line + 1}: ${t.type} over ${scopes[i]} in ${JSON.stringify(text.slice(start, start + t.length))}`);
      }
    }
  }
  assert.ok(both > 5000, `${both} characters have both`);
});

test('sql tokens: every object that the grammar scopes has a token, and every name it scopes as a keyword too', () => {
  for (const [name, text] of TEXTS) {
    // the resolver does not read the header of an R or GraphScript routine, whose table types keep the grammar's scope
    if (/\bLANGUAGE\s+(?:R|RLANG|GRAPH)\b/i.test(text) || /^samples.broken/.test(name)) continue;
    const covered = new Set<number>();
    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
    for (const t of sqlSemanticTokens(text)) for (let i = 0; i < t.length; i++) covered.add(lineStarts[t.line] + t.character + i);
    const names = sqlNameStarts(text);
    let at = 0;
    for (const t of tokenize('source.hanasql', text)) {
      const object = t.scopes.some((s) => /^entity\.name\.(?:type|function)\.object/.test(s));
      const keyword = names.has(at) && t.scopes.some((s) => /^(?:keyword\.other|storage\.type)/.test(s));
      // `FROM <grantee>` on the line after `REVOKE`: the grammar takes the user for a table (§3.4.4 Limits)
      if (object && /\bREVOKE\b[^;]*$/i.test(text.slice(0, at))) covered.add(at);
      // `IN iv_day DATS`: a scalar type that is no keyword looks like a table type to the grammar
      if (object && UNLISTED_TYPES.has(t.text.toUpperCase())) covered.add(at);
      if (object || keyword) assert.ok(covered.has(at), `${name}: ${JSON.stringify(t.text)} at ${at}`);
      at += t.text.length;
    }
  }
});

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

test('sql tokens: package.json declares the own types and maps each to a scope of the grammar', () => {
  const { contributes } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: {
      semanticTokenTypes: Array<{ id: string; superType?: string; description: string }>;
      semanticTokenScopes: Array<{ language?: string; scopes: Record<string, string[]> }>;
    };
  };
  const own = new Set<string>(SQL_OWN_TOKEN_TYPES);
  const declared = contributes.semanticTokenTypes.filter((t) => own.has(t.id));
  assert.deepEqual(contributes.semanticTokenTypes.map((t) => t.id), [...R_TOKEN_TYPES, ...SQL_OWN_TOKEN_TYPES]);
  // a theme rule for `variable` covers the local symbols; the other types look like the grammar's scopes
  assert.deepEqual(declared.filter((t) => t.superType).map((t) => [t.id, t.superType]), [
    ['sqlTableVariable', 'variable'], ['sqlCursor', 'variable'], ['sqlCondition', 'variable'],
  ]);
  assert.equal(contributes.semanticTokenScopes.length, 1);
  const { language, scopes } = contributes.semanticTokenScopes[0];
  assert.equal(language, undefined);
  // the standard types belong to every language
  assert.deepEqual(Object.keys(scopes).sort(), contributes.semanticTokenTypes.map((t) => t.id).sort());
  const prefix: Record<string, string> = {
    sqlFunction: 'entity.name.function.object.', sqlProcedure: 'entity.name.function.object.', sqlRoutine: 'entity.name.function.object.',
    sqlKeyword: 'keyword.other.clause.', sqlName: 'meta.embedded.',
  };
  for (const t of declared) {
    const expected = prefix[t.id] ?? (t.superType ? 'variable.other.readwrite.' : 'entity.name.type.object.');
    assert.ok(scopes[t.id][0].startsWith(expected) && scopes[t.id].every((s) => s.endsWith('.hanasql')), `${t.id}: ${scopes[t.id].join(', ')}`);
  }
});

// ---------------------------------------------------------------------------
// SQL FUNCTION blocks (§3.4.6)
// ---------------------------------------------------------------------------

test('sql tokens: the alias of an SQL FUNCTION block is a name', () => {
  const block = 'SQL FUNCTION RETURNS TABLE (a INTEGER)\nBEGIN\nIF 1 = 1 THEN b = CASE WHEN 1 = 1 THEN 1 ELSE 2 END; END IF;\nFOR i IN 1..2 DO b = 1; END FOR;\nRETURN SELECT 1 AS a FROM :lt;\nEND';
  /** The names after the last `END` of `query`. */
  const names = (query: string): string[] => {
    const at = query.slice(0, query.lastIndexOf('END')).split('\n').length - 1;
    const lines = query.split('\n');
    return sqlSemanticTokens(query).filter((t) => t.line >= at && t.type === 'sqlName').map((t) => lines[t.line].slice(t.character, t.character + t.length));
  };
  for (const after of ['AS type', 'type']) {
    for (const [rest, more] of [[';', []], [' WHERE type.a > 0;', ['type']], [' ORDER BY type.a;', ['type']], [' JOIN u AS date ON date.a = 1;', ['date', 'date']]] as const) {
      assert.deepEqual(names(`SELECT a FROM ${block} ${after}${rest}`), ['type', ...more], `${after}${rest}`);
    }
  }
  assert.deepEqual(names(`SELECT a FROM (SELECT a FROM ${block} type) date;`), ['type', 'date']);
  // one block in another: both aliases
  const nested = `SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT a FROM ${block} type; END date;`;
  assert.deepEqual(show(nested).filter((t) => t.startsWith('sqlName')), ['sqlName type', 'sqlName date']);
  // a clause word is no alias
  for (const rest of ['WHERE a > 0;', 'ORDER BY a;', 'GROUP BY a;', 'UNION ALL SELECT 1 FROM dummy;', 'EXCEPT SELECT 1 FROM dummy;', 'FOR UPDATE;', 'LIMIT 1;', 'WITH HINT (NO_INLINE);', ';']) {
    assert.deepEqual(names(`SELECT a FROM ${block} ${rest}`), [], rest);
  }
});
