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

export function parseQuota(payload) {
  const user = payload?.userStatus;
  const models = user?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(models)) return emptyQuota;

  const pools = new Map();
  for (const { label, model, quotaInfo } of models.filter(row => typeof row?.label === 'string')) {
    const ratio = quotaInfo?.remainingFraction;
    // ProtoJSON omits scalar fields at their default value, including zero.
    const fraction = ratio === undefined && quotaInfo?.resetTime ? 0 : ratio;
    if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) continue;
    const parsed = Date.parse(quotaInfo?.resetTime);
    const resetTime = Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    const name = poolName(label, typeof model === 'string' ? model : null);
    const previous = pools.get(name);
    if (!previous || fraction < previous.fraction ||
        (fraction === previous.fraction && resetTime && (!previous.resetTime || resetTime < previous.resetTime))) {
      pools.set(name, { name, fraction, resetTime });
    }
  }
  const order = ['Weekly', 'Gemini', 'Claude', 'OpenAI', 'DeepSeek', 'Qwen', 'Grok', 'Other'];
  const plan = user.planStatus?.planInfo?.planName;
  return {
    available: pools.size > 0,
    plan: typeof plan === 'string' && plan ? plan : null,
    pools: order.filter(name => pools.has(name)).map(name => pools.get(name))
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
