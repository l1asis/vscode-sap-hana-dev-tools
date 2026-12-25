/**
 * `HANA-PERF-013` on LOB columns (`docs/specs/diagnostics/performance-rules.md` §3): a LOB column has to be converted
 * before it can be compared, so its conversion is not reported. With and without the workspace schema index
 * (`docs/specs/diagnostics/workspace-index.md` §4.4).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';

const FILES: Readonly<Record<string, string>> = {
  'documents.hdbtable':
    'COLUMN TABLE documents (id INTEGER PRIMARY KEY, title NVARCHAR(80), issued_on DATE, note_text NCLOB, page CLOB, scan BLOB MEMORY THRESHOLD 1000, body TEXT, attachment BINTEXT, owner_id INTEGER)',
  'owners.hdbtable': 'COLUMN TABLE owners (oid INTEGER PRIMARY KEY, owner_name NVARCHAR(40), bio NCLOB)',
  'letters.hdbview': 'VIEW letters AS SELECT id AS letter_id, note_text AS letter_text, title AS subject FROM documents',
  'model.hdbcds': 'context model { entity Memo { key no : Integer; words : LargeString; label : String(20); }; };',
};
const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries(FILES)) INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.').pop()!, file: path, root: '', path }));

/** The conversions that the rule reports. */
const spans = (text: string, index: boolean, languageId = 'hanasql'): string[] =>
  analyzeDocument({ languageId, text, options: index ? { schemaIndex: INDEX, schemaIndexFile: 'me.sql' } : {} })
    .filter((d) => d.ruleId === 'HANA-PERF-013')
    .sort((a, b) => a.start - b.start)
    .map((d) => text.slice(d.start, d.end));
/** Reported without the index, which holds the type of the column. */
const known = (text: string, ...without: string[]): void => {
  assert.deepEqual(spans(text, true), [], text);
  assert.deepEqual(spans(text, false), without, `without the index: ${text}`);
};
/** The same findings with and without the index. */
const same = (text: string, ...expected: string[]): void => {
  assert.deepEqual(spans(text, true), expected, text);
  assert.deepEqual(spans(text, false), expected, `without the index: ${text}`);
};
const proc = (body: string): string =>
  `PROCEDURE p (IN iv_code NVARCHAR(10), IN it TABLE (code NVARCHAR(9), remark NCLOB), OUT ot TABLE (code NVARCHAR(9))) LANGUAGE SQLSCRIPT AS\nBEGIN\n  ${body}\nEND;`;

const DDL = 'CREATE COLUMN TABLE drafts (id INTEGER, title NVARCHAR(80), words NCLOB);\n';

test('HANA-PERF-013: a LOB column of the workspace index is not reported, whatever its type', () => {
  for (const column of ['note_text', 'page', 'scan', 'body', 'attachment']) {
    known(`SELECT id FROM documents WHERE TO_VARCHAR(${column}) = 'x';`, `TO_VARCHAR(${column})`);
    known(`SELECT id FROM documents WHERE CAST(${column} AS NVARCHAR(100)) = 'x';`, `CAST(${column} AS NVARCHAR(100))`);
  }
  for (const condition of ["TO_NVARCHAR(note_text) <> 'x'", "'x' < TO_NVARCHAR(note_text)", "TO_NVARCHAR(note_text) LIKE 'x%'", "TO_NVARCHAR(note_text) IN ('x', 'y')", "TO_NVARCHAR(note_text) BETWEEN 'a' AND 'b'"]) {
    known(`SELECT id FROM documents WHERE id > 1 AND (${condition} OR id = 3);`, 'TO_NVARCHAR(note_text)');
  }
});

test('HANA-PERF-013: another column and an unknown column are still reported', () => {
  same("SELECT id FROM documents WHERE TO_VARCHAR(issued_on, 'YYYY') = '2026';", "TO_VARCHAR(issued_on, 'YYYY')");
  same("SELECT id FROM documents WHERE CAST(d_id AS NVARCHAR(9)) = '7';", 'CAST(d_id AS NVARCHAR(9))');
  same("SELECT id FROM papers WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  same("SELECT id FROM documents d WHERE TO_VARCHAR(p.note_text) = 'x';", 'TO_VARCHAR(p.note_text)');
});

test('HANA-PERF-013: a table that the text creates needs no index', () => {
  same(`${DDL}SELECT id FROM drafts WHERE TO_VARCHAR(words) = 'x';`);
  same(`${DDL}SELECT id FROM drafts d WHERE TO_VARCHAR(d.words) = 'x' AND TO_VARCHAR(d.id) = '7';`, 'TO_VARCHAR(d.id)');
  same(`${DDL}SELECT id FROM drafts WHERE TO_DATE(title) = '2026-01-01';`, 'TO_DATE(title)');
  same(`${DDL}DELETE FROM drafts WHERE TO_VARCHAR(words) = 'x';`);
  // the table of the text counts, not the one of another file
  same("CREATE COLUMN TABLE documents (id INTEGER, note_text NVARCHAR(9));\nSELECT id FROM documents WHERE TO_DATE(note_text) = '2026-01-01';", 'TO_DATE(note_text)');
});

test('HANA-PERF-013: LOB columns in each statement', () => {
  known("UPDATE documents SET title = 'x' WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  known("UPDATE documents d SET title = 'x' WHERE TO_VARCHAR(d.note_text) = 'x';", 'TO_VARCHAR(d.note_text)');
  known("DELETE FROM documents WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  known("INSERT INTO papers SELECT id FROM documents WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  known("CREATE VIEW v AS SELECT id FROM documents WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  known("UPDATE d SET title = 'x' FROM documents d, owners o WHERE d.owner_id = o.oid AND TO_VARCHAR(o.bio) = 'x';", 'TO_VARCHAR(o.bio)');
  known("MERGE INTO papers p USING (SELECT * FROM documents WHERE TO_VARCHAR(note_text) = 'x') d ON p.id = d.id WHEN MATCHED THEN UPDATE SET p.a = 1;", 'TO_VARCHAR(note_text)');
  known("SELECT owner_id FROM documents d GROUP BY owner_id HAVING TO_VARCHAR(d.note_text) = 'x';", 'TO_VARCHAR(d.note_text)');
  assert.deepEqual(spans("DELETE FROM documents WHERE TO_VARCHAR(issued_on, 'YYYY') = '2026';", true), ["TO_VARCHAR(issued_on, 'YYYY')"]);
});

test('HANA-PERF-013: LOB columns of joined tables', () => {
  known("SELECT * FROM documents d JOIN owners o ON o.oid = d.owner_id AND TO_VARCHAR(o.bio) = 'x' WHERE TO_VARCHAR(d.note_text) = 'x';", 'TO_VARCHAR(o.bio)', 'TO_VARCHAR(d.note_text)');
  known("SELECT * FROM documents, owners WHERE oid = owner_id AND TO_VARCHAR(bio) = 'x';", 'TO_VARCHAR(bio)');
  // SAP HANA rejects the name when the other table has it, too
  known("SELECT * FROM documents d JOIN papers p ON p.id = d.id WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  same("SELECT * FROM documents a JOIN documents b ON a.id = b.owner_id WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
});

test('HANA-PERF-013: LOB columns through subqueries, WITH queries and views', () => {
  known("SELECT * FROM (SELECT id, note_text AS n FROM documents) s WHERE TO_VARCHAR(s.n) = 'x';", 'TO_VARCHAR(s.n)');
  known("WITH w AS (SELECT note_text FROM documents) SELECT * FROM w WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  known("SELECT * FROM letters WHERE TO_VARCHAR(letter_text) = 'x';", 'TO_VARCHAR(letter_text)');
  same("SELECT * FROM letters WHERE TO_DATE(subject) = '2026-01-01';", 'TO_DATE(subject)');
  known("SELECT * FROM owners o WHERE EXISTS (SELECT 1 FROM documents d WHERE d.owner_id = o.oid AND TO_VARCHAR(o.bio) = 'x' AND TO_VARCHAR(bio) = 'y');", 'TO_VARCHAR(o.bio)', 'TO_VARCHAR(bio)');
  // `papers` may have a column `bio` of its own
  same("SELECT * FROM owners WHERE EXISTS (SELECT 1 FROM papers WHERE TO_VARCHAR(bio) = 'x');", 'TO_VARCHAR(bio)');
  known(`SELECT * FROM "model.Memo" WHERE TO_VARCHAR("words") = 'x';`, 'TO_VARCHAR("words")');
  same(`SELECT * FROM "model.Memo" WHERE TO_DATE("label") = '2026-01-01';`, 'TO_DATE("label")');
});

test('HANA-PERF-013: a name of the select list hides a column in HAVING, not in WHERE', () => {
  known("SELECT TO_VARCHAR(note_text) AS note_text FROM documents WHERE TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
  same("SELECT TO_VARCHAR(id) AS note_text FROM documents GROUP BY id HAVING TO_VARCHAR(note_text) = 'x';", 'TO_VARCHAR(note_text)');
});

test('HANA-PERF-013: every condition of a text is read with its own tables', () => {
  const text = "SELECT id FROM documents WHERE TO_VARCHAR(note_text) = 'x' AND TO_VARCHAR(title) = 'y' AND id IN (SELECT oid FROM owners WHERE TO_VARCHAR(bio) = 'x' AND TO_VARCHAR(oid) = '7') AND TO_VARCHAR(note_text) = 'z';\nSELECT id FROM papers WHERE TO_VARCHAR(note_text) = 'x';";
  assert.deepEqual(spans(text, true), ['TO_VARCHAR(title)', 'TO_VARCHAR(oid)', 'TO_VARCHAR(note_text)']);
});

test('HANA-PERF-013: the embedded SQL of a Classic .hdbview', () => {
  const text = `schema = "S";\nquery = "SELECT id FROM documents WHERE TO_VARCHAR(note_text) = 'x' AND TO_VARCHAR(issued_on, 'YYYY') = '2026'";`;
  assert.deepEqual(spans(text, true, 'hdbview'), ["TO_VARCHAR(issued_on, 'YYYY')"]);
});

test('HANA-PERF-013: LOB columns in SQLScript', () => {
  same(proc("ot = SELECT code FROM :it WHERE TO_NVARCHAR(remark) = :iv_code;"));
  same(proc("ot = SELECT code FROM :it WHERE TO_DATE(code) = '2026-01-01';"), 'TO_DATE(code)');
  known(proc("ot = SELECT title AS code FROM documents WHERE TO_NVARCHAR(note_text) = :iv_code;"), 'TO_NVARCHAR(note_text)');
  // the name may be the variable
  same(proc("DECLARE note_text NCLOB; ot = SELECT title AS code FROM documents WHERE TO_NVARCHAR(note_text) = 'x';"), 'TO_NVARCHAR(note_text)');
});
