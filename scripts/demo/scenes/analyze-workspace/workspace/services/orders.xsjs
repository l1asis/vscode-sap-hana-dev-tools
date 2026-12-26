var conn = $.db.getConnection();
var status = $.request.parameters.get("status");
var st = conn.prepareStatement("SELECT ORDER_ID FROM ORDERS WHERE STATUS = '" + status + "'");
var rs = st.executeQuery();
$.response.setBody(rs.next() ? rs.getString(1) : "");
conn.close();
