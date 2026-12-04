-- HANA-SYN-045: reserved words used as unquoted declared names
CREATE COLUMN TABLE shipments (id INT, order INT, PRIMARY KEY (id));

DO BEGIN
  DECLARE from DATE = CURRENT_DATE;
  DECLARE total INT = 0;
  FOR where IN 1..3 DO
    total = :total + 1;
  END FOR;
  SELECT :total AS total FROM DUMMY;
END;
