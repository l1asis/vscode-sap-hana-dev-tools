/**
 * Report of the layout drill: `npm run drill:layout -- [options]`. A violation does not change the exit code.
 * Spec: docs/specs/diagnostics/conformance-harness.md §5.6
 *
 * --seed <n>          the seed of the generated inputs (default: the one of `npm test`)
 * --invariant <L1-5>  only this invariant
 * --profile <name>    only this profile
 * --limit <n>         violations listed per invariant and profile (default 5, 0 = all)
 * --show <input ID>   one input: its text, and its output and violations under each profile
 */
import { parseArgs } from 'node:util';
import { formatDocument } from '../../src/formatter/dispatch';
import {
  DRILL_PROFILES,
  DRILL_SEED,
  LAYOUT_INVARIANTS,
  drillSources,
  layoutViolationsOf,
  slotInputs,
} from '../helpers/layout-drill';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: String(DRILL_SEED) },
    invariant: { type: 'string' },
    profile: { type: 'string' },
    limit: { type: 'string', default: '5' },
    show: { type: 'string' },
  },
});

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

const seed = Number(values.seed);
const limit = Number(values.limit);
if (!Number.isInteger(seed)) fail(`--seed takes an integer, not ${values.seed}`);
if (!Number.isInteger(limit) || limit < 0) fail(`--limit takes a number of 0 or more, not ${values.limit}`);
const profiles = DRILL_PROFILES.filter((p) => !values.profile || p.name === values.profile);
if (!profiles.length) fail(`--profile takes one of ${DRILL_PROFILES.map((p) => p.name).join(', ')}`);
const invariants = LAYOUT_INVARIANTS.filter((i) => !values.invariant || i === values.invariant);
if (!invariants.length) fail(`--invariant takes one of ${LAYOUT_INVARIANTS.join(', ')}`);
const inputs = [...drillSources(), ...slotInputs(seed)];

if (values.show !== undefined) {
  const input = inputs.find((i) => i.id === values.show) ?? fail(`no input ${JSON.stringify(values.show)}`);
  console.log(`${input.id} (seed ${seed})\n\n${input.text.trimEnd()}`);
  for (const profile of profiles) {
    console.log(`\n--- ${profile.name} ${JSON.stringify(profile.options)}\n`);
    console.log(formatDocument(input.languageId, input.text, profile.options).trimEnd());
    const found = layoutViolationsOf(input, profile).filter((v) => invariants.includes(v.invariant));
    if (found.length) console.log(`\n${found.map((v) => `${v.invariant} line ${v.line}: ${v.detail}`).join('\n')}`);
  }
} else {
  const found = profiles.map((profile) => ({
    profile,
    violations: inputs.flatMap((input) => layoutViolationsOf(input, profile).map((v) => ({ ...v, input: input.id }))),
  }));
  console.log(`Layout drill: ${inputs.length} inputs, seed ${seed}. Violations (inputs with one):\n`);
  const cells = (row: readonly string[]): string => row.map((c, i) => (i ? c.padStart(12) : c.padEnd(14))).join('');
  console.log(cells(['profile', ...invariants]));
  for (const { profile, violations } of found) {
    const counts = invariants.map((i) => {
      const own = violations.filter((v) => v.invariant === i);
      return own.length ? `${own.length} (${new Set(own.map((v) => v.input)).size})` : '0';
    });
    console.log(cells([profile.name, ...counts]));
  }
  for (const invariant of invariants) {
    for (const { profile, violations } of found) {
      const own = violations.filter((v) => v.invariant === invariant);
      if (!own.length) continue;
      const listed = limit ? own.slice(0, limit) : own;
      console.log(`\n${invariant}, ${profile.name}:`);
      for (const v of listed) console.log(`  ${v.input}, line ${v.line}: ${v.detail}`);
      if (listed.length < own.length) console.log(`  ... and ${own.length - listed.length} more (--limit 0 lists all)`);
    }
  }
  console.log(`\nReproduce one: npm run drill:layout -- --seed ${seed} --show "<input>"`);
}
