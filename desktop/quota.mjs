import { formatPercent } from '../sidecars/gemini_chan/quota-format.mjs';

const isAvailablePool = pool => pool && Number.isFinite(pool.fraction) &&
  pool.fraction >= 0 && pool.fraction <= 1;

const reportWindows = [
  ['geminiWeekly', 'Gemini 7d'],
  ['gemini5h', 'Gemini 5h'],
  ['claudeWeekly', 'Claude 7d']
];

function windowPool(quota, key, name) {
  const window = quota.windows?.[key];
  return isAvailablePool(window) ? { name, ...window } : undefined;
}

export function primaryQuotaPool(quota) {
  if (!quota.available) return undefined;
  const pools = quota.pools.filter(isAvailablePool);
  return windowPool(quota, 'gemini5h', 'Gemini 5h') ??
    windowPool(quota, 'geminiWeekly', 'Gemini 7d') ??
    windowPool(quota, 'claudeWeekly', 'Claude 7d') ??
    pools.find(pool => pool.name === 'Gemini') ??
    pools.reduce((lowest, pool) => !lowest || pool.fraction < lowest.fraction ? pool : lowest, undefined);
}

export function formatQuotaReport(quota) {
  if (!quota.available) return [];
  return reportWindows.flatMap(([key, label]) => {
    const pool = windowPool(quota, key, label);
    return pool ? [[label, formatPercent(pool.fraction)]] : [];
  });
}

export function trackQuotaStep(previous, pool) {
  if (!pool) return { baseline: previous };
  const { name, fraction, resetTime } = pool;
  const bucket = Math.floor(fraction * 10) * 10;
  const baseline = { name, fraction, resetTime, bucket };
  if (previous?.name !== name) return { baseline };
  // Keep the lowest bucket until the deadline advances or the pool refills.
  // Without a deadline, crossing back into the 90s also signals a refill.
  const hasDeadlines = previous.resetTime && resetTime;
  const refilled = fraction > previous.fraction && (
    (hasDeadlines ? resetTime > previous.resetTime : previous.fraction < 0.9 && fraction >= 0.9) ||
    fraction === 1 ||
    (previous.fraction < 0.25 && fraction >= 0.9)
  );
  if (refilled) return { baseline };
  if (bucket >= previous.bucket) return { baseline: { ...baseline, bucket: previous.bucket } };

  return { baseline, alert: `${name} · ${formatPercent(fraction)}` };
}
