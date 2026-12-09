import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspect } from 'node:util';

const maxBytes = 512 * 1024;
const statOptions = { bigint: true, throwIfNoEntry: false };

function sameFile(opened, entry) {
  return opened.isFile() && entry?.isFile() && opened.nlink === 1n && entry.nlink === 1n &&
    opened.dev === entry.dev && opened.ino === entry.ino;
}

export function createLogger(path, platform = process.platform) {
  return (message, details) => {
    const context = details === undefined ? '' : ' ' + inspect(details, { depth: 2, maxStringLength: 4096 });
    const line = Buffer.from(`${new Date().toISOString()} ${message}${context}\n`).subarray(0, maxBytes);
    let fd;
    let rotationFd;
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const entry = lstatSync(path, statOptions);
      if (entry && (!entry.isFile() || entry.nlink !== 1n)) return;
      const writeFlags = constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0);
      const flags = writeFlags | constants.O_CREAT | constants.O_APPEND;
      fd = openSync(path, flags, 0o600);
      const opened = fstatSync(fd, statOptions);
      const current = lstatSync(path, statOptions);
      if (!sameFile(opened, current) || (entry && !sameFile(opened, entry))) return;
      if (opened.size > BigInt(maxBytes - line.length)) {
        if (platform === 'win32') {
          // Use a fresh, non-append handle at offset zero. Keep the original
          // handle open and verify both the path and the new handle before truncating.
          rotationFd = openSync(path, writeFlags);
        }
        const handle = rotationFd ?? fd;
        const verified = fstatSync(handle, statOptions);
        if (!sameFile(opened, verified) || !sameFile(verified, lstatSync(path, statOptions))) return;
        ftruncateSync(handle, 0);
      }
      writeFileSync(rotationFd ?? fd, line);
    } catch (error) {
      console.error('Could not write desktop log:', error.message);
    } finally {
      for (const handle of [rotationFd, fd]) {
        if (handle !== undefined) {
          try { closeSync(handle); } catch {}
        }
      }
    }
  };
}
