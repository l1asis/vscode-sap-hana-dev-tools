-- Queries whose joins and filters the column engine cannot run in one step (performance-rules.md §3).

CREATE COLUMN TABLE trailers (
  trailer_id INTEGER PRIMARY KEY,
  plate_code NVARCHAR(10),
  depot_id INTEGER,
  size_code NVARCHAR(4),
  load_kg INTEGER
);

-- HANA-PERF-024: PLATE_CODE is a string, so it is converted for every row.
SELECT trailer_id FROM trailers WHERE plate_code = 417;
SELECT trailer_id FROM trailers WHERE plate_code IN (417, 520);

-- HANA-PERF-025: a constant in the subquery of an outer join.
SELECT t.trailer_id, x.in_repair
  FROM trailers t
  LEFT OUTER JOIN (SELECT r.trailer_id, 1 AS in_repair FROM repairs r) x ON x.trailer_id = t.trailer_id;

-- HANA-PERF-025: a filter over two tables in the subquery of an outer join.
SELECT t.trailer_id, x.part_no
  FROM trailers t
  LEFT OUTER JOIN (
    SELECT r.trailer_id, p.part_no
      FROM repairs r INNER JOIN parts p ON p.part_no = r.part_no
     WHERE r.is_urgent = 1 OR p.in_stock = 0
  ) x ON x.trailer_id = t.trailer_id;

-- HANA-PERF-026: the outer join compares columns of two tables that are joined to each other.
SELECT t.trailer_id, f.fee
  FROM trailers t
  INNER JOIN depots d ON d.depot_id = t.depot_id
  LEFT OUTER JOIN fees f ON f.size_code = t.size_code AND f.region = d.region;

-- HANA-PERF-027: only a range relates the tables.
SELECT t.trailer_id, b.band_name
  FROM trailers t
  INNER JOIN load_bands b ON t.load_kg BETWEEN b.min_kg AND b.max_kg;

-- HANA-PERF-028: duplicates do not matter to IN.
SELECT trailer_id FROM trailers WHERE depot_id IN (SELECT DISTINCT depot_id FROM depots);
