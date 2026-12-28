/** The development tools of `scripts/perf/`: their texts, their runs in a worker and their reports. */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { REPO_ROOT } from './helpers/samples';

interface Source {
  readonly name: string;
  readonly languageId: string;
  readonly text: string;
}
interface Edit {
  readonly kind: 'remove' | 'double' | 'cut';
  readonly at: number;
  readonly length: number;
}
interface Job {
  readonly source: number;
  readonly edit?: Edit;
}
interface Result {
  readonly job?: Job;
  readonly operation: string;
  readonly kind: string;
  readonly value?: string;
}

const tool = <T>(name: string): T => require(path.join(REPO_ROOT, 'scripts', 'perf', name)) as T;
const texts = tool<{
  KINDS: Record<string, { languageId: string; maxKb?: number }>;
  generate(kind: string, kb: number): string;
  editedText(source: Source, edit?: Edit): string;
  describe(source: Source, edit?: Edit): string;
}>('texts.js');
const { runJobs } = tool<{
  runJobs(o: Record<string, unknown> & { onResult(r: Result): void }): Promise<{ runs: number; jobs: number }>;
}>('runner.js');
const { fuzzJobs, parsePart } = tool<{ fuzzJobs(s: Source[]): Job[]; parsePart(v: string): { part: number; of: number } }>('fuzz.js');
const { compareJobs, differences, firstDifference } = tool<{
  compareJobs(s: Source[]): Job[];
  differences(builds: { dir: string }[], s: Source[], j: Job[], operations: string[], workers: number): Promise<{ outputs: number; different: { operation: string; base?: string; build?: string }[] }>;
  firstDifference(a: string, b: string): string;
}>('compare.js');
const { growth } = tool<{ growth(points: { kb: number; ms: number }[]): number | undefined }>('scale.js');
const { OPERATIONS, parseCommand } = tool<{ OPERATIONS: string[]; parseCommand(tool: string, args: string[]): { options: Record<string, unknown>; names: string[] } }>('index.js');
const { operationsOf } = tool<{ operationsOf(build: string): { operations: Record<string, unknown> } }>('operations.js');

const TABLE: Source = { name: 'a.hdbtable', languageId: 'hdbtable', text: 'table.columns = [\n  { name = "A"; }\n];' };

/** A build whose formatter changes its output, never ends or fails, by the text that it gets. */
function fakeBuild(t: { after(f: () => void): void }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-perf-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (module: string, code: string): void => {
    const file = path.join(dir, 'out', 'src', `${module}.js`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, code);
  };
  write('analyzer/dispatch', `exports.ANALYZER_LANGUAGES = ['x']; exports.analyzeDocument = () => [];`);
  write(
    'formatter/dispatch',
    `exports.ALL_FORMATTER_LANGUAGES = ['x'];
     exports.formatDocument = (_l, text) => {
       if (text === 'loop') for (;;);
       if (text === 'fill') for (const all = []; ;) all.push({ all });
       if (text === 'fail') throw new Error('no such text');
       return text;
     };`
  );
  write('analyzer/schema-extract', `exports.INDEX_LANGUAGES = [];`);
  write('analyzer/schema-index', `exports.SchemaIndex = class {};`);
  return dir;
}

test('perf tools: every generated file is valid and about as large as asked for', () => {
  for (const [kind, { languageId, maxKb = 16 }] of Object.entries(texts.KINDS)) {
    const text = texts.generate(kind, maxKb);
    assert.ok(Math.abs(text.length / 1024 / maxKb - 1) < 0.3, `${kind}: ${text.length} characters for ${maxKb} KB`);
    const errors = analyzeDocument({ text, languageId, filePath: `x.${languageId}` }).filter((d) => d.severity === 'error');
    assert.deepEqual(errors.slice(0, 2).map((d) => `${kind}: ${d.ruleId} ${d.message}`), []);
  }
});

test('perf tools: edits remove, double and cut, and say where', () => {
  const at = TABLE.text.indexOf('{');
  const edited = (kind: Edit['kind']): string => texts.editedText(TABLE, { kind, at, length: 1 });
  assert.equal(edited('remove'), 'table.columns = [\n   name = "A"; }\n];');
  assert.equal(edited('double'), 'table.columns = [\n  {{ name = "A"; }\n];');
  assert.equal(edited('cut'), 'table.columns = [\n  {');
  assert.equal(texts.editedText(TABLE), TABLE.text);
  assert.equal(texts.describe(TABLE, { kind: 'remove', at, length: 1 }), 'a.hdbtable, "{" removed at 2:3');
  assert.equal(texts.describe(TABLE, { kind: 'cut', at, length: 1 }), 'a.hdbtable, cut off after "{" at 2:3');
});

test('perf tools: the fuzzer takes whole texts first, then the same mix of edits in every run', () => {
  const jobs = fuzzJobs([TABLE, { ...TABLE, name: 'b.hdbtable' }]);
  assert.deepEqual(jobs.slice(0, 2), [{ source: 0 }, { source: 1 }]);
  assert.deepEqual(new Set(jobs.slice(2).map((j) => j.edit?.kind)), new Set(['remove', 'double', 'cut']));
  assert.equal(new Set(jobs.map((j) => JSON.stringify(j))).size, jobs.length);
  assert.deepEqual(fuzzJobs([TABLE, { ...TABLE, name: 'b.hdbtable' }]), jobs);
  assert.deepEqual(parsePart('2/6'), { part: 2, of: 6 });
  for (const wrong of ['0/6', '7/6', '2', 'a/b']) assert.throws(() => parsePart(wrong), /--part/);
});

test('perf tools: a run goes on after an operation that does not end, fills the memory or fails', async (t) => {
  const build = fakeBuild(t);
  const run = async (names: string[], limitMs: number): Promise<string[]> => {
    const sources = names.map((text) => ({ name: text, languageId: 'x', text }));
    const results: string[] = [];
    const done = await runJobs({
      build,
      sources,
      jobs: sources.map((_, source) => ({ source })),
      operations: ['format', 'analyze'],
      report: 'text',
      limitMs,
      onResult: ({ job, operation, kind, value }) => results.push(`${sources[job!.source].text} ${operation} ${kind}${kind === 'output' ? ` ${value}` : ''}`),
    });
    assert.equal(done.jobs, names.length);
    return results;
  };
  // a full heap ends the worker by itself, later than the limit of a loop
  const [loop, others] = await Promise.all([run(['loop', 'a'], 1000), run(['fill', 'fail', 'a'], 30_000)]);
  assert.deepEqual(loop, ['loop format hang', 'loop analyze output []', 'a format output a', 'a analyze output []']);
  assert.deepEqual(others, [
    'fill format memory',
    'fill analyze output []',
    'fail format error',
    'fail analyze output []',
    'a format output a',
    'a analyze output []',
  ]);
});

test('perf tools: the comparison finds no difference in one build, and each one between two', async (t) => {
  const sources = [TABLE, { name: 'b.hdbprocedure', languageId: 'hdbprocedure', text: texts.generate('body', 1) }];
  const jobs = compareJobs(sources);
  assert.equal(jobs.length, 6);
  const own = { dir: REPO_ROOT };
  const same = await differences([own, own], sources, jobs, OPERATIONS, 1);
  assert.deepEqual(same.different, []);
  assert.ok(same.outputs > 30, `${same.outputs} outputs`);

  const plain = [{ name: 'x', languageId: 'x', text: 'fail' }];
  const [a, b] = [fakeBuild(t), fakeBuild(t)];
  fs.writeFileSync(path.join(b, 'out', 'src', 'formatter', 'dispatch.js'), `exports.ALL_FORMATTER_LANGUAGES = ['x']; exports.formatDocument = () => 'other';`);
  const { outputs, different } = await differences([{ dir: a }, { dir: b }], plain, [{ source: 0 }], ['analyze', 'format'], 1);
  assert.equal(outputs, 2);
  assert.deepEqual(different.map((d) => d.operation), ['format']);
  assert.equal(different[0].base, 'error: Error: no such text');
  assert.equal(firstDifference('a\nb', 'a\nc\nd'), 'line 2: b -> c');
  assert.equal(firstDifference('a', 'a\nd'), 'line 2: (end) -> d');
});

test('perf tools: the power of growing times, and none for times too short to tell', () => {
  const points = (ms: (kb: number) => number) => [8, 16, 32, 64].map((kb) => ({ kb, ms: ms(kb) }));
  assert.equal(growth(points((kb) => kb))?.toFixed(2), '1.00');
  assert.equal(growth(points((kb) => kb * kb))?.toFixed(2), '2.00');
  assert.equal(growth(points((kb) => (kb * kb) / 10_000)), undefined);
  assert.equal(growth([]), undefined);
});

test('perf tools: the command line names the tools, kinds and operations that exist', () => {
  assert.deepEqual(Object.keys(operationsOf(REPO_ROOT).operations).sort(), [...OPERATIONS].sort());
  assert.deepEqual(parseCommand('profile', ['cds', 'index', '--kb', '32']).names, ['cds', 'index']);
  assert.deepEqual(parseCommand('profile', ['--file', 'a.sql', 'format']).names, [undefined, 'format']);
  assert.equal(parseCommand('fuzz', ['--seconds', '5']).options.seconds, 5);
  assert.throws(() => parseCommand('speed', []), /no tool speed/);
  assert.throws(() => parseCommand('scale', ['--kind', 'cobol']), /no kind cobol/);
  assert.throws(() => parseCommand('colors', ['--kind', 'cobol']), /no kind cobol/);
  assert.throws(() => parseCommand('scale', ['--operation', 'print']), /no operation print/);
  assert.throws(() => parseCommand('profile', ['cds']), /a kind and an operation/);
  assert.throws(() => parseCommand('compare', ['--workers', '0']), /--workers/);
});
