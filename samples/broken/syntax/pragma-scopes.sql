-- HANA-SYN-005: pragma scopes where SQLScript does not allow them.

-- In a parameter list: a parameter takes single pragmas only.
CREATE PROCEDURE load_orders (
  @pushscope(@AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY'))
  IN iv_region NVARCHAR(10),
  OUT ev_count INTEGER
)
  SQL SECURITY INVOKER
AS
BEGIN
  SELECT COUNT(*) INTO ev_count DEFAULT 0 FROM orders WHERE region = :iv_region;
END;

-- Between AS and BEGIN: the declaration section takes single pragmas only.
CREATE PROCEDURE count_orders (OUT ev_count INTEGER)
  SQL SECURITY INVOKER
AS
  @popscope()
  lv_limit INTEGER = 100;
BEGIN
  SELECT COUNT(*) INTO ev_count DEFAULT 0 FROM orders WHERE amount < :lv_limit;
END;

-- After a single pragma: the scope must come first.
DO BEGIN
  @AnalyzerSuppress('SAP.UNNECESSARY_VARIABLE.CONSISTENCY')
  @pushscope(@AnalyzerSuppress('SAP.UNUSED_VARIABLE_VALUE.CONSISTENCY'))
  DECLARE lv_total INTEGER = 0;
  @popscope()
  SELECT :lv_total AS total FROM DUMMY;
END;
