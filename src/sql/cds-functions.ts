/**
 * The built-in SQL functions that views and calculated elements of CDS can call (docs/specs/grammars/cds.md §3.6). Their
 * cards are those of SQL. `cast` is a keyword of CDS with a card of its own; `bitat` and `to_tims` are in no SQL reference
 * and have none. Pure TypeScript, no VS Code dependency.
 */
import type { FunctionCard } from './keyword-reader';

/** `[XSC]` `[XSA]` `[HDI]` */
const EVERYWHERE = `
  avg count min max sum stddev var
  ascii char concat lcase left length locate lower lpad ltrim nchar replace right rpad rtrim strtobin substr_after
  substr_before substring trim ucase unicode upper
  abs acos asin atan atan2 bitand bitcount ceil cos cosh cot exp floor ln log mod power round sign sin sinh sqrt tan tanh
  uminus
  add_days add_months add_seconds add_years current_date current_time current_timestamp current_utcdate current_utctime
  current_utctimestamp dayname dayofmonth dayofyear days_between extract hour isoweek last_day localtoutc minute month
  monthname nano100_between next_day now quarter second seconds_between utctolocal week weekday year years_between
  bintohex bintostr hextobin to_alphanum to_bigint to_binary to_blob to_clob to_date to_dats to_decimal to_double
  to_fixedchar to_int to_integer to_nclob to_nvarchar to_real to_seconddate to_smalldecimal to_smallint to_time
  to_timestamp to_tinyint to_varchar
  coalesce current_schema current_user greatest ifnull least map nullif session_context session_user sysuuid`;

/** `[XSA]` `[HDI]` */
const ONLY_HDBCDS = `
  soundex bitnot bitor bitset bitunset bitxor rand add_months_last add_nano100 add_workdays workdays_between`;

/** The functions that are also written without parentheses. */
const WITHOUT_PARENTHESES = /^(?:current_\w+|session_user|sysuuid)$/;

export interface CdsFunction extends FunctionCard {
  readonly withoutParentheses: boolean;
}

const entries = (names: string, only?: 'hdbcds'): (readonly [string, CdsFunction])[] =>
  names
    .trim()
    .split(/\s+/)
    .map((name) => [name, { sqlFunction: name.toUpperCase(), withoutParentheses: WITHOUT_PARENTHESES.test(name), ...(only ? { only } : {}) }]);

/** By name in lower case. */
export const CDS_FUNCTIONS: ReadonlyMap<string, CdsFunction> = new Map([...entries(EVERYWHERE), ...entries(ONLY_HDBCDS, 'hdbcds')]);
