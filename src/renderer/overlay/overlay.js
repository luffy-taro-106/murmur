'use strict';
// The floating bar: shows state, captures audio and streams it to the app.

const pill = document.getElementById('pill');
const barsEl = pill.querySelector('.bars');
const timerEl = pill.querySelector('.timer');
const messageEl = pill.querySelector('.message');
const keyEl = document.getElementById('key');

const BAR_COUNT = 20;
const bars = Array.from({ length: BAR_COUNT }, () => barsEl.appendChild(document.createElement('i')));
const levels = new Array(BAR_COUNT).fill(0);

const liveEl = document.getElementById('live');
let state = { phase: 'idle' };
let live = '';
let job = null;            // current recording { id, ... }
let hovering = false;
let timerHandle = null;
let lastLevelAt = 0;

// ------------------------------------------------------------- render ---
function render() {
  const s = state;
  const cls = ['source-' + (s.source || 'mic')];
  const phase = s.phase === 'source' ? 'source-flash' : s.phase;
  cls.push(phase);
  if (s.mode === 'handsfree') cls.push('handsfree');
  if (menuOpen) cls.push('menu-open');
  if (phase === 'idle') {
    if (hovering || menuOpen) cls.push('hover');
    if (!s.showIdle && !hovering) cls.push('hidden');
  }
  pill.className = cls.join(' ');
  keyEl.textContent = s.keyLabel || 'your key';

  const messages = {
    transcribing: 'Transcribing',
    done: s.message,
    empty: s.message || 'No speech heard',
    cancelled: s.message || 'Cancelled',
    error: s.message,
    'source-flash': s.message
  };
  messageEl.textContent = messages[phase] || '';
  pill.title = phase === 'error' ? 'Open Murmur' : '';
  sourceBtn.title = `Listening to: ${s.sourceName || 'Microphone'}${s.source !== 'system' ? ` (${s.micLabel || 'default microphone'})` : ''}. Click to change.`;
  if (menuOpen) renderMenu();

  clearInterval(timerHandle);
  if (phase === 'recording' && s.mode === 'handsfree') {
    const tick = () => {
      const secs = Math.max(0, Math.floor((Date.now() - (s.startedAt || Date.now())) / 1000));
      timerEl.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    };
    tick(); timerHandle = setInterval(tick, 500);
  }
  if (phase !== 'recording' && phase !== 'starting') levels.fill(0);
  if (!['recording', 'starting', 'transcribing'].includes(phase)) live = '';
  renderLive();
}

// Only the last ~120 characters, so the caption stays two lines and shows the newest words.
function renderLive() {
  const text = live.length > 120 ? '…' + live.slice(-120).replace(/^\S*\s/, '') : live;
  liveEl.firstChild.textContent = text;
  liveEl.classList.toggle('show', !!text);
}

// The meter scrolls right to left like a voice memo; each bar is one 32 ms level.
function pushLevel({ rms }) {
  const now = performance.now();
  if (now - lastLevelAt < 28) return; lastLevelAt = now;
  // Perceptual curve: quiet speech still moves the bars.
  const v = Math.min(1, Math.pow(Math.max(0, rms - 0.002) * 9, 0.62));
  levels.shift(); levels.push(v);
}

function paintBars() {
  const middle = (BAR_COUNT - 1) / 2;
  for (let i = 0; i < BAR_COUNT; i++) {
    // Slight dome so the bar looks balanced even in silence.
    const shape = 1 - Math.abs(i - middle) / (middle * 2.4);
    const h = 3 + levels[i] * 21 * shape;
    bars[i].style.height = `${h.toFixed(1)}px`;
  }
  requestAnimationFrame(paintBars);
}
requestAnimationFrame(paintBars);

// --------------------------------------------------------- input menu ---
// Opens above the bar from the source button: what to listen to, and which mic.
const menuEl = document.getElementById('menu');
const sourceBtn = pill.querySelector('.source');
const ICON = {
  mic: pill.querySelector('.i-mic').outerHTML,
  system: pill.querySelector('.i-system').outerHTML,
  both: pill.querySelector('.i-both').outerHTML
};
const TICK = '<svg class="tick" viewBox="0 0 24 24"><path d="m6.5 12.5 3.6 3.5 7.4-8" class="stroke"/></svg>';
const SOURCES = [['mic', 'Microphone'], ['system', 'System audio'], ['both', 'Mic + system']];
let menuOpen = false;
let mics = [];
let closeTimer = null;

const esc = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function loadMics() {
  const list = await window.MurmurCapture.devices();
  mics = list.filter(d => d.label && !window.MurmurCapture.isLoopback(d.label) && d.deviceId !== 'default');
  if (menuOpen) renderMenu();
}

function renderMenu() {
  const s = state;
  const item = (attrs, checked, icon, label) =>
    `<button role="menuitemradio" aria-checked="${checked}" ${attrs}>${icon}<span class="label">${esc(label)}</span>${TICK}</button>`;
  let html = '<h6>Listen to</h6>' + SOURCES.map(([id, name]) =>
    item(`data-source="${id}"`, (s.source || 'mic') === id, ICON[id], name)).join('');
  if ((s.source || 'mic') !== 'system') {
    const chosen = s.micLabel || '';
    html += '<h6>Microphone</h6>' + item('data-mic=""', !chosen, ICON.mic, 'System default');
    for (const d of mics) html += item(`data-mic="${esc(d.label)}"`, chosen === d.label, ICON.mic, d.label);
    if (chosen && !mics.some(d => d.label === chosen)) html += item(`data-mic="${esc(chosen)}"`, true, ICON.mic, `${chosen} (not connected)`);
    if (!mics.length) html += '<div class="note">Microphone names appear after Murmur is allowed to use the microphone.</div>';
  }
  if (['recording', 'starting', 'transcribing'].includes(s.phase)) html += '<div class="note">Changes apply from your next dictation.</div>';
  menuEl.innerHTML = html;
}

function openMenu() {
  menuOpen = true; clearTimeout(closeTimer);
  renderMenu(); loadMics();
  menuEl.classList.add('show');
  requestAnimationFrame(() => menuEl.classList.add('in'));
  render();
}

function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false; clearTimeout(closeTimer);
  menuEl.classList.remove('in', 'show');
  render();
}

navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (menuOpen) loadMics(); });

menuEl.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  event.stopPropagation();
  if (button.dataset.source !== undefined) window.murmur.set({ source: button.dataset.source });
  else if (button.dataset.mic !== undefined) window.murmur.set({ micLabel: button.dataset.mic });
  closeMenu();
});

// -------------------------------------------------------------- input ---
// The window is click-through except while the pointer is over the bar or its menu.
function setHot(hot) {
  if (hot) clearTimeout(closeTimer);
  if (hot === hovering) return;
  hovering = hot;
  window.murmur.mouse(hot);
  if (!hot && menuOpen) closeTimer = setTimeout(closeMenu, 450);
  render();
}
document.addEventListener('mouseover', event => setHot(!!event.target.closest?.('#pill, #menu')));
document.documentElement.addEventListener('mouseleave', () => setHot(false));

pill.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (button) {
    event.stopPropagation();
    if (button.dataset.action === 'source') { menuOpen ? closeMenu() : openMenu(); return; }
    window.murmur.action(button.dataset.action);
    return;
  }
  if (state.phase === 'error') window.murmur.action('open');
  else if (state.phase === 'idle') window.murmur.action('toggle');
});

// ------------------------------------------------------------- capture ---
window.murmur.onState(next => {
  const phaseChanged = next.phase !== state.phase;
  state = next;
  // Starting or finishing a dictation closes the menu, except the short "source changed" flash it caused.
  if (phaseChanged && menuOpen && !['idle', 'source'].includes(next.phase) && !hovering) closeMenu();
  render();
});
window.murmur.onLive(text => { live = text || ''; renderLive(); });

window.murmur.onStart(async next => {
  job = next;
  const id = next.id;
  try {
    const info = await window.MurmurCapture.start(
      { ...next, platform: state.platform },
      samples => { if (job?.id === id) window.murmur.frame(id, samples); },
      level => { if (job?.id === id) pushLevel(level); },
      () => { if (job?.id === id) window.murmur.ended(id); }
    );
    if (job?.id !== id) { await window.MurmurCapture.stop(true); return; }
    // No start chime when listening to the laptop's own sound: it would be recorded.
    if (next.sounds && next.source === 'mic') window.MurmurSounds.start();
    window.murmur.started({ id, ok: true, label: info.label });
  } catch (error) {
    if (next.sounds) window.MurmurSounds.error();
    window.murmur.started({ id, ok: false, error: error.message });
    job = null;
  }
});

window.murmur.onStop(async ({ id }) => {
  if (!job || job.id !== id) { window.murmur.stopped(id); return; }
  const sounds = job.sounds;
  try { await window.MurmurCapture.stop(false); } catch {}
  job = null;
  if (sounds) window.MurmurSounds.stop();
  window.murmur.stopped(id);
});

window.murmur.onCancel(async ({ id, silent }) => {
  if (!job || job.id !== id) return;
  const sounds = job.sounds;
  job = null;
  try { await window.MurmurCapture.stop(true); } catch {}
  if (sounds && !silent) window.MurmurSounds.cancel();
});

render();
