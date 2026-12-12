// Drives VS Code in a headless browser and writes one PNG per GIF frame.
// Usage: node record.mjs <url> <frames folder> <fps>
//
// Every frame is a screenshot of a settled state, and its time on screen is a frame count. The speed of the
// machine therefore never shows in the GIF.
import { chromium } from 'playwright';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [url, framesDir, fpsArg] = process.argv.slice(2);
const fps = Number(fpsArg);
const debugDir = process.env.DEMO_DEBUG;

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 960, height: 600 },
  deviceScaleFactor: 2,
  colorScheme: 'dark',
  locale: 'en-US',
});
page.setDefaultTimeout(30_000);

// Both fonts come with the script, so the GIF looks the same on every machine.
const font = (file) => readFileSync(fileURLToPath(import.meta.resolve(`@fontsource/${file}`))).toString('base64');
await page.addInitScript(
  (fonts) => {
    for (const [family, data] of fonts) {
      const face = new FontFace(family, Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
      document.fonts.add(face);
      void face.load();
    }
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
  if (debugDir) copyFileSync(framePath(first), path.join(debugDir, path.basename(framePath(first))));
}

/** Shows what happens, and the shortcut for it, in the bottom right corner. */
async function caption(text, keys = '') {
  await page.evaluate(
    ([label, shortcut]) => {
      let bar = document.getElementById('demo-caption');
      if (!bar) {
        bar = document.createElement('div');
        bar.id = 'demo-caption';
        bar.style.cssText =
          'position:fixed;right:24px;bottom:44px;z-index:100000;display:flex;gap:12px;' +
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
    [text, keys]
  );
}

const editor = page.locator('.editor-group-container.active .monaco-editor').first();
/** Monaco renders spaces as no-break spaces. */
const line = (text) => editor.locator('.view-line', { hasText: new RegExp(text.replaceAll(' ', '\\s')) }).first();

async function open(file) {
  await page.keyboard.press('Control+P');
  const input = page.locator('.quick-input-widget input').first();
  await input.fill(file);
  await page.locator('.quick-input-list .monaco-list-row', { hasText: file }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.locator('.tab.active', { hasText: file }).waitFor();
  await page.locator('.quick-input-widget').waitFor({ state: 'hidden' });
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

async function scenes() {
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
  await page.addStyleTag({ content: '.monaco-workbench { font-family: "Demo Sans", sans-serif !important; }' });
  await page.keyboard.press('Control+B');
  await page.locator('.part.sidebar').waitFor({ state: 'hidden' });

  // 1. Format an untidy procedure
  await open('find_orders.hdbprocedure');
  await editor.locator('.squiggly-error').first().waitFor();
  await caption('An untidy SQLScript procedure');
  await show(2);
  await caption('Format Document', 'Shift+Alt+F');
  await show(0.9);
  await page.keyboard.press('Shift+Alt+F');
  await line('INNER JOIN "shop::items" AS i').waitFor();
  await editor.locator('.squiggly-error').first().waitFor();
  await show(2.6);

  // 2. Fix an SQL injection
  await nextProblem('risks SQL injection', 20);
  await caption('Finds SQL injection risks', 'F8');
  await show(2.8);
  await page.keyboard.press('Escape');
  await page.locator('.marker-widget').waitFor({ state: 'hidden' });
  await caption('Quick Fix', 'Ctrl+.');
  await openQuickFix('Refactor dynamic SQL');
  await show(1.6);
  await page.keyboard.press('Enter');
  await line('USING :iv_region').waitFor();
  await editor.locator('.squiggly-error').first().waitFor({ state: 'detached' });
  await caption('Now it uses a bind variable');
  await show(2.4);

  // 3. Migrate an XS Classic table to HDI
  await open('ORDERS.hdbtable');
  await line('table.columns').waitFor();
  await editor.locator('.squiggly-info').first().waitFor();
  await caption('A table in XS Classic syntax');
  await show(2);
  await caption('Convert it to HDI', 'Ctrl+.');
  await openQuickFix('Convert Classic .hdbtable to HDI DDL syntax');
  await show(1.6);
  await page.keyboard.press('Enter');
  await line('COLUMN TABLE "ORDERS"').waitFor();
  await editor.locator('.squiggly-info').first().waitFor({ state: 'detached' });
  await caption('Ready for HDI and SAP HANA Cloud');
  await show(3);
}

try {
  await scenes();
  console.log(`${frame} frames, ${(frame / fps).toFixed(1)} s`);
} catch (error) {
  if (debugDir) await page.screenshot({ path: path.join(debugDir, 'failure.png') });
  throw error;
} finally {
  await browser.close();
}
