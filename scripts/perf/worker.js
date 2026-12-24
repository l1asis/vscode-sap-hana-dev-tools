/** The script of the processes of `runner.js`. */
'use strict';

const { createHash } = require('crypto');
const { operationsOf } = require('./operations');
const { connect } = require('./process');
const { editedText } = require('./texts');

const { input: options, send } = connect();
const { build, sources, jobs, operations: names, report, slowMs = Infinity, until = Infinity, from } = options;
const skip = new Set(options.skip);

/** Cursor positions at names spread over the text. */
function cursors(text) {
  return [0.1, 0.3, 0.5, 0.7, 0.9].map((part) => {
    const at = Math.floor(text.length * part);
    const word = text.slice(at).search(/\w\b/);
    return word < 0 ? at : at + word;
  });
}

/** Maps, sets and the edits of a written name (`object-sites.ts`) as plain values. */
function plain(_key, value) {
  if (value instanceof Map || value instanceof Set) return [...value];
  if (typeof value?.edit === 'function' && typeof value.length === 'number') return { ...value, edit: value.edit(value.length, { name: 'New Name' }) };
  return value;
}

/** An output as text. Its JSON has lines, so that two outputs can be compared in an editor. */
const textOf = (output) => (typeof output === 'string' ? output : (JSON.stringify(output, plain, 1) ?? ''));

const { operations, createIndex, addToIndex } = operationsOf(build);
const index = createIndex();
sources.forEach((source, i) => {
  if (options.unindexed.includes(i)) return;
  send({ index: i });
  addToIndex(index, source);
});
index.markComplete?.();

let job = from.job;
for (; job < jobs.length && Date.now() < until; job++) {
  const { source, edit } = jobs[job];
  const { name, languageId } = sources[source];
  const text = editedText(sources[source], edit);
  const input = { name, languageId, text, offsets: cursors(text), index };
  for (let k = job === from.job ? from.operation : 0; k < names.length; k++) {
    if (skip.has(`${source} ${k}`) || !operations[names[k]].reads(input)) continue;
    send({ job, operation: k });
    const started = performance.now();
    let output;
    try {
      output = operations[names[k]].run(input);
    } catch (e) {
      send({ kind: 'error', value: String(e?.stack ?? e) });
      continue;
    }
    const ms = performance.now() - started;
    if (ms > slowMs) send({ kind: 'slow', ms });
    if (report === 'text') send({ kind: 'output', value: textOf(output) });
    else if (report === 'hash') send({ kind: 'output', value: createHash('sha1').update(textOf(output)).digest('hex') });
  }
}
send({ finished: job });
