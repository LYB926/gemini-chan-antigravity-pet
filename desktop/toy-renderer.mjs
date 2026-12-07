export const featherReach = 220;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// The grip follows the cursor quickly. The feather has its own mass and trails behind.
export function createWandPhysics() {
  const handlePos = { x: 0, y: 0 };
  const plumePos = { x: 0, y: 0 };
  let vx = 0;
  let vy = 0;
  let initialized = false;

  return function step(target, direction, seconds) {
    const offsetX = direction * 14;
    const offsetY = 50;
    if (!initialized || !seconds) {
      Object.assign(handlePos, target);
      plumePos.x = target.x + offsetX;
      plumePos.y = target.y + offsetY;
      vx = vy = 0;
      initialized = true;
    } else {
      const follow = 1 - Math.exp(-seconds * 25);
      handlePos.x += (target.x - handlePos.x) * follow;
      handlePos.y += (target.y - handlePos.y) * follow;
      for (let remaining = Math.min(seconds, 0.05); remaining > 0;) {
        const dt = Math.min(remaining, 1 / 120);
        vx += (120 * (handlePos.x + offsetX - plumePos.x) - 14 * vx) * dt;
        vy += (120 * (handlePos.y + offsetY - plumePos.y) - 14 * vy) * dt;
        plumePos.x += vx * dt;
        plumePos.y += vy * dt;
        remaining -= dt;
      }
    }
    const controlX = (handlePos.x + plumePos.x) / 2 + clamp(vx * 0.08, -32, 32);
    const controlY = (handlePos.y + plumePos.y) / 2 + 11 + clamp(vy * 0.045, -14, 14);
    return {
      handlePos, plumePos,
      string: `M${handlePos.x} ${handlePos.y}Q${controlX} ${controlY} ${plumePos.x} ${plumePos.y}`,
      tilt: clamp((plumePos.x - handlePos.x - offsetX) * -0.8, -36, 36)
    };
  };
}

export function featherGesture(dx, dy, speed) {
  const distance = Math.hypot(dx, dy);
  return {
    inReach: distance <= featherReach,
    pounce: distance <= featherReach && (distance < 95 || speed >= 780),
    tilt: distance >= 95 && distance <= 165 ? clamp(dx / 13, -10, 10) : 0
  };
}

export function createToyRenderer(button, character, motion, approach) {
  const handle = button.querySelector('#wand-handle');
  const plume = button.querySelector('#wand-plume');
  const string = button.querySelector('#wand-string');
  const stepWand = createWandPhysics();
  let kind;
  let pointer;
  let origin;
  let yarnX = 0;
  let yarnY = 0;
  let rollAt = -Infinity;
  let wasNear = false;

  function reportApproach(near) {
    if (near && !wasNear) approach();
    wasNear = near;
  }

  function draw(now, seconds = 0) {
    if (!kind || !origin) return 0;
    const centerX = origin.left + origin.width / 2;
    const centerY = origin.top + origin.height / 2;
    const direction = centerX > innerWidth / 2 ? -1 : 1;
    const t = motion.matches ? 0 : now / 1000;
    if (kind === 'feather') {
      const gesture = pointer && featherGesture(pointer.x - centerX, pointer.y - centerY,
        now - pointer.flickAt < 100 ? 780 : 0);
      const target = gesture?.inReach ? pointer : {
        x: centerX + direction * (118 + 14 * Math.cos(t * 2)),
        y: centerY - 47 + 13 * Math.sin(t * 3)
      };
      const { handlePos, plumePos, string: curve, tilt } = stepWand({
        x: clamp(target.x, 17, innerWidth - 40),
        y: clamp(target.y, 17, innerHeight - 90)
      }, direction, seconds);
      handle.setAttribute('transform', `translate(${handlePos.x} ${handlePos.y}) scale(${direction} 1)`);
      plume.setAttribute('transform', `translate(${plumePos.x} ${plumePos.y}) rotate(${tilt})`);
      string.setAttribute('d', curve);
      reportApproach(Boolean(gesture?.pounce));
      return gesture?.tilt ?? 0;
    }

    const nudge = 56 * Math.exp(-(now - rollAt) / 600);
    const targetX = centerX + direction * (111 + 29 * Math.cos(t * 2) - nudge) - 21;
    const targetY = origin.bottom - (60 + 33 * Math.abs(Math.sin(t * 3.2)));
    const smoothing = seconds ? 1 - Math.exp(-seconds * 11) : 1;
    yarnX += (clamp(targetX, 0, innerWidth - 42) - yarnX) * smoothing;
    yarnY += (clamp(targetY, 0, innerHeight - 42) - yarnY) * smoothing;
    button.style.transform = `translate(${yarnX}px, ${yarnY}px) rotate(${direction * (yarnX - centerX) * 4}deg)`;
    reportApproach(Math.abs(yarnX + 21 - centerX) < 125);
    return 0;
  }

  button.addEventListener('click', () => {
    if (kind !== 'yarn') return;
    rollAt = performance.now();
    approach(true);
  });
  return {
    draw,
    movePointer({ x, y }) {
      if (kind !== 'feather' || document.hidden) return;
      const at = performance.now();
      const elapsed = pointer ? at - pointer.at : Infinity;
      const speed = pointer && elapsed <= 80
        ? Math.hypot(x - pointer.x, y - pointer.y) / Math.max(8, elapsed) * 1000 : 0;
      pointer = { x, y, at, flickAt: speed >= 780 ? at : (pointer?.flickAt ?? -Infinity) };
      if (motion.matches) draw(at);
    },
    render(next) {
      origin = character.getBoundingClientRect();
      if (kind === next) return;
      kind = next;
      pointer = null;
      rollAt = -Infinity;
      wasNear = false;
      button.hidden = !kind;
      if (!kind) return;
      button.style.removeProperty('transform');
      button.dataset.kind = kind;
      button.tabIndex = kind === 'yarn' ? 0 : -1;
      draw(performance.now());
    }
  };
}
