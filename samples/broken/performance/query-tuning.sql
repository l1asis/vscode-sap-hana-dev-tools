-- SQL tuning patterns of the Performance Guide (performance-rules.md §3).

-- HANA-PERF-014: no COLUMN / ROW keyword.
CREATE TABLE fleet_trips (trip_id INTEGER, truck_id INTEGER, km DECIMAL(9, 1), started_at TIMESTAMP);

-- HANA-PERF-008: NOT IN with a subquery.
SELECT t.trip_id FROM fleet_trips t
 WHERE t.truck_id NOT IN (SELECT r.truck_id FROM retired_trucks r);

-- HANA-PERF-009: EXISTS joined to another predicate by OR.
SELECT t.trip_id FROM fleet_trips t
 WHERE t.km > 500
    OR EXISTS (SELECT 1 FROM toll_events e WHERE e.trip_id = t.trip_id);

-- HANA-PERF-010: UNION where UNION ALL may do.
SELECT truck_id FROM fleet_trips
UNION
SELECT truck_id FROM service_visits;

-- HANA-PERF-011: range predicates in an outer join.
SELECT b.band_name, COUNT(t.trip_id) FROM distance_bands b
  LEFT OUTER JOIN fleet_trips t ON t.km >= b.min_km AND t.km < b.max_km
 GROUP BY b.band_name;

-- HANA-PERF-012: calculated join predicate.
SELECT t.trip_id, d.shift_name FROM fleet_trips t
  JOIN driver_shifts d ON HOUR(t.started_at) = d.start_hour;

-- HANA-PERF-013: conversion on the column side.
SELECT trip_id FROM fleet_trips WHERE TO_NVARCHAR(started_at, 'YYYY') = '2026';

-- HANA-PERF-023: no condition relates the FROM items or the joined sides.
SELECT t.trip_id, d.depot_name FROM fleet_trips t, depots d WHERE t.km > 500;
SELECT t.trip_id, s.shift_name FROM fleet_trips t INNER JOIN driver_shifts s ON t.km > 0;
