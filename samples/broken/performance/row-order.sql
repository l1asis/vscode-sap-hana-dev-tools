-- HANA-PERF-020: sorts that SAP HANA does not keep
SELECT o.order_id, o.amount
  FROM (SELECT order_id, amount FROM sales_orders WHERE region = 'EMEA' ORDER BY amount DESC) AS o
  WHERE o.amount > 100;

CREATE VIEW open_orders AS
  SELECT order_id, placed_on FROM sales_orders WHERE status = 'OPEN'
  ORDER BY placed_on;

INSERT INTO order_archive
  SELECT order_id, placed_on FROM sales_orders WHERE status = 'CLOSED'
  ORDER BY placed_on;

-- HANA-LINT-009: order-dependent reads of a sorted source
SELECT TOP 3 order_id
  FROM (SELECT order_id, amount FROM sales_orders ORDER BY amount DESC) AS big;

WITH by_day AS (SELECT customer_id, placed_on FROM sales_orders ORDER BY placed_on)
SELECT customer_id, STRING_AGG(TO_VARCHAR(placed_on), ', ') AS days
  FROM by_day
  GROUP BY customer_id;
