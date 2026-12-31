/**
 * Artifact suffix registry: `docs/specs/artifacts/artifact-registry.md` must match what the extension
 * registers (`package.json`), formats (`src/formatter/dispatch.ts`), analyzes (`src/analyzer/dispatch.ts`),
 * migrates (`HANA-MIG-013`, `src/analyzer/suffix-migration.ts`) and completes (`.hdiconfig` plug-ins), so a
 * suffix cannot be added or dropped silently.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ANALYZER_LANGUAGES, analyzeDocument } from '../src/analyzer/dispatch';
import { fileSuffix, SUFFIX_MIGRATIONS, type SuffixMigration } from '../src/analyzer/suffix-migration';
import { ALL_FORMATTER_LANGUAGES, JSON_ARTIFACT_LANGUAGES, SQL_LANGUAGES } from '../src/formatter/dispatch';
import { ARTIFACT_INTELLISENSE_LANGUAGES } from '../src/sql/artifact-intellisense';
import { HDI_PLUGIN_VALUES } from '../src/sql/json-artifact-keys';
import { ARTIFACT_OBJECT_LANGUAGES } from '../src/sql/artifact-objects';
import { SQL_INTELLISENSE_LANGUAGES } from '../src/sql/intellisense-core';
import { KEYWORD_CARD_LANGUAGES } from '../src/sql/keyword-cards';
import { REPO_ROOT } from './helpers/samples';
import { tokenize, has } from './helpers/tm';

interface RegistryRow {
  readonly suffix: string;
  readonly languageId: string;
  readonly platform: string;
  readonly status: string;
  readonly plugin: string;
  readonly grammar: string;
  readonly formatter: string;
  readonly analyzer: string;
  readonly migrator: string;
  readonly intellisense: string;
}

interface UnregisteredRow {
  readonly suffixes: readonly string[];
  readonly platform: string;
  readonly plugin: string;
}

interface PackageJson {
  contributes: {
    languages: Array<{ id: string; aliases?: string[]; extensions?: string[]; filenames?: string[] }>;
    grammars: Array<{ language?: string; scopeName: string; injectTo?: string[] }>;
    jsonValidation?: Array<{ fileMatch: string | string[]; url: string }>;
  };
}

/** Everything the registry is compared against; a parameter so the negative tests can corrupt one input. */
interface Implementation {
  readonly pkg: PackageJson;
  readonly formatterLanguages: readonly string[];
  readonly analyzerLanguages: readonly string[];
  readonly suffixMigrations: Readonly<Record<string, SuffixMigration>>;
  readonly plugins: readonly string[];
}

const REGISTRY = path.join(REPO_ROOT, 'docs', 'specs', 'artifacts', 'artifact-registry.md');
const unquote = (cell: string): string => cell.trim().replace(/^`|`$/g, '');
const cellsOf = (line: string): string[] => line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim());

/** Rows of the markdown table under `heading` (header and separator rows skipped). */
function tableRows(markdown: string, heading: string): string[][] {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((l) => l.startsWith(heading));
  assert.ok(start >= 0, `artifact-registry.md: heading "${heading}" not found`);
  const rows: string[][] = [];
  let inTable = false;
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('## ')) break;
    if (!line.startsWith('|')) {
      if (inTable) break;
      continue;
    }
    inTable = true;
    rows.push(cellsOf(line));
  }
  return rows.slice(2);
}

function parseRegistry(markdown: string): { registered: RegistryRow[]; unregistered: UnregisteredRow[] } {
  const registered = tableRows(markdown, '## 2.').map((c) => {
    assert.equal(c.length, 11, `artifact-registry.md §2: expected 11 cells in ${c.join(' | ')}`);
    return {
      suffix: unquote(c[0]),
      languageId: unquote(c[1]),
      platform: c[2],
      status: c[3],
      plugin: unquote(c[4]),
      grammar: unquote(c[5]),
      formatter: c[6],
      analyzer: c[7],
      migrator: c[8],
      intellisense: c[9],
    };
  });
  const unregistered = tableRows(markdown, '## 3.').map((c) => {
    assert.equal(c.length, 5, `artifact-registry.md §3: expected 5 cells in ${c.join(' | ')}`);
    return { suffixes: c[0].split(',').map(unquote), platform: c[1], plugin: unquote(c[2]) };
  });
  return { registered, unregistered };
}

const TAG = /^(?:`\[(?:XSC|XSA|HDI|CLOUD)\]`)(?: `\[(?:XSC|XSA|HDI|CLOUD)\]`)*$/;
const STATUS = /^(?:current|deprecated|unsupported|(?:alias of|renamed →|replaced →) \.[a-z]+)$/;

/** Every disagreement between the registry and the implementation (empty = in sync). */
function checkRegistry(markdown: string, impl: Implementation): string[] {
  const errors: string[] = [];
  const { registered, unregistered } = parseRegistry(markdown);
  const fmt = new Set(impl.formatterLanguages);
  const ana = new Set(impl.analyzerLanguages);
  const grammarOf = new Map(impl.pkg.contributes.grammars.filter((g) => g.language).map((g) => [g.language!, g.scopeName]));
  // A language this extension declares (it has `aliases`) without a grammar holds binary content: `—`.
  // One it only adds file names to (no `aliases`) keeps VS Code's own grammar: `built-in`.
  const ownLanguages = new Set(impl.pkg.contributes.languages.filter((l) => l.aliases).map((l) => l.id));
  const languageOf = new Map<string, string>();
  for (const l of impl.pkg.contributes.languages) {
    for (const key of [...(l.extensions ?? []), ...(l.filenames ?? [])]) {
      if (languageOf.has(key) && languageOf.get(key) !== l.id) errors.push(`package.json registers ${key} for two languages`);
      languageOf.set(key, l.id);
    }
  }
  const schemaFiles = new Set(
    (impl.pkg.contributes.jsonValidation ?? []).flatMap((v) => (Array.isArray(v.fileMatch) ? v.fileMatch : [v.fileMatch]))
  );

  const rows = new Map<string, RegistryRow>();
  for (const r of registered) {
    if (rows.has(r.suffix)) errors.push(`registry lists ${r.suffix} twice`);
    rows.set(r.suffix, r);
  }
  for (const key of languageOf.keys()) if (!rows.has(key)) errors.push(`${key} is registered in package.json but missing from the registry`);
  for (const key of schemaFiles) if (!rows.has(key)) errors.push(`${key} has a JSON schema but is missing from the registry`);

  for (const r of registered) {
    const where = `registry row ${r.suffix}`;
    if (!TAG.test(r.platform)) errors.push(`${where}: invalid platform cell "${r.platform}"`);
    if (!STATUS.test(r.status)) errors.push(`${where}: invalid status "${r.status}"`);
    const schema = r.intellisense === 'schema';
    if (schema !== schemaFiles.has(r.suffix)) errors.push(`${where}: IntelliSense "schema" must match contributes.jsonValidation`);
    const registeredAs = schema ? 'json' : languageOf.get(r.suffix);
    if (registeredAs === undefined) {
      errors.push(`${where}: not registered in package.json`);
      continue;
    }
    if (registeredAs !== r.languageId) errors.push(`${where}: language ${r.languageId}, package.json says ${registeredAs}`);
    const grammar = grammarOf.get(r.languageId) ?? (ownLanguages.has(r.languageId) ? '—' : 'built-in');
    if (grammar !== r.grammar) errors.push(`${where}: grammar ${r.grammar}, package.json says ${grammar}`);

    if ((r.formatter !== '—') !== fmt.has(r.languageId)) errors.push(`${where}: formatter "${r.formatter}" disagrees with ALL_FORMATTER_LANGUAGES`);
    if ((r.formatter === 'json') !== JSON_ARTIFACT_LANGUAGES.includes(r.languageId)) errors.push(`${where}: formatter "json" disagrees with JSON_ARTIFACT_LANGUAGES`);
    if (/\bsql\b/.test(r.formatter) !== SQL_LANGUAGES.includes(r.languageId)) errors.push(`${where}: formatter "sql" disagrees with SQL_LANGUAGES`);
    if ((r.analyzer !== '—') !== ana.has(r.languageId)) errors.push(`${where}: analyzer "${r.analyzer}" disagrees with ANALYZER_LANGUAGES`);
    if ((r.intellisense === 'sql') !== SQL_INTELLISENSE_LANGUAGES.includes(r.languageId)) {
      errors.push(`${where}: IntelliSense "sql" disagrees with SQL_INTELLISENSE_LANGUAGES`);
    }
    if ((r.intellisense === 'artifact') !== ARTIFACT_INTELLISENSE_LANGUAGES.includes(r.languageId)) {
      errors.push(`${where}: IntelliSense "artifact" disagrees with ARTIFACT_INTELLISENSE_LANGUAGES`);
    }
    // a `.hdbrole` has both: its row says `artifact`
    if ((r.intellisense === 'keywords') !== (KEYWORD_CARD_LANGUAGES.includes(r.languageId) && r.languageId !== 'hdbrole')) {
      errors.push(`${where}: IntelliSense "keywords" disagrees with KEYWORD_CARD_LANGUAGES`);
    }
    // the other values say more, so only a row without them says `objects`
    if (['objects', '—'].includes(r.intellisense) && (r.intellisense === 'objects') !== ARTIFACT_OBJECT_LANGUAGES.includes(r.languageId)) {
      errors.push(`${where}: IntelliSense "${r.intellisense}" disagrees with ARTIFACT_OBJECT_LANGUAGES`);
    }

    const mig = impl.suffixMigrations[r.suffix];
    if (r.migrator.includes('`HANA-MIG-013`') !== Boolean(mig)) errors.push(`${where}: HANA-MIG-013 disagrees with SUFFIX_MIGRATIONS`);
    if (mig) {
      const expected = mig.rename && mig.target ? `renamed → ${mig.target}` : mig.target ? `replaced → ${mig.target}` : undefined;
      if (expected ? r.status !== expected : !/^(?:unsupported|deprecated)$/.test(r.status)) {
        errors.push(`${where}: status "${r.status}" disagrees with SUFFIX_MIGRATIONS (${expected ?? 'unsupported'})`);
      }
      if (mig.languageId !== r.languageId) errors.push(`${where}: SUFFIX_MIGRATIONS language ${mig.languageId}`);
    } else if (r.status.startsWith('renamed →')) {
      errors.push(`${where}: "renamed" needs a HANA-MIG-013 rename QuickFix`);
    }
  }
  for (const suffix of Object.keys(impl.suffixMigrations)) {
    if (!rows.has(suffix)) errors.push(`SUFFIX_MIGRATIONS has ${suffix}, the registry does not`);
  }

  for (const u of unregistered) {
    for (const s of u.suffixes) {
      if (languageOf.has(s) || rows.has(s)) errors.push(`${s} is listed as not registered but is registered`);
    }
    if (u.platform !== '—' && !TAG.test(u.platform)) errors.push(`registry §3 ${u.suffixes.join(', ')}: invalid platform`);
  }

  const registryPlugins = new Set(
    [...registered.map((r) => r.plugin), ...unregistered.map((u) => u.plugin)].filter((p) => p.startsWith('com.sap.hana.di.'))
  );
  const catalogue = new Set(impl.plugins);
  for (const p of registryPlugins) if (!catalogue.has(p)) errors.push(`plug-in ${p} is missing from HDI_PLUGIN_VALUES`);
  for (const p of catalogue) if (!registryPlugins.has(p)) errors.push(`HDI_PLUGIN_VALUES has ${p}, the registry does not`);
  return errors;
}

const markdown = fs.readFileSync(REGISTRY, 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as PackageJson;
const IMPL: Implementation = {
  pkg,
  formatterLanguages: ALL_FORMATTER_LANGUAGES,
  analyzerLanguages: ANALYZER_LANGUAGES,
  suffixMigrations: SUFFIX_MIGRATIONS,
  plugins: HDI_PLUGIN_VALUES.map((p) => p.value),
};
const clonePkg = (): PackageJson => JSON.parse(JSON.stringify(pkg)) as PackageJson;

test('artifact registry: matches package.json, dispatch, HANA-MIG-013 and the .hdiconfig plug-in catalogue', () => {
  assert.deepEqual(checkRegistry(markdown, IMPL), []);
  assert.ok(parseRegistry(markdown).registered.length >= 115, 'registry lost rows');
});

test('artifact registry: a suffix registered only in package.json is reported', () => {
  const corrupted = clonePkg();
  corrupted.contributes.languages.find((l) => l.id === 'hdbtable')!.extensions!.push('.hdbnewthing');
  assert.deepEqual(checkRegistry(markdown, { ...IMPL, pkg: corrupted }), [
    '.hdbnewthing is registered in package.json but missing from the registry',
  ]);
});

test('artifact registry: a suffix dropped from package.json is reported', () => {
  const corrupted = clonePkg();
  const lang = corrupted.contributes.languages.find((l) => l.id === 'hdbsearchruleset')!;
  lang.extensions = lang.extensions!.filter((e) => e !== '.searchruleset');
  assert.deepEqual(checkRegistry(markdown, { ...IMPL, pkg: corrupted }), ['registry row .searchruleset: not registered in package.json']);
});

test('artifact registry: dispatch, migration and plug-in drift is reported', () => {
  const noFormatter = ALL_FORMATTER_LANGUAGES.filter((l) => l !== 'hdbscalarfunction');
  assert.ok(
    checkRegistry(markdown, { ...IMPL, formatterLanguages: noFormatter }).some((e) => e.startsWith('registry row .hdbscalarfunction: formatter'))
  );
  const noAnalyzer = ANALYZER_LANGUAGES.filter((l) => l !== 'aflpmml');
  assert.ok(checkRegistry(markdown, { ...IMPL, analyzerLanguages: noAnalyzer }).some((e) => e.startsWith('registry row .aflpmml: analyzer')));
  const claimed = markdown.replace(/^(\| `\.hdbreptask` .*\| )—( \| [^|]+ \|)$/m, '$1objects$2');
  assert.ok(checkRegistry(claimed, IMPL).some((e) => e.startsWith('registry row .hdbreptask: IntelliSense "objects"')));
  const { ['.searchruleset']: _dropped, ...fewer } = SUFFIX_MIGRATIONS;
  assert.ok(checkRegistry(markdown, { ...IMPL, suffixMigrations: fewer }).some((e) => e.includes('.searchruleset: HANA-MIG-013')));
  assert.deepEqual(checkRegistry(markdown, { ...IMPL, plugins: [...IMPL.plugins, 'com.sap.hana.di.made.up'] }), [
    'HDI_PLUGIN_VALUES has com.sap.hana.di.made.up, the registry does not',
  ]);
});

test('artifact registry: .hdiconfig completion offers the corrected migration-table and copy-only plug-ins', () => {
  const values = HDI_PLUGIN_VALUES.map((p) => p.value);
  assert.ok(values.includes('com.sap.hana.di.table.migration'));
  assert.ok(values.includes('com.sap.hana.di.copyonly'));
  assert.ok(!values.includes('com.sap.hana.di.migrationtable'), 'com.sap.hana.di.migrationtable is not an HDI plug-in');
});

// ---------------------------------------------------------------------------
// HANA-MIG-013
// ---------------------------------------------------------------------------
const mig013 = (filePath: string, languageId: string, text = '<?xml version="1.0"?>\n<a/>\n', options = {}) =>
  analyzeDocument({ languageId, text, filePath, options }).filter((d) => d.ruleId === 'HANA-MIG-013');

test('HANA-MIG-013: a renamed suffix gets a file-rename QuickFix on the first line', () => {
  const text = '<?xml version="1.0"?>\r\n<SearchRuleSet:ruleSet/>\r\n';
  const [d] = mig013('/repo/models/Customer.SearchRuleSet', 'hdbsearchruleset', text);
  assert.equal(d.severity, 'information');
  assert.equal(text.slice(d.start, d.end), '<?xml version="1.0"?>');
  assert.match(d.message, /^'\.searchruleset' is the XS Classic suffix/);
  assert.deepEqual(d.fixes.map((f) => [f.title, f.edits.length, f.rename?.toExtension]), [['Rename to .hdbsearchruleset', 0, '.hdbsearchruleset']]);
  const [fn] = mig013('C:\\repo\\DISCOUNT.hdbscalarfunction', 'hdbscalarfunction', 'FUNCTION f () RETURNS r INT AS BEGIN r := 1; END;');
  assert.equal(fn.fixes[0].rename?.toExtension, '.hdbfunction');
});

test('HANA-MIG-013: replaced and unsupported suffixes are reported without a QuickFix', () => {
  for (const [file, lang] of [['a.analyticview', 'analyticview'], ['b.procedure', 'xscprocedure'], ['c.hdbruldec', 'hdbdecisiontable'], ['d.dqconfig', 'dqconfig']]) {
    const d = mig013(file, lang);
    assert.equal(d.length, 1, file);
    assert.deepEqual(d[0].fixes, [], file);
  }
});

test('HANA-MIG-013: .hdbremotesource gets only the migration hint, whatever its content', () => {
  assert.ok(!pkg.contributes.grammars.some((g) => g.language === 'hdbremotesource'), 'the format is undocumented: no grammar');
  assert.ok(!ALL_FORMATTER_LANGUAGES.includes('hdbremotesource'), 'no formatter');
  for (const text of ['', 'not { json', '<?xml version="1.0"?>\n<a/>\n', 'CREATE REMOTE SOURCE "H" ADAPTER "hadoop";']) {
    const all = analyzeDocument({ languageId: 'hdbremotesource', text, filePath: '/repo/hadoop/HADOOP_SRC.hdbremotesource', options: {} });
    assert.deepEqual(all.map((d) => [d.ruleId, d.severity]), [['HANA-MIG-013', 'information']], JSON.stringify(text));
    assert.match(all[0].message, /^'\.hdbremotesource' \(Hadoop remote source\) is not supported in HDI\. An administrator creates the remote source/);
    assert.deepEqual(all[0].fixes, []);
  }
  // negative: an XS Classic-only workspace is not told to migrate
  assert.deepEqual(mig013('/repo/HADOOP_SRC.hdbremotesource', 'hdbremotesource', 'x', { targetPlatforms: ['xsc'] }), []);
});

test('HANA-MIG-013: current suffixes, missing paths, target platform set xsc and migration off stay silent', () => {
  assert.deepEqual(mig013('x.hdbsearchruleset', 'hdbsearchruleset'), []);
  assert.deepEqual(mig013('x.hdbcalculationview', 'hdbcalculationview'), []);
  assert.deepEqual(analyzeDocument({ languageId: 'hdbsearchruleset', text: '<a/>' }).filter((d) => d.ruleId === 'HANA-MIG-013'), []);
  assert.deepEqual(mig013('x.searchruleset', 'hdbsearchruleset', '<a/>', { targetPlatforms: ['xsc'] }), []);
  assert.deepEqual(mig013('x.searchruleset', 'hdbsearchruleset', '<a/>', { migration: false }), []);
  assert.deepEqual(mig013('x.searchruleset', 'hdbsearchruleset', '<!-- hanasql-analyze-disable HANA-MIG-013 -->\n<a/>'), []);
});

test('.hdbmrjob family: binary JAR content gets no grammar, formatter or syntax diagnostics', () => {
  // A JAR is a ZIP archive: local file header, NUL bytes, a stray brace, no JSON.
  const jar = 'PK  META-INF/MANIFEST.MF {ÿ]PK';
  assert.ok(!pkg.contributes.grammars.some((g) => g.language === 'hdbmrjob'), 'hdbmrjob must not have a grammar');
  assert.ok(!ALL_FORMATTER_LANGUAGES.includes('hdbmrjob'), 'hdbmrjob must not be formatted');
  assert.ok(!JSON_ARTIFACT_LANGUAGES.includes('hdbmrjob'), 'hdbmrjob must not get the JSON syntax checks');
  for (const file of ['/repo/db/src/wordcount.hdbmrjob', '/repo/wordcount.hdbrmjob']) {
    assert.deepEqual(analyzeDocument({ languageId: 'hdbmrjob', text: jar, filePath: file }), [], file);
  }
  const legacy = analyzeDocument({ languageId: 'hdbmrjob', text: jar, filePath: '/repo/db/src/wordcount.hdbhadoopmrjob' });
  assert.deepEqual(legacy.map((d) => d.ruleId), ['HANA-MIG-013']);
  // The negative case: the same bytes in a JSON artifact are still reported.
  assert.ok(analyzeDocument({ languageId: 'hdbsynonymconfig', text: jar }).some((d) => d.ruleId === 'HANA-SYN-010'));
});

test('virtual packages: JAR and SparkSQL content gets no grammar, formatter or diagnostics', () => {
  const jar = 'PK  META-INF/MANIFEST.MF {ÿ]PK';
  const sparkSql = 'SELECT word, count(*) AS n FROM words GROUP BY word';
  for (const id of ['hdbvirtualpackagehadoop', 'hdbvirtualpackagesparksql']) {
    const lang = pkg.contributes.languages.find((l) => l.id === id);
    assert.deepEqual(lang?.extensions, [`.${id}`], `${id} keeps its own language for the file icon`);
    assert.ok(!pkg.contributes.grammars.some((g) => g.language === id), `${id} must not have a grammar`);
    assert.ok(!ALL_FORMATTER_LANGUAGES.includes(id), `${id} must not be formatted`);
    assert.ok(!JSON_ARTIFACT_LANGUAGES.includes(id), `${id} must not get the JSON syntax checks`);
    assert.ok(!ANALYZER_LANGUAGES.includes(id), `${id} must not be analyzed`);
    for (const text of [jar, sparkSql]) {
      assert.deepEqual(analyzeDocument({ languageId: id, text, filePath: `/repo/db/src/wordcount.${id}` }), [], `${id}: ${text}`);
    }
  }
  // `.hdbvirtualpackage` names the family; no plug-in or deployer reads a file with that suffix.
  assert.ok(!pkg.contributes.languages.some((l) => l.id === 'hdbvirtualpackage' || l.extensions?.includes('.hdbvirtualpackage')));
  assert.ok(!pkg.contributes.grammars.some((g) => g.scopeName === 'source.hdbvirtualpackage'), 'the invented JSONC grammar is gone');
  // The negative case: SparkSQL text in a JSON artifact is still reported.
  assert.ok(analyzeDocument({ languageId: 'hdbsynonymconfig', text: sparkSql }).some((d) => d.ruleId.startsWith('HANA-SYN-01')));
});

test('HANA-MIG-013: fileSuffix takes the last suffix, case-insensitively, on both path styles', () => {
  assert.equal(fileSuffix('/a/b.c/Name.SearchRuleSet'), '.searchruleset');
  assert.equal(fileSuffix('C:\\a\\x.hdbsynonymgrantor'), '.hdbsynonymgrantor');
  assert.equal(fileSuffix('/a/b.c/noext'), undefined);
  assert.equal(fileSuffix(undefined), undefined);
});

// ---------------------------------------------------------------------------
// Grammars of the newly registered artifacts
// ---------------------------------------------------------------------------
test('grammar: .hdbtextbundle keys, values, directives, text types, escapes and placeholders', () => {
  const t = tokenize(
    'source.hdbtextbundle',
    '# TRANSLATE\n# XTIT,40: Title\nhello=Hello {0}\\u00e4\ngreeting : Hi \\\n  there\n! note\n'
  );
  const ok = (text: string, scope: string): void => assert.ok(has(t, text, scope), `"${text}" should have ${scope}`);
  ok('TRANSLATE', 'keyword.other.directive.hdbtextbundle');
  ok('XTIT', 'storage.type.text-type.hdbtextbundle');
  ok('40', 'constant.numeric.max-length.hdbtextbundle');
  ok('hello', 'support.type.property-name.hdbtextbundle');
  ok('=', 'punctuation.separator.key-value.hdbtextbundle');
  ok('{0}', 'variable.parameter.placeholder.hdbtextbundle');
  ok('\\u00e4', 'constant.character.escape.hdbtextbundle');
  ok('greeting', 'support.type.property-name.hdbtextbundle');
  ok('  there', 'string.unquoted.value.hdbtextbundle');
  ok(' note', 'comment.line.number-sign.hdbtextbundle');
  // negative: a continued value line is not a key, a key is not a value, `#` inside a value is no comment
  assert.ok(!has(t, '  there', 'support.type.property-name.hdbtextbundle'));
  const v = tokenize('source.hdbtextbundle', 'url=http://host/#anchor\n');
  assert.ok(!v.some((x) => x.scopes.some((s) => s.startsWith('comment.'))), 'a # inside a value is not a comment');
  assert.ok(!has(v, 'url', 'string.unquoted.value.hdbtextbundle'));
});

test('grammar: .hdbtextbundle value continuation follows the parity of the trailing backslashes', () => {
  const scopes = (t: ReturnType<typeof tokenize>, text: string): string[] => t.find((x) => x.text.trim() === text)?.scopes ?? [];
  const VALUE = 'string.unquoted.value.hdbtextbundle';
  const KEY = 'support.type.property-name.hdbtextbundle';
  // one `\`: the next line continues the value, the line after it starts a key again
  const one = tokenize('source.hdbtextbundle', 'a=x \\\n  more\nb=y\n');
  assert.ok(scopes(one, 'more').includes(VALUE) && !scopes(one, 'more').includes(KEY), JSON.stringify(one));
  assert.ok(scopes(one, 'b').includes(KEY));
  // two continued lines in a row, and CRLF line ends
  const two = tokenize('source.hdbtextbundle', 'a=x \\\r\n  more \\\r\n  last\r\nb=y\r\n');
  assert.ok(scopes(two, 'last').includes(VALUE) && scopes(two, 'b').includes(KEY), JSON.stringify(two));
  // `\\` is an escaped backslash: the value ends, and the escape keeps the value and escape scopes
  const even = tokenize('source.hdbtextbundle', 'path=C:\\\\\nnext=1\n');
  assert.ok(scopes(even, 'next').includes(KEY), JSON.stringify(even));
  assert.ok(even.some((x) => x.text === '\\\\' && x.scopes.includes(VALUE) && x.scopes.includes('constant.character.escape.hdbtextbundle')));
  // three: an escaped backslash, then a continuation
  const odd = tokenize('source.hdbtextbundle', 'path=C:\\\\\\\n  dir\nnext=1\n');
  assert.ok(scopes(odd, 'dir').includes(VALUE) && scopes(odd, 'next').includes(KEY), JSON.stringify(odd));
  // an empty value and a value without a line break at the end of the text
  const ends = tokenize('source.hdbtextbundle', 'empty=\nlast=1');
  assert.ok(scopes(ends, 'last').includes(KEY) && scopes(ends, '1').includes(VALUE), JSON.stringify(ends));
});

test('grammar: .proceduretemplate placeholders inside SQL, but not in comments, strings or comparisons', () => {
  const t = tokenize(
    'source.proceduretemplate',
    "PROCEDURE p () AS\nBEGIN\n  SELECT <My_Column> FROM (SELECT * FROM <My_Table>) WHERE a < b AND c > d;\n  -- <Not_A_Param>\n  x = '<Text>';\nEND;\n"
  );
  assert.ok(has(t, '<My_Column>', 'variable.parameter.placeholder.proceduretemplate'));
  assert.ok(has(t, '<My_Table>', 'variable.parameter.placeholder.proceduretemplate'));
  assert.ok(has(t, 'SELECT', 'keyword.other.dml.hanasql'), 'SQL is still highlighted');
  const placeholders = t.filter((x) => x.scopes.includes('variable.parameter.placeholder.proceduretemplate')).map((x) => x.text);
  assert.deepEqual(placeholders, ['<My_Column>', '<My_Table>']);
});

test('grammar: new suffixes map to the expected grammars and injections', () => {
  const grammarOf = new Map(pkg.contributes.grammars.filter((g) => g.language).map((g) => [g.language!, g.scopeName]));
  assert.equal(grammarOf.get('hdbscalarfunction'), 'source.hanasql');
  assert.equal(grammarOf.get('xscprocedure'), 'text.xml.hana.procedure');
  assert.equal(grammarOf.get('halmscenario'), 'source.halmscenario');
  assert.equal(grammarOf.get('hdbviewcache'), 'source.hdbviewcache');
  // the former shared `xscxmlmodel` language is split: one XML language per suffix
  const languageOf = new Map(pkg.contributes.languages.flatMap((l) => (l.extensions ?? []).map((e) => [e, l.id] as const)));
  const xscModels: Array<[string, string]> = [
    ['.hdbflowgraphtemplate', 'hdbflowgraphtemplate'], ['.aflpmml', 'aflpmml'], ['.dqconfig', 'dqconfig'], ['.dataflow', 'xscdataflow'],
    ['.epmmodel', 'epmmodel'], ['.epmquerysource', 'epmquerysource'], ['.pvsscenario', 'pvsscenario'],
  ];
  for (const [suffix, id] of xscModels) {
    assert.equal(languageOf.get(suffix), id, suffix);
    assert.equal(grammarOf.get(id), 'text.xml.hana', id);
  }
  assert.ok(!pkg.contributes.languages.some((l) => l.id === 'xscxmlmodel'), 'xscxmlmodel is gone');
  assert.equal(grammarOf.get('proceduretemplate'), 'source.proceduretemplate');
  assert.equal(grammarOf.get('hdbtextbundle'), 'source.hdbtextbundle');
  assert.ok(pkg.contributes.grammars.find((g) => g.scopeName === 'proceduretemplate.injection')?.injectTo?.includes('source.proceduretemplate'));
  const byId = new Map(pkg.contributes.languages.map((l) => [l.id, l]));
  assert.ok(byId.get('ignore')?.filenames?.includes('.hdiignore'));
  // negative: SAP HANA Studio files are not associated, and no HANA language claims .hdiignore
  for (const l of pkg.contributes.languages) {
    for (const f of ['.project', '.jsdtscope', '.regiignore']) assert.ok(!l.filenames?.includes(f), `${l.id} claims ${f}`);
    if (l.id !== 'ignore') assert.ok(!l.filenames?.includes('.hdiignore'), `${l.id} claims .hdiignore`);
  }
});

test('undeploy.json schema: accepts the HDI Deployer example and rejects absolute or backslash paths', () => {
  const schema = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'resources', 'schemas', 'undeploy.schema.json'), 'utf8')) as {
    type: string;
    uniqueItems: boolean;
    items: { type: string; pattern: string };
  };
  assert.equal(schema.type, 'array');
  assert.equal(schema.uniqueItems, true);
  const re = new RegExp(schema.items.pattern);
  const sample = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'samples', 'hdi', 'undeploy.json'), 'utf8')) as string[];
  for (const p of sample) assert.ok(re.test(p), p);
  for (const bad of ['/src/Table.hdbcds', 'src\\Table.hdbcds']) assert.ok(!re.test(bad), bad);
  const entry = pkg.contributes.jsonValidation?.find((v) => v.fileMatch === 'undeploy.json');
  assert.equal(entry?.url, './resources/schemas/undeploy.schema.json');
});
