/**
 * Hover, Go to Definition, Find All References and Rename on a user-defined function that an expression calls
 * (docs/specs/diagnostics/workspace-index.md §6.4, §6.6; docs/specs/diagnostics/sql-intellisense.md §8.10).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { applyTextEdits } from '../src/analyzer/types';
import { getSqlHover } from '../src/sql/intellisense-core';
import { ObjectReferences } from '../src/sql/object-references';
import type { SiteFile } from '../src/sql/object-sites';
import { findWorkspaceDefinitions } from '../src/sql/workspace-intellisense';

const ROOT = 'mem://ws';
const FILES: Readonly<Record<string, string>> = {
  'fares.hdbtable': 'COLUMN TABLE fares (fare DECIMAL(9, 2), seats INTEGER, seat_tax INTEGER, zone_code NVARCHAR(4))',
  'seat_tax.hdbfunction': 'FUNCTION seat_tax (IN fare DECIMAL(9, 2)) RETURNS tax DECIMAL(9, 2) LANGUAGE SQLSCRIPT AS BEGIN tax = :fare * 0.1; END',
  'more.sql': [
    'CREATE FUNCTION rail.zone_name (IN code NVARCHAR(4)) RETURNS label NVARCHAR(40) LANGUAGE SQLSCRIPT AS BEGIN label = :code; END;',
    'CREATE FUNCTION year (IN n INTEGER) RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = :n; END;',
    'CREATE FUNCTION fuzzy (IN n INTEGER) RETURNS r INTEGER LANGUAGE SQLSCRIPT AS BEGIN r = :n; END;',
    'CREATE PROCEDURE recount (IN n INTEGER) LANGUAGE SQLSCRIPT AS BEGIN SELECT :n FROM dummy; END;',
  ].join('\n'),
  'tax.hdbsynonym': '{ "TAX_OF": { "target": { "object": "SEAT_TAX" } } }',
};
const siteFile = (path: string, text: string): SiteFile => {
  const suffix = path.slice(path.lastIndexOf('.') + 1);
  return { file: `${ROOT}/${path}`, root: ROOT, path, languageId: suffix === 'sql' ? 'hanasql' : suffix, text };
};
const SITES = Object.entries(FILES).map(([path, text]) => siteFile(path, text));
const INDEX = new SchemaIndex();
for (const f of SITES) INDEX.set(f.file, extractSchemaContent(f));

const at = (code: string): [string, number] => [code.replace('|', ''), code.indexOf('|')];
/** The code blocks of the card at `|`, joined by ` / `; `-` without a card. */
function card(code: string): string {
  const found = getSqlHover(...at(code), { schemaIndex: INDEX, schemaIndexFile: `${ROOT}/query.sql` });
  return found ? [...found.markdown.matchAll(/```hanasql(?:-syntax)?\n([^]*?)\n```/g)].map((m) => m[1]).join(' / ') : '-';
}
const definitions = (code: string): string[] =>
  findWorkspaceDefinitions(...at(code), INDEX).map((l) => `${l.file!.slice(ROOT.length + 1)}: ${SITES.find((f) => f.file === l.file)!.text.slice(l.start, l.end)}`);

const SEAT_TAX = 'FUNCTION SEAT_TAX(IN FARE DECIMAL(9, 2)) RETURNS tax DECIMAL(9, 2)';
const TYPED = '(fare DECIMAL(9, 2)) -> DECIMAL(9, 2)';

test('hover and Go to Definition: a plain, quoted and schema-qualified name, and a synonym', () => {
  assert.equal(card('SELECT seat_|tax(fare) FROM fares;'), `seat_tax${TYPED} / ${SEAT_TAX}`);
  assert.equal(card('SELECT "SEAT_|TAX"(fare) FROM fares;'), `"SEAT_TAX"${TYPED} / ${SEAT_TAX}`);
  assert.equal(card('SELECT rail.zone_|name(zone_code) FROM fares;'), 'rail.zone_name(zone_code NVARCHAR(4)) -> NVARCHAR(40) / FUNCTION ZONE_NAME(IN CODE NVARCHAR(4)) RETURNS label NVARCHAR(40)');
  assert.equal(card('SELECT tax|_of(fare) FROM fares;'), `tax_of${TYPED} / SYNONYM TAX_OF FOR SEAT_TAX / ${SEAT_TAX}`);

  assert.deepEqual(definitions('SELECT seat_|tax(fare) FROM fares;'), ['seat_tax.hdbfunction: seat_tax']);
  assert.deepEqual(definitions('SELECT "SEAT_|TAX"(fare) FROM fares;'), ['seat_tax.hdbfunction: seat_tax']);
  assert.deepEqual(definitions('SELECT rail.zone_|name(zone_code) FROM fares;'), ['more.sql: zone_name']);
  assert.deepEqual(definitions('SELECT tax|_of(fare) FROM fares;').length, 2, 'the synonym and its target');
  // an alias that is written as the schema
  assert.match(card('SELECT rail.zone_|name(rail.zone_code) FROM fares rail;'), /^rail\.zone_name\(rail\.zone_code NVARCHAR\(4\)\)/);
});

test('hover: every place of an expression', () => {
  for (const code of [
    'SELECT SUM(seat_|tax(fare)) FROM fares;',
    'SELECT seats * seat_|tax (fare) FROM fares;',
    'SELECT CASE WHEN seats > 1 THEN seat_|tax(fare) ELSE 0 END FROM fares;',
    'SELECT seats FROM fares WHERE seat_|tax(fare) > 5 ORDER BY seats;',
    'SELECT COUNT(*) FROM fares GROUP BY seats, seat_|tax(fare);',
    'CREATE VIEW v AS SELECT seat_|tax(fare) AS tax FROM fares;',
    'UPDATE fares SET fare = seat_|tax(fare);',
    'INSERT INTO fares (fare) VALUES (seat_|tax(5));',
    'DO BEGIN DECLARE x DECIMAL(9, 2) = seat_|tax(5); IF :x > 1 THEN x = 1; END IF; END;',
    'DO BEGIN DECLARE x DECIMAL(9, 2); IF seat_|tax(5) > 1 THEN x = 1; END IF; END;',
  ]) {
    assert.ok(card(code).endsWith(SEAT_TAX), code);
    assert.deepEqual(definitions(code), ['seat_tax.hdbfunction: seat_tax'], code);
  }
});

test('a built-in function of the same name comes first, unless the name is quoted', () => {
  assert.match(card('SELECT ye|ar(fare) FROM fares;'), /YEAR\(<date>\) -> INTEGER$/);
  assert.deepEqual(definitions('SELECT ye|ar(fare) FROM fares;'), []);
  assert.equal(card('SELECT "YE|AR"(1) FROM dummy;'), 'FUNCTION YEAR(IN N INTEGER) RETURNS r INTEGER');
});

test('a column, an alias or a variable of the same name keeps its card', () => {
  assert.equal(card('SELECT seat_|tax FROM fares;'), 'SEAT_TAX INTEGER');
  assert.equal(card('SELECT f.seat_|tax FROM fares f;'), 'SEAT_TAX INTEGER');
  assert.match(card('SELECT seat_|tax.fare FROM fares seat_tax;'), /^COLUMN TABLE|^TABLE FARES/);
  assert.equal(card('DO BEGIN DECLARE seat_tax INTEGER = 1; SELECT :seat_|tax FROM dummy; END;'), '(DECLARE) :seat_tax INTEGER = 1');
  // the variable and the function in one statement
  assert.ok(card('DO BEGIN DECLARE seat_tax INTEGER = 1; DECLARE x DECIMAL(9, 2) = seat_|tax(:seat_tax); END;').endsWith(SEAT_TAX));
});

test('a name before a "(" that is no call of a function has no card of one', () => {
  for (const code of [
    'WITH seat_|tax (a) AS (SELECT 1 FROM dummy) SELECT a FROM seat_tax;',
    'WITH q AS (SELECT 1 AS a FROM dummy), seat_|tax (a) AS (SELECT 1 FROM dummy) SELECT a FROM seat_tax;',
    "SELECT seats FROM fares WHERE CONTAINS (zone_code, 'x', fuz|zy(0.8));",
    'DO BEGIN rec|ount(1); END;',
    'SELECT unknown_|tax(fare) FROM fares;',
    'SELECT other.unknown_|tax(fare) FROM fares;',
  ]) {
    assert.doesNotMatch(card(code), /FUNCTION (?:SEAT_TAX|FUZZY)|PROCEDURE/, code);
    assert.deepEqual(definitions(code), [], code);
  }
});

test('references and rename start at the call', () => {
  const query = siteFile('query.sql', 'SELECT seat_tax(fare), seat_tax, "SEAT_TAX"(5), tax_of(1) FROM fares;');
  const files = [...SITES, query];
  const index = new SchemaIndex();
  for (const f of files) index.set(f.file, extractSchemaContent(f));
  const references = new ObjectReferences(index);
  const target = references.targetAt(query, query.text.indexOf('seat_tax(') + 2);
  assert.ok(target && 'objects' in target);
  assert.deepEqual(target.objects.map((o) => [o.kind, o.name]), [['function', 'SEAT_TAX']]);
  assert.equal(references.refusal(target), undefined);
  const found = references.references(target, files, true).map((r) => `${r.file.slice(ROOT.length + 1)}:${r.start}`);
  assert.deepEqual(found.filter((f) => f.startsWith('query')), ['query.sql:7', 'query.sql:33'], 'not the column');
  assert.ok(found.includes('seat_tax.hdbfunction:9'), found.join());

  const result = references.rename(target, files, 'seat_levy');
  assert.ok('edits' in result, JSON.stringify(result));
  const edits = result.edits.filter((e) => e.file === query.file);
  assert.equal(applyTextEdits(query.text, edits), 'SELECT seat_levy(fare), seat_tax, "SEAT_LEVY"(5), tax_of(1) FROM fares;');
});
