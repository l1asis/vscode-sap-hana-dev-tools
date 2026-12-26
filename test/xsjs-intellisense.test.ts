import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  getXsjsCompletions,
  getXsjsHover,
  getXsjsSignatureHelp,
} from '../src/xsjs/intellisense-core';

const ROOT = path.resolve(__dirname, '..', '..');

test('xsjs.d.ts exists and exposes core SAP HANA XS namespaces', () => {
  const dtsPath = path.join(ROOT, 'resources', 'xsjs.d.ts');
  assert.ok(fs.existsSync(dtsPath), 'resources/xsjs.d.ts should be generated');
  const dts = fs.readFileSync(dtsPath, 'utf8');
  assert.match(dts, /declare namespace \$/);
  assert.match(dts, /export namespace hdb/);
  assert.match(dts, /export class Connection/);
  assert.match(dts, /export namespace http/);
  assert.match(dts, /export type http = number/);
  assert.match(dts, /export type types = number/);
});

test('xsjs IntelliSense: namespace, local variable, constructor, and inheritance completions', () => {
  const rootCode = 'var c = $';
  const rootItems = getXsjsCompletions(rootCode, rootCode.length);
  assert.equal(rootItems[0]?.label, '$');

  const hdbCode = 'var c = $.hdb.';
  const hdbItems = getXsjsCompletions(hdbCode, hdbCode.length);
  const hdbNames = hdbItems.map((i) => i.label);
  assert.ok(hdbNames.includes('getConnection'));
  assert.ok(hdbNames.includes('Connection'));
  assert.ok(hdbNames.includes('ResultSet'));

  // Merged $.net.http namespace exposes both HTTP constants and Client/Request/readDestination
  const httpCode = '$.net.http.';
  const httpItems = getXsjsCompletions(httpCode, httpCode.length);
  const httpNames = httpItems.map((i) => i.label);
  assert.ok(httpNames.includes('GET'));
  assert.ok(httpNames.includes('POST'));
  assert.ok(httpNames.includes('Client'));
  assert.ok(httpNames.includes('readDestination'));

  // Local variable type inference: conn -> $.hdb.Connection
  const connCode = 'var conn = $.hdb.getConnection();\nconn.exe';
  const connItems = getXsjsCompletions(connCode, connCode.length);
  const connNames = connItems.map((i) => i.label);
  assert.ok(connNames.includes('executeQuery'));
  assert.ok(connNames.includes('executeUpdate'));

  // Constructor type inference: new $.net.Mail() -> Mail instance members
  const mailCode = 'var mail = new $.net.Mail();\nmail.';
  const mailItems = getXsjsCompletions(mailCode, mailCode.length);
  assert.ok(mailItems.some((i) => i.label === 'send' && i.kind === 'method'));
  assert.ok(mailItems.some((i) => i.label === 'to' && i.kind === 'property'));

  // Class static side exposes Part child and no instance-only send()
  const staticMail = '$.net.Mail.';
  const staticMailItems = getXsjsCompletions(staticMail, staticMail.length);
  assert.ok(staticMailItems.some((i) => i.label === 'Part'));
  assert.ok(!staticMailItems.some((i) => i.label === 'send'));

  // Inheritance: $.request resolves $.web.WebRequest -> WebEntityRequest properties/methods
  const reqCode = '$.request.';
  const reqItems = getXsjsCompletions(reqCode, reqCode.length);
  const reqNames = reqItems.map((i) => i.label);
  assert.ok(reqNames.includes('parameters'));
  assert.ok(reqNames.includes('body'));
  assert.ok(reqNames.includes('method'));

  // Deprecation metadata surfaced on fully deprecated symbols and in overload docs
  const sessionItems = getXsjsCompletions('$.session.', 10);
  const samlInfo = sessionItems.find((i) => i.label === 'samlUserInfo');
  assert.ok(samlInfo?.deprecated);

  const dbItems = getXsjsCompletions('$.db.', 5);
  const dbGetConn = dbItems.find((i) => i.label === 'getConnection');
  assert.match(dbGetConn?.documentation ?? '', /@deprecated/);
});

test('xsjs IntelliSense: negative check ignores strings and comments', () => {
  const inStr = 'var s = "$.hdb.";';
  assert.deepEqual(getXsjsCompletions(inStr, inStr.indexOf('".') + 1), []);

  const inComment = '// $.hdb.\nvar x = 1;';
  assert.deepEqual(getXsjsCompletions(inComment, '// $.hdb.'.length), []);

  const inBlockComment = '/* $.hdb.getConnection() */';
  assert.equal(getXsjsHover(inBlockComment, 12), null);
});

test('xsjs IntelliSense: hover documentation and signature help overloads', () => {
  const code = [
    'var conn = $.hdb.getConnection();',
    'var rs = conn.executeQuery("SELECT * FROM T WHERE ID = ?", 42);',
    'var client = new $.net.http.Client();',
    'client.request(req, "https://example.org", "http://proxy:8080");',
  ].join('\n');

  const hoverGetConn = getXsjsHover(code, code.indexOf('getConnection') + 3);
  assert.ok(hoverGetConn);
  assert.match(hoverGetConn.markdown, /getConnection/);
  assert.match(hoverGetConn.markdown, /\$\.hdb\.Connection/);

  const hoverLocalVar = getXsjsHover(code, code.indexOf('conn.executeQuery') + 2);
  assert.ok(hoverLocalVar);
  assert.match(hoverLocalVar.markdown, /var conn: \$\.hdb\.Connection/);

  // Signature help on second argument of conn.executeQuery
  const sigOffset = code.indexOf('42)') + 1;
  const sig = getXsjsSignatureHelp(code, sigOffset);
  assert.ok(sig);
  assert.equal(sig.activeParameter, 1);
  assert.match(sig.signatures[0].label, /executeQuery\(query: string/);

  // Signature help with overload matching on client.request(arg0, arg1, arg2)
  const reqOffset = code.indexOf('http://proxy') + 2;
  const reqSig = getXsjsSignatureHelp(code, reqOffset);
  assert.ok(reqSig);
  assert.equal(reqSig.activeParameter, 2);
  assert.ok(reqSig.signatures.length >= 2);
});

test('xsjs.d.ts declares jasmine, XSDS/procedures, testtools, globals, and $.import overloads', () => {
  const dtsPath = path.join(ROOT, 'resources', 'xsjs.d.ts');
  const dts = fs.readFileSync(dtsPath, 'utf8');
  assert.match(dts, /declare namespace jasmine/);
  assert.match(dts, /declare namespace sap/);
  assert.match(dts, /export namespace xsds/);
  assert.match(dts, /export class Entity/);
  assert.match(dts, /export class MockstarEnvironment/);
  assert.match(dts, /declare function describe\(/);
  assert.match(dts, /declare function expect\(/);
  assert.match(dts, /function _import\(packageName: "sap\.hana\.xs\.libs\.dbutils", libraryName: "xsds"\): typeof sap\.hana\.xs\.libs\.dbutils\.xsds;/);
});

test('xsjs IntelliSense: $.import string completions, XSDS Entity static/instance chaining, procedures, and XSUnit/Mockstar', () => {
  // 1. $.import string-literal completions (positive & negative inside comments/other strings)
  const pkgPrompt = 'var XSDS = $.import("sap.hana.';
  const pkgItems = getXsjsCompletions(pkgPrompt, pkgPrompt.length);
  const pkgNames = pkgItems.map((i) => i.label);
  assert.ok(pkgNames.includes('sap.hana.xs.libs.dbutils'));
  assert.ok(pkgNames.includes('sap.hana.testtools.mockstar'));
  assert.ok(pkgNames.includes('sap.hana.testtools.unit.util'));

  const libPrompt = 'var XSDS = $.import("sap.hana.xs.libs.dbutils", "';
  const libNames = getXsjsCompletions(libPrompt, libPrompt.length).map((i) => i.label);
  assert.deepEqual(libNames.sort(), ['procedures', 'xsds']);

  const commentedImport = '// $.import("sap.hana.';
  assert.deepEqual(getXsjsCompletions(commentedImport, commentedImport.length), []);
  const otherStr = 'var s = "foo $.import(\\"sap.';
  assert.deepEqual(getXsjsCompletions(otherStr, otherStr.length), []);

  // 2. XSDS $.import resolution -> Entity constructor ($importEntity) -> static vs instance methods & Query fluent chaining
  const xsdsCode = [
    'var XSDS = $.import("sap.hana.xs.libs.dbutils", "xsds");',
    'var Order = XSDS.$importEntity("app.data", "Order");',
    'var item = Order.$get({ ID: 1 });',
    'var q = Order.$query();',
  ].join('\n');

  const xsdsModItems = getXsjsCompletions(xsdsCode + '\nXSDS.', (xsdsCode + '\nXSDS.').length).map((i) => i.label);
  assert.ok(xsdsModItems.includes('$importEntity'));
  assert.ok(xsdsModItems.includes('Entity'));

  const staticOrderItems = getXsjsCompletions(xsdsCode + '\nOrder.$', (xsdsCode + '\nOrder.$').length).map((i) => i.label);
  assert.ok(staticOrderItems.includes('$find'));
  assert.ok(staticOrderItems.includes('$get'));
  assert.ok(staticOrderItems.includes('$query'));
  assert.ok(!staticOrderItems.includes('$save'), 'Entity constructor should not expose instance-only $save');

  const instanceItems = getXsjsCompletions(xsdsCode + '\nitem.$', (xsdsCode + '\nitem.$').length).map((i) => i.label);
  assert.ok(instanceItems.includes('$save'));
  assert.ok(instanceItems.includes('$discard'));
  assert.ok(instanceItems.includes('$clone'));

  const queryChain = xsdsCode + '\nOrder.$query().$where().';
  const queryItems = getXsjsCompletions(queryChain, queryChain.length).map((i) => i.label);
  assert.ok(queryItems.includes('$project'));
  assert.ok(queryItems.includes('$execute'));

  // 3. procedures & Test Tools (MockstarEnvironment, TableUtils)
  const testToolsCode = [
    'var XSProc = $.import("sap.hana.xs.libs.dbutils", "procedures");',
    'var mockstarEnv = $.import("sap.hana.testtools.mockstar", "mockstarEnvironment");',
    'var env = mockstarEnv.defineAndCreate({});',
    'var SqlExecutor = $.import("sap.hana.testtools.unit.util", "sqlExecutor").SqlExecutor;',
    'var sqlExec = new SqlExecutor(jasmine.hdbConnection);',
    'var TableUtils = $.import("sap.hana.testtools.unit.util", "tableUtils").TableUtils;',
    'var tu = new TableUtils(jasmine.dbConnection);',
  ].join('\n');

  const procNames = getXsjsCompletions(testToolsCode + '\nXSProc.', (testToolsCode + '\nXSProc.').length).map((i) => i.label);
  assert.ok(procNames.includes('procedure'));
  assert.ok(procNames.includes('allProcedures'));

  const envNames = getXsjsCompletions(testToolsCode + '\nenv.', (testToolsCode + '\nenv.').length).map((i) => i.label);
  assert.ok(envNames.includes('fillTestTable'));
  assert.ok(envNames.includes('clearAllTestTables'));
  assert.ok(envNames.includes('getTestModelName'));
  assert.ok(envNames.includes('onDataInserted'));

  const execNames = getXsjsCompletions(testToolsCode + '\nsqlExec.', (testToolsCode + '\nsqlExec.').length).map((i) => i.label);
  assert.ok(execNames.includes('execQuery'));
  assert.ok(execNames.includes('execSingle'));

  const tuNames = getXsjsCompletions(testToolsCode + '\ntu.', (testToolsCode + '\ntu.').length).map((i) => i.label);
  assert.ok(tuNames.includes('copyIntoUserSchema'));
  assert.ok(tuNames.includes('clearTableInUserSchema'));

  const newTuSig = getXsjsSignatureHelp(testToolsCode + '\nnew TableUtils(', (testToolsCode + '\nnew TableUtils(').length);
  assert.ok(newTuSig);
  assert.match(newTuSig.signatures[0].label, /new sap\.hana\.testtools\.unit\.util\.tableUtils\.TableUtils/);

  // 4. XSUnit BDD globals & jasmine namespace
  const bddCode = 'describe("suite", function() { expect(x).not.';
  const matcherNames = getXsjsCompletions(bddCode, bddCode.length).map((i) => i.label);
  assert.ok(matcherNames.includes('toEqualObject'));
  assert.ok(matcherNames.includes('toMatchData'));

  const topItems = getXsjsCompletions('des', 3).map((i) => i.label);
  assert.ok(topItems.includes('describe'));
  assert.ok(topItems.includes('describeDb'));

  const jasmineItems = getXsjsCompletions('jasmine.', 'jasmine.'.length).map((i) => i.label);
  assert.ok(jasmineItems.includes('dbConnection'));
  assert.ok(jasmineItems.includes('hdbConnection'));
  assert.ok(jasmineItems.includes('createSpyObj'));

  const descDbHover = getXsjsHover('describeDb("s", fn);', 4);
  assert.ok(descDbHover);
  assert.match(descDbHover.markdown, /@deprecated/);

  const expectSig = getXsjsSignatureHelp('expect(res)', 'expect(res'.length);
  assert.ok(expectSig);
  assert.match(expectSig.signatures[0].label, /expect\(actual: any\): jasmine\.Expectation/);
});

// ---------------------------------------------------------------------------
// Inherited overload deduplication and consolidated hover cards
// ---------------------------------------------------------------------------

function hoverAt(code: string, needle: string, delta = 2) {
  const idx = code.lastIndexOf(needle);
  assert.ok(idx >= 0, `needle ${needle} not found`);
  return getXsjsHover(code, idx + delta);
}

function countMatches(text: string, re: RegExp): number {
  return (text.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g')) ?? []).length;
}

test('xsjs: inherited setBody renders a single hover card', () => {
  const cases: Array<[string, string, RegExp]> = [
    ['$.response.setBody("x");', '$.web.WebResponse.setBody(', /Sets the body from/],
    ['$.request.setBody("x");', '$.web.WebRequest.setBody(', /Sets the body from/],
    [
      'var r = new $.net.http.Request($.net.http.GET, "/");\nr.setBody("x");',
      '$.net.http.Request.setBody(',
      /Sets the body from/,
    ],
  ];
  for (const [code, signature, desc] of cases) {
    const hover = hoverAt(code, 'setBody');
    assert.ok(hover, code);
    assert.ok(hover.markdown.includes(signature), `${code}: most-derived signature`);
    assert.equal(countMatches(hover.markdown, /setBody\(/), 1, `${code}: one signature`);
    assert.equal(countMatches(hover.markdown, desc), 1, `${code}: description once`);
    assert.ok(!hover.markdown.includes('---'), `${code}: no card separator`);
    assert.ok(hover.markdown.includes('- `body`'), `${code}: parameter list`);
  }
});

test('xsjs: inherited setBody yields one signature and no overload suffix', () => {
  const prefix = 'var r = new $.net.http.Request($.net.http.GET, "/");\n';
  for (const receiver of ['$.response', '$.request', 'r']) {
    const sigCode = `${prefix}${receiver}.setBody(`;
    const sig = getXsjsSignatureHelp(sigCode, sigCode.length);
    assert.ok(sig, receiver);
    assert.equal(sig.signatures.length, 1, `${receiver}: signature count`);

    const compCode = `${prefix}${receiver}.setB`;
    const setBody = getXsjsCompletions(compCode, compCode.length).filter((c) => c.label === 'setBody');
    assert.equal(setBody.length, 1, `${receiver}: one completion`);
    assert.doesNotMatch(setBody[0].detail ?? '', /overload/, `${receiver}: no overload suffix`);
  }
});

test('xsjs: genuine overloads stay distinct in completions and signature help', () => {
  const comp = getXsjsCompletions('$.imp', 5).find((c) => c.label === 'import');
  assert.ok(comp);
  assert.match(comp.detail ?? '', /\(\+1 overload\)/);

  const reqCode = 'var cl = new $.net.http.Client();\ncl.request(';
  const sig = getXsjsSignatureHelp(reqCode, reqCode.length);
  assert.ok(sig);
  assert.equal(sig.signatures.length, 3);
  const comp2 = getXsjsCompletions('var cl = new $.net.http.Client();\ncl.req', 40);
  assert.match(comp2.find((c) => c.label === 'request')?.detail ?? '', /\(\+2 overloads\)/);
});

test('xsjs: $.import overloads share one description and order by call-site arity', () => {
  const twoArg = hoverAt('var lib = $.import("a.b", "c");', 'import');
  assert.ok(twoArg);
  assert.equal(countMatches(twoArg.markdown, /Loads an .xsjslib library from the repository/), 1);
  assert.equal(countMatches(twoArg.markdown, /\$\.import\(/), 2, 'both overload signatures stacked');
  assert.ok(!twoArg.markdown.includes('---'));
  assert.match(twoArg.markdown, /```ts\n\$\.import\(package_: string, library: string\)/);
  assert.match(twoArg.markdown, /\*\*Parameters\*\*/);
  for (const p of ['package_', 'library', 'path']) {
    assert.equal(countMatches(twoArg.markdown, new RegExp('- `' + p + '`')), 1, `param ${p} once`);
  }

  const oneArg = hoverAt('$.import("a/b.xsjslib");', 'import');
  assert.ok(oneArg);
  assert.match(oneArg.markdown, /```ts\n\$\.import\(path: string\)/, 'one-arg call lists path overload first');
});

test('xsjs: partial deprecation and differing descriptions are attributed per overload', () => {
  const conn = hoverAt('var c = $.db.getConnection();', 'getConnection');
  assert.ok(conn);
  assert.equal(countMatches(conn.markdown, /Opens a database connection/), 1);
  assert.equal(countMatches(conn.markdown, /\*\*@deprecated\*\*/), 1);
  assert.match(conn.markdown, /\*\*@deprecated\*\* `\$\.db\.getConnection\(sqlcc, isolationLevel\)`/);

  const req = hoverAt('var cl = new $.net.http.Client();\ncl.request($.net.http.GET, "u");', 'request');
  assert.ok(req);
  assert.match(req.markdown, /- `\$\.net\.http\.Client\.request\(request, destination\)` — Sends a request to a destination/);
  assert.match(req.markdown, /- `\$\.net\.http\.Client\.request\(WebMethod, url, proxy\)` — Sends a request with the given HTTP method to a URL/);
  assert.equal(countMatches(req.markdown, /- `request` \(/), 1, 'shared param listed once');
});

test('xsjs: hover filters static vs. instance members like completions', () => {
  const xsdsCode = [
    'var XSDS = $.import("sap.hana.xs.libs.dbutils", "xsds");',
    'var Order = XSDS.$importEntity("app.data", "Order");',
    'var item = Order.$get({ ID: 1 });',
  ].join('\n');

  // Class reference: static members only
  assert.ok(hoverAt(xsdsCode + '\nOrder.$find();', '$find'), 'static $find on class');
  assert.equal(hoverAt(xsdsCode + '\nOrder.$save();', '$save'), null, 'instance $save hidden on class');

  // Instance: instance members only
  assert.ok(hoverAt(xsdsCode + '\nitem.$save();', '$save'), 'instance $save on instance');
  assert.equal(hoverAt(xsdsCode + '\nitem.$find();', '$find'), null, 'static $find hidden on instance');

  // Namespaces are not filtered
  assert.ok(hoverAt('$.db.getConnection();', 'getConnection'));
});

// ---------------------------------------------------------------------------
// Local bindings on hover (sql-intellisense.md §2.7)
// ---------------------------------------------------------------------------

function bindingHover(code: string, needle: string, nth = 0, delta = 1): string | null {
  let at = -1;
  for (let n = 0; n <= nth; n++) at = code.indexOf(needle, at + 1);
  assert.ok(at >= 0, `'${needle}' not found`);
  return getXsjsHover(code, at + delta)?.markdown ?? null;
}

test('xsjs hover: var / let / const keep their keyword, literal types and values', () => {
  const code = [
    'const RATE = 0.19;',
    'var count = 42;',
    "var label = 'HANA';",
    'let ok = true;',
    'var nothing = null;',
    'let ids = [1, 2, 3];',
    "let tags = ['a', 'b'];",
    "let mixed = [1, 'a'];",
    'var opts = { a: 1 };',
    'var big = {',
    '  a: 1',
    '};',
    'var fn = (a) => a + 1;',
    'var re = /ab+/g;',
    'var when = new Date();',
    'var total = RATE * count;',
    'let later;',
    `var longText = '${'y'.repeat(100)}';`,
    'var x = RATE + count + total;',
  ].join('\n');
  const card = (needle: string, nth = 1): string => bindingHover(code, needle, nth)!.split('\n')[1];
  assert.equal(card('RATE'), 'const RATE: number = 0.19', 'a const shows its value at every use');
  assert.equal(card('RATE', 0), 'const RATE: number = 0.19');
  assert.equal(card('count', 0), 'var count: number = 42', 'the declaring name shows its value');
  assert.equal(card('count'), 'var count: number', 'a var elsewhere does not');
  assert.equal(card('label', 0), "var label: string = 'HANA'");
  assert.equal(card('ok', 0), 'let ok: boolean = true');
  assert.equal(card('nothing', 0), 'var nothing: null = null');
  assert.equal(card('ids', 0), 'let ids: number[] = [1, 2, 3]');
  assert.equal(card('tags', 0), "let tags: string[] = ['a', 'b']");
  assert.equal(card('mixed', 0), "let mixed: any[] = [1, 'a']");
  assert.equal(card('opts', 0), 'var opts: object = { a: 1 }');
  assert.equal(card('big', 0), 'var big: object', 'a multi-line object shows no value');
  assert.equal(card('fn', 0), 'var fn: function');
  assert.equal(card('re', 0), 'var re: RegExp');
  assert.equal(card('when', 0), 'var when: Date');
  assert.equal(card('total', 0), 'var total: any');
  assert.equal(card('later', 0), 'let later: any');
  assert.match(card('longText', 0), /^var longText: string = 'y{70,}…$/);
});

test('xsjs hover: every name of a declaration, results of calls and sums of strings', () => {
  const code = [
    'var c = $.db.getConnection(),',
    "    first = 1, second = 'x',",
    '    third;',
    "let cmd = $.request.parameters.get('cmd'), rows = f(1, 2), last;",
    'var user = $.session.getUsername();',
    "var allowed = $.session.hasAppPrivilege('x');",
    "var sql = 'SELECT ' + cmd + ' FROM t';",
    "var long = 'SELECT ' +",
    "  'a FROM ' + cmd;",
    'var text = `a ${cmd}`;',
    "var number = 'a' + first - 1;",
    'var mixed = 1 + $.session.getUsername();',
    "var choice = cmd ? 'a' + 1 : 2;",
    'var before = first',
    "  , after = 'q';",
    "var list = [1, 2], re = /a,b/, obj = { a: 'x', b: 2 };",
    'for (var i = 0, n = 5; i < n; i++) { f(i); }',
  ].join('\n');
  const card = (needle: string): string => bindingHover(code, needle, 0)!.split('\n')[1];
  assert.equal(card('c ='), 'var c: $.db.Connection', 'a comma ends the value');
  assert.equal(card('first ='), 'var first: number = 1');
  assert.equal(card('second ='), "var second: string = 'x'");
  assert.equal(card('third;'), 'var third: any');
  assert.equal(card('cmd ='), 'let cmd: string');
  assert.equal(card('rows ='), 'let rows: any', 'a comma in brackets separates no names');
  assert.equal(card('last;'), 'let last: any');
  assert.equal(card('user ='), 'var user: string');
  assert.equal(card('allowed ='), 'var allowed: boolean');
  assert.equal(card('sql ='), 'var sql: string');
  assert.equal(card('long ='), 'var long: string');
  assert.equal(card('text ='), 'var text: string');
  assert.equal(card('after ='), "var after: string = 'q'");
  assert.equal(card('list ='), 'var list: number[] = [1, 2]');
  assert.equal(card('obj ='), "var obj: object = { a: 'x', b: 2 }");
  assert.equal(card('i ='), 'var i: number = 0');
  assert.equal(card('n ='), 'var n: number = 5');
  // no guess: another operator, a call that is only a part of the value
  for (const name of ['number =', 'mixed =', 'choice =', 'before =']) assert.match(card(name), /: any$/, name);
  // a later use of a sum over two lines has no one-line form to show
  assert.doesNotMatch(bindingHover(`${code}\nuse(long);`, 'long);')!, /Last assignment/);
  // the methods of a connection that is not the last name of its declaration
  assert.ok(getXsjsCompletions(`${code}\nc.`, code.length + 3).some((i) => i.label === 'prepareStatement'));
});

test('xsjs hover: no text only repeats a name or says that it is a namespace', () => {
  const texts: string[] = [];
  const collect = (value: unknown, key: string): void => {
    if (!value || typeof value !== 'object') return;
    for (const [k, v] of Object.entries(value)) {
      if (k === 'description' && typeof v === 'string') texts.push(`${(value as { name?: string }).name ?? key}: ${v}`);
      else collect(v, k);
    }
  };
  collect(JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/specs/catalogs/xsjs-api.json'), 'utf8')), '');
  assert.ok(texts.length > 1000);
  assert.deepEqual(texts.filter((t) => /: (?:Namespace: |This (?:method|class|function) )/.test(t)), []);
  const plain = (s: string): string => s.replace(/[^a-z]/gi, '').toLowerCase();
  assert.deepEqual(texts.filter((t) => /^(\w+): (.+)$/.test(t) && plain(t.split(': ')[0]) === plain(t.slice(t.indexOf(': ')))), []);
  assert.match(getXsjsHover('$.net.http.OK', 12)!.markdown, /\n\nValue: `200`$/);
});

test('xsjs hover: cataloged types at the declaration, last assignment above, const reassignment', () => {
  const code = [
    'var conn = $.hdb.getConnection();',
    'var n = 1;',
    'n = 2;',
    'n = n + 1;',
    'const LIMIT = 10;',
    'LIMIT = 11;',
    'if (n == 3) { n = 4; }',
    'conn.close();',
  ].join('\n');
  assert.match(bindingHover(code, 'conn', 0)!, /^```ts\nvar conn: \$\.hdb\.Connection\n```/, 'hover on the declaring name');
  assert.match(bindingHover(code, 'conn.close')!, /var conn: \$\.hdb\.Connection/);
  // `n = n + 1`: the right side sees `n = 2`; the comparison sees the latest assignment above.
  assert.match(bindingHover(code, 'n + 1')!, /Last assignment above, line 3: `n = 2`$/);
  assert.match(bindingHover(code, 'n == 3')!, /Last assignment above, line 4: `n = n \+ 1`$/);
  // The target of a reassignment sees the assignment before it, not itself.
  assert.match(bindingHover(code, 'n = 4')!, /Last assignment above, line 4: `n = n \+ 1`$/);
  assert.equal(bindingHover(code, 'LIMIT', 1), '```ts\nconst LIMIT: number = 10\n```', 'reassigning a const is ignored');
  // Negative: a name with no binding has no card.
  assert.equal(bindingHover('foo(1);', 'foo'), null);
  // Completion keeps the cataloged type of a binding statement.
  assert.ok(getXsjsCompletions(`${code}\nconn.`, code.length + 6).some((c) => c.label === 'commit'));
});
