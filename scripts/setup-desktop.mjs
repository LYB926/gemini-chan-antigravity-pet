import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { desktopRuntimeDir, writeJson } from './runtime-paths.mjs';

const desktop = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url), 'utf8'));
writeJson(join(desktopRuntimeDir, 'package.json'), {
  name: 'gemini-chan-desktop-runtime', private: true, dependencies: desktop.devDependencies
});
console.log('Installing Electron in %s', desktopRuntimeDir);
const options = { cwd: desktopRuntimeDir, stdio: 'inherit' };
const result = process.platform === 'win32'
  ? spawnSync('npm.cmd install --no-audit --no-fund', { ...options, shell: true })
  : spawnSync('npm', ['install', '--no-audit', '--no-fund'], options);
if (result.error || result.status !== 0) {
  console.error('Install Electron with npm install in %s, then toggle Desktop Pet in Antigravity.', desktopRuntimeDir);
  if (result.error) console.error(result.error.message);
  process.exitCode = result.status ?? 1;
} else {
  console.log('Electron is ready. Toggle Desktop Pet in Antigravity.');
}
