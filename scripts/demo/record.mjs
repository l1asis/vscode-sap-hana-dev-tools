// Drives VS Code in a headless browser and writes one PNG per GIF frame. A scene that writes one frame is a still image.
// Usage: node record.mjs <scene> <url> <frames folder> <fps>
//
// scenes/<scene>/scene.mjs exports:
//   scene(tools)  what happens, with the tools at the end of this file
//   viewport      the size of the window, when it is not 960 x 600
//   sidebar       true keeps the Explorer open
//
// Every frame is a screenshot of a settled state, and its time on screen is a frame count. The speed of the
// machine therefore never shows in the GIF.
import { chromium } from 'playwright';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [name, url, framesDir, fpsArg] = process.argv.slice(2);
const fps = Number(fpsArg);
const debugDir = process.env.DEMO_DEBUG;
const { scene, viewport = { width: 960, height: 600 }, sidebar = false } = await import(`./scenes/${name}/scene.mjs`);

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
          'html { --vscode-font-family: "Demo Sans" !important; --vscode-editor-font-family: "Demo Mono" !important; }'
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
  let last = await page.screenshot();
  let same = 0;
  for (let attempt = 0; attempt < 40; attempt++) {
    await page.waitForTimeout(250);
    const next = await page.screenshot();
    same = next.equals(last) ? same + 1 : 0;
    if (same === 2) return next;
    last = next;
  }
  throw new Error('The screen keeps changing');
}

/** Adds the current screen to the GIF for `seconds`. */
async function show(seconds) {
  const first = frame++;
  writeFileSync(framePath(first), await settledScreen());
  const count = Math.max(1, Math.round(seconds * fps));
  for (let i = 1; i < count; i++) copyFileSync(framePath(first), framePath(frame++));
  if (debugDir) copyFileSync(framePath(first), path.join(debugDir, `${name}-${path.basename(framePath(first))}`));
}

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

const editor = page.locator('.editor-group-container.active .monaco-editor').first();
/** Monaco renders spaces as no-break spaces. */
const line = (text) => editor.locator('.view-line', { hasText: new RegExp(text.replaceAll(' ', '\\s')) }).first();

/** Opens a file. `file` may name its folder, to tell files of the same name apart: `before/ORDERS.hdbview`. */
async function open(file) {
  const [name, folder = ''] = file.split('/').reverse();
  await page.keyboard.press('Control+P');
  await page.locator('.quick-input-widget input').first().fill(file);
  await page.locator('.quick-input-list .monaco-list-row.focused', { hasText: name }).filter({ hasText: folder }).waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.editor-group-container.active .tab.active', { hasText: name }).waitFor();
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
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

/** Types `text` and shows it as it grows, a few characters at a time. */
async function type(text, step = 3) {
  for (let i = 0; i < text.length; i += step) {
    await page.keyboard.type(text.slice(i, i + step));
    await show(0.12);
  }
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
  await scene({ page, editor, line, open, openBeside, show, caption, nextProblem, openQuickFix, findCommand, command, cursorAt, type, webview });
  console.log(`${name}: ${frame} frames, ${(frame / fps).toFixed(1)} s`);
} catch (error) {
  if (debugDir) await page.screenshot({ path: path.join(debugDir, `${name}-failure.png`) });
  throw error;
} finally {
  await browser.close();
}
