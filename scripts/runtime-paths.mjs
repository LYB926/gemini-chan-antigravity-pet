import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// Use the same home-relative path in both processes. Plugin hooks and sidecars
// receive different environment variables from the host.
const runtime = process.env.GEMINI_CHAN_DATA_DIR || join(homedir(), '.antigravity-gemini-chan');
export const hookStatePath = join(runtime, 'state.json');
export const settingsPath = join(runtime, 'settings.json');
export const customQuotesPath = join(runtime, 'custom-quotes.json');
export const quotaSnapshotPath = join(runtime, 'quota-snapshot.json');
export const quotaRefreshPath = join(runtime, 'quota-refresh.json');

export function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

let writeSequence = 0;

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = path + '.' + process.pid + '.' + Date.now() + '.' + writeSequence++ + '.tmp';
  writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 });
  try {
    renameSync(temporary, path);
  } finally {
    // A successful rename already removed the temporary filename.
    try { unlinkSync(temporary); } catch {}
  }
}
