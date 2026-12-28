/** Whether Git would commit a file with passwords (`docs/specs/connectivity/service-bindings.md` §5.2). */
import * as path from 'node:path';
import { runGit } from './git';

/** `tracked`: Git has the file already. `untracked`: the next commit can take it. */
export type GitExposure = 'tracked' | 'untracked';

/** `undefined` when Git ignores the file, when it is in no repository, or when Git does not run. */
export async function gitExposureOf(file: string, git = 'git'): Promise<GitExposure | undefined> {
  const run = (...args: readonly string[]) => runGit(git, path.dirname(file), [...args, '--', path.basename(file)]);
  // a file that Git has already does not count as ignored
  const ignored = await run('check-ignore', '-q');
  if (ignored?.code !== 1) return undefined;
  return (await run('ls-files'))?.output.toString().trim() ? 'tracked' : 'untracked';
}
