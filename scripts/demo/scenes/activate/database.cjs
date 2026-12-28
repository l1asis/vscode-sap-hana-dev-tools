// The login to the database, which the test of a connection needs as well.
const { hdbClient } = require('../../../../out/test/helpers/hdb-client');

exports.createClient = hdbClient({});
