/**
 * Whether the plan of a query has the cross product that `HANA-PERF-023` reports (`docs/specs/connectivity/query-plan.md`
 * §6, `docs/specs/diagnostics/performance-rules.md` §3). Pure, no `vscode` import.
 */
import type { AnalyzerDiagnostic, CrossedTables } from '../analyzer/types';
import { explainAt, hasStatements } from './explain-statements';
import { LARGE_ROWS, rowsText, type PlanNode } from './query-plan';
import type { RunStatement } from './run-statements';

export const CROSS_PRODUCT_RULE = 'HANA-PERF-023';

/** The statements whose plan is asked for: they only read. */
const QUERIES: ReadonlySet<string> = new Set(['SELECT', 'WITH']);

/** A cross product of a plan. */
export interface PlannedCross {
  /** The rows that it gives. */
  readonly rows: number;
  /** The names of the tables in each of its inputs. */
  readonly inputs: readonly (readonly string[])[];
}

/** What the plan of a query says. It counts as long as a file has the text of the query. */
export interface PlanAnswer {
  readonly statement: string;
  /** The name of the connection. */
  readonly connection: string;
  /** The one with the most rows first. */
  readonly crosses: readonly PlannedCross[];
}

/** The query around a finding whose plan can be asked for, or `undefined`. */
export function queryOf(text: string, languageId: string, { start, end }: Pick<AnalyzerDiagnostic, 'start' | 'end'>): RunStatement | undefined {
  if (!hasStatements(languageId)) return undefined;
  const [statement] = explainAt(text, start, languageId).statements;
  return statement && QUERIES.has(statement.verb) && statement.start <= start && end <= statement.end ? statement : undefined;
}

/** The cross products of a plan, whose nodes are in the order of the tree. */
export function crossesOf(nodes: readonly PlanNode[]): readonly PlannedCross[] {
  const found = nodes.flatMap(({ isCrossProduct, depth, rows = 0 }, at) => {
    if (!isCrossProduct) return [];
    const inputs: string[][] = [];
    for (let i = at + 1; i < nodes.length && nodes[i].depth > depth; i++) {
      const { depth: own, object, isIntermediate } = nodes[i];
      if (own === depth + 1) inputs.push([]);
      if (object !== undefined && !isIntermediate) inputs.at(-1)!.push(object);
    }
    return [{ rows, inputs }];
  });
  return found.sort((a, b) => b.rows - a.rows);
}

/** A table of one side is in one input, and a table of the other side in another one. */
const isBetween = ({ inputs }: PlannedCross, { own, others }: CrossedTables): boolean =>
  inputs.some((input, i) => input.some((name) => own.includes(name)) && inputs.some((other, k) => k !== i && other.some((name) => others.includes(name))));

/** `A`, `A and B`, `A, B and C`. */
const listed = (names: readonly string[]): string => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join());

/** What the plan says about a finding. `isLarge`: it has the cross product, and with many rows. */
export function verdictOn({ connection, crosses }: PlanAnswer, crossed: CrossedTables | undefined): { readonly text: string; readonly isLarge: boolean } {
  const own = crossed && crosses.find((cross) => isBetween(cross, crossed));
  if (own) return { text: `The plan on ${connection} has this cross product, with about ${rowsText(own.rows)} rows.`, isLarge: own.rows >= LARGE_ROWS };
  const [other] = crosses;
  if (!other) return { text: `The plan on ${connection} has no cross product, by the rows that SAP HANA expects there now.`, isLarge: false };
  const names = [...new Set(other.inputs.flat())];
  return { text: `The plan on ${connection} has a cross product${names.length ? ` of ${listed(names)}` : ''}, with about ${rowsText(other.rows)} rows, which can be this one.`, isLarge: false };
}

/** The findings of `text` with the answers of the plans. `isGraded`: the user set the severity of the rule. */
export function withAnswers(text: string, languageId: string, findings: readonly AnalyzerDiagnostic[], answers: readonly PlanAnswer[], isGraded: boolean): AnalyzerDiagnostic[] {
  return findings.map((finding) => {
    // the whole query, because the old one can be the start of the new one
    const query = finding.ruleId === CROSS_PRODUCT_RULE && answers.some(({ statement }) => text.includes(statement)) ? queryOf(text, languageId, finding)?.text : undefined;
    const answer = query === undefined ? undefined : answers.find(({ statement }) => statement === query);
    if (!answer) return finding;
    const { text: said, isLarge } = verdictOn(answer, finding.crossed);
    return { ...finding, message: `${finding.message} ${said}`, ...(isLarge && !isGraded ? { severity: 'warning' } : {}) };
  });
}
