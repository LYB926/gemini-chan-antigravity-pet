import { formatCountdown, formatPercent } from '../sidecars/gemini_chan/quota-format.mjs';

const isAvailablePool = pool => pool && Number.isFinite(pool.fraction) &&
  pool.fraction >= 0 && pool.fraction <= 1;

export function primaryQuotaPool(quota) {
  if (!quota.available) return undefined;
  const pools = quota.pools.filter(isAvailablePool);
  return pools.find(pool => pool.name === 'Gemini') ??
    pools.reduce((lowest, pool) => !lowest || pool.fraction < lowest.fraction ? pool : lowest, undefined);
}

function compactCountdown(resetTime, now) {
  const countdown = formatCountdown(resetTime, now);
  if (countdown === 'Reset time unavailable') return '';
  if (countdown === 'Reset due') return 'reset due';
  return countdown.replace(/^Resets in /, '').replace(/h 0m$/, 'h');
}

export function formatQuotaReport(quota, now) {
  const pools = quota.available ? quota.pools.filter(isAvailablePool) : [];
  if (!pools.length) return 'Quota syncing...';
  const namedPools = pools.filter(pool => pool.name !== 'Other');
  const priority = { Weekly: 0, Gemini: 1, Claude: 2 };
  return (namedPools.length ? namedPools : pools).sort((a, b) =>
    (priority[a.name] ?? 3) - (priority[b.name] ?? 3)
  ).map(pool => {
    const label = pool.name === 'Gemini' || pool.name === 'Claude' ? `${pool.name} (5h)` : pool.name;
    const remaining = `${label} ${formatPercent(pool.fraction)}`;
    const countdown = compactCountdown(pool.resetTime, now);
    return countdown ? `${remaining} · ${countdown}` : remaining;
  }).join('\n');
}

export function trackQuotaStep(previous, pool, now) {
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

  const remaining = `${name} ${formatPercent(fraction)} left`;
  const countdown = compactCountdown(resetTime, now);
  return { baseline, alert: countdown ? `${remaining} · ${countdown}` : remaining };
}
