-- a copy of an artifact, and a table that only this script creates
CREATE COLUMN TABLE "shop::Regions" (CODE NVARCHAR(4) PRIMARY KEY, LABEL NVARCHAR(40));
CREATE COLUMN TABLE IMPORT_BUFFER (LINE INTEGER, PAYLOAD NCLOB);
