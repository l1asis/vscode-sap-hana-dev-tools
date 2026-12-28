'use strict';
/**
 * Writes a case-insensitive TextMate pattern without the option `(?i)`: `(?i)\bSET\b` becomes `\b[Ss][Ee][Tt]\b`.
 *
 * Both match the same ASCII text, but VS Code's regular expression engine needs about four times as long to compile the
 * pattern with the option. It compiles a pattern when a line first needs it, and VS Code stops coloring a line after
 * 500 ms (spec: docs/specs/grammars/sql-sqlscript.md §2.1). The rules are written with `(?i)`; scripts/build-grammars.js
 * rewrites them.
 */

const LETTER = /[A-Za-z]/;
/** An escape whose meaning the option changes: a back reference, a property or a character code. */
const UNSUPPORTED_ESCAPE = /[1-9kgpPxuco]/;

/** A letter or a range of letters of one case. */
const LETTERS = /^(?:[A-Z](?:-[A-Z])?|[a-z](?:-[a-z])?)$/;

const otherCase = (text) => (text < 'a' ? text.toLowerCase() : text.toUpperCase());

/** The content of a character class with both cases of its letters and ranges: `A-Z_` as `A-Za-z_`. */
function classOfBothCases(content) {
  const items = content.match(/\\[^]|[^\\]-[^\\]|[^]/g) ?? [];
  return [...new Set(items.flatMap((item) => (LETTERS.test(item) ? [item, otherCase(item)] : [item])))].join('');
}

/**
 * `source` without `(?i)`, which may open the pattern, and without `(?i:...)`. Throws on what it can't rewrite, so that
 * the build of the grammars fails instead of a color changing.
 */
function withoutCaseOption(source) {
  const fail = (what) => {
    throw new Error(`${what} can't be written without (?i): ${source.slice(0, 120)}`);
  };
  const leading = source.startsWith('(?i)');
  if (!leading && !source.includes('(?i')) return source;
  let ignoreCase = leading;
  let out = '';
  /** Whether the text around each open group ignores the case. */
  const groups = [];
  const TOKEN = /\\[^]|\[\^?((?:\\[^]|[^\]\\])+)\]|\((?:\?(?:<?[=!]|:|>|i:|[^]))?|[^]/g;
  TOKEN.lastIndex = leading ? 4 : 0;
  for (let m = TOKEN.exec(source); m; m = TOKEN.exec(source)) {
    const [token, content] = m;
    if (token.startsWith('\\')) {
      if (ignoreCase && UNSUPPORTED_ESCAPE.test(token[1])) fail(`The escape ${token}`);
      out += token;
    } else if (content !== undefined) {
      if (/(?<!\\)\[|&&/.test(content)) fail(`The nested character class ${token}`);
      if (ignoreCase && /[A-Z]-(?![A-Z])[^]|[a-z]-(?![a-z])[^]/.test(content)) fail(`The range in ${token}`);
      out += ignoreCase ? token.slice(0, token.indexOf(content)) + classOfBothCases(content) + ']' : token;
    } else if (token.startsWith('(')) {
      if (!/^\((?:\?(?:<?[=!]|:|>|i:))?$/.test(token)) fail(`The group ${token}`);
      groups.push(ignoreCase);
      if (token === '(?i:') ignoreCase = true;
      out += token === '(?i:' ? '(?:' : token;
    } else if (token === ')') {
      ignoreCase = groups.pop();
      out += token;
    } else {
      out += ignoreCase && LETTER.test(token) ? `[${token.toUpperCase()}${token.toLowerCase()}]` : token;
    }
  }
  return out;
}

/** A copy of a grammar whose patterns do without the option. */
function grammarWithoutCaseOption(node) {
  if (Array.isArray(node)) return node.map(grammarWithoutCaseOption);
  if (!node || typeof node !== 'object') return node;
  return Object.fromEntries(
    Object.entries(node).map(([key, value]) => [
      key,
      ['match', 'begin', 'end', 'while'].includes(key) && typeof value === 'string' ? withoutCaseOption(value) : grammarWithoutCaseOption(value),
    ])
  );
}

module.exports = { withoutCaseOption, grammarWithoutCaseOption };
