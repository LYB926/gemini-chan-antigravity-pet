import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { evaluateRoutine } from './routine.mjs';
import { isSkinSelection, skinPacksDir } from './runtime-paths.mjs';

const manifestLimit = 64 * 1024;
const mediaLimit = 32 * 1024 * 1024;
const skinFilePattern = /^[a-z0-9_-]+\.(?:webm|png)$/;
const framePattern = /^[\w-]+\.png$/i;
const videoPattern = /^[\w-]+\.webm$/i;
const idleFrame = 'idle_01.png';
const periods = ['morning', 'daytime', 'evening', 'late_night'];

function matches(value, pattern) {
  return typeof value === 'string' && pattern.exec(value)?.[0] === value;
}

function skinFile(path, limit) {
  const stat = lstatSync(path);
  if (!stat.isFile() || realpathSync(path) !== path || stat.size > limit) {
    throw new Error('Invalid skin file: ' + basename(path));
  }
  return stat;
}

function readSkinFile(path, limit) {
  const stat = skinFile(path, limit);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd);
    if (opened.ino !== stat.ino || opened.dev !== stat.dev || opened.size > limit ||
        !opened.isFile() || realpathSync(path) !== path) throw new Error('Skin file changed while opening');
    const buffer = Buffer.allocUnsafe(opened.size + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytes = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytes) break;
      length += bytes;
    }
    if (length !== opened.size) throw new Error('Skin file changed while reading');
    return buffer.subarray(0, length);
  } finally {
    closeSync(fd);
  }
}

export function readSkinMedia(path) {
  return readSkinFile(path, mediaLimit);
}

function dateKey(value) {
  if (!matches(value, /^\d{2}-\d{2}$/)) return;
  const date = new Date('2000-' + value + 'T00:00:00Z');
  if (Number.isFinite(+date) && date.toISOString().slice(5, 10) === value) return value;
}

export function discoverSkinPacks(directory = skinPacksDir, log = console.warn) {
  const packs = new Map();
  let root;
  let entries;
  try {
    root = realpathSync(directory);
    // Resolve the user data directory first, then require real directories for packs/skins.
    const parent = dirname(directory);
    if (root !== join(realpathSync(dirname(parent)), basename(parent), basename(directory)) ||
        lstatSync(parent).isSymbolicLink() || lstatSync(directory).isSymbolicLink()) {
      throw new Error('Skin directory resolves outside its expected location');
    }
    entries = readdirSync(root, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  } catch (error) {
    if (error.code !== 'ENOENT') log('Could not scan skin packs', error);
    return packs;
  }

  for (const entry of entries) {
    const id = entry.name;
    if ((!entry.isDirectory() && !entry.isSymbolicLink()) || !isSkinSelection(id) || id === 'auto' || id === 'default') continue;
    try {
      const directory = join(root, id);
      if (!entry.isDirectory() || realpathSync(directory) !== directory) throw new Error('Invalid skin directory');
      const names = readdirSync(directory, { withFileTypes: true });
      if (!names.some(entry => entry.name === 'pack.json')) throw new Error('Missing pack.json');
      const files = new Map();
      for (const entry of names) {
        if (entry.name === '__MACOSX') continue;
        if (entry.isDirectory() || entry.isSymbolicLink()) throw new Error('Skin packs must contain only flat files');
        if (!matches(entry.name, skinFilePattern)) continue;
        const file = join(directory, entry.name);
        skinFile(file, mediaLimit);
        files.set(entry.name, file);
      }

      // A pack declares visual overrides only. Playback metadata stays in the built-in catalog.
      const manifest = JSON.parse(readSkinFile(join(directory, 'pack.json'), manifestLimit).toString('utf8'));
      const { name = id, actions, autoTrigger, calendar, period, priority = 0 } = manifest;
      if (typeof name !== 'string' || !name.trim() || name.length > 100 || !Number.isSafeInteger(priority) ||
          (period !== undefined && !periods.includes(period)) ||
          (calendar !== undefined && (!dateKey(calendar?.start) || !dateKey(calendar?.end))) ||
          !actions || typeof actions !== 'object' || Array.isArray(actions)) throw new Error('Invalid pack.json');
      if (autoTrigger !== undefined &&
          (!autoTrigger || typeof autoTrigger !== 'object' || Array.isArray(autoTrigger) ||
            (autoTrigger.routineSlots !== undefined && (!Array.isArray(autoTrigger.routineSlots) ||
              !autoTrigger.routineSlots.every(slot => periods.includes(slot)))) ||
            (autoTrigger.festivals !== undefined && (!Array.isArray(autoTrigger.festivals) ||
              !autoTrigger.festivals.every(festival => matches(festival, /^[a-z0-9_-]+$/)))))) {
        throw new Error('Invalid skin autoTrigger');
      }
      for (const [action, override] of Object.entries(actions)) {
        const { video, frames } = override ?? {};
        if (!matches(action, /^[a-z0-9_-]+$/) || (video === undefined && frames === undefined) ||
            (video !== undefined && (!matches(video, skinFilePattern) || !video.endsWith('.webm') || !files.has(video))) ||
            (frames !== undefined && (!Array.isArray(frames) || !frames.length ||
              !frames.every(file => matches(file, skinFilePattern) && file.endsWith('.png') && files.has(file))))) {
          throw new Error('Invalid skin override: ' + action);
        }
      }
      packs.set(id, { id, name, actions, autoTrigger, calendar, period, priority, files });
    } catch (error) {
      log('Ignoring skin pack ' + id, error);
    }
  }
  return packs;
}

export function resolveActiveSkinId(selection, routine, packs) {
  // Older callers supplied the pack map before the date.
  if (routine instanceof Map) [routine, packs] = [evaluateRoutine(packs), routine];
  if (selection !== 'auto') return packs.has(selection) ? selection : 'default';
  const day = routine.localDateKey.slice(5);
  const ordered = [...packs.values()].sort((a, b) => b.priority - a.priority);
  return ordered.find(({ autoTrigger, calendar }) => {
    if (routine.festival && autoTrigger?.festivals?.includes(routine.festival)) return true;
    if (autoTrigger?.festivals !== undefined || !calendar) return false;
    const { start, end } = calendar;
    return start <= end ? start <= day && day <= end : day >= start || day <= end;
  })?.id ?? ordered.find(pack => (pack.autoTrigger?.routineSlots ?? [pack.period]).includes(routine.slot))?.id ?? 'default';
}

export function resolveDefaultFile(directory, file, pattern, kind) {
  if (!matches(file, pattern)) throw new Error('Invalid character ' + kind + ': ' + file);
  const path = join(directory, file);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return;
  if (dirname(realpathSync(path)) !== realpathSync(directory)) {
    throw new Error('Invalid character ' + kind + ': ' + file);
  }
  return path;
}

export function resolveCharacterAssets(actions, {
  framesDir, videosDir = join(dirname(framesDir), 'videos'), target,
  packs = new Map(), activeSkinId = 'default', log = () => {}
}) {
  const skin = packs.get(activeSkinId);
  const staticRoutes = new Map();

  function url(path, route) {
    if (target === 'desktop') return pathToFileURL(path).href;
    staticRoutes.set(route, path);
    return route;
  }

  function builtIn(directory, file, pattern, kind, folder) {
    try {
      const route = '/assets/' + folder + '/' + file;
      const path = resolveDefaultFile(directory, file, pattern, kind);
      if (path) return url(path, route);
      // Preserve exact built-in routes even when a packaged file is temporarily missing.
      if (target === 'sidecar') staticRoutes.set(route, join(directory, file));
    } catch (error) {
      if (target === 'desktop') throw error;
      log(error.message, error);
    }
  }

  function skinUrl(pack, file) {
    return url(pack.files.get(file), '/packs/skins/' + pack.id + '/' + file);
  }

  if (target === 'sidecar') {
    for (const pack of packs.values()) {
      for (const file of pack.files.keys()) skinUrl(pack, file);
    }
  }

  const fallbackFrame = target === 'desktop' ? pathToFileURL(join(framesDir, idleFrame)).href
    : '/assets/states/' + idleFrame;
  const defaultFrame = builtIn(framesDir, idleFrame, framePattern, 'frame', 'states');
  const resolved = actions.map(({ video: configuredVideo, ...action }) => {
    const override = skin && Object.hasOwn(skin.actions, action.id) ? skin.actions[action.id] : undefined;
    let frames = override?.frames?.map(file => skinUrl(skin, file)) ?? (action.frames ?? [])
      .map(file => builtIn(framesDir, file, framePattern, 'frame', 'states')).filter(Boolean);
    if (!frames.length && action.spriteSheet === undefined && defaultFrame) frames = [defaultFrame];

    const defaultVideo = configuredVideo === undefined ? action.id + '.webm' : configuredVideo;
    const video = override?.video ? skinUrl(skin, override.video) : override?.frames ? undefined
      : builtIn(videosDir, defaultVideo, videoPattern, 'video', 'videos');
    if (!override && configuredVideo !== undefined && !video) log('Missing character video: ' + defaultVideo);

    if (action.spriteSheet === undefined || override?.frames || target !== 'desktop') {
      const { spriteSheet, ...properties } = action;
      return { ...properties, frames, ...(video && { video }) };
    }
    const { file, frameWidth, frameHeight, frames: count, columns, fps } = action.spriteSheet ?? {};
    if (![frameWidth, frameHeight, count, columns].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(frameWidth * columns) || !Number.isSafeInteger(frameHeight * Math.ceil(count / columns)) ||
        !Number.isFinite(fps) || fps <= 0) {
      throw new Error('Invalid character sprite sheet dimensions or frame rate: ' + action.id);
    }
    const sheet = resolveDefaultFile(framesDir, file, /^[\w-]+\.(webp|png)$/i, 'sprite sheet');
    if (!sheet) throw new Error('Missing character sprite sheet: ' + file);
    return { ...action, frames, ...(video && { video }), spriteSheet: { ...action.spriteSheet, file: pathToFileURL(sheet).href } };
  });
  return {
    actions: resolved, activeSkinId: skin?.id ?? 'default', fallbackFrame, staticRoutes,
    availableSkins: [{ id: 'default', name: 'Default' }, ...[...packs.values()].map(({ id, name }) => ({ id, name }))]
  };
}
