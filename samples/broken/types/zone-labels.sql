-- HANA-LINT-427: NULL written to a NOT NULL column and to a column of the primary key.
CREATE COLUMN TABLE zone_labels (
  id INTEGER,
  zone NVARCHAR(2) NOT NULL,
  note NVARCHAR(50),
  PRIMARY KEY (id)
);

INSERT INTO zone_labels VALUES (1, NULL, 'fragile');
UPSERT zone_labels (id, zone) VALUES (NULL, 'N') WITH PRIMARY KEY;
UPDATE zone_labels SET zone = NULL, note = NULL WHERE id = 1;
