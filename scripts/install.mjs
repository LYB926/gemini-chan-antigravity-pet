import { cpSync, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));
const destination = join(homedir(), '.gemini', 'config', 'plugins', 'gemini-chan');
// Install only the native plugin. The Electron app runs from the source checkout.
const packageFiles = ['plugin.json', 'hooks.json', 'LICENSE', 'scripts', 'sidecars', 'assets'];
const excluded = new Set(['.git', '.DS_Store', '.runtime', 'node_modules', 'tests']);

try {
  for (const entry of packageFiles) statSync(join(source, entry));

  if (!existsSync(destination) || realpathSync(source) !== realpathSync(destination)) {
    mkdirSync(destination, { recursive: true });
    for (const entry of packageFiles) {
      cpSync(join(source, entry), join(destination, entry), {
        recursive: true,
        filter: path => !excluded.has(basename(path))
      });
    }
  }

  console.log('Gemini-chan installed at %s', destination);
  console.log('Restart Antigravity and open Gemini-chan in the side panel.');
} catch (error) {
  console.error('Gemini-chan installation failed: %s', error.message);
  process.exitCode = 1;
}
