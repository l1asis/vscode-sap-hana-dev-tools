-- The rules read the table type and the table that a script creates itself.
CREATE TYPE tt_stock_count AS TABLE (part_id INTEGER, counted INTEGER);

CREATE COLUMN TABLE part_stock (part_id INTEGER PRIMARY KEY, quantity INTEGER, shelf NVARCHAR(10));

CREATE PROCEDURE count_stock (IN iv_shelf NVARCHAR(10), OUT et_counts tt_stock_count)
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  READS SQL DATA AS
BEGIN
  -- HANA-LINT-415: the column is QUANTITY; HANA-LINT-414: the type has COUNTED
  et_counts = SELECT part_id, quantity AS count_now FROM part_stock WHERE shelf = :iv_shelf AND quantty > 0;
  -- HANA-LINT-412: a row of the type has two values
  INSERT INTO :et_counts VALUES (0);
END;
