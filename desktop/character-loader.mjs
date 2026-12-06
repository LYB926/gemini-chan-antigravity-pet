import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mergeQuotes } from '../sidecars/gemini_chan/quotes.mjs';

export function loadCharacter({ name, actionsPath, quotesPath, framesDir, logoPath, customQuotesPath }) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  let customQuotes;
  if (customQuotesPath) {
    try { customQuotes = read(customQuotesPath); } catch {}
  }

  const actions = read(actionsPath).map(action => ({
    ...action,
    frames: action.frames.map(frame => {
      if (!/^[\w-]+\.png$/i.test(frame)) throw new Error('Invalid character frame: ' + frame);
      const path = join(framesDir, frame);
      if (!statSync(path).isFile()) throw new Error('Missing character frame: ' + path);
      return pathToFileURL(path).href;
    })
  }));
  if (!actions.length || new Set(actions.map(({ id }) => id)).size !== actions.length ||
      actions.some(action => !action.id || !action.frames.length || !(action.frameMs > 0))) {
    throw new Error('The character pack must define unique actions with timed frames.');
  }
  return {
    name, logoPath, actions,
    quotes: mergeQuotes(actions.map(action => action.id), read(quotesPath), customQuotes)
  };
}
