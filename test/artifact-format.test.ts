import test from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { formatClassicKv } from '../src/formatter/classic-kv';
import { formatCds } from '../src/formatter/cds';
import { formatXsodata } from '../src/formatter/xsodata';
import {
  ALL_FORMATTER_LANGUAGES,
  formatDocument,
  supportsRangeFormatting,
} from '../src/formatter/dispatch';
import { format } from '../src/formatter/formatter';
import { formatClassicHdbrole, isClassicHdbrole } from '../src/formatter/hdbrole';
import { formatJsonArtifact } from '../src/formatter/json';
import { formatMigrationTable } from '../src/formatter/migration-table';
import { EditorOptions, PartialFormatterOptions } from '../src/formatter/options';
import {
  applyOffsetEdits,
  extractJsPragmaRegions,
  restoreJsPragmaRegions,
} from '../src/formatter/xsjs';

const ROOT = path.resolve(__dirname, '..', '..');
const ED: EditorOptions = { tabSize: 4, insertSpaces: true, eol: '\n' };

const kv = (text: string, opts: PartialFormatterOptions = {}): string =>
  formatClassicKv(text, opts, ED);
const cds = (text: string, opts: PartialFormatterOptions = {}): string =>
  formatCds(text, opts, ED);
const odata = (text: string, opts: PartialFormatterOptions = {}): string =>
  formatXsodata(text, opts, ED);
const sql = (text: string, opts: PartialFormatterOptions = {}): string =>
  format(text, opts, ED);

// ===========================================================================
// 1. Classic KV Artifacts (.hdbtable, .hdbstructure, .hdbview, .hdbsequence, .hdbschema, .hdbti)
// ===========================================================================

test('classic-kv: .hdbtable & .hdbstructure formatting and case preservation', () => {
  const input =
    'table.schemaName="MYSCHEMA";table.tableType=COLUMNSTORE;' +
    'table.columns=[{name="ID";sqlType=INTEGER;nullable=false;},{name="NAME";sqlType=NVARCHAR;length=80;defaultValue="anon";}];' +
    'table.primaryKey.pkcolumns=["ID"];';

  const expected = [
    'table.schemaName = "MYSCHEMA";',
    'table.tableType = COLUMNSTORE;',
    'table.columns = [',
    '    { name = "ID"; sqlType = INTEGER; nullable = false; },',
    '    { name = "NAME"; sqlType = NVARCHAR; length = 80; defaultValue = "anon"; }',
    '];',
    'table.primaryKey.pkcolumns = ["ID"];',
    '',
  ].join('\n');

  const out = kv(input);
  assert.strictEqual(out, expected);
  assert.strictEqual(kv(out), out, 'idempotent');
});

test('classic-kv: .hdbview embedded SQL, unbracketed depends_on, missing semicolon recovery', () => {
  const input = [
    'schema="MYSCHEMA";',
    'query="select id,name from \\"MYSCHEMA\\".\\"MYTAB\\" where active=1;";',
    'depends_on="pkg::T1","pkg::V1";',
    'public=false',
  ].join('\n');

  const out = kv(input);
  assert.ok(out.includes('schema = "MYSCHEMA";'));
  assert.ok(out.includes('depends_on = ["pkg::T1", "pkg::V1"];'));
  assert.ok(out.includes('public = false;'));
  // Embedded SQL must NOT have a trailing semicolon inside the string literal
  assert.ok(!out.includes('active = 1;'));
  assert.ok(out.includes('\\"MYSCHEMA\\".\\"MYTAB\\"'), 'preserves escaped double quotes');
  assert.strictEqual(kv(out), out, 'idempotent');
});

test('classic-kv: .hdbview long query formats multi-line SQL inside string literal without trailing semicolon', () => {
  const input =
    'schema = "MYSCHEMA";\n' +
    'query = "select a.id, a.col1, b.col2, b.col3 from \\"MYSCHEMA\\".\\"TAB_A\\" a inner join \\"MYSCHEMA\\".\\"TAB_B\\" b on a.id = b.id where a.status = 1 order by a.id;";\n';

  const out = kv(input, { maxLineLength: 80 });
  assert.ok(out.includes('query = "\n'));
  assert.ok(out.includes('\n    SELECT\n'));
  assert.ok(!out.includes('ORDER BY a.id;'));
  assert.ok(out.includes('    ORDER BY a.id\n";'));
  assert.strictEqual(kv(out, { maxLineLength: 80 }), out, 'idempotent');
});

test('classic-kv: .hdbsequence and .hdbschema formatting with reset_by SQL', () => {
  const seqIn =
    'schema="MYSCHEMA";increment_by=1;start_with=100;nomaxvalue=true;' +
    'reset_by="select coalesce(max(id), 0) + 1 from \\"MYSCHEMA\\".\\"MYTAB\\"";';
  const seqOut = kv(seqIn);
  assert.ok(seqOut.includes('schema = "MYSCHEMA";'));
  assert.ok(seqOut.includes('SELECT COALESCE(MAX(id), 0) + 1'));
  assert.ok(seqOut.includes('FROM \\"MYSCHEMA\\".\\"MYTAB\\"'));
  assert.ok(!seqOut.includes('\\"MYTAB\\";'), 'embedded SQL must not end with a semicolon');
  assert.strictEqual(kv(seqOut), seqOut);

  const schemaOut = kv('schema_name="APP_SCHEMA";');
  assert.strictEqual(schemaOut, 'schema_name = "APP_SCHEMA";\n');
});

test('classic-kv: .hdbti always expands import structs and formats colon pairs', () => {
  const input =
    'import=[{hdbtable="pkg::MyTab";file="pkg:data.csv";header=false;delimField=";";delimEnclosing="\\"";keys=["MANDT":"100","SPRAS":"E"];}];';

  const expected = [
    'import = [',
    '    {',
    '        hdbtable = "pkg::MyTab";',
    '        file = "pkg:data.csv";',
    '        header = false;',
    '        delimField = ";";',
    '        delimEnclosing = "\\"";',
    '        keys = [ "MANDT" : "100", "SPRAS" : "E" ];',
    '    }',
    '];',
    '',
  ].join('\n');

  const out = kv(input);
  assert.strictEqual(out, expected);
  assert.strictEqual(kv(out), out, 'idempotent');
});

test('classic-kv: comments, pragmas, blank lines, and malformed input recovery', () => {
  const input = [
    '// leading comment',
    '',
    '',
    '',
    'schema_name="S1"; // inline comment',
    '// hanasql-format off',
    'weird   =   [  1 ,   2  ];',
    '// hanasql-format on',
    '/* trailing comment */',
  ].join('\n');

  const out = kv(input, { maxConsecutiveBlankLines: 1 });
  assert.ok(out.includes('// leading comment\n\nschema_name = "S1"; // inline comment'));
  assert.ok(out.includes('weird   =   [  1 ,   2  ];'), 'pragma region preserved verbatim');
  assert.ok(out.includes('/* trailing comment */'));

  // Malformed recovery: unclosed struct / missing value must not throw or lose code
  const malformed = 'table.schemaName = "S1"; table.columns = [ { name = "A"; sqlType =';
  const rec = kv(malformed);
  assert.ok(rec.includes('table.schemaName = "S1";'));
  assert.ok(rec.includes('name = "A";'));
});

test('dispatch: routes KV vs HDI DDL dual extensions accurately', () => {
  const kvTable = 'table.schemaName = "S"; table.columns = [{name="ID";sqlType=INTEGER;}];';
  const hdiTable = 'column table "T" (id integer primary key)';

  const outKv = formatDocument('hdbtable', kvTable, {}, ED);
  const outHdi = formatDocument('hdbtable', hdiTable, { trailingSemicolon: 'add' }, ED);

  assert.ok(outKv.includes('table.schemaName = "S";'));
  assert.ok(outHdi.includes('COLUMN TABLE "T"'));
  assert.ok(!outHdi.trimEnd().endsWith(';'), 'HDI .hdbtable must not get trailing semicolon');

  assert.strictEqual(supportsRangeFormatting('hdbtable', kvTable), false);
  assert.strictEqual(supportsRangeFormatting('hdbtable', hdiTable), true);
  assert.strictEqual(supportsRangeFormatting('hdbti', 'import = [];'), false);
  assert.strictEqual(supportsRangeFormatting('hdbschema', 'schema_name = "S";'), false);
  assert.strictEqual(supportsRangeFormatting('hdbcds', 'entity E {};'), false);
  assert.strictEqual(supportsRangeFormatting('xsodata', 'service {}'), false);
});

// ===========================================================================
// 2. CDS Formatting (.hdbdd, .hdbcds)
// ===========================================================================

test('cds: namespace, using, annotations, entity, context, technical configuration', () => {
  const input = [
    'namespace pkg.model;',
    'using pkg.base::Types as T;',
    '@Schema : "MY_SCHEMA"',
    'context MyCtx {',
    '@Catalog.tableType : #COLUMN',
    '@nokey',
    'entity Order { key id : Integer; items : Association[*] to Item on items.orderId = id; addr : { street : String(60); zip : String(10); }; } technical configuration { column store; partition by hash (id) partitions 4; };',
    'type MyEnum : String(10) { open = \'O\'; closed = \'C\'; };',
    'context Empty {};',
    '};',
  ].join('\n');

  const out = cds(input);
  assert.ok(out.startsWith('namespace pkg.model;\nusing pkg.base::Types as T;\n\n@Schema: "MY_SCHEMA"\ncontext MyCtx {\n'));
  assert.ok(out.includes('    @Catalog.tableType: #COLUMN\n    @nokey\n    entity Order {\n'));
  assert.ok(out.includes('        key id : Integer;\n'));
  assert.ok(out.includes('        addr : {\n            street : String(60);\n            zip : String(10);\n        };\n'));
  assert.ok(out.includes('    } technical configuration {\n        column store;\n'));
  assert.ok(out.includes('    };\n'));
  assert.ok(out.includes('    type MyEnum : String(10) {\n'));
  assert.ok(out.includes('    context Empty {};'));
  assert.strictEqual(cds(out), out, 'idempotent');
});

test('cds: views with parameters, select from, mixin/into, where/group by/order by, and CAP identifiers', () => {
  const input =
    'view OrderSummary with parameters p_status : String(10) as select from Order ' +
    'mixin { cust : Association[1] to Customer on cust.id = customerId; } ' +
    'into { id, ![order-total] as total, cust.name } ' +
    'where status = :p_status and amount >= 10 ' +
    'group by id, ![order-total], cust.name ' +
    'having count(*) > 0 order by id asc;';

  const out = cds(input);
  assert.ok(out.includes('view OrderSummary with parameters p_status : String(10) as select from Order'));
  assert.ok(out.includes('mixin {\n'));
  assert.ok(out.includes('into {\n'));
  assert.ok(out.includes('![order-total] as total'));
  assert.ok(out.includes('status = :p_status'), 'no space after parameter colon');
  assert.ok(out.includes('\nwhere status = :p_status'));
  assert.ok(out.includes('\ngroup by id'));
  assert.ok(out.includes('\nhaving count(*) > 0'));
  assert.ok(out.includes('\norder by id asc;'));
  assert.strictEqual(cds(out), out, 'idempotent');

  // Projection syntax `.{ ... }`
  const projOut = cds('view V as select from Header { orders[status = \'open\'].{ id as orderId, total } };');
  assert.ok(projOut.includes('.{\n'));
  assert.strictEqual(cds(projOut), projOut, 'projection idempotent');
});

test('cds: comments, hanasql-format off pragma, and malformed recovery', () => {
  const input = [
    '//header',
    'namespace a.b;',
    '/**doc*/',
    '// hanasql-format off',
    'entity   Weird   {  x:Integer;  };',
    '// hanasql-format on',
    'entity Good{y:String(20);};',
  ].join('\n');

  const out = cds(input, { spaceAfterCommentMarker: true });
  assert.ok(out.includes('// header'));
  assert.ok(out.includes('/**doc*/') || out.includes('/** doc*/'));
  assert.ok(out.includes('entity   Weird   {  x:Integer;  };'), 'pragma region untouched');
  assert.ok(out.includes('entity Good {\n    y : String(20);\n};'));

  // Malformed unclosed brace/paren does not crash
  const broken = 'context C { entity E { a : String(10';
  const broOut = cds(broken);
  assert.ok(broOut.includes('context C {'));
  assert.ok(broOut.includes('entity E {'));
});

// ===========================================================================
// 3. XSODATA Formatting (.xsodata)
// ===========================================================================

test('xsodata: service, short vs multi-clause entity, association, settings, annotations', () => {
  const input = [
    'service namespace "acme.app" {',
    '"acme.app::Simple" as "Simple";',
    '"MYSCHEMA"."MY_TABLE" as "Orders" with ("ID", "AMOUNT") keys ("ID") concurrencytoken navigates ("OrderItems" as "Items") create using "acme.app:exit.xsjslib::create" update events (before "acme.app:exit.xsjslib::beforeUpd") delete forbidden;',
    'association "OrderItems" principal "Orders"("ID") multiplicity "1" dependent "Items"("ORDER_ID") multiplicity "*";',
    '}',
    'annotations { enable OData4SAP; }',
    'settings { support null; content cache-control "max-age=60"; limits max_records = 500, max_expanded_records = 1000; }',
  ].join('\n');

  const out = odata(input, { maxLineLength: 100 });
  // Short single exposure stays one line
  assert.ok(out.includes('    "acme.app::Simple" as "Simple";\n'));
  // Catalog dot keeps no spaces, multi-clause entity wraps at +2
  assert.ok(out.includes('    "MYSCHEMA"."MY_TABLE" as "Orders"\n'));
  assert.ok(out.includes('        with ("ID", "AMOUNT")\n'));
  assert.ok(out.includes('        keys ("ID")\n'));
  assert.ok(out.includes('        concurrencytoken\n'));
  assert.ok(out.includes('        navigates ("OrderItems" as "Items")\n'));
  assert.ok(out.includes('        create using "acme.app:exit.xsjslib::create"\n'));
  assert.ok(out.includes('        update events (before "acme.app:exit.xsjslib::beforeUpd")\n'));
  assert.ok(out.includes('        delete forbidden;\n'));
  // Association wraps principal / dependent, join paren attached without space
  assert.ok(out.includes('    association "OrderItems"\n'));
  assert.ok(out.includes('        principal "Orders"("ID") multiplicity "1"\n'));
  assert.ok(out.includes('        dependent "Items"("ORDER_ID") multiplicity "*";\n'));
  // Settings expand cleanly; cache-control intact; top-level blocks separated by blank line
  assert.ok(out.includes('\n}\n\nannotations {\n    enable OData4SAP;\n}\n\nsettings {\n    support null;\n    content cache-control "max-age=60";\n'));
  assert.strictEqual(odata(out, { maxLineLength: 100 }), out, 'idempotent');
});

test('xsodata: a `;` after a block inside of the service stays as it is written, one after a top-level block goes', () => {
  const cases: readonly (readonly [string, string])[] = [
    // after the service: no `;` can stand there
    ['service { } settings { support null; }', 'service {}\n\nsettings {\n    support null;\n}\n'],
    ['service { }; settings { support null; };', 'service {}\n\nsettings {\n    support null;\n}\n'],
    ['service { } annotations { enable OData4SAP; }; settings { };', 'service {}\n\nannotations {\n    enable OData4SAP;\n}\n\nsettings {}\n'],
    // inside of the service: neither removed nor added
    ['service { settings { support null; }; "a::T" as "T"; }', 'service {\n    settings {\n        support null;\n    };\n    "a::T" as "T";\n}\n'],
    ['service { settings { support null; } "a::T" as "T"; }', 'service {\n    settings {\n        support null;\n    }\n    "a::T" as "T";\n}\n'],
    ['service { "a::T" as "T"; settings { }; }', 'service {\n    "a::T" as "T";\n    settings {};\n}\n'],
    ['service { settings { }\n; }', 'service {\n    settings {};\n}\n'],
    // behind comments
    ['service { settings { } /* a */ ; "a::T"; }', 'service {\n    settings {};\n    /* a */\n    "a::T";\n}\n'],
    ['service { settings { support null; } // a\n; }', 'service {\n    settings {\n        support null;\n    };\n    // a\n}\n'],
    ['service { settings { } /* ; */ "a::T"; }', 'service {\n    settings {}\n    /* ; */\n    "a::T";\n}\n'],
    // open blocks get no `;`
    ['service { settings { support null;', 'service {\n    settings {\n        support null;\n'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(odata(input), expected, input);
    assert.equal(odata(expected), expected, `idempotent: ${input}`);
  }
});

test('xsodata: the clauses that the guides do not describe', () => {
  const input = [
    'service{scopes(create("a.C"),read("a.R"),update("a.U"),delete("a.D"));metadata   using "a::exit";',
    '"a::T" as "T" key("ID") concurrencytoken retain  order navigates("N" as "M") expand via global temporary table create forbidden scopes(read("a.S"));',
    '"a::U" as "U" key generate local "G" aggregates always(COUNT of "ID") admindata add created by,skip modified at;}',
    'settings{admindata add created by,add created at,add modified by,add modified at;limits max_records=5,max_body_size=5mb;noDimensionAnnoOnTextProperty true;}',
  ].join('\n');
  const expected = [
    'service {',
    '    scopes (',
    '        create ("a.C"),',
    '        read ("a.R"),',
    '        update ("a.U"),',
    '        delete ("a.D")',
    '    );',
    '    metadata using "a::exit";',
    '    "a::T" as "T"',
    '        key ("ID")',
    '        concurrencytoken',
    '        retain order',
    '        navigates ("N" as "M")',
    '        expand via global temporary table',
    '        create forbidden',
    '        scopes (read ("a.S"));',
    '    "a::U" as "U"',
    '        key generate local "G"',
    '        aggregates always (COUNT of "ID")',
    '        admindata add created by, skip modified at;',
    '}',
    '',
    'settings {',
    '    admindata add created by,',
    '        add created at,',
    '        add modified by,',
    '        add modified at;',
    '    limits max_records = 5, max_body_size = 5mb;',
    '    noDimensionAnnoOnTextProperty true;',
    '}',
    '',
  ].join('\n');
  assert.equal(odata(input, { maxLineLength: 60 }), expected);
  assert.equal(odata(expected, { maxLineLength: 60 }), expected, 'idempotent');
  // a blank in a size would break it, and one that is there is not removed
  assert.ok(odata('service { } settings { limits max_body_size = 1.5MB; }').includes('max_body_size = 1.5MB;'));
  assert.ok(odata('service { } settings { limits max_body_size = 5 mb; }').includes('max_body_size = 5 mb;'));
});

test('xsodata: long navigates & events wrapping, empty service, comments, pragmas, malformed recovery', () => {
  const input = [
    'service {}',
    'service namespace "pkg.nav" {',
    '// entity comment',
    '"pkg.nav::Main" as "Main" navigates ("NavAssocOne" as "FirstNavigation", "NavAssocTwo" as "SecondNavigation", "NavAssocThree" as "ThirdNavigation");',
    '// hanasql-format off',
    '"pkg.nav::Raw"    as   "Raw" ;',
    '// hanasql-format on',
    '}',
  ].join('\n');

  const out = odata(input, { maxLineLength: 80 });
  assert.ok(out.startsWith('service {}\n\nservice namespace "pkg.nav" {\n'));
  assert.ok(out.includes('    // entity comment\n'));
  assert.ok(
    out.includes(
      [
        '        navigates (',
        '            "NavAssocOne" as "FirstNavigation",',
        '            "NavAssocTwo" as "SecondNavigation",',
        '            "NavAssocThree" as "ThirdNavigation"',
        '        );',
      ].join('\n')
    )
  );
  assert.ok(out.includes('"pkg.nav::Raw"    as   "Raw" ;'), 'pragma region preserved verbatim');
  assert.strictEqual(odata(out, { maxLineLength: 80 }), out, 'idempotent');

  // Missing semicolon & unclosed brace recovery
  const malformed = 'service { "pkg::A" as "A"\nannotations { enable OData4SAP;';
  const rec = odata(malformed);
  assert.ok(rec.includes('"pkg::A" as "A"'));
  assert.ok(rec.includes('enable OData4SAP;'));
});

// ===========================================================================
// 4. HDI Headerless & SQLScript Edge Cases
// ===========================================================================

test('hdi: headerless .hdbprocedure and .hdbfunction with USING library preserve no trailing semicolon', () => {
  const hdbproc = [
    'PROCEDURE "pkg::proc_with_lib" ( IN iv_in NVARCHAR(50), OUT ov_out NVARCHAR(50) )',
    'LANGUAGE SQLSCRIPT',
    'SQL SECURITY INVOKER',
    'READS SQL DATA',
    'AS',
    'USING SYS.SQLSCRIPT_STRING AS STR_LIB;',
    'BEGIN',
    '    ov_out = STR_LIB:TRIM(:iv_in);',
    'END',
  ].join('\n');

  const outProc = sql(hdbproc, { trailingSemicolon: 'add' });
  assert.ok(!outProc.trimEnd().endsWith(';'), 'HDI .hdbprocedure with USING must not end with ;');
  assert.ok(outProc.includes('USING SYS.SQLSCRIPT_STRING AS STR_LIB;'));
  assert.strictEqual(sql(outProc, { trailingSemicolon: 'add' }), outProc, 'idempotent');

  const hdbfunc = [
    'FUNCTION "pkg::fn_with_lib" ( IN iv_in NVARCHAR(50) )',
    'RETURNS ov_out NVARCHAR(50)',
    'LANGUAGE SQLSCRIPT',
    'SQL SECURITY INVOKER AS',
    'USING SYS.SQLSCRIPT_STRING AS STR_LIB;',
    'BEGIN',
    '    RETURN STR_LIB:TRIM(:iv_in);',
    'END',
  ].join('\n');

  const outFunc = sql(hdbfunc, { trailingSemicolon: 'add' });
  assert.ok(!outFunc.trimEnd().endsWith(';'), 'HDI .hdbfunction with USING must not end with ;');
});

test('hdi: .hdblibrary, .hdbtabletype, and .hdbprojectionview omit trailing semicolon under add mode', () => {
  const lib = 'LIBRARY "pkg::my_lib" LANGUAGE SQLSCRIPT AS BEGIN PUBLIC FUNCTION f(x INT) RETURNS INT AS BEGIN RETURN :x + 1; END; END';
  const outLib = sql(lib, { trailingSemicolon: 'add' });
  assert.ok(!outLib.trimEnd().endsWith(';'), 'HDI .hdblibrary must not end with ;');

  const tableType = 'TYPE "pkg::T_ITEM" AS TABLE ( ID INTEGER, NAME NVARCHAR(100) )';
  const outType = sql(tableType, { trailingSemicolon: 'add' });
  assert.ok(!outType.trimEnd().endsWith(';'), 'HDI .hdbtabletype must not end with ;');

  const projView = 'PROJECTION VIEW "pkg::V_PROJ" AS SELECT id, name FROM "pkg::T"';
  const outProj = sql(projView, { trailingSemicolon: 'add' });
  assert.ok(!outProj.trimEnd().endsWith(';'), 'HDI .hdbprojectionview must not end with ;');

  // Negative check: regular DDL CREATE PROCEDURE & standalone SELECT DO receive trailing semicolon
  const ddlProc = 'CREATE PROCEDURE "MY_PROC" () AS USING SYS.SQLSCRIPT_STRING AS L; BEGIN SELECT 1 FROM DUMMY; END';
  const outDdl = sql(ddlProc, { trailingSemicolon: 'add' });
  assert.ok(outDdl.trimEnd().endsWith('END;'), 'regular CREATE PROCEDURE gets trailing ; under add mode');
});

// ===========================================================================
// 5. Real Sample Fixtures Regression & Idempotency
// ===========================================================================

test('samples: formatting sample artifacts produces valid, idempotent output without errors', () => {
  const cases: Array<[string, string]> = [
    ['hdbtable', 'samples/xs-classic/MYTABLE.hdbtable'],
    ['hdbstructure', 'samples/xs-classic/TableStructure.hdbstructure'],
    ['hdbview', 'samples/xs-classic/MYVIEW.hdbview'],
    ['hdbsequence', 'samples/xs-classic/MYSEQ.hdbsequence'],
    ['hdbschema', 'samples/xs-classic/MYSCHEMA.hdbschema'],
    ['hdbti', 'samples/xs-classic/myTableImportCfg.hdbti'],
    ['hdbdd', 'samples/xs-classic/model.hdbdd'],
    ['xsodata', 'samples/xs-classic/service.xsodata'],
    ['hdbcds', 'samples/hdi/model.hdbcds'],
    ['hdbrole', 'samples/xs-classic/MyRole.hdbrole'],
    ['hdbrole', 'samples/hdi/MyRole.hdbrole'],
    ['hdiconfig', 'samples/hdi/.hdiconfig'],
    ['hdbmigrationtable', 'samples/hdi/MYTABLE.hdbmigrationtable'],
    ['xshttpdest', 'samples/xs-classic/weather.xshttpdest'],
    ['xsjob', 'samples/xs-classic/weather.xsjob'],
    ['xssqlcc', 'samples/xs-classic/AdminConn.xssqlcc'],
    ['hdbviewcache', 'samples/xs-classic/stock_cache.hdbviewcache'],
    ['halmscenario', 'samples/xs-classic/shop_transport.halmscenario'],
    ['hdbtid', 'samples/xs-classic/legacy_data.hdbtid'],
    ['hdbtim', 'samples/xs-classic/legacy_schema.hdbtim'],
  ];

  for (const [lang, rel] of cases) {
    const abs = path.join(ROOT, rel);
    const src = fs.readFileSync(abs, 'utf8');
    const first = formatDocument(lang, src, {}, ED);
    assert.ok(first.trim().length > 0, `${rel}: formatted output should be non-empty`);
    const second = formatDocument(lang, first, {}, ED);
    assert.strictEqual(second, first, `${rel}: second format pass must be idempotent`);
  }
});

// ===========================================================================
// 6. JSON / JSONC, Classic .hdbrole, .hdbmigrationtable, & XSJS Helpers
// ===========================================================================

test('json: formats HDI .hdiconfig & .hdbgrants, preserves comments/pragmas, tolerates .xssqlcc missing comma', () => {
  const hdiconfigIn =
    '{"plugin_version":"4.0.0.0","file_suffixes":{"hdbcollection":{"plugin_name":"com.sap.hana.di.collection"},"hdbfabricvirtualtable":{"plugin_name":"com.sap.hana.di.sharedreplica","plugin_version":"4.0.0.0"}}}';
  const hdiconfigOut = formatJsonArtifact(hdiconfigIn, {}, ED);
  assert.ok(hdiconfigOut.includes('    "file_suffixes": {\n'));
  assert.ok(hdiconfigOut.includes('        "hdbcollection": { "plugin_name": "com.sap.hana.di.collection" },\n'));
  assert.ok(hdiconfigOut.includes('        "hdbfabricvirtualtable": {\n            "plugin_name": "com.sap.hana.di.sharedreplica",\n'));
  assert.strictEqual(formatJsonArtifact(hdiconfigOut, {}, ED), hdiconfigOut, 'idempotent');

  // Scalar array stays inline; comments and pragmas preserved verbatim
  const grantsIn = [
    '// cross-container grants',
    '{',
    '  "ups": {',
    '    "object_owner": {',
    '      "schema_privileges": [',
    '        { "privileges": ["SELECT", "EXECUTE"], "schema": "ERP" }',
    '      ]',
    '    }',
    '  },',
    '// hanasql-format off',
    '  "raw":  [  1,   2  ]',
    '// hanasql-format on',
    '}',
  ].join('\n');
  const grantsOut = formatJsonArtifact(grantsIn, {}, ED);
  assert.ok(grantsOut.includes('["SELECT", "EXECUTE"]'), 'short scalar array stays inline');
  assert.ok(grantsOut.includes('"raw":  [  1,   2  ]'), 'pragma region preserved verbatim');
  assert.strictEqual(formatJsonArtifact(grantsOut, {}, ED), grantsOut, 'grants idempotent');

  // SAP documentation quirk: .xssqlcc omitted comma & unclosed malformed JSON
  const xssqlccIn = '{\n"description": "Admin connection"\n"role_for_auto_user": "pkg::Role"\n}';
  const xssqlccOut = formatJsonArtifact(xssqlccIn, {}, ED);
  assert.ok(xssqlccOut.includes('    "description": "Admin connection"\n    "role_for_auto_user": "pkg::Role"\n'));

  const malformed = '{ "a": [1, 2';
  const malOut = formatJsonArtifact(malformed, {}, ED);
  assert.ok(malOut.includes('"a": [\n'));
  assert.ok(malOut.includes('1,') && malOut.includes('2'));
});

test('hdbrole: disambiguates HDI JSON vs classic XSC DSL and formats both cleanly', () => {
  const jsonRole = '{"role":{"name":"pkg::R","global_roles":["PUBLIC"]}}';
  const dslRole =
    'role pkg.roles::Child extends role pkg.roles::Base extends catalog role "PUBLIC" {\n' +
    '-- line comment\n' +
    'system privilege:BACKUP ADMIN,USER ADMIN;\n' +
    'schema pkg.app:app.hdbschema:SELECT,INSERT;\n' +
    'catalog sql object "S"."T": SELECT WITH GRANT OPTION;\n' +
    '}';
  const minimalDsl = '{ application privilege: pkg::Execute; }';

  assert.strictEqual(isClassicHdbrole(jsonRole), false);
  assert.strictEqual(isClassicHdbrole('{}'), false);
  assert.strictEqual(isClassicHdbrole(dslRole), true);
  assert.strictEqual(isClassicHdbrole(minimalDsl), true);

  const outDsl = formatDocument('hdbrole', dslRole, {}, ED);
  assert.ok(outDsl.startsWith('role pkg.roles::Child\nextends role pkg.roles::Base\nextends catalog role "PUBLIC" {\n'));
  assert.ok(outDsl.includes('    -- line comment\n'));
  assert.ok(outDsl.includes('    system privilege: BACKUP ADMIN, USER ADMIN;\n'));
  assert.ok(outDsl.includes('    schema pkg.app:app.hdbschema: SELECT, INSERT;\n'));
  assert.ok(outDsl.includes('    catalog sql object "S"."T": SELECT WITH GRANT OPTION;\n'));
  assert.strictEqual(formatClassicHdbrole(outDsl, {}, ED), outDsl, 'classic role idempotent');

  const outJson = formatDocument('hdbrole', jsonRole, {}, ED);
  assert.ok(outJson.includes('    "role": {\n        "name": "pkg::R",\n        "global_roles": ["PUBLIC"]\n'));
  assert.strictEqual(supportsRangeFormatting('hdbrole', dslRole), false);

  // Malformed missing semicolon / unclosed brace recovery
  const brokenDsl = 'role pkg::Broken { catalog schema "S": SELECT\napplication privilege: pkg::Run';
  const rec = formatClassicHdbrole(brokenDsl, {}, ED);
  assert.ok(rec.includes('catalog schema "S": SELECT'));
});

test('hdbmigrationtable & classic-kv extras: sections preserve headerless version DDL and route xshttpdest/hdbtid/hdbtim', () => {
  const migIn = [
    '==version=2',
    'column table "pkg::T" ("ID" integer not null,"NAME" nvarchar(80))',
    '==migration=2',
    'alter table "pkg::T" add ("NAME" nvarchar(80));',
    '-- hanasql-format off',
    '== migration = 3',
    'alter   table  "pkg::T"   drop ( "OLD" );',
    '-- hanasql-format on',
  ].join('\n');

  const migOut = formatMigrationTable(migIn, { trailingSemicolon: 'add' }, ED);
  assert.ok(migOut.startsWith('== version = 2\nCOLUMN TABLE "pkg::T" (\n'));
  assert.ok(!migOut.includes(')\n;\n== migration = 2'), 'version table DDL must not get trailing semicolon');
  assert.ok(migOut.includes('\n\n== migration = 2\nALTER TABLE "pkg::T" ADD ("NAME" NVARCHAR(80));\n'));
  assert.ok(migOut.includes('alter   table  "pkg::T"   drop ( "OLD" );'), 'pragma region preserved verbatim');
  assert.strictEqual(formatMigrationTable(migOut, { trailingSemicolon: 'add' }, ED), migOut, 'idempotent');

  const dest = formatDocument('xshttpdest', 'host="example.org";port=80;', {}, ED);
  assert.strictEqual(dest, 'host = "example.org";\nport = 80;\n');
  const hdbtid = formatDocument('hdbtid', 'import=[{table="T";schema="S";file="pkg:d.csv";}];', {}, ED);
  assert.ok(hdbtid.includes('import = [\n    {\n        table = "T";'));
  const hdbtim = formatDocument('hdbtim', 'import=[{schema="S";table="T";columns=["A","B"];}];', {}, ED);
  assert.ok(hdbtim.includes('columns = ["A", "B"];'));
});

test('xsjs: masks/restores pragmas cleanly, ignores strings, and applies TextEdits safely', () => {
  const src = [
    'var note = "// hanasql-format off inside string";',
    'var tpl = `/* hanasql-format off in template */`;',
    'function f(a){',
    '    // hanasql-format off',
    '    var   x   =  [  1,   2  ];',
    '    // hanasql-format on',
    '    return x;',
    '}',
  ].join('\n');

  const { sanitized, regions } = extractJsPragmaRegions(src);
  assert.strictEqual(regions.size, 1, 'should only mask actual comment pragmas, not string literals');
  assert.ok(sanitized.includes('/* __HANASQL_XSJS_PRAGMA_0__ */'));
  assert.ok(!sanitized.includes('var   x   =  [  1,   2  ];'));

  // Simulate VS Code JS formatter changing surrounding code & re-indenting sentinel
  const target = 'function f(a){';
  const idx = sanitized.indexOf(target);
  const edited = applyOffsetEdits(sanitized, [
    { startOffset: idx, endOffset: idx + target.length, newText: 'function f(a) {' },
  ]);
  const restored = restoreJsPragmaRegions(edited, regions);
  assert.ok(restored.includes('function f(a) {'));
  assert.ok(restored.includes('    // hanasql-format off\n    var   x   =  [  1,   2  ];\n    // hanasql-format on'));

  // Unclosed pragma masks through EOF
  const unclosed = 'var a=1;\n/* hanasql-format off */\nvar   b  =  2;';
  const unclosedMask = extractJsPragmaRegions(unclosed);
  assert.strictEqual(unclosedMask.regions.size, 1);
  assert.strictEqual(restoreJsPragmaRegions(unclosedMask.sanitized, unclosedMask.regions), unclosed);
});

test('package.json: binds default formatter and activationEvents for every supported formatter language', () => {
  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
    publisher: string;
    name: string;
    activationEvents: string[];
    contributes: { configurationDefaults: Record<string, Record<string, string>> };
  };
  const extId = `${pkg.publisher}.${pkg.name}`;
  const defaults = pkg.contributes.configurationDefaults;
  const activations = new Set(pkg.activationEvents);

  for (const lang of ALL_FORMATTER_LANGUAGES) {
    assert.strictEqual(
      defaults[`[${lang}]`]?.['editor.defaultFormatter'],
      extId,
      `missing configurationDefaults[${lang}] defaultFormatter binding`
    );
    assert.ok(activations.has(`onLanguage:${lang}`), `missing onLanguage:${lang} activationEvent`);
  }
});

test('samples/format-demos: every format demo transforms and formats idempotently', () => {
  const demoCases: Array<[string, string]> = [
    ['hanasql', 'samples/format-demos/query-and-proc.sql'],
    ['hdbprocedure', 'samples/format-demos/hdi-procedure.hdbprocedure'],
    ['hdbtabletype', 'samples/format-demos/hdi-tabletype.hdbtabletype'],
    ['hdbtable', 'samples/format-demos/classic-table.hdbtable'],
    ['hdbview', 'samples/format-demos/classic-view.hdbview'],
    ['hdbsequence', 'samples/format-demos/classic-sequence.hdbsequence'],
    ['hdbschema', 'samples/format-demos/classic-schema.hdbschema'],
    ['hdbti', 'samples/format-demos/table-import.hdbti'],
    ['hdbdd', 'samples/format-demos/classic-model.hdbdd'],
    ['hdbcds', 'samples/format-demos/hdi-model.hdbcds'],
    ['xsodata', 'samples/format-demos/service.xsodata'],
    ['hdbrole', 'samples/format-demos/classic-role.hdbrole'],
    ['hdbrole', 'samples/format-demos/hdi-role.hdbrole'],
    ['hdiconfig', 'samples/format-demos/container-config.hdiconfig'],
    ['hdbmigrationtable', 'samples/format-demos/migration.hdbmigrationtable'],
    ['xshttpdest', 'samples/format-demos/destination.xshttpdest'],
  ];

  for (const [lang, rel] of demoCases) {
    const abs = path.join(ROOT, rel);
    const src = fs.readFileSync(abs, 'utf8');
    const formatted = formatDocument(lang, src, {}, ED);
    assert.notStrictEqual(formatted, src, `${rel}: format demo should demonstrate formatting changes`);
    assert.strictEqual(formatDocument(lang, formatted, {}, ED), formatted, `${rel}: idempotent`);
  }
});
