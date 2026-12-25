/**
 * Layout drill for the SQL formatter: the layout does not depend on the white space of the input (M1) nor on the block
 * around a statement (M2), and expressions generated into every slot keep the safety invariants F1–F6 (M3). The
 * layout invariants L1–L5 hold for the samples and the generated inputs. `npm run drill:layout` reports violations.
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md §5
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDocument } from '../src/formatter/dispatch';
import { formatterViolations, syntaxErrors } from './helpers/conformance';
import {
  DRILL_PROFILES,
  DRILL_SEED,
  EMBEDDINGS,
  EMBEDDING_PROFILES,
  EXPRESSIONS,
  FILLS,
  REFLOWS,
  SLOTS,
  drillSamples,
  drillSources,
  drillTokens,
  embed,
  embeddableStatements,
  expectedEmbedding,
  layoutViolations,
  layoutViolationsOf,
  outlineOf,
  randomFor,
  reflow,
  slotInputs,
} from './helpers/layout-drill';

const SOURCES = drillSources();

/**
 * Statements that a block does not shift as M2 expects, as `<source>@<line>`, with a reason. Remove an entry once it
 * passes.
 */
const KNOWN_GAPS: readonly string[] = [];

/** The first line that differs, with the input, for a failure that can be read without a run of its own. */
function difference(id: string, input: string, expected: string, actual: string): string {
  const a = expected.split('\n');
  const b = actual.split('\n');
  const line = a.findIndex((l, i) => l !== b[i]);
  const at = line < 0 ? a.length : line;
  return `${id} (seed ${DRILL_SEED}), line ${at + 1}: expected ${JSON.stringify(a[at])}, got ${JSON.stringify(b[at])}\n${input}\n`;
}

for (const profile of DRILL_PROFILES) {
  test(`layout drill M1 [${profile.name}]: other white space gives the same output`, () => {
    const failures: string[] = [];
    let changed = 0;
    for (const source of SOURCES) {
      const expected = formatDocument(source.languageId, source.text, profile.options);
      for (const mode of REFLOWS) {
        const id = `M1/${mode}/${source.id}`;
        const input = reflow(source.text, mode, randomFor(DRILL_SEED, id));
        if (input !== source.text) changed++;
        const actual = formatDocument(source.languageId, input, profile.options);
        if (actual !== expected) failures.push(difference(id, input, expected, actual));
      }
    }
    assert.ok(changed > SOURCES.length * 2, `only ${changed} inputs differ from their source`);
    assert.equal(failures.length, 0, `${failures.length} inputs\n${failures.slice(0, 5).join('\n')}`);
  });
}

for (const profile of EMBEDDING_PROFILES) {
  test(`layout drill M2 [${profile.name}]: a block shifts the layout of a statement by its level`, () => {
    const failures: string[] = [];
    const gaps = new Set<string>();
    let statements = 0;
    for (const source of SOURCES) {
      for (const statement of embeddableStatements(source)) {
        statements++;
        for (const e of EMBEDDINGS) {
          const input = embed(statement.text, e);
          const expected = expectedEmbedding(statement.text, e, profile.options);
          const actual = formatDocument('hanasql', input, profile.options);
          if (actual === expected) continue;
          if (KNOWN_GAPS.includes(statement.id)) gaps.add(statement.id);
          else failures.push(difference(`M2/${e.name}/${statement.id}`, input, expected, actual));
        }
      }
    }
    assert.ok(statements > 300, `only ${statements} statements`);
    assert.equal(failures.length, 0, `${failures.length} inputs\n${failures.slice(0, 5).join('\n')}`);
    assert.deepEqual(KNOWN_GAPS.filter((g) => !gaps.has(g)), [], 'known gaps that pass: remove them');
  });
}

for (const profile of DRILL_PROFILES) {
  test(`layout drill M3 [${profile.name}]: generated expressions keep F1–F6 in every slot`, () => {
    const failures = slotInputs().flatMap((input) =>
      formatterViolations(input.text, input.languageId, [profile]).map((v) => `${input.id} (seed ${DRILL_SEED}): ${v.kind}: ${v.detail}\n${input.text}\n`)
    );
    assert.equal(failures.length, 0, `${failures.length} violations\n${failures.slice(0, 5).join('\n')}`);
  });
}

// The fixture cases are checked in `conformance.test.ts`, where `@todo formatter` marks a known failure.
for (const profile of DRILL_PROFILES) {
  test(`layout invariants L1–L5 [${profile.name}]: hold for the samples and in every slot`, () => {
    const failures = [...drillSamples(), ...slotInputs()].flatMap((input) =>
      layoutViolationsOf(input, profile).map((v) => `${input.id} (seed ${DRILL_SEED}): ${v.invariant} line ${v.line}: ${v.detail}\n${input.text}\n`)
    );
    assert.equal(failures.length, 0, `${failures.length} violations\n${failures.slice(0, 5).join('\n')}`);
  });
}

test('layout drill M3: every expression reaches every slot once per fill, as valid SQL', () => {
  const inputs = slotInputs();
  assert.equal(inputs.length, Object.keys(SLOTS).length * EXPRESSIONS.length * FILLS.length);
  assert.equal(new Set(inputs.map((i) => i.id)).size, inputs.length);
  assert.deepEqual(inputs.flatMap((i) => syntaxErrors(i.text).map((d) => `${i.id}: ${d.message}\n${i.text}`)), []);
});

test('layout drill: the seed and the ID of an input decide it', () => {
  assert.deepEqual(slotInputs(7), slotInputs(7));
  assert.notDeepEqual(slotInputs(7).map((i) => i.text), slotInputs(8).map((i) => i.text));
  const [a, b, c] = [randomFor(1, 'x'), randomFor(1, 'x'), randomFor(1, 'y')];
  const first = a();
  assert.equal(first, b());
  assert.notEqual(first, c());
  assert.ok(first >= 0 && first < 1);
});

// ---------------------------------------------------------------------------
// The generators and the outline
// ---------------------------------------------------------------------------

test('layout drill: reflow keeps blank lines, comments and gaps without white space', () => {
  const text = "SELECT f(a),b\n  FROM t -- note\n WHERE x = 'p\n q';\n\n\n/* c */\nSELECT 1\nFROM dummy;\n";
  assert.equal(
    reflow(text, 'one-line', randomFor(1, 'x')),
    "SELECT f(a),b FROM t -- note\nWHERE x = 'p\n q';\n\n\n/* c */\nSELECT 1 FROM dummy;\n"
  );
  const random = reflow(text, 'random-1', randomFor(1, 'x'));
  assert.notEqual(random, text);
  assert.equal(random.replace(/\s+/g, ''), text.replace(/\s+/g, ''));
  assert.match(random, /f\(a\)[^]*-- note\n[^]*'p\n q';\n\n\n[ \t]*\/\* c \*\/\n/);
});

test('layout drill: regions that are copied as written are one token', () => {
  const kinds = (text: string): string[] => drillTokens(text).filter((t) => t.kind === 'verbatim').map((t) => t.text);
  assert.deepEqual(kinds('SELECT 1;\n-- hanasql-format off\nselect  2;\n-- hanasql-format on\nSELECT 3;'), [
    '-- hanasql-format off\nselect  2;\n-- hanasql-format on',
  ]);
  assert.deepEqual(kinds('SELECT 1;\n-- hanasql-format off\nselect  2;\n'), ['-- hanasql-format off\nselect  2;']);
  const r = "\n  x <- 'it' # don't\n  end\nEND; -- r";
  assert.deepEqual(kinds(`CREATE PROCEDURE p LANGUAGE RLANG AS BEGIN${r}\nSELECT 1;`), [r]);
  assert.deepEqual(kinds('DO LANGUAGE GRAPH BEGIN { END TRAVERSE; } END;'), [' { END TRAVERSE; } END;']);
  // Negative: a SQLScript body
  assert.deepEqual(kinds('CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN x = 1; END;'), []);
});

test('layout drill: the outline finds statements and blocks', () => {
  const shape = (text: string): string[] => {
    const { code, blocks, statements } = outlineOf(drillTokens(text));
    return [
      ...statements.map((s) => `${'  '.repeat(s.depth)}${code[s.first].text}..${code[s.last].text}`),
      ...blocks.map((b) => `${b.kind} ${b.parts.map((p) => code[p].text).join(' ')}${b.close < 0 ? ' open' : ''}`.trim()),
    ];
  };
  assert.deepEqual(shape('DO BEGIN IF a = CASE WHEN b THEN 1 ELSE 2 END THEN x = 1; ELSEIF c THEN y = 2; ELSE z = 3; END IF; END; SELECT 1'), [
    'DO..;', '  IF..;', '    X..;', '    Y..;', '    Z..;', 'SELECT..1',
    'begin', 'if ELSEIF ELSE', 'case-expression WHEN ELSE',
  ]);
  assert.deepEqual(shape('BEGIN WHILE a DO b = 1; END WHILE; FOR i IN 1..2 DO LOOP BREAK; END LOOP; END FOR; CASE a WHEN 1 THEN b = 1; ELSE c = 1; END CASE; END;'), [
    'BEGIN..;', '  WHILE..;', '    B..;', '  FOR..;', '    LOOP..;', '      BREAK..;', '  CASE..;', '    B..;', '    C..;',
    'begin', 'while', 'for', 'loop', 'case WHEN ELSE',
  ]);
  // a compound statement as the action of a handler, and after an annotation
  assert.deepEqual(shape("BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION IF a THEN b = 1; END IF; @X('y') IF a THEN b = 1; END IF; END;"), [
    'BEGIN..;', '  DECLARE..;', '    B..;', '  @..;', '    B..;', 'begin', 'if', 'if',
  ]);
  // Negative: words that open or close no block
  assert.deepEqual(shape('DROP TABLE t IF EXISTS; MERGE INTO t USING s ON a WHEN MATCHED THEN UPDATE SET a = 1; CREATE TABLE t (b DATE GENERATED ALWAYS AS ROW END);'), [
    'DROP..;', 'MERGE..;', 'CREATE..;',
  ]);
});

test('layout drill: routines and roots of HDI artifacts are not embedded', () => {
  const statements = (text: string): string[] => embeddableStatements({ id: 's', text, languageId: 'hanasql' }).map((s) => `${s.id} ${s.text}`);
  assert.deepEqual(statements('SELECT 1 FROM t;\nCREATE PROCEDURE p AS BEGIN\nx = 1; END;\nCREATE TABLE t (a INT)'), [
    's@1 SELECT 1 FROM t;', 's@3 x = 1;', 's@4 CREATE TABLE t (a INT);',
  ]);
  assert.deepEqual(statements('PROCEDURE "p" AS BEGIN END'), []);
  assert.deepEqual(statements('DO BEGIN END;'), []);
});

test('layout drill: the expected embedding keeps the inner lines of a literal and outdents a leading comma', () => {
  const [doBlock] = EMBEDDINGS;
  assert.equal(expectedEmbedding("SELECT 'a\n  b' FROM t;", doBlock, {}), "DO BEGIN\n    SELECT 'a\n  b'\n    FROM t;\nEND;\n");
  const cte = 'WITH a AS (SELECT 1 FROM t), b AS (SELECT 2 FROM t) SELECT 3 FROM a;';
  const expected = expectedEmbedding(cte, doBlock, { commaPosition: 'leading' });
  assert.match(expected, /\n    \)\n  , b AS \(\n/);
  assert.match(expectedEmbedding(cte, doBlock, { indentStyle: 'tabs', commaPosition: 'leading' }), /\n\t\)\n\t, b AS \(\n/);
});

// ---------------------------------------------------------------------------
// The checks of L1–L5 on written layouts
// ---------------------------------------------------------------------------

/** `<invariant>:<line>` of every violation. */
const violations = (text: string, options = {}): string[] => layoutViolations(text, options).map((v) => `${v.invariant}:${v.line}`);

test('layout invariants: a correct layout has no violation', () => {
  const text = `CREATE PROCEDURE p (
    IN a INT,
    IN b INT
)
AS
BEGIN
    lt = SELECT
            a,
            CASE
                WHEN a = 1 THEN 'x
no indent'
                ELSE 'y'
            END AS c
        FROM t
        INNER JOIN u
            ON t.id = u.id
            AND t.k = u.k
        WHERE a IN (
            SELECT b
            FROM u
        );
    IF EXISTS (
        SELECT 1
        FROM t
    ) THEN
        x = 1;
    ELSE
        CASE :a
            WHEN 1 THEN
                x = 2;
            ELSE
                x = 3;
        END CASE;
    END IF;
END;

WITH a AS (
    SELECT 1
    FROM t
),
b AS (
    SELECT 2
    FROM t
)
SELECT *
FROM a;
`;
  assert.deepEqual(violations(text), []);
  assert.deepEqual(violations(text.replace(/^(?: {4})+/gm, (pad) => '\t'.repeat(pad.length / 4)), { indentStyle: 'tabs' }), []);
  assert.deepEqual(violations('SELECT\n    a\n  , b\nFROM t;\n', { commaPosition: 'leading' }), []);
});

test('layout invariants L1: lines inside a parenthesis', () => {
  assert.deepEqual(violations("FROM d,\n    JSON_TABLE(d.doc,\n    '$.a' COLUMNS (id INT)) AS jt;"), ['L1:3']);
  assert.deepEqual(violations("FROM d,\n    JSON_TABLE(d.doc,\n        '$.a' COLUMNS (id INT)) AS jt;"), []);
  assert.deepEqual(violations('CREATE TABLE t (\n    a INT\n    );'), ['L1:3']);
  // an inner ")" belongs to the line of its own "("
  assert.deepEqual(violations('x = f(a, (\n    SELECT 1\n), b);'), []);
});

test('layout invariants: a join with a cardinality starts a clause, a CASE JOIN is relative to its join', () => {
  assert.deepEqual(violations('SELECT a\nFROM one\nMANY TO EXACT ONE JOIN many\n    ON a = b;'), []);
  assert.deepEqual(violations('SELECT a\nFROM t\nLEFT OUTER MANY TO ONE\nJOIN u\n    ON a = b;'), ['L2:4']);
  assert.deepEqual(violations('SELECT a\nFROM t\nMANY TO ONE JOIN u\nON a = b;'), ['L2:4']);
  const join = (type: string, pad: string, end: string): string =>
    `SELECT a\nFROM t\n${type}CASE JOIN\n${pad}WHEN a = 1 THEN RETURN b, c FROM u ON a = d\n${pad}ELSE RETURN (b, c) FROM v ON a = d\n${end}END x\nWHERE a = 1;`;
  for (const options of [{}, { caseLayout: 'inline' }] as const) {
    for (const type of ['', 'LEFT OUTER ', 'MANY TO ONE ', 'LEFT OUTER MANY TO ONE ']) {
      assert.deepEqual(violations(join(type, '    ', ''), options), []);
      assert.deepEqual(violations(join(type, '        ', '    '), options), ['L3:4', 'L3:5', 'L3:6']);
    }
  }
});

test('layout invariants L2: lines that continue a clause', () => {
  assert.deepEqual(violations('SELECT a\nFROM t\nORDER BY CASE\n    WHEN a = 1 THEN 1\n    ELSE 0\nEND DESC, b;'), ['L3:4', 'L3:5', 'L2:6', 'L3:6']);
  assert.deepEqual(violations('SELECT a\nFROM t\nORDER BY CASE\n        WHEN a = 1 THEN 1\n        ELSE 0\n    END DESC, b;'), []);
  // a clause of a subquery inside a CASE
  assert.deepEqual(violations('x = CASE\n    WHEN EXISTS (\n        SELECT 1\n        FROM t\n        WHERE a = 1\n        AND b = 2\n    ) THEN 1\nEND;'), ['L2:6']);
  assert.deepEqual(violations('SELECT a\nFROM t\nWHERE a = 1\nAND b = 2;'), ['L2:4']);
  assert.deepEqual(violations('SELECT a\nFROM t\nWHERE a = 1\n    AND b = 2;'), []);
  // a join of a subquery starts a clause, the functions LEFT and RIGHT do not
  assert.deepEqual(violations('SELECT a\nFROM t\nJOIN (\n    SELECT b\n    FROM u\n) s\n    ON a = b;'), []);
  assert.deepEqual(violations('SELECT a\nFROM t\nINNER JOIN u\n    ON a =\nLEFT(b, 1);'), ['L2:5']);
  // the block of an `SQL FUNCTION` ends its FROM clause, the clauses after its END are checked
  const block = (pad: string, and: string): string =>
    `${pad}SELECT a\n${pad}FROM SQL FUNCTION RETURNS TABLE (a INT)\n${pad}BEGIN\n${pad}    RETURN 1;\n${pad}END\n${pad}WHERE a = 1\n${pad}${and}AND b = 2`;
  assert.deepEqual(violations(`${block('', '    ')};`), []);
  assert.deepEqual(violations(`${block('', '')};`), ['L2:7']);
  assert.deepEqual(violations(`SELECT b\nFROM (\n${block('    ', '    ')}\n) x;`), []);
  assert.deepEqual(violations(`SELECT b\nFROM (\n${block('    ', '')}\n) x;`), ['L2:9']);
});

test('layout invariants L3: lines, parts and closers of a block', () => {
  assert.deepEqual(violations('BEGIN\n    IF a = 1 THEN\n    x = 1;\n        ELSE\n        x = 2;\nEND IF;\nEND;'), ['L3:3', 'L3:4', 'L3:6', 'L3:6']);
  assert.deepEqual(violations('x = CASE\n        WHEN a = 1 THEN 1\n    END;'), ['L3:2', 'L3:3']);
  // a CASE on the line of a clause or a block header is one level deeper, one that starts its line is not
  assert.deepEqual(violations('DO BEGIN\n    IF CASE\n        WHEN a = 1 THEN 1\n    END > 1 THEN\n        x = 1;\n    END IF;\nEND;'), ['L3:3', 'L3:4', 'L3:4']);
  assert.deepEqual(violations('DO BEGIN\n    IF CASE\n            WHEN a = 1 THEN 1\n        END > 1 THEN\n        x = 1;\n    END IF;\nEND;'), []);
  assert.deepEqual(violations('SELECT\n    CASE\n        WHEN a = 1 THEN 1\n    END,\n    b\nFROM t;'), []);
  assert.deepEqual(violations('SELECT\n    CASE\n            WHEN a = 1 THEN 1\n        END,\n    b\nFROM t;'), ['L3:3', 'L3:4']);
  // a wrapped WHEN of a CASE in the condition of an ELSEIF or of a statement WHEN
  const elseif = (pad: string): string =>
    `DO BEGIN\n    IF a = 1 THEN\n        n = 1;\n    ELSEIF n = CASE\n            WHEN a = b\n${pad}THEN 1\n        END THEN\n        n = 2;\n    END IF;\nEND;`;
  assert.deepEqual(violations(elseif(' '.repeat(16))), []);
  assert.deepEqual(violations(elseif(' '.repeat(8))), ['L3:6']);
  const when = (pad: string): string =>
    `DO BEGIN\n    CASE\n        WHEN n = CASE\n                WHEN a = b\n${pad}THEN 1\n            END THEN\n            n = 2;\n    END CASE;\nEND;`;
  assert.deepEqual(violations(when(' '.repeat(20))), []);
  assert.deepEqual(violations(when(' '.repeat(12))), ['L3:5']);
  // a statement is exactly one level deeper than its block, the one of a WHEN than the WHEN
  assert.deepEqual(violations('BEGIN\n        x = 1;\nEND;'), ['L3:2']);
  assert.deepEqual(violations('BEGIN\n    CASE a\n        WHEN 1 THEN\n        x = 1;\n    END CASE;\nEND;'), ['L3:4']);
  assert.deepEqual(violations('BEGIN\n    x = f(1,\n            2);\nEND;'), []);
  // the statements of an `SQL FUNCTION` inside a CASE expression belong to its own block
  const inCase = (pad: string): string =>
    `SELECT\n    CASE\n        WHEN EXISTS (\n            SELECT a\n            FROM SQL FUNCTION RETURNS TABLE (a INT)\n            BEGIN\n${pad}RETURN 1;\n            END\n        ) THEN 1\n    END,\n    b\nFROM t;`;
  assert.deepEqual(violations(inCase(' '.repeat(16))), []);
  assert.deepEqual(violations(inCase(' '.repeat(20))), ['L3:7']);
  // a CASE on the line of a clause of a hierarchy function
  const hierarchy = (pad: string): string =>
    `SELECT a\nFROM HIERARCHY_DESCENDANTS_AGGREGATE (\n    SOURCE h\n    MEASURES (SUM(CASE\n${pad}        WHEN a = 1 THEN 1\n${pad}    END) AS n)\n);`;
  assert.deepEqual(violations(hierarchy('    ')), []);
  assert.deepEqual(violations(hierarchy('')), ['L3:5', 'L3:6']);
  // `caseLayout: inline`: only wrapping places the lines of a CASE
  assert.deepEqual(violations('x = CASE\n        WHEN a = 1 THEN 1\n    END;', { caseLayout: 'inline' }), []);
});

test('layout invariants L4: long lines that can break', () => {
  const max = { maxLineLength: 20 };
  assert.deepEqual(violations('CALL p(first_value, second_value);', max), ['L4:1']);
  assert.deepEqual(violations('x = first_value + second_value;', max), ['L4:1']);
  assert.deepEqual(violations('CALL p(first_value, second_value);', { maxLineLength: 0 }), []);
  assert.deepEqual(violations('SELECT CASE\n        WHEN abcdef = 1 THEN 2\n    END\nFROM t;', max), ['L4:2']);
  assert.deepEqual(violations('x = CASE WHEN a = 1 THEN 2 END;', { ...max, caseLayout: 'inline' }), ['L4:1']);
  // the first WHEN of a CASE, the words of a statement
  assert.deepEqual(violations('abc = CASE WHEN abcdef = 1\n    THEN 2\n    END;', { ...max, caseLayout: 'inline' }), []);
  assert.deepEqual(violations('IF abcdefghijkl = 1 THEN', max), []);
  assert.deepEqual(violations('CASE\n    WHEN abcdefgh = 1 THEN\n        x = 1;\nEND CASE;', max), []);
  // one long token, a sign, the AND of BETWEEN, the arguments of a type, a trailing comment
  assert.deepEqual(violations("x = 'a literal that is long';", max), []);
  assert.deepEqual(violations('RETURN -a_name_that_is_long;', max), []);
  assert.deepEqual(violations('IF abcdef BETWEEN 100 AND 200 THEN', max), []);
  assert.deepEqual(violations('DECLARE amount DECIMAL(15, 2);', max), []);
  assert.deepEqual(violations('x = 1; -- a, b and a comment past the limit', max), []);
});

test('layout invariants L5: indents are multiples of the unit', () => {
  assert.deepEqual(violations('SELECT\n   a,\n    b\nFROM t;'), ['L5:2']);
  assert.deepEqual(violations('SELECT\n    a\nFROM t;', { indentStyle: 'tabs' }), ['L5:2']);
  assert.deepEqual(violations('-- hanasql-format off\n   select 1;\n-- hanasql-format on'), []);
});
