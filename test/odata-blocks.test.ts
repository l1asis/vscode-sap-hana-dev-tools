/** The order of the blocks of an OData service (`docs/specs/diagnostics/syntax-rules.md` `HANA-SYN-047`). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { applyTextEdits, type AnalyzerDiagnostic } from '../src/analyzer/types';
import { formatDocument } from '../src/formatter/dispatch';
import { REJECTED_BLOCK_FORMS, UNREPORTED_BLOCK_FORMS, VALID_BLOCK_FORMS } from './helpers/odata-block-forms';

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
  for (const [form, ...marked] of REJECTED_BLOCK_FORMS) {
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
});

test('HANA-SYN-047: the QuickFixes lead to a valid file, whose order the formatter keeps', () => {
  for (const [form, ...marked] of REJECTED_BLOCK_FORMS) {
    for (const eol of ['\n', '\r\n']) {
      let text = form.replace(/\n/g, eol);
      const comments = text.match(/\/\/ \w|\/\* \w \*\//g) ?? [];
      for (let left = marked.length; left > 0; left--) {
        assert.equal(analyze(text).length, left, `${form}\n->\n${text}`);
        text = fixed(text);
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
  for (const text of ['service { settings { } } settings { }', 'service { settings { } settings { } }', 'service { } annotations { } settings { } annotations { }']) {
    const found = analyze(text);
    assert.ok(found.length > 0 && found.every((d) => d.ruleId === 'HANA-SYN-047' && d.fixes.length === 0), text);
  }
});

test('HANA-SYN-047: silent where the blocks are not certain, and on what the spec leaves out', () => {
  for (const [text, rule] of [
    ['service { settings { support null; }', 'HANA-SYN-003'],
    ['service { "a::T };\nsettings { };', 'HANA-SYN-001'],
    ['service { }; /* open', 'HANA-SYN-002'],
    ['servce { };', 'HANA-SYN-021'],
  ]) {
    const found = ids(text);
    assert.ok(found.includes(rule) && !found.includes('HANA-SYN-047'), `${text}: ${found}`);
  }
  for (const form of UNREPORTED_BLOCK_FORMS) assert.deepEqual(ids(form), [], form);
  assert.deepEqual(ids('service { } unknown { };'), []);
});

test('HANA-SYN-047: follows the suppression comments and the setting of the syntax checks', () => {
  assert.deepEqual(ids('service { }\n// hanasql-analyze-disable-next-line HANA-SYN-047\n;'), []);
  assert.deepEqual(analyzeDocument({ text: 'service { };', languageId: 'xsodata', options: { syntax: false } }), []);
});
