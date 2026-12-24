/** The map that finds the keys below a folder (`docs/specs/diagnostics/workspace-index.md` §4.2, Deleted folders). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PathMap } from '../src/analyzer/path-map';

const filled = (...keys: string[]): PathMap<number> => {
  const map = new PathMap<number>();
  keys.forEach((key, k) => map.set(key, k));
  return map;
};

test('path map: keys below a folder, the folder itself, and names that only start alike', () => {
  const map = filled('mem://ws/a/X', 'mem://ws/a/b/Y', 'mem://ws/ab/Z', 'mem://ws/a.b', 'untitled:U');
  assert.deepEqual(map.keysUnder('mem://ws/a').sort(), ['mem://ws/a/X', 'mem://ws/a/b/Y']);
  assert.deepEqual(map.keysUnder('mem://ws/a/X'), ['mem://ws/a/X']);
  assert.deepEqual(map.keysUnder('untitled:U'), ['untitled:U']);
  assert.equal(map.keysUnder('mem://ws').length, 4);
  assert.deepEqual([map.hasUnder('mem://ws/a/b'), map.hasUnder('mem://ws/a/c'), map.hasUnder('mem://ws/A')], [true, false, false]);
  // still a map, in the order of insertion
  assert.equal(map.get('mem://ws/ab/Z'), 2);
  assert.deepEqual([...map.keys()].slice(0, 2), ['mem://ws/a/X', 'mem://ws/a/b/Y']);
});

test('path map: a key that is a folder of others, and folders that end with their last key', () => {
  const map = filled('a', 'a/b', 'a/b/c');
  assert.equal(map.delete('a/b'), true);
  assert.equal(map.delete('a/b'), false);
  assert.deepEqual(map.keysUnder('a').sort(), ['a', 'a/b/c']);
  map.delete('a/b/c');
  assert.deepEqual([map.hasUnder('a/b'), map.hasUnder('a')], [false, true]);
  map.set('a/b/c', 1);
  map.clear();
  assert.deepEqual([map.size, map.hasUnder('a'), map.keysUnder('a').length], [0, false, 0]);
});

test('path map: another separator', () => {
  const map = new PathMap<true>('\\');
  map.set('C:\\w\\a', true);
  assert.deepEqual([map.keysUnder('C:\\w'), map.hasUnder('C:')], [['C:\\w\\a'], true]);
});

test('path map: the same keys as a look through all of them, after many changes', () => {
  // a fixed sequence of numbers, so that a failure repeats
  let seed = 7;
  const next = (below: number): number => (seed = (seed * 48271) % 2147483647) % below;
  const path = (): string => Array.from({ length: 1 + next(4) }, () => 'abc'[next(3)]).join('/');
  const map = new PathMap<number>();
  const plain = new Set<string>();
  for (let k = 0; k < 5000; k++) {
    const key = path();
    if (next(2)) {
      map.set(key, k);
      plain.add(key);
    } else {
      assert.equal(map.delete(key), plain.delete(key));
    }
    const at = path();
    const expected = [...plain].filter((p) => p === at || p.startsWith(`${at}/`)).sort();
    assert.deepEqual(map.keysUnder(at).sort(), expected, `below ${at} after change ${k}`);
    assert.equal(map.hasUnder(at), expected.length > 0);
  }
});
