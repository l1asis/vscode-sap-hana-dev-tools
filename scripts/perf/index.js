#!/usr/bin/env node
/**
 * Development tools that find hangs, changed outputs and slow operations: `npm run perf -- <tool>`, after
 * `npm run compile`. When to use which one: `CONTRIBUTING.md`, "Performance and Robustness Tools".
 */
'use strict';

const { parseArgs } = require('util');
const { defaultWorkers } = require('./runner');
const { KINDS } = require('./texts');

const OPERATIONS = ['analyze', 'format', 'index', 'tokens', 'folding', 'objects', 'selection', 'completion', 'hover', 'positions'];

const HELP = `npm run perf -- <tool> [options], after npm run compile

fuzz      removes, doubles and cuts off tokens; reports hangs, memory overflows, errors and slow runs
  --part <n>/<of>      one of several parts, which can run at the same time (default 1/1)
  --seconds <n>        stop after this time (default 50)
compare   lists the outputs that differ between two builds
  --base <build>       the build to compare with (default main)
scale     times the operations on generated files of growing size; marks times that grow faster than the file
  --kind <kind>        only this kind of file
  --operation <name>   only this operation
profile <kind> <operation>, or profile --file <file> <operation>
          lists the functions that take the most time
  --kb <n>             the size of the generated file (default 64)
  --seconds <n>        how long to measure (default 4)
colors    times how long the grammars take for the first SQL file, while their regular expressions are compiled
  --kind <kind>        only this kind of file
  --file <file>        this file

All tools
  --build <build>      the build under test (default: out/ of this checkout)
fuzz and compare
  --files <folder>     read the files of this folder too
  --only <text>        only texts whose path contains this
  --workers <n>        workers that run at the same time (default: up to 4, by cores and free memory)

A <build> is a git revision, which is compiled into out/perf/builds/ once, or a folder with a compiled out/.
Kinds: ${Object.keys(KINDS).join(', ')}
Operations: ${OPERATIONS.join(', ')}`;

const build = { type: 'string' };
const many = {
  files: { type: 'string' },
  only: { type: 'string', default: '' },
  workers: { type: 'string', default: String(defaultWorkers()) },
};
const OPTIONS = {
  fuzz: { build, ...many, part: { type: 'string', default: '1/1' }, seconds: { type: 'string', default: '50' } },
  compare: { build, ...many, base: { type: 'string', default: 'main' } },
  scale: { build, kind: { type: 'string' }, operation: { type: 'string' } },
  colors: { build, kind: { type: 'string' }, file: { type: 'string' } },
  profile: { build, file: { type: 'string' }, kb: { type: 'string', default: '64' }, seconds: { type: 'string', default: '4' } },
};
const NUMBERS = ['workers', 'seconds', 'kb'];

/** The options and arguments of a tool. Throws on ones that it does not know. */
function parseCommand(tool, args) {
  if (!Object.hasOwn(OPTIONS, tool)) throw new Error(`There is no tool ${tool}. The tools are ${Object.keys(OPTIONS).join(', ')}.`);
  const { values, positionals } = parseArgs({ args, options: OPTIONS[tool], allowPositionals: tool === 'profile' });
  const options = { ...values };
  for (const name of NUMBERS) {
    if (options[name] === undefined) continue;
    options[name] = Number(options[name]);
    if (!(options[name] > 0) || (name === 'workers' && !Number.isInteger(options[name]))) throw new Error(`--${name} takes a number above 0, not ${values[name]}`);
  }
  const names = tool === 'profile' ? (options.file ? [undefined, ...positionals] : positionals) : [options.kind, options.operation];
  if (tool === 'profile' && (names.length !== 2 || !names[1])) throw new Error('profile takes a kind and an operation, or --file <file> and an operation');
  if (names[0] !== undefined && !Object.hasOwn(KINDS, names[0])) throw new Error(`There is no kind ${names[0]}. The kinds are ${Object.keys(KINDS).join(', ')}.`);
  if (names[1] !== undefined && !OPERATIONS.includes(names[1])) throw new Error(`There is no operation ${names[1]}. The operations are ${OPERATIONS.join(', ')}.`);
  return { options, names };
}

async function main([tool, ...args]) {
  if (!tool || tool === 'help' || tool === '--help' || args.includes('--help')) {
    console.log(HELP);
    return;
  }
  const { options, names } = parseCommand(tool, args);
  const passed = await require(`./${tool}`)[tool](options, names);
  if (!passed) process.exitCode = 1;
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exitCode = 2;
  });
}

module.exports = { OPERATIONS, parseCommand };
