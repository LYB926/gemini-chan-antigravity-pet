export function createLruCache(maxEntries, onEvict) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new RangeError('Invalid LRU capacity');
  const entries = new Map();

  function remove(key) {
    if (!entries.has(key)) return false;
    const value = entries.get(key);
    entries.delete(key);
    onEvict?.(value, key);
    return true;
  }

  return {
    get size() { return entries.size; },
    get(key) {
      if (!entries.has(key)) return undefined;
      const value = entries.get(key);
      entries.delete(key);
      entries.set(key, value);
      return value;
    },
    set(key, value) {
      if (entries.has(key) && Object.is(entries.get(key), value)) entries.delete(key);
      else remove(key);
      entries.set(key, value);
      if (entries.size > maxEntries) remove(entries.keys().next().value);
      return value;
    },
    delete: remove,
    clear() {
      for (const key of entries.keys()) remove(key);
    }
  };
}
