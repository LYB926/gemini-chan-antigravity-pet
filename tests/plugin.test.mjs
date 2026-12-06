import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createIdleCycle } from '../sidecars/gemini_chan/idle.mjs';
import { createQuotePicker, mergeQuotes } from '../sidecars/gemini_chan/quotes.mjs';
import { countRunning, emptyQuota, parseQuota, quotaSignals } from '../sidecars/gemini_chan/quota.mjs';
import { formatCountdown, formatPercent } from '../sidecars/gemini_chan/quota-format.mjs';
import { characterPack, createAntigravityAdapter } from '../desktop/adapters/antigravity.mjs';
import { createActionPlayback } from '../desktop/action-playback.mjs';
import { loadCharacter } from '../desktop/character-loader.mjs';
import { hitsInteractiveRegion, measureVisibleHitRegions } from '../desktop/hit-test.mjs';
import { createLogger } from '../desktop/logger.mjs';
import { formatQuotaReport, primaryQuotaPool, trackQuotaStep } from '../desktop/quota.mjs';
import { createQuoteThrottle, minDisplayMs } from '../desktop/quote-throttle.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = file => JSON.parse(readFileSync(join(root, file), 'utf8'));

test('plugin metadata and sidecar entry point match the native schemas', () => {
  const plugin = read('plugin.json');
  assert.equal(plugin.$schema, 'https://antigravity.google/schemas/v1/plugin.json');
  assert.equal(plugin.name, 'gemini-chan');
  assert.equal(plugin.displayName, 'Gemini-chan');
  assert.equal(plugin.version, '1.0.0');
  assert.equal(plugin.logo, 'assets/logo.png');
  assert.deepEqual(plugin.author, { name: 'OrangeOrcaDraws', url: 'https://x.com/OrangeOrcaDraws' });
  assert.match(plugin.repository, /^https:\/\/github.com\//);
  assert.equal(plugin.suggestedPrompts.length, 3);
  assert.ok(plugin.suggestedPrompts.every(prompt => typeof prompt === 'string' && prompt.trim()));

  const sidecar = read('sidecars/gemini_chan/sidecar.json');
  assert.equal(sidecar.command, 'node');
  assert.deepEqual(sidecar.args, ['main.mjs']);
  assert.equal(sidecar.has_web_ui, true);
  assert.equal(sidecar.agent_permissions.allows_user_interactions, false);
  assert.deepEqual(sidecar.ui_config.views, [
    { path: '/', entrypoint: 'SIDECAR_UI_ENTRYPOINT_AUX_PANE', title: 'Gemini-chan' }
  ]);
});

test('all six lifecycle handlers use the documented flat and matcher formats', () => {
  const hooks = read('hooks.json')['gemini-chan'];
  assert.deepEqual(Object.keys(hooks).sort(),
    ['PostInvocation', 'PostToolUse', 'PreInvocation', 'PreToolUse', 'SessionStart', 'Stop']);
  for (const [event, handlers] of Object.entries(hooks)) {
    assert.equal(handlers.length, 1);
    const toolHook = event.endsWith('ToolUse');
    if (toolHook) assert.equal(handlers[0].matcher, '*');
    const [handler] = toolHook ? handlers[0].hooks : handlers;
    assert.equal(handler.type, 'command');
    assert.equal(handler.command, 'node ./scripts/hook-bridge.mjs');
    assert.ok(Number.isInteger(handler.timeout));
  }
});

const actions = read('sidecars/gemini_chan/actions.json');
const quotes = read('sidecars/gemini_chan/quotes.json');
const originalIds = [
  'idle', 'thinking', 'coding', 'reading', 'running', 'done',
  'error', 'low_quota', 'petting', 'reset_hype'
];
const additions = [
  ['searching', 'work', 'Searching', '⌕'],
  ['sweat', 'work', 'Crunching', '⚡'],
  ['sleeping', 'vibe', 'Napping', '☾'],
  ['coffee', 'vibe', 'Coffee Break', '☕'],
  ['proud', 'vibe', 'Smug SOTA', '★'],
  ['music', 'vibe', 'Vibing', '♪'],
  ['waiting', 'vibe', 'Waiting', '◔'],
  ['magic', 'vibe', 'Starlight Cast', '✦']
];
const ids = [...originalIds, ...additions.map(([id]) => id)];

test('all 18 actions declare valid groups, frames and bubble styles', () => {
  assert.deepEqual(actions.map(action => action.id), ids);
  const stateDir = join(root, 'assets/states');
  assert.deepEqual(readdirSync(stateDir).filter(file => file.endsWith('.png')).sort(),
    actions.flatMap(action => action.frames).sort());
  assert.deepEqual(actions.slice(originalIds.length).map(({ id, group, label, icon }) => [id, group, label, icon]),
    additions);
  assert.deepEqual(actions.filter(action => action.idleAmbient).map(action => action.id),
    ['coffee', 'proud', 'music', 'waiting', 'magic']);
  const styles = {
    thinking: 'thought', sleeping: 'thought', error: 'burst', reset_hype: 'burst',
    sweat: 'burst', proud: 'burst', magic: 'burst', petting: 'love'
  };
  for (const [index, action] of actions.entries()) {
    if (index < originalIds.length) assert.equal(action.group, index < 6 ? 'work' : 'reaction');
    assert.ok(action.label && action.icon);
    assert.equal(action.frameMs, 450);
    assert.deepEqual(action.frames, [action.id + '_01.png', action.id + '_02.png']);
    assert.equal(action.bubbleStyle, styles[action.id] || 'speech');
    for (const frame of action.frames) {
      const png = readFileSync(join(stateDir, frame));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', frame);
      assert.equal(png.subarray(12, 16).toString(), 'IHDR', frame);
      assert.equal(png.readUInt32BE(16), 512, frame);
      assert.equal(png.readUInt32BE(20), 512, frame);
      assert.equal(png[25], 6, `${frame} must be RGBA`);
    }
  }
});

test('quotes.json provides eight short lines per state and twelve ambient lines', () => {
  assert.deepEqual(Object.keys(quotes.states), ids);
  assert.ok(Object.values(quotes.states).every(lines => lines.length === 8));
  assert.equal(quotes.ambient.length, 12);
  const all = [...Object.values(quotes.states).flat(), ...quotes.ambient];
  assert.equal(new Set(all).size, 156);
  assert.ok(all.every(line => typeof line === 'string' && line === line.trim() && line.length <= 80));
  assert.ok(all.every(line => !/\bsenpai\b/i.test(line)));
  const wordCount = line => (line.match(/[a-z]+(?:['’-][a-z]+)*/gi) ?? []).length;
  for (const [name, lines] of [...Object.entries(quotes.states), ['ambient', quotes.ambient]]) {
    const counts = lines.map(wordCount);
    assert.ok(counts.every(count => count >= 1 && count <= 8), name);
    assert.equal(counts.filter(count => count <= 4).length, name === 'ambient' ? 9 : 6, name);
  }
  assert.deepEqual(mergeQuotes(ids, quotes, null), quotes);
});

function quoteTimeline() {
  let time = 0;
  const timers = new Map();
  const shown = [];
  const throttle = createQuoteThrottle(quote => shown.push([time, quote.text]), {
    now: () => time,
    schedule(callback, delay) {
      const timer = Symbol();
      timers.set(timer, { callback, at: time + delay });
      return timer;
    },
    cancel(timer) { timers.delete(timer); }
  });

  return {
    shown,
    offer: (text, interactive) => throttle.offer({ text, interactive }),
    reset: throttle.reset,
    advance(to) {
      for (const [timer, { callback, at }] of timers) {
        if (at > to) continue;
        time = at;
        timers.delete(timer);
        callback();
      }
      time = to;
    }
  };
}

test('desktop quotes hold for 1.2 seconds and flush only the newest automatic message', () => {
  assert.equal(minDisplayMs, 1200);
  const { advance, offer, shown } = quoteTimeline();
  offer('idle');
  advance(200);
  offer('thinking');
  advance(800);
  offer('quota alert');
  advance(1199);
  assert.deepEqual(shown, [[0, 'idle']]);
  advance(1200);
  assert.deepEqual(shown, [[0, 'idle'], [1200, 'quota alert']]);
  offer('ambient');
  advance(2399);
  assert.equal(shown.length, 2);
  advance(2400);
  assert.deepEqual(shown.at(-1), [2400, 'ambient']);
});

test('desktop quote clicks respond immediately, discard old pending quotes and restart the lock', () => {
  const { advance, offer, shown } = quoteTimeline();
  offer('idle');
  advance(200);
  offer('stale ambient');
  advance(300);
  offer('quota report', true);
  advance(1200);
  assert.deepEqual(shown, [[0, 'idle'], [300, 'quota report']]);
  offer('state change');
  advance(1499);
  assert.equal(shown.length, 2);
  advance(1500);
  assert.deepEqual(shown.at(-1), [1500, 'state change']);
  offer('queued alert');
  advance(1600);
  offer('headpat', true);
  advance(1700);
  offer('next quote', true);
  advance(3000);
  assert.deepEqual(shown.slice(3), [[1600, 'headpat'], [1700, 'next quote']]);
});

test('hiding desktop quotes clears the pending message and releases the lock', () => {
  const { advance, offer, reset, shown } = quoteTimeline();
  offer('visible');
  offer('queued');
  advance(100);
  reset();
  offer('reopened');
  advance(1200);
  assert.deepEqual(shown, [[0, 'visible'], [100, 'reopened']]);
});

test('custom quotes extend known pools and ignore malformed or repeated entries', () => {
  const custom = {
    states: {
      idle: ['  Fresh line. ', quotes.states.idle[0], ' ', null],
      thinking: 'Not an array',
      unknown: ['No corresponding action']
    },
    ambient: ['Fresh ambient line.', quotes.ambient[0]]
  };
  const merged = mergeQuotes(ids, quotes, custom);
  assert.deepEqual(merged.states.idle, [...quotes.states.idle, 'Fresh line.']);
  assert.deepEqual(merged.states.thinking, quotes.states.thinking);
  assert.equal(merged.states.unknown, undefined);
  assert.deepEqual(merged.ambient, [...quotes.ambient, 'Fresh ambient line.']);
});

test('quote bags exhaust each state independently without repeating at refill', () => {
  const pick = createQuotePicker(quotes, () => 0);
  let seen = [];
  for (let index = 0; index < 8; index++) {
    seen.push(pick('coding'));
    assert.ok(quotes.states.thinking.includes(pick('thinking')));
  }
  assert.deepEqual(new Set(seen), new Set(quotes.states.coding));
  assert.notEqual(pick('coding'), seen.at(-1));

  const rolls = [0.99, 0.99, 0.5, 0];
  const boundary = createQuotePicker({ states: { idle: ['A', 'B', 'C'] }, ambient: [] },
    () => rolls.shift());
  assert.equal(boundary('idle'), 'A');
  assert.equal(boundary('idle'), 'B');
  assert.equal(boundary('idle'), 'C');
  assert.notEqual(boundary('idle'), 'C');
});

test('ambient and idle bags avoid shared lines in consecutive draws', () => {
  const pick = createQuotePicker({ states: { idle: ['Same', 'Idle'] }, ambient: ['Same'] }, () => 0);
  assert.deepEqual([pick('idle'), pick('idle'), pick('idle'), pick('idle', false), pick('idle', false)],
    ['Same', 'Idle', 'Same', 'Idle', 'Same']);
});

test('Auto idle rotates briefly, naps at five minutes and wakes with activity', () => {
  const idle = createIdleCycle(actions, () => 0);
  const activity = 100;
  assert.equal(idle(activity + 44_999, activity, true, false), 'idle');
  assert.equal(idle(activity + 45_000, activity, true, false), 'coffee');
  assert.equal(idle(activity + 53_000, activity, true, false), 'idle');
  assert.equal(idle(activity + 98_000, activity, false, false), 'idle');
  assert.equal(idle(activity + 299_999, activity, true, true), 'low_quota');
  assert.equal(idle(activity + 300_000, activity, false, false), 'sleeping');
  assert.equal(idle(activity + 300_001, activity + 300_001, true, false), 'idle');
});

function bridge(t) {
  const runtime = mkdtempSync(join(tmpdir(), 'gemini-chan-hook-'));
  t.after(() => rmSync(runtime, { recursive: true, force: true }));
  const path = join(runtime, 'state.json');

  const hook = (event, fields = {}, invalidInput) => {
    const result = spawnSync(process.execPath, [join(root, 'scripts/hook-bridge.mjs')], {
      input: invalidInput ?? JSON.stringify({ conversationId: 'test-session', hookEventName: event, ...fields }),
      env: { ...process.env, GEMINI_CHAN_DATA_DIR: runtime },
      encoding: 'utf8',
      timeout: 2000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    return JSON.parse(readFileSync(path, 'utf8'));
  };
  hook.seed = state => writeFileSync(path, JSON.stringify(state));
  hook.runtime = runtime;
  return hook;
}

test('desktop character loader resolves the shared assets and merges custom quotes', t => {
  const { runtime } = bridge(t);
  const customQuotesPath = join(runtime, 'custom-quotes.json');
  writeFileSync(customQuotesPath, JSON.stringify({
    states: { idle: ['A custom desktop line.', quotes.states.idle[0]], unknown: ['Ignored.'] },
    ambient: ['A second custom line.']
  }));
  const character = loadCharacter({ ...characterPack, customQuotesPath });
  assert.equal(character.logoPath, join(root, 'assets/logo.png'));
  assert.equal(character.actions.length, 18);
  assert.deepEqual(character.actions.flatMap(action => action.frames).map(fileURLToPath),
    actions.flatMap(action => action.frames.map(frame => join(root, 'assets/states', frame))));
  assert.deepEqual(character.quotes.states.idle, [...quotes.states.idle, 'A custom desktop line.']);
  assert.equal(character.quotes.states.unknown, undefined);
  assert.deepEqual(character.quotes.ambient, [...quotes.ambient, 'A second custom line.']);
});

test('desktop hit testing aligns scoped clicks and bubble visibility with the zoomed window', () => {
  const position = { x: -600, y: 200 };
  const character = { x: 15, y: 90, width: 270, height: 270 };
  const bubble = { x: 80, y: 12, width: 140, height: 65 };
  const hit = (x, y, scale, rects = [character]) =>
    hitsInteractiveRegion({ x, y }, position, scale, rects);
  assert.equal(hit(-585, 290, 1), true);
  assert.equal(hit(-585, 290, 1, []), false);
  assert.equal(hit(-586, 290, 1), false);
  assert.equal(hit(-585, 289, 1), false);
  assert.equal(hit(-315, 290, 1), false);
  assert.equal(hit(-316, 559, 1), true);
  assert.equal(hit(-316, 560, 1), false);
  assert.equal(hit(-582, 308, 1.2), true);
  assert.equal(hit(-583, 308, 1.2), false);
  assert.equal(hit(-588, 272, 0.8), true);
  // The fractional quote edges round outward to the same DIPs used by X11.
  assert.equal(hit(-536, 209, 0.8, [character, bubble]), true);
  assert.equal(hit(-536, 209, 0.8), false);
  assert.equal(hit(-536, 261, 0.8, [character, bubble]), true);
  assert.equal(hit(-536, 262, 0.8, [character, bubble]), false);
});

test('desktop quota ring is hidden by default and only contributes a hit region when shown', () => {
  const html = readFileSync(join(root, 'desktop/index.html'), 'utf8');
  assert.match(html, /<button id="quota-ring"[^>]*\bhidden>/);
  const element = (left, top, width, height, hidden = false) => ({
    hidden,
    getBoundingClientRect: () => ({ left, top, right: left + width, bottom: top + height })
  });
  const character = element(80, 190, 270, 270);
  const bubble = element(90, 50, 250, 100);
  // Keep the same bounds while hidden to verify explicit exclusion.
  const ring = element(323, 210, 44, 44, true);
  const measure = () => measureVisibleHitRegions([character, bubble, ring]);
  assert.equal(measure().length, 2);
  for (const scale of [0.8, 1, 1.2]) {
    const hit = (x, y) => hitsInteractiveRegion({ x, y }, { x: 0, y: 0 }, scale, measure());
    const x = Math.floor(359 * scale);
    const y = Math.floor(232 * scale);
    assert.equal(hit(x, y), false);
    ring.hidden = false;
    assert.equal(measure().length, 3);
    assert.equal(hit(x, y), true);
    assert.equal(hit(Math.ceil(369 * scale), y), false);
    assert.equal(hit(Math.floor(215 * scale), y), true);
    ring.hidden = true;
    assert.equal(hit(x, y), false);
  }
});

test('desktop preserves fractional bounds until converting to screen coordinates', () => {
  const rect = { left: 101.5, top: 20, right: 140.5, bottom: 40 };
  const regions = measureVisibleHitRegions([{ getBoundingClientRect: () => rect }]);
  assert.deepEqual(regions, [{ x: 101.5, y: 20, width: 39, height: 20 }]);
  const hit = x => hitsInteractiveRegion({ x, y: 30 }, { x: 0, y: 0 }, 1.2, regions);
  assert.equal(hit(120), false);
  assert.equal(hit(121), true);
  assert.equal(hit(168), true);
  assert.equal(hit(169), false);
});

test('desktop character loader accepts legacy PNG frames and WebP or PNG sprite sheets', t => {
  const { runtime } = bridge(t);
  const framesDir = join(runtime, 'frames');
  mkdirSync(framesDir);
  const actionsPath = join(runtime, 'actions.json');
  copyFileSync(join(root, 'assets/states/idle_01.png'), join(framesDir, 'idle_01.png'));
  writeFileSync(join(framesDir, 'idle_sheet.webp'),
    Buffer.from('UklGRjAAAABXRUJQVlA4TCQAAAAvA8AAAB8gEEjaH3qN+RcQFPk/2vwHXyRAIECYNGnSRkT/Ywk=', 'base64'));
  const pack = { ...characterPack, framesDir, actionsPath, customQuotesPath: undefined };
  const idle = { id: 'idle', frames: ['idle_01.png'], frameMs: 450 };
  const sheet = { file: 'idle_sheet.webp', frameWidth: 2, frameHeight: 2, frames: 4, columns: 2, fps: 12 };
  const load = (spriteSheet, legacy = idle) => {
    writeFileSync(actionsPath, JSON.stringify([legacy, { id: 'sprite', spriteSheet }]));
    return loadCharacter(pack).actions;
  };
  const [legacy, sprite] = load(sheet);
  assert.equal(fileURLToPath(legacy.frames[0]), join(framesDir, 'idle_01.png'));
  assert.deepEqual(sprite.frames, []);
  assert.deepEqual({ ...sprite.spriteSheet, file: fileURLToPath(sprite.spriteSheet.file) },
    { ...sheet, file: join(framesDir, sheet.file) });
  assert.equal(fileURLToPath(load({ ...sheet, file: 'idle_01.png' })[1].spriteSheet.file),
    join(framesDir, 'idle_01.png'));
  for (const file of ['../idle_sheet.webp', '..\\idle_sheet.webp', '/idle_sheet.webp', 'idle_sheet.svg']) {
    assert.throws(() => load({ ...sheet, file }), /Invalid character sprite sheet/);
  }
  assert.throws(() => load({ ...sheet, file: 'missing.webp' }), /Missing character sprite sheet/);
  assert.throws(() => load({ ...sheet, columns: 0 }), /Invalid character sprite sheet dimensions/);
  assert.throws(() => load({ ...sheet, fps: '12' }), /Invalid character sprite sheet dimensions/);
  assert.throws(() => load(sheet, { ...idle, frames: ['../idle_01.png'] }), /Invalid character frame/);
});

test('desktop log truncates at 512 KiB and retains the new entry', t => {
  const { runtime } = bridge(t);
  const path = join(runtime, 'desktop.log');
  const log = createLogger(path);
  log('Desktop pet started', { scale: 1 });
  assert.match(readFileSync(path, 'utf8'), /Desktop pet started.*scale: 1/);
  writeFileSync(path, Buffer.alloc(512 * 1024, 65));
  log('Renderer error');
  assert.match(readFileSync(path, 'utf8'), /^\S+ Renderer error\n$/);
});

test('desktop menu selections preview for twelve seconds and return to Auto', () => {
  let now = 10_000;
  const settings = { lockAction: false, pinned: null };
  const playback = createActionPlayback(settings, () => now);
  const existingWork = { state: 'coding', activityHookAt: now };
  assert.equal(playback.selected, null);

  playback.select('music');
  assert.equal(settings.pinned, null);
  assert.equal(playback.selected, 'music');
  now += 11_999;
  assert.equal(playback.resolve(existingWork, 'petting'), 'music');
  now++;
  assert.equal(playback.resolve(existingWork, 'petting'), 'coding');
  assert.equal(playback.selected, null);
});

test('a headpat clears a preview at the end of the reaction', () => {
  let now = 10_000;
  const playback = createActionPlayback({ lockAction: false, pinned: null }, () => now);
  const idle = { state: 'idle' };
  playback.select('music');
  playback.headpat();
  now += 2_399;
  assert.equal(playback.resolve(idle, 'petting'), 'petting');
  assert.equal(playback.selected, 'music');
  now++;
  assert.equal(playback.resolve(idle, 'petting'), 'idle');
  assert.equal(playback.selected, null);
});

test('locked actions survive new hooks, elapsed time and headpats until Auto or unlock', () => {
  let now = 10_000;
  const settings = { lockAction: false, pinned: null };
  const playback = createActionPlayback(settings, () => now);
  playback.setLocked(true);
  playback.select('music');
  assert.deepEqual(settings, { lockAction: true, pinned: 'music' });
  now += 15_000;
  const work = { state: 'coding', activityHookAt: now };
  assert.equal(playback.resolve(work, 'petting'), 'music');
  playback.headpat();
  assert.equal(playback.resolve(work, 'petting'), 'petting');
  now += 2_400;
  assert.equal(playback.resolve(work, 'petting'), 'music');
  assert.equal(playback.selected, 'music');

  playback.select(null);
  assert.deepEqual(settings, { lockAction: true, pinned: null });
  assert.equal(playback.resolve(work, 'petting'), 'coding');
  playback.select('coffee');
  playback.setLocked(false);
  assert.deepEqual(settings, { lockAction: false, pinned: null });
  assert.equal(playback.selected, null);
  assert.equal(playback.resolve(work, 'petting'), 'coding');
});

test('only new work, done and error hooks interrupt a preview', t => {
  const hook = bridge(t);
  let now = 10_000;
  const desktop = createAntigravityAdapter(loadCharacter({ ...characterPack, customQuotesPath: undefined }), {
    stateFile: join(hook.runtime, 'state.json'), quotaFile: join(hook.runtime, 'quota-snapshot.json'),
    clock: () => now
  });
  const playback = createActionPlayback({ lockAction: false, pinned: null }, () => now);
  const selected = () => playback.resolve(desktop.snapshot(false), desktop.petAction);
  for (const state of ['thinking', 'coding', 'reading', 'running', 'searching', 'sweat', 'done', 'error']) {
    playback.select('music');
    hook.seed({ state: 'idle', event: 'SessionStart', updatedAt: ++now });
    assert.equal(selected(), 'music');
    hook.seed({ state, updatedAt: now - 2, until: now + 6_000, errorUntil: state === 'error' ? now + 3_200 : null });
    assert.equal(selected(), 'music');
    hook.seed({ state, updatedAt: ++now, until: now + 6_000, errorUntil: state === 'error' ? now + 3_200 : null });
    assert.equal(selected(), state);
    assert.equal(playback.selected, null);
  }
});

test('desktop adapter follows atomic hook writes and tracks fresh quota snapshots', t => {
  const hook = bridge(t);
  const stateFile = join(hook.runtime, 'state.json');
  const quotaFile = join(hook.runtime, 'quota-snapshot.json');
  const refreshFile = join(hook.runtime, 'quota-refresh.json');
  let now = Date.now();
  const desktop = createAntigravityAdapter(loadCharacter({ ...characterPack, customQuotesPath: undefined }), {
    stateFile, quotaFile, refreshFile, clock: () => now, random: () => 0
  });
  assert.equal(desktop.snapshot(false).state, 'idle');
  assert.equal(desktop.snapshot(false).quota.available, false);
  const working = hook('PreToolUse', { toolCall: { name: 'edit_file' } });
  now = working.updatedAt;
  assert.equal(desktop.snapshot(false).state, 'coding');
  const done = hook('Stop');
  now = done.updatedAt;
  assert.equal(desktop.snapshot(false).state, 'done');
  now += 7000;
  const resetTime = new Date(now + 91 * 60_000).toISOString();
  const writeQuota = (fraction, extra = {}) => writeFileSync(quotaFile, JSON.stringify({
    quota: {
      available: true, plan: 'Ultra', pools: [{ name: 'Gemini', fraction, resetTime }],
      windows: { gemini5h: { fraction, resetTime } }
    },
    updatedAt: now, quotaUpdatedAt: now, ...extra
  }));
  writeQuota(0.32);
  assert.equal(desktop.snapshot(false).quotaAlert, undefined);
  writeQuota(0.125);
  const low = desktop.snapshot(false);
  assert.equal(low.state, 'low_quota');
  assert.deepEqual(low.primaryPool, { name: 'Gemini 5h', fraction: 0.125, resetTime });
  assert.equal(low.quotaAlert, 'Gemini 5h · 13%');
  assert.equal(desktop.snapshot(false).quotaAlert, undefined);
  writeQuota(0.95, { resetUntil: now + 2000 });
  assert.equal(desktop.snapshot(false).state, 'reset_hype');
  const line = desktop.pickQuote('idle', false);
  assert.notEqual(desktop.pickQuote('idle', false), line);
  desktop.refreshQuotas();
  assert.equal(JSON.parse(readFileSync(refreshFile, 'utf8')).requestedAt, now);
  now += 76_000;
  assert.equal(desktop.snapshot(false).quota.available, false);
  assert.equal(desktop.snapshot(false).primaryPool, undefined);
});

test('desktop quota report lists only measured shared windows, with rounded percentages', () => {
  const resetTime = '2026-12-06T14:56:00Z';
  const legacyGemini = { name: 'Gemini', fraction: 0.89, resetTime };
  const openAI = { name: 'OpenAI', fraction: 0.12 };
  const quota = windows => ({ available: true, pools: [legacyGemini, openAI], windows });
  const complete = quota({
    geminiWeekly: { fraction: 0.929, resetTime },
    gemini5h: { fraction: 0.959, resetTime },
    claudeWeekly: { fraction: 0.639, resetTime },
    claude5h: { fraction: 1, resetTime }
  });
  assert.deepEqual(formatQuotaReport(complete), [
    ['Gemini 7d', '93%'], ['Gemini 5h', '96%'], ['Claude 7d', '64%']
  ]);
  assert.deepEqual(formatQuotaReport(quota({
    geminiWeekly: { fraction: NaN, resetTime }, claudeWeekly: { fraction: 0, resetTime }
  })), [['Claude 7d', '0%']]);
  assert.deepEqual(formatQuotaReport(quota()), []);
  assert.deepEqual(formatQuotaReport(emptyQuota), []);
  assert.deepEqual(primaryQuotaPool(complete), { name: 'Gemini 5h', fraction: 0.959, resetTime });
  assert.equal(primaryQuotaPool(quota()), legacyGemini);
  assert.equal(primaryQuotaPool(emptyQuota), undefined);
});

test('desktop quota steps alert once per crossed bucket and rearm after a refill', () => {
  let resetTime = '2026-12-06T14:00:00Z';
  let baseline;
  const sample = (fraction, name = 'Gemini 5h') => {
    const step = trackQuotaStep(baseline, fraction === undefined ? undefined : { fraction, name, resetTime });
    baseline = step.baseline;
    return step.alert;
  };
  assert.equal(sample(0.82), undefined);
  assert.equal(sample(0.8), undefined);
  assert.equal(sample(0.79), 'Gemini 5h · 79%');
  assert.equal(sample(0.7), undefined);
  assert.equal(sample(0.81), undefined);
  assert.equal(sample(0.79), undefined, 'an uptick within the same cycle cannot repeat a step');
  assert.equal(sample(undefined), undefined);
  assert.equal(sample(0.49), 'Gemini 5h · 49%');
  assert.equal(sample(0.48), undefined);
  resetTime = '2026-12-06T16:00:00Z';
  assert.equal(sample(0.92), undefined);
  assert.equal(sample(0.7), 'Gemini 5h · 70%');
  assert.equal(sample(0.2, 'Claude'), undefined, 'switching pools starts a baseline');
  assert.equal(sample(0.19, 'Claude'), 'Claude · 19%');

  resetTime = null;
  assert.equal(sample(0.82), undefined);
  assert.equal(sample(0.79), 'Gemini 5h · 79%');
  assert.equal(sample(0.81), undefined);
  assert.equal(sample(0.79), undefined);
  assert.equal(sample(0.95), undefined);
  assert.equal(sample(0.79), 'Gemini 5h · 79%');
});

test('installer copies native plugin files and excludes the desktop app', t => {
  const { runtime } = bridge(t);
  const result = spawnSync(process.execPath, [join(root, 'scripts/install.mjs')], {
    env: { ...process.env, HOME: runtime, USERPROFILE: runtime },
    encoding: 'utf8', timeout: 5000
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const installed = join(runtime, '.gemini/config/plugins/gemini-chan');
  assert.ok(existsSync(join(installed, 'plugin.json')));
  assert.ok(existsSync(join(installed, 'assets/logo.png')));
  assert.equal(existsSync(join(installed, 'desktop')), false);
});

test('hook lifecycle preserves work through the invocation and ends with six seconds of Done', t => {
  const hook = bridge(t);
  const welcome = hook('SessionStart');
  assert.equal(welcome.state, 'idle');
  assert.equal(welcome.welcome, true);
  assert.equal(hook('PreInvocation').state, 'thinking');
  const call = { toolCall: { id: 'edit', name: 'edit_file', args: { text: 'private-file-content' } } };
  const editing = hook('PreToolUse', call);
  assert.equal(editing.state, 'coding');
  assert.equal(editing.tool, 'edit_file');
  assert.doesNotMatch(JSON.stringify(editing), /private-file-content/);
  assert.equal(hook('PostToolUse', call).state, 'coding');
  assert.equal(hook('PostInvocation').state, 'coding');
  const done = hook('Stop', { terminationReason: 'NO_TOOL_CALL' });
  assert.equal(done.state, 'done');
  assert.equal(done.until - done.updatedAt, 6000);
  assert.deepEqual(hook('UnknownEvent'), done);
  assert.deepEqual(hook('PreToolUse', {}, '{invalid'), done);
});

test('tool groups include edits, reads, searches, shell, browser and subagents', t => {
  const hook = bridge(t);
  const examples = {
    coding: ['write_file', 'edit_file', 'apply_edits', 'fast_apply_edits', 'CORTEX_STEP_TYPE_APPLY_PATCH'],
    reading: ['read_file', 'view_file', 'quick_outline', 'read_slices', 'list_dir'],
    searching: ['search_web', 'batch_search', 'grep_search', 'find_files', 'glob', 'webfetch', 'query_index'],
    running: ['run_command', 'run_checks', 'invoke_subagent', 'browser_open'],
    thinking: ['set_task_status']
  };
  for (const [state, tools] of Object.entries(examples)) {
    for (const name of tools) {
      assert.equal(hook('PreToolUse', { conversationId: name, toolCall: { name } }).state, state, name);
    }
  }
});

test('four tool starts in fifteen seconds trigger Crunching without counting completion hooks', t => {
  const hook = bridge(t);
  const fields = { toolCall: { name: 'search_index' } };
  for (let index = 1; index <= 3; index++) {
    assert.equal(hook('PreToolUse', fields).state, 'searching');
    assert.equal(hook('PostToolUse', fields).recentTools.length, index);
  }
  const crunching = hook('PreToolUse', fields);
  assert.equal(crunching.state, 'sweat');
  assert.equal(hook('PostToolUse', fields).state, 'sweat');
  assert.equal(hook('PostInvocation').state, 'sweat');
  assert.equal(hook('PostToolUse', { ...fields, exitCode: 1 }).state, 'error');
  assert.equal(hook('Stop').state, 'done');
  hook.seed({ ...crunching, recentTools: crunching.recentTools.map(at => at - 15_000) });
  assert.equal(hook('PreToolUse', fields).state, 'searching');
  assert.equal(hook('PreToolUse', { ...fields, conversationId: 'a-different-session' }).recentTools.length, 1);
});

test('failed tools and canceled turns publish a bounded error reaction', t => {
  const hook = bridge(t);
  const toolCall = { name: 'run_command' };
  const failed = hook('PostToolUse', { toolCall, error: 'exit status 1 with private data' });
  assert.equal(failed.state, 'error');
  assert.equal(failed.resumeState, 'running');
  assert.equal(failed.errorTool, 'run_command');
  assert.equal(failed.errorUntil - failed.updatedAt, 3200);
  assert.doesNotMatch(JSON.stringify(failed), /private data/);
  assert.equal(hook('PreInvocation').errorUntil, failed.errorUntil);
  assert.equal(hook('PostToolUse', { toolCall, exitCode: 2 }).state, 'error');
  assert.equal(hook('PostToolUse', { toolCall, exitCode: 0 }).state, 'running');
  for (const terminationReason of ['USER_CANCELED', 'ERROR', 'MAX_INVOCATIONS']) {
    const stopped = hook('Stop', { terminationReason });
    assert.equal(stopped.state, 'error');
    assert.equal(stopped.resumeState, 'idle');
  }
});

const early = '2026-12-06T14:21:30.000Z';
const late = '2026-12-06T18:21:30.000Z';
const quotaRow = (label, remainingFraction, resetTime = early) => ({ label, quotaInfo: { remainingFraction, resetTime } });
const payload = (...clientModelConfigs) => ({
  userStatus: {
    planStatus: { planInfo: { planName: 'Ultra' } },
    cascadeModelConfigData: { clientModelConfigs }
  }
});

test('quota folds repeated models into families and keeps the limiting model reset time', () => {
  const quota = parseQuota(payload(
    quotaRow('Gemini Pro', 0.81), quotaRow('Gemini Flash', 0.24, late), quotaRow('Gemini Low', 0.5),
    quotaRow('Claude Opus', 0.98, late), quotaRow('Claude Sonnet', 0.98),
    quotaRow('GPT OSS', 0.65), quotaRow('Other model A', 0.9), quotaRow('Other model B', 0.6)
  ));
  assert.equal(quota.available, true);
  assert.equal(quota.plan, 'Ultra');
  assert.deepEqual(quota.pools, [
    { name: 'Gemini', fraction: 0.24, resetTime: late },
    { name: 'Claude', fraction: 0.98, resetTime: early },
    { name: 'OpenAI', fraction: 0.65, resetTime: early },
    { name: 'Other', fraction: 0.6, resetTime: early }
  ]);
});

test('quota handles zero, unavailable data and malformed fields', () => {
  assert.deepEqual(parseQuota(null), emptyQuota);
  assert.equal(parseQuota(payload(null, quotaRow('Gemini', 1.2), { label: 'Claude' })).available, false);
  const quota = parseQuota(payload(quotaRow('Gemini', undefined), quotaRow('Claude', 0, 'invalid')));
  assert.deepEqual(quota.pools, [
    { name: 'Gemini', fraction: 0, resetTime: early },
    { name: 'Claude', fraction: 0, resetTime: null }
  ]);
});

test('quota exposes a weekly pool only when the upstream model label identifies it', () => {
  const quota = parseQuota(payload(
    quotaRow('Gemini Pro', 0.959),
    quotaRow('Gemini Weekly quota', 0.749, late)
  ));
  assert.deepEqual(quota.pools, [
    { name: 'Weekly', fraction: 0.749, resetTime: late },
    { name: 'Gemini', fraction: 0.959, resetTime: early }
  ]);
});

test('quota stores only the target shared buckets from the live quota summary shape', () => {
  const bucket = (bucketId, remainingFraction, resetTime = early) => ({ bucketId, remainingFraction, resetTime });
  const summary = { response: { groups: [
    { displayName: 'Gemini Models', buckets: [bucket('gemini-weekly', 0.929, late), bucket('gemini-5h', 0.959)] },
    { displayName: 'Claude and GPT models', buckets: [bucket('3p-weekly', 0.639, late), bucket('3p-5h', 1)] },
    { displayName: 'Gemini Argon', buckets: [bucket('gemini-argon-wtu-weekly', 0.12)] }
  ] } };
  const status = payload(quotaRow('Gemini Pro', 0.31));
  const quota = parseQuota(status, summary);
  assert.equal(quota.available, true);
  assert.equal(quota.plan, 'Ultra');
  assert.deepEqual(quota.pools, parseQuota(status).pools);
  assert.deepEqual(quota.windows, {
    geminiWeekly: { fraction: 0.929, resetTime: late },
    gemini5h: { fraction: 0.959, resetTime: early },
    claudeWeekly: { fraction: 0.639, resetTime: late }
  });
  assert.deepEqual(parseQuota(status, null), parseQuota(status));
  assert.deepEqual(parseQuota(null, { response: { groups: [{ buckets: [
    bucket('gemini-weekly', undefined), bucket('gemini-5h', 0, 'invalid'), bucket('3p-weekly', -1)
  ] }] } }), {
    available: true, plan: null, pools: [], windows: { gemini5h: { fraction: 0, resetTime: null } }
  });
});

test('quota alarms fire below 25% and only matching pools can trigger a refill', () => {
  const below = parseQuota(payload(quotaRow('Gemini', 0.249)));
  const edge = parseQuota(payload(quotaRow('Gemini', 0.25)));
  const almostReset = parseQuota(payload(quotaRow('Gemini', 0.899)));
  const reset = parseQuota(payload(quotaRow('Gemini', 0.9)));
  const otherPool = parseQuota(payload(quotaRow('Claude', 1)));
  assert.deepEqual(quotaSignals(emptyQuota, below), { low: true, reset: false });
  assert.deepEqual(quotaSignals(below, almostReset), { low: false, reset: false });
  assert.deepEqual(quotaSignals(below, reset), { low: false, reset: true });
  for (const [previous, current] of [[edge, reset], [below, otherPool], [reset, reset]]) {
    assert.deepEqual(quotaSignals(previous, current), { low: false, reset: false });
  }
});

test('countdown and percentage render readable thresholds', () => {
  const now = Date.parse('2026-12-06T10:00:00.000Z');
  assert.equal(formatCountdown(early, now), 'Resets in 4h 21m');
  assert.equal(formatCountdown('2026-12-06T10:00:01.000Z', now), 'Resets in <1m');
  assert.equal(formatCountdown('2026-12-06T10:00:00.000Z', now), 'Reset due');
  assert.equal(formatCountdown(null, now), 'Reset time unavailable');
  assert.equal(formatPercent(0.988), '99%');
  assert.equal(formatPercent(0.145), '15%');
  assert.equal(formatPercent(1), '100%');
});

test('only running conversations count toward the active fallback', () => {
  assert.equal(countRunning({ conversations: [
    { runState: 'RUN_STATE_RUNNING' }, { runState: 'RUN_STATE_IDLE' },
    null, { runState: 'RUN_STATE_RUNNING' }
  ] }), 2);
  assert.equal(countRunning({ conversations: [] }), 0);
  assert.equal(countRunning(null), null);
});
