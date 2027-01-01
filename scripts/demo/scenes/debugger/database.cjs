// A procedure that closes orders, and a debugger that stops in it. A system stops at the same lines with these values.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { DebuggerStandIn } = require('../../../../out/test/helpers/debugger-stand-in');
const { fakeResult, hdbClient } = require('../../../../out/test/helpers/hdb-client');

const DEFINITION = `CREATE ${readFileSync(path.join(__dirname, 'workspace/db/CLOSE_ORDERS.hdbprocedure'), 'utf8').replace(/;\s*$/, '')}`;
const OBJECT = { namespace: 'SHOP', name: 'db::CLOSE_ORDERS' };
const ORDERS = [[9118, 'Alma Bikes', '1249.00'], [9121, 'Kiosk am Park', '86.40'], [9124, 'Alma Bikes', '310.50']];
const TYPES = [{ dataType: 3, length: 10, fraction: 0 }, { dataType: 11, length: 80, fraction: 0 }, { dataType: 5, length: 15, fraction: 2 }];
const INTEGER = { dataType: 3, length: 10, fraction: 0 };
const DECIMAL = { dataType: 5, length: 15, fraction: 2 };

let line = 10;
let finish;
const scope = (category, name, type, value) => ({ category, name, type, value, trimmed: false });
const frames = () => {
  const isCounted = line > 10;
  return [{
    location: { line, resourceIdentifier: OBJECT },
    scopes: [
      scope('output', 'CLOSED', 'INTEGER', isCounted ? '3' : null),
      scope('input', 'COUNTRY', 'NVARCHAR(2)', 'DE'),
      { category: 'local', name: 'OPEN_ORDERS', type: 'table', handle: 2000012, rowCount: ORDERS.length },
      scope('output', 'REVENUE', 'DECIMAL(15, 2)', isCounted ? '1645.90' : null),
      scope('system', '::ROWCOUNT', 'BIGINT', isCounted ? '1' : '3'),
    ],
  }];
};

const server = new DebuggerStandIn({
  reply: ({ command, arguments: args }) => {
    if (command === 'backtrace') return { body: { frames: frames() } };
    if (command === 'setBreakpoints') return { body: { breakpoints: args.breakpoints.map(({ handle, location }) => ({ handle, location, attributes: { status: 'valid' }, status: { code: 0 } })) } };
    if (command !== 'continue') return undefined;
    if (args.stepAction) {
      line = 13;
      server.tell('onBreak', { cause: 'stepOver' }, 'server:1:400001:1');
    } else finish();
    return { body: {} };
  },
});
const connection = server.connection();

exports.createClient = hdbClient({
  database: {
    ...connection,
    query: async (sql, parameters) => (/FROM SYS\.PROCEDURES WHERE PROCEDURE_NAME = \?/.test(sql) ? [{ SCHEMA: OBJECT.namespace, NAME: OBJECT.name, DEFINITION, IS_ENCRYPTED: 'FALSE' }] : connection.query(sql, parameters)),
  },
  runs: {
    execute: async (sql) => {
      if (sql.startsWith('SELECT TOP')) {
        const rows = fakeResult(['ID', 'NAME', 'AMOUNT'], ORDERS.length, (i) => ORDERS[i]);
        return [{ ...rows, metadata: rows.metadata.map((column, i) => ({ ...column, ...TYPES[i] })) }];
      }
      if (!sql.startsWith('CALL')) return [1];
      server.tell('onBreak', { cause: 'breakpoint' }, 'server:1:400001:1');
      await new Promise((resolve) => (finish = resolve));
      return [{ CLOSED: 3, REVENUE: '1645.90' }];
    },
    parameters: () => [{ name: 'CLOSED', ioType: 4, ...INTEGER }, { name: 'REVENUE', ioType: 4, ...DECIMAL }],
  },
  info: { SYSTEM_ID: 'DEV', DATABASE_NAME: 'DEV', VERSION: '2.00.089.00' },
});
