/**
 * The operations that the development tools run: what the extension computes for an open file, without VS Code.
 */
'use strict';

const path = require('path');

const FORMAT_EDITOR = { tabSize: 2, insertSpaces: true, eol: '\n' };

/**
 * A file under test. `offsets` are the cursor positions of completion, hover and selection.
 * @typedef {{ name: string, languageId: string, text: string, offsets: number[], index?: object }} Input
 */

/**
 * The operations of a build and the languages that one of them reads. An operation that the build does not have yet is
 * left out.
 * @param {string} build a checkout with a compiled `out/`
 * @returns {{ operations: Record<string, { reads(input: Input): boolean, run(input: Input): unknown }>, languages: Set<string>,
 *   createIndex(): object, addToIndex(index: object, source: { name: string, languageId: string, text: string }): void }}
 */
function operationsOf(build) {
  const missing = [];
  const load = (module) => {
    const file = path.join(build, 'out', 'src', `${module}.js`);
    try {
      return require(file);
    } catch (e) {
      if (e.code !== 'MODULE_NOT_FOUND' || !e.message.includes(file)) throw e;
      missing.push(module);
      return {};
    }
  };
  const { analyzeDocument, ANALYZER_LANGUAGES = [] } = load('analyzer/dispatch');
  const { formatDocument, ALL_FORMATTER_LANGUAGES = [] } = load('formatter/dispatch');
  const { extractSchemaContent, indexedByName, INDEX_LANGUAGES = [] } = load('analyzer/schema-extract');
  const { SchemaIndex } = load('analyzer/schema-index');
  const { sqlSemanticTokens, indexResolver } = load('sql/sql-tokens');
  const { sqlFoldingRanges, sqlSelectionRanges } = load('sql/sql-structure');
  const { readObjectSites, OBJECT_SITE_LANGUAGES = [] } = load('sql/object-sites');
  const { getSqlCompletions, getSqlHover, SQL_INTELLISENSE_LANGUAGES = [] } = load('sql/intellisense-core');
  const { isDesignTimeConfigOrKvMode, getArtifactCompletions, getArtifactHover } = load('sql/artifact-intellisense');
  const { objectPositionAt } = load('sql/workspace-intellisense');
  const { getXsjsCompletions, getXsjsHover } = load('xsjs/intellisense-core');
  const { tokenize } = load('formatter/tokenizer');

  const isXsjs = ({ languageId }) => languageId === 'xsjs' || languageId === 'xsjslib';
  const isKeyValue = ({ languageId, text }) => isDesignTimeConfigOrKvMode(languageId, text);
  const isSql = (input) => SQL_INTELLISENSE_LANGUAGES.includes(input.languageId) && !isKeyValue(input);
  const isIndexed = ({ name, languageId }) => indexedByName?.(name) !== undefined || INDEX_LANGUAGES.includes(languageId);
  const site = ({ name, languageId, text }) => ({ file: name, root: '', path: name, languageId, text });
  const extract = (source) => extractSchemaContent({ ...site(source), languageId: indexedByName?.(source.name) ?? source.languageId });
  const atCursor = (sql, xsjs, artifact) => (input) =>
    input.offsets.map((at) => {
      if (isXsjs(input)) return xsjs(input.text, at);
      return isKeyValue(input) ? artifact(input.languageId, input.text, at) : sql(input.text, at, { schemaIndex: input.index, schemaIndexFile: input.name });
    });
  const hasCursor = (input) => isXsjs(input) || isSql(input) || isKeyValue(input);

  const all = {
    analyze: analyzeDocument && {
      reads: ({ languageId }) => ANALYZER_LANGUAGES.includes(languageId),
      run: ({ name, languageId, text, index }) =>
        analyzeDocument({
          text,
          languageId,
          filePath: name,
          options: { namingConventions: 'importExport', ...(index && { schemaIndex: index, schemaIndexFile: name }) },
        }),
    },
    format: formatDocument && {
      reads: ({ languageId }) => ALL_FORMATTER_LANGUAGES.includes(languageId),
      run: ({ languageId, text }) => formatDocument(languageId, text, { maxLineLength: 80 }, FORMAT_EDITOR),
    },
    index: extractSchemaContent && { reads: isIndexed, run: extract },
    tokens: sqlSemanticTokens && { reads: isSql, run: ({ text, index }) => sqlSemanticTokens(text, index && indexResolver?.(index)) },
    folding: sqlFoldingRanges && { reads: isSql, run: ({ text, languageId }) => sqlFoldingRanges(text, languageId) },
    objects: readObjectSites && {
      reads: ({ languageId }) => OBJECT_SITE_LANGUAGES.includes(languageId),
      run: (input) => readObjectSites(site(input)),
    },
    selection: sqlSelectionRanges && { reads: isSql, run: ({ text, languageId, offsets }) => sqlSelectionRanges(text, languageId, offsets) },
    completion: getSqlCompletions && { reads: hasCursor, run: atCursor(getSqlCompletions, getXsjsCompletions, getArtifactCompletions) },
    hover: getSqlHover && { reads: hasCursor, run: atCursor(getSqlHover, getXsjsHover, getArtifactHover) },
    positions: objectPositionAt && {
      reads: isSql,
      run: ({ text }) => {
        const code = tokenize(text);
        return code.map((_, k) => objectPositionAt(code, k));
      },
    },
  };
  const operations = Object.fromEntries(Object.entries(all).filter(([, operation]) => operation));
  if (!operations.analyze || !operations.format) throw new Error(`${build} has no ${missing.join(', ')}`);
  return {
    operations,
    languages: new Set([...ANALYZER_LANGUAGES, ...ALL_FORMATTER_LANGUAGES, ...INDEX_LANGUAGES, ...OBJECT_SITE_LANGUAGES, ...SQL_INTELLISENSE_LANGUAGES]),
    createIndex: () => new SchemaIndex(),
    addToIndex: (index, source) => {
      if (isIndexed(source)) index.set(source.name, extract(source));
    },
  };
}

module.exports = { operationsOf };
