import { format } from './formatter';
import {
  EditorOptions,
  PartialFormatterOptions,
  ResolvedFormatterOptions,
  resolveOptions,
} from './options';
import { finalizeDocument, normalizeCommentText } from './shared';

const MARKER_RE = /^\s*==\s*(version|dev-version|migration)\s*=\s*(\d+)\s*((?:\/\*|--).*)?$/i;
const PRAGMA_OFF_LINE_RE = /(?:--|\/\*)\s*hanasql-format\s*:?\s*off\b/i;
const PRAGMA_ON_LINE_RE = /(?:--|\/\*)\s*hanasql-format\s*:?\s*on\b/i;

/** One section of a `.hdbmigrationtable` file (hdbrole-formatting.md §2). */
export interface MigrationTableSection {
  /** The section's marker line, or `null` for the text before the first marker. */
  readonly marker: { readonly kind: string; readonly num: string; readonly comment: string | undefined } | null;
  /** Offsets of the body in the text: from after the marker line's line break to the start of the next marker line. */
  readonly bodyStart: number;
  readonly bodyEnd: number;
}

/**
 * Splits a `.hdbmigrationtable` file at its `== version` / `== dev-version` / `== migration` marker lines. A line
 * inside a `hanasql-format off` region is never a marker. The first section (no marker) holds the text before the
 * first marker and may be empty. Shared by the formatter and the style rules (style-rules.md §3.6).
 */
export function splitMigrationTable(text: string): MigrationTableSection[] {
  const sections: MigrationTableSection[] = [];
  let marker: MigrationTableSection['marker'] = null;
  let bodyStart = 0;
  let inPragmaOff = false;
  const lineBreak = /\r\n|\r|\n/g;
  let lineStart = 0;
  while (lineStart <= text.length) {
    lineBreak.lastIndex = lineStart;
    const br = lineBreak.exec(text);
    const lineEnd = br ? br.index : text.length;
    const next = br ? br.index + br[0].length : text.length + 1;
    const line = text.slice(lineStart, lineEnd);
    if (!inPragmaOff) {
      const m = MARKER_RE.exec(line);
      if (m) {
        sections.push({ marker, bodyStart, bodyEnd: lineStart });
        marker = { kind: m[1].toLowerCase(), num: m[2], comment: m[3]?.trim() || undefined };
        bodyStart = Math.min(next, text.length);
        lineStart = next;
        continue;
      }
      if (PRAGMA_OFF_LINE_RE.test(line) && !PRAGMA_ON_LINE_RE.test(line)) inPragmaOff = true;
    } else if (PRAGMA_ON_LINE_RE.test(line)) {
      inPragmaOff = false;
    }
    lineStart = next;
  }
  sections.push({ marker, bodyStart, bodyEnd: text.length });
  return sections;
}

/**
 * Format `.hdbmigrationtable` files by normalizing `== version` / `== dev-version` / `== migration`
 * section headers and delegating each SQL/DDL body section to the core HANA SQL formatter.
 */
export function formatMigrationTable(
  text: string,
  userOptions?: PartialFormatterOptions | ResolvedFormatterOptions,
  editor?: EditorOptions
): string {
  const o = resolveOptions(userOptions, editor);
  if (o.enable === false || text.trim() === '') {
    return text === '' ? '' : text;
  }

  const sections = splitMigrationTable(text).map((sec) => {
    let markerLine: string | null = null;
    if (sec.marker) {
      markerLine = `== ${sec.marker.kind} = ${sec.marker.num}`;
      const rawComment = sec.marker.comment;
      if (rawComment) {
        const isLine = rawComment.startsWith('//') || rawComment.startsWith('--');
        markerLine += ' ' + normalizeCommentText(rawComment, isLine, o);
      }
    }
    return { markerLine, bodyLines: text.slice(sec.bodyStart, sec.bodyEnd).replace(/\r\n?/g, '\n').split('\n') };
  });

  const sqlOpts: ResolvedFormatterOptions = {
    ...o,
    insertFinalNewline: false,
    endOfLine: 'lf',
    eol: '\n',
  };

  const out: string[] = [];

  for (let idx = 0; idx < sections.length; idx++) {
    const sec = sections[idx];
    const hasMarker = sec.markerLine !== null;

    // Blank line separator between consecutive non-empty sections / headers
    if (out.length > 0 && hasMarker) {
      out.push('');
    }
    if (hasMarker) {
      out.push(sec.markerLine!);
    }

    // Trim leading/trailing empty lines inside the section body before SQL formatting
    let start = 0;
    while (start < sec.bodyLines.length && sec.bodyLines[start].trim() === '') start++;
    let end = sec.bodyLines.length;
    while (end > start && sec.bodyLines[end - 1].trim() === '') end--;

    if (end > start) {
      const rawBody = sec.bodyLines.slice(start, end).join('\n');
      const formattedBody = format(rawBody, sqlOpts, { ...editor, eol: '\n' })
        .replace(/\r\n?/g, '\n')
        .replace(/\n+$/, '');
      if (formattedBody.length > 0) {
        out.push(...formattedBody.split('\n'));
      }
    }
  }

  return finalizeDocument(out, o);
}
