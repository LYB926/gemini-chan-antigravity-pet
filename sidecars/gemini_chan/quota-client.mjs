import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { emptyQuota, parseQuota } from './quota.mjs';

const execFileAsync = promisify(execFile);

export function resolveAgyExecutable({
  env = process.env, home = homedir(), platform = process.platform
} = {}) {
  const name = platform === 'win32' ? 'agy.exe' : 'agy';
  const rawPath = env.PATH || '';
  const pathDirs = rawPath.split(platform === 'win32' ? ';' : ':')
    .map(dir => dir.trim().replace(/^"+|"+$/g, '')).filter(Boolean);
  const fallbacks = platform === 'win32'
    ? [
      env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'agy', 'bin'),
      join(home, 'AppData', 'Local', 'agy', 'bin'),
      join(home, '.gemini', 'bin'),
      join(home, '.local', 'bin'),
      join(home, 'bin')
    ].filter(Boolean)
    : [
      join(home, '.local', 'bin'),
      join(home, 'bin'),
      join(home, '.gemini', 'bin'),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin'
    ];
  for (const directory of new Set([...pathDirs, ...fallbacks])) {
    const candidate = join(directory, name);
    try {
      if (statSync(candidate).isFile()) {
        accessSync(candidate, platform === 'win32' ? constants.F_OK : constants.X_OK);
        return candidate;
      }
    } catch {}
  }
}

export async function fetchAgyQuota({
  executable, runFile = execFileAsync, timeoutMs = 15_000, env = process.env, home = homedir(), platform = process.platform
} = {}) {
  const command = executable ?? resolveAgyExecutable({ env, home, platform });
  if (!command) return emptyQuota;
  try {
    const { stdout } = await runFile(command, ['usage', '--json'], {
      env, timeout: timeoutMs, maxBuffer: 256 * 1024, windowsHide: true
    });
    return parseQuota(JSON.parse(stdout));
  } catch {
    return emptyQuota;
  }
}
