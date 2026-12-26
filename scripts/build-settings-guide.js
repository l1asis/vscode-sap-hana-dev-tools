#!/usr/bin/env node
/**
 * Writes the facts of every setting in `docs/guide/settings.md` from `contributes.configuration` in `package.json`:
 * the line with the type, the default and the values below the heading of the setting. The text around it is written by
 * hand and stays. A new setting gets a heading and its facts; its text is still to be written. Run `npm run build:settings-guide`.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GUIDE = path.join('docs', 'guide', 'settings.md');

const code = (value) => `\`${JSON.stringify(value)}\``;
/** Inline code for an object, with the spaces that people write in `settings.json`. */
const defaultOf = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length
    ? `\`{ ${Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(', ')} }\``
    : Array.isArray(value) ? `\`[${value.map((v) => JSON.stringify(v)).join(', ')}]\`` : code(value);

/** The allowed values: a list, or the range of a number. */
const valuesOf = (schema) => {
  if (schema.enum) return schema.enum.map(code).join(', ');
  if (schema.minimum !== undefined && schema.maximum !== undefined) return `\`${schema.minimum}\` to \`${schema.maximum}\``;
  return schema.minimum !== undefined ? `\`${schema.minimum}\` or more` : undefined;
};

/** The line with the facts of a setting. */
const factsOf = (schema) => {
  const facts = [['Type', schema.items ? `${schema.type} of ${schema.items.type}s` : schema.type], ['Default', defaultOf(schema.default)]];
  if (schema.properties) facts.push(['Keys', Object.keys(schema.properties).map((k) => `\`${k}\``).join(', ')]);
  const values = valuesOf(schema.items ?? (schema.additionalProperties || schema));
  if (values) facts.push(['Values', values]);
  return facts.map(([name, text]) => `**${name}:** ${text}`).join(' · ');
};

/** The heading of a group on the page: its title with only the first word in upper case, as `Workspace analysis`. */
const headingOf = (title) => title.replace(/ ([A-Z])(?=[a-z]+(?: |$))/g, (_, letter) => ` ${letter.toLowerCase()}`);

/** `markdown` with the facts of `configuration`. Throws for what only a person can mend: a setting or group that moved or went. */
function buildSettingsGuide(markdown, configuration) {
  const lines = markdown.split('\n');
  const known = new Set(configuration.flatMap((group) => Object.keys(group.properties)));
  const settingAt = (i) => /^### `(hanasql\.[\w.]+)`$/.exec(lines[i] ?? '')?.[1];
  const gone = lines.map((_, i) => settingAt(i)).filter((name) => name && !known.has(name));
  if (gone.length) throw new Error(`${GUIDE}: no such setting: ${gone.join(', ')}. Rename or delete its section.`);

  for (const { title, properties } of configuration) {
    const heading = `## ${headingOf(title)}`;
    const top = lines.indexOf(heading);
    if (top < 0) throw new Error(`${GUIDE}: no heading "${heading}" for the group "${title}".`);
    const endOf = (from, mark) => {
      const next = lines.findIndex((line, i) => i > from && mark.test(line));
      return next < 0 ? lines.length : next;
    };
    let previous = -1;
    for (const [name, schema] of Object.entries(properties)) {
      const line = `### \`${name}\``;
      let at = lines.indexOf(line);
      if (at < 0) {
        // After the setting before it, or as the first of its group.
        at = endOf(previous < 0 ? top : previous, /^##/);
        lines.splice(at, 0, line, '');
      } else if (at < top || at > endOf(top, /^## /)) throw new Error(`${GUIDE}: ${name} belongs below "${heading}".`);
      const facts = factsOf(schema);
      if (lines[at + 2]?.startsWith('**Type:**')) lines[at + 2] = facts;
      else lines.splice(at + 2, 0, facts, '');
      previous = at;
    }
  }
  return lines.join('\n');
}

module.exports = { buildSettingsGuide, factsOf, headingOf };

if (require.main === module) {
  const target = path.join(ROOT, GUIDE);
  const { configuration } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).contributes;
  fs.writeFileSync(target, buildSettingsGuide(fs.readFileSync(target, 'utf8'), configuration));
  console.log(`wrote ${path.relative(ROOT, target)}`);
}
