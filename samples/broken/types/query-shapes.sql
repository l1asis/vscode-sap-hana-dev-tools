-- HANA-LINT-420: queries that SAP HANA rejects by their shape.
-- the alias of STATIONS is ST; the condition on a total belongs in HAVING; the query returns two columns
SELECT p.station, s.city
  FROM parcels AS p
  INNER JOIN stations AS st ON st.id = p.station
  WHERE COUNT(*) > 10
  GROUP BY p.station, st.city
  ORDER BY 3;

-- nested aggregate functions
SELECT MAX(SUM(weight_g)) FROM parcels;

-- a qualifier that no query of the statement has
WITH heavy AS (SELECT station, weight_g FROM parcels WHERE weight_g > 20000)
SELECT heavvy.station FROM heavy;

-- different numbers of columns
SELECT station, weight_g FROM parcels
UNION ALL
SELECT station FROM returns;

CREATE VIEW parcel_totals (station, total_g, average_g) AS
  SELECT station, SUM(weight_g) FROM parcels GROUP BY station;
