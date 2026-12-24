-- HANA-LINT-422: foreign keys that do not fit the keys of the table they reference.
CREATE COLUMN TABLE parking_hubs (hub_id INTEGER PRIMARY KEY, code NVARCHAR(4) UNIQUE, city NVARCHAR(40));
CREATE COLUMN TABLE parking_bays (hub_id INTEGER, bay INTEGER, width_cm INTEGER, PRIMARY KEY (hub_id, bay));
CREATE COLUMN TABLE parking_notes (bay INTEGER, note NVARCHAR(200));

CREATE COLUMN TABLE parked_vans (
  van_id INTEGER PRIMARY KEY,
  home_city NVARCHAR(40) REFERENCES parking_hubs (city),   -- a column that is no key
  bay INTEGER REFERENCES parking_bays,                     -- one column for a key of two
  note_bay INTEGER REFERENCES parking_notes,               -- a table without a primary key
  hub_id INTEGER,
  FOREIGN KEY (hub_id, bay) REFERENCES parking_bays (bay)  -- two columns, one referenced
);

-- a part of the key, and a column that the table does not have
ALTER TABLE parked_vans ADD CONSTRAINT vans_bay FOREIGN KEY (bay) REFERENCES parking_bays (bay);
ALTER TABLE parked_vans ADD CONSTRAINT vans_hub FOREIGN KEY (hub_id) REFERENCES parking_hubs (hub_nr);
