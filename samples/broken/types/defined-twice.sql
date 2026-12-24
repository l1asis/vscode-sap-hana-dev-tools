-- HANA-LINT-801 and HANA-LINT-802: a name that the script has created, and a column that its table has.
CREATE COLUMN TABLE dock_doors (
  door_id INTEGER PRIMARY KEY,
  height_cm INTEGER
);

ALTER TABLE dock_doors ADD (height_cm DECIMAL(5, 1));

CREATE VIEW dock_doors AS
  SELECT 1 AS door_id
    FROM dummy;

-- no finding: the name and the column are free again
ALTER TABLE dock_doors DROP (height_cm);
ALTER TABLE dock_doors ADD (height_cm DECIMAL(5, 1));
DROP TABLE dock_doors;
CREATE VIEW dock_doors AS
  SELECT 1 AS door_id
    FROM dummy;
