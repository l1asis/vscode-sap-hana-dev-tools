/**
 * Reads ahead of the one item being worked on (docs/specs/diagnostics/workspace-index.md §4.1 Pace): the reads of
 * files overlap, while what is done with each file stays one after another, in the order of the files.
 */

/**
 * Calls `fetch` for `items` in their order, with up to `width` calls under way at once, and passes each result to
 * `take` in the order of `items`, one after another: `take` of an item starts after `take` of the one before ends.
 * Stops when `take` returns `false`; the calls still under way then end unheard. A call that fails makes `readAhead`
 * fail when its turn comes.
 */
export async function readAhead<T, R>(
  items: readonly T[],
  width: number,
  fetch: (item: T) => Promise<R>,
  take: (item: T, result: R) => Promise<boolean | void> | boolean | void
): Promise<void> {
  const started = new Map<number, Promise<R>>();
  let next = 0;
  for (let i = 0; i < items.length; i++) {
    for (; next < items.length && next < i + Math.max(1, width); next++) {
      const call = fetch(items[next]);
      // a call that fails after `take` stopped is not waited for
      call.catch(() => undefined);
      started.set(next, call);
    }
    const result = await started.get(i)!;
    started.delete(i);
    if ((await take(items[i], result)) === false) return;
  }
}
