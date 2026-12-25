/**
 * Profile: the functions that take the most time in one operation on a generated file or on a file of your own.
 */
'use strict';

const fs = require('fs');
const inspector = require('inspector');
const { SourceMap } = require('module');
const path = require('path');
const { fileURLToPath } = require('url');
const { resolveBuild } = require('./builds');
const { operationsOf } = require('./operations');
const { fresh } = require('./scale');
const { KINDS, generate, middleOf, ROOT } = require('./texts');

const LISTED = 20;

/** `src/x.ts:12` for a place in a compiled file, by its source map. */
function sourcePlaces(build) {
  const maps = new Map();
  return ({ url, lineNumber, columnNumber }) => {
    if (!url) return '(engine)';
    if (!url.startsWith('file:')) return url;
    const file = fileURLToPath(url);
    if (!maps.has(file)) maps.set(file, fs.existsSync(`${file}.map`) ? new SourceMap(JSON.parse(fs.readFileSync(`${file}.map`, 'utf8'))) : undefined);
    const entry = maps.get(file)?.findEntry(lineNumber, columnNumber);
    const place = entry?.originalSource ? [path.resolve(path.dirname(file), entry.originalSource), entry.originalLine] : [file, lineNumber];
    return `${path.relative(build, place[0]).split(path.sep).join('/')}:${place[1] + 1}`;
  };
}

/** The time of each function alone (`self`) and with the functions that it calls (`total`), in microseconds. */
function functionTimes(profile, placeOf) {
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const parents = new Map(profile.nodes.flatMap((n) => (n.children ?? []).map((c) => [c, n.id])));
  const names = new Map(profile.nodes.map((n) => [n.id, `${n.callFrame.functionName || '(anonymous)'}  ${placeOf(n.callFrame)}`]));
  const self = new Map();
  const total = new Map();
  const add = (map, name, time) => map.set(name, (map.get(name) ?? 0) + time);
  let all = 0;
  profile.samples.forEach((id, i) => {
    const time = profile.timeDeltas[i];
    all += time;
    add(self, names.get(id), time);
    const stack = new Set();
    for (let n = id; nodes.has(n); n = parents.get(n)) stack.add(names.get(n));
    for (const name of stack) add(total, name, time);
  });
  return { self, total, all };
}

function profile({ build: value, file, kb, seconds }, [kind, name]) {
  const build = resolveBuild(value);
  const { operations, createIndex, addToIndex } = operationsOf(build.dir);
  let source;
  if (file) {
    const { sampleLanguageId } = require(path.join(ROOT, 'out', 'test', 'helpers', 'samples.js'));
    source = { name: path.basename(file), languageId: sampleLanguageId(file), text: fs.readFileSync(file, 'utf8') };
  } else {
    const { languageId, maxKb = Infinity } = KINDS[kind];
    source = { name: `generated/${kind}.${languageId}`, languageId, text: generate(kind, Math.min(kb, maxKb)) };
  }
  const index = createIndex();
  addToIndex(index, source);
  index.markComplete?.();
  const input = { ...source, offsets: [file ? source.text.length >> 1 : middleOf(kind, source.text)], index };
  const operation = operations[name];
  if (!operation?.reads(input)) throw new Error(`${build.label} has no operation ${name} for ${source.name}`);
  const run = () => operation.run({ ...input, text: fresh(source.text) });

  // how often the text is read into tokens: a text that is read many times is a common reason for slow operations
  const tokenizer = require(path.join(build.dir, 'out', 'src', 'formatter', 'tokenizer.js'));
  const { tokenize } = tokenizer;
  let calls = 0;
  let characters = 0;
  tokenizer.tokenize = (text, ...rest) => {
    calls++;
    characters += text.length;
    return tokenize(text, ...rest);
  };
  run();
  tokenizer.tokenize = tokenize;
  run();

  const session = new inspector.Session();
  session.connect();
  const post = (method, params) => {
    let answer;
    session.post(method, params, (error, result) => {
      if (error) throw new Error(error.message);
      answer = result;
    });
    return answer;
  };
  post('Profiler.enable');
  post('Profiler.setSamplingInterval', { interval: 500 });
  post('Profiler.start');
  const started = performance.now();
  let runs = 0;
  do {
    run();
    runs++;
  } while (performance.now() - started < seconds * 1000);
  const ms = (performance.now() - started) / runs;
  const { self, total, all } = functionTimes(post('Profiler.stop').profile, sourcePlaces(build.dir));
  session.disconnect();

  const kbRead = source.text.length / 1024;
  console.log(`${name} of ${source.name} in ${build.label}: ${kbRead.toFixed(0)} KB, ${ms.toFixed(1)} ms per run, ${runs} runs`);
  console.log(`The tokenizer runs ${calls} times and reads ${(characters / source.text.length).toFixed(1)} times the text.`);
  const list = (title, times) => {
    // the frames above the operation are this tool
    const shown = [...times].filter(([place]) => !/ (scripts\/perf\/|\.\.\/|node:)|^\((root|program|idle)\)/.test(place)).sort((a, b) => b[1] - a[1]);
    console.log(`\n${title}\n${shown.slice(0, LISTED).map(([place, time]) => `${((time / all) * 100).toFixed(1).padStart(6)} %  ${place}`).join('\n')}`);
  };
  list('Time in the function itself', self);
  list('Time with the functions that it calls', total);
  return true;
}

module.exports = { profile, functionTimes };
