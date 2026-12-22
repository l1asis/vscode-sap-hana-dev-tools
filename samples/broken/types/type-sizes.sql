-- HANA-LINT-417: data types whose length, precision or scale is outside the limits of the type.
CREATE COLUMN TABLE pallet_notes (
  pallet_id INTEGER PRIMARY KEY,
  remark NVARCHAR(6000),
  marker VARCHAR(0),
  gross_weight DECIMAL(40, 2),
  net_weight DECIMAL(5, 6)
);

ALTER TABLE pallet_notes ADD (seal VARBINARY(5001));

CREATE PROCEDURE p_pallet_note (IN iv_pallet INTEGER, OUT ev_note NVARCHAR(6000))
  LANGUAGE SQLSCRIPT
  SQL SECURITY INVOKER
  READS SQL DATA AS
BEGIN
  DECLARE lv_text NVARCHAR(8388608);
  SELECT MAX(remark) INTO lv_text FROM pallet_notes WHERE pallet_id = :iv_pallet;
  ev_note = :lv_text;
END;
