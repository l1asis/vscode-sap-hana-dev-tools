/**
 * Scaling: runs each operation on generated files of growing size and marks those whose time grows faster than the file.
 * Each kind of file has a process of its own, so that an operation that does not end or uses up the memory stops alone.
 */
'use strict';

const { resolveBuild } = require('./builds');
const { operationsOf } = require('./operations');
const { connect, runProcess } = require('./process');
const { KINDS, generate, middleOf } = require('./texts');

const SIZES_KB = [8, 16, 32, 64, 128];
/** An operation that takes longer is not run on a larger file. */
const STOP_MS = 1500;
/** An operation runs again within this time. */
const REPEAT_MS = 100;
/** One measurement that takes longer hangs. */
const LIMIT_MS = 20_000;
const HEAP_MB = 1000;
/** Shorter times say nothing about the growth. */
const MEASURABLE_MS = 5;
/** The time grows as the size to this power: 1 is linear, 2 quadratic. Times of single runs vary, up to 1.6 for linear ones. */
const STEEP = 1.7;

/** The power by which `ms` grows with `kb` over the last three sizes, or `undefined` for times that are too short. */
function growth(points) {
  if (points.length < 2) return undefined;
  const [first, last] = [points[Math.max(0, points.length - 3)], points[points.length - 1]];
  if (last.ms < MEASURABLE_MS) return undefined;
  return Math.log(last.ms / Math.max(first.ms, 0.01)) / Math.log(last.kb / first.kb);
}

/** Each run gets a text that no run before had, since the extension keeps results per text. */
let runs = 0;
const fresh = (text) => `${text}${' '.repeat(++runs % 500)}\n`;

/** The best time of `operation` in at least 3 runs, and in more of them while they are short: a pause of the engine adds to single runs. */
function measure(operation, input) {
  let best = Infinity;
  const end = performance.now() + REPEAT_MS;
  for (let i = 0; i < 3 || (i < 20 && performance.now() < end); i++) {
    const own = { ...input, text: fresh(input.text) };
    const started = performance.now();
    operation.run(own);
    best = Math.min(best, performance.now() - started);
  }
  return best;
}

const sizeOf = (kind, kb) => kb * Math.min(1, (KINDS[kind].maxKb ?? Infinity) / SIZES_KB[SIZES_KB.length - 1]);

/** In the process of a kind: sends what is measured next, then its time. */
function measureKind({ input: { build, kind, names }, send }) {
  const { operations, createIndex, addToIndex } = operationsOf(build);
  const { languageId } = KINDS[kind];
  const stopped = new Set();
  SIZES_KB.forEach((size, i) => {
    const text = generate(kind, sizeOf(kind, size));
    const input = { name: `generated/${kind}.${languageId}`, languageId, text, offsets: [middleOf(kind, text)], index: createIndex() };
    addToIndex(input.index, input);
    input.index.markComplete?.();
    for (const name of names) {
      const operation = operations[name];
      if (stopped.has(name) || !operation?.reads(input)) continue;
      send({ name });
      try {
        // the first size also warms the operation up
        if (i === 0) measure(operation, input);
        const ms = measure(operation, input);
        send({ name, point: { kb: text.length / 1024, ms } });
        if (ms > STOP_MS) stopped.add(name);
      } catch (e) {
        stopped.add(name);
        send({ name, error: String(e.message).split('\n')[0] });
      }
    }
  });
}

/** The times of the operations on one kind of file, as `{ points, error }` by operation. */
async function timesOf(build, kind, names) {
  const rows = new Map();
  let current;
  const end = await runProcess({
    script: __filename,
    input: { build, kind, names },
    heapMb: HEAP_MB,
    limitMs: LIMIT_MS,
    onMessage: ({ name, point, error }) => {
      if (!rows.has(name)) rows.set(name, { points: [] });
      current = rows.get(name);
      if (point) current.points.push(point);
      if (error) current.error = error;
    },
  });
  if (end !== 'finished') current.error = `${end === 'hang' ? 'hangs' : 'runs out of memory'}; the larger files of this kind are left out`;
  return rows;
}

const format = (ms) => ms.toFixed(ms < 10 ? 1 : 0);
const line = (cells) => cells.map((c, i) => (i ? c.padStart(9) : c.padEnd(12))).join('');

async function scale({ build: value, kind, operation }) {
  const build = resolveBuild(value);
  const names = operation ? [operation] : Object.keys(operationsOf(build.dir).operations);
  const steep = [];
  let failed = false;
  console.log(`Best times of ${build.label} in ms. "power": the time grows as the size to this power, 1 is linear, 2 is quadratic.`);
  for (const k of kind ? [kind] : Object.keys(KINDS)) {
    // one kind after the other: at the same time, they would slow each other down
    const rows = await timesOf(build.dir, k, names);
    if (rows.size === 0) continue;
    const heads = SIZES_KB.map((kb) => `${+sizeOf(k, kb).toFixed(1)} KB`);
    console.log(`\n${k} (${KINDS[k].languageId})\n${line(['', ...heads, 'power'])}`);
    for (const [name, { points, error }] of rows) {
      const power = growth(points);
      const isSteep = power !== undefined && power >= STEEP;
      const times = SIZES_KB.map((_, i) => (points[i] ? format(points[i].ms) : '-'));
      console.log(line([name, ...times, power === undefined ? '' : power.toFixed(2)]) + (isSteep ? '  << grows faster than the file' : '') + (error ? `  ${error}` : ''));
      if (error) failed = true;
      const last = points[points.length - 1];
      if (isSteep) steep.push(`${k} ${name}: ${format(last.ms)} ms at ${last.kb.toFixed(0)} KB, power ${power.toFixed(2)}`);
    }
  }
  console.log(steep.length ? `\nTime grows faster than the file:\n${steep.map((s) => `  ${s}`).join('\n')}` : '\nNo time grows faster than the file.');
  if (steep.length) console.log('See why: npm run perf -- profile <kind> <operation>');
  return !failed;
}

if (require.main === module) measureKind(connect());

module.exports = { scale, growth, fresh };
