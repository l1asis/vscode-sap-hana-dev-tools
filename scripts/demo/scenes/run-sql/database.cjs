// The orders of a shop, for a query, and a change with two values.
const { fakeResult, hdbClient } = require('../../../../out/test/helpers/hdb-client');

const CUSTOMERS = [['Alma Bikes', 'DE'], ['Nordlys Outdoor', 'NO'], ['Caf\u00e9 Lumi\u00e8re', 'FR'], ['Harbor Supplies', 'US'], ['Toko Mebel', 'ID'], ['Vela Sports', 'PT'], ['Kiosk am Park', 'DE']];
const TYPES = [{ dataType: 3, length: 10, fraction: 0 }, { dataType: 63, length: 10, fraction: 0 }, { dataType: 11, length: 80, fraction: 0 }, { dataType: 11, length: 2, fraction: 0 }, { dataType: 5, length: 15, fraction: 2 }, { dataType: 11, length: 200, fraction: 0 }];
const order = (i) => {
  const [name, country] = CUSTOMERS[(i * 3) % CUSTOMERS.length];
  const day = new Date(Date.UTC(2026, 10, 30 - Math.floor(i / 2))).toISOString().slice(0, 10);
  return [9124 - i, day, name, country, `${((i * 7919) % 2400) + 18}.${String((i * 37) % 100).padStart(2, '0')}`, i % 3 === 1 ? 'Deliver in the morning' : i % 3 ? '' : null];
};
const query = () => {
  const result = fakeResult(['ID', 'ORDERED_AT', 'NAME', 'COUNTRY', 'AMOUNT', 'NOTE'], 2500, order);
  return { ...result, metadata: result.metadata.map((column, i) => ({ ...column, ...TYPES[i] })) };
};

exports.createClient = hdbClient({
  runs: {
    execute: async (sql) => [sql.startsWith('SELECT') ? query() : 1],
    parameters: () => [{ dataType: 11, length: 10, fraction: 0 }, { dataType: 3, length: 10, fraction: 0 }],
  },
  info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' },
});
