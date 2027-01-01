/** The lines of files and of the definitions in the database (`docs/specs/connectivity/sqlscript-debugger.md` §3). */
import { normalizeNamePart } from '../analyzer/schema-index';
import { tokenize } from '../formatter/tokenizer';
import type { DebugObject } from './debug-client';
import type { SqlConnection } from './sql';
import { decodeText } from './sql-values';

/** A procedure, function or library that a file defines. */
export interface FileRoutine {
  readonly kind: 'procedure' | 'function' | 'library';
  readonly schema?: string;
  readonly name: string;
  /** The line of its first word, from 1. */
  readonly line: number;
}

/** A routine of the database with the lines of its definition; `undefined` when the user may not read them. */
export interface Definition {
  readonly object: DebugObject;
  readonly lines: readonly string[] | undefined;
  /** The database does not debug it, and `lines` has only its head. */
  readonly isEncrypted?: true;
}

const COMMENTS: ReadonlySet<string> = new Set(['lineComment', 'blockComment']);
const BEFORE: ReadonlySet<string> = new Set(['CREATE', 'REPLACE', 'ALTER']);
const KINDS: ReadonlyMap<string, FileRoutine['kind']> = new Map([['PROCEDURE', 'procedure'], ['FUNCTION', 'function'], ['LIBRARY', 'library']]);
/** A text that a definition has more often says little about its place. */
const COMMON = 20;

export const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/);
/** What counts of a line. In a script, the `;` after the last `END` is not part of the definition. */
const coreOf = (line: string): string => line.trim().replace(/[\s;]+$/, '');
export const isSameLine = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && coreOf(a) === coreOf(b);

/** The routines of a file in their order. */
export function routinesOf(text: string): FileRoutine[] {
  const tokens = tokenize(text).filter(({ type }) => !COMMENTS.has(type));
  const reached = { offset: 0, line: 1 };
  /** The offsets come in their order. */
  const lineAt = (offset: number): number => {
    reached.line += linesOf(text.slice(reached.offset, offset)).length - 1;
    reached.offset = offset;
    return reached.line;
  };
  const found: FileRoutine[] = [];
  tokens.forEach((token, i) => {
    const kind = token.type === 'word' ? KINDS.get(token.text.toUpperCase()) : undefined;
    if (!kind) return;
    const before = tokens[i - 1];
    const isCreated = before?.type === 'word' && BEFORE.has(before.text.toUpperCase());
    let start = i;
    if (before && !isCreated) {
      // a member of a library has no CREATE
      if (before.text !== ';' || found.at(-1)?.kind === 'library') return;
    } else if (before) {
      while (start > 0 && tokens[start - 1].text !== ';') start--;
    }
    const names: string[] = [];
    for (let k = i + 1; names.length < 3; k += 2) {
      const part = tokens[k];
      if (!part || (part.type !== 'word' && part.type !== 'qident')) break;
      names.push(normalizeNamePart(part.text));
      if (tokens[k + 1]?.text !== '.') break;
    }
    const name = names.pop();
    if (name !== undefined) found.push({ kind, schema: names.pop(), name, line: lineAt(tokens[start].start) });
  });
  return found;
}

/** The routine that a line belongs to. */
export const routineAt = (routines: readonly FileRoutine[], line: number): FileRoutine | undefined => routines.filter((routine) => routine.line <= line).pop() ?? routines[0];

/** What to add to a line of `file` to get the one of `definition`: where the most lines have the same text. Only the lines from `from` to `to` count, from 1. */
export function offsetOf(file: readonly string[], definition: readonly string[], from = 1, to = file.length): number | undefined {
  const places = new Map<string, number[]>();
  definition.forEach((line, i) => {
    const text = coreOf(line);
    if (!text) return;
    const known = places.get(text);
    if (known) known.push(i);
    else places.set(text, [i]);
  });
  const best = (most: number): number | undefined => {
    const votes = new Map<number, number>();
    for (let i = from - 1; i < to; i++) {
      const found = places.get(coreOf(file[i])) ?? [];
      if (found.length <= most) for (const place of found) votes.set(place - i, (votes.get(place - i) ?? 0) + 1);
    }
    // with the same number of lines, the smaller move
    return [...votes].sort(([a, n], [b, m]) => m - n || Math.abs(a) - Math.abs(b))[0]?.[0];
  };
  return best(COMMON) ?? best(Infinity);
}

const OBJECTS = {
  procedure: 'SELECT SCHEMA_NAME AS SCHEMA, PROCEDURE_NAME AS NAME, DEFINITION, IS_ENCRYPTED FROM SYS.PROCEDURES WHERE PROCEDURE_NAME = ?',
  function: 'SELECT SCHEMA_NAME AS SCHEMA, FUNCTION_NAME AS NAME, DEFINITION, IS_ENCRYPTED FROM SYS.FUNCTIONS WHERE FUNCTION_NAME = ?',
  library: 'SELECT SCHEMA_NAME AS SCHEMA, LIBRARY_NAME AS NAME, DEFINITION FROM SYS.LIBRARIES WHERE LIBRARY_NAME = ?',
} as const;

const textOf = (value: unknown): string => (Buffer.isBuffer(value) ? decodeText(value) : typeof value === 'string' ? value : '');

/** Reads the definitions for one debug session, each once. */
export class Definitions {
  private readonly known = new Map<string, Promise<Definition[]>>();

  constructor(
    private readonly connection: Pick<SqlConnection, 'query'>,
    /** The schemas for a routine without one in its file, in their order. */
    private readonly schemas: readonly string[],
  ) {}

  private named(kind: FileRoutine['kind'], name: string): Promise<Definition[]> {
    const key = `${kind} ${name}`;
    const known = this.known.get(key) ?? this.connection.query(OBJECTS[kind], [name]).then((rows) =>
      rows.map(({ SCHEMA, NAME, DEFINITION, IS_ENCRYPTED }) => {
        const text = textOf(DEFINITION);
        return { object: { namespace: String(SCHEMA), name: String(NAME) }, lines: text ? linesOf(text) : undefined, ...(IS_ENCRYPTED === 'TRUE' ? { isEncrypted: true } : {}) };
      }),
    );
    // another request can work
    known.catch(() => this.known.delete(key));
    this.known.set(key, known);
    return known;
  }

  /** The object of a routine of a file. */
  async of({ kind, schema, name }: FileRoutine): Promise<Definition | undefined> {
    const found = await this.named(kind, name);
    for (const wanted of schema === undefined ? this.schemas : [schema]) {
      const definition = found.find(({ object }) => object.namespace === wanted);
      if (definition) return definition;
    }
    return schema === undefined && found.length === 1 ? found[0] : undefined;
  }

  /** The definition of an object that the debugger names. */
  async ofObject({ namespace, name }: DebugObject): Promise<Definition | undefined> {
    for (const kind of ['procedure', 'function', 'library'] as const) {
      const definition = (await this.named(kind, name)).find(({ object }) => object.namespace === namespace);
      if (definition) return definition;
    }
    return undefined;
  }
}
