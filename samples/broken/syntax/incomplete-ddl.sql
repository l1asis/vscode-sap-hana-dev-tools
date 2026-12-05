-- HANA-SYN-025: data definition statements without a name, a required keyword, a list, a size or a value.
-- HANA-SYN-021: a misspelled column data type.

-- A table without its name, and one without columns.
CREATE COLUMN TABLE (carrier_id INTEGER, carrier_name NVARCHAR(40));
CREATE COLUMN TABLE carriers_empty ();

-- Column definitions: a misspelled type, an empty length, PRIMARY without KEY, NOT without NULL, DEFAULT without a value.
CREATE COLUMN TABLE carriers_typo (carrier_id INTEGR, carrier_name NVARCHAR(40));
CREATE COLUMN TABLE carriers_size (carrier_id INTEGER, carrier_name NVARCHAR());
CREATE COLUMN TABLE carriers_key (carrier_id INTEGER PRIMARY, carrier_name NVARCHAR(40));
CREATE COLUMN TABLE carriers_null (carrier_id INTEGER NOT, carrier_name NVARCHAR(40));
CREATE COLUMN TABLE carriers_default (carrier_id INTEGER, carrier_name NVARCHAR(40) DEFAULT);

-- A foreign key without REFERENCES.
CREATE COLUMN TABLE shipments (
  ship_id INTEGER,
  carrier_id INTEGER,
  FOREIGN KEY (carrier_id) carriers (carrier_id)
);

-- Added columns without parentheses, and an empty list.
ALTER TABLE carriers ADD phone NVARCHAR(20);
ALTER TABLE carriers ADD ();

-- A view without AS, and one without its query.
CREATE VIEW v_carriers SELECT carrier_id, carrier_name FROM carriers;
CREATE VIEW v_no_query AS;

-- An index without ON, and one without its column list.
CREATE INDEX idx_carrier_name carriers (carrier_name);
CREATE INDEX idx_carrier_id ON carriers;

-- A grant without TO, and a drop without the object name.
GRANT SELECT ON carriers report_user;
DROP TABLE;
