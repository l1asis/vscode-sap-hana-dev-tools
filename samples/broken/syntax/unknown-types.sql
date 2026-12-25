-- HANA-SYN-046: data types of other databases, which SAP HANA does not have (SQL error 264).

-- Column definitions. INT8 and IMAGE have exactly one counterpart, so they have a QuickFix.
CREATE COLUMN TABLE meter_readings (
  reading_id INT8 NOT NULL,
  device_id UUID,
  price MONEY DEFAULT 0,
  photo IMAGE,
  is_final BIT,
  PRIMARY KEY (reading_id)
);
ALTER TABLE meter_readings ADD (labels HSTORE);
CREATE TYPE meter_reading_rows AS TABLE (reading_id BIGINT, device_id UUID);

-- The target type of CAST.
SELECT CAST(price AS SMALLMONEY) AS price FROM meter_readings;
