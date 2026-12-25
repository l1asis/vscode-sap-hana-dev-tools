/**
 * Report of the statement drill: `npm run drill:statements -- [options]`. A diagnostic does not change the exit code.
 * Spec: docs/specs/diagnostics/conformance-harness.md §6.4
 *
 * --seed <n>         the seed of the mixed queries (default: the one of `npm test`)
 * --group <name>     only this group
 * --limit <n>        inputs listed per group (default 5, 0 = all)
 * --show <input ID>  one input: its text and its diagnostics
 */
import { parseArgs } from 'node:util';
import { DRILL_GROUPS, STATEMENT_DRILL_SEED, drillFindings, drillInputs } from '../helpers/statement-drill';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: String(STATEMENT_DRILL_SEED) },
    group: { type: 'string' },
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
const groups = DRILL_GROUPS.filter((g) => !values.group || g === values.group);
if (!groups.length) fail(`--group takes one of ${DRILL_GROUPS.join(', ')}`);

if (values.show !== undefined) {
  const input = groups.flatMap((g) => drillInputs(g, seed)).find((i) => i.id === values.show) ?? fail(`no input ${JSON.stringify(values.show)}`);
  console.log(`${input.id} (seed ${seed})\n\n${input.text}\n\n${drillFindings(input).join('\n') || 'no diagnostic'}`);
} else {
  const results = groups.map((group) => {
    const inputs = drillInputs(group, seed);
    const found = inputs.map((input) => ({ input, findings: drillFindings(input) })).filter((f) => f.findings.length);
    return { group, count: inputs.length, found };
  });
  console.log(`Statement drill, seed ${seed}:\n`);
  const cells = (row: readonly (string | number)[]): string => row.map((c, i) => (i ? String(c).padStart(18) : String(c).padEnd(12))).join('');
  console.log(cells(['group', 'inputs', 'with diagnostics']));
  for (const { group, count, found } of results) console.log(cells([group, count, found.length]));
  for (const { group, found } of results) {
    if (!found.length) continue;
    const listed = limit ? found.slice(0, limit) : found;
    console.log(`\n${group}:`);
    for (const { input, findings } of listed) console.log(`  ${input.id}\n    ${JSON.stringify(input.text)}\n    ${findings.join('\n    ')}`);
    if (listed.length < found.length) console.log(`  ... and ${found.length - listed.length} more (--limit 0 lists all)`);
  }
}
