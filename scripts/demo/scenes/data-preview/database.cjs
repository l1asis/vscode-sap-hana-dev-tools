// The orders of a shop. The stand-in for the preview knows the filter and the order of the scene.
const { catalogStandIn, column, placed, table } = require('../../../../out/test/helpers/catalog-stand-in');
const { fakeResult, hdbClient } = require('../../../../out/test/helpers/hdb-client');

const SCHEMA_NAME = 'SHOP';
const COLUMNS = { ID: 'INTEGER', ORDERED_AT: 'DATE', CUSTOMER: 'NVARCHAR(80)', COUNTRY: 'NVARCHAR(2)', AMOUNT: 'DECIMAL(15,2)' };
// the types of the driver
const TYPES = [{ dataType: 3, length: 10, fraction: 0 }, { dataType: 63, length: 10, fraction: 0 }, { dataType: 11, length: 80, fraction: 0 }, { dataType: 11, length: 2, fraction: 0 }, { dataType: 5, length: 15, fraction: 2 }];

const CUSTOMERS = [['Alma Bikes', 'DE'], ['Nordlys Outdoor', 'NO'], ['Caf\u00e9 Lumi\u00e8re', 'FR'], ['Harbor Supplies', 'US'], ['Toko Mebel', 'ID'], ['Vela Sports', 'PT'], ['Kiosk am Park', 'DE']];
const ORDERS = Array.from({ length: 2500 }, (_, i) => {
  const [name, country] = CUSTOMERS[(i * 3) % CUSTOMERS.length];
  const day = new Date(Date.UTC(2026, 10, 30 - Math.floor(i / 2))).toISOString().slice(0, 10);
  return [9124 - i, day, name, country, `${((i * 7919) % 2400) + 18}.${String((i * 37) % 100).padStart(2, '0')}`];
});

const query = (sql) => {
  const country = /COUNTRY = '(\w+)'/.exec(sql)?.[1];
  const rows = ORDERS.filter((row) => country === undefined || row[3] === country);
  const amount = /ORDER BY AMOUNT( DESC)?/.exec(sql);
  if (amount) rows.sort((a, b) => (a[4] - b[4]) * (amount[1] ? -1 : 1));
  const limit = Number(/LIMIT (\d+)/.exec(sql)?.[1] ?? rows.length);
  const result = fakeResult(Object.keys(COLUMNS), Math.min(limit, rows.length), (i) => rows[i]);
  return { ...result, metadata: result.metadata.map((one, i) => ({ ...one, ...TYPES[i] })) };
};

const names = ['CUSTOMERS', 'ORDERS', 'PRODUCTS'];
exports.createClient = hdbClient({
  database: catalogStandIn({
    database: 'DEV',
    currentSchema: SCHEMA_NAME,
    views: {
      SCHEMAS: [{ SCHEMA_NAME }, { SCHEMA_NAME: 'ARCHIVE' }],
      TABLES: names.map((name) => table(SCHEMA_NAME, name)),
      TABLE_COLUMNS: placed(Object.entries(COLUMNS).map(([name, type]) => column({ SCHEMA_NAME, TABLE_NAME: 'ORDERS' }, name, type))),
    },
  }),
  runs: { execute: async (sql) => [query(sql)] },
  info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' },
});
