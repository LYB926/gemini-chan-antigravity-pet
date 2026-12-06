const napAfterMs = 5 * 60_000;

export function createIdleCycle(actions, random = Math.random) {
  const vibes = actions.filter(action => action.idleAmbient).map(action => action.id);
  const quietPeriod = () => 45_000 + random() * 30_000;
  let lastActivity;
  let nextVibe;
  let vibeUntil = 0;
  let vibe;

  return function idleState(now, activityAt, ambientChatter, lowQuota) {
    if (now - activityAt >= napAfterMs) return 'sleeping';
    if (lowQuota) return 'low_quota';
    if (!ambientChatter || !vibes.length) return 'idle';

    if (lastActivity !== activityAt) {
      lastActivity = activityAt;
      nextVibe = activityAt + quietPeriod();
      vibeUntil = 0;
    }
    if (now >= nextVibe) {
      vibe = vibes[Math.floor(random() * vibes.length)];
      vibeUntil = now + 8_000 + random() * 4_000;
      nextVibe = vibeUntil + quietPeriod();
    }
    return now < vibeUntil ? vibe : 'idle';
  };
}
