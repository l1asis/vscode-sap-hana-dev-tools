/** Find All References and Rename for columns over the files of a workspace in memory, as the VS Code side reads them. */
import assert from 'node:assert/strict';
import { extractSchemaContent } from '../../src/analyzer/schema-extract';
import { SchemaIndex } from '../../src/analyzer/schema-index';
import { DATA_FILE_LANGUAGE, isDataFilePath } from '../../src/analyzer/tabledata-source';
import { COLUMN_MESSAGES, IMPORTER_LANGUAGES } from '../../src/sql/column-references';
import { mentions, ObjectReferences, type WorkspaceRename } from '../../src/sql/object-references';
import type { SiteFile } from '../../src/sql/object-sites';

const ROOT = 'mem://ws';

/** Path -> text. The suffix is the language, `.sql` is `hanasql`; a data file has the language of data files. */
export type Files = Record<string, string>;

export class Workspace {
  readonly index = new SchemaIndex();
  readonly files: SiteFile[];

  constructor(files: Files) {
    this.files = Object.entries(files).map(([path, text]) => {
      const suffix = path.slice(path.lastIndexOf('.') + 1);
      const languageId = isDataFilePath(path) ? DATA_FILE_LANGUAGE : suffix === 'sql' ? 'hanasql' : suffix;
      return { file: `${ROOT}/${path}`, root: ROOT, path, languageId, text };
    });
    for (const f of this.files) this.index.set(f.file, extractSchemaContent(f));
  }

  /** The file and the offset of the cursor: `<path>: <text with |>`, where the text without the `|` is in the file. */
  private at(cursor: string): { file: SiteFile; offset: number } {
    const [, path, marked] = /^(\S+): ([^]*)$/.exec(cursor)!;
    const file = this.files.find((f) => f.path === path);
    assert.ok(file, path);
    const start = file.text.indexOf(marked.replace('|', ''));
    assert.ok(start >= 0, cursor);
    return { file, offset: start + marked.indexOf('|') };
  }

  private read(references: ObjectReferences, cursor: string, typed?: string) {
    const { file, offset } = this.at(cursor);
    const target = references.targetAt(file, offset);
    assert.ok(target && !('error' in target), JSON.stringify(target));
    assert.ok(target.type === 'column' || target.type === 'nodeColumn', JSON.stringify(target));
    if (target.type === 'nodeColumn') return { target, files: [file] };
    const names = references.namesOf(target, typed);
    const importers = references.columns.importerNames(target);
    // as the VS Code side reads them: the files that mention a name, the importers of the object, then their data files
    const read = this.files.filter(
      (f) => f.languageId !== DATA_FILE_LANGUAGE && (references.filesOf(target).includes(f.file) || mentions(f.text, names) || (IMPORTER_LANGUAGES.includes(f.languageId) && mentions(f.text, importers)))
    );
    const data = references.columns.dataFilesOf(target, read);
    return { target, files: [...read, ...this.files.filter((f) => data.includes(f.file))] };
  }

  /** `<path>:<line> <text>` of each reference. */
  references(cursor: string, includeDeclaration = true): string[] {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor);
    return references.references(target, files, includeDeclaration).map((r) => {
      const { path, text } = this.files.find((f) => f.file === r.file)!;
      return `${path}:${text.slice(0, r.start).split('\n').length} ${text.slice(r.start, r.end)}`;
    });
  }

  /** The placeholder of the rename at `cursor`, or the message that refuses it. `indexed: false`: the index is off. */
  prepare(cursor: string, indexed = true): string {
    const { file, offset } = this.at(cursor);
    const references = new ObjectReferences(indexed ? this.index : new SchemaIndex());
    const target = indexed ? references.targetAt(file, offset) : null;
    if (!target) return references.refusalAt(file, offset, indexed);
    if ('error' in target) return target.error;
    const refusal = references.refusal(target);
    if (refusal !== undefined) return refusal;
    return target.placeholder;
  }

  private run(cursor: string, name: string): WorkspaceRename | { readonly error: string } {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor, name);
    return references.rename(target, files, name);
  }

  /** The messages of the OData services whose properties the rename at `cursor` to `name` changes, one per line, if any. */
  property(cursor: string, name: string): string | undefined {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor, name);
    return target.type === 'column' ? references.columns.propertyNotes(target, files, name).join('\n') || undefined : undefined;
  }

  /** The message of the files that the rename at `cursor` does not read but that write the column's name, if any. */
  unread(cursor: string): string | undefined {
    const references = new ObjectReferences(this.index);
    const { target, files } = this.read(references, cursor);
    if (target.type !== 'column') return undefined;
    const paths = references.columns.unread(target, files);
    return paths.length > 0 ? COLUMN_MESSAGES.unread(target.column, paths) : undefined;
  }

  refused(cursor: string, name: string): string {
    const result = this.run(cursor, name);
    assert.ok('error' in result, JSON.stringify(result));
    return result.error;
  }

  /** The changed files after the rename, and `<path>:<line> <label>` of the edits to confirm. */
  rename(cursor: string, name: string): { files: Files; confirm: string[] } {
    const result = this.run(cursor, name);
    assert.ok('edits' in result, JSON.stringify(result));
    const files: Files = {};
    const confirm: string[] = [];
    for (const { file, path, text } of this.files) {
      const edits = result.edits.filter((e) => e.file === file).sort((a, b) => b.start - a.start);
      if (edits.length === 0) continue;
      let out = text;
      edits.forEach((e, i) => {
        assert.ok(i === 0 || e.end <= edits[i - 1].start, 'the edits do not overlap');
        out = out.slice(0, e.start) + e.newText + out.slice(e.end);
        if (e.confirmation !== undefined) confirm.unshift(`${path}:${text.slice(0, e.start).split('\n').length} ${e.confirmation}`);
      });
      files[path] = out;
    }
    return { files, confirm };
  }
}
