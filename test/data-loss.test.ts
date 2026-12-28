/** Data that an activation or a deployment takes away (`docs/specs/connectivity/git-changes.md` §4.3). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { lostData, type LostData } from '../src/connectivity/data-loss';

const change = (path: string, before: string | undefined, after: string | undefined, languageId = path.slice(path.lastIndexOf('.') + 1)) => ({
  path,
  languageId,
  before: before === undefined ? undefined : Buffer.from(before),
  after: after === undefined ? undefined : Buffer.from(after),
});
const lost = (...tables: string[]): LostData => ({ tables, columns: [] });
const lostColumns = (...columns: string[]): LostData => ({ tables: [], columns });

const table = (columns: string, name = 'ITEM'): string => `COLUMN TABLE "${name}" (${columns})`;
const TWO = table('"ID" INTEGER, "PRICE" INTEGER');
const ONE = table('"ID" INTEGER');

test('lost data: a table of HDI and its columns', () => {
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, undefined)]), lost('ITEM'));
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, ONE)]), lostColumns('ITEM.PRICE'));
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, table('"ID" INTEGER, "COST" INTEGER'))]), lostColumns('ITEM.PRICE'));
  assert.deepEqual(lostData([change('src/item.hdbtable', ONE, TWO)]), lost());
  assert.deepEqual(lostData([change('src/item.hdbtable', undefined, TWO)]), lost());
  // the table is in another file now
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, undefined), change('src/other.hdbtable', undefined, TWO)]), lost());
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, undefined), change('src/other.hdbtable', undefined, ONE)]), lostColumns('ITEM.PRICE'));
  assert.deepEqual(lostData([change('src/item.hdbtable', TWO, undefined), change('src/item.hdbdropcreatetable', undefined, TWO)]), lost('ITEM'));
  assert.deepEqual(lostData([change('src/item.hdbview', 'VIEW "V" AS SELECT 1 AS "A" FROM DUMMY', undefined)]), lost());
});

test('lost data: a file that cannot be read is named itself', () => {
  assert.deepEqual(lostData([change('src/item.hdbtable', '???', undefined)]), lost('src/item.hdbtable'));
  assert.deepEqual(lostData([change('src/item.hdbtable', '???', ONE)]), lost());
});

test('lost data: a classic table has the name with its package', () => {
  const classic = (...columns: string[]): string => `table.schemaName = "UNIT";\ntable.tableType = COLUMNSTORE;\ntable.columns = [${columns.map((name) => `{name = "${name}"; sqlType = INTEGER;}`).join(', ')}];`;
  assert.deepEqual(lostData([change('unit/data/item.hdbtable', classic('ID', 'PRICE'), undefined)]), lost('unit.data::item'));
  assert.deepEqual(lostData([change('unit/data/item.hdbtable', classic('ID', 'PRICE'), classic('ID'))]), lostColumns('unit.data::item.PRICE'));
});

test('lost data: the entities of a CDS file', () => {
  const cds = (body: string): string => `namespace unit.data;\n@Schema: 'UNIT'\ncontext shop {\n${body}\n};\n`;
  const item = 'entity Item { key ID : Integer; Price : Integer; };';
  const part = 'entity Part { key ID : Integer; };';
  assert.deepEqual(lostData([change('unit/data/shop.hdbdd', cds(`${item}\n${part}`), cds(item))]), lost('unit.data::shop.Part'));
  assert.deepEqual(lostData([change('unit/data/shop.hdbdd', cds(item), cds('entity Item { key ID : Integer; };'))]), lostColumns('unit.data::shop.Item.Price'));
});
