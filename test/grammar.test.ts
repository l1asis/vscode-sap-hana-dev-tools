import test from 'node:test';
import * as assert from 'node:assert';
import * as fs from 'fs';
import * as path from 'path';
import { tokenize, has, TmToken } from './helpers/tm';

const rootDir = fs.existsSync(path.join(__dirname, '..', 'samples'))
  ? path.join(__dirname, '..')
  : path.join(__dirname, '..', '..');

const sample = (name: string): string =>
  fs.readFileSync(path.join(rootDir, 'samples', name.startsWith('hdi/') ? '' : 'xs-classic', name), 'utf8');

const check = (tokens: readonly TmToken[], text: string, scope: string): void =>
  assert.ok(has(tokens, text, scope), `expected "${text}" to have scope "${scope}"`);

const dump = (tokens: readonly TmToken[]): string =>
  tokens
    .filter((t) => t.text.trim())
    .map((t) => `${JSON.stringify(t.text)} ${t.scopes.slice(1).join(' ')}`)
    .join('\n');

test('hdbtable (XS Classic)', () => {
  const t = tokenize('source.hdbtable', sample('MYTABLE.hdbtable'));
  check(t, 'table', 'variable.language.hdbtable');
  check(t, 'schemaName', 'property-name.hdbtable');
  check(t, 'COLUMNSTORE', 'constant.other.enum');
  check(t, 'NOLOGGING', 'constant.other.enum');
  check(t, 'VARCHAR', 'storage.type.hdbtable');
  check(t, 'DECIMAL', 'storage.type.hdbtable');
  check(t, 'sqlType', 'property-name.hdbtable');
  check(t, 'pkcolumns', 'property-name.hdbtable');
  check(t, 'B_TREE', 'constant.other.enum');
  check(t, 'true', 'constant.language.boolean');
  check(t, '20', 'constant.numeric');
});

test('hdbtable extension also highlights HDI-style SQL', () => {
  const t = tokenize('source.hdbtable', sample('hdi-style.hdbtable'));
  check(t, 'NVARCHAR', 'storage.type.hanasql');
  check(t, 'PRIMARY', 'keyword.other.ddl.hanasql');
  check(t, '-- HDI flavour of the same extension: plain SQL DDL', 'comment.line.double-dash');
});

test('hdbstructure reuses the table grammar', () => {
  const t = tokenize('source.hdbstructure', sample('TableStructure.hdbstructure'));
  check(t, 'pkcolumns', 'property-name.hdbtable');
});

test('hdbview: embedded SQL in query string, missing semicolon tolerated', () => {
  const t = tokenize('source.hdbview', sample('MYVIEW.hdbview'));
  check(t, 'schema', 'property-name.hdbview');
  check(t, 'public', 'property-name.hdbview');
  check(t, 'query', 'property-name.hdbview'); // follows "public=false" without ';'
  check(t, 'depends_on', 'property-name.hdbview');
  check(t, 'SELECT', 'keyword.other.dml.hanasql');
  check(t, 'LEFT', 'keyword.other.dml.hanasql');
  check(t, 'WITH', 'meta.embedded.block.sql');
  check(t, '\\"', 'variable.other.quoted-identifier');
  check(t, 'ORDER_ID', 'variable.other.quoted-identifier');
  check(t, 'OPEN', 'string.quoted.single');
});

test('hdbview extension also highlights HDI-style SQL', () => {
  const t = tokenize('source.hdbview', sample('hdi-style.hdbview'));
  check(t, 'SELECT', 'keyword.other.dml.hanasql');
  check(t, 'WHERE', 'keyword.other.dml.hanasql');
});

test('hdbsequence', () => {
  const t = tokenize('source.hdbsequence', sample('MYSEQ.hdbsequence'));
  for (const k of ['schema', 'start_with', 'maxvalue', 'nomaxvalue', 'minvalue', 'nominvalue', 'cycles', 'reset_by', 'depends_on']) {
    check(t, k, 'property-name.hdbsequence');
  }
  check(t, 'SELECT', 'keyword.other.dml.hanasql');
  check(t, '10', 'constant.numeric');
});

test('hdbschema', () => {
  const t = tokenize('source.hdbschema', sample('MYSCHEMA.hdbschema'));
  check(t, 'schema_name', 'property-name.hdbschema');
});

test('hdbti', () => {
  const t = tokenize('source.hdbti', sample('myTableImportCfg.hdbti'));
  check(t, 'import', 'keyword.control.import');
  for (const k of ['table', 'schema', 'file', 'header', 'useHeaderNames', 'delimField', 'delimEnclosing', 'distinguishEmptyFromNull', 'keys']) {
    check(t, k, 'property-name.hdbti');
  }
  check(t, 'false', 'constant.language.boolean');
});

test('xshttpdest', () => {
  const t = tokenize('source.xshttpdest', sample('weather.xshttpdest'));
  for (const k of ['host', 'port', 'description', 'useSSL', 'pathPrefix', 'authType', 'useProxy', 'proxyHost', 'proxyPort', 'timeout']) {
    check(t, k, 'property-name.xshttpdest');
  }
  check(t, 'none', 'constant.other.enum');
});

test('xsaccess / xsapp / xssecurestore / xsprivileges', () => {
  let t = tokenize('source.xsaccess', sample('.xsaccess'));
  check(t, '"' + 'exposed' + '"', 'property-name.json.xsaccess');
  check(t, '"' + 'authentication' + '"', 'property-name.json.xsaccess');
  check(t, '"' + 'prevent_xsrf' + '"', 'property-name.json.xsaccess');
  check(t, 'true', 'constant.language');
  t = tokenize('source.xsapp', sample('.xsapp'));
  check(t, '{', 'punctuation.section.braces');
  t = tokenize('source.xssecurestore', sample('localStore.xssecurestore'));
  check(t, '}', 'punctuation.section.braces');
  t = tokenize('source.xsprivileges', sample('.xsprivileges'));
  check(t, '"' + 'privileges' + '"', 'property-name.json.xsprivileges');
  check(t, '"' + 'name' + '"', 'property-name.json.xsprivileges');
});

test('xsjob with xscron expression', () => {
  const t = tokenize('source.xsjob', sample('weather.xsjob'));
  for (const k of ['description', 'action', 'schedules', 'xscron', 'parameter', 'signature_version']) {
    check(t, `"${k}"`, 'property-name.json.xsjob');
  }
  check(t, '*', 'keyword.operator.wildcard');
  check(t, '*/15', 'keyword.operator.wildcard');
  check(t, '30', 'constant.numeric');
  check(t, '"' + 'city' + '"', 'property-name.json'); // unknown key still highlighted
});

test('xssqlcc tolerates the missing comma used in the SAP documentation', () => {
  const t = tokenize('source.xssqlcc', sample('AdminConn.xssqlcc'));
  check(t, '"' + 'description' + '"', 'property-name.json.xssqlcc');
  check(t, '"' + 'role_for_auto_user' + '"', 'property-name.json.xssqlcc');
});

test('hdbsynonym', () => {
  const t = tokenize('source.hdbsynonym', sample('MySynonym1.hdbsynonym'));
  check(t, '"' + 'acme.com.app1::MySynonym1' + '"', 'entity.name.type.hdbsynonym');
  check(t, '"' + 'target' + '"', 'property-name.json.hdbsynonym');
  check(t, '"' + 'object' + '"', 'property-name.json.hdbsynonym');
});

test('hdbdd (CDS)', () => {
  const t = tokenize('source.hdbdd', sample('model.hdbdd'));
  check(t, 'namespace', 'keyword.other.namespace');
  check(t, 'acme.com.app1', 'entity.name.namespace');
  check(t, 'using', 'keyword.control.import');
  check(t, 'context', 'storage.type.class');
  check(t, 'Model', 'entity.name.type');
  check(t, 'entity', 'storage.type.class');
  check(t, 'Employee', 'entity.name.type');
  check(t, 'Schema', 'storage.type.annotation');
  check(t, '#COLUMN', 'constant.other.enum-symbol');
  check(t, 'String', 'storage.type.hdbdd');
  check(t, 'Integer', 'storage.type.hdbdd');
  check(t, 'Decimal', 'storage.type.hdbdd');
  check(t, 'key', 'storage.modifier');
  check(t, 'virtual', 'storage.modifier');
  check(t, 'Association', 'keyword.other.association');
  check(t, '[0..1]', 'constant.other.cardinality');
  check(t, 'select', 'keyword.control.hdbdd');
  check(t, 'upper', 'support.function');
  check(t, 'technical configuration', 'keyword.other.technical-configuration');
  check(t, 'column store', 'keyword.other.technical-configuration');
});

test('hdbrole (classic) and JSON fallback', () => {
  const t = tokenize('source.hdbrole', sample('MyRole.hdbrole'));
  check(t, 'role', 'storage.type.role');
  check(t, 'acme.com.roles::JobAdministrator', 'entity.name.type.role');
  check(t, 'extends', 'keyword.other.extends');
  check(t, 'application privilege', 'keyword.control.privilege');
  check(t, 'catalog schema', 'keyword.control.privilege');
  check(t, 'catalog sql object', 'keyword.control.privilege');
  check(t, 'SELECT', 'constant.other.privilege');
  check(t, 'REPO.READ', 'constant.other.privilege');
  const j = tokenize('source.hdbrole', '{ "role": { "name": "x::r" } }');
  assert.ok(!has(j, 'role', 'storage.type.role'), 'HDI JSON roles must not be treated as classic');
});

test('xsodata', () => {
  const t = tokenize('source.xsodata', sample('service.xsodata'));
  check(t, 'service', 'storage.type.service');
  check(t, 'navigates', 'keyword.control');
  check(t, 'association', 'keyword.control');
  check(t, 'principal', 'keyword.control');
  check(t, 'dependent', 'keyword.control');
  check(t, 'multiplicity', 'keyword.control');
  check(t, 'settings', 'keyword.control');
});

test('hanasql: SQLScript additions from the SQLScript reference', () => {
  const t = tokenize('source.hanasql', sample('GET_DATA.hdbprocedure'));
  check(t, 'CE_PROJECTION', 'support.function.sqlscript');
  check(t, 'MAP_MERGE', 'support.function.sqlscript');
  check(t, 'SQLEXCEPTION', 'keyword.control.sqlscript');
  check(t, '::SQL_ERROR_CODE', 'support.variable.system');
  check(t, 'PROCEDURE', 'keyword.control.ddl');
  const lib = tokenize('source.hanasql', 'USING SQLSCRIPT_STRING AS lib;\nx = lib:split_to_table(:a, CHAR(10));');
  check(lib, 'SQLSCRIPT_STRING', 'support.class.library');
  check(lib, 'lib', 'variable.other.library');
  check(lib, 'split_to_table', 'support.function.library-member');
  check(lib, ':a', 'variable.other.readwrite');
  for (const colon of [': ', ' :', ' : ']) {
    const blanks = tokenize('source.hanasql', `x = tools${colon}load(:a);`);
    check(blanks, 'tools', 'variable.other.library');
    check(blanks, 'load', 'support.function.library-member');
    check(blanks, ':a', 'variable.other.readwrite');
  }
});

test('xsjs: XS JavaScript API on top of the JavaScript grammar', () => {
  const t = tokenize('source.xsjs', sample('lib.xsjs'));
  check(t, '$', 'variable.language.xsjs');
  check(t, 'import', 'support.function.import');
  check(t, 'application', 'support.class.api.xsjs');
  check(t, 'hdb', 'support.class.api.xsjs');
  check(t, 'response', 'support.class.api.xsjs');
  check(t, 'session', 'support.class.api.xsjs');
  check(t, 'OK', 'support.constant.xsjs');
  check(t, 'TYPE_TEXT', 'support.constant.xsjs');
  check(t, 'var', 'keyword.control.js'); // falls through to the JavaScript grammar
  check(t, 'application/json', 'string.quoted.double.js');
  assert.ok(!has(t, 'application/json', 'support.class.api.xsjs'));

  const demoSrc = fs.readFileSync(path.join(rootDir, 'samples', 'format-demos', 'service.xsjs'), 'utf8');
  const demoToks = tokenize('source.xsjs', demoSrc);
  check(demoToks, 'hdb', 'support.class.api.xsjs');
  check(demoToks, 'getConnection', 'support.function.xsjs');
  check(demoToks, 'response', 'support.class.api.xsjs');
  check(demoToks, 'status', 'support.variable.property.xsjs');
  check(demoToks, 'net', 'support.class.api.xsjs');
  check(demoToks, 'http', 'support.variable.property.xsjs');
  check(demoToks, 'OK', 'support.constant.xsjs');
  check(demoToks, 'contentType', 'support.variable.property.xsjs');
  check(demoToks, 'setBody', 'support.function.xsjs');
  check(demoToks, 'stringify', 'support.function.js');

  const neg = tokenize(
    'source.xsjs',
    'function f(){\n  var s = "$.response.status";\n  /* $.response.contentType */\n  // $.response.setBody()\n  var x = $.unknown.prop;\n}'
  );
  assert.ok(!has(neg, 'unknown', 'support.class.api.xsjs'));
  assert.ok(!has(neg, 'prop', 'support.variable.property.xsjs'));
  assert.ok(!has(neg, 'status', 'support.variable.property.xsjs'));
  assert.ok(!has(neg, 'contentType', 'support.variable.property.xsjs'));
  assert.ok(!has(neg, 'setBody', 'support.function.xsjs'));
});

test('HDI: .hdiconfig / .hdinamespace', () => {
  let t = tokenize('source.hdiconfig', sample('hdi/.hdiconfig'));
  check(t, '"plugin_version"', 'property-name.json.hdiconfig');
  check(t, '"file_suffixes"', 'property-name.json.hdiconfig');
  check(t, '"hdbsynonym"', 'entity.name.type.hdiconfig');
  check(t, '"plugin_name"', 'property-name.json.hdiconfig');
  t = tokenize('source.hdinamespace', sample('hdi/.hdinamespace'));
  check(t, '"subfolder"', 'property-name.json.hdinamespace');
});

test('HDI: hdbrole (JSON), hdbgrants, hdbtabledata, hdbsynonym', () => {
  let t = tokenize('source.hdbrole', sample('hdi/MyRole.hdbrole'));
  check(t, '"schema_privileges"', 'property-name.json.hdbrole');
  check(t, '"privileges_with_grant_option"', 'property-name.json.hdbrole');
  check(t, '"global_roles"', 'property-name.json.hdbrole');
  assert.ok(!has(t, 'role', 'storage.type.role'));
  t = tokenize('source.hdbgrants', sample('hdi/cross.hdbgrants'));
  check(t, '"ext-service"', 'property-name.json');
  check(t, '"object_owner"', 'property-name.json.hdbgrants');
  check(t, '"application_user"', 'property-name.json.hdbgrants');
  t = tokenize('source.hdbtabledata', sample('hdi/data.hdbtabledata'));
  for (const k of ['format_version', 'imports', 'target_table', 'source_data', 'has_header', 'import_settings', 'column_mappings']) {
    check(t, `"${k}"`, 'property-name.json.hdbtabledata');
  }
  t = tokenize('source.hdbsynonym', sample('hdi/syn.hdbsynonym'));
  check(t, '"acme.com.app1::MySynonym"', 'entity.name.type.hdbsynonym');
  check(t, '// optional configuration', 'comment.line.double-slash');
});

test('HDI: hdbmigrationtable markers and SQL', () => {
  const t = tokenize('source.hdbmigrationtable', sample('hdi/MYTABLE.hdbmigrationtable'));
  check(t, 'version', 'keyword.control.migration');
  check(t, 'migration', 'keyword.control.migration');
  check(t, '==', 'punctuation.definition.marker');
  check(t, 'NVARCHAR', 'storage.type.hanasql');
  check(t, 'ALTER', 'keyword.other.ddl.hanasql');
});

test('HDI: SQL-style artifacts without CREATE', () => {
  const t = tokenize('source.hanasql', sample('hdi/priv.hdbstructuredprivilege'));
  check(t, 'STRUCTURED PRIVILEGE', 'keyword.control.ddl.hanasql');
  check(t, '"acme.com.app1::SalesFilter"', 'entity.name.type.hanasql');
});

test('hdbcds (XS Advanced)', () => {
  const t = tokenize('source.hdbcds', sample('hdi/model.hdbcds'));
  check(t, 'namespace', 'keyword.other.namespace');
  check(t, 'AccessPolicy', 'storage.type.class.hdbcds');
  check(t, 'AllEmployees', 'entity.name.type.hdbcds');
  check(t, '$user', 'variable.language.session');
  check(t, 'grant', 'keyword.control.hdbcds');
  check(t, 'generated always as identity', 'keyword.other.generated');
  check(t, 'fulltext index', 'keyword.other.technical-configuration');
  check(t, 'column store', 'keyword.other.technical-configuration');
  check(t, '#COLUMN', 'constant.other.enum-symbol');
});

test('xsaccess keys from the Developer Guide', () => {
  const t = tokenize('source.xsaccess', '{ "default_connection": "x", "cors": { "enabled": true }, "headers": { "customHeaders": [{ "name": "a", "value": "b" }] } }');
  for (const k of ['default_connection', 'cors', 'headers', 'customHeaders', 'enabled']) {
    check(t, `"${k}"`, 'property-name.json.xsaccess');
  }
});

test('hanasql: ALTER SYSTEM and object DDL statement phrases, vector types, new functions', () => {
  let t = tokenize('source.hanasql', "ALTER SYSTEM START KERNEL PROFILER AT 'h:30003' TRACEPROFILE 'P';");
  check(t, 'ALTER SYSTEM START KERNEL PROFILER', 'keyword.other.statement');
  t = tokenize('source.hanasql', 'ALTER SYSTEM CLEAR TRACES;\nCREATE JWT PROVIDER p;\nCREATE TABLE t (v REAL_VECTOR(3));\nSELECT COSINE_SIMILARITY(a, b), SUBSTR_REGEXPR(x IN y OCCURRENCE 1) FROM t;');
  check(t, 'ALTER SYSTEM CLEAR TRACES', 'keyword.other.statement');
  check(t, 'CREATE JWT PROVIDER', 'keyword.other.statement');
  check(t, 'REAL_VECTOR', 'storage.type.hanasql');
  check(t, 'COSINE_SIMILARITY', 'support.function');
  check(t, 'SUBSTR_REGEXPR', 'support.function');
  check(t, 'OCCURRENCE', 'keyword.other.dml');
  t = tokenize('source.hanasql', 'APPLICATION TIME "CUSTOMERS"(validfrom, validto)\nGRAPH WORKSPACE G SOURCE COLUMN S\nVIRTUAL PROCEDURE "p" ()');
  check(t, 'APPLICATION TIME', 'keyword.control.ddl');
  check(t, 'GRAPH WORKSPACE', 'keyword.control.ddl');
  check(t, 'VIRTUAL PROCEDURE', 'keyword.control.ddl');
});

test('HDI: more JSON artifacts', () => {
  let t = tokenize('source.hdbafllangprocedure', sample('hdi/kmeans.hdbafllangprocedure'));
  for (const k of ['procedure', 'area', 'function', 'parameters', 'type', 'direction']) {
    check(t, `"${k}"`, 'property-name.json.hdbafllangprocedure');
  }
  t = tokenize('source.hdblogicalschema', sample('hdi/logicalschemas.hdblogicalschema'));
  for (const k of ['target', 'remote', 'database', 'schema']) {
    check(t, `"${k}"`, 'property-name.json.hdblogicalschema');
  }
  t = tokenize('source.hdbsysbicsynonym', sample('hdi/a.hdbsysbicsynonym'));
  check(t, '"object"', 'property-name.json.hdbsysbicsynonym');
  t = tokenize('source.hdbvirtualprocedureconfig', sample('hdi/remote_procedure.hdbvirtualprocedureconfig'));
  check(t, '"remote"', 'property-name.json.hdbvirtualprocedureconfig');
});

test('HDI: text analysis rules (CGUL), include and lexicon', () => {
  const t = tokenize('source.hdbtextrule', sample('hdi/rules.hdbtextrule'));
  check(t, '#include', 'keyword.control.import');
  check(t, '#lexicon', 'keyword.control.import');
  check(t, 'my.ta.rules::common-rules.hdbtextinclude', 'string.unquoted.path');
  check(t, '#define', 'keyword.control.directive');
  check(t, '#group', 'keyword.control.directive');
  check(t, 'PHONE', 'entity.name.type.hdbtextrule');
  check(t, 'scope', 'variable.parameter.attribute');
  check(t, '! phone numbers after a form of "call"', 'comment.line.exclamation');
  check(t, 'STEM', 'support.type.property-name');
  check(t, 'Digit', 'variable.other.item');
  const inc = tokenize('source.hdbtextinclude', '#define A: [0-9]');
  check(inc, '#define', 'keyword.control.directive');
  const lex = tokenize('source.hdbtextlexicon', '#lexicon X <a::b.hdbtextlexicon>');
  check(lex, '#lexicon', 'keyword.control.import');
});

test('HDI: SQL-style artifacts (application time, graph workspace, virtual function)', () => {
  let t = tokenize('source.hanasql', sample('hdi/CUSTOMERS.hdbapplicationtime'));
  check(t, 'APPLICATION TIME', 'keyword.control.ddl');
  check(t, '"CUSTOMERS"', 'entity.name.type.hanasql');
  t = tokenize('source.hanasql', sample('hdi/my_graph.hdbgraphworkspace'));
  check(t, 'GRAPH WORKSPACE', 'keyword.control.ddl');
  t = tokenize('source.hanasql', sample('hdi/remote_function.hdbvirtualfunction'));
  check(t, 'VIRTUAL FUNCTION', 'keyword.control.ddl');
});

test('every grammar tokenizes its sample without throwing', () => {
  const syntaxesDir = path.join(rootDir, 'syntaxes');
  for (const f of fs.readdirSync(syntaxesDir)) {
    const raw = JSON.parse(fs.readFileSync(path.join(syntaxesDir, f), 'utf8')) as { scopeName?: string };
    const scope = raw.scopeName || 'source.' + f.replace('.tmLanguage.json', '');
    tokenize(scope, 'x = "a\\"b" ; { [ ( \n -- c\n // c\n /* c */');
  }
});

test('CGUL: directives, tokens, POS tags, markers, classifiers and comments', () => {
  const cgul = [
    '! shipping events',
    '#include "my.ta::common.hdbtextinclude"',
    '#lexicon Carriers "my.ta::carriers.hdbtextlexicon"',
    '#define Digit: [0-9]',
    '#subgroup Parcel: <parcel|package|crate>',
    '#group SHIPMENT@DELAYED (scope="paragraph" owner="logistics"): <STEM:delay, POS:V|"Adj"> <>*? %(Parcel)',
    '#group DROP_SHIPMENT: [SN] <POS:~(Nn|Prop)> [OD name="Ref"] <%(Digit){4}> [/OD] [TE ORGANIZATION@COMMERCIAL] <>+ [/TE] [/SN]',
    '#group AA_Code: \\p{ci}<ups> <\\!> <Adj-Sg>',
  ].join('\n');
  const t = tokenize('source.hdbtextrule', cgul);
  check(t, '! shipping events', 'comment.line.exclamation.hdbtextrule');
  check(t, '#include', 'keyword.control.import.hdbtextrule');
  check(t, 'my.ta::common.hdbtextinclude', 'string.quoted.double.path.hdbtextrule');
  check(t, '#lexicon', 'keyword.control.import.hdbtextrule');
  check(t, 'Carriers', 'entity.name.type.hdbtextrule');
  check(t, '#subgroup', 'keyword.control.directive.hdbtextrule');
  check(t, 'SHIPMENT', 'entity.name.type.hdbtextrule');
  check(t, 'DELAYED', 'entity.name.type.subtype.hdbtextrule');
  check(t, 'DROP_SHIPMENT', 'entity.name.type.hdbtextrule');
  check(t, 'owner', 'variable.parameter.attribute.hdbtextrule');
  check(t, '0-9', 'constant.character.set.hdbtextrule');
  check(t, 'STEM', 'support.type.property-name.hdbtextrule');
  check(t, 'POS', 'support.type.property-name.hdbtextrule');
  check(t, 'V', 'constant.language.pos-tag.hdbtextrule');
  check(t, 'Nn', 'constant.language.pos-tag.hdbtextrule');
  check(t, 'Prop', 'constant.language.pos-tag.hdbtextrule');
  check(t, 'SN', 'keyword.control.marker.hdbtextrule');
  check(t, 'OD', 'keyword.control.marker.hdbtextrule');
  check(t, 'TE', 'keyword.control.marker.hdbtextrule');
  check(t, 'ORGANIZATION', 'entity.name.label.hdbtextrule');
  check(t, 'Parcel', 'variable.other.item.hdbtextrule');
  check(t, '{4}', 'keyword.operator.hdbtextrule');
  check(t, '\\p{ci}', 'keyword.operator.classifier.hdbtextrule');
  check(t, '\\!', 'constant.character.escape.hdbtextrule');
  // negative: a POS tag is a tag only after POS:, and `//` / `--` are no comments
  const literal = tokenize('source.hdbtextrule', '#group G: <Adj-Sg> <V>');
  assert.ok(!has(literal, 'Adj-Sg', 'constant.language.pos-tag.hdbtextrule'));
  assert.ok(!has(literal, 'V', 'constant.language.pos-tag.hdbtextrule'));
  const slashes = tokenize('source.hdbtextrule', '// note\n-- note');
  assert.ok(!has(slashes, '// note', 'comment.line.exclamation.hdbtextrule'));
  assert.ok(!has(slashes, '-- note', 'comment.line.exclamation.hdbtextrule'));
});

test('Phase 1 XS OData: aggregates, multiplicity literals, storage, precommit/postcommit exits, and negative cases', () => {
  const odata = [
    'service namespace "my.srv" {',
    '  "my.pkg::SalesView" as "Sales"',
    '    keys generate local "ID"',
    '    aggregates always (SUM of "Amount", AVG of "Price", MIN of "Low", MAX of "High")',
    '    navigates ("Sales_Items" as "Items" from principal)',
    '    parameters via key and entity "SalesParams" results property "Execute"',
    '    create events (before "my.pkg:exit.xsjslib::beforeCreate", precommit "my.pkg:exit.xsjslib::preCommit", postcommit "my.pkg:exit.xsjslib::postCommit")',
    '    delete forbidden;',
    '  association "Sales_Items"',
    '    principal "Sales"("ID") multiplicity "1"',
    '    dependent "Items"("SalesID") multiplicity "1..*"',
    '    over "my.pkg::LinkTable" principal ("SID") dependent ("IID")',
    '    storage on principal;',
    '  association "Unstored_Assoc" principal "Sales"("ID") multiplicity "0..1" dependent "Items"("SalesID") multiplicity "*" no storage;',
    '}',
    'annotations { enable OData4SAP; }',
    'settings { support null; content cache-control "no-store"; metadata cache-control "max-age=3600"; limits max_records = 5000, max_expanded_records = 10000; }',
  ].join('\n');
  const t = tokenize('source.xsodata', odata);
  for (const fn of ['SUM', 'AVG', 'MIN', 'MAX']) {
    check(t, fn, 'support.function.aggregate.xsodata');
  }
  for (const mult of ['"1"', '"1..*"', '"0..1"', '"*"']) {
    check(t, mult, 'constant.other.multiplicity.xsodata');
  }
  for (const kw of ['from', 'precommit', 'postcommit', 'storage', 'no', 'aggregates', 'always', 'forbidden', 'OData4SAP']) {
    check(t, kw, kw === 'OData4SAP' ? 'support.constant.odata4sap.xsodata' : 'keyword.control.xsodata');
  }
  // Negative case: normal entity alias string must not be scoped as multiplicity, and SUM without 'of' is not an aggregate
  assert.ok(!has(t, '"Sales"', 'constant.other.multiplicity.xsodata'));
  const neg = tokenize('source.xsodata', '"my.pkg::SUM" as "SUM";');
  assert.ok(!has(neg, 'SUM', 'support.function.aggregate.xsodata'));
  // words that no platform takes have no color, except for `etag`, which is a mistake for `concurrencytoken`
  const none = ['omitting', 'omit', 'link', 'join', 'use', 'default', 'disable', 'for'];
  const words = tokenize('source.xsodata', [...none, 'etag', 'hints', 'limits', 'concurrencytoken'].join(' ; '));
  for (const word of none) assert.ok(!has(words, word, 'keyword.control.xsodata'), word);
  for (const word of ['etag', 'hints', 'limits', 'concurrencytoken']) check(words, word, 'keyword.control.xsodata');
  // the clauses that the guides do not describe
  const more = 'retain order expand via global temporary table scopes read debug admindata add skip created modified by at metadata using max_body_size noDimensionAnnoOnTextProperty';
  const clauses = tokenize('source.xsodata', more);
  for (const word of more.split(' ')) check(clauses, word, 'keyword.control.xsodata');
  const sizes = tokenize('source.xsodata', 'aggregates always (COUNT of "A"); limits max_body_size = 5mb, max_records = 10; "5kb"; 5min');
  check(sizes, 'COUNT', 'support.function.aggregate.xsodata');
  for (const size of ['5mb', '10']) check(sizes, size, 'constant.numeric.xsodata');
  assert.ok(!sizes.some((t) => /5min|5kb/.test(t.text) && t.scopes.includes('constant.numeric.xsodata')));
});

test('Phase 1 Classic Key-Value & CDS: SchemaName, struct primaryKey, synonym package, CDS types/clauses, and negative cases', () => {
  const tbl = 'table.SchemaName = "MYSCHEMA";\ntable.primaryKey = { pkcolumns = ["ID"]; indexType = B_TREE; };\ntable.unknownProp = "X";';
  const tTbl = tokenize('source.hdbtable', tbl);
  check(tTbl, 'SchemaName', 'support.type.property-name.hdbtable');
  check(tTbl, 'primaryKey', 'support.type.property-name.hdbtable');
  check(tTbl, 'pkcolumns', 'support.type.property-name.hdbtable');
  check(tTbl, 'B_TREE', 'constant.other.enum.hdbtable');
  assert.ok(!has(tTbl, 'unknownProp', 'support.type.property-name.hdbtable'));

  const syn = '{ "ns::Syn": { "target": { "object": "T", "schema": "S", "package": "my.pkg" } } }';
  const tSyn = tokenize('source.hdbsynonym', syn);
  check(tSyn, '"package"', 'property-name.json.hdbsynonym');

  const cds = [
    'namespace my.cds;',
    'using my.common::Types.* ;',
    'context Model {',
    '  table type TT_Out { id : Integer32; amount : Double; dt : Date; ts : Timestamp; };',
    '  temporary entity TempItem { key id : UUID; link : Association[*] to Target via entity LinkTab; }',
    '    technical configuration { row store migration disabled; using extended storage; no group; };',
    '  view V with parameters p1 : String(10) as select from TempItem mixin { toT : Association[1] to Target on $projection.id = $parameters.p1; } into { id };',
    '}',
  ].join('\n');
  const tCds = tokenize('source.hdbcds', cds);
  check(tCds, 'table type', 'storage.type.class.hdbdd');
  check(tCds, 'TT_Out', 'entity.name.type.hdbdd');
  check(tCds, 'temporary', 'storage.modifier.hdbdd');
  check(tCds, 'Integer32', 'storage.type.hdbdd');
  check(tCds, 'Double', 'storage.type.hdbdd');
  check(tCds, 'UUID', 'storage.type.hdbdd');
  check(tCds, 'via entity', 'keyword.control.hdbdd');
  check(tCds, 'mixin', 'keyword.control.hdbdd');
  check(tCds, '$projection', 'variable.language.cds.hdbdd');
  check(tCds, '$parameters', 'variable.language.cds.hdbdd');
  check(tCds, 'migration disabled', 'keyword.other.technical-configuration.hdbdd');
  check(tCds, 'using extended storage', 'keyword.other.technical-configuration.hdbdd');
  check(tCds, 'no group', 'keyword.other.technical-configuration.hdbdd');
});

test('Phase 1 SQL, SQLScript, Vector, Spatial, Graph, Hierarchy, JSON & Catalogs verification', () => {
  const sql = [
    'CREATE HNSW VECTOR INDEX idx_vec ON docs (embedding) SIMILARITY FUNCTION COSINE_SIMILARITY BUILD CONFIGURATION \'{"M": 64}\' ONLINE;',
    'CREATE ADJACENCY INDEX idx_adj ON graph_col (ID id, SOURCE src, TARGET tgt, TYPE type);',
    'CREATE STRUCTURED COLUMN MASK m_mask;',
    'EXPORT INTO RDF FILE \'out.ttl\';',
    '#[NO_INLINE]',
    '@AnalyzerSuppress(\'Rule1\')',
    '@Test()',
    'SELECT CROSS_ENCODE(a, b, \'model\') OVER (ORDER BY id), ST_AsGeoJSON(geom), ST_Distance(p1, p2), log:LEVEL_INFO',
    'FROM OPENCYPHER_TABLE(GRAPH WORKSPACE ws QUERY \'MATCH (n) RETURN n\'), SPARQL_TABLE(\'SELECT * WHERE { ?s ?p ?o }\')',
    'WHERE a MEMBER OF arr AND CONTAINS(txt, \'hana\');',
    'WITH SQL STATISTICS INTO lv_stats DO SELECT * FROM HIERARCHY_DESCENDANTS_AGGREGATE(SOURCE h MEASURES (SUM(v) AS s) WITH SUBTOTAL WITH BALANCE);',
  ].join('\n');
  const t = tokenize('source.hanasql', sql);
  check(t, 'CREATE HNSW VECTOR INDEX', 'keyword.other.statement.hanasql');
  check(t, 'SIMILARITY FUNCTION', 'keyword.other.clause.hanasql');
  check(t, 'BUILD CONFIGURATION', 'keyword.other.clause.hanasql');
  check(t, 'CREATE ADJACENCY INDEX', 'keyword.other.statement.hanasql');
  check(t, 'CREATE STRUCTURED COLUMN MASK', 'keyword.other.statement.hanasql');
  check(t, 'EXPORT INTO RDF FILE', 'keyword.other.clause.hanasql');
  check(t, '#[NO_INLINE]', 'keyword.control.directive.pragma.hanasql');
  check(t, '@AnalyzerSuppress', 'storage.type.annotation.pragma.hanasql');
  check(t, '@Test', 'storage.type.annotation.pragma.hanasql');
  check(t, 'CROSS_ENCODE', 'support.function.window.hanasql');
  check(t, 'ST_AsGeoJSON', 'support.function.spatial.hanasql');
  check(t, 'ST_Distance', 'support.function.spatial.hanasql');
  check(t, 'LEVEL_INFO', 'support.constant.library-member.hanasql');
  check(t, 'OPENCYPHER_TABLE', 'support.function.hanasql');
  check(t, 'SPARQL_TABLE', 'support.function.hanasql');
  check(t, 'MEMBER OF', 'keyword.other.clause.hanasql');
  check(t, 'CONTAINS', 'keyword.other.logical.hanasql');
  check(t, 'WITH SQL STATISTICS INTO', 'keyword.other.clause.hanasql');
  check(t, 'HIERARCHY_DESCENDANTS_AGGREGATE', 'support.function.hanasql');
  check(t, 'WITH SUBTOTAL', 'keyword.other.clause.hanasql');
  check(t, 'WITH BALANCE', 'keyword.other.clause.hanasql');

  // Verify catalog JSON schemas
  const kwCatalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs', 'specs', 'catalogs', 'sql-keywords.json'), 'utf8')) as {
    roles: Record<string, { group: string; scope?: string }>;
    words: Array<{ name: string; roles: string[]; platforms?: string[] }>;
  };
  assert.ok(Array.isArray(kwCatalog.words) && kwCatalog.words.length >= 400);
  assert.ok(kwCatalog.words.some((k) => k.name === 'SELECT' && k.roles.includes('reserved')));
  assert.ok(kwCatalog.words.some((k) => k.name === 'REAL_VECTOR' && k.platforms?.length === 1 && k.platforms[0] === 'CLOUD'));
  assert.equal(kwCatalog.roles.reserved.group, 'lexical');

  const fnCatalog = JSON.parse(fs.readFileSync(path.join(rootDir, 'docs', 'specs', 'catalogs', 'builtin-functions.json'), 'utf8')) as {
    functions: Array<{ name: string; library: string; category: string; signatures: string[]; returnType: string; description: string }>;
  };
  assert.ok(Array.isArray(fnCatalog.functions) && fnCatalog.functions.length >= 500);
  for (const lib of ['SYS', 'SQLSCRIPT_SYNC', 'SQLSCRIPT_STRING', 'SQLSCRIPT_PRINT', 'SQLSCRIPT_LOGGING', 'SQLSCRIPT_TEST']) {
    assert.ok(fnCatalog.functions.some((f) => f.library === lib), `Missing library ${lib} in builtin-functions.json`);
  }
});

test('Newly added HDI DDL, HDI JSON, XS Classic JSON, XML & Config artifacts', () => {
  // 1. Headerless HDI DDL (.hdbcollectionindex, .hdbcollectionadjindex, .hdbfabricvirtualtable)
  const hdiHash = tokenize('source.hanasql', sample('hdi/CUSTOMERS_LASTNAME.hdbcollectionindex'));
  check(hdiHash, 'HASH INDEX', 'keyword.control.ddl.hanasql');
  check(hdiHash, '"CUSTOMERS_LASTNAME"', 'entity.name.type.hanasql');
  check(hdiHash, 'ON', 'keyword.other.dml.hanasql');

  const hdiBlock = tokenize('source.hanasql', 'BLOCK RANGE INDEX "ORDERS_DT_IDX" ON "ORDERS"($."date_of_purchase")');
  check(hdiBlock, 'BLOCK RANGE INDEX', 'keyword.control.ddl.hanasql');
  check(hdiBlock, '"ORDERS_DT_IDX"', 'entity.name.type.hanasql');

  const hdiAdj = tokenize('source.hanasql', sample('hdi/GRAPH_COLLECTION_ADJ.hdbcollectionadjindex'));
  check(hdiAdj, 'ADJACENCY INDEX', 'keyword.control.ddl.hanasql');
  check(hdiAdj, '"GRAPH_COLLECTION_ADJ"', 'entity.name.type.hanasql');
  check(hdiAdj, 'ON', 'keyword.other.dml.hanasql');
  assert.ok(!has(hdiAdj, '"GRAPH_COLLECTION"', 'keyword.control.ddl.hanasql'));

  const hdiFabric = tokenize('source.hanasql', sample('hdi/MY_FABRIC_VT.hdbfabricvirtualtable'));
  check(hdiFabric, 'SHARED SNAPSHOT REPLICA PAGE LOADABLE ON', 'keyword.control.ddl.hanasql');
  check(hdiFabric, '"MY_VIRTUAL_TABLE"', 'entity.name.type.hanasql');
  assert.ok(!has(hdiFabric, '"MY_VIRTUAL_TABLE"', 'keyword.control.ddl.hanasql'));

  // 2. .hdiconfig recognizes "properties" and "tags" as valid plugin keys
  const tHdiCfg = tokenize('source.hdiconfig', sample('hdi/.hdiconfig'));
  check(tHdiCfg, '"properties"', 'entity.name.type.hdiconfig');
  check(tHdiCfg, '"tags"', 'entity.name.type.hdiconfig');
  check(tHdiCfg, '"hdbcollectionadjindex"', 'entity.name.type.hdiconfig');
  check(tHdiCfg, '"hdbfabricvirtualtable"', 'entity.name.type.hdiconfig');
  check(tHdiCfg, '"plugin_name"', 'support.type.property-name.json.hdiconfig');
  assert.ok(!has(tHdiCfg, '"plugin_name"', 'entity.name.type.hdiconfig'));

  // 3. HDI JSON (jsonc) artifacts
  const tFvtCfg = tokenize('source.hdbfabricvirtualtableconfig', sample('hdi/MY_FABRIC_VT.hdbfabricvirtualtableconfig'));
  check(tFvtCfg, '"target"', 'support.type.property-name.json.hdbfabricvirtualtableconfig');
  check(tFvtCfg, '"remote"', 'support.type.property-name.json.hdbfabricvirtualtableconfig');
  assert.ok(!has(tFvtCfg, '"MY_VIRTUAL_TABLE"', 'support.type.property-name.json.hdbfabricvirtualtableconfig'));

  // 4. XS Classic JSON (.xsappsite)
  const tSite = tokenize('source.xsappsite', sample('launchpad.xsappsite'));
  check(tSite, '"theme"', 'support.type.property-name.json.xsappsite');
  check(tSite, '"personalization"', 'support.type.property-name.json.xsappsite');
  check(tSite, 'true', 'constant.language.json.xsappsite');

  // 5. Classic Config / Service Definitions (.xsxmla, .hdbtid, .hdbtim)
  const tXmla = tokenize('source.xsxmla', sample('sales.xsxmla'));
  check(tXmla, 'service', 'storage.type.service.xsxmla');
  check(tXmla, 'namespace', 'keyword.other.xsxmla');
  check(tXmla, '"sap.hana.example::CA_SALES"', 'entity.name.type.object.xsxmla');
  check(tXmla, 'as', 'keyword.control.xsxmla');
  assert.ok(!has(tXmla, '"SalesCube"', 'entity.name.type.object.xsxmla'));

  const tTid = tokenize('source.hdbtid', sample('legacy_data.hdbtid'));
  check(tTid, 'import', 'support.type.property-name.hdbtid');
  check(tTid, 'table', 'support.type.property-name.hdbtid');
  check(tTid, 'file', 'support.type.property-name.hdbtid');

  const tTim = tokenize('source.hdbtim', sample('legacy_schema.hdbtim'));
  check(tTim, 'import', 'support.type.property-name.hdbtim');
  check(tTim, 'columns', 'support.type.property-name.hdbtim');

  // 6. package.json registration checks (and explicit exclusions)
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
    contributes: {
      languages: Array<{ id: string; aliases?: string[]; extensions: string[]; icon?: { light: string; dark: string } }>;
      grammars: Array<{ language?: string; scopeName: string; injectTo?: string[] }>;
    };
  };
  for (const lang of pkg.contributes.languages) {
    if (lang.icon) {
      assert.ok(fs.existsSync(path.join(rootDir, lang.icon.light)), `Missing light icon for ${lang.id}: ${lang.icon.light}`);
      assert.ok(fs.existsSync(path.join(rootDir, lang.icon.dark)), `Missing dark icon for ${lang.id}: ${lang.icon.dark}`);
    }
  }
  // Every language this extension declares (it has `aliases`) has a file icon. Built-in languages it only adds
  // file names to (`ignore` for `.hdiignore`) keep VS Code's own icon.
  const withoutIcon = pkg.contributes.languages.filter((l) => l.aliases && !l.icon).map((l) => l.id);
  assert.deepEqual(withoutIcon, [], `languages without an icon: ${withoutIcon.join(', ')}`);
  const allExt = new Set(pkg.contributes.languages.flatMap((l) => l.extensions));
  for (const expected of [
    '.hdbcollectionindex', '.hdbcollectionadjindex', '.hdbfabricvirtualtable',
    '.hdbvirtualpackagehadoop', '.hdbvirtualpackagesparksql',
    '.hdbmrjob', '.hdbfabricvirtualtableconfig', '.xsappsite',
    '.hdbdecisiontable', '.xswidget', '.xsxmla', '.hdbtid', '.hdbtim',
  ]) {
    assert.ok(allExt.has(expected), `Missing extension ${expected} in package.json`);
  }
  for (const excluded of ['.properties', '.csv', '.txt', '.jar', '.hdbvirtualpackage', '.hdbtabledataprops', '.hdbtabledatatags']) {
    assert.ok(!allExt.has(excluded), `Excluded extension ${excluded} must NOT be registered in package.json`);
  }
  const grammarMap = new Map(
    pkg.contributes.grammars.filter((g) => g.language).map((g) => [g.language!, g.scopeName])
  );
  assert.strictEqual(grammarMap.get('hdbdecisiontable'), 'text.xml.hana');
  assert.strictEqual(grammarMap.get('xswidget'), 'text.xml.hana');
  assert.strictEqual(grammarMap.get('hdbfabricvirtualtable'), 'source.hanasql');
  const xsjsInj = pkg.contributes.grammars.find((g) => g.scopeName === 'xsjs.injection');
  assert.ok(xsjsInj?.injectTo?.includes('source.xsjs'), 'xsjs.injection must inject into source.xsjs');
});

test('hanasql: TO_CHAR, TO_NCHAR, GET_NUM_SERVERS, RECORD_COUNT and IS_EMPTY are built-in functions', () => {
  const t = tokenize(
    'source.hanasql',
    'SELECT TO_CHAR(a), to_nchar(a), GET_NUM_SERVERS() FROM DUMMY;\nn = RECORD_COUNT(:t);\nIF IS_EMPTY(:t) THEN n = 0; END IF;'
  );
  check(t, 'TO_CHAR', 'support.function.conversion');
  check(t, 'to_nchar', 'support.function.conversion');
  check(t, 'GET_NUM_SERVERS', 'support.function');
  check(t, 'RECORD_COUNT', 'support.function.sqlscript');
  check(t, 'IS_EMPTY', 'support.function.sqlscript');

  // SAP HANA has no CHR: `CHAR` returns the character of a code
  const chars = tokenize('source.hanasql', 'SELECT CHAR(72), CHR(72) FROM DUMMY;');
  check(chars, 'CHAR', 'support.function.string');
  assert.ok(!has(chars, 'CHR', 'support.function.string'));

  // Without `(` the same names are plain columns
  const cols = tokenize('source.hanasql', 'SELECT record_count, is_empty FROM T;');
  for (const name of ['record_count', 'is_empty']) {
    assert.ok(
      !cols.some((tok) => tok.text === name && tok.scopes.some((s) => s.includes('support.function'))),
      `${name} must stay unscoped`
    );
  }

  // Regression guard: the SQL Reference's explicit conversion function list
  const conv = ['TO_CHAR', 'TO_NCHAR', 'TO_VARCHAR', 'TO_NVARCHAR', 'TO_CLOB', 'TO_NCLOB', 'TO_BINARY', 'TO_VARBINARY'];
  const ct = tokenize('source.hanasql', `SELECT ${conv.map((f) => `${f}(a)`).join(', ')} FROM DUMMY;`);
  for (const f of conv) check(ct, f, 'support.function');
});

// ---------------------------------------------------------------------------
// Context-aware keyword scopes and embedded SQL in XS Classic strings
// ---------------------------------------------------------------------------

/** Significant scopes (no root, no meta.*) of the token holding the `nth` whole-word, case-sensitive `word`. */
const scopesOf = (tokens: readonly TmToken[], word: string, nth = 0): string[] => {
  const re = new RegExp(`(?<![\\w$#])${word.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}(?![\\w$#])`, 'g');
  let seen = 0;
  for (const t of tokens) {
    for (const _ of t.text.matchAll(re)) {
      if (seen++ === nth) return t.scopes.slice(1).filter((s) => !s.startsWith('meta.'));
    }
  }
  throw new Error(`word ${word} #${nth} not found`);
};
const CLAUSE = 'keyword.other.clause.hanasql';
const keywordIn = (scope: string, src: string, words: readonly string[]): void => {
  const t = tokenize(scope, src);
  for (const w of words) {
    assert.ok(scopesOf(t, w).includes(CLAUSE), `${w} in ${JSON.stringify(src)}: ${scopesOf(t, w).join(' ') || '(none)'}`);
  }
};
const bareIn = (scope: string, src: string, words: readonly string[]): void => {
  const t = tokenize(scope, src);
  for (const w of words) assert.deepEqual(scopesOf(t, w), [], `${w} must stay an identifier in ${JSON.stringify(src)}`);
};
/** Scopes of a referenced relation or table type, and of a called procedure or table function (sql-sqlscript.md §3.4.4). */
const RELATION = 'entity.name.type.object.hanasql';
const ROUTINE = 'entity.name.function.object.hanasql';
/** Each word of `words` is a relation reference (no keyword scope) in `src`. */
const relationIn = (src: string, words: readonly string[], scope = RELATION): void => {
  const t = tokenize('source.hanasql', src);
  for (const w of words) assert.deepEqual(scopesOf(t, w), [scope], `${w} in ${JSON.stringify(src)}`);
};

test('hanasql: clause phrases scope context-only keywords', () => {
  const cases: Array<[string, string[]]> = [
    ['SELECT SUM(x) OVER (ORDER BY b ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) FROM t;', ['ROWS', 'UNBOUNDED PRECEDING', 'CURRENT ROW']],
    ['SELECT SUM(x) OVER (ORDER BY b RANGE BETWEEN 2 PRECEDING AND 3 FOLLOWING) FROM t;', ['RANGE', 'PRECEDING', 'FOLLOWING']],
    ['SELECT a FROM t ORDER BY b DESC NULLS LAST, c NULLS FIRST;', ['NULLS LAST', 'NULLS FIRST']],
    ['SELECT a FROM t WITH HINT (NO_INLINE);', ['WITH HINT']],
    ["ALTER SYSTEM ADD STATEMENT HINT (NO_CS_JOIN) FOR STATEMENT HASH 'x';", ['STATEMENT HINT', 'STATEMENT']],
    ['MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN DELETE WHEN NOT MATCHED THEN INSERT VALUES (s.a);', ['WHEN MATCHED', 'WHEN NOT MATCHED']],
    ['CREATE TRIGGER tr AFTER UPDATE ON t REFERENCING NEW ROW nr FOR EACH ROW BEGIN END;', ['AFTER UPDATE', 'REFERENCING NEW ROW', 'FOR EACH ROW']],
    ['CREATE TRIGGER tr INSTEAD OF DELETE ON v FOR EACH STATEMENT BEGIN END;', ['INSTEAD OF', 'FOR EACH STATEMENT']],
    ["DO BEGIN EXECUTE IMMEDIATE 'TRUNCATE TABLE t'; END;", ['EXECUTE IMMEDIATE']],
    ['SET TRANSACTION ISOLATION LEVEL READ COMMITTED; SET TRANSACTION READ ONLY;', ['READ COMMITTED', 'READ ONLY']],
    ['CREATE PROCEDURE p () READS SQL DATA AS BEGIN END;', ['READS SQL DATA']],
    ['CREATE COLUMN TABLE c AS (SELECT * FROM d) WITH NO DATA; CREATE COLUMN TABLE e LIKE d WITH DATA;', ['WITH NO DATA', 'WITH DATA']],
    ['DO BEGIN DECLARE CURSOR c WITH HOLD FOR SELECT a FROM t; DECLARE CURSOR d (p INT) without hold\n FOR SELECT a FROM t; END;', ['WITH HOLD', 'without hold']],
    ['CREATE COLUMN TABLE r (a INT) PARTITION BY RANGE (a) (PARTITION 1 <= VALUES < 5, PARTITION OTHERS);', ['PARTITION BY RANGE']],
    ['CREATE COLUMN TABLE h (a INT, b INT) PARTITION BY HASH (a) PARTITIONS 4, RANGE (b) (PARTITION OTHERS);', ['PARTITION BY HASH', 'RANGE']],
    ['CREATE SEQUENCE s INCREMENT BY 1 MAXVALUE 100 NO CYCLE;', ['INCREMENT BY', 'MAXVALUE', 'NO CYCLE']],
    ['CREATE USER u PASSWORD Initial1 NO FORCE_FIRST_PASSWORD_CHANGE;', ['NO']],
    ["SELECT a FROM t WHERE b LIKE 'x!%' ESCAPE '!';", ['ESCAPE']],
    ['SELECT * FROM t LEFT OUTER MANY TO ONE JOIN u ON t.a = u.a;', ['MANY', 'ONE']],
    ['SELECT * FROM t INNER JOIN u ON t.a = u.a LEFT OUTER EXACT ONE TO MANY JOIN w ON w.a = u.a;', ['EXACT ONE', 'MANY']],
    ['SELECT * FROM t MANY TO EXACT ONE JOIN u ON t.a = u.a;', ['MANY', 'EXACT ONE']],
    ['SELECT * FROM t LEFT OUTER MANY TO ONE CASE JOIN WHEN t.a = 1 THEN RETURN (b) FROM u ON u.a = t.a END;', ['MANY', 'ONE']],
    ['CREATE COLUMN TABLE t (a INT) WITH ASSOCIATIONS (JOIN u AS x ON x.a = a, MANY TO ONE JOIN w AS y ON y.a = a);', ['MANY', 'ONE']],
    ['CREATE COLUMN TABLE t (a INT) WITH ASSOCIATIONS (\n  JOIN u AS x ON x.a = a,\n  ONE TO MANY JOIN w AS y ON y.a = a\n);', ['ONE', 'MANY']],
    ["SELECT LOCATE_REGEXPR(AFTER '[0-9]+' IN s), LOCATE_REGEXPR(AFTER :pat IN s) FROM t;", ['AFTER']],
    ['CREATE GLOBAL TEMPORARY TABLE g (a INT) ON COMMIT PRESERVE ROWS;', ['PRESERVE ROWS']],
    ['CREATE STRUCTURED FILTER f FOR SELECT ON v CONDITION PROVIDER p;', ['CONDITION PROVIDER']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
});

test('hanasql: context-only keywords stay identifiers outside their clause', () => {
  bareIn('source.hanasql', 'SELECT range, data, first, last, source, matched, hint, rows, depth FROM t;', [
    'range', 'data', 'first', 'last', 'source', 'matched', 'hint', 'rows', 'depth',
  ]);
  bareIn('source.hanasql', 'SELECT no FROM t WHERE no IS NULL AND no IN (1, 2);', ['no']);
  // PROVIDER outside `CONDITION PROVIDER` is a column name
  bareIn('source.hanasql', 'SELECT provider FROM t;', ['provider']);
  bareIn('source.hanasql', 'SELECT a FROM t WHERE no = 1;', ['no']);
  // a cardinality only before JOIN
  bareIn('source.hanasql', 'SELECT one, many FROM t;', ['one', 'many']);
  bareIn('source.hanasql', 'RENAME COLUMN t.a TO many; RENAME TABLE one TO two;', ['many', 'one']);
  // a CTE named `data` is not `WITH DATA`
  bareIn('source.hanasql', 'WITH data AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM data;', ['data']);
  bareIn('source.hanasql', 'WITH data (a) AS (SELECT 1 FROM DUMMY) SELECT a FROM data;', ['data']);
  // HOLD only after WITH or WITHOUT, and not as the name of a CTE
  bareIn('source.hanasql', 'SELECT hold, without FROM t WHERE hold = 1;', ['hold', 'without']);
  bareIn('source.hanasql', 'WITH hold AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM hold;', ['hold']);
  bareIn('source.hanasql', 'WITH hold (a) AS (SELECT 1 FROM DUMMY) SELECT a FROM hold;', ['hold']);
  bareIn('source.hanasql', 'SELECT FIRST_VALUE(a ORDER BY b) AS first FROM t;', ['first']);
  // a column named `after`, also as the pattern of LOCATE_REGEXPR
  bareIn('source.hanasql', 'SELECT after, LOCATE_REGEXPR(after IN s) FROM t WHERE after = 1;', ['after']);
});

test('hanasql: column attributes, index types and partitions scope their context words', () => {
  const cases: Array<[string, string[]]> = [
    ['CREATE COLUMN TABLE t (a NVARCHAR(500) FUZZY SEARCH INDEX ON);', ['FUZZY SEARCH INDEX']],
    ["CREATE COLUMN TABLE t (a NVARCHAR(500) FUZZY SEARCH MODE 'alphanum');", ['FUZZY SEARCH MODE']],
    ['CREATE FUZZY SEARCH INDEX i ON t (c) SEARCH MODE TEXT;', ['SEARCH MODE']],
    ['CREATE COLUMN TABLE t (a INT AUDIT READ, b INT AUDIT NONE);', ['AUDIT READ', 'AUDIT NONE']],
    ['ALTER TABLE t ALTER (a INT DEFAULT LOADABLE);', ['DEFAULT LOADABLE']],
    ['CREATE COLUMN TABLE t (a BLOB MEMORY THRESHOLD 1000, b INT PERSISTENT MEMORY ON);', ['MEMORY THRESHOLD', 'PERSISTENT MEMORY']],
    ["CREATE COLUMN TABLE t (c INT NUMA NODE ('1') IMMEDIATE, d INT NUMA NODE ('2') DEFERRED);", ['NUMA NODE', 'IMMEDIATE', 'DEFERRED']],
    ['CREATE ROW TABLE t (a NVARCHAR(32) CLIENTSIDE ENCRYPTION ON WITH my_cek RANDOM);', ['CLIENTSIDE ENCRYPTION']],
    ['CREATE COLUMN TABLE t (a INT ENABLE SCHEMA FLEXIBILITY); ALTER TABLE t DISABLE SCHEMA FLEXIBILITY;', ['ENABLE SCHEMA FLEXIBILITY', 'DISABLE SCHEMA FLEXIBILITY']],
    ['CREATE COLUMN TABLE t (a TEXT SEARCH ONLY OFF FAST PREPROCESS ON TEXT ANALYSIS OFF);', ['SEARCH ONLY', 'FAST PREPROCESS', 'TEXT ANALYSIS']],
    ["CREATE COLUMN TABLE t (a TEXT ASYNC FLUSH QUEUE EVERY 5 MINUTES OR AFTER 10 DOCUMENTS TOKEN SEPARATORS '.');", ['ASYNC FLUSH QUEUE', 'EVERY', 'MINUTES', 'AFTER', 'DOCUMENTS', 'TOKEN SEPARATORS']],
    ["CREATE COLUMN TABLE t (a TEXT LANGUAGE DETECTION ('EN') MIME TYPE 'text/plain' PHRASE INDEX RATIO 0.5 CONFIGURATION 'c');", ['LANGUAGE DETECTION', 'MIME TYPE', 'PHRASE INDEX RATIO', 'CONFIGURATION']],
    ['CREATE ROW TABLE t (a INT UNIQUE BTREE, b INT PRIMARY KEY CPBTREE, c INT UNIQUE INVERTED HASH);', ['BTREE', 'CPBTREE', 'INVERTED HASH']],
    ['ALTER TABLE t ALTER PRIMARY KEY INVERTED VALUE; CREATE CPBTREE INDEX i ON t (a);', ['INVERTED VALUE', 'CPBTREE']],
    ['CREATE COLUMN TABLE t (a INT) PARTITION BY RANGE (a) (PARTITION OTHERS DYNAMIC THRESHOLD 3);', ['OTHERS DYNAMIC THRESHOLD']],
    ['ALTER TABLE t ALTER PARTITION OTHERS DYNAMIC BIDIRECTIONAL THRESHOLD 2; ALTER TABLE t ALTER PARTITION 4 NO DYNAMIC;', ['OTHERS DYNAMIC BIDIRECTIONAL THRESHOLD', 'NO DYNAMIC']],
    ['CREATE COLUMN TABLE t (a INT, FOREIGN KEY (a) REFERENCES p (a) NOT ENFORCED NOT VALIDATED INITIALLY DEFERRED);', ['NOT ENFORCED', 'NOT VALIDATED', 'INITIALLY DEFERRED']],
    ['ALTER TABLE t ALTER CONSTRAINT fk1 ENFORCED NOT VALIDATED;', ['ENFORCED', 'NOT VALIDATED']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // the neighbour of an index type keeps its own scope
  const t = tokenize('source.hanasql', 'CREATE ROW TABLE t (b INT UNIQUE INVERTED HASH, CONSTRAINT c FOREIGN KEY (b) REFERENCES p (b));');
  assert.deepEqual(scopesOf(t, 'UNIQUE'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(t, 'CONSTRAINT'), ['keyword.other.ddl.hanasql']);
});

test('hanasql: SEARCH KEY of a sorted table variable or table parameter is a clause phrase', () => {
  const cases: Array<[string, string[]]> = [
    ['DO BEGIN\n  DECLARE lt_rows TABLE (id INT, v INT) SEARCH KEY (id);\nEND;', ['SEARCH KEY']],
    ['CREATE PROCEDURE p (IN it_rows TABLE (id INT) SEARCH KEY (id), OUT ev INT) AS BEGIN ev = 1; END;', ['SEARCH KEY']],
    ['CREATE PROCEDURE p (IN it_rows tt_rows search key (id, v)) AS BEGIN END;', ['search key']],
    ['FUNCTION "app::f" (IN it_rows TABLE (id INT) SEARCH KEY (id)) RETURNS TABLE (id INT) AS BEGIN RETURN SELECT * FROM :it_rows; END', ['SEARCH KEY']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // a column `search` stays an identifier; the SEARCH method of a table variable is no phrase
  bareIn('source.hanasql', 'SELECT search FROM t WHERE search = 1;', ['search']);
  const t = tokenize('source.hanasql', 'DO BEGIN DECLARE lt TABLE (id INT); DECLARE n INT; n = :lt.SEARCH((id), (1)); END;');
  assert.ok(!scopesOf(t, 'SEARCH').includes(CLAUSE));
});

test('hanasql: import, export, backup and recovery options are clause phrases', () => {
  const cases: Array<[string, string[]]> = [
    ["IMPORT FROM CSV FILE '/stage/orders.csv' INTO app.orders WITH CREDENTIAL 'Lake' THREADS 8 ERROR LOG '/stage/orders.err';", ['CSV FILE', 'CREDENTIAL', 'THREADS', 'ERROR LOG']],
    ["EXPORT INTO PARQUET FILE '/out/' FROM app.orders WITH TOKEN EXCHANGER tx1 TARGET 'urn:example:client' SUCCESS FILE '_DONE';", ['PARQUET FILE', 'TOKEN EXCHANGER', 'TARGET']],
    ["IMPORT FROM CSV FILE '/a.csv' INTO t WITH CREDENTIAL TYPE 'X509' PSE app_pse FILE COLUMN LIST (1, 3);", ['PSE']],
    ["EXPORT app.\"*\" AS CSV INTO '/out' WITH REPLACE THREADS 4;", ['THREADS']],
    ["RECOVER DATABASE FOR HX1 UNTIL TIMESTAMP '2030-01-01 00:00:00' CLEAR LOG USING DATA PATH ('/bk/data') USING SOURCE 'HX0';", ['UNTIL', 'CLEAR LOG', 'DATA PATH', 'SOURCE']],
    ["BACKUP CHECK ACCESS USING FILE ('/bk/data/x');", ['ACCESS', 'FILE']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // the FILE of FILE COLUMN LIST and SUCCESS FILE
  const t = tokenize('source.hanasql', "IMPORT FROM CSV FILE '/a.csv' INTO t WITH FILE COLUMN LIST (1) SUCCESS FILE 'ok';");
  assert.ok(scopesOf(t, 'FILE', 1).includes(CLAUSE));
  assert.ok(scopesOf(t, 'FILE', 2).includes(CLAUSE));
  // neighbours keep their own scopes
  const w = tokenize('source.hanasql', "IMPORT DATA INTO STATISTICS app.sk1 FROM '/stats' WITH CREDENTIAL 'c';");
  assert.deepEqual(scopesOf(w, 'INTO'), ['keyword.other.dml.hanasql']);
  assert.deepEqual(scopesOf(w, 'STATISTICS'), [CLAUSE]);
  assert.deepEqual(scopesOf(w, 'WITH'), ['keyword.other.dml.hanasql']);
});

test('hanasql: user, provider, PSE and audit policy options are clause phrases', () => {
  const cases: Array<[string, string[]]> = [
    ['ALTER USER app_admin DISABLE SAML;', ['DISABLE SAML']],
    ['ALTER USER app_admin ENABLE PASSWORD LIFETIME;', ['ENABLE PASSWORD LIFETIME']],
    ['ALTER USER app_admin FORCE PASSWORD CHANGE; ALTER USER app_admin RESET CONNECT ATTEMPTS;', ['FORCE PASSWORD CHANGE', 'RESET']],
    ['CREATE USER u1 WITH IDENTITY ANY FOR SAML PROVIDER idp1;', ['SAML', 'PROVIDER']],
    ["CREATE USER u2 WITH IDENTITY 'CN=u2' ISSUER 'CN=Example CA' FOR X509 VALID UNTIL '2031-06-30';", ['X509', 'VALID', 'UNTIL']],
    ['ALTER LDAP PROVIDER dir1 ENABLE PROVIDER;', ['ENABLE PROVIDER']],
    ['ALTER SAML PROVIDER dir1 ENABLE USER CREATION FOR LDAP USER TYPE STANDARD USERGROUP staff;', ['ENABLE USER CREATION', 'LDAP', 'USERGROUP']],
    ["CREATE ROLE readers LDAP GROUP 'cn=readers,o=example';", ['LDAP GROUP']],
    ['ALTER AUDIT POLICY p1 DISABLE; ALTER AUDIT POLICY p1 SET RETENTION 15; ALTER AUDIT POLICY p1 RESET RETENTION;', ['DISABLE', 'RETENTION', 'RESET']],
    ["CREATE SCHEDULER JOB j1 CRON '* * * * * 0 0' ENABLE PROCEDURE app.p_nightly;", ['ENABLE']],
    ['ALTER WORKLOAD CLASS wc1 ENABLE; ALTER REMOTE SUBSCRIPTION sub1 RESET;', ['ENABLE', 'RESET']],
    ['ALTER PSE trust1 ADD CERTIFICATE ca_root; ALTER PSE trust1 DROP PROVIDER idp1;', ['CERTIFICATE', 'PROVIDER']],
    ['ALTER PSE trust1 ADD MANAGED PSE mp1, mp2; ALTER PSE trust1 ADD TOKEN EXCHANGER tx1;', ['MANAGED PSE', 'TOKEN EXCHANGER']],
    ['ALTER CLIENTSIDE ENCRYPTION COLUMN KEY k1 ADD KEYCOPY ENCRYPTED WITH KEYPAIR kp1;', ['ENCRYPTED', 'KEYPAIR']],
    ["CREATE JWT PROVIDER jp1 WITH ISSUER 'https://issuer' CLAIM 'app' AS APPLICATION USER;", ['APPLICATION USER']],
    ['GRANT INIFILE ADMIN TO ops; GRANT OPERATOR ON ROLEGROUP rg1 TO ops;', ['INIFILE ADMIN', 'ROLEGROUP']],
    ['GRANT OPERATOR ON USERGROUP ug1 TO ops; REVOKE OPERATOR ON USERGROUP ug1 FROM ops;', ['USERGROUP']],
    ['GRANT USAGE ON PSE trust1 TO ops;', ['PSE']],
    ['GRANT USAGE ON JWT PROVIDER jp1 TO ops; GRANT USAGE ON SAML PROVIDER sp1 TO ops; GRANT USAGE ON X509 PROVIDER xp1 TO ops;', ['JWT PROVIDER', 'SAML PROVIDER', 'X509 PROVIDER']],
    ['GRANT STRUCTURED PRIVILEGE sp_region TO ops; REVOKE STRUCTURED PRIVILEGE sp_region FROM ops;', ['STRUCTURED PRIVILEGE']],
    ['CREATE AUDIT POLICY ap1 AUDITING SUCCESSFUL GRANT PRIVILEGE, REVOKE PRIVILEGE LEVEL INFO;', ['PRIVILEGE']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  const t = tokenize('source.hanasql', 'CREATE USER u1 WITH IDENTITY ANY FOR SAML PROVIDER idp1; ALTER PSE p DROP PROVIDER idp2;');
  assert.deepEqual(scopesOf(t, 'FOR'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(t, 'DROP'), ['keyword.other.ddl.hanasql']);
  // A table or column named like an object kind keeps the identifier scope after ON
  const n = tokenize('source.hanasql', 'SELECT pse.a, provider FROM t JOIN pse ON pse.a = t.a;');
  assert.ok(!scopesOf(n, 'pse', 2).includes(CLAUSE), scopesOf(n, 'pse', 2).join(' '));
  assert.ok(!scopesOf(n, 'provider').includes(CLAUSE), scopesOf(n, 'provider').join(' '));
});

test('hanasql: result cache, replica, tenant database and ALTER SYSTEM clauses are clause phrases', () => {
  const cases: Array<[string, string[]]> = [
    ["ALTER VIEW v_sales ADD STATIC CACHE RETENTION 30 AT LOCATION 'node1:30003';", ['STATIC CACHE', 'RETENTION', 'LOCATION']],
    ['ALTER FUNCTION f_rate DROP CACHE; CREATE SEQUENCE s1 CACHE 50;', ['CACHE']],
    ["ALTER SYSTEM REMOVE DYNAMIC RESULT CACHE ENTRY 'abc';", ['DYNAMIC RESULT CACHE ENTRY']],
    ["ALTER SYSTEM REMOVE CACHE 'HierarchyCache' ENTRY ('x');", ['ENTRY']],
    ['CREATE PROCEDURE p () READS SQL DATA WITH RESULT VIEW rv AS BEGIN END;', ['RESULT VIEW']],
    ['ALTER PROCEDURE p_calc ADD VARIABLE CACHE ON a ENABLE, b DISABLE;', ['VARIABLE CACHE', 'ENABLE', 'DISABLE']],
    ['CREATE FUNCTION f (IN x INT) RETURNS r INT VARIABLE CACHE ON x ENABLE AS BEGIN r = :x; END;', ['VARIABLE CACHE', 'ENABLE']],
    ["ALTER TABLE app.orders ADD ASYNCHRONOUS REPLICA AT 'node2:30040'; ALTER TABLE app.orders ENABLE ASYNCHRONOUS REPLICA;", ['ASYNCHRONOUS REPLICA', 'ENABLE ASYNCHRONOUS REPLICA']],
    ["ALTER TABLE app.orders MOVE REPLICA FROM 'a:1' TO 'b:2';", ['MOVE REPLICA']],
    ['CREATE COLUMN TABLE r1 LIKE app.orders REPLICA (id, amount) AT ALL LOCATIONS;', ['REPLICA']],
    ["CREATE DATABASE tdb AT LOCATION 'node1:30001' SYSTEM USER PASSWORD Initial1;", ['LOCATION', 'SYSTEM']],
    ["ALTER DATABASE tdb REMOVE 'scriptserver' AT LOCATION 'node1:30040'; ALTER DATABASE tdb DROP FALLBACK SNAPSHOT;", ['REMOVE', 'FALLBACK SNAPSHOT']],
    ['ALTER DATABASE tdb ENCRYPTION CONFIGURATION CONTROLLED BY SYSTEM DATABASE;', ['CONFIGURATION', 'SYSTEM']],
    ['ALTER SYSTEM BACKUP ENCRYPTION CREATE NEW ROOT KEY WITHOUT ACTIVATE;', ['ROOT KEY']],
    ["ALTER SYSTEM CANCEL SESSION '4711'; ALTER SYSTEM ENABLE STATEMENT HINT FOR STATEMENT HASH 'f00d';", ['SESSION', 'STATEMENT HASH']],
    ["ALTER SYSTEM REMOVE ABSTRACT SQL PLAN FILTER 'f1'; ALTER SYSTEM START SQLSCRIPT PLAN PROFILER;", ['FILTER', 'PROFILER']],
    ['ALTER SYSTEM RECLAIM VERSION SPACE; ALTER SYSTEM CLEAR AUDIT LOG FOR AUDIT POLICY p1 ALL;', ['VERSION SPACE', 'AUDIT POLICY']],
    ["ALTER SYSTEM REGISTER SYSTEM REPLICATION SITE 'b' REMOTE HOST 'h1';", ['SYSTEM REPLICATION', 'REMOTE HOST']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // ON of VARIABLE CACHE ON and LIKE before a replica keep their own scopes
  const t = tokenize('source.hanasql', 'ALTER PROCEDURE p ADD VARIABLE CACHE ON a ENABLE; CREATE COLUMN TABLE r LIKE s REPLICA AT ALL LOCATIONS;');
  assert.deepEqual(scopesOf(t, 'ON'), ['keyword.other.dml.hanasql']);
  assert.deepEqual(scopesOf(t, 'LIKE'), ['keyword.other.logical.hanasql']);
});

test('hanasql: table and function clauses of administration statements are clause phrases', () => {
  const cases: Array<[string, string[]]> = [
    ["CREATE COLUMN TABLE readings (id INT, ts TIMESTAMP) SERIES (SERIES KEY (id) PERIOD FOR SERIES (ts) EQUIDISTANT INCREMENT BY INTERVAL 1 HOUR MINVALUE '2030-01-01' MAXVALUE '2031-01-01');", ['SERIES', 'MINVALUE', 'MAXVALUE']],
    ['CREATE COLUMN TABLE readings (id INT, ts TIMESTAMP)\nSERIES (\n  SERIES KEY (id)\n  PERIOD FOR SERIES (ts));', ['SERIES']],
    ['SELECT id, AUTO_CORR(v, 4 SERIES (PERIOD FOR SERIES (ts) EQUIDISTANT INCREMENT BY 1)) FROM readings GROUP BY id;', ['SERIES']],
    ['CREATE COLUMN TABLE acct (id INT, vf TIMESTAMP, vt TIMESTAMP, PERIOD FOR SYSTEM_TIME (vf, vt)) WITH SYSTEM VERSIONING HISTORY TABLE acct_hist;', ['PERIOD', 'SYSTEM_TIME', 'SYSTEM VERSIONING', 'HISTORY']],
    ['SET HISTORY SESSION TO NOW; MERGE HISTORY DELTA OF acct;', ['HISTORY SESSION', 'HISTORY DELTA']],
    ["CREATE TABLE cards (num VARCHAR(16)) WITH MASK (num USING '****');", ['MASK']],
    ["ALTER TABLE cards DROP MASK (num); ALTER TABLE cards ADD SESSION USER MASK (num USING 'x');", ['MASK', 'SESSION']],
    ['CREATE VIEW v AS SELECT * FROM t WITH STRUCTURED PRIVILEGE CHECK;', ['STRUCTURED PRIVILEGE']],
    ['ALTER TABLE t DROP (c) ONLINE; DROP TRIGGER tr ONLINE;', ['ONLINE']],
    ['ALTER TABLE t SET DYNAMIC RANGE CHECK INTERVAL 300; ALTER TABLE t LOB REORGANIZE;', ['DYNAMIC RANGE', 'LOB REORGANIZE']],
    ['ALTER PROCEDURE p RECOMPILE; SET TRANSACTION DDL OFF; SELECT * FROM t TABLESAMPLE SYSTEM (5);', ['RECOMPILE', 'DDL', 'SYSTEM']],
    ["SELECT JSON_QUERY(doc, '$.tags' WITH CONDITIONAL ARRAY WRAPPER) FROM t;", ['CONDITIONAL ARRAY WRAPPER']],
    ["SELECT * FROM JSON_TABLE(t.doc, '$.items[*]' COLUMNS (rn FOR ORDINALITY, sku NVARCHAR(20) PATH '$.sku')) AS jt;", ['ORDINALITY', 'PATH']],
    ['DO BEGIN DECLARE a INT ARRAY = ARRAY(1, 2); r = UNNEST(:a) WITH ORDINALITY AS ("V", "N"); END;', ['ORDINALITY']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  const t = tokenize('source.hanasql', 'CREATE COLUMN TABLE acct (id INT, PERIOD FOR SYSTEM_TIME (a, b)) WITH SYSTEM VERSIONING HISTORY TABLE h;');
  assert.deepEqual(scopesOf(t, 'FOR'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(t, 'TABLE', 1), ['keyword.other.ddl.hanasql']);
});

test('hanasql: administration clause words stay identifiers outside their clauses', () => {
  bareIn('source.hanasql', 'SELECT file, path, location, result, target, session, cache, replica, mask, series, retention, threads, credential, enable, disable FROM t;', [
    'file', 'path', 'location', 'result', 'target', 'session', 'cache', 'replica', 'mask', 'series', 'retention', 'threads', 'credential', 'enable', 'disable',
  ]);
  // ... and table names: relation references, not keywords
  relationIn('INSERT INTO target VALUES (1); UPDATE target SET a = 0;', ['target']);
  relationIn('UPDATE target SET a = 0;', ['target']);
  relationIn('INSERT INTO series (a, b) VALUES (1, 2);', ['series']);
  relationIn("INSERT INTO location (city) VALUES ('x');", ['location']);
  bareIn('source.hanasql', "ALTER SYSTEM ALTER TABLE PLACEMENT SET (LOCATION => 'worker');", ['LOCATION']);
  // a CTE named like a clause word
  bareIn('source.hanasql', 'WITH credential AS (SELECT 1 AS a FROM DUMMY) SELECT a FROM credential;', ['credential']);
  bareIn('source.hanasql', 'WITH mask (a) AS (SELECT 1 FROM DUMMY) SELECT a FROM mask;', ['mask']);
  bareIn('source.hanasql', "UPDATE t SET retention = 1 WHERE path = '/x';", ['retention', 'path']);
  bareIn('source.hanasql', 'DO BEGIN DECLARE n INT; FOR ldap IN 1..3 DO n = :ldap; END FOR; END;', ['ldap']);
  bareIn('source.hanasql', 'CREATE PROCEDURE split (IN source tt_rows, OUT result tt_rows) AS BEGIN result = SELECT * FROM :source; END;', ['source', 'result']);
});

test('hanasql: grouping set options, view and table list clauses and table function clauses are keywords', () => {
  const cases: Array<[string, string[]]> = [
    ["SELECT a, TEXT_FILTER(a) FROM t GROUP BY GROUPING SETS BEST 3 TEXT_FILTER '*2' FILL UP SORT MATCHES TO TOP ((a), (b));", ['GROUPING SETS', 'BEST', 'FILL UP', 'SORT MATCHES']],
    ['SELECT a FROM t GROUP BY GROUPING SETS STRUCTURED RESULT WITH OVERVIEW PREFIX #part ((a)); SELECT a FROM t GROUP BY GROUPING SETS MULTIPLE RESULTSETS ((a));', ['OVERVIEW', 'PREFIX', 'MULTIPLE RESULTSETS']],
    ["CREATE VIEW v AS SELECT * FROM t WITH EXPRESSION MACROS (AVG(a) AS m) WITH ANNOTATIONS (SET 'k' = 'v') WITH ASSOCIATIONS (JOIN c AS x ON x.id = id);", ['EXPRESSION MACROS', 'ANNOTATIONS', 'ASSOCIATIONS']],
    ['ALTER VIEW v ADD EXPRESSION MACROS (SUM(a) AS s); ALTER TABLE t PRELOAD (a, b); ALTER TABLE t PRELOAD NONE;', ['EXPRESSION MACROS', 'PRELOAD']],
    ['ALTER TABLE t DROP PARTITION WITH NAME (p1);', ['NAME']],
    ['CREATE COLUMN TABLE t (a INT) PARTITION BY RANGE (a) (USING EXTENDED STORAGE (PARTITION 1 <= VALUES < 10)) WITH PARTITIONING ON ANY COLUMNS ON;', ['EXTENDED STORAGE', 'PARTITIONING', 'COLUMNS']],
    ["SELECT * FROM JSON_TABLE(t.doc, '$' COLUMNS (id INT PATH '$.id', NESTED PATH '$.lines[*]' COLUMNS (qty INT PATH '$.qty'))) AS jt;", ['COLUMNS', 'NESTED']],
    ["SELECT * FROM XMLTABLE(XMLNAMESPACE('urn:a' AS 'a'), '/r' PASSING t.x COLUMNS id INT PATH 'a:id') AS x;", ['XMLNAMESPACE', 'PASSING', 'COLUMNS']],
    ["SELECT a FROM t FOR XML ('root'='yes'); SELECT b FROM t FOR JSON;", ['XML', 'JSON']],
    ['SELECT * FROM TM_GET_RELEVANT_TERMS (DOCUMENT (SELECT body FROM notes WHERE id = 1) SEARCH body FROM docs RETURN TOP 5) AS r;', ['DOCUMENT']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // the nested COLUMNS of JSON_TABLE, the TEXT_FILTER option and the TEXT_FILTER function
  const j = tokenize('source.hanasql', "SELECT * FROM JSON_TABLE(d, '$' COLUMNS (NESTED PATH '$.x' COLUMNS (v INT PATH '$'))) AS jt;");
  assert.ok(scopesOf(j, 'COLUMNS', 1).includes(CLAUSE));
  const g = tokenize('source.hanasql', "SELECT TEXT_FILTER(a) FROM t GROUP BY GROUPING SETS TEXT_FILTER 'x' ((a));");
  assert.deepEqual(scopesOf(g, 'TEXT_FILTER'), ['support.function.hanasql']);
  assert.deepEqual(scopesOf(g, 'TEXT_FILTER', 1), [CLAUSE]);
  // the same words as names
  bareIn('source.hanasql', 'SELECT columns, nested, passing, storage, preload FROM t WHERE xml = 1;', ['columns', 'nested', 'passing', 'storage', 'preload', 'xml']);
  bareIn('source.hanasql', 'WITH annotations AS (SELECT 1 AS a FROM DUMMY), name (b) AS (SELECT 2 FROM DUMMY) SELECT * FROM annotations, name;', ['annotations', 'name']);
  bareIn('source.hanasql', 'DO BEGIN DECLARE n INT; FOR xml IN 1..2 DO n = :xml; END FOR; END;', ['xml']);
});

test('hanasql: hint names are keywords only at the top level of a hint list', () => {
  const HINT = 'support.constant.hint.hanasql';
  const hintIn = (src: string, words: readonly string[]): void => {
    const t = tokenize('source.hanasql', src);
    for (const w of words) assert.ok(scopesOf(t, w).includes(HINT), `${w} in ${JSON.stringify(src)}: ${scopesOf(t, w).join(' ') || '(none)'}`);
  };
  hintIn("SELECT * FROM orders WITH HINT (NO_INLINE, USE_HEX_PLAN, JOIN_REMOVAL, RESULT_LAG('hana_sr', 30));", ['NO_INLINE', 'USE_HEX_PLAN', 'JOIN_REMOVAL', 'RESULT_LAG']);
  hintIn('SELECT * FROM orders WITH HINT(\n  ROUTE_BY(orders),\n  NO_CS_JOIN\n);', ['ROUTE_BY', 'NO_CS_JOIN']);
  hintIn('ALTER SYSTEM ADD STATEMENT HINT (IGNORE_PLAN_CACHE) FOR SELECT * FROM orders;', ['IGNORE_PLAN_CACHE']);
  hintIn('DO BEGIN lt = MAP_REDUCE(:t, mapper(:t.id) GROUP BY id AS x, reducer(x.id, x)) WITH HINT (MAP_REDUCE_CONCURRENCY(4)); END;', ['MAP_REDUCE_CONCURRENCY']);
  // the same names as tables, columns and hint arguments stay identifiers
  bareIn('source.hanasql', 'SELECT hash_join, index_join FROM result_cache;', ['hash_join', 'index_join']);
  relationIn('SELECT hash_join, index_join FROM result_cache;', ['result_cache']);
  bareIn('source.hanasql', 'SELECT * FROM t WITH HINT (ROUTE_BY(result_cache));', ['result_cache']);
  // REMOTE after a hint keeps its phrase scope
  const t = tokenize('source.hanasql', 'SELECT * FROM t WITH HINT (USE_OLAP_PLAN REMOTE);');
  assert.deepEqual(scopesOf(t, 'REMOTE'), [CLAUSE]);
});

test('hanasql: SEARCH and TERM of a text mining call may sit on their own lines', () => {
  const src = [
    'SELECT * FROM TM_GET_RELATED_TERMS (',
    '  TERM',
    "  'invoice'",
    '  SEARCH "body"',
    '  FROM "app"."docs"',
    '  RETURN TOP 5) AS r;',
  ].join('\n');
  keywordIn('source.hanasql', src, ['TERM', 'SEARCH']);
  keywordIn('source.hanasql', 'SELECT * FROM TM_GET_RELEVANT_TERMS (\n  SEARCH body\n  FROM app.docs\n  RETURN TOP 5) AS r;', ['SEARCH']);
  keywordIn('source.hanasql', 'SELECT * FROM TM_CATEGORIZE_KNN (\n  DOCUMENT\n  \'text\'\n  SEARCH NEAREST NEIGHBORS 5 body\n  FROM app.docs\n  RETURN TOP 1 cat FROM app.cats) AS c;', ['DOCUMENT', 'SEARCH NEAREST NEIGHBORS']);
  // a column `search` in a subquery of the call, and outside any call, keeps its scope
  const t = tokenize('source.hanasql', 'SELECT * FROM TM_GET_RELEVANT_TERMS (\n  DOCUMENT (SELECT search FROM app.notes WHERE id = 1)\n  SEARCH body\n  FROM app.docs\n  RETURN TOP 5) AS r;');
  assert.deepEqual(scopesOf(t, 'search'), []);
  assert.ok(scopesOf(t, 'SEARCH').includes(CLAUSE));
  bareIn('source.hanasql', 'SELECT search\nFROM t;', ['search']);
});

test('hanasql: user group, EXPLAIN PLAN and graph workspace clauses scope their context words', () => {
  const cases: Array<[string, string[]]> = [
    ["ALTER USERGROUP g ADD CONNECT RESTRICTION (r1 APPLICATION DENY ('a'), r2 APPLICATION ALLOW ('b'), r3 IP ('c'));", ['CONNECT RESTRICTION', 'APPLICATION DENY', 'APPLICATION ALLOW', 'IP']],
    ['ALTER USERGROUP g ENABLE CONNECT RESTRICTION r1; ALTER USERGROUP g DISABLE CLIENT CONNECT;', ['ENABLE CONNECT RESTRICTION', 'DISABLE CLIENT CONNECT']],
    ["ALTER USERGROUP g ENABLE USER ADMIN; ALTER USERGROUP g CLEAR PARAMETER 'a';", ['ENABLE USER ADMIN', 'CLEAR PARAMETER']],
    ["CREATE USERGROUP g SET PARAMETER 'a' = 'b';", ['SET PARAMETER']],
    ["EXPLAIN PLAN SET STATEMENT_NAME = 'x' FOR SQL PLAN CACHE ENTRY 1 VARIANT 2;", ['EXPLAIN PLAN SET STATEMENT_NAME', 'SQL PLAN CACHE ENTRY', 'VARIANT']],
    ['EXPLAIN RECOMPILED PLAN FOR SELECT a FROM t;', ['EXPLAIN RECOMPILED PLAN']],
    [
      "CREATE GRAPH WORKSPACE g EDGE TABLE e SOURCE COLUMN a TARGET COLUMN b KEY COLUMN k LABEL 'x' VERTEX TABLE v KEY COLUMN vk;",
      ['EDGE TABLE', 'SOURCE', 'TARGET', 'KEY', 'LABEL', 'VERTEX TABLE'],
    ],
    ["GRAPH WORKSPACE \"G\"\n  EDGE TABLE \"E\"\n    SOURCE p REFERENCES v\n    TARGET q REFERENCES v\n    KEY a, b\n  VERTEX TABLE \"V\" KEY id", ['SOURCE', 'TARGET', 'KEY']],
  ];
  for (const [src, words] of cases) keywordIn('source.hanasql', src, words);
  // columns named after the clause words stay identifiers inside the column lists
  const t = tokenize('source.hanasql', 'CREATE GRAPH WORKSPACE g EDGE TABLE e SOURCE COLUMN source TARGET COLUMN target KEY a, label VERTEX TABLE v KEY COLUMN id;');
  assert.ok(scopesOf(t, 'SOURCE').includes(CLAUSE));
  assert.deepEqual(scopesOf(t, 'source'), [], 'column source');
  assert.deepEqual(scopesOf(t, 'target'), [], 'column target');
  assert.deepEqual(scopesOf(t, 'label'), [], 'column label');
  assert.ok(scopesOf(t, 'COLUMN').includes('keyword.other.ddl.hanasql'));
});

test('hanasql: the clause context words stay identifiers outside their clauses', () => {
  bareIn('source.hanasql', 'SELECT source, target, label, plan, entry, dynamic, hash FROM t WHERE source = target;', [
    'source', 'target', 'label', 'plan', 'entry', 'dynamic', 'hash',
  ]);
  // `text` (a data type), `language` and `comment` (DDL words) keep the scope they have everywhere, not a clause scope
  const t = tokenize('source.hanasql', 'SELECT text, language, comment FROM t WHERE text = language;');
  assert.deepEqual(scopesOf(t, 'text'), ['storage.type.hanasql']);
  assert.deepEqual(scopesOf(t, 'language'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(t, 'comment'), ['keyword.other.ddl.hanasql']);
  bareIn('source.hanasql', 'SELECT validated, deferred, enforced, immediate, threshold, allow, deny FROM t ORDER BY deferred;', [
    'validated', 'deferred', 'enforced', 'immediate', 'threshold', 'allow', 'deny',
  ]);
  // STATEMENT_NAME is a column of the EXPLAIN_* views; PARAMETER a column in an UPDATE
  bareIn('source.hanasql', "SELECT * FROM explain_plan_table WHERE statement_name = 'x';", ['statement_name']);
  bareIn('source.hanasql', "UPDATE t SET parameter = 1, statement_name = 'x';", ['parameter', 'statement_name']);
  // after the graph workspace statement, `source` and `label` are columns again
  bareIn('source.hanasql', 'CREATE GRAPH WORKSPACE g EDGE TABLE e SOURCE a TARGET b KEY k VERTEX TABLE v KEY id; SELECT source, label FROM e;', ['source', 'label']);
});

const GRAPHSCRIPT_FN = 'support.function.sqlscript.hanasql';

test('hanasql: GraphScript SOURCE, TARGET and type casts are functions inside LANGUAGE GRAPH bodies', () => {
  const src = [
    'CREATE PROCEDURE hops (OUT n DECIMAL) LANGUAGE GRAPH READS SQL DATA AS',
    'BEGIN',
    "  GRAPH g = GRAPH(\"NET\", \"ROADS\");",
    '  FOREACH e IN EDGES(:g) {',
    '    VERTEX a = SOURCE(:e); VERTEX b = TARGET (:e);',
    '    IF (:e.closed) { END TRAVERSE; }',
    "    INTEGER i = INTEGER(:e.len); BIGINT l = BIGINT(:i); DOUBLE d = DOUBLE(:l); NVARCHAR s = NVARCHAR(:e.name);",
    "    VARCHAR v = VARCHAR(:s); TIMESTAMP ts = TIMESTAMP('2026-01-01'); DATE dt = DATE('2026-01-01');",
    '    n = TO_BIGINT(:e.cnt, 0L);',
    '  }',
    'END;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  for (const w of ['SOURCE', 'TARGET', 'TO_BIGINT']) assert.deepEqual(scopesOf(t, w), [GRAPHSCRIPT_FN], w);
  // the declared type keeps the data type scope, the call after `=` is the cast
  for (const w of ['INTEGER', 'BIGINT', 'DOUBLE', 'NVARCHAR', 'VARCHAR', 'TIMESTAMP', 'DATE']) {
    assert.deepEqual(scopesOf(t, w, 0), ['storage.type.hanasql'], `${w} declaration`);
    assert.deepEqual(scopesOf(t, w, 1), [GRAPHSCRIPT_FN], `${w}( cast`);
  }
  assert.deepEqual(scopesOf(t, 'LANGUAGE'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(t, 'GRAPH'), ['support.constant.hanasql'], 'the language name, as SQLSCRIPT');
  // END TRAVERSE does not close the body; the final END does and keeps its keyword scope
  assert.deepEqual(scopesOf(t, 'END', 0), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(t, 'END', 1), ['keyword.control.flow.hanasql']);
});

test('hanasql: anonymous GraphScript blocks and comments inside the body', () => {
  const t = tokenize('source.hanasql', 'DO (IN k BIGINT => ?) LANGUAGE GRAPH\nBEGIN\n  -- END of the header\n  VERTEX v = SOURCE(:e);\nEND');
  assert.deepEqual(scopesOf(t, 'SOURCE'), [GRAPHSCRIPT_FN], 'a comment holding END does not close the body');
});

test('hanasql: SOURCE, TARGET and the cast names keep their SQL scopes outside graph bodies', () => {
  const src = [
    'CREATE PROCEDURE hops (OUT n BIGINT) LANGUAGE GRAPH AS BEGIN n = 1L; END;',
    'SELECT * FROM HIERARCHY (SOURCE (SELECT node_id, parent_id FROM h));',
    'CREATE TABLE t (a NVARCHAR(10), b TIMESTAMP, c DECIMAL(5, 2));',
    "SELECT source(1), TO_BIGINT('7') FROM DUMMY;",
    'CREATE PROCEDURE q LANGUAGE SQLSCRIPT AS BEGIN SELECT CAST(a AS INTEGER) FROM t; x = TARGET(1); END;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  assert.deepEqual(scopesOf(t, 'SOURCE'), [CLAUSE], 'hierarchy clause');
  assert.deepEqual(scopesOf(t, 'NVARCHAR'), ['storage.type.hanasql'], 'column type');
  assert.deepEqual(scopesOf(t, 'TIMESTAMP'), ['storage.type.hanasql'], 'column type');
  assert.deepEqual(scopesOf(t, 'source'), [], 'plain SQL call of an unknown function');
  assert.deepEqual(scopesOf(t, 'TO_BIGINT'), ['support.function.conversion.hanasql'], 'SQL conversion function');
  assert.deepEqual(scopesOf(t, 'TARGET'), [], 'SQLScript body');
});

/**
 * The `nth` `word` is R code and no SQL token. VS Code's R grammar may give a name its own scope (a named argument
 * `data = x` is `variable.parameter.function-call.r`), so only `source.r` and the absence of SQL scopes are checked.
 */
const rCode = (tokens: readonly TmToken[], word: string, nth = 0): void => {
  const s = scopesOf(tokens, word, nth);
  assert.ok(s.includes('source.r') && !s.some((x) => x.endsWith('.hanasql')), `${word} #${nth}: ${s.join(' ') || '(none)'}`);
};

test('hanasql: the body of a LANGUAGE R / RLANG routine is R, the header and the code after it SQL', () => {
  const src = [
    'CREATE PROCEDURE score (IN input1 t_in, OUT result t_out)',
    'LANGUAGE RLANG SQL SECURITY INVOKER AS',
    'BEGIN',
    "  # it's a model; keep rows where x > 0",
    '  m <- lm(y ~ x, data = input1[input1$x > 0, ])',
    '  s <- "END"',
    '  result <- data.frame(p = predict(m, input1))',
    'END;',
    'SELECT data FROM rows_t;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  assert.deepEqual(scopesOf(t, 'LANGUAGE'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(t, 'RLANG'), ['support.constant.hanasql'], 'the language name, as SQLSCRIPT');
  assert.deepEqual(scopesOf(t, 'SECURITY'), scopesOf(tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS BEGIN END;'), 'SECURITY'), 'header stays SQL');
  assert.deepEqual(scopesOf(t, 'BEGIN'), ['keyword.control.flow.hanasql']);
  // R comments and strings come from source.r; a quote in a comment opens no SQL string
  assert.deepEqual(scopesOf(t, 'rows'), ['source.r', 'comment.line.number-sign.r']);
  assert.deepEqual(scopesOf(t, 'END', 0), ['source.r', 'string.quoted.double.r']);
  // R names are never SQL keywords
  rCode(t, 'data', 0);
  rCode(t, 'result', 1);
  // the closing END and the statement after the routine are SQL again
  assert.deepEqual(scopesOf(t, 'END', 1), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(t, 'SELECT'), ['keyword.other.dml.hanasql']);
  assert.ok(!scopesOf(t, 'data', 2).includes('source.r'), 'data after the routine');
});

test('hanasql: a one-line LANGUAGE R routine ends at its inline END; the statement after it is SQL', () => {
  const one = tokenize('source.hanasql', 'CREATE PROCEDURE p (IN t "T") LANGUAGE RLANG AS BEGIN r <- t; END;\nSELECT data FROM rows_t;');
  rCode(one, 'r');
  assert.deepEqual(scopesOf(one, 'END'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(one, 'SELECT'), ['keyword.other.dml.hanasql']);
  assert.ok(!scopesOf(one, 'data').includes('source.r'));
  // empty body on the line of BEGIN, and a SQL comment after END;
  const empty = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS BEGIN END;\nSELECT 1 FROM dummy;');
  assert.deepEqual(scopesOf(empty, 'END'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(empty, 'SELECT'), ['keyword.other.dml.hanasql']);
  const comment = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  y <- 2; END; -- done\nSELECT 1 FROM dummy;');
  assert.deepEqual(scopesOf(comment, 'END'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(comment, 'SELECT'), ['keyword.other.dml.hanasql']);
  // R's own `;` rule ties with the region end before `; END;`: the end wins, other `;` stay R
  const tie = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS BEGIN a <- 1; r <- t; END;\nSELECT 1 FROM dummy;');
  assert.deepEqual(scopesOf(tie, ';', 0), ['source.r', 'punctuation.terminator.semicolon.r']);
  assert.ok(!scopesOf(tie, ';', 1).includes('source.r'), 'the `;` before END is SQL');
  // a bracket that closes before `; END;`, and one that is still open: VS Code's R grammar keeps a bracket as a nested
  // region, so the region end is not tried inside it (a `;` there is not valid R, so the formatter does not track it)
  const closed = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  y <- c(1,\n  2); END;\nSELECT 1 FROM dummy;');
  assert.deepEqual(scopesOf(closed, 'SELECT'), ['keyword.other.dml.hanasql']);
  const open = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS\nBEGIN\n  y <- c(1,\n  2; END;\n  3)\nEND;');
  rCode(open, 'END', 0);
  assert.deepEqual(scopesOf(open, 'END', 1), ['keyword.control.flow.hanasql']);
  // Negative: more R code after `end;`, and `; END;` inside an R string, stay R
  const more = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE R AS BEGIN x <- end; y <- 1\n  s <- "a; END;"\nEND;');
  rCode(more, 'end');
  assert.deepEqual(scopesOf(more, 'END', 0), ['source.r', 'string.quoted.double.r']);
  assert.deepEqual(scopesOf(more, 'END', 1), ['keyword.control.flow.hanasql']);
});

test('hanasql: LANGUAGE R body: the closing END starts its line; R / SQLSCRIPT routines elsewhere are unchanged', () => {
  const r = tokenize('source.hanasql', 'PROCEDURE "P" (IN t "T") LANGUAGE R AS\nBEGIN\n  x <- c(start, end)\n  END -- done\nSELECT 1 FROM dummy;');
  assert.deepEqual(scopesOf(r, 'R'), ['support.constant.hanasql']);
  assert.deepEqual(scopesOf(r, 'end'), ['source.r'], 'END inside an R line does not close the body');
  assert.deepEqual(scopesOf(r, 'END'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(r, 'SELECT'), ['keyword.other.dml.hanasql']);
  // Negative: a SQLScript body is not R, and `r` as a name starts no R body
  const sql = tokenize('source.hanasql', 'CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN\n  SELECT r FROM t; -- # not R\nEND;');
  assert.ok(!sql.some((tok) => tok.scopes.includes('source.r')));
  assert.deepEqual(scopesOf(sql, 'SELECT'), ['keyword.other.dml.hanasql']);
});

test('hanasql: a number may end with its point', () => {
  const t = tokenize('source.hanasql', 'SELECT 1. + x, 2.E3, 3.5, .5 FROM t; DO BEGIN FOR i IN 7..9 DO x = y1.a; END FOR; END;');
  const numbers = t.filter((k) => k.scopes.some((x) => x.startsWith('constant.numeric')));
  assert.deepEqual(numbers.map((k) => k.text), ['1.', '2.E3', '3.5', '.5', '7', '9']);
});

test('hanasql: GraphScript declaration types, hook headers and BIGINT literals inside LANGUAGE GRAPH bodies', () => {
  const src = [
    'DO (OUT o_n BIGINT => ?) LANGUAGE GRAPH',
    'BEGIN',
    '  GRAPH g = GRAPH("NET", "ROADS") WITH TEMPORARY ATTRIBUTES (VERTEX INTEGER hops = 0);',
    '  VERTEX start(:g, 7); EDGE first = EDGE(:g, 3L);',
    '  MULTISET<VERTEX> near = VERTICES(:g); SEQUENCE<SEQUENCE<EDGE>> runs = {};',
    '  WEIGHTEDPATH<DOUBLE> best = SHORTEST_PATH(:g, :start, :start);',
    '  MAP<VERTEX, BIGINT> seen(:g, 64L); PRIORITYQUEUE<EDGE, DOUBLE> todo(:g);',
    '  TRAVERSE BFS :g FROM :start ON VISIT VERTEX (VERTEX cur, BIGINT lvl) { o_n = :lvl; } ON VISIT EDGE (EDGE hop) { };',
    'END;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  const TYPE = 'storage.type.hanasql';
  // declarations (`GRAPH g`, `VERTEX start(...)`) and type arguments (`<VERTEX>`, nested `<SEQUENCE<EDGE>>`)
  for (const [w, n] of [['GRAPH', 1], ['VERTEX', 0], ['VERTEX', 1], ['EDGE', 0], ['MULTISET', 0], ['VERTEX', 2], ['SEQUENCE', 0], ['SEQUENCE', 1], ['EDGE', 2], ['WEIGHTEDPATH', 0], ['MAP', 0], ['VERTEX', 3], ['PRIORITYQUEUE', 0], ['EDGE', 3]] as const) {
    assert.deepEqual(scopesOf(t, w, n), [TYPE], `${w} #${n}`);
  }
  // before `(` the words stay calls
  assert.deepEqual(scopesOf(t, 'GRAPH', 2), [GRAPHSCRIPT_FN], 'GRAPH( constructor');
  assert.deepEqual(scopesOf(t, 'EDGE', 1), [GRAPHSCRIPT_FN], 'EDGE( function');
  // hook headers: the element kind takes the VISIT scope, the parameter types are types
  assert.deepEqual(scopesOf(t, 'VERTEX', 4), ['keyword.control.sqlscript.hanasql'], 'ON VISIT VERTEX');
  assert.deepEqual(scopesOf(t, 'VERTEX', 5), [TYPE], 'hook parameter type');
  assert.deepEqual(scopesOf(t, 'EDGE', 4), ['keyword.control.sqlscript.hanasql'], 'ON VISIT EDGE');
  assert.deepEqual(scopesOf(t, 'EDGE', 5), [TYPE], 'hook parameter type');
  for (const lit of ['3L', '64L']) assert.deepEqual(scopesOf(t, lit), ['constant.numeric.hanasql'], lit);
  // ON EXIT VERTEX keeps EXIT as control flow
  const exit = tokenize('source.hanasql', 'DO LANGUAGE GRAPH BEGIN TRAVERSE DFS :g FROM :s ON EXIT VERTEX (VERTEX v) { }; END');
  assert.deepEqual(scopesOf(exit, 'EXIT'), ['keyword.control.flow.hanasql']);
  assert.deepEqual(scopesOf(exit, 'VERTEX', 0), ['keyword.control.sqlscript.hanasql']);
});

test('hanasql: GraphScript type names keep their SQL scopes outside graph bodies', () => {
  const src = [
    'CREATE SEQUENCE seq_orders START WITH 1;',
    'CREATE GRAPH WORKSPACE g EDGE TABLE e SOURCE a TARGET b KEY k VERTEX TABLE v KEY id;',
    'SELECT map, multiset, weightedpath, priorityqueue FROM t WHERE map > 1;',
    'CREATE PROCEDURE q LANGUAGE SQLSCRIPT AS BEGIN SELECT vertex, edge FROM t; x = 10; END;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  assert.deepEqual(scopesOf(t, 'SEQUENCE'), ['keyword.control.ddl.hanasql']);
  assert.ok(scopesOf(t, 'VERTEX').includes(CLAUSE), 'graph workspace VERTEX TABLE');
  for (const w of ['map', 'multiset', 'weightedpath', 'priorityqueue', 'vertex', 'edge']) assert.deepEqual(scopesOf(t, w), [], w);
  // no L suffix in plain SQL: `10L` is not a literal there
  assert.deepEqual(scopesOf(tokenize('source.hanasql', 'SELECT 10L FROM DUMMY;'), '10L'), []);
});

test('hanasql: anonymization view clauses scope their context words', () => {
  keywordIn(
    'source.hanasql',
    "CREATE VIEW v AS SELECT a FROM t WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' COLUMN a PARAMETERS '{}');",
    ['WITH ANONYMIZATION', 'ALGORITHM']
  );
  keywordIn('source.hanasql', 'REFRESH VIEW v ANONYMIZATION;', ['ANONYMIZATION']);
  keywordIn('source.hanasql', 'REFRESH VIEW v ANONYMIZATION', ['ANONYMIZATION']);
  // columns named after the clause words stay identifiers
  bareIn('source.hanasql', 'SELECT algorithm, anonymization FROM settings WHERE algorithm = anonymization;', ['algorithm', 'anonymization']);
});

test('hanasql: prepositions TO, AT and OF are keywords everywhere', () => {
  const t = tokenize('source.hanasql', 'GRANT SELECT ON t TO u; RENAME TABLE a TO b; SELECT * FROM c FOR UPDATE OF c.x;');
  for (const [w, n] of [['TO', 0], ['TO', 1], ['OF', 0]] as const) {
    assert.ok(scopesOf(t, w, n).includes('keyword.other.preposition.hanasql'), `${w} #${n}`);
  }
});

test('hanasql: hierarchy clause words are keywords only inside HIERARCHY*() calls', () => {
  const src = [
    'SELECT node_id FROM HIERARCHY_DESCENDANTS (',
    '  SOURCE HIERARCHY (SOURCE (SELECT node_id, parent_id FROM t WHERE x IN (1, 2)) SIBLING',
    '    ORDER BY ord ORPHAN ROOT CYCLE BREAKUP DEPTH 3 CACHE FORCE)',
    "  START WHERE node_id = 'R' DISTANCE FROM 1 TO 2",
    ') WHERE depth = 1 AND source = 2;',
  ].join('\n');
  const t = tokenize('source.hanasql', src);
  const inside = [['SOURCE', 0], ['SOURCE', 1], ['SIBLING', 0], ['ORPHAN', 0], ['ROOT', 0], ['CYCLE', 0], ['BREAKUP', 0], ['DEPTH', 0], ['CACHE', 0], ['FORCE', 0], ['DISTANCE', 0]] as const;
  for (const [w, n] of inside) assert.ok(scopesOf(t, w, n).includes(CLAUSE), `${w} #${n}: ${scopesOf(t, w, n).join(' ')}`);
  check(t, 'HIERARCHY_DESCENDANTS', 'support.function.hanasql');
  check(t, 'HIERARCHY', 'support.function.hanasql');
  // the region ends at the call's own `)`: the nested `IN (1, 2)` and the inner call do not close it early
  assert.deepEqual(scopesOf(t, 'depth'), [], 'depth after the call is a column');
  assert.deepEqual(scopesOf(t, 'source'), [], 'source after the call is a column');
  keywordIn('source.hanasql', 'SELECT * FROM HIERARCHY_LEVELED (SOURCE t LEVELS (l1, l2) ORDER BY l1 NULLS LAST RETAIN NULLS);', [
    'LEVELS', 'NULLS LAST', 'RETAIN NULLS',
  ]);
  keywordIn('source.hanasql', 'SELECT * FROM HIERARCHY_DESCENDANTS_AGGREGATE (SOURCE h MEASURES (SUM(v) AS s) WITH SUBTOTAL);', ['MEASURES']);
});

test('hanasql: every hierarchy clause and option word of the nine HIERARCHY* functions is scoped inside the call', () => {
  const calls: Array<[string, string[]]> = [
    [
      "HIERARCHY (SOURCE t START WHERE p IS NULL SIBLING ORDER BY n DEPTH 3 MULTIPARENT LEAVES ORPHAN ADOPT CYCLE ERROR CACHE FORCE LOAD BULK)",
      ['SOURCE', 'START', 'SIBLING', 'DEPTH', 'MULTIPARENT', 'LEAVES', 'ORPHAN', 'ADOPT', 'CYCLE', 'ERROR', 'CACHE', 'FORCE', 'LOAD', 'BULK'],
    ],
    ['HIERARCHY_SPANTREE (SOURCE t SIBLING ORDER BY n NO CACHE LOAD INCREMENTAL)', ['SOURCE', 'SIBLING', 'NO', 'CACHE', 'LOAD', 'INCREMENTAL']],
    [
      'HIERARCHY_TEMPORAL (SOURCE t SIBLING ORDER BY n VALID FROM :a EXCLUDED UNTIL :b EXCLUDED ORPHAN IGNORE CYCLE BREAKUP)',
      ['VALID', 'EXCLUDED', 'UNTIL', 'ORPHAN', 'IGNORE', 'BREAKUP'],
    ],
    ["HIERARCHY_LEVELED (SOURCE t LEVELS (a, b) SIBLING ORDER BY a RETAIN NULLS 'all')", ['LEVELS', 'RETAIN', 'NULLS']],
    ['HIERARCHY_DESCENDANTS (SOURCE h START WHERE n = 1 DISTANCE FROM 1 TO 2)', ['SOURCE', 'START', 'DISTANCE']],
    ['HIERARCHY_ANCESTORS (SOURCE h START (SELECT 1 AS start_rank FROM DUMMY) DISTANCE 2)', ['SOURCE', 'START', 'DISTANCE']],
    ["HIERARCHY_SIBLINGS (SOURCE h START WHERE n = 'A')", ['SOURCE', 'START']],
    [
      "HIERARCHY_DESCENDANTS_AGGREGATE (SOURCE h JOIN f ON f.n = h.n MEASURES (SUM(f.v) AS s) WITH SUBTOTAL 'x' WITH BALANCE WITH NOT MATCHED WITH TOTAL)",
      ['SOURCE', 'MEASURES', 'SUBTOTAL', 'BALANCE', 'MATCHED', 'TOTAL'],
    ],
    ['HIERARCHY_ANCESTORS_AGGREGATE (SOURCE h START WHERE n = 1 MEASURES (MAX(v) AS m) WHERE hierarchy_level > 1)', ['SOURCE', 'START', 'MEASURES']],
  ];
  for (const [call, words] of calls) keywordIn('source.hanasql', `SELECT * FROM ${call};`, words);
  // negative: the same words as plain columns outside a hierarchy call
  bareIn('source.hanasql', 'SELECT source, depth, leaves, adopt, breakup, bulk, levels, excluded, measures, subtotal, balance FROM t WHERE cache = 1;', [
    'source', 'depth', 'leaves', 'adopt', 'breakup', 'bulk', 'levels', 'excluded', 'measures', 'subtotal', 'balance', 'cache',
  ]);
});

test('hanasql: word operators use a keyword scope that default themes colour', () => {
  const t = tokenize('source.hanasql', "SELECT a FROM t WHERE b = 1 AND c IN (1) OR NOT EXISTS (SELECT 1 FROM DUMMY) AND d LIKE 'x' AND e IS NULL;");
  for (const w of ['AND', 'OR', 'NOT', 'IN', 'EXISTS', 'LIKE', 'IS']) {
    assert.deepEqual(scopesOf(t, w), ['keyword.other.logical.hanasql'], w);
  }
});

test('hdbview / hdbsequence: embedded SQL keeps comments, clauses and hierarchy keywords with \\" escapes', () => {
  const view = [
    'schema = "MYSCHEMA";',
    'query = "',
    '  SELECT node_id FROM HIERARCHY ( -- generator',
    '    SOURCE \\"MYSCHEMA\\".\\"MY_TABLE\\"',
    '    START WHERE parent_id IS NULL',
    '    SIBLING',
    '    ORDER BY \\"ORD\\" /* order */',
    '    ORPHAN ROOT',
    '    CYCLE BREAKUP',
    '  ) WHERE \\"MULTI',
    'LINE\\" = 1\\nAND source = 2',
    '";',
    'public = false;',
  ].join('\n');
  const t = tokenize('source.hdbview', view);
  for (const w of ['SOURCE', 'START', 'SIBLING', 'ORPHAN', 'ROOT', 'CYCLE', 'BREAKUP']) {
    assert.ok(scopesOf(t, w).includes(CLAUSE), `${w}: ${scopesOf(t, w).join(' ')}`);
  }
  check(t, '-- generator', 'comment.line.double-dash.hanasql');
  check(t, ' order ', 'comment.block.hanasql');
  check(t, 'MY_TABLE', 'variable.other.quoted-identifier.hanasql');
  check(t, 'LINE', 'variable.other.quoted-identifier.hanasql'); // an escaped identifier spanning two lines
  check(t, '\\n', 'constant.character.escape.hdbview');
  check(t, 'AND', 'keyword.other.logical.hanasql'); // right after the `\n` escape
  assert.deepEqual(scopesOf(t, 'source'), [], 'source outside the hierarchy call');
  check(t, 'public', 'property-name.hdbview'); // the string closed where it should

  // `--` ends at the closing quote, `/*` does not run past it
  const comments = tokenize('source.hdbview', 'query = "SELECT a FROM t -- note";\npublic = false;\nquery = "SELECT /* x";\nschema = "S";');
  check(comments, '-- note', 'comment.line.double-dash.hanasql');
  check(comments, 'public', 'property-name.hdbview');
  check(comments, 'schema', 'property-name.hdbview');

  const seq = tokenize(
    'source.hdbsequence',
    'schema = "S";\nreset_by = "SELECT MAX(\\"ID\\") + 1 FROM \\"S\\".\\"T\\"\\nWHERE a IS NOT NULL -- max\n";\nstart_with = 1;'
  );
  check(seq, 'SELECT', 'keyword.other.dml.hanasql');
  check(seq, 'WHERE', 'keyword.other.dml.hanasql'); // right after the `\n` escape
  check(seq, 'ID', 'variable.other.quoted-identifier.hanasql');
  check(seq, '-- max', 'comment.line.double-dash.hanasql');
  check(seq, 'start_with', 'property-name.hdbsequence');

  // negative: an unclosed HIERARCHY( stops at the closing quote instead of swallowing the next keys
  const open = tokenize('source.hdbview', 'query = "SELECT * FROM HIERARCHY (SOURCE t";\npublic = false;');
  check(open, 'public', 'property-name.hdbview');
});

if (process.env.DUMP && process.env.FILE) {
  const dumpScope = process.env.DUMP;
  const dumpFile = process.env.FILE;
  test('dump', () => console.log(dump(tokenize(dumpScope, sample(dumpFile)))));
}

test('hanasql: IF NOT EXISTS of a data lake Relational Engine CREATE statement is a clause phrase', () => {
  const t = tokenize('source.hanasql', 'CREATE COLUMN TABLE IF NOT EXISTS s.t_archive (a INT);');
  assert.deepEqual(scopesOf(t, 'IF NOT EXISTS'), [CLAUSE]);
  assert.deepEqual(scopesOf(t, 's.t_archive'), ['entity.name.type.hanasql']);
  // the SQLScript condition keeps its control-flow and logical scopes
  const c = tokenize('source.hanasql', 'DO BEGIN IF NOT EXISTS (SELECT 1 FROM DUMMY) THEN SELECT 1 FROM DUMMY; END IF; END;');
  assert.deepEqual(scopesOf(c, 'IF'), ['keyword.control.flow.hanasql']);
});

// ---------------------------------------------------------------------------
// Object references (sql-sqlscript.md §3.4.4)
// ---------------------------------------------------------------------------

test('hanasql: relations after FROM, JOIN, INTO, UPDATE, TRUNCATE TABLE, USING, REFERENCES and LIKE', () => {
  const cases: Array<[string, string[]]> = [
    ['SELECT o.id FROM orders AS o;', ['orders']],
    ['SELECT * FROM sales.orders o JOIN sales.customers c ON c.id = o.cid;', ['sales.orders', 'sales.customers']],
    ['SELECT * FROM "SALES"."acme.sales::orders" AS o;', ['"SALES"."acme.sales::orders"']],
    ['SELECT * FROM acme.sales::orders;', ['acme.sales::orders']],
    ['SELECT * FROM PUBLIC.DUMMY;', ['PUBLIC.DUMMY']],
    // every JOIN form, a FROM list on the same line, a relation after a subquery in the list
    ['SELECT * FROM a LEFT OUTER JOIN b ON a.x = b.x INNER JOIN "B2" ON 1 = 1 CROSS JOIN c, d x, "E" WHERE 1 = 1;', ['a', 'b', '"B2"', 'c', 'd', '"E"']],
    ['SELECT * FROM (SELECT * FROM inner_t) s, outer_t WHERE 1 = 1;', ['inner_t', 'outer_t']],
    ['SELECT * FROM m1 MANY TO ONE JOIN m2 ON m1.a = m2.a;', ['m2']],
    ['SELECT * FROM #temp_orders;', ['#temp_orders']],
    ['INSERT INTO s.t (a, b) VALUES (1, 2);', ['s.t']],
    ['INSERT INTO "app::orders" SELECT * FROM "app::staging";', ['"app::orders"', '"app::staging"']],
    ['UPSERT s.t VALUES (1) WITH PRIMARY KEY;', ['s.t']],
    ['REPLACE "T" VALUES (1);', ['"T"']],
    ['DO BEGIN REPLACE t1 VALUES (1); END;', ['t1']],
    ['MERGE INTO s.target AS t USING "S"."source" s ON t.id = s.id WHEN MATCHED THEN UPDATE SET t.a = s.a;', ['s.target', '"S"."source"']],
    ['MERGE INTO tgt USING src ON tgt.id = src.id WHEN NOT MATCHED THEN INSERT VALUES (src.id);', ['tgt', 'src']],
    ['UPDATE "S"."T" SET a = 1;', ['"S"."T"']],
    ['UPDATE s.t AS x SET a = 1;', ['s.t']],
    ['DELETE FROM s.t WHERE a = 1;', ['s.t']],
    ['DELETE HISTORY FROM s.t;', ['s.t']],
    ['TRUNCATE TABLE s.t;', ['s.t']],
    ['CREATE COLUMN TABLE c (id INT, pid INT REFERENCES s.p (id) ON DELETE CASCADE);', ['s.p']],
    ['ALTER TABLE c ADD CONSTRAINT fk FOREIGN KEY (pid) REFERENCES "P"(id);', ['"P"']],
    ['CREATE COLUMN TABLE c2 LIKE s.c WITH DATA;', ['s.c']],
    ['CREATE ROW TABLE r LIKE "S"."C" ASYNCHRONOUS REPLICA;', ['"S"."C"']],
    ['COLUMN TABLE "app::copy" LIKE "app::orders"', ['"app::orders"']],
    // FROM ... JOIN inside the SOURCE of a hierarchy function
    ['SELECT * FROM HIERARCHY(SOURCE (SELECT id AS node_id, pid AS parent_id FROM s.h));', ['s.h']],
  ];
  for (const [src, names] of cases) relationIn(src, names);

  // the keywords keep their own scopes
  const t = tokenize('source.hanasql', 'MERGE INTO t USING s ON 1 = 1; TRUNCATE TABLE t; CREATE TABLE c LIKE t SYNCHRONOUS REPLICA (a);');
  for (const w of ['MERGE', 'INTO', 'USING']) assert.deepEqual(scopesOf(t, w), ['keyword.other.dml.hanasql'], w);
  assert.deepEqual(scopesOf(t, 'TRUNCATE'), ['keyword.other.dml.hanasql']);
  assert.deepEqual(scopesOf(t, 'TABLE'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(t, 'LIKE'), ['keyword.other.logical.hanasql']);
  assert.deepEqual(scopesOf(t, 'REPLICA'), [CLAUSE]);
  // a definition keeps its own scope
  assert.deepEqual(scopesOf(t, 'c'), ['entity.name.type.hanasql']);
  // JOIN inside a hierarchy function keeps its clause scope, its table is a relation
  const hj = tokenize('source.hanasql', 'SELECT * FROM HIERARCHY_DESCENDANTS_AGGREGATE(SOURCE h JOIN s.facts f ON f.node_id = h.node_id MEASURES (SUM(f.v) AS v));');
  assert.deepEqual(scopesOf(hj, 'JOIN'), [CLAUSE]);
  assert.deepEqual(scopesOf(hj, 's.facts'), [RELATION]);
});

test('hanasql: CALL targets and table functions are routine references', () => {
  const cases: Array<[string, string[]]> = [
    ['CALL app.book(1);', ['app.book']],
    ['CALL "app::book"(:x);', ['"app::book"']],
    ['CALL "S"."app.pkg::book" (in_id => 1);', ['"S"."app.pkg::book"']],
    ['CALL p;', ['p']],
    ['SELECT * FROM tf_open(:d) x, s.tf_closed(1) y JOIN "app::tf"(2) z ON 1 = 1;', ['tf_open', 's.tf_closed', '"app::tf"']],
  ];
  for (const [src, names] of cases) relationIn(src, names, ROUTINE);
  const t = tokenize('source.hanasql', 'CALL p;');
  assert.deepEqual(scopesOf(t, 'CALL'), ['keyword.control.flow.hanasql']);
});

test('hanasql: named table types after RETURNS, DECLARE and parameter modes', () => {
  const cases: Array<[string, string[]]> = [
    ['CREATE FUNCTION tf (IN d DATE) RETURNS tt_order LANGUAGE SQLSCRIPT AS BEGIN RETURN SELECT * FROM t; END;', ['tt_order']],
    ['CREATE FUNCTION tf2 () RETURNS "app::tt_order" AS BEGIN END;', ['"app::tt_order"']],
    ['CREATE FUNCTION tf3 ()\nRETURNS s.tt_order\nAS BEGIN END;', ['s.tt_order']],
    ['DO BEGIN DECLARE lt "app::tt_order"; END;', ['"app::tt_order"']],
    ['DO BEGIN DECLARE la, lb s.tt_lines; END;', ['s.tt_lines']],
    ['DO BEGIN DECLARE lc CONSTANT tt_conf = SELECT * FROM conf; END;', ['tt_conf', 'conf']],
    ['CREATE PROCEDURE p (IN it "app::tt_order", OUT et s.tt_lines, INOUT io tt_io) AS BEGIN END;', ['"app::tt_order"', 's.tt_lines', 'tt_io']],
    ['PROCEDURE "app::p" (\n  IN it tt_in,\n  OUT et tt_out\n) AS BEGIN END', ['tt_in', 'tt_out']],
    ['CREATE PROCEDURE p2 (IN it tt_orders SEARCH KEY (id)) AS BEGIN END;', ['tt_orders']],
  ];
  for (const [src, names] of cases) relationIn(src, names);
  // the variable and parameter names keep their scopes: unquoted names none, quoted names the quoted identifier scope
  bareIn('source.hanasql', 'DO BEGIN DECLARE lt tt_order; END;', ['lt']);
  bareIn('source.hanasql', 'CREATE PROCEDURE p (IN it tt_order) AS BEGIN END;', ['it']);
  const q = tokenize('source.hanasql', 'DO BEGIN DECLARE "lt" tt_order; END;');
  assert.deepEqual(scopesOf(q, '"lt"'), ['variable.other.quoted-identifier.hanasql']);
});

test('hanasql: names outside object positions keep their scopes', () => {
  // quoted columns and aliases, scalar types, table variables, subqueries
  const t = tokenize('source.hanasql', 'SELECT "Col" FROM t AS "o" WHERE "Col" = 1 ORDER BY "Col";');
  assert.deepEqual(scopesOf(t, '"Col"'), ['variable.other.quoted-identifier.hanasql']);
  assert.deepEqual(scopesOf(t, '"o"'), ['variable.other.quoted-identifier.hanasql']);
  bareIn('source.hanasql', 'SELECT o.id FROM orders AS o JOIN items i ON i.oid = o.id;', ['o', 'i']);
  const v = tokenize('source.hanasql', 'DO BEGIN lt2 = SELECT * FROM :lt; DECLARE lv INT; DECLARE lt3 TABLE (a INT); DECLARE m MAP(INT, INT); END;');
  assert.deepEqual(scopesOf(v, ':lt'), ['variable.other.readwrite.hanasql']);
  assert.deepEqual(scopesOf(v, 'INT'), ['storage.type.hanasql']);
  assert.deepEqual(scopesOf(v, 'TABLE'), ['keyword.other.ddl.hanasql']);
  bareIn('source.hanasql', 'DO BEGIN DECLARE m MAP(INT, INT); END;', ['m']);
  assert.ok(!scopesOf(v, 'MAP').includes(RELATION));
  // a subquery and LATERAL are no names
  const s = tokenize('source.hanasql', 'SELECT * FROM (SELECT 1 AS a FROM DUMMY) x, LATERAL (SELECT 2 FROM DUMMY) y;');
  assert.deepEqual(scopesOf(s, 'LATERAL'), ['keyword.other.dml.hanasql']);
  bareIn('source.hanasql', 'SELECT * FROM (SELECT 1 AS a FROM DUMMY) x;', ['x']);
  // built-in table functions keep their function scope, also qualified by SYS and with `(` on the next line
  const b = tokenize('source.hanasql', "SELECT * FROM SERIES_GENERATE_INTEGER(1, 0, 10) g, JSON_TABLE(j, '$' COLUMNS (a INT PATH '$.a')) jt;");
  assert.ok(!scopesOf(b, 'SERIES_GENERATE_INTEGER').includes(ROUTINE));
  assert.ok(scopesOf(b, 'SERIES_GENERATE_INTEGER')[0].startsWith('support.function'));
  assert.ok(scopesOf(b, 'JSON_TABLE')[0].startsWith('support.function'));
  const sys = tokenize('source.hanasql', "SELECT * FROM SYS.VALIDATE_USERGROUP_CONNECT_RESTRICTION('G', '1.2.3.4', CURRENT_TIMESTAMP, 'c');");
  assert.ok(scopesOf(sys, 'VALIDATE_USERGROUP_CONNECT_RESTRICTION')[0].startsWith('support.function'));
  const nl = tokenize('source.hanasql', 'SELECT * FROM SERIES_GENERATE_INTEGER\n(1, 0, 10);');
  assert.ok(!scopesOf(nl, 'SERIES_GENERATE_INTEGER').includes(RELATION));
  // built-in SQLScript procedures, views and types keep their scopes
  const call = tokenize('source.hanasql', "CALL SYS.SQLSCRIPT_RUN_TESTS_ON_ORIGINAL_DATA('{}', ?, ?, ?); SELECT * FROM SQLSCRIPT_ANALYZER_RULES;");
  assert.ok(!scopesOf(call, 'SQLSCRIPT_RUN_TESTS_ON_ORIGINAL_DATA').includes(ROUTINE));
  assert.ok(!scopesOf(call, 'SQLSCRIPT_ANALYZER_RULES').includes(RELATION));
  // a library member call keeps its scopes
  const lib = tokenize('source.hanasql', 'DO BEGIN USING app.lib AS lib; CALL lib:book(1); END;');
  assert.deepEqual(scopesOf(lib, 'book'), ['support.function.library-member.hanasql']);
  // a keyword and its name on different lines: the name stays unscoped
  bareIn('source.hanasql', 'SELECT *\nFROM\n  orders;', ['orders']);
});

test('hanasql: FROM before an operand and the other non-object positions', () => {
  // FROM inside a built-in call, REVOKE ... FROM a grantee, IS DISTINCT FROM, VALID FROM, IMPORT FROM
  bareIn('source.hanasql', 'SELECT EXTRACT(YEAR FROM d), TRIM(BOTH c FROM s), SUBSTR_REGEXPR(p IN s FROM pos) FROM t;', ['d', 's', 'pos']);
  bareIn('source.hanasql', 'SELECT * FROM HIERARCHY_DESCENDANTS(SOURCE h START WHERE id = 1 DISTANCE FROM lo TO hi);', ['lo']);
  bareIn('source.hanasql', 'REVOKE SELECT ON s.t FROM u1, u2;', ['u1', 'u2']);
  keywordIn('source.hanasql', 'REVOKE STRUCTURED PRIVILEGE sp FROM u; CREATE AUDIT POLICY a AUDITING SUCCESSFUL GRANT PRIVILEGE, REVOKE PRIVILEGE LEVEL INFO;', ['STRUCTURED PRIVILEGE', 'PRIVILEGE']);
  bareIn('source.hanasql', 'SELECT a IS DISTINCT FROM b FROM t;', ['b']);
  bareIn('source.hanasql', 'ALTER USER u VALID FROM NOW;', ['NOW']);
  keywordIn('source.hanasql', "IMPORT FROM CSV FILE '/x.csv' INTO t WITH THREADS 4;", ['CSV FILE']);
  // UPDATE and REPLACE that start no statement, JOIN of a column store maintenance clause
  const u = tokenize('source.hanasql', 'SELECT * FROM t FOR UPDATE NOWAIT; ALTER SYSTEM UPDATE ABSTRACT SQL PLAN SET x;');
  assert.deepEqual(scopesOf(u, 'NOWAIT'), ['keyword.other.ddl.hanasql']);
  assert.deepEqual(scopesOf(u, 'ABSTRACT SQL PLAN'), [CLAUSE]);
  bareIn('source.hanasql', 'CREATE COLUMN TABLE c (a INT, b INT REFERENCES p (a) ON UPDATE CASCADE);', ['a']);
  keywordIn('source.hanasql', "IMPORT s.\"*\" AS CSV FROM '/tmp' WITH REPLACE THREADS 10;", ['THREADS']);
  keywordIn('source.hanasql', "IMPORT s.t FROM '/tmp' WITH CREDENTIAL 'c' REPLACE THREADS 10;", ['THREADS']);
  keywordIn('source.hanasql', 'ALTER TABLE t CLEAR COLUMN JOIN DATA STATISTICS;', ['DATA STATISTICS']);
  bareIn('source.hanasql', "SELECT REPLACE(a, 'x', 'y') FROM t;", ['a']);
  // a scalar function names its return parameters, not a table type
  bareIn('source.hanasql', 'CREATE FUNCTION sf (a INT) RETURNS r INT, q NVARCHAR(10) AS BEGIN END;', ['r', 'q']);
  // a hint in a subquery of a FROM list keeps its scope
  const h = tokenize('source.hanasql', 'SELECT * FROM (SELECT MAX(c) FROM t GROUP BY c WITH HINT(NO_USE_OLAP_PLAN)) x;');
  assert.deepEqual(scopesOf(h, 'NO_USE_OLAP_PLAN'), ['support.constant.hint.hanasql']);
  // a GraphScript body names no SQL objects
  const g = tokenize('source.hanasql', 'CREATE PROCEDURE gp (OUT o BIGINT) LANGUAGE GRAPH READS SQL DATA AS BEGIN\n  GRAPH g = Graph("S", "W");\n  FOREACH e IN Edges(:g) { o = :o + 1L; }\nEND;');
  assert.ok(!scopesOf(g, 'Edges').includes(RELATION));
  assert.ok(!scopesOf(g, 'Edges').includes(ROUTINE));
});

test('hanasql: ALTER SYSTEM START | STOP DATABASE is one phrase, and TO of GRANT CREATE SCHEMA TO is no name', () => {
  for (const verb of ['START', 'STOP']) check(tokenize('source.hanasql', `ALTER SYSTEM ${verb} DATABASE d1;`), `ALTER SYSTEM ${verb} DATABASE`, 'keyword.other.statement.hanasql');
  const grant = tokenize('source.hanasql', 'GRANT CREATE SCHEMA TO u1;');
  check(grant, 'TO', 'keyword.other.preposition.hanasql');
  assert.ok(!has(grant, 'TO', 'entity.name.type.hanasql'));
  check(tokenize('source.hanasql', 'CREATE SCHEMA to_archive;'), 'to_archive', 'entity.name.type.hanasql');
  check(tokenize('source.hanasql', 'CREATE TABLE to (a INT);'), 'to', 'entity.name.type.hanasql');
});

test('procedure: the body of an XML .procedure is SQLScript, the rest is XML', () => {
  const sql = 'meta.embedded.block.hanasql';
  const t = tokenize('text.xml.hana.procedure', sample('COUNT_SHELVES.procedure'));
  check(t, 'BEGIN', 'keyword.control');
  check(t, 'COUNT', 'support.function');
  check(t, 'definition', 'entity.name.tag.xml');
  check(t, 'definition', 'meta.tag.xml');
  check(t, '<', 'keyword.operator');
  assert.ok(t.filter((x) => x.text === 'SELECT').every((x) => x.scopes.includes(sql)), 'SELECT is in the body');
  // the elements around the body stay XML
  for (const outside of ['UDE:Procedure', 'defaultSchema', 'parameters']) {
    assert.ok(t.some((x) => x.text.includes(outside)), outside);
    assert.ok(!t.some((x) => x.text.includes(outside) && x.scopes.includes(sql)), `${outside} is no SQL`);
  }

  const line = (body: string): TmToken[] => tokenize('text.xml.hana.procedure', `<a>\n<definition>${body}</definition>\n<schema id="S"/>\n</a>`);
  // text with entities
  check(line('BEGIN IF :n &lt; 5 THEN n = 1; END IF; END;'), '&lt;', 'constant.character.entity.xml');
  // a comment on the last line, a string and a block comment leave the end of the body alone
  for (const body of ['BEGIN END; -- done', '<![CDATA[BEGIN END; -- done]]>', '<![CDATA[-- one\nBEGIN END;]]>']) {
    const tokens = line(body);
    assert.ok(!tokens.some((x) => x.text.includes('schema') && x.scopes.includes(sql)), body);
  }
  const comment = line('<![CDATA[BEGIN END; -- done]]>').filter((x) => x.scopes.some((s) => s.startsWith('comment.')));
  assert.equal(comment.map((x) => x.text).join(''), '-- done');
  // an empty element opens no body
  assert.ok(!tokenize('text.xml.hana.procedure', '<definition/>\n<schema id="SELECT"/>').some((x) => x.scopes.includes(sql)));
});

test('json: keys of .hdbviewcache and .halmscenario', () => {
  const cache = tokenize('source.hdbviewcache', sample('stock_cache.hdbviewcache'));
  for (const key of ['"view"', '"projection_list"', '"is_template"']) check(cache, key, 'support.type.property-name.json.hdbviewcache');
  check(cache, 'false', 'constant.language.json.hdbviewcache');
  const scenario = tokenize('source.halmscenario', sample('shop_transport.halmscenario'));
  for (const key of ['"ID"', '"TEXTBUNDLE"', '"TEXT_ID"']) check(scenario, key, 'support.type.property-name.json.halmscenario');
});
