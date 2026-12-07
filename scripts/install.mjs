import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopLauncherPath, desktopRuntimeDir, writeJson } from './runtime-paths.mjs';

const source = fileURLToPath(new URL('..', import.meta.url));
const destination = join(homedir(), '.gemini', 'config', 'plugins', 'gemini-chan');
const packageFiles = ['plugin.json', 'hooks.json', 'package.json', 'LICENSE', 'README.md', 'scripts', 'sidecars', 'desktop', 'assets', 'tests'];
const excluded = new Set(['.git', '.DS_Store', '.runtime', 'node_modules']);

try {
  for (const entry of packageFiles) statSync(join(source, entry));

  const copy = !existsSync(destination) || realpathSync(source) !== realpathSync(destination);
  if (copy) {
    mkdirSync(destination, { recursive: true });
    for (const entry of packageFiles) {
      cpSync(join(source, entry), join(destination, entry), {
        recursive: true,
        filter: path => !excluded.has(basename(path))
      });
    }
  }

  const runtime = dirname(desktopRuntimeDir);
  mkdirSync(runtime, { recursive: true, mode: 0o700 });
  writeFileSync(join(runtime, 'node-path'), process.execPath + '\n', { mode: 0o600 });
  if (process.platform === 'win32') {
    const path = join(destination, 'hooks.json');
    const hooks = readFileSync(path, 'utf8').replaceAll('./scripts/run-hook.sh', 'node ./scripts/hook-bridge.mjs');
    writeFileSync(path, hooks);
  }

  const desktopDir = join(source, 'desktop');
  if (copy && existsSync(join(desktopDir, 'package.json'))) {
    writeJson(desktopLauncherPath, { desktopDir, updatedAt: Date.now() });
  }

  console.log('Gemini-chan installed at %s', destination);
  console.log('Restart Antigravity and open Gemini-chan in the side panel.');
} catch (error) {
  console.error('Gemini-chan installation failed: %s', error.message);
  process.exitCode = 1;
}
