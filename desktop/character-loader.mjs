import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeQuotes } from '../sidecars/gemini_chan/quotes.mjs';

export function loadCharacter({ name, actionsPath, quotesPath, framesDir, logoPath, customQuotesPath }, log = () => {}) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const assetDir = realpathSync(framesDir);
  function assetUrl(file, pattern, kind) {
    if (typeof file !== 'string' || !pattern.test(file)) throw new Error('Invalid character ' + kind + ': ' + file);
    const path = join(framesDir, file);
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error('Missing character ' + kind + ': ' + path);
    if (dirname(realpathSync(path)) !== assetDir) throw new Error('Invalid character ' + kind + ': ' + file);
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
    if (action.spriteSheet === undefined) return { ...action, frames };

    const { file, frameWidth, frameHeight, frames: count, columns, fps } = action.spriteSheet ?? {};
    if (![frameWidth, frameHeight, count, columns].every(value => Number.isSafeInteger(value) && value > 0) ||
        !Number.isSafeInteger(frameWidth * columns) || !Number.isSafeInteger(frameHeight * Math.ceil(count / columns)) ||
        !Number.isFinite(fps) || fps <= 0) {
      throw new Error('Invalid character sprite sheet dimensions or frame rate: ' + action.id);
    }
    const url = assetUrl(file, /^[\w-]+\.(webp|png)$/i, 'sprite sheet');
    return { ...action, frames, spriteSheet: { file: url, frameWidth, frameHeight, frames: count, columns, fps } };
  });
  if (!actions.length || new Set(actions.map(({ id }) => id)).size !== actions.length ||
      actions.some(action => !action.id || (!action.spriteSheet && !action.frames.length) ||
        (action.frames.length && !(action.frameMs > 0)))) {
    throw new Error('The character pack must define unique actions with timed frames.');
  }
  return {
    name, logoPath, actions,
    quotes: mergeQuotes(actions.map(action => action.id), read(quotesPath), customQuotes)
  };
}
