-- HANA-SYN-025: data manipulation statements without their set clause, value list, table or source.

-- An UPDATE without an assignment after SET, without SET, or without its set clause.
UPDATE orders SET WHERE order_id = 1;
UPDATE orders status = 'SHIPPED' WHERE order_id = 2;
UPDATE orders;

-- An INSERT whose values lack their parentheses or the VALUES keyword, or without a table.
INSERT INTO orders VALUES 3, 'NEW';
INSERT INTO orders (order_id, status) (4, 'NEW');
INSERT INTO VALUES (5, 'NEW');

-- A DELETE without a table, a MERGE without its source.
DELETE FROM WHERE order_id = 6;
MERGE INTO orders ON orders.order_id = staged.order_id
WHEN MATCHED THEN UPDATE SET status = staged.status;

-- Inside a block: the missing assignment only, not also the missing ';' before END.
DO BEGIN
  UPDATE orders SET
END;
