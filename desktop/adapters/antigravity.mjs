import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  customQuotesPath, hookStatePath, quotaRefreshPath, quotaSnapshotPath, readJson, settingsPath, writeJson
} from '../../scripts/runtime-paths.mjs';
import { createIdleCycle } from '../../sidecars/gemini_chan/idle.mjs';
import { emptyQuota, quotaSignals } from '../../sidecars/gemini_chan/quota.mjs';
import { formatCountdown, formatPercent } from '../../sidecars/gemini_chan/quota-format.mjs';
import { createQuotePicker } from '../../sidecars/gemini_chan/quotes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const characterPack = {
  name: 'Gemini-chan',
  actionsPath: join(root, 'sidecars/gemini_chan/actions.json'),
  quotesPath: join(root, 'sidecars/gemini_chan/quotes.json'),
  framesDir: join(root, 'assets/states'),
  logoPath: join(root, 'assets/logo.png'),
  customQuotesPath
};
export const preferencesPath = join(dirname(settingsPath), 'desktop-settings.json');

export function createAntigravityAdapter(character, {
  stateFile = hookStatePath, quotaFile = quotaSnapshotPath, refreshFile = quotaRefreshPath,
  clock = Date.now, random = Math.random
} = {}) {
  const idleState = createIdleCycle(character.actions, random);
  const work = new Set(character.actions.filter(action => action.group === 'work'
    && !['idle', 'done'].includes(action.id)).map(action => action.id));
  let activityAt = clock();

  return {
    followLabel: 'Auto · Follow Antigravity',
    idleAction: 'idle',
    petAction: 'petting',
    pickQuote: createQuotePicker(character.quotes, random),
    interact() { activityAt = clock(); },
    refreshQuotas() {
      writeJson(refreshFile, { id: randomUUID(), requestedAt: clock() });
    },
    snapshot(ambientChatter) {
      const now = clock();
      const hook = readJson(stateFile);
      const hookWork = hook?.resumeState || hook?.state;
      const working = now - hook?.updatedAt < 15_000 && work.has(hookWork);
      const status = readJson(quotaFile);
      const recent = now - status?.updatedAt < 15_000 ? status : null;
      const quota = now - status?.quotaUpdatedAt < 75_000 && Array.isArray(status.quota?.pools)
        ? status.quota : emptyQuota;
      let state;
      if (hook?.errorUntil > now) state = 'error';
      else if (recent?.resetUntil > now) state = 'reset_hype';
      else if (hook?.state === 'done' && hook.until > now) state = 'done';
      else if (working) state = hookWork;
      else if (recent?.activeCount > 0) state = 'running';
      else {
        state = idleState(now, Math.max(activityAt, hook?.updatedAt || 0, recent?.lastBusy || 0),
          ambientChatter, quotaSignals(emptyQuota, quota).low);
      }
      return {
        state,
        activityHookAt: work.has(hook?.state) || hook?.state === 'done' || hook?.state === 'error'
          ? hook.updatedAt : undefined,
        quota: {
          ...quota,
          pools: quota.pools.map(pool => ({
            name: pool.name,
            percentage: formatPercent(pool.fraction),
            countdown: formatCountdown(pool.resetTime, now)
          }))
        }
      };
    }
  };
}
