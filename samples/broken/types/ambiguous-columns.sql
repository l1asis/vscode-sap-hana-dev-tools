-- HANA-LINT-421: a column without a qualifier that several tables of the query have.
CREATE COLUMN TABLE loads (id INTEGER, dock_id INTEGER, weight_kg INTEGER, status NVARCHAR(10));
CREATE COLUMN TABLE docks (id INTEGER, gate NVARCHAR(5), status NVARCHAR(10));

-- both tables have ID and STATUS; GATE and WEIGHT_KG belong to one
SELECT id, gate, weight_kg
  FROM loads AS l
  INNER JOIN docks AS d ON d.id = l.dock_id
  WHERE status = 'OPEN'
  ORDER BY gate;

-- a WITH query is a table of the query, too
WITH late AS (SELECT id, gate FROM docks WHERE status = 'LATE')
SELECT gate, COUNT(*) AS waiting
  FROM loads
  INNER JOIN late ON late.id = loads.dock_id
  GROUP BY gate
  HAVING MIN(id) > 100;
