import { realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';

export function resolveVideo(directory, name) {
  if (typeof name !== 'string' || !/^[\w-]+\.webm$/i.test(name) || name.includes('\n') || name.includes('\r')) return;
  try {
    const root = realpathSync(directory);
    const file = realpathSync(join(root, name));
    const path = relative(root, file);
    if (path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep) &&
        statSync(file).isFile()) return file;
  } catch {
    // A missing or inaccessible clip leaves the PNG frames available.
  }
}

export function withVideo(directory, action) {
  const { video: _video, ...fallback } = action;
  const name = action.id + '.webm';
  return resolveVideo(directory, name)
    ? { ...fallback, video: '/assets/videos/' + name }
    : fallback;
}
