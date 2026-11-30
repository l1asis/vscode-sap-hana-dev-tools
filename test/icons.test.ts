/**
 * File icons: images/icons/*.svg (light set, hand-drawn) and images/icons/dark/*.svg (generated).
 *
 * - The dark set matches `npm run build:icons` and has no orphans.
 * - Every icon draws only with palette colors.
 * - Both sets keep their contrast bounds on the default sidebar and editor backgrounds.
 * - Every language icon in package.json points at an existing light icon and its dark twin.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT } from './helpers/conformance';

interface IconBuild {
  PALETTE: Record<string, string>;
  BACKGROUNDS: Record<'light' | 'dark', Record<string, string>>;
  CONTRAST: Record<'light' | 'dark', { min: number; max?: number }>;
  LIGHT_DIR: string;
  DARK_DIR: string;
  contrastRatio(a: string, b: string): number;
  toDark(svg: string, name?: string): string;
  syncIcons(check: boolean): { stale: string[]; count: number };
}

const icons = require(path.join(REPO_ROOT, 'scripts', 'build-icons.js')) as IconBuild;
const lightNames = (): string[] => fs.readdirSync(path.join(REPO_ROOT, icons.LIGHT_DIR)).filter((f) => f.endsWith('.svg')).sort();
const colorsOf = (svg: string): string[] => [...new Set((svg.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? []).map((c) => c.toUpperCase()))];

test('icons: the dark set is in sync with the light set (npm run build:icons is clean)', () => {
  const { stale, count } = icons.syncIcons(true);
  assert.equal(count, lightNames().length);
  assert.deepEqual(stale, [], 'stale or orphaned dark icons: run `npm run build:icons`');
});

test('icons: every light icon draws only with palette colors', () => {
  const palette = new Set(Object.keys(icons.PALETTE));
  const offPalette = lightNames().flatMap((name) =>
    colorsOf(fs.readFileSync(path.join(REPO_ROOT, icons.LIGHT_DIR, name), 'utf8'))
      .filter((c) => !palette.has(c))
      .map((c) => `${name}: ${c}`),
  );
  assert.deepEqual(offPalette, [], 'add the color to PALETTE in scripts/build-icons.js or use a palette color');
});

test('icons: toDark swaps palette colors and rejects unknown ones', () => {
  const svg = '<svg stroke="#2b88d8"><rect fill="#2B88D8" fill-opacity="0.15"/></svg>';
  assert.equal(icons.toDark(svg), `<svg stroke="${icons.PALETTE['#2B88D8']}"><rect fill="${icons.PALETTE['#2B88D8']}" fill-opacity="0.15"/></svg>`);
  assert.throws(() => icons.toDark('<svg stroke="#123456"/>', 'x.svg'), /x\.svg: color #123456 is not in the icon palette/);
});

test('icons: both sets keep their contrast bounds on the default theme backgrounds', () => {
  const failures: string[] = [];
  const sets = { light: Object.keys(icons.PALETTE), dark: Object.values(icons.PALETTE) };
  for (const kind of ['light', 'dark'] as const) {
    const { min, max } = icons.CONTRAST[kind];
    for (const color of sets[kind]) {
      for (const [bgName, bg] of Object.entries(icons.BACKGROUNDS[kind])) {
        const ratio = icons.contrastRatio(color, bg);
        if (ratio < min) failures.push(`${kind} ${color} on ${bgName}: ${ratio.toFixed(2)} < ${min}`);
        if (max !== undefined && ratio > max) failures.push(`${kind} ${color} on ${bgName}: ${ratio.toFixed(2)} > ${max}`);
      }
    }
  }
  assert.deepEqual(failures, []);
});

test('icons: the dark palette maps each hue to a distinct, lighter color', () => {
  const dark = Object.values(icons.PALETTE);
  assert.equal(new Set(dark).size, dark.length, 'two hues share a dark color');
  const black = '#000000';
  for (const [light, darkColor] of Object.entries(icons.PALETTE)) {
    assert.ok(icons.contrastRatio(darkColor, black) > icons.contrastRatio(light, black), `${darkColor} is not lighter than ${light}`);
  }
});

test('icons: contrastRatio follows WCAG 2', () => {
  assert.equal(icons.contrastRatio('#000000', '#FFFFFF'), 21);
  assert.equal(icons.contrastRatio('#777777', '#777777'), 1);
  assert.equal(icons.contrastRatio('#FFFFFF', '#000000'), icons.contrastRatio('#000000', '#FFFFFF'));
});

test('icons: every language icon points at a light icon and its dark twin', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    contributes: { languages: Array<{ id: string; icon?: { light: string; dark: string } }> };
  };
  const withIcon = pkg.contributes.languages.filter((l) => l.icon);
  assert.ok(withIcon.length > 100);
  const problems: string[] = [];
  const used = new Set<string>();
  for (const { id, icon } of withIcon) {
    const light = icon!.light.replace(/^\.\//, '');
    const dark = icon!.dark.replace(/^\.\//, '');
    const name = path.posix.basename(light);
    used.add(name);
    if (light !== `${icons.LIGHT_DIR}/${name}`) problems.push(`${id}: light icon ${icon!.light} is not in ${icons.LIGHT_DIR}/`);
    if (dark !== `${icons.DARK_DIR}/${name}`) problems.push(`${id}: dark icon ${icon!.dark} is not ${icons.DARK_DIR}/${name}`);
    for (const rel of [light, dark]) if (!fs.existsSync(path.join(REPO_ROOT, rel))) problems.push(`${id}: ${rel} does not exist`);
  }
  assert.deepEqual(problems, []);
  assert.deepEqual(lightNames().filter((n) => !used.has(n)), [], 'icons no language uses');
});
