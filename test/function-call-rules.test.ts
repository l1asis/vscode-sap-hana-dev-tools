/**
 * `HANA-LINT-416` (`docs/specs/diagnostics/type-rules.md` §17): the arguments of calls of user-defined functions, a
 * table function in a `FROM` clause and a scalar function in an expression, against the parameters of a function of
 * the same file or of the workspace schema index, in routines, views and scripts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import type { AnalyzerOptions } from '../src/analyzer/types';

const RULE = 'HANA-LINT-416';
const ROOT = 'mem://ws';
const CALLER = `${ROOT}/src/caller`;

/** An index of `files`: path -> [language, text]. */
function indexOf(files: Record<string, [string, string]>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, [languageId, text]] of Object.entries(files)) {
    index.set(`${ROOT}/${p}`, extractSchemaContent({ text, languageId, file: `${ROOT}/${p}`, root: ROOT, path: p }));
  }
  return index;
}

const FILES: Record<string, [string, string]> = {
  'src/open_days.hdbfunction': [
    'hdbfunction',
    [
      'FUNCTION "app::open_days" (IN from_day DATE, IN n INTEGER, IN it_closed TABLE (day DATE) DEFAULT EMPTY)',
      'RETURNS TABLE (day DATE, open INTEGER) AS BEGIN',
      '  RETURN SELECT :from_day AS day, :n AS open FROM dummy;',
      'END',
    ].join('\n'),
  ],
  'src/rate.hdbfunction': ['hdbfunction', 'FUNCTION "app::rate" (IN amount DECIMAL(15, 2)) RETURNS r DECIMAL(15, 2) AS BEGIN\n  r = :amount * 2;\nEND'],
  'src/shift.hdbfunction': [
    'hdbfunction',
    "FUNCTION \"app::shift\" (IN day DATE, IN days INTEGER DEFAULT 1, IN unit NVARCHAR(10) DEFAULT 'DAY') RETURNS r DATE AS BEGIN\n  r = ADD_DAYS(:day, :days);\nEND",
  ],
  'src/count_rows.hdbfunction': ['hdbfunction', 'FUNCTION "app::count_rows" (IN it_rows TABLE (day DATE)) RETURNS n INTEGER AS BEGIN\n  n = RECORD_COUNT(:it_rows);\nEND'],
  'src/broken.hdbfunction': ['hdbfunction', 'FUNCTION "app::broken" (IN a INTEGER, IN b'],
  'src/load.hdbprocedure': ['hdbprocedure', 'PROCEDURE "app::load" (IN a INTEGER) AS BEGIN\nEND'],
  'src/visits.hdbtable': ['hdbtable', 'COLUMN TABLE "app::visits" (id INTEGER, seen_on DATE, seen_at TIME)'],
  'src/syn.hdbsynonym': [
    'hdbsynonym',
    JSON.stringify({
      'app::rate_alias': { target: { object: 'app::rate' } },
      'app::rate_remote': { target: { object: 'RATE', schema: 'OTHER', database: 'DB2' } },
    }),
  ],
  'src/util.hdblibrary': [
    'hdblibrary',
    'LIBRARY "app::util" LANGUAGE SQLSCRIPT AS BEGIN\n  PUBLIC FUNCTION twice (iv_n INTEGER) RETURNS rv INTEGER AS BEGIN\n    rv = :iv_n * 2;\n  END;\nEND',
  ],
  // Two functions of one name in two schemas, with different parameters.
  'db/setup.sql': [
    'hanasql',
    [
      'CREATE FUNCTION sales.f_tax (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
      'CREATE FUNCTION hr.f_tax (IN a INTEGER, IN b INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
    ].join('\n'),
  ],
};

const INDEX = indexOf(FILES);
const withIndex = (index = INDEX): Partial<AnalyzerOptions> => ({ schemaIndex: index, schemaIndexFile: CALLER });

function findings(text: string, languageId = 'hdbprocedure', options: Partial<AnalyzerOptions> = withIndex()): string[] {
  return analyzeDocument({ languageId, text, options })
    .filter((d) => d.ruleId === RULE)
    .sort((a, b) => a.start - b.start)
    .map((d) => `${text.slice(d.start, d.end)}: ${d.message}`);
}

/** A procedure of its own file, whose body is `body`. */
function caller(...body: string[]): string {
  return [
    'PROCEDURE "app::p_main" (IN iv_amount DECIMAL(15, 2), IN iv_time TIME, OUT ev_net DECIMAL(15, 2))',
    'LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS BEGIN',
    '  DECLARE lt_days TABLE (day DATE);',
    '  DECLARE la_days DATE ARRAY;',
    '  DECLARE lv_day DATE = CURRENT_DATE;',
    '  DECLARE lv_n INTEGER = 1;',
    ...body.map((line) => `  ${line}`),
    'END',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// §17.4, each row
// ---------------------------------------------------------------------------

test('HANA-LINT-416: each row, for a table function in FROM and a scalar function in an expression', () => {
  const text = caller(
    'ev_net = "app::rate"(:iv_amount, 2);',
    'lt_days = SELECT day FROM "app::open_days"(:lv_day);',
    'lt_days = SELECT day FROM "app::open_days"(n => 3);',
    'ev_net = "app::rate"(amt => :iv_amount, amount => 1);',
    'ev_net = "app::rate"(amount => :iv_amount, amount => 1);',
    'lt_days = SELECT day FROM "app::open_days"(:iv_time, 3);',
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, :lt_days);',
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, 3, :lv_n);',
    'lv_n = "app::count_rows"(:lv_day);',
    'lv_day = "app::shift"(:la_days);'
  );
  assert.deepEqual(findings(text), [
    '2: "app::rate" has 1 parameter, and this call passes 2 arguments.',
    `"app::open_days": "app::open_days" needs a value for 'n': the parameter has no default.`,
    `"app::open_days": "app::open_days" needs a value for 'from_day': the parameter has no default.`,
    `amt: "app::rate" has no parameter 'amt'.`,
    'amount => 1: "app::rate" has 1 parameter, and this call passes 2 arguments.',
    'amount => 1: "app::rate" has 1 parameter, and this call passes 2 arguments.',
    `amount: 'amount' is given twice in this call of "app::rate".`,
    "iv_time: Cannot pass a TIME value to parameter 'from_day' of \"app::open_days\", which is declared as DATE: SAP HANA does not convert TIME to DATE.",
    "lt_days: 'lt_days' is a table variable, and parameter 'n' of \"app::open_days\" takes a scalar value (INTEGER).",
    "lv_n: 'lv_n' is declared as INTEGER, and parameter 'it_closed' of \"app::open_days\" takes a table.",
    "lv_day: 'lv_day' is declared as DATE, and parameter 'it_rows' of \"app::count_rows\" takes a table.",
    "la_days: 'la_days' is an array, and parameter 'day' of \"app::shift\" takes a scalar value (DATE).",
  ]);
});

test('HANA-LINT-416: calls that fit', () => {
  const text = caller(
    'ev_net = "app::rate"(:iv_amount);',
    'ev_net = "app::rate"(2);',
    'ev_net = "app::rate"(amount => :iv_amount);',
    'lt_days = SELECT day FROM "app::open_days"(CURRENT_DATE, 3);',
    "lt_days = SELECT day FROM \"app::open_days\"(n => 3, from_day => '2024-01-31', it_closed => :lt_days);",
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, :lv_n, :lt_days) WHERE open > 0;',
    'lt_days = SELECT day FROM "app::open_days"(?, ?);',
    'lv_n = "app::count_rows"(:lt_days);',
    'SELECT "app::count_rows"(:lt_days) INTO lv_n FROM dummy;',
    'SELECT "app::shift"(lv_day) INTO lv_day FROM dummy;',
    'lv_day = "app::shift"(:lv_day) ;',
    'lv_day = "app::shift"(:lv_day, 2);',
    "lv_day = \"app::shift\"(unit => 'WEEK', day => :lv_day);"
  );
  assert.deepEqual(findings(text), []);
});

test('HANA-LINT-416: a table parameter takes a table, view or table variable name without :', () => {
  const text = caller(
    'lv_n = "app::count_rows"(lt_days);',
    'lv_n = "app::count_rows"("app::visits");',
    'lv_n = "app::count_rows"(app.days);',
    'lt_days = SELECT day FROM "app::open_days"(CURRENT_DATE, 3, closed_days);',
    'lt_days = SELECT day FROM "app::open_days"(it_closed => closed_days, from_day => CURRENT_DATE, n => 1);',
    // a table for a scalar parameter is still reported
    'ev_net = "app::rate"(:lt_days);'
  );
  assert.deepEqual(findings(text), [
    "lt_days: 'lt_days' is a table variable, and parameter 'amount' of \"app::rate\" takes a scalar value (DECIMAL(15, 2)).",
  ]);
});

test('HANA-LINT-416: positional and named arguments in one call: every row but row 2', () => {
  const text = caller(
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, n => :iv_time);',
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, m => 1);',
    'lt_days = SELECT day FROM "app::open_days"(:lv_day, 1, :lt_days, n => 1);'
  );
  assert.deepEqual(findings(text), [
    `iv_time: Cannot pass a TIME value to parameter 'n' of "app::open_days", which is declared as INTEGER: SAP HANA does not convert TIME to INTEGER.`,
    `m: "app::open_days" has no parameter 'm'.`,
    'n => 1: "app::open_days" has 3 parameters, and this call passes 4 arguments.',
  ]);
});

test('HANA-LINT-416: columns as arguments are typed from the index', () => {
  const text = caller(
    'SELECT "app::shift"(seen_at) INTO lv_day FROM "app::visits" WHERE id = 1;',
    'SELECT "app::shift"(v.seen_at, 1) INTO lv_day FROM "app::visits" AS v WHERE id = 1;',
    'SELECT "app::shift"(seen_on) INTO lv_day FROM "app::visits" WHERE id = 1;',
    // a column of a table the index does not hold
    'SELECT "app::shift"(seen_at) INTO lv_day FROM "app::elsewhere" WHERE id = 1;'
  );
  assert.deepEqual(findings(text), [
    "seen_at: Cannot pass a TIME value to parameter 'day' of \"app::shift\", which is declared as DATE: SAP HANA does not convert TIME to DATE.",
    "v.seen_at: Cannot pass a TIME value to parameter 'day' of \"app::shift\", which is declared as DATE: SAP HANA does not convert TIME to DATE.",
  ]);
});

// ---------------------------------------------------------------------------
// §17.2: where, and the called function
// ---------------------------------------------------------------------------

test('HANA-LINT-416: a view, a Classic view, a script and a DO block', () => {
  assert.deepEqual(findings('VIEW "app::v_days" AS SELECT day FROM "app::open_days"(CURRENT_DATE);', 'hdbview'), [
    `"app::open_days": "app::open_days" needs a value for 'n': the parameter has no default.`,
  ]);
  assert.deepEqual(findings('VIEW "app::v_days" AS SELECT day FROM "app::open_days"(CURRENT_DATE, 1);', 'hdbview'), []);
  const script = [
    'SELECT "app::rate"(1, 2) FROM dummy;',
    'CREATE VIEW v_open AS SELECT day FROM "app::open_days"(n => 1);',
    'INSERT INTO log_days SELECT day FROM "app::open_days"(CURRENT_DATE, 1) WHERE "app::shift"(day, 1, 2, 3) > CURRENT_DATE;',
    'DO BEGIN',
    '  DECLARE lv_n DECIMAL(15, 2) = "app::rate"();',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(script, 'hanasql'), [
    '2: "app::rate" has 1 parameter, and this call passes 2 arguments.',
    `"app::open_days": "app::open_days" needs a value for 'from_day': the parameter has no default.`,
    '3: "app::shift" has 3 parameters, and this call passes 4 arguments.',
    `"app::rate": "app::rate" needs a value for 'amount': the parameter has no default.`,
  ]);
  // A column of a view of the index, outside routines
  assert.deepEqual(findings('SELECT "app::shift"(seen_at) FROM "app::visits";', 'hanasql'), [
    "seen_at: Cannot pass a TIME value to parameter 'day' of \"app::shift\", which is declared as DATE: SAP HANA does not convert TIME to DATE.",
  ]);
});

test('HANA-LINT-416: outside routines, ? and a client named parameter are not checked, a placeholder keeps the call silent', () => {
  const script = [
    'SELECT * FROM "app::open_days"(?, ?);',
    'SELECT * FROM "app::open_days"(:d, :n);',
    'SELECT "app::rate"(:a) FROM dummy;',
    'SELECT * FROM "app::open_days"(&d);',
    'SELECT * FROM "app::open_days"(${d});',
  ].join('\n');
  assert.deepEqual(findings(script, 'hanasql'), []);
});

test('HANA-LINT-416: a script that creates, alters or drops the function keeps its top-level calls silent', () => {
  for (const ddl of [
    'CREATE FUNCTION "app::rate" (IN a INTEGER, IN b INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
    'DROP FUNCTION "app::rate";',
    "EXEC 'DROP FUNCTION \"app::rate\"';",
  ]) {
    assert.deepEqual(findings(`${ddl}\nSELECT "app::rate"(1, 2) FROM dummy;`, 'hanasql'), [], ddl);
  }
  // Negative: another name
  assert.equal(findings('DROP FUNCTION "app::other";\nSELECT "app::rate"(1, 2) FROM dummy;', 'hanasql').length, 1);
});

test('HANA-LINT-416: SET SCHEMA chooses among functions of one name', () => {
  // Before SET SCHEMA the name matches both, whose parameters differ.
  assert.deepEqual(findings('SELECT f_tax(1, 2, 3) FROM dummy;', 'hanasql'), []);
  assert.deepEqual(findings('SET SCHEMA sales;\nSELECT f_tax(1, 2) FROM dummy;', 'hanasql'), ['2: f_tax has 1 parameter, and this call passes 2 arguments.']);
  assert.deepEqual(findings('SET SCHEMA hr;\nSELECT f_tax(1) FROM dummy;', 'hanasql'), [`f_tax: f_tax needs a value for 'b': the parameter has no default.`]);
  assert.deepEqual(findings('SET SCHEMA other;\nSELECT f_tax(1, 2, 3) FROM dummy;', 'hanasql'), []);
  // A schema in the call
  assert.deepEqual(findings('SELECT sales.f_tax(1, 2) FROM dummy;', 'hanasql'), ['2: f_tax has 1 parameter, and this call passes 2 arguments.']);
});

/** The places of a routine where a scalar function is called, with `call` in each. */
const inRoutine = (call: string): string =>
  [
    'PROCEDURE p_use (OUT ev INTEGER) AS BEGIN',
    `  DECLARE lv_n INTEGER = ${call};`,
    `  ev = ${call};`,
    `  IF ${call} = 1 THEN ev = 1; END IF;`,
    `  WHILE ${call} > 1 DO ev = 2; END WHILE;`,
    `  SELECT ${call} INTO ev FROM dummy;`,
    `  lt = SELECT x.a FROM t_in AS x WHERE ${call} = x.a;`,
    'END',
  ].join('\n');

test('HANA-LINT-416: a call with a schema in a routine, of a function of the index', () => {
  const tooMany = '2: f_tax has 1 parameter, and this call passes 2 arguments.';
  for (const call of ['sales.f_tax(1, 2)', 'db.sales.f_tax(1, 2)']) assert.deepEqual(findings(inRoutine(call)), Array(6).fill(tooMany), call);
  assert.deepEqual(findings(inRoutine('"SALES"."F_TAX"(1, 2)')), Array(6).fill('2: "F_TAX" has 1 parameter, and this call passes 2 arguments.'));
  // The schema chooses the function; one that fits, one of a schema the index does not hold
  assert.deepEqual(findings(inRoutine('hr.f_tax(1)')), Array(6).fill("f_tax: f_tax needs a value for 'b': the parameter has no default."));
  for (const call of ['sales.f_tax(1)', 'hr.f_tax(1, 2)', 'other.f_tax(1, 2, 3)']) assert.deepEqual(findings(inRoutine(call)), [], call);
});

test('HANA-LINT-416: a call with a schema in a routine, of a function of the same file', () => {
  const script = (call: string): string =>
    `CREATE FUNCTION s.uf (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;\nCREATE ${inRoutine(call)};`;
  assert.deepEqual(findings(script('s.uf(1, 2)'), 'hanasql', {}), Array(6).fill('2: uf has 1 parameter, and this call passes 2 arguments.'));
  assert.deepEqual(findings(script('"S"."UF"(1, 2)'), 'hanasql', {}), Array(6).fill('2: "UF" has 1 parameter, and this call passes 2 arguments.'));
  for (const call of ['s.uf(1)', 'other.uf(1, 2)']) assert.deepEqual(findings(script(call), 'hanasql', {}), [], call);
});

test('HANA-LINT-416: methods, SYS functions, library members and column lists with a schema are silent', () => {
  // Functions of the same names, without the schema
  const one = (name: string): [string, string] => ['hdbfunction', `FUNCTION ${name} (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END`];
  const names = ['st_x', 'st_distance', 'search', 'abs', 'twice', 'days'];
  const index = indexOf({ ...FILES, ...Object.fromEntries(names.map((n) => [`src/${n}.hdbfunction`, one(n)])) });
  assert.equal(findings(caller(...names.map((n) => `lv_n = "${n.toUpperCase()}"(1, 2);`)), 'hdbprocedure', withIndex(index)).length, names.length);
  const text = caller(
    'SELECT t.shape.ST_X() INTO lv_n FROM places AS t;',
    'SELECT shape.ST_X() INTO lv_n FROM places;',
    "SELECT t.shape.ST_Distance(t.other, 'meter') INTO lv_n FROM places AS t WHERE t.shape.ST_X() > 1;",
    'lv_n = :lt_days.SEARCH(day, :lv_day);',
    'lv_n = SYS.ABS(1, 2);',
    'SELECT "SYS"."ABS"(1, 2) INTO lv_n FROM dummy;',
    'lv_n = app.util:twice(1, 2);',
    'INSERT INTO app.days (a, b) VALUES (1, 2);',
    'UPSERT app.days (a, b) VALUES (1, 2) WITH PRIMARY KEY;',
    'CREATE TABLE app.days (a INTEGER, b INTEGER);',
    'CREATE INDEX i_days ON app.days (a, b);'
  );
  assert.deepEqual(findings(text, 'hdbprocedure', withIndex(index)), []);
});

test('HANA-LINT-416: through synonyms; an unresolved synonym, a procedure and an incomplete parameter list are silent', () => {
  const text = caller(
    'ev_net = "app::rate_alias"(1, 2);',
    'ev_net = "app::rate_remote"(1, 2);',
    'ev_net = "app::load"(1, 2);',
    'ev_net = "app::broken"(1, 2, 3);',
    'ev_net = "app::nowhere"(1, 2);'
  );
  assert.deepEqual(findings(text), ['2: "app::rate_alias" has 1 parameter, and this call passes 2 arguments.']);
});

test('HANA-LINT-416: a function of the same file comes first, also without the index', () => {
  const script = [
    'CREATE FUNCTION f_net (IN a DECIMAL(15, 2), IN b DECIMAL(5, 2) DEFAULT 0.19) RETURNS r DECIMAL(15, 2) AS BEGIN r = :a * (1 + :b); END;',
    'CREATE FUNCTION f_days (IN from_day DATE) RETURNS TABLE (day DATE) AS BEGIN RETURN SELECT :from_day AS day FROM dummy; END;',
    'CREATE PROCEDURE p_use (IN iv_time TIME, OUT ev DECIMAL(15, 2)) AS BEGIN',
    '  ev = f_net(1, 2, 3);',
    '  ev = f_net(b => 1);',
    '  SELECT COUNT(*) INTO ev FROM f_days(:iv_time);',
    '  ev = f_net(1);',
    'END;',
  ].join('\n');
  const expected = [
    '3: f_net has 2 parameters, and this call passes 3 arguments.',
    `f_net: f_net needs a value for 'a': the parameter has no default.`,
    "iv_time: Cannot pass a TIME value to parameter 'from_day' of f_days, which is declared as DATE: SAP HANA does not convert TIME to DATE.",
  ];
  assert.deepEqual(findings(script, 'hanasql', {}), expected);
  // The file decides over the index: "app::rate" of the file takes two arguments.
  const own = [
    'CREATE FUNCTION "app::rate" (IN a INTEGER, IN b INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
    'CREATE PROCEDURE p_use (OUT ev INTEGER) AS BEGIN',
    '  ev = "app::rate"(1, 2);',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(own, 'hanasql'), []);
  // A procedure of the file with the name keeps the call silent.
  const proc = ['CREATE PROCEDURE "app::rate" (IN a INTEGER) AS BEGIN END;', 'CREATE PROCEDURE p_use (OUT ev INTEGER) AS BEGIN', '  ev = "app::rate"(1, 2, 3);', 'END;'].join('\n');
  assert.deepEqual(findings(proc, 'hanasql'), []);
  // Two functions of the file with the name
  const twice = [
    'CREATE FUNCTION f (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
    'CREATE FUNCTION f (IN a INTEGER, IN b INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;',
    'CREATE PROCEDURE p_use (OUT ev INTEGER) AS BEGIN',
    '  ev = f(1, 2, 3);',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(twice, 'hanasql', {}), []);
});

test('HANA-LINT-416: a virtual function without a parameter list has the parameters of the remote function', () => {
  const index = indexOf({
    ...FILES,
    'db/virtual.sql': [
      'hanasql',
      [
        'CREATE VIRTUAL FUNCTION v_remote AT "SRC"."DB"."SCHEMA"."TUDF";',
        "CREATE VIRTUAL FUNCTION v_listed (IN a INTEGER) RETURNS TABLE (c INTEGER) CONFIGURATION '{}' AT \"SRC\";",
      ].join('\n'),
    ],
  });
  assert.equal(index.objects().find((o) => o.name === 'V_REMOTE')?.parametersComplete, false);
  assert.deepEqual(findings('SELECT * FROM v_remote(p1 => 1, p2 => 2);\nSELECT * FROM v_remote(1, 2);', 'hanasql', withIndex(index)), []);
  assert.deepEqual(findings('SELECT * FROM v_listed(1, 2);', 'hanasql', withIndex(index)), ['2: v_listed has 1 parameter, and this call passes 2 arguments.']);
});

test('HANA-LINT-416: without the index, a function of another file is unknown', () => {
  const text = caller('ev_net = "app::rate"(:iv_amount, 2);', 'lt_days = SELECT day FROM "app::open_days"(:lv_day);');
  assert.deepEqual(findings(text, 'hdbprocedure', {}), []);
  assert.equal(findings(text).length, 2);
  assert.deepEqual(findings('VIEW "app::v_days" AS SELECT day FROM "app::open_days"(CURRENT_DATE);', 'hdbview', {}), []);
});

// ---------------------------------------------------------------------------
// Silent cases of §17.2 – §17.4
// ---------------------------------------------------------------------------

test('HANA-LINT-416: the table of CREATE TABLE IF NOT EXISTS, of CREATE INDEX and of STATISTICS statements is no call', () => {
  const days = (name: string): string => `CREATE FUNCTION ${name} (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END;`;
  // A function without a schema, and one in the schema of the qualified table names.
  for (const [ddl, tables] of [
    [days('days'), ['days', '"DAYS"', 's.days', '"S"."DAYS"']],
    [days('s.days'), ['days', '"DAYS"', 's.days', '"S"."DAYS"']],
  ] as const) {
    const options = withIndex(indexOf({ 'db/days.sql': ['hanasql', ddl] }));
    for (const table of tables) {
      const statements = [
        `CREATE TABLE IF NOT EXISTS ${table} (a INTEGER, b INTEGER);`,
        ...['i', 's.i', '"S"."I"', 'db.s.i', 'IF NOT EXISTS i', 'IF NOT EXISTS s.i'].map((index) => `CREATE INDEX ${index} ON ${table} (a, b);`),
        `CREATE UNIQUE INDEX s.i ON ${table} (a, b);`,
        ...['CREATE', 'ALTER', 'REFRESH', 'DROP'].map((verb) => `${verb} STATISTICS ON ${table} (a, b) TYPE HISTOGRAM;`),
        ...['st', 's.st', '"S"."ST"'].map((name) => `CREATE STATISTICS ${name} ON ${table} (a, b) TYPE HISTOGRAM;`),
      ];
      for (const statement of statements) {
        assert.deepEqual(findings(statement, 'hanasql', options), [], statement);
        assert.deepEqual(findings(`PROCEDURE p () AS BEGIN\n  ${statement}\nEND`, 'hdbprocedure', options), [], statement);
      }
    }
  }
});

test('HANA-LINT-416: a call after the ON of a join or after NOT EXISTS is checked', () => {
  const options = withIndex(indexOf({ 'src/uf.hdbfunction': ['hdbfunction', 'FUNCTION uf (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END'] }));
  const expected = ['2: uf has 1 parameter, and this call passes 2 arguments.'];
  for (const query of [
    'SELECT t.a FROM x JOIN t ON uf(1, 2) = t.a',
    'SELECT t.a FROM x JOIN s.t ON uf(1, 2) = t.a',
    'SELECT i.a FROM x JOIN s.t AS i ON uf(1, 2) = i.a',
    // STATISTICS as the name of a table
    'SELECT x.a FROM x JOIN statistics ON uf(1, 2) = x.a',
    'SELECT st.a FROM x JOIN statistics st ON uf(1, 2) = st.a',
    'SELECT a FROM x WHERE NOT EXISTS (SELECT 1 FROM y WHERE uf(1, 2) = y.a)',
  ]) {
    assert.deepEqual(findings(`${query};`, 'hanasql', options), expected, query);
    assert.deepEqual(findings(`PROCEDURE p () AS BEGIN\n  lt = ${query};\nEND`, 'hdbprocedure', options), expected, query);
  }
  const condition = 'PROCEDURE p () AS BEGIN\n  IF NOT EXISTS (SELECT 1 FROM y WHERE uf(1, 2) = y.a) THEN RETURN; END IF;\nEND';
  assert.deepEqual(findings(condition, 'hdbprocedure', options), expected);
});

test('HANA-LINT-416: names that are no call of a user-defined function', () => {
  const index = indexOf({ ...FILES, 'src/days.hdbfunction': ['hdbfunction', 'FUNCTION days (IN a INTEGER) RETURNS r INTEGER AS BEGIN r = :a; END'] });
  const script = [
    'CREATE TABLE days (a INTEGER, b INTEGER);',
    'CREATE VIEW days (a, b) AS SELECT 1, 2 FROM dummy;',
    'CREATE INDEX i_days ON days (a, b);',
    'INSERT INTO days (a, b) VALUES (1, 2);',
    'UPSERT days (a, b) VALUES (1, 2) WITH PRIMARY KEY;',
    'WITH days (a, b) AS (SELECT 1, 2 FROM dummy) SELECT a FROM days;',
    'CREATE TYPE days AS TABLE (a INTEGER, b INTEGER);',
    'SELECT ROUND(1.5, 0) FROM dummy;',
    'SELECT t.days(1, 2) FROM dummy AS t;',
  ].join('\n');
  // The script creates DAYS: its top-level calls stay silent anyway; a script that does not.
  assert.deepEqual(findings(script, 'hanasql', withIndex(index)), []);
  const clean = ['CREATE INDEX i_days ON days (a, b);', 'INSERT INTO days (a, b) VALUES (1, 2);', 'SELECT days(1, 2) FROM dummy;'].join('\n');
  assert.deepEqual(findings(clean, 'hanasql', withIndex(index)), ['2: days has 1 parameter, and this call passes 2 arguments.']);
  // In a routine, where a name the text changes does not keep a call silent.
  const body = [
    'PROCEDURE p_use (OUT ev INTEGER) AS BEGIN',
    '  INSERT INTO days (a, b) VALUES (1, 2);',
    '  UPSERT days (a, b) VALUES (1, 2) WITH PRIMARY KEY;',
    '  REPLACE days (a, b) VALUES (1, 2) WITH PRIMARY KEY;',
    '  lt = WITH days (a, b) AS (SELECT 1 AS a, 2 AS b FROM dummy) SELECT a FROM days;',
    '  SELECT t.days(1, 2) INTO ev FROM dummy AS t;',
    '  ev = days(1);',
    '  ev = days(1, 2);',
    'END',
  ].join('\n');
  assert.deepEqual(findings(body, 'hdbprocedure', withIndex(index)), ['2: days has 1 parameter, and this call passes 2 arguments.']);
});

test('HANA-LINT-416: library members, methods, empty arguments, libraries and conditional compilation are silent', () => {
  const text = caller(
    'USING "app::util" AS u;',
    'lv_n = u:twice(1, 2);',
    'lv_n = "app::util":twice(1, 2);',
    'lv_n = :lt_days.SEARCH(day, :lv_day);',
    'ev_net = "app::rate"(1, , 2);',
    'ev_net = "app::rate"(1, );'
  );
  assert.deepEqual(findings(text), []);
  const library = [
    'LIBRARY "app::lib" LANGUAGE SQLSCRIPT AS BEGIN',
    '  PUBLIC PROCEDURE p (OUT ev DECIMAL(15, 2)) AS BEGIN',
    '    ev = "app::rate"(1, 2);',
    '  END;',
    'END',
  ].join('\n');
  assert.deepEqual(findings(library, 'hdblibrary'), []);
  const conditional = caller('##IF $$debug$$', 'ev_net = "app::rate"(1, 2);', '##ENDIF');
  assert.deepEqual(findings(conditional), []);
});

test('HANA-LINT-416: a number for a BOOLEAN parameter and a BLOB for a string are taken', () => {
  const functions = ['CREATE FUNCTION f_flag (a BOOLEAN) RETURNS r INTEGER AS BEGIN', '  r = 1;', 'END;', 'CREATE FUNCTION f_text (a NVARCHAR(100)) RETURNS r INTEGER AS BEGIN', '  r = 1;', 'END;'];
  const text = (...statements: string[]): string => [...functions, 'DO BEGIN', '  DECLARE n INTEGER;', '  DECLARE b BLOB;', '  DECLARE d DATE;', ...statements, 'END;'].join('\n');
  assert.deepEqual(findings(text('n = f_flag(1);', 'n = f_flag(:n);', 'n = f_flag(TRUE);', 'n = f_text(:b);')), []);
  assert.deepEqual(findings(text('n = f_flag(:d);')), ["d: Cannot pass a DATE value to parameter 'a' of f_flag, which is declared as BOOLEAN: SAP HANA does not convert DATE to BOOLEAN."]);
});

test('HANA-LINT-416: a pair that only a system answers', () => {
  const text = caller('ev_net = "app::rate"(:lv_day);');
  assert.deepEqual(findings(text), ["lv_day: Cannot pass a DATE value to parameter 'amount' of \"app::rate\", which is declared as DECIMAL(15, 2): SAP HANA does not convert DATE to DECIMAL."]);
});

test('HANA-LINT-416: unknown kinds and types are silent', () => {
  const text = caller(
    'ev_net = "app::rate"(:undeclared);',
    'ev_net = "app::rate"((SELECT 1 FROM dummy));',
    'ev_net = "app::rate"(NULL);',
    "ev_net = \"app::rate\"('abc');"
  );
  assert.deepEqual(findings(text), []);
});
