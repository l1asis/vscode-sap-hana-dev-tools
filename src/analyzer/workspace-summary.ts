/**
 * Positions and the summary text of workspace analysis (docs/specs/diagnostics/workspace-analysis.md §6, §8).
 * Pure TypeScript, no VS Code dependency.
 */
import type { DiagnosticSeverityLevel } from './types';
import type { SkipReason } from './workspace-files';

export interface TextPosition {
  readonly line: number;
  readonly character: number;
}

/** Offset -> zero-based line and character; `\r\n`, `\r` and `\n` end a line, as VS Code counts them. */
export function createPositionMapper(text: string): (offset: number) => TextPosition {
  const starts = [0];
  /** End of each line's text, before its line break. */
  const ends: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 13 /* \r */ || ch === 10 /* \n */) {
      ends.push(i);
      if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
      starts.push(i + 1);
    }
  }
  ends.push(text.length);
  return (offset) => {
    const at = Math.max(0, Math.min(offset, text.length));
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    // an offset inside a line break is clamped to the line's length, as VS Code does
    return { line: lo, character: Math.min(at, ends[lo]) - starts[lo] };
  };
}

export interface SummaryDiagnostic {
  readonly ruleId: string;
  readonly severity: DiagnosticSeverityLevel;
}

export interface SummaryFile {
  /** Workspace folder name. */
  readonly root: string;
  /** Relative to the workspace folder, `/` separated. */
  readonly path: string;
  readonly diagnostics: readonly SummaryDiagnostic[];
}

export interface SummarySkipped {
  readonly root: string;
  readonly path: string;
  readonly reason: SkipReason;
}

export type SummaryStatus =
  | { readonly kind: 'finished' }
  | { readonly kind: 'cancelled'; readonly done: number; readonly total: number }
  | { readonly kind: 'limit'; readonly maxFiles: number };

export interface SummaryInput {
  /** The end of the run. */
  readonly date: Date;
  readonly roots: readonly string[];
  readonly targetPlatforms: readonly string[];
  /** Analyzed files, open files included. */
  readonly files: readonly SummaryFile[];
  readonly skipped: readonly SummarySkipped[];
  readonly status: SummaryStatus;
}

const SEVERITIES: readonly DiagnosticSeverityLevel[] = ['error', 'warning', 'information', 'hint'];

const pad2 = (n: number): string => String(n).padStart(2, '0');

function timestamp(d: Date): string {
  return (
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
    `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  );
}

function severityCount(n: number, severity: DiagnosticSeverityLevel): string {
  if (severity === 'information') return `${n} information`;
  return `${n} ${severity}${n === 1 ? '' : 's'}`;
}

/** Rows with aligned columns: `right[i]` right-aligns column `i`; two spaces between columns, two before a row. */
function table(header: readonly string[], rows: readonly (readonly string[])[], right: readonly boolean[]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: readonly string[]): string =>
    `  ${cells
      .map((c, i) => (i === cells.length - 1 && !right[i] ? c : right[i] ? c.padStart(widths[i]) : c.padEnd(widths[i])))
      .join('  ')}`;
  return [line(header), ...rows.map(line)];
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The text of the `SAP HANA Analysis` output channel (§6). */
export function formatWorkspaceSummary(input: SummaryInput): string {
  const totals = new Map<DiagnosticSeverityLevel, number>(SEVERITIES.map((s) => [s, 0]));
  const rules = new Map<string, { ruleId: string; severity: DiagnosticSeverityLevel; count: number; files: Set<string> }>();
  const fileRows: { label: string; counts: number[] }[] = [];

  for (const file of input.files) {
    const label = `${file.root}/${file.path}`;
    const counts = SEVERITIES.map(() => 0);
    for (const d of file.diagnostics) {
      totals.set(d.severity, (totals.get(d.severity) ?? 0) + 1);
      counts[SEVERITIES.indexOf(d.severity)]++;
      const key = `${d.ruleId}\u0000${d.severity}`;
      let row = rules.get(key);
      if (!row) rules.set(key, (row = { ruleId: d.ruleId, severity: d.severity, count: 0, files: new Set() }));
      row.count++;
      row.files.add(label);
    }
    if (file.diagnostics.length > 0) fileRows.push({ label, counts });
  }

  const total = [...totals.values()].reduce((a, b) => a + b, 0);
  const out: string[] = [
    `SAP HANA workspace analysis, ${timestamp(input.date)}`,
    `Roots: ${input.roots.join(', ')}`,
    `Target platforms: ${input.targetPlatforms.join(', ')}`,
    `Files: ${input.files.length} analyzed, ${fileRows.length} with problems, ${input.skipped.length} skipped`,
    `Problems: ${total} (${SEVERITIES.map((s) => severityCount(totals.get(s) ?? 0, s)).join(', ')})`,
  ];
  if (input.status.kind === 'cancelled') out.push(`Cancelled after ${input.status.done} of ${input.status.total} files.`);
  if (input.status.kind === 'limit') {
    out.push(`Stopped at the file limit of ${input.status.maxFiles} (hanasql.analyze.workspace.maxFiles).`);
  }

  out.push('', 'By rule:');
  const ruleRows = [...rules.values()].sort((a, b) => b.count - a.count || byText(a.ruleId, b.ruleId) || byText(a.severity, b.severity));
  if (ruleRows.length === 0) out.push('  (none)');
  else {
    out.push(
      ...table(
        ['Rule', 'Severity', 'Count', 'Files'],
        ruleRows.map((r) => [r.ruleId, r.severity, String(r.count), String(r.files.size)]),
        [false, false, true, true]
      )
    );
  }

  out.push('', 'By file:');
  fileRows.sort((a, b) => {
    for (let i = 0; i < SEVERITIES.length; i++) if (a.counts[i] !== b.counts[i]) return b.counts[i] - a.counts[i];
    return byText(a.label, b.label);
  });
  if (fileRows.length === 0) out.push('  (none)');
  else {
    out.push(
      ...table(
        ['Errors', 'Warnings', 'Info', 'Hints', 'File'],
        fileRows.map((r) => [...r.counts.map(String), r.label]),
        [true, true, true, true, false]
      )
    );
  }

  if (input.skipped.length > 0) {
    out.push('', 'Skipped:');
    for (const s of input.skipped) out.push(`  ${s.root}/${s.path} (${s.reason})`);
  }
  return `${out.join('\n')}\n`;
}
