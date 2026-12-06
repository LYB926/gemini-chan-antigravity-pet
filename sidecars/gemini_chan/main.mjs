import { readFileSync, watchFile } from 'node:fs';
import { extname } from 'node:path';
import { SidecarApp, Response } from 'sidecar_sdk';
import {
  customQuotesPath, hookStatePath, quotaRefreshPath, quotaSnapshotPath, readJson, settingsPath, writeJson
} from '../../scripts/runtime-paths.mjs';
import { createIdleCycle } from './idle.mjs';
import { mergeQuotes } from './quotes.mjs';
import { formatCountdown, formatPercent } from './quota-format.mjs';
import { countRunning, emptyQuota, parseQuota, quotaSignals } from './quota.mjs';

const app = new SidecarApp();
const readConfig = file => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
const actions = readConfig('./actions.json');
const builtInQuotes = readConfig('./quotes.json');
const actionIds = actions.map(action => action.id);
const workStates = new Set(actions.filter(action => action.group === 'work' && !['idle', 'done'].includes(action.id))
  .map(action => action.id));
const idleState = createIdleCycle(actions);
const defaults = { autoMode: true, sfxEnabled: false, showBubble: true, showQuota: true, ambientChatter: true };

function actionsWithQuotes() {
  const { states, ambient } = mergeQuotes(actionIds, builtInQuotes, readJson(customQuotesPath));
  return { actions: actions.map(action => ({ ...action, quotes: states[action.id] })), ambient };
}

function settingChanges(data) {
  return Object.fromEntries(Object.keys(defaults)
    .filter(key => typeof data?.[key] === 'boolean').map(key => [key, data[key]]));
}

const saved = readJson(settingsPath);
let preferences = {
  settings: { ...defaults, ...settingChanges(saved?.settings) },
  pinned: actionIds.includes(saved?.pinned) ? saved.pinned : 'idle',
  petCount: Number.isSafeInteger(saved?.petCount) && saved.petCount >= 0 ? saved.petCount : 0
};
let petUntil = 0;
let resetUntil = 0;
let quota = emptyQuota;
let lastAvailableQuota = emptyQuota;
let activeCount = null;
let quotaRequest;
let lastActivity = Date.now();
let lastBusy = 0;
let quotaUpdatedAt = 0;
const resetMs = 8000;

const address = process.env.ANTIGRAVITY_LS_ADDRESS;
const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
const quotaService = '/exa.language_server_pb.LanguageServerService/GetUserStatus';
const quotaSummaryService = '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary';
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
    const headers = { 'x-codeium-csrf-token': csrf };
    const [status, summary] = await Promise.all([
      rpc(quotaService, headers, {}),
      rpc(quotaSummaryService, { ...headers, 'Connect-Protocol-Version': '1' }, {})
    ]);
    quota = parseQuota(status, summary);
    quotaUpdatedAt = Date.now();
    if (quota.available) {
      if (quotaSignals(lastAvailableQuota, quota).reset) resetUntil = Date.now() + resetMs;
      lastAvailableQuota = quota;
    }
    publishQuotaSnapshot();
  })().finally(() => { quotaRequest = null; });
  return quotaRequest;
}

async function refreshConversations() {
  const data = await rpc(conversationsService, {
    'Connect-Protocol-Version': '1', 'x-antigravity-csrf-token': csrf
  }, { pageSize: 10, includeArchived: false });
  const count = countRunning(data);
  if (count > 0 || activeCount > 0) lastBusy = Date.now();
  activeCount = count;
  publishQuotaSnapshot();
}

function publishQuotaSnapshot() {
  if (!quotaUpdatedAt) return;
  try {
    writeJson(quotaSnapshotPath, { quota, quotaUpdatedAt, activeCount, lastBusy, resetUntil, updatedAt: Date.now() });
  } catch {
    // A storage failure should not interrupt the native pane.
  }
}

function snapshot(now = Date.now()) {
  const hook = readJson(hookStatePath);
  const fresh = hook && now - hook.updatedAt < 15_000;
  const hookWork = hook?.resumeState || hook?.state;
  const working = fresh && workStates.has(hookWork);
  const activityAt = Math.max(lastActivity, lastBusy, hook?.updatedAt || 0);
  const { pinned, petCount, settings } = preferences;
  let state = 'idle';
  if (!settings.autoMode) state = pinned;
  else if (hook?.errorUntil > now) state = 'error';
  else if (resetUntil > now) state = 'reset_hype';
  else if (hook?.state === 'done' && hook.until > now) state = 'done';
  else if ((activeCount ?? 0) > 0) state = working ? hookWork : 'running';
  else if (working) state = hookWork;
  else state = idleState(now, activityAt, settings.ambientChatter, quotaSignals(emptyQuota, quota).low);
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
      event: hook.event, eventId: hook.eventId, updatedAt: hook.updatedAt, welcome: hook.welcome && fresh,
      relevant: working || hook.errorUntil > now
    }
  };
}

function save(patch) {
  const next = { ...preferences, ...patch };
  writeJson(settingsPath, next);
  preferences = next;
}

function interact() {
  lastActivity = Date.now();
  return lastActivity;
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};
const noStore = { 'Cache-Control': 'no-store' };

function jsonResponse(data) {
  return new Response(JSON.stringify(data), { contentType: mime['.json'], headers: noStore });
}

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
for (const file of ['styles.css', 'app.js', 'quotes.mjs']) {
  app.api('/' + file, staticFile('./' + file), 'GET');
}
app.api('/actions.json', () => jsonResponse(actionsWithQuotes().actions), 'GET');
app.api('/api/actions', () => jsonResponse(actionsWithQuotes()), 'GET');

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
app.api('/api/activity', () => snapshot(interact()));
app.api('/api/action', ({ action }) => {
  if (action === 'pet') {
    save({ petCount: preferences.petCount + 1 });
    petUntil = Date.now() + 2400;
  } else if (action === 'auto' || actionIds.includes(action)) {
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
  return snapshot(interact());
});
app.api('/api/settings', data => {
  save({ settings: { ...preferences.settings, ...settingChanges(data) } });
  return snapshot(interact());
});
app.api('/api/quota/refresh', async () => {
  interact();
  await refreshQuota();
  return snapshot();
});

await app.run();
watchFile(quotaRefreshPath, { interval: 1000, persistent: false }, current => {
  if (current.mtimeMs) void refreshQuota();
});
void refreshQuota();
void refreshConversations();
setInterval(refreshQuota, 30_000).unref();
setInterval(refreshConversations, 5000).unref();
