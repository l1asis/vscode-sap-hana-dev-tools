var parcels = JSON.parse($.request.body.asString());
var conn = $.hdb.getConnection();
var prices = {};
var i;
for (i = 0; i < parcels.length; i++) {
  // HANA-PERF-203: one query for each parcel.
  prices[parcels[i].id] = conn.executeQuery("SELECT price FROM tariffs WHERE size_code = ?", parcels[i].size)[0].PRICE;
}
parcels.forEach(function (parcel) {
  // HANA-PERF-202: one request for each row.
  conn.executeUpdate("INSERT INTO shipments (id, price) VALUES (?, ?)", parcel.id, prices[parcel.id]);
});
conn.commit();

function closeParcels(connection, ids) {
  for (var k = 0; k < ids.length; k++) {
    // HANA-PERF-201: the text is the same for every parcel.
    var statement = connection.prepareStatement("UPDATE parcels SET status = 'CLOSED' WHERE id = ?");
    statement.setInteger(1, ids[k]);
    // HANA-PERF-202: one request for each row.
    statement.executeUpdate();
    statement.close();
  }
}
