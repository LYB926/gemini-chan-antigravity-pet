import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { SidecarApp, Response } from 'sidecar_sdk';
import { hookStatePath, readJson, settingsPath, writeJson } from '../../scripts/runtime-paths.mjs';
import { formatCountdown, formatPercent } from './quota-format.mjs';
import { countRunning, emptyQuota, parseQuota, quotaSignals } from './quota.mjs';

const app = new SidecarApp();
const loadActions = () => JSON.parse(readFileSync(new URL('./actions.json', import.meta.url), 'utf8'));
const actions = loadActions();
const actionIds = new Set(actions.map(action => action.id));
const defaults = { autoMode: true, sfxEnabled: false, showBubble: true, showQuota: true };

function settingChanges(data) {
  return Object.fromEntries(Object.keys(defaults)
    .filter(key => typeof data?.[key] === 'boolean').map(key => [key, data[key]]));
}

const saved = readJson(settingsPath);
let preferences = {
  settings: { ...defaults, ...settingChanges(saved?.settings) },
  pinned: actionIds.has(saved?.pinned) ? saved.pinned : 'idle',
  petCount: Number.isSafeInteger(saved?.petCount) && saved.petCount >= 0 ? saved.petCount : 0
};
let petUntil = 0;
let resetUntil = 0;
let quota = emptyQuota;
let lastAvailableQuota = emptyQuota;
let activeCount = null;
let quotaRequest;
const resetMs = 8000;

const address = process.env.ANTIGRAVITY_LS_ADDRESS;
const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
const quotaService = '/exa.language_server_pb.LanguageServerService/GetUserStatus';
const conversationsService = '/product.v1.ConversationService/ListConversations';

async function rpc(path, headers, payload) {
  // Only send the host-provided credentials back to the local language server.
  if (!csrf || !/^(?:localhost|127\.0\.0\.1|\[::1\]):\d+$/i.test(address || '')) return null;
  try {
    const response = await fetch('http://' + address + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(3500)
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

function refreshQuota() {
  quotaRequest ??= (async () => {
    quota = parseQuota(await rpc(quotaService, { 'x-codeium-csrf-token': csrf }, {}));
    if (quota.available) {
      if (quotaSignals(lastAvailableQuota, quota).reset) resetUntil = Date.now() + resetMs;
      lastAvailableQuota = quota;
    }
  })().finally(() => { quotaRequest = null; });
  return quotaRequest;
}

async function refreshConversations() {
  const data = await rpc(conversationsService, {
    'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrf
  }, { pageSize: 10, includeArchived: false });
  activeCount = countRunning(data);
}

function snapshot(now = Date.now()) {
  const hook = readJson(hookStatePath);
  const fresh = hook && now - hook.updatedAt < 15_000;
  const hookWork = hook?.resumeState || hook?.state;
  const working = fresh && ['thinking', 'coding', 'reading', 'running'].includes(hookWork);
  const { pinned, petCount, settings } = preferences;
  let state = 'idle';
  if (!settings.autoMode) state = pinned;
  else if (hook?.errorUntil > now) state = 'error';
  else if (resetUntil > now) state = 'reset_hype';
  else if (hook?.state === 'done' && hook.until > now) state = 'done';
  else if ((activeCount ?? 0) > 0) state = working ? hookWork : 'running';
  else if (working) state = hookWork;
  else if (quotaSignals(emptyQuota, quota).low) state = 'low_quota';
  if (petUntil > now) state = 'petting';
  return {
    state, pinned, petCount, settings, activeCount,
    quota: {
      ...quota,
      pools: quota.pools.map(pool => ({
        ...pool,
        percentage: formatPercent(pool.fraction),
        countdown: formatCountdown(pool.resetTime, now)
      }))
    },
    hook: hook && {
      tool: hook.errorUntil > now ? hook.errorTool : hook.tool,
      event: hook.event, updatedAt: hook.updatedAt, welcome: hook.welcome && fresh,
      relevant: working || hook.errorUntil > now
    }
  };
}

function save(patch) {
  const next = { ...preferences, ...patch };
  writeJson(settingsPath, next);
  preferences = next;
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};
const noStore = { 'Cache-Control': 'no-store' };

function staticFile(file) {
  return () => {
    try {
      return new Response(readFileSync(new URL(file, import.meta.url)), {
        contentType: mime[extname(file)], headers: noStore
      });
    } catch {
      return new Response('Not found', { status: 404, headers: noStore });
    }
  };
}

app.page('/', staticFile('./index.html'));
for (const file of ['styles.css', 'app.js', 'actions.json']) {
  app.api('/' + file, staticFile('./' + file), 'GET');
}

// The SDK uses exact paths. Register only known files, including frames that
// may arrive after the sidecar starts, and keep runtime files outside this list.
const frames = new Set(['idle_01.png', ...actions.flatMap(action => action.frames)]);
for (const frame of frames) {
  if (/^[a-z0-9_-]+\.png$/.test(frame)) {
    app.api('/assets/states/' + frame, staticFile('../../assets/states/' + frame), 'GET');
  }
}
app.api('/assets/logo.png', staticFile('../../assets/logo.png'), 'GET');
app.api('/api/state', () => snapshot(), 'GET');
app.api('/api/action', ({ action }) => {
  if (action === 'pet') {
    save({ petCount: preferences.petCount + 1 });
    petUntil = Date.now() + 2400;
  } else if (action === 'auto' || actionIds.has(action)) {
    save({
      pinned: action === 'auto' ? preferences.pinned : action,
      settings: { ...preferences.settings, autoMode: action === 'auto' }
    });
    petUntil = 0;
  } else {
    return new Response('{"error":"Unknown action"}', {
      status: 400, contentType: mime['.json']
    });
  }
  return snapshot();
});
app.api('/api/settings', data => {
  save({ settings: { ...preferences.settings, ...settingChanges(data) } });
  return snapshot();
});
app.api('/api/quota/refresh', async () => {
  await refreshQuota();
  return snapshot();
});

await app.run();
void refreshQuota();
void refreshConversations();
setInterval(refreshQuota, 30_000).unref();
setInterval(refreshConversations, 5000).unref();
