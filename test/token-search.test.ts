/** The searches in token lists (`src/formatter/token-search.ts`) and the positions that read a list once. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { indexFrom, tokensWithin } from '../src/formatter/token-search';
import { tokenize } from '../src/formatter/tokenizer';
import { objectPositionAt } from '../src/sql/workspace-intellisense';

test('indexFrom: the first item at the index or later', () => {
  const items = [3, 1, 3, 2];
  assert.equal(indexFrom(items, 0, (n) => n === 3), 0);
  assert.equal(indexFrom(items, 1, (n) => n === 3), 2);
  assert.equal(indexFrom(items, -5, (n) => n === 1), 1);
  assert.equal(indexFrom(items, 3, (n) => n === 3), -1);
  assert.equal(indexFrom(items, 9, () => true), -1);
  assert.equal(indexFrom([], 0, () => true), -1);
});

test('tokensWithin: the same tokens as a filter over the whole list', () => {
  const tokens = tokenize('SELECT a, "b c" FROM t -- note\nWHERE x = 1;');
  const end = tokens[tokens.length - 1].end;
  for (let from = -1; from <= end + 1; from++) {
    for (let to = from; to <= end + 1; to++) {
      assert.deepEqual(tokensWithin(tokens, from, to), tokens.filter((t) => t.start >= from && t.end <= to), `${from}..${to}`);
    }
  }
  assert.deepEqual(tokensWithin([], 0, 5), []);
});

test('objectPositionAt: a comma belongs to the FROM list of its own query level', () => {
  /** The words after a comma that start a relation. */
  const after = (sql: string): string[] => {
    const code = tokenize(sql);
    return code.filter((t, k) => t.type === 'word' && code[k - 1]?.text === ',' && objectPositionAt(code, k) === 'relation').map((t) => t.text);
  };
  assert.deepEqual(after('SELECT a, b FROM t1, t2 WHERE c IN (1, d) ORDER BY e, f'), ['t2']);
  assert.deepEqual(after('SELECT a, (SELECT m FROM u1, u2), b FROM t1, (SELECT c, d FROM v1, v2) x, t3'), ['u2', 'v2', 't3']);
  assert.deepEqual(after('SELECT 1 FROM fn(p, q) f, t2'), ['t2']);
  assert.deepEqual(after('SELECT 1 FROM t1; x, y'), []);
  // unbalanced parentheses
  assert.deepEqual(after('SELECT 1 FROM t1), t2'), []);
  assert.deepEqual(after('SELECT 1 FROM (t1, t2'), []);
  assert.deepEqual(after('f(a; SELECT 1 FROM t1, t2), t3'), ['t2']);
});
