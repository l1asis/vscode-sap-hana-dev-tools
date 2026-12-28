// The database of a shop, whose files are partly in the workspace.
const { catalogStandIn, column, placed, table } = require('../../../../out/test/helpers/catalog-stand-in');
const { hdbClient } = require('../../../../out/test/helpers/hdb-client');

const SCHEMA_NAME = 'SHOP';
const columnsOf = (key, name, columns) => placed(Object.entries(columns).map(([title, type], i) => column({ SCHEMA_NAME, [key]: name }, title, type, i ? {} : { IS_NULLABLE: 'FALSE' })));
const primaryKey = (name, column) => ({ SCHEMA_NAME, TABLE_NAME: name, INDEX_NAME: `PK_${name}`, CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: column, POSITION: 1 });
const procedure = (name) => ({ SCHEMA_NAME, PROCEDURE_NAME: name, DEFINITION: null });

const tables = {
  CATEGORIES: { ID: 'INTEGER', NAME: 'NVARCHAR(40)' },
  CUSTOMERS: { ID: 'INTEGER', NAME: 'NVARCHAR(80)', COUNTRY: 'NVARCHAR(2)' },
  ORDERS: { ID: 'INTEGER', CUSTOMER_ID: 'INTEGER', STATUS: 'NVARCHAR(10)', ORDERED_AT: 'DATE' },
  ORDER_ITEMS: { ORDER_ID: 'INTEGER', PRODUCT_ID: 'INTEGER', QUANTITY: 'INTEGER', PRICE: 'DECIMAL(15,2)' },
  PRODUCTS: { ID: 'INTEGER', CATEGORY_ID: 'INTEGER', NAME: 'NVARCHAR(80)', PRICE: 'DECIMAL(15,2)' },
  SUPPLIERS: { ID: 'INTEGER', NAME: 'NVARCHAR(80)' },
};
const views = {
  OPEN_ORDERS: { ID: 'INTEGER', NAME: 'NVARCHAR(80)' },
  SALES_BY_CATEGORY: { CATEGORY: 'NVARCHAR(40)', REVENUE: 'DECIMAL(15,2)' },
};

const database = catalogStandIn({
  database: 'DEV',
  currentSchema: SCHEMA_NAME,
  views: {
    SCHEMAS: [{ SCHEMA_NAME }, { SCHEMA_NAME: 'ARCHIVE' }, { SCHEMA_NAME: 'REPORTING' }],
    TABLES: Object.keys(tables).map((name) => table(SCHEMA_NAME, name)),
    TABLE_COLUMNS: Object.entries(tables).flatMap(([name, columns]) => columnsOf('TABLE_NAME', name, columns)),
    INDEX_COLUMNS: Object.entries(tables).map(([name, columns]) => primaryKey(name, Object.keys(columns)[0])),
    VIEWS: Object.keys(views).map((name) => ({ SCHEMA_NAME, VIEW_NAME: name, VIEW_TYPE: 'ROW', COMMENTS: null, DEFINITION: null })),
    VIEW_COLUMNS: Object.entries(views).flatMap(([name, columns]) => columnsOf('VIEW_NAME', name, columns)),
    PROCEDURES: ['ARCHIVE_ORDERS', 'CLOSE_ORDER', 'IMPORT_PRODUCTS'].map(procedure),
  },
  definitions: {
    'SHOP.CLOSE_ORDER': `CREATE PROCEDURE "SHOP"."CLOSE_ORDER" (IN iv_order_id INTEGER)
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
AS
BEGIN
  UPDATE ORDERS
     SET STATUS = 'CLOSED'
   WHERE ID = :iv_order_id;
END`,
  },
});

exports.createClient = hdbClient({ database, info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' } });
