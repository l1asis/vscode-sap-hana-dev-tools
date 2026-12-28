// A container that knows the columns behind the synonym of the workspace.
const { HdiStandIn } = require('../../../../out/test/helpers/hdi-stand-in');
const { hdbClient } = require('../../../../out/test/helpers/hdb-client');

const MISSING = 'REGION';
const container = new HdiStandIn('SHOP_DB', 'DEPLOYER');
container.problems = (paths) =>
  paths.flatMap((path) => {
    const lines = String(container.work.get(path)).split('\n');
    const line = path.endsWith('.hdbview') ? lines.findIndex((text) => text.includes(`"${MISSING}"`)) : -1;
    if (line < 0) return [];
    const column = lines[line].indexOf(`"${MISSING}"`) + 1;
    return [{ path, message: `invalid column name: ${MISSING}: line ${line + 2} col ${column}`, location: `${line + 1}:${column}` }];
  });

exports.createClient = hdbClient({ database: container.connection });
