-- Conformance fixtures: SQLScript. Re-authored minimal snippets (not copied from SAP docs).
-- Format: docs/specs/diagnostics/conformance-harness.md

-- @case anonymous block with declarations
DO BEGIN
  DECLARE v_count INTEGER = 0;
  DECLARE v_label NVARCHAR(20) DEFAULT 'none';
  SELECT COUNT(*) INTO v_count FROM employees;
  v_label = 'counted';
END;

-- @case procedure with parameters and table output
CREATE PROCEDURE get_dept_emps (IN p_dept INTEGER, OUT et_emps TABLE (emp_id INTEGER, last_name NVARCHAR(40)))
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
READS SQL DATA
AS
BEGIN
  et_emps = SELECT emp_id, last_name FROM employees WHERE dept_id = :p_dept;
END;

-- @case scalar function
CREATE FUNCTION add_tax (p_amount DECIMAL(15, 2))
RETURNS r_amount DECIMAL(15, 2)
LANGUAGE SQLSCRIPT
AS
BEGIN
  r_amount = :p_amount * 1.2;
END;

-- @case table function
CREATE FUNCTION top_earners (p_limit INTEGER)
RETURNS TABLE (emp_id INTEGER, salary DECIMAL(15, 2))
LANGUAGE SQLSCRIPT
READS SQL DATA
AS
BEGIN
  RETURN SELECT emp_id, salary FROM employees ORDER BY salary DESC LIMIT :p_limit;
END;

-- @case table function returning a named table type
CREATE FUNCTION open_orders (p_since DATE)
RETURNS tt_order
LANGUAGE SQLSCRIPT
READS SQL DATA
AS
BEGIN
  RETURN SELECT order_id, amount FROM orders WHERE created_at >= :p_since;
END;

-- @case table function returning a schema-qualified table type with a namespace
CREATE FUNCTION "SALES"."acme.sales::tf_late_orders" ()
RETURNS "SALES"."acme.sales::tt_order"
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
  lt_late = SELECT order_id, amount FROM orders WHERE due_date < CURRENT_DATE;
  RETURN :lt_late;
END;

-- @case if elseif else
DO BEGIN
  DECLARE v_n INTEGER = 5;
  IF :v_n > 10 THEN
    v_n = 10;
  ELSEIF :v_n < 0 THEN
    v_n = 0;
  ELSE
    v_n = :v_n + 1;
  END IF;
END;

-- @case for range loop
DO BEGIN
  DECLARE v_sum INTEGER = 0;
  DECLARE i INTEGER;
  FOR i IN 1 .. 10 DO
    v_sum = :v_sum + :i;
  END FOR;
END;

-- @case while loop with break and continue
DO BEGIN
  DECLARE i INTEGER = 0;
  WHILE :i < 100 DO
    i = :i + 1;
    IF MOD(:i, 2) = 0 THEN
      CONTINUE;
    END IF;
    IF :i > 50 THEN
      BREAK;
    END IF;
  END WHILE;
END;

-- @case cursor loop
DO BEGIN
  DECLARE CURSOR c_emps FOR SELECT emp_id, salary FROM employees;
  DECLARE v_total DECIMAL(15, 2) = 0;
  FOR r AS c_emps DO
    v_total = :v_total + r.salary;
  END FOR;
END;

-- @case cursor with parameters and explicit fetch
DO BEGIN
  DECLARE v_id INTEGER;
  DECLARE CURSOR c_dept (p_dept INTEGER) FOR SELECT emp_id FROM employees WHERE dept_id = :p_dept;
  OPEN c_dept(10);
  FETCH c_dept INTO v_id;
  CLOSE c_dept;
END;

-- @case exit handler and signal
DO BEGIN
  DECLARE invalid_input CONDITION FOR SQL_ERROR_CODE 10001;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    SELECT ::SQL_ERROR_CODE, ::SQL_ERROR_MESSAGE FROM DUMMY;
  END;
  SIGNAL invalid_input SET MESSAGE_TEXT = 'bad input';
END;

-- @case table variables and table operators
DO BEGIN
  DECLARE lt_emps TABLE (emp_id INTEGER, salary DECIMAL(15, 2));
  lt_emps = SELECT emp_id, salary FROM employees;
  :lt_emps.INSERT((99, 1000));
  SELECT COUNT(*) FROM :lt_emps;
END;

-- @case arrays and cardinality
DO BEGIN
  DECLARE a_ids INTEGER ARRAY = ARRAY(1, 2, 3);
  DECLARE v_len INTEGER;
  a_ids[4] = 4;
  v_len = CARDINALITY(:a_ids);
END;

-- @case dynamic SQL with into and using
DO BEGIN
  DECLARE v_cnt INTEGER;
  EXEC 'SELECT COUNT(*) FROM employees WHERE dept_id = ?' INTO v_cnt USING 10;
  EXECUTE IMMEDIATE 'TRUNCATE TABLE staging_area';
END;

-- @case dynamic SQL with defaults, named parameters, statistics and read-only suffix
DO (IN p_dept INTEGER => 10) BEGIN
  DECLARE v_cnt INTEGER;
  DECLARE v_max INTEGER;
  DECLARE lt_emps TABLE (emp_id INTEGER);
  DECLARE lt_ids TABLE (emp_id INTEGER);
  DECLARE rv_stat ROW LIKE SQLSCRIPT_STATEMENT_STATISTICS_TYPE;
  EXEC 'SELECT COUNT(*), MAX(emp_id) FROM employees WHERE dept_id = ?' INTO v_cnt, v_max DEFAULT 0, -1 USING :p_dept READS SQL DATA;
  EXEC 'SELECT emp_id FROM :lt_emps WHERE emp_id > :v_cnt' INTO lt_ids USING :lt_emps, :v_cnt;
  EXEC 'SELECT emp_id FROM employees WHERE last_name = ''O''''Brien''' INTO lt_ids;
  WITH SQL STATISTICS INTO rv_stat DO EXEC 'SELECT emp_id FROM employees' INTO lt_ids READS SQL DATA;
  EXECUTE IMMEDIATE 'SELECT emp_id FROM employees WHERE dept_id = ' || :p_dept INTO lt_ids;
END;

-- @case dynamic SQL in a read-only procedure
CREATE PROCEDURE count_by_column (IN p_column NVARCHAR(30), OUT p_count INTEGER) READS SQL DATA AS
BEGIN
  EXEC 'SELECT COUNT(DISTINCT ' || :p_column || ') FROM employees' INTO p_count;
END;

-- @case call procedure with named parameters
CALL get_dept_emps(p_dept => 10, et_emps => ?);

-- @case library usage
DO BEGIN
  USING SQLSCRIPT_STRING AS lib;
  DECLARE v_parts TABLE (piece NVARCHAR(100));
  v_parts = lib:SPLIT_TO_TABLE('a,b,c', ',');
END;

-- @case autonomous transaction block
CREATE PROCEDURE log_event (IN p_msg NVARCHAR(200))
AS
BEGIN
  BEGIN AUTONOMOUS TRANSACTION
    INSERT INTO event_log VALUES (CURRENT_TIMESTAMP, :p_msg);
  END;
END;

-- @case record_count and is_empty on table variables
DO BEGIN
  DECLARE lt TABLE (id INTEGER);
  DECLARE n INTEGER;
  lt = SELECT emp_id AS id FROM employees;
  IF NOT IS_EMPTY(:lt) THEN
    n = RECORD_COUNT(:lt);
  END IF;
END;

-- @case drop procedure and function
DROP PROCEDURE get_dept_emps;
DROP FUNCTION add_tax;

-- @case cursors with a hold clause
DO BEGIN
  DECLARE v_id INTEGER;
  DECLARE CURSOR c_kept WITH HOLD FOR SELECT parcel_id FROM parcels ORDER BY parcel_id;
  DECLARE CURSOR c_zone (p_zone NVARCHAR(4)) WITHOUT HOLD FOR SELECT parcel_id FROM parcels WHERE zone = :p_zone GROUP BY parcel_id;
  DECLARE CURSOR c_late WITH HOLD FOR WITH late AS (SELECT parcel_id FROM parcels WHERE days > 3) SELECT parcel_id FROM late;
  OPEN c_kept;
  FETCH c_kept INTO v_id;
  COMMIT;
  CLOSE c_kept;
END;

-- @case cursors with their name before the word CURSOR
DO BEGIN
  DECLARE c_zone CURSOR (p_zone NVARCHAR(4), p_days INTEGER) WITHOUT HOLD FOR SELECT parcel_id FROM parcels WHERE zone = :p_zone AND days > :p_days;
  DECLARE c_both CURSOR FOR (SELECT parcel_id FROM parcels UNION SELECT parcel_id FROM arrivals);
  OPEN c_zone('N', 3);
  CLOSE c_zone;
END;

-- @case column and common table expression named hold
WITH hold AS (SELECT parcel_id, hold FROM parcels) SELECT hold.hold FROM hold WHERE hold = 1;

-- @case cursor with a hold clause between AS and BEGIN
CREATE PROCEDURE close_parcels (IN p_zone NVARCHAR(4))
LANGUAGE SQLSCRIPT
AS
  CURSOR c_open (p_z NVARCHAR(4)) WITH HOLD FOR SELECT parcel_id FROM parcels WHERE zone = :p_z FOR UPDATE;
BEGIN
  FOR r AS c_open(:p_zone) DO
    UPDATE parcels SET state = 'closed' WHERE parcel_id = r.parcel_id;
    COMMIT;
  END FOR;
END;

-- @case positioned update and delete through an updatable cursor
DO BEGIN
  DECLARE CURSOR c_task FOR SELECT task_id, state FROM tasks FOR UPDATE;
  FOR r AS c_task DO
    IF r.state = 'open' THEN
      UPDATE tasks SET state = 'done' WHERE CURRENT OF c_task;
    ELSE
      DELETE FROM tasks WHERE CURRENT OF c_task;
    END IF;
  END FOR;
END;

-- @case cursor attributes
DO BEGIN
  DECLARE v_rows INTEGER;
  DECLARE CURSOR c_emp FOR SELECT emp_id FROM employees;
  IF c_emp::ISCLOSED THEN
    OPEN c_emp;
  END IF;
  v_rows = c_emp::ROWCOUNT;
  IF c_emp::NOTFOUND THEN
    CLOSE c_emp;
  END IF;
END;

-- @case table variable operations with a column list
DO BEGIN
  DECLARE lt TABLE (id INTEGER, item_name NVARCHAR(20));
  :lt.(id, item_name).INSERT((1, 'first'));
  :lt.(id, item_name).UPDATE((2, 'second'), 1);
  lt.(id, item_name)[2] = (3, 'third');
END;

-- @case library member variable in an expression
CREATE PROCEDURE cap_value (IN p_v INTEGER, OUT p_out INTEGER)
AS
BEGIN
  USING bounds_lib AS bnd;
  IF :p_v > bnd:max_value THEN
    p_out = bnd:max_value;
  ELSE
    p_out = :p_v;
  END IF;
END;

-- @case end-user test library annotations
CREATE LIBRARY emp_tests LANGUAGE SQLSCRIPT TEST
AS
BEGIN
  @TestSetUpLibrary()
  PUBLIC PROCEDURE prepare_data()
  AS
  BEGIN
    SELECT COUNT(*) FROM employees;
  END;
  @Test()
  PUBLIC PROCEDURE count_is_positive()
  AS
  BEGIN
    USING SQLSCRIPT_TEST AS t;
    DECLARE n INTEGER = RECORD_COUNT(employees);
    t:EXPECT_NE(0, :n);
  END;
END;

-- @case SQL embedded function with an input parameter
SELECT total FROM SQL FUNCTION (IN p_base INTEGER => 10)
RETURNS TABLE (total INTEGER)
BEGIN
  RETURN SELECT :p_base * 2 AS total FROM DUMMY;
END;

-- @case ORDER BY after the END of an SQL embedded function
SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
BEGIN
  RETURN SELECT 1 AS total FROM DUMMY;
END
WHERE total > 0
ORDER BY total;

-- @case alias after the END of an SQL embedded function
SELECT totals.total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
BEGIN
  RETURN SELECT 1 AS total FROM DUMMY;
END AS totals
WHERE totals.total > 0
GROUP BY totals.total;

-- @case SQL embedded function in a subquery in parentheses
SELECT total FROM (
  SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
  BEGIN
    RETURN SELECT ABS(-1) AS total FROM DUMMY;
  END
) AS totals;

-- @case FOR UPDATE after the END of an SQL embedded function
SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
BEGIN
  RETURN SELECT 1 AS total FROM DUMMY;
END
FOR UPDATE;

-- @case control flow in an SQL embedded function outside a routine
SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
BEGIN
  IF CURRENT_DATE > '2026-01-01' THEN
    RETURN SELECT 1 AS total FROM DUMMY;
  END IF;
  RETURN SELECT 2 AS total FROM DUMMY;
END
ORDER BY total;

-- @case nested SQL embedded functions in a DO block
DO BEGIN
  DECLARE runs INTEGER = 0;
  lt_total = SELECT total FROM (
    SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
    BEGIN
      IF CURRENT_DATE > '2026-01-01' THEN
        RETURN SELECT 1 AS total FROM DUMMY;
      END IF;
      RETURN SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
        BEGIN
          RETURN SELECT 2 AS total FROM DUMMY;
        END
        FOR JSON;
    END
  ) AS totals;
  runs = :runs + 1;
END;

-- @case SQL embedded function with a variable named like one of the DO block
DO BEGIN
  DECLARE amount INTEGER = 5;
  lt_total = SELECT total FROM SQL FUNCTION (IN base INTEGER => :amount) RETURNS TABLE (total INTEGER)
    BEGIN
      DECLARE amount INTEGER = 1;
      amount = :amount + :base;
      RETURN SELECT :amount AS total FROM DUMMY;
    END
    WHERE total > :amount
    ORDER BY total;
  amount = :amount + 1;
END;

-- @case table variable copied in an SQL embedded function
CREATE PROCEDURE copy_totals (IN it_total TABLE (total INTEGER), OUT et_total TABLE (total INTEGER))
AS
BEGIN
  et_total = SELECT total FROM SQL FUNCTION (IN amounts TABLE (total INTEGER) => :it_total) RETURNS TABLE (total INTEGER)
    BEGIN
      copied = :amounts;
      RETURN :copied;
    END;
END;

-- @case table variables assigned once, after other statements
CREATE PROCEDURE copy_amounts (IN p_id INTEGER, OUT et_copy TABLE (amount INTEGER))
AS
BEGIN
  DECLARE amounts TABLE (amount INTEGER);
  DECLARE likewise TABLE LIKE amounts_table;
  lt_empty = :amounts;
  :amounts.INSERT((4));
  lt_first = :amounts;
  CALL refresh_amounts(:p_id);
  lt_second = :amounts;
  COMMIT;
  lt_third = :lt_first;
  lt_fourth = :lt_second;
  et_copy = SELECT amount FROM :lt_empty UNION ALL SELECT amount FROM :lt_third UNION ALL SELECT amount FROM :lt_fourth;
END;

-- @case table variables filled in an SQL embedded function
SELECT total FROM SQL FUNCTION RETURNS TABLE (total INTEGER)
BEGIN
  DECLARE amounts TABLE (total INTEGER);
  :amounts.INSERT((4));
  copied = :amounts;
  RETURN :copied;
END;

-- @case library procedure call inside a table function
CREATE FUNCTION traced_emps ()
RETURNS TABLE (emp_id INTEGER)
AS
BEGIN
  USING SQLSCRIPT_LOGGING AS lg;
  CALL lg:LOG('debug', 'all', 'reading employees');
  RETURN SELECT emp_id FROM employees;
END;

-- @case quoted variable reference
DO BEGIN
  DECLARE "OBJECT_TYPE" NVARCHAR(16) = 'VIEW';
  IF :"OBJECT_TYPE" = 'VIEW' THEN
    SELECT 1 AS is_view FROM DUMMY WHERE :"OBJECT_TYPE" <> 'TABLE';
  END IF;
END;

-- @case variable and cursor declarations between AS and BEGIN
CREATE PROCEDURE first_region_code (OUT p_code NVARCHAR(10))
LANGUAGE SQLSCRIPT
READS SQL DATA
AS
  lv_code NVARCHAR(10);
  lv_seen, lv_left INTEGER := 0;
  CURSOR c_regions FOR SELECT region_code FROM regions ORDER BY region_code;
BEGIN
  OPEN c_regions;
  FETCH c_regions INTO lv_code;
  CLOSE c_regions;
  lv_seen := :lv_seen + 1;
  p_code := :lv_code;
END;

-- @case scalar function with a declaration between AS and BEGIN
CREATE FUNCTION padded_code (p_in NVARCHAR(8))
RETURNS p_out NVARCHAR(12)
LANGUAGE SQLSCRIPT
AS
  lv_pad CONSTANT NVARCHAR(4) := '0000';
BEGIN
  p_out := :lv_pad || :p_in;
END;

-- @case headerless HDI procedure with declarations between AS and BEGIN
-- @lang hdbprocedure
PROCEDURE "demo.db::count_regions" (OUT ov_count INTEGER)
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
READS SQL DATA
AS
  DECLARE lt_codes TABLE (code NVARCHAR(10));
  lv_total INTEGER;
BEGIN
  lt_codes = SELECT region_code AS code FROM regions;
  SELECT COUNT(*) INTO lv_total FROM :lt_codes;
  ov_count := :lv_total;
END


-- @case GraphScript procedure with edge accessors and casts
CREATE PROCEDURE edge_ends (OUT o_hops BIGINT)
LANGUAGE GRAPH READS SQL DATA AS
BEGIN
  GRAPH g = GRAPH("ROADS", "NETWORK");
  BIGINT hops = 0L;
  FOREACH e IN EDGES(:g) {
    VERTEX a = SOURCE(:e);
    VERTEX b = TARGET(:e);
    INTEGER len = INTEGER(:e."LEN");
    hops = :hops + BIGINT(:len);
  }
  o_hops = :hops;
END;

-- @case GraphScript anonymous block with a defaulted cast
DO (IN i_key NVARCHAR(10) => 'A', OUT o_val BIGINT => ?) LANGUAGE GRAPH
BEGIN
  GRAPH g = GRAPH("ROADS", "NETWORK");
  VERTEX v = VERTEX(:g, :i_key);
  o_val = TO_BIGINT(:v."WEIGHT", 0L);
END;

-- @case hierarchy SOURCE clause after a GraphScript procedure
CREATE PROCEDURE one_hop (OUT o_n BIGINT) LANGUAGE GRAPH AS
BEGIN
  o_n = 1L;
END;
SELECT node_id FROM HIERARCHY (SOURCE (SELECT node_id, parent_id FROM tree_nodes));

-- @case GraphScript traversal with container types (CLOUD: MAP)
DO (OUT o_reached BIGINT => ?) LANGUAGE GRAPH
BEGIN
  GRAPH g = GRAPH("ROADS", "NETWORK");
  VERTEX start(:g, 1);
  MAP<VERTEX, BIGINT> depth(:g, 64L);
  MULTISET<VERTEX> reached = {};
  TRAVERSE BFS :g FROM :start
    ON VISIT VERTEX (VERTEX cur, BIGINT lvl) {
      depth[:cur] = :lvl;
      reached = :reached UNION ALL :cur;
    };
  o_reached = COUNT(:reached);
END;

-- @case handler actions on the line after the handler condition
DO BEGIN
  DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301
    RESIGNAL;
  INSERT INTO orders VALUES (1, 20);
END;
DO BEGIN
  DECLARE v_code INT := 0;
  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION
    v_code := ::SQL_ERROR_CODE;
  INSERT INTO orders VALUES (2, 30);
END;

-- @case compound statements as handler actions
DO BEGIN
  DECLARE v_tries INT = 0;
  DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 301, SQLEXCEPTION
    IF ::SQL_ERROR_CODE = 301 THEN
      v_tries = 1;
    ELSE
      RESIGNAL;
    END IF;
  INSERT INTO orders VALUES (3, 40);
END;
DO BEGIN
  DECLARE v_tries INT = 0;
  DECLARE CONTINUE HANDLER FOR SQLEXCEPTION
    WHILE :v_tries < 3 DO
      v_tries = :v_tries + 1;
      IF :v_tries = 2 THEN BREAK; END IF;
    END WHILE;
  INSERT INTO orders VALUES (4, 50);
END;
DO BEGIN
  DECLARE v_tries INT = 0;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION FOR i IN 1..2 DO v_tries = :i; END FOR;
  DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 1299 LOOP BREAK; END LOOP;
  INSERT INTO orders VALUES (5, 60);
END;

-- @case query blocks after a set operator on the next line
DO BEGIN
  DECLARE v_n INTEGER;
  lt_ids = SELECT id AS order_id FROM orders UNION ALL
    SELECT id FROM returns;
  lt_more = SELECT id AS order_id FROM orders
    UNION
    SELECT id FROM returns;
  lt_diff = SELECT id AS order_id FROM orders EXCEPT
    SELECT id FROM returns;
  SELECT COUNT(*) INTO v_n FROM :lt_ids;
END;

-- @case common table expression and INSERT query on the next line
DO BEGIN
  lt_recent = WITH recent AS (SELECT id AS order_id FROM orders)
    SELECT order_id FROM recent;
  INSERT INTO order_archive (id)
    SELECT order_id FROM :lt_recent;
  :lt_recent.INSERT((7));
  SELECT COUNT(*) FROM :lt_recent;
END;

-- @case multi-line conditions and SET lists keep their operands
DO BEGIN
  DECLARE v_n INTEGER = 0;
  UPDATE orders SET
    status = 'C',
    amount = 0
    WHERE id = 1;
  lt_open = SELECT id FROM orders WHERE status = 'A'
    AND amount = 0;
  v_n = CASE WHEN :v_n > 0 THEN 1 ELSE 2 END;
END;

-- @case nested blocks, loops and library members each end with a semicolon
CREATE LIBRARY order_tools AS
BEGIN
  PUBLIC PROCEDURE touch_orders() AS
  BEGIN
    DECLARE v_n INTEGER = 0;
    FOR i IN 1..2 DO
      v_n = :v_n + :i;
    END FOR;
    BEGIN
      v_n = :v_n * 2;
    END;
  END;
END;

-- @case table parameter with a search key, and a write to an IN parameter
CREATE PROCEDURE rank_orders (IN it_orders TABLE (order_id INTEGER, amount DECIMAL(15, 2)) SEARCH KEY (order_id), IN iv_limit INTEGER, OUT ev_rank INTEGER)
AS
BEGIN
  iv_limit = COALESCE(:iv_limit, 10);
  ev_rank = :it_orders.SEARCH((order_id), (:iv_limit));
END;

-- @case generated validity columns declared inside a block
DO BEGIN
  CREATE COLUMN TABLE audit_log (
    log_id INT PRIMARY KEY,
    seen_from TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW START,
    seen_to TIMESTAMP NOT NULL GENERATED ALWAYS AS ROW END,
    PERIOD FOR SYSTEM_TIME (seen_from, seen_to))
  WITH SYSTEM VERSIONING HISTORY TABLE audit_log_history;
  SELECT COUNT(*) FROM audit_log;
END;

-- @case declaration before a DDL statement
DO BEGIN
  DECLARE v_rows INTEGER;
  CREATE COLUMN TABLE tmp_rows (a INTEGER);
  SELECT COUNT(*) INTO v_rows FROM tmp_rows;
  DROP TABLE tmp_rows;
END;

-- @case declaration type forms and exception handler conditions
DO BEGIN
  DECLARE no_rows CONDITION FOR SQL_ERROR_CODE 10001;
  DECLARE lt_orders sales.tt_orders;
  DECLARE lt_keys TABLE (id INT, qty INT) SEARCH KEY (id);
  DECLARE lt_copy TABLE LIKE :lt_keys;
  DECLARE lv_ids INT ARRAY;
  DECLARE lv_code CHAR(2) = 'EU';
  DECLARE lv_total AUTO = 0.0;
  DECLARE lv_pair ROW (id INT, descr NVARCHAR(20));
  DECLARE lv_row ROW LIKE :lt_keys;
  DECLARE lv_qty LIKE :lt_keys.qty;
  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301, no_rows, SQLWARNING
    lv_total = -1;
  SELECT :lv_code, :lv_total FROM DUMMY;
END;

-- @case parameters with pragmas
CREATE PROCEDURE copy_qty (@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY') IN p_src INT,
  @AnalyzerSuppress('X') p_scale INT, @AnalyzerSuppress('Y') OUT p_qty INT)
AS
BEGIN
  p_qty = :p_src * :p_scale;
END;

-- @case single pragmas before declarations between AS and BEGIN
CREATE PROCEDURE count_rows (OUT p_rows INT)
AS
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  lv_unused INT;
  @AnalyzerSuppress('X') @AnalyzerSuppress('Y')
  CURSOR c_rows FOR SELECT id FROM orders;
BEGIN
  SELECT COUNT(*) INTO p_rows FROM orders;
END;

-- @case pragma scopes and single pragmas in a block body
DO BEGIN
  @pushscope(@AnalyzerSuppress('SAP.UNUSED_VARIABLE_VALUE.CONSISTENCY'))
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  DECLARE lv_a INT = 1;
  DECLARE lv_b INT = 2;
  @popscope()
  SELECT :lv_a + :lv_b AS total FROM DUMMY;
END;

-- @case compound statements after pragmas
CREATE PROCEDURE scale_qty (IN p_limit INT, OUT p_qty INT)
AS
BEGIN
  p_qty = 0;
  @pushscope(@AnalyzerSuppress('SAP.USE_OF_UNASSIGNED_SCALAR_VARIABLE.CONSISTENCY'))
  IF :p_limit > 10 THEN
    p_qty = :p_limit;
    @popscope()
  END IF;
  @AnalyzerSuppress('X')
  WHILE :p_qty < :p_limit DO
    p_qty = :p_qty + 1;
  END WHILE;
  @AnalyzerSuppress('Y')
  BEGIN
    DECLARE lv_step INT = 2;
    p_qty = :p_qty * :lv_step;
  END;
END;

-- @case signal and resignal values and messages
DO (IN p_qty INT => 0) BEGIN
  DECLARE stock_low CONDITION FOR SQL_ERROR_CODE 10010;
  DECLARE EXIT HANDLER FOR stock_low
    RESIGNAL SQL_ERROR_CODE 10011 SET MESSAGE_TEXT = 'stock below minimum';
  DECLARE EXIT HANDLER FOR SQL_ERROR_CODE 10012
    RESIGNAL SET MESSAGE_TEXT = 'retry failed: ' || ::SQL_ERROR_MESSAGE;
  IF :p_qty < 0 THEN
    SIGNAL SQL_ERROR_CODE 10012;
  ELSEIF :p_qty = 0 THEN
    SIGNAL stock_low;
  ELSE
    SIGNAL SQL_ERROR_CODE 10013
      SET MESSAGE_TEXT = 'quantity ' || :p_qty;
  END IF;
END;

-- @case clauses after the END of a routine or anonymous block
CREATE FUNCTION f_open_orders () RETURNS TABLE (order_id INT) AS
BEGIN
  RETURN SELECT order_id FROM orders WHERE status = 'OPEN';
END
WITH CACHE RETENTION 30;
DO BEGIN
  SELECT COUNT(*) FROM orders;
END WITH HINT (IGNORE_PLAN_CACHE);
CREATE PROCEDURE p_touch AS
BEGIN
  UPDATE orders SET status = 'SEEN' WHERE status = 'NEW';
END;
CALL p_touch();

-- @case data manipulation statements in a block
DO BEGIN
  DECLARE lt TABLE (order_id INT, amount DECIMAL(10, 2));
  INSERT INTO :lt VALUES (1, 10.5);
  INSERT INTO orders (order_id, amount) VALUES (2, 0);
  UPDATE orders SET amount = 0, region = 'EU' WHERE order_id = 1;
  DELETE FROM orders WHERE order_id = 2;
  MERGE INTO orders USING :lt s ON orders.order_id = s.order_id
  WHEN MATCHED THEN UPDATE SET orders.amount = s.amount;
END;

-- @case cursor declarations and cursor statements
DO BEGIN
  DECLARE v_id INTEGER;
  DECLARE v_amount DECIMAL(10, 2);
  DECLARE v_ids INTEGER ARRAY;
  DECLARE CURSOR c_open (p_state NVARCHAR(10)) FOR SELECT order_id, amount FROM orders WHERE state = :p_state;
  DECLARE c_recent CURSOR FOR WITH r AS (SELECT order_id FROM orders WHERE amount > 100) SELECT order_id FROM r;
  OPEN c_open('open');
  FETCH c_open INTO v_id, v_amount;
  CLOSE c_open;
  OPEN c_recent;
  FETCH c_recent INTO v_ids[1];
  CLOSE c_recent;
END;

-- @case loop headers, conditions and condition declarations
CREATE PROCEDURE p_loops (IN p_from INTEGER, IN p_to INTEGER DEFAULT 10, OUT p_sum INTEGER)
AS
BEGIN
  DECLARE v_n INTEGER DEFAULT 0;
  DECLARE too_small CONDITION;
  DECLARE too_large CONDITION FOR SQL_ERROR_CODE 10001;
  DECLARE CURSOR c_rows (p_min INTEGER) FOR SELECT amount FROM orders WHERE amount >= :p_min;
  p_sum = 0;
  FOR i IN :p_from..:p_to DO
    p_sum = :p_sum + :i;
  END FOR;
  FOR i IN REVERSE 1 .. 3 DO
    v_n = :v_n + :i;
  END FOR;
  FOR r AS c_rows(5) DO
    v_n = :v_n + 1;
  END FOR;
  WHILE :v_n < 100 DO
    v_n = :v_n * 2;
  END WHILE;
  IF :v_n > 1000 THEN
    SIGNAL too_large;
  ELSEIF :v_n < 0 THEN
    SIGNAL too_small;
  END IF;
END;

-- @case break and continue right after another statement, and names like them
DO BEGIN
  DECLARE break, continue INTEGER = 0;
  LOOP
    break = 1;
    CONTINUE;
  END LOOP;
  LOOP
    CALL p_note(:break);
    BREAK;
  END LOOP;
  LOOP
    DECLARE lv_step INTEGER;
    BEGIN
      lv_step = 2;
    END;
    CALL p_note(:lv_step);
    BEGIN
      continue = 3;
    END;
    BREAK;
  END LOOP;
  SELECT parcel_id INTO break FROM parcels
    break;
  SELECT break.parcel_id
    INTO continue
    FROM parcels AS
      break;
END;

-- @case parameter types and table return types
CREATE FUNCTION f_orders (IN p_state NVARCHAR(10), IN p_rows TABLE (order_id INTEGER) DEFAULT EMPTY)
RETURNS TABLE (order_id INTEGER, amount DECIMAL(10, 2))
AS
BEGIN
  RETURN SELECT o.order_id, o.amount FROM orders AS o INNER JOIN :p_rows AS r ON r.order_id = o.order_id WHERE o.state = :p_state;
END;

-- @case cursor statement words as variable names
DO BEGIN
  DECLARE open INTEGER = 0;
  DECLARE close INTEGER = 0;
  open = 1;
  close = :open + 1;
END;

-- @case any table type parameters of a procedure
CREATE PROCEDURE p_copy_rows (IN it_rows TABLE(...), OUT et_rows TABLE (...))
AS
BEGIN
  et_rows = SELECT * FROM :it_rows;
END;

-- @case any table type input parameter of a table function
CREATE FUNCTION f_count_rows (IN it_rows TABLE (...))
RETURNS TABLE (row_count BIGINT)
AS
BEGIN
  RETURN SELECT COUNT(*) AS row_count FROM :it_rows;
END;

-- @case any table type parameter of a library member
CREATE LIBRARY lib_rows
AS
BEGIN
  PUBLIC PROCEDURE copy_rows (IN it_rows TABLE(...), OUT et_rows TABLE(...))
  AS
  BEGIN
    et_rows = SELECT * FROM :it_rows;
  END;
END;

-- @case regular expression functions in assignments and conditions
DO (IN iv_code NVARCHAR(40) => 'ab-12-cd-34')
BEGIN
  DECLARE lv_pos INT = LOCATE_REGEXPR(AFTER '-' IN :iv_code OCCURRENCE 2);
  DECLARE lv_part NVARCHAR(40);
  IF OCCURRENCES_REGEXPR('[0-9]+' IN :iv_code FROM :lv_pos) > 1 THEN
    lv_part = SUBSTRING_REGEXPR('([a-z]+)-([0-9]+)' FLAG 'i' IN :iv_code OCCURRENCE 2 GROUP 2);
  END IF;
  SELECT REPLACE_REGEXPR('[0-9]' IN :iv_code WITH '#' FROM :lv_pos OCCURRENCE ALL) AS masked, :lv_part AS part FROM DUMMY;
END;

-- @case user-defined type names close to built-in types in type positions
CREATE PROCEDURE load_amounts (IN it_rows amount_tt, IN iv_unit "INTEGR", IN iv_kind s.tt, IN iv_day DATS, OUT ov_total amount_t)
LANGUAGE SQLSCRIPT
AS
BEGIN
  DECLARE lv_flag BOOL;
  DECLARE lt_copy TABLE (amount s.amount_t, unit_no "INTEGR");
  DECLARE CURSOR c_rows (p_kind s.tt) FOR SELECT amount FROM :it_rows WHERE kind = :p_kind;
  ov_total = CAST(:iv_unit AS s.amount_t);
END;

-- @case typed, signed and scientific literals as defaults and assigned values
DO BEGIN
  DECLARE v_day DATE = DATE'2024-02-29';
  DECLARE v_noon TIME DEFAULT TIME'12:00:00';
  DECLARE v_stamp TIMESTAMP = TIMESTAMP'2024-01-31 10:30:00';
  DECLARE v_rate DOUBLE = 1.5E-3;
  DECLARE v_low SMALLINT = -32768;
  DECLARE v_fee DECIMAL(5, 2) := -999.99;
  DECLARE v_mask VARBINARY(2) = X'00FF';
  DECLARE v_tag NVARCHAR(3) = N'abc';
  DECLARE c_top CONSTANT TINYINT = 0xFF;
  v_rate = +2.5e2;
  v_low = (-1);
  v_day = '2024/2/9';
END;

-- @case literal defaults of parameters
CREATE PROCEDURE set_limits (IN p_limit TINYINT DEFAULT 255, IN p_code VARCHAR(3) DEFAULT 'A01', IN p_from DATE DEFAULT '2024-01-31')
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
  DECLARE v_count BIGINT = 9223372036854775807;
  v_count = -9223372036854775808;
END;

-- @case procedure calls by position and by name, with defaults and DEFAULT EMPTY left out
CREATE PROCEDURE load_rows (IN p_id INTEGER, IN p_from DATE DEFAULT CURRENT_DATE, IN p_keys TABLE (id INTEGER) DEFAULT EMPTY,
  OUT p_rows TABLE (id INTEGER), OUT p_more TABLE (id INTEGER) DEFAULT EMPTY, INOUT p_count INTEGER)
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
  p_rows = SELECT id FROM :p_keys WHERE id = :p_id;
  p_count = :p_count + 1;
END;

-- @case calls of a procedure of the same file
CREATE PROCEDURE run_rows (IN p_any TABLE (...))
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
  DECLARE v_count INTEGER = 0;
  DECLARE v_day DATE = CURRENT_DATE;
  t_keys = SELECT 1 AS id FROM DUMMY;
  CALL load_rows(1, :v_day, :t_keys, t_rows, t_more, v_count);
  CALL load_rows(p_count => v_count, p_rows => t_rows, p_id => :v_count + 1);
  CALL load_rows(p_id => 1, p_from => '2024-01-31', p_keys => :p_any, p_rows => :t_rows, p_count => v_count);
END;

-- @case rows added to typed table variables: all columns, a column list, the operator with an index, constraints
CREATE PROCEDURE stage_rows (IN p_id INTEGER)
LANGUAGE SQLSCRIPT
SQL SECURITY INVOKER
AS
BEGIN
  DECLARE t_rows TABLE (id INTEGER PRIMARY KEY, descr NVARCHAR(10) NOT NULL, due DATE);
  DECLARE t_keys TABLE (a INTEGER, b INTEGER, c INTEGER NOT NULL, PRIMARY KEY (a, b));
  DECLARE t_copy TABLE (id INTEGER, due TIMESTAMP);
  INSERT INTO :t_rows VALUES (:p_id, 'first', CURRENT_DATE);
  INSERT INTO :t_rows (descr, id) VALUES (N'second', :p_id + 1);
  INSERT INTO :t_keys VALUES (1, 2, 3);
  :t_rows.INSERT((3, 'third', '2024-01-31'), 1);
  :t_rows.(id, descr).INSERT((4, 'fourth'));
  :t_copy.INSERT((:p_id, CURRENT_DATE));
  INSERT INTO :t_copy SELECT id, due FROM :t_rows;
END;

-- @case parameters, variables and table columns named like keywords
CREATE PROCEDURE log_change (IN type INT, OUT result TABLE (key INT, date DATE)) AS
BEGIN
  DECLARE language NVARCHAR(2) = 'E';
  result = SELECT key, date FROM changes WHERE type = :type AND text = :language;
  INSERT INTO change_log (type, comment) VALUES (:type, :language);
END;

-- @case CASE in the condition of a block
DO BEGIN
  DECLARE n INTEGER = 0;
  IF CASE WHEN n = 0 THEN 1 ELSE 2 END > 1 THEN n = 1; ELSEIF n = CASE WHEN n = 1 THEN 1 ELSE 2 END THEN n = 2; END IF;
  WHILE n < CASE WHEN n = 0 THEN 1 ELSE 2 END DO n = n + 1; END WHILE;
END;

-- @case CASE in the range of a FOR loop
DO BEGIN
  DECLARE n INTEGER = 0;
  FOR i IN CASE n WHEN 0 THEN 1 ELSE 2 END..n + 3 DO n = n + :i; END FOR;
  FOR i IN REVERSE 1..CASE WHEN n = 0 THEN 1 ELSE 2 END DO n = n + :i; END FOR;
END;

-- @case EXISTS and NOT at the start of a condition
DO BEGIN
  DECLARE n INTEGER = 0;
  IF EXISTS (SELECT id FROM orders) THEN n = 1; ELSEIF NOT EXISTS (SELECT id FROM items) THEN n = 2; END IF;
  IF NOT (n = 1) THEN n = 3; END IF;
  WHILE EXISTS (SELECT id FROM orders WHERE id > :n) DO n = n + 1; END WHILE;
  DROP TABLE old_orders IF EXISTS;
END;

-- @case range of a table variable operator
CREATE PROCEDURE drop_ranges (IN it_ranges TABLE (low INT, high INT), OUT et_parcels TABLE (id INT)) AS
BEGIN
  DECLARE i INT;
  et_parcels = SELECT id FROM parcels;
  FOR i IN 1..RECORD_COUNT(:it_ranges) DO
    :et_parcels.DELETE(:it_ranges.low[i] .. :it_ranges.high[i]);
  END FOR;
  :et_parcels.DELETE(1..3);
END;

-- @case HANA_CLOUD macro: statements by platform
CREATE PROCEDURE count_parcels (OUT n INT) AS
BEGIN
  SELECT COUNT(*) INTO n FROM parcels;
##ifdef HANA_CLOUD
  n = :n + 1;
##else
  n = :n - 1;
##endif
END;

-- @case MAP_REDUCE statement with a procedure as the reducer
DO BEGIN
  DECLARE lt_days TABLE (day DATE, calls INT);
  DECLARE lt_peaks TABLE (day DATE, hour INT);
  lt_calls = SELECT day, hour FROM calls;
  MAP_REDUCE(:lt_calls, split_calls(:lt_calls.day, :lt_calls.hour) GROUP BY day AS g, sum_calls(g.day, g, lt_days, lt_peaks));
  SELECT d.day, d.calls, p.hour FROM :lt_days AS d INNER JOIN :lt_peaks AS p ON p.day = d.day;
END;

-- @case statement after a SIGNAL that a CONTINUE handler catches
CREATE PROCEDURE check_stock (IN iv_qty INT, OUT ov_state NVARCHAR(10)) AS
BEGIN
  DECLARE low_stock CONDITION FOR SQL_ERROR_CODE 10010;
  DECLARE CONTINUE HANDLER FOR low_stock ov_state = 'low';
  ov_state = 'ok';
  IF :iv_qty < 5 THEN
    SIGNAL low_stock;
    INSERT INTO stock_checks VALUES (:iv_qty, :ov_state);
  END IF;
END;

-- @case library calls without CALL between other statements
DO BEGIN
  USING SQLSCRIPT_PRINT AS prt;
  DECLARE n INT;
  SELECT COUNT(*) INTO n FROM parcels WHERE weight > 5;
  prt:PRINT_LINE('heavy parcels: ' || :n);
  lt_open = SELECT parcel_id FROM parcels;
  prt:PRINT_TABLE(:lt_open);
  prt:PRINT_LINE('done');
END;

-- @case SEQUENTIAL EXECUTION at the start of a branch and a loop body
DO BEGIN
  DECLARE n INT = 0;
  WHILE :n < 3 DO SEQUENTIAL EXECUTION
    n = :n + 1;
  END WHILE;
  IF :n = 3 THEN SEQUENTIAL EXECUTION
    DELETE FROM parcels WHERE weight > 5;
  ELSE SEQUENTIAL EXECUTION
    n = 0;
  END IF;
END;

-- @case a loop or a branch on the line of the block modifier
DO BEGIN
  DECLARE n INT = 6;
  IF :n = 6 THEN SEQUENTIAL EXECUTION WHILE :n > 0 DO
      n = :n - 1;
    END WHILE;
  ELSE SEQUENTIAL EXECUTION LOOP
      BREAK;
    END LOOP;
  END IF;
  BEGIN SEQUENTIAL EXECUTION FOR i IN 1..3 DO
      n = :n + :i;
    END FOR;
  END;
  BEGIN AUTONOMOUS TRANSACTION IF :n > 5 THEN
      INSERT INTO parcel_log VALUES (:n);
    END IF;
  END;
END;

-- @case DO with its default language
DO (IN iv_min INT => 5) LANGUAGE SQLSCRIPT
BEGIN
  SELECT parcel_id FROM parcels WHERE weight > :iv_min;
END;

-- @case a library member with a quoted name
DO BEGIN
  USING "LOGISTICS"."parcel_tools" AS tools;
  DECLARE rate DECIMAL(5, 2);
  rate = tools:"get_rate"(5) + tools:"base rate";
  tools:"log_rate"(:rate);
END;

-- @case a set operation of parenthesized queries as the value
DO BEGIN
  lt_all = (SELECT parcel_id FROM parcels) UNION ALL (SELECT parcel_id FROM parcel_history) ORDER BY parcel_id;
  lt_heavy = MAP_MERGE(:lt_all, "f_weigh" (:lt_all.parcel_id));
END;

-- @case a data provisioning task is started
START TASK "LOGISTICS"."load_parcels" ASYNC ('region' => '''EU''');

-- @case scalar function with a quoted return name
CREATE FUNCTION f_escape (IN "question" NVARCHAR(5000)) RETURNS "escapedText" NVARCHAR(5000)
LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  "escapedText" = ESCAPE_SINGLE_QUOTES(:"question");
END;

-- @case a set operation of parenthesized queries in a loop
DO BEGIN
  DECLARE lv_round INTEGER = 0;
  WHILE :lv_round < 2 DO
    (SELECT parcel_id FROM parcels) UNION ALL (SELECT parcel_id FROM parcel_history);
    lv_round = :lv_round + 1;
  END WHILE;
END;

-- @case cursor between AS and BEGIN that reads an SQL FUNCTION
CREATE PROCEDURE p_scan LANGUAGE SQLSCRIPT AS
  CURSOR c_parcels FOR SELECT parcel_id FROM SQL FUNCTION RETURNS TABLE (parcel_id INTEGER) BEGIN RETURN SELECT parcel_id FROM parcels; END;
BEGIN
  OPEN c_parcels;
  CLOSE c_parcels;
END;

-- @case declarations and conditions over several lines
DO BEGIN
  DECLARE lv_limit CONSTANT
    INTEGER := 5;
  DECLARE lt_parcels TABLE (parcel_id INTEGER) DEFAULT
    SELECT parcel_id FROM parcels;
  IF
    :lv_limit > 1 THEN
    SELECT parcel_id FROM :lt_parcels;
  END IF;
END;

-- @case variables named like statements
DO BEGIN
  DECLARE explain, signal INTEGER;
  DECLARE retain INTEGER ARRAY;
  explain = 1;
  signal = :explain + 1;
  retain[1] = :signal;
END;

-- @case members of a library as targets, with blanks around the colon
DO BEGIN
  USING stock_tools AS tools;
  DECLARE v_n INTEGER = 1;
  tools:limit_n = :v_n;
  tools: limit_n = :v_n;
  tools :limit_n = :v_n;
  tools : limit_n := 2;
  tools:
  limit_n = 3;
  "TOOLS":limit_n = 4;
  "TOOLS": "LIMIT_N" = 5;
  demo.stock_tools:limit_n = 6;
  demo.stock_tools: limit_n = 7;
  IF :v_n = 1 THEN
    tools: limit_n = (SELECT COUNT(*) FROM parcels);
  END IF;
END;

-- @case members of a library in expressions, with blanks around the colon
DO BEGIN
  USING stock_tools AS tools;
  DECLARE v_n INTEGER = tools: limit_n;
  v_n = tools:limit_n;
  v_n = tools: limit_n;
  v_n = :v_n + tools : limit_n;
  v_n = demo.stock_tools: free_places(1) * "TOOLS": "FREE_PLACES"(2);
  v_n = CASE tools: limit_n WHEN 1 THEN tools: limit_n ELSE tools : free_places(3) END;
  SELECT tools: limit_n INTO v_n FROM DUMMY;
  IF tools: limit_n = 1 THEN
    CALL demo.log_count(tools: limit_n);
  END IF;
  FOR i IN 1..tools: limit_n DO
    SELECT COUNT(*) INTO v_n FROM parcels WHERE parcel_id BETWEEN 1 AND tools: limit_n;
  END FOR;
  SELECT s.shelf_id FROM tools: shelves(1) AS s;
END;

-- @case members of a library in expressions, with a blank before the colon only
DO BEGIN
  USING stock_tools AS counters;
  DECLARE v_n INTEGER = counters :limit_n;
  v_n = :v_n + counters :limit_n;
  v_n = counters :free_places(1);
  SELECT counters :limit_n INTO v_n FROM parcels WHERE parcel_id < counters :limit_n;
  CALL demo.log_count(counters :limit_n);
END;

-- @case members of a library that are named like statements
DO BEGIN
  USING stock_tools AS tools;
  DECLARE v_n INTEGER;
  tools:load = 1;
  tools: load = 2;
  tools:commit();
  tools: commit();
  CALL tools: refresh(:v_n);
  v_n = CASE WHEN 1 = 1 THEN tools:load ELSE tools:open END;
END;

-- @case long strings and binary values in CAST and in the types of a routine
SELECT CAST(note AS NVARCHAR(6000)), CAST(note AS VARCHAR(0)) FROM parcel_notes;
CREATE PROCEDURE keep_long_values (IN iv_note NVARCHAR(9000000), OUT ev_stamp VARBINARY(6000)) LANGUAGE SQLSCRIPT AS
BEGIN
  DECLARE lt_notes TABLE (note NVARCHAR(9000000));
  :lt_notes.INSERT((:iv_note));
  ev_stamp = CAST('6162' AS VARBINARY(6000));
END;

-- @case a CLOB variable for a BLOB and an NCLOB
CREATE PROCEDURE keep_document (IN iv_text CLOB) LANGUAGE SQLSCRIPT AS
BEGIN
  DECLARE lt_files TABLE (content BLOB, words NCLOB);
  INSERT INTO :lt_files VALUES (:iv_text, :iv_text);
END;
