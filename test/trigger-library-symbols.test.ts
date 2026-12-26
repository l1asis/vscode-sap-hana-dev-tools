/**
 * The transition rows and tables of a trigger and the variables of a library as SQLScript symbols
 * (`docs/specs/diagnostics/sql-intellisense.md` §8.2): rename, references, definition, highlight, hover, semantic
 * tokens, completion, and the rules that read them (`type-rules.md`, `performance-rules.md` `HANA-LINT-008`).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { getSqlScriptSymbolHover } from '../src/analyzer/sqlscript-hover';
import {
  findSqlScriptDefinition,
  findSqlScriptHighlights,
  findSqlScriptReferences,
  prepareSqlScriptRename,
  renameSqlScriptSymbol,
} from '../src/analyzer/sqlscript-rename';
import { resolveSqlScriptSymbols } from '../src/analyzer/sqlscript-symbols';
import type { AnalyzerOptions } from '../src/analyzer/types';
import { sqlSemanticTokens } from '../src/sql/sql-tokens';
import { getWorkspaceCompletions, getWorkspaceHover } from '../src/sql/workspace-intellisense';

const INDEX = new SchemaIndex();
for (const [path, text] of Object.entries({
  'orders.hdbtable': 'COLUMN TABLE orders (id INTEGER, amount DECIMAL(5, 2), due DATE)',
  'v_orders.hdbview': 'VIEW v_orders (id, due) AS SELECT id, due FROM orders',
})) {
  INDEX.set(path, extractSchemaContent({ text, languageId: path.split('.')[1], file: path, root: '', path }));
}

/** The text with the cursor `|` taken out, and its offset. */
function cursor(marked: string): { text: string; offset: number } {
  const offset = marked.indexOf('|');
  return { text: marked.slice(0, offset) + marked.slice(offset + 1), offset };
}

/** The offset of the `nth` `needle`. */
function at(text: string, needle: string, nth = 0): number {
  let i = -1;
  for (let n = 0; n <= nth; n++) i = text.indexOf(needle, i + 1);
  assert.ok(i >= 0, `'${needle}' #${nth} not found`);
  return i;
}

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split('\n').length;

/** `<rule> <text>@<line>` of the findings of the rules `ids`, in text order. */
function findings(text: string, ids: RegExp, options: Partial<AnalyzerOptions> = {}, index?: SchemaIndex): string[] {
  return analyzeDocument({ languageId: 'hanasql', text, options: { ...options, ...(index ? { schemaIndex: index } : {}) } })
    .filter((d) => ids.test(d.ruleId))
    .sort((a, b) => a.start - b.start)
    .map((d) => `${d.ruleId.replace('HANA-LINT-', '')} ${text.slice(d.start, d.end)}@${lineOf(text, d.start)}`);
}

/** The text after the rename of the symbol at `offset`, and the labels that ask for confirmation. */
function renamed(text: string, offset: number, name: string): { text: string; labels: string[] } {
  const r = renameSqlScriptSymbol(text, offset, name);
  assert.ok(r && 'edits' in r, JSON.stringify(r));
  let out = text;
  for (const e of [...r.edits].sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.newText + out.slice(e.end);
  return { text: out, labels: r.edits.flatMap((e) => e.confirmation ?? []) };
}

const trigger = (body: string, referencing = 'NEW ROW new_row, OLD ROW AS old_row', table = 'orders'): string =>
  `CREATE TRIGGER log_change AFTER UPDATE ON ${table}\nREFERENCING ${referencing} FOR EACH ROW\nBEGIN\n${body}\nEND;`;

const LIBRARY = [
  'CREATE LIBRARY limits AS BEGIN',
  '  PUBLIC VARIABLE max_rows CONSTANT INT = 100;',
  '  PRIVATE VARIABLE hits INT;',
  '  PUBLIC FUNCTION capped (i INT) RETURNS r INT AS BEGIN',
  '    hits = :hits + 1;',
  '    r = CASE WHEN :i > :max_rows THEN :max_rows ELSE :i END;',
  '  END;',
  '  PUBLIC PROCEDURE other (IN max_rows INT, OUT o INT) AS BEGIN',
  '    o = :max_rows + :hits;',
  '  END;',
  'END;',
].join('\n');

// ---------------------------------------------------------------------------
// Trigger transitions
// ---------------------------------------------------------------------------

test('transitions: features work from the declaration and from each reference', () => {
  const text = trigger('  INSERT INTO change_log VALUES (:new_row.id, :old_row.amount);\n  new_row.amount = :NEW_ROW.amount + 1;');
  const starts = [at(text, 'new_row'), at(text, ':new_row') + 1, at(text, 'new_row.amount'), at(text, ':NEW_ROW') + 1];
  for (const offset of starts) {
    assert.deepEqual(findSqlScriptReferences(text, offset, true).map((r) => r.start), starts);
    assert.deepEqual(findSqlScriptReferences(text, offset, false).map((r) => r.start), starts.slice(1));
    assert.equal(findSqlScriptDefinition(text, offset)?.start, starts[0]);
    assert.deepEqual(findSqlScriptHighlights(text, offset).map((h) => h.kind), ['write', 'read', 'write', 'read']);
    const prepared = prepareSqlScriptRename(text, offset);
    assert.ok(prepared && 'placeholder' in prepared && prepared.placeholder.toLowerCase() === 'new_row');
    const r = renamed(text, offset, 'n');
    assert.deepEqual(r.labels, []);
    assert.match(r.text, /NEW ROW n, OLD ROW AS old_row/);
    assert.match(r.text, /VALUES \(:n\.id, :old_row\.amount\);\n {2}n\.amount = :n\.amount \+ 1;/);
  }
  assert.equal(getSqlScriptSymbolHover(text, starts[1])?.markdown, '```hanasql\n(NEW ROW) :new_row ON orders\n```');
  assert.equal(getSqlScriptSymbolHover(text, at(text, ':old_row'))?.markdown, '```hanasql\n(OLD ROW) :old_row ON orders\n```');
});

test('transitions: names like NEW, delimited names, headerless triggers and qualified tables', () => {
  const text = 'TRIGGER "T" INSTEAD OF UPDATE ON "app"."V"\nREFERENCING OLD ROW OLD, NEW ROW NEW, NEW TABLE "NewTab"\nBEGIN\n  UPDATE t SET a = :NEW.a WHERE a = :OLD.a;\n  SELECT COUNT(*) FROM :"NewTab";\nEND';
  const table = resolveSqlScriptSymbols(text);
  assert.deepEqual(
    table.symbols.map((s) => `${s.kind} ${s.name} ${s.detail.transition?.records} ${s.detail.transition?.shape} ${table.occurrences.filter((o) => o.symbol === s).length}`),
    ['transition OLD OLD ROW 2', 'transition NEW NEW ROW 2', 'transition NewTab NEW TABLE 2']
  );
  assert.equal(getSqlScriptSymbolHover(text, at(text, ':"NewTab"'))?.markdown, '```hanasql\n(NEW TABLE) :"NewTab" ON "app"."V"\n```');
  // the trigger's table is a database object
  const name = prepareSqlScriptRename(text, at(text, '"V"'));
  assert.deepEqual(name, { error: 'Renaming database objects needs the workspace index.' });
});

test('transitions: a name that an inner block hides, and rename conflicts', () => {
  const text = trigger('  DECLARE lv INT;\n  BEGIN\n    DECLARE new_row INT = 1;\n    lv = :new_row;\n  END;\n  lv = :new_row.id;');
  assert.deepEqual(findSqlScriptReferences(text, at(text, 'new_row'), true).map((r) => lineOf(text, r.start)), [2, 9]);
  assert.deepEqual(renameSqlScriptSymbol(text, at(text, 'new_row'), 'old_row'), { error: "'old_row' is already declared in this block." });
  assert.deepEqual(renameSqlScriptSymbol(text, at(text, 'new_row'), 'lv'), { error: "'lv' is already declared in this block." });
  // without REFERENCING there is nothing to resolve
  const plain = 'CREATE TRIGGER t AFTER INSERT ON orders FOR EACH ROW BEGIN INSERT INTO l VALUES (:new_row.id); END;';
  assert.deepEqual(resolveSqlScriptSymbols(plain).symbols, []);
  assert.deepEqual(prepareSqlScriptRename(plain, at(plain, 'new_row')), { error: "No declaration of 'new_row' is visible here." });
});

test('transitions: an incomplete REFERENCING list gives the entries before the gap', () => {
  const names = (referencing: string): string[] => resolveSqlScriptSymbols(trigger('', referencing)).symbols.map((s) => s.name);
  assert.deepEqual(names('NEW ROW a, OLD ROW'), ['A']);
  assert.deepEqual(names('NEW ROW a, OLD'), ['A']);
  assert.deepEqual(names(''), []);
});

test('transitions: columns of the trigger table in completion and hover', () => {
  const complete = (marked: string): string[] | undefined => {
    const { text, offset } = cursor(marked);
    return getWorkspaceCompletions(text, offset, INDEX, false)?.map((c) => c.insertText.toUpperCase());
  };
  assert.deepEqual(complete(trigger('  INSERT INTO change_log VALUES (:new_row.|);')), ['ID', 'AMOUNT', 'DUE']);
  assert.deepEqual(complete(trigger('  INSERT INTO change_log VALUES (:n.|);', 'NEW ROW n', 'v_orders')), ['ID', 'DUE']);
  assert.deepEqual(complete(trigger('  SELECT t.| FROM :nt AS t;', 'NEW TABLE nt')), ['ID', 'AMOUNT', 'DUE']);
  assert.equal(complete(trigger('  INSERT INTO change_log VALUES (:n.|);', 'NEW ROW n', 'unknown_table')), undefined);

  const text = trigger('  INSERT INTO change_log VALUES (:new_row.amount);');
  assert.match(getWorkspaceHover(text, at(text, 'amount'), INDEX)?.markdown ?? '', /AMOUNT DECIMAL\(5, 2\)/i);
});

test('transitions: rules use the columns of the trigger table', () => {
  const rules = /^HANA-LINT-(?:40[178]|41[125])$/;
  const row = trigger(
    [
      "  new_row.id = 'abc';", // 4: 408
      '  new_row.amount = 12345;', // 5: 408
      "  new_row.due = '2024-01-31';",
      '  new_row.nope = 1;', // a field the rule does not know
      '  SELECT n.id, new_row.id INTO lv FROM customers AS n;',
    ].join('\n')
  );
  assert.deepEqual(findings(row, rules, {}, INDEX), ["408 'abc'@4", '408 12345@5']);
  assert.deepEqual(findings(row, rules), [], 'without the index, nothing is known of the table');

  const rows = trigger(
    [
      '  DECLARE lv INT;',
      '  SELECT COUNT(*) INTO lv FROM :nt WHERE id > 1;',
      '  SELECT COUNT(*) INTO lv FROM :nt WHERE idd > 1;', // 6: 415
      '  lv = :nt + 1;', // 7: 407
    ].join('\n'),
    'NEW TABLE nt'
  );
  assert.deepEqual(findings(rows, rules, {}, INDEX), ['415 idd@6', '407 nt@7']);
  assert.deepEqual(findings(rows, rules), ['407 nt@7']);
});

test('transitions: no new findings from the other rules', () => {
  const text = trigger(
    [
      '  SELECT new_row.id FROM customers AS new_row;', // the alias
      '  INSERT INTO change_log VALUES (:old_row.id);',
    ].join('\n')
  );
  assert.deepEqual(findings(text, /^HANA-(?:LINT-00[4-8]|LINT-4|STYLE)/, { namingConventions: 'importExport' }, INDEX), []);
  // an unused transition is no unused variable
  assert.deepEqual(findings(trigger('  INSERT INTO change_log VALUES (1);'), /^HANA-LINT-00[4-7]/), []);
  // a transition table without `:` reads a database table
  const bare = trigger('  INSERT INTO change_log SELECT id FROM nt;', 'NEW TABLE nt');
  assert.deepEqual(findings(bare, /008/), ['008 nt@4']);
});

// ---------------------------------------------------------------------------
// Library variables
// ---------------------------------------------------------------------------

test('library variables: features work from the declaration and from each member', () => {
  const lines = [2, 6, 6];
  const starts = [at(LIBRARY, 'max_rows'), at(LIBRARY, ':max_rows') + 1, at(LIBRARY, ':max_rows', 1) + 1];
  for (const offset of starts) {
    assert.deepEqual(findSqlScriptReferences(LIBRARY, offset, true).map((r) => lineOf(LIBRARY, r.start)), lines);
    assert.equal(findSqlScriptDefinition(LIBRARY, offset)?.start, starts[0]);
    assert.deepEqual(findSqlScriptHighlights(LIBRARY, offset).map((h) => h.kind), ['write', 'read', 'read']);
    assert.ok('placeholder' in (prepareSqlScriptRename(LIBRARY, offset) ?? {}));
  }
  const r = renamed(LIBRARY, starts[0], 'row_limit');
  assert.deepEqual(r.labels, ["Changes the public members of the library: references '<library>:max_rows' are not updated"]);
  assert.match(r.text, /VARIABLE row_limit CONSTANT/);
  assert.match(r.text, /:i > :row_limit THEN :row_limit ELSE/);
  assert.match(r.text, /other \(IN max_rows INT.*\n {4}o = :max_rows \+/, 'the parameter of the other member keeps its name');
  // a private variable has no references outside
  assert.deepEqual(renamed(LIBRARY, at(LIBRARY, 'hits'), 'n_hits').labels, []);

  assert.equal(getSqlScriptSymbolHover(LIBRARY, starts[1])?.markdown, '```hanasql\n(PUBLIC VARIABLE) :max_rows CONSTANT INT = 100\n```');
  assert.match(getSqlScriptSymbolHover(LIBRARY, at(LIBRARY, 'hits'))?.markdown ?? '', /\(PRIVATE VARIABLE\) :hits INT/);
});

test('library variables: the last write of the hover is one of the same member', () => {
  assert.match(getSqlScriptSymbolHover(LIBRARY, at(LIBRARY, ':hits', 1))?.markdown ?? '', /^```hanasql\n\(PRIVATE VARIABLE\) :hits INT\n```$/);
  const text = 'CREATE LIBRARY l AS BEGIN\n  PRIVATE VARIABLE v INT;\n  PUBLIC PROCEDURE p (OUT o INT) AS BEGIN\n    v = 1;\n    o = :v;\n  END;\nEND;';
  assert.match(getSqlScriptSymbolHover(text, at(text, ':v'))?.markdown ?? '', /Last assignment above, line 4: `v = 1`/);
});

test('library variables: a name that hides one in a member is a symbol of its own', () => {
  const text = [
    'LIBRARY "app::lib" AS BEGIN',
    '  PUBLIC VARIABLE v INT;',
    '  PUBLIC PROCEDURE param (IN v INT, OUT o INT) AS BEGIN o = :v; END;',
    '  PUBLIC PROCEDURE local (OUT o INT) AS BEGIN',
    '    DECLARE v INT = 1;',
    '    o = :v;',
    '  END;',
    '  PUBLIC PROCEDURE loops (OUT o INT) AS BEGIN',
    '    FOR v IN 1 .. 3 DO o = :v; END FOR;',
    '    o = :v;', // 10: the library variable again
    '  END;',
    '  PUBLIC PROCEDURE query (OUT o INT) AS BEGIN',
    '    v = SELECT 1 AS a FROM dummy;',
    '    o = :v.a[1];',
    '  END;',
    '  PUBLIC PROCEDURE writes (IN i INT) AS BEGIN',
    '    v = :i;', // 17
    '  END;',
    'END',
  ].join('\n');
  const table = resolveSqlScriptSymbols(text);
  assert.deepEqual(
    table.symbols.filter((s) => s.name === 'V').map((s) => `${s.kind} ${table.occurrences.filter((o) => o.symbol === s).map((o) => lineOf(text, o.start)).join(',')}`),
    ['library-variable 2,10,17', 'parameter 3,3', 'variable 5,6', 'loop-variable 9,9', 'table-variable 13,14']
  );
  assert.deepEqual(renameSqlScriptSymbol(text, at(text, ':v;', 3), 'o'), { error: "'o' is declared in an inner block and would hide the renamed symbol at line 10." });
});

test('library variables: one library of a script does not see another, and no routine outside sees any', () => {
  const text = [
    'CREATE LIBRARY a AS BEGIN',
    '  PUBLIC VARIABLE v INT;',
    '  PUBLIC PROCEDURE p () AS BEGIN v = 1; END;',
    'END;',
    'CREATE LIBRARY b AS BEGIN',
    '  PUBLIC PROCEDURE p () AS BEGIN v = 1; END;',
    'END;',
    'DO BEGIN v = 1; END;',
  ].join('\n');
  assert.deepEqual(findSqlScriptReferences(text, at(text, 'v INT'), true).map((r) => lineOf(text, r.start)), [2, 3]);
  assert.deepEqual(findings(text, /405/), ['405 v@6', '405 v@8']);
  // a variable after the members, reported by HANA-SYN-028, and one without access mode still resolve
  const late = 'CREATE LIBRARY a AS BEGIN\n  VARIABLE w INT;\n  PUBLIC PROCEDURE p () AS BEGIN v = 1; w = 2; END;\n  PUBLIC VARIABLE v INT;\nEND;';
  assert.deepEqual(findings(late, /405/), []);
  // outside of every body, other names still give nothing
  assert.equal(prepareSqlScriptRename(LIBRARY, at(LIBRARY, 'PUBLIC')), null);
});

test('library variables: <library>:<member> is no occurrence, also where a symbol has its name', () => {
  const library = [
    'LIBRARY l AS BEGIN',
    '  PUBLIC VARIABLE v INT;',
    '  PUBLIC PROCEDURE p (OUT o INT) AS BEGIN',
    '    o = :v + l:v + other:v + "l":"V";',
    '    l:v = 2;',
    '    other:v = :v;',
    '  END;',
    'END',
  ].join('\n');
  assert.deepEqual(findSqlScriptReferences(library, at(library, 'v INT'), true).map((r) => lineOf(library, r.start)), [2, 4, 6]);

  const proc = 'PROCEDURE q (OUT o INT) AS BEGIN\n  USING l AS u;\n  DECLARE v INT = u:v;\n  v = l:v + :v;\n  u:v = :v + y;\n  o = :v;\nEND';
  assert.deepEqual(findSqlScriptReferences(proc, at(proc, 'v INT'), true).map((r) => lineOf(proc, r.start)), [3, 4, 4, 5, 6]);
  assert.equal(
    renamed(proc, at(proc, 'v INT'), 'w').text,
    'PROCEDURE q (OUT o INT) AS BEGIN\n  USING l AS u;\n  DECLARE w INT = u:v;\n  w = l:v + :w;\n  u:v = :w + y;\n  o = :w;\nEND'
  );
  // neither part of a member is a symbol to rename here: the workspace index renames them (§8.10)
  for (const offset of [at(proc, 'u:v') + 2, at(proc, 'l:v'), at(proc, 'u:v', 1)]) {
    assert.deepEqual(prepareSqlScriptRename(proc, offset), { error: 'Renaming database objects needs the workspace index.' });
  }
});

test('library variables: the rules that read them', () => {
  const text = [
    'CREATE LIBRARY limits AS BEGIN',
    '  PUBLIC VARIABLE max_rows CONSTANT INT = 100;',
    "  PUBLIC VARIABLE rate CONSTANT INT = 'abc';", // 3: 408
    '  PRIVATE VARIABLE code VARCHAR(2);',
    '  PRIVATE VARIABLE hits INT;',
    '  PUBLIC PROCEDURE p (IN it TABLE (a INT), OUT o INT) AS BEGIN',
    '    max_rows = 5;', // 7: 401
    '    hits = :it;', // 8: 407
    "    hits = 'x';", // 9: 408
    "    code = 'too long';", // no finding: no guide says that the length is checked
    '    missing = 1;', // 11: 405
    '    SIGNAL no_condition;', // 12: 406
    '    lt = SELECT a FROM :it;',
    '    o = :lt + 1;', // 14: 407
    '    INSERT INTO :lt VALUES (1, 2);', // 15: 412
    '    SELECT COUNT(*) INTO o FROM :it WHERE b = 1;', // 16: 415
    '    SELECT COUNT(*) INTO o FROM :it WHERE hits = 1;', // no finding: the variable
    '  END;',
    '  PUBLIC PROCEDURE q (IN max_rows INT) AS BEGIN',
    '    max_rows = 5;', // no finding: the parameter
    '  END;',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(text, /^HANA-LINT-4/), [
    "408 'abc'@3", '401 max_rows@7', '407 it@8', "408 'x'@9", '405 missing@11', '406 no_condition@12', '407 lt@14', '412 2@15', '415 b@16',
  ]);
});

test('library variables: no new findings from the other rules', () => {
  const text = [
    'CREATE LIBRARY l AS BEGIN',
    '  PUBLIC VARIABLE status INT;',
    '  PRIVATE VARIABLE unused INT;',
    '  PUBLIC PROCEDURE p (OUT o INT) AS BEGIN',
    '    DECLARE status INT = 1;', // hides the library variable
    '    o = :status;',
    '  END;',
    '  PUBLIC PROCEDURE q (OUT o INT) AS BEGIN',
    '    SELECT COUNT(status) INTO o FROM orders WHERE status = 1;', // the column
    '  END;',
    'END;',
  ].join('\n');
  assert.deepEqual(findings(text, /^HANA-LINT-(?:00[4-8]|4)/), []);
  const style = analyzeDocument({ languageId: 'hanasql', text, options: { namingConventions: 'custom', namingPrefixes: { localScalarVariable: 'lv_', constant: 'lc_' } } });
  assert.deepEqual(style.filter((d) => d.category === 'style' && d.ruleId.startsWith('HANA-STYLE-10')).map((d) => lineOf(text, d.start)), [5]);
});

// ---------------------------------------------------------------------------
// Semantic tokens
// ---------------------------------------------------------------------------

test('semantic tokens: transitions and library variables', () => {
  const show = (text: string, name: RegExp): string[] => {
    const lines = text.split('\n');
    return sqlSemanticTokens(text)
      .map((t) => `${[t.type, ...t.modifiers].join('.')} ${lines[t.line].slice(t.character, t.character + t.length)}`)
      .filter((t) => name.test(t));
  };
  assert.deepEqual(show(trigger('  new_row.id = 1;\n  SELECT COUNT(*) FROM :nt WHERE id = :new_row.id;', 'NEW ROW new_row, NEW TABLE nt'), /new_row|nt$/), [
    'variable.declaration new_row', 'sqlTableVariable.declaration nt', 'variable.modification new_row', 'sqlTableVariable :nt', 'variable :new_row',
  ]);
  assert.deepEqual(show(LIBRARY, /max_rows|hits/), [
    'variable.declaration.readonly max_rows', 'variable.declaration hits', 'variable.modification hits', 'variable :hits',
    'variable.readonly :max_rows', 'variable.readonly :max_rows', 'parameter.declaration max_rows', 'parameter :max_rows', 'variable :hits',
  ]);
});
