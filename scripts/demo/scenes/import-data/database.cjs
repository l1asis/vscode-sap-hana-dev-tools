// The products of a shop, which keep the rows that the scene imports.
const { catalogStandIn, column, placed, table } = require('../../../../out/test/helpers/catalog-stand-in');
const { fakeResult, hdbClient } = require('../../../../out/test/helpers/hdb-client');

const SCHEMA_NAME = 'SHOP';
const TABLE_NAME = 'PRODUCTS';
const COLUMNS = { PRODUCT_ID: 'INTEGER', NAME: 'NVARCHAR(40)', PRICE: 'DECIMAL(9,2)', AVAILABLE_FROM: 'DATE', DISCONTINUED: 'BOOLEAN' };
// the types of the driver
const TYPES = [{ dataType: 3, length: 10, fraction: 0 }, { dataType: 11, length: 40, fraction: 0 }, { dataType: 5, length: 9, fraction: 2 }, { dataType: 63, length: 10, fraction: 0 }, { dataType: 28, length: 1, fraction: 0 }];
const rows = [['101', 'Saddle bag', '39.90', '2025-04-01', false], ['102', 'Front light', '29.90', '2025-09-15', false], ['103', 'Lock', '45.00', '2026-01-10', false]];

const query = () => {
  const result = fakeResult(Object.keys(COLUMNS), rows.length, (i) => rows[i]);
  return { ...result, metadata: result.metadata.map((one, i) => ({ ...one, ...TYPES[i] })) };
};

const owner = { SCHEMA_NAME, TABLE_NAME };
const columns = Object.entries(COLUMNS).map(([name, type], i) => column(owner, name, type, { IS_NULLABLE: i < 2 ? 'FALSE' : 'TRUE', DEFAULT_VALUE: type === 'BOOLEAN' ? 'FALSE' : null }));
exports.createClient = hdbClient({
  database: catalogStandIn({
    database: 'DEV',
    currentSchema: SCHEMA_NAME,
    views: {
      SCHEMAS: [{ SCHEMA_NAME }, { SCHEMA_NAME: 'ARCHIVE' }],
      TABLES: ['CUSTOMERS', 'ORDERS', TABLE_NAME].map((name) => table(SCHEMA_NAME, name)),
      TABLE_COLUMNS: placed(columns),
      INDEX_COLUMNS: placed([{ ...owner, INDEX_NAME: '_SYS_TREE_1', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: 'PRODUCT_ID' }]),
    },
  }),
  runs: {
    execute: async () => [query()],
    batch: async (_, given) => void rows.push(...given.map((row) => [...row, false])),
  },
  info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' },
});
