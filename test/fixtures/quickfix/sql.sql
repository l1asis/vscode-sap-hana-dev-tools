-- QuickFix fixtures: SQL / SQLScript. Re-authored minimal snippets (not copied from SAP docs).
-- Format: docs/specs/diagnostics/conformance-harness.md §2.3 (QuickFix fixtures)

-- @case slash comment
-- @fix HANA-SYN-005 Replace '//' with '--'
SELECT 1 FROM DUMMY; // note
-- @expect
SELECT 1 FROM DUMMY; -- note

-- @case typographic single quotes
-- @fix HANA-SYN-005 Replace with ASCII '...'
SELECT ‘open’ AS state FROM DUMMY;
-- @expect
SELECT 'open' AS state FROM DUMMY;

-- @case typographic double quotes
-- @fix HANA-SYN-005 Replace with ASCII "..."
SELECT “Amount” FROM orders;
-- @expect
SELECT "Amount" FROM orders;

-- @case backtick identifier
-- @fix HANA-SYN-005 Replace with ASCII "..."
SELECT `order_id` FROM orders;
-- @expect
SELECT "order_id" FROM orders;

-- @case en dash as minus
-- @fix HANA-SYN-005 Replace '–' (U+2013) with '-'
SELECT price – discount FROM orders;
-- @expect
SELECT price - discount FROM orders;

-- @case tilde not-equal
-- @fix HANA-SYN-005 Replace '~=' with '!='
SELECT id FROM orders WHERE state ~= 'open';
-- @expect
SELECT id FROM orders WHERE state != 'open';

-- @case pragma typo keeps the author's case
-- @fix HANA-SYN-005 Replace '@AnalyzerSupress' with '@AnalyzerSuppress'
DO BEGIN
  @AnalyzerSupress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  DECLARE v_unused INTEGER;
  SELECT 1 FROM DUMMY;
END;
-- @expect
DO BEGIN
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  DECLARE v_unused INTEGER;
  SELECT 1 FROM DUMMY;
END;

-- @case pragma scope after a single pragma
-- @fix HANA-SYN-005 Move single pragmas after the pragma scopes
DO BEGIN
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  @pushscope(@AnalyzerSuppress('SAP.UNUSED_VARIABLE_VALUE.CONSISTENCY'))
  DECLARE v_count INTEGER = 0;
  @popscope()
  SELECT :v_count FROM DUMMY;
END;
-- @expect
DO BEGIN
  @pushscope(@AnalyzerSuppress('SAP.UNUSED_VARIABLE_VALUE.CONSISTENCY'))
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  DECLARE v_count INTEGER = 0;
  @popscope()
  SELECT :v_count FROM DUMMY;
END;

-- @case number glued to a word
-- @fix HANA-SYN-006 Insert space
SELECT 42total FROM DUMMY;
-- @expect
SELECT 42 total FROM DUMMY;

-- @case decimal number glued to a word
-- @fix HANA-SYN-006 Insert space
SELECT 1.5AS price FROM DUMMY;
-- @expect
SELECT 1.5 AS price FROM DUMMY;

-- @case repository name with double colon
-- @fix HANA-SYN-006 Quote as "app.sales::orders"
SELECT * FROM app.sales::orders;
-- @expect
SELECT * FROM "app.sales::orders";

-- @case redundant CREATE in a headerless artifact
-- @lang hdbprocedure
-- @fix HANA-SYN-004 Remove leading 'CREATE'
CREATE PROCEDURE "app.sales::count_orders" AS
BEGIN
  SELECT COUNT(*) FROM orders;
END
-- @expect
PROCEDURE "app.sales::count_orders" AS
BEGIN
  SELECT COUNT(*) FROM orders;
END

-- @case missing END IF before END
-- @fix HANA-SYN-020 Insert 'END IF'
DO BEGIN
  DECLARE v_n INTEGER = 3;
  IF :v_n > 1 THEN
    v_n = 1;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 3;
  IF :v_n > 1 THEN
    v_n = 1;
  END IF;
END;

-- @case missing END FOR before END
-- @fix HANA-SYN-020 Insert 'END FOR'
DO BEGIN
  DECLARE v_sum INTEGER = 0;
  DECLARE i INTEGER;
  FOR i IN 1..5 DO
    v_sum = :v_sum + :i;
END;
-- @expect
DO BEGIN
  DECLARE v_sum INTEGER = 0;
  DECLARE i INTEGER;
  FOR i IN 1..5 DO
    v_sum = :v_sum + :i;
  END FOR;
END;

-- @case missing END WHILE before END
-- @fix HANA-SYN-020 Insert 'END WHILE'
DO BEGIN
  DECLARE v_n INTEGER = 5;
  WHILE :v_n > 0 DO
    v_n = :v_n - 1;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 5;
  WHILE :v_n > 0 DO
    v_n = :v_n - 1;
  END WHILE;
END;

-- @case missing END LOOP before END
-- @fix HANA-SYN-020 Insert 'END LOOP'
DO BEGIN
  LOOP
    BREAK;
END;
-- @expect
DO BEGIN
  LOOP
    BREAK;
  END LOOP;
END;

-- @case missing END IF inside a loop
-- @fix HANA-SYN-020 Insert 'END IF'
DO BEGIN
  DECLARE i INTEGER;
  FOR i IN 1..3 DO
    IF :i = 2 THEN
      CONTINUE;
  END FOR;
END;
-- @expect
DO BEGIN
  DECLARE i INTEGER;
  FOR i IN 1..3 DO
    IF :i = 2 THEN
      CONTINUE;
    END IF;
  END FOR;
END;

-- @case wrong closer kind
-- @fix HANA-SYN-020 Replace 'END WHILE' with 'END IF'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN
    v_n = 1;
  END WHILE;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN
    v_n = 1;
  END IF;
END;

-- @case block still open at the end of the file
-- @fix HANA-SYN-020 Insert 'END IF', 'END'
CREATE PROCEDURE close_orders (IN p_limit INTEGER)
AS
BEGIN
  IF :p_limit > 0 THEN
    UPDATE orders SET state = 'closed' WHERE id < :p_limit;
-- @expect
CREATE PROCEDURE close_orders (IN p_limit INTEGER)
AS
BEGIN
  IF :p_limit > 0 THEN
    UPDATE orders SET state = 'closed' WHERE id < :p_limit;
  END IF;
END;

-- @case misspelled object kind after CREATE
-- @fix HANA-SYN-021 Replace 'VEIW' with 'VIEW'
CREATE VEIW open_orders AS SELECT id FROM orders WHERE state = 'open';
-- @expect
CREATE VIEW open_orders AS SELECT id FROM orders WHERE state = 'open';

-- @case misspelled header keyword
-- @fix HANA-SYN-021 Replace 'LANGAUGE' with 'LANGUAGE'
CREATE PROCEDURE list_orders LANGAUGE SQLSCRIPT AS
BEGIN
  SELECT id FROM orders;
END;
-- @expect
CREATE PROCEDURE list_orders LANGUAGE SQLSCRIPT AS
BEGIN
  SELECT id FROM orders;
END;

-- @case misspelled statement keyword in a block
-- @fix HANA-SYN-021 Replace 'DECLRE' with 'DECLARE'
DO BEGIN
  DECLRE v_n INTEGER;
  SELECT 1 FROM DUMMY;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER;
  SELECT 1 FROM DUMMY;
END;

-- @case misspelled WHERE
-- @fix HANA-SYN-021 Replace 'WHER' with 'WHERE'
SELECT id FROM orders WHER state = 'open';
-- @expect
SELECT id FROM orders WHERE state = 'open';

-- @case misspelled JOIN
-- @fix HANA-SYN-021 Replace 'JION' with 'JOIN'
SELECT o.id FROM orders o JION customers c ON o.customer_id = c.id;
-- @expect
SELECT o.id FROM orders o JOIN customers c ON o.customer_id = c.id;

-- @case misspelled HAVING
-- @fix HANA-SYN-021 Replace 'HAVNG' with 'HAVING'
SELECT state, COUNT(*) FROM orders GROUP BY state HAVNG COUNT(*) > 1;
-- @expect
SELECT state, COUNT(*) FROM orders GROUP BY state HAVING COUNT(*) > 1;

-- @case misspelled AND in a condition
-- @fix HANA-SYN-021 Replace 'ANDD' with 'AND'
SELECT id FROM orders WHERE state = 'open' ANDD total > 10;
-- @expect
SELECT id FROM orders WHERE state = 'open' AND total > 10;

-- @case misspelled INTO
-- @fix HANA-SYN-021 Replace 'INOT' with 'INTO'
INSERT INOT orders VALUES (1, 'open');
-- @expect
INSERT INTO orders VALUES (1, 'open');

-- @case misspelled VALUES
-- @fix HANA-SYN-021 Replace 'VALUSE' with 'VALUES'
INSERT INTO orders VALUSE (1, 'open');
-- @expect
INSERT INTO orders VALUES (1, 'open');

-- @case misspelled SET
-- @fix HANA-SYN-021 Replace 'SER' with 'SET'
UPDATE orders SER state = 'closed';
-- @expect
UPDATE orders SET state = 'closed';

-- @case misspelled hierarchy clause
-- @fix HANA-SYN-021 Replace 'SOURCEE' with 'SOURCE'
SELECT * FROM HIERARCHY (SOURCEE (SELECT id AS node_id, parent AS parent_id FROM tree));
-- @expect
SELECT * FROM HIERARCHY (SOURCE (SELECT id AS node_id, parent AS parent_id FROM tree));

-- @case misspelled column attribute
-- @fix HANA-SYN-021 Replace 'DEFALT' with 'DEFAULT'
CREATE COLUMN TABLE orders (id INTEGER, state NVARCHAR(10) DEFALT 'open');
-- @expect
CREATE COLUMN TABLE orders (id INTEGER, state NVARCHAR(10) DEFAULT 'open');

-- @case missing comma in a SELECT list
-- @fix HANA-SYN-023 Insert ','
SELECT id state total FROM orders;
-- @expect
SELECT id state, total FROM orders;

-- @case missing comma between arguments
-- @fix HANA-SYN-023 Insert ','
SELECT COALESCE(discount 0) FROM orders;
-- @expect
SELECT COALESCE(discount, 0) FROM orders;

-- @case missing comma between parameters
-- @fix HANA-SYN-023 Insert ','
CREATE PROCEDURE order_range (IN p_from INTEGER IN p_to INTEGER) AS
BEGIN
  SELECT id FROM orders WHERE id BETWEEN :p_from AND :p_to;
END;
-- @expect
CREATE PROCEDURE order_range (IN p_from INTEGER, IN p_to INTEGER) AS
BEGIN
  SELECT id FROM orders WHERE id BETWEEN :p_from AND :p_to;
END;

-- @case missing comma between table columns
-- @fix HANA-SYN-023 Insert ','
CREATE COLUMN TABLE order_items (order_id INTEGER item_no INTEGER);
-- @expect
CREATE COLUMN TABLE order_items (order_id INTEGER, item_no INTEGER);

-- @case column on its own line
-- @fix HANA-SYN-023 Insert ','
SELECT
  id
  state
FROM orders;
-- @expect
SELECT
  id,
  state
FROM orders;

-- @case trailing comma before a closing parenthesis
-- @fix HANA-SYN-024 Remove trailing ','
SELECT COALESCE(discount, 0,) FROM orders;
-- @expect
SELECT COALESCE(discount, 0) FROM orders;

-- @case trailing comma before FROM
-- @fix HANA-SYN-024 Remove trailing ','
SELECT id, state, FROM orders;
-- @expect
SELECT id, state FROM orders;

-- @case consecutive commas
-- @fix HANA-SYN-024 Remove extra ','
SELECT id,, state FROM orders;
-- @expect
SELECT id, state FROM orders;

-- @case leading comma
-- @fix HANA-SYN-024 Remove leading ','
INSERT INTO orders (, id) VALUES (1);
-- @expect
INSERT INTO orders ( id) VALUES (1);

-- @case stray dot
-- @fix HANA-SYN-024 Remove '.'
SELECT o. FROM orders o;
-- @expect
SELECT o FROM orders o;

-- @case repeated operator
-- @fix HANA-SYN-024 Remove duplicate '='
SELECT id FROM orders WHERE state = = 'open';
-- @expect
SELECT id FROM orders WHERE state = 'open';

-- @case cursor attribute written with one colon
-- @fix HANA-SYN-024 Replace ':' with '::'
DO BEGIN
  DECLARE CURSOR c_orders FOR SELECT id FROM orders;
  IF c_orders:ISCLOSED THEN
    OPEN c_orders;
  END IF;
END;
-- @expect
DO BEGIN
  DECLARE CURSOR c_orders FOR SELECT id FROM orders;
  IF c_orders::ISCLOSED THEN
    OPEN c_orders;
  END IF;
END;

-- @case missing semicolon between statements
-- @fix HANA-SYN-025 Insert ';'
DO BEGIN
  DECLARE v_n INTEGER;
  v_n = 1
  SELECT :v_n FROM DUMMY;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER;
  v_n = 1;
  SELECT :v_n FROM DUMMY;
END;

-- @case missing semicolon before END IF on the same line
-- @fix HANA-SYN-025 Insert ';'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN v_n = 1 END IF;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN v_n = 1; END IF;
END;

-- @case missing semicolon between a sorted query and the next query
-- @fix HANA-SYN-025 Insert ';'
DO BEGIN
  DECLARE v_n INTEGER;
  lt_top = SELECT id AS order_id FROM orders ORDER BY order_id DESC
  SELECT COUNT(*) INTO v_n FROM :lt_top;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER;
  lt_top = SELECT id AS order_id FROM orders ORDER BY order_id DESC;
  SELECT COUNT(*) INTO v_n FROM :lt_top;
END;

-- @case missing semicolon after END FOR
-- @fix HANA-SYN-025 Insert ';'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  FOR i IN 1..3 DO
    v_n = :v_n + :i;
  END FOR
  v_n = :v_n * 2;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  FOR i IN 1..3 DO
    v_n = :v_n + :i;
  END FOR;
  v_n = :v_n * 2;
END;

-- @case library variable initializer without CONSTANT
-- @fix HANA-SYN-028 Add 'CONSTANT'
CREATE LIBRARY order_limits AS
BEGIN
  PUBLIC VARIABLE max_items INTEGER = 50;
END;
-- @expect
CREATE LIBRARY order_limits AS
BEGIN
  PUBLIC VARIABLE max_items CONSTANT INTEGER = 50;
END;

-- @case declaration after a statement
-- @fix HANA-SYN-028 Move declaration before the executable statements
DO BEGIN
  DECLARE v_n INTEGER;
  SELECT COUNT(*) INTO v_n FROM orders;
  DECLARE v_label NVARCHAR(10) = 'count';
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER;
  DECLARE v_label NVARCHAR(10) = 'count';
  SELECT COUNT(*) INTO v_n FROM orders;
END;

-- @case declaration after a handler
-- @fix HANA-SYN-028 Move declaration before the handlers
DO BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION SELECT ::SQL_ERROR_CODE FROM DUMMY;
  DECLARE v_n INTEGER;
  SELECT 1 FROM DUMMY;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION SELECT ::SQL_ERROR_CODE FROM DUMMY;
  SELECT 1 FROM DUMMY;
END;

-- @case header clause after AS
-- @fix HANA-SYN-028 Move 'READS SQL DATA' before 'AS'
CREATE PROCEDURE read_orders AS READS SQL DATA
BEGIN
  SELECT id FROM orders;
END;
-- @expect
CREATE PROCEDURE read_orders READS SQL DATA AS
BEGIN
  SELECT id FROM orders;
END;

-- @case repeated header clause
-- @fix HANA-SYN-028 Remove duplicate 'SQL SECURITY'
CREATE PROCEDURE read_orders SQL SECURITY INVOKER SQL SECURITY INVOKER AS
BEGIN
  SELECT id FROM orders;
END;
-- @expect
CREATE PROCEDURE read_orders SQL SECURITY INVOKER AS
BEGIN
  SELECT id FROM orders;
END;

-- @case library member without visibility
-- @fix HANA-SYN-029 Add 'PRIVATE'
CREATE LIBRARY order_tools AS
BEGIN
  PROCEDURE count_orders AS
  BEGIN
    SELECT COUNT(*) FROM orders;
  END;
END;
-- @expect
CREATE LIBRARY order_tools AS
BEGIN
  PRIVATE PROCEDURE count_orders AS
  BEGIN
    SELECT COUNT(*) FROM orders;
  END;
END;

-- @case missing BY after RESET in a sequence
-- @fix HANA-SYN-025 Insert 'BY'
CREATE SEQUENCE order_seq START WITH 1 RESET SELECT MAX(id) + 1 FROM orders;
-- @expect
CREATE SEQUENCE order_seq START WITH 1 RESET BY SELECT MAX(id) + 1 FROM orders;

-- @case missing BY after GROUP
-- @fix HANA-SYN-025 Insert 'BY'
SELECT customer_id, COUNT(*) AS n FROM orders GROUP customer_id;
-- @expect
SELECT customer_id, COUNT(*) AS n FROM orders GROUP BY customer_id;

-- @case NO without its sequence option
-- @choice HANA-SYN-025 Insert 'CYCLE'
CREATE SEQUENCE order_seq START WITH 1 NO;
-- @expect
CREATE SEQUENCE order_seq START WITH 1 NO CYCLE;

-- @case missing semicolon before a top-level statement that a user group clause would read
-- @fix HANA-SYN-025 Insert ';'
CREATE USERGROUP x509_users
DROP USERGROUP x509_users;
-- @expect
CREATE USERGROUP x509_users;
DROP USERGROUP x509_users;

-- @case missing ALGORITHM after the opening parenthesis of an anonymization clause
-- @fix HANA-SYN-025 Insert 'ALGORITHM'
CREATE VIEW visits_anon AS SELECT visit_id, region FROM clinic_visits
  WITH ANONYMIZATION ('K-ANONYMITY' PARAMETERS '{"k": 3}' COLUMN visit_id PARAMETERS '{"is_sequence": true}');
-- @expect
CREATE VIEW visits_anon AS SELECT visit_id, region FROM clinic_visits
  WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' PARAMETERS '{"k": 3}' COLUMN visit_id PARAMETERS '{"is_sequence": true}');

-- @case missing PARAMETER after SET in a user group
-- @fix HANA-SYN-025 Insert 'PARAMETER'
ALTER USERGROUP analysts SET 'minimal_password_length' = '14';
-- @expect
ALTER USERGROUP analysts SET PARAMETER 'minimal_password_length' = '14';

-- @case missing FOR after the EXPLAIN PLAN header
-- @fix HANA-SYN-025 Insert 'FOR'
EXPLAIN PLAN SET STATEMENT_NAME = 'open_orders' SELECT id FROM orders WHERE status = 'OPEN';
-- @expect
EXPLAIN PLAN SET STATEMENT_NAME = 'open_orders' FOR SELECT id FROM orders WHERE status = 'OPEN';

-- @case missing AS before BEGIN
-- @fix HANA-SYN-040 Insert 'AS'
CREATE PROCEDURE list_orders
BEGIN
  SELECT id FROM orders;
END;
-- @expect
CREATE PROCEDURE list_orders
AS BEGIN
  SELECT id FROM orders;
END;

-- @case SQL SECURITY without its mode
-- @choice HANA-SYN-040 Insert 'INVOKER'
CREATE PROCEDURE list_orders SQL SECURITY AS
BEGIN
  SELECT id FROM orders;
END;
-- @expect
CREATE PROCEDURE list_orders SQL SECURITY INVOKER AS
BEGIN
  SELECT id FROM orders;
END;

-- @case EXECUTE without IMMEDIATE
-- @fix HANA-SYN-042 Insert 'IMMEDIATE'
DO BEGIN
  EXECUTE 'SELECT 1 FROM DUMMY';
END;
-- @expect
DO BEGIN
  EXECUTE IMMEDIATE 'SELECT 1 FROM DUMMY';
END;

-- @case positioned update without OF
-- @fix HANA-SYN-042 Insert 'OF'
DO BEGIN
  DECLARE CURSOR c_orders FOR SELECT id FROM orders FOR UPDATE;
  OPEN c_orders;
  UPDATE orders SET state = 'seen' WHERE CURRENT c_orders;
  CLOSE c_orders;
END;
-- @expect
DO BEGIN
  DECLARE CURSOR c_orders FOR SELECT id FROM orders FOR UPDATE;
  OPEN c_orders;
  UPDATE orders SET state = 'seen' WHERE CURRENT OF c_orders;
  CLOSE c_orders;
END;

-- @case exception handler without its kind
-- @fix HANA-SYN-025 Insert 'EXIT'
DO BEGIN
  DECLARE HANDLER FOR SQLEXCEPTION RESIGNAL;
  DELETE FROM audit_log;
END;
-- @expect
DO BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
  DELETE FROM audit_log;
END;

-- @case exception handler without HANDLER
-- @fix HANA-SYN-025 Insert 'HANDLER'
DO BEGIN
  DECLARE CONTINUE FOR SQL_ERROR_CODE 301 SELECT 1 FROM DUMMY;
  DELETE FROM audit_log;
END;
-- @expect
DO BEGIN
  DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 301 SELECT 1 FROM DUMMY;
  DELETE FROM audit_log;
END;

-- @case exception handler without FOR
-- @fix HANA-SYN-025 Insert 'FOR'
DO BEGIN
  DECLARE EXIT HANDLER SQLEXCEPTION RESIGNAL;
  DELETE FROM audit_log;
END;
-- @expect
DO BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
  DELETE FROM audit_log;
END;

-- @case missing comma in a DECLARE name list
-- @fix HANA-SYN-023 Insert ','
DO BEGIN
  DECLARE lo hi INTEGER = 0;
  SELECT :lo, :hi FROM DUMMY;
END;
-- @expect
DO BEGIN
  DECLARE lo, hi INTEGER = 0;
  SELECT :lo, :hi FROM DUMMY;
END;

-- @case misspelled anonymization algorithm
-- @fix HANA-SYN-042 Replace ''K-ANONIMITY'' with ''K-ANONYMITY''
CREATE VIEW visits_anon AS SELECT visit_id, region FROM clinic_visits
  WITH ANONYMIZATION (ALGORITHM 'K-ANONIMITY' PARAMETERS '{"k": 2}');
-- @expect
CREATE VIEW visits_anon AS SELECT visit_id, region FROM clinic_visits
  WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' PARAMETERS '{"k": 2}');

-- @case reserved word as a column name
-- @fix HANA-SYN-045 Quote as "ORDER"
CREATE COLUMN TABLE shipments (id INT, order INT);
-- @expect
CREATE COLUMN TABLE shipments (id INT, "ORDER" INT);

-- @case reserved word as a variable name
-- @fix HANA-SYN-045 Quote as "FROM"
DO BEGIN
  DECLARE from DATE = CURRENT_DATE;
  SELECT :"FROM" FROM DUMMY;
END;
-- @expect
DO BEGIN
  DECLARE "FROM" DATE = CURRENT_DATE;
  SELECT :"FROM" FROM DUMMY;
END;

-- @case cursor declaration without FOR
-- @fix HANA-SYN-025 Insert 'FOR'
DO BEGIN
  DECLARE CURSOR c_open SELECT order_id FROM orders WHERE state = 'open';
  OPEN c_open;
  CLOSE c_open;
END;
-- @expect
DO BEGIN
  DECLARE CURSOR c_open FOR SELECT order_id FROM orders WHERE state = 'open';
  OPEN c_open;
  CLOSE c_open;
END;

-- @case FETCH without INTO
-- @fix HANA-SYN-025 Insert 'INTO'
DO BEGIN
  DECLARE v_id INTEGER;
  DECLARE CURSOR c_open FOR SELECT order_id FROM orders;
  OPEN c_open;
  FETCH c_open v_id;
  CLOSE c_open;
END;
-- @expect
DO BEGIN
  DECLARE v_id INTEGER;
  DECLARE CURSOR c_open FOR SELECT order_id FROM orders;
  OPEN c_open;
  FETCH c_open INTO v_id;
  CLOSE c_open;
END;

-- @case FOR loop without IN
-- @fix HANA-SYN-025 Insert 'IN'
DO BEGIN
  DECLARE v_sum INTEGER = 0;
  FOR i 1..5 DO
    v_sum = :v_sum + :i;
  END FOR;
END;
-- @expect
DO BEGIN
  DECLARE v_sum INTEGER = 0;
  FOR i IN 1..5 DO
    v_sum = :v_sum + :i;
  END FOR;
END;

-- @case FOR loop without AS
-- @fix HANA-SYN-025 Insert 'AS'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  DECLARE CURSOR c_rows FOR SELECT order_id FROM orders;
  FOR r c_rows DO
    v_n = :v_n + 1;
  END FOR;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  DECLARE CURSOR c_rows FOR SELECT order_id FROM orders;
  FOR r AS c_rows DO
    v_n = :v_n + 1;
  END FOR;
END;

-- @case label of a block, repeated after its END
-- @fix HANA-SYN-020 Remove label 'inner_step'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  inner_step: BEGIN
    v_n = 1;
  END inner_step;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  BEGIN
    v_n = 1;
  END;
END;

-- @case label of a loop on its own line, and another one after its END
-- @fix HANA-SYN-020 Remove label '"Each parcel"'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  "Each parcel" :
  LOOP
    v_n = 1;
    BREAK;
  END LOOP parcels;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  LOOP
    v_n = 1;
    BREAK;
  END LOOP;
END;

-- @case label of an IF, without a space and repeated after its END
-- @fix HANA-SYN-020 Remove label 'check_stock'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  check_stock:IF :v_n = 0 THEN
    v_n = 1;
  END IF check_stock;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN
    v_n = 1;
  END IF;
END;

-- @case label after END IF
-- @fix HANA-SYN-020 Remove label 'check_stock'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN
    v_n = 1;
  END IF check_stock;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  IF :v_n = 0 THEN
    v_n = 1;
  END IF;
END;

-- @case label of a query on its own line
-- @fix HANA-SYN-020 Remove label 'list_orders'
DO BEGIN
  list_orders:
  SELECT order_id FROM orders;
END;
-- @expect
DO BEGIN
  SELECT order_id FROM orders;
END;

-- @case label after the END of a procedure
-- @fix HANA-SYN-020 Remove label 'count_parcels'
CREATE PROCEDURE count_parcels (OUT ev_n INTEGER) LANGUAGE SQLSCRIPT AS
BEGIN
  ev_n = 1;
END count_parcels;
-- @expect
CREATE PROCEDURE count_parcels (OUT ev_n INTEGER) LANGUAGE SQLSCRIPT AS
BEGIN
  ev_n = 1;
END;

-- @case end label on a block without a label
-- @fix HANA-SYN-020 Remove label 'done'
DO BEGIN
  DECLARE v_n INTEGER = 0;
  BEGIN
    v_n = 1;
  END done;
END;
-- @expect
DO BEGIN
  DECLARE v_n INTEGER = 0;
  BEGIN
    v_n = 1;
  END;
END;

-- @case primary key column constraint without KEY
-- @fix HANA-SYN-025 Insert 'KEY'
CREATE COLUMN TABLE carriers (carrier_id INTEGER PRIMARY, carrier_name NVARCHAR(40));
-- @expect
CREATE COLUMN TABLE carriers (carrier_id INTEGER PRIMARY KEY, carrier_name NVARCHAR(40));

-- @case NOT of a column definition without NULL
-- @fix HANA-SYN-025 Insert 'NULL'
CREATE COLUMN TABLE carriers (carrier_id INTEGER NOT, carrier_name NVARCHAR(40));
-- @expect
CREATE COLUMN TABLE carriers (carrier_id INTEGER NOT NULL, carrier_name NVARCHAR(40));

-- @case foreign key without REFERENCES
-- @fix HANA-SYN-025 Insert 'REFERENCES'
CREATE COLUMN TABLE shipments (
  ship_id INTEGER,
  carrier_id INTEGER,
  FOREIGN KEY (carrier_id) carriers (carrier_id)
);
-- @expect
CREATE COLUMN TABLE shipments (
  ship_id INTEGER,
  carrier_id INTEGER,
  FOREIGN KEY (carrier_id) REFERENCES carriers (carrier_id)
);

-- @case view without AS before its query
-- @fix HANA-SYN-025 Insert 'AS'
CREATE VIEW v_carriers SELECT carrier_id, carrier_name FROM carriers;
-- @expect
CREATE VIEW v_carriers AS SELECT carrier_id, carrier_name FROM carriers;

-- @case index without ON
-- @fix HANA-SYN-025 Insert 'ON'
CREATE INDEX idx_carrier_name carriers (carrier_name);
-- @expect
CREATE INDEX idx_carrier_name ON carriers (carrier_name);

-- @case grant without TO
-- @fix HANA-SYN-025 Insert 'TO'
GRANT SELECT ON carriers report_user;
-- @expect
GRANT SELECT ON carriers TO report_user;

-- @case added columns without parentheses
-- @fix HANA-SYN-025 Enclose the column definitions in parentheses
ALTER TABLE carriers ADD phone NVARCHAR(20), email NVARCHAR(80);
-- @expect
ALTER TABLE carriers ADD (phone NVARCHAR(20), email NVARCHAR(80));

-- @case misspelled column data type
-- @fix HANA-SYN-021 Replace 'NVARCHR' with 'NVARCHAR'
CREATE COLUMN TABLE carriers (carrier_id INTEGER, carrier_name NVARCHR(40));
-- @expect
CREATE COLUMN TABLE carriers (carrier_id INTEGER, carrier_name NVARCHAR(40));

-- @case missing THEN after an IF condition
-- @fix HANA-SYN-025 Insert 'THEN'
DO BEGIN
  DECLARE v_open INTEGER = 0;
  IF :v_open > 10
    v_open = 0;
  END IF;
END;
-- @expect
DO BEGIN
  DECLARE v_open INTEGER = 0;
  IF :v_open > 10 THEN
    v_open = 0;
  END IF;
END;

-- @case missing DO after a WHILE condition
-- @fix HANA-SYN-025 Insert 'DO'
DO BEGIN
  DECLARE v_try INTEGER = 0;
  WHILE :v_try < 3
    v_try = :v_try + 1;
  END WHILE;
END;
-- @expect
DO BEGIN
  DECLARE v_try INTEGER = 0;
  WHILE :v_try < 3 DO
    v_try = :v_try + 1;
  END WHILE;
END;

-- @case missing DO after a cursor loop header
-- @fix HANA-SYN-025 Insert 'DO'
DO BEGIN
  DECLARE v_last INTEGER = 0;
  DECLARE CURSOR c_open FOR SELECT order_id FROM orders;
  FOR r AS c_open
    v_last = r.order_id;
  END FOR;
END;
-- @expect
DO BEGIN
  DECLARE v_last INTEGER = 0;
  DECLARE CURSOR c_open FOR SELECT order_id FROM orders;
  FOR r AS c_open DO
    v_last = r.order_id;
  END FOR;
END;

-- @case missing THEN in a CASE expression
-- @fix HANA-SYN-025 Insert 'THEN'
SELECT CASE WHEN qty > 100 'bulk' ELSE 'single' END AS size_class FROM order_items;
-- @expect
SELECT CASE WHEN qty > 100 THEN 'bulk' ELSE 'single' END AS size_class FROM order_items;

-- @case missing WHEN in a CASE expression
-- @fix HANA-SYN-025 Insert 'WHEN'
SELECT CASE qty > 100 THEN 'bulk' ELSE 'single' END AS size_class FROM order_items;
-- @expect
SELECT CASE WHEN qty > 100 THEN 'bulk' ELSE 'single' END AS size_class FROM order_items;

-- @case missing THEN in a MERGE branch
-- @fix HANA-SYN-025 Insert 'THEN'
MERGE INTO stock USING arrivals ON stock.sku = arrivals.sku
  WHEN MATCHED UPDATE SET stock.qty = stock.qty + arrivals.qty;
-- @expect
MERGE INTO stock USING arrivals ON stock.sku = arrivals.sku
  WHEN MATCHED THEN UPDATE SET stock.qty = stock.qty + arrivals.qty;

-- @case missing WHEN in a MERGE branch
-- @fix HANA-SYN-025 Insert 'WHEN'
MERGE INTO stock USING arrivals ON stock.sku = arrivals.sku
  NOT MATCHED THEN INSERT VALUES (arrivals.sku, arrivals.qty);
-- @expect
MERGE INTO stock USING arrivals ON stock.sku = arrivals.sku
  WHEN NOT MATCHED THEN INSERT VALUES (arrivals.sku, arrivals.qty);

-- @case missing comma before a CASE select item
-- @fix HANA-SYN-023 Insert ','
SELECT order_id CASE WHEN qty > 100 THEN 'bulk' END AS size_class FROM order_items;
-- @expect
SELECT order_id, CASE WHEN qty > 100 THEN 'bulk' END AS size_class FROM order_items;

-- @case missing comma in the arguments of a column type
-- @fix HANA-SYN-023 Insert ','
CREATE COLUMN TABLE prices (amount DECIMAL(15 2));
-- @expect
CREATE COLUMN TABLE prices (amount DECIMAL(15, 2));

-- @case missing comma in a SET list
-- @fix HANA-SYN-023 Insert ','
UPDATE orders SET status = 'closed' closed_at = CURRENT_TIMESTAMP WHERE order_id = 1;
-- @expect
UPDATE orders SET status = 'closed', closed_at = CURRENT_TIMESTAMP WHERE order_id = 1;

-- @case missing ON before the object of a privilege
-- @fix HANA-SYN-025 Insert 'ON'
GRANT SELECT, INSERT sales.orders TO reporting;
-- @expect
GRANT SELECT, INSERT ON sales.orders TO reporting;

-- @case missing comma between two privileges
-- @fix HANA-SYN-023 Insert ','
REVOKE UPDATE DELETE ON sales.orders FROM reporting;
-- @expect
REVOKE UPDATE, DELETE ON sales.orders FROM reporting;

-- @case missing FROM before the grantee of a revoke
-- @fix HANA-SYN-025 Insert 'FROM'
REVOKE SELECT ON sales.orders reporting;
-- @expect
REVOKE SELECT ON sales.orders FROM reporting;

-- @case type of another database in a column definition
-- @fix HANA-SYN-046 Replace 'INT8' with 'BIGINT'
CREATE COLUMN TABLE meters (id INTEGER, ticks INT8 NOT NULL);
-- @expect
CREATE COLUMN TABLE meters (id INTEGER, ticks BIGINT NOT NULL);

-- @case type of another database in CAST
-- @fix HANA-SYN-046 Replace 'BINARY_FLOAT' with 'REAL'
SELECT CAST(level AS BINARY_FLOAT) FROM meters;
-- @expect
SELECT CAST(level AS REAL) FROM meters;
