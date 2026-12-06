import { measureVisibleHitRegions } from './hit-test.mjs';
import { formatPercent } from '../sidecars/gemini_chan/quota-format.mjs';

const api = window.pet;
const character = document.getElementById('character');
const frames = document.getElementById('frames');
const hearts = document.getElementById('hearts');
const bubble = document.getElementById('quote');
const line = bubble.querySelector('.quote-line');
const quotaRing = document.getElementById('quota-ring');
const quotaProgress = quotaRing.querySelector('.quota-progress');
const quotaValue = quotaRing.querySelector('.quota-value');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const images = new Map();
let state;
let audio;
let press;
let chatterTimer;
let hideTimer;
let quoteAnimation;
let animation;
let drawFrame;
let frameCount;
let frameMs;
let frameStart;
let currentFrame;
let lastTick;
let breathPhase = 0;
let stretch = 0;
let stretchVelocity = 0;
let tilt = 0;
let tiltVelocity = 0;
let lastRegions;
let ringAnchor;
let ringTranslation = '';

const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

function measureHitRegions() {
  const regions = measureVisibleHitRegions([character, bubble, quotaRing]);
  const key = JSON.stringify(regions);
  if (key !== lastRegions) {
    lastRegions = key;
    api.setHitRegions(regions);
  }
}

function renderQuotaRing(fraction) {
  quotaRing.hidden = !Number.isFinite(fraction);
  if (quotaRing.hidden) return;
  locateQuotaRing();
  if (motion.matches) moveQuotaRing(0, 1);
  const percent = formatPercent(fraction);
  quotaValue.textContent = percent;
  quotaProgress.toggleAttribute('hidden', fraction === 0);
  quotaProgress.setAttribute('stroke-dasharray', `${fraction * 100} 100`);
  quotaRing.toggleAttribute('data-low', fraction < 0.25);
  quotaRing.setAttribute('aria-label', `Show model quotas, ${percent} remaining`);
}

function locateQuotaRing() {
  if (quotaRing.hidden) return;
  ringAnchor = {
    x: quotaRing.offsetLeft + quotaRing.offsetWidth / 2 - character.offsetLeft - character.offsetWidth / 2,
    y: quotaRing.offsetTop + quotaRing.offsetHeight / 2 - character.offsetTop - character.offsetHeight
  };
}

function moveQuotaRing(degrees, scaleY) {
  if (!ringAnchor || quotaRing.hidden) return;
  // Follow the sprite's anchor during drag and bounce while keeping the ring upright.
  const { x, y } = ringAnchor;
  const angle = degrees * Math.PI / 180;
  const scaledX = x / scaleY;
  const scaledY = y * scaleY;
  const dx = Math.round(scaledX * Math.cos(angle) - scaledY * Math.sin(angle) - x);
  const dy = Math.round(scaledX * Math.sin(angle) + scaledY * Math.cos(angle) - y);
  const translation = `${dx}px ${dy}px`;
  if (translation === ringTranslation) return;
  ringTranslation = translation;
  quotaRing.style.translate = translation;
  measureHitRegions();
}

function loadFrames({ frames: urls, frameMs: duration, spriteSheet }) {
  frameStart = undefined;
  currentFrame = 0;
  if (spriteSheet) {
    const { file, frameWidth, frameHeight, frames: count, columns, fps } = spriteSheet;
    const rows = Math.ceil(count / columns);
    const atlas = document.createElement('span');
    atlas.className = 'atlas';
    atlas.style.width = Math.min(1, frameWidth / frameHeight) * 100 + '%';
    atlas.style.height = Math.min(1, frameHeight / frameWidth) * 100 + '%';
    atlas.style.backgroundImage = `url("${file}")`;
    atlas.style.backgroundSize = `${columns * 100}% ${rows * 100}%`;
    drawFrame = index => {
      const x = columns > 1 ? (index % columns) / (columns - 1) * 100 : 0;
      const y = rows > 1 ? Math.floor(index / columns) / (rows - 1) * 100 : 0;
      atlas.style.backgroundPosition = `${x}% ${y}%`;
    };
    frameCount = count;
    frameMs = 1000 / fps;
    frames.replaceChildren(atlas);
  } else {
    const sequence = urls.map(url => images.get(url));
    for (const image of sequence) image.classList.remove('current');
    drawFrame = index => {
      sequence[currentFrame].classList.remove('current');
      sequence[index].classList.add('current');
    };
    frameCount = sequence.length;
    frameMs = duration;
    frames.replaceChildren(...sequence);
  }
  drawFrame(0);
}

function kick(impulse) {
  if (!motion.matches && !document.hidden) stretchVelocity = clamp(stretchVelocity + impulse, 3);
}

function tick(now) {
  animation = requestAnimationFrame(tick);
  frameStart ??= now;
  const nextFrame = Math.floor((now - frameStart) / frameMs) % frameCount;
  if (nextFrame !== currentFrame) {
    drawFrame(nextFrame);
    currentFrame = nextFrame;
  }

  let dt = Math.min((now - (lastTick ?? now)) / 1000, 0.05);
  lastTick = now;
  breathPhase = (breathPhase + dt * 2 * Math.PI / (state.action.id === 'sleeping' ? 4.6 : 3)) % (2 * Math.PI);
  const targetTilt = press ? press.tilt * Math.exp(-Math.max(0, now - press.lastMove - 45) / 80) : 0;

  // Integrate in small steps so the springs stay stable even when a frame is late.
  while (dt > 0) {
    const step = Math.min(dt, 1 / 120);
    stretchVelocity += (-290 * stretch - 18 * stretchVelocity) * step;
    stretch += stretchVelocity * step;
    tiltVelocity += (210 * (targetTilt - tilt) - 21 * tiltVelocity) * step;
    tilt += tiltVelocity * step;
    dt -= step;
  }
  const scaleY = 1 + 0.013 * Math.sin(breathPhase) + stretch;
  const degrees = clamp(tilt, 10);
  frames.style.transform = `rotate(${degrees}deg) scale(${1 / scaleY}, ${scaleY})`;
  moveQuotaRing(degrees, scaleY);
}

function syncAnimation() {
  cancelAnimationFrame(animation);
  lastTick = frameStart = undefined;
  if (state && !document.hidden && !motion.matches) {
    animation = requestAnimationFrame(tick);
  } else {
    stretch = stretchVelocity = tilt = tiltVelocity = breathPhase = 0;
    frames.style.removeProperty('transform');
    moveQuotaRing(0, 1);
    if (motion.matches && drawFrame) {
      drawFrame(0);
      currentFrame = 0;
    }
  }
}

function scheduleChatter() {
  clearTimeout(chatterTimer);
  if (!state?.ambientChatter || !state.showBubble || document.hidden) return;
  chatterTimer = setTimeout(() => {
    api.ambientQuote();
    scheduleChatter();
  }, 18_000 + Math.random() * 8_000);
}

function showQuote(quote, requested = false) {
  if ((!state?.showBubble && !requested) || !quote) return;
  if (requested) {
    const cells = quote.flatMap(row => row.map(value => {
      const cell = document.createElement('span');
      cell.textContent = value;
      return cell;
    }));
    if (cells.length) line.replaceChildren(...cells);
    else line.textContent = 'Quota unavailable';
    bubble.removeAttribute('title');
  } else {
    line.textContent = quote;
    bubble.title = quote + '\nClick for another quote';
  }
  bubble.toggleAttribute('data-quota-report', requested);
  bubble.dataset.bubbleStyle = requested ? 'speech' : state?.action.bubbleStyle || 'speech';
  bubble.hidden = false;
  bubble.classList.remove('popping');
  measureHitRegions();
  cancelAnimationFrame(quoteAnimation);
  quoteAnimation = requestAnimationFrame(() => {
    // Restart the entrance animation even when a second click lands mid-animation.
    void bubble.offsetWidth;
    bubble.classList.add('popping');
  });
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    bubble.hidden = true;
    measureHitRegions();
  }, 9000);
  scheduleChatter();
}

function makeHearts() {
  for (const [index, drift] of [-42, -3, 31].entries()) {
    const heart = document.createElement('span');
    heart.className = 'heart';
    heart.textContent = '♥';
    heart.style.setProperty('--drift', drift + 'px');
    heart.style.animationDelay = index * 55 + 'ms';
    hearts.append(heart);
    setTimeout(() => heart.remove(), 1000);
  }
}

function render(next) {
  const previous = state;
  state = next;
  const actionChanged = previous?.action.id !== next.action.id;
  const patted = previous && previous.patCount !== next.patCount;
  if (actionChanged) loadFrames(next.action);
  if (!previous) syncAnimation();
  if (patted) {
    makeHearts();
    kick(-2.7);
  } else if (previous && actionChanged) kick(-1.5);
  if (previous?.showBubble && !state.showBubble) {
    clearTimeout(hideTimer);
    bubble.hidden = true;
  }
  if (previous?.ambientChatter !== next.ambientChatter || previous?.showBubble !== next.showBubble) scheduleChatter();
  if (!bubble.hasAttribute('data-quota-report')) bubble.dataset.bubbleStyle = state.action.bubbleStyle || 'speech';
  renderQuotaRing(next.quotaFraction);
  measureHitRegions();
}

function prepareSound() {
  if (!state?.sfxEnabled) return;
  try {
    audio ??= new AudioContext();
    void audio.resume().catch(() => {});
  } catch {
    // Sound is optional.
  }
}

function chime() {
  if (!audio || audio.state !== 'running') return;
  for (const [index, pitch] of [659, 880].entries()) {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + index * 0.075;
    tone.frequency.value = pitch;
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(0.045, start + 0.023);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
    tone.connect(gain).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.15);
  }
}

character.addEventListener('pointerdown', event => {
  if (event.button !== 0 || press) return;
  character.setPointerCapture(event.pointerId);
  press = { id: event.pointerId, at: performance.now(), x: event.screenX, lastMove: event.timeStamp, tilt: 0 };
  api.startDrag();
});

character.addEventListener('pointermove', event => {
  if (press?.id !== event.pointerId) return;
  const dx = event.screenX - press.x;
  const elapsed = Math.max(8, event.timeStamp - press.lastMove);
  press.tilt = clamp(dx / elapsed * 8, 10);
  press.x = event.screenX;
  press.lastMove = event.timeStamp;
  api.moveDrag();
});

character.addEventListener('pointerup', async event => {
  if (press?.id !== event.pointerId) return;
  const short = performance.now() - press.at < 500;
  press = null;
  if (short) prepareSound();
  const moved = await api.finishDrag();
  if (moved) kick(-2.1);
  else if (short) api.headpat();
});

for (const event of ['pointercancel', 'lostpointercapture']) {
  character.addEventListener(event, ({ pointerId }) => {
    if (press?.id !== pointerId) return;
    press = null;
    api.cancelDrag();
  });
}

character.addEventListener('click', event => {
  if (event.detail !== 0) return;
  prepareSound();
  api.headpat();
});
document.addEventListener('contextmenu', event => {
  event.preventDefault();
  api.menu();
});
bubble.addEventListener('click', () => api.nextQuote());
quotaRing.addEventListener('click', () => api.reportQuota());
quotaRing.addEventListener('transitionend', measureHitRegions);
bubble.addEventListener('animationend', measureHitRegions);
window.addEventListener('resize', () => { locateQuotaRing(); measureHitRegions(); });
document.addEventListener('visibilitychange', () => { syncAnimation(); scheduleChatter(); measureHitRegions(); });
motion.addEventListener('change', syncAnimation);
const resizeObserver = new ResizeObserver(measureHitRegions);
resizeObserver.observe(character);
resizeObserver.observe(bubble);
resizeObserver.observe(quotaRing);

async function init() {
  const initial = await api.init();
  character.setAttribute('aria-label', 'Pet ' + initial.name);
  for (const action of initial.actions) {
    for (const url of action.frames) {
      if (images.has(url)) continue;
      const image = new Image();
      image.alt = '';
      image.draggable = false;
      image.src = url;
      images.set(url, image);
    }
  }
  api.onUpdate(render);
  api.onQuote(showQuote);
  api.onChime(chime);
  api.onMeasure(measureHitRegions);
  render(initial);
  showQuote(initial.quote);
}

void init();
