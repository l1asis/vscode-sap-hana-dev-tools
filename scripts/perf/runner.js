/**
 * Runs operations on texts in processes of their own. Each operation is announced before it runs, so that one that does
 * not end or that uses up the memory is known, and the run goes on after it in a new process.
 */
'use strict';

const os = require('os');
const path = require('path');
const { runProcess } = require('./process');

/** The heap of a process. An endless loop fills it, in several processes at once, so it is small enough for any computer. */
const HEAP_MB = 300;
/** Free memory for each process: its heap, and what an overflow takes before the process ends. */
const WORKER_MB = 800;

/** The processes that run at the same time without an option: up to 4, fewer on a computer with few cores or little free memory. */
const defaultWorkers = () => Math.max(1, Math.min(4, os.availableParallelism() >> 1, Math.floor(os.freemem() / 2 ** 20 / WORKER_MB)));

/**
 * A text: a source as it is or after an edit.
 * @typedef {{ source: number, edit?: import('./texts').Edit }} Job
 */

/**
 * @param {object} o
 * @param {string} o.build
 * @param {import('./texts').Source[]} o.sources all of them are in the index that the operations use
 * @param {Job[]} o.jobs
 * @param {string[]} o.operations
 * @param {'findings' | 'hash' | 'text'} o.report what comes back from an operation that ends: an error or a long time only,
 *   or also its output
 * @param {number} o.limitMs an operation that takes longer hangs
 * @param {number} [o.slowMs] an operation that takes longer is reported as slow
 * @param {number} [o.until] no job starts after this time
 * @param {boolean} [o.skipStopped] an operation that hangs on a source is not run again on it
 * @param {(result: { job?: Job, source: number, operation: string, kind: 'output' | 'error' | 'slow' | 'hang' | 'memory',
 *   value?: string, ms?: number }) => void} o.onResult
 * @returns {Promise<{ runs: number, jobs: number }>} the operations that ran and the jobs that are finished
 */
async function runJobs({ onResult, ...options }) {
  const { jobs, operations, limitMs, skipStopped, until = Infinity } = options;
  const skip = [];
  const unindexed = [];
  let from = { job: 0, operation: 0 };
  let runs = 0;
  for (;;) {
    /** The operation that runs, the source that the index reads, or the end. */
    let at;
    const end = await runProcess({
      script: path.join(__dirname, 'worker.js'),
      input: { ...options, from, skip, unindexed },
      heapMb: HEAP_MB,
      limitMs,
      onMessage: (m) => {
        if (m.kind) {
          onResult({ ...m, job: jobs[at.job], source: jobs[at.job].source, operation: operations[at.operation] });
          return;
        }
        at = m;
        if (at.operation !== undefined) runs++;
      },
    });
    if (end === 'finished') return { runs, jobs: at.finished };
    if (at.index !== undefined) {
      unindexed.push(at.index);
      onResult({ source: at.index, operation: 'index', kind: end });
    } else {
      const { source } = jobs[at.job];
      if (skipStopped) skip.push(`${source} ${at.operation}`);
      onResult({ job: jobs[at.job], source, operation: operations[at.operation], kind: end });
      from = { job: at.job, operation: at.operation + 1 };
    }
    if (Date.now() >= until) return { runs, jobs: from.job };
  }
}

/** `runJobs` in `workers` processes at the same time, each with its share of the jobs. */
async function runInParallel({ workers, jobs, ...options }) {
  const count = Math.max(1, Math.min(workers, jobs.length));
  const shares = Array.from({ length: count }, (_, k) => jobs.filter((_job, i) => i % count === k));
  const done = await Promise.all(shares.map((share) => runJobs({ ...options, jobs: share })));
  return done.reduce((a, b) => ({ runs: a.runs + b.runs, jobs: a.jobs + b.jobs }));
}

module.exports = { defaultWorkers, runJobs, runInParallel };
