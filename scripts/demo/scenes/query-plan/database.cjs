// The plan of a query with a join that has no condition.
const { hdbClient } = require('../../../../out/test/helpers/hdb-client');

const operator = (id, parent, name, rows, cost, own = {}) => ({
  OPERATOR_ID: id, PARENT_OPERATOR_ID: parent, POSITION: 1, OPERATOR_NAME: name, EXECUTION_ENGINE: 'HEX', DATABASE_NAME: null, SCHEMA_NAME: null, TABLE_NAME: null, TABLE_TYPE: null, TABLE_SIZE: null, OUTPUT_SIZE: rows, SUBTREE_COST: cost, OPERATOR_DETAILS: null, OPERATOR_PROPERTIES: null, ...own,
});
const table = (name, size) => ({ SCHEMA_NAME: 'SHOP', TABLE_NAME: name, TABLE_TYPE: 'COLUMN TABLE', TABLE_SIZE: size });
const PLAN = [
  operator(1, null, 'PROJECT', 2100, 21.4, { OPERATOR_DETAILS: 'C.NAME, C.COUNTRY, SUM(O.AMOUNT), MAX(T.TARGET)' }),
  operator(2, 1, 'AGGREGATION', 2100, 21.3, { OPERATOR_DETAILS: 'GROUPING: C.NAME, C.COUNTRY, AGGREGATION: SUM(O.AMOUNT), MAX(T.TARGET)' }),
  operator(3, 2, 'NESTED LOOP JOIN', 9_240_000, 16.8, { OPERATOR_DETAILS: 'INNER LOOP SIZE: 120, RIGHT SIDE INNER LOOP' }),
  operator(4, 3, 'HASH JOIN', 77_000, 0.38, { OPERATOR_DETAILS: 'HASH CONDITION: C.ID = O.CUSTOMER_ID' }),
  operator(5, 4, 'TABLE SCAN', 77_000, 0.21, { ...table('ORDERS', 125_000), OPERATOR_DETAILS: "FILTER CONDITION: O.STATUS = 'CLOSED'" }),
  operator(6, 4, 'TABLE SCAN', 2100, 0.01, { ...table('CUSTOMERS', 2100), POSITION: 2 }),
  operator(7, 3, 'TABLE SCAN', 120, 0.001, { ...table('TARGETS', 120), POSITION: 2 }),
];

exports.createClient = hdbClient({
  runs: { execute: async () => [1], plan: async () => PLAN },
  info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' },
});
