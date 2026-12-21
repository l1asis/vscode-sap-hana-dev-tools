/**
 * `readAhead` (`docs/specs/diagnostics/workspace-index.md` §4.1 Pace): several reads under way at once, their results
 * taken one after another in the order of the items.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readAhead } from '../src/analyzer/read-ahead';

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Reads that end when the test says so (once they started), and the most that were under way at once. */
function controlledReads(): { fetch: (item: number) => Promise<string>; end: (item: number) => Promise<void>; started: number[]; most: () => number } {
  const waiting = new Map<number, () => void>();
  const started: number[] = [];
  let running = 0;
  let most = 0;
  return {
    fetch: (item) =>
      new Promise<string>((resolve) => {
        started.push(item);
        most = Math.max(most, ++running);
        waiting.set(item, () => {
          running--;
          resolve(`r${item}`);
        });
      }),
    end: async (item) => {
      for (let i = 0; !waiting.has(item); i++) {
        assert.ok(i < 1000, `the read of ${item} starts`);
        await tick();
      }
      waiting.get(item)!();
    },
    started,
    most: () => most,
  };
}

test('readAhead: results are taken in order, one after another, whatever order the reads end in', async () => {
  const reads = controlledReads();
  const taken: string[] = [];
  let inTake = false;
  const done = readAhead([0, 1, 2, 3, 4, 5], 3, reads.fetch, async (item, result) => {
    assert.equal(inTake, false, 'one take at a time');
    inTake = true;
    await tick();
    taken.push(`${item}:${result}`);
    inTake = false;
  });
  await tick();
  assert.deepEqual(reads.started, [0, 1, 2]);
  for (const item of [2, 1]) await reads.end(item);
  await tick();
  assert.deepEqual(taken, [], 'the first item is still being read');
  // 5 starts only once 0 to 2 are taken, and is taken after 3 and 4
  for (const item of [0, 5, 4, 3]) await reads.end(item);
  await done;
  assert.deepEqual(taken, ['0:r0', '1:r1', '2:r2', '3:r3', '4:r4', '5:r5']);
  assert.equal(reads.most(), 3);
});

test('readAhead: false from take stops it, and no further read starts', async () => {
  const started: number[] = [];
  const taken: number[] = [];
  await readAhead([0, 1, 2, 3, 4, 5, 6, 7], 2, async (item) => (started.push(item), item), (item) => {
    taken.push(item);
    return item < 2;
  });
  assert.deepEqual(taken, [0, 1, 2]);
  // the read of the next item started before its turn: two at once
  assert.deepEqual(started, [0, 1, 2, 3]);
});

test('readAhead: a read that fails fails it at its turn, after the items before it', async () => {
  const taken: number[] = [];
  const fetch = async (item: number): Promise<number> => {
    if (item === 2) throw new Error('unreadable');
    return item;
  };
  await assert.rejects(readAhead([0, 1, 2, 3], 4, fetch, (item) => void taken.push(item)), /unreadable/);
  assert.deepEqual(taken, [0, 1]);
  // a read that fails after take stopped does not surface
  await readAhead([0, 1, 2, 3], 4, fetch, () => false);
  await tick();
});

test('readAhead: no items, and a width below 1 reads one at a time', async () => {
  let calls = 0;
  await readAhead([], 4, async () => calls++, () => undefined);
  assert.equal(calls, 0);
  const reads = controlledReads();
  const done = readAhead([0, 1, 2], 0, reads.fetch, () => undefined);
  for (const item of [0, 1, 2]) {
    await tick();
    assert.deepEqual(reads.started, [0, 1, 2].slice(0, item + 1));
    await reads.end(item);
  }
  await done;
  assert.equal(reads.most(), 1);
});
