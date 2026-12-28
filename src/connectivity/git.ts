/** Runs Git and reads which files changed (`docs/specs/connectivity/git-changes.md` §2). It changes nothing in a repository. */
import { execFile } from 'node:child_process';
import * as path from 'node:path';

const TIMEOUT = 60_000;
/** The most bytes of an answer: it can have the contents of many files. */
const MOST = 512 * 1024 * 1024;
/** Variables of a running Git that started VS Code, for example as its editor. They would lead to another repository. */
const FOREIGN = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_PREFIX', 'GIT_COMMON_DIR'];

export interface GitResult {
  readonly code: number;
  readonly output: Buffer;
  readonly errors: string;
}

export interface GitOptions {
  readonly input?: string;
  /** Another index than the one of the repository. */
  readonly index?: string;
}

/** Runs Git in a folder and gives its exit code and output; `undefined` when it does not run or takes too long. */
export function runGit(git: string, folder: string, args: readonly string[], { input, index }: GitOptions = {}): Promise<GitResult | undefined> {
  return new Promise((resolve) => {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0' };
    for (const name of FOREIGN) delete env[name];
    if (index !== undefined) env.GIT_INDEX_FILE = index;
    const child = execFile(git, ['-c', 'core.fsmonitor=false', ...args], { cwd: folder, timeout: TIMEOUT, maxBuffer: MOST, windowsHide: true, encoding: 'buffer', env }, (error, output, errors) => {
      if (!error) resolve({ code: 0, output, errors: errors.toString() });
      else resolve(typeof error.code === 'number' ? { code: error.code, output, errors: errors.toString() } : undefined);
    });
    // Git can end before it has read everything
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input ?? '');
  });
}

/** A file that differs between two states of a repository. */
export interface GitChange {
  /** Below the root of the working tree, with `/`. */
  readonly path: string;
  readonly deleted: boolean;
}

/** A move of `HEAD`, as the reflog has it. */
export interface HeadMove {
  readonly commit: string;
  /** What moved it, such as `checkout: moving from a to b`. */
  readonly subject: string;
}

const DIFF = ['diff', '--name-status', '--no-renames', '--ignore-submodules', '--no-ext-diff', '-z'];

/** The answer of `git diff --name-status -z`: a letter and a path in turns. */
export function readChanges(output: string): GitChange[] {
  const parts = output.split('\0');
  const changes = new Map<string, GitChange>();
  // a file with conflicts is there twice
  for (let i = 0; i + 1 < parts.length; i += 2) changes.set(parts[i + 1], { path: parts[i + 1], deleted: parts[i] === 'D' });
  return [...changes.values()];
}

/** One answer of `git cat-file --batch` for each name; `undefined` for a name without a file. */
export function readBatch(output: Buffer, count: number): (Buffer | undefined)[] {
  const contents: (Buffer | undefined)[] = [];
  let at = 0;
  while (contents.length < count && at < output.length) {
    const end = output.indexOf('\n', at);
    if (end < 0) break;
    const [, type, size] = /^[0-9a-f]+ (\w+) (\d+)$/.exec(output.toString('utf8', at, end)) ?? [];
    at = end + 1;
    if (size === undefined) {
      contents.push(undefined);
      continue;
    }
    contents.push(type === 'blob' ? output.subarray(at, at + Number(size)) : undefined);
    at += Number(size) + 1;
  }
  return contents;
}

/** The working tree of a repository. */
export class GitTree {
  constructor(
    private readonly git: string,
    readonly root: string,
  ) {}

  private async run(args: readonly string[], options?: GitOptions): Promise<Buffer> {
    const result = await runGit(this.git, this.root, args, options);
    if (result?.code === 0) return result.output;
    throw new Error(`Git could not be asked about ${path.basename(this.root)}: ${result?.errors.split(/\r?\n/, 1)[0] || 'it did not run, or took too long.'}`);
  }

  /** The first line of an answer; `undefined` when Git has none. */
  private async line(args: readonly string[]): Promise<string | undefined> {
    const result = await runGit(this.git, this.root, args);
    return result?.code === 0 ? result.output.toString().split(/\r?\n/, 1)[0] || undefined : undefined;
  }

  /** The commit of `HEAD`; `undefined` before the first one. */
  head(): Promise<string | undefined> {
    return this.line(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}']);
  }

  async has(commit: string): Promise<boolean> {
    return (await runGit(this.git, this.root, ['cat-file', '-e', `${commit}^{commit}`]))?.code === 0;
  }

  /** What stands for a commit before the first one. */
  private async orEmpty(commit: string | undefined): Promise<string> {
    return commit ?? (await this.run(['hash-object', '-t', 'tree', '--stdin'])).toString().trim();
  }

  /** What differs between a commit and the files on the disk, with the untracked ones. Without a commit: all files. */
  async changesSince(commit: string | undefined): Promise<GitChange[]> {
    const from = await this.orEmpty(commit);
    const [tracked, others] = await Promise.all([this.run([...DIFF, from]), this.run(['ls-files', '--others', '--exclude-standard', '-z'])]);
    const changes = new Map(readChanges(tracked.toString()).map((change) => [change.path, change]));
    // a file that was taken out of the index can still be on the disk
    for (const name of others.toString().split('\0')) if (name) changes.set(name, { path: name, deleted: false });
    return [...changes.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  async stagedChanges(index?: string): Promise<GitChange[]> {
    return readChanges((await this.run([...DIFF, '--cached', await this.orEmpty(await this.head())], { index })).toString());
  }

  async changesBetween(from: string, to: string): Promise<GitChange[]> {
    return readChanges((await this.run([...DIFF, from, to])).toString());
  }

  /** The files that the commits up to `tips` touched since `base`, also those that a later one deleted again. */
  async touchedSince(base: string, tips: readonly string[]): Promise<string[]> {
    const names = await this.run(['log', '--no-show-signature', '--no-renames', '--ignore-submodules', '--no-ext-diff', '--name-only', '--format=', '-z', ...tips, `^${base}`, '--']);
    return [...new Set(names.toString().split('\0').filter(Boolean))];
  }

  /** The contents of files in a commit, or in the index without one, by their paths. Missing files are left out. */
  async contents(paths: readonly string[], commit = '', index?: string): Promise<Map<string, Buffer>> {
    // each name is one line
    const asked = paths.filter((name) => !name.includes('\n'));
    if (!asked.length) return new Map();
    const output = await this.run(['cat-file', '--batch'], { input: asked.map((name) => `${commit}:${name}\n`).join(''), index });
    const contents = readBatch(output, asked.length);
    return new Map(asked.flatMap((name, i): [string, Buffer][] => (contents[i] ? [[name, contents[i]]] : [])));
  }

  /** The last moves of `HEAD`, the newest first. */
  async headMoves(most = 100): Promise<HeadMove[]> {
    const result = await runGit(this.git, this.root, ['log', '--walk-reflogs', '--no-show-signature', `--max-count=${most}`, '--format=%H %gs', 'HEAD', '--']);
    if (result?.code !== 0) return [];
    return result.output.toString().split(/\r?\n/).filter(Boolean).map((line) => ({ commit: line.slice(0, line.indexOf(' ')), subject: line.slice(line.indexOf(' ') + 1) }));
  }

  /** The Git folder of this working tree. */
  async folder(): Promise<string> {
    return path.resolve(this.root, (await this.run(['rev-parse', '--git-dir'])).toString().replace(/\r?\n$/, ''));
  }

  /** The folder of the hooks, and whether the user or a tool chose another one than that of Git. */
  async hooks(): Promise<{ readonly folder: string; readonly isOwn: boolean }> {
    const folder = (await this.run(['rev-parse', '--git-path', 'hooks'])).toString().replace(/\r?\n$/, '');
    return { folder: path.resolve(this.root, folder), isOwn: (await this.line(['config', '--get', 'core.hooksPath'])) === undefined };
  }
}
