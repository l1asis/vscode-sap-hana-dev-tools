-- Conformance fixtures: data manipulation. Re-authored minimal snippets (not copied from SAP docs).
-- Format: docs/specs/diagnostics/conformance-harness.md

-- @case insert values with column list
INSERT INTO employees (emp_id, last_name, salary) VALUES (1, 'Smith', 4200);

-- @case insert from select
INSERT INTO archive_emps SELECT * FROM employees WHERE active = 0;

-- @case update with expression
UPDATE employees SET salary = salary * 1.05, updated_at = CURRENT_TIMESTAMP WHERE dept_id = 10;

-- @case update from join source
UPDATE employees e SET e.dept_name = d.dept_name FROM employees e, departments d WHERE e.dept_id = d.dept_id;

-- @case delete with subquery
DELETE FROM employees WHERE dept_id NOT IN (SELECT dept_id FROM departments);

-- @case upsert with primary key
UPSERT employees (emp_id, salary) VALUES (1, 5000) WITH PRIMARY KEY;

-- @case replace statement
REPLACE employees VALUES (2, 'Jones', 3900) WHERE emp_id = 2;

-- @case merge into with both branches
MERGE INTO employees t USING staged_emps s ON t.emp_id = s.emp_id
WHEN MATCHED THEN UPDATE SET t.salary = s.salary
WHEN NOT MATCHED THEN INSERT VALUES (s.emp_id, s.last_name, s.salary);

-- @case truncate table
TRUNCATE TABLE staging_area;

-- @case transaction control
SET TRANSACTION ISOLATION LEVEL READ COMMITTED;
COMMIT;
ROLLBACK;

-- @case load and unload
LOAD employees ALL;
UNLOAD employees DELETE PERSISTENT MEMORY;

-- @case procedure call running in the background
CALL refresh_totals(1) ASYNC;

-- @case update with several assignments and a condition
UPDATE orders SET amount = amount * 2, region = 'EU' WHERE order_id IN (1, 2, 3) AND region IS NULL;

-- @case update with an alias, the top clause or a partition
UPDATE orders AS o SET o.amount = 0 WHERE o.order_id = 1;
UPDATE TOP 10 orders SET region = 'EU';
UPDATE orders PARTITION (1) SET region = 'EU' WHERE region IS NULL;

-- @case insert with a parenthesized query or a common table expression
INSERT INTO archive_orders (order_id, amount) (SELECT order_id, amount FROM orders);
INSERT INTO archive_orders WITH big AS (SELECT order_id, amount FROM orders WHERE amount > 100) SELECT order_id, amount FROM big;

-- @case delete without from and from the history
DELETE orders WHERE region = 'EU';
DELETE HISTORY FROM orders WHERE order_id = 1;

-- @case CASE in the clauses of a merge
MERGE INTO stock t USING deliveries s ON t.item_id = CASE WHEN s.kind = 'A' THEN s.item_id ELSE 0 END
WHEN MATCHED AND s.qty > 0 THEN UPDATE SET qty = CASE WHEN s.kind = 'A' THEN s.qty ELSE 0 END;

-- @case CASE in the branch condition of a merge, with a column named like a branch word
MERGE INTO stock t USING deliveries s ON t.item_id = CASE WHEN s.kind = matched THEN s.item_id ELSE 0 END
WHEN MATCHED AND s.qty > CASE s.kind WHEN 'A' THEN CASE WHEN s.bulk = 1 THEN 10 ELSE 5 END ELSE 0 END THEN DELETE
WHEN NOT MATCHED THEN INSERT (item_id, qty) VALUES (s.item_id, COALESCE(CASE WHEN s.kind = 'A' THEN s.qty END, 0));

-- @case merge into a partition without a target alias
MERGE INTO orders PARTITION (1) USING staged_orders s ON orders.order_id = s.order_id
WHEN MATCHED THEN DELETE;

-- @case merge without target alias
MERGE INTO orders USING staged_orders s ON orders.order_id = s.order_id
WHEN MATCHED AND s.amount > 0 THEN UPDATE SET orders.amount = s.amount;

-- @case regular expression functions in merge branches
MERGE INTO orders o USING staged_orders s ON o.order_id = s.order_id
WHEN MATCHED AND OCCURRENCES_REGEXPR('[0-9]' IN s.ref FROM 2) > 0 THEN UPDATE SET o.ref = REPLACE_REGEXPR('[^0-9]' FLAG 'i' IN s.ref WITH '' OCCURRENCE ALL)
WHEN NOT MATCHED THEN INSERT (order_id, ref) VALUES (s.order_id, SUBSTR_REGEXPR('[A-Z]+' IN s.ref GROUP 0));

-- @case tables and schemas named like non-reserved keywords in object positions
INSERT INTO target SELECT id, amount FROM result;
UPDATE target SET amount = 0 WHERE id = 1;
DELETE FROM system.data WHERE id = 1;

-- @case JSON objects as values
INSERT INTO parcel_docs VALUES ({id: 1, state: 'OPEN', size: {height: 2.5, width: 3}, tags: ['a', 'b'], fragile: TRUE});
INSERT INTO parcel_docs VALUES ({"id": 2, "state": 'SENT', "note": NULL});

-- @case merge from a subquery with a join
MERGE INTO orders o USING (SELECT s.order_id, c.region FROM staged s LEFT JOIN customers c ON s.customer_id = c.id) AS src ON o.id = src.order_id
WHEN MATCHED THEN UPDATE SET o.region = src.region;

-- @case merge with conditions, subqueries and default values in its branches
MERGE INTO stock t USING deliveries s ON t.item_id = s.item_id
WHEN MATCHED AND s.qty = 0 AND (t.qty < 0 OR t.qty IS NULL) THEN DELETE
WHEN MATCHED THEN UPDATE SET t.qty = t.qty + s.qty, t.price = (SELECT MAX(p.price) FROM prices p WHERE p.item_id = s.item_id), t.note = NULL
WHEN NOT MATCHED AND s.qty BETWEEN 1 AND 500 THEN INSERT (item_id, qty, note) VALUES (s.item_id, s.qty * 2, DEFAULT);

-- @case merge from a table function
MERGE INTO orders USING staged_since(7) AS s ON orders.id = s.order_id AND orders.state <> 'DONE'
WHEN MATCHED THEN DELETE;

-- @case merge from joined tables whose last join takes no condition
MERGE INTO orders o USING staged s CROSS JOIN settings p ON o.id = s.order_id AND o.region = p.region
WHEN MATCHED THEN UPDATE SET o.state = p.state;

-- @case merge from nested joins
MERGE INTO orders o USING staged s JOIN customers c JOIN regions r ON c.region_id = r.id ON s.customer_id = c.id ON o.id = s.order_id
WHEN MATCHED THEN UPDATE SET o.region = r.name;

-- @case merge from joined tables
MERGE INTO orders AS o USING :staged AS s INNER JOIN customers AS c ON s.customer_id = c.id ON c.order_id = o.id AND c.changed = o.changed
WHEN MATCHED AND c.state = 'OPEN' THEN UPDATE SET o.state = 'DONE';
