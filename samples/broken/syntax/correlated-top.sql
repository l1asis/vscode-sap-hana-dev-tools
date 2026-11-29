-- HANA-SYN-044: TOP / ORDER BY in a subquery that refers to the outer query (SQL error 309)
SELECT c.customer_id,
       (SELECT TOP 1 o.amount
          FROM sales_orders AS o
          WHERE o.customer_id = c.customer_id
          ORDER BY o.placed_on DESC) AS last_amount
  FROM customers AS c;

UPDATE customers AS c
  SET last_region = (SELECT o.region
                       FROM sales_orders AS o
                       WHERE o.customer_id = c.customer_id
                       ORDER BY o.placed_on DESC);
