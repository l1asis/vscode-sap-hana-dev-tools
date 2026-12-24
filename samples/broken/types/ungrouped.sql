-- HANA-LINT-419: columns that are neither grouped nor inside an aggregate function.
SELECT p.station, p.weight_g, COUNT(*) AS parcels
  FROM parcels AS p
  GROUP BY p.station
  HAVING COUNT(*) > 10 AND p.shelf = 'A'
  ORDER BY parcels DESC;

SELECT station, UPPER(station) AS label, MAX(weight_g) AS heaviest
  FROM parcels
  GROUP BY UPPER(station);

-- without GROUP BY the query returns one row
SELECT station, SUM(weight_g) AS total_g FROM parcels;
