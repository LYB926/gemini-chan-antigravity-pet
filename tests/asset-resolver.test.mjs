import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { discoverSkinPacks, resolveActiveSkinId, resolveCharacterAssets } from '../scripts/asset-resolver.mjs';
import { readUnifiedConfig, setUnifiedConfig } from '../scripts/runtime-paths.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'gemini-skin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const skins = join(root, 'packs', 'skins');
  const framesDir = join(root, 'built in # skins', 'states');
  const videosDir = join(root, 'built in # skins', 'videos');
  for (const dir of [skins, framesDir, videosDir]) mkdirSync(dir, { recursive: true });
  for (const name of ['idle_01.png', 'a.png', 'b.png', 'c.png']) writeFileSync(join(framesDir, name), '');
  for (const name of ['a.webm', 'b.webm', 'c.webm']) writeFileSync(join(videosDir, name), '');
  function pack(id, manifest, names = []) {
    const dir = join(skins, id);
    mkdirSync(dir);
    writeFileSync(join(dir, 'pack.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
    for (const name of names) writeFileSync(join(dir, name), 'media');
    return dir;
  }
  const warnings = [];
  const discover = () => discoverSkinPacks(skins, message => warnings.push(message));
  return { root, skins, framesDir, videosDir, pack, discover, warnings };
}

test('skin media overrides and built-in fallbacks resolve consistently to exact Sidecar routes and Desktop file URLs', t => {
  const { framesDir, videosDir, pack, discover } = fixture(t);
  const skin = pack('night', { name: 'Night', actions: {
    a: { video: 'star.webm' },
    b: { frames: ['moon.png'] },
    e: { video: 'star.webm', frames: ['moon.png'] }
  } }, ['star.webm', 'moon.png']);
  mkdirSync(join(skin, '__MACOSX'));
  const packs = discover();
  const catalog = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id, frames: [id + '.png'], frameMs: 450 }));
  const resolved = target => resolveCharacterAssets(catalog, { framesDir, videosDir, target, packs, activeSkinId: 'night' });
  const sidecar = resolved('sidecar');
  const desktop = resolved('desktop');
  assert.equal(sidecar.activeSkinId, 'night');
  assert.deepEqual(sidecar.availableSkins, [{ id: 'default', name: 'Default' }, { id: 'night', name: 'Night' }]);
  assert.deepEqual(sidecar.actions.map(({ video, frames }) => [video, frames]), [
    ['/packs/skins/night/star.webm', ['/assets/states/a.png']],
    [undefined, ['/packs/skins/night/moon.png']],
    ['/assets/videos/c.webm', ['/assets/states/c.png']],
    [undefined, ['/assets/states/idle_01.png']],
    ['/packs/skins/night/star.webm', ['/packs/skins/night/moon.png']]
  ]);
  assert.equal(sidecar.fallbackFrame, '/assets/states/idle_01.png');
  assert.equal(desktop.fallbackFrame, pathToFileURL(join(framesDir, 'idle_01.png')).href);
  for (const [index, action] of sidecar.actions.entries()) {
    const url = route => route && pathToFileURL(sidecar.staticRoutes.get(route)).href;
    assert.deepEqual(desktop.actions[index].frames, action.frames.map(url));
    assert.equal(desktop.actions[index].video, url(action.video));
  }
  assert.deepEqual([...sidecar.staticRoutes.keys()].filter(route => route.startsWith('/packs/')).sort(), [
    '/packs/skins/night/moon.png', '/packs/skins/night/star.webm'
  ]);
  assert.equal(desktop.staticRoutes.size, 0);
});

test('discovery skips malformed, nested, oversized, case-mismatched and escaping packs individually', t => {
  const { root, skins, pack, discover, warnings } = fixture(t);
  const manifest = { actions: { a: { frames: ['a.png'] } } };
  pack('valid', manifest, ['a.png', 'Extra.PNG']);
  pack('bad_json', '{');
  pack('bad_case', manifest, ['A.png']);
  pack('traversal', { actions: { a: { frames: ['../a.png'] } } });
  const nested = pack('nested', manifest, ['a.png']);
  mkdirSync(join(nested, 'subdir'));
  truncateSync(join(pack('huge_media', manifest, ['a.png']), 'a.png'), 33 * 1024 * 1024);
  truncateSync(join(pack('huge_manifest', manifest, ['a.png']), 'pack.json'), 65 * 1024);
  const outside = join(root, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'a.png'), 'outside');
  try {
    symlinkSync(outside, join(skins, 'escape_dir'), 'junction');
    symlinkSync(join(outside, 'a.png'), join(pack('escape_file', manifest), 'a.png'), 'file');
  } catch (error) {
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(error.code)) throw error;
    t.diagnostic('Windows did not allow creating a file symlink');
  }

  const found = discover();
  assert.deepEqual([...found.keys()], ['valid']);
  assert.deepEqual([...found.get('valid').files.keys()], ['a.png']);
  assert.ok(warnings.length >= 6);
});

test('auto skin selection uses local dates, priority and time periods and missing configured skins fall back', t => {
  const { root, pack, discover } = fixture(t);
  const calendar = { start: '12-31', end: '01-02' };
  pack('fireworks', { actions: {}, calendar, priority: 1 });
  pack('sparkles', { actions: {}, calendar, priority: 2 });
  pack('sunrise', { actions: {}, period: 'morning', priority: 99 });
  const packs = discover();
  const choose = (skin, month, day, hour) => resolveActiveSkinId(skin, packs, new Date(2026, month - 1, day, hour));
  assert.equal(choose('auto', 1, 2, 9), 'sparkles');
  assert.equal(choose('auto', 12, 31, 22), 'sparkles');
  assert.equal(choose('auto', 1, 3, 10), 'sunrise');
  assert.equal(choose('auto', 1, 3, 11), 'default');
  assert.equal(choose('default', 1, 1, 9), 'default');
  assert.equal(choose('sunrise', 1, 1, 2), 'sunrise');
  const config = join(root, 'unified-config.json');
  assert.equal(readUnifiedConfig(config).skin, 'auto');
  assert.equal(setUnifiedConfig({ skin: '../skin' }, config), false);
  assert.equal(setUnifiedConfig({ skin: 'later' }, config), true);
  assert.equal(readUnifiedConfig(config).skin, 'later');
  assert.equal(choose(readUnifiedConfig(config).skin, 1, 1, 9), 'default');
});
