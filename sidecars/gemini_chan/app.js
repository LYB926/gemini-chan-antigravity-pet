'use strict';

const $ = id => document.getElementById(id);
const actions = new Map();
const actionButtons = new Map();
const imageCache = new Map();
const placeholder = $('sprite').querySelector('.placeholder').cloneNode(true);
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let data;
let shown = 'idle';
let requestedAction;
let quoteIndex = -1;
let animation;
let revision = 0;
let pending = 0;
let mutations = Promise.resolve();
let audio;
let welcomeSeen;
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

function nextQuote(reset = false) {
  const quotes = actions.get(shown)?.quotes;
  if (!quotes?.length) return;
  quoteIndex = reset ? 0 : (quoteIndex + 1) % quotes.length;
  $('quote').textContent = quotes[quoteIndex];
}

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
  data = snapshot;
  const { state, settings, hook, activeCount, pinned, petCount, quota } = snapshot;
  const action = actions.get(state) || actions.get('idle');
  if (action && (shown !== action.id || quoteIndex < 0)) {
    shown = action.id;
    nextQuote(true);
    void animate(action);
  }
  if (hook?.welcome && hook.updatedAt !== welcomeSeen) {
    welcomeSeen = hook.updatedAt;
    if (shown === 'idle') {
      quoteIndex = 1;
      setText('quote', actions.get('idle').quotes[quoteIndex]);
    }
  }

  const showTool = settings.autoMode && hook?.tool &&
    (state === 'error' || (hook.relevant && ['coding', 'reading', 'running'].includes(state)));
  setText('mode', settings.autoMode ? 'Auto' : 'Manual');
  setText('activity', (action?.label || 'Idle') + (showTool ? ' · ' + hook.tool : ''));
  $('active').hidden = !activeCount;
  setText('active', activeCount ? activeCount + ' active' : '');
  $('pet-count').hidden = petCount === 0;
  setText('pet-count', '♡ ' + petCount);
  $('pet').setAttribute('aria-label', 'Pet Gemini-chan' + (petCount ? ' (' + petCount + ' pets)' : ''));

  $('quote').hidden = !settings.showBubble;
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
  if (event.newState !== 'open' || contextMenu) return;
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
$('quote').addEventListener('click', () => nextQuote());
$('next-quote').addEventListener('click', () => {
  closeActions();
  nextQuote();
  if (data && !data.settings.showBubble) void update('/api/settings', { showBubble: true });
});
$('refresh').addEventListener('click', refreshQuota);
$('menu-refresh').addEventListener('click', refreshQuota);
for (const [id, key] of [['sound', 'sfxEnabled'], ['toggle-quota', 'showQuota'], ['toggle-bubble', 'showBubble']]) {
  $(id).addEventListener('click', () => {
    closeActions();
    if (data) void update('/api/settings', () => ({ [key]: !data.settings[key] }));
  });
}

async function start() {
  try {
    for (const action of await json('/actions.json')) {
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
