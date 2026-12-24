-- HANA-LINT-412: inserts that do not fit the columns of their table; HANA-LINT-408: values that a column cannot hold.
CREATE COLUMN TABLE dock_visits (id INTEGER, gate NVARCHAR(3), arrived TIME);
CREATE COLUMN TABLE visit_notes (id BIGINT GENERATED ALWAYS AS IDENTITY, note NVARCHAR(200));

-- three columns: a value is missing, a value is left over
INSERT INTO dock_visits VALUES (1, 'A1');
INSERT INTO dock_visits VALUES (2, 'A2', CURRENT_TIME, 'late');

-- a column named twice, and a list with more names than values
INSERT INTO dock_visits (id, gate, id) VALUES (3, 'A3', 4);
UPSERT dock_visits (id, gate, arrived) VALUES (5, 'A5') WITH PRIMARY KEY;

-- a date for a TIME column, and four characters for NVARCHAR(3)
INSERT INTO dock_visits (id, arrived) VALUES (6, CURRENT_DATE);
INSERT INTO dock_visits (id, gate) VALUES (7, 'A-07');

-- the query returns two columns
INSERT INTO dock_visits SELECT id, note FROM visit_notes;

-- the database fills the identity column: one value is enough, three are too many
INSERT INTO visit_notes VALUES ('gate A1 is closed');
INSERT INTO visit_notes VALUES (1, 'gate A2 is closed', 'A2');
