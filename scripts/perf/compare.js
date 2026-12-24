/**
 * Output comparison: runs the same operations on the same texts in two builds and lists the outputs that differ.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { OUTPUT, resolveBuild } = require('./builds');
const { operationsOf } = require('./operations');
const { runInParallel } = require('./runner');
const { describe, readSources } = require('./texts');

const MAX_KB = 150;
/** Larger texts are compared as they are only. */
const MAX_BROKEN = 40_000;
const LIMIT_MS = 15_000;
/** Differences that are written to files. */
const WRITTEN = 20;

/** Every text as it is, cut off after 60 % of it and without one of its brackets or semicolons. */
function compareJobs(sources) {
  return sources.flatMap(({ text }, source) => {
    const jobs = [{ source }];
    if (text.length > MAX_BROKEN || text.length < 20) return jobs;
    jobs.push({ source, edit: { kind: 'cut', at: Math.floor(text.length * 0.6), length: 1 } });
    const marks = [...text.matchAll(/[()[\]{};]/g)];
    if (marks.length) jobs.push({ source, edit: { kind: 'remove', at: marks[marks.length >> 1].index, length: 1 } });
    return jobs;
  });
}

/** The outputs of a build by job and operation. */
async function outputsOf(build, sources, jobs, operations, report, workers) {
  const outputs = new Map(jobs.map((job) => [job, new Map()]));
  await runInParallel({
    build: build.dir,
    sources,
    jobs,
    operations,
    report,
    limitMs: LIMIT_MS,
    workers,
    onResult: ({ job, operation, kind, value }) => {
      if (!job) return;
      // the first line of an error: the stack names files of the build
      outputs.get(job).set(operation, kind === 'output' ? value : kind === 'error' ? `error: ${value.split('\n')[0]}` : kind);
    },
  });
  return outputs;
}

/** The first line that differs, as `line 3: a -> b`. */
function firstDifference(a = '', b = '') {
  const [left, right] = [a.split('\n'), b.split('\n')];
  const at = left.findIndex((line, i) => line !== right[i]);
  const k = at < 0 ? left.length : at;
  const show = (line) => (line === undefined ? '(end)' : line.trim().slice(0, 100));
  return `line ${k + 1}: ${show(left[k])} -> ${show(right[k])}`;
}

/**
 * The outputs that differ between two builds.
 * @returns {Promise<{ outputs: number, different: { job: object, operation: string, base?: string, build?: string }[] }>}
 */
async function differences(builds, sources, jobs, operations, workers) {
  const [base, build] = await Promise.all(builds.map((b) => outputsOf(b, sources, jobs, operations, 'hash', workers)));
  let outputs = 0;
  const different = [];
  for (const operation of operations) {
    for (const job of jobs) {
      const [a, b] = [base.get(job).get(operation), build.get(job).get(operation)];
      if (a === undefined && b === undefined) continue;
      outputs++;
      if (a !== b) different.push({ job, operation, base: a, build: b });
    }
  }
  return { outputs, different };
}

async function compare({ base: baseValue, build: buildValue, files, only, workers }) {
  const builds = [resolveBuild(baseValue), resolveBuild(buildValue)];
  const [base, build] = builds;
  const known = builds.map((b) => Object.keys(operationsOf(b.dir).operations));
  const operations = known[0].filter((name) => known[1].includes(name));
  const sources = readSources({ folder: files, maxKb: MAX_KB, only });
  const jobs = compareJobs(sources);
  console.log(`Comparing ${build.label} with ${base.label}: ${sources.length} texts, ${jobs.length} with the broken variants`);
  const skipped = [...new Set(known.flat())].filter((name) => !operations.includes(name));
  if (skipped.length) console.log(`Only one of the builds has these operations, so they are not compared: ${skipped.join(', ')}`);

  const share = Math.max(1, Math.floor(workers / 2));
  const { outputs, different } = await differences(builds, sources, jobs, operations, share);
  const dir = path.join(OUTPUT, 'compare');
  fs.rmSync(dir, { recursive: true, force: true });
  if (different.length) {
    // the outputs themselves, for the first ones
    const shown = different.slice(0, WRITTEN);
    const again = [...new Set(shown.map((d) => d.job))];
    const names = operations.filter((name) => shown.some((d) => d.operation === name));
    const [a, b] = await Promise.all(builds.map((one) => outputsOf(one, sources, again, names, 'text', share)));
    fs.mkdirSync(dir, { recursive: true });
    different.forEach((d, i) => {
      console.log(`\n${d.operation}: ${describe(sources[d.job.source], d.job.edit)}`);
      if (i >= WRITTEN) return;
      const [left, right] = [a, b].map((outputsOfBuild) => outputsOfBuild.get(d.job).get(d.operation) ?? '');
      fs.writeFileSync(path.join(dir, `${i + 1}-base.txt`), left);
      fs.writeFileSync(path.join(dir, `${i + 1}-build.txt`), right);
      console.log(`  ${firstDifference(left, right)}\n  outputs: ${path.relative(process.cwd(), dir)}${path.sep}${i + 1}-*.txt`);
    });
  }
  console.log(`\n${outputs} outputs, ${different.length} different`);
  return different.length === 0;
}

module.exports = { compare, compareJobs, differences, firstDifference };
