// XS Data Services on the entity of model.hdbdd: complete the strings and the fields after a dot.
var XSDS = $.import("sap.hana.xs.libs.dbutils", "xsds");
var Employee = XSDS.$importEntity("acme.com.app1", "Model.Employee");
var EmployeeRow = XSDS.$defineEntity("app1.EmployeeRow", "\"MYSCHEMA\".\"acme.com.app1::Model.Employee\"");

function raise(id, amount) {
  var employee = Employee.$get({ id: id });
  if (!employee) {
    return null;
  }
  employee.salary = Number(employee.salary) + amount;
  employee.$save();
  return { name: employee.name, zip: employee.address.zip, manager: employee.manager.name };
}

function wellPaid(limit) {
  return Employee.$query().$where(Employee.salary.$gt(limit)).$execute();
}

function rowCount() {
  return EmployeeRow.$findAll().length;
}
