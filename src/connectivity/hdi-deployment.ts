/** Deploying files to an HDI container, and undeploying them (`docs/specs/connectivity/hdi-deployment.md` §4). */
import { createHash } from 'node:crypto';
import type { HdiContainer, HdiFile, HdiJob, HdiMessage, HdiObject } from './hdi-container';

const POLL_MS = 500;
const CANCEL_LIMIT_MS = 10_000;
/** How often a request may be missing in the list of the makes. */
const MOST_MISSING = 20;

export interface FollowOptions {
  readonly signal?: AbortSignal;
  /** What the container does now, for a progress. */
  readonly report?: (text: string) => void;
  /** Gets each message once. */
  readonly log?: (message: HdiMessage) => void;
  /** The time between two looks at a make, and the longest wait for `CANCEL`. Tests shorten them. */
  readonly pollMs?: number;
  readonly cancelMs?: number;
  /** Finds the errors of the make, and changes no object and no deployed file. */
  readonly simulate?: boolean;
}

/** `running`: it was to be cancelled, and the database could not end it in time. */
export type Outcome = 'done' | 'failed' | 'stopped' | 'running';

export interface MakeResult {
  readonly outcome: Outcome;
  readonly messages: readonly HdiMessage[];
}

export interface Deployment extends MakeResult {
  /** The files of the make, without the configuration. */
  readonly made: readonly string[];
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });

/** The answer of a call, or the reason of the signal when that comes first. The caller then closes the session, which ends the call. */
const orAbort = <T>(call: Promise<T>, signal?: AbortSignal): Promise<T> =>
  new Promise((resolve, reject) => {
    const abort = (): void => reject(signal!.reason);
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort, { once: true });
    call.then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
  });

const waitingFor = ({ user, status, current, total }: HdiJob): string => `waiting for the deployment of ${user}${total > 1 ? ` (${current} of ${total})` : status ? ` (${status})` : ''}`;

/** Waits until no make runs in the container (§4.4), because every other call would wait for it without saying why. */
export async function whenFree(container: HdiContainer, { signal, report, pollMs = POLL_MS }: FollowOptions = {}): Promise<void> {
  for (;;) {
    signal?.throwIfAborted();
    const [first] = await container.jobs();
    if (!first) return;
    report?.(waitingFor(first));
    await sleep(pollMs, signal);
  }
}

const isError = ({ severity }: HdiMessage): boolean => severity === 'ERROR';

/** How a make ended (§4.3). The first summary is the one of `MAKE_ASYNC` itself. */
function outcomeOf(messages: readonly HdiMessage[]): Outcome {
  const summaries = messages.filter(({ level, type }) => level === 0 && type === 'SUMMARY');
  if (summaries.length < 2) return 'stopped';
  return isError(summaries[summaries.length - 1]) ? 'failed' : 'done';
}

/** Runs a make and follows it to its end. The signal cancels it in the container. */
export async function make(container: HdiContainer, deploy: readonly string[], undeploy: readonly string[], options: FollowOptions = {}): Promise<MakeResult> {
  const { signal, report, log, pollMs = POLL_MS, cancelMs = CANCEL_LIMIT_MS, simulate } = options;
  signal?.throwIfAborted();
  const requestId = await container.startMake(deploy, undeploy, simulate);
  const messages: HdiMessage[] = [];
  let last = 0;
  const read = async (): Promise<void> => {
    const found = await container.messages(requestId, last);
    last = found.last;
    messages.push(...found.messages);
    if (log) found.messages.forEach(log);
  };
  let cancelled = false;
  /** How often the request was seen without a connection of its own, or was not there yet. */
  let idle = 0;
  let missing = 0;
  while (idle < 2 && missing < MOST_MISSING) {
    if (signal?.aborted && !cancelled) {
      cancelled = true;
      report?.('cancelling');
      const cancelling = container.cancel(requestId).then(() => true);
      const answered = await Promise.race([cancelling, sleep(cancelMs).then(() => false)]);
      if (!answered) {
        // it fails when the session is closed
        cancelling.catch(() => undefined);
        return { outcome: 'running', messages };
      }
    }
    await sleep(pollMs, cancelled ? undefined : signal);
    const jobs = await container.jobs(requestId);
    const own = jobs.find((job) => job.requestId === requestId);
    if (own) idle = own.active ? 0 : idle + 1;
    else missing++;
    await read();
    if (idle && outcomeOf(messages) !== 'stopped') break;
    const before = jobs.find((job) => job.active);
    if (cancelled || !own?.active) continue;
    if (before && before !== own) report?.(waitingFor(before));
    else report?.(own.total > 1 ? `${own.current} of ${own.total}` : own.status);
  }
  return { outcome: outcomeOf(messages), messages };
}

/** The folders above the paths, from the top. */
export function foldersOf(paths: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const path of paths) for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) folders.add(path.slice(0, at + 1));
  return [...folders].sort((a, b) => a.length - b.length);
}

export interface DeployRequest {
  readonly files: readonly HdiFile[];
  /** The `.hdiconfig` and `.hdinamespace` files that the files need. */
  readonly configuration: readonly HdiFile[];
  /** Leaves out the files that are the same in the container. */
  readonly changedOnly: boolean;
  /** Deployed files that are undeployed with the same make. */
  readonly undeploy?: readonly string[];
}

/** Writes the files and makes them (§4.1). An empty `made` with `done`: all of them were deployed already. */
export async function deployFiles(container: HdiContainer, { files, configuration, changedOnly, undeploy = [] }: DeployRequest, options: FollowOptions = {}): Promise<Deployment> {
  await whenFree(container, options);
  options.report?.('writing the files');
  const all = [...configuration, ...files];
  const paths = files.map(({ path }) => path);
  if (all.length) await orAbort(container.write([...foldersOf(all.map(({ path }) => path)).map((path) => ({ path })), ...all]), options.signal);
  const compared = [...configuration.map(({ path }) => path), ...(changedOnly ? paths : [])];
  // without paths, the status is the one of the whole container
  const differs = new Set(compared.length ? (await orAbort(container.status(compared), options.signal)).files.map(({ path }) => path) : []);
  const made = changedOnly ? paths.filter((path) => differs.has(path)) : paths;
  const changed = configuration.map(({ path }) => path).filter((path) => differs.has(path) && !made.includes(path));
  if (!made.length && !changed.length && !undeploy.length) return { outcome: 'done', messages: [], made };
  const result = await make(container, [...changed, ...made], undeploy, options);
  if (result.outcome === 'done' && undeploy.length && !options.simulate) await forget(container, undeploy, options);
  return { ...result, made };
}

/** Deletes undeployed files in the container. Work files that stay do no harm: they are only listed as not deployed. */
const forget = (container: HdiContainer, files: readonly string[], { signal }: FollowOptions): Promise<void> => orAbort(container.delete(files), signal).catch(() => undefined);

/** What an undeployment takes away. */
export interface UndeployPlan {
  readonly files: readonly string[];
  /** The other files that depend on them, also indirectly. */
  readonly dependents: readonly string[];
  readonly objects: readonly HdiObject[];
}

export async function planUndeploy(container: HdiContainer, files: readonly string[], { signal }: FollowOptions = {}): Promise<UndeployPlan> {
  const known = new Set(files);
  for (let open = [...files]; open.length; ) {
    open = [...new Set(await orAbort(container.dependents(open), signal))].filter((path) => path && !known.has(path));
    for (const path of open) known.add(path);
  }
  return { files, dependents: [...known].slice(files.length).sort(), objects: await orAbort(container.objects(known), signal) };
}

export const sha256 = (content: Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** The deployed files with their hashes, once no make runs. A container may leave out a hash: those of `compared` files are then taken from their contents. */
export async function deployedFiles(container: HdiContainer, options: FollowOptions = {}, compared: readonly string[] = []): Promise<Map<string, string>> {
  await whenFree(container, options);
  const files = await orAbort(container.deployed(), options.signal);
  const open = compared.filter((path) => files.get(path) === '');
  for (const [path, content] of await orAbort(container.readAllDeployed(open), options.signal)) files.set(path, sha256(content));
  return files;
}

/** The deployed content of a file, once no make runs. `undefined` when it is not deployed. */
export async function deployedContent(container: HdiContainer, path: string, options: FollowOptions = {}): Promise<Uint8Array | undefined> {
  await whenFree(container, options);
  return orAbort(container.readDeployed(path), options.signal);
}

/** Undeploys the files of a plan with their dependents, and deletes them in the container (§4.2). */
export async function undeployFiles(container: HdiContainer, { files, dependents }: UndeployPlan, options: FollowOptions = {}): Promise<MakeResult> {
  await whenFree(container, options);
  const all = [...files, ...dependents];
  const result = await make(container, [], all, options);
  if (result.outcome === 'done') await forget(container, all, options);
  return result;
}
