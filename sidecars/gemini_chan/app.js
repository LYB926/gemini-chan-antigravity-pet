import { createQuotePicker } from './quotes.mjs';

const $ = id => document.getElementById(id);
const actions = new Map();
const actionButtons = new Map();
const imageCache = new Map();
const placeholder = $('sprite').querySelector('.placeholder').cloneNode(true);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let data;
let shown;
let requestedAction;
let pickQuote;
let quoteTimer;
let animation;
let revision = 0;
let pending = 0;
let mutations = Promise.resolve();
let audio;
let hookSeen;
let lastQuota;

async function request(path, body) {
  const fetcher = window.sidecar?.fetch?.bind(window.sidecar) || window.fetch.bind(window);
  return fetcher(path, body === undefined ? {} : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function json(path, body) {
  const response = await request(path, body);
  if (!response.ok) throw new Error('Request failed');
  return response.json();
}

function spriteUrl(file) {
  if (!imageCache.has(file)) {
    imageCache.set(file, request('/assets/states/' + encodeURIComponent(file))
      .then(response => response.ok ? response.blob() : null)
      .then(blob => blob && URL.createObjectURL(blob))
      .catch(() => null));
  }
  return imageCache.get(file);
}

async function loadFrame(file) {
  const url = await spriteUrl(file);
  if (!url) return null;
  const img = new Image();
  img.alt = '';
  img.src = url;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

async function animate(action) {
  if (requestedAction === action.id) return;
  requestedAction = action.id;
  const ownRevision = ++revision;
  const frames = await Promise.all(action.frames.map(async file => {
    const frame = await loadFrame(file);
    return frame || (file === 'idle_01.png' ? null : loadFrame('idle_01.png'));
  }));
  if (ownRevision !== revision) return;

  clearInterval(animation);
  const sprite = $('sprite');
  const layers = frames.map(frame => frame || placeholder.cloneNode(true));
  sprite.replaceChildren(...layers);
  let frameIndex = 0;
  function showFrame() {
    for (const [index, layer] of layers.entries()) layer.classList.toggle('current', index === frameIndex);
  }
  showFrame();
  animation = setInterval(() => {
    frameIndex = motion.matches || document.hidden ? 0 : (frameIndex + 1) % layers.length;
    showFrame();
  }, action.frameMs || 450);
}

function scheduleQuote() {
  clearTimeout(quoteTimer);
  if (shown && data?.settings.showBubble && !document.hidden) {
    quoteTimer = setTimeout(nextQuote, 18_000 + Math.random() * 8_000);
  }
}

function nextQuote() {
  const quote = pickQuote?.(shown, data?.settings.ambientChatter);
  if (!quote) return;
  const bubble = $('quote');
  $('quote-line').textContent = quote;
  bubble.classList.remove('popping');
  if (!bubble.hidden && !document.hidden && !motion.matches) {
    // Commit the animation reset so rapid clicks and consecutive hooks replay it.
    void bubble.offsetWidth;
    bubble.classList.add('popping');
  }
  scheduleQuote();
}

document.addEventListener('visibilitychange', scheduleQuote);

function setText(id, value) {
  const element = $(id);
  if (element.textContent !== value) element.textContent = value;
}

function updateQuota(quota) {
  const serialized = JSON.stringify(quota);
  if (serialized === lastQuota) return;
  lastQuota = serialized;
  const plan = $('plan');
  plan.hidden = !quota.plan;
  plan.textContent = quota.plan || '';
  $('quota-message').hidden = quota.available;
  setText('quota-message', 'Quota unavailable');

  const rows = quota.pools.map(pool => {
    const row = document.createElement('div');
    row.className = 'pool';
    row.innerHTML = '<div class="pool-top"><span></span><span class="pool-value"></span></div>' +
      '<div class="track" aria-hidden="true"><span class="fill"></span></div><p class="reset"></p>';
    row.querySelector('.pool-top span').textContent = pool.name;
    row.querySelector('.pool-value').textContent = pool.percentage;
    row.querySelector('.reset').textContent = pool.countdown;
    const fill = row.querySelector('.fill');
    fill.style.width = pool.fraction * 100 + '%';
    if (pool.fraction < 0.2) fill.classList.add('low');
    else if (pool.fraction <= 0.5) fill.classList.add('medium');
    return row;
  });
  $('pools').replaceChildren(...rows);
}

function render(snapshot) {
  const previous = data;
  data = snapshot;
  const { state, settings, hook, activeCount, pinned, petCount, quota } = snapshot;
  const action = actions.get(state) || actions.get('idle');
  const hookId = hook?.eventId ?? hook?.updatedAt;
  const newHook = hookId != null && hookId !== hookSeen;
  const changed = shown !== action?.id;
  hookSeen = hookId;
  $('quote').hidden = !settings.showBubble;
  if (action && changed) {
    shown = action.id;
    $('quote').dataset.bubbleStyle = action.bubbleStyle || 'speech';
    void animate(action);
  }
  if (changed || newHook || petCount !== previous?.petCount) nextQuote();
  else if (settings.showBubble !== previous?.settings.showBubble) scheduleQuote();

  const showTool = settings.autoMode && hook?.tool &&
    (state === 'error' || (hook.relevant && action?.group === 'work' && state !== 'done'));
  setText('mode', settings.autoMode ? 'Auto' : 'Manual');
  setText('activity', (action?.label || 'Idle') + (showTool ? ' · ' + hook.tool : ''));
  $('active').hidden = !activeCount;
  setText('active', activeCount ? activeCount + ' active' : '');
  $('pet-count').hidden = petCount === 0;
  setText('pet-count', '♡ ' + petCount);
  $('pet').setAttribute('aria-label', 'Pet Gemini-chan' + (petCount ? ' (' + petCount + ' pets)' : ''));

  $('quota-card').hidden = !settings.showQuota;
  $('auto').setAttribute('aria-pressed', settings.autoMode);
  setText('auto-check', settings.autoMode ? '✓' : '↺');
  $('pinned').hidden = settings.autoMode;
  setText('pinned', 'Pinned: ' + (actions.get(pinned)?.label || 'Idle'));
  for (const [id, button] of actionButtons) {
    button.setAttribute('aria-pressed', !settings.autoMode && id === pinned);
  }
  setToggle('sound', settings.sfxEnabled, settings.sfxEnabled ? 'Sound On' : 'Sound Off');
  setToggle('toggle-quota', settings.showQuota, settings.showQuota ? 'Hide Quota Card' : 'Show Quota Card');
  setToggle('toggle-bubble', settings.showBubble, settings.showBubble ? 'Hide Bubble' : 'Show Bubble');
  $('ambient-chatter').setAttribute('aria-pressed', settings.ambientChatter);
  updateQuota(quota);
}

function setToggle(id, value, text) {
  $(id).setAttribute('aria-pressed', value);
  setText(id, text);
}

function showNotice(text) {
  setText('notice', text);
  $('notice').hidden = !text;
}

async function poll() {
  const before = revisionOfData;
  try {
    const snapshot = await json('/api/state');
    if (!pending && before === revisionOfData) {
      render(snapshot);
      if (connectionFailed) showNotice('');
      connectionFailed = false;
    }
  } catch {
    if (!pending) {
      connectionFailed = true;
      showNotice('Reconnecting to Gemini-chan…');
    }
  } finally {
    setTimeout(poll, document.hidden ? 4000 : 850);
  }
}

let revisionOfData = 0;
let connectionFailed = false;

function update(path, body, failure = 'Gemini-chan could not save the change.') {
  pending++;
  revisionOfData++;
  mutations = mutations.then(async () => {
    try {
      render(await json(path, typeof body === 'function' ? body() : body));
      showNotice('');
    } catch {
      showNotice(failure);
    } finally {
      pending--;
    }
  });
  return mutations;
}

function chime() {
  if (!data?.settings.sfxEnabled || !window.AudioContext) return;
  try {
    audio ??= new AudioContext();
    void audio.resume().catch(() => {});
    const now = audio.currentTime;
    for (const [index, pitch] of [659, 880].entries()) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const start = now + index * 0.075;
      oscillator.frequency.value = pitch;
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.045, start + 0.023);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start);
      oscillator.stop(start + 0.15);
    }
  } catch {
    // Audio availability does not affect the pet interaction.
  }
}

function pet() {
  for (const [index, drift] of [-42, -3, 31].entries()) {
    const heart = document.createElement('span');
    heart.className = 'heart';
    heart.textContent = '♥';
    heart.style.setProperty('--drift', drift + 'px');
    heart.style.animationDelay = index * 55 + 'ms';
    $('hearts').append(heart);
    setTimeout(() => heart.remove(), 1000);
  }
  chime();
  void update('/api/action', { action: 'pet' });
}

function closeActions() {
  if ($('actions').matches(':popover-open')) $('actions').hidePopover();
}

function positionActions(x, y, context) {
  const menu = $('actions');
  menu.style.left = Math.min(Math.max(8, x), Math.max(8, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.min(Math.max(8, y), Math.max(8, innerHeight - menu.offsetHeight - 8)) + 'px';
  if (context) $('auto').focus();
}

$('actions').addEventListener('toggle', event => {
  if (event.newState !== 'open') return;
  if (data) void update('/api/activity', {});
  if (contextMenu) return;
  const { right, bottom } = $('actions-button').getBoundingClientRect();
  positionActions(right - $('actions').offsetWidth, bottom + 5, false);
});

let contextMenu = false;
function openContextMenu(x, y) {
  contextMenu = true;
  if (!$('actions').matches(':popover-open')) $('actions').showPopover();
  positionActions(x, y, true);
}
$('actions-button').addEventListener('click', () => { contextMenu = false; });
$('pet').addEventListener('contextmenu', event => {
  event.preventDefault();
  const rect = $('pet').getBoundingClientRect();
  openContextMenu(event.clientX || rect.left + rect.width / 2, event.clientY || rect.top + rect.height / 2);
});
$('pet').addEventListener('keydown', event => {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
  event.preventDefault();
  const rect = $('pet').getBoundingClientRect();
  openContextMenu(rect.left + rect.width / 2, rect.top + rect.height / 2);
});
$('pet').addEventListener('click', pet);

function selectAction(action) {
  closeActions();
  void update('/api/action', { action });
}

async function refreshQuota() {
  closeActions();
  const button = $('refresh');
  if (button.disabled) return;
  button.disabled = true;
  try {
    await update('/api/quota/refresh', {}, 'Quota refresh could not reach Gemini-chan.');
  } finally {
    button.disabled = false;
  }
}

$('auto').addEventListener('click', () => selectAction('auto'));
function advanceQuote() {
  if (!data) return;
  if (!data.settings.showBubble) {
    void update('/api/settings', { showBubble: true }).then(nextQuote);
  } else {
    nextQuote();
    void update('/api/activity', {});
  }
}

$('quote').addEventListener('click', advanceQuote);
$('next-quote').addEventListener('click', () => {
  closeActions();
  advanceQuote();
});
$('refresh').addEventListener('click', refreshQuota);
$('menu-refresh').addEventListener('click', refreshQuota);
for (const [id, key] of [
  ['sound', 'sfxEnabled'], ['toggle-quota', 'showQuota'], ['toggle-bubble', 'showBubble'],
  ['ambient-chatter', 'ambientChatter']
]) {
  $(id).addEventListener('click', () => {
    closeActions();
    if (data) void update('/api/settings', () => ({ [key]: !data.settings[key] }));
  });
}

async function start() {
  try {
    const { actions: catalog, ambient } = await json('/api/actions');
    pickQuote = createQuotePicker({
      states: Object.fromEntries(catalog.map(action => [action.id, action.quotes])),
      ambient
    });
    for (const action of catalog) {
      actions.set(action.id, action);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'menu-button';
      button.setAttribute('aria-pressed', 'false');
      const icon = document.createElement('span');
      icon.setAttribute('aria-hidden', 'true');
      icon.className = 'menu-icon';
      icon.textContent = action.icon;
      button.append(icon, action.label);
      button.addEventListener('click', () => selectAction(action.id));
      $(action.group).append(button);
      actionButtons.set(action.id, button);
    }
    if (actions.has('idle')) void animate(actions.get('idle'));
    void poll();
    for (const action of actions.values()) {
      for (const frame of action.frames) void spriteUrl(frame);
    }
  } catch {
    showNotice('Gemini-chan could not load its actions. Reopen the panel to try again.');
  }
}

void start();
