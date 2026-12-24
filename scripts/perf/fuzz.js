/**
 * Fuzzer: removes and doubles tokens of the texts and cuts them off after a token, as while a file is typed, and
 * reports each operation that hangs, uses up the memory, fails or takes long.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { OUTPUT, resolveBuild } = require('./builds');
const { runInParallel } = require('./runner');
const { describe, editedText, readSources } = require('./texts');

const OPERATIONS = ['analyze', 'format', 'index', 'tokens', 'folding', 'objects'];
const MAX_KB = 16;
/** Places of one text that are edited. */
const PLACES = 60;
const LIMIT_MS = 5000;
const SLOW_MS = 1000;

const KINDS = { hang: 'hangs', memory: 'runs out of memory', error: 'fails', slow: 'is slow' };

/** Every text as it is, then the edits of all texts in a mixed order that is the same in every run. */
function fuzzJobs(sources) {
  const edits = [];
  sources.forEach(({ text }, source) => {
    const tokens = [...text.matchAll(/\w+|[^\w\s]/g)];
    const step = Math.max(1, tokens.length / PLACES);
    for (let n = 0; n * step < tokens.length; n++) {
      const token = tokens[Math.floor(n * step)];
      const place = { at: token.index, length: token[0].length };
      for (const kind of ['remove', 'double', 'cut']) edits.push({ source, edit: { kind, ...place } });
    }
  });
  const mixed = edits.map((job, i) => ({ job, key: (i * 2654435761) % 4294967296 })).sort((a, b) => a.key - b.key);
  return [...sources.map((_, source) => ({ source })), ...mixed.map((m) => m.job)];
}

/** `2/6` -> the second of six parts. */
function parsePart(value) {
  const [, part, of] = /^(\d+)\/(\d+)$/.exec(value) ?? [];
  if (!part || +part < 1 || +part > +of) throw new Error(`--part takes a part such as 2/6, not ${value}`);
  return { part: +part, of: +of };
}

async function fuzz({ build: value, files, only, part: partValue, seconds, workers }) {
  const { part, of } = parsePart(partValue);
  const build = resolveBuild(value);
  const sources = readSources({ folder: files, maxKb: MAX_KB, only });
  const jobs = fuzzJobs(sources).filter((_, i) => i % of === part - 1);
  console.log(`Fuzzing ${build.label}: ${sources.length} texts, ${jobs.length} variants${of > 1 ? ` in part ${part} of ${of}` : ''}, up to ${seconds} s`);

  const dir = path.join(OUTPUT, 'fuzz', `${part}-of-${of}`);
  /** One finding per text, operation and kind; the others are counted. */
  const found = new Map();
  const onResult = ({ job, source, operation, kind, value: stack, ms }) => {
    const key = `${source} ${operation} ${kind}`;
    const known = found.get(key);
    if (known) {
      known.count++;
      return;
    }
    // the texts of an earlier run stay until this one finds something
    if (found.size === 0) fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const { name } = sources[source];
    const file = path.join(dir, `${found.size + 1}-${operation}-${path.basename(name)}`);
    fs.writeFileSync(file, editedText(sources[source], job?.edit));
    const lines = [
      `${operation} ${KINDS[kind]}${ms ? ` (${Math.round(ms)} ms)` : ''}: ${describe(sources[source], job?.edit)}`,
      ...(stack ? stack.split('\n').slice(0, 4).map((l) => `  ${l.trim()}`) : []),
      `  text: ${path.relative(process.cwd(), file)}`,
    ];
    found.set(key, { title: lines[0], count: 1 });
    console.log(`\n${lines.join('\n')}`);
  };
  const done = await runInParallel({
    build: build.dir,
    sources,
    jobs,
    operations: OPERATIONS,
    report: 'findings',
    limitMs: LIMIT_MS,
    slowMs: SLOW_MS,
    until: Date.now() + seconds * 1000,
    skipStopped: true,
    workers,
    onResult,
  });
  console.log(`\n${done.runs} runs, ${done.jobs} of ${jobs.length} variants, ${found.size} findings`);
  const repeated = [...found.values()].filter((f) => f.count > 1);
  if (repeated.length) console.log(repeated.map((f) => `  ${f.count} times: ${f.title}`).join('\n'));
  return found.size === 0;
}

module.exports = { fuzz, fuzzJobs, parsePart };
