import { isKeyValueArtifact } from '../formatter/detect';
import { isClassicHdbrole } from '../formatter/hdbrole';
import type { SqlCompletionCandidate, SqlHoverResult } from './intellisense-core';
import { SQL_KEYWORDS_MAP } from './sql-catalog';
import { JSON_KEY_LANGUAGES, jsonFieldsAt, type ArtifactEnumValue, type ArtifactFieldSpec } from './json-artifact-keys';
import { typeFactsMarkdown } from './type-facts';

const isField = (name: string) => (f: ArtifactFieldSpec): boolean => f.name === name || !!f.aliases?.includes(name);

/** Design-time artifact languages with JSON / KV key completion and hover (`artifact-registry.md` IntelliSense column). */
export const ARTIFACT_INTELLISENSE_LANGUAGES: readonly string[] = [
  ...JSON_KEY_LANGUAGES,
  'hdbschema',
  'hdbti',
  'xshttpdest',
];

// Classic KV schemas

/** What a SQL type is, with its limits in SAP HANA XS Classic: the facts of its SQL card (sql-intellisense.md §2.10). */
function typeDescription(name: string): string | undefined {
  const entry = SQL_KEYWORDS_MAP[name];
  if (entry?.kind !== 'type' || !entry.platforms.includes('XSC')) return undefined;
  return [entry.description, typeFactsMarkdown(name, ['xsc'])].filter(Boolean).join('\n\n');
}

const KV_INDEX_TYPE: ArtifactFieldSpec = {
  name: 'indexType',
  detail: 'B_TREE | CPB_TREE',
  description: 'Kind of the index.',
  defaultSnippet: 'B_TREE;',
  enumValues: [
    { value: 'B_TREE', description: 'Standard B-tree index.' },
    { value: 'CPB_TREE', description: 'Compressed prefix B-tree index for string columns.', aliases: ['CPBTREE'] },
  ],
};
const KV_PRIMARY_KEY_COLUMNS: ArtifactFieldSpec = { name: 'pkcolumns', detail: 'string[]', description: 'Columns of the primary key.', defaultSnippet: '["$1"];' };

const KV_HDBTABLE_TOP: readonly ArtifactFieldSpec[] = [
  { name: 'table.schemaName', detail: 'string', description: 'Required. Schema of the table.', defaultSnippet: '"$1";', aliases: ['table.SchemaName'] },
  {
    name: 'table.tableType',
    detail: 'COLUMNSTORE | ROWSTORE',
    description: 'How the table is stored. Default `COLUMNSTORE`.',
    defaultSnippet: 'COLUMNSTORE;',
    enumValues: [
      { value: 'COLUMNSTORE', description: 'Stores the table by column (default).' },
      { value: 'ROWSTORE', description: 'Stores the table by row.' },
    ],
  },
  { name: 'table.temporary', detail: 'boolean', description: 'Session-local temporary table. Default `false`.', defaultSnippet: 'false;' },
  { name: 'table.public', detail: 'boolean', description: 'Public visibility. Default `true`.', defaultSnippet: 'false;' },
  {
    name: 'table.loggingType',
    detail: 'LOGGING | NOLOGGING',
    description: 'Whether changes of the table are logged. Default `LOGGING`.',
    defaultSnippet: 'LOGGING;',
    enumValues: [
      { value: 'LOGGING', description: 'Logs the changes of the table (default).' },
      { value: 'NOLOGGING', description: 'Does not log the changes of the table.' },
    ],
    aliases: ['table.tableLoggingType'],
  },
  { name: 'table.description', detail: 'string', description: 'Description of the table.', defaultSnippet: '"$1";' },
  { name: 'table.columns', detail: 'object[]', description: 'Required. Columns of the table, each `{ name = ...; sqlType = ...; }`.', defaultSnippet: '[\n  { name = "$1"; sqlType = NVARCHAR; length = 64; nullable = false; }\n];' },
  { name: 'table.indexes', detail: 'object[]', description: 'Secondary indexes of the table, each `{ name = ...; indexColumns = [...]; }`.', defaultSnippet: '[\n  { name = "$1"; unique = false; indexColumns = ["$2"]; }\n];' },
  { ...KV_PRIMARY_KEY_COLUMNS, name: 'table.primaryKey.pkcolumns' },
  { ...KV_INDEX_TYPE, name: 'table.primaryKey.indexType', description: 'Kind of the index of the primary key.' },
];

/** `table.primaryKey = { ... };` */
const KV_PRIMARY_KEY_FIELDS: readonly ArtifactFieldSpec[] = [KV_PRIMARY_KEY_COLUMNS, KV_INDEX_TYPE];

const KV_COLUMN_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'name', detail: 'string', description: 'Name of the column.', defaultSnippet: '"$1";' },
  {
    name: 'sqlType',
    detail: 'SQL data type',
    description: 'Data type of the column, without its length, precision or scale, which have fields of their own.',
    defaultSnippet: 'NVARCHAR;',
    enumValues: [
      'INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'DOUBLE', 'REAL',
      'BOOLEAN', 'VARCHAR', 'NVARCHAR', 'ALPHANUM', 'SHORTTEXT', 'CLOB', 'NCLOB',
      'BLOB', 'DATE', 'TIME', 'TIMESTAMP', 'SECONDDATE', 'VARBINARY',
    ].map((value) => ({ value, description: typeDescription(value)! })),
  },
  { name: 'length', detail: 'number', description: 'Maximum length of a character or binary type (`VARCHAR`, `NVARCHAR`, `VARBINARY`).', defaultSnippet: '64;' },
  { name: 'precision', detail: 'number', description: 'Number of digits of a `DECIMAL`.', defaultSnippet: '15;' },
  { name: 'scale', detail: 'number', description: 'Number of digits of a `DECIMAL` after the decimal point.', defaultSnippet: '2;' },
  { name: 'nullable', detail: 'boolean', description: 'Whether the column may be NULL.', defaultSnippet: 'true;' },
  { name: 'unique', detail: 'boolean', description: 'Whether every row needs a value of its own.', defaultSnippet: 'true;' },
  { name: 'defaultValue', detail: 'string', description: 'Value of the column when an `INSERT` gives none.', defaultSnippet: '"$1";' },
  { name: 'comment', detail: 'string', description: 'Description of the column.', defaultSnippet: '"$1";' },
];

const KV_INDEX_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'name', detail: 'string', description: 'Name of the index.', defaultSnippet: '"$1";' },
  { name: 'unique', detail: 'boolean', description: 'Allows each combination of the indexed values only once.', defaultSnippet: 'false;' },
  KV_INDEX_TYPE,
  {
    name: 'order',
    detail: 'ASC | DESC',
    description: 'Sort order of the index.',
    defaultSnippet: 'ASC;',
    enumValues: [
      { value: 'ASC', description: 'Ascending.' },
      { value: 'DESC', description: 'Descending.', aliases: ['DSC'] },
    ],
  },
  { name: 'indexColumns', detail: 'string[]', description: 'Indexed columns, in the order of the index.', defaultSnippet: '["$1"];' },
];

const KV_HDBVIEW_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'schema', detail: 'string', description: 'Target catalog schema owning the Classic view ([XSC]).', defaultSnippet: '"$1";' },
  { name: 'query', detail: 'string', description: 'Embedded SELECT query defining the view projection.', defaultSnippet: '"SELECT $1 FROM \\"$2\\"";' },
  { name: 'depends_on', detail: 'string[]', description: 'Repository object dependencies (`"pkg::Object"`).' },
  { name: 'depends_on_table', detail: 'string[]', description: 'Referenced repository `.hdbtable` artifacts.' },
  { name: 'depends_on_view', detail: 'string[]', description: 'Referenced repository `.hdbview` artifacts.' },
  { name: 'public', detail: 'boolean', description: 'Public visibility. Default `true`.', defaultSnippet: 'false;' },
];

const KV_HDBSEQUENCE_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'schema', detail: 'string', description: 'Target catalog schema owning the sequence ([XSC]).', defaultSnippet: '"$1";' },
  { name: 'increment_by', detail: 'number', description: 'Step increment added on each `NEXTVAL`.', defaultSnippet: '1;' },
  { name: 'start_with', detail: 'number', description: 'Initial starting value of the sequence.', defaultSnippet: '1;' },
  { name: 'minvalue', detail: 'number', description: 'Minimum sequence boundary value.' },
  { name: 'maxvalue', detail: 'number', description: 'Maximum sequence boundary value.' },
  { name: 'nomaxvalue', detail: 'boolean', description: 'Disables upper bound checking when `true`.' },
  { name: 'nominvalue', detail: 'boolean', description: 'Disables lower bound checking when `true`.' },
  { name: 'cycles', detail: 'boolean', description: 'Restarts sequence when reaching min/max boundary.' },
  { name: 'reset_by', detail: 'string', description: 'SQL SELECT query executed to reset sequence values on restart.' },
  { name: 'depends_on', detail: 'string[]', description: 'Repository dependencies referenced by `reset_by`.' },
  { name: 'depends_on_table', detail: 'string[]', description: 'Referenced repository `.hdbtable` dependencies.' },
  { name: 'depends_on_view', detail: 'string[]', description: 'Referenced repository `.hdbview` dependencies.' },
  { name: 'public', detail: 'boolean', description: 'Public visibility. Default `false`.' },
];

const KV_HDBSCHEMA_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'schema_name', detail: 'string', description: 'Catalog schema name created on repository activation ([XSC]).', defaultSnippet: '"$1";' },
];

const KV_HDBTI_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'import', detail: 'object[]', description: 'Array of CSV-to-table import configuration entries.', defaultSnippet: '[\n  {\n    table = "$1";\n    file = "$2";\n    header = true;\n    delimField = ",";\n  }\n];' },
  { name: 'table', detail: 'string', description: 'Target table of the catalog; needs `schema`.', defaultSnippet: '"$1";' },
  { name: 'schema', detail: 'string', description: 'Schema of the target `table`.', defaultSnippet: '"$1";' },
  { name: 'hdbtable', detail: 'string', description: 'Target table of a `.hdbtable` file (`"pkg::Table"`).', defaultSnippet: '"$1";' },
  { name: 'cdstable', detail: 'string', description: 'Target CDS `.hdbdd` entity (`"pkg::Context.Entity"`).', defaultSnippet: '"$1";' },
  { name: 'file', detail: 'string', description: 'Source `.csv` repository artifact (`"pkg:data.csv"`).', defaultSnippet: '"$1";' },
  { name: 'header', detail: 'boolean', description: 'Indicates whether the CSV first line is a column header.', defaultSnippet: 'true;' },
  { name: 'delimField', detail: 'string', description: 'CSV column delimiter character (e.g. `","`, `";"`).', defaultSnippet: '",";' },
  { name: 'delimEnclosing', detail: 'string', description: 'Quote character enclosing CSV field values.', defaultSnippet: '"\\"";' },
  { name: 'distinguishEmptyFromNull', detail: 'boolean', description: 'Distinguishes empty strings `""` from SQL NULL.' },
  { name: 'useHeaderNames', detail: 'boolean', description: 'Maps CSV header column names directly to target table columns.', defaultSnippet: 'true;' },
  { name: 'keys', detail: 'string[]', description: 'Key filters limiting rows deleted/reloaded on `.hdbti` reactivation.' },
];

const KV_XSHTTPDEST_FIELDS: readonly ArtifactFieldSpec[] = [
  { name: 'host', detail: 'string', description: 'Required. Host name of the HTTP destination ([XSC]).', defaultSnippet: '"$1";' },
  { name: 'port', detail: 'number', description: 'Required. Port of the HTTP destination.', defaultSnippet: '443;' },
  { name: 'description', detail: 'string', description: 'Short description. Default `""`.', defaultSnippet: '"$1";' },
  { name: 'useSSL', detail: 'boolean', description: 'Secures outbound connections with SSL (HTTPS). Default `false`.', defaultSnippet: 'true;' },
  {
    name: 'sslAuth',
    detail: 'client | anonymous',
    description: 'SSL authentication with `useSSL = true`. Default `client`.',
    defaultSnippet: 'client;',
    enumValues: [
      { value: 'client', description: 'Trust-store entry required (default).' },
      { value: 'anonymous', description: 'Built-in key; no trust store, no SSL authentication.' },
    ],
  },
  { name: 'sslHostCheck', detail: 'boolean', description: 'Certificate subject must match `host`. Default `true`.', defaultSnippet: 'true;' },
  { name: 'pathPrefix', detail: 'string', description: 'Prefix added to the request path. Default `""`.', defaultSnippet: '"/";' },
  {
    name: 'authType',
    detail: 'string',
    description: 'Outbound authentication. Default `none`.',
    defaultSnippet: 'none;',
    enumValues: [
      { value: 'none', description: 'No authentication (default).' },
      { value: 'basic', description: 'User name and password.' },
      { value: 'AssertionTicket', description: 'SAP assertion ticket SSO to a remote ABAP system (`remoteSID`, `remoteClient`).' },
      { value: 'SamlAssertion', description: 'SAML assertion (`samlProvider`, `samlACS`, `samlAttributes`, `samlNameId`).' },
      { value: 'SamlAssertionPropagation', description: 'Propagates the SAML assertion of the logged-on user.' },
    ],
  },
  { name: 'samlProvider', detail: 'string', description: 'SAML identity provider (`authType = SamlAssertion`).' },
  { name: 'samlACS', detail: 'string', description: 'How the SAML response is sent: `""` (POST parameter), a URL path, `"header"`, `"parameter:assertion"`.' },
  { name: 'samlAttributes', detail: 'string', description: 'Additional SAML attributes: `"name1=<property>&name2=<property>"`.' },
  { name: 'samlNameId', detail: 'string[]', description: 'Name-ID mappings: `"email"`, `"unspecified"`.' },
  {
    name: 'proxyType',
    detail: 'none | http | socks',
    description: 'Proxy used to resolve the host. Default `none`.',
    defaultSnippet: 'none;',
    enumValues: [
      { value: 'none', description: 'No proxy (default).' },
      { value: 'http', description: 'HTTP proxy (`proxyHost`, `proxyPort`).' },
      { value: 'socks', description: 'SOCKS proxy (`proxyHost`, `proxyPort`).' },
    ],
  },
  { name: 'proxyHost', detail: 'string', description: 'Proxy host name. Default `""`.' },
  { name: 'proxyPort', detail: 'number', description: 'Proxy port. Default `0`.' },
  { name: 'useProxy', detail: 'boolean', description: 'Older proxy switch.', deprecated: 'Use `proxyType`.' },
  { name: 'timeout', detail: 'number', description: 'Connect timeout in milliseconds. Default `-1` (no limit; the 300 s request-session timeout still applies).', defaultSnippet: '5000;' },
  { name: 'remoteSID', detail: 'string', description: 'SID of the remote ABAP system (`authType = AssertionTicket`).' },
  { name: 'remoteClient', detail: 'string', description: 'Client of the remote ABAP system (`authType = AssertionTicket`).' },
  { name: 'oAuthAppConfigPackage', detail: 'string', description: 'Package of the `.xsoauthappconfig`.' },
  { name: 'oAuthAppConfig', detail: 'string', description: 'Name of the `.xsoauthappconfig` used by this destination.' },
  { name: 'modifies', detail: 'path', description: 'Extension files only: `modifies pkg.path:dest.xshttpdest;` names the destination to extend.' },
];

interface JsonFrame {
  readonly type: 'object' | 'array';
  activeKey: string | null;
  expectingValue: boolean;
}

interface JsonCursorContext {
  readonly inComment: boolean;
  readonly inString: boolean;
  readonly quoteStart: number;
  readonly typedPrefix: string;
  /** The keys around the object of the position, from the root; lists have none. */
  readonly path: readonly string[];
  readonly currentPropertyKey: string | null;
  readonly isValuePosition: boolean;
}

function getJsonCursorContext(text: string, offset: number): JsonCursorContext {
  const stack: JsonFrame[] = [];
  let i = 0;
  let inComment = false;
  let inString = false;
  let quoteStart = -1;
  let lastParsedString: string | null = null;
  // a value without a comma after it: the next string is a key, as `.xssqlcc` files have it
  let afterValue = false;

  while (i < offset) {
    const c = text[i];
    const next = text[i + 1] ?? '';

    if (c === '/' && next === '/') {
      i += 2;
      while (i < offset && text[i] !== '\n') i++;
      if (i >= offset && text[i - 1] !== '\n') inComment = true;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      let closed = false;
      while (i < offset) {
        if (text[i] === '*' && text[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) inComment = true;
      continue;
    }
    if (c === '"') {
      const start = i;
      const object = stack[stack.length - 1];
      if (afterValue && object?.type === 'object') object.expectingValue = false;
      i++;
      let closed = false;
      while (i < offset) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          closed = true;
          lastParsedString = text.slice(start + 1, i);
          i++;
          break;
        }
        i++;
      }
      if (!closed) {
        inString = true;
        quoteStart = start;
      } else {
        const top = stack[stack.length - 1];
        if (top && top.type === 'object' && !top.expectingValue) {
          top.activeKey = lastParsedString;
        }
        afterValue = top?.expectingValue === true;
      }
      continue;
    }

    if (/\S/.test(c)) afterValue = c === '}' || c === ']' || (/\w/.test(c) && stack[stack.length - 1]?.expectingValue === true);
    if (c === '{') {
      stack.push({ type: 'object', activeKey: null, expectingValue: false });
    } else if (c === '[') {
      stack.push({ type: 'array', activeKey: null, expectingValue: true });
    } else if (c === '}' || c === ']') {
      stack.pop();
    } else if (c === ':') {
      const top = stack[stack.length - 1];
      if (top && top.type === 'object') {
        top.expectingValue = true;
      }
    } else if (c === ',') {
      const top = stack[stack.length - 1];
      if (top && top.type === 'object') {
        top.activeKey = null;
        top.expectingValue = false;
      }
    }
    i++;
  }

  const typedPrefix = inString
    ? text.slice(quoteStart + 1, offset)
    : /([a-zA-Z0-9_.$]*)$/.exec(text.slice(0, offset))?.[1] ?? '';

  const top = stack[stack.length - 1];
  const prev = stack.length >= 2 ? stack[stack.length - 2] : undefined;

  let holder = stack.length - 1;
  while (holder >= 0 && stack[holder].type === 'array') holder--;
  const path = stack.slice(0, Math.max(holder, 0)).flatMap((f) => (f.type === 'object' ? [f.activeKey ?? ''] : []));

  return {
    inComment,
    inString,
    quoteStart,
    typedPrefix,
    path,
    currentPropertyKey: top?.type === 'object' && top.expectingValue ? top.activeKey : top?.type === 'array' ? prev?.activeKey ?? null : null,
    isValuePosition: Boolean((top?.type === 'object' && top.expectingValue) || top?.type === 'array'),
  };
}

function toJsonFieldCompletions(
  fields: readonly ArtifactFieldSpec[],
  ctx: JsonCursorContext,
  offset: number
): readonly SqlCompletionCandidate[] {
  const lower = ctx.typedPrefix.toLowerCase();
  const candidates: SqlCompletionCandidate[] = [];

  for (const f of fields) {
    if (lower && !f.name.toLowerCase().startsWith(lower)) continue;
    const insertText = ctx.inString
      ? f.name
      : `"${f.name}": ${f.defaultSnippet ?? '"$1"'}`;
    const isSnippet = !ctx.inString && Boolean((f.defaultSnippet ?? '"$1"').includes('$1'));
    candidates.push({
      label: f.name,
      insertText,
      ...(isSnippet ? { isSnippet: true } : {}),
      kind: 'keyword',
      detail: f.detail,
      documentation: f.deprecated ? `**@deprecated** ${f.deprecated}\n\n${f.description}` : f.description,
      ...(f.deprecated ? { deprecated: f.deprecated } : {}),
      sortPrefix: '0',
      ...(ctx.inString ? { replaceStart: ctx.quoteStart + 1, replaceEnd: offset } : {}),
    });
  }
  return candidates;
}

function toEnumValueCompletions(
  values: readonly ArtifactEnumValue[],
  typedPrefix: string,
  quoteStart: number,
  inString: boolean,
  offset: number,
  wrapQuotes = true
): readonly SqlCompletionCandidate[] {
  const lower = typedPrefix.toLowerCase();
  return values
    .filter((v) => !lower || v.value.toLowerCase().startsWith(lower))
    .map((v) => ({
      label: v.value,
      insertText: inString || !wrapQuotes ? v.value : `"${v.value}"`,
      kind: 'constant' as const,
      detail: 'allowed value',
      documentation: v.deprecated ? `**@deprecated** ${v.deprecated}\n\n${v.description}` : v.description,
      ...(v.deprecated ? { deprecated: v.deprecated } : {}),
      sortPrefix: '0',
      ...(inString ? { replaceStart: quoteStart + 1, replaceEnd: offset } : {}),
    }));
}

function getJsonArtifactCompletions(
  languageId: string,
  text: string,
  offset: number
): readonly SqlCompletionCandidate[] {
  const ctx = getJsonCursorContext(text, offset);
  if (ctx.inComment) return [];

  const scopeFields = jsonFieldsAt(languageId, ctx.path);

  if (ctx.isValuePosition && ctx.currentPropertyKey) {
    const matchedField = scopeFields.find((f) => f.name === ctx.currentPropertyKey);
    if (matchedField?.enumValues) {
      return toEnumValueCompletions(
        matchedField.enumValues,
        ctx.typedPrefix,
        ctx.quoteStart,
        ctx.inString,
        offset,
        true
      );
    }
    return [];
  }

  return toJsonFieldCompletions(scopeFields, ctx, offset);
}

function extractStringAtOffset(text: string, offset: number): { value: string; start: number; end: number } | null {
  let i = offset;
  while (i > 0 && text[i - 1] !== '"' && text[i - 1] !== '\n') i--;
  if (i === 0 || text[i - 1] !== '"') return null;
  const start = i - 1;
  let j = offset;
  while (j < text.length && text[j] !== '"' && text[j] !== '\n') j++;
  if (j >= text.length || text[j] !== '"') return null;
  return { value: text.slice(start + 1, j), start, end: j + 1 };
}

function getJsonArtifactHover(languageId: string, text: string, offset: number): SqlHoverResult | null {
  const ctx = getJsonCursorContext(text, offset);
  if (ctx.inComment) return null;
  const span = extractStringAtOffset(text, offset);
  if (!span) return null;

  const at = getJsonCursorContext(text, span.start + 1);
  const fields = jsonFieldsAt(languageId, at.path);
  if (!at.isValuePosition) {
    const field = fields.find(isField(span.value));
    return field ? { markdown: hoverCard('json', `"${span.value}": ${field.detail}`, field), start: span.start, end: span.end } : null;
  }
  const value = fields.find((f) => f.name === at.currentPropertyKey)?.enumValues?.find((v) => v.value === span.value);
  return value ? { markdown: hoverCard('json', `"${value.value}"`, value), start: span.start, end: span.end } : null;
}

function hoverCard(language: string, code: string, { description, deprecated }: { readonly description: string; readonly deprecated?: string }): string {
  return [`\`\`\`${language}\n${code}\n\`\`\``, deprecated ? `**@deprecated** ${deprecated}` : '', description].filter(Boolean).join('\n\n');
}

/** The key whose list or struct holds the position (`table.columns`), and the key whose value it is in; `null` for none. */
interface KvPlace {
  readonly container: string | null;
  readonly key: string | null;
}

function kvPlaceAt(text: string, offset: number): KvPlace {
  const open: (string | null)[] = [];
  let key: string | null = null;
  let word = '';
  // a string, a comment, a word or a sign
  for (const m of text.slice(0, offset).matchAll(/"(?:\\[\s\S]|[^"\\])*"?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|[a-zA-Z_][a-zA-Z0-9_.]*|[=;{}[\]]/g)) {
    const t = m[0];
    if (t === '=') key = word;
    else if (t === ';') key = null;
    else if (t === '[' || t === '{') {
      open.push(key);
      key = null;
    } else if (t === ']' || t === '}') key = open.pop() ?? null;
    else if (/^[a-zA-Z_]/.test(t)) word = t;
  }
  const container = [...open].reverse().find((k) => k !== null) ?? null;
  return { container, key: key ?? open[open.length - 1] ?? null };
}

function scanKvCommentAndString(text: string, offset: number): boolean {
  let i = 0;
  while (i < offset) {
    const c = text[i];
    const next = text[i + 1] ?? '';
    if (c === '/' && next === '/') {
      i += 2;
      while (i < offset && text[i] !== '\n') i++;
      if (i >= offset && text[i - 1] !== '\n') return true;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      let closed = false;
      while (i < offset) {
        if (text[i] === '*' && text[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return true;
      continue;
    }
    if (c === '"') {
      i++;
      let closed = false;
      while (i < offset) {
        if (text[i] === '\\') {
          i += 2;
          continue;
        }
        if (text[i] === '"') {
          closed = true;
          i++;
          break;
        }
        i++;
      }
      if (!closed) return true;
      continue;
    }
    i++;
  }
  return false;
}

function resolveKvFieldsForContext(languageId: string, container: string | null): readonly ArtifactFieldSpec[] {
  if (languageId === 'hdbtable' || languageId === 'hdbstructure') {
    if (container === null) return KV_HDBTABLE_TOP;
    if (/(?:^|\.)columns$/.test(container)) return KV_COLUMN_FIELDS;
    if (/(?:^|\.)indexes$/.test(container)) return KV_INDEX_FIELDS;
    return /(?:^|\.)primaryKey$/.test(container) ? KV_PRIMARY_KEY_FIELDS : [];
  }
  if (languageId === 'hdbview') return KV_HDBVIEW_FIELDS;
  if (languageId === 'hdbsequence') return KV_HDBSEQUENCE_FIELDS;
  if (languageId === 'hdbschema') return KV_HDBSCHEMA_FIELDS;
  if (languageId === 'hdbti') return KV_HDBTI_FIELDS;
  if (languageId === 'xshttpdest') return KV_XSHTTPDEST_FIELDS;
  return [];
}

function getKvArtifactCompletions(
  languageId: string,
  text: string,
  offset: number
): readonly SqlCompletionCandidate[] {
  if (scanKvCommentAndString(text, offset)) return [];

  const before = text.slice(0, offset);
  const assignMatch = /([a-zA-Z_][a-zA-Z0-9_.]*)\s*=\s*([a-zA-Z0-9_]*)$/.exec(before);
  if (assignMatch) {
    const key = assignMatch[1];
    const valuePrefix = assignMatch[2] ?? '';
    const enums = resolveKvFieldsForContext(languageId, kvPlaceAt(text, offset).container).find(isField(key))?.enumValues;
    if (enums) {
      return toEnumValueCompletions(enums, valuePrefix, offset - valuePrefix.length, false, offset, false);
    }
    return [];
  }

  const keyPrefixMatch = /([a-zA-Z_][a-zA-Z0-9_.]*)$/.exec(before);
  const prefix = keyPrefixMatch ? keyPrefixMatch[1] : '';
  const replaceStart = offset - prefix.length;
  const lower = prefix.toLowerCase();
  const fields = resolveKvFieldsForContext(languageId, kvPlaceAt(text, offset).container);

  return fields
    .filter((f) => !lower || f.name.toLowerCase().startsWith(lower))
    .map((f) => ({
      label: f.name,
      insertText: f.defaultSnippet ? `${f.name} = ${f.defaultSnippet}` : `${f.name} = $1;`,
      isSnippet: Boolean((f.defaultSnippet ?? '$1').includes('$1')),
      kind: 'keyword' as const,
      detail: f.detail,
      documentation: f.description,
      sortPrefix: '0',
      replaceStart,
      replaceEnd: offset,
    }));
}

function getKvArtifactHover(languageId: string, text: string, offset: number): SqlHoverResult | null {
  if (scanKvCommentAndString(text, offset)) return null;
  const keyRe = /[a-zA-Z0-9_.]/;
  let start = offset;
  let end = offset;
  while (start > 0 && keyRe.test(text[start - 1])) start--;
  while (end < text.length && keyRe.test(text[end])) end++;
  if (start === end) return null;

  const ident = text.slice(start, end);
  const { container, key } = kvPlaceAt(text, start);
  const fields = resolveKvFieldsForContext(languageId, container);
  if (key === null || /^\s*=/.test(text.slice(end))) {
    const field = fields.find(isField(ident));
    return field ? { markdown: hoverCard('ini', `${ident}: ${field.detail}`, field), start, end } : null;
  }
  const property = fields.find(isField(key));
  const value = property?.enumValues?.find((v) => v.value === ident || v.aliases?.includes(ident));
  const description = value?.description ?? (property?.name === 'sqlType' ? typeDescription(ident) : undefined);
  return description !== undefined ? { markdown: hoverCard('ini', ident, { ...value, description }), start, end } : null;
}

const JSON_CONFIG_LANGUAGES = new Set(JSON_KEY_LANGUAGES.filter((l) => l !== 'hdbrole'));

export function isDesignTimeConfigOrKvMode(languageId: string, text: string): boolean {
  if (JSON_CONFIG_LANGUAGES.has(languageId)) {
    return true;
  }
  if (languageId === 'hdbrole') {
    return !isClassicHdbrole(text);
  }
  return isKeyValueArtifact(languageId, text);
}

export function getArtifactCompletions(
  languageId: string,
  text: string,
  offset: number
): readonly SqlCompletionCandidate[] {
  if (JSON_CONFIG_LANGUAGES.has(languageId) || (languageId === 'hdbrole' && !isClassicHdbrole(text))) {
    return getJsonArtifactCompletions(languageId, text, offset);
  }
  if (isKeyValueArtifact(languageId, text)) {
    return getKvArtifactCompletions(languageId, text, offset);
  }
  return [];
}

export function getArtifactHover(
  languageId: string,
  text: string,
  offset: number
): SqlHoverResult | null {
  if (JSON_CONFIG_LANGUAGES.has(languageId) || (languageId === 'hdbrole' && !isClassicHdbrole(text))) {
    return getJsonArtifactHover(languageId, text, offset);
  }
  if (isKeyValueArtifact(languageId, text)) {
    return getKvArtifactHover(languageId, text, offset);
  }
  return null;
}
