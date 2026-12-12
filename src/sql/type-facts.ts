/**
 * The facts of a data type on its hover card: value range, length, precision and scale, dimension, array limits and
 * synonyms. They come from the type catalog of the type checks, so the card and the checks cannot disagree.
 *
 * Spec: `docs/specs/diagnostics/sql-intellisense.md` §2.10. Pure, no `vscode` import.
 */
import { onlyPlatform, targetsPlatform, type TargetPlatforms } from '../analyzer/target-platforms';
import {
  ARRAY_TYPE,
  SQL_DATA_TYPES,
  TYPE_ALIASES,
  type DataTypeEntry,
  type TypeAliasEntry,
  type TypeLimit,
} from '../analyzer/type-catalog';

const TYPES_BY_NAME: ReadonlyMap<string, DataTypeEntry> = new Map(SQL_DATA_TYPES.map((t) => [t.name, t]));

const code = (value: string | number): string => `\`${value}\``;
const span = (limit: { readonly min: string | number; readonly max: string | number }): string =>
  `${code(limit.min)} to ${code(limit.max)}`;

const cloudOnlyAlias = (alias: TypeAliasEntry): boolean => alias.platforms.length === 1 && alias.platforms[0] === 'CLOUD';

function lengthFact(length: TypeLimit): string {
  const defaults: string[] = [];
  if (length.default !== undefined) {
    defaults.push(`${code(length.default)} when left out${length.dmlDefault !== undefined ? ' in a definition' : ''}`);
  }
  if (length.dmlDefault !== undefined) defaults.push(`${code(length.dmlDefault)} when left out in \`CAST\` and other DML`);
  const sqlscript = length.sqlscriptMax !== undefined ? `. A SQLScript variable can hold up to ${code(length.sqlscriptMax)}` : '';
  return `**Length:** ${[span(length), ...defaults].join('; ')}${sqlscript}`;
}

function limitFacts(type: DataTypeEntry, platforms: TargetPlatforms | undefined): string[] {
  const facts: string[] = [];
  const range = (onlyPlatform(platforms, 'cloud') ? type.cloud?.range : undefined) ?? type.range;
  if (type.min !== undefined && type.max !== undefined) facts.push(`**Range:** ${span({ min: type.min, max: type.max })}`);
  if (range) {
    const cloud = type.cloud?.range;
    const differs = cloud && range !== cloud && targetsPlatform(platforms, 'cloud');
    facts.push(`**Range:** ${span(range)}${differs ? `; on SAP HANA Cloud ${span(cloud)}` : ''}`);
  }
  if (type.length) facts.push(lengthFact(type.length));
  if (type.precision && type.scale) {
    const max = type.scale.max === 'precision' ? '`<p>`' : code(type.scale.max);
    const scaleDefault = type.scale.default !== undefined ? `, ${code(type.scale.default)} when left out` : '';
    facts.push(`**Precision \`<p>\`:** ${span(type.precision)}`);
    facts.push(`**Scale \`<s>\`:** ${code(type.scale.min)} to ${max}${scaleDefault}`);
  }
  if (type.floating) {
    const { precision, scale } = type.floating;
    const scaleSpan = `${code(scale.min)} to ${code(scale.max)}`;
    facts.push(
      type.precision
        ? `**Without \`<p>\` and \`<s>\`:** precision ${span(precision)}, scale ${scaleSpan}`
        : `**Precision:** ${span(precision)}; **scale:** ${scaleSpan}`
    );
  }
  if (type.dimension) facts.push(`**Dimension \`<n>\`:** ${span(type.dimension)}`);
  return facts;
}

/** Names that stand for `type`: `INT` for `INTEGER`; `VARCHAR` for `NVARCHAR` on SAP HANA Cloud. */
function synonymFact(type: string, platforms: TargetPlatforms | undefined): string[] {
  const names = TYPE_ALIASES.filter((a) => a.type === type && (!cloudOnlyAlias(a) || targetsPlatform(platforms, 'cloud'))).map((a) => {
    if (a.argument) return `\`${a.name}(${a.argument.min})\` to \`${a.name}(${a.argument.max})\``;
    return cloudOnlyAlias(a) && !onlyPlatform(platforms, 'cloud') ? `${code(a.name)} (SAP HANA Cloud)` : code(a.name);
  });
  return names.length ? [`**${names.length > 1 ? 'Synonyms' : 'Synonym'}:** ${names.join(', ')}`] : [];
}

/** What a synonym stands for; `FLOAT` depends on its argument. */
function aliasFacts(aliases: readonly TypeAliasEntry[], platforms: TargetPlatforms | undefined): string[] {
  if (aliases.length === 1) {
    const target = TYPES_BY_NAME.get(aliases[0].type);
    return [`**Same as:** ${code(aliases[0].type)}`, ...(target ? limitFacts(target, platforms) : [])];
  }
  return aliases.map((a) => {
    const name = a.argument ? `\`${a.name}(${a.argument.min})\` to \`${a.name}(${a.argument.max})\`` : code(a.name);
    return `${name}: same as ${code(a.type)}`;
  });
}

function arrayFacts(): string[] {
  return [
    `**Elements:** at most ${code(ARRAY_TYPE.cardinality.max)}`,
    `**Element types:** ${ARRAY_TYPE.elementTypes.map(code).join(', ')}`,
  ];
}

/** Markdown list of the facts of the data type `name`, or `undefined` when the catalog has none for it. */
export function typeFactsMarkdown(name: string, platforms?: TargetPlatforms): string | undefined {
  const type = TYPES_BY_NAME.get(name);
  const aliases = TYPE_ALIASES.filter((a) => a.name === name);
  let facts: string[];
  if (name === 'ARRAY') facts = arrayFacts();
  else if (!type) facts = aliasFacts(aliases, platforms);
  else {
    // A type of SAP HANA Platform that is only another name on SAP HANA Cloud (`VARCHAR`, `CLOB`)
    const cloud = aliases.find(cloudOnlyAlias);
    if (cloud && onlyPlatform(platforms, 'cloud')) facts = aliasFacts([cloud], platforms);
    else {
      facts = [...limitFacts(type, platforms), ...synonymFact(name, platforms)];
      if (cloud && targetsPlatform(platforms, 'cloud')) facts.push(`**On SAP HANA Cloud:** same as ${code(cloud.type)}`);
    }
  }
  return facts.length ? facts.map((f) => `- ${f}`).join('\n') : undefined;
}
