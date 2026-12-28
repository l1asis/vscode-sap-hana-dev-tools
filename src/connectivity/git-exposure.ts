/** Whether Git would commit a file with passwords (`docs/specs/connectivity/service-bindings.md` §5.2). */
import { execFile } from 'node:child_process';
import * as path from 'node:path';

/** `tracked`: Git has the file already. `untracked`: the next commit can take it. */
export type GitExposure = 'tracked' | 'untracked';

const TIMEOUT = 10_000;

/** Runs Git beside the file and gives its exit code and output; `undefined` when it does not run. It changes nothing. */
function run(git: string, file: string, args: readonly string[]): Promise<{ readonly code: number; readonly output: string } | undefined> {
  return new Promise((resolve) => {
    const options = { cwd: path.dirname(file), timeout: TIMEOUT, windowsHide: true, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } };
    execFile(git, ['-c', 'core.fsmonitor=false', ...args, '--', path.basename(file)], options, (error, output) => {
      if (!error) resolve({ code: 0, output });
      else resolve(typeof error.code === 'number' ? { code: error.code, output } : undefined);
    });
  });
}

/** `undefined` when Git ignores the file, when it is in no repository, or when Git does not run. */
export async function gitExposureOf(file: string, git = 'git'): Promise<GitExposure | undefined> {
  // a file that Git has already does not count as ignored
  const ignored = await run(git, file, ['check-ignore', '-q']);
  if (ignored?.code !== 1) return undefined;
  return (await run(git, file, ['ls-files']))?.output.trim() ? 'tracked' : 'untracked';
}
