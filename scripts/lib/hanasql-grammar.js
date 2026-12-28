'use strict';
/**
 * The `source.hanasql` TextMate grammar. Every keyword / function alternation comes from the SQL catalog
 * (docs/specs/catalogs/, spec: docs/specs/SPEC_RULES.md §2.C); phrases, literals and punctuation are written here.
 * Built by scripts/build-grammars.js; never hand-edit syntaxes/hanasql.tmLanguage.json.
 */
const lib = require('./sql-catalog');

/**
 * Regex alternation of `words`. A word that extends another word comes first (`PROFILER` before `PROFILE`), so
 * the alternation is also correct where it is not followed by `\b`; otherwise alphabetical.
 */
function alternation(words) {
  if (words.length === 0) throw new lib.CatalogError('empty word alternation');
  const key = (w) => w + '\uffff';
  return [...new Set(words)].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0)).join('|');
}

/** `(?i)\b(?:<words>)\b`, optionally only before `(` (function call context). */
function wordMatch(words, { call = false } = {}) {
  return `(?i)\\b(?:${alternation(words)})\\b${call ? '(?=\\s*\\()' : ''}`;
}

/**
 * Leading word boundary that also holds right after a key-value string escape (`\n`, `\t`, `\r`). XS Classic
 * `.hdbview` / `.hdbsequence` embed SQL in `"..."` strings, where `SELECT \"A\"\nFROM T` must still highlight `FROM`:
 * a plain `\b` fails there because `n` and `F` are both word characters. Outside strings a backslash is never valid
 * SQL, so the extra alternative changes nothing for `.sql` files.
 */
const WORD_START = '(?:\\b|(?<=\\\\[nrt]))';

/** Rewrites every leading `(?i)\b` of `match` / `begin` into WORD_START (see above), in place. */
function allowAfterKvEscape(node) {
  if (Array.isArray(node)) node.forEach(allowAfterKvEscape);
  else if (node && typeof node === 'object') {
    for (const key of ['match', 'begin']) {
      if (typeof node[key] === 'string') node[key] = node[key].replace(/^\(\?i\)\\b/, `(?i)${WORD_START}`);
    }
    Object.values(node).forEach(allowAfterKvEscape);
  }
  return node;
}

/** An unquoted or quoted name inside a clause phrase, and the same optionally qualified by a schema. */
const NAME = String.raw`(?:"[^"]*"|[A-Za-z_#$][\w#$]*)`;
const QNAME = String.raw`${NAME}(?:\s*\.\s*${NAME})?`;

/**
 * Object references (spec: sql-sqlscript.md §3.4.4): a part of an object name, unquoted or quoted, and the whole name
 * with its schema and `::` parts (`s.t`, `"S"."app::t"`, `app.pkg::t`). `OBJECT_END` keeps a match from stopping
 * inside a name, before the `:` of a library member (`lib:proc`, `lib: proc`) or before a further `.` part.
 */
const OBJECT_PART = String.raw`(?:"(?:[^"]|"")+"|[A-Za-z_#$][\w#$]*)`;
const OBJECT_NAME = String.raw`${OBJECT_PART}(?:\.${OBJECT_PART})*(?:::${OBJECT_PART})?`;
const OBJECT_END = String.raw`(?![\w#$":.]|\s+:\s*["A-Za-z_])`;
/** Scopes of a referenced relation or table type, and of a called procedure or table function. */
const RELATION_SCOPE = 'entity.name.type.object.hanasql';
const ROUTINE_SCOPE = 'entity.name.function.object.hanasql';
/** Roles whose words the grammar scopes everywhere: such a word is never taken as an unquoted object name. */
const KEYWORD_ROLES = ['reserved', 'control-flow', 'dml', 'ddl', 'preposition', 'word-operator', 'literal', 'system-value', 'type', 'system-variable', 'sqlscript-keyword'];
/** Clauses that end a `FROM` list. */
const FROM_LIST_END = ['WHERE', 'GROUP', 'HAVING', 'ORDER', 'UNION', 'EXCEPT', 'INTERSECT', 'MINUS', 'LIMIT', 'OFFSET', 'FOR', 'WITH', 'INTO', 'WHEN', 'THEN', 'SET', 'VALUES', 'SELECT', 'DO'];

/**
 * Clause phrases: non-reserved words that are keywords only next to a fixed neighbour (spec: sql-sqlscript.md §3.4).
 * A bare `range`, `data`, `first` or `matched` stays an identifier. Each entry is one `(?i)` regex; the whole match
 * gets the `clause-word` scope unless the entry gives `captures`. A capture is `clause`, `role:<id>` (the scope of a
 * catalog lexical role, so a neighbour such as `UNIQUE` keeps its own scope) or a literal scope. `NOT_AN_OPERAND` is
 * filled in from the catalog.
 */
const CLAUSE_PHRASES = [
  // partitioning `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: PARTITION BY RANGE (a), SUBPARTITION BY HASH (b), ALTER PARTITION RANGE (c)
  String.raw`\b(?:SUB)?PARTITION\s+BY\s+(?:RANGE|HASH|ROUNDROBIN)\b`,
  String.raw`\b(?:RANGE|HASH|ROUNDROBIN)\b(?=\s*\()`,
  // dynamic range partitions (§4.12): PARTITION OTHERS DYNAMIC THRESHOLD 2, OTHERS NO DYNAMIC, ALTER PARTITION 4 NO DYNAMIC,
  // DYNAMIC DECREASING INTERVAL 2; before the `NO <option>` phrase, which would take `NO` alone
  String.raw`\b(?:OTHERS\s+(?:NO\s+)?DYNAMIC|NO\s+DYNAMIC|DYNAMIC(?=\s+(?:BIDIRECTIONAL|DECREASING|INCREASING|THRESHOLD|INTERVAL|DISTANCE)\b))(?:\s+(?:BIDIRECTIONAL|DECREASING|INCREASING))?(?:\s+(?:THRESHOLD|INTERVAL|DISTANCE))?\b`,
  // column attributes and table options (§4.12): FUZZY SEARCH INDEX ON, AUDIT READ, DEFAULT LOADABLE, NUMA NODE (...) IMMEDIATE
  String.raw`\bFUZZY\s+SEARCH\s+(?:INDEX|MODE)\b`,
  String.raw`\bSEARCH\s+MODE\b`,
  // sorted table variables and table parameters `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: DECLARE lt TABLE (id INT) SEARCH KEY (id)
  String.raw`\bSEARCH\s+KEY\b`,
  String.raw`\bAUDIT\s+(?:READ|NONE)\b`,
  String.raw`\bDEFAULT\s+LOADABLE\b`,
  String.raw`\b(?:MEMORY\s+THRESHOLD|CLIENTSIDE\s+ENCRYPTION|NUMA\s+NODE)\b`,
  // PERSISTENT MEMORY { ON | OFF | DEFAULT } [ IMMEDIATE | DEFERRED ] [ CASCADE ]
  String.raw`\bPERSISTENT\s+MEMORY(?:\s+(?:ON|OFF|DEFAULT)(?:\s+(?:IMMEDIATE|DEFERRED))?)?\b`,
  String.raw`\b(?:(?:ENABLE|DISABLE|WITH)\s+)?SCHEMA\s+FLEXIBILITY\b`,
  // a threshold value: DYNAMIC THRESHOLD 2, MEMORY THRESHOLD 1000, KMEANS ... THRESHOLD 0.01 (an identifier is never
  // followed by a number)
  String.raw`\bTHRESHOLD\b(?=\s+-?\.?\d)`,
  // fulltext options of TEXT / BINTEXT / SHORTTEXT columns and fulltext indexes `[XSC]` `[XSA]`: SEARCH ONLY OFF,
  // ASYNC FLUSH QUEUE EVERY 5 MINUTES OR AFTER 10 DOCUMENTS, TOKEN SEPARATORS '.', CONFIGURATION 'x'
  String.raw`\b(?:SEARCH\s+ONLY|TEXT\s+ANALYSIS)\b(?=\s+(?:ON|OFF)\b)`,
  String.raw`\bFAST\s+PREPROCESS\b`,
  String.raw`\b(?:ASYNC|ASYNCHRONOUS)\s+FLUSH(?:\s+QUEUE)?\b`,
  { match: String.raw`\b(EVERY)\s+(\d+)\s+(MINUTES)\b`, captures: { 1: 'clause', 2: 'constant.numeric.hanasql', 3: 'clause' } },
  { match: String.raw`\b(AFTER)\s+(\d+)\s+(DOCUMENTS)\b`, captures: { 1: 'clause', 2: 'constant.numeric.hanasql', 3: 'clause' } },
  String.raw`\b(?:LANGUAGE\s+DETECTION|MIME\s+TYPE|PHRASE\s+INDEX\s+RATIO|TOKEN\s+SEPARATORS)\b`,
  String.raw`\bDETECTION\b(?=\s*\()`,
  String.raw`\bCONFIGURATION\b(?=\s*')`,
  // fuzzy search option of SCORE() / CONTAINS(): EXACT SEARCH MODE 'text' PHRASE CHECK FACTOR 0.9
  String.raw`\bPHRASE\s+CHECK\s+FACTOR\b`,
  // ... FUZZY MINIMAL SCORE 0.8 MINIMAL TOKEN SCORE 0.8
  String.raw`\bMINIMAL\s+(?:TOKEN\s+)?SCORE\b`,
  // text mining options of a fulltext index [XSC] [XSA] (§4.15): TEXT MINING ON, TEXT MINING CONFIGURATION [OVERLAY] '...'
  String.raw`\bTEXT\s+MINING(?:\s+CONFIGURATION(?:\s+OVERLAY)?)?\b(?=\s+(?:ON|OFF)\b|\s*')`,
  // CONTAINS() search types and SCORE() / GROUP_SCORE() scoring types (§4.15): FUZZY(0.8, 'textSearch=compare'),
  // CONTAINS(c, 'x', LINGUISTIC), EXACT SEARCH MODE 'text', WEIGHT(0.5, 1.0), FULLTEXT(ON), and the option of
  // DROP STATISTICS ON t (a, b) EXACT; a column named `exact` or `fuzzy` in a select list (`exact, fuzzy`) stays an
  // identifier
  String.raw`\b(?:EXACT|FUZZY|LINGUISTIC)\b(?=\s*[();]|\s+(?:ABBREVIATION|MINIMAL|COMPOSE|DECOMPOSE|COMPOUND|NON|EXCESS|SEARCH|TOKEN|MIME|ERROR|SUBSTRING|LENGTH|MAX|SIMILARITY|SPELL)\b)`,
  String.raw`\bWEIGHT\b(?=\s*\()`,
  // text mining functions [XSC] [XSA] (§4.15): TM_GET_RELATED_TERMS (TERM 'x' SEARCH c FROM t WITH TERM TYPE 'noun'
  // RETURN PRINCIPAL COMPONENTS 2 TOP 5), SEARCH NEAREST NEIGHBORS 9 c FROM t, DOCUMENT IN FULLTEXT INDEX WHERE ...;
  // `SELECT search FROM t` keeps the column
  String.raw`\b(?:TERM|DOCUMENT)\b(?=\s*'|\s+IN\s+FULLTEXT\b)`,
  String.raw`\bSEARCH(?:\s+NEAREST\s+NEIGHBORS)?\b(?=\s+(?:DEFAULT\b|\d|"[^"]*"\s+FROM\b|[A-Za-z_][\w#$]*\s+FROM\b))`,
  String.raw`\bWITH\s+TERM\s+TYPE\b`,
  String.raw`\bPRINCIPAL\s+COMPONENTS\b`,
  String.raw`\bFULLTEXT\b(?=\s*\(\s*(?:ON|OFF|AUTOMATIC)\s*\))`,
  // index types (§4.12): UNIQUE BTREE, PRIMARY KEY INVERTED HASH, ALTER INDEX i INVERTED VALUE, CREATE CPBTREE INDEX,
  // PRIMARY KEY CPBTREE (a, b)
  { match: String.raw`\b(UNIQUE|KEY)\s+((?:CP)?BTREE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  String.raw`\b(?:CP)?BTREE\b(?=\s+INDEX\b|\s*\()`,
  // ALTER INDEX i UNIQUE INVERTED VALUE ONLINE
  String.raw`\bINVERTED\s+(?:HASH|VALUE|INDIVIDUAL)(?:\s+ONLINE)?\b`,
  // referential constraints (§4.12): REFERENCES p (a) NOT ENFORCED NOT VALIDATED INITIALLY DEFERRED, ALTER CONSTRAINT fk ENFORCED;
  // a bare `validated` or `deferred` column stays an identifier
  String.raw`\bNOT\s+(?:ENFORCED|VALIDATED)\b`,
  String.raw`\bENFORCED\b(?=\s+(?:NOT\s+VALIDATED|VALIDATED|INITIALLY)\b)`,
  String.raw`\bINITIALLY\s+(?:IMMEDIATE|DEFERRED)\b`,
  { match: String.raw`\b(CONSTRAINT)\s+[A-Za-z_][\w#$]*\s+(ENFORCED|VALIDATED)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // after a closing parenthesis: REFERENCES p (a) ENFORCED, NUMA NODE ('1') IMMEDIATE
  { match: String.raw`(?<=\))\s*\b(ENFORCED|VALIDATED|IMMEDIATE|DEFERRED)\b`, captures: { 1: 'clause' } },
  // window frames: ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW, RANGE 2 PRECEDING
  String.raw`\b(?:ROWS|RANGE)\b(?=\s+(?:BETWEEN|UNBOUNDED|CURRENT|\d))`,
  String.raw`\bUNBOUNDED\s+(?:PRECEDING|FOLLOWING)\b`,
  { match: String.raw`\b(\d+)\s+(PRECEDING|FOLLOWING)\b`, captures: { 1: 'constant.numeric.hanasql', 2: 'clause' } },
  String.raw`\bCURRENT\s+ROW\b`,
  // ORDER BY ... NULLS FIRST, FIRST_VALUE(x IGNORE NULLS)
  String.raw`\bNULLS\s+(?:FIRST|LAST)\b`,
  String.raw`\b(?:IGNORE|RESPECT)\s+NULLS\b`,
  // hints: WITH HINT (...), ALTER SYSTEM ADD STATEMENT HINT (...) FOR STATEMENT HASH '...'
  String.raw`\b(?:WITH|STATEMENT)\s+HINT\b`,
  String.raw`\bHINT\b(?=\s*\()`,
  String.raw`\bSTATEMENT\s+HASH\b`,
  String.raw`\bSTATEMENT\b(?=\s+HINT\b)`,
  // MERGE INTO ... WHEN [NOT] MATCHED
  String.raw`\bWHEN\s+(?:NOT\s+)?MATCHED\b`,
  // triggers: AFTER UPDATE OF c ON t, INSTEAD OF DELETE, FOR EACH ROW, REFERENCING NEW ROW AS n
  String.raw`\b(?:BEFORE|AFTER)\s+(?:INSERT|UPDATE|DELETE)\b`,
  // LOCATE_REGEXPR(AFTER 'x' IN s): before the pattern, a string or a variable; a column named `after` stays an identifier
  String.raw`\bAFTER\b(?=\s*(?:'|:[A-Za-z_]))`,
  String.raw`\bINSTEAD\s+OF\b`,
  String.raw`\bFOR\s+EACH\s+(?:ROW|STATEMENT)\b`,
  String.raw`\bREFERENCING\s+(?:NEW|OLD)\s+(?:ROW|TABLE)\b`,
  // dynamic SQL and ALTER ... IMMEDIATE
  String.raw`\bEXEC(?:UTE)?\s+IMMEDIATE\b`,
  String.raw`\bIMMEDIATE\b(?=\s*;)`,
  // transactions and routine characteristics: READ ONLY, READ COMMITTED, READS SQL DATA, HEADER ONLY, WITH DDL ONLY
  String.raw`\bISOLATION\s+LEVEL\b`,
  String.raw`\bREAD\s+(?:ONLY|WRITE|COMMITTED|UNCOMMITTED)\b`,
  String.raw`\b(?:READS|MODIFIES)\s+SQL\s+DATA\b`,
  String.raw`\b(?:HEADER|DDL)\s+ONLY\b`,
  // CREATE TABLE ... AS (...) WITH [NO] DATA, IMPORT DATA; never the CTE `WITH data AS (...)` / `WITH data (a) AS`
  String.raw`\bWITH\s+(?:NO\s+)?DATA\b(?!\s*\(|\s+AS\b)`,
  // cursors `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`: DECLARE CURSOR c WITH HOLD | WITHOUT HOLD FOR ...; never the CTE `WITH hold AS (...)`
  String.raw`\bWITH(?:OUT)?\s+HOLD\b(?!\s*\(|\s+AS\b)`,
  // IMPORT DATA INTO STATISTICS s FROM '...' (INTO keeps its own scope)
  { match: String.raw`\b((?:IMPORT|EXPORT)\s+DATA)\b(?:\s+(INTO)\s+(STATISTICS)\b)?`, captures: { 1: 'clause', 2: 'role:dml', 3: 'clause' } },
  String.raw`\b(?:VALID\s+)?FOR\s+DATA\s+DEPENDENCY\b`,
  // temporary tables: ON COMMIT DELETE ROWS / PRESERVE ROWS
  String.raw`\b(?:DELETE|PRESERVE)\s+ROWS\b`,
  // structured filters [HDI] [CLOUD]: STRUCTURED FILTER f FOR SELECT ON v CONDITION PROVIDER p
  String.raw`\bCONDITION\s+PROVIDER\b`,
  // anonymization views (§4.14): WITH ANONYMIZATION (ALGORITHM 'K-ANONYMITY' ...), REFRESH VIEW v ANONYMIZATION; a
  // column named `algorithm` or `anonymization` elsewhere stays an identifier
  String.raw`\bWITH\s+ANONYMIZATION\b`,
  String.raw`\bALGORITHM\b(?=\s*')`,
  String.raw`\bANONYMIZATION\b(?=\s*(?:;|$))`,
  // remote sources, virtual tables and subscriptions (§4.16): CREATE REMOTE SOURCE s ADAPTER "hanaodbc" AT LOCATION AGENT a
  // CONFIGURATION '...' WITH CREDENTIAL TYPE 'PASSWORD' USING '...'; CREATE VIRTUAL TABLE v PROPERTY 'k' = 'v' AT s.'path'
  // AS DELTA; ... WITH REMOTE; CREATE REMOTE SUBSCRIPTION r ON v WITH SCHEMA CHANGES TARGET TABLE t
  String.raw`\bADAPTER\b(?=\s+(?:"|'|[A-Za-z_]))`,
  // ... CREATE REMOTE SOURCE s ADAPTER at the end of its line, the adapter name on the next
  String.raw`(?<=[\w"]\s)ADAPTER\b(?=\s*$)`,
  String.raw`\b(?:WITH\s+)?CREDENTIAL\s+TYPE\b`,
  String.raw`\bLOCATION\s+(?:DPSERVER|AGENT(?:\s+GROUP)?)\b`,
  String.raw`\bREMOTE\s+(?:SOURCE|SUBSCRIPTION|PROPERTY)\b`,
  String.raw`\bWITH\s+REMOTE\b`,
  // hint pushdown: WITH HINT (USE_OLAP_PLAN REMOTE, ...); right after a hint name, so `SELECT a, remote, b` keeps the column
  String.raw`(?<=\w\s)REMOTE\b(?=\s*[,)])`,
  String.raw`\bPROPERTY\b(?=\s*')`,
  String.raw`(?<=\bAS\s)(?:CSV|PARQUET|DELTA|ICEBERG)\b`,
  String.raw`\bWITH\s+SCHEMA\s+CHANGES\b`,
  String.raw`\bTARGET\s+(?:TABLE|TASK)\b`,
  // role groups and workload classes per tenant [CLOUD] (§4.16): CREATE ROLEGROUP g FOR GRANTS ON TENANT OBJECTS,
  // GRANT r TO u USING GROUP, CREATE ROLE r SET ROLEGROUP g, CREATE WORKLOAD MAPPING m WORKLOAD CLASS c SET 'TENANT NAME' = '...'
  String.raw`\bFOR\s+GRANTS\s+(?:ON\s+TENANT\s+OBJECTS|TO\s+TENANT\s+USERS)\b`,
  String.raw`\bUSING\s+GROUP\b`,
  String.raw`\b(?:SET|UNSET)\s+ROLEGROUP\b`,
  String.raw`\bWORKLOAD\s+(?:CLASS|MAPPING)\b`,
  // Administration, security and import / export statements (§4.17). Each word is a keyword only next to the
  // neighbour written here, so `SELECT file, path, location, result FROM t` keeps its columns.
  // import and export `[XSA]` `[HDI]` `[CLOUD]`: IMPORT FROM CSV FILE '...' INTO t WITH CREDENTIAL 'c' THREADS 4 ERROR LOG
  // 'e', FILE COLUMN LIST (1, 3), SUCCESS FILE '_SUCCESS', CREDENTIAL TYPE 'X509' PSE p, TOKEN EXCHANGER x TARGET 'urn:...';
  // trace files of ALTER SYSTEM (INTO FILE 'x.trc', INTO CPU FILE 'cpu.dot'). A name is never followed by a string.
  String.raw`\b(?:CSV|PARQUET|JSON|CONTROL)\s+FILE\b`,
  String.raw`\bFILE\b(?=\s*'|\s+COLUMN\s+LIST\b)`,
  String.raw`\bTHREADS\b(?=\s+\d)`,
  // not the CTE `WITH credential AS (...)`
  { match: String.raw`\b(WITH)\s+(CREDENTIAL)\b(?!\s*\(|\s+AS\b)`, captures: { 1: 'role:dml', 2: 'clause' } },
  String.raw`\bCREDENTIAL\b(?=\s*')`,
  { match: String.raw`(?<=')\s*(PSE)\b`, captures: { 1: 'clause' } },
  String.raw`\bMANAGED\s+PSE\b`,
  String.raw`\bERROR\s+LOG\b`,
  // TOKEN EXCHANGER t (import / export, ALTER PSE), PURPOSE TOKEN EXCHANGE
  String.raw`\bTOKEN\s+EXCHANGER?\b`,
  String.raw`\bTARGET\b(?=\s*')`,
  // backup and recovery `[XSC]` `[XSA]` `[HDI]`: RECOVER DATABASE ... UNTIL TIMESTAMP '...' CLEAR LOG USING LOG PATH ('...')
  // USING DATA PATH ('...') USING SOURCE 'db', BACKUP CHECK ACCESS USING FILE ('...')
  { match: String.raw`\b(ACCESS)\s+(USING)\s+(FILE)\b`, captures: { 1: 'clause', 2: 'role:dml', 3: 'clause' } },
  // BACKUP DATA FOR d USING FILE ('prefix')
  String.raw`\b(?:BACKUP|RECOVER)\s+DATA\b`,
  { match: String.raw`\b(USING)\s+(FILE)\b(?=\s*\(\s*')`, captures: { 1: 'role:dml', 2: 'clause' } },
  // UNTIL LOG POSITION 5120 AT VOLUME 3, USING CATALOG PATH ('...'), USING CATALOG BACKINT
  String.raw`\b(?:DATA|LOG|CATALOG)\s+PATH\b`,
  String.raw`\bCATALOG\s+BACKINT\b`,
  { match: String.raw`\b(UNTIL\s+LOG\s+POSITION)\s+(\d+)\s+(AT\s+VOLUME)\b`, captures: { 1: 'clause', 2: 'constant.numeric.hanasql', 3: 'clause' } },
  String.raw`\bCLEAR\s+LOG\b`,
  String.raw`\bSOURCE\b(?=\s*')`,
  String.raw`\bUNTIL\b(?=\s*'|\s+(?:TIMESTAMP|FOREVER)\b)`,
  // JSON_TABLE / XMLTABLE columns: c INT PATH '$.a', NESTED PATH '...'; ALTER SYSTEM ALTER DATAVOLUME ADD PARTITION PATH '...'
  String.raw`\bPATH\b(?=\s*')`,
  // users and identities (§4.17): ALTER USER u DISABLE SAML, ENABLE PASSWORD LIFETIME, FORCE PASSWORD CHANGE, RESET CONNECT
  // ATTEMPTS, WITH IDENTITY ANY FOR SAML PROVIDER p, ... ISSUER '...' FOR X509 VALID UNTIL '...'; LDAP providers: ENABLE
  // PROVIDER, ENABLE USER CREATION FOR LDAP USER TYPE RESTRICTED USERGROUP g; CREATE ROLE r LDAP GROUP '...'
  String.raw`\b(?:ENABLE|DISABLE)\s+(?:PASSWORD(?:\s+LIFETIME)?|SAML|X509|JWT|LDAP|KERBEROS|PROVIDER|DELTA|(?:A?SYNCHRONOUS\s+)?REPLICA|USER\s+CREATION|ROLE\s+ADMIN)\b`,
  // CREATE SCHEDULER JOB j CRON '...' ENABLE PROCEDURE p; ALTER AUDIT POLICY p ENABLE; ALTER WORKLOAD CLASS c DISABLE;
  String.raw`\b(?:ENABLE|DISABLE)\b(?=\s+PROCEDURE\b|\s*;)`,
  // not the loop `FOR ldap IN ...` / `FOR x509 AS c DO`
  { match: String.raw`\b(FOR)\s+(SAML|JWT|X509|LDAP)(?:\s+(PROVIDER))?\b(?!\s+(?:IN|AS)\b)`, captures: { 1: 'role:control-flow', 2: 'clause', 3: 'clause' } },
  String.raw`(?<=LDAP\s|STANDARD\s|RESTRICTED\s|PRINCIPALS\s|,|,\s)USERGROUP\b(?=\s+(?:"|[A-Za-z_]))`,
  String.raw`\bLDAP\s+GROUP\b(?=\s*')`,
  String.raw`\bVALID\b(?=\s+(?:UNTIL|FROM\s+(?:'|NOW\b)))`,
  String.raw`\bFORCE\s+(?:PASSWORD\s+CHANGE|REBUILD)\b`,
  // DROP TABLE GROUP g FORCE;
  String.raw`\bFORCE\b(?=\s*;)`,
  // ALTER USER u RESET CONNECT ATTEMPTS, ALTER AUDIT POLICY p RESET TRAIL TYPE | RESET RETENTION, ALTER REMOTE SUBSCRIPTION s RESET;
  String.raw`\bRESET\b(?=\s+(?:CONNECT\s+ATTEMPTS|TRAIL\s+TYPE|RETENTION)\b|\s*;)`,
  // CREATE JWT PROVIDER ... CLAIM 'c' AS APPLICATION USER; ALTER SYSTEM START PERFTRACE ... APPLICATIONUSER u APPLICATION a
  String.raw`\bAPPLICATION\s+USER\b`,
  { match: String.raw`\b(APPLICATIONUSER)\s+${NAME}\s+(APPLICATION)\b`, captures: { 1: 'clause', 2: 'clause' } },
  // PSEs, client-side encryption keys, structured column masks: ALTER PSE p ADD PROVIDER x | DROP CERTIFICATE c,
  // ... ENCRYPTED WITH KEYPAIR k, CREATE STRUCTURED COLUMN MASK m FOR SELECT ON v COLUMN PROVIDER p
  { match: String.raw`\b(ADD|DROP)\s+(PROVIDER|CERTIFICATE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  { match: String.raw`\b(ENCRYPTED)\s+(WITH)\s+(KEYPAIR)\b`, captures: { 1: 'clause', 2: 'role:dml', 3: 'clause' } },
  { match: String.raw`\b(COLUMN)\s+(PROVIDER)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // view, function and procedure result caches (§4.17): ALTER VIEW v ADD STATIC CACHE RETENTION 10 AT LOCATION 'h:1',
  // ALTER FUNCTION f DROP CACHE, WITH CACHE RETENTION 10, ALTER SYSTEM REMOVE DYNAMIC RESULT CACHE ENTRY '...',
  // ALTER SYSTEM REMOVE CACHE 'c' ENTRY ('...'), sequences: CACHE 100
  String.raw`\b(?:STATIC|DYNAMIC)\s+(?:RESULT\s+)?CACHE(?:\s+ENTRY)?\b`,
  String.raw`\bRESULT\s+CACHE(?:\s+ENTRY)?\b`,
  { match: String.raw`\b(ADD|ALTER|DROP)\s+(CACHE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  String.raw`\bCACHE\b(?=\s+(?:RETENTION|NAME|ENTRY)\b|\s+\d)`,
  String.raw`\bRETENTION\b(?=\s+\d)`,
  // ALTER AUDIT POLICY p SET RETENTION 30 | RESET RETENTION; not `UPDATE t SET retention = 1`
  String.raw`(?<=SET\s)RETENTION\b(?!\s*=)`,
  { match: String.raw`(?<=')\s*(ENTRY)\b(?=\s*\()`, captures: { 1: 'clause' } },
  // CREATE PROCEDURE p (...) WITH RESULT VIEW rv AS ...; GROUP BY GROUPING SETS STRUCTURED RESULT
  { match: String.raw`\b(WITH)\s+(RESULT\s+VIEW)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  String.raw`\bSTRUCTURED\s+RESULT\b`,
  // replicas (§4.17): ALTER TABLE t ADD [ASYNCHRONOUS] REPLICA AT '...', DROP REPLICA AT ALL LOCATIONS, MOVE REPLICA FROM ...,
  // CREATE TABLE r LIKE s [A]SYNCHRONOUS REPLICA (a, b) | REPLICA PARTITION BY ..., WITH REPLICA GROUP NAME g,
  // ALTER DATABASE d FINALIZE REPLICA | CANCEL REPLICA
  { match: String.raw`\b(ADD|DROP|ALTER)\s+(REPLICA)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  String.raw`\b(?:MOVE|FINALIZE|CANCEL|A?SYNCHRONOUS)\s+REPLICA\b`,
  String.raw`\bREPLICA\b(?=\s+(?:AT|PARTITION|GROUP|NAME)\b)`,
  { match: String.raw`\b(LIKE)\s+${QNAME}\s+(REPLICA)\b`, captures: { 1: 'role:word-operator', 2: 'clause' } },
  // extended storage `[XSC]` `[XSA]`: ... USING EXTENDED STORAGE ENABLE DELTA, MERGE HISTORY DELTA OF t, ALTER EXTENDED
  // STORAGE ALTER DBSPACE d ADD FILE f1 'f1.db' SIZE 10 MB, FILE f2 '...', DROP FILE f1, FILE f2, EMPTY FILE f3
  { match: String.raw`\b(?:(ADD|DROP|ALTER)|(EMPTY))\s+(FILE)\b(?=\s+${NAME})`, captures: { 1: 'role:ddl', 2: 'clause', 3: 'clause' } },
  String.raw`(?<=,|,\s)FILE\b(?=\s+${NAME}\s*(?:'|,|;))`,
  // ... the next file of the list on a line of its own: `  FILE f3 'f3.db' SIZE 100 MB;`
  String.raw`^\s*FILE\b(?=\s+${NAME}\s*')`,
  // tenant databases and system replication `[XSC]` `[XSA]`: CREATE DATABASE d AT LOCATION 'h' SYSTEM USER PASSWORD p,
  // ALTER DATABASE d REMOVE 'esserver', ... DROP SOURCE DATABASE, ... DROP FALLBACK SNAPSHOT, ... LOG ENCRYPTION ON,
  // ENCRYPTION CONFIGURATION CONTROLLED BY LOCAL | SYSTEM DATABASE, GRANT LINKED DATABASE ON REMOTE SOURCE s TO u,
  // CREATE USER u WITH REMOTE IDENTITY r AT DATABASE d, ALTER SYSTEM REGISTER SYSTEM REPLICATION SITE 's' REMOTE HOST 'h'
  { match: String.raw`\b(?:(LOCAL)|(SOURCE|SYSTEM|LINKED))\s+(DATABASE)\b`, captures: { 1: 'role:ddl', 2: 'clause', 3: 'clause' } },
  { match: String.raw`\b(AT)\s+(DATABASE)\b`, captures: { 1: 'role:preposition', 2: 'clause' } },
  // CREATE VIRTUAL PROCEDURE ... CALL DATABASE PROCEDURE p
  String.raw`\bDATABASE\b(?=\s+PROCEDURE\b)`,
  { match: String.raw`\b(SYSTEM)\s+(USER)\b(?=\s+PASSWORD\b)`, captures: { 1: 'clause', 2: 'role:ddl' } },
  String.raw`\bREMOVE\b(?=\s*')`,
  String.raw`\bFALLBACK\s+SNAPSHOT\b`,
  String.raw`\bLOG\b(?=\s+ENCRYPTION\b)`,
  String.raw`(?<=ENCRYPTION\s|MANAGEMENT\s)CONFIGURATION\b`,
  String.raw`\bSYSTEM\s+REPLICATION\b`,
  String.raw`\bREMOTE\s+HOST\b`,
  // ALTER SYSTEM statements past the words of their head (§4.17): ... LOG ENCRYPTION CREATE NEW ROOT KEY, SET ENCRYPTION
  // ROOT KEYS BACKUP PASSWORD, CANCEL SESSION '...', FOR STATEMENT HASH '...', UPDATE ABSTRACT SQL PLAN, ADD ABSTRACT SQL
  // PLAN FILTER 'f', START SQLSCRIPT PLAN PROFILER, START KERNEL PROFILER ... TRACEPROFILE 'p', CREATE RUNTIMEDUMP ...
  // SECTIONS ('...'), RECLAIM VERSION SPACE, INITIALIZE SERVICE 's', CLEAR AUDIT LOG FOR AUDIT POLICY p
  String.raw`\bROOT\s+KEYS?\b`,
  String.raw`\bSESSION\b(?=\s*')`,
  String.raw`\bABSTRACT\s+SQL\s+PLAN(?:\s+FILTER)?\b`,
  // ... where the ALTER SYSTEM head already took ABSTRACT SQL PLAN
  String.raw`(?<=PLAN\s)FILTER\b`,
  String.raw`\bPLAN\s+PROFILER\b`,
  String.raw`\bTRACEPROFILE\b(?=\s*')`,
  String.raw`\bSECTIONS\b(?=\s*\()`,
  String.raw`\bVERSION\s+SPACE\b`,
  String.raw`\bSERVICE\b(?=\s*')`,
  String.raw`\bAUDIT\s+(?:POLICY|LOG)\b`,
  // ALTER TABLE t CLEAR COLUMN JOIN DATA STATISTICS, ALTER TABLE t LOB REORGANIZE
  String.raw`\bCLEAR\b(?=\s+COLUMN\s+JOIN\b)`,
  String.raw`\bDATA\s+STATISTICS\b`,
  String.raw`\bLOB\s+REORGANIZE\b`,
  // series tables `[XSA]` `[HDI]` `[CLOUD]`: CREATE TABLE t (...) SERIES (SERIES KEY (id) PERIOD FOR SERIES (ts) EQUIDISTANT
  // INCREMENT BY ...), AUTO_CORR(v, 8 SERIES (...)), OVER (SERIES (...)); a table named `series` takes a column list
  String.raw`\bSERIES\b(?=\s*\(\s*(?:SERIES\s+KEY|NOT\s+EQUIDISTANT|EQUIDISTANT|PERIOD\s+FOR|MINVALUE|MAXVALUE|MISSING\s+ELEMENTS|INCREMENT\s+BY)\b)`,
  // ... or the clause opens a line of its own: `SERIES (` with SERIES KEY on the next line, also `OVER (SERIES (`
  String.raw`^\s*SERIES\b(?=\s*\(\s*$)`,
  String.raw`(?<=\()\s*SERIES\b(?=\s*\(\s*$)`,
  // system- and application-time tables: PERIOD FOR SYSTEM_TIME (a, b) | APPLICATION_TIME (a, b), WITH SYSTEM VERSIONING
  // HISTORY TABLE h, ... WITHOUT HISTORY, SET HISTORY SESSION TO NOW, DELETE HISTORY FROM t
  { match: String.raw`\b(PERIOD)\s+(FOR)\s+(SYSTEM_TIME|APPLICATION_TIME)\b`, captures: { 1: 'clause', 2: 'role:control-flow', 3: 'clause' } },
  { match: String.raw`\b(SYSTEM\s+VERSIONING)\b(?:\s+(HISTORY)\s+(TABLE)\b)?`, captures: { 1: 'clause', 2: 'clause', 3: 'role:ddl' } },
  String.raw`\bWITHOUT\s+HISTORY\b`,
  String.raw`\bHISTORY\s+(?:SESSION|DELTA)\b`,
  { match: String.raw`\b(DELETE)\s+(HISTORY)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  { match: String.raw`\b(TABLESAMPLE)\s+(SYSTEM|BERNOULLI)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  // data masking: WITH MASK (c USING '****'), ADD | ALTER [DEFAULT | SESSION USER] MASK (c USING ...), DROP MASK (c);
  // not the CTE `WITH mask (a) AS (...)`
  String.raw`\bMASK\b(?=\s*\(\s*${NAME}\s+USING\b)`,
  { match: String.raw`\b(DROP)\s+(MASK)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  { match: String.raw`\b(SESSION)\s+(USER)\s+(MASK)\b`, captures: { 1: 'clause', 2: 'role:ddl', 3: 'clause' } },
  { match: String.raw`\b(DEFAULT)\s+(MASK|FILTER)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // ... WITH STRUCTURED PRIVILEGE CHECK | STRUCTURED FILTER CHECK | STRUCTURED COLUMN MASK CHECK
  { match: String.raw`\b(STRUCTURED\s+(?:COLUMN\s+MASK|FILTER|PRIVILEGE))\s+(CHECK)\b`, captures: { 1: 'clause', 2: 'role:ddl' } },
  // ALTER TABLE t DROP (a) ONLINE, DROP TRIGGER tr ONLINE;, ... MOVE PARTITION 1 TO 'h' ONLINE
  { match: String.raw`(?<=[)'])\s*(ONLINE)\b`, captures: { 1: 'clause' } },
  String.raw`\bONLINE\b(?=\s*;)`,
  // ALTER TABLE t SET | UNSET DYNAMIC RANGE CHECK INTERVAL 600
  { match: String.raw`\b(DYNAMIC\s+RANGE)\s+(CHECK)\b`, captures: { 1: 'clause', 2: 'role:ddl' } },
  // WITH SCHEMA FLEXIBILITY (DEFAULT DATA TYPE * AUTO DATA TYPE PROMOTION)
  String.raw`(?<=DEFAULT\s|AUTO\s)DATA\b(?=\s+TYPE\b)`,
  String.raw`(?<=DATA\sTYPE\s)PROMOTION\b`,
  // ... ([NO] RECLAIM ...); a column list `(reclaim)` holds a name
  String.raw`(?<=FLEXIBILITY\s\(|FLEXIBILITY\(|FLEXIBILITY\s\(NO\s|FLEXIBILITY\(NO\s|PROMOTION\s|PROMOTION\sNO\s)RECLAIM\b`,
  String.raw`\bRECLAIM\b(?=\s+(?:NO\s+)?(?:DEFAULT|AUTO)\s+DATA\s+TYPE\b)`,
  // ALTER PROCEDURE p RECOMPILE [WITH PLAN]; SET TRANSACTION DDL OFF
  String.raw`\bRECOMPILE\b(?=\s*;|\s+WITH\s+PLAN\b)`,
  String.raw`\bDDL\b(?=\s+(?:ON|OFF)\b)`,
  // CREATE VIRTUAL FUNCTION f () RETURNS TABLE (...) PACKAGE "s"."p" CONFIGURATION '...'
  { match: String.raw`(?<=\))\s*(PACKAGE)\s+${QNAME}\s+(CONFIGURATION)\b`, captures: { 1: 'clause', 2: 'clause' } },
  { match: String.raw`(?<=\))\s*(PACKAGE)\b`, captures: { 1: 'clause' } },
  // JSON_TABLE (... COLUMNS (rn FOR ORDINALITY, ...)), UNNEST(:a) WITH ORDINALITY AS (...)
  { match: String.raw`\b(FOR)\s+(ORDINALITY)\b`, captures: { 1: 'role:control-flow', 2: 'clause' } },
  { match: String.raw`\b(WITH)\s+(ORDINALITY)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  // JSON_QUERY(j, '$.a' WITH [CONDITIONAL | UNCONDITIONAL] [ARRAY] WRAPPER | WITHOUT [ARRAY] WRAPPER)
  { match: String.raw`\b(WITH)\s+((?:(?:UN)?CONDITIONAL\s+)?(?:ARRAY\s+)?WRAPPER)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  String.raw`\bWITHOUT\s+(?:ARRAY\s+)?WRAPPER\b`,
  // grants: GRANT INIFILE ADMIN TO u, GRANT OPERATOR ON ROLEGROUP | USERGROUP g TO u, GRANT USAGE ON PSE p | ON JWT PROVIDER p
  // TO u, GRANT | REVOKE STRUCTURED PRIVILEGE sp; audit actions GRANT PRIVILEGE, REVOKE PRIVILEGE. The object kind is
  // followed by the object name, so a qualifier `ON pse.col = ...` keeps its identifier scope.
  String.raw`\bINIFILE\s+ADMIN\b`,
  { match: String.raw`\b(ON)\s+(ROLEGROUP|USERGROUP|PSE|(?:JWT|SAML|X509)\s+PROVIDER)\b(?=\s+(?:"|[A-Za-z_]))`, captures: { 1: 'role:dml', 2: 'clause' } },
  { match: String.raw`\b(GRANT|REVOKE)\s+(STRUCTURED\s+PRIVILEGE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  { match: String.raw`\b(GRANT|REVOKE)\s+(PRIVILEGE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // grouping sets (§4.17): GROUP BY GROUPING SETS ((a), (b)) BEST 3 TEXT_FILTER '*2' FILL UP SORT MATCHES TO TOP,
  // STRUCTURED RESULT WITH OVERVIEW PREFIX #t | MULTIPLE RESULTSETS; CALL p (...) WITH OVERVIEW
  String.raw`\bGROUPING\s+SETS\b`,
  String.raw`\bBEST\b(?=\s+-?\d)`,
  String.raw`\bTEXT_FILTER\b(?=\s*')`,
  { match: String.raw`\b(FILL\s+UP)(?:\s+(SORT\s+MATCHES)\s+(TO)\s+(TOP))?\b`, captures: { 1: 'clause', 2: 'clause', 3: 'role:preposition', 4: 'role:dml' } },
  { match: String.raw`\b(WITH)\s+(OVERVIEW)\b`, captures: { 1: 'role:dml', 2: 'clause' } },
  String.raw`\bPREFIX\b(?=\s*[#'"])`,
  String.raw`\bMULTIPLE\s+RESULTSETS\b`,
  // views and tables (§4.17): WITH EXPRESSION MACROS (AVG(a) AS m), ALTER VIEW v ADD | DROP EXPRESSION MACROS (...), WITH
  // ANNOTATIONS (SET 'k' = 'v'), WITH ASSOCIATIONS (JOIN t AS a ON ...); not a CTE `WITH annotations AS (...)` or
  // `WITH annotations (a) AS (...)`
  { match: String.raw`\b(WITH)\s+(EXPRESSION\s+MACROS|ANNOTATIONS|ASSOCIATIONS)\b(?!\s+AS\b|\s*\([^()]*\)\s*AS\b)`, captures: { 1: 'role:dml', 2: 'clause' } },
  { match: String.raw`\b(ADD|DROP)\s+(EXPRESSION\s+MACROS)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // ALTER TABLE t PRELOAD (a, b) | PRELOAD ALL | PRELOAD NONE; ALTER TABLE t DROP PARTITION WITH NAME (p1)
  String.raw`\bPRELOAD\b(?=\s*\(|\s+(?:ALL|NONE)\b)`,
  { match: String.raw`\b(WITH)\s+(NAME)\b(?=\s*\()(?!\s*\([^()]*\)\s*AS\b)`, captures: { 1: 'role:dml', 2: 'clause' } },
  // partitions on extended storage: USING EXTENDED STORAGE (...), USING DEFAULT STORAGE (...); CREATE EXTENDED STORAGE AT ...
  String.raw`\bEXTENDED\s+STORAGE\b`,
  // ... WITH PARTITIONING ON ANY COLUMNS ON | OFF
  { match: String.raw`\b(PARTITIONING)\s+(ON)\s+(ANY)\s+(COLUMNS)\b`, captures: { 1: 'clause', 2: 'role:dml', 3: 'role:word-operator', 4: 'clause' } },
  { match: String.raw`\b(DEFAULT)\s+(STORAGE)\b`, captures: { 1: 'role:ddl', 2: 'clause' } },
  // SELECT ... FOR XML ('root'='yes') | FOR JSON; not the loop `FOR xml IN ...` / `FOR json AS c DO`
  { match: String.raw`\b(FOR)\s+(XML|JSON)\b(?!\s+(?:IN|AS)\b)`, captures: { 1: 'role:control-flow', 2: 'clause' } },
  // AT LOCATION ('h:1', 'h:2'), SET AT LOCATION 'c' ..., ALTER SYSTEM ... SET LOCATION 'a' TO 'b'; the placement parameter
  // `SET (LOCATION => 'worker')` is a parameter name like SCHEMA_NAME, and `location (a, b)` a table
  String.raw`\bLOCATION\b(?=\s*(?:'|\(\s*'))`,
  // LEFT OUTER MANY TO EXACT ONE JOIN u, MANY TO ONE CASE JOIN, WITH ASSOCIATIONS (MANY TO ONE JOIN u AS a ON ...); not
  // RENAME TABLE one TO many
  { match: String.raw`\b(MANY|(?:EXACT\s+)?ONE)\s+(TO)\s+(MANY|(?:EXACT\s+)?ONE)\b(?=\s+(?:CASE\s+)?JOIN\b)`, captures: { 1: 'clause', 2: 'role:preposition', 3: 'clause' } },
  // LIKE ... ESCAPE '\'
  String.raw`\bESCAPE\b(?=\s*')`,
  // IMPORT FROM CSV FILE ... SKIP FIRST 1 ROW, COLUMN LIST IN FIRST ROW
  String.raw`\bSKIP\s+FIRST\b`,
  String.raw`\bFIRST\s+ROW\b`,
  // sequences: INCREMENT BY 1 NO CYCLE, MAXVALUE 100, RESET BY SELECT ...
  String.raw`\bINCREMENT\s+BY\b`,
  String.raw`\bRESET\s+BY\b`,
  String.raw`\bNO\s+(?:CYCLE|MINVALUE|MAXVALUE)\b`,
  // ... and the bounds of a series table: MINVALUE '2010-01-01' MAXVALUE '2015-01-01'
  String.raw`\b(?:MINVALUE|MAXVALUE)\b(?=\s*(?:-?\d|'))`,
  // NO <option>: NO PRIMARY KEY, NO FORCE_FIRST_PASSWORD_CHANGE, NO DDL ONLY, but not a column `no` before FROM / AS / AND
  'NO_OPTION',
  // ALTER SYSTEM ALTER CONFIGURATION ... WITH RECONFIGURE, SERIES_GENERATE(SERIES TABLE t)
  String.raw`\bWITH\s+RECONFIGURE\b`,
  String.raw`\bSERIES\s+TABLE\b`,
  // EXPLAIN [RECOMPILED] PLAN [SET STATEMENT_NAME = '...'] FOR SQL PLAN CACHE ENTRY 1 VARIANT 2 (§4.13). `STATEMENT_NAME`
  // is also a column of the EXPLAIN_* views, so it is a keyword only in the header.
  String.raw`\bEXPLAIN\s+(?:RECOMPILED\s+)?PLAN(?:\s+SET\s+STATEMENT_NAME)?\b`,
  { match: String.raw`\b(SQL\s+PLAN\s+CACHE\s+ENTRY)\b(?:\s+(\d+)\s+(VARIANT)\b)?`, captures: { 1: 'clause', 2: 'constant.numeric.hanasql', 3: 'clause' } },
  // user groups (§4.13): SET PARAMETER 'a' = 'b', CLEAR PARAMETER, ENABLE PARAMETER SET, ENABLE CONNECT RESTRICTION r1,
  // DISABLE CLIENT CONNECT, DISABLE USER ADMIN, CONNECT RESTRICTION (r IP ('...') APPLICATION DENY ('...')); not
  // `UPDATE t SET parameter = 1`
  String.raw`\bSET\s+PARAMETER\b(?=\s*')`,
  String.raw`\bCLEAR\s+PARAMETER\b`,
  String.raw`\b(?:ENABLE|DISABLE)\s+PARAMETER\s+SET\b`,
  String.raw`\b(?:ENABLE|DISABLE)\s+(?:CONNECT\s+RESTRICTION|CLIENT\s+CONNECT|USER\s+ADMIN)\b`,
  String.raw`\bCONNECT\s+RESTRICTION\b`,
  String.raw`\bAPPLICATION\s+(?:ALLOW|DENY)\b`,
  String.raw`\b(?:IP|AUTHENTICATION|APPLICATION)\b(?=\s*[('])`,
];

function buildHanasqlGrammar(model = lib.loadCatalog()) {
  const role = (id) => model.roles.get(id);
  const words = (id) => lib.wordsWithRole(model, id);
  const scope = (id) => role(id).scope;
  // The statement verbs that name no variable and no library member, so a `:` before one ends a label
  const reserved = new Set(words('reserved'));
  const labeledVerbs = alternation([...new Set([...words('sql-statement-starter'), ...words('sqlscript-statement-starter')])].filter((w) => reserved.has(w)));
  const roleRule = (id) => ({ name: scope(id), match: wordMatch(words(id)) });
  // One call-context pattern per function scope (several categories can share `support.function.hanasql`), in
  // registry order. SQLScript-scoped categories are matched in `sqlscript-builtins` below, region categories only in
  // their region (`#graph-body`).
  const sqlscriptScope = model.categories.get('sqlscript').scope;
  const byScope = new Map();
  for (const [id, c] of model.categories) {
    if (!c.scope || c.scope === sqlscriptScope || c.region) continue;
    if (!byScope.has(c.scope)) byScope.set(c.scope, []);
    byScope.get(c.scope).push(id);
  }
  // Constructors that are also data types (`ST_POINT`) keep their type scope: `geom ST_POINT(4326)` is a column type,
  // `NEW ST_POINT(1, 2)` a constructor call, and only the `NEW` context tells them apart.
  const typeConstructors = new Set(
    model.functions
      .filter((f) => f.kind === 'constructor' && f.signatures.every((sig) => /^NEW\s/i.test(sig)) && model.words.get(f.name)?.roles.includes('type'))
      .map((f) => f.name)
  );
  const functionRules = [...byScope].map(([name, cats]) => ({
    name,
    match: wordMatch(lib.functionsInCategories(model, cats).filter((n) => !typeConstructors.has(n)), { call: true }),
  }));
  const libraryConstants = model.functions
    .filter((f) => f.category === 'sqlscript-library' && lib.isConstantFunction(f))
    .map((f) => f.name);
  const sqlscriptCalls = lib.functionsInCategories(model, ['sqlscript', 'graphscript']);
  const clauseScope = scope('clause-word');
  // `NO` is an option prefix unless an operand-ending word follows it (`SELECT no FROM t`, `no AS n`, `no IS NULL`)
  const notAnOperand = alternation([...words('non-alias'), ...words('word-operator')]);
  const clausePhrases = CLAUSE_PHRASES.map((p) => {
    if (p === 'NO_OPTION') return { name: clauseScope, match: `(?i)\\bNO\\b(?=[ \\t]+[A-Za-z_])(?![ \\t]+(?:${notAnOperand})\\b)` };
    if (typeof p === 'string') return { name: clauseScope, match: `(?i)${p}` };
    const captures = {};
    for (const [i, s] of Object.entries(p.captures)) {
      captures[i] = { name: s === 'clause' ? clauseScope : s.startsWith('role:') ? scope(s.slice(5)) : s };
      if (!captures[i].name) throw new lib.CatalogError(`clause phrase capture '${s}' has no scope`);
    }
    return { match: `(?i)${p.match}`, captures };
  });
  const textMiningScope = model.categories.get('text-mining').scope;
  // the function scope of a catalog function, as #functions gives it
  const functionScope = (name) => {
    const f = model.functions.find((fn) => fn.name === name);
    if (!f) throw new lib.CatalogError(`'${name}' is not a catalog function`);
    return model.categories.get(f.category).scope;
  };
  // Graph workspace edge / vertex table specs (§4.4): `SOURCE | TARGET | KEY [COLUMN] <name> {, <name>}`. The rule
  // takes the unquoted name right after the clause word, so `SOURCE COLUMN source TARGET COLUMN target` keeps both
  // columns as identifiers. Quoted names are left to #quoted-identifiers. `TABLE` is reserved and no column: `TARGET TABLE`
  // is a clause of another statement, after a workspace without its `;`.
  const graphName = '[A-Za-z_#$][\\w#$]*';
  const graphClauseWords = alternation([...words('graph-workspace-clause'), 'COLUMN']);
  const graphColumnClause = {
    match:
      `(?i)\\b(SOURCE|TARGET|KEY)\\b(?!\\s+TABLE\\b)` +
      `(?:\\s+(COLUMN)\\b(?:\\s+${graphName})?|\\s+(?!(?:${graphClauseWords})\\b)${graphName})?`,
    captures: { 1: { name: clauseScope }, 2: { name: scope('ddl') } },
  };
  // GraphScript built-ins named like SQL words (`SOURCE(:e)`, `INTEGER(:x)`, `TO_INTEGER(:x, 0)`): calls only inside a
  // LANGUAGE GRAPH body (§3.4.1), one rule per scope of the `graph-body` categories.
  const graphBodyRules = lib.regionCategories(model, 'graph-body').map((id) => ({
    name: model.categories.get(id).scope,
    match: wordMatch(lib.functionsInCategories(model, [id]), { call: true }),
  }));
  const hierarchyFunctions = words('hierarchy-clause-function');
  const hierarchyScope = byScopeOf(model, hierarchyFunctions);

  // Object references (§3.4.4). A keyword keeps the scope the plain rules give it: its capture is tokenized again with
  // the keyword rules, in the order of the top-level patterns.
  const keep = { patterns: ['#statements', '#sqlscript-builtins', '#types', '#constants', '#logical-operators', '#keywords'].map((include) => ({ include })) };
  const keywordWords = alternation(KEYWORD_ROLES.flatMap((id) => words(id)));
  // An unquoted keyword is no object name, unless a `.` follows it (`PUBLIC.DUMMY`), and neither is a built-in SQLScript
  // library, type or view (`SQLSCRIPT_ANALYZER_RULES`, `SYS.SQLSCRIPT_LOGGING_TABLE_TYPE`): #sqlscript-builtins scopes it.
  const sysPrefix = '(?:(?:SYS|"SYS")\\.)?';
  const notKeyword = `(?!(?:${keywordWords})\\b(?!\\.))(?!${sysPrefix}SQLSCRIPT_[\\w#$]*(?![\\w#$.]))`;
  // a built-in function keeps its own scope and regions (`FROM HIERARCHY(...)`, `FROM SYS.VALIDATE_USERGROUP_...(...)`,
  // `CALL SYS.ANALYZE_SQLSCRIPT_DEFINITION(...)`)
  const builtinName = `${sysPrefix}(?:${alternation(model.functions.map((f) => f.name))})`;
  // (also at the end of a line: the `(` may follow on the next one)
  const notBuiltinCall = `(?!${builtinName}\\s*(?:\\(|$))`;
  const notBuiltin = `(?!${builtinName}(?![\\w#$.]))`;
  const relation = `${notKeyword}(${OBJECT_NAME})${OBJECT_END}`;
  // CREATE TABLE t LIKE s [[A]SYNCHRONOUS] REPLICA: the tail of a definition (three captures from `first`)
  const likeTail = `(?:\\s+(LIKE)\\s+${relation}(?:\\s+(REPLICA)\\b)?)?`;
  const likeCaptures = (first) => ({ [first]: keep, [first + 1]: { name: RELATION_SCOPE }, [first + 2]: { name: clauseScope } });
  // a relation item of FROM or JOIN: a table function before `(`, otherwise a table or view (two captures)
  const relationItem = `${notKeyword}${notBuiltinCall}(?:(${OBJECT_NAME})${OBJECT_END}(?=\\s*\\()|(${OBJECT_NAME})${OBJECT_END})`;
  // a named table type: never followed by `(` (`DECLARE m MAP(...)` is no table type)
  const tableType = `${relation}(?!\\s*\\()`;
  const quotedNames = { patterns: [{ include: '#quoted-identifiers' }] };
  const fromKeyword = { match: '(?i)\\bFROM\\b', captures: { 0: keep } };
  // built-in calls with FROM before an operand, not a relation: EXTRACT(YEAR FROM d), TRIM(BOTH ' ' FROM s),
  // SUBSTR_REGEXPR('x' IN s FROM 2); the hierarchy and text mining functions have regions of their own
  const fromOperandCalls = model.functions
    .filter((f) => !['hierarchy', 'text-mining'].includes(f.category) && f.signatures.some((s) => /\(.*\bFROM\b/i.test(s)))
    .map((f) => f.name);
  // ... grouped by the function scope #functions gives them, one capture per scope
  const fromOperandScopes = [];
  for (const name of fromOperandCalls) {
    const entry = fromOperandScopes.find(([s]) => s === functionScope(name));
    if (entry) entry[1].push(name);
    else fromOperandScopes.push([functionScope(name), [name]]);
  }

  return allowAfterKvEscape({
    $schema: 'https://raw.githubusercontent.com/martinring/tmlanguage/master/tmlanguage.json',
    name: 'SAP HANA SQL',
    scopeName: 'source.hanasql',
    patterns: [
      {
        "include": "#comments"
      },
      {
        "include": "#strings"
      },
      {
        "include": "#quoted-identifiers"
      },
      {
        "include": "#entity-definitions"
      },
      {
        "include": "#object-references"
      },
      {
        "include": "#graph-workspace-tables"
      },
      {
        "include": "#graph-body"
      },
      {
        "include": "#r-body"
      },
      {
        "include": "#statements"
      },
      {
        "include": "#clause-phrases"
      },
      {
        "include": "#hierarchy-call"
      },
      {
        "include": "#hint-list"
      },
      {
        "include": "#text-mining-call"
      },
      {
        "include": "#table-function-call"
      },
      {
        "include": "#variable-cache"
      },
      {
        "include": "#numbers"
      },
      {
        "include": "#sqlscript-variables"
      },
      {
        "include": "#functions"
      },
      {
        "include": "#sqlscript-builtins"
      },
      {
        "include": "#types"
      },
      {
        "include": "#constants"
      },
      {
        "include": "#logical-operators"
      },
      {
        "include": "#keywords"
      },
      {
        "include": "#operators"
      }
    ],
    repository: {
      comments: {
        "patterns": [
          {
            "name": "comment.line.double-dash.hanasql",
            "match": "--.*$"
          },
          {
            "name": "comment.block.hanasql",
            "begin": "/\\*",
            "end": "\\*/"
          }
        ]
      },
      strings: {
        "name": "string.quoted.single.hanasql",
        "begin": "(?i)(?:\\b[NX])?'",
        "end": "'(?!')",
        "patterns": [
          {
            "name": "constant.character.escape.hanasql",
            "match": "''"
          }
        ]
      },
      'quoted-identifiers': {
        "name": "variable.other.quoted-identifier.hanasql",
        "match": "\"(?:[^\"]|\"\")*\""
      },
      'entity-definitions': {
        "patterns": [
          {
            "comment": "CREATE [OR REPLACE] <object> [IF NOT EXISTS] <name>; IF NOT EXISTS: data lake Relational Engine; not TO of GRANT CREATE SCHEMA TO u",
            "match": "(?i)\\b(CREATE(?:\\s+OR\\s+REPLACE)?)\\s+((?:(?:COLUMN|ROW|GLOBAL\\s+TEMPORARY|LOCAL\\s+TEMPORARY|TEMPORARY|VIRTUAL|PUBLIC|UNIQUE|HISTORY|COLLECTION)\\s+)*(?:TABLE|VIEW|PROCEDURE|FUNCTION|SCHEMA|SEQUENCE|SYNONYM|TRIGGER|TYPE|INDEX|ROLE|USER|PROJECTION\\s+VIEW|FULLTEXT\\s+INDEX))\\s+(?:(IF\\s+NOT\\s+EXISTS)\\s+)?(?!TO\\s+[\\w\"#$<])(\"(?:[^\"]|\"\")+\"(?:\\.\"(?:[^\"]|\"\")+\")?|[A-Za-z_#$][\\w#$]*(?:\\.[A-Za-z_#$][\\w#$]*)?)" + likeTail,
            "captures": {
              "1": {
                "name": "keyword.control.ddl.hanasql"
              },
              "2": {
                "name": "keyword.control.ddl.hanasql"
              },
              "3": {
                "name": "keyword.other.clause.hanasql"
              },
              "4": {
                "name": "entity.name.type.hanasql"
              },
              ...likeCaptures(5)
            }
          },
          {
            "comment": "HDI design-time artifacts (no CREATE): PROCEDURE \"name\", COLUMN TABLE \"name\", STRUCTURED PRIVILEGE \"name\", RESULT CACHE \"name\", ...",
            "match": "(?i)^\\s*((?:COLUMN|ROW)\\s+TABLE|TABLE\\s+TYPE|VIRTUAL\\s+(?:TABLE|FUNCTION|PROCEDURE)|APPLICATION\\s+TIME|GRAPH\\s+WORKSPACE|PROJECTION\\s+VIEW|STRUCTURED\\s+(?:PRIVILEGE|FILTER)|RESULT\\s+CACHE|SYSTEM\\s+VERSIONING|SCHEDULER\\s+JOB|REMOTE\\s+TABLE\\s+REPLICA|(?:FUZZY\\s+SEARCH|FULLTEXT|UNIQUE|HASH|BLOCK\\s+RANGE|ADJACENCY|INVERTED\\s+(?:HASH|VALUE))\\s+INDEX|INDEX|COLLECTION|LIBRARY|STATISTICS|SEQUENCE|TRIGGER|PROCEDURE|FUNCTION|VIEW|TABLE)\\s+(\\\"(?:[^\\\"]|\\\"\\\")+\\\"(?:\\.\\\"(?:[^\\\"]|\\\"\\\")+\\\")?|[A-Za-z_#$][\\w#$]*(?:\\.[A-Za-z_#$][\\w#$]*)?)" + likeTail,
            "captures": {
              "1": {
                "name": "keyword.control.ddl.hanasql"
              },
              "2": {
                "name": "entity.name.type.hanasql"
              },
              ...likeCaptures(3)
            }
          },
          {
            "comment": "HDI headerless Fabric Virtual Table: SHARED [SNAPSHOT] REPLICA [PAGE|COLUMN LOADABLE] ON \"VT\"",
            "match": "(?i)^\\s*(SHARED(?:\\s+SNAPSHOT)?\\s+REPLICA(?:\\s+(?:PAGE|COLUMN)\\s+LOADABLE)?\\s+ON)\\s+(\"(?:[^\"]|\"\")+\"(?:\\.\"(?:[^\"]|\"\")+\")?|[A-Za-z_#$][\\w#$]*(?:\\.[A-Za-z_#$][\\w#$]*)?)",
            "captures": {
              "1": {
                "name": "keyword.control.ddl.hanasql"
              },
              "2": {
                "name": "entity.name.type.hanasql"
              }
            }
          }
        ]
      },
      numbers: {
        "name": "constant.numeric.hanasql",
        "match": "\\b\\d+\\.(?:[eE][+-]?\\d+\\b|(?![\\w.\"]))|\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b|(?<!\\.)\\.\\d+(?:[eE][+-]?\\d+)?\\b"
      },
      'sqlscript-variables': {
        "patterns": [
          {
            "name": "support.variable.system.hanasql",
            "match": "(?i)::[A-Za-z_][A-Za-z0-9_]*"
          },
          {
            "name": "variable.other.readwrite.hanasql",
            // not the reserved word after a label: `l :BEGIN`
            "match": `(?<![:\\w]):(?!(?i:${labeledVerbs})(?![\\w#$]))[A-Za-z_#$][\\w#$]*`
          }
        ]
      },
      functions: {
        patterns: functionRules,
      },
      types: roleRule('type'),
      constants: {
        patterns: [roleRule('literal'), roleRule('system-value')],
      },
      'logical-operators': roleRule('word-operator'),
      keywords: {
        patterns: [roleRule('control-flow'), roleRule('dml'), roleRule('ddl'), roleRule('preposition')],
      },
      'clause-phrases': { patterns: clausePhrases },
      // HIERARCHY*( SOURCE ... START WHERE ... SIBLING ORDER BY ... DEPTH n ... ): clause words only inside the call.
      // Nested parentheses are balanced by #parens so the region ends at the call's own `)`.
      'hierarchy-call': {
        begin: `(?i)\\b(${alternation(hierarchyFunctions)})\\s*(\\()`,
        beginCaptures: { 1: { name: hierarchyScope } },
        end: '\\)',
        // phrases first, so `NULLS LAST` and `RETAIN NULLS` stay one keyword rather than a lone hierarchy word
        patterns: [
          { include: '#parens' },
          { include: '#statements' },
          { include: '#clause-phrases' },
          // HIERARCHY_DESCENDANTS_AGGREGATE(SOURCE ... JOIN t ON ...): JOIN keeps its clause scope, `t` is a relation
          { match: `(?i)\\b(JOIN)\\s+${relation}`, captures: { 1: { name: clauseScope }, 2: { name: RELATION_SCOPE } } },
          { include: '#hierarchy-keywords' },
          // DISTANCE FROM 1, VALID FROM d: an operand, not a relation
          fromKeyword,
          { include: '$self' },
        ],
      },
      // Object references (§3.4.4): the names after FROM, JOIN, INTO, UPDATE, TRUNCATE TABLE, USING of MERGE INTO,
      // REFERENCES and CALL, and named table types after RETURNS, DECLARE <var> and [IN | OUT | INOUT] <param>. One line
      // at a time, like the clause phrases. The LIKE of CREATE TABLE is a tail of #entity-definitions.
      'object-references': {
        patterns: [
          { include: '#from-operand-call' },
          { include: '#revoke-statement' },
          { include: '#from-list' },
          // every JOIN form: [INNER | LEFT [OUTER] | ... | MANY TO ONE] JOIN <relation>; not CLEAR COLUMN JOIN DATA STATISTICS
          {
            match: `(?i)(?<!\\bCOLUMN\\s)\\b(JOIN)\\s+${relationItem}`,
            captures: { 1: keep, 2: { name: ROUTINE_SCOPE }, 3: { name: RELATION_SCOPE } },
          },
          // INSERT INTO t, UPSERT t
          {
            match: `(?i)\\b(INSERT\\s+INTO|UPSERT)\\s+${relation}`,
            captures: { 1: keep, 2: { name: RELATION_SCOPE } },
          },
          // REPLACE t, only where a statement starts: not CREATE OR REPLACE <kind>, the import option [WITH] REPLACE or the
          // function REPLACE(...); a name is never followed by a number (an import option line `REPLACE THREADS 10`)
          {
            match: `(?i)(?:^\\s*|(?<=;|;\\s|\\bBEGIN\\s|\\bTHEN\\s|\\bELSE\\s|\\bDO\\s))\\b(REPLACE)\\s+${relation}(?!\\s+\\d)`,
            captures: { 1: keep, 2: { name: RELATION_SCOPE } },
          },
          // MERGE INTO t [[AS] a] USING s
          {
            match:
              `(?i)\\b(MERGE\\s+INTO)\\s+${relation}` +
              `(?:(?:\\s+(AS))?(?:\\s+(?!USING\\b)${OBJECT_PART})?\\s+(USING)\\s+${relation})?`,
            captures: { 1: keep, 2: { name: RELATION_SCOPE }, 3: keep, 4: keep, 5: { name: RELATION_SCOPE } },
          },
          // UPDATE t SET ...; not FOR UPDATE [OF | NOWAIT], ON UPDATE CASCADE, GRANT SELECT, UPDATE ON, the trigger events,
          // ALTER SYSTEM UPDATE ABSTRACT SQL PLAN
          {
            match: `(?i)(?<!\\bFOR\\s|\\bON\\s|\\bOF\\s|\\bTHEN\\s|\\bBEFORE\\s|\\bAFTER\\s|\\bSYSTEM\\s|,\\s|,)\\b(UPDATE)\\s+${relation}`,
            captures: { 1: keep, 2: { name: RELATION_SCOPE } },
          },
          { match: `(?i)\\b(TRUNCATE\\s+TABLE)\\s+${relation}`, captures: { 1: keep, 2: { name: RELATION_SCOPE } } },
          // FOREIGN KEY (a) REFERENCES p (a), graph workspaces: SOURCE COLUMN s REFERENCES v
          { match: `(?i)\\b(REFERENCES)\\s+${relation}`, captures: { 1: keep, 2: { name: RELATION_SCOPE } } },
          // CALL p (...), CALL s."app::p"; not a library member (CALL lib:p) or CALL DATABASE PROCEDURE of a virtual procedure
          {
            match: `(?i)\\b(CALL)\\s+(?!DATABASE\\s+PROCEDURE\\b)${notBuiltin}${relation}`,
            captures: { 1: keep, 2: { name: ROUTINE_SCOPE } },
          },
          // RETURNS tt_order: a named table type; not the return parameters of a scalar function (RETURNS r INT, s INT)
          {
            match: `(?i)\\b(RETURNS)\\s+${tableType}(?!\\s*,|\\s+(?:${alternation(words('type'))})\\b|\\s+(?!(?:${keywordWords})\\b)["A-Za-z_#$])`,
            captures: { 1: keep, 2: { name: RELATION_SCOPE } },
          },
          // DECLARE lt [, lt2] [CONSTANT] "app::tt_order"; scalar types, TABLE (...), CURSOR, CONDITION and handlers are keywords
          {
            match: `(?i)\\b(DECLARE)\\s+(${notKeyword}${OBJECT_PART}(?:\\s*,\\s*${OBJECT_PART})*)\\s+(?:(CONSTANT)\\s+)?${tableType}`,
            captures: { 1: keep, 2: quotedNames, 3: keep, 4: { name: RELATION_SCOPE } },
          },
          // a parameter with its mode, first on its line or after `(` / `,`: (IN it tt_orders, OUT et s.tt_lines)
          {
            match: `(?i)(?:^|(?<=[(,]))\\s*\\b(IN|OUT|INOUT)\\s+(${notKeyword}${OBJECT_PART})\\s+${tableType}`,
            captures: { 1: keep, 2: quotedNames, 3: { name: RELATION_SCOPE } },
          },
        ],
      },
      // FROM <relation> [, <relation> ...] up to the next clause, `;`, `)` or the end of the line. Not after IMPORT
      // (IMPORT FROM CSV FILE), DISTINCT (IS DISTINCT FROM) or VALID (VALID FROM NOW).
      'from-list': {
        begin: `(?i)(?<!\\bIMPORT\\s|\\bDISTINCT\\s|\\bVALID\\s)\\b(FROM)\\b`,
        beginCaptures: { 1: keep },
        end: `(?i)(?=[;)]|\\b(?:${alternation(FROM_LIST_END)})\\b)|$`,
        patterns: [
          { match: `(?i)\\G\\s+${relationItem}`, captures: { 1: { name: ROUTINE_SCOPE }, 2: { name: RELATION_SCOPE } } },
          { include: '#hint-list' },
          { include: '#parens' },
          { match: `(?i),\\s*${relationItem}`, captures: { 1: { name: ROUTINE_SCOPE }, 2: { name: RELATION_SCOPE } } },
          { include: '$self' },
        ],
      },
      // EXTRACT(YEAR FROM d), TRIM(BOTH ' ' FROM s), SUBSTR_REGEXPR('x' IN s FROM 2): FROM before an operand
      'from-operand-call': {
        begin: `(?i)\\b(?:${fromOperandScopes.map(([, names]) => `(${alternation(names)})`).join('|')})\\s*(\\()`,
        beginCaptures: Object.fromEntries(fromOperandScopes.map(([name], i) => [i + 1, { name }])),
        end: '\\)',
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          { include: '#parens' },
          fromKeyword,
          { include: '$self' },
        ],
      },
      // REVOKE ... FROM <grantee>: a user or role, not a relation. The begin takes the clause phrases that start with
      // REVOKE (REVOKE [STRUCTURED] PRIVILEGE, also as an audit action).
      'revoke-statement': {
        begin: '(?i)\\b(REVOKE)\\b(?:\\s+((?:STRUCTURED\\s+)?PRIVILEGE)\\b)?',
        beginCaptures: { 1: keep, 2: { name: clauseScope } },
        end: '(?=;)|$',
        patterns: [{ include: '#comments' }, { include: '#strings' }, { include: '#quoted-identifiers' }, fromKeyword, { include: '$self' }],
      },
      // WITH HINT ( NO_INLINE, ROUTE_TO('indexserver') ), ALTER SYSTEM ADD STATEMENT HINT ( ... ) FOR ..., PIN ... WITH HINT
      // ( ... ): hint names (role `hint`) are keywords only at the top level of the list that follows HINT (§3.4). The
      // region starts at the `(`, whatever scoped HINT itself; nested parentheses (hint arguments) keep the plain rules,
      // so `RESULT_CACHE` stays a name in `SELECT * FROM RESULT_CACHE` and in `ROUTE_BY(t)`.
      'hint-list': {
        begin: String.raw`(?i)(?<=\bHINT)\s*(\()`,
        end: '\\)',
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          { include: '#parens' },
          roleRule('hint'),
          { include: '$self' },
        ],
      },
      // TM_GET_RELATED_TERMS ( TERM 'x' SEARCH c FROM t ... ) and the other text mining functions (§4.15): the call usually
      // puts each clause on its own line, so SEARCH and TERM are keywords anywhere inside the call rather than only with
      // their operand on the same line. Nested parentheses (a DOCUMENT subquery) are balanced by #parens and keep the
      // plain rules, so `SELECT search FROM t` there keeps its column.
      'text-mining-call': {
        begin: `(?i)\\b(${alternation(lib.functionsInCategories(model, ['text-mining']))})\\s*(\\()`,
        beginCaptures: { 1: { name: textMiningScope } },
        end: '\\)',
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          { include: '#parens' },
          { include: '#statements' },
          { include: '#clause-phrases' },
          // SEARCH [NEAREST NEIGHBORS] before its column or at the end of the line; not a column in a WHERE condition
          {
            name: clauseScope,
            match: String.raw`(?i)\bSEARCH(?:\s+NEAREST\s+NEIGHBORS)?\b(?=\s*$|\s+(?:"|[A-Za-z_]|\d))(?!\s+(?:AND|OR|IS|IN|LIKE|BETWEEN|NOT)\b)`,
          },
          { name: clauseScope, match: String.raw`(?i)\b(?:TERM|DOCUMENT)\b(?=\s*$)` },
          // DOCUMENT (SELECT ... ): the document as a subquery
          { name: clauseScope, match: String.raw`(?i)\bDOCUMENT\b(?=\s*\()` },
          { include: '$self' },
        ],
      },
      // JSON_TABLE (j, '$' COLUMNS (a INT PATH '$.a', NESTED PATH '$.b[*]' COLUMNS (...))) and XMLTABLE (XMLNAMESPACE (...),
      // '/r' PASSING t.x COLUMNS a INT PATH 'a') (§4.17): COLUMNS, NESTED, PASSING and XMLNAMESPACE are keywords anywhere
      // inside the call, nested column lists included; elsewhere `columns` or `nested` stay names. The region ends right
      // after the call's own `)`.
      'table-function-call': {
        begin: String.raw`(?i)\b(?:(JSON_TABLE)|(XMLTABLE))(?=\s*\()`,
        beginCaptures: { 1: { name: functionScope('JSON_TABLE') }, 2: { name: functionScope('XMLTABLE') } },
        end: '(?<=\\))',
        patterns: [{ include: '#table-function-parens' }],
      },
      'table-function-parens': {
        begin: '\\(',
        end: '\\)',
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          { name: clauseScope, match: String.raw`(?i)\b(?:COLUMNS|NESTED|PASSING)\b` },
          { name: clauseScope, match: String.raw`(?i)\bXMLNAMESPACE\b(?=\s*\()` },
          { include: '#table-function-parens' },
          { include: '$self' },
        ],
      },
      // ALTER PROCEDURE p ADD VARIABLE CACHE ON a ENABLE, b DISABLE; CREATE FUNCTION ... VARIABLE CACHE ON x ENABLE AS ...:
      // the mode after each variable is a keyword up to `;`, `AS` or the end of the line (§4.17)
      'variable-cache': {
        begin: String.raw`(?i)\bVARIABLE\s+CACHE\b`,
        beginCaptures: { 0: { name: clauseScope } },
        end: String.raw`(?i)(?=;|\bAS\b)|$`,
        patterns: [
          { include: '#comments' },
          { include: '#quoted-identifiers' },
          { name: clauseScope, match: String.raw`(?i)\b(?:ENABLE|DISABLE)\b` },
          { include: '$self' },
        ],
      },
      // [CREATE] GRAPH WORKSPACE g EDGE TABLE e SOURCE COLUMN a TARGET b REFERENCES v KEY k LABEL 'x' VERTEX TABLE v ...:
      // the graph workspace clause words are keywords from the first EDGE / VERTEX TABLE up to `;` (or the end of a
      // headerless .hdbgraphworkspace file). Elsewhere `source`, `target` and `label` stay column names.
      'graph-workspace-tables': {
        begin: '(?i)\\b(?:EDGE|VERTEX)\\s+TABLE\\b',
        beginCaptures: { 0: { name: clauseScope } },
        end: '(?=[;)])',
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          { include: '#parens' },
          { name: clauseScope, match: '(?i)\\b(?:EDGE|VERTEX)\\s+TABLE\\b' },
          graphColumnClause,
          // the further names of a column list: KEY a, b
          { match: `,\\s*${graphName}` },
          { name: clauseScope, match: "(?i)\\bLABEL\\b(?=\\s*')" },
          { include: '$self' },
        ],
      },
      // ... LANGUAGE R | RLANG ... AS BEGIN <R code> END: the header is SQL, the lines between BEGIN and the closing
      // END are R (§3.4.2). The closing END starts its line and is followed by nothing but blanks, `;` or a comment.
      'r-body': {
        begin: String.raw`(?i)\b(LANGUAGE)\s+(RLANG|R)\b`,
        beginCaptures: { 1: { name: scope('ddl') }, 2: { name: scope('system-value') } },
        end: String.raw`(?i)\bEND\b`,
        endCaptures: { 0: { name: scope('control-flow') } },
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          {
            begin: String.raw`(?i)\bBEGIN\b`,
            beginCaptures: { 0: { name: scope('control-flow') } },
            // a line that starts with END, or the END; that ends the line of a one-line routine (§3.4.2): before its
            // `; END;`, or right after BEGIN when the body is empty (`BEGIN END;`)
            end: String.raw`(?i)^(?=[ \t]*END\b[ \t]*(?:;|--|/\*|$))|(?=;[ \t]*END[ \t]*;[ \t]*(?:--|/\*|$))|(?<=\bBEGIN)(?=[ \t]*END[ \t]*;[ \t]*(?:--|/\*|$))`,
            contentName: 'meta.embedded.block.r source.r',
            patterns: [{ include: 'source.r' }],
          },
          { include: '$self' },
        ],
      },
      // ... LANGUAGE GRAPH [READS SQL DATA] AS BEGIN ... END: the GraphScript header and body (§3.4.1). GraphScript blocks
      // use braces, so the body has no nested BEGIN / CASE; its only other END is `END TRAVERSE [ALL]`.
      'graph-body': {
        // `GRAPH` takes the scope `LANGUAGE SQLSCRIPT` gives `SQLSCRIPT` (role `system-value`)
        begin: String.raw`(?i)\b(LANGUAGE)\s+(GRAPH)\b`,
        beginCaptures: { 1: { name: scope('ddl') }, 2: { name: scope('system-value') } },
        end: String.raw`(?i)\bEND\b(?!\s+TRAVERSE\b)`,
        endCaptures: { 0: { name: scope('control-flow') } },
        patterns: [
          { include: '#comments' },
          { include: '#strings' },
          { include: '#quoted-identifiers' },
          // traversal hook headers: ON VISIT VERTEX (VERTEX v) { ... }, ON EXIT VERTEX (...); the element kind belongs
          // to the hook keyword, so it is no `VERTEX(` call
          {
            match: String.raw`(?i)\b(?:(VISIT)|(EXIT))\s+(VERTEX|EDGE)\b`,
            captures: { 1: { name: scope('sqlscript-keyword') }, 2: { name: scope('control-flow') }, 3: { name: scope('sqlscript-keyword') } },
          },
          // declarations and type arguments: GRAPH g = ..., VERTEX v(:g, 1), MAP<VERTEX, DOUBLE> m(...), SEQUENCE<SEQUENCE<BIGINT>>;
          // before `(` the words stay calls (`VERTEX(:g, 1)`, `GRAPH("S", "W")`)
          { name: scope('type'), match: `${wordMatch(words('graphscript-type'))}(?=\\s*[<,>]|\\s+[A-Za-z_#$])` },
          // BIGINT literals: 123L
          { name: 'constant.numeric.hanasql', match: String.raw`\b\d+L\b` },
          ...graphBodyRules,
          // GraphScript names no SQL objects: the words of #object-references keep their plain scopes (§3.4.4)
          {
            match: '(?i)\\b(?:FROM|JOIN|INSERT|UPSERT|REPLACE|MERGE|UPDATE|TRUNCATE|REFERENCES|CALL|RETURNS|DECLARE|IN|OUT|INOUT|REVOKE)\\b',
            captures: { 0: keep },
          },
          { include: '$self' },
        ],
      },
      'hierarchy-keywords': {
        name: clauseScope,
        match: wordMatch([...words('hierarchy-clause'), ...words('hierarchy-option')]),
      },
      // balanced parentheses; the hint list of `WITH HINT(` starts at the same `(` and takes it
      parens: {
        begin: '\\(',
        end: '\\)',
        patterns: [{ include: '#hint-list' }, { include: '#parens' }, { include: '$self' }],
      },
      operators: {
        "name": "keyword.operator.hanasql",
        "match": "\\|\\||:=|=>|<>|!=|<=|>=|[-+*/%=<>]"
      },
      'sqlscript-builtins': {
        patterns: [
          { name: scope('pragma'), match: `(?i)#\\[(?:${alternation(words('pragma'))})\\]` },
          { name: scope('annotation'), match: `(?i)@(?:${alternation(words('annotation'))})\\b` },
          {
            // not a labeled statement: `l:IF(:i < 3) THEN`
            // blanks may stand around the `:`; `{id: f(1)}` is the key of a JSON object
            "match": `(?<!\\{|\\{\\s)\\b(?!(?i:${alternation([...reserved])})\\b)([A-Za-z_][\\w]*)\\s*(:)\\s*(?!(?i:${labeledVerbs})\\b)([A-Za-z_][\\w]*)(?=\\s*\\()`,
            "captures": {
              "1": {
                "name": "variable.other.library.hanasql"
              },
              "2": {
                "name": "punctuation.accessor.hanasql"
              },
              "3": {
                "name": "support.function.library-member.hanasql"
              }
            }
          },
          {
            match: `\\b([A-Za-z_][\\w]*)\\s*(:)\\s*(${alternation(libraryConstants)})\\b`,
            captures: {
              1: { name: 'variable.other.library.hanasql' },
              2: { name: 'punctuation.accessor.hanasql' },
              3: { name: 'support.constant.library-member.hanasql' },
            },
          },
          {
            name: model.categories.get('sqlscript').scope,
            match: `(?i)\\b(?:CE_[A-Z_]+|${alternation(sqlscriptCalls)})\\b(?=\\s*\\()`,
          },
          {
            "name": "support.class.library.hanasql",
            "match": "(?i)\\bSQLSCRIPT_[A-Z_]+\\b"
          },
          roleRule('system-variable'),
          roleRule('sqlscript-keyword'),
        ],
      },
      statements: {
        patterns: [
          {
            name: scope('alter-system-word'),
            match: `(?i)\\bALTER\\s+SYSTEM\\b(?:\\s+(?:${alternation(words('alter-system-word'))})\\b)*`,
          },
          {
            "name": "keyword.other.statement.hanasql",
            "match": "(?i)\\b(?:CREATE|ALTER|DROP|SET|UNSET|REFRESH|VALIDATE|RENAME|MERGE|IMPORT|EXPORT|LOCK|RELEASE|BACKUP|RECOVER|TRUNCATE)\\s+(?:(?:OR\\s+REPLACE|PUBLIC|UNIQUE|INVERTED\\s+VALUE|INVERTED\\s+HASH|HNSW|HASH|BLOCK\\s+RANGE|ADJACENCY|PREDEFINED|UNUSED)\\s+)*(?:ANALYTIC\\s+MODEL|AUDIT\\s+POLICY|CERTIFICATE|CREDENTIAL|JWT\\s+PROVIDER|LDAP\\s+PROVIDER|SAML\\s+PROVIDER|X509\\s+PROVIDER|X509|PSE|PUBLIC\\s+KEY|REMOTE\\s+SOURCE|REMOTE\\s+SUBSCRIPTION|REMOTE\\s+PUBLICATION|ROLEGROUP|USERGROUP|SCHEDULER\\s+JOB|SCHEMA\\s+SYNONYM|STATISTICS|STRUCTURED\\s+COLUMN\\s+MASK|STRUCTURED\\s+FILTER|STRUCTURED\\s+PRIVILEGE|TOKEN\\s+EXCHANGER|VECTOR\\s+INDEX|FUZZY\\s+SEARCH\\s+INDEX|ADJACENCY\\s+INDEX|BLOCK\\s+RANGE\\s+INDEX|HASH\\s+INDEX|GEOCODE\\s+INDEX|TEXT\\s+INDEX|TEXT\\s+CONFIGURATION|WORKLOAD\\s+CLASS|WORKLOAD\\s+MAPPING|TABLE\\s+GROUP|GRAPH\\s+WORKSPACE|COLLECTION(?:\\s+TABLE)?|PROJECTION\\s+VIEW|MATERIALIZED\\s+VIEW|VIRTUAL\\s+(?:TABLE|FUNCTION|PROCEDURE|PACKAGE)|SPATIAL\\s+REFERENCE\\s+SYSTEMS?|SPATIAL\\s+UNIT\\s+OF\\s+MEASURE|CLIENTSIDE\\s+ENCRYPTION\\s+(?:COLUMN\\s+KEY|KEYPAIR)|ADAPTER|AGENT(?:\\s+GROUP)?|LOGIN\\s+POLICY|LIBRARY|TRANSACTION\\s+AUTOCOMMIT\\s+DDL|DELTA(?:\\s+OF)?|DATABASE|SESSION\\s+CREDENTIAL)\\b"
          },
          {
            "name": "keyword.other.clause.hanasql",
            "match": "(?i)\\b(?:SIMILARITY\\s+FUNCTION|BUILD\\s+CONFIGURATION|SEARCH\\s+CONFIGURATION|JSON\\s+SCHEMA|VERTEX\\s+TABLE|EDGE\\s+TABLE|WITH\\s+(?:DYNAMIC|STATIC)\\s+CACHE|NO\\s+CACHE|SIBLINGS?\\s+ORDER\\s+BY|START\\s+WHERE|MULTIPARENT(?:\\s+(?:ERROR|LEAVES))?|ORPHAN\\s+(?:IGNORE|ERROR|ADOPT|ROOT)|CYCLE\\s+(?:BREAKUP|ERROR)|LOAD\\s+(?:BULK|INCREMENTAL)|RETAIN\\s+NULLS|WITH\\s+SUBTOTAL|WITH\\s+BALANCE|WITH\\s+NOT\\s+MATCHED|WITH\\s+TOTAL|SHARED\\s+(?:SNAPSHOT\\s+)?REPLICA|SNAPSHOT\\s+REPLICA|NOT\\s+SHARED|(?:PAGE|COLUMN)\\s+LOADABLE|SERIES\\s+KEY|PERIOD\\s+FOR\\s+SERIES|EQUIDISTANT(?:\\s+PIECEWISE)?|NOT\\s+EQUIDISTANT|MISSING\\s+ELEMENTS\\s+(?:NOT\\s+)?ALLOWED|SERIES\\s+REORGANIZE|CLUSTER\\s+BY|WITH\\s+SQL\\s+STATISTICS\\s+INTO|EXPORT\\s+INTO\\s+RDF\\s+FILE|IMPORT\\s+FROM\\s+RDF\\s+FILE|CANCEL\\s+ASYNC\\s+CALL|MEMBER\\s+OF)\\b"
          },
        ],
      },
    },
  });
}

/** The one scope shared by the function categories of `names` (a build error if they differ). */
function byScopeOf(model, names) {
  const scopes = new Set(
    names.map((n) => {
      const f = model.functions.find((fn) => fn.name === n);
      if (!f) throw new lib.CatalogError(`'${n}' is not a catalog function`);
      return model.categories.get(f.category).scope;
    })
  );
  if (scopes.size !== 1) throw new lib.CatalogError(`functions ${names.join(', ')} do not share one scope`);
  return [...scopes][0];
}

module.exports = { buildHanasqlGrammar, alternation, wordMatch, WORD_START, KEYWORD_ROLES };
