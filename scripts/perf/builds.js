/**
 * The builds that the development tools load: this checkout, another compiled checkout, or a git revision that is
 * compiled into `out/perf/builds/` once.
 */
'use strict';

const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('./texts');

/** Where the tools write. `out/` is not tracked and not packaged. */
const OUTPUT = path.join(ROOT, 'out', 'perf');

/** What a build needs. The tools take the samples and fixtures from this checkout. */
const BUILD_PATHS = ['src', 'resources', 'syntaxes', 'package.json', 'tsconfig.json'];

const isCompiled = (dir) => fs.existsSync(path.join(dir, 'out', 'src', 'analyzer', 'dispatch.js'));

const git = (args, options = {}) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();

/** The full hash of a git revision, or `undefined`. */
function commitOf(revision) {
  try {
    return git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${revision}^{commit}`]);
  } catch {
    return undefined;
  }
}

/** Compiles `commit` in a folder below this checkout, so that its imports find the `node_modules` of this checkout. */
function compileCommit(commit, label) {
  const dir = path.join(OUTPUT, 'builds', commit.slice(0, 12));
  const complete = path.join(dir, 'complete');
  // a build of an older version of this tool can lack a path
  if (fs.existsSync(complete) && BUILD_PATHS.every((p) => fs.existsSync(path.join(dir, p)))) return dir;
  console.log(`Compiling ${label} (${commit.slice(0, 8)}) ...`);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  // an index file of its own: the one of this checkout stays as it is
  const env = { ...process.env, GIT_INDEX_FILE: path.join(dir, 'git-index') };
  git([`--git-dir=${git(['rev-parse', '--absolute-git-dir'])}`, `--work-tree=${dir}`, 'checkout', commit, '--', ...BUILD_PATHS], { cwd: dir, env });
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const { stdout } = spawnSync(process.execPath, [tsc, '-p', dir], { cwd: dir, encoding: 'utf8' });
  if (!isCompiled(dir)) throw new Error(`${label} does not compile:\n${stdout}`);
  fs.writeFileSync(complete, '');
  return dir;
}

/**
 * The build that `value` names: a folder with a compiled `out/`, or a git revision. Without it, this checkout.
 * @returns {{ dir: string, label: string }}
 */
function resolveBuild(value) {
  if (!isCompiled(ROOT)) throw new Error('There is no build in out/. Run `npm run compile` first.');
  if (value === undefined) return { dir: ROOT, label: 'this checkout' };
  if (isCompiled(path.resolve(value))) return { dir: path.resolve(value), label: value };
  const commit = commitOf(value);
  if (!commit) throw new Error(`${value} is neither a git revision nor a folder with a compiled out/`);
  return { dir: compileCommit(commit, value), label: value };
}

module.exports = { OUTPUT, resolveBuild };
