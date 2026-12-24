-- HANA-SYN-028: an OUT parameter with a default value, and a constant table variable without its rows.
-- HANA-SYN-029: statements of a parallel block that use one table, and a trigger that changes its own table.
CREATE PROCEDURE close_day (IN iv_station INTEGER, OUT ev_open INTEGER DEFAULT 0)
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER AS
BEGIN
  DECLARE lt_zones CONSTANT TABLE (zone NVARCHAR(4));

  SELECT COUNT(*) INTO ev_open FROM parcels WHERE station = :iv_station;
  BEGIN PARALLEL EXECUTION
    INSERT INTO parcel_log SELECT id, station FROM parcels WHERE station = :iv_station;
    INSERT INTO parcel_log SELECT id, station FROM returns WHERE station = :iv_station;
    DELETE FROM parcels WHERE station = :iv_station;
  END;
  SELECT zone FROM :lt_zones;
END;

CREATE TRIGGER parcel_changed BEFORE UPDATE ON parcels
  REFERENCING NEW ROW new_parcel FOR EACH ROW
BEGIN
  -- write new_parcel.changed_at = CURRENT_TIMESTAMP; instead
  UPDATE parcels SET changed_at = CURRENT_TIMESTAMP WHERE id = :new_parcel.id;
END;
