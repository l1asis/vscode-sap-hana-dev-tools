-- HANA-LINT-429: comparisons of types that SAP HANA does not compare.
CREATE COLUMN TABLE gate_times (gate INTEGER, opens TIME, last_scan TIMESTAMP, is_open BOOLEAN, notes NCLOB);

-- a date has no number, and the quotes of the second date are missing
SELECT gate FROM gate_times WHERE last_scan >= 20260131;
SELECT gate FROM gate_times WHERE last_scan BETWEEN '2026-01-01' AND 2026-01-31;
-- a BOOLEAN compares with TRUE, not with 1
SELECT gate FROM gate_times WHERE is_open = 1;
-- a time of day and a point in time
SELECT gate FROM gate_times WHERE opens < last_scan;
-- a LOB column compares with nothing
SELECT gate FROM gate_times WHERE notes = 'closed';

-- valid
SELECT gate FROM gate_times WHERE last_scan >= '2026-01-31' AND is_open = TRUE AND opens < TO_TIME(last_scan) AND notes LIKE 'clo%';
