import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  extractSqlLocalVariables,
  getSqlCompletions,
  getSqlHover,
  getSqlSignatureHelp,
  SQL_INTELLISENSE_LANGUAGES,
  SQL_TEMPLATE_LANGUAGES,
} from '../src/sql/intellisense-core';
import { SQL_LANGUAGES } from '../src/formatter/dispatch';
import {
  getArtifactCompletions,
  getArtifactHover,
  isDesignTimeConfigOrKvMode,
} from '../src/sql/artifact-intellisense';

const ROOT = path.resolve(__dirname, '..', '..');

test('SQL IntelliSense: keywords, data types, functions, case adaptation, and Cloud CE_* deprecation', () => {
  const upperSel = getSqlCompletions('SEL', 3, { keywordCase: 'upper' });
  assert.ok(upperSel.some((c) => c.label === 'SELECT' && c.insertText === 'SELECT'));

  const lowerSel = getSqlCompletions('sel', 3, { keywordCase: 'lower' });
  assert.ok(lowerSel.some((c) => c.label === 'select' && c.insertText === 'select'));

  const lowerType = getSqlCompletions('x nva', 5, { dataTypeCase: 'lower' });
  assert.ok(lowerType.some((c) => c.label === 'nvarchar' && c.kind === 'type'));

  // Built-in functions insert call snippet unless '(' already follows
  const fnNoParen = getSqlCompletions('SELECT coal', 'SELECT coal'.length);
  const coalesceItem = fnNoParen.find((c) => c.label === 'COALESCE');
  assert.ok(coalesceItem);
  assert.equal(coalesceItem.insertText, 'COALESCE($1)');
  assert.equal(coalesceItem.isSnippet, true);

  const fnWithParen = getSqlCompletions('SELECT COAL()', 'SELECT COAL'.length);
  const coalesceExisting = fnWithParen.find((c) => c.label === 'COALESCE');
  assert.ok(coalesceExisting);
  assert.equal(coalesceExisting.insertText, 'COALESCE');

  // Vector & GraphScript functions are surfaced
  const vecItems = getSqlCompletions('SELECT L2D', 'SELECT L2D'.length);
  assert.ok(vecItems.some((c) => c.label === 'L2DISTANCE' && c.kind === 'function'));

  const graphItems = getSqlCompletions('RETURN SHORTEST_', 'RETURN SHORTEST_'.length);
  assert.ok(graphItems.some((c) => c.label === 'SHORTEST_PATH' && c.kind === 'function'));

  // CE_* are deprecated when SAP HANA Cloud is a target (sql-intellisense.md §11.4), and not offered for Cloud alone
  const ce = (targetPlatforms?: readonly ('xsc' | 'hdi' | 'cloud')[]) =>
    getSqlCompletions('lt = CE_PROJ', 'lt = CE_PROJ'.length, { targetPlatforms }).find((c) => c.label === 'CE_PROJECTION');
  assert.ok(ce()?.deprecated, 'every platform includes cloud');
  assert.ok(ce(['hdi', 'cloud'])?.deprecated);
  const onPrem = ce(['xsc', 'hdi']);
  assert.ok(onPrem && onPrem.deprecated === undefined);
  assert.equal(ce(['cloud']), undefined, 'CE_* are not documented for SAP HANA Cloud');
});

test('SQLScript IntelliSense: :: sysvars, USING SYS.SQLSCRIPT_*, alias:member, and :localVar', () => {
  // 1. :: system variables
  const sysvarAll = getSqlCompletions('lv_cnt = ::', 'lv_cnt = ::'.length);
  const sysvarNames = sysvarAll.map((c) => c.label);
  assert.ok(sysvarNames.includes('::ROWCOUNT'));
  assert.ok(sysvarNames.includes('::SQL_ERROR_CODE'));
  assert.ok(sysvarNames.includes('::SQL_ERROR_MESSAGE'));
  assert.ok(sysvarNames.includes('::CURRENT_LINE_NUMBER'));

  const sysvarFiltered = getSqlCompletions('lv_err = ::SQL_ERR', 'lv_err = ::SQL_ERR'.length);
  assert.ok(sysvarFiltered.some((c) => c.label === '::SQL_ERROR_CODE'));
  assert.ok(!sysvarFiltered.some((c) => c.label === '::ROWCOUNT'));

  // Must NOT trigger :: sysvars after repository package prefix (`pkg::`)
  assert.deepEqual(getSqlCompletions('SELECT * FROM my.pkg::', 'SELECT * FROM my.pkg::'.length), []);

  // 2. USING / SYS. built-in library names
  const usingItems = getSqlCompletions('USING ', 'USING '.length);
  assert.ok(usingItems.some((c) => c.label === 'SQLSCRIPT_STRING' && c.kind === 'module'));
  assert.ok(usingItems.some((c) => c.label === 'SQLSCRIPT_LOGGING' && c.kind === 'module'));

  const sysDotItems = getSqlCompletions('USING SYS.', 'USING SYS.'.length);
  assert.ok(sysDotItems.some((c) => c.label === 'SQLSCRIPT_TEST' && c.kind === 'module'));

  // 3. Library alias:member and constants (STR_LIB:, LOG_LIB:LEVEL_)
  const proc = [
    'PROCEDURE "PR_DEMO" (IN iv_id NVARCHAR(36), OUT et_out TABLE (A NVARCHAR(10)))',
    'LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS',
    'USING SYS.SQLSCRIPT_STRING AS STR_LIB;',
    'USING SYS.SQLSCRIPT_LOGGING AS LOG_LIB;',
    'BEGIN',
    '  DECLARE lv_total DECIMAL(15, 2) := 0;',
    '  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;',
    '  LOG_LIB:LOG(LOG_LIB:LEVEL_',
    '  STR_LIB:',
    '  SELECT * FROM T WHERE ID = :iv_',
    '  lv_x = :',
    'END',
  ].join('\n');

  const logConsts = getSqlCompletions(proc, proc.indexOf('LOG_LIB:LEVEL_') + 'LOG_LIB:LEVEL_'.length);
  const errConst = logConsts.find((c) => c.label === 'LEVEL_ERROR');
  assert.ok(errConst);
  assert.equal(errConst.kind, 'constant');
  assert.equal(errConst.insertText, 'LEVEL_ERROR');

  const strMembers = getSqlCompletions(proc, proc.indexOf('STR_LIB:') + 'STR_LIB:'.length);
  assert.ok(strMembers.some((c) => c.label === 'SPLIT' && c.kind === 'function'));
  assert.ok(strMembers.some((c) => c.label === 'FORMAT'));

  // 4. Local :param / DECLARE variable inference (ignoring DECLARE EXIT HANDLER)
  const locals = extractSqlLocalVariables(proc, proc.length);
  const localNames = locals.map((v) => v.name);
  assert.ok(localNames.includes('iv_id'));
  assert.ok(localNames.includes('et_out'));
  assert.ok(localNames.includes('lv_total'));
  assert.ok(!localNames.includes('EXIT'));
  assert.ok(!localNames.includes('HANDLER'));

  const ivCompletions = getSqlCompletions(proc, proc.indexOf(':iv_') + ':iv_'.length);
  assert.equal(ivCompletions.length, 1);
  assert.equal(ivCompletions[0].label, ':iv_id');
  assert.equal(ivCompletions[0].insertText, 'iv_id');

  const allLocalCompletions = getSqlCompletions(proc, proc.indexOf('lv_x = :') + 'lv_x = :'.length);
  assert.ok(allLocalCompletions.some((c) => c.label === ':lv_total'));
  assert.ok(allLocalCompletions.some((c) => c.label === ':et_out'));
});

test('SQL IntelliSense: hover and signature help', () => {
  const code = [
    'PROCEDURE "PR_CALC" (IN iv_rate DECIMAL(5, 2)) AS',
    'USING SYS.SQLSCRIPT_STRING AS STR_LIB;',
    'BEGIN',
    '  DECLARE lv_code INTEGER := ::SQL_ERROR_CODE;',
    '  lt = STR_LIB:SPLIT(:iv_rate, \',\');',
    '  lv_n = COALESCE(NULL, :iv_rate, 0);',
    'END',
  ].join('\n');

  const hoverSys = getSqlHover(code, code.indexOf('SQL_ERROR_CODE') + 3);
  assert.ok(hoverSys);
  assert.match(hoverSys.markdown, /::SQL_ERROR_CODE/);

  const hoverLib = getSqlHover(code, code.indexOf('SPLIT') + 2);
  assert.ok(hoverLib);
  assert.match(hoverLib.markdown, /SPLIT\(/);

  const hoverLocal = getSqlHover(code, code.indexOf(':iv_rate,') + 3);
  assert.ok(hoverLocal);
  assert.match(hoverLocal.markdown, /\(IN\) :iv_rate DECIMAL\(5, 2\)/);

  const sigLib = getSqlSignatureHelp(code, code.indexOf("',');") + 1);
  assert.ok(sigLib);
  assert.equal(sigLib.activeParameter, 1);
  assert.match(sigLib.signatures[0].label, /SPLIT\(/);

  const sigCoalesce = getSqlSignatureHelp(code, code.indexOf('0);') + 1);
  assert.ok(sigCoalesce);
  assert.equal(sigCoalesce.activeParameter, 2);
  assert.match(sigCoalesce.signatures[0].label, /COALESCE/);
});

test('SQL IntelliSense: hover for the HOLD of a cursor', () => {
  const code = 'DO BEGIN DECLARE CURSOR c WITHOUT HOLD FOR SELECT id FROM parcels; END;';
  assert.match(getSqlHover(code, code.indexOf('HOLD') + 1)?.markdown ?? '', /\{ WITH \| WITHOUT \} HOLD FOR/);
});

test('SQL IntelliSense: hover for TO_CHAR, RECORD_COUNT and IS_EMPTY', () => {
  const code = "DO BEGIN\n  n = RECORD_COUNT(:t);\n  IF IS_EMPTY(:t) THEN s = TO_CHAR(:g); END IF;\nEND;";
  // signatures as printed by the SQLScript Reference; the format argument of TO_CHAR is shown by one monitoring query
  const cases: ReadonlyArray<readonly [string, RegExp]> = [
    ['RECORD_COUNT', /RECORD_COUNT\(<table_name> \| <table_variable>\) -> BIGINT/],
    ['IS_EMPTY', /IS_EMPTY\(<table_name> \| <table_variable>\) -> BOOLEAN/],
    ['TO_CHAR', /TO_CHAR\(<value> \[, <format>\]\) -> string \(type not documented\)/],
  ];
  for (const [name, sig] of cases) {
    const hover = getSqlHover(code, code.indexOf(name) + 2);
    assert.ok(hover, `hover for ${name}`);
    assert.match(hover.markdown, sig);
  }
});

test('SQL IntelliSense: routine language card after LANGUAGE (sql-intellisense.md §2.8)', () => {
  const rProc = [
    'CREATE PROCEDURE demo.p_fit (IN it_in TABLE (x DOUBLE), OUT ot_out TABLE (y DOUBLE))',
    'LANGUAGE rlang AS',
    'BEGIN',
    '  ot_out <- data.frame(y = it_in$x * 2)',
    'END;',
  ].join('\n');
  const rlang = getSqlHover(rProc, rProc.indexOf('rlang') + 2);
  assert.ok(rlang, 'hover for RLANG');
  assert.match(rlang.markdown, /^```hanasql\nLANGUAGE RLANG\n```/);
  assert.match(rlang.markdown, /SAP HANA routine language \(`\[XSC\]` `\[XSA\]` `\[HDI\]`\)\./);
  assert.match(rlang.markdown, /SAP HANA Cloud has no R integration/);
  assert.equal(rlang.start, rProc.indexOf('rlang'));
  assert.equal(rlang.end, rProc.indexOf('rlang') + 'rlang'.length);
  assert.doesNotMatch(rlang.markdown, /Not documented/);
  const cloud = getSqlHover(rProc, rProc.indexOf('rlang') + 2, { targetPlatforms: ['cloud'] });
  assert.match(cloud?.markdown ?? '', /_Not documented for the target platforms_/);

  // Comments between LANGUAGE and the word; every card of §2.8.
  const cards: ReadonlyArray<readonly [string, RegExp]> = [
    ['PROCEDURE p LANGUAGE /* body */ R AS BEGIN END;', /LANGUAGE R\n[\s\S]*R body/],
    ['FUNCTION f () RETURNS INT LANGUAGE SQLSCRIPT AS BEGIN RETURN 1; END;', /LANGUAGE SQLSCRIPT\n[\s\S]*default/],
    ['PROCEDURE g () LANGUAGE --x\n GRAPH AS BEGIN END;', /LANGUAGE GRAPH\n[\s\S]*GraphScript body/],
    ['PROCEDURE a (IN t T) LANGUAGE AFLLANG AS BEGIN END;', /LANGUAGE AFLLANG\n[\s\S]*Application Function Library/],
  ];
  for (const [code, re] of cards) {
    const word = code.match(/\b(R|SQLSCRIPT|GRAPH|AFLLANG) AS\b/)![1];
    const hover = getSqlHover(code, code.lastIndexOf(`${word} AS`) + 1);
    assert.match(hover?.markdown ?? '', re, code);
  }

  // Negative: not after LANGUAGE, SQL keeps its keyword card, LANGUAGE itself is unchanged.
  const notLang = 'SELECT rlang FROM t;';
  assert.equal(getSqlHover(notLang, notLang.indexOf('rlang') + 1), null);
  const graphNoun = 'CREATE GRAPH WORKSPACE w EDGE TABLE e;';
  assert.doesNotMatch(getSqlHover(graphNoun, graphNoun.indexOf('GRAPH') + 1)?.markdown ?? '', /routine language/);
  const sqlLang = 'FUNCTION f () RETURNS INT LANGUAGE SQL AS BEGIN RETURN 1; END;';
  assert.doesNotMatch(getSqlHover(sqlLang, sqlLang.indexOf('SQL AS') + 1)?.markdown ?? '', /routine language/);
  assert.doesNotMatch(getSqlHover(rProc, rProc.indexOf('LANGUAGE') + 1)?.markdown ?? '', /routine language/);
});

test('SQL IntelliSense: negative check suppresses strings, comments, and unknown table alias dots', () => {
  assert.deepEqual(getSqlCompletions("SELECT '::ROW", "SELECT '::ROW".length), []);
  assert.deepEqual(getSqlCompletions('SELECT "pkg::', 'SELECT "pkg::'.length), []);
  assert.deepEqual(getSqlCompletions('-- SELECT :iv', '-- SELECT :iv'.length), []);
  assert.deepEqual(getSqlCompletions('/* COALESCE(', '/* COALESCE('.length), []);
  assert.deepEqual(getSqlCompletions('SELECT t.US', 'SELECT t.US'.length), []);

  assert.equal(getSqlHover('-- SELECT COALESCE', '-- SELECT COALES'.length), null);
  assert.equal(getSqlHover("SELECT 'SELECT'", "SELECT 'SEL".length), null);
  assert.equal(getSqlHover('SELECT t.USER FROM DUMMY', 'SELECT t.US'.length + 1), null);
  assert.equal(getSqlSignatureHelp('-- COALESCE(a', '-- COALESCE(a'.length), null);
});

test('Design-Time Config & Classic KV IntelliSense: .xsaccess, .hdiconfig, .hdbgrants, .hdbrole, and Classic KV', () => {
  // .xsaccess root & auth method & cors
  const xsRoot = '{\n  "exposed": true,\n  "prev';
  const xsRootItems = getArtifactCompletions('xsaccess', xsRoot, xsRoot.length);
  assert.ok(xsRootItems.some((i) => i.label === 'prevent_xsrf'));

  const xsAuth = '{\n  "authentication": {\n    "method": "';
  const xsAuthItems = getArtifactCompletions('xsaccess', xsAuth, xsAuth.length);
  assert.ok(xsAuthItems.some((i) => i.label === 'Form'));
  assert.ok(xsAuthItems.some((i) => i.label === 'SAML'));

  const xsHover = getArtifactHover('xsaccess', '{\n  "prevent_xsrf": true\n}', 8);
  assert.ok(xsHover);
  assert.match(xsHover.markdown, /CSRF/);

  // .hdiconfig plugin_name enums
  const hdiCfg = '{\n  "file_suffixes": {\n    "hdbtable": {\n      "plugin_name": "com.sap.hana.di.';
  const pluginItems = getArtifactCompletions('hdiconfig', hdiCfg, hdiCfg.length);
  assert.ok(pluginItems.some((i) => i.label === 'com.sap.hana.di.table'));
  assert.ok(pluginItems.some((i) => i.label === 'com.sap.hana.di.procedure'));

  // .hdbgrants privileges & deprecation hint for ALL PRIVILEGES
  const grants = '{\n  "svc": {\n    "application_user": {\n      "object_privileges": [{\n        "privileges": ["';
  const privItems = getArtifactCompletions('hdbgrants', grants, grants.length);
  assert.ok(privItems.some((i) => i.label === 'SELECT'));
  assert.ok(privItems.find((i) => i.label === 'ALL PRIVILEGES')?.deprecated);

  // .hdbrole JSON vs Classic DSL disambiguation
  assert.equal(isDesignTimeConfigOrKvMode('hdbrole', '{\n  "role": {}\n}'), true);
  assert.equal(isDesignTimeConfigOrKvMode('hdbrole', 'role my.ns::R {\n  catalog sql object "S"."T": SELECT;\n}'), false);
  const roleJson = '{\n  "role": {\n    "object_privileges": [{\n      "';
  assert.ok(getArtifactCompletions('hdbrole', roleJson, roleJson.length).some((i) => i.label === 'privileges'));
  assert.deepEqual(getArtifactCompletions('hdbrole', 'role my.ns::R { ', 16), []);

  // Classic KV vs HDI DDL for .hdbtable
  const kvTable = 'table.schemaName = "S";\ntable.tableType = ';
  assert.equal(isDesignTimeConfigOrKvMode('hdbtable', kvTable), true);
  assert.ok(getArtifactCompletions('hdbtable', kvTable, kvTable.length).some((i) => i.label === 'COLUMNSTORE'));

  const kvCol = 'table.columns = [\n  { name = "ID"; sqlType = ';
  assert.ok(getArtifactCompletions('hdbtable', kvCol, kvCol.length).some((i) => i.label === 'NVARCHAR'));

  const kvColHover = getArtifactHover('hdbtable', 'table.columns = [{ sqlType = NVARCHAR; }];', 22);
  assert.ok(kvColHover);
  assert.match(kvColHover.markdown, /sqlType/);

  const hdiTable = 'COLUMN TABLE "T" (\n  "ID" NVARCHAR(36)\n)';
  assert.equal(isDesignTimeConfigOrKvMode('hdbtable', hdiTable), false);

  // Classic .xshttpdest & comment/string suppression
  const dest = 'authType = ';
  const destAuth = getArtifactCompletions('xshttpdest', dest, dest.length).map((i) => i.label);
  assert.ok(destAuth.includes('AssertionTicket') && destAuth.includes('SamlAssertion'));
  assert.ok(!destAuth.includes('clientCertificate'), 'clientCertificate is not a documented authType');
  const destProxy = 'proxyType = ';
  assert.deepEqual(getArtifactCompletions('xshttpdest', destProxy, destProxy.length).map((i) => i.label).sort(), ['http', 'none', 'socks']);
  assert.deepEqual(getArtifactCompletions('xsaccess', '// "prevent_xsrf', '// "prevent_xsrf'.length), []);
  assert.deepEqual(getArtifactCompletions('hdbview', 'query = "SELECT *', 'query = "SELECT *'.length), []);
});

/** The card at the `|` of `code`, without the fences. */
const artifactCard = (language: string, code: string): string | null =>
  getArtifactHover(language, code.replace('|', ''), code.indexOf('|'))?.markdown.replace(/```\w*\n?/g, '') ?? null;

test('artifact hover: the place of a key decides which card it has', () => {
  const role = (item: string): string => `{ "role": { "name": "r", "object_privileges": [{ ${item} }] } }`;
  assert.match(artifactCard('hdbrole', role('"|name": "T"'))!, /Object name or synonym/);
  assert.match(artifactCard('hdbrole', '{ "role": { "|name": "r" } }')!, /Run-time role name/);
  assert.match(artifactCard('hdbrole', role('"name": "T", "privileges": ["INSERT", "|SELECT"]'))!, /^"SELECT"\n/);
  assert.match(artifactCard('xsaccess', '{ "headers": { "|enabled": true } }')!, /custom headers/);
  assert.match(artifactCard('xsaccess', '{ "cors": { "|enabled": true } }')!, /CORS/);
  assert.match(artifactCard('hdbgrants', '{ "svc": { "object_owner": { "|roles": ["R"] } } }')!, /@deprecated/);
  assert.doesNotMatch(artifactCard('hdbgrants', '{ "svc": { "object_owner": { "global_roles": [{ "|roles": ["R"] }] } } }')!, /@deprecated/);
  assert.match(artifactCard('hdiconfig', '{ "|plugin_version": "2.0.30.0" }')!, /build plug-ins/);
  assert.match(artifactCard('hdiconfig', '{ "file_suffixes": { "hdbtable": { "plugin_name": "x", "|plugin_version": "2.0.30.0" } } }')!, /this plug-in/);

  const table = 'table.columns = [ // the { columns\n  { |name = "A }"; unique = true; }\n];\ntable.indexes = [\n  { name = "I"; order = DSC; indexType = CPBTREE; }\n];';
  assert.match(artifactCard('hdbtable', table)!, /Name of the column/);
  const index = (text: string, marked: string): string => artifactCard('hdbtable', table.replace('|', '').replace(text, marked))!;
  assert.match(index('name = "I"', '|name = "I"'), /Name of the index/);
  assert.match(index('DSC', '|DSC'), /^DSC\n\n\n?Descending/);
  assert.match(index('CPBTREE', '|CPBTREE'), /^CPBTREE\n[^]*Compressed prefix/);
  assert.match(index('unique', '|unique'), /Whether every row/);
  assert.match(artifactCard('hdbtable', 'table.primaryKey = { |pkcolumns = ["A"]; indexType = B_TREE; };')!, /Columns of the primary key/);
  assert.match(artifactCard('hdbtable', 'table.|SchemaName = "S";')!, /^table\.SchemaName: string/);
  assert.match(artifactCard('hdbti', 'import = [{ |hdbtable = "a::T"; }];')!, /`\.hdbtable` file/);

  // no card: a value that is spelled like a key, a key of another place, a value of another key, text and comments
  for (const [language, code] of [
    ['hdbrole', '{ "role": { "name": "|roles" } }'],
    ['hdbrole', '{ "role": { "name": "|SELECT" } }'],
    ['xsaccess', '{ "|allowOrigin": ["*"] }'],
    ['hdiconfig', '{ "|plugin_name": "com.sap.hana.di.table" }'],
    ['hdbtable', 'table.columns = [{ |indexColumns = ["A"]; }];'],
    ['hdbtable', 'table.temporary = |ROWSTORE;'],
    ['hdbtable', 'table.description = "|name";'],
    ['hdbtable', '// |table.columns'],
    ['xshttpdest', 'host = |http;'],
  ]) assert.equal(artifactCard(language, code), null, code);
});

test('artifact hover: a sqlType shows what the type holds, with the limits of XS Classic', () => {
  const type = (name: string): string | null => artifactCard('hdbtable', `table.columns = [{ name = "A"; sqlType = |${name}; }];`);
  assert.match(type('NVARCHAR')!, /^NVARCHAR\n[^]*Unicode string[^]*\*\*Length:\*\* `1` to `5000`/);
  assert.match(type('INTEGER')!, /32-bit signed integer[^]*\*\*Range:\*\*/);
  assert.ok(type('SMALLDECIMAL'), 'also a type that completion does not offer');
  assert.equal(type('REAL_VECTOR'), null, 'no type of XS Classic');
  assert.equal(type('SELECT'), null);
  const code = 'table.columns = [{ sqlType = ';
  const items = getArtifactCompletions('hdbtable', code, code.length);
  assert.match(items.find((i) => i.label === 'INTEGER')!.documentation!, /32-bit signed integer/);
  assert.ok(items.every((i) => i.documentation && !/column SQL type/.test(i.documentation)));
  const top = getArtifactCompletions('hdbtable', 'table.', 6).map((i) => i.label);
  assert.ok(top.includes('table.description') && top.includes('table.public') && !top.includes('table.SchemaName'));
});

test('package.json snippets: all snippet files exist, parse as JSON, and contain valid scoped templates', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const snippetRefs = pkg.contributes?.snippets as Array<{ path: string }>;
  assert.ok(Array.isArray(snippetRefs) && snippetRefs.length >= 3);

  const seenPrefixes = new Set<string>();
  for (const ref of snippetRefs) {
    const abs = path.join(ROOT, ref.path);
    assert.ok(fs.existsSync(abs), `Missing snippet file: ${ref.path}`);
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8')) as Record<
      string,
      { scope?: string; prefix?: string; body?: string[]; description?: string }
    >;
    const entries = Object.entries(parsed);
    assert.ok(entries.length >= 3, `${ref.path} should define multiple snippets`);
    for (const [title, snip] of entries) {
      assert.ok(typeof snip.scope === 'string' && snip.scope.length > 0, `${title} missing scope`);
      assert.ok(typeof snip.prefix === 'string' && snip.prefix.length > 0, `${title} missing prefix`);
      assert.ok(!seenPrefixes.has(snip.prefix), `Duplicate snippet prefix: ${snip.prefix}`);
      seenPrefixes.add(snip.prefix);
      assert.ok(Array.isArray(snip.body) && snip.body.length > 0, `${title} missing body`);
    }
  }
});

test('artifact key completion matches the property-schema specs', () => {
  const labels = (lang: string, src: string): string[] => getArtifactCompletions(lang, src, src.length).map((i) => i.label);

  // .xsaccess (xsc-application-artifacts.md §3)
  const root = labels('xsaccess', '{\n  "');
  for (const k of ['exposed', 'authentication', 'mime_mapping', 'headers', 'enable_etags']) assert.ok(root.includes(k), k);
  for (const k of ['mime_types', 'max_request_runtime']) assert.ok(!root.includes(k), `${k} is not documented`);
  assert.deepEqual(labels('xsaccess', '{\n  "headers": {\n    "').sort(), ['customHeaders', 'enabled']);
  const cors = labels('xsaccess', '{\n  "cors": {\n    "');
  assert.ok(cors.includes('exposeHeaders') && !cors.includes('allowCredential'));
  assert.ok(!labels('xsaccess', '{\n  "authentication": {\n    "').includes('realm'));
  const methodSrc = '{\n  "authentication": {\n    "method": "';
  const method = getArtifactCompletions('xsaccess', methodSrc, methodSrc.length);
  assert.equal(method.find((i) => i.label === 'Form')?.deprecated, undefined);
  assert.ok(method.find((i) => i.label === 'Basic')?.deprecated, 'non-Form methods are configured in the XS Administration Tool');

  // .hdbgrants (hdi-grants-roles.md §2)
  const grantee = labels('hdbgrants', '{\n  "svc": {\n    "object_owner": {\n      "');
  for (const k of ['system_privileges', 'global_roles', 'schema_roles', 'global_object_privileges']) assert.ok(grantee.includes(k), k);
  const granteeSrc = '{\n  "svc": {\n    "object_owner": {\n      "';
  assert.ok(getArtifactCompletions('hdbgrants', granteeSrc, granteeSrc.length).find((i) => i.label === 'roles')?.deprecated);
  const item = labels('hdbgrants', '{\n  "svc": {\n    "object_owner": {\n      "object_privileges": [{\n        "');
  for (const k of ['schema', 'name', 'privileges', 'privileges_with_grant_option']) assert.ok(item.includes(k), k);
  for (const k of ['reference', 'names', 'include_filter']) assert.ok(!item.includes(k), `${k} is not an object_privileges key`);
  // @sap/hdi-deploy reads `reference` in schema_privileges only, and accepts `names` in global_roles
  const schemaItem = labels('hdbgrants', '{\n  "svc": {\n    "application_user": {\n      "schema_privileges": [{\n        "');
  assert.ok(schemaItem.includes('reference') && schemaItem.includes('schema'));
  assert.ok(!schemaItem.includes('include_filter') && !schemaItem.includes('names'));
  const roleSrc = '{\n  "svc": {\n    "object_owner": {\n      "global_roles": [{\n        "';
  const roleItem = getArtifactCompletions('hdbgrants', roleSrc, roleSrc.length);
  assert.ok(roleItem.find((i) => i.label === 'names')?.deprecated, 'names is offered as a superseded synonym of roles');
  assert.ok(!roleItem.some((i) => i.label === 'reference'));
  assert.ok(labels('hdbgrants', '{\n  "svc": {\n    "object_owner": {\n      "system_privileges": [{\n        "').includes('privileges_with_admin_option'));

  // .hdbrole (hdi-grants-roles.md §3)
  const body = labels('hdbrole', '{\n  "role": {\n    "');
  for (const k of ['name', 'global_roles', 'pattern_escape_character', 'schema_analytic_privileges']) assert.ok(body.includes(k), k);
  assert.ok(!body.includes('application_privileges'));
  const entry = labels('hdbrole', '{\n  "role": {\n    "object_privileges": [{\n      "');
  for (const k of ['name', 'type', 'pattern_mode']) assert.ok(entry.includes(k), k);
  assert.deepEqual(labels('hdbrole', '{\n  "role": {\n    "object_privileges": [{\n      "pattern_mode": "').sort(), ['exclude', 'include']);

  // .xshttpdest (xsc-application-artifacts.md §8)
  const dest = labels('xshttpdest', 'host = "h";\nport = 443;\n');
  for (const k of ['samlACS', 'proxyType', 'remoteSID', 'oAuthAppConfig', 'modifies']) assert.ok(dest.includes(k), k);
  assert.deepEqual(labels('xshttpdest', 'sslAuth = ').sort(), ['anonymous', 'client']);
});

// ---------------------------------------------------------------------------
// Variable hover on resolver occurrences (sql-intellisense.md §8.8)
// ---------------------------------------------------------------------------

/** Hover markdown at the `nth` `needle`, `delta` characters in. */
function hoverMd(text: string, needle: string, delta = 1, nth = 0): string | null {
  let at = -1;
  for (let n = 0; n <= nth; n++) at = text.indexOf(needle, at + 1);
  assert.ok(at >= 0, `'${needle}' not found`);
  return getSqlHover(text, at + delta)?.markdown ?? null;
}

const hoverProc = [
  'CREATE PROCEDURE demo.p_bill (IN iv_rate DECIMAL(5, 2) DEFAULT 0.19, OUT ot_res TABLE (v INT)) AS',
  'BEGIN',
  '  DECLARE lv_tax CONSTANT DECIMAL(5, 2) := 0.19;',
  '  DECLARE lv_n INT;',
  "  DECLARE \"Lv Note\" NVARCHAR(20) DEFAULT 'none';",
  '  DECLARE CURSOR c_big (cp_min INT) FOR SELECT id FROM orders WHERE id > :cp_min;',
  '  DECLARE e_dup CONDITION FOR SQL_ERROR_CODE 301;',
  '  lv_n = 42;',
  '  lt_res = SELECT id FROM orders;',
  '  CALL demo.p_load(:iv_rate, lt_out);',
  '  SELECT COUNT(*) INTO lv_n FROM orders WHERE id = lv_n;',
  '  FOR i IN 1 .. :lv_n DO',
  '    ot_res = SELECT :i AS v FROM :lt_res;',
  '  END FOR;',
  '  lv_n = :lv_tax * :iv_rate + :lv_n;',
  '  lv_n = :lv_n;',
  'END;',
].join('\n');

test('variable hover: CONSTANT, DEFAULT and := values, on references and declarations', () => {
  const tax = '```hanasql\n(DECLARE) :lv_tax CONSTANT DECIMAL(5, 2) := 0.19\n```';
  assert.equal(hoverMd(hoverProc, ':lv_tax *', 2), tax);
  assert.equal(hoverMd(hoverProc, 'lv_tax CONSTANT'), tax, 'the declaring name has the same card');
  const rate = '```hanasql\n(IN) :iv_rate DECIMAL(5, 2) DEFAULT 0.19\n```';
  assert.equal(hoverMd(hoverProc, ':iv_rate +', 2), rate);
  assert.equal(hoverMd(hoverProc, 'iv_rate DECIMAL'), rate);
  assert.match(hoverMd(hoverProc, 'ot_res TABLE')!, /^```hanasql\n\(OUT\) :ot_res TABLE \(v INT\)\n```$/);
  assert.match(hoverMd(hoverProc, '"Lv Note"')!, /\(DECLARE\) :"Lv Note" NVARCHAR\(20\) DEFAULT 'none'/);
});

test('variable hover: cursors, cursor parameters, conditions, loop and table variables', () => {
  assert.match(hoverMd(hoverProc, 'c_big')!, /^```hanasql\n\(CURSOR\) c_big \(cp_min INT\) FOR SELECT id FROM orders WHERE id > :cp_min\n```$/);
  assert.match(hoverMd(hoverProc, ':cp_min', 2)!, /\(CURSOR PARAMETER\) :cp_min INT/);
  assert.match(hoverMd(hoverProc, 'e_dup')!, /\(CONDITION\) e_dup FOR SQL_ERROR_CODE 301/);
  assert.match(hoverMd(hoverProc, ':i AS', 2)!, /\(FOR\) :i IN 1 \.\. :lv_n/);
  assert.match(hoverMd(hoverProc, 'lt_res =')!, /\(TABLE VARIABLE\) :lt_res = SELECT id FROM orders/);
  assert.match(hoverMd(hoverProc, ':lt_res;', 2)!, /\(TABLE VARIABLE\) :lt_res = SELECT id FROM orders/);
  const out = hoverMd(hoverProc, 'lt_out')!;
  assert.match(out, /^```hanasql\n\(TABLE VARIABLE\) :lt_out\n```\n\nBound by `CALL demo\.p_load\(:iv_rate, lt_out\)` at line 10\.$/);
  const fn = 'CREATE FUNCTION demo.f_x (IN iv INT) RETURNS rv_out INT AS BEGIN\n  rv_out = :iv;\nEND;';
  assert.match(hoverMd(fn, ':iv;', 2)!, /\(IN\) :iv INT/);
  assert.match(hoverMd(fn, 'rv_out =')!, /\(RETURNS\) :rv_out INT/);
  const anon = 'DO (IN iv_k INT => 5) BEGIN\n  SELECT :iv_k FROM DUMMY;\nEND;';
  assert.match(hoverMd(anon, ':iv_k', 2)!, /\(IN\) :iv_k INT => 5/);
});

test('variable hover: last write above, but not from the statement being read', () => {
  // A colonless assignment target: no earlier write than the declaration.
  assert.equal(hoverMd(hoverProc, 'lv_n = 42'), '```hanasql\n(DECLARE) :lv_n INT\n```');
  // A read in the WHERE of `SELECT ... INTO lv_n` still sees `lv_n = 42`, plus the ambiguity note.
  assert.equal(
    hoverMd(hoverProc, 'id = lv_n', 5),
    '```hanasql\n(DECLARE) :lv_n INT\n```\n\n' +
      'In a SQL statement a column named `lv_n` takes precedence. Write `:lv_n` to read the variable.\n\n' +
      'Last assignment above, line 8: `lv_n = 42`'
  );
  assert.match(hoverMd(hoverProc, ':lv_n DO', 2)!, /Last write above, line 11: `SELECT \.\.\. INTO`$/);
  // `lv_n = ... + :lv_n` reads the value from before its own assignment.
  assert.match(hoverMd(hoverProc, ':lv_n;', 2)!, /Last write above, line 11: `SELECT \.\.\. INTO`$/);
  assert.match(hoverMd(hoverProc, ':lv_n;', 2, 1)!, /Last assignment above, line 15: `lv_n = :lv_tax \* :iv_rate \+ :lv_n`$/);
  // A CONSTANT never shows a last write; a FOR loop linked to a variable is named as such.
  assert.ok(!/Last/.test(hoverMd(hoverProc, ':lv_tax *', 2)!));
  const linked = 'CREATE PROCEDURE p () AS BEGIN\n  DECLARE i INT = 0;\n  FOR i IN 1 .. 3 DO\n    SELECT 1 FROM DUMMY;\n  END FOR;\n  SELECT :i FROM DUMMY;\nEND;';
  assert.match(hoverMd(linked, ':i FROM', 2)!, /\(DECLARE\) :i INT = 0\n```\n\nLast write above, line 3: the `FOR` loop$/);
  const reduced = 'DO BEGIN\n  DECLARE lt_days TABLE (day DATE);\n  MAP_REDUCE(calls, split_calls(calls.day) GROUP BY day AS g, sum_calls(g.day, g, lt_days));\n  SELECT day FROM :lt_days;\nEND;';
  assert.match(hoverMd(reduced, ':lt_days', 2)!, /Last write above, line 3: an output of `MAP_REDUCE`$/);
});

test('variable hover: scopes, cut values, and what gets no variable card', () => {
  const nested = [
    'CREATE PROCEDURE p () AS',
    'BEGIN',
    '  DECLARE lv INT;',
    '  BEGIN',
    "    DECLARE lv NVARCHAR(10) = 'inner';",
    '    SELECT :lv FROM DUMMY;',
    '  END;',
    '  SELECT :lv FROM DUMMY;',
    `  DECLARE lv_long NVARCHAR(500) = '${'x'.repeat(120)}';`,
    "  EXEC 'SELECT :lv FROM DUMMY' USING :lv;",
    '  SELECT UPPER(lv) FROM DUMMY; -- lv in a comment',
    '  SELECT :lv_nope FROM DUMMY;',
    'END;',
    'SELECT :lv FROM DUMMY;',
  ].join('\n');
  assert.match(hoverMd(nested, ':lv FROM', 2, 0)!, /NVARCHAR\(10\) = 'inner'/);
  assert.match(hoverMd(nested, ':lv FROM', 2, 1)!, /^```hanasql\n\(DECLARE\) :lv INT\n```$/);
  const long = hoverMd(nested, 'lv_long')!;
  assert.match(long, /= 'x{60,}…\n/);
  assert.ok(long.split('\n')[1].length <= 140, 'the value is cut');
  // Negative: a string placeholder, a comment, a built-in function and code outside the body.
  assert.equal(hoverMd(nested, ':lv FROM', 2, 2), null, 'inside the EXEC string');
  assert.equal(hoverMd(nested, 'lv in a comment'), null);
  assert.match(hoverMd(nested, 'UPPER')!, /UPPER\(/, 'a built-in keeps its function card');
  assert.equal(hoverMd(nested, ':lv_nope', 2), null, 'inside a routine, an undeclared name has no card');
});

test('variable hover: :name falls back to the text before the cursor outside a readable body', () => {
  // No `BEGIN ... END` body the resolver can read: the old `extractSqlLocalVariables` card still answers.
  const bodiless = 'CREATE PROCEDURE p (IN iv_id INT) AS\n  SELECT * FROM t WHERE id = :iv_id;';
  assert.match(hoverMd(bodiless, ':iv_id', 2)!, /^```hanasql\n\(IN\) :iv_id INT\n```$/);
  // An unterminated body is still read by the resolver.
  const partial = 'CREATE PROCEDURE p (IN iv_id INT) AS\nBEGIN\n  SELECT * FROM t WHERE id = :iv_id';
  assert.match(hoverMd(partial, ':iv_id', 2)!, /\(IN\) :iv_id INT/);
});

// SQL bodies that are not formatted as SQL (sql-intellisense.md §1.1).
test('SQL IntelliSense languages: templates and migration tables get SQL IntelliSense but stay unformatted', () => {
  for (const id of ['proceduretemplate', 'hdbmigrationtable']) {
    assert.ok(SQL_INTELLISENSE_LANGUAGES.includes(id), `${id} gets SQL IntelliSense`);
    assert.ok(!SQL_LANGUAGES.includes(id), `${id} is not formatted as SQL`);
  }
  assert.deepEqual(SQL_TEMPLATE_LANGUAGES, ['proceduretemplate']);
  for (const id of [...SQL_LANGUAGES, 'sql']) assert.ok(SQL_INTELLISENSE_LANGUAGES.includes(id), id);
  assert.ok(!SQL_INTELLISENSE_LANGUAGES.includes('hdbcds'), 'CDS gets no SQL cards');
});

test('SQL IntelliSense in .proceduretemplate: keywords, functions, types and locals around <Name> placeholders', () => {
  const tpl = { templatePlaceholders: true };
  const code = [
    'PROCEDURE <Schema>.<Proc_Name> (OUT ot_rows TABLE (cnt INTEGER))',
    'LANGUAGE SQLSCRIPT READS SQL DATA AS',
    'BEGIN',
    '  DECLARE lv_hits INTEGER;',
    '  SELECT COUNT(*) INTO lv_hits FROM <Source_Table>;',
    '  ot_rows = SELECT <Key_Col> AS cnt FROM <Source_Table> WHERE UPPER(<Name_Col>) = :lv_hits;',
    'END;',
  ].join('\n');
  const hover = (word: string, nth = 0): string | undefined => {
    let at = -1;
    for (let i = 0; i <= nth; i++) at = code.indexOf(word, at + 1);
    return getSqlHover(code, at + 1, tpl)?.markdown;
  };
  assert.match(hover('SELECT')!, /SELECT/);
  assert.match(hover('COUNT')!, /COUNT\(/);
  assert.match(hover('UPPER')!, /UPPER\(/);
  assert.match(hover('INTEGER')!, /INTEGER/);
  assert.match(hover('lv_hits', 1)!, /lv_hits INTEGER/);

  const sigAt = code.indexOf('<Name_Col>') + 3;
  const sig = getSqlSignatureHelp(code, sigAt, tpl);
  assert.ok(sig, 'signature help inside a placeholder argument');
  assert.match(sig.signatures[0].label, /^UPPER\(/);

  const typed = 'BEGIN\n  SELECT * FROM t WHERE x = UPP';
  assert.ok(getSqlCompletions(typed, typed.length, tpl).some((c) => c.label === 'UPPER'));
  const spaced = 'BEGIN\n  SELECT * FROM t WHERE a < UPP';
  assert.ok(getSqlCompletions(spaced, spaced.length, tpl).some((c) => c.label === 'UPPER'), '`< ` is a comparison');
});

test('SQL IntelliSense in .proceduretemplate: placeholders get no keyword hover and no completion', () => {
  const tpl = { templatePlaceholders: true };
  const code = 'BEGIN\n  SELECT <Column> FROM <Schema>.<Table> WHERE id = <Value>;\nEND;';
  for (const name of ['Column', 'Schema', 'Table', 'Value']) {
    const at = code.indexOf(`<${name}>`);
    for (const offset of [at + 1, at + 3, at + 1 + name.length]) {
      assert.equal(getSqlHover(code, offset, tpl), null, `no hover on <${name}> at ${offset - at}`);
    }
  }
  // Without the template option the same words are SQL keywords: the guard is what hides them.
  assert.match(getSqlHover(code, code.indexOf('Table') + 1)!.markdown, /TABLE/);

  const typing = 'BEGIN\n  SELECT * FROM <Sel';
  assert.deepEqual(getSqlCompletions(typing, typing.length, tpl), []);
  assert.ok(getSqlCompletions(typing, typing.length).some((c) => c.label === 'SELECT'));
  // Inside a comment or a string a `<Name>` is plain text, handled as before.
  const commented = 'BEGIN\n  -- <Table>\nEND;';
  assert.equal(getSqlHover(commented, commented.indexOf('Table') + 1, tpl), null);
});

test('SQL IntelliSense in .hdbmigrationtable: SQL words in sections, nothing on == markers', () => {
  const code = [
    '== version = 3',
    'COLUMN TABLE ORDERS (ID INTEGER PRIMARY KEY, NOTE NVARCHAR(200), PLACED_AT TIMESTAMP)',
    '',
    '== migration = 3',
    'ALTER TABLE ORDERS ADD (PLACED_AT TIMESTAMP DEFAULT CURRENT_TIMESTAMP);',
  ].join('\n');
  for (const word of ['COLUMN', 'NVARCHAR', 'ALTER', 'CURRENT_TIMESTAMP']) {
    const hover = getSqlHover(code, code.indexOf(word) + 1);
    assert.ok(hover, `hover for ${word}`);
    assert.match(hover.markdown, new RegExp(word));
  }
  for (const marker of ['version', 'migration']) {
    assert.equal(getSqlHover(code, code.indexOf(marker) + 1), null, `no hover on == ${marker}`);
  }
  const typingMarker = 'COLUMN TABLE T (A INTEGER)\n\n== migr';
  assert.deepEqual(getSqlCompletions(typingMarker, typingMarker.length), []);
  const typingSql = '== version = 1\nCOLUMN TABLE T (A NVARC';
  assert.ok(getSqlCompletions(typingSql, typingSql.length).some((c) => c.label === 'NVARCHAR'));
});

test('SQL IntelliSense: hints have hover and completion inside a hint list only', () => {
  const at = (text: string, word: string, nth = 0): number => {
    let i = -1;
    for (let k = 0; k <= nth; k++) i = text.indexOf(word, i + 1);
    return i + 1;
  };
  const sql = "SELECT * FROM result_cache WITH HINT (RESULT_CACHE, RESULT_LAG('hana_sr', 30), ROUTE_BY(t1));";
  const lag = getSqlHover(sql, at(sql, 'RESULT_LAG'));
  assert.ok(lag, 'hover on RESULT_LAG');
  assert.match(lag.markdown, /RESULT_LAG\('<name>'\[, <seconds>\]\)/);
  assert.match(lag.markdown, /SAP HANA hint \(.*\) · Result Cache\./);
  assert.match(lag.markdown, /hana_sr/);
  assert.ok(getSqlHover(sql, at(sql, 'RESULT_CACHE')), 'hover on the hint RESULT_CACHE');
  // the system view and a hint argument are names: the view gets its own card (§7.4), not the hint's
  const view = getSqlHover(sql, at(sql, 'result_cache'))?.markdown ?? '';
  assert.match(view, /^```hanasql\nSYS\.RESULT_CACHE \(/);
  assert.doesNotMatch(view, /SAP HANA hint/);
  assert.equal(getSqlHover('SELECT hash_join FROM t;', 8), null);
  // a pragma that is also a hint keeps its hover everywhere
  const pragma = getSqlHover('DO BEGIN #[NO_INLINE] SELECT 1 FROM DUMMY; END;', 12);
  assert.ok(pragma);
  assert.match(pragma.markdown, /pragma and hint/);
  // deprecated hints say so
  const dep = 'SELECT * FROM t WITH HINT (OLAP_PARALLEL_AGGREGATION);';
  assert.match(getSqlHover(dep, at(dep, 'OLAP_PARALLEL'))!.markdown, /Deprecated\./);

  const typing = 'SELECT * FROM t WITH HINT (NO_INLINE, USE_H';
  const items = getSqlCompletions(typing, typing.length);
  assert.ok(items.some((c) => c.label === 'USE_HEX_PLAN'), 'hint completion');
  assert.ok(items.every((c) => c.label.toUpperCase().startsWith('USE_H')), 'only hints in a hint list');
  const general = getSqlCompletions('SELECT USE_H', 12);
  assert.ok(!general.some((c) => c.label === 'USE_HEX_PLAN'), 'no hints outside a hint list');
  const arg = 'SELECT * FROM t WITH HINT (ROUTE_BY(USE_H';
  assert.ok(!getSqlCompletions(arg, arg.length).some((c) => c.label === 'USE_HEX_PLAN'), 'no hints inside a hint argument');
});

test('SQL IntelliSense: TEXT_FILTER is a function, list clause words have keyword hover', () => {
  const sql = "SELECT TEXT_FILTER(a) FROM t GROUP BY GROUPING SETS TEXT_FILTER '*2' FILL UP ((a));";
  const fn = getSqlHover(sql, sql.indexOf('TEXT_FILTER') + 1);
  assert.ok(fn);
  assert.match(fn.markdown, /TEXT_FILTER\(<grouping_column>\)/);
  for (const word of ['SETS']) {
    const h = getSqlHover(sql, sql.indexOf(word) + 1);
    assert.ok(h, `hover on ${word}`);
    assert.match(h.markdown, /keyword/);
  }
  const view = "CREATE VIEW v AS SELECT * FROM t WITH ANNOTATIONS (SET 'k' = 'v');";
  assert.ok(getSqlHover(view, view.indexOf('ANNOTATIONS') + 1), 'hover on ANNOTATIONS');
});
