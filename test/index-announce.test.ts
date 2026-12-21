/**
 * The changes of several files of the workspace schema index announced together (`docs/specs/diagnostics/workspace-index.md`
 * §4.4 Changes together): `SignatureChanges` gives the names that one announcement for each file would give, and works
 * out the dependents once for the group.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../src/analyzer/schema-extract';
import { changedSignatureNames, SchemaIndex, SignatureChanges, type FileSchemaContent } from '../src/analyzer/schema-index';

const ROOT = 'mem://ws';
const read = (p: string, text: string): FileSchemaContent =>
  extractSchemaContent({ text, languageId: p.slice(p.lastIndexOf('.') + 1), file: `${ROOT}/${p}`, root: ROOT, path: p });

function indexOf(files: Record<string, string>): SchemaIndex {
  const index = new SchemaIndex();
  for (const [p, text] of Object.entries(files)) index.set(`${ROOT}/${p}`, read(p, text));
  return index;
}

/** A change of one file: its new text, or `undefined` when it is deleted. */
type Step = readonly [path: string, text: string | undefined];

const apply = ([p, text]: Step): { key: string; after: FileSchemaContent | undefined } => {
  const key = `${ROOT}/${p}`;
  return { key, after: text === undefined ? undefined : read(p, text) };
};
const put = (index: SchemaIndex, key: string, after: FileSchemaContent | undefined): void => {
  if (after) index.set(key, after);
  else index.delete(key);
};

/** The names of one announcement for each step, together. */
function oneByOne(files: Record<string, string>, steps: readonly Step[]): string[] {
  const index = indexOf(files);
  const out = new Set<string>();
  for (const step of steps) {
    const { key, after } = apply(step);
    const [before, types] = [index.contentOf(key), index.cdsTypes()];
    put(index, key, after);
    const names = changedSignatureNames(before, after);
    if (names.size > 0) for (const name of index.dependentsOf(names, types)) out.add(name);
  }
  return [...out].sort();
}

/** The names `SignatureChanges` announces for all steps, and how often it worked out dependents. */
function together(files: Record<string, string>, steps: readonly Step[]): { names: string[]; computed: number } {
  const index = indexOf(files);
  let computed = 0;
  const dependentsOf = index.dependentsOf.bind(index);
  index.dependentsOf = (...args) => {
    computed++;
    return dependentsOf(...args);
  };
  const changes = new SignatureChanges();
  for (const step of steps) {
    const { key, after } = apply(step);
    changes.record(index, index.contentOf(key), after);
    put(index, key, after);
  }
  assert.equal(changes.waiting, true);
  const names = changes.take(index);
  assert.equal(changes.waiting, false);
  return { names: [...(names ?? [])].sort(), computed };
}

const table = (name: string): string => `COLUMN TABLE ${name} (\n  ID INTEGER NOT NULL\n)\n`;
const synonym = (name: string, target: string): string => `{ "app::${name}": { "target": { "object": "${target}" } } }`;
const TABLES: Step[] = Array.from({ length: 40 }, (_, i) => [`db/t${i}.hdbtable`, table(`T${i}`)]);

test('announced together: new tables with a view and a synonym that read one of them, in either order', () => {
  const files = { 'db/base.hdbtable': table('BASE') };
  const view: Step = ['db/v.hdbview', 'VIEW V AS SELECT ID FROM T3'];
  const syn: Step = ['db/s.hdbsynonym', synonym('S', 'V')];
  for (const steps of [[...TABLES, view, syn], [syn, view, ...TABLES]]) {
    const expected = oneByOne(files, steps);
    assert.ok(expected.includes('V') && expected.includes('S') && expected.includes('T39'), expected.join());
    assert.deepEqual(together(files, steps), { names: expected, computed: 1 });
  }
});

test('announced together: a CDS type and the entity that uses it, changed in turn', () => {
  const types = (code: string): string => `namespace app; context types { type Code : ${code}; };`;
  const shop = (more: string): string => `namespace app; using app::types.Code; context shop { entity Run { key id : Integer; code : Code;${more} }; };`;
  const files = { 'db/types.hdbcds': types('String(8)'), 'db/shop.hdbcds': shop(''), 'db/k.hdbsynonym': synonym('RUN', 'app::shop.Run') };
  for (const steps of [
    [['db/types.hdbcds', types('String(4)')], ['db/shop.hdbcds', shop(' n : Integer;')]],
    [['db/shop.hdbcds', shop(' n : Integer;')], ['db/types.hdbcds', types('String(4)')]],
    // back to where it was: the names are still announced, as one by one
    [['db/types.hdbcds', types('String(4)')], ['db/types.hdbcds', types('String(8)')]],
  ] satisfies Step[][]) {
    const expected = oneByOne(files, steps);
    assert.deepEqual(expected, ['RUN', 'shop.Run', 'types.Code'].filter((n) => expected.includes(n)));
    assert.ok(expected.includes('shop.Run'), expected.join());
    assert.deepEqual(together(files, steps), { names: expected, computed: 1 });
  }
});

test('announced together: deleted files take their readers and synonyms along', () => {
  const files = {
    ...Object.fromEntries(TABLES),
    'db/v.hdbview': 'VIEW V AS SELECT ID FROM T3',
    'db/s.hdbsynonym': synonym('S', 'V'),
  };
  const steps: Step[] = TABLES.map(([p]) => [p, undefined]);
  const expected = oneByOne(files, steps);
  assert.ok(['S', 'T0', 'T3', 'T39', 'V'].every((n) => expected.includes(n)), expected.join());
  assert.deepEqual(together(files, steps), { names: expected, computed: 1 });
});

test('announced together: a change of no signature has no name, and nothing recorded is no change', () => {
  const files = { 'db/t.hdbtable': table('T') };
  assert.deepEqual(together(files, [['db/t.hdbtable', `\n\n${table('T')}`]]), { names: [], computed: 0 });
  const index = indexOf(files);
  const changes = new SignatureChanges();
  assert.equal(changes.waiting, false);
  assert.equal(changes.take(index), undefined);
  // a file that is not there and stays away
  changes.record(index, undefined, undefined);
  assert.deepEqual(changes.take(index), new Set());
  assert.equal(changes.take(index), undefined);
});
