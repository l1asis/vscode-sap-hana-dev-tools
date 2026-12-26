/**
 * New artifacts from templates (docs/specs/artifacts/artifact-templates.md): the skeletons, the names, the namespace of
 * a folder, the kinds that the picker offers, the static snippets and the menu entries.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { analyzeDocument } from '../src/analyzer/dispatch';
import { leavesOutSuffix } from '../src/analyzer/hdi-config';
import { extractSchemaContent, INDEX_LANGUAGES, indexedByName } from '../src/analyzer/schema-extract';
import { SchemaIndex } from '../src/analyzer/schema-index';
import { ALL_PLATFORMS, type PlatformId } from '../src/analyzer/target-platforms';
import type { AnalyzerDiagnostic } from '../src/analyzer/types';
import {
  artifactFileName,
  artifactSnippet,
  hdiNamespaceOf,
  isClassic,
  MAX_OBJECT_NAME,
  nameProblem,
  objectNameOf,
  readFolderContext,
  snippetText,
  staticSnippets,
  templateGroups,
  type FolderContext,
} from '../src/artifacts/naming';
import { ARTIFACT_TEMPLATES, type ArtifactFile, type ArtifactTemplate } from '../src/artifacts/templates';
import { formatDocument } from '../src/formatter/dispatch';
import { REPO_ROOT } from './helpers/samples';

interface Menu {
  readonly command: string;
  readonly when?: string;
  readonly group?: string;
}
const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
  contributes: {
    languages: { id: string; extensions?: string[] }[];
    commands: { command: string; title: string; shortTitle?: string }[];
    menus: Record<string, Menu[]>;
  };
};

const template = (id: string): ArtifactTemplate => {
  const found = ARTIFACT_TEMPLATES.find((t) => t.id === id);
  assert.ok(found, `no template ${id}`);
  return found;
};
const languageOf = (suffix: string): string | undefined =>
  pkg.contributes.languages.find((l) => l.extensions?.includes(`.${suffix}`))?.id;
const filesOf = (t: ArtifactTemplate): ArtifactFile[] => (t.companion ? [t.file, t.companion] : [t.file]);
const textOf = (t: ArtifactTemplate, file: ArtifactFile, name: string, namespace: string): string =>
  snippetText(artifactSnippet(t, file, name, namespace));

const ROOT = 'mem://ws';

/** The findings of every file of `t` with the complete index of a module that holds just them and a `.hdiconfig`. */
function findings(t: ArtifactTemplate, name: string, namespace: string, targetPlatforms: readonly PlatformId[]): AnalyzerDiagnostic[] {
  const files = filesOf(t).map((file) => ({ path: `src/${artifactFileName(t, file, name)}`, suffix: file.suffix, text: textOf(t, file, name, namespace) }));
  if (!isClassic(t) && t.id !== 'hdi-config') {
    const config = template('hdi-config');
    const mapped = textOf(config, config.file, '', '');
    // the skeleton leaves out .hdbcds, which SAP HANA Cloud does not have
    const text = t.id === 'hdi-cds' ? mapped.replace('"file_suffixes": {', '$& "hdbcds": { "plugin_name": "com.sap.hana.di.cds" },') : mapped;
    files.push({ path: '.hdiconfig', suffix: 'hdiconfig', text });
  }
  const index = new SchemaIndex();
  for (const f of files) {
    const own = languageOf(f.suffix);
    const languageId = indexedByName(f.path) ?? (own !== undefined && INDEX_LANGUAGES.includes(own) ? own : undefined);
    const file = `${ROOT}/${f.path}`;
    if (languageId !== undefined) index.set(file, extractSchemaContent({ text: f.text, languageId, file, root: ROOT, path: f.path }));
  }
  index.markComplete();
  return files.flatMap((f) => {
    const languageId = languageOf(f.suffix);
    if (languageId === undefined) return []; // a .csv file
    // the rules that are off by default, too
    const options = { targetPlatforms, schemaIndex: index, schemaIndexFile: `${ROOT}/${f.path}`, fileNameConvention: true, variableColon: 'all' } as const;
    return analyzeDocument({ text: f.text, languageId, filePath: `/w/${f.path}`, options });
  });
}

const listed = (diags: readonly AnalyzerDiagnostic[]): string[] => diags.map((d) => `${d.ruleId}: ${d.message}`);

// ---- skeletons ----------------------------------------------------------------------------------------------------

test('templates: the first set, each with a registered suffix', () => {
  const suffixes = (classic: boolean): string[] =>
    [...new Set(ARTIFACT_TEMPLATES.filter((t) => isClassic(t) === classic).flatMap((t) => filesOf(t).map((f) => f.suffix)))].sort();
  assert.deepEqual(suffixes(false), [
    'csv',
    'hdbcds',
    'hdbfunction',
    'hdbgrants',
    'hdbindex',
    'hdblibrary',
    'hdbprocedure',
    'hdbrole',
    'hdbsequence',
    'hdbsynonym',
    'hdbsynonymconfig',
    'hdbtable',
    'hdbtabledata',
    'hdbtabletype',
    'hdbtrigger',
    'hdbview',
    'hdiconfig',
  ]);
  assert.deepEqual(suffixes(true), [
    'hdbdd',
    'hdbprocedure',
    'hdbrole',
    'hdbschema',
    'hdbtable',
    'hdbti',
    'hdbview',
    'xsaccess',
    'xsapp',
    'xsjs',
    'xsjslib',
    'xsodata',
  ]);
  assert.equal(new Set(ARTIFACT_TEMPLATES.map((t) => t.id)).size, ARTIFACT_TEMPLATES.length);
  for (const t of ARTIFACT_TEMPLATES) for (const f of filesOf(t)) assert.ok(f.suffix === 'csv' || languageOf(f.suffix), `.${f.suffix} has a language`);
});

test('templates: a new file has no diagnostics on the platforms of its template', () => {
  for (const t of ARTIFACT_TEMPLATES) {
    for (const platforms of [t.platforms, ...t.platforms.map((p) => [p])]) {
      for (const namespace of ['acme.app', '']) {
        assert.deepEqual(listed(findings(t, 'ORDERS', namespace, platforms)), [], `${t.id} for ${platforms.join(', ')} in '${namespace}'`);
      }
    }
  }
});

test('templates: with further target platforms, only an XS Classic file gets findings, and only the migration hints', () => {
  for (const t of ARTIFACT_TEMPLATES) {
    for (const platforms of [ALL_PLATFORMS, ['xsc', 'hdi'], ['hdi', 'cloud']] as PlatformId[][]) {
      if (!t.platforms.some((p) => platforms.includes(p))) continue;
      const found = findings(t, 'ORDERS', 'acme.app', platforms);
      assert.deepEqual(listed(found.filter((d) => !(isClassic(t) && d.category === 'migration'))), [], `${t.id} for ${platforms.join(', ')}`);
    }
  }
});

test('templates: the formatter with its defaults changes nothing', () => {
  for (const t of ARTIFACT_TEMPLATES) {
    for (const file of filesOf(t)) {
      const languageId = languageOf(file.suffix);
      // JavaScript is formatted by VS Code
      if (languageId === undefined || languageId.startsWith('xsjs')) continue;
      for (const namespace of ['acme.app', '']) {
        const text = textOf(t, file, 'ORDERS', namespace);
        assert.equal(formatDocument(languageId, text, {}, { tabSize: 2, insertSpaces: true, eol: '\n' }), text, t.id);
      }
    }
  }
});

test('templates: an unusual name is refused or gives a file without diagnostics', () => {
  const names = ['orders', 'my-orders', 'my.orders', '1ORDER', 'ORDER$A', 'A}B', "O'NEIL", 'A;B', '{x}', 'SELECT', 'Größe', 'A B', 'A"B', 'A\\B', 'a::B', 'A.', ''];
  const accepted = new Set<string>();
  for (const t of ARTIFACT_TEMPLATES) {
    if (t.naming === 'fixed') continue;
    for (const name of names) {
      if (nameProblem(t, name, 'acme.app') !== undefined) continue;
      accepted.add(name);
      assert.deepEqual(listed(findings(t, name, 'acme.app', t.platforms)), [], `${t.id} '${name}'`);
      if (t.naming === 'object' && !isClassic(t)) assert.ok(textOf(t, t.file, name, 'acme.app').includes(`"acme.app::${name}"`), `${t.id} has the name '${name}'`);
    }
  }
  for (const name of ['A"B', 'A\\B', 'a::B', 'A.', '']) assert.ok(!accepted.has(name), `'${name}' is refused`);
  for (const name of ['orders', 'my-orders', 'A}B', 'ORDER$A']) assert.ok(accepted.has(name), `'${name}' is accepted`);
});

test('templates: a namespace is escaped for the language of the file', () => {
  const role = template('hdi-role');
  const text = textOf(role, role.file, 'Reader', 'acme\\app');
  assert.equal((JSON.parse(text) as { role: { name: string } }).role.name, 'acme\\app::Reader');
  const table = template('hdi-table');
  assert.match(textOf(table, table.file, 'ORDERS', 'a$1.b'), /^COLUMN TABLE "a\$1\.b::ORDERS" \(/);
  const cds = template('hdi-cds');
  assert.match(textOf(cds, cds.file, 'Orders', 'acme.my-app'), /^namespace acme\."my-app";/);
  assert.match(textOf(cds, cds.file, 'Orders', ''), /^entity Orders \{/);
});

test('templates: an XS Classic object without a known package has the package as its first tab stop', () => {
  const t = template('xsc-procedure');
  assert.match(artifactSnippet(t, t.file, 'LOAD', ''), /^PROCEDURE "\$\{3:MY_SCHEMA\}"\."\$\{1:my\.pkg\}::LOAD"/);
  assert.match(artifactSnippet(t, t.file, 'LOAD', 'acme.app'), /^PROCEDURE "\$\{3:MY_SCHEMA\}"\."acme\.app::LOAD"/);
  const hdi = template('hdi-procedure');
  assert.match(artifactSnippet(hdi, hdi.file, 'LOAD', ''), /^PROCEDURE "LOAD"/);
});

test('templates: the synonym is declared in one file and configured in the other; the import reads the new CSV file', () => {
  const synonym = template('hdi-synonym');
  assert.deepEqual(JSON.parse(textOf(synonym, synonym.companion!, 'EXT', 'acme')), { 'acme::EXT': {} });
  assert.deepEqual(JSON.parse(textOf(synonym, synonym.file, 'EXT', 'acme')), { 'acme::EXT': { target: { schema: 'EXT_SCHEMA', object: 'EXT_TABLE' } } });
  const data = template('hdi-table-data');
  assert.equal(artifactFileName(data, data.companion!, 'orders'), 'orders.csv');
  assert.match(textOf(data, data.file, 'orders', 'acme'), /"file_name": "acme::orders\.csv"/);
});

test('snippetText: tab stops become their default text', () => {
  assert.equal(snippetText('a ${1:b} ${2|c,d|} \\$ \\} \\\\ ${1:b}'), 'a b c $ } \\ b');
  assert.equal(snippetText('$.hdb "${3:x\\}y}" \\"'), '$.hdb "x}y" \\"');
  assert.equal(snippetText('${1|only|};'), 'only;');
});

// ---- names --------------------------------------------------------------------------------------------------------

test('names: the file is named after the object; a typed suffix is dropped', () => {
  const t = template('hdi-table');
  assert.equal(artifactFileName(t, t.file, 'ORDERS'), 'ORDERS.hdbtable');
  assert.equal(objectNameOf(t, ' ORDERS.hdbtable '), 'ORDERS');
  assert.equal(objectNameOf(t, 'ORDERS.HDBTABLE'), 'ORDERS');
  assert.equal(objectNameOf(t, 'ORDERS.v2'), 'ORDERS.v2');
  assert.equal(objectNameOf(template('hdi-synonym'), 'EXT.hdbsynonym'), 'EXT');
  const access = template('xsc-xsaccess');
  assert.equal(artifactFileName(access, access.file, ''), '.xsaccess');
});

test('names: what cannot name the file or the object is refused', () => {
  const problem = (id: string, name: string, namespace: string | undefined = ''): string | undefined => nameProblem(template(id), name, namespace);
  assert.equal(problem('hdi-table', 'ORDERS'), undefined);
  assert.match(problem('hdi-table', 'acme::ORDERS')!, /without its namespace/);
  assert.match(problem('hdi-table', 'A/B')!, /file name/);
  assert.match(problem('hdi-table', 'ORDER$A')!, /HDI allows/);
  assert.equal(problem('xsc-table', 'ORDER$A'), undefined);
  assert.match(problem('hdi-cds', 'My-Model')!, /CDS name/);
  assert.match(problem('xsc-cds', '1Model')!, /CDS name/);
  assert.match(problem('xsc-role', 'my role')!, /role name/);
  // the namespace and the separator count
  assert.equal(problem('hdi-table', 'A'.repeat(MAX_OBJECT_NAME - 6), 'acme'), undefined);
  assert.match(problem('hdi-table', 'A'.repeat(MAX_OBJECT_NAME - 5), 'acme')!, /longer than 127/);
  assert.equal(problem('hdi-grants', 'g'.repeat(130)), undefined);
});

// ---- the folder ---------------------------------------------------------------------------------------------------

/** The context of `folder` in a workspace folder with these files (path -> text). */
const contextOf = (folder: string, files: Readonly<Record<string, string>>): Promise<FolderContext> =>
  readFolderContext(folder.split('/').filter(Boolean), (folders, name) => Promise.resolve(files[[...folders, name].join('/')]));
const namespaceIn = async (folder: string, files: Readonly<Record<string, string>>): Promise<string | undefined> => hdiNamespaceOf(await contextOf(folder, files));

test('namespace [HDI]: `append` adds the folders below the .hdinamespace, `ignore` does not', async () => {
  const append = { 'db/src/.hdinamespace': '{ "name": "acme.app", "subfolder": "append" }' };
  assert.equal(await namespaceIn('db/src', append), 'acme.app');
  assert.equal(await namespaceIn('db/src/data', append), 'acme.app.data');
  assert.equal(await namespaceIn('db/src/data/import', append), 'acme.app.data.import');
  assert.equal(await namespaceIn('db/cfg', append), '');
  const ignore = { 'db/src/.hdinamespace': '{ "name": "acme.app", "subfolder": "ignore" }' };
  assert.equal(await namespaceIn('db/src', ignore), 'acme.app');
  assert.equal(await namespaceIn('db/src/data/import', ignore), 'acme.app');
});

test('namespace [HDI]: the nearest .hdinamespace counts; an empty name gives no prefix', async () => {
  const files = {
    '.hdinamespace': '{ "name": "acme", "subfolder": "append" }',
    'src/defaults/.hdinamespace': '{ "name": "", "subfolder": "ignore" }',
    'src/open/.hdinamespace': '{ "name": "", "subfolder": "append" }',
  };
  assert.equal(await namespaceIn('', files), 'acme');
  assert.equal(await namespaceIn('src', files), 'acme.src');
  assert.equal(await namespaceIn('src/defaults/roles', files), '');
  assert.equal(await namespaceIn('src/open', files), '');
  assert.equal(await namespaceIn('src/open/data', files), 'data');
});

test('namespace [HDI]: a .hdinamespace that cannot be read gives no namespace, not a wrong one', async () => {
  for (const text of ['', '{ "name": ', '[]', '{ "subfolder": "append" }', '{ "name": 1 }']) {
    assert.equal(await namespaceIn('src', { 'src/.hdinamespace': text }), undefined, text);
  }
});

test('package [XSC]: the folder path, from the root that the namespaces of other files show', () => {
  const index = new SchemaIndex();
  assert.equal(index.packageOfFolder(ROOT, ['repo', 'acme', 'app', 'data']), 'repo.acme.app.data');
  assert.equal(index.packageOfFolder(ROOT, []), '');
  const file = `${ROOT}/repo/acme/app/model.hdbdd`;
  const text = 'namespace acme.app;\nentity Model { key ID : Integer; };';
  index.set(file, extractSchemaContent({ text, languageId: 'hdbdd', file, root: ROOT, path: 'repo/acme/app/model.hdbdd' }));
  assert.equal(index.packageOfFolder(ROOT, ['repo', 'acme', 'app', 'data']), 'acme.app.data');
  assert.equal(index.packageOfFolder('mem://other', ['repo', 'acme']), 'repo.acme');
});

test('platforms: the nearest folder with a marker file decides', async () => {
  const files = { 'mta.yaml': '', 'db/src/.hdiconfig': '{}', 'classic/.xsapp': '{}', 'classic/sub/.xsaccess': '{}' };
  assert.deepEqual((await contextOf('db/src/data', files)).platforms, ['hdi', 'cloud']);
  assert.deepEqual((await contextOf('db/cfg', files)).platforms, ['hdi', 'cloud']);
  assert.deepEqual((await contextOf('classic/sub', files)).platforms, ['xsc']);
  assert.deepEqual((await contextOf('docs', { 'db/.hdiconfig': '{}' })).platforms, []);
});

// ---- the picker ---------------------------------------------------------------------------------------------------

test('picker: only the kinds of the target platforms, grouped by category', () => {
  const ids = (target: PlatformId[], folder: PlatformId[] = []): string[] => templateGroups(target, folder).flatMap((g) => g.templates.map((t) => t.id));
  assert.ok(ids(['xsc']).every((id) => id.startsWith('xsc-')));
  assert.ok(ids(['cloud']).every((id) => id.startsWith('hdi-')));
  assert.ok(!ids(['cloud']).includes('hdi-cds'), 'SAP HANA Cloud has no HDI CDS');
  assert.ok(ids(['hdi']).includes('hdi-cds'));
  assert.equal(ids([...ALL_PLATFORMS]).length, ARTIFACT_TEMPLATES.length);
  assert.deepEqual(
    templateGroups(['xsc'], []).map((g) => g.category),
    ['Tables, Views and Data', 'Routines', 'Security', 'XS Services', 'Configuration']
  );
});

test('picker: the kinds for the platform of the folder come first', () => {
  const groups = templateGroups(['xsc', 'hdi'], ['xsc']);
  const own = groups.filter((g) => g.ofFolder);
  assert.deepEqual(groups.slice(0, own.length), own);
  assert.ok(own.every((g) => g.templates.every(isClassic)));
  assert.ok(groups.slice(own.length).every((g) => g.templates.length > 0 && !g.templates.some(isClassic)));
  // a folder of a platform that is no target says nothing
  assert.ok(templateGroups(['hdi', 'cloud'], ['xsc']).every((g) => g.ofFolder));
});

test('.hdiconfig: a suffix without a build plug-in is reported, an unknown mapping is not', () => {
  const config = '{ "file_suffixes": { "hdbtable": { "plugin_name": "com.sap.hana.di.table" } } }';
  assert.equal(leavesOutSuffix(config, 'hdbtable'), false);
  assert.equal(leavesOutSuffix(config, 'hdbview'), true);
  assert.equal(leavesOutSuffix(config, 'csv'), true);
  assert.equal(leavesOutSuffix(config, 'hdbgrants'), false, 'the HDI Deployer reads it');
  assert.equal(leavesOutSuffix('{ "file_suffixes": { "*": { "plugin_name": "com.sap.hana.di.copyonly" } } }', 'hdbview'), false);
  assert.equal(leavesOutSuffix('{ "file_suffixes": ', 'hdbview'), false);
  assert.equal(leavesOutSuffix('{}', 'hdbview'), false);
});

test('.hdiconfig: the skeleton maps every suffix that the skeletons of all HDI platforms create', () => {
  const t = template('hdi-config');
  const text = textOf(t, t.file, '', '');
  for (const other of ARTIFACT_TEMPLATES) {
    if (isClassic(other) || !other.platforms.includes('cloud')) continue;
    for (const f of filesOf(other)) assert.equal(leavesOutSuffix(text, f.suffix), false, f.suffix);
  }
});

// ---- snippets and menus -------------------------------------------------------------------------------------------

test('snippets: artifacts.code-snippets is what the templates give (npm run build:snippets)', () => {
  const read = (name: string): Record<string, { prefix: string }> =>
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'snippets', name), 'utf8')) as Record<string, { prefix: string }>;
  const artifacts = read('artifacts.code-snippets');
  assert.deepEqual(artifacts, staticSnippets());
  const all = ['artifacts', 'sqlscript', 'xsjs'].flatMap((f) => Object.values(read(`${f}.code-snippets`)).map((s) => s.prefix));
  assert.equal(new Set(all).size, all.length, 'every prefix is used once');
  // the prefixes that snippets had before they moved into the templates
  for (const prefix of ['hdi-table', 'hdi-view', 'xsc-table', 'cds-entity', 'xsodata-service', 'hdi-role', 'hdi-grants', 'xsc-xsaccess', 'hdi-config', 'hana-proc', 'hana-tfunc', 'hana-sfunc', 'hana-lib']) {
    assert.ok(all.includes(prefix), prefix);
  }
});

test('snippets: the default text of every artifact snippet has no diagnostics', () => {
  for (const [title, s] of Object.entries(staticSnippets())) {
    for (const languageId of s.scope.split(',')) {
      const targetPlatforms: PlatformId[] = s.prefix.startsWith('xs') ? ['xsc'] : ['hdi'];
      // .hdbdd is XS Classic, and its entity needs no more than the file has
      if (languageId === 'hdbdd') targetPlatforms.splice(0, 1, 'xsc');
      const found = analyzeDocument({ text: snippetText(s.body.join('\n')), languageId, options: { targetPlatforms } });
      assert.deepEqual(listed(found), [], `${title} in ${languageId}`);
    }
  }
});

test('menus: the palette, the Explorer entry of a folder and of an artifact, and New File…', () => {
  const { commands, menus, languages } = pkg.contributes;
  const command = (id: string): { title: string; shortTitle?: string } => commands.find((c) => c.command === id)!;
  assert.equal(command('hanasql.newArtifact').title, 'SAP HANA: New Artifact…');
  assert.equal(command('hanasql.newArtifactHere').title, 'New SAP HANA Artifact…');
  assert.deepEqual(menus['file/newFile'].map((m) => m.command), ['hanasql.newArtifact']);
  assert.equal(menus.commandPalette.find((m) => m.command === 'hanasql.newArtifactHere')?.when, 'false');

  const [folder, file, ...rest] = menus['explorer/context'].filter((m) => m.command === 'hanasql.newArtifactHere');
  assert.deepEqual(rest, []);
  assert.equal(folder.when, 'explorerResourceIsFolder');
  assert.equal(file.group!.split('@')[0], folder.group!.split('@')[0], 'the same menu group');
  const pattern = /^!explorerResourceIsFolder && resourceLangId =~ \/(.*)\/$/.exec(file.when!);
  assert.ok(pattern, file.when);
  const matches = new RegExp(pattern[1]);
  // `ignore` is a language of VS Code that .hdiignore joins
  // `ignore` is a language of VS Code, and `hanasql-syntax` and `hana-artifact-syntax` have no files
  for (const { id, extensions } of languages) assert.equal(matches.test(id), extensions !== undefined, id);
  for (const id of ['sql', 'xml', 'xsl', 'xslt', 'json', 'jsonc', 'javascript', 'typescript', 'markdown', 'csv', 'plaintext']) assert.ok(!matches.test(id), id);
});
