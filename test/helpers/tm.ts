/**
 * TextMate tokenizer for tests, on the engine VS Code runs: vscode-textmate with the Oniguruma regular expressions of
 * vscode-oniguruma. Like VS Code, it matches each line with its trailing `\n`.
 *
 * Loading the engine is asynchronous (WASM, grammar registry) and `tokenize` is not: `loadGrammars()` must have finished
 * before a test tokenizes. `npm test` does this with `node --import ./out/test/helpers/tm-preload.mjs`.
 */
import * as fs from 'fs';
import * as path from 'path';
import { INITIAL, Registry, type IGrammar, type IRawGrammar, type StateStack } from 'vscode-textmate';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';

export interface TmCapture {
  name?: string;
}

export type TmCaptureMap = Record<string, TmCapture>;

export interface TmRule {
  name?: string;
  contentName?: string;
  match?: string;
  begin?: string;
  end?: string;
  patterns?: TmRule[];
  include?: string;
  captures?: TmCaptureMap;
  beginCaptures?: TmCaptureMap;
  endCaptures?: TmCaptureMap;
}

export interface TmGrammar {
  name?: string;
  scopeName: string;
  injectionSelector?: string;
  patterns?: TmRule[];
  repository?: Record<string, TmRule>;
}

export interface TmToken {
  text: string;
  scopes: string[];
}

const dir = fs.existsSync(path.join(__dirname, '..', '..', 'syntaxes'))
  ? path.join(__dirname, '..', '..', 'syntaxes')
  : path.join(__dirname, '..', '..', '..', 'syntaxes');

export const grammars: Record<string, TmGrammar> = {};
for (const f of fs.readdirSync(dir)) {
  const g = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as TmGrammar;
  grammars[g.scopeName] = g;
}

const rootDir = path.dirname(dir);
const pkgJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')) as {
  contributes?: { grammars?: Array<{ scopeName: string; injectTo?: string[] }> };
};
const injectionsByScope: Record<string, string[]> = {};
for (const entry of pkgJson.contributes?.grammars ?? []) {
  for (const targetScope of entry.injectTo ?? []) {
    (injectionsByScope[targetScope] ??= []).push(entry.scopeName);
  }
}

// VS Code ships source.json; a tiny stand-in is enough for the tests
grammars['source.json'] = {
  scopeName: 'source.json',
  patterns: [{ name: 'string.quoted.double.json', begin: '"', end: '"' }],
};

grammars['source.js'] = {
  scopeName: 'source.js',
  patterns: [
    { name: 'comment.line.double-slash.js', match: '//.*$' },
    { name: 'comment.block.js', begin: '/\\*', end: '\\*/' },
    { name: 'string.quoted.double.js', begin: '"', end: '"', patterns: [{ name: 'constant.character.escape.js', match: '\\\\.' }] },
    { name: 'string.quoted.single.js', begin: "'", end: "'", patterns: [{ name: 'constant.character.escape.js', match: '\\\\.' }] },
    { name: 'meta.block.js', begin: '\\{', end: '\\}', patterns: [{ include: '$self' }] },
    { name: 'meta.parens.js', begin: '\\(', end: '\\)', patterns: [{ include: '$self' }] },
    { name: 'keyword.control.js', match: '\\b(?:var|let|const|function|return|if|else|for|while|new|try|catch|throw)\\b' },
    { name: 'support.function.js', match: '\\b[A-Za-z_]\\w*(?=\\s*\\()' },
  ],
};

// VS Code ships source.r (R language basics). The stand-in keeps the rules of that grammar that meet the end of the
// R body region (sql-sqlscript.md §3.4.2): comments and strings, which hide `END`; `;` matched alone, which ties with
// the region end before `; END;`; and round brackets, a nested region that includes source.r
grammars['source.r'] = {
  scopeName: 'source.r',
  patterns: [
    { name: 'comment.line.number-sign.r', match: '#.*$' },
    { name: 'string.quoted.double.r', begin: '"', end: '"', patterns: [{ name: 'constant.character.escape.r', match: '\\\\.' }] },
    { name: 'string.quoted.single.r', begin: "'", end: "'", patterns: [{ name: 'constant.character.escape.r', match: '\\\\.' }] },
    { name: 'punctuation.terminator.semicolon.r', match: ';' },
    { begin: '\\(', end: '\\)', patterns: [{ include: 'source.r' }] },
  ],
};

grammars['text.xml'] = {
  scopeName: 'text.xml',
  patterns: [{ name: 'meta.tag.xml', begin: '<', end: '>' }],
};

const loaded = new Map<string, IGrammar>();
let loading: Promise<void> | undefined;

/** Loads every grammar above into one vscode-textmate registry; `tokenize` works once the promise resolves. */
export function loadGrammars(): Promise<void> {
  loading ??= (async () => {
    await loadWASM(fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm')));
    const missing = new Set<string>();
    const registry = new Registry({
      onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
      loadGrammar: async (scopeName) => {
        const g = grammars[scopeName];
        if (!g) missing.add(scopeName);
        return (g as unknown as IRawGrammar | undefined) ?? null;
      },
      getInjections: (scopeName) => injectionsByScope[scopeName],
    });
    for (const scopeName of Object.keys(grammars)) {
      const g = await registry.loadGrammar(scopeName);
      if (!g) throw new Error('cannot load grammar ' + scopeName);
      loaded.set(scopeName, g);
    }
    // a grammar that includes a scope without a grammar here would leave that region untested
    if (missing.size > 0) throw new Error('unknown grammar ' + [...missing].join(', '));
  })();
  return loading;
}

export function tokenize(scopeName: string, text: string): TmToken[] {
  if (!grammars[scopeName]) throw new Error('no grammar ' + scopeName);
  const g = loaded.get(scopeName);
  if (!g) throw new Error('grammars not loaded: run the tests with `node --import ./out/test/helpers/tm-preload.mjs`');
  let state: StateStack = INITIAL;
  const all: TmToken[] = [];
  for (const line of text.split(/\r?\n/)) {
    const r = g.tokenizeLine(line, state);
    for (const t of r.tokens) {
      const tokenText = line.slice(t.startIndex, t.endIndex);
      if (tokenText) all.push({ text: tokenText, scopes: [...t.scopes] });
    }
    all.push({ text: '\n', scopes: [] });
    state = r.ruleStack;
  }
  return all;
}

/** true if some token with exactly this text has a scope containing `scope` */
export function has(tokens: readonly TmToken[], text: string, scope: string): boolean {
  return tokens.some((t) => t.text === text && t.scopes.some((s) => s.includes(scope)));
}
