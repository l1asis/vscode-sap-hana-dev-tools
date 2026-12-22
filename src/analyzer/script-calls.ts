/**
 * The top-level `CALL` statements of an `.sql` script `[XSC]` `[XSA]` `[HDI]` `[CLOUD]`, which a client sends: the
 * callee's name and the arguments as written, for `HANA-LINT-410` (`sqlscript-calls.ts`), with the current schema of
 * the last `SET SCHEMA` before each and the names that the script creates, alters, drops or renames. The calls of
 * user-defined functions outside routines (`sqlscript-function-calls.ts`, §17.2) read the same facts.
 *
 * Spec: `docs/specs/diagnostics/type-rules.md` §11.5. Pure TypeScript, no VS Code dependency.
 */
import type { Token } from '../formatter/tokenizer';
import { scriptStatements } from './schema-script';
import { codeTokens, isName, splitTop, up } from './schema-tokens';
import { normalizeSqlScriptName, type SqlScriptCall, type SqlScriptCallArg, type SqlScriptRoutine, type SqlScriptSymbolTable } from './sqlscript-symbols';

/** Stands for the script around its top-level calls: no routine, no parameters, no `USING` aliases. */
export const SCRIPT: SqlScriptRoutine = { start: 0, end: 0, bodyStart: 0, name: '', qualifier: '', kind: 'do', parametersRead: true, inLibrary: false };

const isCode = (t: Token): boolean => t.type !== 'lineComment' && t.type !== 'blockComment';

/** The words between a DDL verb and the kind of the object: `CREATE OR REPLACE PUBLIC SYNONYM`, `CREATE COLUMN TABLE`. */
const MODIFIERS = /^(?:OR|REPLACE|PUBLIC|VIRTUAL|GLOBAL|LOCAL|TEMPORARY|HISTORY|COLUMN|ROW|PROJECTION|UNIQUE)$/;
const VERBS = /^(?:CREATE|ALTER|DROP|RENAME)$/;
const DDL_IN_STRING = /\b(?:CREATE|ALTER|DROP|RENAME)\b/i;

/** The last part of a normalized name after `::`, upper-cased: the key that the changed names are compared by. */
export function keyOf(name: string): string {
  const at = name.lastIndexOf('::');
  return (at >= 0 ? name.slice(at + 2) : name).toUpperCase();
}

/** The keys of the names that the DDL statements of `code` create, alter, drop or rename, at any depth. */
export function changedNames(code: readonly Token[], out: Set<string>): void {
  const nameAt = (i: number): void => {
    const t = code[i];
    if (!isName(t)) return;
    let j = i;
    while (code[j + 1]?.text === '.' && isName(code[j + 2])) j += 2;
    const last = code[j];
    // `a.b::c`: the part after `::` is glued to the name
    const glued = code[j + 1];
    out.add(keyOf(glued?.type === 'sysvar' && glued.start === last.end ? glued.text : normalizeSqlScriptName(last)));
  };
  for (let k = 0; k < code.length; k++) {
    const t = code[k];
    if (t.type === 'string' && DDL_IN_STRING.test(t.text)) {
      changedNames(codeTokens(t.text.slice(1, -1).replace(/''/g, "'")), out);
      continue;
    }
    if (!VERBS.test(up(t))) continue;
    let j = k + 1;
    while (MODIFIERS.test(up(code[j]))) j++;
    // the kind, then `IF [NOT] EXISTS`
    j++;
    if (up(code[j]) === 'IF') j += up(code[j + 1]) === 'NOT' ? 3 : 2;
    nameAt(j);
    // `RENAME <kind> <name> TO <name>`
    if (up(t) === 'RENAME') {
      let to = j;
      while (to < code.length && to < j + 8 && up(code[to]) !== 'TO') to++;
      if (up(code[to]) === 'TO') nameAt(to + 1);
    }
  }
}

/** The callee of `CALL <name>(` at `i`: its parts and the index of the `(`; `null` when the name does not read. */
function calleeAt(
  code: readonly Token[],
  i: number
): { parts: string[]; callee: string; library: string | null; nameStart: number; nameEnd: number; open: number } | null {
  const parts: string[] = [];
  let k = i;
  for (;;) {
    if (!isName(code[k])) return null;
    if (code[k + 1]?.text !== '.') break;
    parts.push(normalizeSqlScriptName(code[k]));
    k += 2;
  }
  if (parts.length > 2) return null;
  const last = code[k];
  const next = code[k + 1];
  // `"lib":member(`: a delimited library and the member glued to it
  if (last.type === 'qident' && next?.type === 'var' && next.start === last.end && code[k + 2]?.text === '(') {
    return { parts, callee: next.text.slice(1).toUpperCase(), library: normalizeSqlScriptName(last), nameStart: last.start, nameEnd: next.end, open: k + 2 };
  }
  if (next?.text !== '(') return null;
  const name = normalizeSqlScriptName(last);
  // `lib:member(` is one word
  const colon = last.type === 'word' ? name.lastIndexOf(':') : -1;
  if (colon >= 0 && (colon === 0 || colon === name.length - 1 || name.indexOf(':') !== colon)) return null;
  return {
    parts,
    callee: colon >= 0 ? name.slice(colon + 1) : name,
    library: colon >= 0 ? name.slice(0, colon) : null,
    nameStart: last.start,
    nameEnd: last.end,
    open: k + 1,
  };
}

/** A token of a client's placeholder (`&id`, `&&id`, `&1`, `${id}`), which may stand for any text. */
export const isPlaceholder = (t: Token): boolean => t.type !== 'string' && t.type !== 'qident' && (t.text.startsWith('&') || t.text.startsWith('$') || t.text === '{');

/**
 * The top-level calls of the script `table.text` whose callee the script does not change (type-rules.md §11.5), each
 * with `script` set: the current schema and whether it ends `WITH OVERVIEW`.
 */
export function scriptCalls(table: SqlScriptSymbolTable): SqlScriptCall[] {
  const code = table.tokens.filter(isCode);
  if (!code.some((t) => up(t) === 'CALL')) return [];
  let changed: Set<string> | undefined;
  let schema: string | undefined;
  const out: SqlScriptCall[] = [];
  for (const [k, end] of scriptStatements(code)) {
    const verb = up(code[k]);
    if (verb === 'SET' && up(code[k + 1]) === 'SCHEMA' && isName(code[k + 2])) {
      schema = normalizeSqlScriptName(code[k + 2]);
      continue;
    }
    if (verb !== 'CALL') continue;
    const name = calleeAt(code, k + 1);
    if (!name || name.open >= end) continue;
    let close = name.open;
    for (let depth = 0; close < end; close++) {
      if (code[close].text === '(') depth++;
      else if (code[close].text === ')' && --depth === 0) break;
    }
    if (close >= end) continue;
    if (code.slice(k, end).some(isPlaceholder)) continue;
    if (!changed) changedNames(code, (changed = new Set()));
    if (changed.has(keyOf(name.library ?? name.callee))) continue;
    const args: SqlScriptCallArg[] = splitTop(code, name.open + 1, close).map(([a0, b], index) => {
      let a = a0;
      let parameter: SqlScriptCallArg['parameter'] = null;
      if (isName(code[a]) && code[a + 1]?.text === '=>') {
        parameter = { name: normalizeSqlScriptName(code[a]), start: code[a].start, end: code[a].end };
        a += 2;
      }
      const value = a < b ? { start: code[a].start, end: code[b - 1].end } : { start: code[b - 1].end, end: code[b - 1].end };
      return { index, parameter, value };
    });
    // `p(1, )`: an empty last argument, as an empty one between two
    if (code[close - 1].text === ',') args.push({ index: args.length, parameter: null, value: { start: code[close - 1].end, end: code[close - 1].end } });
    let overview = false;
    for (let j = close + 1; j + 1 < end; j++) if (up(code[j]) === 'WITH' && up(code[j + 1]) === 'OVERVIEW') overview = true;
    out.push({
      callee: name.callee,
      qualifier: name.parts.join('.'),
      schema: name.parts.length > 0 ? name.parts[name.parts.length - 1] : null,
      libraryMember: name.library !== null,
      library: name.library,
      nameStart: name.nameStart,
      nameEnd: name.nameEnd,
      args,
      routine: SCRIPT,
      script: { ...(schema !== undefined ? { schema } : {}), overview },
    });
  }
  return out;
}
