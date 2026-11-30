'use strict';
/**
 * Generates the dark-theme file icons from the light ones.
 *
 *   images/icons/*.svg        light set, edited by hand (the source of truth)
 *   images/icons/dark/*.svg   dark set, generated: the same drawing with every palette color swapped
 *
 * The light colors are mid-dark shades that stay readable on white and light-grey sidebars. On dark
 * sidebars the same shades look dull and their 15% fill tint disappears, so the dark set uses lighter
 * shades of the same hues. The dark shades sit in a narrow contrast band so that no file type glares
 * next to the others. `test/icons.test.ts` checks both sets against the backgrounds below.
 *
 *   node scripts/build-icons.js           write images/icons/dark/
 *   node scripts/build-icons.js --check   exit 1 if the dark set is stale
 *
 * Dependency-free on purpose: the drift test requires this module.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LIGHT_DIR = 'images/icons';
const DARK_DIR = 'images/icons/dark';

/** Light color -> dark color, one entry per hue. Every color in a light icon must be listed here. */
const PALETTE = {
  '#8B5CF6': '#A78BFA', // violet: procedures, functions, CDS
  '#2B88D8': '#60A5FA', // blue: SQL and tables
  '#0D9488': '#14B8A6', // teal
  '#C2410C': '#FB923C', // orange
  '#15803D': '#22C55E', // green
  '#0284C7': '#38BDF8', // sky
  '#B45309': '#F59E0B', // amber
  '#E11D48': '#FB7185', // rose
  '#64748B': '#94A3B8', // slate: legacy and unknown formats
};

/** Sidebar and editor backgrounds of the default themes each set is shown on. */
const BACKGROUNDS = {
  light: { 'Light Modern sidebar': '#F8F8F8', 'Light+ sidebar': '#F3F3F3', 'light editor': '#FFFFFF' },
  dark: { 'Dark Modern sidebar': '#181818', 'Dark Modern editor': '#1F1F1F', 'Dark+ editor': '#1E1E1E', 'Dark+ sidebar': '#252526' },
};

/**
 * Contrast bounds per set. 3:1 is the WCAG minimum for graphics; the light set clears it with a small
 * margin, the dark set by a wide one. The dark maximum keeps the brightest hues from glaring.
 */
const CONTRAST = { light: { min: 3.3 }, dark: { min: 5.5, max: 9 } };

const COLOR = /#[0-9A-Fa-f]{6}\b/g;

function relativeLuminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio of two `#RRGGBB` colors. */
function contrastRatio(a, b) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function lightIconNames() {
  return fs.readdirSync(path.join(ROOT, LIGHT_DIR)).filter((f) => f.endsWith('.svg')).sort();
}

/** The dark version of one light icon. Throws on a color the palette does not map. */
function toDark(svg, name = 'icon') {
  return svg.replace(COLOR, (c) => {
    const dark = PALETTE[c.toUpperCase()];
    if (!dark) throw new Error(`${name}: color ${c} is not in the icon palette (scripts/build-icons.js)`);
    return dark;
  });
}

/** Map of repo-relative path -> generated content. */
function buildIconOutputs() {
  const outputs = {};
  for (const name of lightIconNames()) {
    const svg = fs.readFileSync(path.join(ROOT, LIGHT_DIR, name), 'utf8').replace(/\r\n/g, '\n');
    outputs[`${DARK_DIR}/${name}`] = toDark(svg, name);
  }
  return outputs;
}

/** Writes (or, with `check`, compares) the dark set and removes orphans. Returns the stale paths. */
function syncIcons(check) {
  const outputs = buildIconOutputs();
  const stale = [];
  const darkAbs = path.join(ROOT, DARK_DIR);
  if (!check) fs.mkdirSync(darkAbs, { recursive: true });
  for (const [rel, content] of Object.entries(outputs)) {
    const file = path.join(ROOT, rel);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : null;
    if (current === content) continue;
    stale.push(rel);
    if (!check) fs.writeFileSync(file, content, 'utf8');
  }
  const existing = fs.existsSync(darkAbs) ? fs.readdirSync(darkAbs) : [];
  for (const name of existing) {
    const rel = `${DARK_DIR}/${name}`;
    if (rel in outputs) continue;
    stale.push(rel);
    if (!check) fs.rmSync(path.join(darkAbs, name));
  }
  return { stale, count: Object.keys(outputs).length };
}

function main() {
  const check = process.argv.includes('--check');
  const { stale, count } = syncIcons(check);
  if (check && stale.length) {
    console.error(`Stale dark icons (run npm run build:icons):\n  ${stale.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`${count} icons${stale.length ? `; updated ${stale.length}` : '; up to date'}`);
}

if (require.main === module) main();

module.exports = { PALETTE, BACKGROUNDS, CONTRAST, LIGHT_DIR, DARK_DIR, contrastRatio, toDark, buildIconOutputs, syncIcons };
