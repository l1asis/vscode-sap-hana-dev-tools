/**
 * The input parameters of calculation views: what the index reads (`docs/specs/diagnostics/workspace-index.md` §2.11,
 * `docs/specs/artifacts/calculationview-schema.md` §7), and completion, hover and Go to Definition where a query passes
 * them (§6.13 there).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex, type IndexedInputParameter, type IndexedObject } from '../src/analyzer/schema-index';
import { getSqlCompletions, getSqlHover, type SqlIntelliSenseOptions } from '../src/sql/intellisense-core';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';
import { entityTargetAt } from '../src/xsjs/entity-intellisense';

type Files = Readonly<Record<string, string>>;

const languageOf = (path: string): string => (path.endsWith('.sql') ? 'hanasql' : path.split('.').pop()!);

function indexOf(files: Files): SchemaIndex {
  const index = new SchemaIndex();
  for (const [path, text] of Object.entries(files)) index.set(path, extractSchemaContent({ text, languageId: languageOf(path), file: path, root: '', path }));
  return index;
}

/** A calculation view with the content `variables` of `<localVariables>`. */
const view = (id: string, variables: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="${id}">
  <localVariables>${variables}</localVariables>
  <calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="N1"/></calculationViews>
  <logicalModel id="N1">
    <attributes><attribute id="REGION"><keyMapping columnObjectName="N1" columnName="REGION"/></attribute></attributes>
  </logicalModel>
</Calculation:scenario>`;

/** An input parameter with the attributes `properties` and the content `inner` of `<variableProperties>`. */
const parameter = (id: string, properties = '', inner = ''): string =>
  `<variable id="${id}" parameter="true"><descriptions defaultDescription="${id}"/><variableProperties ${properties}><valueDomain type="empty"/>${inner}</variableProperties></variable>`;

const only = (text: string, path = 'db/CV.hdbcalculationview'): IndexedObject => {
  const { objects } = extractSchemaContent({ text, languageId: languageOf(path), file: path, root: '', path });
  assert.equal(objects.length, 1);
  return objects[0];
};
const parametersOf = (variables: string): readonly IndexedInputParameter[] | undefined => only(view('CV', variables)).inputParameters;
/** The facts of the only parameter, without its place. */
const facts = (properties: string, inner = ''): Partial<IndexedInputParameter> => {
  const { name, nameStart, nameEnd, ...rest } = parametersOf(parameter('P', properties, inner))![0];
  assert.deepEqual([name, nameEnd - nameStart], ['P', 1]);
  return rest;
};

// ---- extraction (§2.11) --------------------------------------------------------------------------------------------

test('input parameters: name, type and place, in file order', () => {
  const text = view('CV', parameter('IP_YEAR', 'datatype="NVARCHAR" length="4" mandatory="true"') + parameter('startDay', 'datatype="DATE" mandatory="false"'));
  const found = only(text).inputParameters!;
  assert.deepEqual(found.map((p) => [p.name, p.type, p.mandatory]), [['IP_YEAR', 'NVARCHAR(4)', true], ['startDay', 'DATE', false]]);
  assert.deepEqual(found.map((p) => text.slice(p.nameStart, p.nameEnd)), ['IP_YEAR', 'startDay']);
  // the same XML in the repository of XS Classic
  assert.equal(only(text, 'acme/CV.calculationview').inputParameters?.length, 2);
});

test('input parameters: lengths and scales that state nothing are left out', () => {
  assert.equal(facts('datatype="NVARCHAR" length="8" scale="NaN"').type, 'NVARCHAR(8)');
  assert.equal(facts('datatype="NVARCHAR" length="8" scale="null"').type, 'NVARCHAR(8)');
  assert.equal(facts('datatype="VARCHAR" length="50" scale="0"').type, 'VARCHAR(50)');
  assert.equal(facts('datatype="DATE" length="0"').type, 'DATE');
  assert.equal(facts('datatype="INTEGER" length=""').type, 'INTEGER');
  assert.equal(facts('datatype="DECIMAL" length="15" scale="2"').type, 'DECIMAL(15, 2)');
  assert.equal(facts('length="8"').type, '');
});

test('input parameters: constant, expression and missing defaults', () => {
  const none = { type: '', mandatory: false };
  assert.deepEqual(facts('defaultValue="2026"'), { ...none, defaultValue: { text: '2026' } });
  assert.deepEqual(facts('defaultValue="&apos;&apos;"'), { ...none, defaultValue: { text: "''" } });
  assert.deepEqual(facts('', '<defaultRange lowValue="EUR"/>'), { ...none, defaultValue: { text: 'EUR' } });
  assert.deepEqual(facts('defaultExpressionLanguage="SQL"', '<defaultExpression> year(now()) </defaultExpression>'), { ...none, defaultValue: { text: 'year(now())', expression: 'SQL' } });
  assert.deepEqual(facts('', '<defaultExpression>1 &lt; 2</defaultExpression>'), { ...none, defaultValue: { text: '1 < 2', expression: '' } });
  // the constant comes first, and the language says nothing about it
  assert.deepEqual(facts('defaultExpressionLanguage="SQL" defaultValue="A"', '<defaultExpression>now()</defaultExpression>'), { ...none, defaultValue: { text: 'A' } });
  for (const [properties, inner] of [['defaultValue=""', ''], ['', '<defaultRange/>'], ['', '<defaultExpression/>'], ['defaultExpressionLanguage="SQL"', '']]) {
    assert.deepEqual(facts(properties, inner), none, properties + inner);
  }
});

test('input parameters: several values, and values from a table or function', () => {
  assert.equal(facts('', '<selection multiLine="true" type="SingleValue"/>').multiple, true);
  assert.equal(facts('', '<selection multiLine="false" type="SingleValue"/>').multiple, undefined);
  assert.equal(facts('', '<derivationRule><resultColumn schemaName="_SYS_BIC" columnObjectName="acme::RATES" columnName="V"/></derivationRule>').derivedFrom, '_SYS_BIC.acme::RATES');
  assert.equal(facts('', '<derivationRule><resourceUri>app::latest_year</resourceUri></derivationRule>').derivedFrom, 'app::latest_year');
  assert.equal(facts('', '<derivationRule/>').derivedFrom, undefined);
});

test('input parameters: other variables are none, and a view without them has no list', () => {
  const others = '<variable id="V1"><variableProperties datatype="NVARCHAR" length="2"/></variable><variable id="V2" parameter="false"/><variable id="S1" type="session"/>';
  assert.equal(parametersOf(others), undefined);
  assert.equal(parametersOf(''), undefined);
  assert.deepEqual(parametersOf(others + parameter('P'))?.map((p) => p.name), ['P']);
  // without a name, and twice
  assert.deepEqual(parametersOf('<variable parameter="true"/><variable id="" parameter="true"/>' + parameter('P', 'datatype="DATE"') + parameter('P', 'datatype="TIME"'))?.map((p) => p.type), ['DATE']);
  // a `<variable>` elsewhere in the file declares nothing
  assert.equal(only(view('CV', '').replace('<attributes>', '<attributes><variable id="X" parameter="true"/>')).inputParameters, undefined);
});

test('input parameters: damaged XML', () => {
  const names = (variables: string): string[] | undefined => parametersOf(variables)?.map((p) => p.name);
  assert.deepEqual(names('<variable id="A" parameter="true"><variableProperties datatype="DATE">' + parameter('B')), ['A', 'B']);
  assert.deepEqual(names('<variable id="A" parameter="true" ' + parameter('B')), ['A', 'B']);
  assert.deepEqual(names(parameter('A').replace('</variable>', '') + parameter('B')), ['A', 'B']);
  const text = view('CV', parameter('A', 'datatype="DATE"', '<defaultExpression>now()</defaultExpression>') + parameter('B'));
  for (let end = 0; end < text.length; end += 5) assert.doesNotThrow(() => extractSchemaContent({ text: text.slice(0, end), languageId: 'hdbcalculationview', file: 'a', root: '', path: 'a' }));
});

// ---- features (§6.13) ----------------------------------------------------------------------------------------------

const SALES = view(
  'app::CV_SALES',
  parameter('IP_YEAR', 'datatype="NVARCHAR" length="4" mandatory="true"') +
    parameter('IP_DAY', 'datatype="DATE" defaultExpressionLanguage="SQL"', '<defaultExpression>current_date</defaultExpression>') +
    parameter('regions', 'datatype="NVARCHAR" length="10" defaultValue="EU"', '<selection multiLine="true"/>') +
    '<variable id="VAR_FILTER"/>'
);
const FILES: Files = {
  'db/CV_SALES.hdbcalculationview': SALES,
  'db/CV_PLAIN.hdbcalculationview': view('app::CV_PLAIN', '<variable id="VAR_ONLY"/>'),
  'repo/acme/CV_OLD.calculationview': view('CV_OLD', parameter('IP_ONE')),
  'db/SALES.hdbtable': 'COLUMN TABLE "app::SALES" (IP_YEAR INTEGER)',
  'db/F.hdbfunction': 'FUNCTION "app::F" (IN iv_year INTEGER) RETURNS TABLE (A INTEGER) AS BEGIN RETURN SELECT 1 AS a FROM dummy; END',
  'db/SYN.hdbsynonym': '{ "SALES_VIEW": { "target": { "object": "app::CV_SALES" } } }',
};
const INDEX = indexOf(FILES);

const at = (code: string): [string, number] => [code.replace('|', ''), code.indexOf('|')];

/** The candidates of the parameters: every other candidate has another detail. */
function offered(code: string, options: SqlIntelliSenseOptions = {}): ReturnType<typeof getSqlCompletions> {
  assert.ok(code.includes('|'), code);
  return getSqlCompletions(...at(code), { schemaIndex: INDEX, ...options }).filter((c) => c.documentation?.includes('_Input parameter of '));
}
const inserts = (code: string, options?: SqlIntelliSenseOptions): string[] => offered(code, options).map((c) => c.insertText);
/** The text after the first candidate that starts with `insert` is accepted. */
function accepted(code: string, insert: string): string {
  const c = offered(code).find((x) => x.insertText.startsWith(insert));
  assert.ok(c, `${code}: ${insert}`);
  const [text] = at(code);
  return text.slice(0, c.replaceStart) + c.insertText + text.slice(c.replaceEnd);
}

const ALL = ['PLACEHOLDER."$$IP_YEAR$$" => ', 'PLACEHOLDER."$$IP_DAY$$" => ', 'PLACEHOLDER."$$regions$$" => '];
const NAMES = ['"$$IP_YEAR$$"', '"$$IP_DAY$$"', '"$$regions$$"'];

test('completion: every parameter at the start of an argument', () => {
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (|'), ALL);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES"(|) WHERE region = 1'), ALL);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (|', { keywordCase: 'lower' }), ALL.map((s) => s.replace('PLACEHOLDER', 'placeholder')));
  // a typed word: the start of the text or of the name
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (plac|)'), ALL);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (ip_y|)'), [ALL[0]]);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" ($$REG|)'), [ALL[2]]);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (year|)'), []);
  assert.equal(accepted('SELECT * FROM "app::CV_SALES" (ip_d|)', ALL[1]), 'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_DAY$$" => )');
  // before an arrow
  assert.equal(accepted('SELECT * FROM "app::CV_SALES" (ip_d| => :d)', 'PLACE'), 'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_DAY$$" => :d)');
});

test('completion: the name alone after PLACEHOLDER. and in quotes', () => {
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (PLACEHOLDER.|)'), NAMES);
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (placeholder.$$ip|)'), NAMES.slice(0, 2));
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (PLACEHOLDER."|'), NAMES);
  for (const typed of ['"|', '"|"', '"$$|', '"$$IP_Y|', '"IP_Y|"', '"$$IP_Y|EA$$"']) {
    assert.equal(accepted(`SELECT * FROM "app::CV_SALES" (PLACEHOLDER.${typed} => 1) s`, NAMES[0]), `SELECT * FROM "app::CV_SALES" (PLACEHOLDER.${NAMES[0]} => 1) s`, typed);
  }
});

test('completion: parameters that the call has are left out, in either form', () => {
  const list = 'SELECT * FROM "app::CV_SALES" (';
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$IP_YEAR$$" => '2026', |)`), ALL.slice(1));
  assert.deepEqual(inserts(`${list}|, placeholder."$$IP_YEAR$$" => '2026')`), ALL.slice(1));
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$IP_YEAR$$" => f(:a, 1), PLACEHOLDER."|", PLACEHOLDER."$$regions$$" => 'x')`), [NAMES[1]]);
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$IP_YEAR$$" => 1, PLACEHOLDER."$$IP_DAY$$" => 2, PLACEHOLDER."$$regions$$" => 3, |)`), []);
  // names are case-sensitive
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$ip_year$$" => 1, |)`), ALL);
  // those of another view in the statement
  assert.deepEqual(inserts(`SELECT * FROM _SYS_BIC."acme/CV_OLD" (PLACEHOLDER."$$IP_ONE$$" => 1) JOIN "app::CV_SALES" (|`), ALL);
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$IP_YEAR$$" => (SELECT MAX(y) FROM _SYS_BIC."acme/CV_OLD" (PLACEHOLDER."$$IP_DAY$$" => 1)), |)`), ALL.slice(1));
});

test('completion: the older form', () => {
  const list = 'SELECT * FROM "app::CV_SALES" (';
  const strings = NAMES.map((n) => n.replace(/"/g, "'"));
  assert.deepEqual(inserts(`${list}'PLACEHOLDER' = ('|`), strings);
  assert.deepEqual(inserts(`${list}'PLACEHOLDER' = ('$$ip|', '1'))`), strings.slice(0, 2));
  assert.equal(accepted(`${list}'PLACEHOLDER' = ('$$|', '1'))`, strings[2]), `${list}'PLACEHOLDER' = ('$$regions$$', '1'))`);
  assert.deepEqual(inserts(`${list}'PLACEHOLDER' = ('$$IP_YEAR$$', '1'), 'placeholder' = ('|', '2'))`), strings.slice(1));
  // not the value, not another string, and no argument of the other form
  assert.deepEqual(inserts(`${list}'PLACEHOLDER' = ('$$IP_YEAR$$', '|'))`), []);
  assert.deepEqual(inserts(`${list}'|`), []);
  assert.deepEqual(inserts(`${list}'PLACEHOLDER' = ('$$IP_YEAR$$', '1'), |)`), []);
  assert.deepEqual(inserts(`${list}PLACEHOLDER."$$IP_DAY$$" => 1, 'PLACEHOLDER' = ('|', '2'))`), [strings[0], strings[2]]);
});

test('completion: every place that reads the view, and every name of it', () => {
  for (const code of [
    'SELECT * FROM sales_view (|)',
    'SELECT * FROM t, "app::CV_SALES" (|',
    'SELECT * FROM t LEFT JOIN "app::CV_SALES" (|) s ON s.region = t.region',
    'SELECT * FROM t WHERE r IN (SELECT region FROM "app::CV_SALES" (|))',
    'MERGE INTO t USING "app::CV_SALES" (|) s ON t.r = s.region WHEN MATCHED THEN DELETE',
    'CREATE PROCEDURE p (OUT o tt) AS BEGIN o = SELECT * FROM "app::CV_SALES" (|); END;',
    'VIEW v AS SELECT * FROM "app::CV_SALES" (|)',
  ]) {
    assert.deepEqual(inserts(code), ALL, code);
  }
  assert.deepEqual(inserts('SELECT * FROM _SYS_BIC."acme/CV_OLD" (|'), ['PLACEHOLDER."$$IP_ONE$$" => ']);
  assert.deepEqual(inserts('SELECT * FROM "_SYS_BIC"."repo.acme/CV_OLD" (PLACEHOLDER."|'), ['"$$IP_ONE$$"']);
});

test('completion: no parameters elsewhere', () => {
  for (const code of [
    // no parameters: a view without them, a table, a table function, an unknown name
    'SELECT * FROM "app::CV_PLAIN" (|',
    'SELECT * FROM "app::SALES" (|',
    'SELECT * FROM "app::F" (|',
    'SELECT * FROM "app::NOWHERE" (|',
    'SELECT * FROM "app::CV_PLAIN" (PLACEHOLDER."|',
    // lists of columns, and a call
    'INSERT INTO "app::CV_SALES" (|',
    'UPSERT "app::CV_SALES" (|',
    'CREATE VIEW "app::CV_SALES" (|',
    'WITH "app::CV_SALES" (|',
    'SELECT "app::CV_SALES" (|',
    // the value of an argument, an expression, a finished list, inside a word, a quoted name that is no placeholder
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_YEAR$$" => |)',
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_YEAR$$" => f(|))',
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_YEAR$$" => 1) |',
    'SELECT * FROM "app::CV_SALES" (PLACE|HOLDER."$$IP_YEAR$$" => 1)',
    'SELECT * FROM "app::CV_SALES" (|"$$IP_YEAR$$" => 1)',
    'SELECT * FROM "app::CV_SALES" ("|',
    'SELECT * FROM "app::CV_SALES" (HINT."|',
    'SELECT * FROM "app::CV_SALES"; SELECT f(|',
    // comments and strings
    'SELECT * FROM "app::CV_SALES" (/* |',
    'SELECT * FROM "app::CV_SALES" (-- |',
    "SELECT 'FROM \"app::CV_SALES\" (|'",
  ]) {
    assert.deepEqual(inserts(code), [], code);
  }
  assert.deepEqual(inserts('SELECT * FROM "app::CV_SALES" (|', { schemaIndex: undefined }), []);
});

test('completion: detail, and the other candidates of the position stay', () => {
  assert.deepEqual(offered('SELECT * FROM "app::CV_SALES" (|').map((c) => [c.kind, c.sortPrefix, c.detail]), [
    ['variable', '0', 'NVARCHAR(4) · mandatory'],
    ['variable', '0', 'DATE · default current_date (SQL expression)'],
    ['variable', '0', 'NVARCHAR(10) · default EU, multiple values'],
  ]);
  const others = getSqlCompletions(...at('SELECT * FROM "app::CV_SALES" (|'), { schemaIndex: INDEX });
  assert.ok(others.some((c) => c.label === 'SELECT'));
  assert.ok(getSqlCompletions(...at('SELECT * FROM "app::SALES" s WHERE (|'), { schemaIndex: INDEX }).some((c) => c.label === 'IP_YEAR'));
});

const hover = (code: string): string | undefined => getSqlHover(...at(code), { schemaIndex: INDEX })?.markdown;
/** The text at the definition, with its file. */
const definition = (code: string): string[] => findWorkspaceDefinitions(...at(code), INDEX).map((l) => `${l.file}: ${FILES[l.file!].slice(l.start, l.end)}`);

test('hover and definition of a parameter, in either form', () => {
  for (const code of [
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_|DAY$$" => 1) s',
    'SELECT * FROM "app::CV_SALES" (placeholder."$$IP_DAY$$|" => 1',
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_YEAR$$" => 1, PLACEHOLDER.|"$$IP_DAY$$" => :d)',
    "SELECT * FROM sales_view ('PLACEHOLDER' = ('$$IP|_DAY$$', '1'))",
    'CREATE PROCEDURE p (IN d DATE, OUT o tt) AS BEGIN o = SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$|IP_DAY$$" => :d); END;',
  ]) {
    assert.equal(
      hover(code),
      '```hanasql\nPLACEHOLDER."$$IP_DAY$$" DATE  -- default current_date (SQL expression)\n```\n\n_Input parameter of "app::CV_SALES"_ · `db/CV_SALES.hdbcalculationview`',
      code
    );
    assert.deepEqual(definition(code), ['db/CV_SALES.hdbcalculationview: IP_DAY'], code);
  }
  const old = 'SELECT * FROM _SYS_BIC."acme/CV_OLD" (PLACEHOLDER."$$IP|_ONE$$" => 1)';
  assert.match(hover(old)!, /^```hanasql\nPLACEHOLDER\."\$\$IP_ONE\$\$"\n```\n\n_Input parameter of _SYS_BIC\."repo\.acme\/CV_OLD"_/);
  assert.deepEqual(definition(old), ['repo/acme/CV_OLD.calculationview: IP_ONE']);
});

test('hover and definition: nothing for unknown names and other places', () => {
  for (const code of [
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$ip|_day$$" => 1)',
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$VAR|_FILTER$$" => 1)',
    'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."IP|_DAY" => 1)',
    'SELECT * FROM "app::CV_SALES" (HINT."$$IP|_DAY$$" => 1)',
    'SELECT * FROM "app::CV_PLAIN" (PLACEHOLDER."$$IP|_DAY$$" => 1)',
    "SELECT * FROM \"app::CV_SALES\" ('PLACEHOLDER' = ('$$IP_YEAR$$', '$$IP|_DAY$$'))",
    "SELECT '$$IP|_DAY$$' FROM \"app::CV_SALES\"",
    'SELECT * FROM "app::CV_SALES" (/* PLACEHOLDER."$$IP|_DAY$$" */)',
  ]) {
    assert.equal(hover(code), undefined, code);
    assert.deepEqual(definition(code), [], code);
  }
});

test('hover: the card of the view lists its parameters', () => {
  assert.equal(
    hover('SELECT * FROM "app::CV|_SALES" (PLACEHOLDER."$$IP_YEAR$$" => 1)'),
    [
      '```hanasql\nVIEW "app::CV_SALES" (\n  REGION\n)\n```',
      '```hanasql\nPLACEHOLDER."$$IP_YEAR$$" NVARCHAR(4)  -- mandatory\nPLACEHOLDER."$$IP_DAY$$" DATE  -- default current_date (SQL expression)\nPLACEHOLDER."$$regions$$" NVARCHAR(10)  -- default EU, multiple values\n```',
      '_Workspace view_ · `db/CV_SALES.hdbcalculationview`',
    ].join('\n\n')
  );
  assert.equal(hover('SELECT * FROM "app::CV|_PLAIN"'), '```hanasql\nVIEW "app::CV_PLAIN" (\n  REGION\n)\n```\n\n_Workspace view_ · `db/CV_PLAIN.hdbcalculationview`');
});

test('hover: a derived parameter and an expression without a language', () => {
  const index = indexOf({
    'a.hdbcalculationview': view('CV', parameter('A', '', '<derivationRule><resourceUri>f</resourceUri></derivationRule>') + parameter('B', 'mandatory="true"', '<defaultExpression>date(\n  now())</defaultExpression>') + parameter('C', 'defaultExpressionLanguage="COLUMN_ENGINE"', '<defaultExpression>1</defaultExpression>')),
  });
  assert.match(
    getSqlHover(...at('SELECT * FROM c|v'), { schemaIndex: index })!.markdown,
    /"\$\$A\$\$" {2}-- derived from f\n.*"\$\$B\$\$" {2}-- mandatory, default date\( now\(\)\) \(expression\)\n.*"\$\$C\$\$" {2}-- default 1 \(column engine expression\)\n/
  );
});

test('hover and definition in the SQL strings of XSJS code', () => {
  const code = `var s = 'SELECT * FROM "app::CV_SALES" (PLACEHOLDER."$$IP_|DAY$$" => ?)';`;
  const target = entityTargetAt(...at(code), INDEX);
  assert.match(target!.markdown, /_Input parameter of "app::CV_SALES"_/);
  assert.equal(at(code)[0].slice(target!.start, target!.end), '"$$IP_DAY$$"');
  assert.deepEqual(target!.locations.map((l) => SALES.slice(l.start, l.end)), ['IP_DAY']);
});
