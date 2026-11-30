-- Loading, engine and plan cache patterns of the Troubleshooting Guides (performance-rules.md §3, §8.1).

-- HANA-PERF-021: CSV import on one thread with default commits.
IMPORT FROM CSV FILE '/loads/depot_stock.csv' INTO depot_stock
  WITH FIELD DELIMITED BY ';' SKIP FIRST 1 ROW;

-- HANA-PERF-022: the HEX engine stays off after a test.
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM')
  SET ('sql', 'hex_enabled') = 'false' WITH RECONFIGURE;

-- HANA-PERF-006: COMMIT through dynamic SQL, and a hint left over from a compile time check.
CREATE PROCEDURE close_stock_day (IN iv_day DATE)
  LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS
BEGIN
  DECLARE EXIT HANDLER FOR SQLEXCEPTION RESIGNAL;
  UPDATE depot_stock SET closed_on = :iv_day WHERE closed_on IS NULL;
  EXEC 'COMMIT';
  SELECT depot_id, SUM(qty) AS qty FROM depot_stock WHERE closed_on = :iv_day GROUP BY depot_id
    WITH HINT (IGNORE_PLAN_CACHE);
END;
