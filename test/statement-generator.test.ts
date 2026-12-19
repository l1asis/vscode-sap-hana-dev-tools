/**
 * Generate statements for database objects (`docs/specs/diagnostics/sql-intellisense.md` §13). Without VS Code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex, type IndexedObject } from '../src/analyzer/schema-index';
import type { TargetPlatforms } from '../src/analyzer/target-platforms';
import { format } from '../src/formatter/formatter';
import { resolveOptions, type PartialFormatterOptions } from '../src/formatter/options';
import {
  describeObject,
  generateStatements,
  insertionOffset,
  sqlName,
  statementObjectAt,
  type GeneratedStatement,
  type StatementKind,
  type StatementObject,
} from '../src/sql/statement-generator';

const CALCULATION_VIEW = `<?xml version="1.0" encoding="UTF-8"?>
<Calculation:scenario xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:Calculation="http://www.sap.com/ndb/BiModelCalculation.ecore" id="CV_SALES">
  <calculationViews><calculationView xsi:type="Calculation:ProjectionView" id="N1"><viewAttributes><viewAttribute id="REGION"/></viewAttributes></calculationView></calculationViews>
  <logicalModel id="N1">
    <attributes><attribute id="REGION"><keyMapping columnObjectName="N1" columnName="REGION"/></attribute></attributes>
    <baseMeasures><measure id="NET" aggregationType="sum" datatype="DECIMAL" length="15" scale="2"/></baseMeasures>
  </logicalModel>
</Calculation:scenario>`;

/** Path -> text; the language is the extension (`.sql`: `hanasql`). */
const FILES: Record<string, string> = {
  // HDI
  'db/src/sales/orders.hdbtable':
    'COLUMN TABLE "sales::ORDERS" (ID BIGINT, LINE INTEGER, AMOUNT DECIMAL(15, 2), "ORDER" INTEGER, NOTE NVARCHAR(10) HIDDEN, PRIMARY KEY (ID, LINE))',
  'db/src/sales/codes.hdbtable': 'COLUMN TABLE "sales::CODES" (CODE NVARCHAR(10) NOT NULL, LABEL NVARCHAR(40), UNIQUE (CODE))',
  'db/src/sales/log.hdbtable': 'COLUMN TABLE "sales::LOG" (MSG NVARCHAR(100))',
  'db/src/sales/pairs.hdbtable': 'COLUMN TABLE "sales::PAIRS" (A INTEGER, B INTEGER, PRIMARY KEY (A, B))',
  'db/src/sales/copy.hdbtable': 'COLUMN TABLE "sales::COPY" AS (SELECT * FROM "sales::LOG")',
  'db/src/sales/v.hdbview': 'VIEW "sales::V_ORDERS" AS SELECT o.ID, o.AMOUNT AS TOTAL FROM "sales::ORDERS" AS o',
  'db/src/sales/part.hdbview': 'VIEW "sales::V_PART" AS SELECT p.*, 1 AS FLAG FROM missing AS p',
  'db/src/sales/tf.hdbfunction':
    'FUNCTION "sales::OPEN_DAYS" (IN FROM_DAY DATE, IN N INTEGER) RETURNS TABLE (DAY DATE, OPEN INTEGER) AS BEGIN RETURN SELECT FROM_DAY AS DAY, N AS OPEN FROM DUMMY; END',
  'db/src/sales/sf.hdbfunction': 'FUNCTION "sales::TWICE" (IN X INTEGER) RETURNS Y INTEGER AS BEGIN Y = :X * 2; END',
  'db/src/sales/tt.hdbtabletype': 'TYPE "sales::TT_IDS" AS TABLE (ID BIGINT)',
  'db/src/sales/p.hdbprocedure':
    'PROCEDURE "sales::GET_ORDERS" (IN IV_ID BIGINT, IN IT_IDS "sales::TT_IDS", IN IV_LIMIT INTEGER DEFAULT 10, OUT ET_ORDERS TABLE (ID BIGINT), INOUT CV_COUNT INTEGER) AS BEGIN ET_ORDERS = SELECT ID FROM "sales::ORDERS"; END',
  'db/src/sales/broken.hdbprocedure': 'PROCEDURE "sales::BROKEN" (IN A INTEGER, IN B',
  'db/src/sales/lib.hdblibrary': 'LIBRARY "sales::LIB" AS BEGIN PUBLIC PROCEDURE RUN() AS BEGIN END; END',
  'db/src/sales/seq.hdbsequence': 'SEQUENCE "sales::SEQ_ORDERS" START WITH 1',
  'db/src/sales/syn.hdbsynonym':
    '{ "sales::SYN_ORDERS": { "target": { "object": "sales::ORDERS" } }, "sales::SYN_REMOTE": { "target": { "object": "R", "schema": "ELSEWHERE" } } }',
  'db/src/sales/model.hdbcds': 'namespace sales;\ncontext model {\n  entity Item {\n    key id : Integer;\n    label : String(20);\n  };\n};',
  // XS Classic
  'sap/demo/Customers.hdbtable':
    'table.schemaName = "SALES"; table.columns = [{name = "ID"; sqlType = INTEGER;}, {name = "Name"; sqlType = NVARCHAR; length = 60;}]; table.primaryKey.pkcolumns = ["ID"];',
  'sap/demo/model.hdbdd': "namespace sap.demo;\n@Schema: 'SALES'\ncontext model {\n  entity Item {\n    key id : Integer;\n    label : String(20);\n  };\n};",
  'sap/demo/CV_SALES.calculationview': CALCULATION_VIEW,
  // a script
  'scripts/setup.sql':
    'SET SCHEMA SALES;\nCREATE COLUMN TABLE "Mixed Case" ("ORDER" INTEGER PRIMARY KEY, "a$b}c\\" INTEGER);\nCREATE PUBLIC SYNONYM PS FOR SALES."Mixed Case";\nCREATE COLUMN TABLE NOWHERE (X INTEGER);',
};

const languageOf = (path: string): string => (path.endsWith('.sql') ? 'hanasql' : path.slice(path.lastIndexOf('.') + 1));
/** One workspace folder per platform: the package of a file comes from the namespaces of its own folder. */
const rootOf = (path: string): string => path.split('/')[0];

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) {
  INDEX.set(path, extractSchemaContent({ text, languageId: languageOf(path), file: path, root: rootOf(path), path }));
}

const DEFAULT_OPTIONS = resolveOptions({}, { tabSize: 4, insertSpaces: true, eol: '\n' });

/** The index object of `name` (`<schema>.<name>` or `<name>`). */
function objectNamed(name: string, schema?: string): IndexedObject {
  const [o] = INDEX.lookup({ ...(schema !== undefined ? { schema } : {}), name });
  assert.ok(o, `no object ${name}`);
  return o;
}

function statementsOf(name: string, schema?: string, options: PartialFormatterOptions = {}): GeneratedStatement[] {
  return generateStatements(describeObject(INDEX, objectNamed(name, schema)), resolveOptions(options, { tabSize: 4, insertSpaces: true, eol: '\n' }));
}

const kindsOf = (statements: readonly GeneratedStatement[]): StatementKind[] => statements.map((s) => s.kind);

/** The statement `kind` of `name`, failing when it is not offered. */
function statement(name: string, kind: StatementKind, schema?: string, options: PartialFormatterOptions = {}): GeneratedStatement {
  const s = statementsOf(name, schema, options).find((x) => x.kind === kind);
  assert.ok(s, `no ${kind} for ${name}`);
  return s;
}

/**
 * The snippet with its tab stops filled: a value with `1`, a table with `SALES."Mixed Case"`, the schema with `SALES`,
 * the grantee with `REPORTING`, a choice with `choice`.
 */
function fill(snippet: string, choice = (options: readonly string[]): string => options[0]): string {
  const FILLS: Record<string, string> = { '?': '1', '"<table>"': 'SALES."Mixed Case"', '"<schema>"': 'SALES', '"<grantee>"': 'REPORTING' };
  const unescape = (s: string): string => s.replace(/\\([$}\\,|])/g, '$1');
  return snippet.replace(/\\([$}\\])|\$\{\d+:((?:\\.|[^}\\])*)\}|\$\{\d+\|((?:\\.|[^|\\])*)\|\}/g, (all, escaped: string, value: string, options: string) => {
    if (escaped) return escaped;
    if (value !== undefined) {
      const v = unescape(value);
      assert.ok(v in FILLS, `unexpected tab stop ${v}`);
      return FILLS[v];
    }
    return choice(options.split(/(?<!\\),/).map(unescape));
  });
}

/** The snippet without its tab stops: their defaults, the first choice. */
const defaults = (snippet: string): string =>
  snippet.replace(/\\([$}\\])|\$\{\d+:((?:\\.|[^}\\])*)\}|\$\{\d+\|((?:\\.|[^|\\,])*)(?:,(?:\\.|[^|\\])*)?\|\}/g, (all, escaped: string, value: string, first: string) =>
    escaped ?? (value !== undefined ? value : first).replace(/\\([$}\\,|])/g, '$1')
  );

/** The analyzer's findings on `text`, with the index; `platforms`: the target platforms, all by default. */
function diagnosticsOf(text: string, platforms?: TargetPlatforms): string[] {
  const options = { schemaIndex: INDEX, schemaIndexFile: 'gen.sql', ...(platforms ? { targetPlatforms: platforms } : {}) };
  return analyzeDocument({ text, languageId: 'hanasql', filePath: 'gen.sql', options }).map(
    (d) => `${d.ruleId}: ${d.message}`
  );
}

// ---- statements per object (§13.4) ----------------------------------------------------------------------------------

test('table of an HDI container: every statement, a placeholder for the schema, the key of two columns', () => {
  const all = statementsOf('sales::ORDERS');
  assert.deepEqual(kindsOf(all), ['select', 'insert', 'update', 'delete', 'upsert', 'grant', 'revoke', 'drop']);
  const text = Object.fromEntries(all.map((s) => [s.kind, s.text]));
  assert.equal(text.select, 'SELECT\n    ID,\n    LINE,\n    AMOUNT,\n    "ORDER"\nFROM "<schema>"."sales::ORDERS";');
  assert.equal(text.insert, 'INSERT INTO "<schema>"."sales::ORDERS" (ID, LINE, AMOUNT, "ORDER", NOTE)\nVALUES (?, ?, ?, ?, ?);');
  assert.equal(text.update, 'UPDATE "<schema>"."sales::ORDERS"\nSET\n    AMOUNT = ?,\n    "ORDER" = ?,\n    NOTE = ?\nWHERE ID = ?\n    AND LINE = ?;');
  assert.equal(text.delete, 'DELETE FROM "<schema>"."sales::ORDERS"\nWHERE ID = ?\n    AND LINE = ?;');
  assert.equal(text.upsert, 'UPSERT "<schema>"."sales::ORDERS" (ID, LINE, AMOUNT, "ORDER", NOTE)\nVALUES (?, ?, ?, ?, ?) WITH PRIMARY KEY;');
  assert.equal(text.grant, 'GRANT SELECT ON "<schema>"."sales::ORDERS" TO "<grantee>";');
  assert.equal(text.revoke, 'REVOKE SELECT ON "<schema>"."sales::ORDERS" FROM "<grantee>";');
  assert.equal(text.drop, 'DROP TABLE "<schema>"."sales::ORDERS";');
  assert.deepEqual(
    all.map((s) => s.title),
    ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'UPSERT', 'GRANT', 'REVOKE', 'DROP'].map((k) => `Generate ${k} for sales::ORDERS`)
  );
});

test('snippets: tab stops in the order of the text, the privileges as a choice', () => {
  assert.equal(
    statement('sales::ORDERS', 'delete').snippet,
    'DELETE FROM ${1:"<schema>"}."sales::ORDERS"\nWHERE ID = ${2:?}\n    AND LINE = ${3:?};'
  );
  assert.equal(
    statement('sales::ORDERS', 'grant').snippet,
    'GRANT ${1|SELECT,INSERT,UPDATE,DELETE,ALTER,DROP,INDEX,REFERENCES,TRIGGER,UNMASKED,ALL PRIVILEGES|} ON ${2:"<schema>"}."sales::ORDERS" TO ${3:"<grantee>"};'
  );
  // a known schema is no tab stop
  assert.equal(statement('sap.demo::Customers', 'drop').snippet, 'DROP TABLE SALES."sap.demo::Customers";');
  for (const s of statementsOf('sales::ORDERS')) assert.equal(defaults(s.snippet), s.text, s.kind);
});

test('keys: a unique key without a primary key, no key, only key columns, no column list', () => {
  // the first unique key addresses the row; UPSERT needs the primary key
  assert.deepEqual(kindsOf(statementsOf('sales::CODES')), ['select', 'insert', 'update', 'delete', 'grant', 'revoke', 'drop']);
  assert.equal(statement('sales::CODES', 'update').text, 'UPDATE "<schema>"."sales::CODES"\nSET LABEL = ?\nWHERE CODE = ?;');
  // no key: neither UPDATE nor DELETE
  assert.deepEqual(kindsOf(statementsOf('sales::LOG')), ['select', 'insert', 'grant', 'revoke', 'drop']);
  // every column in the key: nothing to SET
  assert.deepEqual(kindsOf(statementsOf('sales::PAIRS')), ['select', 'insert', 'delete', 'upsert', 'grant', 'revoke', 'drop']);
  // AS (SELECT ...): the columns are not known
  assert.deepEqual(kindsOf(statementsOf('sales::COPY')), ['grant', 'revoke', 'drop']);
});

test('views: SELECT of their columns, the privileges of a view, DROP VIEW; not with columns missing', () => {
  assert.deepEqual(kindsOf(statementsOf('sales::V_ORDERS')), ['select', 'grant', 'revoke', 'drop']);
  assert.equal(statement('sales::V_ORDERS', 'select').text, 'SELECT\n    ID,\n    TOTAL\nFROM "<schema>"."sales::V_ORDERS";');
  assert.ok(statement('sales::V_ORDERS', 'grant').snippet.startsWith('GRANT ${1|SELECT,INSERT,UPDATE,DELETE,ALTER,DROP,UNMASKED,ALL PRIVILEGES|}'));
  assert.equal(statement('sales::V_ORDERS', 'drop').text, 'DROP VIEW "<schema>"."sales::V_ORDERS";');
  assert.deepEqual(kindsOf(statementsOf('sales::V_PART')), ['grant', 'revoke', 'drop']);
  // a view of the repository [XSC]
  assert.equal(statement('sap.demo/CV_SALES', 'select', '_SYS_BIC').text, 'SELECT\n    REGION,\n    NET\nFROM _SYS_BIC."sap.demo/CV_SALES";');
});

test('functions: SELECT from a table function with its arguments; a scalar function has none', () => {
  assert.deepEqual(kindsOf(statementsOf('sales::OPEN_DAYS')), ['select', 'grant', 'revoke', 'drop']);
  assert.equal(statement('sales::OPEN_DAYS', 'select').snippet, 'SELECT\n    DAY,\n    OPEN\nFROM ${1:"<schema>"}."sales::OPEN_DAYS"(${2:?}, ${3:?});');
  assert.equal(statement('sales::OPEN_DAYS', 'drop').text, 'DROP FUNCTION "<schema>"."sales::OPEN_DAYS";');
  assert.ok(statement('sales::OPEN_DAYS', 'grant').snippet.startsWith('GRANT ${1|EXECUTE,DEBUG,ALTER,DROP|}'));
  assert.deepEqual(kindsOf(statementsOf('sales::TWICE')), ['grant', 'revoke', 'drop']);
});

test('procedures: CALL with every parameter by name, a table for a tabular IN parameter; not with parameters missing', () => {
  assert.deepEqual(kindsOf(statementsOf('sales::GET_ORDERS')), ['call', 'grant', 'revoke', 'drop']);
  assert.equal(
    statement('sales::GET_ORDERS', 'call').snippet,
    'CALL ${1:"<schema>"}."sales::GET_ORDERS"(IV_ID => ${2:?}, IT_IDS => ${3:"<table>"}, IV_LIMIT => ${4:?}, ET_ORDERS => ${5:?}, CV_COUNT => ${6:?});'
  );
  assert.equal(statement('sales::GET_ORDERS', 'drop').text, 'DROP PROCEDURE "<schema>"."sales::GET_ORDERS";');
  assert.deepEqual(kindsOf(statementsOf('sales::BROKEN')), ['grant', 'revoke', 'drop']);
});

test('sequences, table types and libraries: the privileges they take and their DROP', () => {
  assert.deepEqual(kindsOf(statementsOf('sales::SEQ_ORDERS')), ['grant', 'revoke', 'drop']);
  assert.ok(statement('sales::SEQ_ORDERS', 'grant').snippet.startsWith('GRANT ${1|SELECT,DROP|}'));
  assert.equal(statement('sales::SEQ_ORDERS', 'drop').text, 'DROP SEQUENCE "<schema>"."sales::SEQ_ORDERS";');
  assert.deepEqual(kindsOf(statementsOf('sales::TT_IDS')), ['drop']);
  assert.equal(statement('sales::TT_IDS', 'drop').text, 'DROP TYPE "<schema>"."sales::TT_IDS";');
  assert.deepEqual(kindsOf(statementsOf('sales::LIB')), ['drop']);
  assert.equal(statement('sales::LIB', 'drop').text, 'DROP LIBRARY "<schema>"."sales::LIB";');
});

test('synonyms: the statements of the target under the synonym name; unresolved and public synonyms', () => {
  assert.deepEqual(kindsOf(statementsOf('sales::SYN_ORDERS')), ['select', 'insert', 'update', 'delete', 'upsert', 'grant', 'revoke', 'drop']);
  assert.equal(statement('sales::SYN_ORDERS', 'delete').text, 'DELETE FROM "<schema>"."sales::SYN_ORDERS"\nWHERE ID = ?\n    AND LINE = ?;');
  assert.equal(statement('sales::SYN_ORDERS', 'drop').text, 'DROP SYNONYM "<schema>"."sales::SYN_ORDERS";');
  assert.deepEqual(kindsOf(statementsOf('sales::SYN_REMOTE')), ['grant', 'revoke', 'drop']);
  assert.ok(statement('sales::SYN_REMOTE', 'grant').snippet.startsWith('GRANT ${1|SELECT,INSERT,UPDATE,DELETE,EXECUTE|}'));
  // a public synonym has no schema
  assert.equal(statement('PS', 'drop', 'PUBLIC').text, 'DROP PUBLIC SYNONYM PS;');
  assert.equal(statement('PS', 'select', 'PUBLIC').text, 'SELECT\n    "ORDER",\n    "a$b}c\\"\nFROM PS;');
  assert.equal(statementsOf('PS', 'PUBLIC')[0].title, 'Generate SELECT for PS');
});

// ---- names (§13.3) --------------------------------------------------------------------------------------------------

test('names: XS Classic objects named by their file, CDS entities with and without @Schema', () => {
  assert.equal(statement('sap.demo::Customers', 'update').text, 'UPDATE SALES."sap.demo::Customers"\nSET "Name" = ?\nWHERE ID = ?;');
  assert.equal(statementsOf('sap.demo::Customers')[0].title, 'Generate SELECT for SALES.sap.demo::Customers');
  assert.equal(statement('sap.demo::model.Item', 'delete').text, 'DELETE FROM SALES."sap.demo::model.Item"\nWHERE "id" = ?;');
  assert.equal(statement('sales::model.Item', 'delete').text, 'DELETE FROM "<schema>"."sales::model.Item"\nWHERE "id" = ?;');
  // an object of a script without a schema
  assert.equal(statement('NOWHERE', 'drop').text, 'DROP TABLE SALES.NOWHERE;');
});

test('names: quotes where a name needs them, reserved words, and snippet escapes', () => {
  assert.deepEqual(
    ['ORDERS', 'ORDER', 'Mixed Case', 'A#1', '1A', 'a"b', 'SELECT'].map(sqlName),
    ['ORDERS', '"ORDER"', '"Mixed Case"', 'A#1', '"1A"', '"a""b"', '"SELECT"']
  );
  const insert = statement('Mixed Case', 'insert', 'SALES');
  assert.equal(insert.text, 'INSERT INTO SALES."Mixed Case" ("ORDER", "a$b}c\\")\nVALUES (?, ?);');
  assert.equal(insert.snippet, 'INSERT INTO SALES."Mixed Case" ("ORDER", "a\\$b\\}c\\\\")\nVALUES (${1:?}, ${2:?});');
  assert.equal(defaults(insert.snippet), insert.text);
});

// ---- layout (§13.5) -------------------------------------------------------------------------------------------------

test('layout: the formatter settings, the choice in keywordCase; formatting the statement again changes nothing', () => {
  const lower = statement('sales::ORDERS', 'grant', undefined, { keywordCase: 'lower' });
  assert.equal(lower.text, 'grant select on "<schema>"."sales::ORDERS" to "<grantee>";');
  assert.ok(lower.snippet.startsWith('grant ${1|select,insert,update,delete,alter,drop,index,references,trigger,unmasked,all privileges|} on '));
  assert.equal(
    statement('sales::ORDERS', 'select', undefined, { commaPosition: 'leading', indentSize: 2 }).text,
    'SELECT\n  ID\n, LINE\n, AMOUNT\n, "ORDER"\nFROM "<schema>"."sales::ORDERS";'
  );
  assert.equal(statement('sales::ORDERS', 'select', undefined, { oneItemPerLine: [] }).text, 'SELECT ID, LINE, AMOUNT, "ORDER"\nFROM "<schema>"."sales::ORDERS";');
  const profiles: PartialFormatterOptions[] = [{}, { keywordCase: 'lower', commaPosition: 'leading' }, { oneItemPerLine: [], maxLineLength: 40 }, { indentStyle: 'tabs' }];
  for (const options of profiles) {
    const resolved = resolveOptions(options, { tabSize: 4, insertSpaces: true, eol: '\n' });
    for (const o of INDEX.objects()) {
      for (const s of generateStatements(describeObject(INDEX, o), resolved)) {
        assert.equal(format(s.text, resolved, {}, { fragment: true }), s.text, `${s.title} ${JSON.stringify(options)}`);
        assert.equal(defaults(s.snippet), s.text, s.title);
      }
    }
  }
});

// ---- the analyzer (§13.3) -------------------------------------------------------------------------------------------

test('every statement, at its defaults and filled in with each privilege, gives no diagnostic', () => {
  let count = 0;
  for (const o of INDEX.objects()) {
    // the objects of the XS Classic folder exist on XS Classic: a view of the repository is no finding there
    const platforms: TargetPlatforms | undefined = o.root === 'sap' ? ['xsc'] : undefined;
    for (const s of generateStatements(describeObject(INDEX, o), DEFAULT_OPTIONS)) {
      assert.deepEqual(diagnosticsOf(s.text, platforms), [], s.text);
      assert.deepEqual(diagnosticsOf(fill(s.snippet), platforms), [], fill(s.snippet));
      const choices = /\$\{\d+\|([^|]*)\|\}/.exec(s.snippet)?.[1].split(',') ?? [];
      for (const c of choices) assert.deepEqual(diagnosticsOf(fill(s.snippet, () => c), platforms), [], `${s.title} ${c}`);
      count++;
    }
  }
  assert.ok(count > 60, String(count));
  // Negative: the check sees a wrong column
  assert.notDeepEqual(diagnosticsOf('SELECT NOPE FROM SALES."sap.demo::Customers";'), []);
});

test('the generated CALL without the schema placeholder is checked against the procedure, and fits', () => {
  // the defaults of the snippet: `?` for a value, a table name for a table
  const text = statement('sales::GET_ORDERS', 'call').text.replace('"<schema>".', '');
  assert.deepEqual(diagnosticsOf(text), [], text);
  assert.deepEqual(diagnosticsOf(text.replace('"<table>"', 'SALES."Mixed Case"')), []);
  // Negative: the check reads the procedure
  assert.deepEqual(diagnosticsOf(text.replace('IV_ID => ?, ', '')), [
    `HANA-LINT-410: "sales::GET_ORDERS" needs a value for 'IV_ID': the parameter has no default.`,
  ]);
  assert.deepEqual(diagnosticsOf(text.replace('ET_ORDERS => ?', 'ET_ORDERS => 1')), [
    `HANA-LINT-410: OUT parameter 'ET_ORDERS' of "sales::GET_ORDERS" needs a parameter marker (?) that receives its value, not 1.`,
  ]);
});

test('the generated SELECT of a table function without the schema placeholder is checked against the function, and fits', () => {
  const text = statement('sales::OPEN_DAYS', 'select').text.replace('"<schema>".', '');
  assert.match(text, /"sales::OPEN_DAYS"\(\?, \?\);$/);
  assert.deepEqual(diagnosticsOf(text), [], text);
  // Negative: the check reads the function
  assert.deepEqual(diagnosticsOf(text.replace('(?, ?)', '(?)')), [
    `HANA-LINT-416: "sales::OPEN_DAYS" needs a value for 'N': the parameter has no default.`,
  ]);
  assert.deepEqual(diagnosticsOf(text.replace('(?, ?)', '(?, ?, ?)')), [`HANA-LINT-416: "sales::OPEN_DAYS" has 2 parameters, and this call passes 3 arguments.`]);
});

// ---- the description (§13.2) ---------------------------------------------------------------------------------------

test('describeObject: the plain description that the generator reads', () => {
  const orders = describeObject(INDEX, objectNamed('sales::ORDERS'));
  assert.deepEqual(orders, {
    kind: 'table',
    schema: null,
    name: 'sales::ORDERS',
    columns: [{ name: 'ID' }, { name: 'LINE' }, { name: 'AMOUNT' }, { name: 'ORDER' }, { name: 'NOTE', hidden: true }],
    primaryKey: ['ID', 'LINE'],
  });
  assert.deepEqual(describeObject(INDEX, objectNamed('sales::CODES')).uniqueKeys, [['CODE']]);
  assert.deepEqual(describeObject(INDEX, objectNamed('sales::GET_ORDERS')).parameters, [
    { name: 'IV_ID', mode: 'IN' },
    { name: 'IT_IDS', mode: 'IN', table: true },
    { name: 'IV_LIMIT', mode: 'IN' },
    { name: 'ET_ORDERS', mode: 'OUT', table: true },
    { name: 'CV_COUNT', mode: 'INOUT' },
  ]);
  assert.equal(describeObject(INDEX, objectNamed('sales::BROKEN')).parameters, undefined);
  assert.equal(describeObject(INDEX, objectNamed('sales::SYN_REMOTE')).target, undefined);
  assert.equal(describeObject(INDEX, objectNamed('sales::SYN_ORDERS')).target?.name, 'sales::ORDERS');
  // the generator needs no index: a description from elsewhere
  const catalog: StatementObject = { kind: 'table', schema: 'HR', name: 'STAFF', columns: [{ name: 'ID' }, { name: 'NAME' }], primaryKey: ['ID'] };
  assert.equal(generateStatements(catalog, DEFAULT_OPTIONS)[2].text, 'UPDATE HR.STAFF\nSET NAME = ?\nWHERE ID = ?;');
});

// ---- the object at the cursor and the place in a script (§13.6) -------------------------------------------------

test('statementObjectAt: a reference, the name a file defines; nothing on a column, an unknown name, a keyword', () => {
  const text = 'SELECT o.AMOUNT FROM "sales::ORDERS" AS o JOIN UNKNOWN_T u ON u.ID = o.ID;';
  const at = (needle: string, delta = 1): IndexedObject | undefined => statementObjectAt(text, text.indexOf(needle) + delta, INDEX, 'gen.sql');
  assert.equal(at('"sales::ORDERS"')?.name, 'ORDERS');
  assert.equal(at('AMOUNT'), undefined);
  assert.equal(at('UNKNOWN_T'), undefined);
  assert.equal(at('SELECT'), undefined);
  assert.equal(at('JOIN'), undefined);
  // the definition of the file itself
  const own = FILES['db/src/sales/p.hdbprocedure'];
  assert.equal(statementObjectAt(own, own.indexOf('GET_ORDERS'), INDEX, 'db/src/sales/p.hdbprocedure')?.kind, 'procedure');
  const script = FILES['scripts/setup.sql'];
  assert.equal(statementObjectAt(script, script.indexOf('Mixed'), INDEX, 'scripts/setup.sql')?.name, 'Mixed Case');
  // Negative: a CALL of a procedure the index knows, a name of a procedure the index does not
  assert.equal(statementObjectAt('CALL "sales::GET_ORDERS"(1);', 7, INDEX, 'gen.sql')?.kind, 'procedure');
  assert.equal(statementObjectAt('CALL NOPE(1);', 7, INDEX, 'gen.sql'), undefined);
});

test('insertionOffset: after the line of the statement, after a whole CREATE statement of the script, at the end', () => {
  const text = 'SELECT * FROM T; -- note\nSELECT 1 FROM DUMMY;\nCREATE PROCEDURE P AS BEGIN\n  SELECT A FROM T;\nEND;\nSELECT 2 FROM DUMMY';
  assert.equal(insertionOffset(text, 15), text.indexOf('\n'));
  const defined = extractSchemaContent({ text, languageId: 'hanasql', file: 'x.sql', root: '', path: 'x.sql' }).objects;
  const body = text.indexOf('A FROM T');
  assert.equal(insertionOffset(text, body, defined), text.indexOf('END;') + 4);
  assert.equal(insertionOffset(text, text.indexOf(' P ') + 1, defined), text.indexOf('END;') + 4);
  // Negative: without the CREATE statement, the first ; of the body
  assert.equal(insertionOffset(text, body), text.indexOf(';\nEND') + 1);
  assert.equal(insertionOffset(text, text.indexOf('SELECT 2')), text.length);
});
