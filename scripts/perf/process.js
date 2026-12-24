/**
 * Runs a script in a process of its own, with a small heap and a time limit. A worker thread is not enough: when it runs
 * out of memory, Node.js can end the whole process.
 *
 * The script reports through a log file that it writes line by line, so that the last line is known when it hangs or
 * its process ends.
 */
'use strict';

const { fork } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Worker } = require('worker_threads');

/** For a script to load its build. */
const START_MS = 60_000;

/**
 * Runs `script` with `input`, and gives each message that it sends to `onMessage`. Ends with `finished`, with `hang` when
 * no message comes within `limitMs`, or with `memory`. Throws when the script fails.
 * @returns {Promise<'finished' | 'hang' | 'memory'>}
 */
function runProcess({ script, input, heapMb, limitMs, onMessage }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hana-perf-'));
  const log = path.join(dir, 'log');
  fs.writeFileSync(path.join(dir, 'input.json'), JSON.stringify(input));
  fs.writeFileSync(log, '');
  const fd = fs.openSync(log, 'r');
  const chunk = Buffer.alloc(1 << 16);
  let rest = Buffer.alloc(0);
  let started = false;
  /** Reads the lines that are complete. Returns whether there was anything new. */
  const read = () => {
    const parts = [rest];
    for (let n = fs.readSync(fd, chunk); n > 0; n = fs.readSync(fd, chunk)) parts.push(Buffer.from(chunk.subarray(0, n)));
    if (parts.length === 1) return false;
    const all = Buffer.concat(parts);
    const end = all.lastIndexOf(10) + 1;
    rest = all.subarray(end);
    for (const line of all.toString('utf8', 0, end).split('\n')) if (line) onMessage(JSON.parse(line));
    return (started = true);
  };
  return new Promise((resolve, reject) => {
    const child = fork(script, [dir], { execArgv: [`--max-old-space-size=${heapMb}`], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let errors = '';
    let hangs = false;
    let since = Date.now();
    child.stderr.on('data', (text) => (errors += text));
    const watch = setInterval(() => {
      if (read()) since = Date.now();
      else if (!hangs && Date.now() - since > (started ? limitMs : START_MS)) {
        hangs = true;
        child.kill('SIGKILL');
      }
    }, 50);
    child.on('error', reject);
    child.on('close', (code) => {
      clearInterval(watch);
      try {
        read();
      } finally {
        fs.closeSync(fd);
        fs.rmSync(dir, { recursive: true, force: true });
      }
      if (code === 0) resolve('finished');
      else if (started && hangs) resolve('hang');
      else if (started && /FATAL ERROR|out of memory/i.test(errors)) resolve('memory');
      else reject(new Error(hangs ? `${path.basename(script)} does not start` : errors.trim() || `${path.basename(script)} ends with code ${code}`));
    });
  });
}

/** Ends this process when the tool that started it is gone. A thread checks it, since an endless loop blocks the script. */
const WATCH_PARENT = `const { parent, own } = require('worker_threads').workerData;
setInterval(() => { try { process.kill(parent, 0); } catch { process.kill(own, 'SIGKILL'); } }, 1000);`;

/** In a script that `runProcess` starts: its input, and the function that sends a message. */
function connect() {
  const dir = process.argv[2];
  const fd = fs.openSync(path.join(dir, 'log'), 'a');
  new Worker(WATCH_PARENT, { eval: true, workerData: { parent: process.ppid, own: process.pid } }).unref();
  // the messages of the tool are not needed, and the open channel would keep this process alive
  process.disconnect();
  return {
    input: JSON.parse(fs.readFileSync(path.join(dir, 'input.json'), 'utf8')),
    send: (message) => void fs.writeSync(fd, `${JSON.stringify(message)}\n`),
  };
}

module.exports = { runProcess, connect };
