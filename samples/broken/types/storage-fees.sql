-- HANA-LINT-430: calculations and choices with values that do not go together.
CREATE COLUMN TABLE storage_fees (locker INTEGER, stored DATE, picked_up TIMESTAMP, fee DECIMAL(9, 2), paid BOOLEAN);

-- dates need the functions ADD_DAYS and DAYS_BETWEEN
SELECT locker, stored + 7 AS free_until FROM storage_fees;
SELECT locker FROM storage_fees WHERE CURRENT_TIMESTAMP - picked_up > 30;
-- a BOOLEAN is no 0 or 1
SELECT SUM(fee * paid) AS income FROM storage_fees;
-- a date and a number in one column
SELECT COALESCE(stored, 0) AS stored FROM storage_fees;
SELECT CASE WHEN paid = TRUE THEN fee ELSE stored END AS fee_or_date FROM storage_fees;

-- valid
SELECT ADD_DAYS(stored, 7) AS free_until, fee * 1.19 AS with_tax, COALESCE(stored, '1900-01-01') AS since FROM storage_fees;
SELECT CASE WHEN paid = TRUE THEN 'paid' ELSE TO_VARCHAR(fee) END AS state FROM storage_fees WHERE DAYS_BETWEEN(picked_up, CURRENT_TIMESTAMP) > 30;
