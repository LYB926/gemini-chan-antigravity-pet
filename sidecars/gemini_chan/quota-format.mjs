export function formatPercent(fraction) {
  return (fraction * 100).toFixed(1).replace(/\.0$/, '') + '%';
}

export function formatCountdown(resetTime, now = Date.now()) {
  const target = Date.parse(resetTime);
  if (!Number.isFinite(target)) return 'Reset time unavailable';
  const remaining = target - now;
  if (remaining <= 0) return 'Reset due';
  if (remaining < 60_000) return 'Resets in <1m';
  const minutes = Math.floor(remaining / 60_000);
  const hours = Math.floor(minutes / 60);
  return 'Resets in ' + (hours ? hours + 'h ' : '') + minutes % 60 + 'm';
}
