export const emptyQuota = { available: false, plan: null, pools: [] };

export const quotaGroups = [
  { name: 'Gemini Models', entries: [
    { id: 'gemini:weekly', key: 'geminiWeekly', bucket: 'gemini-weekly', name: 'Gemini · Weekly', period: 'Weekly limit' },
    { id: 'gemini:5h', key: 'gemini5h', bucket: 'gemini-5h', name: 'Gemini · 5h', period: '5h limit', legacy: 'Gemini' }
  ] },
  { name: 'Claude and GPT models', entries: [
    { id: 'claude:weekly', key: 'claudeWeekly', bucket: '3p-weekly', name: 'Claude / GPT · Weekly', period: 'Weekly limit' },
    { id: 'claude:5h', key: 'claude5h', bucket: '3p-5h', name: 'Claude / GPT · 5h', period: '5h limit', legacy: 'Claude' }
  ] }
];

export const quotaEntries = quotaGroups.flatMap(group => group.entries);
const entriesById = new Map(quotaEntries.map(entry => [entry.id, entry]));
const entriesByBucket = new Map(quotaEntries.map(entry => [entry.bucket, entry]));

export function isQuotaSelection(id) {
  return entriesById.has(id);
}

function modelQuotaEntry(label, model) {
  const text = label + ' ' + (typeof model === 'string' ? model : '');
  const family = /gemini/i.test(text) ? 'gemini'
    : /claude|gpt|openai|\bo[1-9]\b/i.test(text) ? 'claude' : null;
  if (family) return entriesById.get(family + (/\bweekly\b/i.test(text) ? ':weekly' : ':5h'));
}

function parseWindow(bucket) {
  // ProtoJSON can omit a zero remaining fraction.
  const fraction = bucket?.remainingFraction === undefined && bucket?.resetTime ? 0 : bucket?.remainingFraction;
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return undefined;
  const parsed = Date.parse(bucket.resetTime);
  return { fraction, resetTime: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null };
}

function keepLimitingWindow(windows, entry, bucket) {
  if (!entry) return;
  const window = parseWindow(bucket);
  if (!window) return;
  const previous = windows[entry.key];
  if (!previous || window.fraction < previous.fraction ||
      (window.fraction === previous.fraction && window.resetTime &&
        (!previous.resetTime || window.resetTime < previous.resetTime))) {
    windows[entry.key] = window;
  }
}

export function parseQuota(payload, summary) {
  const user = payload?.userStatus;
  const models = user?.cascadeModelConfigData?.clientModelConfigs;
  const groups = summary?.response?.groups;
  const windows = {};
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const bucket of Array.isArray(group?.buckets) ? group.buckets : []) {
      keepLimitingWindow(windows, entriesByBucket.get(bucket?.bucketId), bucket);
    }
  }

  const modelWindows = {};
  for (const row of Array.isArray(models) ? models : []) {
    const model = row?.model;
    const id = typeof model === 'string' ? model : model?.model;
    const entry = modelQuotaEntry(typeof row?.label === 'string' ? row.label : '', id);
    keepLimitingWindow(modelWindows, entry, row?.quotaInfo);
  }
  const pools = quotaEntries.flatMap(entry => modelWindows[entry.key]
    ? [{ ...modelWindows[entry.key], name: entry.legacy ?? entry.name, id: entry.id }] : []);
  const tier = user?.userTier?.name;
  const plan = typeof tier === 'string' && tier
    ? tier.replace(/^Google AI (.+)$/, '$1') : user?.planStatus?.planInfo?.planName;
  return {
    available: pools.length > 0 || Object.keys(windows).length > 0,
    plan: typeof plan === 'string' && plan ? plan : null,
    pools,
    ...(Object.keys(windows).length ? { windows } : {})
  };
}

export function quotaPool(quota, id, { summaryOnly = false } = {}) {
  const entry = entriesById.get(id);
  if (!entry || !quota.available) return undefined;
  const pool = quota.windows?.[entry.key] ?? (!summaryOnly && quota.pools?.find(pool =>
    pool.id === id || (entry.legacy && pool.name === entry.legacy) ||
    (id === 'gemini:weekly' && pool.name === 'Weekly')));
  if (Number.isFinite(pool?.fraction) && pool.fraction >= 0 && pool.fraction <= 1) {
    return { name: entry.name, fraction: pool.fraction, resetTime: pool.resetTime };
  }
}

export function quotaSignals(previous, current) {
  const readings = quotaEntries.map(({ id }) => [quotaPool(previous, id), quotaPool(current, id)]);
  return {
    low: readings.some(([, pool]) => pool?.fraction < 0.25),
    reset: readings.some(([before, pool]) => before?.fraction < 0.25 && pool?.fraction >= 0.9)
  };
}

export function countRunning(payload) {
  if (!Array.isArray(payload?.conversations)) return null;
  return payload.conversations.filter(row => row?.runState === 'RUN_STATE_RUNNING').length;
}
