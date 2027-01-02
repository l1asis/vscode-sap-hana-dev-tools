/**
 * Built-in function documentation: catalog completeness, hover cards and signature help.
 * Spec: docs/specs/diagnostics/sql-intellisense.md §6, docs/specs/SPEC_RULES.md §C.1.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';
import { tokenize, has } from './helpers/tm';
import { getSqlCompletions, getSqlHover, getSqlSignatureHelp, isInGraphBody, returnDetails } from '../src/sql/intellisense-core';
import { SQL_FUNCTIONS, SQL_GRAPH_BODY_FUNCTIONS, SQL_LIBRARY_MEMBERS } from '../src/sql/sql-catalog';

interface FnJson {
  name: string;
  library: string;
  category: string;
  kind?: string;
  platforms?: string[];
  signatures: string[];
  params?: Array<{ name: string; description: string; keyword?: string }>;
  returnType: string;
  returnTypes?: Record<string, string>;
  confirmedReturnTypes?: Record<string, string>;
  returnDescription?: string;
  description: string;
  source?: string;
}
const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/builtin-functions.json'), 'utf8')) as {
  functions: FnJson[];
};

const hoverAt = (code: string, word: string, nth = 0): string | null => {
  let at = -1;
  for (let i = 0; i <= nth; i++) at = code.indexOf(word, at + 1);
  return getSqlHover(code, at + 1)?.markdown ?? null;
};

// ---------------------------------------------------------------------------
// catalog completeness
// ---------------------------------------------------------------------------

test('functions: no placeholder signatures, boilerplate descriptions or coarse union return types remain', () => {
  const placeholder = catalog.functions.filter((f) => f.signatures.some((s) => s === `${f.name}(...)`));
  assert.deepEqual(placeholder.map((f) => f.name), []);
  const boilerplate = catalog.functions.filter((f) => /^Built-in SAP HANA\b/.test(f.description) || !f.description);
  assert.deepEqual(boilerplate.map((f) => f.name), []);
  const coarse = /^(ANY|SCALAR|NUMERIC \| ANY|NVARCHAR \| INTEGER|TIMESTAMP \| DATE \| TIME \| INTEGER|ST_GEOMETRY \| DOUBLE \| INTEGER)$/;
  assert.deepEqual(catalog.functions.filter((f) => coarse.test(f.returnType)).map((f) => f.name), []);
  const noPlatforms = catalog.functions.filter((f) => !f.platforms?.length);
  assert.deepEqual(noPlatforms.map((f) => f.name), []);
});

test('functions: every signature has balanced brackets (no PDF-clipped syntax)', () => {
  const balanced = (sig: string): boolean => {
    const pairs: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
    const stack: string[] = [];
    for (const c of sig.replace(/'[^']*'/g, '')) {
      if ('([{'.includes(c)) stack.push(c);
      else if (pairs[c] && stack.pop() !== pairs[c]) return false;
    }
    return stack.length === 0;
  };
  assert.deepEqual(catalog.functions.filter((f) => !f.signatures.every(balanced)).map((f) => f.name), []);
});

test('functions: documented additions are present, undocumented names are gone', () => {
  const has = (n: string) => catalog.functions.some((f) => f.name === n);
  for (const n of ['SNIPPETS', 'HIGHLIGHTED', 'IS_EMPTY', 'RECORD_COUNT', 'TRACE', 'ENCRYPTION_ROOT_KEYS_EXTRACT_ALL_KEYS_FOR_DATABASE', 'VERTICES', 'IN_DEGREE', 'REACHABLE_VERTICES', 'MAX_FLOW', 'ST_POINT', 'ST_POLYGON', 'ST_3DLENGTH', 'ST_INVALIDREASON', 'ST_ADDMEASURE', 'ST_GEOMFROMGEOHASH', 'SERIES_GENERATE_INTEGER', 'SUBSTR_REGEXPR']) {
    assert.ok(has(n), `${n} is cataloged`);
  }
  // documented by no SAP HANA guide or SAP Help Portal page (mostly PostGIS-style names).
  // ST_INTERPOLATEPOINT only appears as a slip for ST_LineInterpolatePoint; geof:ST_SetSRID is a GeoSPARQL function.
  for (const n of [
    'ST_ALLOCATEDSIZE', 'ST_ASESRISHAPE', 'ST_CLOSESTPOINT', 'ST_CURVETOLINE', 'ST_DUPLICATES', 'ST_FLIPCOORDINATES',
    'ST_GENERATEPOINTS', 'ST_GEOHASHBOUNDARY', 'ST_GEOHASHNEIGHBORS', 'ST_GEOMFROMESRISHAPE', 'ST_INTERPOLATEPOINT',
    'ST_LINEHASH', 'ST_LINEMERGE', 'ST_MAKEENVELOPE', 'ST_MINIMUMBOUNDINGCIRCLE', 'ST_NUMPATCHES', 'ST_PATCHN',
    'ST_SETPOINT', 'ST_SETSRID', 'ST_SHORTESTLINE', 'ST_SPLIT', 'ST_SUBDIVIDE', 'ST_VORONOICELLAGGR',
    'BITAT', 'RECORD_LOCK_STATE', 'ROW_LOCK_WAIT_STATISTICS', 'TO_TIMS',
  ]) {
    assert.ok(!has(n), `${n} is not cataloged`);
  }
  // GraphScript built-ins named like SQL words are cataloged only for LANGUAGE GRAPH bodies, never as global functions
  const graphBody = ['SOURCE', 'TARGET', 'INTEGER', 'BIGINT', 'DOUBLE', 'VARCHAR', 'NVARCHAR', 'DATE', 'TIMESTAMP'];
  const casts = ['TO_BOOLEAN', 'TO_INTEGER', 'TO_BIGINT', 'TO_DOUBLE', 'TO_NVARCHAR', 'TO_TIMESTAMP', 'TO_DATE'];
  for (const n of [...graphBody, ...casts]) {
    assert.ok(catalog.functions.some((f) => f.name === n && f.library === 'GRAPHSCRIPT' && f.category === 'graphscript-body'), `${n} is a graph-body built-in`);
    assert.ok(SQL_GRAPH_BODY_FUNCTIONS.some((f) => f.name === n), `${n} is emitted for graph bodies`);
  }
  for (const n of graphBody) assert.ok(!SQL_FUNCTIONS.some((f) => f.name === n), `${n} is not a global function`);
  // the SQL conversion functions of the same name stay global
  for (const n of casts) assert.equal(SQL_FUNCTIONS.find((f) => f.name === n)?.library, 'SYS', n);
});

test('functions: platform tags follow the reference that documents the function', () => {
  const p = (n: string) => catalog.functions.find((f) => f.name === n && f.library === 'SYS')?.platforms;
  assert.deepEqual(p('AI_TEXT_COMPLETION'), ['CLOUD']);
  assert.deepEqual(p('GET_DELTA_LAKE_TABLE_CHANGES'), ['CLOUD']);
  assert.deepEqual(p('PLAINTEXT'), ['XSC', 'XSA', 'HDI']);
  assert.deepEqual(p('TO_ALPHANUM'), ['XSC', 'XSA', 'HDI']);
  assert.deepEqual(p('ADD_DAYS'), ['XSC', 'XSA', 'HDI', 'CLOUD']);
  assert.ok(p('SERIES_GENERATE')?.includes('CLOUD'));
  // the Platform SQL Reference documents TO_JSON_BOOLEAN; OPENCYPHER_TABLE comes from the Graph References
  assert.deepEqual(p('TO_JSON_BOOLEAN'), ['XSC', 'XSA', 'HDI', 'CLOUD']);
  assert.deepEqual(p('OPENCYPHER_TABLE'), ['XSA', 'HDI', 'CLOUD']);
});

test('functions: every entry cites a source or is a curated SQLScript library member', () => {
  const missing = catalog.functions.filter((f) => !f.source && f.category !== 'sqlscript-library' && f.category !== 'calculation-engine' && f.library === 'SYS');
  assert.deepEqual(missing.map((f) => f.name), []);
});

test('functions: signatures and return types verified against the references', () => {
  const fn = (n: string) => catalog.functions.find((f) => f.name === n && f.library === 'SYS')!;
  // Search Developer Guide: HIGHLIGHTED returns NCLOB, SNIPPETS NVARCHAR
  assert.equal(fn('HIGHLIGHTED').returnType, 'NCLOB');
  assert.equal(fn('SNIPPETS').returnType, 'NVARCHAR');
  assert.deepEqual(fn('SNIPPETS').signatures, ['SNIPPETS(<text_column>)']);
  // Property Graph Engine Reference: named parameters, no invented <base_uri> / <vocabulary_uri>
  assert.match(fn('RDF_GRAPH_FROM_GRAPH_WORKSPACE').signatures[0], /GRAPH_WORKSPACE_SCHEMA_NAME => .*MAPPING_OUT => \?\)$/);
  assert.match(fn('RDF_GRAPH_TO_GRAPH_WORKSPACE').signatures[0], /SOURCE_GRAPH_URI => /);
  // SQLScript Reference: a scalar variable, not an expression
  assert.deepEqual(fn('BIND_AS_VALUE').signatures, ['BIND_AS_VALUE(<scalar_variable>)']);
  // the guide's HTML topics (SPEC_RULES §1 rule 7) print the full syntax lines the Custom PDFs clip
  assert.match(fn('CREATE_VECTOR_EMBEDDINGS').signatures[0], /<remote_source_name>\[, <options>\]\]\]\)$/);
  assert.match(fn('CROSS_ENCODE').signatures[0], /\) <window_specification>$/);
  assert.equal(fn('CROSS_ENCODE').returnType, 'DOUBLE');
  for (const name of ['CREATE_VECTOR_EMBEDDINGS', 'CROSS_ENCODE']) {
    assert.match(fn(name).source!, /^SAP HANA Cloud, SAP HANA Database [^,]+ Guide, "[^"]+" § Syntax/, name);
    assert.doesNotMatch(fn(name).source!, /help\.sap\.com/, name);
  }
  // Modeling Guide § Using SQL Functions (text copied from SAP SQL Anywhere); the format argument from a monitoring query
  assert.deepEqual(fn('TO_CHAR').signatures, ['TO_CHAR(<value> [, <format>])']);
  assert.deepEqual(fn('TO_NCHAR').signatures, ['TO_NCHAR(<string_expression> [, <source_charset_name>])']);
  assert.match(fn('TO_NCHAR').source!, /^SAP HANA Modeling Guide for SAP Web IDE for SAP HANA, /);
  // every Help Portal citation names its product release
  for (const f of catalog.functions.filter((x) => x.source?.includes('help.sap.com'))) {
    assert.match(f.source!, /\(SAP [^(),]*\d[^(),]*\)/, f.name);
  }
});

test('functions: hierarchy and anonymization entries checked against both guide editions', () => {
  const fn = (n: string) => catalog.functions.find((f) => f.name === n && f.library === 'SYS')!;
  // HIERARCHY_COMPOSITE_ID: one or more components, a text result (`4,HUGO;4,EGON` in the guides), both platforms
  const comp = fn('HIERARCHY_COMPOSITE_ID');
  assert.deepEqual(comp.platforms, ['XSC', 'XSA', 'HDI', 'CLOUD']);
  assert.match(comp.signatures[0], /^HIERARCHY_COMPOSITE_ID\(<expression> \[/);
  assert.equal(comp.returnType, 'NVARCHAR');
  // navigation functions generate START_RANK and the distance column, not START_ID
  for (const n of ['HIERARCHY_DESCENDANTS', 'HIERARCHY_ANCESTORS', 'HIERARCHY_SIBLINGS']) {
    assert.match(fn(n).returnDescription!, /START_RANK/, n);
    assert.doesNotMatch(fn(n).returnDescription!, /START_ID/, n);
  }
  assert.match(fn('HIERARCHY_DESCENDANTS_AGGREGATE').returnDescription!, /HIERARCHY_AGGREGATE_TYPE/);
  // PRODUCT exists only as a hierarchy measure, not in the SQL references
  assert.equal(fn('PRODUCT').category, 'hierarchy');
  assert.equal(fn('PRODUCT').kind, 'aggregate');
  // every hierarchy entry cites the Platform edition as well
  for (const f of catalog.functions.filter((x) => x.category === 'hierarchy')) {
    assert.match(f.source!, /(?:^|; also )SAP HANA Hierarchy Developer Guide\b/, f.name);
  }
  const stats = fn('GET_ANONYMIZATION_VIEW_STATISTICS');
  assert.equal(stats.kind, 'procedure');
  assert.deepEqual(stats.platforms, ['XSC', 'XSA', 'HDI', 'CLOUD']);
});

// ---------------------------------------------------------------------------
// hover
// ---------------------------------------------------------------------------

test('hover: aggregate function shows signature, return mapping, category and parameters', () => {
  const md = hoverAt('SELECT SUM(price) FROM t', 'SUM')!;
  assert.match(md, /SUM\(\[ALL \| DISTINCT\] <expression>\) -> numeric \(by input type\)/);
  assert.match(md, /_Aggregate function_ · `\[XSC\]` `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.match(md, /\*\*Parameters\*\*\n\n- `<window_specification>`: OVER clause\.\n\n\*\*Returns/, 'no line for a parameter without a type and a text');
  assert.match(md, /\*\*Returns\*\* `numeric \(by input type\)`: By input type: TINYINT -> INTEGER/);
  assert.match(md, /DOUBLE -> DOUBLE\. The precision p' is the smallest of 18, 28 and 38 that holds p\.$/);
  assert.ok(!md.includes('SUM(...)'));
  assert.match(hoverAt('SELECT AVG(price) FROM t', 'AVG')!, /DECIMAL\(p,s\) -> DECIMAL\(p,s\), DECIMAL -> DECIMAL, REAL -> REAL, DOUBLE -> DOUBLE\.$/);
});

test('catalog: result types by input type name data types and have every numeric type of the guides', () => {
  const byInput = catalog.functions.filter((f) => f.returnTypes);
  assert.deepEqual(byInput.map((f) => f.name).sort(), ['AVG', 'STDDEV', 'STDDEV_POP', 'STDDEV_SAMP', 'SUM', 'VAR', 'VAR_POP', 'VAR_SAMP']);
  assert.deepEqual(catalog.functions.filter((f) => f.returnType === 'numeric (by input type)' && !f.returnTypes).map((f) => f.name), []);
  for (const f of byInput) {
    assert.deepEqual(Object.keys(f.returnTypes!), ['TINYINT', 'SMALLINT', 'INTEGER', 'BIGINT', 'DECIMAL(p,s)', 'DECIMAL', 'REAL', 'DOUBLE'], f.name);
    for (const type of Object.values(f.returnTypes!)) assert.match(type, /^(?:INTEGER|BIGINT|REAL|DOUBLE|DECIMAL(?:\((?:\d+,\d+|p'?,s)\))?)$/, f.name);
    assert.equal(/p'/.test(Object.values(f.returnTypes!).join()), /p'/.test(f.returnDescription ?? ''), f.name);
  }
});

test('catalog: the result types of a system name data types, and the card keeps those of the guides', () => {
  const confirmed = catalog.functions.filter((f) => f.confirmedReturnTypes);
  assert.ok(confirmed.length > 30, `${confirmed.length} functions`);
  const types = new Set((JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/type-conversions.json'), 'utf8')) as { types: Array<{ name: string }> }).types.map((t) => t.name));
  for (const f of confirmed) {
    for (const [input, type] of Object.entries(f.confirmedReturnTypes!)) {
      assert.ok(input === '*' || input === 'DECIMAL(p,s)' || types.has(input), `${f.name}: ${input}`);
      assert.ok(types.has(type.replace(/\((?:\d+(?:,\d+)?|p,s)\)$/, '')), `${f.name}: ${type}`);
    }
  }
  assert.match(hoverAt('SELECT ASCII(name) FROM t', 'ASCII')!, /\*\*Returns\*\* `INTEGER`/);
});

test('hover: niladic system values render without parentheses', () => {
  const md = hoverAt('SELECT CURRENT_DATE FROM DUMMY', 'CURRENT_DATE')!;
  assert.match(md, /```hanasql-syntax\nCURRENT_DATE -> DATE\n```/);
  assert.ok(!/CURRENT_DATE\(/.test(md));
  assert.match(hoverAt('SELECT CURRENT_TIMESTAMP FROM DUMMY', 'CURRENT_TIMESTAMP')!, /CURRENT_TIMESTAMP\[\(<precision>\)\] -> TIMESTAMP/);
});

test('hover: spatial methods after `.` and constructors after NEW', () => {
  const method = hoverAt('SELECT p1.ST_DISTANCE(p2) FROM t', 'ST_DISTANCE')!;
  assert.match(method, /<geometry>\.ST_Distance\(<geometry2>\[,<unit_name>\]\) -> DOUBLE/);
  assert.match(method, /_Spatial method_ of `ST_Geometry`/);
  assert.match(hoverAt('SELECT geom.ST_AREA() FROM t', 'ST_AREA')!, /Spatial method/);

  const ctor = hoverAt('SELECT NEW ST_POINT(1.0, 2.0) FROM DUMMY', 'ST_POINT')!;
  assert.match(ctor, /NEW ST_Point\(<x>, <y>\[, <srid>\]\) -> ST_Point/);
  assert.match(ctor, /_Spatial constructor_/);
  // the same word as a column type is the data type
  assert.match(hoverAt('CREATE TABLE t (g ST_POINT(4326))', 'ST_POINT')!, /SAP HANA data type/);
  // a qualified column name is still not a keyword
  assert.equal(getSqlHover('SELECT t.DATE FROM t', 'SELECT t.D'.length), null);
});

test('hover: the call context decides between keyword and function', () => {
  assert.match(hoverAt('SELECT * FROM a LEFT JOIN b ON 1 = 1', 'LEFT')!, /reserved keyword/);
  assert.match(hoverAt("SELECT LEFT('abc', 1) FROM DUMMY", 'LEFT')!, /LEFT\(<string>, <number>\) -> type of <string>/);
  assert.match(hoverAt('SELECT * FROM t WHERE x IN (SELECT REPLACE(a, b, c) FROM u)', 'REPLACE')!, /String function/);
  assert.match(hoverAt('REPLACE INTO t VALUES (1)', 'REPLACE')!, /keyword/);
});

test('hover: GraphScript, hierarchy, table and library functions', () => {
  assert.match(hoverAt('n = VERTICES(:g);', 'VERTICES')!, /VERTICES\(<graph>\) -> MULTISET<VERTEX>[\s\S]*_GraphScript built-in_/);
  const h = hoverAt('SELECT * FROM HIERARCHY(SOURCE t SIBLING ORDER BY id)', 'HIERARCHY')!;
  assert.ok(!h.includes('...)'), 'no abbreviated clauses');
  assert.match(h, /`START WHERE` _\(optional\)_: /);
  assert.match(h, /\*\*Returns\*\* `TABLE`: Adds NODE_ID, PARENT_ID, HIERARCHY_RANK, [A-Za-z_, ]+ to the source columns/);
  assert.match(hoverAt('SELECT * FROM SERIES_GENERATE_INTEGER(1, 0, 10)', 'SERIES_GENERATE_INTEGER')!, /Columns: GENERATED_PERIOD_START/);
  const lib = hoverAt('USING SQLSCRIPT_STRING AS S; x = S:SPLIT(:v);', 'SPLIT')!;
  assert.match(lib, /SQLScript library member/);
});

test('hover: GraphScript body built-ins resolve only inside LANGUAGE GRAPH bodies', () => {
  const proc = [
    'CREATE PROCEDURE hops (OUT n BIGINT) LANGUAGE GRAPH READS SQL DATA AS',
    'BEGIN',
    '  FOREACH e IN EDGES(:g) {',
    '    VERTEX a = SOURCE(:e);',
    '    IF (:e.closed) { END TRAVERSE; }',
    '    INTEGER i = INTEGER(:e.len);',
    '    n = TO_BIGINT(:e.cnt, 0L) + TARGET (:e).id;',
    '  }',
    'END;',
    'SELECT * FROM HIERARCHY (SOURCE (SELECT node_id, parent_id FROM h));',
    "SELECT TO_BIGINT('7'), CAST(a AS NVARCHAR(10)) FROM DUMMY;",
  ].join('\n');
  assert.match(hoverAt(proc, 'SOURCE')!, /SOURCE\(<edge>\) -> VERTEX[\s\S]*_GraphScript built-in_ · `\[XSA\]` `\[HDI\]` `\[CLOUD\]`/);
  assert.match(hoverAt(proc, 'TARGET')!, /TARGET\(<edge>\) -> VERTEX/, 'after END TRAVERSE, with a space before the parenthesis');
  assert.match(hoverAt(proc, 'INTEGER', 1)!, /INTEGER\(<value>\) -> INTEGER[\s\S]*`<value>` _\(INTEGER, DOUBLE or BIGINT\)_/);
  assert.match(hoverAt(proc, 'TO_BIGINT')!, /TO_BIGINT\(<value> \[, <default>\]\) -> BIGINT/);
  // no call parentheses: the data type card
  assert.match(hoverAt(proc, 'INTEGER', 0)!, /SAP HANA data type/);
  // after the body: the SQL meanings
  assert.match(hoverAt(proc, 'SOURCE', 1)!, /HIERARCHY\(SOURCE <query or table>[\s\S]*keyword/);
  assert.match(hoverAt(proc, 'TO_BIGINT', 1)!, /TO_BIGINT\(<value>\) -> BIGINT[\s\S]*Data type conversion function/);
  assert.match(hoverAt(proc, 'NVARCHAR')!, /SAP HANA data type/);
  // a SQLScript routine is no graph body
  const sqlscript = 'CREATE PROCEDURE q LANGUAGE SQLSCRIPT AS BEGIN x = INTEGER(1); END;';
  assert.ok(!hoverAt(sqlscript, 'INTEGER')!.includes('INTEGER(<value>)'));
});

test('hover: the GraphScript GRAPH constructor inside graph bodies only', () => {
  const code = 'DO LANGUAGE GRAPH BEGIN GRAPH g = GRAPH("NET", "ROADS"); END; CREATE GRAPH WORKSPACE w EDGE TABLE e SOURCE a TARGET b KEY k VERTEX TABLE v KEY id;';
  const card = hoverAt(code, 'GRAPH', 2)!;
  assert.match(card, /GRAPH\(<schema>, <workspace>\) -> GRAPH/);
  assert.match(card, /_GraphScript built-in, constructor_/);
  assert.ok(!hoverAt(code, 'GRAPH', 1)?.includes('GRAPH(<workspace>)'), 'the declared type is no call');
  assert.ok(!hoverAt(code, 'GRAPH', 3)?.includes('GRAPH(<workspace>)'), 'CREATE GRAPH WORKSPACE');
  const two = 'DO LANGUAGE GRAPH BEGIN GRAPH g = GRAPH("NET", ';
  const sig = getSqlSignatureHelp(two, two.length)!;
  assert.equal(sig.signatures[sig.activeSignature].label, 'GRAPH(<schema>, <workspace>) -> GRAPH');
  const table = 'DO LANGUAGE GRAPH BEGIN GRAPH g = GRAPH(:e, "S", "T", "K", ';
  const six = getSqlSignatureHelp(table, table.length)!;
  assert.match(six.signatures[six.activeSignature].label, /^GRAPH\(<edge_table>, /);
  assert.equal(six.activeParameter, 4);
});

test('catalog: GraphScript type names carry the graphscript-type role, not a global scope', () => {
  const keywords = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/sql-keywords.json'), 'utf8')) as {
    roles: Record<string, { scope?: string }>;
    words: Array<{ name: string; roles: string[]; platforms?: string[] }>;
  };
  assert.equal(keywords.roles['graphscript-type'].scope, undefined);
  const word = (n: string) => keywords.words.find((w) => w.name === n);
  for (const n of ['GRAPH', 'VERTEX', 'EDGE', 'WEIGHTEDPATH', 'MULTISET', 'SEQUENCE', 'MAP', 'PRIORITYQUEUE']) {
    assert.ok(word(n)?.roles.includes('graphscript-type'), n);
  }
  assert.deepEqual(word('MAP')?.platforms, ['CLOUD']);
  assert.deepEqual(word('PRIORITYQUEUE')?.platforms, ['CLOUD']);
  // a word with only context roles is no keyword of its own: no hover card
  assert.equal(getSqlHover('SELECT multiset FROM t', 9), null);
});

test('hover: the graph body runs from BEGIN to the first END that is not END TRAVERSE', () => {
  const at = (code: string, marker: string) => isInGraphBody(code, code.indexOf(marker));
  const anon = 'DO (IN k BIGINT => ?) LANGUAGE GRAPH\nBEGIN\n  x = 1; END TRAVERSE ALL; y = 2;\nEND; z = 3;';
  assert.ok(at(anon, 'x ='));
  assert.ok(at(anon, 'y ='), 'END TRAVERSE ALL does not end the body');
  assert.ok(!at(anon, 'z ='), 'after the body');
  assert.ok(!at(anon, 'k BIGINT'), 'the header is no body');
  assert.ok(!at('SELECT a FROM t; x = 1;', 'x ='), 'no LANGUAGE GRAPH');
  const twice = 'CREATE PROCEDURE a LANGUAGE GRAPH AS BEGIN p = 1; END; CREATE PROCEDURE b LANGUAGE SQLSCRIPT AS BEGIN q = 1; END;';
  assert.ok(at(twice, 'p =') && !at(twice, 'q ='));
});

// ---------------------------------------------------------------------------
// signature help
// ---------------------------------------------------------------------------

const sigAt = (code: string) => {
  const s = getSqlSignatureHelp(code, code.length)!;
  const sig = s.signatures[s.activeSignature];
  return { label: sig.label, params: sig.parameters.map((p) => p.label), active: sig.parameters[s.activeParameter], index: s.activeParameter };
};

test('signature help: GraphScript casts inside graph bodies, SQL conversion functions outside', () => {
  const body = 'DO LANGUAGE GRAPH BEGIN BIGINT b = TO_BIGINT(:x, ';
  const inBody = sigAt(body);
  assert.equal(inBody.label, 'TO_BIGINT(<value> [, <default>]) -> BIGINT');
  assert.deepEqual(inBody.params, ['<value>', '<default>']);
  assert.equal(inBody.index, 1);
  assert.equal(sigAt('DO LANGUAGE GRAPH BEGIN VERTEX v = SOURCE(').label, 'SOURCE(<edge>) -> VERTEX');
  assert.equal(sigAt('SELECT TO_BIGINT(').label, 'TO_BIGINT(<value>) -> BIGINT');
  const hierarchy = 'SELECT * FROM HIERARCHY (SOURCE (';
  assert.equal(getSqlSignatureHelp(hierarchy, hierarchy.length), null, 'the hierarchy SOURCE clause is no call');
});

test('signature help: optional positional arguments are separate, documented parameters', () => {
  const r = sigAt('SELECT ROUND(1.5, ');
  assert.deepEqual(r.params, ['<number>', '<position>', '<rounding_mode>']);
  assert.equal(r.active.label, '<position>');
  assert.match(r.active.documentation, /Digits after the decimal point/);
  const m = sigAt('SELECT p1.ST_DISTANCE(p2, ');
  assert.deepEqual(m.params, ['<geometry2>', '<unit_name>']);
  assert.match(m.active.documentation, /^\(VARCHAR\(128\)\)/);
});

test('signature help: clause-syntax functions follow the clause keyword, not commas', () => {
  const start = sigAt('SELECT * FROM HIERARCHY(SOURCE (SELECT * FROM t) START WHERE ');
  assert.equal(start.active.label, 'START WHERE');
  const depth = sigAt('SELECT * FROM HIERARCHY(SOURCE (SELECT a, b FROM t) SIBLING ORDER BY a, b DEPTH ');
  assert.equal(depth.active.label, 'DEPTH');
  assert.equal(sigAt('SELECT CAST(x AS ').active.label, 'AS <data_type>');
  assert.equal(sigAt('SELECT CAST(x').active.label, '<expression>');
  assert.equal(sigAt("SELECT TRIM(LEADING 'a' FROM ").active.label, '<string>');
  assert.equal(sigAt('SELECT EXTRACT(YEAR FROM ').active.label, 'FROM <date>');
  // `ERROR ON EMPTY` is the ON EMPTY clause, not ON ERROR
  assert.equal(sigAt("SELECT JSON_VALUE(doc, '$.a' RETURNING INTEGER ERROR ON EMPTY ").active.label, 'ON EMPTY');
  assert.equal(sigAt("SELECT JSON_VALUE(doc, '$.a' RETURNING ").active.label, 'RETURNING');
  assert.equal(sigAt('SELECT JSON_VALUE(doc, ').active.label, '<json_path>');
  assert.equal(
    sigAt("SELECT * FROM OPENCYPHER_TABLE(GRAPH WORKSPACE ws QUERY ").active.label,
    'QUERY'
  );
});

test('signature help: variadic functions keep counting; niladic values have none', () => {
  const s = getSqlSignatureHelp('x = COALESCE(a, b, ', 'x = COALESCE(a, b, '.length)!;
  assert.equal(s.activeParameter, 2);
  assert.equal(getSqlSignatureHelp('SELECT CURRENT_DATE(', 'SELECT CURRENT_DATE('.length), null);
  assert.equal(getSqlSignatureHelp('SELECT NOT_A_FUNCTION(', 'SELECT NOT_A_FUNCTION('.length), null);
});

// ---------------------------------------------------------------------------
// completion, highlighting and generated entries
// ---------------------------------------------------------------------------

test('completion: niladic and optional-parenthesis functions insert the bare name', () => {
  const pick = (prefix: string, label: string) => getSqlCompletions(prefix, prefix.length).find((c) => c.label === label)!;
  assert.equal(pick('SELECT CURRENT_DA', 'CURRENT_DATE').insertText, 'CURRENT_DATE');
  assert.equal(pick('SELECT CURRENT_TIMES', 'CURRENT_TIMESTAMP').insertText, 'CURRENT_TIMESTAMP');
  const round = pick('SELECT ROUN', 'ROUND');
  assert.equal(round.insertText, 'ROUND($1)');
  assert.equal(round.detail, 'ROUND(<number> [, <position> [, <rounding_mode>]]) -> type of <number>');
});

test('grammar: spatial constructors keep their type scope in column definitions, ARRAY( stays a call', () => {
  const ddl = tokenize('source.hanasql', 'CREATE TABLE t (g ST_POINT(4326));');
  assert.ok(has(ddl, 'ST_POINT', 'storage.type.hanasql'));
  assert.ok(!has(ddl, 'ST_POINT', 'support.function.spatial.hanasql'));
  const arr = tokenize('source.hanasql', 'a = ARRAY(1, 2);');
  assert.ok(has(arr, 'ARRAY', 'support.function.hanasql'));
  assert.ok(has(tokenize('source.hanasql', 'SELECT SNIPPETS(txt) FROM t'), 'SNIPPETS', 'support.function.hanasql'));
  assert.ok(!has(tokenize('source.hanasql', 'SELECT ST_SETSRID(g, 4326) FROM t'), 'ST_SETSRID', 'support.function.spatial.hanasql'));
});

test('generated catalog: typed kinds, platforms and parameter docs reach sql-catalog.ts', () => {
  const round = SQL_FUNCTIONS.find((f) => f.name === 'ROUND')!;
  assert.equal(round.kind, 'function');
  assert.deepEqual(round.platforms, ['XSC', 'XSA', 'HDI', 'CLOUD']);
  assert.equal(round.params?.[0].name, 'number');
  assert.equal(SQL_FUNCTIONS.find((f) => f.name === 'CURRENT_DATE')!.kind, 'niladic');
  assert.equal(SQL_FUNCTIONS.find((f) => f.name === 'ST_DISTANCE')!.receiverType, 'ST_Geometry');
  assert.equal(SQL_FUNCTIONS.find((f) => f.name === 'HIERARCHY')!.params?.[0].keyword, 'SOURCE');
  assert.equal(SQL_LIBRARY_MEMBERS.SQLSCRIPT_LOGGING.find((f) => f.name === 'LEVEL_INFO')!.kind, 'constant');
});

test('functions: no card loses a placeholder that VS Code takes for an HTML tag', () => {
  const bare = (markdown: string): string[] => markdown.replace(/(`+)[\s\S]*?\1/g, '').match(/<\/?[a-zA-Z][^<>]*>/g) ?? [];
  assert.deepEqual(bare('JSON document at <json_path>, `<other>`'), ['<json_path>']);
  const cards = getSqlCompletions('SELECT ', 7).filter((c) => c.documentation);
  assert.ok(cards.length > 500);
  assert.deepEqual(cards.filter((c) => bare(c.documentation!).length).map((c) => c.label), []);
  const texts = [...SQL_FUNCTIONS, ...SQL_GRAPH_BODY_FUNCTIONS, ...Object.values(SQL_LIBRARY_MEMBERS).flat()].flatMap((f) =>
    [f.description, f.returnDescription ?? '', ...(f.params ?? []).map((p) => p.description)].map((text) => `${f.name}: ${text}`)
  );
  assert.deepEqual(texts.filter((t) => bare(t).length), []);
  assert.match(hoverAt("SELECT JSON_VALUE(a, '$.x') FROM t", 'JSON_VALUE')!, /JSON document at `<json_path>`\./);
  // XS API texts: our cards and the JSDoc of `resources/xsjs.d.ts`
  const xsjs: string[] = [];
  const collect = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    for (const [key, v] of Object.entries(value)) {
      if (typeof v === 'string' && /^(?:description|deprecated|note)$/.test(key)) xsjs.push(v);
      else collect(v);
    }
  };
  collect(JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/specs/catalogs/xsjs-api.json'), 'utf8')));
  assert.ok(xsjs.length > 100);
  assert.deepEqual(xsjs.filter((t) => bare(t).length), []);
});

test('catalog: a parameter text says what the argument is, and a result text repeats no list of types', () => {
  const texts = catalog.functions.flatMap((f) => (f.params ?? []).map((p) => `${f.name}.${p.name}: ${p.description}`));
  assert.ok(texts.length > 1000);
  assert.deepEqual(texts.filter((t) => /: Specifies\b/.test(t)), []);
  assert.deepEqual(catalog.functions.filter((f) => /by input type|->/i.test(f.returnDescription ?? '')).map((f) => f.name), []);
  for (const f of catalog.functions) {
    const named = (f.params ?? []).map((p) => `${p.keyword ?? ''} ${p.name}`);
    assert.deepEqual(named.filter((n, i) => named.indexOf(n) !== i), [], `${f.name} has a parameter twice`);
  }
});

test('hover: the type of a parameter comes from what it accepts, and a bare name has no line', () => {
  const locate = hoverAt('SELECT LOCATE(a, b) FROM t', 'LOCATE')!;
  assert.match(locate, /- `<needle>` _\(character\)_: String to search for\./);
  assert.match(hoverAt('SELECT SUBSTRING(a, 1) FROM t', 'SUBSTRING')!, /- `<string>` _\(character, binary or lob\)_\n/);
  assert.match(hoverAt('SELECT SIN(a) FROM t', 'SIN')!, /- `<number>` _\(numeric\)_\n/, 'a type without a text keeps its line');
  assert.match(hoverAt('SELECT L2NORM(a) FROM t', 'L2NORM')!, /- `<vector>` _\(REAL_VECTOR or HALF_VECTOR\)_\n/, 'the type of the catalog comes first');
  const bigint = hoverAt('SELECT TO_BIGINT(a) FROM t', 'TO_BIGINT')!;
  assert.ok(!/\*\*Parameters|\(any\)/.test(bigint), bigint);
  const cards = getSqlCompletions('SELECT ', 7).map((c) => c.documentation ?? '');
  assert.deepEqual(cards.filter((c) => /^- `<?[^`]*>?`$/m.test(c)), []);
  assert.deepEqual(cards.filter((c) => /\*\*Parameters\*\*\n\n(?!- )/.test(c)), []);
  const code = 'SELECT LOCATE(';
  assert.deepEqual(getSqlSignatureHelp(code, code.length)!.signatures[0].parameters.map((p) => p.documentation).slice(0, 2), ['(character) String to search in.', '(character) String to search for.']);
});

test('hover: a result type that is the same for every input type is shown once', () => {
  const count = hoverAt('SELECT COUNT(a) FROM t', 'COUNT')!;
  assert.ok(count.endsWith('**Returns** `BIGINT`'), count);
  assert.match(count, /- `<expression>`: Rows where it is NULL are not counted\./);
  const fn = { returnType: 'numeric (by input type)', returnDescription: 'Never NULL.' };
  assert.deepEqual(returnDetails({ ...fn, returnTypes: { INTEGER: 'BIGINT', DOUBLE: 'BIGINT' } }), { type: 'BIGINT', text: 'Never NULL.' });
  assert.deepEqual(returnDetails({ ...fn, returnTypes: { INTEGER: 'BIGINT', DOUBLE: 'DOUBLE' } }), {
    type: 'numeric (by input type)',
    text: 'By input type: INTEGER -> BIGINT, DOUBLE -> DOUBLE. Never NULL.',
  });
  assert.deepEqual(returnDetails(fn), { type: 'numeric (by input type)', text: 'Never NULL.' });
});

test('functions: SCORE and GROUP_SCORE describe their parameters in words', () => {
  for (const name of ['SCORE', 'GROUP_SCORE']) {
    const params = SQL_FUNCTIONS.find((f) => f.name === name)!.params ?? [];
    assert.deepEqual(params.filter((p) => /^\s*[{|]/.test(p.description)).map((p) => p.name), []);
    assert.match(params.find((p) => p.name === 'scoring_type')!.description, /`EXACT`, `FUZZY`, `LINEAR`, `GAUSSIAN` or `LOGARITHMIC`/);
  }
});
