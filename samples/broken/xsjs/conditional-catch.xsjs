// Order lookup that still uses XS Classic only JavaScript.
function loadOrder(id) {
  var conn = $.hdb.getConnection();
  try {
    return conn.executeQuery("SELECT * FROM \"ORDERS\" WHERE \"ID\" = ?", id);
  } catch (failure if failure.code === 259) {
    return null;
  } finally {
    conn.close();
  }
}

function toList(value) {
  return value instanceof Array ? value : [value];
}
