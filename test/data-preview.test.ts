/**
 * The query of a data preview with its conditions, the input parameters of views, and the session of a preview.
 * Spec: docs/specs/connectivity/data-preview.md §1.4, §2, §3, §4.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Catalog } from '../src/connectivity/catalog';
import type { CatalogObject } from '../src/connectivity/catalog-objects';
import { allRowsSql, countSql, isSortable, operatorsFor, previewProblem, PreviewSession, previewSql, type PreviewQuery } from '../src/connectivity/data-preview';
import type { FilterOperator, FilterView } from '../src/connectivity/results-protocol';
import { SqlError, type SqlColumn, type SqlExecution, type SqlRow, type SqlSession } from '../src/connectivity/sql';
import { typeNamed } from '../src/connectivity/sql-values';
import { namedParameters, parameterArguments, parameterFields, placeholderParameters, type ViewParameter } from '../src/connectivity/view-parameters';
import { catalogStandIn, SHOP } from './helpers/catalog-stand-in';

const TYPES: Readonly<Record<string, string>> = {
  ID: 'BIGINT', Price: 'DECIMAL(10,2)', RATIO: 'DOUBLE', NAME: 'NVARCHAR(20)', CREATED: 'DATE', CLOSED: 'TIME', CHANGED: 'TIMESTAMP', DAY: 'SECONDDATE', OPEN: 'BOOLEAN', HASH: 'VARBINARY(4)', NOTE: 'NCLOB', BODY: 'TEXT', FILE: 'BLOB', PLACE: 'ST_POINT', 'a "b"': 'NVARCHAR(5)',
};
const COLUMNS: SqlColumn[] = Object.entries(TYPES).map(([name, type]) => ({ name, type: typeNamed(type) }));
const built = (own: Partial<PreviewQuery> = {}): ReturnType<typeof previewSql> => previewSql({ object: { kind: 'view', schema: 'SHOP', name: 'ORDERS' }, arguments: [], filters: [], order: [], limit: 100, ...own }, COLUMNS);
const where = (column: string, operator: FilterOperator, value = ''): string => {
  const query = built({ filters: [{ column, operator, value }] });
  return 'sql' in query ? query.sql.replace(/^SELECT \* FROM SHOP\.ORDERS WHERE (.*) LIMIT 100$/, '$1') : `wrong: ${query.problems.join('|')}`;
};

// ---- query (§2) ------------------------------------------------------------------------------------------------------

test('data preview: names are quoted where SQL needs it', () => {
  const from = (schema: string, name: string): unknown => built({ object: { kind: 'table', schema, name } });
  assert.deepEqual(from('SHOP', 'ORDERS'), { sql: 'SELECT * FROM SHOP.ORDERS LIMIT 100' });
  assert.deepEqual(from('_SYS_BIC', 'shop.models/CV_SALES'), { sql: 'SELECT * FROM _SYS_BIC."shop.models/CV_SALES" LIMIT 100' });
  assert.deepEqual(from('SHOP', 'app.db::A "b"'), { sql: 'SELECT * FROM SHOP."app.db::A ""b""" LIMIT 100' });
  assert.deepEqual(from('SHOP', 'ORDER'), { sql: 'SELECT * FROM SHOP."ORDER" LIMIT 100' });
  assert.deepEqual(from('PUBLIC', 'DUMMY'), { sql: 'SELECT * FROM DUMMY LIMIT 100' });
});

test('data preview: parameters, conditions, order and limit have their places', () => {
  const query = built({
    arguments: ["P => 1", "Q => 'x'"],
    filters: [{ column: 'ID', operator: '>', value: '5' }, { column: 'a "b"', operator: 'null', value: 'left over' }],
    order: [{ column: 'Price', descending: true }, { column: 'ID', descending: false }],
    limit: 7,
  });
  assert.deepEqual(query, { sql: `SELECT * FROM SHOP.ORDERS(P => 1, Q => 'x') WHERE ID > 5 AND "a ""b""" IS NULL ORDER BY "Price" DESC, ID LIMIT 7` });
});

test('data preview: a text condition on a table has the hint that makes it fast, and nothing else has it', () => {
  const contains: FilterView = { column: 'NAME', operator: 'contains', value: 'x' };
  const starts: FilterView = { column: 'NOTE', operator: 'starts', value: 'x' };
  const equal: FilterView = { column: 'NAME', operator: '=', value: 'x' };
  const target = (type: string): CatalogObject['target'] => ({ schema: 'SHOP', object: 'T', type });
  const ending = (object: Partial<PreviewQuery['object']>, ...filters: FilterView[]): string => {
    const query = built({ object: { kind: 'table', schema: 'SHOP', name: 'ORDERS', ...object }, filters, order: [{ column: 'ID', descending: false }] });
    return 'sql' in query ? query.sql.replace(/^.* ORDER BY ID /, '') : assert.fail();
  };
  const [plain, hinted] = ['LIMIT 100', 'LIMIT 100 WITH HINT(NO_USE_HEX_PLAN)'];
  assert.deepEqual([ending({}, contains), ending({}, starts), ending({}, equal, contains), ending({ kind: 'synonym', target: target('TABLE') }, contains)], Array(4).fill(hinted));
  assert.deepEqual([ending({}), ending({}, equal), ending({ kind: 'view' }, contains), ending({ kind: 'synonym', target: target('VIEW') }, contains)], Array(4).fill(plain));
});

test('data export: the count has the same rows', () => {
  assert.equal(countSql({ schema: 'SHOP', name: 'a*b' }, ['P => 1']), 'SELECT COUNT(*) AS N FROM SHOP."a*b"(P => 1)');
});

test('data export: all rows, without a limit, with the quotes and the parameters', () => {
  assert.equal(allRowsSql({ schema: 'SHOP', name: 'ORDERS' }, []), 'SELECT * FROM SHOP.ORDERS');
  assert.equal(allRowsSql({ schema: 'PUBLIC', name: 'a "b"' }, ['P => 1', "Q => 'x'"]), `SELECT * FROM "a ""b"""(P => 1, Q => 'x')`);
});

test('data preview: each type has its literal', () => {
  const cases: [string, FilterOperator, string, string][] = [
    ['ID', '=', ' +12 ', 'ID = 12'],
    ['ID', '<>', '-9223372036854775808', 'ID <> -9223372036854775808'],
    ['Price', '<=', '.5', '"Price" <= 0.5'],
    ['Price', '>=', '-3.', '"Price" >= -3'],
    ['RATIO', '<', '1e300', 'RATIO < 1e+300'],
    ['NAME', '=', "O'Hara ", "NAME = 'O''Hara '"],
    ['NAME', '=', '', "NAME = ''"],
    ['CREATED', '=', '2026-02-28', "CREATED = DATE'2026-02-28'"],
    ['CLOSED', '>', '08:15:00', "CLOSED > TIME'08:15:00'"],
    ['CLOSED', '=', ' 24:00:00 ', "CLOSED = TIME'24:00:00'"],
    ['CHANGED', '>', '2026-02-28 08:15:00.5', "CHANGED > TIMESTAMP'2026-02-28 08:15:00.5"],
    ['DAY', '=', '2026-02-28', "DAY = TIMESTAMP'2026-02-28"],
    ['OPEN', '=', 'true', 'OPEN = TRUE'],
    ['HASH', '=', '0aff', "HASH = X'0AFF'"],
  ];
  for (const [column, operator, value, wanted] of cases) assert.ok(where(column, operator, value).startsWith(wanted), `${wanted} is not ${where(column, operator, value)}`);
});

test('data preview: parts of a text are found as they are, without regard to letter case', () => {
  assert.equal(where('NAME', 'contains', "50%_\\'"), String.raw`UPPER(NAME) LIKE UPPER('%50\%\_\\''%') ESCAPE '\'`);
  assert.equal(where('NOTE', 'starts', 'ab'), String.raw`UPPER(NOTE) LIKE UPPER('ab%') ESCAPE '\'`);
  assert.match(where('NAME', 'contains'), /^wrong: /);
});

test('data preview: a wrong value is refused before anything is sent, and each condition knows its own problem', () => {
  const filters: FilterView[] = [
    { column: 'ID', operator: '=', value: '1' }, { column: 'ID', operator: '=', value: '1 OR 1=1' }, { column: 'CREATED', operator: '<', value: '2026-02-32' },
    { column: 'OPEN', operator: '=', value: 'x' }, { column: 'HASH', operator: '=', value: "0a'" }, { column: 'RATIO', operator: '=', value: '1e999' }, { column: 'NOTE', operator: 'notNull', value: '' },
    { column: 'CLOSED', operator: '=', value: '24:00:01' }, { column: 'CHANGED', operator: '=', value: '2026-02-28 24:00:00' },
  ];
  const query = built({ filters });
  assert.ok('problems' in query);
  assert.deepEqual(query.problems.map((problem) => problem !== null), [false, true, true, true, true, true, false, true, true]);
});

test('data preview: a column offers only what the database can do with its type', () => {
  const offered = (type: string): string => `${operatorsFor(typeNamed(type)).join(' ')}${isSortable(typeNamed(type)) ? ' | sort' : ''}`;
  assert.equal(offered('NVARCHAR(3)'), '= <> < <= > >= contains starts null notNull | sort');
  for (const type of ['INTEGER', 'DECIMAL(5,2)', 'REAL', 'TIMESTAMP', 'VARBINARY(3)']) assert.equal(offered(type), '= <> < <= > >= null notNull | sort', type);
  assert.equal(offered('BOOLEAN'), '= <> null notNull | sort');
  for (const type of ['NCLOB', 'CLOB']) assert.equal(offered(type), 'contains starts null notNull', type);
  for (const type of ['BLOB', 'TEXT', 'BINTEXT', 'ST_GEOMETRY', 'ST_POINT', 'REAL_VECTOR', 'SOMETHING_NEW']) assert.equal(offered(type), 'null notNull', type);
});

// ---- input parameters (§3) ---------------------------------------------------------------------------------------------

const PARAMETER: ViewParameter = { name: 'P', type: 'INTEGER', by: 'name', required: true, many: false, start: '' };
const passed = (own: Partial<ViewParameter>, value: string | null): unknown => {
  const found = parameterArguments([{ ...PARAMETER, ...own }], [value]);
  return 'arguments' in found ? found.arguments : found.problems;
};

test('view parameters: a parameter of an SQL view is passed with its name and the literal of its type', () => {
  assert.deepEqual(passed({}, '7'), ['P => 7']);
  assert.deepEqual(passed({ name: 'p year', type: 'NVARCHAR(4)' }, "20'26"), [`"p year" => '20''26'`]);
  assert.deepEqual(passed({ type: 'DATE' }, '2026-01-31'), ["P => DATE'2026-01-31'"]);
  assert.deepEqual(passed({}, null), ['P => NULL']);
  // the default counts when the parameter is left out
  assert.deepEqual(passed({ required: false }, null), []);
  assert.deepEqual((passed({}, 'x') as unknown[]).length, 1);
});

test('view parameters: a parameter of a calculation view is passed as a text, also when it takes several values', () => {
  const own = { by: 'placeholder', name: 'IP_DAY', type: 'DATE' } as const;
  assert.deepEqual(passed(own, '2026-01-31'), [`PLACEHOLDER."$$IP_DAY$$" => '2026-01-31'`]);
  assert.deepEqual(passed({ ...own, name: 'a"b', type: 'NVARCHAR(9)' }, "it's"), [`PLACEHOLDER."$$a""b$$" => 'it''s'`]);
  assert.deepEqual(passed({ ...own, type: 'NVARCHAR(51)', many: true }, "oak\r\nO'K\n\n"), [`PLACEHOLDER."$$IP_DAY$$" => '''oak'', ''O''''K'''`]);
  assert.deepEqual(passed({ ...own, type: 'INTEGER', many: true }, '1\n2'), [`PLACEHOLDER."$$IP_DAY$$" => '1, 2'`]);
  assert.deepEqual(passed({ ...own, required: false }, ''), []);
  assert.deepEqual(passed(own, ''), ['Enter a value.']);
});

test('view parameters: the form starts with the defaults, and then with what was entered', () => {
  const parameters: ViewParameter[] = [
    PARAMETER,
    { ...PARAMETER, name: 'Q', required: false },
    { ...PARAMETER, name: 'R', by: 'placeholder', required: false, many: true, start: '1\n2', description: 'Regions' },
  ];
  assert.deepEqual(parameterFields(parameters), [
    { name: 'P', type: 'INTEGER', value: '' },
    { name: 'Q', type: 'INTEGER', value: null, box: 'default' },
    { name: 'R', type: 'INTEGER', value: '1\n2', box: 'none', note: 'Regions. One value on each line. Optional' },
  ]);
  assert.deepEqual(parameterFields(parameters, ['4', '5', '6']).map(({ value }) => value), ['4', '5', '6']);
});

/** A row of `BIMC_ALL_VARIABLES_VIEW`. */
const variable = (name: string, own: SqlRow = {}): SqlRow => ({ SCHEMA_NAME: 'SHOP', QUALIFIED_NAME: 'app.db::CV', VARIABLE_NAME: name, COLUMN_SQL_TYPE: 'NVARCHAR(10)', MANDATORY: 0, MULTILINE: 0, ORDER: 1, DEFAULT_VALUE: null, DESCRIPTION: name, VARIABLE_TYPE: 'IP', ...own });

test('view parameters: a variable that only filters is no parameter, and an unused parameter is one', () => {
  const all = [
    variable('IP_LATE', { ORDER: 3, VARIABLE_TYPE: null }),
    variable('IP_KIND', { ORDER: 2, MULTILINE: 1, MANDATORY: 1, DEFAULT_VALUE: "'oak','e''lm'", DESCRIPTION: 'Kinds of trees' }),
    variable('IP_SIZE', { ORDER: 1, MULTILINE: 1, COLUMN_SQL_TYPE: 'INTEGER', DEFAULT_VALUE: '1,2' }),
    variable('VAR_HDI', { VARIABLE_TYPE: 'VAR' }),
    variable('VAR_XSC', { VARIABLE_TYPE: null }),
  ];
  const assigned = [variable('VAR_XSC', { PLACEHOLDER_NAME: null }), variable('IP_KIND', { PLACEHOLDER_NAME: '$$IP_KIND$$' })];
  assert.deepEqual(placeholderParameters(all, assigned).map(({ name, required, many, start, description }) => [name, required, many, start, description]), [
    ['IP_SIZE', false, true, '1\n2', undefined],
    ['IP_KIND', true, true, "oak\ne'lm", 'Kinds of trees'],
    ['IP_LATE', false, false, '', undefined],
  ]);
});

test('view parameters: VIEW_PARAMETERS tells only whether there is a default', () => {
  const row = { PARAMETER_NAME: 'P_YEAR', DATA_TYPE_NAME: 'NVARCHAR', LENGTH: 4, SCALE: null, HAS_DEFAULT_VALUE: 'TRUE' };
  assert.deepEqual(namedParameters([row, { ...row, PARAMETER_NAME: 'P_DAY', DATA_TYPE_NAME: 'DATE', LENGTH: 10, HAS_DEFAULT_VALUE: 'FALSE' }]), [
    { name: 'P_YEAR', type: 'NVARCHAR(4)', by: 'name', required: false, many: false, start: '' },
    { name: 'P_DAY', type: 'DATE', by: 'name', required: true, many: false, start: '' },
  ]);
});

// ---- from the catalog (§1.4, §3) ---------------------------------------------------------------------------------------

const object = (kind: CatalogObject['kind'], schema: string, name: string, own: Partial<CatalogObject> = {}): CatalogObject => ({ kind, schema, name, ...own });

test('view parameters: they come from the catalog by the type of the view, also through a synonym', async () => {
  const parameter = { PARAMETER_NAME: 'P_FROM', DATA_TYPE_NAME: 'DATE', LENGTH: 10, SCALE: null, HAS_DEFAULT_VALUE: 'FALSE', POSITION: 1 };
  const database = catalogStandIn({
    ...SHOP,
    views: {
      ...SHOP.views,
      VIEW_PARAMETERS: [{ ...parameter, SCHEMA_NAME: 'SHOP', VIEW_NAME: 'V_OPEN' }],
      BIMC_ALL_VARIABLES_VIEW: [variable('IP_YEAR', { SCHEMA_NAME: '_SYS_BIC', QUALIFIED_NAME: 'shop.models::CV_SALES', VARIABLE_TYPE: null }), variable('IP_HDI', { QUALIFIED_NAME: 'app.db::CV' })],
      SYNONYMS: [...SHOP.views.SYNONYMS, { SCHEMA_NAME: 'SHOP', SYNONYM_NAME: 'SY_OPEN', OBJECT_DATABASE: 'UNIT', OBJECT_SCHEMA: 'SHOP', OBJECT_NAME: 'V_OPEN', OBJECT_TYPE: 'VIEW' }],
    },
  });
  const catalog = new Catalog(database);
  const names = async (one: CatalogObject): Promise<string[]> => (await catalog.previewParameters(one)).map(({ name, by }) => `${name} ${by}`);
  assert.deepEqual(await names(object('table', 'SHOP', 'ORDERS')), []);
  assert.equal(database.statements.length, 0);
  assert.deepEqual(await names(object('view', 'SHOP', 'V_OPEN', { type: 'ROW' })), ['P_FROM name']);
  const [synonym] = await catalog.named([{ schema: 'SHOP', name: 'SY_OPEN' }]);
  assert.deepEqual(await names(synonym), ['P_FROM name']);
  // a part of a view has the parameters of its view
  for (const name of ['shop.models/CV_SALES', 'shop.models/CV_SALES/olap']) assert.deepEqual(await names(object('view', '_SYS_BIC', name, { type: 'CALC' })), ['IP_YEAR placeholder'], name);
  for (const name of ['app.db::CV', 'app.db::CV/Node']) assert.deepEqual(await names(object('view', 'SHOP', name, { type: 'CALC' })), ['IP_HDI placeholder'], name);
});

test('view parameters: a system that refuses the views of the repository has none, and another error is reported', async () => {
  const sales = object('view', '_SYS_BIC', 'shop.models/CV_SALES', { type: 'CALC' });
  const without = new Catalog(catalogStandIn({ ...SHOP, unknownColumns: ['QUALIFIED_NAME'] }));
  assert.deepEqual(await without.previewParameters(sales), []);
  const lost = catalogStandIn(SHOP);
  lost.failure = new Error('lost');
  await assert.rejects(new Catalog(lost).previewParameters(sales), /lost/);
});

test('data preview: a missing privilege is told apart from a missing object', async () => {
  const catalog = new Catalog(catalogStandIn({ ...SHOP, access: { 'HR.SECRET': 258, 'HR."v"': undefined, 'NOPE.T': 362, 'SHOP.V_PARTS': 292 } }));
  const access = (schema: string, name: string): Promise<string> => catalog.accessTo({ schema, name });
  assert.deepEqual([await access('HR', 'SECRET'), await access('HR', 'v'), await access('NOPE', 'T'), await access('SHOP', 'GONE'), await access('SHOP', 'V_PARTS')], ['denied', 'allowed', 'missing', 'missing', 'allowed']);
});

test('data preview: an error names the missing privilege, the user and the connection', () => {
  const problem = (error: { message: string; code?: number }, type?: CatalogObject['type']): string => previewProblem(error, object('view', 'SHOP', 'app::V', { type }), { name: 'DEV', user: 'TESTER' });
  assert.equal(problem({ message: 'insufficient privilege', code: 258 }, 'ROW'), 'The user TESTER of DEV has no SELECT privilege on SHOP."app::V".');
  assert.match(problem({ message: 'insufficient privilege', code: 258 }, 'CALC'), /analytic privilege/);
  assert.equal(problem({ message: 'feature not supported', code: 7 }), 'feature not supported (7)');
  assert.match(problem({ message: 'not supported', code: 7 }, 'OLAP'), /aggregate function for each measure\. Open the query/);
  assert.match(previewProblem({ message: 'not supported' }, object('view', 'SHOP', 'V', { type: 'OLAP' }), { name: 'DEV', user: 'TESTER' }, 'Do this.'), /^not supported\. .* for each measure\. Do this\.$/);
  assert.equal(problem({ message: 'the connection was lost' }), 'the connection was lost');
});

// ---- session (§4.1) ----------------------------------------------------------------------------------------------------

/** Sessions that answer each query with `reply`, and what happened to them. */
function sessions(reply: (sql: string, session: number) => Promise<SqlExecution>): { readonly events: string[]; readonly open: () => Promise<SqlSession> } {
  const events: string[] = [];
  let count = 0;
  return {
    events,
    open: async () => {
      const id = ++count;
      events.push(`open ${id}`);
      return { query: async () => [], call: async () => ({ output: {}, tables: [] }), close: async () => void events.push(`close ${id}`), execute: async (sql) => (events.push(`${id}: ${sql}`), reply(sql, id)) };
    },
  };
}
const execution = (closed: () => void = () => undefined): SqlExecution => ({ results: [{ columns: [], next: async () => [], close: async () => closed() }] }) as unknown as SqlExecution;
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('preview session: the next query uses the session again and frees the result before', async () => {
  let freed = 0;
  const { events, open } = sessions(async () => execution(() => freed++));
  const session = new PreviewSession(open);
  const first = session.forQuery();
  await first.execute('A');
  await first.close();
  await session.forQuery().execute('B');
  assert.deepEqual([events, freed], [['open 1', '1: A', '1: B'], 1]);
  await session.close();
  await session.close();
  assert.deepEqual(events.slice(3), ['close 1']);
});

test('preview session: a session that the database has ended is replaced once, and an error of the database is not repeated', async () => {
  const lost = Object.assign(new Error('closed'), { code: 'EHDBCLOSE' });
  let refuse: Error | undefined;
  const { events, open } = sessions(async (sql, id) => (refuse ? Promise.reject(refuse) : sql === 'B' && id === 1 ? Promise.reject(lost) : execution()));
  const session = new PreviewSession(open);
  await session.forQuery().execute('A');
  await session.forQuery().execute('B');
  assert.deepEqual(events, ['open 1', '1: A', '1: B', 'close 1', 'open 2', '2: B']);
  refuse = Object.assign(new Error('invalid'), { code: 260 });
  await assert.rejects(session.forQuery().execute('C'), /invalid/);
  assert.equal(events.at(-1), '2: C');
  refuse = lost;
  await assert.rejects(session.forQuery().execute('D'), /closed/);
  assert.deepEqual(events.slice(-4), ['2: D', 'close 2', 'open 3', '3: D', 'close 3'].slice(-4));
});

test('preview session: a system that does not know the hint gets the query without it, also the next ones', async () => {
  const hint = ' WITH HINT(NO_USE_HEX_PLAN)';
  let code = 468;
  const { events, open } = sessions(async (sql) => (sql.endsWith(hint) || code !== 468 ? Promise.reject(new SqlError(code, 'refused')) : execution()));
  const session = new PreviewSession(open);
  assert.equal(session.textFor(`A${hint}`), `A${hint}`);
  await session.forQuery().execute(`A${hint}`);
  await session.forQuery().execute(`B${hint}`);
  assert.deepEqual(events, ['open 1', `1: A${hint}`, '1: A', '1: B']);
  assert.equal(session.textFor(`A${hint}`), 'A');
  // another error, and one that the hint did not cause
  const other = new PreviewSession(open);
  code = 7;
  await assert.rejects(other.forQuery().execute(`C${hint}`), /refused/);
  assert.equal(other.textFor(`C${hint}`), `C${hint}`);
});

test('preview session: cancelling ends the session, also while it opens, and a login that the user leaves gives nothing', async () => {
  const { events, open } = sessions(async () => execution());
  const session = new PreviewSession(async () => (await pause(20), open()));
  const access = session.forQuery();
  const running = access.execute('A');
  await access.cancel!();
  assert.deepEqual([await running, events], [undefined, ['open 1', 'close 1']]);
  await session.forQuery().execute('B');
  assert.deepEqual(events.slice(2), ['open 2', '2: B']);
  let asked = 0;
  const left = new PreviewSession(async () => void asked++);
  assert.equal(await left.forQuery().execute('A'), undefined);
  assert.equal(await left.forQuery().execute('A'), undefined);
  assert.equal(asked, 2);
});

test('preview session: it ends after a while without a query', async () => {
  const { events, open } = sessions(async () => execution());
  const session = new PreviewSession(open, 30);
  const access = session.forQuery();
  await access.execute('A');
  await pause(60);
  // its rows can still be read
  assert.deepEqual(events, ['open 1', '1: A']);
  await access.close();
  await pause(60);
  assert.deepEqual(events.slice(2), ['close 1']);
});
