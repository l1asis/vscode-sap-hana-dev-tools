-- HANA-LINT-418: names that one statement gives twice where they must differ.
CREATE COLUMN TABLE locker_doors (
  door_id INTEGER,
  station NVARCHAR(20) CONSTRAINT uq_door UNIQUE,
  "DOOR_ID" INTEGER,
  CONSTRAINT UQ_DOOR CHECK (door_id > 0)
) WITH ASSOCIATIONS (
  MANY TO ONE JOIN locker_stations AS place ON place.station = station,
  MANY TO ONE JOIN locker_owners AS place ON place.station = station
);

CREATE TYPE tt_locker_doors AS TABLE (door_id INTEGER, size_cm INTEGER, door_id INTEGER);

CREATE VIEW v_locker_owners AS
  SELECT d.station, o.station, o.owner_name
    FROM locker_doors AS d
    INNER JOIN locker_owners AS o ON o.station = d.station;

SELECT d.door_id, d.size_cm
  FROM locker_doors AS d
  INNER JOIN locker_sizes AS D ON d.door_id = D.door_id;

-- no column carries the name of the table: a warning
SELECT COUNT(*) AS pairs FROM locker_doors CROSS JOIN locker_doors;

SELECT COUNT(*) AS pairs
  FROM locker_doors
  INNER JOIN locker_doors ON locker_doors.door_id = locker_doors.door_id;
