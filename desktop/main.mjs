import { BrowserWindow, Menu, Tray, app, ipcMain, nativeImage, screen } from 'electron';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeJson } from '../scripts/runtime-paths.mjs';
import { createActionPlayback } from './action-playback.mjs';
import { loadCharacter } from './character-loader.mjs';
import { hitsInteractiveRegion, scaleHitRect } from './hit-test.mjs';
import { createLogger } from './logger.mjs';
import { characterPack, createAntigravityAdapter, preferencesPath } from './adapters/antigravity.mjs';
import { formatQuotaReport } from './quota.mjs';

const localFile = path => fileURLToPath(new URL(path, import.meta.url));
const log = createLogger(join(dirname(preferencesPath), 'desktop.log'));
const mac = process.platform === 'darwin';
const x11 = process.platform === 'linux';
const baseSize = { width: 560, height: 300 };
const sides = [['Left (Default)', 'left'], ['Right', 'right']];
const sizes = [
  ['Compact (80%)', 0.8], ['Normal (100%)', 1], ['Large (120%)', 1.2]
];
const groups = [
  ['Work States', 'work'], ['Reactions & Specials', 'reaction'], ['Chill & Vibes', 'vibe']
];

if (x11) app.commandLine.appendSwitch('ozone-platform', 'x11');
if (!app.requestSingleInstanceLock()) app.quit();
else {
  process.on('uncaughtExceptionMonitor', (error, origin) => log(origin, error));
  app.whenReady().then(start).catch(error => {
    log('Desktop pet failed to start', error);
    console.error('Desktop pet failed to start:', error);
    app.exit(1);
  });
}

async function start() {
  const character = loadCharacter(characterPack, log);
  const source = createAntigravityAdapter(character);
  const actions = new Map(character.actions.map(action => [action.id, action]));
  let saved;
  try { saved = JSON.parse(readFileSync(preferencesPath, 'utf8')); }
  catch (error) {
    if (error.code !== 'ENOENT') log('Could not read desktop settings', error);
  }
  const settings = {
    lockAction: saved?.lockAction === true,
    pinned: saved?.lockAction === true && actions.has(saved.pinned) ? saved.pinned : null,
    scale: sizes.some(([, scale]) => scale === saved?.scale) ? saved.scale : 1,
    side: saved?.side === 'right' ? 'right' : 'left'
  };
  const playback = createActionPlayback(settings);
  for (const [key, fallback] of Object.entries({
    alwaysOnTop: true, ambientChatter: true, showBubble: true, showQuotaRing: true, sfxEnabled: false
  })) settings[key] = typeof saved?.[key] === 'boolean' ? saved[key] : fallback;
  let position = Number.isInteger(saved?.position?.x) && Number.isInteger(saved.position.y)
    ? saved.position : null;
  let drag;
  let patCount = 0;
  let current;
  let currentQuote;
  let tray;
  let trayMenuKey;
  let updateTimer;
  let exiting = false;
  let rects = [];
  let windowScale;
  let ignoringMouse;
  let shapeKey;

  const window = new BrowserWindow({
    ...baseSize, title: character.name, icon: character.logoPath,
    transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false,
    resizable: false, maximizable: false, fullscreenable: false,
    focusable: false, thickFrame: false, skipTaskbar: true, show: false,
    ...(mac && { type: 'panel', enableLargerThanScreen: true }),
    webPreferences: { preload: localFile('./preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  const page = window.webContents;
  page.on('will-navigate', event => event.preventDefault());
  page.setWindowOpenHandler(() => ({ action: 'deny' }));
  page.on('render-process-gone', (_event, details) => {
    log('render-process-gone', details);
    rects = [];
    endDrag();
  });
  page.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
    log('did-fail-load', { code, description, url, isMainFrame });
  });
  page.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level === 'error') log('Renderer error', { message, sourceId, lineNumber });
  });
  window.setMenuBarVisibility(false);
  if (mac) {
    window.setWindowButtonVisibility(false);
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  setAlwaysOnTop();
  setMouseIgnored(true);

  function setAlwaysOnTop() {
    if (settings.alwaysOnTop) window.setAlwaysOnTop(true, 'screen-saver', 1);
    else window.setAlwaysOnTop(false);
  }

  function setMouseIgnored(value) {
    if (window.isDestroyed() || ignoringMouse === value) return;
    if (value) window.setIgnoreMouseEvents(true, { forward: false });
    else window.setIgnoreMouseEvents(false);
    ignoringMouse = value;
  }

  function syncInput() {
    if (window.isDestroyed()) return;
    if (x11) {
      if (!drag && !rects.length) {
        setMouseIgnored(true);
        return;
      }
      const shape = drag ? [] : rects.map(rect => scaleHitRect(rect, windowScale ?? 1));
      setMouseIgnored(false);
      const key = JSON.stringify(shape);
      if (key !== shapeKey) {
        window.setShape(shape);
        shapeKey = key;
      }
    } else if (!drag && window.isVisible() && position) {
      setMouseIgnored(!hitsInteractiveRegion(screen.getCursorScreenPoint(), position, windowScale, rects));
    }
  }

  function place(target = position, display) {
    display ??= target
      ? screen.getDisplayMatching({ ...target, ...baseSize })
      : screen.getPrimaryDisplay();
    const area = display.workArea;
    const scale = Math.min(settings.scale, area.width / baseSize.width, area.height / baseSize.height);
    const width = Math.round(baseSize.width * scale);
    const height = Math.round(baseSize.height * scale);
    const x = Math.min(Math.max(target?.x ?? area.x + area.width - width - 18, area.x), area.x + area.width - width);
    const y = Math.min(Math.max(target?.y ?? area.y + area.height - height - 18, area.y), area.y + area.height - height);
    window.setBounds({ x, y, width, height });
    if (windowScale !== scale) {
      page.setZoomFactor(scale);
      windowScale = scale;
      page.send('pet:measure');
    }
    const [actualX, actualY] = window.getPosition();
    position = { x: actualX, y: actualY };
    if (x11 && !drag) syncInput();
  }

  function save() {
    try { writeJson(preferencesPath, { ...settings, position }); }
    catch (error) { log('Could not save desktop settings', error); }
  }

  function update({ interactive = false } = {}) {
    if (window.isDestroyed() || page.isCrashed()) return;
    const snapshot = source.snapshot(settings.ambientChatter);
    const id = playback.resolve(snapshot, source.petAction);
    const action = actions.get(id) ?? actions.get(source.idleAction) ?? character.actions[0];
    const next = { action, side: settings.side, showBubble: settings.showBubble, ambientChatter: settings.ambientChatter,
      sfxEnabled: settings.sfxEnabled, patCount,
      quotaFraction: settings.showQuotaRing ? snapshot.primaryPool?.fraction : undefined };
    const actionChanged = current?.action !== action;
    const needsQuote = actionChanged || !current.showBubble;
    if (actionChanged || current.side !== next.side || current.showBubble !== next.showBubble ||
        current.ambientChatter !== next.ambientChatter || current.sfxEnabled !== next.sfxEnabled ||
        current.patCount !== next.patCount || current.quotaFraction !== next.quotaFraction) {
      page.send('pet:update', next);
      current = next;
    }
    if (next.showBubble && !interactive) {
      if (snapshot.quotaAlert) sendQuote({ text: snapshot.quotaAlert, style: action.bubbleStyle });
      else if (needsQuote) showQuote();
    }
    if (tray && x11) {
      const key = JSON.stringify([settings, playback.selected, window.isVisible()]);
      if (key !== trayMenuKey) {
        tray.setContextMenu(buildMenu());
        trayMenuKey = key;
      }
    }
    return snapshot;
  }

  function sendQuote(quote) {
    currentQuote = quote;
    page.send('pet:quote', quote);
  }

  function showQuote(interactive = false) {
    const { id, bubbleStyle } = current.action;
    sendQuote({ text: source.pickQuote(id, settings.ambientChatter), style: bubbleStyle, interactive });
  }

  function nextQuote() {
    source.interact();
    if (update({ interactive: true }) && settings.showBubble) showQuote(true);
  }

  function selectAction(id) {
    playback.select(id);
    source.interact();
    save();
    update();
  }

  function toggle(key, value) {
    if (key === 'lockAction') playback.setLocked(value);
    else settings[key] = value;
    if (key === 'alwaysOnTop') setAlwaysOnTop();
    save();
    update();
  }

  function changeSize(scale) {
    settings.scale = scale;
    place();
    save();
    update();
  }

  function toggleVisibility() {
    if (window.isVisible()) window.hide();
    else {
      place();
      window.showInactive();
      syncInput();
    }
    update();
  }

  function buildMenu() {
    const selected = playback.selected;
    const checkbox = (label, key) => ({
      label, type: 'checkbox', checked: settings[key], click: item => toggle(key, item.checked)
    });
    return Menu.buildFromTemplate([
      { label: source.followLabel, type: 'checkbox', checked: selected === null,
        click: () => selectAction(null) },
      checkbox('Lock Selected Action', 'lockAction'),
      ...groups.map(([label, group]) => ({
        label,
        submenu: character.actions.filter(action => action.group === group).map(action => ({
          label: action.label, type: 'checkbox', checked: selected === action.id,
          click: () => selectAction(action.id)
        }))
      })),
      { type: 'separator' },
      checkbox('Show Quota Ring', 'showQuotaRing'),
      checkbox('Always on Top', 'alwaysOnTop'),
      checkbox('Ambient Chatter', 'ambientChatter'),
      checkbox('Show Comic Bubble', 'showBubble'),
      checkbox('Sound Effects', 'sfxEnabled'),
      { label: 'Layout Side', submenu: sides.map(([label, side]) => ({
        label, type: 'radio', checked: settings.side === side, click: () => toggle('side', side)
      })) },
      { label: 'Size', submenu: sizes.map(([label, scale]) => ({
        label, type: 'radio', checked: settings.scale === scale, click: () => changeSize(scale)
      })) },
      { label: window.isVisible() ? 'Hide Pet' : 'Show Pet', click: toggleVisibility },
      { type: 'separator' },
      { label: 'Quit', click: () => app.quit() }
    ]);
  }

  function moveDrag() {
    if (!drag) return;
    const cursor = screen.getCursorScreenPoint();
    const dx = cursor.x - drag.cursor.x;
    const dy = cursor.y - drag.cursor.y;
    drag.moving ||= Math.hypot(dx, dy) >= 5;
    if (drag.moving) place({
      x: drag.position.x + dx, y: drag.position.y + dy
    }, screen.getDisplayNearestPoint(cursor));
  }

  function endDrag() {
    const moved = drag?.moving;
    if (moved) save();
    drag = null;
    syncInput();
    return Boolean(moved);
  }

  function listen(channel, callback) {
    ipcMain.on(channel, (event, ...args) => { if (event.sender === page) callback(...args); });
  }
  function handle(channel, callback) {
    ipcMain.handle(channel, event => event.sender === page ? callback() : undefined);
  }

  handle('pet:init', () => {
    update();
    return { ...current, name: character.name, actions: character.actions,
      quote: settings.showBubble ? currentQuote : undefined, sfxEnabled: settings.sfxEnabled };
  });
  listen('pet:headpat', () => {
    source.interact();
    playback.headpat();
    patCount++;
    if (update({ interactive: true }) && settings.showBubble) showQuote(true);
    if (settings.sfxEnabled) page.send('pet:chime');
  });
  listen('pet:next-quote', nextQuote);
  listen('pet:ambient-quote', () => {
    if (settings.showBubble && settings.ambientChatter) showQuote();
  });
  listen('pet:report-quota', () => {
    if (!settings.showQuotaRing) return;
    const snapshot = update({ interactive: true });
    if (!snapshot) return;
    sendQuote({ rows: formatQuotaReport(snapshot.quota), style: 'speech', interactive: true });
    try { source.refreshQuotas(); }
    catch (error) { log('Could not request quota refresh', error); }
  });
  listen('pet:menu', () => buildMenu().popup({ window }));
  listen('pet:hit-regions', regions => {
    if (!Array.isArray(regions) || regions.length > 3 || !regions.every(rect =>
      rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) &&
      rect.width > 0 && rect.height > 0)) return;
    rects = regions;
    syncInput();
  });
  listen('pet:drag-start', () => {
    const [x, y] = window.getPosition();
    drag = { cursor: screen.getCursorScreenPoint(), position: { x, y }, moving: false };
    setMouseIgnored(false);
    if (x11) syncInput();
  });
  listen('pet:drag-move', moveDrag);
  listen('pet:drag-cancel', endDrag);
  handle('pet:drag-end', () => {
    moveDrag();
    return endDrag();
  });

  const restore = () => {
    if (!window.isVisible()) toggleVisibility();
    else window.showInactive();
  };
  app.on('activate', restore);
  app.on('second-instance', restore);
  const inputTimer = x11 ? undefined : setInterval(syncInput, 15);
  app.on('before-quit', () => {
    exiting = true;
    clearInterval(updateTimer);
    clearInterval(inputTimer);
    save();
  });
  window.on('close', event => {
    if (exiting) return;
    event.preventDefault();
    if (window.isVisible()) toggleVisibility();
  });
  window.on('closed', () => {
    clearInterval(updateTimer);
    clearInterval(inputTimer);
  });
  window.on('hide', () => {
    endDrag();
    if (!x11) setMouseIgnored(true);
  });

  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(event, () => { place(); save(); });
  }
  const image = nativeImage.createFromPath(character.logoPath);
  const traySize = mac ? 18 : 22;
  const trayIcon = image.resize({ width: traySize, height: traySize });
  if (mac) {
    trayIcon.addRepresentation({
      scaleFactor: 2, buffer: image.resize({ width: traySize * 2, height: traySize * 2 }).toPNG()
    });
  }
  tray = new Tray(trayIcon);
  tray.setToolTip(character.name);
  if (x11) {
    tray.on('click', () => buildMenu().popup({ window }));
  } else {
    const popup = () => {
      const menu = buildMenu();
      if (process.platform === 'win32') tray.popUpContextMenu(menu, screen.getCursorScreenPoint());
      else tray.popUpContextMenu(menu);
    };
    tray.on('click', popup);
    tray.on('right-click', popup);
  }

  await window.loadFile(localFile('./index.html'));
  place();
  log('Desktop pet started', { platform: process.platform, scale: windowScale, position });
  window.showInactive();
  syncInput();
  update();
  updateTimer = setInterval(update, 350);
}
