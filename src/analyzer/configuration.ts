/**
 * `HANA-LINT-201`..`206`: `ALTER SYSTEM ALTER CONFIGURATION` checked against the configuration parameter catalog.
 * Spec: docs/specs/diagnostics/configuration-rules.md §4.
 */
import { ALL_PLATFORMS, onlyPlatform, platformSet, type TargetPlatforms } from './target-platforms';
import {
  documentedFor,
  editionsFor,
  findParameters,
  parametersOf,
  parseConfigurationStatements,
  sectionKnown,
  statementLayers,
  valueProblem,
  type ConfigString,
} from '../sql/configuration';
import { damerauLevenshtein } from './typo';
import { type AnalyzerContext, type AnalyzerDiagnostic, type CodeFixSuggestion, type DiagnosticSeverityLevel } from './types';

/** Layer literals of the statement syntax (configuration-rules.md §3). */
const LAYERS: ReadonlySet<string> = new Set(statementLayers(ALL_PLATFORMS));

function diag(
  ruleId: string,
  severity: DiagnosticSeverityLevel,
  s: ConfigString,
  message: string,
  fixes: readonly CodeFixSuggestion[] = []
): AnalyzerDiagnostic {
  return { ruleId, category: 'lint', severity, message, start: s.start, end: s.end, fixes };
}

const replaceContent = (s: ConfigString, value: string, title: string): CodeFixSuggestion => ({
  title,
  kind: 'quickfix',
  isPreferred: true,
  edits: [{ start: s.contentStart, end: s.contentEnd, newText: value.replace(/'/g, "''") }],
});

/** Closest documented key of the section (distance <= 2, unique), for the `HANA-LINT-201` QuickFix. */
function closestKey(file: string | undefined, section: string, key: string, target: TargetPlatforms): string | null {
  const lower = key.toLowerCase();
  let best: string | null = null;
  let bestDistance = 3;
  let tie = false;
  const seen = new Set<string>();
  for (const p of parametersOf(file, target)) {
    if (p.key.includes('*') || seen.has(p.key) || findParameters(file, section, p.key, target).length === 0) continue;
    seen.add(p.key);
    const d = damerauLevenshtein(lower.toUpperCase(), p.key.toUpperCase());
    if (d < bestDistance) {
      best = p.key;
      bestDistance = d;
      tie = false;
    } else if (d === bestDistance) {
      tie = true;
    }
  }
  return best && !tie ? best : null;
}

export function analyzeConfiguration(ctx: AnalyzerContext): AnalyzerDiagnostic[] {
  if (!/\bCONFIGURATION\b/i.test(ctx.text)) return [];
  const target = platformSet(ctx.options?.targetPlatforms);
  const out: AnalyzerDiagnostic[] = [];

  for (const st of parseConfigurationStatements(ctx.text)) {
    const file = st.file?.value;
    const layer = st.layer?.value.toUpperCase();

    // HANA-LINT-203: layer of the statement syntax
    if (st.layer && layer !== undefined) {
      const allowed = statementLayers(target);
      if (!LAYERS.has(layer)) {
        out.push(diag('HANA-LINT-203', 'warning', st.layer, `Unknown configuration layer '${st.layer.value}': use ${allowed.map((l) => `'${l}'`).join(', ')}.`));
      } else if (!(allowed as readonly string[]).includes(layer)) {
        out.push(
          diag('HANA-LINT-203', 'warning', st.layer, `SAP HANA Cloud has no 'SYSTEM' layer: use 'DATABASE' (or 'HOST' with a host name).`, [
            replaceContent(st.layer, 'DATABASE', "Use the 'DATABASE' layer"),
          ])
        );
      }
    }
    if (file === undefined) continue;

    for (const entry of st.entries) {
      if (!entry.section || !entry.key) continue;
      const section = entry.section.value;
      const key = entry.key.value;
      const hits = findParameters(file, section, key, ALL_PLATFORMS);

      if (hits.length === 0) {
        // HANA-LINT-201: only inside a documented section, so custom and hidden sections stay quiet.
        if (!sectionKnown(file, section, ALL_PLATFORMS)) continue;
        const suggestion = closestKey(file, section, key, target);
        out.push(
          diag(
            'HANA-LINT-201',
            'hint',
            entry.key,
            `'${key}' is not a documented parameter of [${section}] in ${file}${suggestion ? `; did you mean '${suggestion}'?` : '.'}`,
            suggestion ? [replaceContent(entry.key, suggestion, `Change to '${suggestion}'`)] : []
          )
        );
        continue;
      }

      // HANA-LINT-204: parameter not in the reference of the target platform
      const forTarget = hits.filter((p) => documentedFor(p, target));
      if (forTarget.length === 0) {
        out.push(
          diag(
            'HANA-LINT-204',
            'information',
            entry.key,
            onlyPlatform(target, 'cloud')
              ? `[${section}] ${key} is not in the SAP HANA Cloud configuration parameter reference.`
              : `[${section}] ${key} is documented for SAP HANA Cloud only.`
          )
        );
      }
      const checked = forTarget.length > 0 ? forTarget : hits;
      const editions = checked.flatMap((p) => editionsFor(p, forTarget.length > 0 ? target : ALL_PLATFORMS));

      // HANA-LINT-205: layer restriction of the parameter
      if (st.layer && layer && LAYERS.has(layer)) {
        const restricted = editions.every((v) => v.layers && !v.layers.includes(layer as 'SYSTEM'));
        if (restricted) {
          const layers = [...new Set(editions.flatMap((v) => v.layers ?? []))];
          out.push(
            diag('HANA-LINT-205', 'warning', st.layer, `[${section}] ${key} can only be set on the ${layers.map((l) => `'${l}'`).join(' / ')} layer.`)
          );
        }
      }

      if (st.action !== 'SET') continue;

      // HANA-LINT-206: system-managed parameter
      if (editions.every((v) => v.systemManaged)) {
        out.push(diag('HANA-LINT-206', 'information', entry.key, `[${section}] ${key} is managed by the system and is not meant to be changed.`));
      }

      // HANA-LINT-202: value against type and restrictions (valid when any matching edition accepts it)
      if (entry.value) {
        const problems = editions.map((v) => valueProblem(entry.value!.value, v));
        if (problems.every((p) => p !== null)) {
          out.push(diag('HANA-LINT-202', 'warning', entry.value, `'${entry.value.value}' is not a valid value of [${section}] ${key}: ${problems[0]}.`));
        }
      }
    }
  }
  return out;
}
