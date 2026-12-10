-- A procedure called with arguments that do not fit its parameters.
CREATE PROCEDURE load_order_lines (IN iv_order INTEGER, IN iv_from DATE DEFAULT CURRENT_DATE,
  OUT et_lines TABLE (line_no INTEGER, amount DECIMAL(15, 2)), OUT ev_total DECIMAL(15, 2))
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  READS SQL DATA
AS
BEGIN
  et_lines = SELECT line_no, amount FROM order_lines WHERE order_id = :iv_order AND created_on >= :iv_from;
  SELECT SUM(amount) INTO ev_total FROM :et_lines;
END;

CREATE PROCEDURE report_order (IN iv_order INTEGER, OUT ev_total DECIMAL(15, 2))
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  READS SQL DATA
AS
BEGIN
  CALL load_order_lines(iv_order => :iv_order, et_lines => lt_lines, ev_total => 0);
END;
