/** The blocks and the keywords of an OData service (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-047`, `021`). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { formatDocument } from '../src/formatter/dispatch';
import { DOUBLE_BLOCK_FORMS, ETAG_FORMS, REJECTED_BLOCK_FORMS, VALID_BLOCK_FORMS, WRONG_CASE_FORMS, XSA_CLAUSE_TEXTS, XSA_WRONG_CASE_FORMS } from './helpers/odata-block-forms';

const analyze = (text: string): AnalyzerDiagnostic[] => analyzeDocument({ text, languageId: 'xsodata' });
const ids = (text: string): string[] => analyze(text).map((d) => d.ruleId);
/** The names of the blocks in order, without what is inside of comments. */
const order = (text: string): string[] => text.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '').match(/\b(service|annotations|settings)\b/g) ?? [];

/** `text` after the first QuickFix of the first finding. */
function fixed(text: string): string {
  const [d] = analyze(text);
  assert.deepEqual([d.ruleId, d.fixes.length, d.fixes[0]?.isPreferred], ['HANA-SYN-047', 1, true], text);
  return applyTextEdits(text, d.fixes[0].edits);
}

test('HANA-SYN-047: valid orders have no finding, also with comments between the blocks', () => {
  for (const form of VALID_BLOCK_FORMS) assert.deepEqual(ids(form), [], form);
  assert.deepEqual(ids('service namespace "acme" { "a::T" as "settings"; }\n\nsettings { support null; }'), []);
  assert.deepEqual(ids(''), []);
});

test('HANA-SYN-047: each wrong form is reported on the keyword or the `;`', () => {
  for (const [form, ...marked] of [...REJECTED_BLOCK_FORMS, ...DOUBLE_BLOCK_FORMS]) {
    const found = analyze(form);
    assert.deepEqual(found.map((d) => form.slice(d.start, d.end)), marked, form);
    assert.ok(found.every((d) => d.ruleId === 'HANA-SYN-047' && d.severity === 'error' && d.category === 'syntax'), form);
  }
  const messages = (text: string): string[] => analyze(text).map((d) => d.message);
  assert.deepEqual(messages('service { settings { } };'), [
    "The 'settings' block cannot stand inside of the service. It follows the 'service' block.",
    "No ';' can follow the 'service' block.",
  ]);
  assert.deepEqual(messages('service { } settings { } annotations { }'), ["The 'annotations' block cannot follow the 'settings' block. It stands before it."]);
  assert.deepEqual(messages('; settings { } service { ; } annotations { annotations { } }'), [
    "No ';' can stand before the first block.",
    "The 'settings' block cannot stand before the service. It follows the 'service' block.",
    "No ';' can stand without an entry before it.",
    "The 'annotations' block cannot stand inside of the 'annotations' block. It follows the 'service' block.",
  ]);
  assert.deepEqual(messages('service { } settings { } settings { }'), ["The file has a second 'settings' block. Only one can stand."]);
});

test('HANA-SYN-047: the QuickFixes lead to a valid file, whose order the formatter keeps', () => {
  for (const [form] of REJECTED_BLOCK_FORMS) {
    for (const eol of ['\n', '\r\n']) {
      let text = form.replace(/\n/g, eol);
      const comments = text.match(/\/\/ \w|\/\* \w \*\//g) ?? [];
      for (let left = analyze(text).length; left > 0; left = analyze(text).length) {
        text = fixed(text);
        assert.ok(analyze(text).length < left, `${form}\n->\n${text}`);
      }
      assert.deepEqual(ids(text), [], `${form}\n->\n${text}`);
      assert.deepEqual((text.match(/\/\/ \w|\/\* \w \*\//g) ?? []).sort(), [...comments].sort(), text);
      const formatted = formatDocument('xsodata', text);
      assert.deepEqual(order(formatted), order(text), text);
      assert.deepEqual(ids(formatted), [], formatted);
    }
  }
});

test('HANA-SYN-047: a moved block keeps its lines, and loses its `;` and its indentation', () => {
  const entity = '  "a::T" as "T";\n';
  const cases: readonly (readonly [string, string, string])[] = [
    [
      `service {\n${entity}\n  settings {\n    // empty values\n    support null;\n  };\n}\n`,
      "Move 'settings' after the service",
      `service {\n${entity}}\n\nsettings {\n  // empty values\n  support null;\n}\n`,
    ],
    // the first of the service, before a comment, and behind the annotations with their comment
    [
      `service {\n  settings {\n    support null;\n  }\n\n${entity}} // end\n\nannotations {\n  enable OData4SAP;\n} // SAP\n`,
      "Move 'settings' after the service",
      `service {\n${entity}} // end\n\nannotations {\n  enable OData4SAP;\n} // SAP\n\nsettings {\n  support null;\n}\n`,
    ],
    [
      `service {\n${entity}  annotations { enable OData4SAP; } // SAP\n  ;\n}`,
      "Move 'annotations' after the service",
      `service {\n${entity}  // SAP\n}\n\nannotations { enable OData4SAP; }`,
    ],
    [
      `service {\n${entity}} // end\n\nsettings {\n  support null;\n}\n\nannotations {\n  enable OData4SAP;\n}\n`,
      "Move 'annotations' before 'settings'",
      `service {\n${entity}} // end\n\nannotations {\n  enable OData4SAP;\n}\n\nsettings {\n  support null;\n}\n`,
    ],
    ['service { } settings { } annotations { }', "Move 'annotations' before 'settings'", 'service { } annotations { } settings { }'],
    ['service { "a::T"; settings { }; }', "Move 'settings' after the service", 'service { "a::T"; }\n\nsettings { }'],
    [`service {\n${entity}}\n;\n\nsettings { }\n`, "Remove ';'", `service {\n${entity}}\n\nsettings { }\n`],
    // before the service, with the comment of the file
    ['settings {\n  support null;\n}\n\nservice { }\n', "Move 'settings' after the service", 'service { }\n\nsettings {\n  support null;\n}\n'],
    ['// file\n\nannotations { };\n\nservice { }\nsettings { }\n', "Move 'annotations' after the service", '// file\n\nservice { }\n\nannotations { }\nsettings { }\n'],
    [`service {\n${entity}  ;\n}\n`, "Remove ';'", `service {\n${entity}}\n`],
    // the line comment does not take in what follows the `;`
    ['service { } // a\n; settings { }', "Remove ';'", 'service { } // a\nsettings { }'],
  ];
  for (const [input, title, expected] of cases) {
    // a file of one line does not show its line breaks
    for (const eol of input.includes('\n') ? ['\n', '\r\n'] : ['\n']) {
      const text = input.replace(/\n/g, eol);
      assert.equal(analyze(text)[0].fixes[0].title, title);
      assert.equal(fixed(text), expected.replace(/\n/g, eol));
    }
  }
});

test('HANA-SYN-047: no move when the file has the block twice', () => {
  for (const [form] of DOUBLE_BLOCK_FORMS) assert.ok(analyze(form).every((d) => d.fixes.length === 0), form);
});

test('HANA-SYN-047: silent where the blocks are not certain', () => {
  for (const [text, rule] of [
    ['service { settings { support null; }', 'HANA-SYN-003'],
    ['service { "a::T };\nsettings { };', 'HANA-SYN-001'],
    ['service { }; /* open', 'HANA-SYN-002'],
    ['servce { };', 'HANA-SYN-021'],
  ]) {
    const found = ids(text);
    assert.ok(found.includes(rule) && !found.includes('HANA-SYN-047'), `${text}: ${found}`);
  }
  assert.deepEqual(ids('service { } unknown { };'), []);
});

test('HANA-SYN-047: follows the suppression comments and the setting of the syntax checks', () => {
  assert.deepEqual(ids('service { }\n// hanasql-analyze-disable-next-line HANA-SYN-047\n;'), []);
  assert.deepEqual(analyzeDocument({ text: 'service { };', languageId: 'xsodata', options: { syntax: false } }), []);
});

test('HANA-SYN-021: a keyword in another letter case, with the QuickFix', () => {
  assert.ok(WRONG_CASE_FORMS.length > 50, String(WRONG_CASE_FORMS.length));
  for (const word of 'retain order expand global temporary table scopes read debug admindata add skip created modified by at COUNT max_body_size noDimensionAnnoOnTextProperty'.split(' ')) {
    assert.ok(XSA_WRONG_CASE_FORMS.some((f) => f.keyword === word), word);
  }
  for (const { form, at, word, keyword } of [...WRONG_CASE_FORMS, ...XSA_WRONG_CASE_FORMS]) {
    const found = analyze(form).filter((d) => d.category === 'syntax');
    assert.deepEqual(found.map((d) => [d.ruleId, d.severity, d.start, form.slice(d.start, d.end)]), [['HANA-SYN-021', 'error', at, word]], form);
    assert.equal(found[0].message, `Unknown keyword '${word}' in .xsodata: keywords are case-sensitive. Did you mean '${keyword}'?`);
    const right = applyTextEdits(form, found[0].fixes[0].edits);
    assert.equal(right, form.slice(0, at) + keyword + form.slice(at + word.length));
    assert.deepEqual(analyze(right).filter((d) => d.category === 'syntax'), []);
  }
  // both keywords of XS Advanced, a block in the wrong place too, and names and comments, which are free
  assert.deepEqual(ids('service { } settings { Hints null; limits Max_Records = 5; }'), ['HANA-SYN-021', 'HANA-SYN-021']);
  assert.deepEqual(ids('service { Settings { } }'), ['HANA-SYN-047', 'HANA-SYN-021']);
  assert.deepEqual(ids('service { "SERVICE" as "As"; /* AS */ } // SETTINGS\n'), []);
});

test('HANA-SYN-021: `etag` is no keyword, and its QuickFix writes `concurrencytoken`', () => {
  for (const { form, at } of ETAG_FORMS) {
    const word = form.slice(at, at + 4);
    const found = analyze(form);
    assert.deepEqual(found.map((d) => [d.ruleId, d.severity, d.start, d.end]), [['HANA-SYN-021', 'error', at, at + 4]], form);
    assert.equal(found[0].message, `Unknown keyword '${word}' in .xsodata. Did you mean 'concurrencytoken'?`);
    assert.deepEqual(found[0].fixes.map((f) => [f.title, f.isPreferred]), [["Replace with 'concurrencytoken'", true]]);
    const right = applyTextEdits(form, found[0].fixes[0].edits);
    assert.equal(right, `${form.slice(0, at)}concurrencytoken${form.slice(at + 4)}`);
    assert.deepEqual(ids(right), []);
  }
  // names and comments
  assert.deepEqual(ids('service { "a::etag" as "etag" concurrencytoken ("etag"); /* etag */ } // etag\n'), []);
});

test('the clauses that the guides do not describe have no findings, and the formatter changes only their layout', () => {
  const code = (text: string): string => text.replace(/\s+/g, '');
  for (const text of XSA_CLAUSE_TEXTS) {
    assert.deepEqual(ids(text), [], text);
    for (const maxLineLength of [0, 60, 120]) {
      const out = formatDocument('xsodata', text, { maxLineLength });
      assert.equal(code(out), code(text));
      assert.deepEqual(ids(out), [], out);
      assert.equal(formatDocument('xsodata', out, { maxLineLength }), out, 'idempotent');
    }
  }
});
