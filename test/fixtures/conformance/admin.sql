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
