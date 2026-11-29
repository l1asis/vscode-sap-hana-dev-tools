-- User group DDL and EXPLAIN PLAN with one mistake per statement.
-- Apply the QuickFix (Ctrl+.) where one is offered.

-- Missing ',' between two connect restrictions
CREATE USERGROUP app_analysts CONNECT RESTRICTION (lan_only IP ('10.20.0.0/16') vpn_only IP ('10.30.0.0/16'));

-- Misspelled clause keywords
CREATE USERGROUP app_auditors SET PARAMETR 'minimal_password_length' = '12';
EXPLAIN PLAN SET STATEMENT_NAME = 'app_scan' FRO SELECT order_id FROM app_orders;

-- A token that starts no user group clause
ALTER USERGROUP app_auditors ENABLE PARAMETER SET 'password policy' promptly;
