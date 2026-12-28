-- HANA-SYN-025: SQLScript statements and routine parameters without a required part.
-- HANA-SYN-020: labels of blocks and statements.

-- A parameter without a type, a table parameter without columns.
CREATE PROCEDURE p_ship_orders (IN p_region, OUT p_shipped TABLE)
SQL SECURITY INVOKER
AS
BEGIN
  p_shipped = SELECT order_id FROM orders WHERE region = :p_region;
END;

-- A table function whose table type has no columns.
CREATE FUNCTION f_open_orders ()
RETURNS TABLE ()
SQL SECURITY INVOKER
AS
BEGIN
  RETURN SELECT order_id FROM orders;
END;

DO BEGIN
  -- A DEFAULT without a value, a condition without its error code.
  DECLARE v_total DECIMAL(10, 2) DEFAULT;
  DECLARE stock_low CONDITION FOR SQL_ERROR_CODE;
  -- Cursors without FOR, without a query; cursor statements without a cursor or INTO.
  DECLARE CURSOR c_open SELECT order_id FROM orders WHERE state = 'open';
  DECLARE CURSOR c_late FOR;
  DECLARE v_id INTEGER;
  DECLARE i INTEGER;
  OPEN;
  FETCH c_open v_id;
  -- Conditions, loop variables and ranges that are missing.
  IF THEN v_id = 0; END IF;
  WHILE DO v_id = :v_id + 1; END WHILE;
  FOR i 1..3 DO v_id = :i; END FOR;
  FOR IN 1..3 DO v_id = 1; END FOR;
  FOR i IN 1 3 DO v_id = :i; END FOR;
  -- Labels, which SQLScript does not have.
  BEGIN
    v_id = 1;
  END step_one;
  step_two: BEGIN
    v_id = 2;
  END step_three;
  step_four: IF :v_id = 2 THEN
    v_id = 3;
  END IF;
  IF :v_id = 3 THEN
    v_id = 4;
  END IF step_five;
END;
