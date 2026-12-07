export const minPoseDwellMs = 2800;
export const workToIdleHoldMs = 2200;
export const workLeaseMs = 90_000;

const immediatePoses = new Set(['error', 'done', 'proud', 'spin', 'wave', 'reset_hype']);
const workPools = {
  thinking: ['thinking', 'brainstorm', 'notes', 'holo_panels'],
  coding: ['coding', 'holo_desk', 'holo_panels'],
  wrench: ['wrench', 'holo_panels', 'coding', 'sweat'],
  reading: ['reading', 'notes', 'searching'],
  searching: ['searching', 'notes', 'reading', 'holo_panels'],
  sweat: ['sweat'],
  holo_desk: ['holo_desk'],
  holo_panels: ['holo_panels']
};

export const isWorkPhase = id => Object.hasOwn(workPools, id);
const rotationPeriod = random => (random() < 0.65 ? 5000 : 10000);

export function leasedWork(hook, now) {
  const storedPhase = hook?.resumeState ?? hook?.state;
  const phase = storedPhase === 'running' ? 'wrench' : storedPhase;
  // Older state files may predate turn tracking.
  if (hook?.event !== 'Stop' && hook?.turnId !== null && isWorkPhase(phase) &&
      now - hook.updatedAt < workLeaseMs) return phase;
  return null;
}

export function createPoseScheduler(random = Math.random) {
  let pose = 'idle';
  let phase;
  let shownAt = -Infinity;
  let rotateAt;
  let idleAt;
  let pendingPose;

  function show(next, now) {
    if (pose !== next) shownAt = now;
    pose = next;
    return pose;
  }

  function enter(next, now) {
    pendingPose = undefined;
    phase = next;
    rotateAt = now + rotationPeriod(random);
    return show(next, now);
  }

  return (next, now, { work = isWorkPhase(next) ? next : null, immediate = false } = {}) => {
    if (immediate || (!work && immediatePoses.has(next))) {
      phase = pendingPose = idleAt = undefined;
      return show(next, now);
    }
    if (!work) {
      pendingPose = undefined;
      if (phase) {
        idleAt ??= now;
        if (now - idleAt < workToIdleHoldMs) return pose;
        phase = idleAt = undefined;
      }
      return show(next, now);
    }
    idleAt = undefined;
    if (!phase) return enter(work, now);
    pendingPose = work === phase ? undefined : work;
    if (pendingPose) return now - shownAt >= minPoseDwellMs ? enter(pendingPose, now) : pose;
    if (now >= rotateAt && now - shownAt >= minPoseDwellMs) {
      const choices = workPools[phase].filter(id => id !== pose);
      const nextPose = choices.length ? choices[Math.floor(random() * choices.length)] : pose;
      rotateAt = now + rotationPeriod(random);
      return show(nextPose, now);
    }
    return pose;
  };
}
