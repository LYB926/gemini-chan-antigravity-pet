const api = window.pet;
const character = document.getElementById('character');
const frames = document.getElementById('frames');
const hearts = document.getElementById('hearts');
const bubble = document.getElementById('quote');
const line = bubble.querySelector('.quote-line');
const motion = matchMedia('(prefers-reduced-motion: reduce)');
const images = new Map();
let state;
let audio;
let press;
let frameTimer;
let chatterTimer;
let hideTimer;
let quoteAnimation;

function animate() {
  clearInterval(frameTimer);
  if (!state || document.hidden) return;
  const sequence = state.action.frames.map(url => images.get(url));
  frames.replaceChildren(...sequence);
  let index = 0;
  for (const [frameIndex, image] of sequence.entries()) image.classList.toggle('current', frameIndex === 0);
  if (motion.matches || sequence.length < 2) return;
  frameTimer = setInterval(() => {
    sequence[index].classList.remove('current');
    index = (index + 1) % sequence.length;
    sequence[index].classList.add('current');
  }, state.action.frameMs);
}

function scheduleChatter() {
  clearTimeout(chatterTimer);
  if (!state?.ambientChatter || !state.showBubble || document.hidden) return;
  chatterTimer = setTimeout(() => {
    api.ambientQuote();
    scheduleChatter();
  }, 18_000 + Math.random() * 8_000);
}

function showQuote(quote) {
  if (!state?.showBubble || !quote) return;
  line.textContent = quote;
  bubble.title = quote + '\nClick for another quote';
  bubble.hidden = false;
  bubble.classList.remove('popping');
  cancelAnimationFrame(quoteAnimation);
  quoteAnimation = requestAnimationFrame(() => {
    // Restart the shared comic animation even when a second click lands mid-pop.
    void bubble.offsetWidth;
    bubble.classList.add('popping');
  });
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => { bubble.hidden = true; }, 9000);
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
  if (previous?.action.id !== next.action.id) animate();
  if (previous && previous.patCount !== next.patCount) makeHearts();
  if (!state.showBubble) {
    clearTimeout(hideTimer);
    bubble.hidden = true;
  }
  if (previous?.ambientChatter !== next.ambientChatter || previous?.showBubble !== next.showBubble) scheduleChatter();
  bubble.dataset.bubbleStyle = state.action.bubbleStyle || 'speech';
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
  press = { id: event.pointerId, at: performance.now() };
  api.startDrag();
});

character.addEventListener('pointermove', event => {
  if (press?.id === event.pointerId) api.moveDrag();
});

character.addEventListener('pointerup', async event => {
  if (press?.id !== event.pointerId) return;
  const short = performance.now() - press.at < 500;
  press = null;
  if (short) prepareSound();
  const moved = await api.finishDrag();
  if (!moved && short) api.headpat();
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
document.addEventListener('visibilitychange', () => { animate(); scheduleChatter(); });
motion.addEventListener('change', animate);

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
  render(initial);
  showQuote(initial.quote);
}

void init();
