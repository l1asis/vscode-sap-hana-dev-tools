/** A catalog in memory with every relation that a diagram of a connection shows. The objects are written for this project. */
import type { SqlRow } from '../../src/connectivity/sql';
import { column, placed, table, type CatalogContent } from './catalog-stand-in';

const key = (owner: SqlRow, ...names: string[]): SqlRow[] => placed(names.map((name) => ({ ...owner, INDEX_NAME: '_SYS_TREE_CS_#1_#P0', CONSTRAINT: 'PRIMARY KEY', COLUMN_NAME: name })));
const foreignKey = (name: string, [schema, from, source]: readonly [string, string, string], [target, to, columnName]: readonly [string, string, string]): SqlRow => ({
  SCHEMA_NAME: schema, TABLE_NAME: from, CONSTRAINT_NAME: name, COLUMN_NAME: source, POSITION: 1,
  REFERENCED_SCHEMA_NAME: target, REFERENCED_TABLE_NAME: to, REFERENCED_COLUMN_NAME: columnName, UPDATE_RULE: 'RESTRICT', DELETE_RULE: 'CASCADE',
});
/** `<schema>.<name>`, with the type after a blank when it is no table. */
const use = (dependent: string, base: string, more: SqlRow = {}): SqlRow => {
  const parts = (text: string): [string, string, string] => {
    const [, schema, name, type = 'TABLE'] = /^(\w+)\.(.+?)(?: ([A-Z]+))?$/.exec(text)!;
    return [schema, name, type];
  };
  const [schema, name, type] = parts(dependent);
  const [baseSchema, baseName, baseType] = parts(base);
  return { DEPENDENT_SCHEMA_NAME: schema, DEPENDENT_OBJECT_NAME: name, DEPENDENT_OBJECT_TYPE: type, BASE_SCHEMA_NAME: baseSchema, BASE_OBJECT_NAME: baseName, BASE_OBJECT_TYPE: baseType, BASE_DATABASE_NAME: 'UNIT', DEPENDENCY_TYPE: 1, ...more };
};
const synonym = (schema: string, name: string, to: string, target: string, type = 'TABLE', database = 'UNIT'): SqlRow => ({ SCHEMA_NAME: schema, SYNONYM_NAME: name, OBJECT_DATABASE: database, OBJECT_SCHEMA: to, OBJECT_NAME: target, OBJECT_TYPE: type });
const view = (schema: string, name: string, type = 'ROW'): SqlRow => ({ SCHEMA_NAME: schema, VIEW_NAME: name, VIEW_TYPE: type, COMMENTS: null, DEFINITION: null });
const procedure = (schema: string, name: string, text: string | null, more: SqlRow = {}): SqlRow => ({ SCHEMA_NAME: schema, PROCEDURE_NAME: name, DEFAULT_SCHEMA_NAME: schema, READ_ONLY: 'FALSE', DEFINITION: text === null ? null : Buffer.from(text), ...more });
const association = (owner: string, name: string, target: string, condition: string, cardinality = 'MANY TO ONE', filter: string | null = null): SqlRow => {
  const [schema, object] = owner.split('.');
  const [targetSchema, targetObject] = target.split('.');
  return { SCHEMA_NAME: schema, OBJECT_NAME: object, OBJECT_TYPE: 'TABLE', ASSOCIATION_NAME: name, TARGET_SCHEMA_NAME: targetSchema, TARGET_OBJECT_NAME: targetObject, TARGET_OBJECT_TYPE: 'TABLE', JOIN_CONDITION: condition, JOIN_CARDINALITY: cardinality, DEFAULT_FILTER: filter };
};

const orders = { SCHEMA_NAME: 'APP', TABLE_NAME: 'ORDERS' };
const customers = { SCHEMA_NAME: 'APP', TABLE_NAME: 'CUSTOMERS' };
const partners = { SCHEMA_NAME: 'CRM', TABLE_NAME: 'PARTNERS' };
const lines = { SCHEMA_NAME: 'APP', TABLE_NAME: 'TT_LINES' };
const openOrders = { SCHEMA_NAME: 'APP', VIEW_NAME: 'V_OPEN' };

export const CLOSE = `CREATE PROCEDURE P_CLOSE (IN LINES TT_LINES, OUT TOTAL INTEGER)
  LANGUAGE SQLSCRIPT AS
BEGIN
  DECLARE USED TT_LOCAL;
  SELECT COUNT(*) INTO TOTAL FROM SY_CUSTOMERS WHERE NAME <> '';
  UPDATE ORDERS SET STATUS = 'C' WHERE ID IN (SELECT ORDER_ID FROM :LINES);
  CALL CRM.P_SYNC(:TOTAL);
  EXEC 'DELETE FROM LOG';
  EXEC 'DELETE FROM GONE';
END`;

export const DIAGRAM: CatalogContent = {
  currentSchema: 'APP',
  definitions: { 'APP.P_CLOSE': CLOSE },
  views: {
    SCHEMAS: ['APP', 'CRM', 'BIG', 'TESTER'].map((name) => ({ SCHEMA_NAME: name })),
    TABLES: [
      table('APP', 'ORDERS'), table('APP', 'CUSTOMERS'), table('APP', 'LOG'), table('APP', 'FAR', { TABLE_TYPE: 'VIRTUAL' }),
      table('APP', 'TT_LINES', { IS_USER_DEFINED_TYPE: 'TRUE' }), table('APP', 'TT_LOCAL', { IS_USER_DEFINED_TYPE: 'TRUE' }),
      table('CRM', 'PARTNERS'), table('CRM', 'ORDERS'), table('SYS', 'DUMMY'),
      ...Array.from({ length: 1200 }, (_, i) => table('BIG', `T${String(i).padStart(4, '0')}`)),
    ],
    TABLE_COLUMNS: [
      ...placed([column(orders, 'ID', 'INTEGER', { IS_NULLABLE: 'FALSE' }), column(orders, 'CUSTOMER', 'INTEGER'), column(orders, 'partner.ID', 'INTEGER'), column(orders, 'STATUS', 'NVARCHAR(1)')]),
      ...placed([column(customers, 'ID', 'INTEGER', { IS_NULLABLE: 'FALSE' }), column(customers, 'NAME', 'NVARCHAR(80)')]),
      ...placed([column(partners, 'ID', 'INTEGER', { IS_NULLABLE: 'FALSE' })]),
      ...placed([column(lines, 'ORDER_ID', 'INTEGER')]),
    ],
    INDEX_COLUMNS: [...key(orders, 'ID'), ...key(customers, 'ID'), ...key(partners, 'ID')],
    REFERENTIAL_CONSTRAINTS: [foreignKey('FK_CUSTOMER', ['APP', 'ORDERS', 'CUSTOMER'], ['APP', 'CUSTOMERS', 'ID'])],
    ASSOCIATIONS: [
      association('APP.ORDERS', 'partner', 'CRM.PARTNERS', '"partner.ID" = "partner"."ID"'),
      association('APP.CUSTOMERS', 'OPEN', 'APP.ORDERS', `"OPEN"."CUSTOMER" = ID`, 'ONE TO MANY', `"OPEN"."STATUS" = 'O'`),
      association('APP.LOG', 'OWNER', 'HR.PEOPLE', 'ID = OWNER.ID'),
    ],
    VIEWS: [
      view('APP', 'V_OPEN'), view('APP', 'V_ADMIN'),
      view('APP', 'app.db::CV_SALES', 'CALC'), view('APP', 'app.db::CV_SALES/REGION/hier/REGION', 'HIERARCHY'),
      view('_SYS_BIC', 'shop/AN_SALES', 'OLAP'), view('_SYS_BIC', 'shop/AN_SALES/olap', 'OLAP'), view('_SYS_BIC', 'shop/CV_TOP', 'CALC'),
      view('CRM', 'V_ALL'),
    ],
    VIEW_COLUMNS: placed([column(openOrders, 'ID', 'INTEGER'), column(openOrders, 'NAME', 'NVARCHAR(80)')]),
    PROCEDURES: [
      procedure('APP', 'P_CLOSE', CLOSE),
      procedure('APP', 'P_SECRET', null),
      procedure('APP', 'P_REPORT', null, { READ_ONLY: 'TRUE' }),
      procedure('CRM', 'P_SYNC', 'CREATE PROCEDURE P_SYNC (IN N INTEGER) AS\nBEGIN\n  EXEC \'DROP TABLE T\' || :N;\n  SELECT ID FROM APP.ORDERS;\nEND'),
    ],
    PROCEDURE_PARAMETERS: [
      { SCHEMA_NAME: 'APP', PROCEDURE_NAME: 'P_SECRET', PARAMETER_NAME: 'LINES', DATA_TYPE_NAME: 'TABLE_TYPE', LENGTH: 0, SCALE: null, PARAMETER_TYPE: 'IN', HAS_DEFAULT_VALUE: 'FALSE', TABLE_TYPE_SCHEMA: 'APP', TABLE_TYPE_NAME: 'TT_LINES', IS_INPLACE_TYPE: 'FALSE', POSITION: 1 },
    ],
    FUNCTIONS: [
      { SCHEMA_NAME: 'APP', FUNCTION_NAME: 'F_VIEWED', FUNCTION_USAGE_TYPE: 'TABLE', DEFAULT_SCHEMA_NAME: 'APP', DEFINITION: null },
      { SCHEMA_NAME: 'APP', FUNCTION_NAME: 'F_INNER', FUNCTION_USAGE_TYPE: 'TABLE', DEFAULT_SCHEMA_NAME: 'APP', DEFINITION: null },
      { SCHEMA_NAME: 'APP', FUNCTION_NAME: 'F_RATE', FUNCTION_USAGE_TYPE: 'SCALAR', DEFAULT_SCHEMA_NAME: 'APP', DEFINITION: null },
    ],
    LIBRARIES: [{ SCHEMA_NAME: 'APP', LIBRARY_NAME: 'L_TOOLS', DEFAULT_SCHEMA_NAME: 'APP', DEFINITION: null }],
    LIBRARY_MEMBERS: [{ SCHEMA_NAME: 'APP', LIBRARY_NAME: 'L_TOOLS', MEMBER_NAME: 'ROUNDED', MEMBER_TYPE: 'FUNCTION', ACCESS_MODE: 'PUBLIC' }],
    SEQUENCES: [{ SCHEMA_NAME: 'APP', SEQUENCE_NAME: 'S_ORDERS' }],
    SYNONYMS: [
      synonym('APP', 'SY_CUSTOMERS', 'APP', 'CUSTOMERS'),
      synonym('APP', 'SY_ELSEWHERE', 'X', 'PARTS', 'TABLE', 'OTHER'),
      synonym('APP', 'SY_SEQUENCE', 'APP', 'S_ORDERS', 'SEQUENCE'),
      synonym('APP', 'SY_TWICE', 'APP', 'SY_CUSTOMERS', 'SYNONYM'),
      synonym('PUBLIC', 'M_TABLES', 'SYS', 'M_TABLES', 'VIEW'),
      synonym('PUBLIC', 'PARTNERS', 'CRM', 'PARTNERS'),
    ],
    OBJECT_DEPENDENCIES: [
      // a synonym and the object behind it are both direct
      use('APP.V_OPEN VIEW', 'APP.SY_CUSTOMERS SYNONYM'), use('APP.V_OPEN VIEW', 'APP.CUSTOMERS'), use('APP.V_OPEN VIEW', 'APP.ORDERS'),
      use('APP.V_OPEN VIEW', 'APP.F_VIEWED FUNCTION'), use('APP.V_OPEN VIEW', 'APP.F_RATE FUNCTION'),
      use('APP.V_OPEN VIEW', 'CRM.PARTNERS', { DEPENDENCY_TYPE: 2 }),
      use('APP.V_ADMIN VIEW', 'PUBLIC.M_TABLES SYNONYM'), use('APP.V_ADMIN VIEW', 'SYS.M_TABLES VIEW'), use('APP.V_ADMIN VIEW', 'SYS.OWN_ADDITION VIEW'),
      use('APP.V_ADMIN VIEW', 'FIN.LEDGER', { BASE_DATABASE_NAME: 'OTHER' }), use('APP.V_ADMIN VIEW', 'APP.SY_ELSEWHERE SYNONYM'),
      use('APP.app.db::CV_SALES/REGION/hier/REGION VIEW', 'APP.app.db::CV_SALES VIEW'), use('APP.app.db::CV_SALES VIEW', 'APP.V_OPEN VIEW'),
      use('CRM.V_ALL VIEW', 'APP.app.db::CV_SALES/REGION/hier/REGION VIEW'), use('CRM.V_ALL VIEW', 'CRM.ORDERS'),
      use('_SYS_BIC.shop/CV_TOP VIEW', '_SYS_BIC.shop/AN_SALES/olap VIEW'), use('_SYS_BIC.shop/AN_SALES/olap VIEW', '_SYS_BIC.shop/AN_SALES VIEW'),
      use('APP.TR_LOG TRIGGER', 'APP.LOG'), use('APP.SY_CUSTOMERS SYNONYM', 'APP.CUSTOMERS'),
      // the static EXEC is missing
      ...['APP.SY_CUSTOMERS SYNONYM', 'APP.CUSTOMERS', 'APP.ORDERS', 'APP.TT_LINES', 'APP.TT_LOCAL', 'CRM.P_SYNC PROCEDURE', 'PUBLIC.SQLSCRIPT_PRINT SYNONYM', 'SYS.SQLSCRIPT_PRINT LIBRARY'].map((base) => use('APP.P_CLOSE PROCEDURE', base)),
      ...['APP.ORDERS', 'APP.TT_LINES', 'APP.TT_LOCAL', 'APP.F_INNER FUNCTION', 'APP.F_RATE FUNCTION', 'APP.L_TOOLS LIBRARY', 'APP.S_ORDERS SEQUENCE', 'SYS.SQLSCRIPT_PRINT LIBRARY'].map((base) => use('APP.P_SECRET PROCEDURE', base)),
      use('APP.P_REPORT PROCEDURE', 'APP.ORDERS'), use('APP.F_INNER FUNCTION', 'APP.LOG'), use('CRM.P_SYNC PROCEDURE', 'APP.ORDERS'),
    ],
  },
};
