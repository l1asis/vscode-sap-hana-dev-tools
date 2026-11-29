/**
 * Hand-over between TypeScript and this extension's own XSJS features.
 * Spec: docs/specs/diagnostics/xsjs-language-service.md §6.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeXsjs } from '../src/analyzer/xsjs';
import { resolveXsjsMode, type ModeInput } from '../src/xsjs/mode-rules';
import { LEGACY_DECLARATION_INCLUDE, updateJsconfigForXsjs } from '../src/xsjs/jsconfig';
import { REPO_ROOT } from './helpers/conformance';
import { TsServer } from './helpers/tsserver';

const base: ModeInput = {
  languageService: 'auto', builtinTypeScript: true, ts7Extension: false, useTsgo: false, trusted: true, contentMappers: true,
  mapperRuntime: true,
};

test('mode: §6.1 rows', () => {
  assert.equal(resolveXsjsMode(base), 'ts6');
  assert.equal(resolveXsjsMode({ ...base, languageService: 'off' }), 'fallback');
  assert.equal(resolveXsjsMode({ ...base, builtinTypeScript: false }), 'fallback');
  assert.equal(resolveXsjsMode({ ...base, ts7Extension: true }), 'ts6', 'TypeScript 7 installed but not enabled');
  assert.equal(resolveXsjsMode({ ...base, ts7Extension: true, useTsgo: true }), 'ts7');
  assert.equal(resolveXsjsMode({ ...base, ts7Extension: true, useTsgo: true, contentMappers: false }), 'fallback');
  assert.equal(resolveXsjsMode({ ...base, ts7Extension: true, useTsgo: true, trusted: false }), 'ts6', 'TypeScript 7 does not run untrusted');
  assert.equal(resolveXsjsMode({ ...base, useTsgo: true }), 'ts6', 'useTsgo without the TypeScript 7 extension');
  assert.equal(resolveXsjsMode({ ...base, languageService: 'off', ts7Extension: true, useTsgo: true }), 'fallback');
});

test('analyzer: HANA-SYN-030..034 step back while TypeScript serves the file, the rest stays', () => {
  const src = 'FUNC f() {}\nvar a = [1 2];\nvar b = 1);\nvar c = $.db.getConnection();\nexport default {};\n';
  const ids = (o: Record<string, unknown>) => [...new Set(analyzeXsjs({ text: src, languageId: 'xsjs', options: o }).map((d) => d.ruleId))].sort();
  const fallback = ids({});
  for (const r of ['HANA-SYN-031', 'HANA-SYN-032', 'HANA-SYN-033', 'HANA-SYN-035']) assert.ok(fallback.includes(r), r);
  const ts = ids({ xsjsLexicalSyntax: false });
  assert.deepEqual(ts.filter((r) => /^HANA-SYN-03[0-4]$/.test(r)), []);
  assert.ok(ts.includes('HANA-SYN-035'), 'dialect rule stays');
  assert.ok(ts.includes('HANA-SEC-011'), 'security rule stays');
});

test('jsconfig: XSJS patterns added, legacy declaration copy taken out', () => {
  const fresh = updateJsconfigForXsjs(undefined);
  assert.deepEqual(fresh.jsconfig, { compilerOptions: { checkJs: false }, include: ['**/*.js', '**/*.xsjs', '**/*.xsjslib'] });
  assert.ok(fresh.changed);

  const legacy = updateJsconfigForXsjs({ compilerOptions: { target: 'ES2020' }, include: ['**/*.xsjs', '**/*.xsjslib', '**/*.js', LEGACY_DECLARATION_INCLUDE] });
  assert.deepEqual(legacy.jsconfig.include, ['**/*.xsjs', '**/*.xsjslib', '**/*.js']);
  assert.ok(legacy.removedLegacyDeclarations && legacy.changed);
  assert.deepEqual(legacy.added, []);

  const own = updateJsconfigForXsjs({ include: ['src'], exclude: ['out'] });
  assert.deepEqual(own.jsconfig, { include: ['src', '**/*.xsjs', '**/*.xsjslib'], exclude: ['out'] });

  const done = updateJsconfigForXsjs({ include: ['**/*.xsjs', '**/*.xsjslib'] });
  assert.equal(done.changed, false);
});

function xsjsFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return xsjsFiles(p);
    return /\.xsjs(lib)?$/.test(e.name) ? [p] : [];
  });
}

test('samples: no TypeScript syntax errors outside samples/broken, and the broken syntax samples report some', async () => {
  const samples = path.join(REPO_ROOT, 'samples');
  const files = xsjsFiles(samples);
  const broken = path.join(samples, 'broken') + path.sep;
  assert.ok(files.some((f) => !f.startsWith(broken)), 'there are XSJS samples');
  const s = new TsServer({ plugin: true });
  try {
    await s.configureLikeVsCode();
    const found = new Map<string, number[]>();
    for (const f of files) {
      s.open(f, fs.readFileSync(f, 'utf8'), samples);
      const diags = await s.request<{ code: number }[]>('syntacticDiagnosticsSync', { file: f });
      found.set(path.relative(samples, f).replace(/\\/g, '/'), diags.map((d) => d.code));
    }
    for (const [rel, codes] of found) {
      if (rel.startsWith('broken/')) continue;
      assert.deepEqual(codes, [], `${rel} has TypeScript syntax errors`);
    }
    for (const rel of ['broken/xsjs/syntax-errors.xsjs', 'broken/xsjs/unterminated-string.xsjs']) {
      assert.ok((found.get(rel) ?? []).length > 0, `${rel}: TypeScript reports its syntax errors`);
    }
    // the guarded catch sample parses through the view
    assert.deepEqual(found.get('broken/xsjs/conditional-catch.xsjs'), []);
  } finally {
    s.close();
  }
});
