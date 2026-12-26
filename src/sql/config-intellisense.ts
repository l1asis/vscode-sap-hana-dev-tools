/**
 * Completion and hover inside `ALTER SYSTEM ALTER CONFIGURATION`.
 * Spec: docs/specs/diagnostics/configuration-rules.md §3.
 */
import { ALL_PLATFORMS, type TargetPlatforms } from '../analyzer/target-platforms';
import {
  allowedValues,
  configCompletionContext,
  configStringAt,
  editionsFor,
  findParameters,
  formatParameterMarkdown,
  knownFiles,
  nameMatches,
  parametersOf,
  statementLayers,
  type ConfigStatement,
  type ConfigStringRole,
} from './configuration';
import { sqlBlock } from './card-text';
import { type ConfigParameterEntry } from './config-parameters';

export interface ConfigCompletion {
  readonly label: string;
  readonly insertText: string;
  readonly role: ConfigStringRole;
  readonly detail: string;
  readonly documentation: string;
  readonly replaceStart: number;
  readonly replaceEnd: number;
}

const LAYER_DOCS: Readonly<Record<string, string>> = {
  SYSTEM: 'Layer for the whole system. Not available in SAP HANA Cloud.',
  HOST: 'Layer for one host; name the host (or tenant) in the third argument.',
  DATABASE: 'Layer for one database; name it in the third argument.',
};

const entryOf = (statement: ConfigStatement, index: number | undefined) =>
  index === undefined ? undefined : statement.entries[index];

const quote = (v: string): string => `'${v.replace(/'/g, "''")}'`;

function sectionCandidates(file: string | undefined, target: TargetPlatforms): Map<string, ConfigParameterEntry[]> {
  const out = new Map<string, ConfigParameterEntry[]>();
  for (const p of parametersOf(file, target)) {
    if (p.section.includes('*')) continue;
    const list = out.get(p.section) ?? [];
    list.push(p);
    out.set(p.section, list);
  }
  return out;
}

function keyCandidates(file: string | undefined, section: string, target: TargetPlatforms): ConfigParameterEntry[] {
  const seen = new Set<string>();
  return parametersOf(file, target)
    .filter((p) => !p.key.includes('*') && nameMatches(p.section, section))
    .filter((p) => !seen.has(p.key.toLowerCase()) && seen.add(p.key.toLowerCase()));
}

/** Completions for the literal under the cursor, or for the literal slot after `(`, `,` or `=`. */
export function getConfigCompletions(text: string, offset: number, target: TargetPlatforms = ALL_PLATFORMS): ConfigCompletion[] | null {
  const ctx = configCompletionContext(text, offset);
  if (!ctx) return null;
  const { statement } = ctx;
  const role = ctx.string?.role ?? ctx.slot?.role;
  const entryIndex = ctx.string?.entry ?? ctx.slot?.entry;
  if (!role || role === 'layerName' || role === 'comment') return null;

  const inside = ctx.string !== undefined;
  const replaceStart = inside ? ctx.string!.contentStart : offset;
  const replaceEnd = offset;
  const typed = inside ? ctx.string!.value.toLowerCase() : '';
  const file = statement.file?.value;
  const out: ConfigCompletion[] = [];
  const push = (label: string, detail: string, documentation: string): void => {
    if (typed && !label.toLowerCase().startsWith(typed)) return;
    out.push({ label, insertText: inside ? label : quote(label), role, detail, documentation, replaceStart, replaceEnd });
  };

  if (role === 'file') {
    for (const f of knownFiles(target)) {
      push(f, 'ini file', `${parametersOf(f, target).length} documented parameters`);
    }
  } else if (role === 'layer') {
    for (const l of statementLayers(target)) push(l, 'configuration layer', LAYER_DOCS[l]);
  } else if (role === 'section') {
    for (const [section, params] of [...sectionCandidates(file, target)].sort(([a], [b]) => a.localeCompare(b))) {
      push(section, `section · ${params.length} parameters`, params.slice(0, 12).map((p) => `\`${p.key}\``).join(', ') + (params.length > 12 ? ', ...' : ''));
    }
  } else if (role === 'key') {
    const section = entryOf(statement, entryIndex)?.section?.value;
    if (section === undefined) return null;
    for (const p of keyCandidates(file, section, target).sort((a, b) => a.key.localeCompare(b.key))) {
      const v = editionsFor(p, target)[0];
      push(p.key, `${v.type}${v.default !== undefined && !v.default.includes('\n') ? ` = ${v.default}` : ''}`, formatParameterMarkdown(p, target));
    }
  } else if (role === 'value') {
    const entry = entryOf(statement, entryIndex);
    if (!entry?.section || !entry.key) return null;
    const p = findParameters(file, entry.section.value, entry.key.value, target)[0];
    if (!p) return null;
    const values = new Map<string, string>();
    for (const v of editionsFor(p, target)) {
      for (const a of allowedValues(v)) if (!values.has(a.toLowerCase())) values.set(a.toLowerCase(), a);
      if (v.default !== undefined && !v.default.includes('\n') && !v.default.startsWith('<') && !values.has(v.default.toLowerCase())) {
        values.set(v.default.toLowerCase(), v.default);
      }
    }
    const def = editionsFor(p, target)[0].default;
    for (const v of values.values()) push(v, v === def ? 'default value' : 'allowed value', formatParameterMarkdown(p, target));
  }
  return out;
}

/** Hover card for the file, section, key or value literal under the cursor. */
export function getConfigHover(
  text: string,
  offset: number,
  target: TargetPlatforms = ALL_PLATFORMS
): { markdown: string; start: number; end: number } | null {
  const hit = configStringAt(text, offset);
  if (!hit) return null;
  const { statement, string: s } = hit;
  const range = { start: s.start, end: s.end };
  const file = statement.file?.value;
  if (s.role === 'layer') {
    const doc = LAYER_DOCS[s.value.toUpperCase()];
    return doc ? { markdown: `${sqlBlock(`'${s.value}'`)}\n\n_Configuration layer_\n\n${doc}`, ...range } : null;
  }
  if (s.role === 'file') {
    const n = parametersOf(s.value, target).length;
    return n > 0 ? { markdown: `\`\`\`ini\n; ${s.value}\n\`\`\`\n\n_Ini file_ · ${n} documented parameters`, ...range } : null;
  }
  const entry = s.entry !== undefined ? statement.entries[s.entry] : undefined;
  if (!entry?.section) return null;
  if (s.role === 'section') {
    const params = parametersOf(file, target).filter((p) => nameMatches(p.section, entry.section!.value));
    if (params.length === 0) return null;
    return {
      markdown: `\`\`\`ini\n[${entry.section.value}]\n\`\`\`\n\n_Configuration section_ · ${params.length} documented parameters`,
      ...range,
    };
  }
  if ((s.role === 'key' || s.role === 'value') && entry.key) {
    const p = findParameters(file, entry.section.value, entry.key.value, target)[0];
    return p ? { markdown: formatParameterMarkdown(p, target), ...range } : null;
  }
  return null;
}
