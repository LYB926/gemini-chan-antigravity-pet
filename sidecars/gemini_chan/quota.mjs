export const emptyQuota = { available: false, plan: null, pools: [] };

function poolName(label, model) {
  if (/\bweekly\b/i.test(label)) return 'Weekly';
  const names = [
    [/gemini/i, 'Gemini'],
    [/claude/i, 'Claude'],
    [/\bgpt\b|\bopenai\b|\bo[1-9]\b/i, 'OpenAI'],
    [/\bdeepseek\b/i, 'DeepSeek'],
    [/\bqwen\b/i, 'Qwen'],
    [/\bgrok\b/i, 'Grok']
  ];
  return names.find(([pattern]) => pattern.test(label + ' ' + (model || '')))?.[1] || 'Other';
}

function parseWindow(bucket) {
  const fraction = bucket?.remainingFraction;
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) return undefined;
  const parsed = Date.parse(bucket.resetTime);
  return { fraction, resetTime: Number.isFinite(parsed) ? new Date(parsed).toISOString() : null };
}

function parseSummary(payload) {
  const groups = payload?.response?.groups;
  const windows = {};
  if (!Array.isArray(groups)) return windows;
  const names = new Map([
    ['gemini-weekly', 'geminiWeekly'],
    ['gemini-5h', 'gemini5h'],
    ['3p-weekly', 'claudeWeekly']
  ]);
  for (const group of groups) {
    if (!Array.isArray(group?.buckets)) continue;
    for (const bucket of group.buckets) {
      const name = names.get(bucket?.bucketId);
      if (!name) continue;
      const window = parseWindow(bucket);
      if (window && (!windows[name] || window.fraction < windows[name].fraction)) windows[name] = window;
    }
  }
  return windows;
}

export function parseQuota(payload, summary) {
  const user = payload?.userStatus;
  const models = user?.cascadeModelConfigData?.clientModelConfigs;
  const windows = parseSummary(summary);
  if (!Array.isArray(models) && !Object.keys(windows).length) return emptyQuota;

  const pools = new Map();
  for (const { label, model, quotaInfo } of (Array.isArray(models) ? models : [])
    .filter(row => typeof row?.label === 'string')) {
    const ratio = quotaInfo?.remainingFraction;
    // ProtoJSON omits scalar fields at their default value, including zero.
    const window = parseWindow({
      remainingFraction: ratio === undefined && quotaInfo?.resetTime ? 0 : ratio,
      resetTime: quotaInfo?.resetTime
    });
    if (!window) continue;
    const { fraction, resetTime } = window;
    const name = poolName(label, typeof model === 'string' ? model : null);
    const previous = pools.get(name);
    if (!previous || fraction < previous.fraction ||
        (fraction === previous.fraction && resetTime && (!previous.resetTime || resetTime < previous.resetTime))) {
      pools.set(name, { name, fraction, resetTime });
    }
  }
  const order = ['Weekly', 'Gemini', 'Claude', 'OpenAI', 'DeepSeek', 'Qwen', 'Grok', 'Other'];
  const plan = user?.planStatus?.planInfo?.planName;
  return {
    available: pools.size > 0 || Object.keys(windows).length > 0,
    plan: typeof plan === 'string' && plan ? plan : null,
    pools: order.filter(name => pools.has(name)).map(name => pools.get(name)),
    ...(Object.keys(windows).length ? { windows } : {})
  };
}

export function quotaSignals(previous, current) {
  const before = new Map(previous.pools.map(pool => [pool.name, pool.fraction]));
  return {
    low: current.pools.some(pool => pool.fraction < 0.25),
    reset: current.pools.some(pool => before.get(pool.name) < 0.25 && pool.fraction >= 0.9)
  };
}

export function countRunning(payload) {
  if (!Array.isArray(payload?.conversations)) return null;
  return payload.conversations.filter(row => row?.runState === 'RUN_STATE_RUNNING').length;
}
