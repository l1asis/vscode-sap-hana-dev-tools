/** How far an export is, and whether the rest fits on the disk (docs/specs/connectivity/data-export.md §3.1). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { countIn, ExportProgress, LARGE_FILE } from '../src/connectivity/export-progress';
import { SqlError, type SqlConnection, type SqlRow } from '../src/connectivity/sql';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

/** An export with a clock of its own. */
function exportOf(total?: number): { readonly progress: ExportProgress; readonly at: (ms: number, rows: number) => string; readonly bar: () => number } {
  let [time, bar] = [0, 0];
  const progress = new ExportProgress(() => time);
  progress.total = total;
  const at = (ms: number, rows: number): string => {
    time = ms;
    const { message, increment = 0 } = progress.step(rows);
    assert.ok(increment >= 0, `${increment} at ${ms}`);
    bar += increment;
    return message;
  };
  return { progress, at, bar: () => bar };
}

test('progress: the share and the time that is left, once the number of rows is known', () => {
  const { progress, at, bar } = exportOf();
  assert.deepEqual([at(SECOND, 300_000), bar()], ['300,000 rows', 0]);
  progress.total = 1_000_000_000;
  assert.equal(at(6 * SECOND, 1_800_000), '1,800,000 rows (0%), about 56 min left');
  assert.equal(at(6 * SECOND + 1, 250_000_000), '250,000,000 rows (25%), less than a minute left');
  assert.ok(Math.abs(bar() - 25) < 1e-9, String(bar()));
  assert.equal(at(7 * SECOND, 999_999_999), '999,999,999 rows (99%), less than a minute left');
  // more than were counted
  assert.deepEqual([at(8 * SECOND, 1_000_000_000), at(9 * SECOND, 1_200_000_000)], ['1,000,000,000 rows', '1,200,000,000 rows']);
  assert.ok(bar() <= 100);
  // nothing is written yet
  assert.equal(exportOf(10).at(SECOND, 0), '0 rows (0%)');
  assert.equal(exportOf(0).at(SECOND, 0), '0 rows');
});

test('progress: the time is in minutes, and in ten minutes from one hour on', () => {
  // one row in `each` milliseconds, and 100 rows to come
  const left = (each: number): string => exportOf(101).at(each, 1).replace(/^1 rows \(0%\), /, '');
  assert.deepEqual(
    [MINUTE - 100, MINUTE, 90 * SECOND, 59 * MINUTE, HOUR, HOUR + MINUTE, 100 * MINUTE, 2 * HOUR, 30 * HOUR].map((ms) => left(ms / 100)),
    ['less than a minute left', 'about 1 min left', 'about 2 min left', 'about 59 min left', 'about 1 h left', 'about 1 h 10 min left', 'about 1 h 40 min left', 'about 2 h left', 'about 30 h left'],
  );
});

test('progress: the speed is the one of the last minute, not of the whole export', () => {
  const { at } = exportOf(1_000_000);
  let rows = 0;
  for (let s = 1; s <= 120; s++) at(s * SECOND, (rows += 1000));
  // ten times slower from now on: 880,000 rows are left
  const texts: string[] = [];
  for (let s = 121; s <= 240; s++) texts.push(at(s * SECOND, (rows += 100)));
  assert.match(texts[0], /about 1[56] min left$/);
  assert.match(texts[119], /\(13%\), about 2 h 30 min left$/);
  // and a stop is no speed at all
  const stopped = exportOf(1_000_000);
  stopped.at(SECOND, 1000);
  for (let s = 40; s <= 160; s += 40) stopped.at(s * SECOND, 1000);
  assert.equal(stopped.at(170 * SECOND, 1000), '1,000 rows (0%)');
});

test('disk: an export ends when the rest is clearly too large, and asks for the space rarely', async () => {
  const MB = 1024 * 1024;
  /** An export with 1 MB for 1,000 rows, on a disk with `free` bytes. */
  const writing = async (total: number | undefined, free: number | undefined): Promise<{ readonly mb: number; readonly asked: number; readonly problem?: string }> => {
    const { progress, at } = exportOf(total);
    let [mb, asked] = [0, 0];
    try {
      for (mb = 1; mb <= 1000; mb++) {
        at(mb * SECOND, mb * 1000);
        await progress.checkSpace(mb * MB, async () => (asked++, free === undefined ? undefined : free - mb * MB));
      }
      return { mb: mb - 1, asked };
    } catch (error) {
      return { mb, asked, problem: (error as Error).message };
    }
  };
  assert.deepEqual(await writing(1_000_000, 100 * MB), { mb: 64, asked: 1, problem: 'the rest of the file needs about 0.98 GB, and its disk has only 0.038 GB free. Free some space, or choose another disk.' });
  // it fits, also when little is left
  assert.deepEqual(await writing(1_000_000, 1001 * MB), { mb: 1000, asked: 15 });
  // a little too small: the first rows do not prove it
  const near = await writing(1_000_000, 900 * MB);
  assert.ok(near.problem && near.mb > 64 && near.mb < 900, JSON.stringify(near));
  // nobody knows the number of rows, or the space
  assert.deepEqual(await writing(undefined, 1), { mb: 1000, asked: 0 });
  assert.deepEqual(await writing(1_000_000, undefined), { mb: 1000, asked: 15 });
});

test('disk: a few large rows at the beginning prove nothing, and a number that comes late is used at once', async () => {
  const { progress, at } = exportOf(1_000_000);
  const full = async (): Promise<number> => 0;
  at(SECOND, 0);
  await progress.checkSpace(LARGE_FILE * 2, full);
  at(2 * SECOND, 999);
  await progress.checkSpace(LARGE_FILE * 3, full);
  progress.total = undefined;
  at(3 * SECOND, 2000);
  await progress.checkSpace(LARGE_FILE * 4, full);
  progress.total = 1_000_000;
  await assert.rejects(progress.checkSpace(LARGE_FILE * 4 + 1, full), /has only 0 GB free/);
});

/** A session that answers a query with `query`. `closed` counts how often it ends. */
function counting(query: () => Promise<readonly SqlRow[]>): { readonly open: () => Promise<SqlConnection>; readonly closed: () => number } {
  let closed = 0;
  return { open: async () => ({ query, call: () => assert.fail('calls nothing'), close: async () => void closed++ }) as unknown as SqlConnection, closed: () => closed };
}
const settled = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const never = <T>(): Promise<T> => new Promise(() => undefined);
const going = (): AbortSignal => new AbortController().signal;

test('count: in a session that ends with it, and nothing that goes wrong is an error', async () => {
  const good = counting(async () => [{ N: '1000000000' }]);
  assert.equal(await countIn(good.open, 'Q', going()), 1_000_000_000);
  const refused = counting(() => Promise.reject(new SqlError(258, 'insufficient privilege')));
  assert.equal(await countIn(refused.open, 'Q', going()), undefined);
  await settled();
  assert.deepEqual([good.closed(), refused.closed()], [1, 1]);
  // no password is stored, and a login that fails
  assert.equal(await countIn(async () => undefined, 'Q', going()), undefined);
  assert.equal(await countIn(() => Promise.reject(new Error('no network')), 'Q', going()), undefined);
});

test('count: it ends after its time and with the export, also during the login', async () => {
  const slow = counting(never);
  assert.equal(await countIn(slow.open, 'Q', going(), 20), undefined);
  const stop = new AbortController();
  const stopped = countIn(slow.open, 'Q', stop.signal);
  await settled();
  stop.abort();
  assert.equal(await stopped, undefined);
  await settled();
  assert.equal(slow.closed(), 2);
  assert.equal(await countIn(() => assert.fail('it has ended before'), 'Q', stop.signal), undefined);
  // the login comes through after the end
  const late = counting(never);
  let login = (): void => undefined;
  const opening = new Promise<void>((resolve) => (login = resolve));
  assert.equal(await countIn(() => opening.then(late.open), 'Q', going(), 20), undefined);
  assert.equal(late.closed(), 0);
  login();
  await settled();
  assert.equal(late.closed(), 1);
});
