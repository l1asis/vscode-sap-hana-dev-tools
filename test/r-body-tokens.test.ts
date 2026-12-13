/**
 * Semantic tokens for the part of a LANGUAGE R / RLANG routine body that source.hanasql ends early.
 * Spec: docs/specs/grammars/sql-sqlscript.md §3.4.3.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { foreignBodySpans } from '../src/formatter/tokenizer';
import { R_TOKEN_TYPES, rBodySemanticTokens, type RSemanticToken } from '../src/sql/r-body-tokens';
import { tokenize } from './helpers/tm';
import { REPO_ROOT } from './helpers/conformance';

const routine = (body: string, tail = '\nEND;\nSELECT 1 FROM dummy;'): string =>
  `CREATE PROCEDURE "TOP_N" (IN input1 "T_IN", OUT top "T_OUT")\nLANGUAGE RLANG AS\nBEGIN\n${body}${tail}`;

/** `line:type:text` of each token. */
const show = (text: string, tokens: readonly RSemanticToken[] = rBodySemanticTokens(text)): string[] => {
  const lines = text.split('\n');
  return tokens.map((t) => `${t.line}:${t.type}:${lines[t.line].slice(t.character, t.character + t.length)}`);
};

/**
 * Inside the formatter's R body, every non-blank character is R in the grammar or covered by a semantic token, and
 * never both. LF text only (the offsets come from the grammar tokens).
 */
function assertBodyIsR(text: string): void {
  const inGrammarR: boolean[] = [];
  for (const tok of tokenize('source.hanasql', text)) {
    for (let i = 0; i < tok.text.length; i++) inGrammarR.push(tok.scopes.includes('source.r'));
  }
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === '\n') lineStarts.push(i + 1);
  const covered = new Set<number>();
  for (const t of rBodySemanticTokens(text)) {
    for (let i = 0; i < t.length; i++) covered.add(lineStarts[t.line] + t.character + i);
  }
  for (const span of foreignBodySpans(text)) {
    for (let i = span.start; i < span.end; i++) {
      if (/\s/.test(text[i])) continue;
      const where = `${JSON.stringify(text.slice(i, i + 10))} at ${i}`;
      assert.ok(inGrammarR[i] || covered.has(i), `body text left as SQL: ${where}`);
      assert.ok(!(inGrammarR[i] && covered.has(i)), `token over the grammar's R region: ${where}`);
    }
  }
  for (const i of covered) assert.ok(foreignBodySpans(text).some((s) => i >= s.start && i < s.end), `token outside the body at ${i}`);
}

test('R body tokens: an R line `end` before END; gives the rest of the body R tokens', () => {
  const src = routine('  n <- nrow(input1)\n  end\n  top <- head(input1, n)');
  // the grammar ends its R region at the R line `end` (sql-sqlscript.md §3.4.2)
  const tops = tokenize('source.hanasql', src).filter((t) => t.text === 'top');
  assert.equal(tops.length, 2, 'the parameter and the R name are SQL tokens');
  assert.ok(!tops[1].scopes.includes('source.r'));
  assert.deepEqual(show(src), [
    '4:rCode:end',
    '5:rCode:top',
    '5:rOperator:<-',
    '5:rFunction:head',
    '5:rCode:(',
    '5:rCode:input1',
    '5:rCode:,',
    '5:rCode:n',
    '5:rCode:)',
  ]);
  assertBodyIsR(src);
});

test('R body tokens: an `end` that continues an R expression, and the bare final END of an HDI routine', () => {
  const continued = routine('  y <- x +\n  end\n  z <- 2');
  assert.deepEqual(show(continued), ['4:rCode:end', '5:rCode:z', '5:rOperator:<-', '5:rNumber:2']);
  assertBodyIsR(continued);
  // headerless HDI root: no `;` after the final END, so the formatter takes the last candidate
  const hdi = 'PROCEDURE "P" (IN t "T") LANGUAGE R AS\nBEGIN\n  end\n  z <- t\nEND';
  assert.deepEqual(show(hdi), ['2:rCode:end', '3:rCode:z', '3:rOperator:<-', '3:rCode:t']);
  assertBodyIsR(hdi);
  // the routine's own END keeps its SQL scope: no token on it
  assert.ok(!show(hdi).some((t) => t.startsWith('4:')));
});

test('R body tokens: lexemes get the R token types; strings and comments split per line; CRLF', () => {
  const src = routine(
    [
      '  end',
      "  if (TRUE) x <- 2L + 0x1F - .5e3 # it's",
      '  s <- "a',
      'b"; f <- function(v) NULL',
      '  r <- r"(raw)" %in% `odd name`',
    ].join('\n')
  );
  assert.deepEqual(show(src), [
    '3:rCode:end',
    '4:rKeyword:if',
    '4:rCode:(',
    '4:rConstant:TRUE',
    '4:rCode:)',
    '4:rCode:x',
    '4:rOperator:<-',
    '4:rNumber:2L',
    '4:rOperator:+',
    '4:rNumber:0x1F',
    '4:rOperator:-',
    '4:rNumber:.5e3',
    "4:rComment:# it's",
    '5:rCode:s',
    '5:rOperator:<-',
    '5:rString:"a',
    '6:rString:b"',
    '6:rCode:;',
    '6:rCode:f',
    '6:rOperator:<-',
    '6:rKeyword:function',
    '6:rCode:(',
    '6:rCode:v',
    '6:rCode:)',
    '6:rConstant:NULL',
    '7:rCode:r',
    '7:rOperator:<-',
    '7:rString:r"(raw)"',
    '7:rOperator:%in%',
    '7:rCode:`odd name`',
  ]);
  // CRLF: the same tokens, and no token holds a `\r`
  const crlf = src.replace(/\n/g, '\r\n');
  assert.deepEqual(show(crlf, rBodySemanticTokens(crlf)).map((s) => s.replace(/\r$/, '')), show(src));
  assert.ok(rBodySemanticTokens(crlf).every((t) => !crlf.split('\n')[t.line].slice(t.character, t.character + t.length).includes('\r')));
});

test('R body tokens: none where the grammar and the formatter agree', () => {
  const agree: Record<string, string> = {
    'plain body': routine('  n <- nrow(input1)\n  top <- head(input1, n)'),
    '`end` inside an R line': routine('  x <- c(start, end)'),
    '`end` inside a string': routine('  s <- "a\nend\nb"'),
    // VS Code's R grammar nests brackets, so it does not end its region inside them
    '`end` inside braces': routine('  f <- function(x) {\n  end\n  }'),
    '`end` inside an open call': routine('  v <- c(1,\n  end\n  )'),
    'one-line routine (the `; END;` tie)': 'CREATE PROCEDURE p LANGUAGE R AS BEGIN a <- 1; r <- t; END;\nSELECT 1 FROM dummy;',
    'empty body': 'CREATE PROCEDURE p LANGUAGE R AS BEGIN END;',
    'GraphScript body': 'DO LANGUAGE GRAPH BEGIN\n  INTEGER i = 0;\nEND;',
    'SQLScript body': 'CREATE PROCEDURE p LANGUAGE SQLSCRIPT AS BEGIN\n  SELECT 1 FROM dummy;\nEND;',
  };
  for (const [name, src] of Object.entries(agree)) assert.deepEqual(rBodySemanticTokens(src), [], name);
  assertBodyIsR(agree['plain body']);
  assertBodyIsR(agree['`end` inside a string']);
});

test('R body tokens: an `end` inside brackets is passed over, a later one at depth 0 is not', () => {
  const src = routine('  v <- c(1,\n  end\n  )\n  end\n  w <- 1');
  assert.deepEqual(show(src), ['6:rCode:end', '7:rCode:w', '7:rOperator:<-', '7:rNumber:1']);
  // `[[ ... ]]` and `[ [ ] ]` nest the same way
  assert.deepEqual(show(routine('  x <- l[[\n  end\n  ]]\n  end\n  y <- 2')).slice(0, 1), ['6:rCode:end']);
  assert.deepEqual(show(routine('  x <- a[b[1]]\n  END -- c\n  y <- 2')).slice(0, 1), ['4:rCode:END']);
  // an R line `end;` before more R code: the formatter's body ends there too (sql-formatting.md §11)
  assert.deepEqual(rBodySemanticTokens(routine('  end;\n  y <- 2')), []);
});

test('R body tokens: package.json declares every token type and maps it to an R scope', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: {
      semanticTokenTypes: Array<{ id: string; superType?: string }>;
      semanticTokenScopes: Array<{ language?: string; scopes: Record<string, string[]> }>;
    };
  };
  const declared = pkg.contributes.semanticTokenTypes.filter((t) => (R_TOKEN_TYPES as readonly string[]).includes(t.id));
  assert.deepEqual(declared.map((t) => t.id), [...R_TOKEN_TYPES]);
  // no super type: theme rules for the standard types must not style R code
  assert.ok(declared.every((t) => t.superType === undefined));
  const scopes = pkg.contributes.semanticTokenScopes.find((s) => s.language === undefined)?.scopes ?? {};
  for (const type of R_TOKEN_TYPES) {
    assert.ok(scopes[type]?.length && scopes[type].every((s) => s.endsWith('.r')), `${type} maps to an R scope`);
  }
  assert.deepEqual(scopes.rCode, ['meta.embedded.block.r'], 'the content scope of the R region');
});
