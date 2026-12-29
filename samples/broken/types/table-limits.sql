-- HANA-LINT-423: tables and indexes over the limits of SAP HANA. HANA-LINT-424: names that are too long.
CREATE COLUMN TABLE kiosk_shelves (
  kiosk_id INTEGER PRIMARY KEY,
  shelf INTEGER PRIMARY KEY,
  height_cm INTEGER
);

ALTER TABLE kiosk_shelves ADD CONSTRAINT pk_kiosk_shelves PRIMARY KEY (kiosk_id, shelf);

CREATE LOCAL TEMPORARY TABLE #kiosk_visits (visit_id INTEGER UNIQUE, kiosk_id INTEGER);

CREATE ROW TABLE kiosk_days (
  kiosk_id INTEGER, year_nr INTEGER,
  h01 INTEGER, h02 INTEGER, h03 INTEGER, h04 INTEGER, h05 INTEGER, h06 INTEGER, h07 INTEGER, h08 INTEGER,
  h09 INTEGER, h10 INTEGER, h11 INTEGER, h12 INTEGER, h13 INTEGER, h14 INTEGER, h15 INTEGER
);

CREATE INDEX idx_kiosk_days ON kiosk_days (
  kiosk_id, year_nr, h01, h02, h03, h04, h05, h06, h07, h08, h09, h10, h11, h12, h13, h14, h15
);

ALTER TABLE kiosk_days ADD (
  number_of_parcels_that_were_put_into_the_shelves_of_the_kiosk_on_this_day_and_were_not_picked_up_by_anyone_before_the_end_of_the_day INTEGER,
  "Größe_der_Fächer_für_übergroße_Päckchen_Größe_der_Fächer_für_übergroße_Päckchen_Größe_der_Fächer_für_übergroße_Päckchen_" INTEGER
);
