-- Conformance fixtures: formatter safety (comments, pragmas, literals). Re-authored snippets.
-- Format: docs/specs/diagnostics/conformance-harness.md

-- @case format-off region is untouched
-- hanasql-format off
select   a ,b
  from   t;
-- hanasql-format on
select 1 from dummy;

-- @case unterminated format-off region runs to the end
select 1 from dummy;
-- hanasql-format off
select   keep ,   this   from t;

-- @case multiline string literal is not reflowed
SELECT 'line one
   line two  with  spaces' AS txt FROM DUMMY;

-- @case quoted identifiers with escaped quotes and keywords
SELECT "Select", "my""col", "FROM" FROM "my.schema"."some::Table";

-- @case block comment between tokens and nested-looking markers
SELECT /* -- not a line comment */ a FROM t /* a /* b */;

-- @case operators keep their spelling
SELECT a FROM t WHERE a <> 1 AND b != 2 AND c >= 3 AND d <= 4 AND e || f = 'x';

-- @case lowercase input is re-cased without changing words
select e.emp_id, count(*) from employees e where e.dept_id = 10 group by e.emp_id;

-- @case semicolon-free last statement
SELECT 1 FROM DUMMY

-- @case embedded queries: table variable assignment, WITH, set operators and RETURN
CREATE FUNCTION top_customers (p_min DECIMAL(15, 2))
RETURNS TABLE (customer_id INTEGER, total DECIMAL(15, 2))
LANGUAGE SQLSCRIPT
AS
BEGIN
  lt_orders = SELECT o.customer_id, SUM(o.amount) AS total FROM orders o INNER JOIN customers c ON c.id = o.customer_id WHERE o.status = 'A' AND o.amount > 0 GROUP BY o.customer_id;
  lt_all := WITH big AS (SELECT customer_id, total FROM :lt_orders WHERE total >= :p_min) SELECT customer_id, total FROM big UNION ALL SELECT customer_id, 0 FROM :lt_orders WHERE total < :p_min;
  RETURN SELECT customer_id, total FROM (SELECT customer_id, total FROM :lt_all) s ORDER BY total DESC;
END;

-- @case embedded query with comments after the prefix
DO BEGIN
  lt = -- all rows
    SELECT a, /* first */ b FROM t;
  lt2 /* note */ = SELECT a FROM :lt;
END;

-- @case long lines that break inside nested calls
SELECT first_value, COALESCE(second_value, CONCAT(third_value, fourth_value || fifth_value), sixth_value) AS best FROM t;

-- @case query and CASE expression inside a call on a wrapped line
DO BEGIN
  lt = SELECT id, COALESCE(first_choice, second_choice, CASE WHEN qty = 1 THEN first_choice ELSE second_choice END, last_choice) AS choice FROM t;
  lt2 = SELECT COALESCE(first_choice, second_choice, (SELECT MAX(qty) FROM u WHERE id IN (SELECT id FROM v)), last_choice) AS choice FROM t;
END;

-- @case R routine body is kept as written
CREATE PROCEDURE "SCORE" (IN input1 "T_IN", OUT scores "T_OUT")
LANGUAGE RLANG AS
BEGIN
  # fit a model; keep rows where x > 0
  m <- lm(y ~ x, data = input1[input1$x > 0, ])

  scores <- data.frame(id = input1$id, p = predict(m, input1))
END;
select id from t;

-- @case GraphScript routine body is kept as written
CREATE PROCEDURE "HOPS" (OUT n BIGINT) LANGUAGE GRAPH READS SQL DATA AS
BEGIN
  GRAPH g = GRAPH("NET", "ROADS");
  n = 0L;
  FOREACH v IN VERTICES(:g) { n = :n + 1L; }
  TRAVERSE BFS :g FROM VERTEX(:g, 1) ON VISIT VERTEX (VERTEX x) {
    IF (:n > 9L) { END TRAVERSE ALL; }
  };
END;
select id from t;

-- @case R routine body with an auto-printed end line
CREATE PROCEDURE "TOP_N" (IN input1 "T_IN", OUT top_rows "T_OUT")
LANGUAGE RLANG AS
BEGIN
  n <- nrow(input1)
  end
  top_rows <- head(input1, n)
END;
select id from t;

-- @case GraphScript body on the line of BEGIN and END
DO LANGUAGE GRAPH BEGIN INTEGER i = 0; END;
select id from t;

-- @case R routine written on one line
CREATE PROCEDURE "ECHO" (IN input1 "T_IN") LANGUAGE RLANG AS BEGIN echoed <- input1; END;
select id from t;

-- @case long lines that break before the owner of a group
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM') SET ('sql', 'plan_cache_size') = '4000000' WITH RECONFIGURE;
ALTER TABLE order_items ADD CONSTRAINT order_items_key PRIMARY KEY (order_id, item_no);
SELECT CASE WHEN amount >= 100 AND region IN ('EU', 'US') THEN 'large' END AS size_class, region FROM orders;
SELECT id, RANK() OVER (PARTITION BY region ORDER BY amount DESC) AS place, CAST(total_amount AS DECIMAL(15, 2)) AS total FROM orders;

-- @case list with one item on a long line
CREATE FUNCTION top_customers (p_min DECIMAL(15, 2)) RETURNS TABLE (customer_id INTEGER) LANGUAGE SQLSCRIPT AS
BEGIN
  RETURN SELECT customer_id FROM orders WHERE amount >= :p_min;
END;
CREATE COLUMN TABLE order_numbers (order_id BIGINT) PARTITION BY HASH (order_id) PARTITIONS 4;

-- @case long lines that break before the THEN of a CASE expression
SELECT CASE WHEN amount >= 100 AND region NOT IN ('EU', 'US') THEN 'large' WHEN is_overdue_since_last_month = 1 THEN 'overdue_order' END AS size_class, region FROM orders;
MERGE INTO orders USING changes ON orders.order_id = changes.order_id WHEN MATCHED AND changes.is_deleted_since_last_month = 1 THEN DELETE;

-- @case line comment inside a wrapped list
CALL load_orders(first_table, -- staging
  second_table, third_table);

-- @case closing parenthesis after a line comment
SELECT order_id FROM orders WHERE order_id IN (1, -- first
  2 -- second
) AND amount > 0;

-- @case comment between a WITH list and its query
WITH recent AS (SELECT order_id FROM orders)
-- main query
SELECT order_id, 1 AS n FROM recent;

-- @case comment between a set operator and its query
SELECT order_id, amount FROM orders
UNION ALL
-- older orders
SELECT order_id, amount FROM archive_orders;

-- @case function with AS HEADER ONLY
CREATE FUNCTION list_rates RETURNS TABLE (rate INTEGER) AS HEADER ONLY ON INVALID
BEGIN
  RETURN SELECT rate FROM rates;
END;

-- @case SQL FUNCTION inside an embedded query
DO BEGIN
  lt = SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT 1 AS a FROM dummy; END;
END;

-- @case SQL FUNCTION inside another one, with a comment before BEGIN
CREATE FUNCTION list_numbers RETURNS TABLE (a INTEGER) AS
BEGIN
  RETURN SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) -- outer
  BEGIN
    RETURN SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER)
    -- inner
    BEGIN RETURN SELECT 1 AS a FROM dummy; END;
  END;
END;

-- @case clause after the END of an SQL FUNCTION
SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT 1 AS a FROM dummy; END WHERE a > 0;

-- @case joins after the END of an SQL FUNCTION
SELECT x.a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT 1 AS a FROM dummy; END x JOIN stock t ON x.a = t.a AND x.a > 0;

-- @case joins after the END of an SQL FUNCTION in an embedded query
DO BEGIN
  DECLARE n INTEGER;
  lt = SELECT x.a FROM stock t LEFT OUTER JOIN SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT 1 AS a FROM dummy; END x ON x.a = t.a AND x.a > 0 INNER JOIN prices p ON p.a = t.a;
  n = 2;
END;

-- @case SQL FUNCTION in a subquery, with a statement after the query
DO BEGIN
  DECLARE n INTEGER;
  lt = SELECT * FROM (SELECT a FROM SQL FUNCTION RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT 1 AS a FROM dummy; END WHERE a > 0) x;
  n = 2;
END;

-- @case SQL FUNCTION in the condition of an IF
DO BEGIN
  DECLARE n INTEGER = 1;
  IF :n = 1 AND EXISTS (SELECT a FROM SQL FUNCTION (IN b INTEGER => :n) RETURNS TABLE (a INTEGER) BEGIN RETURN SELECT :b AS a FROM dummy; END WHERE a > 1) THEN
    n = 2;
  END IF;
END;

-- @case SQL FUNCTION in a join in parentheses, with comments around its block
SELECT x.a FROM (stock AS t INNER JOIN SQL FUNCTION RETURNS TABLE (a INTEGER) -- numbers
  -- one row
  BEGIN RETURN SELECT 1 AS a FROM dummy; END AS x ON x.a = t.a);

-- @case audit policy with an EXCEPT list
CREATE AUDIT POLICY watch_reads AUDITING ALL SELECT ON sales.orders EXCEPT FOR "REPORT_USER" LEVEL INFO;

-- @case block comment inside a long line
CALL /* reads the orders of all customers */ list_orders(first_value, second_value, third_value, fourth_value, fifth_value);
