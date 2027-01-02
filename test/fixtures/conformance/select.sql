-- Conformance fixtures: queries. Re-authored minimal snippets (not copied from SAP docs).
-- Format: docs/specs/diagnostics/conformance-harness.md

-- @case projection with aliases
SELECT emp_id, last_name AS surname, salary * 12 annual FROM employees;

-- @case where with logical operators and IN list
SELECT emp_id FROM employees WHERE dept_id IN (10, 20, 30) AND (salary > 1000 OR grade = 'A') AND NOT active = 0;

-- @case CASE in clause lines
SELECT emp_id FROM employees WHERE grade = CASE WHEN active = 1 THEN 'A' ELSE 'B' END AND dept_id = 2;
SELECT emp_id, last_name FROM employees ORDER BY CASE WHEN grade = 'A' THEN 1 ELSE 0 END DESC, last_name;
SELECT ROW_NUMBER() OVER (PARTITION BY dept_id ORDER BY CASE WHEN grade = 'A' THEN 1 ELSE 0 END DESC, emp_id) AS rn FROM employees;
SELECT CASE WHEN active = 1 THEN 1 ELSE 0 END AS flag, emp_id FROM employees;

-- @case between, like, is null
SELECT emp_id FROM employees WHERE hired BETWEEN '2020-01-01' AND '2020-12-31' AND last_name LIKE 'Sm%' AND manager_id IS NOT NULL;

-- @case inner and left outer joins
SELECT e.emp_id, d.dept_name, l.city
FROM employees e
INNER JOIN departments d ON d.dept_id = e.dept_id
LEFT OUTER JOIN locations l ON l.loc_id = d.loc_id;

-- @case group by having order by
SELECT dept_id, COUNT(*) AS cnt, AVG(salary) AS avg_sal
FROM employees
GROUP BY dept_id
HAVING COUNT(*) > 5
ORDER BY avg_sal DESC;

-- @case limit and offset
SELECT emp_id FROM employees ORDER BY emp_id LIMIT 10 OFFSET 20;

-- @case common table expression
WITH dept_totals AS (SELECT dept_id, SUM(salary) AS total FROM employees GROUP BY dept_id)
SELECT dept_id, total FROM dept_totals WHERE total > 100000;

-- @case set operations
SELECT emp_id FROM employees UNION ALL SELECT emp_id FROM contractors EXCEPT SELECT emp_id FROM terminated;

-- @case scalar and exists subqueries
SELECT d.dept_id, (SELECT MAX(salary) FROM employees e WHERE e.dept_id = d.dept_id) AS top_sal
FROM departments d
WHERE EXISTS (SELECT 1 FROM employees e WHERE e.dept_id = d.dept_id);

-- @case searched and simple CASE
SELECT emp_id,
  CASE WHEN salary > 5000 THEN 'high' WHEN salary > 2000 THEN 'mid' ELSE 'low' END AS band,
  CASE grade WHEN 'A' THEN 1 WHEN 'B' THEN 2 ELSE 3 END AS grade_no
FROM employees;

-- @case string, date and conversion functions
SELECT UPPER(last_name), SUBSTRING(first_name, 1, 3), ADD_DAYS(CURRENT_DATE, 7), TO_VARCHAR(salary), COALESCE(bonus, 0)
FROM employees;

-- @case LEFT and RIGHT functions after a logical operator
SELECT emp_id FROM employees WHERE active = 1 AND LEFT(last_name, 2) = 'Sm' OR RIGHT(last_name, 1) = 'z';

-- @case typed literals
SELECT DATE'2024-01-31', TIMESTAMP'2024-01-31 10:00:00', N'unicode', X'0AFF', 1.5E3 FROM DUMMY;

-- @case hexadecimal numeric literal
SELECT 0x0abc "hex_value" FROM DUMMY;

-- @case aggregate with DISTINCT and string_agg
SELECT dept_id, COUNT(DISTINCT grade), STRING_AGG(last_name, ', ' ORDER BY last_name) FROM employees GROUP BY dept_id;

-- @case window function with partition and order
SELECT emp_id, RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) AS rnk FROM employees;

-- @case window frame clause
SELECT emp_id, SUM(salary) OVER (ORDER BY hired ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running FROM employees;

-- @case statement hint
SELECT emp_id FROM employees WITH HINT (NO_INLINE);

-- @case ORDER BY NULLS LAST
SELECT emp_id FROM employees ORDER BY bonus DESC NULLS LAST;

-- @case parameter markers and session functions
SELECT emp_id FROM employees WHERE dept_id = ? AND created_by = CURRENT_USER;

-- @case table sample and FOR UPDATE
SELECT emp_id FROM employees WHERE dept_id = 10 FOR UPDATE;

-- @case series generate table function
SELECT * FROM SERIES_GENERATE(SERIES TABLE sales_series);

-- @case series generate with bounds
SELECT * FROM SERIES_GENERATE_TIMESTAMP(SERIES TABLE sales_series, '2024-01-01', '2025-01-01');

-- @case comments are preserved around clauses
-- leading comment
SELECT emp_id /* the key */, last_name -- trailing note
FROM employees; /* after */

-- @case score with an exact scoring type
SELECT SCORE('north harbor' IN addr EXACT SEARCH MODE 'text') AS s, depot_id FROM depots;

-- @case group score over a column list with scoring types
SELECT GROUP_SCORE('harbor' IN (addr FUZZY MINIMAL SCORE 0.7, city EXACT)) AS s FROM depots;

-- @case regular expression functions with every optional clause
SELECT LOCATE_REGEXPR(START '[0-9]{3}' FLAG 'i' IN addr FROM 2 OCCURRENCE 1 GROUP 0) AS first_at,
       LOCATE_REGEXPR(AFTER 'harbor' IN addr) AS after_at,
       OCCURRENCES_REGEXPR('[aeiou]' FLAG 'i' IN city FROM 3) AS vowels,
       REPLACE_REGEXPR('(north) (harbor)' FLAG 'x' IN addr WITH '\2 \1' FROM 1 OCCURRENCE ALL) AS swapped,
       REPLACE_REGEXPR('-' IN zip WITH '' OCCURRENCE 2) AS zip_once,
       SUBSTRING_REGEXPR('([a-z]+)-([0-9]+)' FLAG 'i' IN code FROM 1 OCCURRENCE 2 GROUP 1) AS prefix,
       SUBSTR_REGEXPR('[0-9]+' IN code) AS digits
FROM depots
WHERE OCCURRENCES_REGEXPR('dock' IN LOWER(addr) || ' ' || city) > 0;

-- @case contains with fuzzy options and column weights
SELECT depot_id FROM depots WHERE CONTAINS((addr, city), 'harbor', FUZZY(0.8, 'textSearch=compare'), WEIGHT(0.6, 0.4));

-- @case text mining table function
SELECT r.term, r.score FROM TM_GET_RELATED_TERMS (TERM 'freight' SEARCH notes FROM shipments RETURN TOP 10) AS r;

-- @case hints pushed down to a remote source
SELECT order_id FROM erp.v_orders WITH HINT (USE_HEX_PLAN, NO_AGGR_THRU_JOIN REMOTE);

-- @case SQL on Files and AI table functions
SELECT snapshot_id, record_count FROM GET_ICEBERG_TABLE_SNAPSHOTS('LAKE', 'SENSOR_EVENTS');
SELECT AI_CORE_REQUEST('AI', 'AI_CORE_SRC', '/v2/embeddings', '{"input": ["hello"]}') AS answer FROM DUMMY;

-- @case time zone conversions with an error handling clause
SELECT LOCALTOUTC(created_at, 'EST', 'sap' NULL ON ERROR) AS created_utc, UTCTOLOCAL(created_at, 'CET', 'sap' DEFAULT '1970-01-01 00:00:00' ON ERROR) AS created_local FROM orders;

-- @case conditions, CASE and IN lists with every operator kind
SELECT order_id, CASE WHEN amount >= 100 AND region IN ('EU', 'US') THEN 'large' ELSE 'small' END AS size_class FROM orders WHERE (amount + 5) * 2 > 10 OR NOT region LIKE 'A%' ORDER BY order_id, amount DESC;

-- @case JSON wrapper and ordinality columns
SELECT JSON_QUERY(doc, '$.tags' WITH CONDITIONAL ARRAY WRAPPER) AS tags FROM documents;
SELECT jt.rn, jt.sku FROM documents, JSON_TABLE(documents.doc, '$.items[*]' COLUMNS (rn FOR ORDINALITY, sku NVARCHAR(20) PATH '$.sku')) AS jt;

-- @case text mining call with one clause per line
SELECT r.term FROM TM_GET_RELATED_TERMS (
  TERM 'freight'
  SEARCH notes
  FROM shipments
  RETURN TOP 10) AS r;

-- @case hint lists with and without arguments
SELECT region, SUM(amount) AS total FROM orders GROUP BY region WITH HINT (USE_HEX_PLAN, NO_JOIN_REMOVAL, RESULT_LAG('hana_sr', 30));
SELECT * FROM orders WITH HINT (ROUTE_BY(orders), IGNORE_PLAN_CACHE);

-- @case grouping sets with text filter, overview and result sets
SELECT region, product, SUM(amount) AS total, TEXT_FILTER(region) AS hit FROM orders GROUP BY GROUPING SETS TEXT_FILTER 'E*' FILL UP ((region), (product));
SELECT region, SUM(amount) AS total FROM orders GROUP BY GROUPING SETS STRUCTURED RESULT WITH OVERVIEW PREFIX #orders_part ((region));

-- @case table functions with column lists
SELECT jt.id, jt.qty FROM documents, JSON_TABLE(documents.doc, '$.lines[*]' COLUMNS (id INT PATH '$.id', NESTED PATH '$.parts[*]' COLUMNS (qty INT PATH '$.qty'))) AS jt;

-- @case query clauses after a complete query on a new line
SELECT order_id FROM orders WHERE amount > 10
WITH HINT (NO_INLINE);
SELECT order_id FROM orders
FOR UPDATE;
SELECT order_id FROM orders
UNION ALL
SELECT order_id FROM archived_orders;

-- @case nested joins take the inner join condition first
SELECT o.order_id FROM orders o JOIN order_items i JOIN products p ON p.product_id = i.product_id ON i.order_id = o.order_id;
SELECT o.order_id FROM orders o JOIN regions r CROSS JOIN currencies c ON r.region_code = o.region_code;

-- @case casts, exists predicates and window functions
SELECT CAST(emp_id AS NVARCHAR(10)) AS emp_text, RANK() OVER (PARTITION BY dept_id ORDER BY salary DESC) AS pay_rank, ROW_NUMBER() OVER () AS row_no
FROM employees e
WHERE NOT EXISTS (SELECT 1 FROM terminated x WHERE x.emp_id = e.emp_id)
  AND EXISTS (SELECT 1 FROM departments d WHERE d.dept_id = e.dept_id)
  AND NOT (salary < 1000)
  AND CAST(hired_on AS DATE) > CAST('2020-01-01' AS DATE);

-- @case functions whose first argument repeats
SELECT GREATEST(low_mark, high_mark, last_mark) AS top_mark, LEAST(low_mark, high_mark, last_mark) AS bottom_mark, HASH_SHA256(first_part, second_part, third_part) AS digest
FROM readings
WHERE HASH_MD5(first_part, second_part) = checksum;

-- @case IN lists of values and subqueries, common table expression with columns
WITH dept_pay (dept_id, total) AS (SELECT dept_id, SUM(salary) FROM employees GROUP BY dept_id)
SELECT dept_id FROM dept_pay WHERE dept_id IN (10, 20) AND dept_id IN (SELECT dept_id FROM departments) ORDER BY total DESC LIMIT 5 OFFSET 5;

-- @case columns and aliases named like keywords that are not reserved
SELECT t.type, date, MAX(comment) AS key, priority language
FROM shipments t
WHERE text LIKE 'a%' AND time > 1
GROUP BY type, date, priority
ORDER BY date DESC, type;

-- @case a column right before ; that a clause phrase takes for a keyword
SELECT enable, reset FROM switches ORDER BY enable;

-- @case columns named like clause words in no clause of theirs
SELECT source, target, result, content, first
FROM transfers
WHERE location = 'A' AND path IS NOT NULL;

-- @case clause phrases that line breaks and comments split
SELECT id, region
FROM shipments
ORDER BY region NULLS
  LAST, id NULLS /* the newest */ FIRST;

-- @case columns named like clause words that are not reserved
SELECT page, offset, MAX(window) AS option, offset + 1 AS bulk, nulls n
FROM pages p
WHERE offset > 0 AND page = offset
GROUP BY page, offset, nulls
HAVING offset < 100
ORDER BY page, offset DESC, nulls
LIMIT 10 OFFSET 20;

-- @case a table named like a word of a join cardinality
SELECT id, qty FROM many WHERE qty > 1;

-- @case CASE JOIN with several branches, an ELSE and clauses after its END
SELECT p.id, d.city
FROM parcels p
LEFT OUTER MANY TO ONE CASE JOIN
  WHEN p.kind = 'A' THEN RETURN (city, zip) FROM depots ON p.depot_id = depots.id
  WHEN p.kind = 'B' AND p.weight > 10 THEN RETURN city, zip FROM hubs h ON p.hub_id = h.id
  ELSE RETURN (name, zip) FROM places ON p.place_id = places.id
END AS d
WHERE d.zip IS NOT NULL
ORDER BY p.id;

-- @case CASE JOIN without ELSE and without an alias
SELECT p.id
FROM parcels p
LEFT OUTER MANY TO ONE CASE JOIN
  WHEN p.kind = 'A' THEN RETURN (city) FROM depots ON p.depot_id = depots.id
END;

-- @case joins with a cardinality, with and without a join type
SELECT o.id
FROM orders o
LEFT OUTER MANY TO ONE JOIN hubs h ON o.hub_id = h.id AND h.open = 1
INNER EXACT ONE TO EXACT ONE JOIN notes n ON n.order_id = o.id
ONE TO MANY JOIN items i ON i.order_id = o.id
EXACT ONE TO MANY JOIN labels l ON l.item_id = i.id
WHERE o.id > 10;

-- @case words of a join cardinality as table names and aliases
SELECT m.id
FROM one
JOIN many m ON one.id = m.id
MANY TO ONE JOIN hubs h ON h.id = m.hub_id;

-- @case CASE JOIN in a subquery, followed by another join
SELECT id
FROM parcels
WHERE id IN (
  SELECT p.id
  FROM parcels p
  MANY TO ONE CASE JOIN
    WHEN p.kind = 'A' THEN RETURN (city) FROM (SELECT id, city FROM depots WHERE open = 1) s ON p.depot_id = s.id
  END d
  INNER JOIN towns t ON t.name = d.city
);

-- @case words of a join cardinality as columns and aliases of select items
SELECT t.one, many, SUM(t.qty) exact
FROM totals t
JOIN limits l ON l.many = t.one MANY TO ONE JOIN hubs h ON h.one = t.one
WHERE one > 1 AND many IN (2, 3)
GROUP BY t.one, many
HAVING many > 2
ORDER BY one, many DESC;

-- @case series order in aggregate functions
SELECT depot, AUTO_CORR(weight, 5 SERIES (PERIOD FOR SERIES (day) EQUIDISTANT INCREMENT BY INTERVAL 1 DAY MISSING ELEMENTS NOT ALLOWED)) AS lags FROM parcels GROUP BY depot;
SELECT CROSS_CORR(weight, volume, 5 SERIES (PERIOD FOR SERIES (day) EQUIDISTANT INCREMENT BY INTERVAL 1 DAY)).POSITIVE_LAGS AS lags FROM parcels;
SELECT DFT(weight, 4 SERIES (EQUIDISTANT INCREMENT BY 1 PERIOD FOR SERIES (seq_no))).REAL AS waves FROM parcels;

-- @case hints with keyword parameters
SELECT id FROM parcels AS p WITH HINT (VECTOR_INDEX (p.vec OPTIONS '{"efSearch": 90}'), NO_CS_JOIN);
SELECT id FROM parcel_list WITH HINT (COLUMN_VIEW_ESTIMATION (RECORD COUNT), NO_CS_JOIN);

-- @case default XML namespace
SELECT x.id FROM XMLTABLE (XMLNAMESPACE ('http://a.example' AS 'a' DEFAULT 'http://b.example'), '/a:depot/parcel' PASSING docs.body COLUMNS id INT PATH 'id') AS x;
SELECT x.id FROM XMLTABLE (XMLNAMESPACE (DEFAULT 'http://b.example'), '/depot/parcel' PASSING docs.body COLUMNS id INT PATH 'id') AS x;

-- @case set operation whose last query is in parentheses: ORDER BY, LIMIT and hints of the whole operation
SELECT id, amount FROM orders UNION ALL (SELECT id, amount FROM archived_orders) ORDER BY amount DESC LIMIT 10 OFFSET 5;
SELECT id FROM orders UNION (SELECT id FROM items) EXCEPT (SELECT id FROM archived_orders) WITH HINT (NO_USE_OLAP_PLAN);

-- @case HANA_CLOUD macro: columns, tables and conditions by platform
SELECT id,
##ifdef HANA_CLOUD
COSINE_SIMILARITY(a, b) AS score
##else
0 AS score
##endif
FROM parcels
##ifdef HANA_CLOUD
WHERE weight > 5
##endif
ORDER BY id;

-- @case numbers that end with their point
SELECT (1. + 0.05 * discount) AS factor, 2.E3 AS thousands FROM orders WHERE rate > 1.;

-- @case numbers that start with their point, after a keyword
SELECT .5 AS half, CASE WHEN rate > .5 THEN .25 ELSE .75 END AS share FROM orders WHERE rate BETWEEN .5 AND .7;

-- @case association paths with a filter in parentheses, of quoted names
SELECT o."ID", o."ITEMS"[ ( "STATE" = 'N' ) ]."PRODUCT"[ ( "PRICE" > 200 ) ]."NAME" AS "productName" FROM "app::orders" AS o;

-- @case FOR UPDATE after a condition that ends with CASE
SELECT parcel_id FROM parcels WHERE weight = CASE region WHEN 'EU' THEN 10 ELSE 20 END FOR UPDATE NOWAIT;

-- @case calculations and choices between values of different types
SELECT id, amount * 1.19 + 5 AS gross, -amount AS refund, MOD(id, 2) AS odd, 'No. ' || id || ', ' || CURRENT_DATE AS label,
  COALESCE(amount, 0) AS amount_or_zero, IFNULL(ordered_on, '1900-01-01') AS since, MAP(status, 'N', 1, 'D', 2.5, NULL) AS weight,
  CASE WHEN amount > 100 THEN ADD_DAYS(ordered_on, 14) ELSE CURRENT_TIMESTAMP END AS due, GREATEST(id, amount, 1.5E2) AS highest
FROM orders
WHERE DAYS_BETWEEN(ordered_on, CURRENT_DATE) / 7 >= LEAST(4, amount / 10);
