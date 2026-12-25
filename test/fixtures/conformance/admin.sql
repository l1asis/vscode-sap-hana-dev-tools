-- Conformance fixtures: security and system administration. Re-authored minimal snippets.
-- Format: docs/specs/diagnostics/conformance-harness.md

-- @case create user and role
CREATE USER report_user PASSWORD Initial1234 NO FORCE_FIRST_PASSWORD_CHANGE;
CREATE ROLE reporting;

-- @case grant and revoke privileges
GRANT SELECT, INSERT ON employees TO reporting;
GRANT SELECT ON SCHEMA sales_area TO reporting WITH GRANT OPTION;
GRANT reporting TO report_user;
REVOKE INSERT ON employees FROM reporting;

-- @case privilege lists with select in any position
GRANT INSERT, SELECT, UPDATE ON employees TO reporting;
REVOKE UPDATE, SELECT ON employees FROM reporting;

-- @case alter and drop user
ALTER USER report_user DEACTIVATE USER NOW;
DROP USER report_user CASCADE;

-- @case usergroup with connect restriction
CREATE USERGROUP analysts CONNECT RESTRICTION (lan_only IP ('10.20.0.0/16') APPLICATION ('reporting_app'));

-- @case usergroup with parameter set
CREATE USERGROUP auditors SET PARAMETER 'minimal_password_length' = '12' ENABLE PARAMETER SET 'password policy';

-- @case alter usergroup connect restrictions
ALTER USERGROUP analysts ADD CONNECT RESTRICTION (vpn_only IP ('10.30.0.0/16', '10.40.0.0/16'), batch_only APPLICATION ('batch_app'));
ALTER USERGROUP analysts DROP CONNECT RESTRICTION batch_only;
ALTER USERGROUP auditors DISABLE PARAMETER SET 'password policy';

-- @case alter system configuration with reconfigure
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'SYSTEM') SET ('sql', 'plan_cache_size') = '4000000' WITH RECONFIGURE;

-- @case alter system clear plan cache
ALTER SYSTEM CLEAR SQL PLAN CACHE;

-- @case set schema and session variable
SET SCHEMA sales_area;
SET 'APPLICATION' = 'reporting_app';

-- @case explain plan
EXPLAIN PLAN SET STATEMENT_NAME = 'emp_scan' FOR SELECT * FROM employees;

-- @case alter usergroup clauses
ALTER USERGROUP analysts ADD CONNECT RESTRICTION (kiosk_only APPLICATION DENY ('kiosk_app'), report_only APPLICATION ALLOW ('report_app'));
ALTER USERGROUP analysts ENABLE CONNECT RESTRICTION kiosk_only;
ALTER USERGROUP analysts DISABLE CLIENT CONNECT;
ALTER USERGROUP analysts ENABLE USER ADMIN;
ALTER USERGROUP auditors CLEAR PARAMETER 'minimal_password_length';

-- @case usergroup clauses on lines of their own
ALTER USERGROUP analysts
  DROP CONNECT RESTRICTION ALL;
ALTER USERGROUP analysts
  ALTER CONNECT RESTRICTION kiosk_only APPLICATION DENY ('kiosk_app');

-- @case explain plan for a plan cache entry and recompiled plan
EXPLAIN PLAN SET STATEMENT_NAME = 'cached_scan' FOR SQL PLAN CACHE ENTRY 4711 VARIANT 2;
EXPLAIN RECOMPILED PLAN FOR SELECT emp_id FROM employees;

-- @case tenant role groups
CREATE ROLEGROUP shared_reads FOR GRANTS TO TENANT USERS;
CREATE ROLE shared_reader SET ROLEGROUP shared_reads;
GRANT shared_reader TO tenant_user_a USING GROUP;

-- @case workload class mapped to a tenant
CREATE WORKLOAD CLASS "tenant_small" SET 'TOTAL STATEMENT THREAD LIMIT' = '4';
CREATE WORKLOAD MAPPING "tenant_small_map" WORKLOAD CLASS "tenant_small" SET 'TENANT NAME' = 'tenant_a';

-- @case import and export options with a credential
IMPORT FROM CSV FILE '/stage/orders.csv' INTO sales.orders WITH CREDENTIAL 'LakeFiles' THREADS 8 ERROR LOG '/stage/orders.err';
EXPORT INTO PARQUET FILE '/stage/out/' FROM sales.orders WITH CREDENTIAL 'LakeFiles' SUCCESS FILE '_DONE';
EXPORT sales."*" AS CSV INTO '/stage/schema' WITH REPLACE THREADS 4;

-- @case user authentication and identity options
CREATE USER sso_user WITH IDENTITY ANY FOR SAML PROVIDER corp_idp;
ALTER USER sso_user DISABLE PASSWORD;
ALTER USER sso_user FORCE PASSWORD CHANGE;
ALTER USER sso_user RESET CONNECT ATTEMPTS;

-- @case PSE purpose objects and audit policy modes
ALTER PSE web_trust ADD CERTIFICATE corp_root;
ALTER PSE web_trust DROP PROVIDER corp_idp;
ALTER AUDIT POLICY login_watch ENABLE;
ALTER AUDIT POLICY login_watch SET RETENTION 30;

-- @case result caches of views and functions
ALTER VIEW sales.v_daily ADD STATIC CACHE RETENTION 15;
ALTER FUNCTION sales.f_rates DROP CACHE;
ALTER SYSTEM REMOVE STATIC RESULT CACHE ENTRY 'c1';

-- @case table replicas
ALTER TABLE sales.orders ADD ASYNCHRONOUS REPLICA AT 'node2:30040';
ALTER TABLE sales.orders DISABLE ASYNCHRONOUS REPLICA;

-- @case alter system statements past their head words
ALTER SYSTEM CANCEL SESSION '4711';
ALTER SYSTEM ADD STATEMENT HINT (NO_CS_JOIN) FOR STATEMENT HASH 'a1b2';
ALTER SYSTEM RECLAIM VERSION SPACE;
ALTER SYSTEM PERSISTENCE ENCRYPTION CREATE NEW ROOT KEY WITHOUT ACTIVATE;

-- @case privileges and audit actions on a new line
GRANT
CREATE SCHEMA TO report_user;
REVOKE
DELETE ON sales.orders FROM report_user;
CREATE AUDIT POLICY ddl_watch AUDITING ALL
CREATE TABLE ON SCHEMA sales
LEVEL INFO;
GRANT SELECT ON sales.orders TO report_user
WITH GRANT OPTION;

-- @case ALTER clauses that start with a DDL verb on a new line
ALTER PSE web_trust
DROP CERTIFICATE corp_root;
ALTER REMOTE SOURCE erp_src
DROP CREDENTIAL TYPE 'PASSWORD';
ALTER TABLE assignments
RENAME CONSTRAINT share_chk TO share_range;
ALTER FUNCTION sales.f_rates DROP CACHE;
ALTER SYSTEM RECLAIM VERSION SPACE;

-- @case grants on schemas, remote sources and objects
GRANT CREATE ANY ON SCHEMA sales_area TO sales_admin;
GRANT LINKED DATABASE ON REMOTE SOURCE src_orders TO report_user;
GRANT SELECT ON sales.orders TO report_user;

-- @case grants on user groups, PSEs, providers and structured privileges
GRANT OPERATOR ON USERGROUP grp_analysts TO team_lead WITH GRANT OPTION;
REVOKE OPERATOR ON USERGROUP grp_analysts FROM team_lead;
GRANT USAGE ON PSE pse_trust TO app_user;
GRANT USAGE ON JWT PROVIDER idp_jwt TO app_user;
GRANT STRUCTURED PRIVILEGE sp_region TO app_user;

-- @case identity providers: comparison of user names with or without upper and lower case
CREATE SAML PROVIDER staff_idp WITH SUBJECT 'CN=login' ISSUER 'CN=root' CASE SENSITIVE IDENTITY;
ALTER JWT PROVIDER portal_idp SET CASE INSENSITIVE IDENTITY;
SELECT CASE WHEN qty > 0 THEN 'in' ELSE 'out' END FROM stock;

-- @case EXPORT: conditions on the rows of a table and on the exported objects
EXPORT shop.orders WHERE amount > 10 AND region = 'EU', shop.items WHERE qty < 3 AS PARQUET INTO '/export/shop' WITH REPLACE THREADS 4;
EXPORT ALL HAVING schema_name = 'SHOP' AND object_name LIKE 'ORD%' AS CSV INTO '/export/shop';

-- @case RECOVER DATABASE: point in time, log position and backup locations
RECOVER DATABASE FOR shop UNTIL TIMESTAMP '2026-03-01 08:30:00' CLEAR LOG USING CATALOG PATH ('/backup/catalog') USING DATA PATH ('/backup/data') CHECK ACCESS ALL;
RECOVER DATABASE UNTIL LOG POSITION 5120 AT VOLUME 3;
RECOVER DATABASE FOR shop UNTIL TIMESTAMP '2026-03-01 08:30:00' USING SOURCE 'shop_old@H02' USING CATALOG BACKINT;

-- @case statement hints: placeholders for literals
ALTER SYSTEM ADD STATEMENT HINT (NO_USE_OLAP_PLAN) FOR SELECT qty FROM stock WHERE region = $$?$$ AND id IN ($$LIST$$) AND qty > 5;

-- @case EXPORT with a set operation of parenthesized queries in its condition
EXPORT "LOGISTICS"."parcels" WHERE parcel_id IN ((SELECT parcel_id FROM returned_parcels) UNION ALL (SELECT parcel_id FROM lost_parcels)) AS CSV INTO '/tmp/parcels' WITH REPLACE;

-- @case names of users, schemas and databases next to administration keywords
CREATE SCHEMA archive OWNED BY system;
CREATE OR REPLACE SCHEMA SYNONYM archive_syn FOR archive;
CONNECT report_user PASSWORD Initial1234;
ALTER SYSTEM START KERNEL PROFILER USER report_user SAMPLING INTERVAL 5;
ALTER SYSTEM ALTER TABLE PLACEMENT (SCHEMA_NAME => 'ARCHIVE') UNSET (LOCATION);
BACKUP DATA FOR shop USING FILE ('nightly');
CREATE AUDIT POLICY key_watch AUDITING ALL DROP PSE LEVEL INFO TRAIL TYPE TABLE RETENTION 90;
