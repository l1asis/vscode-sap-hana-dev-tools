/**
 * The map of SAP HANA error codes to analyzer rules stays consistent.
 * Spec: docs/specs/diagnostics/error-codes.md §10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

const DIAGNOSTICS = path.join(REPO_ROOT, 'docs/specs/diagnostics');
const SPEC = fs.readFileSync(path.join(DIAGNOSTICS, 'error-codes.md'), 'utf8');

const CLASSES = new Set(['source', 'index']);
const STATUSES = new Set(['reported', 'partly', 'planned', 'by design', 'not planned']);

/** The text of a `## <n>.` section up to the next `## ` heading. */
function section(n: number): string {
  const start = SPEC.indexOf(`\n## ${n}. `);
  assert.ok(start >= 0, `section ${n} exists`);
  const end = SPEC.indexOf('\n## ', start + 1);
  return SPEC.slice(start, end < 0 ? undefined : end);
}

/** The body rows of the first table of a section, as trimmed cells. */
function tableRows(text: string): string[][] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('|'))
    .slice(2)
    .map((l) => l.slice(1, -1).split('|').map((c) => c.trim()));
}

interface Row {
  code: number;
  type: string;
  cls: string;
  status: string;
  rules: string[];
}

const ROWS: Row[] = tableRows(section(5)).map(([code, type, , cls, , status, rules]) => ({
  code: Number(code),
  type: type.replace(/`/g, ''),
  cls,
  status,
  rules: [...rules.matchAll(/`([^`]+)`/g)].map((m) => m[1]),
}));

/** Every rule ID that a diagnostics spec other than this one names. */
const KNOWN_RULES = new Set(
  fs
    .readdirSync(DIAGNOSTICS)
    .filter((f) => f.endsWith('.md') && f !== 'error-codes.md')
    .flatMap((f) => [...fs.readFileSync(path.join(DIAGNOSTICS, f), 'utf8').matchAll(/\bHANA-[A-Z]+-\d{3}\b/g)].map((m) => m[0])),
);

test('error codes: §5 lists codes in ascending order, each once, of the SQL and SQLScript types', () => {
  assert.ok(ROWS.length > 100, 'the table is read');
  for (let i = 1; i < ROWS.length; i++) assert.ok(ROWS[i - 1].code < ROWS[i].code, `${ROWS[i].code} after ${ROWS[i - 1].code}`);
  for (const r of ROWS) assert.match(r.type, /^(?:ERR|WRN|ERROR)_SQL/, `${r.code} is in the scope`);
});

test('error codes: every row has a class and a status of §3', () => {
  for (const r of ROWS) {
    assert.ok(CLASSES.has(r.cls), `${r.code}: class '${r.cls}'`);
    assert.ok(STATUSES.has(r.status), `${r.code}: status '${r.status}'`);
  }
});

test('error codes: §3 counts the rows of §5', () => {
  const text = section(3);
  const count = (name: string): number => Number(new RegExp(`^\\| \`${name}\` \\|.*\\| (\\d+) \\|$`, 'm').exec(text)?.[1]);
  for (const cls of ['source', 'index']) assert.equal(count(cls), ROWS.filter((r) => r.cls === cls).length, cls);
  for (const status of STATUSES) assert.equal(count(status), ROWS.filter((r) => r.status === status).length, status);
  assert.ok(text.includes(`Each of the ${ROWS.length} codes`));
});

test('error codes: every rule named exists, reported rows name one and planned rows none', () => {
  for (const r of ROWS) {
    for (const rule of r.rules) {
      if (rule.endsWith('-*')) assert.ok([...KNOWN_RULES].some((k) => k.startsWith(rule.slice(0, -1))), `${r.code}: ${rule}`);
      else assert.ok(KNOWN_RULES.has(rule), `${r.code}: ${rule} is a rule of a diagnostics spec`);
    }
    if (r.status === 'reported' || r.status === 'partly') assert.ok(r.rules.length > 0, `${r.code} names its rule`);
    if (r.status === 'planned') assert.deepEqual(r.rules, [], `${r.code} is planned and names no rule`);
  }
});

test('error codes: §8 holds every planned code, and only planned or partly ones', () => {
  const planned = new Set(
    tableRows(section(8)).flatMap(([, codes]) => codes.split(',').map((c) => Number(c.trim()))),
  );
  const byCode = new Map(ROWS.map((r) => [r.code, r]));
  for (const r of ROWS) if (r.status === 'planned') assert.ok(planned.has(r.code), `${r.code} is in §8`);
  for (const code of planned) {
    const status = byCode.get(code)?.status;
    assert.ok(status === 'planned' || status === 'partly', `§8 code ${code} is planned or partly (${status})`);
  }
});
