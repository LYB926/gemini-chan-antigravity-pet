import { evaluateRoutine } from '../scripts/routine.mjs';
import { readFileSync } from 'node:fs';
import { discoverSkinPacks, resolveActiveSkinId, resolveCharacterAssets } from '../scripts/asset-resolver.mjs';
import { mergeQuotes, mergeLocalizedQuotes } from '../sidecars/gemini_chan/quotes.mjs';

export function loadCharacter({
  name, actionsPath, quotesPath, framesDir, videosDir, logoPath, customQuotesPath, localizedQuotesPaths,
  skin = 'auto', skinDirectory
}, log = console.warn) {
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const catalog = read(actionsPath);
  if (!catalog.length || new Set(catalog.map(({ id }) => id)).size !== catalog.length ||
      catalog.some(action => !action.id || (action.frames?.length && !(action.frameMs > 0)))) {
    throw new Error('The character pack must define unique actions with timed frames.');
  }
  const packs = discoverSkinPacks(skinDirectory, log);
  let assets;

  function assetsFor(selection, routine = evaluateRoutine()) {
    const activeSkinId = resolveActiveSkinId(selection, routine, packs);
    if (assets?.activeSkinId !== activeSkinId) {
      assets = resolveCharacterAssets(catalog, { framesDir, videosDir, target: 'desktop', packs, activeSkinId, log });
    }
    return assets;
  }

  let customQuotes;
  if (customQuotesPath) {
    try { customQuotes = read(customQuotesPath); }
    catch (error) {
      if (error.code !== 'ENOENT') log('Could not read custom desktop quotes', error);
    }
  }

  const ids = catalog.map(action => action.id);
  const builtIn = read(quotesPath);
  const quoteBooks = localizedQuotesPaths && mergeLocalizedQuotes(ids, builtIn,
    Object.fromEntries(Object.entries(localizedQuotesPaths).map(([language, path]) => [language, read(path)])),
    customQuotes);
  return { name, logoPath, ...assetsFor(skin), assetsFor,
    quotes: quoteBooks?.en ?? mergeQuotes(ids, builtIn, customQuotes), quoteBooks };
}
