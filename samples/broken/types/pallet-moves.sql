-- HANA-LINT-408 / 412 / 420: values of UPDATE and MERGE INTO that do not fit the columns of their table.
CREATE COLUMN TABLE pallet_moves (id INTEGER PRIMARY KEY, bay NVARCHAR(2), boxes TINYINT, moved_on DATE);
CREATE COLUMN TABLE scanned_pallets (id INTEGER, bay NVARCHAR(2), boxes INTEGER);

-- five characters for NVARCHAR(2), no number, a time for a DATE column
UPDATE pallet_moves SET bay = 'south', boxes = 'full' WHERE id = 1;
UPDATE m SET m.moved_on = CURRENT_TIME FROM pallet_moves AS m, scanned_pallets AS s WHERE s.id = m.id;

-- a column set twice: a warning
UPDATE pallet_moves SET boxes = 4, bay = 'B1', boxes = 5 WHERE id = 2;

-- a total needs a subquery
UPDATE pallet_moves SET boxes = SUM(boxes) WHERE id = 3;

-- 300 for TINYINT, and one value for two columns
MERGE INTO pallet_moves AS m USING scanned_pallets AS s ON m.id = s.id
  WHEN MATCHED THEN UPDATE SET m.boxes = 300
  WHEN NOT MATCHED THEN INSERT (id, bay) VALUES (s.id);
