/**
 * Statement drill for the syntax analyzer: valid query forms, sources, conditions, values, data types, statements and
 * names, each put into every place that allows it. A syntax diagnostic on an input is wrong.
 * `npm run drill:statements` reports the diagnostics for another seed.
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md §6
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { RESERVED } from '../src/formatter/keywords';
import { tokenize } from '../src/formatter/tokenizer';
import { DRILL_GROUPS, STATEMENT_DRILL_SEED, drillFindings, drillInputs, statementInputs } from './helpers/statement-drill';

const REGEXPR = ['LOCATE_REGEXPR', 'OCCURRENCES_REGEXPR', 'REPLACE_REGEXPR', 'SUBSTRING_REGEXPR', 'SUBSTR_REGEXPR'] as const;

/** Inputs with a wrong diagnostic, by reason. Remove an entry once it passes. */
const KNOWN_GAPS: ReadonlyMap<string, string> = new Map([
  // The word before `(` decides that a list is the clause list of a regular expression call
  ...REGEXPR.flatMap((name) =>
    ['create-table', 'create-view', 'insert'].map((place) => [`name/${place}/${name}`, 'a table or view named like a regular expression function'] as const)
  ),
  ['name/implicit-alias/APPLY', '`APPLY` is kept out of the aliases without `AS`: it follows `CROSS` and `OUTER`'],
  ['name/implicit-last-alias/APPLY', '`APPLY` is kept out of the aliases without `AS`: it follows `CROSS` and `OUTER`'],
  ['name/expression/NEW', '`NEW` starts a constructor (`NEW ST_Point(...)`), so `-` has no operand yet'],
  ['name/function/UNTIL', '`UNTIL` starts a condition'],
  ['name/loop-variable/UNTIL', '`UNTIL` starts a condition'],
]);

for (const group of DRILL_GROUPS) {
  test(`statement drill [${group}]: a valid part gets no syntax diagnostic in any place that allows it`, () => {
    const inputs = drillInputs(group);
    const failures: string[] = [];
    const passing: string[] = [];
    for (const input of inputs) {
      const found = drillFindings(input);
      if (KNOWN_GAPS.has(input.id)) {
        if (!found.length) passing.push(input.id);
      } else if (found.length) failures.push(`${input.id} (seed ${STATEMENT_DRILL_SEED})\n${input.text}\n  ${found.join('\n  ')}\n`);
    }
    assert.equal(failures.length, 0, `${failures.length} of ${inputs.length} inputs\n${failures.slice(0, 5).join('\n')}`);
    assert.deepEqual(passing, [], 'remove these entries from KNOWN_GAPS');
  });
}

test('statement drill: every known gap is an input', () => {
  const ids = new Set(DRILL_GROUPS.flatMap((group) => drillInputs(group).map((i) => i.id)));
  assert.deepEqual([...KNOWN_GAPS.keys()].filter((id) => !ids.has(id)), []);
});

test('statement drill: a seed gives the same inputs again, and another seed gives other mixed queries', () => {
  for (const group of DRILL_GROUPS) {
    const inputs = statementInputs(group, 7);
    assert.deepEqual(statementInputs(group, 7), inputs);
    assert.equal(new Set(inputs.map((i) => i.id)).size, inputs.length, `${group}: an ID is used twice`);
  }
  const texts = new Set(statementInputs('mixed', 7).map((i) => i.text));
  const repeated = statementInputs('mixed', 8).filter((i) => texts.has(i.text)).length;
  assert.ok(repeated < texts.size / 20, `${repeated} mixed queries are the same for both seeds`);
});

test('statement drill: its own tables, columns and variables have no reserved name', () => {
  // Keywords of the parts and places are upper case, names are lower case
  const reserved = new Set<string>();
  for (const group of DRILL_GROUPS) {
    for (const { text } of statementInputs(group)) {
      for (const t of tokenize(text)) {
        if (t.type === 'word' && t.text === t.text.toLowerCase() && RESERVED.has(t.text.toUpperCase())) reserved.add(t.text);
      }
    }
  }
  assert.deepEqual([...reserved], []);
});

test('statement drill: a wrong part is found in every place that the analyzer checks', () => {
  // A place that the analyzer does not check would hide every wrong diagnostic; the filter of an association is one
  const unchecked = statementInputs('condition')
    .filter((i) => i.id.endsWith('/comparison'))
    .filter((i) => !drillFindings({ ...i, text: i.text.replace('a >= 1', 'a >= >= 1') }).length)
    .map((i) => i.id);
  assert.deepEqual(unchecked, ['condition/association-filter/comparison']);
});
