/**
 * Colors: how long the grammars need for the first file of a session. VS Code compiles a regular expression when a line
 * first needs it, and stops coloring a line after 500 ms. Each run has a process of its own, where nothing is compiled.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { resolveBuild } = require('./builds');
const { connect, runProcess } = require('./process');
const { KINDS, generate, ROOT } = require('./texts');

const RUNS = 3;
/** A generated file of this size needs most of the patterns that a larger one needs. */
const SIZE_KB = 1;
const HEAP_MB = 500;
const LIMIT_MS = 20_000;

/** The grammars of the build in `dir` by scope, and the scope and the injected grammars of its languages. */
function grammarsOf(dir) {
  const scopes = new Map();
  const injected = new Map();
  for (const { language, scopeName, injectTo = [] } of JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).contributes.grammars) {
    if (language) scopes.set(language, scopeName);
    for (const target of injectTo) injected.set(target, [...(injected.get(target) ?? []), scopeName]);
  }
  const grammars = new Map();
  for (const file of fs.readdirSync(path.join(dir, 'syntaxes'))) {
    const grammar = JSON.parse(fs.readFileSync(path.join(dir, 'syntaxes', file), 'utf8'));
    grammars.set(grammar.scopeName, grammar);
  }
  return { grammars, scopes, injected };
}

/**
 * Colors `text` with grammars that have compiled nothing yet, then once more. `patterns` and `characters` count what the
 * first time compiles, also a pattern that is compiled again for another scanner. They are the same on every machine.
 * The grammars of VS Code itself, such as JSON and XML, are left out.
 * @returns {Promise<{ first: number, slowest: number, line: number, second: number, patterns: number, characters: number }>}
 */
async function colorTwice(dir, languageId, text) {
  const { Registry, INITIAL } = require('vscode-textmate');
  const { createOnigScanner, createOnigString, loadWASM } = require('vscode-oniguruma');
  await loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
  const { grammars, scopes, injected } = grammarsOf(dir);
  let patterns = 0;
  let characters = 0;
  const registry = new Registry({
    onigLib: Promise.resolve({
      createOnigString,
      createOnigScanner: (sources) => {
        patterns += sources.length;
        for (const source of sources) characters += source.length;
        return createOnigScanner(sources);
      },
    }),
    loadGrammar: async (scopeName) => grammars.get(scopeName) ?? null,
    getInjections: (scopeName) => injected.get(scopeName),
  });
  const grammar = await registry.loadGrammar(scopes.get(languageId));
  const run = () => {
    const times = [];
    let state = INITIAL;
    for (const line of text.split(/\r?\n/)) {
      const started = performance.now();
      state = grammar.tokenizeLine(line, state).ruleStack;
      times.push(performance.now() - started);
    }
    const slowest = Math.max(...times);
    return { all: times.reduce((sum, ms) => sum + ms, 0), slowest, line: times.indexOf(slowest) + 1 };
  };
  const { all: first, slowest, line } = run();
  const compiled = { patterns, characters };
  return { first, slowest, line, second: run().all, ...compiled };
}

/** The run with the best slowest line: other programs only add to the times. */
async function bestRun(dir, languageId, text) {
  let best;
  for (let i = 0; i < RUNS; i++) {
    let result;
    const end = await runProcess({
      script: __filename,
      input: { dir, languageId, text },
      heapMb: HEAP_MB,
      limitMs: LIMIT_MS,
      onMessage: (message) => (result = message),
    });
    if (end !== 'finished' || !result) throw new Error(`Coloring a file of the language ${languageId} ends with ${end}`);
    if (!best || result.slowest < best.slowest) best = result;
  }
  return best;
}

const row = (cells) => cells.map((c, i) => (i ? String(c).padStart(12) : c.padEnd(16))).join('');

async function colors({ build: value, file, kind }) {
  const { dir, label } = resolveBuild(value);
  const { grammars, scopes } = grammarsOf(dir);
  let sources;
  if (file) {
    const { sampleLanguageId } = require(path.join(ROOT, 'out', 'test', 'helpers', 'samples.js'));
    sources = [{ name: path.basename(file), languageId: sampleLanguageId(file), text: fs.readFileSync(file, 'utf8') }];
  } else {
    sources = (kind ? [kind] : Object.keys(KINDS)).map((name) => ({ name, languageId: KINDS[name].languageId, text: generate(name, SIZE_KB) }));
  }
  // the other languages take most of their patterns from the grammars of VS Code
  sources = sources.filter(({ languageId }) => JSON.stringify(grammars.get(scopes.get(languageId)) ?? '').includes('source.hanasql'));
  if (sources.length === 0) throw new Error('Only files with SQL are measured');
  console.log(`Best of ${RUNS} runs of ${label}, each in a new process. Times in ms.\n`);
  console.log(row(['', 'first time', 'slowest', 'in line', 'second time', 'patterns', 'characters']));
  for (const { name, languageId, text } of sources) {
    const { first, slowest, line, second, patterns, characters } = await bestRun(dir, languageId, text);
    console.log(row([name, first.toFixed(0), slowest.toFixed(0), line, second.toFixed(1), patterns, characters]));
  }
  console.log('\nVS Code stops coloring a line after 500 ms. To see what a change does, compare with --build main.');
  return true;
}

if (require.main === module) {
  const { input, send } = connect();
  colorTwice(input.dir, input.languageId, input.text).then(send);
}

module.exports = { colors, colorTwice };
