import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspect } from 'node:util';

const maxBytes = 512 * 1024;

export function createLogger(path) {
  return (message, details) => {
    const context = details === undefined ? '' : ' ' + inspect(details, { depth: 2, maxStringLength: 4096 });
    const line = Buffer.from(`${new Date().toISOString()} ${message}${context}\n`).subarray(0, maxBytes);
    let fd;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (entry && !entry.isFile()) return;
      const flags = constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND | (constants.O_NOFOLLOW ?? 0);
      fd = openSync(path, flags, 0o600);
      const opened = fstatSync(fd);
      const current = lstatSync(path);
      if (!opened.isFile() || !current.isFile() || opened.dev !== current.dev || opened.ino !== current.ino) return;
      if (opened.size + line.length > maxBytes) ftruncateSync(fd, 0);
      writeFileSync(fd, line);
    } catch (error) {
      console.error('Could not write desktop log:', error.message);
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
  };
}
