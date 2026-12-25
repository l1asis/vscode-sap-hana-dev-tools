import test from 'node:test';
import * as assert from 'node:assert';
import { format } from '../src/formatter/formatter';
import { tokenize } from '../src/formatter/tokenizer';
import { EditorOptions, PartialFormatterOptions } from '../src/formatter/options';
import { isKeyValueArtifact } from '../src/formatter/detect';
import { formatDocument, rangeKeepsForeignBodies } from '../src/formatter/dispatch';

const ED: EditorOptions = { tabSize: 4, insertSpaces: true, eol: '\n' };
const f = (sql: string, opts: PartialFormatterOptions = {}): string => format(sql, opts, ED);

test('basic SELECT layout, keyword case, one item per line', () => {
  assert.strictEqual(
    f('select a,b from t where x=1 and y=2 order by a'),
    ['SELECT', '    a,', '    b', 'FROM t', 'WHERE x = 1', '    AND y = 2', 'ORDER BY a', ''].join('\n')
  );
});

test('leading commas', () => {
  const out = f('select a,b,c from t', { commaPosition: 'leading' });
  assert.match(out, /^SELECT\n {4}a\n {2}, b\n {2}, c\nFROM t\n$/);
});

test('idempotent', () => {
  const once = f('create procedure p(in a int) as begin if :a=1 then select 1 from dummy; end if; end');
  assert.strictEqual(f(once), once);
});

test('keyword / function / type / identifier case', () => {
  const out = f('select Coalesce(a,1), cast(b as nvarchar(5)) from MyTab', {
    keywordCase: 'lower',
    functionCase: 'upper',
    dataTypeCase: 'lower',
    identifierCase: 'upper',
  });
  assert.match(out, /select/);
  assert.match(out, /COALESCE\(/);
  assert.match(out, /nvarchar\(5\)/);
  assert.match(out, /from MYTAB/);
});

test('strings and quoted identifiers are never modified', () => {
  const out = f(`select 'select  FROM''x', "Mixed Case" from t`, { keywordCase: 'lower', identifierCase: 'lower' });
  assert.ok(out.includes(`'select  FROM''x'`));
  assert.ok(out.includes('"Mixed Case"'));
});

test('the placeholders of a statement hint stay together', () => {
  const sql = 'ALTER SYSTEM ADD STATEMENT HINT(NO_USE_OLAP_PLAN) FOR\nSELECT a\nFROM t\nWHERE b = $$?$$\n    AND c IN ($$LIST$$);\n';
  assert.strictEqual(f(sql), sql);
});

test('HANA_CLOUD macro: each macro line keeps its own line', () => {
  assert.strictEqual(
    f('create table t (a int, b\n##ifdef HANA_CLOUD  \nnvarchar(10)\n  ##ELSE\ntext\n##endif\n, c int);'),
    ['CREATE TABLE t (', '    a INT,', '    b', '    ##ifdef HANA_CLOUD', '    NVARCHAR(10)', '    ##ELSE', '    TEXT', '    ##endif', '    ,', '    c INT', ');', ''].join('\n')
  );
  // a comma does not leave its branch, in either comma style
  const branch = 'create table t (a int\n##ifdef HANA_CLOUD\n, b int\n##endif\n);';
  const after = 'create table t (a int,\n##ifdef HANA_CLOUD\nb int,\n##endif\nc int);';
  for (const commaPosition of ['leading', 'trailing'] as const) {
    assert.match(f(branch, { commaPosition }), /INT\n +##ifdef HANA_CLOUD\n +,\s+b INT\n +##endif\n\);/);
    assert.match(f(after, { commaPosition }), /INT\s*,\n +##ifdef HANA_CLOUD\n +b INT\s*,\n +##endif\n +c INT\n\);/);
  }
});

test('operator spacing, unary minus and wildcards', () => {
  assert.match(f('select a+b, -1, count(*), t.* from t', { oneItemPerLine: [] }), /a \+ b, -1, COUNT\(\*\), t\.\*/);
  assert.match(f('select a+b from t', { spacesAroundOperators: false }), /a\+b/);
});

test('max line length wraps after commas', () => {
  const out = f('select fn(argument_number_one, argument_number_two, argument_number_three) from t', { maxLineLength: 50 });
  assert.ok(out.split('\n').every((l) => l.length <= 50));
});

test('wrapped lines are indented by the depth of the parentheses they break inside', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 30, oneItemPerLine: [] };
  // depth 0, 1, 2, and back
  const src = 'select first_value, f(second_value, g(third_value, fourth_value), fifth_value), sixth_value from t';
  const depths = (unit: string, pad = ''): string =>
    lines(
      'SELECT first_value,',
      `${pad}${unit}f(second_value,`,
      `${pad}${unit.repeat(2)}g(third_value,`,
      `${pad}${unit.repeat(3)}fourth_value),`,
      `${pad}${unit.repeat(2)}fifth_value),`,
      `${pad}${unit}sixth_value`,
      `${pad}FROM t`
    );
  assert.strictEqual(f(src, narrow), depths('    '));
  assert.strictEqual(f(src, { ...narrow, indentStyle: 'tabs' }), depths('\t'));
  // aligned lines keep their pad
  const aligned = { ...narrow, maxLineLength: 34, embeddedQueryLayout: 'aligned' } as const;
  assert.strictEqual(f(`lt = ${src};`, aligned), `lt = ${depths('    ', '     ').trimEnd()};\n`);
  // the outdent of a leading comma is not part of the level
  assert.strictEqual(
    f('select a, f(second_value, g(third_value, fourth_value)) from t', { maxLineLength: 30, commaPosition: 'leading' }),
    lines('SELECT', '    a', '  , f(second_value,', '            g(third_value,', '                fourth_value))', 'FROM t')
  );
  // deeper than the line that holds the parenthesis, also when that is a continuation line of the same depth
  assert.strictEqual(
    f("create view emp_names comment 'employee names' (emp, name) (in p_dept integer, in p_status integer) as select a from t", { maxLineLength: 40 }),
    lines(
      "CREATE VIEW emp_names COMMENT 'employee names' (emp,",
      '        name) (IN p_dept INTEGER,',
      '            IN p_status INTEGER) AS',
      'SELECT a',
      'FROM t'
    )
  );
  for (const opts of [narrow, { ...narrow, indentStyle: 'tabs' as const }, aligned]) {
    const once = f(`lt = ${src};`, opts);
    assert.strictEqual(f(once, opts), once);
  }
});

test('a long line breaks before the owner of a group instead of inside the group', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  const cases: [string, PartialFormatterOptions, string][] = [
    [
      "alter system alter configuration ('indexserver.ini', 'SYSTEM') set ('sql', 'plan_cache_size') = '4000000' with reconfigure;",
      {},
      lines("ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM')", "    SET ('sql', 'plan_cache_size') = '4000000' WITH RECONFIGURE;"),
    ],
    // the whole phrase of the owner moves
    ['alter table order_items add constraint pk primary key (order_id, item_no);', narrow, lines('ALTER TABLE order_items ADD CONSTRAINT pk', '    PRIMARY KEY (order_id, item_no);')],
    ['create index idx_orders on sales.orders (customer_id, item);', narrow, lines('CREATE INDEX idx_orders', '    ON sales.orders (customer_id, item);')],
    ['lv_flag = :some_long_value not in (first_value, second);', narrow, lines('lv_flag = :some_long_value', '    NOT IN (first_value, second);')],
    ['lv_total = sales.first_part.second_part(a, b);', narrow, lines('lv_total =', '    sales.first_part.second_part(a, b);')],
    ['lv_is_inside = lv_shape.st_buffer(1).st_within(a, b);', { maxLineLength: 45 }, lines('lv_is_inside =', '    lv_shape.st_buffer(1).st_within(a, b);')],
    // `,`, `AND` / `OR` and operators at the same depth come first, also further left
    ['lv_total = first_value || second_value || f(a, b);', narrow, lines('lv_total = first_value || second_value', '    || f(a, b);')],
    // Negative: the group is too long for one line, or goes on in other lines
    ['lv = coalesce(first_choice, second_choice, last_choice);', narrow, lines('lv = COALESCE(first_choice,', '        second_choice, last_choice);')],
    [
      'create local temporary column table #parameters (name varchar(100), int_value integer);',
      narrow,
      lines('CREATE LOCAL TEMPORARY COLUMN TABLE #parameters (', '    name VARCHAR(100),', '    int_value INTEGER', ');'),
    ],
    // Negative: a string, a `)` and an operator own nothing, so the group is split
    ["create view emp_names comment 'names' (emp, name) as select a from t;", narrow, lines("CREATE VIEW emp_names COMMENT 'names' (emp,", '        name) AS', 'SELECT a', 'FROM t;')],
    // Negative: never between a comment and the owner
    ['lv_total_value = /* note */ coalesce(first_one, second);', narrow, lines('lv_total_value = /* note */ COALESCE(first_one,', '        second);')],
  ];
  for (const [src, options, expected] of cases) {
    const once = f(src, options);
    assert.strictEqual(once, expected);
    assert.strictEqual(f(once, options), once);
  }
});

test('a long line of a CASE expression breaks before THEN', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  const branches = (...inner: string[]): string => lines('SELECT', '    CASE', ...inner, '    END AS c,', '    b', 'FROM t;');
  const cases: [string, PartialFormatterOptions, string][] = [
    [
      "select case when amount >= 100 and region not in ('EU', 'US') then 'large' when is_overdue_since_last_month = 1 then 'overdue_order' end as c, b from t;",
      narrow,
      branches(
        '        WHEN amount >= 100',
        '            AND region',
        "            NOT IN ('EU', 'US')",
        "            THEN 'large'",
        '        WHEN is_overdue_since_last_month = 1',
        "            THEN 'overdue_order'"
      ),
    ],
    // before AND / OR, operators and the owner of a group
    [
      "select case when amount >= 100 and region in ('EU', 'US') then 'large' end as c, b from t;",
      narrow,
      branches('        WHEN amount >= 100', "            AND region IN ('EU', 'US')", "            THEN 'large'"),
    ],
    ['select case when a = 1 and bb = 2 then ccccc || ddddd end as c, b from t;', narrow, branches('        WHEN a = 1 AND bb = 2', '            THEN ccccc || ddddd')],
    // the value is broken when it does not fit on the line of THEN
    [
      'select case when a = 1 then coalesce(first_choice, second_choice) end as c, b from t;',
      narrow,
      branches('        WHEN a = 1', '            THEN COALESCE(first_choice,', '                second_choice)'),
    ],
    // WHEN stays with the call after it
    ['select case when is_number(height_in_cms_1) = 0 then null end as c, b from t;', narrow, branches('        WHEN is_number(height_in_cms_1) = 0', '            THEN NULL')],
    // a CASE after THEN is placed from the line of THEN
    [
      'select case when is_overdue_since_last_month = 1 then case when b = 1 then 2 end end as c, b from t;',
      narrow,
      branches('        WHEN is_overdue_since_last_month = 1', '            THEN CASE', '                WHEN b = 1 THEN 2', '            END'),
    ],
    // Negative: the line fits, there is no limit, a comment stands before THEN
    ["select case when amount >= 1 then 'large' end as c, b from t;", narrow, branches("        WHEN amount >= 1 THEN 'large'")],
    [
      "select case when is_overdue_since_last_month = 1 then 'overdue_order' end as c, b from t;",
      { maxLineLength: 0 },
      branches("        WHEN is_overdue_since_last_month = 1 THEN 'overdue_order'"),
    ],
    [
      "select case when is_overdue_since_last_month = 1 /* late */ then 'overdue_order' end as c, b from t;",
      narrow,
      branches("        WHEN is_overdue_since_last_month = 1 /* late */ THEN 'overdue_order'"),
    ],
    // Negative: the THEN of IF, ELSEIF, a statement CASE and a MERGE
    [
      'begin if is_overdue_since_last_month_x = 1 then x = 1; elseif is_overdue_since_last_month = 1 then x = 2; end if; end',
      narrow,
      lines('BEGIN', '    IF is_overdue_since_last_month_x = 1 THEN', '        x = 1;', '    ELSEIF is_overdue_since_last_month = 1 THEN', '        x = 2;', '    END IF;', 'END'),
    ],
    [
      'begin case when is_overdue_since_last_month = 1 then x = 1; else x = 2; end case; end',
      narrow,
      lines('BEGIN', '    CASE', '        WHEN is_overdue_since_last_month = 1 THEN', '            x = 1;', '        ELSE', '            x = 2;', '    END CASE;', 'END'),
    ],
    [
      'merge into t using s on t.id = s.id when matched and s.is_deleted_since_month = 1 then delete;',
      narrow,
      lines('MERGE INTO t', 'USING s', 'ON t.id = s.id', 'WHEN MATCHED', '    AND s.is_deleted_since_month = 1 THEN DELETE;'),
    ],
  ];
  for (const [src, options, expected] of cases) {
    const once = f(src, options);
    assert.strictEqual(once, expected);
    assert.strictEqual(f(once, options), once);
  }
});

test('caseLayout: inline breaks a long CASE before WHEN, ELSE, THEN and END', () => {
  const inline: PartialFormatterOptions = { maxLineLength: 40, caseLayout: 'inline' };
  const cases: [string, string[]][] = [
    ["case when a = 1 then 'first' when b = 2 then 'second' else 'other' end", ["    CASE WHEN a = 1 THEN 'first'", "        WHEN b = 2 THEN 'second'", "        ELSE 'other' END AS result,"]],
    [
      "case region when 'EU' then 'Europe' when 'US' then 'America' else 'elsewhere in the world' end",
      ["    CASE region WHEN 'EU' THEN 'Europe'", "        WHEN 'US' THEN 'America'", "        ELSE 'elsewhere in the world'", '        END AS result,'],
    ],
    // the first WHEN stays with CASE
    ["case when is_overdue_last_month = 1 then 'late' end", ['    CASE WHEN is_overdue_last_month = 1', "        THEN 'late' END AS result,"]],
    // around the CASE before inside it
    ["prefix_text || case when a = 1 then 'x' else 'y' end", ['    prefix_text', "        || CASE WHEN a = 1 THEN 'x'", "        ELSE 'y' END AS result,"]],
    // Negative: it fits
    ['case a when 1 then 2 end', ['    CASE a WHEN 1 THEN 2 END AS result,']],
  ];
  for (const [expression, expected] of cases) {
    const once = f(`select ${expression} as result, b from t;`, inline);
    assert.strictEqual(once, lines('SELECT', ...expected, '    b', 'FROM t;'));
    assert.strictEqual(f(once, inline), once);
  }
});

test('the arguments of a type stay together', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  assert.strictEqual(f('begin declare lv_exchange_rate decimal(15, 2) default 1; end', narrow), lines('BEGIN', '    DECLARE lv_exchange_rate', '        DECIMAL(15, 2) DEFAULT 1;', 'END'));
  // nothing but the type could be split
  assert.strictEqual(f('begin declare a decimal(15, 2) default 12345678901234567890; end', narrow), lines('BEGIN', '    DECLARE a DECIMAL(15, 2) DEFAULT 12345678901234567890;', 'END'));
  // Negative: a type that is longer than a line, and a constructor
  assert.match(f('begin declare lv decimal(15, 2); end', { maxLineLength: 12 }), /DECIMAL\(15,\n +2\);/);
  assert.match(f('lv_shape = new st_point(100000000000000, 200000000000000);', { maxLineLength: 40 }), /\(100000000000000,\n/);
});

test('a list with one item is broken when its line is too long', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  const src = 'create function top_customers (p_min decimal(15, 2)) returns table (id int) as begin return select id from t; end;';
  const out = f(src, narrow);
  assert.ok(out.startsWith(lines('CREATE FUNCTION top_customers (', '    p_min DECIMAL(15, 2)', ')', 'RETURNS TABLE (id INT)', 'AS')));
  assert.strictEqual(f(out, narrow), out);
  assert.strictEqual(f(src, { ...narrow, indentStyle: 'tabs' }).split('\n')[1], '\tp_min DECIMAL(15, 2)');
  // the rest of the line follows the `)`, and is wrapped from there
  assert.strictEqual(
    f('create column table orders (id int) partition by hash (id) partitions 4;', narrow),
    lines('CREATE COLUMN TABLE orders (', '    id INT', ') PARTITION BY hash (id) partitions 4;')
  );
  // an inner list only when its own line is too long
  assert.strictEqual(
    f('create procedure load_orders (in it_orders table (order_id bigint));', narrow),
    lines('CREATE PROCEDURE load_orders (', '    IN it_orders TABLE (order_id BIGINT)', ');')
  );
  // Negative: the line fits, there is no item, no limit, the context is not in the option, or the list starts with a comment
  assert.match(f(src), /^CREATE FUNCTION top_customers \(p_min DECIMAL\(15, 2\)\)\n/);
  assert.match(f('create procedure a_procedure_with_a_long_name ();', narrow), /_name \(\);/);
  assert.match(f(src, { maxLineLength: 0 }), /^CREATE FUNCTION top_customers \(p_min/);
  assert.match(f(src, { ...narrow, oneItemPerLine: [] }), /^CREATE FUNCTION\n    top_customers \(p_min DECIMAL\(15, 2\)\)\n/);
  const comment = f('create function top_customers (/* lowest */ p_min decimal(15, 2)) returns int as begin end;', narrow);
  assert.match(comment, /^CREATE FUNCTION\n    top_customers \( ?\/\* lowest \*\/ ?p_min\n        DECIMAL\(15, 2\)\)\n/);
  assert.strictEqual(f(comment, narrow), comment);
});

test('a block comment inside a line counts towards its length (sql-formatting.md §4.6)', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  const wraps = (src: string, ...expected: string[]): void => assert.deepStrictEqual(stableLines(src, narrow), expected);
  wraps('CALL /* daily */ add_order(first_one, second_one);', 'CALL /* daily */ add_order(first_one,', '        second_one);');
  wraps('CALL add_order(first_one, /* daily */ second_one);', 'CALL add_order(first_one, /* daily */ second_one);'); // no break next to a comment
  wraps('CALL add_order(first_one, second_one /* daily */);', 'CALL add_order(first_one,', '        second_one /* daily */);');
  // exactly at the limit, and one column over it
  wraps('CALL add_order(a_one, second /* abc */);', 'CALL add_order(a_one, second /* abc */);');
  wraps('CALL add_order(a_one, second /* abcd */);', 'CALL add_order(a_one,', '        second /* abcd */);');
  // a list with one item
  wraps('CREATE TABLE orders (order_id INT /* key */);', 'CREATE TABLE orders (', '    order_id INT /* key */', ');');
  // Negative: trailing comments, a comment over several lines, no limit
  for (const comment of ['/* daily */', '-- daily, after the import', '/* a */ /* b */ -- c']) {
    wraps(`CALL add_order(first_one, second_one); ${comment}`, `CALL add_order(first_one, second_one); ${comment}`);
  }
  wraps('CALL /* daily\nimport */ add_order(first_one, second_one);', 'CALL /* daily', 'import */ add_order(first_one, second_one);');
  const long = 'CALL /* daily */ add_order(first_one, second_one);';
  assert.strictEqual(f(long, { maxLineLength: 0 }), `${long}\n`);
});

test('wrapping is idempotent and changes only white space, for every limit', () => {
  const src = [
    'call /* daily */ add_order(first_one /* key */, f(a, /* b */ b) /* c */ + 1, cast(d /* e */ as decimal(15, 2))); /* trailing */',
    'create audit policy p auditing all select, insert on t, u except for a, b level info;',
    "alter system alter configuration ('indexserver.ini', 'SYSTEM') set ('sql', 'plan_cache_size') = '4000000' with reconfigure;",
    'create function sales.top_customers (p_min decimal(15, 2)) returns table (id int, total decimal(15, 2)) as begin return select id, total from t; end;',
    "select rank() over (partition by region order by coalesce(amount, 0) desc) as r, cast(f(a, b) as decimal(15, 2)) from t where a between f(b, c) and g(d, e) and region not in ('EU', 'US');",
    'insert into archive.orders (order_id, amount) (select order_id, coalesce(a, b, (select max(c) from u)) from orders);',
    "select a || case when b = 1 and c in ('EU', 'US') then case d when 1 then f(b, c) else 'y' end when b between 2 and 3 then b + c else 'z' end || e as r, b from t;",
  ];
  for (const text of src) {
    for (let maxLineLength = 10; maxLineLength <= 130; maxLineLength++) {
      for (const extra of [{}, { oneItemPerLine: [], indentSize: 2 }, { commaPosition: 'leading', spacesAroundOperators: false }, { caseLayout: 'inline' }] as PartialFormatterOptions[]) {
        const options = { ...extra, maxLineLength };
        const once = f(text, options);
        assert.strictEqual(once.replace(/\s+/g, ''), f(text, { ...extra, maxLineLength: 0 }).replace(/\s+/g, ''));
        assert.strictEqual(f(once, options), once, `maxLineLength ${maxLineLength}`);
      }
    }
  }
});

test('what a continuation line opens is placed from that line', () => {
  const narrow: PartialFormatterOptions = { maxLineLength: 40 };
  const cases: [string, PartialFormatterOptions, string][] = [
    [
      'insert into archive_orders (order_id, amount) (select order_id, amount from orders);',
      narrow,
      lines('INSERT INTO', '    archive_orders (order_id, amount) (', '        SELECT', '            order_id,', '            amount', '        FROM orders', '    );'),
    ],
    [
      'select a, coalesce(first_choice, second_choice, case when x = 1 then y else z end, last_choice) as r from t;',
      narrow,
      lines(
        'SELECT',
        '    a,',
        '    COALESCE(first_choice,',
        '            second_choice, CASE',
        '                WHEN x = 1 THEN y',
        '                ELSE z',
        '            END, last_choice) AS r',
        'FROM t;'
      ),
    ],
    // a query inside a moved query, a CASE on the clause line, tabs
    [
      'select coalesce(first_choice, second_choice, (select max(b) from u where c in (select d from v))) as r from t;',
      { ...narrow, indentStyle: 'tabs' },
      lines(
        'SELECT COALESCE(first_choice,',
        '\t\tsecond_choice, (',
        '\t\t\tSELECT MAX(b)',
        '\t\t\tFROM u',
        '\t\t\tWHERE c IN (',
        '\t\t\t\tSELECT d',
        '\t\t\t\tFROM v',
        '\t\t\t)',
        '\t\t)) AS r',
        'FROM t;'
      ),
    ],
    [
      'select coalesce(first_choice, second_choice, case when x = 1 then y end) as r from t;',
      narrow,
      lines('SELECT COALESCE(first_choice,', '        second_choice, CASE', '            WHEN x = 1 THEN y', '        END) AS r', 'FROM t;'),
    ],
    // the same with a second item, which breaks the list after the lines of the CASE are placed
    [
      'select coalesce(first_choice, second_choice, case when x = 1 then y end) as r, b from t;',
      narrow,
      lines('SELECT', '    COALESCE(first_choice,', '            second_choice, CASE', '                WHEN x = 1 THEN y', '            END) AS r,', '    b', 'FROM t;'),
    ],
    // no wrap: nothing moves
    [
      'select coalesce(first_choice, (select max(b) from u)) as r from t;',
      narrow,
      lines('SELECT COALESCE(first_choice, (', '    SELECT MAX(b)', '    FROM u', ')) AS r', 'FROM t;'),
    ],
  ];
  for (const [src, opts, expected] of cases) {
    assert.strictEqual(f(src, opts), expected, src);
    assert.strictEqual(f(expected, opts), expected, `idempotent: ${src}`);
  }
});

test('BETWEEN ... AND is not a logical break', () => {
  assert.match(f('select 1 from t where a between 1 and 2 and b = 3'), /WHERE a BETWEEN 1 AND 2\n {4}AND b = 3/);
});

test('trailingSemicolon add / remove, HDI root is left alone', () => {
  assert.match(f('begin\n x = 1\nend', { trailingSemicolon: 'add' }), /x = 1;\nEND;\n$/);
  assert.strictEqual(f('select 1 from dummy;', { trailingSemicolon: 'remove' }), 'SELECT 1\nFROM dummy\n');
  assert.doesNotMatch(f('procedure "p" () as begin select 1 from dummy; end', { trailingSemicolon: 'add' }), /END;/);
});

test('blank line handling', () => {
  const src = 'select 1 from dummy;\n\n\n\nselect 2 from dummy;';
  assert.match(f(src, { blankLinesBetweenTopLevelStatements: 1 }), /;\n\nSELECT 2/);
  assert.match(f(src, { blankLinesBetweenTopLevelStatements: 0 }), /;\nSELECT 2/);
  assert.match(f('begin\n\n a=1;\n\nend;'), /BEGIN\n {4}a = 1;\nEND;/);
});

test('format off region is kept verbatim', () => {
  const out = f('-- hanasql-format off\nselect   a,b   from t;\n-- hanasql-format on\nselect 1 from dummy;');
  assert.ok(out.includes('select   a,b   from t;'));
});

test('unnecessary quotes and != normalization', () => {
  const out = f('select "ABC", "abc", "SELECT" from "TAB" where a != b', {
    identifierQuotes: 'removeUnnecessary',
    notEqualOperator: '<>',
    oneItemPerLine: [],
  });
  assert.ok(out.includes('ABC, "abc", "SELECT"'));
  assert.ok(out.includes('FROM TAB'));
  assert.ok(out.includes('a <> b'));
});

test('tabs and CRLF', () => {
  const out = format('select a,b from t', { indentStyle: 'tabs' }, { tabSize: 4, insertSpaces: true, eol: '\r\n' });
  assert.ok(out.includes('\r\n\ta,\r\n\tb\r\n'));
});

test('control flow indentation', () => {
  const out = f('begin if :a=1 then x=1; elseif :a=2 then x=2; else x=3; end if; end');
  assert.strictEqual(
    out,
    ['BEGIN', '    IF :a = 1 THEN', '        x = 1;', '    ELSEIF :a = 2 THEN', '        x = 2;', '    ELSE', '        x = 3;', '    END IF;', 'END', ''].join('\n')
  );
});

test('empty input', () => assert.strictEqual(f(''), ''));

test('XS Classic key=value artifacts are detected (formatter must skip them)', () => {
  assert.ok(isKeyValueArtifact('hdbtable', 'table.schemaName = "S";\ntable.tableType = COLUMNSTORE;'));
  assert.ok(isKeyValueArtifact('hdbview', '// comment\nschema="MYSCHEMA";\nquery="SELECT 1";'));
  assert.ok(isKeyValueArtifact('hdbschema', 'schema_name="X";'));
  assert.ok(!isKeyValueArtifact('hdbtable', 'COLUMN TABLE "T" ("A" INT)'));
  assert.ok(!isKeyValueArtifact('hdbview', '-- c\nVIEW "V" AS SELECT 1 FROM DUMMY'));
  assert.ok(!isKeyValueArtifact('hdbprocedure', 'PROCEDURE "P" () AS BEGIN END'));
  assert.ok(!isKeyValueArtifact('hdbtable', ''));
});

test('SQLScript library calls and ALTER SYSTEM statements (Administration Guide samples)', () => {
  assert.match(f('begin using sqlscript_string as lib; x = lib:split_to_table(:a, char(10)); end'), /x = lib:split_to_table\(:a, CHAR\(10\)\);/);
  assert.strictEqual(f("alter system create waitgraph at location 'h:30003' into file 'w.trc'"), "ALTER SYSTEM CREATE WAITGRAPH AT LOCATION 'h:30003' INTO FILE 'w.trc'\n");
  assert.match(f('alter system clear traces;'), /^ALTER SYSTEM CLEAR TRACES;/);
  assert.match(f('select source, service from t'), /source,\n {4}service/); // identifiers keep their case
});

test('headerless HDI collection indexes and fabric virtual tables format safely', () => {
  const hIdx = f('hash index "CUSTOMERS_LASTNAME" on "CUSTOMERS"($."lastName")', { trailingSemicolon: 'add' });
  assert.strictEqual(hIdx, 'HASH INDEX "CUSTOMERS_LASTNAME" ON "CUSTOMERS"($."lastName")\n');

  const adjIdx = f('adjacency index "GRAPH_ADJ" on "GRAPH_COL" (ID "id", SOURCE "source", TARGET "target", TYPE "type")', { trailingSemicolon: 'add' });
  assert.ok(adjIdx.startsWith('ADJACENCY INDEX "GRAPH_ADJ" ON "GRAPH_COL"'));
  assert.ok(!adjIdx.trimEnd().endsWith(';'));

  const fvt = f('shared snapshot replica page loadable on "MY_VIRTUAL_TABLE"', { trailingSemicolon: 'add' });
  assert.strictEqual(fvt, 'SHARED SNAPSHOT REPLICA PAGE LOADABLE ON "MY_VIRTUAL_TABLE"\n');

  // Negative check: non-HDI root statements still receive semicolons under trailingSemicolon: "add"
  const regularSql = f('select "source" from "MY_TABLE"', { trailingSemicolon: 'add' });
  assert.ok(regularSql.trimEnd().endsWith(';'));
});

test('structured filter: FOR SELECT stays on the header line, one clause per line', () => {
  const add = { trailingSemicolon: 'add' } as const;
  // plain form
  assert.strictEqual(f('structured filter sf for\nselect on v where a = 1', add), ['STRUCTURED FILTER sf FOR SELECT', 'ON v', 'WHERE a = 1', ''].join('\n'));
  // wildcard form (samples/hdi/ORDER_VIEWS_BY_OWNER.hdbstructuredfilter)
  const wildcard = [
    'STRUCTURED FILTER ORDER_VIEWS_BY_OWNER',
    'FOR SELECT ON SALES_ORDERS',
    "ESCAPE '\\'",
    'LIKE "ORDERS\\_%", "RETURNS\\_%"',
    'NOT LIKE "ORDERS\\_ARCHIVE%"',
    'WHERE SALES_ORDERS.OWNER = CURRENT_USER',
  ].join('\n');
  const wildcardOut = [
    'STRUCTURED FILTER ORDER_VIEWS_BY_OWNER FOR SELECT',
    'ON SALES_ORDERS',
    "ESCAPE '\\'",
    'LIKE "ORDERS\\_%", "RETURNS\\_%"',
    'NOT LIKE "ORDERS\\_ARCHIVE%"',
    'WHERE SALES_ORDERS.OWNER = CURRENT_USER',
    '',
  ].join('\n');
  assert.strictEqual(f(wildcard, add), wildcardOut);
  assert.strictEqual(f(wildcardOut, add), wildcardOut, 'idempotent');
  // CONDITION PROVIDER form; PROVIDER is cased as a keyword
  assert.strictEqual(
    f('structured filter sf_t2_view for select on dynamic_t1_view condition provider proc_t2', { ...add, keywordCase: 'lower' }),
    ['structured filter sf_t2_view for select', 'on dynamic_t1_view', 'condition provider proc_t2', ''].join('\n')
  );
  // after WHERE, LIKE / NOT are operators and AND / OR break as in any WHERE clause
  assert.strictEqual(
    f("STRUCTURED FILTER sf FOR SELECT ON v, w WHERE name LIKE 'A%' AND NOT b = 1"),
    ['STRUCTURED FILTER sf FOR SELECT', 'ON v, w', "WHERE name LIKE 'A%'", '    AND NOT b = 1', ''].join('\n')
  );
  // the catalog statement keeps its `;`
  assert.strictEqual(
    f('create structured filter sf for select on v condition provider p', add),
    ['CREATE STRUCTURED FILTER sf FOR SELECT', 'ON v', 'CONDITION PROVIDER p;', ''].join('\n')
  );
  // negative: other FOR SELECT / NOT LIKE contexts keep their layout
  assert.strictEqual(f("SELECT a FROM t WHERE x NOT LIKE 'a';"), ['SELECT a', 'FROM t', "WHERE x NOT LIKE 'a';", ''].join('\n'));
  assert.strictEqual(
    f('DO BEGIN DECLARE CURSOR c FOR SELECT a FROM t; END;'),
    ['DO BEGIN', '    DECLARE CURSOR c FOR', '    SELECT a', '    FROM t;', 'END;', ''].join('\n')
  );
  // a remote table replica stays one line without `;`
  assert.strictEqual(f('remote table replica "T" on "V"', add), 'REMOTE TABLE REPLICA "T" ON "V"\n');
});

test('hexadecimal numeric literal stays one token', () => {
  assert.strictEqual(
    f('SELECT 0x0abc "hex_value" FROM DUMMY;'),
    ['SELECT 0x0abc "hex_value"', 'FROM DUMMY;', ''].join('\n')
  );
  assert.strictEqual(f('select 0X1F, 0xff from dummy'), ['SELECT', '    0X1F,', '    0xff', 'FROM dummy', ''].join('\n'));
});

test('tokenizer: 0x prefix without hex digits is not a hex literal', () => {
  const pieces = (s: string): string[] => tokenize(s).map((t) => `${t.type}:${t.text}`);
  assert.deepStrictEqual(pieces('0x1F'), ['number:0x1F']);
  assert.deepStrictEqual(pieces('0xg'), ['number:0', 'word:xg']);
  assert.deepStrictEqual(pieces('0x'), ['number:0', 'word:x']);
  assert.deepStrictEqual(pieces('10x1'), ['number:10', 'word:x1']);
});

test('HIERARCHY* calls put one clause per line and case clause keywords only in clause position', () => {
  const src =
    'select * from hierarchy (source (select "ID" as node_id, "PARENT" as parent_id from "T" order by "ID") ' +
    'sibling order by "ID" depth 3 start where "PARENT" is null and depth = 1 cache force multiparent load bulk orphan root cycle breakup) ' +
    'order by hierarchy_rank;';
  const out = f(src);
  assert.strictEqual(
    out,
    [
      'SELECT *',
      'FROM HIERARCHY(',
      '    SOURCE (',
      '        SELECT',
      '            "ID" AS node_id,',
      '            "PARENT" AS parent_id',
      '        FROM "T"',
      '        ORDER BY "ID"',
      '    )',
      '    SIBLING ORDER BY "ID"',
      '    DEPTH 3',
      '    START WHERE "PARENT" IS NULL AND depth = 1',
      '    CACHE FORCE',
      '    MULTIPARENT',
      '    LOAD BULK',
      '    ORPHAN ROOT',
      '    CYCLE BREAKUP',
      ')',
      'ORDER BY hierarchy_rank;',
      '',
    ].join('\n')
  );
  assert.strictEqual(f(out), out, 'idempotent');

  // nested generator, navigation and aggregate clauses, two-word clause keywords
  assert.strictEqual(
    f("select n from hierarchy_descendants(source hierarchy(source t) start where n = 'R' distance from 1 to 2) h"),
    ['SELECT n', 'FROM HIERARCHY_DESCENDANTS(', '    SOURCE HIERARCHY(', '        SOURCE t', '    )', "    START WHERE n = 'R'", '    DISTANCE FROM 1 TO 2', ') h', ''].join('\n')
  );
  assert.strictEqual(
    f("select * from hierarchy_descendants_aggregate(source h join f on f.n = h.n measures (sum(f.v) as total) with subtotal 'x' with not matched)"),
    [
      'SELECT *',
      'FROM HIERARCHY_DESCENDANTS_AGGREGATE(',
      '    SOURCE h',
      '    JOIN f ON f.n = h.n',
      '    MEASURES (SUM(f.v) AS total)',
      "    WITH SUBTOTAL 'x'",
      '    WITH NOT MATCHED',
      ')',
      '',
    ].join('\n')
  );
  assert.strictEqual(
    f('select * from hierarchy_temporal(source t sibling order by a valid from :d1 excluded until :d2 excluded no cache)'),
    ['SELECT *', 'FROM HIERARCHY_TEMPORAL(', '    SOURCE t', '    SIBLING ORDER BY a', '    VALID FROM :d1 EXCLUDED UNTIL :d2 EXCLUDED', '    NO CACHE', ')', ''].join('\n')
  );

  // negative: outside a hierarchy call the same words are identifiers, and an ordinary call stays on one line
  assert.strictEqual(f('select source, depth from t where cache = 1'), ['SELECT', '    source,', '    depth', 'FROM t', 'WHERE cache = 1', ''].join('\n'));
  assert.strictEqual(f('select hierarchy_composite_id(a, b) from t'), ['SELECT HIERARCHY_COMPOSITE_ID(a, b)', 'FROM t', ''].join('\n'));
});

test('HIERARCHY* layout keeps comments and -- hanasql-format off regions', () => {
  const src = [
    'select * from hierarchy ( -- generator',
    '  source t /* src */ sibling order by a',
    '  -- hanasql-format off',
    '  ORPHAN   root',
    '  -- hanasql-format on',
    '  cycle breakup);',
  ].join('\n');
  const out = f(src);
  assert.strictEqual(
    out,
    [
      'SELECT *',
      'FROM HIERARCHY( -- generator',
      '    SOURCE t /* src */',
      '    SIBLING ORDER BY a',
      '-- hanasql-format off',
      '  ORPHAN   root',
      '  -- hanasql-format on',
      '    CYCLE BREAKUP',
      ');',
      '',
    ].join('\n')
  );
  assert.strictEqual(f(out), out, 'idempotent');
});

// ---------------------------------------------------------------------------
// embeddedQueryLayout (docs/specs/artifacts/sql-formatting.md §5.1)
// ---------------------------------------------------------------------------

const EMBED_SRC =
  'begin lt = select o.order_id, o.customer_id from orders o inner join order_items i on o.order_id = i.order_id ' +
  'where o.customer_id = :iv_customer and o.status = 1 order by amount desc; end';
const LAYOUTS = ['hanging', 'aligned', 'newLine'] as const;
const lines = (...l: string[]): string => [...l, ''].join('\n');

test('embeddedQueryLayout: hanging (default) indents the clauses one level under the statement', () => {
  const expected = lines(
    'BEGIN',
    '    lt = SELECT',
    '            o.order_id,',
    '            o.customer_id',
    '        FROM orders o',
    '        INNER JOIN order_items i',
    '            ON o.order_id = i.order_id',
    '        WHERE o.customer_id = :iv_customer',
    '            AND o.status = 1',
    '        ORDER BY amount DESC;',
    'END'
  );
  assert.strictEqual(f(EMBED_SRC), expected);
  assert.strictEqual(f(EMBED_SRC, { embeddedQueryLayout: 'hanging' }), expected);
});

test('embeddedQueryLayout: aligned puts the clauses at the column of SELECT', () => {
  assert.strictEqual(
    f(EMBED_SRC, { embeddedQueryLayout: 'aligned' }),
    lines(
      'BEGIN',
      '    lt = SELECT',
      '             o.order_id,',
      '             o.customer_id',
      '         FROM orders o',
      '         INNER JOIN order_items i',
      '             ON o.order_id = i.order_id',
      '         WHERE o.customer_id = :iv_customer',
      '             AND o.status = 1',
      '         ORDER BY amount DESC;',
      'END'
    )
  );
});

test('embeddedQueryLayout: newLine breaks after = and moves the whole query one level deeper', () => {
  assert.strictEqual(
    f(EMBED_SRC, { embeddedQueryLayout: 'newLine' }),
    lines(
      'BEGIN',
      '    lt =',
      '        SELECT',
      '            o.order_id,',
      '            o.customer_id',
      '        FROM orders o',
      '        INNER JOIN order_items i',
      '            ON o.order_id = i.order_id',
      '        WHERE o.customer_id = :iv_customer',
      '            AND o.status = 1',
      '        ORDER BY amount DESC;',
      'END'
    )
  );
});

test('embeddedQueryLayout: WITH, set operators and := follow the layout', () => {
  const src = 'begin lt := with c as (select a from t) select a from c union all select b from u; end';
  assert.strictEqual(
    f(src),
    lines(
      'BEGIN',
      '    lt := WITH c AS (',
      '            SELECT a',
      '            FROM t',
      '        )',
      '        SELECT a',
      '        FROM c',
      '        UNION ALL',
      '        SELECT b',
      '        FROM u;',
      'END'
    )
  );
  assert.strictEqual(
    f(src, { embeddedQueryLayout: 'aligned' }),
    lines(
      'BEGIN',
      '    lt := WITH c AS (',
      '              SELECT a',
      '              FROM t',
      '          )',
      '          SELECT a',
      '          FROM c',
      '          UNION ALL',
      '          SELECT b',
      '          FROM u;',
      'END'
    )
  );
  assert.strictEqual(
    f(src, { embeddedQueryLayout: 'newLine' }),
    lines(
      'BEGIN',
      '    lt :=',
      '        WITH c AS (',
      '            SELECT a',
      '            FROM t',
      '        )',
      '        SELECT a',
      '        FROM c',
      '        UNION ALL',
      '        SELECT b',
      '        FROM u;',
      'END'
    )
  );
  // several CTEs: each comma breaks to the query's clause level
  assert.match(
    f('begin lt = with a as (select 1 x from dummy), b as (select 2 y from dummy) select * from a, b; end'),
    /\n {8}\),\n {8}b AS \(\n {12}SELECT 2 y\n/
  );
});

test('embeddedQueryLayout: RETURN SELECT and sub-queries are relative to the new base', () => {
  const src = 'create function f() returns table(a int) as begin return select a from (select a from t) s where a > 0; end';
  assert.match(f(src), /\n {4}RETURN SELECT a\n {8}FROM \(\n {12}SELECT a\n {12}FROM t\n {8}\) s\n {8}WHERE a > 0;\nEND\n$/);
  assert.match(
    f(src, { embeddedQueryLayout: 'aligned' }),
    /\n {4}RETURN SELECT a\n {11}FROM \(\n {15}SELECT a\n {15}FROM t\n {11}\) s\n {11}WHERE a > 0;\nEND\n$/
  );
  // a sub-query on the prefix line, without and with a broken select list
  assert.match(
    f('begin lt = select (select max(x) from u) as m from t; end'),
    /lt = SELECT \(\n {12}SELECT MAX\(x\)\n {12}FROM u\n {8}\) AS m\n {8}FROM t;/
  );
  assert.match(
    f('begin lt = select (select max(x) from u) as m, b from t; end'),
    /lt = SELECT\n {12}\(\n {16}SELECT MAX\(x\)\n {16}FROM u\n {12}\) AS m,\n {12}b\n {8}FROM t;/
  );
  // CASE expressions in the select list
  assert.match(
    f("begin lt = select case when a = 1 then 'x' else 'y' end as c, b from t; end", { embeddedQueryLayout: 'aligned' }),
    /\n {13}CASE\n {17}WHEN a = 1 THEN 'x'\n {17}ELSE 'y'\n {13}END AS c,\n {13}b\n {9}FROM t;/
  );
});

test('embeddedQueryLayout: aligned falls back to hanging for tabs and long prefixes', () => {
  assert.strictEqual(
    f('begin lt = select a, b from t; end', { embeddedQueryLayout: 'aligned', indentStyle: 'tabs' }),
    lines('BEGIN', '\tlt = SELECT', '\t\t\ta,', '\t\t\tb', '\t\tFROM t;', 'END')
  );
  // SELECT starts at column 42 > 40 / 2
  const long = 'begin lt_a_very_long_result_variable_name = select a, b from t; end';
  assert.match(f(long, { embeddedQueryLayout: 'aligned', maxLineLength: 40 }), /= SELECT\n {12}a,\n {12}b\n {8}FROM t;/);
  // without a line limit it aligns
  assert.match(f(long, { embeddedQueryLayout: 'aligned', maxLineLength: 0 }), /= SELECT\n {46}a,\n {46}b\n {42}FROM t;/);
});

test('embeddedQueryLayout: a line comment after the prefix gives the newLine layout for every value', () => {
  for (const embeddedQueryLayout of LAYOUTS) {
    assert.strictEqual(
      f('begin lt = -- note\n select a, b from t; end', { embeddedQueryLayout }),
      lines('BEGIN', '    lt = -- note', '        SELECT', '            a,', '            b', '        FROM t;', 'END'),
      embeddedQueryLayout
    );
  }
  // a block comment stays in the prefix and counts for the aligned column
  assert.match(
    f('begin lt /* c */ = select a, b from t; end', { embeddedQueryLayout: 'aligned' }),
    /lt \/\* c \*\/ = SELECT\n {21}a,\n {21}b\n {17}FROM t;/
  );
});

test('embeddedQueryLayout: interacts with leading commas, inline lists, joins, logical operators and wrapping', () => {
  const src = 'begin lt = select a, b from t where x = 1; end';
  assert.match(f(src, { commaPosition: 'leading' }), /lt = SELECT\n {12}a\n {10}, b\n {8}FROM t\n/);
  assert.match(f(src, { commaPosition: 'leading', embeddedQueryLayout: 'aligned' }), /lt = SELECT\n {13}a\n {11}, b\n {9}FROM t\n/);
  assert.match(f(src, { oneItemPerLine: [] }), /lt = SELECT a, b\n {8}FROM t\n {8}WHERE x = 1;/);
  assert.match(
    f('begin lt = select a from t inner join u on t.id = u.id; end', { joinOnNewLine: false, embeddedQueryLayout: 'aligned' }),
    /lt = SELECT a\n {9}FROM t\n {9}INNER JOIN u ON t.id = u.id;/
  );
  assert.match(f('begin lt = select a from t where x = 1 or y = 2; end', { logicalOperatorPosition: 'after' }), /\n {8}WHERE x = 1 OR\n {12}y = 2;/);
  assert.match(f('begin lt = select a from t where x = 1 or y = 2; end', { breakLogicalOperators: false }), /\n {8}WHERE x = 1 OR y = 2;/);
  // a wrapped prefix line continues under the select list, not at the clause level
  const wide = 'begin lt = select aaaaaaaaaa, bbbbbbbbbbbb, cccccccccccc, dddddddddd from t; end';
  assert.match(
    f(wide, { oneItemPerLine: [], maxLineLength: 40 }),
    /lt = SELECT aaaaaaaaaa,\n {12}bbbbbbbbbbbb, cccccccccccc,\n {12}dddddddddd\n {8}FROM t;/
  );
  assert.match(
    f(wide, { oneItemPerLine: [], maxLineLength: 40, embeddedQueryLayout: 'aligned' }),
    /lt = SELECT aaaaaaaaaa,\n {13}bbbbbbbbbbbb, cccccccccccc,\n {13}dddddddddd\n {9}FROM t;/
  );
});

test('embeddedQueryLayout: an unterminated query does not leak its layout into END / ELSE', () => {
  assert.strictEqual(
    f('begin if :a = 1 then lt = select a from t where x = 1 else lt = select b from u; end if; end', { embeddedQueryLayout: 'aligned' }),
    lines(
      'BEGIN',
      '    IF :a = 1 THEN',
      '        lt = SELECT a',
      '             FROM t',
      '             WHERE x = 1',
      '    ELSE',
      '        lt = SELECT b',
      '             FROM u;',
      '    END IF;',
      'END'
    )
  );
  assert.match(f('begin lt = select a from t\nend', { embeddedQueryLayout: 'aligned', trailingSemicolon: 'add' }), /\n {9}FROM t;\nEND;\n$/);
});

test('embeddedQueryLayout: other embedded queries keep their layout under every value', () => {
  const unaffected: Array<[string, string]> = [
    ['begin lv := (select max(a) from t where b = 1); end', lines('BEGIN', '    lv := (', '        SELECT MAX(a)', '        FROM t', '        WHERE b = 1', '    );', 'END')],
    ['create view v as select a, b from t where x = 1', lines('CREATE VIEW v AS', 'SELECT', '    a,', '    b', 'FROM t', 'WHERE x = 1')],
    ['begin declare cursor c for select a from t; end', lines('BEGIN', '    DECLARE CURSOR c FOR', '    SELECT a', '    FROM t;', 'END')],
    ['begin declare tv table (col1 int) = select * from mytab; end', lines('BEGIN', '    DECLARE tv TABLE (col1 INT) =', '    SELECT *', '    FROM mytab;', 'END')],
    ['insert into t (a, b) select a, b from u', lines('INSERT INTO t (a, b)', 'SELECT', '    a,', '    b', 'FROM u')],
    ['begin select count(*) into ev_count from :lt; end', lines('BEGIN', '    SELECT COUNT(*)', '    INTO ev_count', '    FROM :lt;', 'END')],
    [
      'begin lt = unnest(:arr) as (a); x = 1 + (select 1 from dummy); end',
      lines('BEGIN', '    lt = UNNEST(:arr) AS (a);', '    x = 1 + (', '        SELECT 1', '        FROM dummy', '    );', 'END'),
    ],
    ['select a from t where a in (select b from u)', lines('SELECT a', 'FROM t', 'WHERE a IN (', '    SELECT b', '    FROM u', ')')],
  ];
  for (const embeddedQueryLayout of LAYOUTS) {
    for (const [src, expected] of unaffected) assert.strictEqual(f(src, { embeddedQueryLayout }), expected, `${embeddedQueryLayout}: ${src}`);
  }
});

test('embeddedQueryLayout: idempotent, keeps comments and format-off regions', () => {
  const srcs = [
    EMBED_SRC,
    'begin lt = with a as (select 1 x from dummy), b as (select 2 y from dummy) select * from a, b; end',
    'begin return select a from (select a from t) s where a > 0 union select b from u; end',
    'begin lt = select a, -- first\n b /* second */ from t -- trail\nwhere x = 1; end',
    'begin lt = -- note\n select a from t; end',
    'begin\n-- hanasql-format off\nlt = select   a\nfrom t;\n-- hanasql-format on\nlt2 = select a, b from t; end',
  ];
  const extras: PartialFormatterOptions[] = [{}, { commaPosition: 'leading' }, { indentStyle: 'tabs' }, { maxLineLength: 30, oneItemPerLine: [] }];
  for (const embeddedQueryLayout of LAYOUTS) {
    for (const extra of extras) {
      for (const src of srcs) {
        const opts: PartialFormatterOptions = { ...extra, embeddedQueryLayout };
        const once = f(src, opts);
        assert.strictEqual(f(once, opts), once, `${JSON.stringify(opts)}: ${src}`);
        for (const c of ['-- first', '/* second */', '-- trail', '-- note']) if (src.includes(c)) assert.ok(once.includes(c), c);
        if (src.includes('format off')) assert.ok(once.includes('lt = select   a\nfrom t;'), 'format-off region');
      }
    }
  }
});

test('embeddedQueryLayout: invalid values fall back to hanging', () => {
  assert.strictEqual(f(EMBED_SRC, { embeddedQueryLayout: 'flush' as never }), f(EMBED_SRC));
});

// an unterminated literal runs to the end of the text, but trailing whitespace there is
// layout. Pass 2 sees pass 1's final newline, which must not widen the token and change wrapping.
test('unterminated string / quoted identifier at maxLineLength: idempotent', () => {
  const o: PartialFormatterOptions = { maxLineLength: 17, oneItemPerLine: [] };
  for (const src of ["SELECT aaaa, 'bbb", 'SELECT aaaa, "bbb']) {
    const once = f(src, o);
    assert.strictEqual(once, src + '\n');
    assert.strictEqual(f(once, o), once, `idempotent: ${src}`);
  }
  // Trailing whitespace in the input is layout too: the line still fits.
  assert.strictEqual(f("SELECT aaaa, 'bbb  \n\n", o), "SELECT aaaa, 'bbb\n");
});

test('unterminated literal keeps its content verbatim, only trailing whitespace is dropped', () => {
  const pieces = (s: string): string[] => tokenize(s).map((t) => `${t.type}:${t.text}`);
  assert.deepEqual(pieces("x 'a  b\n  c \n"), ['word:x', "string:'a  b\n  c"]);
  assert.deepEqual(pieces('x "a  b \t'), ['word:x', 'qident:"a  b']);
  assert.deepEqual(pieces("x N'ab \n"), ['word:x', "string:N'ab"]);
  assert.deepEqual(pieces("x '  \n"), ['word:x', "string:'"]);
  // Negative: terminated literals keep whitespace inside the quotes.
  assert.deepEqual(pieces("x 'ab  ' \n"), ['word:x', "string:'ab  '"]);
  assert.deepEqual(pieces('x "ab  " \n'), ['word:x', 'qident:"ab  "']);
  // Negative: an unterminated block comment was never affected and still runs to the end.
  const comment = f('SELECT aaaa, /*bb', { maxLineLength: 17, oneItemPerLine: [] });
  assert.strictEqual(comment, 'SELECT aaaa, /*bb\n');
  assert.strictEqual(f(comment, { maxLineLength: 17, oneItemPerLine: [] }), comment);
});

test('declarations between AS and BEGIN: one per line, indented under AS', () => {
  const src =
    'create procedure p (out o integer) language sqlscript as lv_a integer; lv_b, lv_c decimal(15,2) := 0; -- totals\n' +
    'cursor c_r for select id from t where id > 0; begin open c_r; fetch c_r into lv_a; close c_r; o := :lv_a; end;';
  const out = f(src);
  assert.strictEqual(
    out,
    [
      'CREATE PROCEDURE p (OUT o INTEGER)',
      'LANGUAGE SQLSCRIPT',
      'AS',
      '    lv_a INTEGER;',
      '    lv_b, lv_c DECIMAL(15, 2) := 0; -- totals',
      '    CURSOR c_r FOR',
      '    SELECT id',
      '    FROM t',
      '    WHERE id > 0;',
      '',
      'BEGIN',
      '    OPEN c_r;',
      '    FETCH c_r INTO lv_a;',
      '    CLOSE c_r;',
      '    o := :lv_a;',
      'END;',
      '',
    ].join('\n')
  );
  assert.strictEqual(f(out), out);

  // Headerless HDI root: no ';' is appended after END.
  const hdi = 'PROCEDURE "demo.db::p" (OUT o INT) AS\n  lv_a INT;\nBEGIN\n  o := :lv_a;\nEND';
  const hdiOut = f(hdi);
  assert.ok(hdiOut.trimEnd().endsWith('\nEND'), hdiOut);
  assert.ok(hdiOut.includes('AS\n    lv_a INT;\n'), hdiOut);
  assert.strictEqual(f(hdiOut), hdiOut);

  // Negative: AS BEGIN and AS USING keep their layout.
  assert.ok(f('create procedure p as begin select 1 from dummy; end;').includes('AS\nBEGIN\n'));
  assert.ok(f('create procedure p as using lib1 as l; begin select 1 from dummy; end;').includes('AS\nUSING lib1 AS l;\n'));
});

const R_BODY = [
  '  # fit a model; keep rows where x > 0',
  "  # it's fine: quotes in comments do not open strings",
  '  m <- lm(y ~ x, data = input1[input1$x > 0, ])',
  '',
  '',
  '  result <- data.frame(id = input1$id, p = predict(m, input1))   ',
];

test('LANGUAGE RLANG: the body between BEGIN and END is copied verbatim', () => {
  const src = [
    'create procedure "SCORE" (in input1 "T_IN", out result "T_OUT")',
    'language RLANG as',
    'begin',
    ...R_BODY,
    'end;',
    'select a,b from t;',
  ].join('\n');
  const out = f(src);
  assert.strictEqual(
    out,
    [
      'CREATE PROCEDURE "SCORE" (',
      '    IN input1 "T_IN",',
      '    OUT result "T_OUT"',
      ')',
      'LANGUAGE RLANG',
      'AS',
      'BEGIN',
      ...R_BODY,
      'END;',
      '',
      'SELECT',
      '    a,',
      '    b',
      'FROM t;',
      '',
    ].join('\n')
  );
  assert.strictEqual(f(out), out);
});

test('LANGUAGE R: headerless HDI root, CRLF, tabs and every option profile keep the body', () => {
  const body = ['\tx <- c(start,', '\t  end)', "\ts <- 'END'", '\t`END` <- r"(', 'END', ')"', '\ty <- 1 +', '\tend'];
  const src = ['PROCEDURE "P" (IN t "T") LANGUAGE R SQL SECURITY INVOKER AS', 'BEGIN', ...body, 'END'].join('\r\n');
  for (const opts of [{}, { trailingSemicolon: 'add' }, { maxLineLength: 20 }, { keywordCase: 'lower' }] as const) {
    const out = format(src, opts, { ...ED, eol: '\r\n' });
    assert.ok(/\r\n(BEGIN|begin)\r\n/.test(out) && out.includes(['', ...body, ''].join('\r\n')), JSON.stringify(out));
    assert.ok(/\r\n(END|end)\r\n$/.test(out), JSON.stringify(out)); // no ';' after the HDI root
    assert.strictEqual(format(out, opts, { ...ED, eol: '\r\n' }), out);
  }
});

test('LANGUAGE R: an END after the body ends the routine, also without a semicolon', () => {
  const out = f('create procedure p language R as\nbegin\n  x <- 1\nend\nselect a from t;');
  assert.strictEqual(out, 'CREATE PROCEDURE p\nLANGUAGE R\nAS\nBEGIN\n  x <- 1\nEND\nSELECT a\nFROM t;\n');
  // beginOnNewLine: false keeps BEGIN after AS
  assert.ok(f('create procedure p language R as\nbegin\n  x <- 1\nend;', { beginOnNewLine: false }).includes('AS BEGIN\n  x <- 1\nEND;'));
  // empty body
  assert.strictEqual(f('create procedure p language R as begin\nend;'), 'CREATE PROCEDURE p\nLANGUAGE R\nAS\nBEGIN\nEND;\n');
});

test('LANGUAGE R: a one-line routine ends at its inline END; and the statements after it are formatted', () => {
  const cases: Array<[string, string]> = [
    [
      'create procedure p (in t "T") language rlang as begin result <- t; end;\nselect a from t;',
      'CREATE PROCEDURE p (IN t "T")\nLANGUAGE RLANG\nAS\nBEGIN result <- t; END;\n\nSELECT a\nFROM t;\n',
    ],
    // an empty body on the line of BEGIN
    ['create procedure p language R as begin end;\nselect a from t;', 'CREATE PROCEDURE p\nLANGUAGE R\nAS\nBEGIN\nEND;\n\nSELECT a\nFROM t;\n'],
    // the last line of a longer body, with a SQL comment after END;
    [
      'create procedure p language R as\nbegin\n  x <- 1\n  y <- x * 2; END; -- done\nselect a from t;',
      'CREATE PROCEDURE p\nLANGUAGE R\nAS\nBEGIN\n  x <- 1\n  y <- x * 2; END; -- done\n\nSELECT a\nFROM t;\n',
    ],
    // a headerless HDI root: no `;` after its final END
    ['PROCEDURE "P" (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END', 'PROCEDURE "P" (IN t "T")\nLANGUAGE RLANG\nAS\nBEGIN r <- t; END\n'],
  ];
  for (const [src, expected] of cases) {
    const out = f(src);
    assert.strictEqual(out, expected, src);
    assert.strictEqual(f(out), out, src);
  }
});

test('LANGUAGE R: R code that only looks like an inline END keeps the body open', () => {
  // more R code after `end;`, no `;` before `end` (`x <- end;`), an auto-printed `end` with more text after it
  for (const line of ['x <- end; y <- 1', 'x <- end;', 'print(x); end']) {
    const out = f(`create procedure p language R as\nbegin\n  ${line}\n  z <- 2\nend;\nselect a from t;`);
    assert.ok(out.includes(`BEGIN\n  ${line}\n  z <- 2\nEND;\n\nSELECT a\nFROM t;\n`), JSON.stringify(out));
  }
  // `; END;` inside an R string or comment
  const quoted = f('create procedure p language R as begin s <- "a; END;"\n  # b; END;\nend;\nselect a from t;');
  assert.ok(quoted.includes('BEGIN s <- "a; END;"\n  # b; END;\nEND;\n\nSELECT a\nFROM t;\n'), JSON.stringify(quoted));
});

test('LANGUAGE R: without a closing END the body runs to the end of the text', () => {
  const out = f('create procedure p language R as begin\n  x <- 1\n  y <- x +\n  end\n\n');
  assert.strictEqual(out, 'CREATE PROCEDURE p\nLANGUAGE R\nAS\nBEGIN\n  x <- 1\n  y <- x +\n  end\n');
});

test('LANGUAGE SQLSCRIPT bodies are still formatted', () => {
  const out = f('create procedure p language sqlscript as\nbegin\n  x   =  1;\nend;');
  assert.strictEqual(out, 'CREATE PROCEDURE p\nLANGUAGE SQLSCRIPT\nAS\nBEGIN\n    x = 1;\nEND;\n');
  // R as a name elsewhere does not start an R body
  assert.ok(f('create procedure p as begin select r from t where language = 1; end;').includes('    SELECT r\n'));
});

test('LANGUAGE R in .hdbprocedure goes through formatDocument unchanged', () => {
  const src = 'PROCEDURE "P" (IN t "T")\nLANGUAGE RLANG\nAS\nBEGIN\n  a <- t$x   # one; two\nEND\n';
  assert.strictEqual(formatDocument('hdbprocedure', src, {}, ED), src);
});

test('range formatting: a range inside an R body is left alone', () => {
  const doc = 'select 1 from dummy;\ncreate procedure p language R as\nbegin\n  x <- 1\nend;\n';
  const at = (s: string): number => doc.indexOf(s);
  assert.strictEqual(rangeKeepsForeignBodies(doc, at('  x <- 1'), at('end;')), false);
  assert.strictEqual(rangeKeepsForeignBodies(doc, at('begin'), doc.length), false); // no LANGUAGE clause
  assert.strictEqual(rangeKeepsForeignBodies(doc, at('create'), doc.length), true);
  assert.strictEqual(rangeKeepsForeignBodies(doc, 0, at('create')), true);
  assert.strictEqual(rangeKeepsForeignBodies('select 1 from dummy;', 0, 20), true);
});

test('LANGUAGE GRAPH: the GraphScript body is copied verbatim, END TRAVERSE does not close it', () => {
  const body = [
    '  GRAPH g = GRAPH("NET", "ROADS");',
    '  -- end of the setup',
    '  FOREACH v IN VERTICES(:g) { INTEGER i = 0; }',
    '  TRAVERSE BFS :g FROM :s ON VISIT VERTEX (VERTEX x) {',
    '    IF (:x.a == 1) { END TRAVERSE ALL; }',
    '  };',
  ];
  const src = ['create procedure hops (out n bigint) language graph reads sql data as', 'begin', ...body, 'end;', 'select a,b from t;'].join('\n');
  for (const opts of [{}, { trailingSemicolon: 'add' }, { maxLineLength: 20 }] as const) {
    const out = f(src, opts);
    assert.ok(out.includes(['LANGUAGE GRAPH', 'READS SQL DATA', 'AS', 'BEGIN', ...body, 'END;', ''].join('\n')), out);
    assert.ok(out.endsWith('SELECT\n    a,\n    b\nFROM t;\n'), out);
    assert.strictEqual(f(out, opts), out);
  }
  // anonymous block: a body on the line of BEGIN and END stays on that line
  assert.strictEqual(f('do language graph begin integer i = 0; end;'), 'DO LANGUAGE GRAPH\nBEGIN integer i = 0; END;\n');
});

test('range formatting: a range inside a GraphScript body is left alone', () => {
  const doc = 'create procedure p language graph as\nbegin\n  integer i = 0;\nend;\n';
  assert.strictEqual(rangeKeepsForeignBodies(doc, doc.indexOf('  integer'), doc.indexOf('end;')), false);
  assert.strictEqual(rangeKeepsForeignBodies(doc, 0, doc.length), true);
});

test('the routine language after LANGUAGE follows keywordCase, R elsewhere stays a name', () => {
  assert.ok(f('create procedure p language rlang as begin\n  x <- 1\nend;').includes('\nLANGUAGE RLANG\n'));
  assert.ok(f('create procedure p language r as begin\n  x <- 1\nend;').includes('\nLANGUAGE R\n'));
  assert.ok(f('create procedure p language afllang as begin\nend;').includes('\nLANGUAGE AFLLANG\n'));
  assert.ok(f('CREATE PROCEDURE p LANGUAGE /* c */ RLANG AS BEGIN\n  x <- 1\nEND;', { keywordCase: 'lower' }).includes('language /* c */ rlang\n'));
  // Negative: R and RLANG as names keep their case
  assert.ok(f('select r, rlang from t;').includes('    r,\n    rlang\n'));
  assert.ok(f('select r, rlang from t;', { identifierCase: 'preserve', keywordCase: 'upper' }).includes('    r,\n'));
});

test('routine bodies: code on the line of BEGIN or END stays there, blanks included', () => {
  for (const opts of [{}, { trailingSemicolon: 'add' }, { beginOnNewLine: false }, { maxLineLength: 20 }] as const) {
    const graph = f('create procedure p language graph as\nbegin  integer i = 0;\n  i = :i + 1;   end;\nselect a from t;', opts);
    assert.ok(graph.includes('BEGIN  integer i = 0;\n  i = :i + 1;   END;\n'), graph);
    assert.ok(graph.endsWith('SELECT a\nFROM t;\n'), graph);
    assert.strictEqual(f(graph, opts), graph);
    const r = f('create procedure p language R as begin x <- 1   # first\n  y <- 2\nend;', opts);
    assert.ok(r.includes('BEGIN x <- 1   # first\n  y <- 2\nEND;\n'), r);
    assert.strictEqual(f(r, opts), r);
  }
  // CRLF
  const crlf = format('DO LANGUAGE GRAPH BEGIN INTEGER i = 0;\r\n  i = 1; END;', {}, { ...ED, eol: '\r\n' });
  assert.strictEqual(crlf, 'DO LANGUAGE GRAPH\r\nBEGIN INTEGER i = 0;\r\n  i = 1; END;\r\n');
  // Negative: a SQLScript body is laid out, and a format-off region still starts its own line
  assert.strictEqual(f('do begin x = 1; end;'), 'DO BEGIN\n    x = 1;\nEND;\n');
  assert.ok(f('do begin -- hanasql-format off\nx  =  1;\nend;').startsWith('DO BEGIN\n-- hanasql-format off\n'));
});

test('LANGUAGE R: an R line `end` inside the body does not close it', () => {
  const body = ['  n <- nrow(input1)', '  end', '  result <- head(input1, n)'];
  // the routine's END; is the first candidate followed by ';'
  const sql = f(['create procedure p language R as', 'begin', ...body, 'end;', 'select a from t;'].join('\n'));
  assert.ok(sql.includes(['BEGIN', ...body, 'END;', '', 'SELECT a'].join('\n')), sql);
  // an HDI artifact without ';': the last candidate
  const hdi = f(['PROCEDURE "P" (IN input1 "T") LANGUAGE RLANG AS', 'BEGIN', ...body, 'END'].join('\n'));
  assert.ok(hdi.endsWith(['BEGIN', ...body, 'END', ''].join('\n')), hdi);
  // two R routines in one file stay apart
  const two = f('create procedure p language R as\nbegin\n  a <- 1\nend;\ncreate procedure q language R as\nbegin\n  b <- 2\nend;');
  assert.ok(two.includes('BEGIN\n  a <- 1\nEND;\n\nCREATE PROCEDURE q\nLANGUAGE R\nAS\nBEGIN\n  b <- 2\nEND;\n'), two);
  // Negative: END without ';' before the next statement still closes the body when no later candidate follows
  assert.ok(f('create procedure p language R as\nbegin\n  a <- 1\nend\nselect a from t;').includes('BEGIN\n  a <- 1\nEND\nSELECT a\n'));
});

test('GRANT and REVOKE: privileges, FROM and WITH GRANT OPTION stay on the statement line', () => {
  assert.strictEqual(f('grant select,insert,update on sales.orders to reporting with grant option;'), 'GRANT SELECT, INSERT, UPDATE ON sales.orders TO reporting WITH GRANT OPTION;\n');
  assert.strictEqual(f('revoke update, select on sales.orders from reporting;'), 'REVOKE UPDATE, SELECT ON sales.orders FROM reporting;\n');
  assert.strictEqual(f('grant delete on t to r;', { keywordCase: 'lower' }), 'grant delete on t to r;\n');
  // inside a body
  assert.strictEqual(f('do begin grant select on t to r; end;'), 'DO BEGIN\n    GRANT SELECT ON t TO r;\nEND;\n');
  // Negative: the statement after it keeps its clause layout
  assert.strictEqual(f('grant select on t to r; select a, b from t;'), 'GRANT SELECT ON t TO r;\n\nSELECT\n    a,\n    b\nFROM t;\n');
});

test('CREATE AUDIT POLICY: the audit actions and EXCEPT stay on the statement line (sql-formatting.md §6.3)', () => {
  const same = (src: string): void => assert.strictEqual(f(src), `${src}\n`);
  same('CREATE AUDIT POLICY watch_reads AUDITING ALL SELECT ON sales.orders EXCEPT FOR "REPORT_USER" LEVEL INFO;');
  same('CREATE AUDIT POLICY p AUDITING ALL INSERT, SELECT, UPDATE, DELETE ON t FOR u LEVEL INFO;');
  same('CREATE /* reads */ AUDIT POLICY p AUDITING ALL SELECT ON t LEVEL INFO;');
  assert.deepStrictEqual(stableLines('create audit policy p auditing all actions except for u1, u2 level info;', { keywordCase: 'preserve' }), [
    'create audit policy p auditing all actions except for u1, u2 level info;',
  ]);
  // it is wrapped like any other line
  assert.deepStrictEqual(stableLines('CREATE AUDIT POLICY p AUDITING ALL SELECT, INSERT ON t LEVEL INFO;', { maxLineLength: 50 }), [
    'CREATE AUDIT POLICY p AUDITING ALL SELECT,',
    '    INSERT ON t LEVEL INFO;',
  ]);
  // Negative: the statement after it, and a query in another CREATE statement, keep their clause layout
  assert.deepStrictEqual(stableLines('CREATE AUDIT POLICY p AUDITING ALL SELECT ON t LEVEL INFO; SELECT a FROM t EXCEPT SELECT a FROM u;'), [
    'CREATE AUDIT POLICY p AUDITING ALL SELECT ON t LEVEL INFO;',
    '',
    'SELECT a',
    'FROM t',
    'EXCEPT',
    'SELECT a',
    'FROM u;',
  ]);
  assert.deepStrictEqual(stableLines('CREATE VIEW audit_v AS SELECT a FROM t EXCEPT SELECT a FROM u;'), [
    'CREATE VIEW audit_v AS',
    'SELECT a',
    'FROM t',
    'EXCEPT',
    'SELECT a',
    'FROM u;',
  ]);
});

test('GRANT and REVOKE: the words of privileges, object kinds and WITH ... OPTION follow keywordCase', () => {
  const lower = (sql: string): string => f(sql, { keywordCase: 'lower' });
  assert.strictEqual(lower('GRANT CATALOG READ, USER ADMIN, DATA ADMIN TO OPS WITH ADMIN OPTION;'), 'grant catalog read, user admin, data admin to OPS with admin option;\n');
  assert.strictEqual(lower('GRANT SELECT METADATA, DEBUG MODIFY, UNMASKED ON SCHEMA S TO R;'), 'grant select metadata, debug modify, unmasked on schema S to R;\n');
  assert.strictEqual(lower('GRANT ALL PRIVILEGES ON T TO R;'), 'grant all privileges on T to R;\n');
  assert.strictEqual(lower('GRANT ATTACH DEBUGGER TO U;'), 'grant attach debugger to U;\n');
  assert.strictEqual(lower('GRANT USAGE ON PSE TRUST_STORE TO U;'), 'grant usage on pse TRUST_STORE to U;\n');
  assert.strictEqual(lower('GRANT LINKED DATABASE ON REMOTE SOURCE SRC TO U;'), 'grant linked database on remote source SRC to U;\n');
  assert.strictEqual(lower('REVOKE R1 FROM U GRANTED BY ADMIN;'), 'revoke R1 from U granted by ADMIN;\n');
  assert.strictEqual(f('grant attach debugger to u with admin option;'), 'GRANT ATTACH DEBUGGER TO u WITH ADMIN OPTION;\n');
  // Negative: the object and the grantees are names, also when they are privilege words
  assert.strictEqual(lower('GRANT SELECT ON METADATA TO DEBUG, MONITOR WITH GRANT OPTION;'), 'grant select on METADATA to DEBUG, MONITOR with grant option;\n');
  assert.strictEqual(lower('GRANT SELECT ON ADMIN.LOG TO U;'), 'grant select on ADMIN.LOG to U;\n');
  // Negative: outside GRANT and REVOKE they are names
  assert.strictEqual(lower('SELECT DEBUG, ADMIN, METADATA FROM LOG;'), 'select\n    DEBUG,\n    ADMIN,\n    METADATA\nfrom LOG;\n');
});

test('CASE on the line of a clause or block header: WHEN and END are one level deeper (sql-formatting.md §6.4)', () => {
  const c = "case when c = 1 then 'x' else 'y' end";
  /** The lines from the one that ends with `CASE` to its `END`. */
  const lines = (indent: number, before: string, after: string): string => {
    const pad = ' '.repeat(indent);
    return `${before}CASE\n${pad}    WHEN c = 1 THEN 'x'\n${pad}    ELSE 'y'\n${pad}END${after}`;
  };
  const cases: ReadonlyArray<readonly [string, string]> = [
    [`select a from t order by ${c} desc, b;`, `SELECT a\nFROM t\n${lines(4, 'ORDER BY ', ' DESC, b;\n')}`],
    [`select a from t where b = ${c} and d = 2;`, `SELECT a\nFROM t\n${lines(4, 'WHERE b = ', '\n    AND d = 2;\n')}`],
    [`select a from t group by ${c}, b;`, `SELECT a\nFROM t\n${lines(4, 'GROUP BY ', ', b;\n')}`],
    [`select a from t group by a having max(${c}) > 'x';`, `SELECT a\nFROM t\nGROUP BY a\n${lines(4, 'HAVING MAX(', ") > 'x';\n")}`],
    [`select ${c} as x from t;`, lines(4, 'SELECT ', ' AS x\nFROM t;\n')],
    [
      `select row_number() over (partition by k order by ${c} desc, b) as rn from t;`,
      lines(4, 'SELECT ROW_NUMBER() OVER (PARTITION BY k ORDER BY ', ' DESC, b) AS rn\nFROM t;\n'),
    ],
    [`update t set a = ${c} where b = 1;`, `UPDATE t\n${lines(4, 'SET a = ', '\nWHERE b = 1;\n')}`],
    [`insert into t values (${c}, 2);`, `INSERT INTO t\n${lines(4, 'VALUES (', ', 2);\n')}`],
    // the line that closes a subquery is at the clause level too
    [`select coalesce((select a from u), ${c}) from t;`, `SELECT COALESCE((\n    SELECT a\n    FROM u\n${lines(4, '), ', ')\nFROM t;\n')}`],
    [
      `select * from hierarchy(source t start where a = ${c} cache);`,
      `SELECT *\nFROM HIERARCHY(\n    SOURCE t\n${lines(8, '    START WHERE a = ', '\n    CACHE\n);\n')}`,
    ],
    // the condition of a block
    [`do begin if ${c} = 'x' then n = 1; end if; end;`, `DO BEGIN\n${lines(8, '    IF ', " = 'x' THEN\n        n = 1;\n    END IF;\nEND;\n")}`],
    [
      `do begin if a = 1 then n = 1; elseif b = ${c} then n = 2; end if; end;`,
      `DO BEGIN\n    IF a = 1 THEN\n        n = 1;\n${lines(8, '    ELSEIF b = ', ' THEN\n        n = 2;\n    END IF;\nEND;\n')}`,
    ],
    [`do begin while a = ${c} do n = 1; end while; end;`, `DO BEGIN\n${lines(8, '    WHILE a = ', ' DO\n        n = 1;\n    END WHILE;\nEND;\n')}`],
    // Negative: the line is not at the level of a clause or header
    [`update t set a = ${c}, b = 2;`, `UPDATE t\nSET\n${lines(4, '    a = ', ',\n    b = 2;\n')}`],
    [`select a from t where d = 2 and b = ${c};`, `SELECT a\nFROM t\nWHERE d = 2\n${lines(4, '    AND b = ', ';\n')}`],
    [`select a from t inner join u on b = ${c};`, `SELECT a\nFROM t\nINNER JOIN u\n${lines(4, '    ON b = ', ';\n')}`],
    [`do begin lv = ${c}; end;`, `DO BEGIN\n${lines(4, '    lv = ', ';\nEND;\n')}`],
    [`call p(${c});`, lines(0, 'CALL p(', ');\n')],
    // Negative: the CASE starts its line
    [`select a from t order by -- first\n${c};`, `SELECT a\nFROM t\nORDER BY -- first\n${lines(4, '    ', ';\n')}`],
  ];
  for (const [src, expected] of cases) {
    const out = f(src);
    assert.strictEqual(out, expected);
    assert.strictEqual(f(out), out, `idempotent: ${src}`);
  }

  // embedded queries: relative to the clauses of the query
  const embedded = `begin lt = select a from t order by ${c}; end`;
  assert.ok(f(embedded).includes(lines(12, '        ORDER BY ', ';\n')));
  assert.ok(f(embedded, { embeddedQueryLayout: 'aligned' }).includes(lines(13, '         ORDER BY ', ';\n')));
  assert.ok(f(embedded, { embeddedQueryLayout: 'newLine' }).includes(lines(12, '        ORDER BY ', ';\n')));
});

test('a list that breaks after a CASE in its first item keeps the lines of the CASE at item level', () => {
  const c = 'case when c = 1 then 1 else 0 end';
  const item = (before: string, after: string): string => `    ${before}CASE\n        WHEN c = 1 THEN 1\n        ELSE 0\n    END${after}`;
  assert.strictEqual(f(`select ${c} as x, b from t;`), `SELECT\n${item('', ' AS x,\n    b\nFROM t;\n')}`);
  // lines before the CASE move with the item, lines after it stay
  assert.strictEqual(
    f(`select (select a from u) + ${c} + (select b from v), b from t;`),
    `SELECT\n    (\n        SELECT a\n        FROM u\n${item(') + ', ' + (\n        SELECT b\n        FROM v\n    ),\n    b\nFROM t;\n')}`
  );
  assert.strictEqual(f(`select a from t order by ${c} desc, b;`, { oneItemPerLine: ['orderBy'] }), `SELECT a\nFROM t\nORDER BY\n${item('', ' DESC,\n    b;\n')}`);
  assert.strictEqual(f(`insert into t values (${c}, 2);`, { oneItemPerLine: ['values'] }), `INSERT INTO t\nVALUES (\n${item('', ',\n    2\n);\n')}`);
  assert.strictEqual(f(`select ${c}, b from t;`, { commaPosition: 'leading' }), `SELECT\n${item('', '\n  , b\nFROM t;\n')}`);
});

test('the WHEN of a CASE expression in a MERGE is no WHEN MATCHED clause', () => {
  const src = 'merge into t using s on t.id = case when s.a = 1 then 1 end when matched then update set b = case when s.a = 1 then 1 end;';
  assert.strictEqual(
    f(src),
    [
      'MERGE INTO t',
      'USING s',
      'ON t.id = CASE',
      '        WHEN s.a = 1 THEN 1',
      '    END',
      'WHEN MATCHED THEN UPDATE SET b = CASE',
      '        WHEN s.a = 1 THEN 1',
      '    END;',
      '',
    ].join('\n')
  );
  assert.strictEqual(
    f(src, { caseLayout: 'inline' }),
    'MERGE INTO t\nUSING s\nON t.id = CASE WHEN s.a = 1 THEN 1 END\nWHEN MATCHED THEN UPDATE SET b = CASE WHEN s.a = 1 THEN 1 END;\n'
  );
});

test('caseLayout: inline keeps a CASE on the line of its clause', () => {
  const c = 'CASE WHEN c = 1 THEN 1 ELSE 0 END';
  assert.strictEqual(
    f(`select ${c}, b from t where b = ${c} and d = 2 order by ${c} desc, b;`, { caseLayout: 'inline' }),
    `SELECT\n    ${c},\n    b\nFROM t\nWHERE b = ${c}\n    AND d = 2\nORDER BY ${c} DESC, b;\n`
  );
});

/** The lines of a `DO` block that holds `body`, without its first and last line. */
const inBlock = (body: string, opts: PartialFormatterOptions = {}): string[] => {
  const out = f(`do begin ${body} m = 1; end;`, opts);
  assert.strictEqual(f(out, opts), out);
  const lines = out.split('\n');
  assert.deepStrictEqual([lines[0], ...lines.slice(-3)], ['DO BEGIN', '    m = 1;', 'END;', ''], out);
  return lines.slice(1, -3);
};

const COMPOUND: readonly (readonly [source: string, lines: readonly string[]])[] = [
  ['if :n = 1 then n = 2; elseif :n = 2 then n = 3; else resignal; end if;', ['IF :n = 1 THEN', '    n = 2;', 'ELSEIF :n = 2 THEN', '    n = 3;', 'ELSE', '    RESIGNAL;', 'END IF;']],
  ['while :n < 3 do n = :n + 1; end while;', ['WHILE :n < 3 DO', '    n = :n + 1;', 'END WHILE;']],
  ['for i in 1..2 do n = :i; end for;', ['FOR i IN 1..2 DO', '    n = :i;', 'END FOR;']],
  ['loop break; end loop;', ['LOOP', '    BREAK;', 'END LOOP;']],
  ['case :n when 1 then n = 2; else n = 3; end case;', ['CASE :n', '    WHEN 1 THEN', '        n = 2;', '    ELSE', '        n = 3;', 'END CASE;']],
];

test('a compound statement opens its block as the action of a handler and after annotations (sql-formatting.md §6.2)', () => {
  const headers = [
    ['declare exit handler for sqlexception', 'DECLARE EXIT HANDLER FOR SQLEXCEPTION'],
    ['declare continue handler for sql_error_code 301, stock_low, "Low"', 'DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, stock_low, "Low"'],
    ["@AnalyzerSuppress('X')", "@AnalyzerSuppress('X')"],
    ["@pushscope(@AnalyzerSuppress('X', 'Y')) @AnalyzerSuppress('Z')", "@pushscope(@AnalyzerSuppress('X', 'Y')) @AnalyzerSuppress('Z')"],
    ["@AnalyzerSuppress('X') declare exit handler for sqlexception @AnalyzerSuppress('Y')", "@AnalyzerSuppress('X') DECLARE EXIT HANDLER FOR SQLEXCEPTION @AnalyzerSuppress('Y')"],
  ];
  const indent = (lines: readonly string[], level: number): string[] => lines.map((l) => ' '.repeat(4 * level) + l);
  for (const [source, header] of headers) {
    for (const [statement, lines] of COMPOUND) {
      const expected = [header, ...lines];
      assert.deepStrictEqual(inBlock(`${source} ${statement}`), indent(expected, 1));
      assert.deepStrictEqual(inBlock(`${source}\n\n${statement}`), indent(expected, 1));
      assert.deepStrictEqual(inBlock(`${source} ${statement}`, { beginOnNewLine: false, trailingSemicolon: 'add' }), indent(expected, 1));
      assert.deepStrictEqual(
        inBlock(`if :n = 0 then ${source} ${statement} end if;`),
        [...indent(['IF :n = 0 THEN'], 1), ...indent(expected, 2), ...indent(['END IF;'], 1)]
      );
    }
  }
});

test('comments between a handler header or an annotation and its compound statement keep their place', () => {
  assert.deepStrictEqual(inBlock('declare exit handler for sqlexception -- why\nloop break; end loop;'), [
    '    DECLARE EXIT HANDLER FOR SQLEXCEPTION -- why',
    '    LOOP',
    '        BREAK;',
    '    END LOOP;',
  ]);
  assert.deepStrictEqual(inBlock("@AnalyzerSuppress('X')\n-- why\nloop break; end loop;"), [
    "    @AnalyzerSuppress('X')",
    '    -- why',
    '    LOOP',
    '        BREAK;',
    '    END LOOP;',
  ]);
});

test('blankLinesBetweenStatements puts no blank line between a header and its compound statement', () => {
  const out = f("do begin @AnalyzerSuppress('X') loop break; end loop; declare exit handler for sqlexception loop break; end loop; end;", {
    blankLinesBetweenStatements: 1,
  });
  assert.strictEqual(
    out,
    [
      'DO BEGIN',
      "    @AnalyzerSuppress('X')",
      '    LOOP',
      '        BREAK;',
      '    END LOOP;',
      '',
      '    DECLARE EXIT HANDLER FOR SQLEXCEPTION',
      '    LOOP',
      '        BREAK;',
      '    END LOOP;',
      'END;',
      '',
    ].join('\n')
  );
});

test('handler actions and annotated statements that are no compound statements keep their layout', () => {
  const kept = [
    'DECLARE EXIT HANDLER FOR SQLEXCEPTION n = 2;',
    'DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301, stock_low RESIGNAL;',
    'DECLARE EXIT HANDLER FOR SQLEXCEPTION n = IFNULL(:n, 1);',
    'DECLARE stock_low CONDITION FOR SQL_ERROR_CODE 10010;',
    "@AnalyzerSuppress('X') n = 2;",
    "@AnalyzerSuppress('X') @AnalyzerSuppress('Y') DECLARE a INT;",
  ];
  for (const line of kept) assert.deepStrictEqual(inBlock(line), [`    ${line}`]);
  // the `FOR` of a cursor and of a query and the `CASE` of an expression open no block
  assert.deepStrictEqual(inBlock("@AnalyzerSuppress('X') declare cursor c for select a from t for update;"), [
    "    @AnalyzerSuppress('X') DECLARE CURSOR c FOR",
    '    SELECT a',
    '    FROM t FOR UPDATE;',
  ]);
  assert.deepStrictEqual(inBlock('declare exit handler for sqlexception n = case when :n = 1 then 2 end;'), [
    '    DECLARE EXIT HANDLER FOR SQLEXCEPTION n = CASE',
    '        WHEN :n = 1 THEN 2',
    '    END;',
  ]);
  assert.deepStrictEqual(inBlock('declare exit handler for sqlexception begin n = 1; end;'), [
    '    DECLARE EXIT HANDLER FOR SQLEXCEPTION',
    '    BEGIN',
    '        n = 1;',
    '    END;',
  ]);
});

test('trailingSemicolon: add ends no run of annotations that no statement follows (sql-formatting.md §8.3)', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const same = (text: string, opts: PartialFormatterOptions = add): void => assert.strictEqual(f(text, opts), text);
  for (const run of ['@popscope()', "@AnalyzerSuppress('X') @popscope()", '@popscope() -- why', '@popscope() /* why */', '@marker']) {
    same(`DO BEGIN\n    n = 2;\n    ${run}\nEND;\n`);
    same(`DO BEGIN\n    ${run}\nEND;\n`);
    same(`DO BEGIN\n    IF :n = 1 THEN\n        n = 2;\n        ${run}\n    ELSEIF :n = 2 THEN\n        n = 3;\n        ${run}\n    ELSE\n        n = 4;\n        ${run}\n    END IF;\nEND;\n`);
    same(`DO BEGIN\n    CASE :n\n        WHEN 1 THEN\n            n = 2;\n            ${run}\n        WHEN 2 THEN\n            n = 3;\n            ${run}\n    END CASE;\nEND;\n`);
    same(`n = 2;\n${run}\n`, { ...add, blankLinesBetweenTopLevelStatements: 0 });
  }
  same('DO BEGIN\n    @popscope()\n    -- why\nEND;\n');
  same('DO BEGIN\n    @popscope()\n-- hanasql-format off\n    n   = 2;\n-- hanasql-format on\nEND;\n');
  same('DO BEGIN\n    DECLARE EXIT HANDLER FOR SQLEXCEPTION\nEND;\n');
  // the blocks around the annotation still get their `;`
  assert.strictEqual(f('do begin if :n = 1 then n = 2 @popscope() end if end', add).split('\n').slice(-3).join('\n'), '    END IF;\nEND;\n');
  assert.strictEqual(f('do begin loop break; @popscope() end loop end', add), 'DO BEGIN\n    LOOP\n        BREAK;\n        @popscope()\n    END LOOP;\nEND;\n');
});

test('trailingSemicolon: add ends a statement after annotations and before a block keyword', () => {
  const add = { trailingSemicolon: 'add' } as const;
  for (const run of ['', "@AnalyzerSuppress('X') ", "@pushscope(@AnalyzerSuppress('X')) @AnalyzerSuppress('Y') ", 'DECLARE EXIT HANDLER FOR SQLEXCEPTION ']) {
    const out = f(`do begin if :n = 1 then ${run}n = 2 elseif :n = 2 then ${run}n = 3 else ${run}n = 4 end if; ${run}n = 5 end`, add);
    assert.strictEqual(
      out,
      ['DO BEGIN', '    IF :n = 1 THEN', `        ${run}n = 2;`, '    ELSEIF :n = 2 THEN', `        ${run}n = 3;`, '    ELSE', `        ${run}n = 4;`, '    END IF;', `    ${run}n = 5;`, 'END;', ''].join('\n')
    );
    assert.strictEqual(f(out, add), out);
    assert.strictEqual(f(`${run}n = 2`, add), `${run}n = 2;\n`);
  }
});

test('no blank line between CASE and its first WHEN, whatever blankLinesBetweenStatements is (sql-formatting.md §8.2)', () => {
  const src = (gap: string): string =>
    `do begin n = 1; case :n${gap}when 1 then n = 2; when 2 then n = 3; else n = 4; end case; if :n = 1 then n = 2; elseif :n = 2 then n = 3; else n = 4; end if; end;`;
  for (const blank of [-1, 0, 1, 2]) {
    const opts = { blankLinesBetweenStatements: blank };
    const gap = Array<string>(Math.max(0, blank)).fill('');
    const expected = [
      'DO BEGIN', '    n = 1;', ...gap,
      '    CASE :n', '        WHEN 1 THEN', '            n = 2;', ...gap, '        WHEN 2 THEN', '            n = 3;', ...gap, '        ELSE', '            n = 4;', '    END CASE;', ...gap,
      '    IF :n = 1 THEN', '        n = 2;', ...gap, '    ELSEIF :n = 2 THEN', '        n = 3;', ...gap, '    ELSE', '        n = 4;', '    END IF;',
      'END;', '',
    ].join('\n');
    for (const g of [' ', '\n', '\n\n\n']) assert.strictEqual(f(src(g), opts), expected);
    assert.strictEqual(f(expected, opts), expected);
    // a searched CASE, and a comment before the first WHEN
    assert.match(f('do begin n = 1; case\n\nwhen :n = 1 then n = 2; end case; end;', opts), /CASE\n {8}WHEN :n = 1 THEN\n/);
    assert.match(f('do begin n = 1; case :n\n\n-- why\n\nwhen 1 then n = 2; end case; end;', opts), /CASE :n\n *-- why\n {8}WHEN 1 THEN\n/);
  }
  // the option for block edges decides whether blank lines of the source stay, as after THEN
  const edges = { blankLinesBetweenStatements: 1, removeBlankLinesAtBlockEdges: false };
  assert.match(f(src(' '), edges), /CASE :n\n {8}WHEN 1/);
  assert.match(f(src('\n\n'), edges), /CASE :n\n\n {8}WHEN 1/);
});

test('trailingSemicolon: add adds nothing after an unclosed literal, comment or format-off region (sql-formatting.md §8.3)', () => {
  const add = { trailingSemicolon: 'add' } as const;
  for (const open of ["'abc", "N'abc", "'", "'a''", "'''", '"abc', '"a""', '/* why', '/*/', '/* a\n   b']) {
    const out = f(`select a, ${open}`, add);
    assert.ok(out.endsWith(`${open}\n`), out);
    for (const opts of [add, {}, { ...add, maxLineLength: 20 }] as const) {
      const once = f(`select a, ${open}\n\n`, opts);
      assert.strictEqual(f(once, opts), once);
    }
  }
  for (const src of ['select 1\nfrom t\n-- hanasql-format off\nfoo   bar', 'select 1\nfrom t\n-- hanasql-format off', "select 1\nfrom t\n-- hanasql-format off\n'-- hanasql-format on"]) {
    const out = f(src, add);
    assert.strictEqual(out, src.replace('select 1\nfrom', 'SELECT 1\nFROM') + '\n');
    assert.strictEqual(f(out, add), out);
  }
  // Negative: closed ones, also with doubled quotes, still get their `;`
  for (const closed of ["'abc'", "''", "''''", "'a'''", "N'a'", '"abc"', '"a"""']) {
    const out = f(`select a, ${closed}`, add);
    assert.ok(out.endsWith(`${closed};\n`), out);
    assert.strictEqual(f(out, add), out);
  }
  assert.match(f('select 1 /* why */', add), /;/);
  assert.match(f('select 1\n-- hanasql-format off\nfoo\n-- hanasql-format on', add), /on\n *;\n$/);
});

test('an unclosed block comment does not grow, an unclosed quoted identifier keeps its last character', () => {
  assert.strictEqual(f('select 1 from t;\n\n/* why\n\n'), 'SELECT 1\nFROM t;\n\n/* why\n');
  assert.strictEqual(f('select "ABCD', { identifierQuotes: 'removeUnnecessary' }), 'SELECT "ABCD\n');
  assert.strictEqual(f('select "ABCD"', { identifierQuotes: 'removeUnnecessary' }), f('select ABCD'));
});

test('trailingSemicolon: add cases END as a keyword after a statement that ends with a dot', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const out = f('begin\n    ...\nend', add);
  assert.strictEqual(out, 'BEGIN\n    ...;\nEND;\n');
  assert.strictEqual(f(out, add), out);
});

/** Formats `src`, checks that a second pass changes nothing, and returns the lines without the final line break. */
const stableLines = (src: string, opts: PartialFormatterOptions = {}): string[] => {
  const out = f(src, opts);
  assert.strictEqual(f(out, opts), out);
  return out.trimEnd().split('\n');
};

test('a line after a comment inside parentheses is indented as a continuation line (sql-formatting.md §4.6)', () => {
  assert.deepStrictEqual(stableLines('call load_orders(first_table, -- staging\nsecond_table, third_table);'), [
    'CALL load_orders(first_table, -- staging',
    '        second_table, third_table);',
  ]);
  // one level per open parenthesis of the line, back to the outer one after the `)`; a `)` is at the indent of its line
  assert.deepStrictEqual(stableLines('call p(f(1, -- a\n:b), -- b\n-- c\nd -- d\n);'), [
    'CALL p(f(1, -- a',
    '            :b), -- b',
    '        -- c',
    '        d -- d',
    ');',
  ]);
  // the item of a list that breaks later, and what is nested in the line after the comment
  assert.deepStrictEqual(stableLines('select f(a, -- x\nb, (select 1 from u), case when c = 1 then 2 end) as n, d from t;'), [
    'SELECT',
    '    f(a, -- x',
    '            b, (',
    '                SELECT 1',
    '                FROM u',
    '            ), CASE',
    '                WHEN c = 1 THEN 2',
    '            END) AS n,',
    '    d',
    'FROM t;',
  ]);
  assert.deepStrictEqual(stableLines('select a from t where a in (1, -- x\n2 -- y\n) and b = 1;'), [
    'SELECT a',
    'FROM t',
    'WHERE a IN (1, -- x',
    '        2 -- y',
    ')',
    '    AND b = 1;',
  ]);
});

test('a line after a comment follows a parenthesis that the wrap moves to a continuation line', () => {
  assert.deepStrictEqual(stableLines('call p(first_value_of_all, second_value_of_all, f(a, -- x\nb), c);', { maxLineLength: 40 }), [
    'CALL p(first_value_of_all,',
    '        second_value_of_all, f(a, -- x',
    '            b), c);',
  ]);
});

test('a comment inside parentheses changes no indent when it ends no line, or in a list with an indent of its own', () => {
  assert.deepStrictEqual(stableLines('call p(a, /* x */ b);'), ['CALL p(a, /* x */ b);']);
  assert.deepStrictEqual(stableLines('create table t (a int, -- x\nb int);'), ['CREATE TABLE t (', '    a INT, -- x', '    b INT', ');']);
  assert.deepStrictEqual(stableLines('select a from t where a in (select b -- x\nfrom u);'), [
    'SELECT a',
    'FROM t',
    'WHERE a IN (',
    '    SELECT b -- x',
    '    FROM u',
    ');',
  ]);
});

test('SELECT after a WITH list or a set operator stays at the clause level after comments (sql-formatting.md §8.1)', () => {
  const query = (comments: string[], trailing = ''): string[] => [
    'WITH a AS (',
    '    SELECT 1 AS n',
    '    FROM t',
    `)${trailing}`,
    ...comments,
    'SELECT',
    '    n,',
    '    2 AS m',
    'FROM a',
    `UNION ALL${trailing}`,
    ...comments,
    'SELECT',
    '    n,',
    '    3',
    'FROM b;',
  ];
  for (const [comments, trailing] of [[[], ''], [['-- one'], ''], [['-- one', '/* two */'], ''], [[], ' -- end'], [['-- one'], ' -- end']] as [string[], string][]) {
    const expected = query(comments, trailing);
    assert.deepStrictEqual(stableLines(expected.map((l) => l.trim()).join('\n')), expected);
    // inside a block, as the query of a table variable
    const embedded = stableLines(`do begin lt = ${expected.join('\n')} end;`, { embeddedQueryLayout: 'newLine' });
    assert.deepStrictEqual(embedded.slice(2, -1), expected.map((l) => `        ${l}`));
  }
});

test('comments between common table expressions do not change their level', () => {
  assert.deepStrictEqual(stableLines('with a as (select 1 from t), -- x\n-- y\nb as (select 2 from t) select n from a;'), [
    'WITH a AS (',
    '    SELECT 1',
    '    FROM t',
    '), -- x',
    '-- y',
    'b AS (',
    '    SELECT 2',
    '    FROM t',
    ')',
    'SELECT n',
    'FROM a;',
  ]);
});

test('a comment before another clause keyword keeps the indent of the clause before it (sql-formatting.md §11)', () => {
  assert.deepStrictEqual(stableLines('select a from t\n-- x\nwhere a = 1;'), ['SELECT a', 'FROM t', '    -- x', 'WHERE a = 1;']);
});

test('AS HEADER ONLY ON INVALID is part of the routine header (sql-formatting.md §6.1)', () => {
  const src = 'create function f returns table (a int) as HEADER only on INVALID begin return select a from t; end;';
  const body = ['    RETURN SELECT a', '        FROM t;', 'END;'];
  const header = ['CREATE FUNCTION f', 'RETURNS TABLE (a INT)'];
  assert.deepStrictEqual(stableLines(src), [...header, 'AS HEADER ONLY ON INVALID', 'BEGIN', ...body]);
  assert.deepStrictEqual(stableLines(src, { beginOnNewLine: false }), [...header, 'AS HEADER ONLY ON INVALID BEGIN', ...body]);
  assert.deepStrictEqual(stableLines(src.replace('only on', 'only -- x\non')), [...header, 'AS HEADER ONLY -- x', 'ON INVALID', 'BEGIN', ...body]);
  // without a body, and headerless with `trailingSemicolon: add`: the root statement gets no `;`
  assert.deepStrictEqual(stableLines('create procedure p as HEADER only; select 1 from t;').slice(0, 3), ['CREATE PROCEDURE p', 'AS HEADER ONLY;', '']);
  assert.strictEqual(stableLines(src.replace('create ', '').replace(/;$/, ''), { trailingSemicolon: 'add' }).pop(), 'END');
});

test('declarations between AS and BEGIN keep their own lines, also when they are named HEADER or ONLY', () => {
  assert.deepStrictEqual(stableLines('create procedure p as header int; only int; begin only = 1; end;'), [
    'CREATE PROCEDURE p',
    'AS',
    '    header INT;',
    '    ONLY INT;',
    '',
    'BEGIN',
    '    ONLY = 1;',
    'END;',
  ]);
});

test('the block of an SQL FUNCTION in an embedded query is placed from its BEGIN (sql-formatting.md §6.2)', () => {
  const src = 'do begin lt = select a from sql function returns table (a int) begin if 1 = 1 then n = 1; end if; ' +
    'return select a from sql function returns table (a int) begin return select 1 as a from t; end; end where a > 0; n = 2; end;';
  assert.deepStrictEqual(stableLines(src), [
    'DO BEGIN',
    '    lt = SELECT a',
    '        FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '        BEGIN',
    '            IF 1 = 1 THEN',
    '                n = 1;',
    '            END IF;',
    '            RETURN SELECT a',
    '                FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '                BEGIN',
    '                    RETURN SELECT 1 AS a',
    '                        FROM t;',
    '                END;',
    '        END',
    '        WHERE a > 0;',
    '    n = 2;',
    'END;',
  ]);
  assert.deepStrictEqual(stableLines(src, { embeddedQueryLayout: 'aligned' }), [
    'DO BEGIN',
    '    lt = SELECT a',
    '         FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '         BEGIN',
    '             IF 1 = 1 THEN',
    '                 n = 1;',
    '             END IF;',
    '             RETURN SELECT a',
    '                    FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '                    BEGIN',
    '                        RETURN SELECT 1 AS a',
    '                               FROM t;',
    '                    END;',
    '         END',
    '         WHERE a > 0;',
    '    n = 2;',
    'END;',
  ]);
});

test('BEGIN of an SQL FUNCTION: new line layout, BEGIN on the line of FROM, comments before it', () => {
  const src = (gap: string): string => `do begin lt = select a from sql function returns table (a int)${gap}begin return 1; end; n = 2; end;`;
  const from = '        FROM SQL FUNCTION RETURNS TABLE (a INT)';
  const body = ['            RETURN 1;', '        END;', '    n = 2;', 'END;'];
  assert.deepStrictEqual(stableLines(src(' '), { embeddedQueryLayout: 'newLine' }), ['DO BEGIN', '    lt =', '        SELECT a', from, '        BEGIN', ...body]);
  assert.deepStrictEqual(stableLines(src(' '), { beginOnNewLine: false }), ['DO BEGIN', '    lt = SELECT a', `${from} BEGIN`, ...body]);
  assert.deepStrictEqual(stableLines(src(' -- x\n-- y\n')), ['DO BEGIN', '    lt = SELECT a', `${from} -- x`, '        -- y', '        BEGIN', ...body]);
});

test('the block of an SQL FUNCTION outside an embedded query stays at the level of the statement', () => {
  assert.deepStrictEqual(stableLines('begin insert into u select a from sql function returns table (a int) begin return 1; end; n = 2; end;'), [
    'BEGIN',
    '    INSERT INTO u',
    '    SELECT a',
    '    FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '    BEGIN',
    '        RETURN 1;',
    '    END;',
    '    n = 2;',
    'END;',
  ]);
});

/** An `SQL FUNCTION` block without the word that follows its `END`. */
const SQL_FUNCTION = 'sql function returns table (a int) begin return select 1 as a from t; end';

test('trailingSemicolon: add puts no ; after the END of an SQL FUNCTION when the query goes on (sql-formatting.md §8.3)', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const head = ['SELECT a', 'FROM SQL FUNCTION RETURNS TABLE (a INT)', 'BEGIN', '    RETURN SELECT 1 AS a', '        FROM t;'];
  for (const [next, expected] of [
    ['where a > 0', ['END', 'WHERE a > 0;']],
    ['-- note\nwhere a > 0', ['END -- note', 'WHERE a > 0;']],
    ['group by a', ['END', 'GROUP BY a;']],
    ['order by a', ['END', 'ORDER BY a;']],
    ['limit 1', ['END', 'LIMIT 1;']],
    ['union all select b from u', ['END', 'UNION ALL', 'SELECT b', 'FROM u;']],
    ['x where x.a > 0', ['END x', 'WHERE x.a > 0;']],
    ['as "x" where a > 0', ['END AS "x"', 'WHERE a > 0;']],
    ['"x" where a > 0', ['END "x"', 'WHERE a > 0;']],
    [', u', ['END, u;']],
    ['with hint(no_join)', ['END WITH HINT(no_join);']],
    ['for update', ['END FOR UPDATE;']],
    ['for system_time as of 1', ['END FOR system_time AS OF 1;']],
  ] as const) {
    assert.deepStrictEqual(stableLines(`select a from ${SQL_FUNCTION} ${next}`, add), [...head, ...expected], next);
  }
  assert.deepStrictEqual(stableLines(`select a from u join ${SQL_FUNCTION} x on x.a = u.a`, add).slice(-2), ['END x', '    ON x.a = u.a;']);
});

test('a join after the END of an SQL FUNCTION is laid out as after a table name (sql-formatting.md §6.2)', () => {
  const src = `select x.a from ${SQL_FUNCTION} x join stock s on x.a = s.a and x.a > 0 left outer join ${SQL_FUNCTION} y on y.a = s.a or y.a = 1 where x.a < 9 and s.a > 1`;
  const block = ['BEGIN', '    RETURN SELECT 1 AS a', '        FROM t;'];
  const query = [
    'FROM SQL FUNCTION RETURNS TABLE (a INT)',
    ...block,
    'END x',
    'JOIN stock s',
    '    ON x.a = s.a',
    '    AND x.a > 0',
    'LEFT OUTER JOIN SQL FUNCTION RETURNS TABLE (a INT)',
    ...block,
    'END y',
    '    ON y.a = s.a',
    '    OR y.a = 1',
    'WHERE x.a < 9',
    '    AND s.a > 1;',
  ];
  for (const trailingSemicolon of ['preserve', 'add'] as const) {
    const end = trailingSemicolon === 'add' ? '' : ';';
    assert.deepStrictEqual(stableLines(src + end, { trailingSemicolon }), ['SELECT x.a', ...query]);
    const embedded = `do begin lt = ${src}; n = 2${end} end${end}`;
    assert.deepStrictEqual(stableLines(embedded, { trailingSemicolon }), [
      'DO BEGIN', '    lt = SELECT x.a', ...query.map((line) => `        ${line}`), '    n = 2;', 'END;',
    ]);
  }
  // the subquery in parentheses has the same layout
  assert.deepStrictEqual(stableLines(`select * from (${src}) z;`), [
    'SELECT *', 'FROM (', '    SELECT x.a', ...query.slice(0, -1).map((line) => `    ${line}`), '        AND s.a > 1', ') z;',
  ]);
});

test('a cursor of a routine header over an SQL FUNCTION: the declarations go on after it', () => {
  const src = `procedure "p" as cursor c for select x.a from ${SQL_FUNCTION} x join u on x.a = u.a; n int; begin n = 1; end`;
  assert.deepStrictEqual(stableLines(src, { trailingSemicolon: 'add' }), [
    'PROCEDURE "p"',
    'AS',
    '    CURSOR c FOR',
    '    SELECT x.a',
    '    FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '    BEGIN',
    '        RETURN SELECT 1 AS a',
    '            FROM t;',
    '    END x',
    '    JOIN u',
    '        ON x.a = u.a;',
    '    n INT;',
    '',
    'BEGIN',
    '    n = 1;',
    'END',
  ]);
});

test('trailingSemicolon: add and an SQL FUNCTION in an embedded query, in another one and in parentheses', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const src = 'do begin lt = select a from sql function returns table (a int) begin ' +
    `return select a from ${SQL_FUNCTION} where a > 1 end where a > 0 end`;
  assert.deepStrictEqual(stableLines(src, add), [
    'DO BEGIN',
    '    lt = SELECT a',
    '        FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '        BEGIN',
    '            RETURN SELECT a',
    '                FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '                BEGIN',
    '                    RETURN SELECT 1 AS a',
    '                        FROM t;',
    '                END',
    '                WHERE a > 1;',
    '        END',
    '        WHERE a > 0;',
    'END;',
  ]);
  const body = 'sql function returns table (a int) begin if 1 = 1 then n = 1; end if; return select a from t; end';
  for (const query of [
    `select * from (select a from ${SQL_FUNCTION}) x;`,
    `select * from (select a from ${SQL_FUNCTION} y where a > 0) x;`,
    `do begin lt = select * from (select a from ${body} y where a > 0) x; end;`,
  ]) {
    assert.deepStrictEqual(stableLines(query, add), stableLines(query), query);
  }
});

test('trailingSemicolon: add still ends a statement after the END of an SQL FUNCTION', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const inBlock = (next: string): string[] => stableLines(`do begin lt = select a from ${SQL_FUNCTION} ${next} end`, add).slice(6);
  for (const [next, expected] of [
    ['', []],
    ['n = 2', ['    n = 2;']],
    ['"n" := 2', ['    "n" := 2;']],
    ['n[1] = 2', ['    n[1] = 2;']],
    [':lt.delete(1)', ['    :lt.delete(1);']],
    ['select 1 from t', ['    SELECT 1', '    FROM t;']],
    ['with w as (select 1 from t) select 1 from w', ['    WITH w AS (', '        SELECT 1', '        FROM t', '    )', '    SELECT 1', '    FROM w;']],
    ['if 1 = 1 then n = 1 end if', ['    IF 1 = 1 THEN', '        n = 1;', '    END IF;']],
    ['for i in 1..2 do n = 1 end for', ['    FOR i IN 1..2 DO', '        n = 1;', '    END FOR;']],
    ['for r as c do n = 1 end for', ['    FOR r AS c DO', '        n = 1;', '    END FOR;']],
  ] as const) {
    assert.deepStrictEqual(inBlock(next), ['        END;', ...expected, 'END;'], next);
  }
  assert.ok(stableLines(`do begin if 1 = 1 then lt = select a from ${SQL_FUNCTION} else n = 1 end if end`, add).includes('            END;'));
  // the `END` of a block outside a query ends its statement, whatever follows
  assert.deepStrictEqual(stableLines('begin begin n = 1; end x end', add), ['BEGIN', '    BEGIN', '        n = 1;', '    END;', '    x;', 'END;']);
});

test('the statement after a query with two SQL FUNCTION blocks is at its own level (sql-formatting.md §6.2)', () => {
  const src = `do begin lt = select a from ${SQL_FUNCTION} union select a from ${SQL_FUNCTION}; n = 2; end;`;
  for (const embeddedQueryLayout of ['hanging', 'aligned', 'newLine'] as const) {
    assert.deepStrictEqual(stableLines(src, { embeddedQueryLayout }).slice(-2), ['    n = 2;', 'END;']);
  }
});

test('the block of an SQL FUNCTION in a subquery in FROM is placed from the clauses of the subquery (sql-formatting.md §6.2)', () => {
  const src = `do begin lt = select * from (select a from ${SQL_FUNCTION} where a > 0) x; n = 2; end;`;
  assert.deepStrictEqual(stableLines(src), [
    'DO BEGIN',
    '    lt = SELECT *',
    '        FROM (',
    '            SELECT a',
    '            FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '            BEGIN',
    '                RETURN SELECT 1 AS a',
    '                    FROM t;',
    '            END',
    '            WHERE a > 0',
    '        ) x;',
    '    n = 2;',
    'END;',
  ]);
  assert.deepStrictEqual(stableLines(src, { embeddedQueryLayout: 'aligned' }), [
    'DO BEGIN',
    '    lt = SELECT *',
    '         FROM (',
    '             SELECT a',
    '             FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '             BEGIN',
    '                 RETURN SELECT 1 AS a',
    '                        FROM t;',
    '             END',
    '             WHERE a > 0',
    '         ) x;',
    '    n = 2;',
    'END;',
  ]);
  assert.deepStrictEqual(stableLines(src, { beginOnNewLine: false }).slice(4, 6), [
    '            FROM SQL FUNCTION RETURNS TABLE (a INT) BEGIN',
    '                RETURN SELECT 1 AS a',
  ]);
});

test('an SQL FUNCTION in the condition of an IF, with an IF in its body', () => {
  const src = 'do begin if exists (select a from sql function returns table (a int) begin if 1 = 1 then return 1; end if; return 2; end) then n = 1; end if; n = 2; end;';
  assert.deepStrictEqual(stableLines(src), [
    'DO BEGIN',
    '    IF EXISTS (',
    '        SELECT a',
    '        FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '        BEGIN',
    '            IF 1 = 1 THEN',
    '                RETURN 1;',
    '            END IF;',
    '            RETURN 2;',
    '        END',
    '    ) THEN',
    '        n = 1;',
    '    END IF;',
    '    n = 2;',
    'END;',
  ]);
});

test('an SQL FUNCTION in parentheses inside another one, in its body and in the value of a parameter', () => {
  const src = `do begin lt = select a from sql function (in b int => (select a from ${SQL_FUNCTION})) returns table (a int) begin ` +
    `return select a from (select a from ${SQL_FUNCTION} y) z end for update; n = 2 end;`;
  assert.deepStrictEqual(stableLines(src, { trailingSemicolon: 'add' }), [
    'DO BEGIN',
    '    lt = SELECT a',
    '        FROM SQL FUNCTION (IN b INT => (',
    '            SELECT a',
    '            FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '            BEGIN',
    '                RETURN SELECT 1 AS a',
    '                    FROM t;',
    '            END',
    '        )) RETURNS TABLE (a INT)',
    '        BEGIN',
    '            RETURN SELECT a',
    '                FROM (',
    '                    SELECT a',
    '                    FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '                    BEGIN',
    '                        RETURN SELECT 1 AS a',
    '                            FROM t;',
    '                    END y',
    '                ) z;',
    '        END FOR UPDATE;',
    '    n = 2;',
    'END;',
  ]);
});

test('an SQL FUNCTION in parentheses without a query, with comments, in a list that breaks and on a wrapped line', () => {
  assert.deepStrictEqual(stableLines('select b from (t join sql function returns table (a int) -- c\n-- d\nbegin -- e\n-- f\nreturn 1; end x on x.a = t.a) where b > 0;'), [
    'SELECT b',
    'FROM (t JOIN SQL FUNCTION RETURNS TABLE (a INT) -- c',
    '    -- d',
    '    BEGIN -- e',
    '        -- f',
    '        RETURN 1;',
    '    END x ON x.a = t.a)',
    'WHERE b > 0;',
  ]);
  assert.deepStrictEqual(stableLines(`select (select a from ${SQL_FUNCTION}), b from t;`), [
    'SELECT',
    '    (',
    '        SELECT a',
    '        FROM SQL FUNCTION RETURNS TABLE (a INT)',
    '        BEGIN',
    '            RETURN SELECT 1 AS a',
    '                FROM t;',
    '        END',
    '    ),',
    '    b',
    'FROM t;',
  ]);
  assert.deepStrictEqual(stableLines(`call list_orders(first_value, second_value, (select a from ${SQL_FUNCTION}));`, { maxLineLength: 40 }), [
    'CALL list_orders(first_value,',
    '        second_value, (',
    '            SELECT a',
    '            FROM SQL FUNCTION RETURNS',
    '                TABLE (a INT)',
    '            BEGIN',
    '                RETURN SELECT 1 AS a',
    '                    FROM t;',
    '            END',
    '        ));',
  ]);
});

test('BEGIN in parentheses without SQL FUNCTION opens no block', () => {
  assert.deepStrictEqual(stableLines('select a from (select begin from t) x where a > 0;'), [
    'SELECT a', 'FROM (', '    SELECT BEGIN', '    FROM t', ') x', 'WHERE a > 0;',
  ]);
});

test('trailingSemicolon: add puts no ; after a headerless HDI routine with an SQL FUNCTION in a subquery (sql-formatting.md §8.3)', () => {
  const add = { trailingSemicolon: 'add' } as const;
  const query = `select * from (select a from ${SQL_FUNCTION}) x`;
  for (const routine of [
    `procedure "p" as begin lt = ${query}; end`,
    `procedure "p" as begin lt = ${query} end`,
    `function "f" returns table (a int) as begin return ${query}; end`,
    `procedure "p" as cursor c for ${query}; begin n = 1; end`,
  ]) {
    const lines = stableLines(routine, add);
    assert.strictEqual(lines[lines.length - 1], 'END', routine);
    assert.ok(lines.includes('        ) x;') || lines.includes('    ) x;'), routine);
    assert.deepStrictEqual(stableLines(`create ${routine}`, add), [`CREATE ${lines[0]}`, ...lines.slice(1, -1), 'END;'], routine);
  }
});

test('HEADER and INVALID of AS HEADER ONLY ON INVALID follow keywordCase (sql-formatting.md §7.1)', () => {
  const upper = { keywordCase: 'upper', identifierCase: 'lower' } as const;
  const lower = { keywordCase: 'lower', identifierCase: 'upper' } as const;
  const clause = (src: string, opts: typeof upper | typeof lower): string | undefined => stableLines(src, opts).find((l) => /only/i.test(l));
  for (const [src, expected] of [
    ['create procedure p as Header only;', 'AS HEADER ONLY;'],
    ['procedure "p" as Header only', 'AS HEADER ONLY'],
    ['create function f returns int as Header only on Invalid begin return 1; end;', 'AS HEADER ONLY ON INVALID'],
    ['create function f returns int as Header /* a */ only on /* b */ Invalid begin return 1; end;', 'AS HEADER /* a */ ONLY ON /* b */ INVALID'],
  ]) {
    assert.strictEqual(clause(src, upper), expected);
    assert.strictEqual(clause(src, lower), expected.toLowerCase());
  }
  assert.strictEqual(clause('alter function f as Header only on Invalid begin return 1; end;', upper), 'ALTER FUNCTION f AS HEADER ONLY ON INVALID');
});

test('header and invalid are names outside AS HEADER ONLY ON INVALID', () => {
  const opts = { keywordCase: 'upper', identifierCase: 'lower' } as const;
  assert.deepStrictEqual(stableLines('create function HEADER (INVALID int) returns int as HEADER int; begin HEADER = 1; return select INVALID as HEADER from t; end;', opts), [
    'CREATE FUNCTION header (invalid INT)',
    'RETURNS INT',
    'AS',
    '    header INT;',
    '',
    'BEGIN',
    '    header = 1;',
    '    RETURN SELECT invalid AS header',
    '        FROM t;',
    'END;',
  ]);
  assert.deepStrictEqual(stableLines('select a as HEADER from t join u on INVALID = 1;', opts), ['SELECT a AS header', 'FROM t', 'JOIN u', '    ON invalid = 1;']);
});

const SIDES = ['many', 'one', 'exact one'];
const CARDINALITIES = SIDES.flatMap((from) => SIDES.map((to) => `${from} to ${to}`));

test('a join phrase with a cardinality stays on one line (sql-formatting.md §4.3)', () => {
  for (const cardinality of CARDINALITIES) {
    for (const type of ['', 'inner ', 'left ', 'left outer ', 'right outer ', 'full outer ']) {
      const phrase = `${type}${cardinality} join`.toUpperCase();
      const join = (table: string): string => `${phrase} ${table}`;
      const sql = `SELECT a FROM t ${join('u')} ON u.a = t.a AND u.b = 1 ${join('v x')} ON x.a = u.a WHERE t.a = 1;`;
      assert.deepStrictEqual(
        stableLines(sql, {}),
        ['SELECT a', 'FROM t', join('u'), '    ON u.a = t.a', '    AND u.b = 1', join('v x'), '    ON x.a = u.a', 'WHERE t.a = 1;'],
        phrase
      );
    }
  }
});

test('a cardinality starts its join after an alias, a subquery, a comment and in a FROM list', () => {
  assert.deepStrictEqual(stableLines('SELECT a FROM (SELECT b FROM u) x MANY TO ONE JOIN v ON v.b = x.b;', {}), [
    'SELECT a',
    'FROM (',
    '    SELECT b',
    '    FROM u',
    ') x',
    'MANY TO ONE JOIN v',
    '    ON v.b = x.b;',
  ]);
  assert.deepStrictEqual(stableLines('SELECT a FROM t LEFT OUTER MANY /* c */ TO ONE JOIN v ON v.b = t.b;', {}), [
    'SELECT a',
    'FROM t',
    'LEFT OUTER MANY /* c */ TO ONE JOIN v',
    '    ON v.b = t.b;',
  ]);
  assert.deepStrictEqual(stableLines('SELECT a FROM t, u MANY TO ONE JOIN v ON v.b = u.b;', { oneItemPerLine: ['from'] }).slice(-3), [
    '    u',
    'MANY TO ONE JOIN v',
    '    ON v.b = u.b;',
  ]);
});

test('MANY, ONE and EXACT without a complete cardinality are names and aliases', () => {
  for (const [from, expected] of [
    ['one JOIN many m ON one.a = m.a', ['FROM one', 'JOIN many m', '    ON one.a = m.a;']],
    ['orders one JOIN hubs ON one.a = hubs.a', ['FROM orders one', 'JOIN hubs', '    ON one.a = hubs.a;']],
    ['orders many LEFT JOIN exact ON exact.a = many.a', ['FROM orders many', 'LEFT JOIN exact', '    ON exact.a = many.a;']],
    ['many MANY TO ONE JOIN one ON many.a = one.a', ['FROM many', 'MANY TO ONE JOIN one', '    ON many.a = one.a;']],
    ['orders one ONE TO MANY JOIN many ON many.a = one.a', ['FROM orders one', 'ONE TO MANY JOIN many', '    ON many.a = one.a;']],
    ['t WHERE many = one', ['FROM t', 'WHERE many = one;']],
  ] as const) {
    assert.deepStrictEqual(stableLines(`SELECT a FROM ${from};`, {}), ['SELECT a', ...expected], from);
  }
});

test('the cardinality of an association stays inline', () => {
  assert.deepStrictEqual(stableLines('CREATE VIEW v AS SELECT a FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a);', {}), [
    'CREATE VIEW v AS',
    'SELECT a',
    'FROM t WITH ASSOCIATIONS (MANY TO ONE JOIN u AS x ON x.a = a);',
  ]);
  const filter = stableLines('SELECT a FROM t:x[b > 1 USING ONE TO MANY JOIN].y z JOIN u ON u.a = z.a;', {});
  assert.match(filter[1], /^FROM .*USING ONE TO MANY JOIN\]\.y z$/);
  assert.deepStrictEqual(filter.slice(2), ['JOIN u', '    ON u.a = z.a;']);
});

const CASE_JOIN = `LEFT OUTER MANY TO ONE CASE JOIN WHEN p.kind = 'A' AND p.w > 1 THEN RETURN (city, zip) FROM depots ON p.a = depots.id
  WHEN p.kind = 'B' THEN RETURN city, zip FROM hubs h ON p.b = h.id AND h.open = 1 ELSE RETURN (name, zip) FROM places ON p.c = places.id END`;
const CASE_JOIN_LINES = [
  'LEFT OUTER MANY TO ONE CASE JOIN',
  "    WHEN p.kind = 'A' AND p.w > 1 THEN RETURN (city, zip) FROM depots ON p.a = depots.id",
  "    WHEN p.kind = 'B' THEN RETURN city, zip FROM hubs h ON p.b = h.id AND h.open = 1",
  '    ELSE RETURN (name, zip) FROM places ON p.c = places.id',
];

test('the branches of a CASE JOIN are below it and its END lines up with it (sql-formatting.md §4.3)', () => {
  for (const [after, expected] of [
    ['', ['END;']],
    [' d', ['END d;']],
    [' AS d WHERE d.zip = 1 AND p.id > 3 ORDER BY p.id', ['END AS d', 'WHERE d.zip = 1', '    AND p.id > 3', 'ORDER BY p.id;']],
    [' d INNER JOIN q ON q.a = d.zip', ['END d', 'INNER JOIN q', '    ON q.a = d.zip;']],
    [` d ${CASE_JOIN} e`, ['END d', ...CASE_JOIN_LINES, 'END e;']],
  ] as const) {
    for (const options of [{}, { caseLayout: 'inline' }, { commaPosition: 'leading' }] as const) {
      assert.deepStrictEqual(stableLines(`SELECT p.id FROM parcels p ${CASE_JOIN}${after};`, options), ['SELECT p.id', 'FROM parcels p', ...CASE_JOIN_LINES, ...expected], after);
    }
  }
});

test('a CASE JOIN follows the join before it, the subquery around it and an assignment', () => {
  const indented = (n: number, ls: readonly string[]): string[] => ls.map((l) => ' '.repeat(n) + l);
  const query = `SELECT p.id FROM parcels p JOIN x ON x.a = p.a ${CASE_JOIN} d`;
  const laidOut = ['FROM parcels p', 'JOIN x', '    ON x.a = p.a', ...CASE_JOIN_LINES];
  assert.deepStrictEqual(stableLines(`SELECT id FROM t WHERE id IN (${query});`, {}), [
    'SELECT id',
    'FROM t',
    'WHERE id IN (',
    ...indented(4, ['SELECT p.id', ...laidOut, 'END d']),
    ');',
  ]);
  assert.deepStrictEqual(stableLines(`DO BEGIN lt = ${query}; END;`, {}), ['DO BEGIN', '    lt = SELECT p.id', ...indented(8, [...laidOut, 'END d;']), 'END;']);
});

test('a branch of a CASE JOIN holds subqueries and CASE expressions', () => {
  const sql =
    'SELECT p.id FROM parcels p MANY TO ONE CASE JOIN WHEN CASE WHEN p.a = 1 THEN 2 ELSE 3 END = 2 THEN RETURN (c) FROM (SELECT id, c FROM z WHERE a = 1 AND b = 2) t ON p.id = t.id END AS d;';
  assert.deepStrictEqual(stableLines(sql, {}), [
    'SELECT p.id',
    'FROM parcels p',
    'MANY TO ONE CASE JOIN',
    '    WHEN CASE',
    '        WHEN p.a = 1 THEN 2',
    '        ELSE 3',
    '    END = 2 THEN RETURN (c) FROM (',
    '        SELECT',
    '            id,',
    '            c',
    '        FROM z',
    '        WHERE a = 1',
    '            AND b = 2',
    '    ) t ON p.id = t.id',
    'END AS d;',
  ]);
});

test('a CASE JOIN in a FROM list, in parentheses and with comments', () => {
  const branch = "WHEN p.kind = 'A' THEN RETURN a, b FROM depots ON p.a = depots.id";
  const join = `MANY TO ONE CASE JOIN ${branch} END d`;
  // the comma of a RETURN list does not split the FROM list, the one after the END does
  assert.deepStrictEqual(stableLines(`SELECT a FROM parcels p ${join};`, { oneItemPerLine: ['from'] }), [
    'SELECT a',
    'FROM parcels p',
    'MANY TO ONE CASE JOIN',
    `    ${branch}`,
    'END d;',
  ]);
  assert.deepStrictEqual(stableLines(`SELECT a FROM parcels p ${join}, other o;`, { oneItemPerLine: ['from'] }), [
    'SELECT a',
    'FROM',
    '    parcels p',
    '    MANY TO ONE CASE JOIN',
    `        ${branch}`,
    '    END d,',
    '    other o;',
  ]);
  assert.deepStrictEqual(stableLines(`SELECT a FROM (parcels p ${join});`, {}), [
    'SELECT a',
    'FROM (parcels p MANY TO ONE CASE JOIN',
    `        ${branch}`,
    '    END d);',
  ]);
  assert.deepStrictEqual(stableLines('SELECT a FROM p MANY TO ONE CASE JOIN -- one\nWHEN p.a = 1 THEN RETURN (c) FROM t ON p.id = t.id -- two\nEND d;', {}), [
    'SELECT a',
    'FROM p',
    'MANY TO ONE CASE JOIN -- one',
    '    WHEN p.a = 1 THEN RETURN (c) FROM t ON p.id = t.id -- two',
    'END d;',
  ]);
});

test('a long branch of a CASE JOIN breaks before its THEN first', () => {
  const sql = "SELECT p.id FROM parcels p MANY TO ONE CASE JOIN WHEN p.kind = 'A' THEN RETURN (city) FROM depots ON p.a = depots.id END d;";
  assert.deepStrictEqual(stableLines(sql, { maxLineLength: 60 }), [
    'SELECT p.id',
    'FROM parcels p',
    'MANY TO ONE CASE JOIN',
    "    WHEN p.kind = 'A'",
    '        THEN RETURN (city) FROM depots ON p.a = depots.id',
    'END d;',
  ]);
});
