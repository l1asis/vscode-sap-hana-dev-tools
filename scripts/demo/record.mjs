// Drives VS Code in a headless browser and writes one PNG per GIF frame. A scene that writes one frame is a still image.
// Usage: node record.mjs <scene> <url> <frames folder> <fps>
//
// scenes/<scene>/scene.mjs exports:
//   scene(tools)  what happens, with the tools at the end of this file
//   viewport      the size of the window, when it is not 960 x 600
//   sidebar       true keeps the Explorer open
//   prepare       gets the folder of the workspace before VS Code opens it, and returns what ends its work
// A scene with a connection has a stand-in for the database driver next to it, in database.cjs.
//
// Every frame is a screenshot of a settled state, or a mix of two while a caption changes. Its time on screen is a
// frame count, so the speed of the machine never shows in the GIF: a character or a step of the mouse is a state, too.
import { chromium } from 'playwright';
import { linkSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [name, url, framesDir, fpsArg] = process.argv.slice(2);
const fps = Number(fpsArg);
const debugDir = process.env.DEMO_DEBUG;
const { scene, viewport = { width: 960, height: 600 }, sidebar = false, prepare } = await import(`./scenes/${name}/scene.mjs`);

const finish = await prepare?.(new URL(url).searchParams.get('folder'));
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport,
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  locale: 'en-US',
});
page.setDefaultTimeout(20_000);

// Both fonts come with the script, so the pictures look the same on every machine.
const font = (file) => readFileSync(fileURLToPath(import.meta.resolve(`@fontsource/${file}`))).toString('base64');
await page.addInitScript(
  (fonts) => {
    const useFonts = () => {
      for (const [family, data] of fonts) {
        const face = new FontFace(family, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
        document.fonts.add(face);
        void face.load();
      }
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(
        '.monaco-workbench { font-family: "Demo Sans", sans-serif !important; }' +
          'html { --vscode-font-family: "Demo Sans" !important; --vscode-editor-font-family: "Demo Mono" !important; }' +
          // These change a moment after the rest of the screen, so they would flicker. A scene can still wait for them.
          '[id="status.problems"], [id*="forwardedPorts"], .monaco-sash { opacity: 0 !important; }' +
          // The analyzer waits until the typing stops. A list that was not there before opens after the last character.
          '.demo-typing :is(.squiggly-error, .squiggly-warning, .squiggly-info, .squiggly-hint, .decorationsOverviewRuler),' +
          '.demo-quiet .suggest-widget { visibility: hidden !important; }'
      );
      document.adoptedStyleSheets = [sheet];
    };
    useFonts();
    // VS Code writes the page of a webview into an empty document, which drops the fonts. The scripts of the page
    // measure text with them as soon as they load, so they are added again right after the page is written.
    const write = Document.prototype.write;
    Document.prototype.write = function (...html) {
      write.apply(this, html);
      useFonts();
    };
  },
  [
    ['Demo Mono', font('cascadia-code/files/cascadia-code-latin-400-normal.woff2')],
    ['Demo Sans', font('inter/files/inter-latin-400-normal.woff2')],
  ]
);

let frame = 0;
const framePath = (n) => path.join(framesDir, `${String(n).padStart(5, '0')}.png`);

/** Takes screenshots until the screen has stayed the same for half a second: colors and icons can arrive late. */
async function settledScreen() {
  let before = await page.screenshot();
  let same = 0;
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(250);
    const next = await page.screenshot();
    same = next.equals(before) ? same + 1 : 0;
    if (same === 2) return next;
    before = next;
  }
  throw new Error('The screen keeps changing');
}

/** A page that mixes two screenshots. */
const mixer = await (await browser.newContext()).newPage();
/** The frames in which a caption changes. */
const FADE = 5;
let last;
let first;

/** Adds one screenshot to the GIF, `count` frames long. */
function addFrame(image, count) {
  const at = frame++;
  writeFileSync(framePath(at), image);
  for (let i = 1; i < count; i++) linkSync(framePath(at), framePath(frame++));
  last = image;
  first ??= image;
}

/** Where the captions are, in pixels of a screenshot, with their shadow; and what they say. */
const captions = () => page.evaluate(() => [...document.querySelectorAll('.demo-caption')].map((bar) => {
  const { x, y, width, height } = bar.getBoundingClientRect();
  return { text: bar.textContent, box: [x - 24, y - 20, width + 48, height + 44].map((n) => Math.round(n * devicePixelRatio)) };
}));
let lastCaptions = [];
let firstCaptions;

/** Adds the frames in which the caption turns into the one of `next`. All else changes at once, as it does in VS Code. */
async function fadeTo(next, now) {
  const before = lastCaptions;
  lastCaptions = now;
  if (!last || JSON.stringify(before) === JSON.stringify(now)) return 0;
  const boxes = [...before, ...now].map(({ box }) => box);
  const mixed = await mixer.evaluate(async ([from, to, steps, areas]) => {
    const load = async (data) => createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
    const [a, b] = [await load(from), await load(to)];
    const canvas = new OffscreenCanvas(a.width, a.height);
    const context = canvas.getContext('2d');
    const result = [];
    for (let i = 1; i <= steps; i++) {
      const t = i / (steps + 1);
      context.globalAlpha = 1;
      context.drawImage(b, 0, 0);
      context.save();
      context.beginPath();
      for (const area of areas) context.rect(...area);
      context.clip();
      context.drawImage(a, 0, 0);
      context.globalAlpha = t * t * (3 - 2 * t);
      context.drawImage(b, 0, 0);
      context.restore();
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
      result.push(bytes.toBase64());
    }
    return result;
  }, [last.toString('base64'), next.toString('base64'), FADE, boxes]);
  for (const image of mixed) writeFileSync(framePath(frame++), Buffer.from(image, 'base64'));
  return FADE;
}

/** Adds the current screen to the GIF for `seconds`, with the change of the caption. */
async function show(seconds) {
  if (!first) await page.waitForTimeout(2000); // the extension colors the first file when it is ready
  const image = await settledScreen();
  if (debugDir) writeFileSync(path.join(debugDir, `${name}-${path.basename(framePath(frame))}`), image);
  const now = await captions();
  firstCaptions ??= now;
  const used = await fadeTo(image, now);
  addFrame(image, Math.max(1, Math.round(seconds * fps) - used));
}

/** A screenshot after a small step, such as one character, that nothing follows later. */
async function quickScreen() {
  let before = await page.screenshot();
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(90);
    const next = await page.screenshot();
    if (next.equals(before)) return next;
    before = next;
  }
  throw new Error('The screen keeps changing');
}

const POINTER = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 26"><path d="M2 2v18l4.6-4.2 3 7 3.2-1.4-3-6.8H16z" fill="#fff" stroke="#111" stroke-width="1.3"/></svg>'
)}")`;
let pointer = { x: Math.round(viewport.width / 2), y: Math.round(viewport.height / 2) };

/** Draws the mouse, with a disk of the size `ring` for a click. A headless browser has none. */
const drawPointer = (ring = 0) =>
  page.evaluate(
    ([{ x, y }, size, image]) => {
      let mouse = document.querySelector('.demo-pointer');
      if (!mouse) {
        mouse = document.createElement('div');
        mouse.className = 'demo-pointer';
        const disk = document.createElement('div');
        disk.style.cssText = 'position:absolute;border-radius:50%;transform:translate(-50%,-50%);background:rgba(0,120,212,.45)';
        const arrow = document.createElement('div');
        arrow.style.cssText = `position:absolute;left:-2px;top:-2px;width:20px;height:26px;background:${image};filter:drop-shadow(0 1px 2px rgba(0,0,0,.6))`;
        mouse.append(disk, arrow);
        document.body.append(mouse);
      }
      mouse.style.cssText = `position:fixed;z-index:100001;pointer-events:none;left:${x}px;top:${y}px`;
      mouse.firstChild.style.width = mouse.firstChild.style.height = `${size}px`;
    },
    [pointer, ring, POINTER]
  );

/** Shows the mouse. Scenes that need only the keyboard go without it. */
async function showPointer() {
  await page.mouse.move(pointer.x, pointer.y);
  await drawPointer();
}

const hidePointer = () => page.evaluate(() => document.querySelector('.demo-pointer')?.remove());

/** Moves the mouse to a place, and shows its way. */
async function glideTo(to) {
  const from = pointer;
  const steps = Math.round(Math.min(18, Math.max(5, Math.hypot(to.x - from.x, to.y - from.y) / 28)));
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const eased = t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2;
    pointer = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased };
    await showPointer();
    addFrame(await quickScreen(), 1);
  }
}

/** Moves the mouse to an element. */
async function moveTo(target) {
  await target.waitFor();
  const { x, y, width, height } = await target.boundingBox();
  await glideTo({ x: x + Math.min(width / 2, 40), y: y + height / 2 });
}

/** Moves the mouse to an entry of a submenu: sideways first, because another entry on the way would close it. */
async function moveToSubmenu(target) {
  await target.waitFor();
  const { x } = await target.boundingBox();
  await glideTo({ x: x + 40, y: pointer.y });
  await moveTo(target);
}

/** Moves the mouse to an element and clicks it. */
async function clickOn(target, button = 'left') {
  await moveTo(target);
  addFrame(last, 2);
  for (const ring of [14, 22, 28]) {
    await drawPointer(ring);
    addFrame(await quickScreen(), 1);
  }
  await drawPointer();
  await page.mouse.click(pointer.x, pointer.y, { button });
}

/** The place of a caption in a scene that shows notifications. */
const ABOVE_NOTIFICATIONS = 'right:24px;bottom:165px';

/** Shows what happens, and the shortcut for it, in the bottom right corner or at `place`. */
async function caption(text, keys = '', place = 'right:24px;bottom:44px') {
  await page.evaluate(
    ([label, shortcut, position]) => {
      let bar = document.querySelector(`.demo-caption[data-place="${position}"]`);
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'demo-caption';
        bar.dataset.place = position;
        bar.style.cssText =
          `position:fixed;${position};` +
          'z-index:100000;display:flex;gap:12px;' +
          'align-items:center;padding:10px 18px;border-radius:8px;background:#0078d4;color:#fff;white-space:nowrap;' +
          'font:400 17px "Demo Sans",sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.5)';
        document.body.append(bar);
      }
      bar.replaceChildren(label);
      if (shortcut) {
        const kbd = document.createElement('span');
        kbd.textContent = shortcut;
        kbd.style.cssText =
          'padding:2px 9px;border-radius:5px;background:rgba(0,0,0,.3);font:400 14px "Demo Mono",monospace';
        bar.append(kbd);
      }
    },
    [text, keys, place]
  );
}

const captionAbove = (text, keys) => caption(text, keys, ABOVE_NOTIFICATIONS);

const editor = page.locator('.editor-group-container.active .monaco-editor').first();
/** Monaco renders spaces as no-break spaces. */
const line = (text) => editor.locator('.view-line', { hasText: new RegExp(text.replaceAll(' ', '\\s')) }).first();

/**
 * Colors the open file again. VS Code gives up on a line after half a second, which happens to the first file on a busy
 * machine, and the rest of the line keeps the color of the last word.
 */
async function recolor() {
  // a file without a language has no colors
  await editor.locator('.view-line span span:not(.mtk1)').first().waitFor({ timeout: 5000 }).catch(() => undefined);
  await settledScreen();
  await page.keyboard.press('Control+Alt+Shift+T');
}

/** Opens a file. `file` may name its folder, to tell files of the same name apart: `before/ORDERS.hdbview`. */
async function open(file) {
  const [name, folder = ''] = file.split('/').reverse();
  await page.keyboard.press('Control+P');
  await page.locator('.quick-input-widget input').first().fill(file);
  await page.locator('.quick-input-list .monaco-list-row.focused', { hasText: name }).filter({ hasText: folder }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.editor-group-container.active .tab.active', { hasText: name }).waitFor();
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
  await recolor();
}

/** Opens a file in an editor group on the right. */
async function openBeside(file) {
  // The left editor takes the focus when its text is there. After that, the focus stays where the keyboard puts it.
  await editor.locator('.view-line').first().waitFor();
  await page.locator('.editor-group-container.active :focus').first().waitFor({ state: 'attached' });
  await page.keyboard.press('Control+2');
  const right = page.locator('.editor-group-container').nth(1);
  await page.locator('.editor-group-container:not(.active)').first().waitFor();
  await open(file);
  const side = await right.evaluate((group) => group.classList.contains('active') && group.querySelectorAll('.tab').length === 1);
  if (!side) throw new Error(`${file} did not open on the right`);
}

/** Goes to the next problem. Retries until the analyzer has caught up with the last edit and the problem is on `lineNumber`. */
async function nextProblem(message, lineNumber) {
  const widget = page.locator('.marker-widget', { hasText: message });
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.keyboard.press('F8');
    await widget.waitFor();
    if (await page.locator('.statusbar-item', { hasText: `Ln ${lineNumber},` }).count()) return;
    await page.keyboard.press('Escape');
    await page.waitForTimeout(250);
  }
  throw new Error(`No problem on line ${lineNumber}: ${message}`);
}

/** Closes what {@link nextProblem} shows. The first key can close a notification instead. */
async function closeProblem() {
  const widget = page.locator('.marker-widget');
  for (let attempt = 0; attempt < 5 && (await widget.count()); attempt++) {
    await page.keyboard.press('Escape');
    await widget.waitFor({ state: 'detached', timeout: 1000 }).catch(() => undefined);
  }
  await widget.waitFor({ state: 'detached' });
}

/** Opens the QuickFix menu and moves to the entry named `title`. */
async function openQuickFix(title) {
  await page.keyboard.press('Control+.');
  const entry = page.locator('.action-widget .monaco-list-row', { hasText: title }).first();
  await entry.waitFor();
  for (let i = 0; i < 10; i++) {
    if (await entry.evaluate((e) => e.classList.contains('focused'))) return;
    await page.keyboard.press('ArrowDown');
  }
  throw new Error(`QuickFix not reachable with the keyboard: ${title}`);
}

/** Finds a command in the Command Palette, which knows those of the extension only after a while. */
async function findCommand(title) {
  const entry = page.locator('.quick-input-list .monaco-list-row.focused', { hasText: title });
  for (let attempt = 0; attempt < 20; attempt++) {
    await page.keyboard.press('F1');
    await page.locator('.quick-input-widget input').first().fill(`>${title}`);
    if (await entry.waitFor({ timeout: 1000 }).then(() => true, () => false)) return;
    await page.keyboard.press('Escape');
  }
  throw new Error(`No command ${title}`);
}

/** Shows how `text` finds the command `title` in the Command Palette. */
async function typeCommand(text, title) {
  await findCommand(title); // now the palette knows it
  await page.keyboard.press('Escape');
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
  await page.keyboard.press('F1');
  await page.locator('.quick-input-widget input').first().waitFor();
  await show(0.4);
  await type(text);
  await page.locator('.quick-input-list .monaco-list-row.focused', { hasText: title }).waitFor();
}

/** Runs a command, without showing the palette in the GIF. */
async function command(title) {
  await findCommand(title);
  await page.keyboard.press('Enter');
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
}

/** Puts the cursor of the active editor at a line and column. */
async function cursorAt(lineNumber, column) {
  await page.keyboard.press('Control+G');
  await page.locator('.quick-input-widget input').first().fill(`:${lineNumber}:${column}`);
  await page.locator('.quick-input-list .monaco-list-row.focused', { hasText: `line ${lineNumber} at column ${column}.` }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
  await page.locator('.statusbar-item', { hasText: `Ln ${lineNumber}, Col ${column}` }).waitFor();
}

/** Types `text` over the word at the cursor, and closes the suggestions for it. */
async function replaceWord(text) {
  await page.keyboard.press('Control+Shift+ArrowRight');
  await show(0.4);
  await type(text);
  await line(text).waitFor();
  // they can take a moment to open
  await page.waitForTimeout(700);
  const suggestions = page.locator('.suggest-widget.visible');
  if (await suggestions.count()) await page.keyboard.press('Escape');
  await suggestions.waitFor({ state: 'hidden' });
}

/** Types `text` one character at a time, as a person does: a little slower after a space or a dot. `fast` is for long values. */
async function type(text, { fast = false } = {}) {
  await page.evaluate(() => {
    document.body.classList.add('demo-typing');
    document.body.classList.toggle('demo-quiet', !document.querySelector('.suggest-widget.visible'));
  });
  for (const [i, char] of [...text].entries()) {
    await page.keyboard.type(char);
    addFrame(await quickScreen(), fast ? 1 : ' .'.includes(char) || i % 4 === 2 ? 3 : 2);
  }
  await page.evaluate(() => document.body.classList.remove('demo-typing', 'demo-quiet'));
}

/** The page of the webview that has an element `selector`. */
async function webview(selector) {
  for (let attempt = 0; attempt < 120; attempt++) {
    for (const frame of page.frames()) {
      if (await frame.locator(selector).count().catch(() => 0)) return frame;
    }
    await page.waitForTimeout(250);
  }
  throw new Error(`No webview with ${selector}`);
}

/** Opens the view with the connections, whose icon is in the activity bar. */
const openConnections = () => page.locator('.activitybar .action-item', { has: page.locator('[aria-label="SAP HANA"]') }).click();

/** A row of that view, by its label. */
const treeItem = (label) => page.locator('.part.sidebar .pane-body .monaco-list-row', { has: page.locator('.label-name', { hasText: new RegExp(`^${label}$`) }) }).first();

/** Waits for the input box that a command shows. */
async function answerBox() {
  const input = page.locator('.quick-input-widget:visible input').first();
  // the box before it can still be there
  await page.waitForTimeout(300);
  await input.waitFor();
  return input;
}

/** Fills that box, without showing how. */
const answer = async (text) => (await answerBox()).fill(text);

/** Types into that box, over the text that it proposes. */
async function typeAnswer(text, options) {
  await answerBox();
  await show(0.3);
  await type(text, options);
}

/** Moves to an entry of the list that a command shows. */
async function pick(label) {
  const focused = page.locator('.quick-input-list .monaco-list-row.focused', { hasText: label });
  await page.locator('.quick-input-list .monaco-list-row', { hasText: label }).first().waitFor();
  for (let i = 0; i < 20; i++) {
    if (await focused.count()) return;
    await page.keyboard.press('ArrowDown');
  }
  throw new Error(`Entry not reachable with the keyboard: ${label}`);
}

/** Waits for a notification. */
const message = (text) => page.locator('.notifications-toasts .notification-list-item', { hasText: text }).first().waitFor();

/** Closes the notifications. How long they stay by themselves depends on the time. */
const clearMessages = () => command('Notifications: Clear All Notifications');

/** Logs in to a connection, so that the scene starts with its password. */
async function logIn(connection, password) {
  await command('SAP HANA: Test Connection');
  await pick(connection);
  await page.keyboard.press('Enter');
  await answer(password);
  await page.keyboard.press('Enter');
  await message(`${connection} works`);
  await clearMessages();
}

async function start() {
  // The server needs a moment to start listening
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto(url);
      break;
    } catch (error) {
      if (attempt === 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  await page.locator('.monaco-workbench').waitFor();
  await page.locator('.part.sidebar .explorer-folders-view .monaco-list-row').first().waitFor();
  if (sidebar) return;
  await page.keyboard.press('Control+B');
  await page.locator('.part.sidebar').waitFor({ state: 'hidden' });
}

try {
  await start();
  await scene({ page, editor, line, open, openBeside, show, caption, captionAbove, nextProblem, openQuickFix, findCommand, command, cursorAt, replaceWord, type, webview, closeProblem, openConnections, treeItem, answer, pick, message, clearMessages, logIn, typeCommand, typeAnswer, showPointer, hidePointer, moveTo, moveToSubmenu, clickOn });
  await fadeTo(first, firstCaptions); // the GIF starts again without a jump
  console.log(`${name}: ${frame} frames, ${(frame / fps).toFixed(1)} s`);
} catch (error) {
  if (debugDir) await page.screenshot({ path: path.join(debugDir, `${name}-failure.png`) });
  throw error;
} finally {
  await browser.close();
  await finish?.();
}
