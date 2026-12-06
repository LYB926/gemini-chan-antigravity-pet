import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { inspect } from 'node:util';

const maxBytes = 512 * 1024;

export function createLogger(path) {
  return (message, details) => {
    const context = details === undefined ? '' : ' ' + inspect(details, { depth: 2, maxStringLength: 4096 });
    const line = Buffer.from(`${new Date().toISOString()} ${message}${context}\n`);
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
      writeFileSync(path, line.subarray(0, maxBytes), { flag: size + line.length > maxBytes ? 'w' : 'a', mode: 0o600 });
    } catch (error) {
      console.error('Could not write desktop log:', error.message);
    }
  };
}
