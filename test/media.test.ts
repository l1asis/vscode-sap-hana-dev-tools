/**
 * The pictures of the README and the user guide (CONTRIBUTING.md, "Pictures of the README and the Guide"): each file of
 * docs/media is made by the scene of the same name, stays small, and is shown with an alt text.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Catalog } from '../src/connectivity/catalog';
import { openSession, type HdbClient } from '../src/connectivity/hdb-driver';
import { REPO_ROOT } from './helpers/conformance';

const MEDIA = path.join(REPO_ROOT, 'docs', 'media');
const GUIDE = path.join(REPO_ROOT, 'docs', 'guide');
const SCENES = path.join(REPO_ROOT, 'scripts', 'demo', 'scenes');
const MAX_BYTES = 3.5 * 1024 * 1024;
const files = fs.readdirSync(MEDIA).sort();
const pages = [path.join(REPO_ROOT, 'README.md'), ...fs.readdirSync(GUIDE).map((f) => path.join(GUIDE, f))];

test('media: every scene has one picture, and every picture a scene', () => {
  assert.deepEqual(files.map((f) => path.parse(f).name), fs.readdirSync(SCENES).sort());
  for (const scene of fs.readdirSync(SCENES)) assert.ok(fs.existsSync(path.join(SCENES, scene, 'scene.mjs')), scene);
});

test('media: pictures stay under 3.5 MB', () => {
  assert.deepEqual(files.filter((f) => fs.statSync(path.join(MEDIA, f)).size > MAX_BYTES), []);
});

test('media: every picture is shown, with an alt text', () => {
  const shown = new Set<string>();
  for (const page of pages) {
    for (const [, alt, target] of fs.readFileSync(page, 'utf8').matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) {
      const file = path.resolve(path.dirname(page), target);
      if (path.dirname(file) !== MEDIA) continue;
      shown.add(path.basename(file));
      assert.ok(alt.length > 20, `${path.basename(page)}: the alt text of ${target} says what the picture shows`);
    }
  }
  assert.deepEqual([...shown].sort(), files);
});

/** The driver that the extension of a scene gets. */
const driverOf = (scene: string): { createClient(options: object): HdbClient } => require(path.join(SCENES, scene, 'database.cjs'));

test('media: every scene with a connection has a database that answers', async () => {
  const scenes = fs.readdirSync(SCENES).filter((scene) => fs.existsSync(path.join(SCENES, scene, 'database.cjs')));
  assert.ok(scenes.length > 0);
  for (const scene of scenes) {
    const session = await openSession(driverOf(scene).createClient({}));
    assert.deepEqual(await session.query('SELECT * FROM SYS.DUMMY'), [], scene);
    await session.close();
  }
  const { items } = await new Catalog(await openSession(driverOf('catalog').createClient({}))).objects('procedure', 'SHOP', { filter: 'order' });
  assert.deepEqual(items.map(({ name }) => name), ['ARCHIVE_ORDERS', 'CLOSE_ORDER']);
});
