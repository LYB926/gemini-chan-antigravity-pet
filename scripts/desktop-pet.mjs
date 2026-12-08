import { spawn } from 'node:child_process';
import { accessSync, constants, readFileSync, statSync, unlinkSync } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { desktopLauncherPath, desktopPidPath, desktopQuitPath, desktopRuntimeDir, readJson, writeJson } from './runtime-paths.mjs';

export function validHostPid(pid) {
  return Number.isSafeInteger(pid) && pid > 1 && pid <= 0x7fffffff;
}

export function watchDesktopParent(value, quit, { signal = process.kill, schedule = setInterval } = {}) {
  const pid = Number(value);
  if (!validHostPid(pid) || pid === process.pid) return;
  const timer = schedule(() => {
    try { signal(pid, 0); }
    catch (error) { if (error.code === 'ESRCH') quit(); }
  }, 3000);
  timer.unref();
  return () => clearInterval(timer);
}

export function sameDesktopInstance(a, b) {
  return Boolean(a && b && a.pid === b.pid && a.startedAt === b.startedAt);
}

export function clearDesktopRecord(path, instance) {
  if (sameDesktopInstance(readJson(path), instance)) {
    try { unlinkSync(path); } catch {}
  }
}

export function liveDesktopInstance(path, signal = process.kill) {
  const instance = readJson(path);
  if (!Number.isSafeInteger(instance?.pid) || instance.pid <= 0 ||
      !Number.isSafeInteger(instance.startedAt) || instance.startedAt <= 0) return null;
  try {
    signal(instance.pid, 0);
    return instance;
  } catch (error) {
    if (error.code === 'EPERM') return instance;
    if (error.code === 'ESRCH') clearDesktopRecord(path, instance);
    return null;
  }
}

export function electronExecutable(directory, platform = process.platform) {
  if (typeof directory !== 'string' || !isAbsolute(directory)) return;
  try {
    const modules = join(directory, 'node_modules');
    const shim = join(modules, '.bin', platform === 'win32' ? 'electron.cmd' : 'electron');
    const electron = join(modules, 'electron');
    const name = normalize(readFileSync(join(electron, 'path.txt'), 'utf8').trim());
    // Launch the npm package's executable directly, including on Windows where
    // the .cmd wrapper would require a shell and would expose the wrong PID.
    const expected = platform === 'darwin' ? join('Electron.app', 'Contents', 'MacOS', 'Electron')
      : platform === 'win32' ? 'electron.exe' : 'electron';
    if (name !== expected || !statSync(shim).isFile() ||
        !statSync(join(directory, 'package.json')).isFile()) return;
    const executable = join(electron, 'dist', name);
    if (!statSync(executable).isFile()) return;
    accessSync(executable, platform === 'win32' ? constants.F_OK : constants.X_OK);
    return executable;
  } catch {
    // Native-only installs and incomplete npm installs are normal.
  }
}

export function electronArgs(platform = process.platform) {
  // Pass --ozone-platform=x11 before Electron initializes Ozone so the browser
  // and GPU processes agree on X11/XWayland on Linux Wayland sessions.
  return platform === 'linux' ? ['--ozone-platform=x11', '.'] : ['.'];
}

export function createDesktopController(sibling, {
  launcherPath = desktopLauncherPath, pidPath = desktopPidPath, quitPath = desktopQuitPath,
  runtimeDir = desktopRuntimeDir, hostPid, signal = process.kill, launch = spawn, wait = delay, platform = process.platform
} = {}) {
  const live = () => liveDesktopInstance(pidPath, signal);
  let queue = Promise.resolve();
  let transition;

  function installation() {
    const checkout = readJson(launcherPath)?.desktopDir;
    const appDirectory = statSync(join(sibling, 'package.json'), { throwIfNoEntry: false })?.isFile() ? sibling : checkout;
    for (const directory of [runtimeDir, checkout, sibling]) {
      const executable = electronExecutable(directory, platform);
      if (executable && appDirectory) return { directory: appDirectory, executable };
    }
  }

  function status() {
    const running = Boolean(live());
    const available = running || Boolean(installation());
    const script = join(sibling, '..', 'scripts', 'setup-desktop.mjs');
    const argument = platform === 'win32' ? '"' + script + '"' : "'" + script.replaceAll("'", "'\"'\"'") + "'";
    return { available, running, ...(!available && { setupCommand: 'node ' + argument }) };
  }

  function serialize(operation) {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  async function stop() {
    const instance = live();
    if (!instance) return status();
    // A PID can be reused, and Windows signals force termination. Only the
    // matching Electron instance consumes this request and quits itself.
    try {
      writeJson(quitPath, instance);
      for (let attempt = 0; attempt < 30; attempt++) {
        const replacement = live();
        if (replacement && !sameDesktopInstance(replacement, instance)) return status();
        try { signal(instance.pid, 0); }
        catch (error) { if (error.code === 'ESRCH') return status(); }
        await wait(100);
      }
    } catch {
      // Keep the UI usable if the runtime directory cannot be written.
    } finally {
      clearDesktopRecord(quitPath, instance);
    }
    return { ...status(), hint: 'Could not close the desktop pet. Try its tray menu.' };
  }

  async function start() {
    const instance = live();
    if (instance) {
      if (!sameDesktopInstance(readJson(quitPath), instance)) return { available: true, running: true };
      const stopped = await stop();
      if (stopped.running) return stopped;
    }
    const installed = installation();
    if (!installed) return status();
    let child;
    let exited = false;
    try {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      delete env.NODE_OPTIONS;
      delete env.GEMINI_CHAN_HOST_PID;
      if (validHostPid(hostPid)) env.GEMINI_CHAN_HOST_PID = String(hostPid);
      child = launch(installed.executable, electronArgs(platform), {
        cwd: installed.directory, env, detached: true, stdio: 'ignore', windowsHide: true
      });
      child.once('error', () => { exited = true; });
      child.once('exit', () => { exited = true; });
      child.unref();
      for (let attempt = 0; !exited && attempt < 50; attempt++) {
        const started = live();
        if (started && !sameDesktopInstance(readJson(quitPath), started)) return { available: true, running: true };
        await wait(100);
      }
    } catch {
      // Report launch failures in the sidebar without crashing the sidecar.
    }
    const current = status();
    return current.running ? current : { ...current, hint: 'Could not start the desktop pet. Try again.' };
  }

  return {
    status,
    ensureRunning: () => serialize(start),
    ensureStopped: () => serialize(stop),
    toggle() {
      transition ??= serialize(() => live() ? stop() : start()).finally(() => { transition = undefined; });
      return transition;
    }
  };
}
