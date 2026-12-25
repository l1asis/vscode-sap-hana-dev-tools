-- HANA-SYN-025: empty SELECT list.
SELECT FROM orders;

-- HANA-SYN-025: a join cardinality without JOIN.
SELECT o.id, c.name FROM orders o LEFT OUTER MANY TO ONE carriers c ON o.carrier_id = c.id;

-- HANA-SYN-025: a join without its table.
SELECT o.id FROM orders o INNER JOIN WHERE o.id > 100;

-- HANA-SYN-025: a comma without the next table.
SELECT o.id FROM orders o, WHERE o.id > 100;
