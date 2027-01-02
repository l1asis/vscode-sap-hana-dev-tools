'use strict';
/**
 * The SAP HANA SQL / SQLScript word catalog: loader, validator, canonical serializer and code emitters.
 *
 * Sources of truth (spec: docs/specs/SPEC_RULES.md §2.C):
 *   - docs/specs/catalogs/sql-keywords.json     every non-function word, with its roles
 *   - docs/specs/catalogs/builtin-functions.json every built-in function, with its category
 *
 * Everything that knows SQL words is generated from these two files:
 *   - syntaxes/hanasql.tmLanguage.json (word alternations, via scripts/build-grammars.js)
 *   - src/formatter/keywords.ts          (scripts/build-keywords.js)
 *   - src/analyzer/keyword-sets.ts       (scripts/build-keywords.js)
 *   - src/sql/sql-catalog.ts             (scripts/build-sql-catalog.js)
 *
 * Dependency-free on purpose: the build scripts and the drift test both require this module.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const KEYWORDS_PATH = path.join(ROOT, 'docs', 'specs', 'catalogs', 'sql-keywords.json');
const FUNCTIONS_PATH = path.join(ROOT, 'docs', 'specs', 'catalogs', 'builtin-functions.json');

const PLATFORMS = ['XSC', 'XSA', 'HDI', 'CLOUD'];
const ROLE_GROUPS = ['lexical', 'context'];
const EMIT_MODULES = {
  analyzer: 'src/analyzer/keyword-sets.ts',
  formatter: 'src/formatter/keywords.ts',
};
const WORD_RE = /^[A-Z_][A-Z0-9_]*$/;
const ROLE_ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const CONST_RE = /^[A-Z][A-Z0-9_]*$/;
/** Regions that a function category or a use of a word can be limited to (spec: grammars/sql-sqlscript.md §3.4.1). */
const REGIONS = ['graph-body'];

const BARE_TAG_MESSAGE = 'a <name> in a text needs a code span, VS Code drops it as an HTML tag otherwise';

/** `true` when a Markdown text has something like `<name>` outside a code span (spec: SPEC_RULES.md §1 rule 9). */
function hasBareTag(text) {
  return typeof text === 'string' && /<\/?[a-zA-Z][^<>]*>/.test(text.replace(/(`+)[\s\S]*?\1/g, ''));
}

/** An element of a `when` pattern (spec: SPEC_RULES.md §C.1). */
const PATTERN_ELEMENT = /^(?:\.\.\.?|\*|\^|\(\)|[(),;.]|=>?|<=|<(?:name|string|number|operator)>|(?:::)?[A-Z_][A-Z0-9_]*(?:\/[A-Z_][A-Z0-9_]*)*)$/;

/** What is wrong with the `when` patterns of the word `name`, or null. */
function whenProblem(name, when) {
  if (!Array.isArray(when) || !when.length) return 'when must be a non-empty array of patterns';
  for (const pattern of when) {
    const elements = String(pattern).replace(/^!/, '').split(' ');
    const bad = elements.find((e) => !PATTERN_ELEMENT.test(e));
    if (bad !== undefined) return `'${pattern}': '${bad}' is no pattern element`;
    if (elements.lastIndexOf('^') > 0) return `'${pattern}': '^' comes first`;
    if (!elements.includes(name) && !elements.includes(`::${name}`)) return `'${pattern}' must name the word`;
  }
  return null;
}

/** What is wrong with the `forms` of the word `name`, or null. */
function formsProblem(name, forms) {
  if (!Array.isArray(forms) || forms.length < 2) return 'forms must be an array of two or more forms';
  for (const [i, form] of forms.entries()) {
    const at = `forms[${i}]`;
    const { syntax, description, region, when, ...rest } = form || {};
    if (Object.keys(rest).length) return `${at}: unknown key '${Object.keys(rest)[0]}'`;
    if (typeof syntax !== 'string' || !syntax) return `${at}: syntax must be a non-empty string`;
    if (typeof description !== 'string' || !description) return `${at}: description must be a non-empty string`;
    if (hasBareTag(description)) return `${at}: ${BARE_TAG_MESSAGE}`;
    if (region !== undefined && !REGIONS.includes(region)) return `${at}: unknown region '${region}'`;
    const problem = whenProblem(name, when);
    if (problem) return `${at}: ${problem}`;
  }
  return null;
}

class CatalogError extends Error {}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** Loads and validates both catalogs. Throws a CatalogError listing every problem found. */
function loadCatalog(raw = { keywords: readJson(KEYWORDS_PATH), functions: readJson(FUNCTIONS_PATH) }) {
  const errors = [];
  const fail = (msg) => errors.push(msg);

  // ---- roles ----------------------------------------------------------------------------------------------
  const roles = new Map();
  for (const [id, role] of Object.entries(raw.keywords.roles || {})) {
    if (!ROLE_ID_RE.test(id)) fail(`role id '${id}' must be kebab-case`);
    if (!ROLE_GROUPS.includes(role.group)) fail(`role '${id}': group must be one of ${ROLE_GROUPS.join(', ')}`);
    if (!role.description) fail(`role '${id}': description is required`);
    if (role.const !== undefined && !CONST_RE.test(role.const)) fail(`role '${id}': const '${role.const}' must be UPPER_SNAKE`);
    if ((role.emit || []).length && !role.const) fail(`role '${id}': emit needs a const name`);
    for (const m of role.emit || []) if (!EMIT_MODULES[m]) fail(`role '${id}': unknown emit module '${m}'`);
    if (role.order && !role.const) fail(`role '${id}': order needs a const name`);
    roles.set(id, { id, ...role, members: [] });
  }
  const constOwners = new Map();
  for (const role of roles.values()) {
    for (const m of role.emit || []) {
      const key = `${m}:${role.const}`;
      if (constOwners.has(key)) fail(`roles '${constOwners.get(key)}' and '${role.id}' both emit ${role.const} into ${m}`);
      constOwners.set(key, role.id);
    }
  }
  const roleOrder = [...roles.keys()];

  // ---- words ----------------------------------------------------------------------------------------------
  const words = new Map();
  for (const w of raw.keywords.words || []) {
    if (!WORD_RE.test(w.name || '')) fail(`word '${w.name}': names are upper-case SQL identifiers`);
    if (words.has(w.name)) fail(`word '${w.name}' is listed twice`);
    if (!Array.isArray(w.roles) || w.roles.length === 0) fail(`word '${w.name}': needs at least one role`);
    const seen = new Set();
    for (const r of w.roles || []) {
      if (!roles.has(r)) fail(`word '${w.name}': unknown role '${r}'`);
      if (seen.has(r)) fail(`word '${w.name}': role '${r}' is listed twice`);
      seen.add(r);
    }
    if (w.platforms !== undefined) {
      if (!Array.isArray(w.platforms) || w.platforms.length === 0) fail(`word '${w.name}': platforms must be a non-empty array`);
      for (const p of w.platforms || []) if (!PLATFORMS.includes(p)) fail(`word '${w.name}': unknown platform '${p}'`);
    }
    // Optional hover texts and facts (SPEC_RULES.md §C.1)
    for (const k of ['description', 'hintCategory']) {
      if (w[k] !== undefined && (typeof w[k] !== 'string' || !w[k])) fail(`word '${w.name}': ${k} must be a non-empty string`);
    }
    if (hasBareTag(w.description)) fail(`word '${w.name}': ${BARE_TAG_MESSAGE}`);
    if (w.syntax !== undefined && (!Array.isArray(w.syntax) || !w.syntax.length || w.syntax.some((s) => typeof s !== 'string' || !s))) {
      fail(`word '${w.name}': syntax must be a non-empty array of strings`);
    } else if (w.syntax?.length > 1) fail(`word '${w.name}': several forms go into 'forms', each with its place`);
    if (w.forms !== undefined) {
      const problem = w.syntax ? "has 'forms' or 'syntax', not both" : formsProblem(w.name, w.forms);
      if (problem) fail(`word '${w.name}': ${problem}`);
    }
    if (w.when !== undefined) {
      const problem = w.syntax ? whenProblem(w.name, w.when) : "'when' goes with 'syntax'";
      if (problem) fail(`word '${w.name}': ${problem}`);
    }
    if (w.deprecated !== undefined && w.deprecated !== true) fail(`word '${w.name}': deprecated is either true or absent`);
    if (w.hintCategory !== undefined && !(w.roles || []).includes('hint')) fail(`word '${w.name}': hintCategory needs the role 'hint'`);
    words.set(w.name, {
      name: w.name,
      roles: [...(w.roles || [])].sort((a, b) => roleOrder.indexOf(a) - roleOrder.indexOf(b)),
      platforms: w.platforms ? PLATFORMS.filter((p) => w.platforms.includes(p)) : PLATFORMS,
      ...(w.description ? { description: w.description } : {}),
      ...(w.hintCategory ? { hintCategory: w.hintCategory } : {}),
      ...(w.syntax ? { syntax: [...w.syntax] } : {}),
      ...(w.when ? { when: [...w.when] } : {}),
      ...(w.forms ? { forms: w.forms } : {}),
      ...(w.deprecated ? { deprecated: true } : {}),
      ...(w.source ? { source: w.source } : {}),
      ...(w.note ? { note: w.note } : {}),
    });
  }
  for (const w of words.values()) for (const r of w.roles) roles.get(r)?.members.push(w.name);
  for (const role of roles.values()) {
    role.members.sort();
    if (role.members.length === 0) fail(`role '${role.id}' has no words`);
    if (role.order) {
      const a = [...role.order].sort().join(' ');
      const b = role.members.join(' ');
      if (a !== b) fail(`role '${role.id}': order [${role.order.join(' ')}] must list exactly its words [${b}]`);
    }
  }

  // ---- artifact roots ---------------------------------------------------------------------------------------
  const artifactRoots = new Map();
  for (const [lang, list] of Object.entries(raw.keywords.artifactRoots || {})) {
    for (const w of list) if (!words.has(w)) fail(`artifactRoots.${lang}: '${w}' is not a catalog word`);
    artifactRoots.set(lang, [...list]);
  }

  // ---- functions --------------------------------------------------------------------------------------------
  const categories = new Map(Object.entries(raw.functions.categories || {}));
  for (const [id, c] of categories) {
    if (!ROLE_ID_RE.test(id)) fail(`function category '${id}' must be kebab-case`);
    if (!c.description) fail(`function category '${id}': description is required`);
    if (c.region !== undefined && !REGIONS.includes(c.region)) fail(`function category '${id}': unknown region '${c.region}'`);
    if (c.region !== undefined && !c.scope) fail(`function category '${id}': a region needs a scope`);
  }
  const functions = [];
  const fnKeys = new Set();
  for (const f of raw.functions.functions || []) {
    const key = `${f.library}:${f.name}`;
    if (fnKeys.has(key)) fail(`function ${key} is listed twice`);
    fnKeys.add(key);
    if (!WORD_RE.test(f.name || '')) fail(`function '${f.name}': names are upper-case SQL identifiers`);
    if (!categories.has(f.category)) fail(`function ${key}: unknown category '${f.category}'`);
    if (!Array.isArray(f.signatures) || f.signatures.length === 0) fail(`function ${key}: needs at least one signature`);
    for (const p of f.platforms || []) if (!PLATFORMS.includes(p)) fail(`function ${key}: unknown platform '${p}'`);
    if (hasBareTag(f.description) || hasBareTag(f.returnDescription)) fail(`function ${key}: ${BARE_TAG_MESSAGE}`);
    if (f.returnTypes !== undefined) {
      const entries = f.returnTypes && typeof f.returnTypes === 'object' ? Object.entries(f.returnTypes) : [];
      if (!entries.length || entries.some(([, type]) => typeof type !== 'string' || !type)) fail(`function ${key}: returnTypes must map input types to result types`);
      if (!f.params?.length) fail(`function ${key}: returnTypes needs a first parameter`);
    }
    if (f.confirmedReturnTypes !== undefined) {
      const types = f.confirmedReturnTypes;
      const entries = types && typeof types === 'object' && !Array.isArray(types) ? Object.entries(types) : null;
      if (!entries || entries.some(([, type]) => typeof type !== 'string' || !type)) fail(`function ${key}: confirmedReturnTypes must map input types to result types`);
      else if (entries.length > 1 && types['*'] !== undefined) fail(`function ${key}: '*' stands alone in confirmedReturnTypes`);
      else if (entries.length && types['*'] === undefined && !f.params?.length) fail(`function ${key}: confirmedReturnTypes by input type needs a first parameter`);
      if (!(f.platforms || []).includes('XSC')) fail(`function ${key}: confirmedReturnTypes are those of SAP HANA 2.0, which does not have the function`);
    }
    for (const p of f.params || []) {
      if (hasBareTag(p.description)) fail(`function ${key}: params '${p.name}': ${BARE_TAG_MESSAGE}`);
      if (p.accepts === undefined) continue;
      const ok = Array.isArray(p.accepts) && p.accepts.length > 0 && p.accepts.every((a) => typeof a === 'string' && a);
      if (!ok) fail(`function ${key}: params '${p.name}': accepts must be a non-empty list of names`);
      else if (p.accepts.includes('any') && p.accepts.length > 1) fail(`function ${key}: params '${p.name}': 'any' stands alone in accepts`);
    }
    functions.push(f);
  }

  if (errors.length) throw new CatalogError(`SQL catalog is invalid:\n  - ${errors.join('\n  - ')}`);
  return { raw, roles, roleOrder, words, artifactRoots, categories, functions };
}

// ---- queries --------------------------------------------------------------------------------------------------

/** Words having `roleId`, sorted. */
function wordsWithRole(model, roleId) {
  const role = model.roles.get(roleId);
  if (!role) throw new CatalogError(`unknown role '${roleId}'`);
  return role.members;
}

/** Global (non-library-member) function names of the given categories, sorted. */
function functionsInCategories(model, categoryIds) {
  const set = new Set(categoryIds);
  return [...new Set(model.functions.filter((f) => set.has(f.category)).map((f) => f.name))].sort();
}

/** Window functions (category `window`) none of whose signatures makes `OVER` optional (`[OVER (...)]`), sorted. */
function windowOnlyFunctionNames(model) {
  const optional = /\[\s*OVER\b/i;
  return [...new Set(model.functions.filter((f) => f.category === 'window' && !f.signatures.some((s) => optional.test(s))).map((f) => f.name))].sort();
}

/** Functions of kind `table-function` or with a `TABLE` return type, sorted. */
function tableFunctionNames(model) {
  return [...new Set(model.functions.filter((f) => f.kind === 'table-function' || /^TABLE\b/i.test(f.returnType || '')).map((f) => f.name))].sort();
}

/**
 * The clause syntax of each `regexpr-clause-call` function, read from its first `builtin-functions.json` signature
 * (`LOCATE_REGEXPR([<regex_position_start_or_after>] <pattern> [FLAG <flag>] IN <subject> ...)`): its clause words
 * (role `regexpr-clause`) in order, each required when it is outside `[ ... ]`, and the keyword values of the
 * placeholders (`values` of a param: `START | AFTER` before the first clause word is the prefix of the pattern,
 * `<numeric_literal> | ALL` after `OCCURRENCE` a keyword value of that clause).
 */
function regexprCallSyntax(model) {
  const clauseWords = new Set(wordsWithRole(model, 'regexpr-clause'));
  const out = [];
  for (const name of wordsWithRole(model, 'regexpr-clause-call')) {
    const f = model.functions.find((x) => x.name === name);
    if (!f) throw new CatalogError(`regexpr-clause-call '${name}' has no builtin-functions.json entry`);
    const sig = f.signatures[0];
    const body = sig.slice(sig.indexOf('(') + 1, sig.lastIndexOf(')'));
    const keywordValues = (param) => {
      const values = (f.params || []).find((p) => p.name === param)?.values ?? '';
      return values.replace(/<[^>]*>|'[^']*'/g, '').match(/\b[A-Z][A-Z_]+\b/g) ?? [];
    };
    const prefix = [];
    const clauses = [];
    let depth = 0;
    for (const m of body.matchAll(/\[|\]|<([^>]*)>|[A-Z][A-Z_]*/g)) {
      if (m[0] === '[') depth++;
      else if (m[0] === ']') depth--;
      else if (m[1] !== undefined) (clauses.length ? clauses[clauses.length - 1].values : prefix).push(...keywordValues(m[1]));
      else if (clauseWords.has(m[0])) clauses.push({ word: m[0], required: depth === 0, values: [] });
    }
    if (!clauses.length) throw new CatalogError(`regexpr-clause-call '${name}': no clause word in its signature`);
    out.push({ name, prefix, clauses });
  }
  return out;
}

function regexprCallSyntaxDecl(model) {
  const q = (w) => `'${w}'`;
  const rows = regexprCallSyntax(model).map(({ name, prefix, clauses }) => {
    const cs = clauses.map((c) => `      { word: ${q(c.word)}, required: ${c.required}, values: [${c.values.map(q).join(', ')}] },`).join('\n');
    return `  ${name}: {\n    prefix: [${prefix.map(q).join(', ')}],\n    clauses: [\n${cs}\n    ],\n  },`;
  });
  return (
    '/** One clause of a regular expression function: its word, whether it is required, and its keyword values (`OCCURRENCE ALL`). */\n' +
    'export interface RegexprClause {\n  readonly word: string;\n  readonly required: boolean;\n  readonly values: readonly string[];\n}\n\n' +
    '/**\n * Clause syntax of each `regexpr-clause-call` function, from its `builtin-functions.json` signature: the keywords that may\n' +
    ' * precede the pattern (`START | AFTER`) and its clauses in order (HANA-SYN-021 / 025 / 042).\n */\n' +
    'export const REGEXPR_CALL_SYNTAX: Readonly<Record<string, { readonly prefix: readonly string[]; readonly clauses: readonly RegexprClause[] }>> = {\n' +
    `${rows.join('\n')}\n};\n`
  );
}

/** Categories whose functions are highlighted as global calls (have a grammar scope and no region). */
function globalFunctionNames(model) {
  const cats = [...model.categories].filter(([, c]) => c.scope && !c.region).map(([id]) => id);
  return functionsInCategories(model, cats);
}

/** Ids of the function categories limited to grammar region `region` (`graph-body`). */
function regionCategories(model, region) {
  return [...model.categories].filter(([, c]) => c.region === region).map(([id]) => id);
}

/** A library constant (`LEVEL_INFO CONSTANT VARCHAR(7)`) or other name used without a call. */
function isConstantFunction(f) {
  const sig = f.signatures[0] || '';
  return /CONSTANT\b/i.test(sig) || !sig.includes('(');
}

/** The first role (registry order) of a word that carries a TextMate scope: its hover / completion class. */
function primaryScopedRole(model, word) {
  for (const r of word.roles) if (model.roles.get(r).scope) return model.roles.get(r);
  return null;
}

// ---- canonical serialization ------------------------------------------------------------------------------------

const ROLE_KEY_ORDER = ['group', 'const', 'emit', 'scope', 'format', 'description', 'context', 'source', 'order'];
const WORD_KEY_ORDER = ['name', 'roles', 'platforms', 'description', 'hintCategory', 'syntax', 'when', 'forms', 'deprecated', 'source', 'note'];

function orderKeys(obj, order) {
  const out = {};
  for (const k of order) if (obj[k] !== undefined) out[k] = obj[k];
  for (const k of Object.keys(obj)) if (!(k in out)) out[k] = obj[k];
  return out;
}

/** `{"a": "x", "b": ["y", "z"]}`: one JSON line with a space after each `:` and `,` outside the strings. */
function oneLine(value) {
  if (Array.isArray(value)) return `[${value.map(oneLine).join(', ')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${oneLine(v)}`).join(', ')}}`;
  return JSON.stringify(value);
}

/** The canonical text of sql-keywords.json: roles pretty-printed, one line per artifact and per word. */
function formatKeywordCatalog(model) {
  const lines = ['{'];
  if (model.raw.keywords.$comment) lines.push(`  "$comment": ${JSON.stringify(model.raw.keywords.$comment)},`);
  lines.push('  "roles": {');
  const roleIds = model.roleOrder;
  roleIds.forEach((id, i) => {
    const { members, id: _id, ...rest } = model.roles.get(id);
    const body = JSON.stringify(orderKeys(rest, ROLE_KEY_ORDER), null, 2).replace(/\n/g, '\n    ');
    lines.push(`    ${JSON.stringify(id)}: ${body}${i < roleIds.length - 1 ? ',' : ''}`);
  });
  lines.push('  },');
  lines.push('  "artifactRoots": {');
  const langs = [...model.artifactRoots.keys()];
  langs.forEach((lang, i) => {
    lines.push(`    ${JSON.stringify(lang)}: ${JSON.stringify(model.artifactRoots.get(lang))}${i < langs.length - 1 ? ',' : ''}`);
  });
  lines.push('  },');
  lines.push('  "words": [');
  const names = [...model.words.keys()].sort();
  names.forEach((name, i) => {
    const w = model.words.get(name);
    const out = orderKeys(
      {
        name: w.name,
        roles: w.roles,
        ...(w.platforms.length === PLATFORMS.length ? {} : { platforms: w.platforms }),
        ...(w.description ? { description: w.description } : {}),
        ...(w.hintCategory ? { hintCategory: w.hintCategory } : {}),
        ...(w.syntax ? { syntax: w.syntax } : {}),
        ...(w.when ? { when: w.when } : {}),
        ...(w.forms ? { forms: w.forms } : {}),
        ...(w.deprecated ? { deprecated: true } : {}),
        ...(w.source ? { source: w.source } : {}),
        ...(w.note ? { note: w.note } : {}),
      },
      WORD_KEY_ORDER
    );
    lines.push(`    ${oneLine(out)}${i < names.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]');
  lines.push('}');
  return lines.join('\n') + '\n';
}

const FUNCTION_KEY_ORDER = [
  'name',
  'library',
  'category',
  'kind',
  'receiverType',
  'platforms',
  'signatures',
  'params',
  'returnType',
  'returnTypes',
  'confirmedReturnTypes',
  'returnDescription',
  'description',
  'deterministic',
  'source',
];

/** The canonical text of builtin-functions.json: categories first, functions sorted by library then name. */
function formatFunctionCatalog(model) {
  const fns = [...model.functions]
    .sort((a, b) => a.library.localeCompare(b.library) || a.name.localeCompare(b.name))
    .map((f) => orderKeys(f, FUNCTION_KEY_ORDER));
  const out = {
    ...(model.raw.functions.$comment ? { $comment: model.raw.functions.$comment } : {}),
    categories: Object.fromEntries(model.categories),
    functions: fns,
  };
  return JSON.stringify(out, null, 2) + '\n';
}

// ---- TypeScript emitters ------------------------------------------------------------------------------------------

function fmtWords(words, indent = '  ', width = 110) {
  const lines = [];
  let cur = indent;
  for (const w of words) {
    const piece = `'${w}', `;
    if (cur.length + piece.length > width && cur.trim()) {
      lines.push(cur.trimEnd());
      cur = indent;
    }
    cur += piece;
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines.join('\n');
}

function setDecl(name, words, doc) {
  const comment = doc ? `/** ${doc} */\n` : '';
  return `${comment}export const ${name}: ReadonlySet<string> = new Set<string>([\n${fmtWords(words)}\n]);\n`;
}

function listDecl(name, words, doc) {
  const comment = doc ? `/** ${doc} */\n` : '';
  return `${comment}export const ${name}: readonly string[] = [\n${fmtWords(words)}\n];\n`;
}

function roleDoc(role) {
  const parts = [role.description];
  if (role.context) parts.push(`Context: ${role.context}`);
  parts.push(`Catalog role \`${role.id}\`.`);
  return parts.join(' ').replace(/\*\//g, '*\\/');
}

function emitRoleDecls(model, moduleId) {
  const out = [];
  for (const id of model.roleOrder) {
    const role = model.roles.get(id);
    if (!(role.emit || []).includes(moduleId)) continue;
    out.push(role.order ? listDecl(role.const, role.order, roleDoc(role)) : setDecl(role.const, role.members, roleDoc(role)));
  }
  return out;
}

const GENERATED_HEADER = (what) =>
  `// Generated by ${what} from docs/specs/catalogs/ (sql-keywords.json + builtin-functions.json).\n` +
  '// Do not hand-edit: change the catalog and run `npm run build:keywords`. Spec: docs/specs/SPEC_RULES.md §2.C.\n';

/** Formatter word classes + formatter context roles (src/formatter/keywords.ts). */
function emitFormatterKeywords(model) {
  const withFormat = (fmt) =>
    [...model.words.values()].filter((w) => w.roles.some((r) => model.roles.get(r).format === fmt)).map((w) => w.name);
  const KEYWORDS = withFormat('keyword');
  const TYPES = withFormat('type');
  const FUNCTIONS = globalFunctionNames(model);
  const RESERVED = wordsWithRole(model, 'reserved');
  const PROTECTED = [...new Set([...KEYWORDS, ...TYPES, ...FUNCTIONS, ...RESERVED, ...wordsWithRole(model, 'quote-protected')])].sort();
  const parts = [
    GENERATED_HEADER('scripts/build-keywords.js'),
    setDecl('KEYWORDS', KEYWORDS, 'Words the formatter cases as keywords in any position (roles with `format: "keyword"`).'),
    setDecl('FUNCTIONS', FUNCTIONS, 'Built-in function names the formatter cases as functions when followed by `(`.'),
    setDecl('TYPES', TYPES, 'Data type names (role `type`).'),
    setDecl('RESERVED', RESERVED, 'SAP HANA reserved words (role `reserved`).'),
    setDecl('PROTECTED', PROTECTED, 'Words whose double quotes `identifierQuotes: "removeUnnecessary"` must keep.'),
    setDecl('SYSTEM_WORDS', wordsWithRole(model, 'alter-system-word'), 'Words cased as keywords inside `ALTER SYSTEM` statements (role `alter-system-word`).'),
    setDecl('STATEMENT_NOUNS', wordsWithRole(model, 'statement-noun'), 'Object nouns cased as keywords near the start of a DDL statement (role `statement-noun`).'),
    ...emitRoleDecls(model, 'formatter'),
  ];
  return parts.join('\n');
}

/** Analyzer context roles + artifact roots + function-derived sets (src/analyzer/keyword-sets.ts). */
function emitAnalyzerKeywordSets(model) {
  const roots = [...model.artifactRoots]
    .map(([lang, list]) => `  ${lang}: [${list.map((w) => `'${w}'`).join(', ')}],`)
    .join('\n');
  const parts = [
    GENERATED_HEADER('scripts/build-keywords.js'),
    ...emitRoleDecls(model, 'analyzer'),
    setDecl(
      'CE_FUNCTIONS',
      functionsInCategories(model, ['calculation-engine']),
      'Calculation Engine plan operators (`builtin-functions.json` category `calculation-engine`) `[XSC]` `[XSA]` `[HDI]`.'
    ),
    setDecl(
      'CONVERSION_FUNCTIONS',
      functionsInCategories(model, ['conversion']),
      'Data type conversion functions (`builtin-functions.json` category `conversion`): HANA-PERF-013 / HANA-PERF-105.'
    ),
    setDecl(
      'AGGREGATE_FUNCTIONS',
      functionsInCategories(model, ['aggregate']),
      'Aggregate functions (`builtin-functions.json` category `aggregate`): a select list of only these returns one row (HANA-LINT-003).'
    ),
    setDecl(
      'WINDOW_FUNCTIONS',
      windowOnlyFunctionNames(model),
      'Functions that require a window specification (`builtin-functions.json` category `window`, `OVER` not optional): `OVER` after one of them starts the window, never an alias (HANA-SYN-025).'
    ),
    setDecl(
      'TABLE_FUNCTIONS',
      tableFunctionNames(model),
      'Built-in functions that return a table (`builtin-functions.json` kind `table-function`, or a `TABLE` return type): an assignment from one declares a table variable (type-rules.md `HANA-LINT-405`).'
    ),
    regexprCallSyntaxDecl(model),
    '/** Keywords that may start a headerless HDI design-time artifact, per language id (`artifactRoots`) `[HDI]`. */\n' +
      `export const HDI_ROOT_TARGETS: Readonly<Record<string, readonly string[]>> = {\n${roots}\n};\n`,
  ];
  return parts.join('\n');
}

module.exports = {
  ROOT,
  KEYWORDS_PATH,
  FUNCTIONS_PATH,
  PLATFORMS,
  REGIONS,
  EMIT_MODULES,
  CatalogError,
  loadCatalog,
  wordsWithRole,
  functionsInCategories,
  globalFunctionNames,
  regionCategories,
  isConstantFunction,
  primaryScopedRole,
  formatKeywordCatalog,
  formatFunctionCatalog,
  emitFormatterKeywords,
  emitAnalyzerKeywordSets,
};
