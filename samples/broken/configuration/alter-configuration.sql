-- Configuration changes for a load test, with mistakes the configuration rules report.

-- HANA-LINT-201: misspelled key (QuickFix: capture_thread_count)
ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')
  SET ('abstract_sql_plan', 'capture_thread_cont') = '4';

-- HANA-LINT-202: a numeric parameter set to text
ALTER SYSTEM ALTER CONFIGURATION ('global.ini', 'SYSTEM')
  SET ('abstract_sql_plan', 'max_size') = 'two gigabytes';

-- HANA-LINT-203: not a configuration layer
ALTER SYSTEM ALTER CONFIGURATION ('indexserver.ini', 'TENANT')
  SET ('sql', 'plan_cache_size') = '1073741824'
  WITH RECONFIGURE;

-- HANA-LINT-205 / HANA-LINT-206: host-only, system-managed daemon parameter
ALTER SYSTEM ALTER CONFIGURATION ('daemon.ini', 'SYSTEM')
  SET ('nameserver', 'instances') = '1';
