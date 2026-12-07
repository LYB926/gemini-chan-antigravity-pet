import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeQuotes, mergeLocalizedQuotes } from '../sidecars/gemini_chan/quotes.mjs';

export function loadCharacter({ name, actionsPath, quotesPath, framesDir, videosDir = join(dirname(framesDir), 'videos'), logoPath, customQuotesPath, localizedQuotesPaths }, log = () => {}) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const assetDir = realpathSync(framesDir);
  const videoDir = existsSync(videosDir) ? realpathSync(videosDir) : undefined;
  const videoPattern = /^[\w-]+\.webm$/i;

  function assetUrl(file, pattern, kind, directory = framesDir, realDirectory = assetDir) {
    if (typeof file !== 'string' || !pattern.test(file)) throw new Error('Invalid character ' + kind + ': ' + file);
    const path = join(directory, file);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error('Missing character ' + kind + ': ' + path);
    if (dirname(realpathSync(path)) !== realDirectory) throw new Error('Invalid character ' + kind + ': ' + file);
    return pathToFileURL(path).href;
  }

  let customQuotes;
  if (customQuotesPath) {
    try { customQuotes = read(customQuotesPath); }
    catch (error) {
      if (error.code !== 'ENOENT') log('Could not read custom desktop quotes', error);
    }
  }

  const actions = read(actionsPath).map(action => {
    const frames = (action.frames ?? []).map(file => assetUrl(file, /^[\w-]+\.png$/i, 'frame'));
    const { video: configuredVideo, ...properties } = action;
    const videoName = configuredVideo === undefined ? action.id + '.webm' : configuredVideo;
    let video;
    if (configuredVideo !== undefined && (typeof videoName !== 'string' || !videoPattern.test(videoName))) {
      throw new Error('Invalid character video: ' + videoName);
    }
    if (videoDir && videoPattern.test(videoName) && existsSync(join(videosDir, videoName))) {
      video = assetUrl(videoName, videoPattern, 'video', videosDir, videoDir);
    } else if (configuredVideo !== undefined) {
      log('Missing character video: ' + videoName);
    }
    const loaded = { ...properties, frames, ...(video && { video }) };
    if (action.spriteSheet === undefined) return loaded;

    const { file, frameWidth, frameHeight, frames: count, columns, fps } = action.spriteSheet ?? {};
    if (![frameWidth, frameHeight, count, columns].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(frameWidth * columns) || !Number.isSafeInteger(frameHeight * Math.ceil(count / columns)) ||
        !Number.isFinite(fps) || fps <= 0) {
      throw new Error('Invalid character sprite sheet dimensions or frame rate: ' + action.id);
    }
    const url = assetUrl(file, /^[\w-]+\.(webp|png)$/i, 'sprite sheet');
    return { ...loaded, spriteSheet: { file: url, frameWidth, frameHeight, frames: count, columns, fps } };
  });
  if (!actions.length || new Set(actions.map(({ id }) => id)).size !== actions.length ||
      actions.some(action => !action.id || (!action.spriteSheet && !action.frames.length) ||
        (action.frames.length && !(action.frameMs > 0)))) {
    throw new Error('The character pack must define unique actions with timed frames.');
  }
  const ids = actions.map(action => action.id);
  const builtIn = read(quotesPath);
  const quoteBooks = localizedQuotesPaths && mergeLocalizedQuotes(ids, builtIn,
    Object.fromEntries(Object.entries(localizedQuotesPaths).map(([language, path]) => [language, read(path)])),
    customQuotes);
  return { name, logoPath, actions, quotes: quoteBooks?.en ?? mergeQuotes(ids, builtIn, customQuotes), quoteBooks };
}
