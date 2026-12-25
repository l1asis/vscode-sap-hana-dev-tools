/**
 * Statement drill for the syntax analyzer: valid parts (query forms, sources, conditions, values, names), each put into
 * every place that allows it. The result is valid by construction, so every `HANA-SYN-*` diagnostic on it is wrong.
 *
 * The parts and places are written by hand from the syntax of the statements. Nothing is read from the analyzer but its
 * diagnostics, so the drill cannot repeat its mistakes.
 *
 * Spec: docs/specs/diagnostics/conformance-harness.md §6
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { syntaxErrors, REPO_ROOT } from './conformance';
import { randomFor, type DrillInput, type Random } from './layout-drill';

/** Every random choice of the drill comes from this seed and the ID of the input. */
export const STATEMENT_DRILL_SEED = 1;

/** Mixed queries per place of a query. */
const MIXED_PER_PLACE = 12;

/**
 * What a part asks of its place beyond the plain form. A part fits a place that allows everything it needs.
 *
 * | Need | The part |
 * | :--- | :--- |
 * | `columns` | returns more than one column |
 * | `with` | starts with a `WITH` list |
 * | `lock` | ends with `FOR UPDATE` or `FOR SHARE LOCK` |
 * | `document` | ends with `FOR JSON` or `FOR XML` |
 * | `suffix` | ends with `WITH HINT` or `WITH COLLATION` |
 * | `script` | reads a variable of the block around it |
 * | `block` | holds a `BEGIN ... END` block of its own |
 * | `definition` | changes the catalog |
 * | `transaction` | ends, marks or opens a transaction, or locks a table |
 * | `runtime` | runs a procedure or a cursor statement |
 * | `dynamic` | runs dynamic SQL or a parallel block |
 * | `leaves` | leaves the block, so nothing may follow |
 */
export type Need = 'columns' | 'with' | 'lock' | 'document' | 'suffix' | 'script' | 'block' | 'definition' | 'transaction' | 'runtime' | 'dynamic' | 'leaves';

export interface Part {
  readonly text: string;
  readonly needs?: readonly Need[];
}

export interface Place {
  /** SQL with `@` where the part goes. */
  readonly text: string;
  readonly allows: readonly Need[];
  /** Default: `hanasql`. */
  readonly languageId?: string;
}

type Parts = Readonly<Record<string, string | Part>>;
type Places = Readonly<Record<string, Place>>;

// ---------------------------------------------------------------------------
// Queries
// ---------------------------------------------------------------------------

const QUERIES: Parts = {
  plain: 'SELECT id FROM orders',
  'no-table': 'SELECT 1 FROM DUMMY',
  top: 'SELECT TOP 10 id FROM orders ORDER BY id',
  'top-distinct': 'SELECT TOP 10 DISTINCT id FROM orders',
  distinct: 'SELECT DISTINCT id FROM orders',
  all: 'SELECT ALL id FROM orders',
  star: { text: 'SELECT * FROM orders', needs: ['columns'] },
  'table-star': { text: 'SELECT o.*, c.city FROM orders o, customers c', needs: ['columns'] },
  'quoted-names': 'SELECT "o"."Id" AS "Order Id" FROM "shop"."app.db::orders" AS "o"',
  'implicit-alias': 'SELECT o.id order_id FROM orders o',
  'window-function': 'SELECT SUM(amount) OVER (PARTITION BY region ORDER BY id ROWS BETWEEN 2 PRECEDING AND CURRENT ROW) AS total FROM orders',
  association: "SELECT customer[city = 'Bonn' USING MANY TO ONE JOIN].name FROM orders",
  where: 'SELECT id FROM orders WHERE amount > 10 AND region IS NOT NULL',
  'group-by': 'SELECT region FROM orders GROUP BY region HAVING COUNT(*) > 1',
  'grouping-sets': {
    text: 'SELECT region, status, SUM(amount) AS total FROM orders GROUP BY GROUPING SETS ((region), (status), ())',
    needs: ['columns'],
  },
  'grouping-sets-options': {
    text: 'SELECT region, status, SUM(amount) AS total FROM orders GROUP BY GROUPING SETS BEST 2 LIMIT 3 OFFSET 1 WITH SUBTOTAL WITH BALANCE WITH TOTAL ((region, status), (region))',
    needs: ['columns'],
  },
  rollup: { text: 'SELECT region, status, COUNT(*) AS n FROM orders GROUP BY ROLLUP (region, status)', needs: ['columns'] },
  cube: { text: 'SELECT region, status, COUNT(*) AS n FROM orders GROUP BY kind, CUBE (region, status)', needs: ['columns'] },
  'order-by': 'SELECT id FROM orders ORDER BY region DESC NULLS LAST, 1 ASC NULLS FIRST',
  'order-by-collate': 'SELECT region FROM orders ORDER BY region COLLATE GERMAN DESC',
  limit: 'SELECT id FROM orders ORDER BY id LIMIT 10',
  'limit-offset': 'SELECT id FROM orders LIMIT 10 OFFSET 20',
  union: 'SELECT id FROM orders UNION SELECT id FROM refunds',
  'union-all': 'SELECT id FROM orders UNION ALL SELECT id FROM refunds ORDER BY id',
  'union-distinct': 'SELECT id FROM orders UNION DISTINCT SELECT id FROM refunds',
  intersect: 'SELECT id FROM orders INTERSECT SELECT id FROM refunds',
  except: 'SELECT id FROM orders WHERE amount > 1 EXCEPT DISTINCT SELECT id FROM refunds WHERE amount > 1',
  minus: 'SELECT id FROM orders MINUS SELECT id FROM refunds',
  'set-parens': '(SELECT id FROM orders) UNION ALL (SELECT id FROM refunds)',
  'set-parens-order': '(SELECT id FROM orders ORDER BY id LIMIT 1) UNION ALL (SELECT id FROM refunds ORDER BY id LIMIT 1) ORDER BY id',
  'set-chain': 'SELECT id FROM orders UNION ALL SELECT id FROM refunds EXCEPT SELECT id FROM drafts INTERSECT SELECT id FROM archive',
  parens: '(SELECT id FROM orders)',
  cte: { text: 'WITH big AS (SELECT id FROM orders WHERE amount > 9) SELECT id FROM big', needs: ['with'] },
  'cte-columns': { text: 'WITH big (n) AS (SELECT id FROM orders) SELECT n FROM big WHERE n > 1', needs: ['with'] },
  'cte-list': {
    text: 'WITH a AS (SELECT id FROM orders), b AS (SELECT id FROM a UNION ALL SELECT id FROM refunds) SELECT a.id FROM a INNER JOIN b ON a.id = b.id',
    needs: ['with'],
  },
  'for-update': { text: 'SELECT id FROM orders FOR UPDATE', needs: ['lock'] },
  'for-update-of': { text: 'SELECT id FROM orders WHERE id = 1 FOR UPDATE OF orders.id, orders.amount WAIT 5', needs: ['lock'] },
  'for-update-nowait': { text: 'SELECT id FROM orders ORDER BY id FOR UPDATE NOWAIT', needs: ['lock'] },
  'for-update-ignore': { text: 'SELECT id FROM orders FOR UPDATE IGNORE LOCKED', needs: ['lock'] },
  'for-share-lock': { text: 'SELECT id FROM orders FOR SHARE LOCK', needs: ['lock'] },
  'for-json': { text: 'SELECT id FROM orders FOR JSON', needs: ['document'] },
  'for-json-options': { text: "SELECT id FROM orders ORDER BY id FOR JSON ('format'='yes', 'omitnull'='no') RETURNS NVARCHAR(200)", needs: ['document'] },
  'for-xml': { text: "SELECT id FROM orders WHERE id > 1 FOR XML ('root'='no') RETURNS NCLOB", needs: ['document'] },
  hint: { text: 'SELECT id FROM orders WITH HINT (NO_CS_JOIN)', needs: ['suffix'] },
  'hint-list': { text: "SELECT id FROM orders WHERE id > 1 ORDER BY id LIMIT 5 WITH HINT (USE_HEX_PLAN, RESULT_LAG('hana_sr', 30))", needs: ['suffix'] },
  collation: { text: 'SELECT region FROM orders ORDER BY region WITH COLLATION GERMAN_CI', needs: ['suffix'] },
  'collation-hint': { text: 'SELECT region FROM orders ORDER BY region WITH COLLATION GERMAN WITH HINT (NO_INLINE)', needs: ['suffix'] },
};

/** A query of its own, a subquery in parentheses, and the value of a statement in a block. */
const ANY_QUERY: readonly Need[] = ['columns', 'with', 'lock', 'document', 'suffix', 'block'];
const SUBQUERY: readonly Need[] = ['with', 'document', 'suffix', 'block'];
const TABLE_SUBQUERY: readonly Need[] = ['columns', ...SUBQUERY];
const STORED_QUERY: readonly Need[] = ['columns', 'with', 'document', 'suffix'];

const QUERY_PLACES: Places = {
  statement: { text: '@;', allows: ANY_QUERY },
  'after-statement': { text: 'DELETE FROM drafts;\n@;\nCOMMIT;', allows: ANY_QUERY },
  // definitions
  view: { text: 'CREATE VIEW v AS @;', allows: STORED_QUERY },
  'view-columns': { text: "CREATE OR REPLACE VIEW v COMMENT 'orders' (a) AS @;", allows: ['with', 'document', 'suffix'] },
  'view-parameters': { text: 'CREATE VIEW v (IN p INTEGER, IN q NVARCHAR(10)) AS @;', allows: STORED_QUERY },
  'view-parens': { text: 'CREATE VIEW v AS (@);', allows: STORED_QUERY },
  'view-read-only': { text: 'CREATE VIEW v AS @ WITH READ ONLY;', allows: ['columns', 'with'] },
  'view-check-option': { text: 'CREATE VIEW v AS @ WITH CHECK OPTION;', allows: ['columns', 'with'] },
  'view-privilege-check': { text: 'CREATE VIEW v AS @ WITH STRUCTURED PRIVILEGE CHECK;', allows: ['columns', 'with'] },
  'view-associations': { text: 'CREATE VIEW v AS @ WITH ASSOCIATIONS (MANY TO ONE JOIN customers AS c ON c.id = id);', allows: ['columns', 'with'] },
  'view-annotations': { text: "CREATE VIEW v AS @ WITH ANNOTATIONS (SET 'k' = 'v' COLUMN id SET 'k' = 'v');", allows: ['columns', 'with'] },
  'view-cache': { text: 'CREATE VIEW v AS @ WITH STATIC CACHE RETENTION 10;', allows: ['columns', 'with'] },
  'alter-view': { text: 'ALTER VIEW v (a) AS @;', allows: ['with'] },
  hdbview: { text: 'VIEW v AS @', allows: STORED_QUERY, languageId: 'hdbview' },
  'hdbview-columns': { text: 'VIEW "app.db::v" (a) AS @ WITH READ ONLY', allows: ['with'], languageId: 'hdbview' },
  table: { text: 'CREATE COLUMN TABLE t AS (@);', allows: ['columns', 'with', 'suffix'] },
  'table-data': { text: 'CREATE TABLE t (a) AS (@) WITH NO DATA;', allows: ['with', 'suffix'] },
  'temporary-table': { text: 'CREATE LOCAL TEMPORARY COLUMN TABLE #t AS (@) WITH DATA;', allows: ['columns', 'with', 'suffix'] },
  sequence: { text: 'CREATE SEQUENCE s INCREMENT BY 1 RESET BY @;', allows: [] },
  'remote-subscription': { text: 'CREATE REMOTE SUBSCRIPTION r AS (@) TARGET TABLE t;', allows: ['columns'] },
  // data
  insert: { text: 'INSERT INTO t @;', allows: ['columns', 'with', 'document', 'suffix'] },
  'insert-columns': { text: 'INSERT INTO t (a) @;', allows: ['with', 'document', 'suffix'] },
  'insert-parens': { text: 'INSERT INTO t (a) (@);', allows: ['with', 'document'] },
  'insert-overriding': { text: 'INSERT INTO t (a) OVERRIDING USER VALUE @;', allows: [] },
  'insert-partition': { text: 'INSERT INTO t PARTITION (1) @;', allows: ['columns', 'with'] },
  'insert-nowait': { text: 'INSERT INTO t (a) @ WITH NOWAIT;', allows: ['with'] },
  upsert: { text: 'UPSERT t (a) @;', allows: ['with'] },
  'upsert-partition': { text: 'UPSERT t PARTITION (1) @;', allows: ['columns', 'with'] },
  replace: { text: 'REPLACE t @;', allows: ['columns', 'with'] },
  'merge-source': { text: 'MERGE INTO t USING (@) s ON t.a = s.id WHEN MATCHED THEN UPDATE SET t.b = 1 WHEN NOT MATCHED THEN INSERT (a) VALUES (s.id);', allows: TABLE_SUBQUERY },
  'merge-condition': { text: 'MERGE INTO t USING s ON t.a = s.a WHEN MATCHED AND s.b IN (@) THEN DELETE;', allows: SUBQUERY },
  'update-set': { text: 'UPDATE t SET a = (@), b = 2 WHERE c = 1;', allows: SUBQUERY },
  'update-where': { text: 'UPDATE t SET a = 1 WHERE b IN (@) AND c = 2;', allows: SUBQUERY },
  'delete-where': { text: 'DELETE FROM t WHERE NOT EXISTS (@);', allows: TABLE_SUBQUERY },
  values: { text: 'INSERT INTO t (a, b) VALUES ((@), 1);', allows: SUBQUERY },
  // administration
  'explain-plan': { text: 'EXPLAIN PLAN FOR @;', allows: ANY_QUERY },
  'explain-plan-name': { text: "EXPLAIN PLAN SET STATEMENT_NAME = 'p1' FOR @;", allows: ANY_QUERY },
  'statement-hint': { text: 'ALTER SYSTEM ADD STATEMENT HINT (NO_CS_JOIN) FOR @;', allows: ANY_QUERY },
  'statement-hint-procedure': { text: "ALTER SYSTEM ADD STATEMENT HINT (NO_CS_JOIN, NO_INLINE) OVERRIDE COMMENT 'slow' ON PROCEDURE p FOR @;", allows: ANY_QUERY },
  'statement-hint-remove': { text: 'ALTER SYSTEM REMOVE STATEMENT HINT ALL FOR @;', allows: ANY_QUERY },
  'statement-hint-disable': { text: 'ALTER SYSTEM DISABLE STATEMENT HINT FOR @;', allows: ANY_QUERY },
  'export-into': { text: "EXPORT INTO CSV FILE '/tmp/orders.csv' FROM (@) WITH FIELD DELIMITED BY ';';", allows: ['columns', 'with'] },
  'export-where': { text: "EXPORT t WHERE a IN (@) AS CSV INTO '/tmp/out' WITH REPLACE;", allows: ['with'] },
  'structured-privilege': { text: 'CREATE STRUCTURED PRIVILEGE sp FOR SELECT ON v WHERE a IN (@);', allows: ['with'] },
  'structured-filter': { text: 'CREATE STRUCTURED FILTER sf FOR SELECT ON v WHERE a IN (@);', allows: ['with'] },
  // queries
  from: { text: 'SELECT s.id FROM (@) AS s WHERE s.id > 1;', allows: TABLE_SUBQUERY },
  'from-no-alias': { text: 'SELECT id FROM (@);', allows: TABLE_SUBQUERY },
  'from-list': { text: 'SELECT s.id FROM t, (@) s, u ORDER BY 1;', allows: TABLE_SUBQUERY },
  join: { text: 'SELECT t.a FROM t LEFT OUTER JOIN (@) s ON s.id = t.a WHERE t.b = 1;', allows: TABLE_SUBQUERY },
  lateral: { text: 'SELECT t.a FROM t, LATERAL (@) AS s;', allows: ['columns'] },
  'select-item': { text: 'SELECT a, (@) AS b, c FROM t;', allows: SUBQUERY },
  argument: { text: 'SELECT COALESCE((@), 0) AS a FROM t;', allows: SUBQUERY },
  array: { text: 'SELECT ARRAY(@) AS a FROM t;', allows: [] },
  in: { text: 'SELECT a FROM t WHERE a IN (@) AND b = 1;', allows: SUBQUERY },
  'not-in': { text: 'SELECT a FROM t WHERE a NOT IN (@);', allows: SUBQUERY },
  exists: { text: 'SELECT a FROM t WHERE EXISTS (@) OR b = 1;', allows: TABLE_SUBQUERY },
  comparison: { text: 'SELECT a FROM t WHERE a >= (@) ORDER BY a;', allows: SUBQUERY },
  quantified: { text: 'SELECT a FROM t WHERE a = ANY (@) AND b <> ALL (@);', allows: SUBQUERY },
  having: { text: 'SELECT a FROM t GROUP BY a HAVING SUM(b) > (@);', allows: SUBQUERY },
  on: { text: 'SELECT t.a FROM t INNER JOIN u ON t.a = u.a AND u.b IN (@);', allows: SUBQUERY },
  'order-by': { text: 'SELECT a FROM t ORDER BY (@) DESC, a;', allows: [] },
  case: { text: 'SELECT CASE WHEN a IN (@) THEN (@) ELSE 0 END AS b FROM t;', allows: SUBQUERY },
  'cte-body': { text: 'WITH q AS (@) SELECT * FROM q;', allows: TABLE_SUBQUERY },
  'cte-second': { text: 'WITH p AS (SELECT a FROM t), q (x) AS (@) SELECT * FROM p, q;', allows: SUBQUERY },
  'set-left': { text: '(@) UNION ALL SELECT a FROM t;', allows: ['with'] },
  'set-right': { text: 'SELECT a FROM t UNION ALL (@);', allows: ['with'] },
  'set-right-plain': { text: 'SELECT a FROM t EXCEPT @;', allows: [] },
  // blocks
  'do-block': { text: 'DO BEGIN @; END;', allows: [...ANY_QUERY, 'script'] },
  'table-variable': { text: 'DO BEGIN lt = @; SELECT * FROM :lt; END;', allows: [...ANY_QUERY, 'script'] },
  'table-variable-default': { text: 'DO BEGIN DECLARE lt TABLE (a INTEGER) = @; SELECT * FROM :lt; END;', allows: ['with', 'suffix'] },
  'table-variable-constant': { text: 'DO BEGIN DECLARE lt CONSTANT TABLE (a INTEGER) DEFAULT @; SELECT * FROM :lt; END;', allows: ['with', 'suffix'] },
  procedure: { text: 'CREATE PROCEDURE p (IN a INTEGER, OUT ot TABLE (id INTEGER)) LANGUAGE SQLSCRIPT READS SQL DATA AS BEGIN ot = @; END;', allows: ['with', 'document', 'suffix', 'block'] },
  'procedure-result': { text: 'CREATE OR REPLACE PROCEDURE p AS BEGIN @; @; END;', allows: ANY_QUERY },
  hdbprocedure: { text: 'PROCEDURE "app.db::p" (OUT ot TABLE (id INTEGER)) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER AS\nBEGIN\n  ot = @;\nEND', allows: ['with', 'document', 'suffix', 'block'], languageId: 'hdbprocedure' },
  function: { text: 'CREATE FUNCTION f (a INTEGER) RETURNS TABLE (id INTEGER) AS BEGIN RETURN @; END;', allows: ['with', 'document', 'suffix', 'block'] },
  hdbfunction: { text: 'FUNCTION "app.db::f" (a INTEGER) RETURNS TABLE (id INTEGER) LANGUAGE SQLSCRIPT AS\nBEGIN\n  RETURN @;\nEND;', allows: ['with', 'document', 'suffix', 'block'], languageId: 'hdbfunction' },
  library: { text: 'CREATE LIBRARY l LANGUAGE SQLSCRIPT AS BEGIN PUBLIC PROCEDURE p (OUT ot TABLE (id INTEGER)) AS BEGIN ot = @; END; END;', allows: ['with', 'document', 'suffix', 'block'] },
  trigger: { text: 'CREATE TRIGGER tr AFTER INSERT ON t REFERENCING NEW ROW nr FOR EACH ROW BEGIN DECLARE n INTEGER; n = (@); END;', allows: SUBQUERY },
  'sql-function': { text: 'SELECT * FROM SQL FUNCTION RETURNS TABLE (id INTEGER) BEGIN RETURN @; END;', allows: ['with', 'document', 'suffix'] },
  cursor: { text: 'DO BEGIN DECLARE CURSOR c FOR @; FOR r AS c DO n = 1; END FOR; END;', allows: ANY_QUERY },
  'cursor-hold': { text: 'DO BEGIN DECLARE CURSOR c (p INTEGER) WITH HOLD FOR @; OPEN c(1); CLOSE c; END;', allows: ANY_QUERY },
  'cursor-header': { text: 'CREATE PROCEDURE p AS CURSOR c FOR @; BEGIN OPEN c; CLOSE c; END;', allows: ANY_QUERY },
  statistics: { text: 'DO BEGIN WITH SQL STATISTICS INTO st DO @; END;', allows: ANY_QUERY },
  'if-exists': { text: 'DO BEGIN IF EXISTS (@) THEN n = 1; ELSEIF 1 IN (@) THEN n = 2; END IF; END;', allows: SUBQUERY },
  while: { text: 'DO BEGIN WHILE :n < (@) DO n = :n + 1; END WHILE; END;', allows: SUBQUERY },
  'scalar-assignment': { text: 'DO BEGIN DECLARE n INTEGER = (@); n = (@) + 1; END;', allows: SUBQUERY },
  'if-branch': { text: 'DO BEGIN IF :n = 1 THEN @; ELSE @; END IF; END;', allows: ANY_QUERY },
  handler: { text: 'DO BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION @; n = 1; END;', allows: ANY_QUERY },
};

// ---------------------------------------------------------------------------
// Sources: what a FROM clause reads
// ---------------------------------------------------------------------------

const SOURCES: Parts = {
  table: 'orders',
  'table-alias': 'orders o',
  'table-as-alias': 'orders AS o',
  'schema-table': '"shop".orders o',
  'database-table': 'tenant.shop.orders o',
  'namespace-table': '"shop"."app.db::orders" AS "o"',
  'temporary-table': '#orders o',
  'system-time-as-of': "orders FOR SYSTEM_TIME AS OF '2026-01-01 00:00:00' o",
  'system-time-from': "orders FOR SYSTEM_TIME FROM '2026-01-01' TO '2026-02-01' AS o",
  'system-time-between': "orders FOR SYSTEM_TIME BETWEEN '2026-01-01' AND '2026-02-01' o",
  'application-time': "orders FOR APPLICATION_TIME AS OF '2026-01-01' o",
  partition: 'orders PARTITION (1, 2) o',
  sample: 'orders o TABLESAMPLE (10)',
  'sample-bernoulli': 'orders AS o TABLESAMPLE BERNOULLI (0.5)',
  subquery: '(SELECT id FROM orders WHERE amount > 1) o',
  'subquery-no-alias': '(SELECT id FROM orders UNION ALL SELECT id FROM refunds)',
  'inner-join': '(orders o INNER JOIN customers c ON o.customer_id = c.id)',
  'join-chain': '(orders o LEFT OUTER JOIN customers c ON o.customer_id = c.id RIGHT JOIN regions r ON r.id = c.region_id)',
  'nested-join': '(orders o JOIN customers c JOIN regions r ON r.id = c.region_id ON o.customer_id = c.id)',
  'view-parameters': "order_view (1, 'EU') o",
  'view-named-parameters': "order_view (p_id => 1, p_region => 'EU') AS o",
  'view-placeholders': `"_SYS_BIC"."shop/ORDERS" ('PLACEHOLDER' = ('$$P_REGION$$', 'EU')) o`,
  'table-function': 'get_orders(1, UPPER(\'eu\')) o',
  'quoted-function': '"shop"."app.db::get_orders"(p_id => 1) AS o',
  'association-path': "orders[amount > 1]:customer[city = 'Bonn'] AS c",
  unnest: 'UNNEST (ARRAY(1, 2), ARRAY(3, 4)) AS u (a, b)',
  'unnest-ordinality': 'UNNEST (ARRAY(1, 2)) WITH ORDINALITY AS u (a, pos)',
  'json-table': "JSON_TABLE(docs.body, '$.items[*]' COLUMNS (rn FOR ORDINALITY, sku NVARCHAR(20) PATH '$.sku' DEFAULT 'none' ON EMPTY)) AS j",
  'xml-table': "XMLTABLE('/orders/order' PASSING docs.body COLUMNS id INTEGER PATH 'id') AS x",
  series: "SERIES_GENERATE_DATE('INTERVAL 1 DAY', '2026-01-01', '2026-02-01') AS s",
  hierarchy: 'HIERARCHY (SOURCE nodes START WHERE parent_id IS NULL SIBLING ORDER BY id) AS h',
  'hierarchy-descendants': 'HIERARCHY_DESCENDANTS (SOURCE node_hierarchy START WHERE id = 1 DISTANCE FROM 1 TO 2) AS h',
  lateral: { text: 'LATERAL (SELECT id FROM items) i' },
  'table-variable': { text: ':lt AS o', needs: ['script'] },
  'sql-function': { text: 'SQL FUNCTION RETURNS TABLE (id INTEGER) BEGIN RETURN SELECT id FROM orders; END AS o', needs: ['block'] },
};

const SOURCE_PLACES: Places = {
  from: { text: 'SELECT 1 FROM @;', allows: ['block'] },
  'from-where': { text: 'SELECT 1 FROM @ WHERE 1 = 1 GROUP BY 1 ORDER BY 1;', allows: ['block'] },
  'from-order': { text: 'SELECT 1 FROM @ ORDER BY 1 LIMIT 1;', allows: ['block'] },
  'from-hint': { text: 'SELECT 1 FROM @ WITH HINT (NO_INLINE);', allows: [] },
  'from-update': { text: 'SELECT 1 FROM @ FOR UPDATE;', allows: [] },
  'from-union': { text: 'SELECT 1 FROM @ UNION ALL SELECT 1 FROM @;', allows: [] },
  'list-first': { text: 'SELECT 1 FROM @, t WHERE t.a = 1;', allows: ['block'] },
  'list-last': { text: 'SELECT 1 FROM t, @ WHERE t.a = 1;', allows: ['block'] },
  'join-left': { text: 'SELECT 1 FROM @ INNER JOIN t ON t.a = 1;', allows: ['block'] },
  'join-right': { text: 'SELECT 1 FROM t LEFT OUTER JOIN @ ON t.a = 1 WHERE t.b = 2;', allows: ['block'] },
  'join-cardinality': { text: 'SELECT 1 FROM t LEFT OUTER MANY TO ONE JOIN @ ON t.a = 1;', allows: [] },
  'join-middle': { text: 'SELECT 1 FROM t CROSS JOIN @ FULL OUTER JOIN u ON t.a = u.a;', allows: [] },
  subquery: { text: 'SELECT a FROM t WHERE a IN (SELECT 1 FROM @);', allows: [] },
  view: { text: 'CREATE VIEW v AS SELECT 1 AS a FROM @;', allows: [] },
  hdbview: { text: 'VIEW v AS SELECT 1 AS a FROM @', allows: [], languageId: 'hdbview' },
  insert: { text: 'INSERT INTO t (a) SELECT 1 FROM @;', allows: [] },
  'merge-source': { text: 'MERGE INTO t USING @ ON t.a = 1 WHEN MATCHED THEN UPDATE SET t.b = 1;', allows: [] },
  'explain-plan': { text: 'EXPLAIN PLAN FOR SELECT 1 FROM @;', allows: [] },
  'statement-hint': { text: 'ALTER SYSTEM ADD STATEMENT HINT (NO_INLINE) FOR SELECT 1 FROM @;', allows: [] },
  'table-variable': { text: 'DO BEGIN lt = SELECT 1 AS a FROM @; END;', allows: ['script', 'block'] },
  'select-into': { text: 'DO BEGIN DECLARE n INTEGER; SELECT 1 INTO n FROM @; END;', allows: ['script'] },
  'select-into-default': { text: 'DO BEGIN DECLARE n INTEGER; SELECT 1 INTO n DEFAULT 0 FROM @; END;', allows: ['script'] },
  return: { text: 'CREATE FUNCTION f RETURNS TABLE (a INTEGER) AS BEGIN lt = SELECT 1 AS id FROM DUMMY; RETURN SELECT 1 AS a FROM @; END;', allows: ['script', 'block'] },
  cursor: { text: 'DO BEGIN DECLARE CURSOR c FOR SELECT 1 AS a FROM @; END;', allows: ['script'] },
  'if-exists': { text: 'DO BEGIN IF EXISTS (SELECT 1 FROM @) THEN n = 1; END IF; END;', allows: ['script'] },
};

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

const CONDITIONS: Parts = {
  comparison: 'a >= 1',
  'not-equal': "a != 'x'",
  negative: 'a = -1',
  not: 'NOT a = 1',
  'not-parens': 'NOT (a = 1 OR b = 2)',
  parens: '(a = 1)',
  'parens-nested': '((a = 1 AND b = 2) OR (a = 3))',
  and: 'a = 1 AND b = 2',
  or: 'a = 1 OR b = 2 AND NOT a > 3',
  between: 'a BETWEEN 1 AND 2',
  'not-between': 'a NOT BETWEEN b - 1 AND b + 1',
  'between-and': 'a BETWEEN 1 AND 2 AND b BETWEEN 3 AND 4',
  in: 'a IN (1, 2, 3)',
  'not-in': "a NOT IN ('x')",
  'in-rows': '(a, b) IN ((1, 2), (3, 4))',
  'in-subquery': 'a IN (SELECT id FROM orders)',
  'row-equal': '(a, b) = (1, 2)',
  'row-subquery': '(a, b) <> ALL (SELECT id, amount FROM orders)',
  like: "a LIKE 'x%'",
  'like-escape': "a NOT LIKE '10!%%' ESCAPE '!'",
  'like-regexpr': "a LIKE_REGEXPR '^x[0-9]+' FLAG 'i'",
  'is-null': 'a IS NULL',
  'is-not-null': 'a IS NOT NULL',
  exists: 'EXISTS (SELECT 1 FROM orders)',
  'not-exists': 'NOT EXISTS (SELECT 1 FROM orders WHERE id = 1)',
  any: 'a = ANY (1, 2)',
  some: "a = SOME ('x', 'y')",
  all: 'a >= ALL (SELECT amount FROM orders)',
  'member-of': '1 MEMBER OF a',
  'not-member-of': '1 NOT MEMBER OF ARRAY(1, 2)',
  case: "CASE WHEN a = 1 THEN 'x' ELSE 'y' END = 'x'",
  'case-right': 'a = CASE b WHEN 1 THEN 2 END',
  function: "UPPER(a) = 'X'",
  cast: 'CAST(a AS INTEGER) > 1',
  concat: "a || 'x' = 'yx'",
  arithmetic: '(a + 1) * 2 - b / 3 > 0',
  subqueries: '(SELECT MAX(id) FROM orders) > (SELECT MIN(id) FROM refunds)',
  'date-literal': "a > DATE'2026-01-01'",
  'current-date': 'a <= CURRENT_DATE',
  'session-user': "a = SESSION_USER OR a = SESSION_CONTEXT('CLIENT')",
  'quoted-name': `"A" = 'it''s'`,
};

const CONDITION_PLACES: Places = {
  where: { text: 'SELECT a FROM t WHERE @;', allows: [] },
  'where-group': { text: 'SELECT a FROM t WHERE @ GROUP BY a ORDER BY a LIMIT 1;', allows: [] },
  'where-and': { text: 'SELECT a FROM t WHERE c = 1 AND (@) AND d = 2;', allows: [] },
  'where-union': { text: 'SELECT a FROM t WHERE @ UNION ALL SELECT a FROM u WHERE @;', allows: [] },
  'where-hint': { text: 'SELECT a FROM t WHERE @ WITH HINT (NO_INLINE);', allows: [] },
  'where-lock': { text: 'SELECT a FROM t WHERE @ FOR UPDATE;', allows: [] },
  'where-subquery': { text: 'SELECT c FROM u WHERE EXISTS (SELECT 1 FROM t WHERE @) AND c = 1;', allows: [] },
  having: { text: 'SELECT a FROM t GROUP BY a HAVING @ ORDER BY a;', allows: [] },
  on: { text: 'SELECT t.c FROM t INNER JOIN u ON @;', allows: [] },
  'on-join': { text: 'SELECT t.c FROM t LEFT JOIN u ON @ INNER JOIN w ON @ WHERE t.c = 1;', allows: [] },
  'case-when': { text: 'SELECT CASE WHEN @ THEN 1 WHEN c = 2 THEN 2 ELSE 3 END AS n FROM t;', allows: [] },
  'case-when-second': { text: 'SELECT CASE WHEN c = 2 THEN 2 WHEN @ THEN 1 END AS n FROM t;', allows: [] },
  'case-join': { text: 'SELECT t.c FROM t LEFT OUTER MANY TO ONE CASE JOIN WHEN @ THEN RETURN (d) FROM u ON t.c = u.c END AS x;', allows: [] },
  'association-filter': { text: 'SELECT assoc[@].c FROM t;', allows: [] },
  update: { text: 'UPDATE t SET c = 1 WHERE @;', allows: [] },
  'update-hint': { text: 'UPDATE t SET c = 1, d = 2 WHERE @ WITH HINT (NO_INLINE);', allows: [] },
  delete: { text: 'DELETE FROM t WHERE @;', allows: [] },
  'delete-hint': { text: 'DELETE FROM t WHERE @ WITH HINT (NO_INLINE);', allows: [] },
  upsert: { text: 'UPSERT t VALUES (1, 2) WHERE @;', allows: [] },
  replace: { text: 'REPLACE t (c, d) VALUES (1, 2) WHERE @;', allows: [] },
  'merge-on': { text: 'MERGE INTO t USING s ON @ WHEN MATCHED THEN DELETE;', allows: [] },
  'merge-matched': { text: 'MERGE INTO t USING s ON t.c = s.c WHEN MATCHED AND @ THEN UPDATE SET t.d = 1 WHEN NOT MATCHED AND @ THEN INSERT VALUES (1, 2);', allows: [] },
  export: { text: "EXPORT t WHERE @ AS CSV INTO '/tmp/out' WITH REPLACE THREADS 4;", allows: [] },
  'structured-privilege': { text: 'CREATE STRUCTURED PRIVILEGE sp FOR SELECT ON v WHERE @;', allows: [] },
  'structured-filter': { text: 'CREATE STRUCTURED FILTER sf FOR SELECT ON v, w WHERE @;', allows: [] },
  view: { text: 'CREATE VIEW v AS SELECT a FROM t WHERE @ WITH READ ONLY;', allows: [] },
  'explain-plan': { text: 'EXPLAIN PLAN FOR SELECT a FROM t WHERE @;', allows: [] },
  'statement-hint': { text: 'ALTER SYSTEM ADD STATEMENT HINT (NO_INLINE) FOR SELECT a FROM t WHERE @;', allows: [] },
  cursor: { text: 'DO BEGIN DECLARE CURSOR c FOR SELECT a FROM t WHERE @; END;', allows: [] },
  if: { text: 'DO BEGIN IF @ THEN n = 1; ELSEIF @ THEN n = 2; ELSE n = 3; END IF; END;', allows: [] },
  while: { text: 'DO BEGIN WHILE @ DO n = 1; END WHILE; END;', allows: [] },
};

// ---------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------

const VALUES: Parts = {
  number: '1',
  negative: '-1.5E3',
  string: "'it''s'",
  'national-string': "N'x'",
  binary: "X'0AFF'",
  null: 'NULL',
  'date-literal': "DATE'2026-01-01'",
  'current-timestamp': 'CURRENT_TIMESTAMP',
  parens: '((1 + 2) * 3)',
  case: 'CASE WHEN 1 = 1 THEN 1 ELSE 0 END',
  'simple-case': "CASE MOD(7, 2) WHEN 1 THEN 'odd' WHEN 0 THEN 'even' END",
  concat: "'a' || 'b' || TO_NVARCHAR(1)",
  function: "COALESCE(NULLIF('', ''), 'x')",
  'no-arguments': 'NOW()',
  cast: 'CAST(1 AS DECIMAL(10, 2))',
  extract: 'EXTRACT(YEAR FROM CURRENT_DATE)',
  trim: "TRIM(BOTH 'x' FROM 'xax')",
  'string-position': "LOCATE('abc', 'b')",
  regexpr: "SUBSTRING_REGEXPR('([a-z]+)' FLAG 'i' IN 'abc' FROM 1 OCCURRENCE 1 GROUP 1)",
  'replace-regexpr': "REPLACE_REGEXPR('a' IN 'abc' WITH 'x' OCCURRENCE ALL)",
  'json-value': `JSON_VALUE('{"a":1}', '$.a' RETURNING INTEGER DEFAULT 0 ON EMPTY NULL ON ERROR)`,
  'json-query': `JSON_QUERY('{"a":[1]}', '$.a' WITH CONDITIONAL WRAPPER)`,
  'left-right': "LEFT('abc', 1) || RIGHT('abc', 1)",
  'add-days': 'ADD_DAYS(CURRENT_DATE, -7)',
  'session-context': "SESSION_CONTEXT('CLIENT')",
  sequence: 'order_seq.NEXTVAL',
  'user-function': '"shop"."app.db::vat"(100, p_rate => 19)',
  array: 'ARRAY(1, 2, 3)',
  subquery: '(SELECT MAX(id) FROM orders)',
  aggregate: "(SELECT STRING_AGG(name, ', ' ORDER BY name DESC) FROM orders)",
  window: '(SELECT FIRST_VALUE(id) OVER (PARTITION BY region ORDER BY id) FROM orders)',
  'aggregate-order': '(SELECT LAST_VALUE(id ORDER BY amount DESC) FROM orders)',
};

const VALUE_PLACES: Places = {
  'select-item': { text: 'SELECT @ FROM DUMMY;', allows: [] },
  'select-alias': { text: 'SELECT @ AS a, @ b FROM DUMMY;', allows: [] },
  'select-top': { text: 'SELECT TOP 1 @ AS a FROM t ORDER BY @;', allows: [] },
  'group-by': { text: 'SELECT COUNT(*) FROM t GROUP BY @, a;', allows: [] },
  between: { text: 'SELECT a FROM t WHERE a BETWEEN @ AND @;', allows: [] },
  'in-list': { text: 'SELECT a FROM t WHERE a IN (@, @);', allows: [] },
  'insert-values': { text: 'INSERT INTO t (a, b) VALUES (@, @);', allows: [] },
  'insert-select': { text: 'INSERT INTO t (a) SELECT @ FROM DUMMY;', allows: [] },
  upsert: { text: 'UPSERT t VALUES (1, @) WITH PRIMARY KEY;', allows: [] },
  'update-set': { text: 'UPDATE t SET a = @, b = @ WHERE c = @;', allows: [] },
  'merge-set': { text: 'MERGE INTO t USING s ON t.a = s.a WHEN MATCHED THEN UPDATE SET t.b = @, t.c = 1;', allows: [] },
  'merge-insert': { text: 'MERGE INTO t USING s ON t.a = s.a WHEN NOT MATCHED THEN INSERT (a, b) VALUES (@, @);', allows: [] },
  call: { text: 'CALL p(@, @, ?);', allows: [] },
  'call-named': { text: 'CALL "shop"."app.db::p"(a => @, b => @);', allows: [] },
  assignment: { text: 'DO BEGIN n = @; n := @; END;', allows: [] },
  'declare-default': { text: 'DO BEGIN DECLARE n INTEGER = @; DECLARE m INTEGER DEFAULT @; END;', allows: [] },
  'declare-constant': { text: 'DO BEGIN DECLARE n CONSTANT INTEGER := @; END;', allows: [] },
  'array-element': { text: 'DO BEGIN arr[1] = @; lt.a[2] = @; END;', allows: [] },
  'function-output': { text: 'CREATE FUNCTION f RETURNS r INTEGER AS BEGIN r = @; END;', allows: [] },
  'if-condition': { text: 'DO BEGIN IF @ = @ THEN n = 1; END IF; END;', allows: [] },
  'using-list': { text: "DO BEGIN EXECUTE IMMEDIATE 'SELECT ? FROM t WHERE a = ?' INTO n USING @, @; END;", allows: [] },
  'into-default': { text: 'DO BEGIN SELECT a INTO n DEFAULT @ FROM t; END;', allows: [] },
  'cursor-argument': { text: 'DO BEGIN OPEN c(@, 1); FOR r AS c(@, 1) DO n = 1; END FOR; END;', allows: [] },
  'signal-message': { text: 'DO BEGIN SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = @; END;', allows: [] },
  'window-partition': { text: 'SELECT RANK() OVER (PARTITION BY @ ORDER BY @ DESC, a) FROM t;', allows: [] },
  argument: { text: 'SELECT GREATEST(1, @) AS a FROM t;', allows: [] },
};

// ---------------------------------------------------------------------------
// Data types
// ---------------------------------------------------------------------------

const TYPES: Parts = Object.fromEntries(
  [
    'TINYINT', 'SMALLINT', 'INTEGER', 'INT', 'BIGINT', 'SMALLDECIMAL', 'DECIMAL', 'DECIMAL(15)', 'DECIMAL(15, 2)', 'REAL', 'DOUBLE', 'FLOAT(24)',
    'BOOLEAN', 'DATE', 'TIME', 'SECONDDATE', 'TIMESTAMP', 'VARCHAR(10)', 'NVARCHAR(10)', 'CHAR(1)', 'NCHAR(1)', 'ALPHANUM(8)', 'SHORTTEXT(20)',
    'VARBINARY(16)', 'BLOB', 'CLOB', 'NCLOB', 'ST_GEOMETRY(4326)', 'ST_POINT', 'REAL_VECTOR(3)', 'HALF_VECTOR',
  ].map((t) => [t, t])
);

const TYPE_PLACES: Places = {
  'create-table': { text: 'CREATE COLUMN TABLE t (a @, b @ NOT NULL, c @);', allows: [] },
  hdbtable: { text: 'COLUMN TABLE "app.db::t" (a @, b @ COMMENT \'second\')', allows: [], languageId: 'hdbtable' },
  'alter-table': { text: 'ALTER TABLE t ADD (a @, b @ NULL);', allows: [] },
  'create-type': { text: 'CREATE TYPE tt AS TABLE (a @, b @);', allows: [] },
  parameter: { text: 'CREATE PROCEDURE p (IN a @, INOUT b @, OUT c @) AS BEGIN c = :a; END;', allows: [] },
  'table-parameter': { text: 'CREATE PROCEDURE p (IN it TABLE (a @, b @), OUT ot TABLE (a @)) AS BEGIN ot = SELECT a FROM :it; END;', allows: [] },
  'view-parameter': { text: 'CREATE VIEW v (IN p @, IN q @) AS SELECT a FROM t WHERE a = :p;', allows: [] },
  'returns-value': { text: 'CREATE FUNCTION f (a @) RETURNS r @ AS BEGIN r = :a; END;', allows: [] },
  'returns-table': { text: 'CREATE FUNCTION f RETURNS TABLE (a @, b @) AS BEGIN RETURN SELECT a, b FROM t; END;', allows: [] },
  declare: { text: 'DO BEGIN DECLARE a @; DECLARE b, c @; DECLARE d @ = NULL; END;', allows: [] },
  'declare-table': { text: 'DO BEGIN DECLARE lt TABLE (a @, b @); lt = SELECT a, b FROM t; END;', allows: [] },
  'declare-array': { text: 'DO BEGIN DECLARE a @ ARRAY; DECLARE b @ ARRAY = ARRAY(NULL); END;', allows: [] },
  'cursor-parameter': { text: 'DO BEGIN DECLARE CURSOR c (p @, q @) FOR SELECT a FROM t WHERE a = :p; END;', allows: [] },
  cast: { text: 'SELECT CAST(a AS @) AS b, c FROM t WHERE CAST(b AS @) IS NULL;', allows: [] },
};

// ---------------------------------------------------------------------------
// Statements of a block
// ---------------------------------------------------------------------------

const STATEMENTS: Parts = {
  select: 'SELECT a FROM t',
  'select-parens': '(SELECT a FROM t) UNION ALL (SELECT a FROM u)',
  with: 'WITH q AS (SELECT a FROM t) SELECT a FROM q',
  'select-into': 'SELECT a, b INTO n, m FROM t WHERE c = 1',
  'select-into-default': 'SELECT MAX(a) INTO n DEFAULT 0 FROM t',
  insert: 'INSERT INTO t (a, b) VALUES (1, :n)',
  'insert-select': 'INSERT INTO t SELECT a, b FROM :lt',
  update: 'UPDATE t SET a = 1, b = :n WHERE c = 2',
  'update-current': 'UPDATE t SET a = 1 WHERE CURRENT OF c',
  'update-from': 'UPDATE t SET t.a = u.a FROM t, u WHERE t.b = u.b',
  delete: 'DELETE FROM t WHERE a = 1',
  'delete-all': 'DELETE FROM t',
  'delete-hint': 'DELETE FROM t WHERE a = 1 WITH HINT (NO_INLINE)',
  upsert: 'UPSERT t (a, b) VALUES (1, 2) WITH PRIMARY KEY',
  replace: 'REPLACE t (a, b) VALUES (1, 2) WHERE a = 1',
  merge: 'MERGE INTO t USING :lt AS s ON t.a = s.a WHEN MATCHED THEN UPDATE SET t.b = s.b WHEN NOT MATCHED THEN INSERT (a, b) VALUES (s.a, s.b)',
  truncate: { text: 'TRUNCATE TABLE t', needs: ['definition'] },
  'lock-table': { text: 'LOCK TABLE t IN EXCLUSIVE MODE NOWAIT', needs: ['transaction'] },
  'create-table': { text: 'CREATE LOCAL TEMPORARY COLUMN TABLE #tmp (a INTEGER, b NVARCHAR(10))', needs: ['definition'] },
  'create-like': { text: 'CREATE LOCAL TEMPORARY TABLE #tmp LIKE t WITH NO DATA', needs: ['definition'] },
  'drop-table': { text: 'DROP TABLE #tmp', needs: ['definition'] },
  'alter-table': { text: 'ALTER TABLE t ADD (d INTEGER)', needs: ['definition'] },
  call: { text: 'CALL "shop"."app.db::load"(p_id => :n, p_rows => lt)', needs: ['runtime'] },
  'call-no-arguments': { text: 'CALL load_orders', needs: ['runtime'] },
  'library-call': 'lib:load(:n, m)',
  assign: 'n = :n + 1',
  'assign-colon': 'n := (:n + 1) * 2',
  'assign-case': "n = CASE WHEN :n = 1 THEN 'x' ELSE 'y' END",
  'assign-tuple': '(n, m) = split_name(:n)',
  'assign-element': 'arr[:n + 1] = 5',
  'assign-cell': 'lt.a[:n] = 5',
  'assign-row': 'lt[1] = (1, 2)',
  'assign-table': 'lt = SELECT a, b FROM t',
  'assign-union': 'lt = SELECT a FROM t UNION ALL SELECT a FROM :lt',
  'assign-unnest': 'lt = UNNEST(:arr, :arr) AS (a, b)',
  'assign-filter': 'lt = APPLY_FILTER(t, :cond)',
  'assign-map-merge': 'lt = MAP_MERGE(:lt, get_items(:lt.a))',
  'array-agg': 'arr = ARRAY_AGG(:lt.a ORDER BY b DESC)',
  'table-insert': ':lt.INSERT((1, 2), 1)',
  'table-delete': ':lt.DELETE(1..3)',
  'table-update': ':lt.UPDATE((1, 2), 1)',
  exec: { text: "EXEC 'DELETE FROM t WHERE a = ' || :n", needs: ['dynamic'] },
  'execute-immediate': { text: "EXECUTE IMMEDIATE 'SELECT a FROM t WHERE b = ?' INTO n USING :m READS SQL DATA", needs: ['dynamic'] },
  if: 'IF :n = 1 AND :m IS NOT NULL THEN m = 1; ELSEIF :n > 2 THEN m = 2; ELSE m = 3; END IF',
  // only the data lake Relational Engine has the `CASE` statement; the analyzer reads it in every block
  case: 'CASE :n WHEN 1 THEN m = 1; ELSE m = 2; END CASE',
  'searched-case': 'CASE WHEN :n = 1 THEN m = 1; WHEN :n > 1 THEN m = 2; END CASE',
  while: 'WHILE :n < 10 DO n = :n + 1; IF :n = 5 THEN BREAK; END IF; END WHILE',
  for: 'FOR i IN REVERSE 1 .. :n DO CONTINUE; END FOR',
  'for-cursor': 'FOR r AS c(1) DO m = r.a; END FOR',
  loop: 'LOOP n = :n + 1; BREAK; END LOOP',
  block: 'BEGIN DECLARE k INTEGER = 1; n = :k; END',
  'block-autonomous': { text: 'BEGIN AUTONOMOUS TRANSACTION INSERT INTO log VALUES (1); COMMIT; END', needs: ['transaction'] },
  'block-parallel': { text: 'BEGIN PARALLEL EXECUTION CALL p(1); CALL p(2); END', needs: ['dynamic'] },
  commit: { text: 'COMMIT', needs: ['transaction'] },
  rollback: { text: 'ROLLBACK', needs: ['transaction'] },
  savepoint: { text: 'SAVEPOINT before_load', needs: ['transaction'] },
  'rollback-savepoint': { text: 'ROLLBACK TO SAVEPOINT before_load', needs: ['transaction'] },
  signal: { text: "SIGNAL SQL_ERROR_CODE 10001 SET MESSAGE_TEXT = 'bad'", needs: ['leaves'] },
  open: { text: 'OPEN c(1, :n)', needs: ['runtime'] },
  fetch: { text: 'FETCH c INTO n, m', needs: ['runtime'] },
  close: { text: 'CLOSE c', needs: ['runtime'] },
  return: { text: 'RETURN', needs: ['leaves'] },
  'session-variable': "SET 'app' = 'shop'",
};

const ANY_STATEMENT: readonly Need[] = ['definition', 'transaction', 'runtime', 'dynamic', 'leaves'];

/** Statements of a place with more statements after it. */
const STATEMENT_THAT_RETURNS: readonly Need[] = ANY_STATEMENT.filter((n) => n !== 'leaves');

const STATEMENT_PLACES: Places = {
  only: { text: 'DO BEGIN @; END;', allows: ANY_STATEMENT },
  between: { text: 'DO BEGIN n = 1; @; n = 2; END;', allows: STATEMENT_THAT_RETURNS },
  twice: { text: 'DO BEGIN @; @; END;', allows: STATEMENT_THAT_RETURNS },
  'after-declare': { text: 'DO BEGIN DECLARE n INTEGER; @; END;', allows: ANY_STATEMENT },
  'after-cursor': { text: 'DO BEGIN DECLARE CURSOR c FOR SELECT a FROM t; @; END;', allows: ANY_STATEMENT },
  'after-handler': { text: "DO BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION SELECT ::SQL_ERROR_CODE FROM DUMMY; @; END;", allows: ANY_STATEMENT },
  'after-block': { text: 'DO BEGIN BEGIN n = 1; END; @; END;', allows: ANY_STATEMENT },
  'if-branches': { text: 'DO BEGIN IF :n = 1 THEN @; ELSEIF :n = 2 THEN @; ELSE @; END IF; END;', allows: ANY_STATEMENT },
  'if-sequential': { text: 'DO BEGIN IF :n = 1 THEN SEQUENTIAL EXECUTION @; END IF; END;', allows: ANY_STATEMENT },
  'case-branches': { text: 'DO BEGIN CASE :n WHEN 1 THEN @; ELSE @; END CASE; END;', allows: ANY_STATEMENT },
  while: { text: 'DO BEGIN WHILE :n < 3 DO @; END WHILE; END;', allows: ANY_STATEMENT },
  for: { text: 'DO BEGIN FOR i IN 1..3 DO @; END FOR; END;', allows: ANY_STATEMENT },
  loop: { text: 'DO BEGIN LOOP @; BREAK; END LOOP; END;', allows: STATEMENT_THAT_RETURNS },
  'nested-block': { text: 'DO BEGIN BEGIN @; END; END;', allows: ANY_STATEMENT },
  autonomous: { text: 'DO BEGIN BEGIN AUTONOMOUS TRANSACTION @; END; END;', allows: ['transaction', 'leaves'] },
  sequential: { text: 'CREATE PROCEDURE p AS BEGIN SEQUENTIAL EXECUTION @; END;', allows: ANY_STATEMENT },
  handler: { text: 'DO BEGIN DECLARE CONTINUE HANDLER FOR SQL_ERROR_CODE 1299 @; n = 1; END;', allows: ANY_STATEMENT },
  'handler-block': { text: 'DO BEGIN DECLARE EXIT HANDLER FOR SQLEXCEPTION BEGIN @; RESIGNAL; END; n = 1; END;', allows: STATEMENT_THAT_RETURNS },
  procedure: { text: 'CREATE PROCEDURE p (IN n INTEGER) LANGUAGE SQLSCRIPT SQL SECURITY INVOKER DEFAULT SCHEMA shop AS BEGIN @; END;', allows: ANY_STATEMENT },
  hdbprocedure: { text: 'PROCEDURE "app.db::p" (IN n INTEGER)\nLANGUAGE SQLSCRIPT AS\nBEGIN\n  @;\nEND', allows: ANY_STATEMENT, languageId: 'hdbprocedure' },
  library: { text: 'CREATE LIBRARY l AS BEGIN PUBLIC PROCEDURE p AS BEGIN @; END; PRIVATE PROCEDURE q AS BEGIN @; END; END;', allows: ANY_STATEMENT },
  trigger: { text: 'CREATE TRIGGER tr BEFORE UPDATE OF a ON orders REFERENCING OLD ROW o, NEW ROW n FOR EACH ROW BEGIN @; END;', allows: ['runtime', 'leaves'] },
};

// ---------------------------------------------------------------------------
// Names: a word that is not reserved names an object
// ---------------------------------------------------------------------------

/** Words outside the list of reserved words that the syntax of a condition or a block takes anywhere. */
const NO_NAMES: ReadonlySet<string> = new Set(['AND', 'OR', 'THEN', 'DO', 'LIKE', 'LIKE_REGEXPR']);

const NAME_PLACES: Places = {
  column: { text: 'SELECT @, t.@ FROM t WHERE @ = 1 GROUP BY @ ORDER BY @;', allows: [] },
  'column-alias': { text: 'SELECT a AS @, b FROM t;', allows: [] },
  'table-as-alias': { text: 'SELECT @.a FROM t AS @ INNER JOIN u ON @.a = u.a;', allows: [] },
  table: { text: 'SELECT a FROM @ WHERE a = 1;', allows: [] },
  'schema-table': { text: 'SELECT a FROM s.@ x ORDER BY a;', allows: [] },
  'create-table': { text: 'CREATE TABLE @ (@ INTEGER, b NVARCHAR(10));', allows: [] },
  'create-view': { text: 'CREATE VIEW @ (@) AS SELECT a FROM t;', allows: [] },
  insert: { text: 'INSERT INTO @ (@, b) VALUES (1, 2);', allows: [] },
  update: { text: 'UPDATE t SET @ = 1, b = 2 WHERE @ > 1;', allows: [] },
  delete: { text: 'DELETE FROM t WHERE b = 1 AND @ = 2;', allows: [] },
  cte: { text: 'WITH @ AS (SELECT a FROM t) SELECT a FROM @;', allows: [] },
  parameter: { text: 'CREATE PROCEDURE p (IN @ INTEGER, OUT o INTEGER) AS BEGIN o = :@; END;', allows: [] },
  variable: { text: 'DO BEGIN DECLARE @ INTEGER = 1; IF :@ > 1 THEN @ = :@ + 1; END IF; END;', allows: [] },
  'table-variable': { text: 'DO BEGIN @ = SELECT a FROM t; SELECT a FROM :@; END;', allows: [] },
  cursor: { text: 'DO BEGIN DECLARE CURSOR @ FOR SELECT a FROM t; OPEN @; FETCH @ INTO n; CLOSE @; END;', allows: [] },
  'implicit-alias': { text: 'SELECT a @, b FROM t;', allows: [] },
  'implicit-last-alias': { text: 'SELECT a, b + 1 @ FROM t;', allows: [] },
  'implicit-table-alias': { text: 'SELECT @.a FROM t @ WHERE @.a = 1;', allows: [] },
  'subquery-alias': { text: 'SELECT @.a FROM (SELECT a FROM t) @, u;', allows: [] },
  'update-alias': { text: 'UPDATE t AS @ SET @.a = 1 WHERE @.b = 2;', allows: [] },
  'merge-alias': { text: 'MERGE INTO t AS @ USING s ON @.a = s.a WHEN MATCHED THEN UPDATE SET @.b = s.b;', allows: [] },
  expression: { text: 'SELECT (@ + 1) * 2 AS a, COALESCE(@, 0) AS b, -@ AS c FROM t WHERE a = @ AND (@ IS NULL OR @ IN (1, 2));', allows: [] },
  'named-argument': { text: 'CALL p(@ => 1, b => 2);', allows: [] },
  procedure: { text: 'CREATE PROCEDURE @ AS BEGIN n = 1; END;', allows: [] },
  function: { text: 'CREATE FUNCTION @ (@ INTEGER) RETURNS TABLE (@ INTEGER) AS BEGIN RETURN SELECT a AS @ FROM t; END;', allows: [] },
  'into-variable': { text: 'DO BEGIN SELECT a INTO @ FROM t; FETCH c INTO @; END;', allows: [] },
  'array-variable': { text: 'DO BEGIN DECLARE @ INTEGER ARRAY; @[1] = 2; n = :@[1]; END;', allows: [] },
  'loop-variable': { text: 'DO BEGIN FOR @ IN 1..3 DO n = :@; END FOR; FOR @ AS c DO n = @.a; END FOR; END;', allows: [] },
};

interface CatalogWord {
  readonly name: string;
  readonly roles: readonly string[];
}

/** The words of the catalog that SAP HANA does not reserve on any platform. */
function nameParts(): Record<string, Part> {
  const file = path.join(REPO_ROOT, 'docs', 'specs', 'catalogs', 'sql-keywords.json');
  const { words } = JSON.parse(fs.readFileSync(file, 'utf8')) as { words: readonly CatalogWord[] };
  const free = words.filter((w) => /^[A-Z_]\w*$/.test(w.name) && !NO_NAMES.has(w.name) && !w.roles.some((r) => r === 'reserved' || r === 'reserved-cloud'));
  return Object.fromEntries(free.map((w) => [w.name, { text: w.name }]));
}

// ---------------------------------------------------------------------------
// Mixed queries
// ---------------------------------------------------------------------------

const pick = <T>(random: Random, items: readonly T[]): T => items[Math.floor(random() * items.length)];
const partOf = (part: string | Part): Part => (typeof part === 'string' ? { text: part } : part);
const fits = (part: Part, place: Place): boolean => (part.needs ?? []).every((n) => place.allows.includes(n));

const JOINS = [
  'INNER JOIN', 'JOIN', 'LEFT JOIN', 'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'LEFT OUTER MANY TO ONE JOIN',
  'INNER MANY TO EXACT ONE JOIN',
] as const;
const MODIFIERS = ['TOP 5 ', 'DISTINCT ', 'TOP 5 DISTINCT ', 'ALL '] as const;
const SET_OPERATORS = ['UNION', 'UNION ALL', 'UNION DISTINCT', 'INTERSECT', 'EXCEPT', 'MINUS'] as const;
const SUFFIXES: Readonly<Record<'lock' | 'document' | 'suffix', readonly string[]>> = {
  lock: ['FOR UPDATE', 'FOR UPDATE OF orders.id', 'FOR UPDATE NOWAIT', 'FOR SHARE LOCK'],
  document: ['FOR JSON', "FOR JSON ('format'='yes')", 'FOR XML', "FOR XML ('root'='no') RETURNS NVARCHAR(100)"],
  suffix: ['WITH HINT (NO_INLINE)', 'WITH COLLATION GERMAN', 'WITH COLLATION GERMAN WITH HINT (USE_HEX_PLAN, NO_CS_JOIN)'],
};

/** A query of random clauses, each with a random part of the lists above, for `place`. */
function mixedQuery(random: Random, place: Place): string {
  const chance = (p: number): boolean => random() < p;
  const fitting = (parts: Parts): string => pick(random, Object.values(parts).map(partOf).filter((p) => fits(p, place))).text;
  const block = (): string => {
    let q = `SELECT ${chance(0.3) ? pick(random, MODIFIERS) : ''}${fitting(VALUES)}${chance(0.6) ? ' AS a' : ''} FROM ${fitting(SOURCES)}`;
    if (chance(0.4)) q += ` ${pick(random, JOINS)} ${fitting(SOURCES)} ON ${fitting(CONDITIONS)}`;
    if (chance(0.2)) q += `, ${fitting(SOURCES)}`;
    if (chance(0.6)) q += ` WHERE ${fitting(CONDITIONS)}`;
    if (chance(0.3)) q += ` GROUP BY ${chance(0.3) ? 'ROLLUP (a, b)' : `a, ${fitting(VALUES)}`}${chance(0.5) ? ` HAVING ${fitting(CONDITIONS)}` : ''}`;
    return q;
  };
  let q = block();
  const operands = chance(0.35) ? 1 + Math.floor(random() * 2) : 0;
  for (let i = 0; i < operands; i++) q += ` ${pick(random, SET_OPERATORS)} ${chance(0.3) ? `(${block()})` : block()}`;
  if (chance(0.4)) q += ` ORDER BY ${fitting(VALUES)}${pick(random, ['', ' ASC', ' DESC NULLS LAST'])}, 1`;
  if (chance(0.3)) q += ` LIMIT 10${chance(0.5) ? ' OFFSET 5' : ''}`;
  if (place.allows.includes('with') && chance(0.25)) q = `WITH big (a) AS (${block()}) ${q}`;
  const endings = (['lock', 'document'] as const).filter((e) => place.allows.includes(e));
  if (endings.length && chance(0.25)) q += ` ${pick(random, SUFFIXES[pick(random, endings)])}`;
  if (place.allows.includes('suffix') && chance(0.25)) q += ` ${pick(random, SUFFIXES.suffix)}`;
  return q;
}

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export const DRILL_GROUPS = ['query', 'source', 'condition', 'value', 'type', 'statement', 'name', 'mixed'] as const;
export type DrillGroup = (typeof DRILL_GROUPS)[number];

const fill = (place: Place, text: string): string => place.text.replaceAll('@', () => text);

function combine(group: DrillGroup, places: Places, parts: Parts): DrillInput[] {
  return Object.entries(places).flatMap(([at, place]) =>
    Object.entries(parts).flatMap(([name, part]) => {
      const p = partOf(part);
      return fits(p, place) ? [{ id: `${group}/${at}/${name}`, text: fill(place, p.text), languageId: place.languageId ?? 'hanasql' }] : [];
    })
  );
}

/** The inputs of a group. Only those of `mixed` depend on the seed. */
export function statementInputs(group: DrillGroup, seed: number = STATEMENT_DRILL_SEED): DrillInput[] {
  switch (group) {
    case 'query':
      return combine(group, QUERY_PLACES, QUERIES);
    case 'source':
      return combine(group, SOURCE_PLACES, SOURCES);
    case 'condition':
      return combine(group, CONDITION_PLACES, CONDITIONS);
    case 'value':
      return combine(group, VALUE_PLACES, VALUES);
    case 'type':
      return combine(group, TYPE_PLACES, TYPES);
    case 'statement':
      return combine(group, STATEMENT_PLACES, STATEMENTS);
    case 'name':
      return combine(group, NAME_PLACES, nameParts());
    case 'mixed':
      return Object.entries(QUERY_PLACES).flatMap(([at, place]) =>
        Array.from({ length: MIXED_PER_PLACE }, (_, i) => {
          const id = `${group}/${at}/${i + 1}`;
          return { id, text: fill(place, mixedQuery(randomFor(seed, id), place)), languageId: place.languageId ?? 'hanasql' };
        })
      );
  }
}

/** The inputs of `npm test`: each input of a group, and again with every word on a line of its own, but for names. */
export function drillInputs(group: DrillGroup, seed: number = STATEMENT_DRILL_SEED): DrillInput[] {
  const inputs = statementInputs(group, seed);
  // A word such as `DELETE` that starts a line may start a statement, so names keep their line
  return group === 'name' ? inputs : [...inputs, ...inputs.map((i) => ({ ...i, id: `${i.id}/lines`, text: oneWordPerLine(i.text) }))];
}

const oneWordPerLine = (text: string): string => text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\s+/g, (m) => (/^['"]/.test(m) ? m : '\n'));

/** The syntax diagnostics on an input, as `<rule> <message>`: all of them are wrong. */
export function drillFindings(input: DrillInput): string[] {
  return (
    syntaxErrors(input.text, input.languageId)
      // An alias without `AS` on its own line is valid; the warning about it is meant for a missing `,`
      .filter((d) => !(d.ruleId === 'HANA-SYN-023' && d.severity === 'warning' && d.message.includes('on its own line')))
      .map((d) => `${d.ruleId} ${d.message}`)
  );
}
