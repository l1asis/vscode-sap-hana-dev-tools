/**
 * A small sequential test harness for the extension host, where `node --test` cannot run. Cases run in the order
 * they are registered and share the one VS Code window, so a case may rely on the state the cases before it left.
 */

import * as fs from 'node:fs';

export interface HostCase {
  readonly name: string;
  readonly fn: () => unknown;
}

export const cases: HostCase[] = [];

/** The longest one case may take. */
export const CASE_TIMEOUT_MS = 60_000;

export function test(name: string, fn: () => unknown): void {
  cases.push({ name, fn });
}

/**
 * Deletes a file or folder from the disk. On Windows a file that VS Code still reads stays in its folder for a moment, and
 * deleting the folder then fails (`ENOTEMPTY`, `EBUSY`, `EPERM`): it is tried again for about half a second.
 * `force`: the path may be missing.
 */
export function remove(fsPath: string, options: { readonly force?: boolean } = {}): void {
  fs.rmSync(fsPath, { recursive: true, maxRetries: 10, retryDelay: 10, ...options });
}

export const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `probe` until it returns without throwing, and returns its result. The index updates after a build, a watcher
 * event or a 300 ms pause in typing, so its effects are awaited rather than expected at once. Throws the probe's
 * last error after `timeoutMs`.
 */
export async function eventually<T>(probe: () => T | Promise<T>, timeoutMs = 15_000): Promise<T> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await probe();
    } catch (err) {
      if (Date.now() > end) throw err;
    }
    await pause(100);
  }
}

/** Runs `fn`, failing when it takes longer than `ms`. */
export async function withTimeout(fn: () => unknown, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  try {
    await Promise.race([Promise.resolve().then(fn), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
